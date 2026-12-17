/**
 * The plan builder in the viewer's scene page: a side panel that shows the plan of a
 * replayed recording as the builder's step cards, with every parameter and constraint
 * each step was recorded with, following the playhead; the robot profile's twin offered
 * as the world the page shows when its address names no scene; and *Build a plan* as
 * the page's next step.
 */

import {
  ExecutorKind,
  PlanBuilderCatalogKey,
  PlanBuilderFile,
  PlanBuilderName,
  RobotProfileKey,
  RobotSync,
  RunMode,
  RunState,
  RunStatusKey,
  SceneKey,
  SceneStagingKey,
  Serving,
  ViewerEvent,
  ViewerInfoKey,
} from '../../protocol.js';
import { WorldOffer } from '../../app/plugin-modules.js';
import { SidePanel } from '../../panels/panel-host.js';
import { BuilderTopic, PlanBuilderApi } from './builder/builder-api.js';
import { RecordedPlanView } from './builder/recorded-plan-view.js';
import { layoutOf } from './builder/environment-layout.js';
import { FurnitureArranger, movableBodiesOf } from './furniture-arranger.js';
import { RobotPanel, RobotPanelName } from './robot-panel.js';

/**
 * The panel's tab text.
 */
export const PANEL_TITLE = 'Plan View';

/**
 * The frame a newly shown recording is at.
 */
const FIRST_FRAME = 0;

/**
 * The stylesheet of the step cards, next to this module.
 */
const STEPS_STYLESHEET = new URL(PlanBuilderFile.STEPS_STYLESHEET, import.meta.url).href;

/**
 * The stylesheet of the plan builder's parts of the scene page, next to this module.
 */
const SCENE_STYLESHEET = new URL('scene.css', import.meta.url).href;

/**
 * The scene page's next step, which opens the plan builder.
 */
export const NEXT_STEP_TEXT = 'Build a plan →';

/**
 * The plan builder's page, next to this module.
 */
const BUILDER_PAGE = new URL(PlanBuilderFile.PAGE, import.meta.url).href;

/**
 * What the scene page says about the twin it shows, in the person's words.
 */
export const TwinText = Object.freeze({
  /**
   * @param {string} robot The robot's label.
   * @returns {string} What the page says while the twin is loaded.
   */
  waiting: (robot) => `Loading ${robot} and its world. The first time this takes up to a minute.`,
  /**
   * @param {string} robot The robot's label.
   * @returns {string} What the page says while it shows the twin.
   */
  staged: (robot) => `${robot} and its world, as plans start from it. Nothing moves here.`,
  /**
   * @param {string} robot The robot's label.
   * @param {string|null} sync How the robot syncs its objects, a `RobotSync`, or null.
   * @returns {string} What the page says while it shows the twin of the real robot it is
   *   attached to, which holds no objects: the robot's perception finds them.
   */
  attached: (robot, sync) =>
    `${robot} and its world. ${
      sync === RobotSync.WORKSPACE
        ? 'No objects yet: scan the workspace in the Plan Builder.'
        : sync === RobotSync.VIEW
          ? 'No objects yet: use Look from here in the Plan Builder.'
          : "No objects are shown: the real robot's camera finds them when a plan runs."
    } Nothing moves here.`,
  RUNNING: 'Following the run started in the Plan Builder.',
  ENDED: 'This view is no longer updated; it shows the last state. Open Scene again to load the world.',
});

// %% the twin

/**
 * How often, in milliseconds, the scene page asks whether the staged twin's world is
 * published yet, before it follows the world.
 */
export const PUBLISHED_POLL_INTERVAL = 500;

/**
 * @param {PlanBuilderApi} api The plan builder's routes.
 * @param {Object} run The `RunStatus` the staging answered.
 * @param {function(number): Promise<void>} wait Waits a number of milliseconds.
 * @returns {Promise<void>} Settles once the staged demo's world is published or the demo
 *   no longer runs, so the scene page asks the publisher nothing while it builds its
 *   world, which the viewer would refuse each time.
 */
