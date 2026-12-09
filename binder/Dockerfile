# The cramera viewer with every demo, for BinderHub (https://binder.intel4coro.de) and
# for a plain `docker run`: the recorded demo scenes, the laboratory, and the robot runs
# of runs.json live, through the Runs tab. Jupyter's server proxy serves the viewer at
# /cramera/, which is also the page the server opens by default.
#
# Built from this repository's root: docker build -f binder/Dockerfile -t cramera-binder .
# Layers from least to most often changed: a code change rebuilds only the last two.

# the packages' pyproject.toml files alone, so the environment layer survives code changes
FROM intel4coro/jupyter-ros2:jazzy-py3.12 AS manifests
USER root
COPY packages /context/packages
COPY scripts/install_stack.py /context/scripts/install_stack.py
RUN cd /context \
    && find packages -name pyproject.toml -not -path '*/node_modules/*' | while read -r manifest; do \
        package="$(dirname "${manifest}")"; \
        mkdir -p "/manifests/${package}/src"; \
        cp "${manifest}" "/manifests/${package}/"; \
        touch "/manifests/${package}/README.md"; \
    done \
    && mkdir -p /manifests/scripts \
    && cp scripts/install_stack.py /manifests/scripts/

FROM intel4coro/jupyter-ros2:jazzy-py3.12

ARG CRAM_REPOSITORY=https://github.com/cram2/cognitive_robot_abstract_machine.git
# the newest CRAM commit cramera's main runs its robot demos with; CRAM's main of
# 12 Nov 2026 renamed RobotSpecification's arguments the GARMI demo passes
ARG CRAM_REF=d938a05b9729d3a30f0685e17fef8ceb08073ef5
ARG SCENES_REPOSITORY=https://github.com/AICOR-Solutions/solutions-cramera-scenes.git
ARG SCENES_REF=main
# the commit of the submodule resources/private_meshes
ARG MESHES_REPOSITORY=https://github.com/sunava/semantic_digital_twin_meshes.git
ARG MESHES_REF=a52573ea1551cae58407082484f623410a3e1aa3

USER root

RUN apt-get update && apt-get install -y --no-install-recommends \
        ros-${ROS_DISTRO}-xacro \
        ros-${ROS_DISTRO}-robot-state-publisher \
        ros-${ROS_DISTRO}-rclpy-message-converter \
        ros-${ROS_DISTRO}-py-trees-ros \
        ros-${ROS_DISTRO}-control-msgs \
        python3-colcon-common-extensions \
    && rm -rf /var/lib/apt/lists/* \
    && python3 -m pip install --no-cache-dir uv

# the robots and worlds the robot runs read from ROS share directories
COPY binder/ros_overlay.tsv binder/build_ros_overlay.sh /opt/cramera/overlay-sources/
RUN /opt/cramera/overlay-sources/build_ros_overlay.sh /opt/cramera/ros-overlay

RUN git init -q /opt/cramera/cognitive_robot_abstract_machine \
    && cd /opt/cramera/cognitive_robot_abstract_machine \
    && git fetch -q --depth 1 "${CRAM_REPOSITORY}" "${CRAM_REF}" \
    && git checkout -q FETCH_HEAD \
    && git submodule update -q --init --depth 1

# the scenes and meshes at their final paths; COPY . below adds the code around them
RUN git clone -q --depth 1 --branch "${SCENES_REF}" "${SCENES_REPOSITORY}" \
        /opt/cramera/cramera/demo/solutions-cramera-scenes \
    && git init -q /opt/cramera/cramera/resources/private_meshes \
    && cd /opt/cramera/cramera/resources/private_meshes \
    && git fetch -q --depth 1 "${MESHES_REPOSITORY}" "${MESHES_REF}" \
    && git checkout -q FETCH_HEAD

# CRAM and every dependency, as scripts/install_stack.py installs them; torch for the CPU
ENV UV_PYTHON=/usr/bin/python3.12 UV_PYTHON_PREFERENCE=only-system UV_TORCH_BACKEND=cpu \
    UV_LINK_MODE=copy
COPY --from=manifests /manifests /opt/cramera/cramera
RUN cd /opt/cramera/cramera \
    && uv venv -q --seed --python /usr/bin/python3.12 --system-site-packages /opt/cramera/venv \
    && python3 -c "import sys; from pathlib import Path; sys.path.insert(0, 'scripts'); \
import install_stack as s; \
i = s.StackInstallation(environment=Path('/opt/cramera/venv'), \
cram=s.CramWorkspace(Path('/opt/cramera/cognitive_robot_abstract_machine'))); \
print('\n'.join(i.requirements()))" > /tmp/requirements.args \
    && UV_CACHE_DIR=/tmp/uv-cache xargs -a /tmp/requirements.args -d '\n' \
        uv pip install --python /opt/cramera/venv/bin/python pyopenssl service-identity \
    && rm -rf /tmp/uv-cache /tmp/requirements.args

# cramera's code, its packages reinstalled without dependencies
COPY . /opt/cramera/cramera
RUN cd /opt/cramera/cramera \
    && python3 -c "import sys; from pathlib import Path; sys.path.insert(0, 'scripts'); \
import install_stack as s; \
i = s.StackInstallation(environment=Path('/opt/cramera/venv'), \
cram=s.CramWorkspace(Path('/opt/cramera/cognitive_robot_abstract_machine'))); \
print('\n'.join(a for p in i.repository_packages() for a in ('-e', p.requirement(True))))" \
        > /tmp/packages.args \
    && UV_CACHE_DIR=/tmp/uv-cache xargs -a /tmp/packages.args -d '\n' \
        uv pip install --python /opt/cramera/venv/bin/python --no-deps --reinstall \
    && rm -rf /tmp/uv-cache /tmp/packages.args \
    && /opt/cramera/venv/bin/python -c "import cramera, cramera_protocol, cramera_questions.plugin, coraplex, krrood, cramera_bridge.questions.scenes; print('ok')"

# the venv is on the system's Python, which has no ipykernel
RUN uv pip install -q --no-cache --python /opt/cramera/venv/bin/python ipykernel \
    && /opt/cramera/venv/bin/python -c "import ipykernel_launcher"

COPY binder/jupyter_server_proxy.json /opt/conda/etc/jupyter/jupyter_server_config.json

USER ${NB_USER}
WORKDIR ${HOME}

# cramera's data (scenes, recordings) on the shared volume
RUN rm -rf "${HOME}/.cramera" && ln -s /shared/.cramera "${HOME}/.cramera"
