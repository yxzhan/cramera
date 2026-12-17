# Architecture

cramera shows what a CRAM robot does, recorded or live, in the browser, and lets
people ask the scene questions. Version 1 is a rewrite of the earlier single package
into independent packages that talk through one versioned protocol. The pre-v1 code
is kept on the branch `archive/pre-v1`.

## Model: publish, show, extend

Like ROS and RViz: CRAM publishes, cramera shows, and a versioned protocol sits in
between. The viewer never imports CRAM. Everything that needs CRAM, USD or a physics
engine lives in a package of its own and reaches the viewer through the protocol or
through a plugin.

```
                    cramera-protocol            (formats, routes, versions; stdlib only)
                   /        |         \
            cramera     cramera-usd    cramera-bridge ──── CRAM workspace
           (viewer)    (USD import)   (live publisher, recording, questions, demos)
               |
     plugins: cramera-offline, cramera-plan-builder, ...
```

| Package | Import name | Depends on | Responsibility |
| --- | --- | --- | --- |
| `cramera-protocol` | `cramera_protocol` | standard library, `typing_extensions` | Scene bundle files, scene index, live messages, HTTP routes, capabilities, protocol version. The single definition both Python and the browser read. |
| `cramera` | `cramera` | `cramera-protocol` | The viewer: HTTP server, scene catalog, plugin loading, the browser application, screenshots. Installs and runs without CRAM. |
| `cramera-usd` | `cramera_usd` | `cramera-protocol`, `usd-core`, `numpy` | Converting a USD stage into a scene bundle, the export gate, the robot separation audit. |
| `cramera-bridge` | `cramera_bridge` | `cramera`, CRAM packages | The only package that imports the CRAM workspace: live publishing from a running plan, recording into bundles (with the class of each entity and the world's semantic annotations, which `cramera-record-classes` adds to bundles recorded before, and the events segmind detected, `cramera_bridge.detections`), demo onboarding, task demos, replaying runs a project stored in a database of its own into bundles (`cramera_bridge.stored_runs`: the project registers a source under the entry-point group `cramera.stored_runs` that builds the world and hands over its degrees of freedom's positions over time, `cramera-replay-run`), the question engine (`cramera_bridge.questions`: queries in the entity query language about a live world or a recorded scene, presets, plain-language matching, graph views, `cramera-record-answers`), and the plan builder's CRAM side (`cramera_bridge.plans`: the catalog of robots, objects, surfaces and native actions, and the demo a generated plan runs). |
| `cramera-questions` | `cramera_questions` | `cramera`; `cramera-bridge` optionally | The questions plugin of the viewer: its browser module and its routes over recorded scenes, which hand each request to `cramera_bridge.questions.scenes` and answer with the protocol documents it returns. Without `cramera-bridge` and krrood the routes answer what is missing and the browser module shows the bundles' recorded answers. |
| `cramera-offline` | `cramera_offline` | `cramera` | The storyboard and bundle check routes, `cramera-check-bundle`, and `cramera-offline`, which prepares, checks, serves (optionally from a network namespace without routes) and exports a presentation of recorded bundles. |
| `cramera-scene-runs` | `cramera_scene_runs` | `cramera` | The Runs panel: starts the runs a server's catalog file (`CRAMERA_SCENE_RUNS`) offers as processes of their own, one at a time, stops them with their process group, and says whether each recorded; its start and stop are routes other devices may use behind the proxy. It imports nothing of CRAM: a run is a command. |
| `cramera-shared-sim` | `cramera_shared_sim` | `cramera` | The Shared Sim page: a MuJoCo world in the browser shared by everyone connected, published on its own, in a frame under the top bar. Browser files only, no routes. |
| `cramera-stored-runs` | `cramera_stored_runs` | `cramera`; `cramera-bridge` optionally | Offers the runs of the databases `CRAMERA_STORED_RUNS` names in the scene picker, through `cramera_bridge.stored_runs.library`, whose documents (`cramera_protocol.stored_runs`) its routes answer with; a run is replayed into its bundle in a thread of the plugin, one at a time, when first chosen. Its browser module hands the picker `SceneOffer`s (`core/scene-offers.js`): scenes a plugin makes when first opened, which the picker offers after the saved bundles until the scenes index holds them. Without `cramera-bridge` and the CRAM workspace its routes answer what is missing. |
| `cramera-plan-builder` | `cramera_plan_builder` | `cramera`; `cramera-bridge` optionally | The Plan View panel and the builder page: the panel shows a replayed recording's plan as step cards with every recorded parameter and constraint; the page composes a robot plan by drag and drop from the native actions `cramera-bridge` discovers in the CRAM workspace, each step's form built from its action's fields, places its robots, objects and targets over an environment bundle, compiles constraints written in plain language into live monitors, and generates, writes and runs the plan's demo, which `cramera-bridge` performs, as an owned child process. It imports nothing of the CRAM workspace: the catalog arrives as protocol documents and the demo carries its plan as a `DemoDocument`. Without the CRAM workspace its catalog names the missing modules. |
| The other plugins | ... | `cramera`, and what the plugin itself needs | One self-contained feature each: its Python routes, its browser module, its assets. |

