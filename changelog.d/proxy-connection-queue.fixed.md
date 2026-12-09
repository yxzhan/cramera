- **Scenes load completely behind a proxy.** The viewer's server let only 5
  connections wait to be accepted, so behind Jupyter's server proxy on Binder, which
  opens a connection for each of the hundreds of mesh files a page asks for at once,
  dozens of meshes never arrived and the page reported them as files that could not
  be loaded. It now queues as many as the system allows.
