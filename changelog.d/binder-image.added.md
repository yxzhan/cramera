- **Binder and Docker image with every demo.** `binder/Dockerfile` builds the viewer,
  every plugin, CRAM at a pinned commit and the ROS packages the robots and worlds come
  from onto IntEL4CoRo's Jupyter ROS 2 image. Jupyter's server proxy serves the viewer at
  `/cramera/` and opens it by default, with this repository's demo scenes, the
  laboratory, `solutions-cramera-scenes` and GARMI's apartment run live in the Runs
  tab. https://binder.intel4coro.de/v2/gh/AICOR-Solutions/cramera/binder?urlpath=cramera/%3Ffullscreen
  opens it straight into the viewer, built from the `binder` branch so commits to `main`
  do not rebuild it. A change to cramera's code rebuilds only the image's last layers.
- **`?fullscreen` page parameter.** The page takes the whole screen, as F11 does, at
  the first click or key press.