### CRAM boundary

`cramera-bridge` is the only package that imports the CRAM workspace (`coraplex`,
`cramph`, `semantic_digital_twin`, `krrood_spatial_math`, `giskardpy`, `krrood`,
`segmind`, ...), so a CRAM change only
needs that package to follow. It is a package of the CRAM workspace itself
([`cramera_bridge/`](https://github.com/cram2/cognitive_robot_abstract_machine/tree/main/cramera_bridge)), which installs this repository's viewer and protocol
at the commit its `pyproject.toml` names; no package of this repository imports CRAM.
`AGENTS.md` states the rule and
`packages/protocol/test/test_cram_boundary.py` checks it. The packages here reach CRAM through
`cramera_bridge` functions that take and return protocol documents, or through a child
process: the plan builder reads its catalog from `cramera_bridge.plans.workspace` as
`RobotModel`, `ObjectModel` and `ActionCatalog` documents and writes demos that hand
their `DemoDocument` to `cramera_bridge.plans.command`, started with the `DemoOption`s of
the protocol. Errors raised on the CRAM side are `ViewerError`s of
`cramera_bridge.exceptions`, so they reach the HTTP routes with their own status and
message. The questions plugin works the same way: its routes parse the request and hand
the scene name and the protocol request to `cramera_bridge.questions.scenes`, which
evaluates the query with krrood and returns `PresetCatalog`, `Vocabulary`, `Members`,
`GraphView`, `QueryAnswer` or `QuestionMatch` documents.

segmind reaches the viewer the same way. `cramera_bridge.detections` runs segmind's
detectors of every kind over a run's objects, as segmind segments a run of its own, and
hands each event over as a `DetectedEvent`: its sort as a `DetectedEventKind` that
`cramera_bridge.names` pins to segmind's event classes, the frame of the recording it
happened at and the keys of the links and free objects it is about. The live publisher
serves them on `LiveRoute.DETECTED_EVENTS` while `Capability.DETECTED_EVENTS` is
offered, and the recording lists them in `scene.json`. The viewer's Segmind tab and the
timeline read nothing but these documents.

A process that resolves the open parts of its plans hands the live publisher
`PlanResolutions` and `QuerySteps` documents (`cramera_protocol.resolutions`,
`cramera_protocol.query_steps`), building what each answer lights up from native
bodies, annotations and regions with `LivePublisher.scene_highlight`. The viewer's
requests to carry out a resolved plan or to move a held process on reach the process
through the `ResolutionExecution` and `QueryStepControl` it publishes them with. Every
`RobotTaskDemo` run with `--step-queries` does so through
`cramera_bridge.query_stepping.QueryStepper`, which replaces krrood's
`Evaluable.evaluate` while the run lasts and wraps the backend grounding the statements
of its plans, and
holds the run's thread with `HeldQueries`.

## Protocol

- Every fixed name that crosses a boundary is a `StrEnum` member in
  `cramera_protocol`: file names, JSON keys, routes, capabilities, environment
  variables.
- Every document is a dataclass that reads itself with `from_json` and writes itself
  with `to_json`. The field-to-key mapping is declared once per field.
- `formatVersion` is written into `scene.json` and `index.json`, and
  `protocolVersion` into the live `/info` answer. A document without a version is
  version 0 and still readable. An unknown major version is refused with
  `UnsupportedProtocolVersion`.
- A site (`cramera_protocol.site`, `site.json`) names the environment bundle its
  robots stand in, each robot by its registry identifier with its profile file, its
  pose and its commissioning facts (safety limits and further facts kept as data), and
  the site's zones. Version 1.1 adds an optional `description` (one or two plain
  sentences for people) and `thumbnail` (a square picture, relative to the site file).
  A site file must declare its `formatVersion` (1.0 or 1.1); a later minor version's
  unknown keys are kept. The format is open, the site files belong to whoever runs the
  site. Nothing in the run path reads a site yet.
- The browser does not keep a second copy of these names. The viewer generates the
  ES module `protocol.js` from the Python enums, at request time when serving and at
  build time for the static demo site.

The protocol package does not use krrood's JSON serializer, which CRAM's own rules
prefer for CRAM classes. The protocol is a wire format shared with the browser and
must install without CRAM, so it follows the rule for data whose shape is fixed
outside the class: dataclasses with a `from_json` classmethod.

## Viewer

- A `ViewerServer` owns one `ThreadingHTTPServer` and stops it when its context
  ends. Routes are `Route` objects collected by a `Router`; plugins contribute routes
  of their own.
- A file the viewer serves, such as a bundle's mesh, a browser module, a plugin's
  browser file or the logo, carries its version as an `ETag` (its modification time
  and size) with `Cache-Control: no-cache`: the browser keeps it and asks again with
  the version, and gets `304 Not Modified` while the file is the same, so a page
  opened again loads its scene from the cache. Pages are sent with `no-store`, so the
  browser never brings back from its back-forward cache a page that disposed itself
  as it was left; so are documents a route builds, the live relay's answers and the
  files of the reserved bundles, which the publisher writes while they are shown.
- Every request passes an `OriginPolicy`. The server binds to `127.0.0.1` by default
  and answers only requests whose origin is the local machine. With `--lan` it binds
  to every address and also answers requests addressed to the address they arrived
  at; one from another device must carry the viewer's key (in the query, then in a
  cookie) and may only read: a method that changes something is refused for it.
