#!/bin/bash
# Starts the cramera viewer on the port Jupyter's server proxy gives it ($1), with the
# demo scenes, the laboratory and the robot runs of runs.json. The proxy addresses every
# request it forwards, plain or WebSocket, to localhost (request_headers_override in
# jupyter_server_proxy.json: Host and Origin), and it reaches the viewer from this
# machine's loopback, so the viewer's pages may do all they do on localhost (save and
# discard recordings, ...): Jupyter's login keeps others out. CRAMERA_PUBLIC_ORIGIN set:
# behind that origin instead, as another device's (watch, start, stop and step runs only).
set -eo pipefail

source "/opt/ros/${ROS_DISTRO}/setup.bash"
source /opt/cramera/ros-overlay/install/setup.bash

export CRAMERA_DATA="${CRAMERA_DATA:-${HOME}/.cramera}"
export CRAMERA_SCENE_RUNS="${CRAMERA_SCENE_RUNS:-/opt/cramera/cramera/binder/runs.json}"
export ROS_AUTOMATIC_DISCOVERY_RANGE=LOCALHOST
export ROS_LOG_DIR="${CRAMERA_DATA}/ros-log"
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 PYTHONUNBUFFERED=1

exec /opt/cramera/venv/bin/cramera \
    --host 127.0.0.1 --port "$1" --no-browser --keep-running \
    --demo-scenes /opt/cramera/cramera/demo \
    --scenes /opt/cramera/cramera/packages/plugins/laboratory/src/cramera_laboratory/resources \
    ${CRAMERA_PUBLIC_ORIGIN:+--public-origin "$CRAMERA_PUBLIC_ORIGIN"}