async function publishedWorld(api, run, wait) {
  let status = run;
  while (status[RunStatusKey.STATE] === RunState.RUNNING && status[RunStatusKey.PUBLISHED] === false) {
    await wait(PUBLISHED_POLL_INTERVAL);
    // the page then follows the world at once, as it did before it could wait for it
    status = await api.runStatus().catch((error) => {
      console.warn('Whether the twin\'s world is published could not be read; following it now:', error);
      return null;
    });
    if (status === null) return;
  }
}

/**
 * Offer the scene page the robot profile's twin; a deployment without a profile offers
 * none.
 * @param {import('../../app/plugin-modules.js').WorldOffers} worlds The worlds offered
 *   to the scene page.
 * @param {PlanBuilderApi} api The plan builder's routes.
 * @param {Promise<Object>=} catalog The plan builder's catalog, once read.
 * @param {function(number): Promise<void>=} wait Waits a number of milliseconds.
 */
export function offerTwin(worlds, api, catalog = api.catalog(), wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds))) {
  worlds.offer(async () => {
    const profile = (await catalog)[PlanBuilderCatalogKey.PROFILE];
    if (!profile) return null;
    const robot = profile[RobotProfileKey.LABEL];
    const staging = await api.stageScene();
    const staged = staging[SceneStagingKey.RUN][RunStatusKey.MODE] === RunMode.STAGE;
    // attached to the real robot, the twin holds no objects until a sync finds them
    const attached = Object.values(profile[RobotProfileKey.EXECUTORS] ?? {}).includes(ExecutorKind.REAL);
    const shown = attached ? TwinText.attached(robot, profile[RobotProfileKey.SYNC] ?? null) : TwinText.staged(robot);
    const published = () => publishedWorld(api, staging[SceneStagingKey.RUN], wait);
    return new WorldOffer(staging[SceneStagingKey.LIVE_URL], TwinText.waiting(robot), staged ? shown : TwinText.RUNNING, TwinText.ENDED, !staged, published, BuilderTopic.LIVE);
  });
}

/**
 * @param {Document} document The scene page's document.
 * @returns {HTMLAnchorElement} *Build a plan*, the scene page's next step.
 */
export function nextStep(document) {
  const link = document.createElement('a');
  link.className = 'primary next-step';
  link.href = BUILDER_PAGE;
  link.textContent = NEXT_STEP_TEXT;
  return link;
}

// %% panel

export class PlanBuilderPanel {
  /**
   * Removes the panel's subscriptions again.
   * @type {Array<function(): void>}
   */
  #subscriptions = [];

  /**
   * The plan of the replayed recording.
   * @type {RecordedPlanView}
   */
  #recorded;

  /**
   * Asks the viewer for a frame of the recording; does nothing until connected.
   * @type {function(number): void}
   */
  #requestFrame = () => {};

  /**
   * The panel's element.
   * @type {HTMLElement}
   */
  element;

