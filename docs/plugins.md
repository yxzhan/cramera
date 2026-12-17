# Writing a plugin

A plugin is a Python package that extends the viewer. It can add HTTP routes, a
browser module with side panels or pages, and capabilities. The viewer finds
installed plugins through the entry-point group `cramera.plugins`; nothing in the
viewer names a plugin.

This also means a plugin is only there once its package is installed into the same
environment as `cramera`: `pip install ./packages/viewer` brings no page but the
scene page. The pages of this repository (Plan Builder, Scene Builder, Physical lab,
the questions column) are installed with
`pip install ./packages/questions ./packages/plugins/*`; optional extras such as
`[bridge]` (`cramera-bridge`, a package of the CRAM workspace and the way to it) add what a plugin needs
beyond the viewer. The README's section *Install the pages and panels* lists them. The viewer's `/api/info`
answer names the plugins it has loaded, which is the first thing to check when a
page is missing from the top bar.

## Plugin API 1

A plugin outside this repository uses only the versioned plugin API:

- Python: `cramera_plan_builder.plugin_api` (the viewer's plugin interface, `ViewerError`,
  `PlanBuilderServices.of(context, environment)` with the saved plans, the configured
  robot profile, the object catalogue and the page opening a plan, and the identifier
  registry) plus the protocol `cramera_protocol`.
- Browser: the SDK module `/sdk/v1/index.js`, imported as `../../sdk/v1/index.js` from a
  page below `/plugins/<name>/`: the protocol's keys, `ViewerApi`, `Bounds`, the plan
  builder's `PlanScene` (with `frameOn(bounds, direction)`), `PlanSceneListeners`, `SceneOverlay`
  and `PlanBuilderApi`.