- A live publisher listens on `127.0.0.1` only, since a query runs code. Every page
  reads the publisher at `127.0.0.1:8765` through the viewer's `LiveRelay` below
  `/api/live/`, so the viewer's port is the only one a page has to reach: the
  observation routes the page follows a run by, with the query parameters each takes,
  and the changes the page makes, each with who may make it (`RELAYED_CHANGES`).
  Stopping, saving and discarding the recording, executing a resolution, moving an
  object of a staged world and attaching a constraint stay with this machine; stepping
  through the queries is also offered behind the proxy. A publisher that does not
  answer is a 503, one that took the request but did not answer within 30 s is busy, a
  504, and the page keeps its connection to it. Pages wait for a world to be published
  before they read it: the plan builder's run status says `published` once the run's
  publisher answers, and the scene page follows an offered world once its offer says
  so.
- The viewer pushes what the pages follow: `GET /api/updates?topics=...` is a stream of
  server-sent events (`cramera.updates`), one per page, which sends each followed
  topic's value at once and again whenever it changed. A topic is a read the viewer
  makes itself: the default publisher's observation routes (`live/<route>`, the
  `LIVE_TOPICS` of the relay), and the topics plugins offer (`ViewerPlugin.topics()`,
  named `<plugin>/<name>`): the plan builder's run, posture and layouts, and the reads
  of the publisher its runs and twin publish on (`plan-builder/live/<route>`). One
  thread reads a topic while some page follows it, at its interval while it changes
  and at its resting interval once it, or the live world it belongs to, stayed still
  for two seconds; a route that changes what a topic shows, such as starting a run or
  keeping a layout, has it read at once. A stream that falls behind sends only the
  newest value. The viewer serves at most `MAX_UPDATE_STREAMS` streams; each sends a
  heartbeat every 15 s, notices a client that closed its connection within a second,
  and ends then, so no stream leaves a thread behind. A page closes its stream while
  it is hidden (browsers allow only a few connections per server across all tabs).