  /**
   * @param {Document} document The viewer's document.
   */
  constructor(document) {
    this.element = document.createElement('section');
    const heading = document.createElement('h2');
    heading.textContent = PANEL_TITLE;
    this.#recorded = new RecordedPlanView(document, (frame) => this.#requestFrame(frame));
    this.element.append(heading, this.#recorded.element);
  }

  /**
   * Show the plan of a loaded scene; the panel comes to the front when the scene is a
   * recording of a plan.
   * @param {Object} scene The loaded scene, with its `description`.
   * @param {function(): void} bringForward Shows this panel.
   */
  showRecording(scene, bringForward) {
    this.#recorded.show(scene.description[SceneKey.PLAN_TREES] ?? []);
    if (!this.#recorded.hasPlan()) return;
    this.#recorded.showFrame(FIRST_FRAME);
    bringForward();
  }

  /**
   * Follow the scene the viewer shows and its playhead.
   * @param {import('../../core/event-bus.js').EventBus} bus The viewer's event bus.
   * @param {import('../../panels/panel-host.js').PanelHost} panels The viewer's side panels.
   */
  connect(bus, panels) {
    this.#unsubscribe();
    this.#requestFrame = (frame) => bus.publish(ViewerEvent.FRAME_REQUESTED, frame);
    this.#subscriptions = [
      bus.subscribe(ViewerEvent.SCENE_LOADED, (scene) => this.showRecording(scene, () => panels.show(PlanBuilderName.PLUGIN))),
      bus.subscribe(ViewerEvent.FRAME_CHANGED, (frame) => this.#recorded.showFrame(frame)),
    ];
  }

  /**
   * Stop following the shown scene and remove the listeners of the recorded plan.
   */
  dispose() {
    this.#unsubscribe();
    this.#recorded.dispose();
  }

  /**
   * Remove the panel's subscriptions.
   */
  #unsubscribe() {
    for (const unsubscribe of this.#subscriptions) unsubscribe();
    this.#subscriptions = [];
    this.#requestFrame = () => {};
  }
}

// %% moving furniture

/**
 * Offer *Move furniture* among the scene page's actions when the robot profile lets a
 * person move bodies of its environment; the arranger takes each scene the page shows.
 * @param {import('../../app/plugin-modules.js').PluginContext} context What the viewer offers.
 * @param {Document} document The scene page's document.
 * @param {PlanBuilderApi} api The plan builder's routes.
 * @param {Promise<Object>} catalog The plan builder's catalog, once read.
 * @returns {Promise<FurnitureArranger|null>} The arranger, or null where nothing may move.
 */
export async function offerArranging(context, document, api, catalog) {
  let shown = null;
  const unsubscribe = context.bus.subscribe(ViewerEvent.SCENE_LOADED, (scene) => { shown = scene; });
  const answer = await catalog;
  const profile = answer[PlanBuilderCatalogKey.PROFILE] ?? null;
  const environment = profile?.[RobotProfileKey.ENVIRONMENT] ?? null;
  const movable = movableBodiesOf(profile);
  unsubscribe();
  if (!context.view || !environment || !movable.any) return null;
  const arranger = new FurnitureArranger(document, context.view, api, environment, movable, layoutOf(answer[PlanBuilderCatalogKey.LAYOUTS], environment));
  const next = context.actions?.querySelector?.('.next-step') ?? null;
  if (next) next.before(arranger.button);
  else context.actions?.append(arranger.button);
  const show = (scene) => arranger.showModels(scene.models?.environmentModels?.() ?? [], (scene.objects?.keys?.() ?? []).map((key) => scene.objects.holderOf(key)));
  if (shown) show(shown);
  context.bus.subscribe(ViewerEvent.SCENE_LOADED, show);
  return arranger;
}

// %% registration

/**
 * Add the plan view's panel and the step cards' stylesheet to the viewer, offer the
 * scene page the twin and put *Build a plan* among its actions.
 * @param {import('../../app/plugin-modules.js').PluginContext} context What the viewer offers.
 * @param {Document=} document The viewer's document.
 * @param {function(string, Object=): Promise<Response>=} fetch Fetches a URL.
 * @returns {PlanBuilderPanel} The panel.
 */
export function register(context, document = globalThis.document, fetch = globalThis.fetch?.bind(globalThis)) {
  const stylesheet = (href) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    document.head.append(link);
  };
  stylesheet(STEPS_STYLESHEET);
  const panel = new PlanBuilderPanel(document);
  panel.connect(context.bus, context.panels);
  context.panels.add(new SidePanel(PlanBuilderName.PLUGIN, PANEL_TITLE, panel.element));
  context.actions?.append(nextStep(document));
  // a static site has no plan builder routes to ask, and so no twin
  if (!context.worlds || context.info?.[ViewerInfoKey.SERVING] === Serving.STATIC) return panel;
  stylesheet(SCENE_STYLESHEET);
  const api = new PlanBuilderApi(fetch, context.api.url(''));
  const catalog = api.catalog();
  const robot = new RobotPanel(document, context.bus);
  context.panels.addTab(new SidePanel(RobotPanelName.IDENTITY, RobotPanelName.TITLE, robot.element));
  // a catalog that cannot be read fails the offered twin, which the scene page reports
  catalog.then((answer) => robot.showProfile(answer[PlanBuilderCatalogKey.PROFILE] ?? null));
  offerTwin(context.worlds, api, catalog);
  offerArranging(context, document, api, catalog);
  return panel;
}