- `ViewerPlugin.api_version()` returns the plugin API version the plugin was written for
  (the viewer's own by default). The viewer refuses a plugin of another major version,
  and a plugin that fails to import or to start is listed in `/api/info` with its
  `error` while the viewer and the other plugins keep running.
- Declare the range in `pyproject.toml`: `cramera-plan-builder>=1.0,<2`,
  `cramera-protocol>=1.0,<2`.

## Identifier registry

Robots and actions are named by namespaced identifiers, `<namespace>.<name>` (such as
`example.walker_s2`); CRAM's own are in the namespace `cram`, which may be left out
(`tracy`). A package contributes through entry points that `cramera_protocol.registry`
reads from its metadata without loading them; the bridge loads the classes:

```toml
[project.entry-points."cramera.namespaces"]
example = "example_robots"                  # the package's one namespace

[project.entry-points."cramera.robots"]
walker_s2 = "example_robots.robots.walker_s2:WalkerS2"

[project.entry-points."cramera.actions"]
stack_cube = "example_robots.skills:StackCubeAction"

[project.entry-points."cramera.action_fields"]
"stack_cube.target" = "target_pose"         # only where a field's identifier differs

[project.entry-points."cramera.aliases"]
WalkerS2 = "example.walker_s2"              # older names that must keep resolving
```

A package without a `cramera.namespaces` entry gets its normalized distribution name as
namespace. Two packages claiming one namespace, an identifier or an alias declared twice
are refused. A name whose namespace no installed package declares is reported as
unavailable.

## Python side

```toml
# pyproject.toml of the plugin package
[project.entry-points."cramera.plugins"]
laboratory = "cramera_laboratory.plugin:LaboratoryPlugin"
```

The entry point names a callable that returns a `cramera.plugins.ViewerPlugin`:

| Method | Returns |
| --- | --- |
| `name()` | The plugin's name: lowercase letters, digits and `-`. It is also its route segment. |
| `version()` | The plugin's version. |
| `capabilities()` | The `cramera_protocol.live.Capability` members it adds. |
| `routes(context)` | `PluginRoute(method, path, handler)` objects, served at `/api/plugins/<name>/<path>`, and `PluginPrefixRoute(method, prefix, handler)` objects, which answer every path below `/api/plugins/<name>/<prefix>` and hand the rest of the path to the handler. `context.catalog` is the viewer's `SceneCatalog`, `context.locations` its `DataLocations`. |
| `web_directory()` | The directory of the plugin's browser files, served at `/plugins/<name>/`. |
| `module()` | The plugin's browser module, relative to `web_directory()`. |
| `navigation()` | The plugin's entry in the top bar, or None (the default) for a plugin that only adds to the scene page: `PageEntry(title, group, page)` links a page of the plugin's own (`page` relative to `web_directory()`), `PanelEntry(title, group)` shows the plugin's panel, whose identity must be the plugin's name, on the scene page. |
| `header_module()` | The plugin's header module, relative to `web_directory()`, or None (the default): it adds items of its own to the top bar of every page, see *Header items*. Since plugin API 1.1. |
| `topics()` | `Topic(name, read, interval, resting_interval)` objects: values the plugin's pages follow in the viewer's update stream (`GET /api/updates?topics=<plugin>/<name>,...`, server-sent events) instead of asking for them again and again. Called once the routes are built. While a page follows a topic, one thread reads it every `interval` seconds, every `resting_interval` seconds once it stayed unchanged for two seconds, and the stream sends the value each time it changed; `topic.signal.notify()` has it read at once, as after a change a route made. None by default. Since plugin API 1.4. |
| `close()` | Releases what the plugin owns, such as a simulation its routes started; called once the viewer has stopped serving. Does nothing by default. |

Handlers take a `cramera.http.messages.Request` and return a `Response`
(`Response.of_json`, `Response.of_file`, ...); `request.document(Document)` reads a
JSON body as a protocol document and refuses a body that is no JSON with 400. Raise a
`cramera.exceptions.ViewerError` subclass for a request that cannot be served; its
`status()` becomes the answer's HTTP status. Every request has passed the viewer's origin policy before it reaches a
plugin.

### Navigation

The top bar of every page lists the scene page and one link per installed plugin
with a navigation entry; nothing in the viewer names a plugin, so an uninstalled
plugin simply has no link. The viewer's information reports each entry as the
plugin's `navigation`: a `title`, a `group` and, for a page, its `page` route. The
`NavigationGroup` orders the links: `analysis` (pages that ask questions of data), `builder` (Plan
Builder, Scene Builder), `laboratory` (simulated workplaces); within a
group they are ordered by title. The Physical lab plugin registers
`PageEntry("Physical lab", NavigationGroup.LABORATORY, "laboratory.html")`, so its
top-bar link opens a dedicated page with its own 3D view, controls and timeline.

```python
from cramera.plugins import PageEntry, PanelEntry
from cramera_protocol.viewer import NavigationGroup

def navigation(self):
    return PageEntry("Plan Builder", NavigationGroup.BUILDER, "builder.html")
```

A page of the plugin's own shows the same top bar by marking an element and loading
the viewer's header module:

```html
<script type="module" src="../../app/site-header-main.js"></script>
...
<header class="topbar" data-site-header data-page="plan-builder"></header>
```

`data-page` is the plugin's name, so its link is marked as the current page.

A product built on cramera may name the pages its top bar links, with the environment
variable `CRAMERA_NAVIGATION`: page identities separated by commas, `scene`, `ontology`
and the names of plugins with a navigation entry, such as
`CRAMERA_NAVIGATION=scene,plan-builder`. The viewer's information reports them as
`navigation`; the top bar then links only those, in its usual order, and the other
pages stay reachable by their address. Unset, every page is linked. A page that points
the user at another page asks `pageShown(info, identity)` of `app/site-header.js`
first, and words its text without that page where the top bar does not link it.

### The scene page

A plugin module registered in the scene page receives a `PluginContext` with, beside the
event bus, the side panels, the viewer's routes, the 3D view and the query slot:

| Member | What it is |
|--------|------------|
| `worlds` | The worlds offered to the page. `worlds.offer(source)` adds a source, an async function answering a `WorldOffer(address, waiting, following, ended, badged)` or null. When the page's address names neither a scene nor a live publisher, the page follows the first offered world, with the offer's texts, before it shows the scenes directories' first bundle. The plan builder offers the robot profile's twin, staged as a live scene unless a plan runs, whose world it offers instead (`POST /api/plugins/plan-builder/scene`). |
| `actions` | The scene card's place for next steps, such as the plan builder's *Build a plan →*. |
| `knowledge` | The Knowledge panel: `knowledge.addView(identity, title, element)` adds a view behind its switch. The questions plugin adds its graphs there; the viewer adds *Classes*, the embedded ontology browser, loaded when first shown. |

A plugin the top bar links gets its side panels without a tab; `panels.addTab(panel)`
gives a panel about the shown scene a tab anyway, as the plan builder's *Robot* panel
(the profile's skills, the robot's arms, grippers and joints).

A product may name the side panels the scene page offers as tabs, with the environment
variable `CRAMERA_SCENE_PANELS`: panel identities separated by commas, in tab order,
such as `robot,knowledge,scene-graph,details`. The viewer's information reports them as
`scenePanels`. The other panels get no tab and are shown only when asked for (a link,
the Live badge). Named so, the Layers overlay starts folded, the scene picker is hidden
while an offered world is shown, and where `knowledge` is among them the query slot
docks at the Knowledge panel's top, so the questions and the graphs are one panel.
Unset, every panel has a tab and the query slot stays above them.

### Header items

A plugin's header module adds items to the top bar of every page that shows it. The
viewer imports the module once per page and calls its `addHeaderItems(slots, context)`:

| Argument | What it is |
| --- | --- |
| `slots.start` | The element after the logo, before the page links (`HeaderSlot.START`): what the pages work on, such as a site. |
| `slots.end` | The element among the actions, before the theme switch (`HeaderSlot.END`): such as a button that closes the product. |
| `context.info` | The viewer's information. |
| `context.url(route)` | The URL of a viewer route, below the page's base. |
| `context.page` | The identity of the page the top bar is on. |

The slots exist only on pages where a plugin has a header module, and an empty slot
takes no room. A module that fails to load or throws adds nothing; the console names
the plugin and the reason, and the top bar and the other plugins' items stay. The
module brings its own styles, for instance as a `<link>` it adds to the page's head.

## Goal editors

A goal editor lets a person describe the *goal* of a task in the plan builder's own 3D
view, such as where objects should end up, and generates the plan's steps from it. The
plan builder shows **Describe the goal** above the plan when at least one installed
editor suits the robot profile: with one, the button opens it; with several, it offers
a chooser of their titles and descriptions; with none, there is no button. A package
may bring an editor without being a viewer plugin.

### Declaring an editor

```toml
# pyproject.toml of the package
[project.entry-points."cramera.goal_editors"]
table-sorting = "example_goals.editor:TableSortingEditor"
```

The entry point's name is the editor's identity (lowercase letters, digits and `-`);
its value names a class the plan builder creates without arguments. The class
subclasses `GoalEditor` from `cramera_plan_builder.plugin_api` (plugin API 1.2):

| Method | Returns |
| --- | --- |
| `title()` | The editor's name, the title of its mode's bar and of its entry in the chooser. |
| `description()` | One sentence on what goals it describes, shown in the chooser. |
| `fit()` | A `GoalEditorFit(robots=[...], skills=[...])`: the robots it suits (registry identifiers in any name the registry knows them by; empty for every robot) and the skills a robot profile must offer. Every profile by default. |
| `is_suited_to(services=...)` | Whether the plan builder offers it for the configured profile; by default whether the profile meets `fit()`. Override it for a further condition, such as zones the profile must name. |
| `web_directory()`, `module()` | The editor's browser files and its module among them, served at `/api/plugins/plan-builder/goal-editors/<identity>/files/<path>`. |
| `generate(generation=..., services=...)` | The generator: turns a `GoalGeneration` (the editor's `goal`, any JSON value, and the `plan` the goal starts from) into a `GeneratedPlan` (the `plan` and a `summary`, one sentence per thing the plan does). Raise a `ViewerError` for a goal that cannot be reached; the page shows its message. |
| `routes(services=...)` | The editor's own POST routes by path, answered at `/api/plugins/plan-builder/goal-editors/<identity>/<path>`, such as one its controls ask while the goal is edited. None by default. |

`services` is the plan builder's `PlanBuilderServices`: the configured robot profile,
the object catalogue, the saved plans and the identifier registry. The plan builder
lists the editors at `GET /api/plugins/plan-builder/goal-editors` (a `GoalEditorList`
of `cramera_protocol.goal_editors`); an editor whose package fails to import or whose
class raises is listed under `unloadable` with its error, and the console of the plan
builder page names it, while the other editors keep working.

### The goal mode

Opening an editor puts the plan builder into its goal mode: a bar with the editor's
title, *Generate plan* and *Cancel* takes the place of the plan's bar, and a side area
for the editor's controls the place of the side column, the steps and the run
controls. The 3D view stays the plan builder's own. The plan does not change while the
mode is open, and Undo waits. *Cancel* leaves the plan, the camera and the picked
marker as they were.

*Generate plan* asks the editor for its goal and posts it, with the plan as it stood
when the mode opened, to the generator. While it works, the bar says so; Cancel drops
an answer still on its way. A refused goal shows the generator's message in the bar
and leaves the goal as the person left it. A generated plan is previewed: the summary in
the side area, and in the 3D view what the editor draws (the generated plan where it
draws nothing). *Use this plan* replaces a plan without steps at once; a plan with steps
only once the person answers *Replace the current plan?*. Replacing is one change, which
Undo takes back. The generated plan is not validated: the validation gate before a run
stays as for any edit.

The editor's browser module exports `openGoalEditor(context)` and answers
`{goal(), close()}`: `goal()` answers the goal for the generator (or a promise of it),
`close()` removes what the editor added. The module imports no cramera file; the
context brings what it needs:

| Context member | What it is |
| --- | --- |
| `side` | The element for the editor's controls, such as a list, a text field or a progress line. |
| `plan` | A copy of the plan the goal starts from: its robots, objects and environment. |
| `profile`, `objectModels` | The robot profile (skills, zones) or null, and the catalogue's object models. |
| `scene` | The 3D view: `show(view, overlay)` draws a plan-shaped view (`activeRobot()`, `robots()`, `objects()`, `steps()`, `targets(step)`, as a plan state answers) with a `SceneOverlay`; `showPlan()` draws the plan again; `frameOn(bounds, direction)` looks at a box, from a direction in the scene's frame if given; `select(selection)` picks a marker or none; `onPick(listener)`, `onPlace(listener)` and `onMove(listener)` hear a pressed marker, a marker let go where it was dragged, and are asked where a dragged marker rests. |
| `ask(route, body)` | Posts to one of the editor's own routes; rejects with the server's message. |
| `setReady(ready, hint)` | Whether *Generate plan* may be pressed, and if not, why (its tooltip). |
| `status(text, tone)` | A line in the mode's bar, such as progress; `tone` is `idle` or `error`. |
| `generate()` | Generates as *Generate plan* does, such as on Enter in a text field. |
| `sdk` | The plugin SDK `/sdk/v1/index.js`: the protocol's keys, `SceneOverlay`, `MarkerKind`. |
| `document` | The page's document. |

So an editor of typed sentences fills `side` with a text field and calls `generate()`
on Enter, leaving the slow work to its generator; an editor that asks what to do with
an object listens with `scene.onPick` and asks the person in `side`. The module brings
its own styles, for instance as a `<link>` it adds to the page's head and removes on
`close()`; use the viewer's CSS variables so it follows the theme.

## Browser side

The viewer imports each plugin's module and calls its `register` function with a
`PluginContext`:

```js
// web/index.js of the plugin, served at /plugins/<name>/index.js
import { ViewerEvent, SelectionKey } from '../../protocol.js';
import { SidePanel } from '../../panels/panel-host.js';

export function register(context) {
  const element = document.createElement('section');
  context.panels.add(new SidePanel('laboratory', 'Laboratory', element));
  context.bus.subscribe(ViewerEvent.ENTITY_SELECTED, (selection) => {
    element.textContent = selection ? selection[SelectionKey.NAME] : '';
  });
}
```

| Context field | What it is |
| --- | --- |
| `bus` | The application's `EventBus`; event names are the members of `ViewerEvent`. Publish `SCENE_REQUESTED` (a bundle name), `FRAME_REQUESTED` (a frame number) or `PLAYBACK_REQUESTED` (whether to play) to steer the application. |
| `panels` | The `PanelHost` of the right column; `add(new SidePanel(identifier, title, element))` adds a tab. Plugins without a navigation entry register first, so their tabs come first. |
| `query` | The `QuerySlot` above the tabs; one plugin may `fill(new SlotPanel(identifier, title, element, aside))` it, which shows it as a card. Empty, it is hidden. |
| `info` | The viewer's information; `info[ViewerInfoKey.SERVING]` is `Serving.STATIC` on a static site, where plugin routes do not exist. |
| `api` | The `ViewerApi`; `api.url('/api/plugins/<name>/<route>')` gives a route's URL below the page's base. |
| `view` | The `SceneView`: `scene`, `content`, `camera`, `renderer`, `requestRender()`. |
| `scenes` | The `SceneOffers` of the scene picker: `offer(name, [new SceneOffer(entry, make)], notes)` offers scenes the plugin makes when first opened, such as stored runs, after the saved bundles. `entry` is an index entry by `IndexEntryKey` naming the bundle and its labels; `make(report)` makes it, telling how far with `report(text, progress)`, and settles with the bundle's name, which the picker then opens and offers as saved. The picker shows `notes` below its selects. |

Rules for browser modules:

- Import the viewer's modules and `protocol.js` by relative paths
  (`../../protocol.js`), never by absolute ones, so the plugin also works when the
  viewer is served below a path, as on the demo site.
- `three` and `three/addons/...` resolve through the page's import map.
- Use the protocol's names for every key and event; add new names to
  `cramera-protocol` rather than spelling them in the plugin.
- Use the CSS variables of `styles/viewer.css` (`--surface`, `--surface-raised`,
  `--text`, `--text-muted`, `--border`, `--accent`, `--control`, `--radius`, `--font`,
  ...), so the plugin follows the dark theme, which is the default, and the light
  theme a person may choose with the top bar's theme switch (`:root[data-theme="light"]`).
- Show that a part waits for data with `showBusy(element, busy, progress)` from
  `core/busy.js`, with a `Progress(done, total)` where it is known how much has
  arrived, rather than with a sign of your own, so every page shows waiting alike. A
  page of your own says how far it is with `PageStatus` from `core/page-status.js`,
  whose `loadingFiles(name, done, total)` counts a scene's files.
- Own your elements and listeners and remove them when a scene is replaced, by
  subscribing to `ViewerEvent.SCENE_LOADING`.
- Insert user and scene text as `textContent`, never as HTML.

A plugin may also ship pages of its own in its web directory, for example a builder
that needs the whole window; declare a `PageEntry` so the top bar links to it.

A plugin that generates plans, such as a goal page, checks them through the plan
builder's `check` route (`PlanBuilderApi.check(plan)` in the SDK). It validates the
plan as `validate` does, but never admits it to a run, and answers with
`PlanDiagnostics` (`cramera_protocol.grounding`): `passed` and, for each step that did
not simply hold, a finding with a stable `DiagnosticCode` (such as
`step.unreachable`), a `DiagnosticSeverity`, the step's index and identity, a sentence
for people and the planner's detail. A plan the builder refuses before trying a step is
one `plan.refused` finding. Act on the codes, not on the sentences.

On a static site (`cramera-export-site --plugin NAME`) the plugin's browser files are
copied, but its routes do not exist. A plugin that wants to show something there
reads files instead, as the questions plugin reads each bundle's
`recorded_answers.json`.

## Testing the browser side

`cramera.testing` runs a plugin's Node tests against the viewer's modules, resolved
as the viewer serves them:

```python
# test/test_browser_modules.py of the plugin
from pathlib import Path
from cramera.testing.browser_tests import PluginBrowserTests

def test_the_browser_modules_pass_their_tests():
    result = PluginBrowserTests(
        plugin_web=Path(__file__).parent.parent / "src" / "cramera_laboratory" / "web",
        tests=Path(__file__).parent / "js",
    ).run()
    assert result.returncode == 0, result.stdout + result.stderr
```

Tests import the viewer's modules as `cramera-viewer/...` and the shared fake DOM as
`cramera-testing/fake-document.mjs`, and the plugin's own modules by their path. Put
a `package.json` with `"type": "module"` in the plugin's web directory, so Node reads
its files as ES modules.