- Pages ask only while their stream is not open (connecting, reconnecting, refused,
  dropped three times within a minute, or hidden), and then as before, slowly while
  nothing changes: the scene page's `LiveSession` asks each part at its `PollInterval`
  while the world's state changes and at its `IdleInterval` once it rested for
  `REST_AFTER`; the plan builder asks for the run every second while one runs (or a
  request of its own is answered) and every `IDLE_POLL_INTERVAL` otherwise, follows a
  live world ten times a second except the twin staged in simulation for the scene
  page, where nothing moves, and asks for the real robot's posture that often only
  while a mirror reports it. Stop and every other change stay requests of their own.
- The plan builder shows its lists by key (`KeyedChildren`): a step card, an object's
  entry or a part of the robots' list that shows the same after a render stays, with
  its listeners, so a drag or a click started on it outlives the render a pushed
  change causes; only what changed is replaced.
- `cramera connect user@server [--container NAME]` reaches a viewer on another machine
  through the user's `ssh`: one shared connection (`-M -S`), the viewer's port forwarded
  with `-L`, or, for a container, every browser connection carried by its own
  `docker exec -i NAME cramera pipe`, which joins its standard input and output to the
  viewer's port inside the container. The laptop listens on its loopback address and
  the forwarding arrives at the viewer's, so both ends count the page as their own
  machine's. `--start` starts the viewer with `--lifeline`, which ends it when the
  connection closes.
- With `--public-origin` the viewer is served by a password-checking reverse proxy on
  the same machine: `OriginPolicy.proxied` counts every request as another device's,
  admitted without the key. A route says what other devices may do with two flags:
  `remote_changes` lets them make the change behind the proxy (the relayed query step
  controls, a launcher's start and stop), `local_only` refuses them even a read (the
  plan builder's folder listing). The answerer hands the policy the route that answers
  each request.
- A `SceneCatalog` merges several `SceneDirectory` instances: the shared folder, the
  local recordings and the demo scenes, each with the scenes directories nested in
  it, so a scenes repository cloned into one of them is found without being named. Every file request is confined to its bundle
  directory, including symbolic links and `..`.
- Plugins are found through the entry-point group `cramera.plugins`. Each one is a
  `ViewerPlugin` with a name, routes, a directory of browser modules, the
  capabilities it adds and, optionally, an entry in the top bar's navigation.

## Browser application

- Native ES modules, loaded through an import map. No build step and no network
  access at run time: three.js and the URDF loader are vendored with their licences.
- A small `Application` coordinates independent parts. Each part owns its DOM, its
  listeners and its cleanup: top bar, scene renderer, Layers overlay, timeline, scene
  picker, query slot, tabbed panels.
- The page keeps the original AICOR viewer's look: the AICOR logo and the plugins'
  pages in the top bar, the scene card with the 3D view and the playback controls on
  the left, the query slot and the tabs on the right; dark by default, light on
  request, both from one set of CSS variables.
- Parts talk through one typed `EventBus`. Event names come from `protocol.js`.
- Plugin modules are imported from the plugin list the server reports and receive the
  same registry the built-in parts use.

## Demo site

`https://aicor-solutions.github.io/cramera/` is rebuilt on every push to `main`. It serves the
viewer with the small medical laboratory that `cramera-laboratory` ships
(`aicor_medical_lab`) and the questions plugin's browser module, a status page with the
version, commit and build time, a screenshot of the viewer taken in that build, and the
ontology page, which embeds cram_owlviz
(`https://sorynaryon.github.io/cram_owlviz/`). The site has no Python and no krrood, so the
questions plugin shows the answers and graph views each demo bundle carries in
`recorded_answers.json`, written by `cramera-record-answers` in a CRAM workspace.

Every pull request runs the same build, screenshot included, without publishing it, so a
change that breaks the site fails before it reaches `main`. `cramera-export-site` refuses a
scenes directory without a readable bundle (`NoScenesToExport`) and a `--default-scene` it
does not export (`DefaultSceneNotExported`) before it writes anything.

## Rules

The code follows CRAM's `AGENTS.md` and the Code of Conduct in CRAM's `README.md`:
black and docformatter, 85 % coverage for new code, a failing test before every bug
fix, dataclasses, `StrEnum` for fixed strings, reStructuredText docstrings with one
docstring per field, `# %%` sections, absolute imports, no global state, no
`try`/`except` for control flow, no `getattr`, no abbreviations.
