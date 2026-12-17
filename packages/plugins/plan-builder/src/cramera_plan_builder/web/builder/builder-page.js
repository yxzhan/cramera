/**
 * The builder page: lays out the plan's robots, actions, objects and constraints, the
 * steps, the 3D view and the demo controls, and connects them to the plan, the plan
 * builder's routes and the live publisher a started demo publishes on.
 *
 * Once a plan performs, the plan column shows the run view in place of the editable
 * steps until the person goes back to editing: each step's state, attempt, arm and
 * monitors, the perceived objects, the latest camera image and the run log, from the
 * events the run reports; the 3D view shows the live robot and objects as the run's world
 * holds them, read from the live publisher, the seam a real robot's joint states feed.
 * Without a run's world, the robot whose plan is edited stands in the posture the real
 * robot's drivers report, which the plan builder mirrors while attached to it.
 */

import {
  DemoSourceKey,
  DetectionGrounding,
  EnvironmentAnnotationsKey,
  IndexEntryKey,
  LoadedEnvironmentKey,
  UrdfFolderKey,
  ObjectPosesKey,
  LiveInfoKey,
  LivePlanKey,
  LivePlanNodeKey,
  PerceptionImageKey,
  PlanBuilderCatalogKey,
  PlanBuilderPageParameter,
  PlanKey,
  PlannedObjectKey,
  PlannedRobotKey,
  PlanRecordKey,
  PlanStepKey,
  PlanSummaryKey,
  RobotInstanceKey,
  ArmReportKey,
  RobotPostureKey,
  RobotProfileKey,
  RobotSync,
  PerceptionSettingsKey,
  RuntimeCheck,
  PlanTemplateKey,
  ExecutorKind,
  RunMode,
  RunState,
  RunStatusKey,
  SavedDemoKey,
  SceneScanKey,
  StepConstraintKey,
  StepValidationKey,
  StepVerdict,
  ValidationReportKey,
  ConstraintObservationKey,
  ConstraintTextKey,
  SurfaceKey,
  SurfacesKey,
  GoalEditorKey,
  GoalEditorListKey,
  LiveRoute,
  SharedPlanAuthor,
  SharedPlanKey,
  SharedValidationKey,
} from '../../../protocol.js';
import { showBusy } from '../../../core/busy.js';
import { PageStatus } from '../../../core/page-status.js';
import { liveTopic } from '../../../core/updates.js';
import { BuilderTopic, RequestRefused } from './builder-api.js';
import { seenImageFigures } from './seen-images.js';
import { ConstraintSentences, ConstraintsView } from './constraints-view.js';
import { layoutOf } from './environment-layout.js';
import { DomEvent, Elements, PlanAction, showText } from './elements.js';
import { FreePlace } from './free-place.js';
import { turnedBy } from './surface-place.js';
import { TurnKey } from '../furniture-arranger.js';
import { GoalEditorChooser } from './goal-chooser.js';
import { GoalMode, GoalModeText, stepCount } from './goal-mode.js';
import { LiveNames } from './live-client.js';
import { ObjectPictures } from './object-pictures.js';
import { ObjectsView } from './objects-view.js';
import { SyncText, syncObjects, unseenInLatestLook } from './object-sync.js';
import { LEGEND, MarkerKind, PlanSceneListeners, SceneOverlay, Selection } from './plan-scene.js';
import { HistoryShortcut, HistoryTravel, PlanHistory, describeChange, editsText, historyShortcut } from './plan-history.js';
import { PlanRefused, PlanState } from './plan-state.js';
import { PlanPose, PoseIndex } from './poses.js';
import { EnvironmentView, RobotsView } from './robots-view.js';
import { PollInterval } from '../../../live/live-session.js';
import { RunProgress, RunView, withoutStopTraceback } from './run-view.js';
import { SafetyBannerState, SafetyStopBanner } from './safety-stop.js';
import { FlowFacts, FlowRequest, READY, Tone, cutOffOutcome, flowStatus, runOutcome } from './flow-status.js';
import { REASON_TEXTS, StepsView, stepParameters } from './steps-view.js';
import { CHECKED_PATH_TITLE, PreviewFeed, SHOW_CHECKED_PATH } from './validation-preview.js';

/**
 * How often a started demo and its live world are asked for their state, in
 * milliseconds.
 */
export const POLL_INTERVAL = 1000;

/**
 * How often, in milliseconds, the page asks whether a demo started while it follows
 * none: nothing it shows changes meanwhile but by its own requests, which it answers at
 * once, so it asks rarely, for a run started from elsewhere, such as the scene page.
 */
export const IDLE_POLL_INTERVAL = 5000;

/**
 * How often, in milliseconds, the page asks for the motion of the validation it waits
 * for while the update stream is not open.
 */
export const PREVIEW_POLL_INTERVAL = 250;

/**
 * The reads of the live world the page follows while a run publishes one: the parts
 * besides the 3D view, read with the run, and the robots and objects the 3D view moves.
 */
const WORLD_PARTS = Object.freeze([LiveRoute.INFO, LiveRoute.OBJECTS, LiveRoute.PLAN, LiveRoute.SURFACES]);
const MOVING_PARTS = Object.freeze([LiveRoute.ROBOTS, LiveRoute.CAPTURED_OBJECTS]);

/**
 * The longest wait, in milliseconds, between two polls of a plan builder that does not
 * answer: each poll it did not answer doubles the wait, from `POLL_INTERVAL` on, and
 * nothing else is asked of it meanwhile.
 */
export const UNANSWERED_POLL_LIMIT = 5000;

/**
 * How far, in metres, a live object may lie from its pose in the plan before the scene
 * counts as changed since the plan's validation.
 */
export const SCENE_TOLERANCE = 0.02;

/**
 * The storage key of the robot model the person used last, which a robot is added as.
 */
export const ROBOT_MODEL_KEY = 'cramera.plan-builder.robot-model';

/**
 * The storage key of the folder the URDF picker showed last, which it opens on again.
 */
export const URDF_FOLDER_KEY = 'cramera.plan-builder.urdf-folder';

/**
 * The storage key of the plan as the page showed it last, `{identifier, document,
 * saved, template}`: the identity it was saved under, or null, the plan, the plan as it
 * was last saved, opened or started, and the template the person started it from, or
 * null. A page loaded again without a plan named in its query shows it, so a reload or
 * a second tab keeps the plan, as `restoresDraft` decides.
 */
export const DRAFT_KEY = 'cramera.plan-builder.draft';

/**
 * @param {{identifier: (string|null), document: Object, saved: (string|null|undefined),
 *   template: (string|null|undefined)}} draft A draft as `DRAFT_KEY` keeps it.
 * @returns {boolean} Whether a page loaded again shows the draft rather than a new plan,
 *   a copy of the twin: only a draft holding the person's work, a plan they saved or
 *   opened, a template they picked, or a plan they changed since it was started. An
 *   untouched new plan, such as an empty one kept before plans started from the twin,
 *   or an untouched template plan kept before the page remembered the person picked it,
 *   would only hide the twin the scene page shows, and is not restored.
 */
export function restoresDraft(draft) {
  if (!draft?.document) return false;
  if (draft.identifier || draft.template) return true;
  return draft.saved !== JSON.stringify(draft.document);
}

/**
 * @param {Object|null} profile The robot profile the viewer is configured with, or null.
 * @returns {string} The storage key of the draft of a page configured with the profile:
 *   one draft per robot and environment a profile configures, so a page restarted with
 *   another profile starts afresh rather than with the plan left for another robot, and
 *   finds that plan again once restarted with its profile.
 */
export function draftKey(profile) {
  const robot = profile?.[RobotProfileKey.ROBOT];
  if (!robot) return DRAFT_KEY;
  return `${DRAFT_KEY}.${robot}.${profile[RobotProfileKey.ENVIRONMENT] ?? ''}`;
}

/**
 * The class of the page's main area while a goal editor is open.
 */
const GOAL_MODE_CLASS = 'goal-mode';

/**
 * The choice of the saved plans' select that opens none.
 */
const OPEN_PROMPT = Object.freeze({ value: '', label: 'Open a saved plan…' });

/**
 * The first option of the template choice, which starts no plan.
 */
const TEMPLATE_PROMPT = Object.freeze({ value: '', label: 'Start from a template…' });

/**
 * @param {string} name A plan's name, as a template's plan names it: an identifier such
 *   as `red_yellow_blue_tower`.
 * @returns {string} The name as people read it: `Red yellow blue tower`.
 */
export function templateLabel(name) {
  const words = name.replace(/[_-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The keys that move through a select's choices without opening it, which in some
 * browsers change its value at once, as typing a choice's first letter does; a choice
 * browsed to with them is taken only once the person presses Enter.
 */
const BROWSING_KEYS = Object.freeze(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']);

/**
 * The key that takes the choice a select was browsed to.
 */
const CHOOSING_KEY = 'Enter';

/**
 * The keys the confirmation of a plan's replacement answers: Escape keeps editing, Tab
 * moves between its buttons and stays among them.
 */
const ConfirmKey = Object.freeze({ KEEP: 'Escape', NEXT: 'Tab' });

/**
 * What a select browsed by keyboard says of the choice it shows.
 */
const BROWSING_HINT = 'Press Enter to take this choice.';

/**
 * Where the browser keeps whether the palette offers every native action.
 */
export const DEVELOPER_MODE_KEY = 'cramera.plan-builder.developer-mode';

/**
 * The run states in which the demo's process still runs and only Stop ends it.
 */
const ACTIVE_STATES = Object.freeze([RunState.RUNNING, RunState.SAVING]);

/**
 * The run states in which the live world is published.
 */
const LIVE_STATES = Object.freeze([RunState.RUNNING]);

/**
 * How many characters a failure the status area shows may have; the output behind it
 * goes to the run output.
 */
export const FAILURE_LENGTH_LIMIT = 400;

/**
 * How many missing meshes a loaded environment's message names.
 */
export const NAMED_MISSING_MESHES = 3;

/**
 * The classes of the row holding the run on the robot alone, apart from the validation
 * and the simulated runs.
 */
export const ROBOT_RUN_ROW = 'button-row robot-actions';

/**
 * What the page says of the validation of a plan a run on the real robot took it away
 * from as it started, while the run goes on.
 */
export const VALIDATED_FOR_THIS_RUN = 'Validated for this run only.';

/**
 * What the page says once a run on the real robot ended with the plan unchanged: the
 * run used its validation, so the next run needs a new one.
 */
export const VALIDATION_USED = 'The last run used this validation; validate again.';

/**
 * What Undo and Redo name the changes the page makes itself rather than an edit of the
 * person's, which they cannot tell from the change alone.
 */
export const PageChange = Object.freeze({
  KEEP_OBJECTS: 'Keep the objects where the run left them',
  CONTINUE_FROM_RUN: 'Continue from where the run left the robot and the objects',
  CAPTURE: 'Capture the live poses',
  SCAN: 'Fill the objects from the scan',
  SYNC: 'Take the objects the robot sees',
});

/**
 * What the page says once it cancelled a validation as the plan changed while it ran.
 */
export const VALIDATION_CANCELLED = 'Validation cancelled: the plan changed.';

/**
 * What the page says while it shows the plan an agent works on, and when it asks.
 */
export const AgentText = Object.freeze({
  EDITING: 'An agent is editing this plan. Its changes show here as it makes them, and it sees your edits.',
  CHANGED_UNSAVED: 'An agent changed this plan, and your changes are not saved.',
  CHANGED: 'An agent changed this plan.',
  KEEP: 'Keep my plan',
  TAKE: 'Take the agent\'s plan',
  NOT_SHARED: 'The agent could not be shown your changes',
  VALIDATION_ENDED: 'The agent\'s validation ended without a report.',
});

/**
 * The buttons of the question before a plan with unsaved changes is replaced.
 */
const REPLACE_LABELS = Object.freeze({ keep: 'Keep editing', replace: 'Replace and lose the changes' });

/**
 * What the page says once the plan builder no longer holds the validation the page
 * shows, which it keeps in memory only: after a restart, or once another plan was
 * validated since.
 */
export const VALIDATION_LOST = 'Validation lost: the plan builder restarted or validated another plan. Validate again.';

/**
 * The HTTP status of a request the plan builder refuses as it conflicts with its state,
 * such as a run of a plan it holds no validation of.
 */
const CONFLICT_STATUS = 409;

/**
 * The label beside the run controls of a robot profile whose runs check leniently what
 * the camera perceives, and what it says when pointed at. A step goes ahead where the
 * plan expects its object: where the plan was validated, or, once the step was planned
 * again where the object was found, there.
 */
export const LENIENT_CHECK = Object.freeze({
  LABEL: 'Goes ahead if the camera misses an object',
  TITLE: 'A step whose object the camera does not confirm goes ahead where the plan expects it.',
});

/**
 * Why "Start live scene" is not offered while a live scene runs.
 */
export const LIVE_SCENE_RUNS = 'The live scene runs already; Simulate runs the plan in it.';

/**
 * The labels of the buttons starting a simulated run, by their `RunMode` value: what
 * each runs, in the person's words.
 */
export const RUN_LABELS = Object.freeze({
  [RunMode.STAGE]: 'Start live scene',
  [RunMode.PERFORM]: 'Simulate (no physics)',
  [RunMode.SIMULATE]: 'Simulate with physics',
});

/**
 * How each run mode executes the plan unless the robot profile names another executor,
 * as the plan builder's `DEFAULT_EXECUTORS` say.
 */
const DEFAULT_EXECUTORS = Object.freeze({ [RunMode.PERFORM]: ExecutorKind.KINEMATIC, [RunMode.SIMULATE]: ExecutorKind.PHYSICS });

/**
 * The executors that run a plan in a physical simulation.
 */
const PHYSICAL_EXECUTORS = new Set([ExecutorKind.PHYSICS, ExecutorKind.PERCEIVED_PHYSICS]);

/**
 * What a run button says when pointed at, by the `ExecutorKind` its run executes with:
 * what runs, and whether the robot moves.
 */
export const EXECUTOR_TITLES = Object.freeze({
  [ExecutorKind.KINEMATIC]: 'No physics: shows the motions, not whether grasps hold.',
  [ExecutorKind.PHYSICS]: 'MuJoCo physics: objects can slip or fall.',
  [ExecutorKind.PERCEIVED_PHYSICS]: 'MuJoCo physics with a simulated camera.',
  [ExecutorKind.REAL]: 'Keep the emergency stop at hand.',
});

/**
 * @param {string} robot The robot's name.
 * @param {Array<string>} objects The identities of the objects the robot holds when the
 *   plan starts, as a run left them in its grippers.
 * @param {boolean} physical Whether that run ran with physics.
 * @returns {string} The note beside the run buttons that a run of the other kind may
 *   not hold the objects as that run did: without physics the fingers close through an
 *   object, which a physics start then pushes out; with physics friction holds it.
 */
export function heldModeNote(robot, objects, physical) {
  const names = objects.map((identifier) => `the ${identifier.replaceAll('_', ' ')}`);
  const held = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  const them = names.length === 1 ? 'it' : 'them';
  const risk = physical ? `Running without physics may hold ${them} differently.` : `Running with physics may drop ${them}.`;
  return `${robot} holds ${held} from a run ${physical ? 'with' : 'without'} physics. ${risk}`;
}

/**
 * What the button starting the live scene says when pointed at, while the scene is
 * simulated.
 */
export const STAGE_TITLE = 'Simulates the plan\'s world live to place objects and capture poses; no plan runs.';

/**
 * What the task field says: it describes the plan for people, and nothing reads it to
 * decide what the robot does.
 */
export const TASK_HINT = Object.freeze({
  PLACEHOLDER: 'A note for people, e.g. stack the cubes',
  TITLE: 'For people only; the robot ignores it.',
});

/**
 * What each button of the 3D view's tools does, shown as its tooltip, by its
 * `PlanAction` value.
 */
export const TOOL_TITLES = Object.freeze({
  [PlanAction.CONTINUE_FROM_RUN]: 'Start the plan with the robot and the objects where the run left them, holding what it held (Undo takes them back).',
  [PlanAction.CAPTURE]: 'Write the live scene\'s poses into the plan.',
  [PlanAction.FRAME]: 'Fit the plan into the 3D view.',
  [PlanAction.WRITE_DEMO]: 'Save the plan\'s Python script to the demos folder.',
});

/**
 * @param {string} label The loaded environment's name for people.
 * @param {Array<string>} missing The mesh references that resolved to no file.
 * @returns {string} What the page says about the loaded environment.
 */
export function loadedMessage(label, missing) {
  if (missing.length === 0) return `Loaded ${label}.`;
  const named = missing.slice(0, NAMED_MISSING_MESHES).join(', ');
  const more = missing.length > NAMED_MISSING_MESHES ? ', …' : '';
  return `Loaded ${label}; missing meshes: ${named}${more}`;
}

/**
 * @param {Object} report A `ValidationReport`.
 * @param {Array<Object>} steps The steps of the validated robot, in order.
 * @param {function(Object): string} label Names a step as its card does.
 * @returns {string} What the page says about the validation: that it passed and how
 *   many steps are assumed, or the first step that fails and why: what the validation
 *   found, as the step's card shows it, else the kind of failure.
 */
export function validationMessage(report, steps, label) {
  const validations = report[ValidationReportKey.STEPS];
  const seconds = `${report[ValidationReportKey.SECONDS].toFixed(1)} s`;
  const failure = validationFailure(report, steps, label);
  if (failure !== null) return failure.detailed ? `Validation failed ${failure.text} (${seconds})` : `Validation failed ${failure.text} (${seconds}).`;
  const assumed = validations.filter((step) => step[StepValidationKey.VERDICT] === StepVerdict.ASSUMED).length;
  const note = assumed ? ` ${assumed === 1 ? '1 step' : `${assumed} steps`} not seen by the camera; checked in the run.` : '';
  return `Validated in ${seconds}.${note}`;
}

/**
 * @param {Object} report A `ValidationReport`.
 * @returns {boolean} Whether every step was valid, or assumed and checked in the run.
 */
function reportPasses(report) {
  return report[ValidationReportKey.STEPS].every((step) => [StepVerdict.VALID, StepVerdict.ASSUMED].includes(step[StepValidationKey.VERDICT]));
}

/**
 * @param {Object} report A `ValidationReport`.
 * @param {Array<Object>} steps The steps of the plan validated.
 * @param {function(Object): string} label The label of a step.
 * @returns {{text: string, detailed: boolean}|null} Where and why the plan failed its
 *   validation, as "at step 2: out of reach", and whether that is the planner's own
 *   detail; null when no step failed.
 */
export function validationFailure(report, steps, label) {
  const failed = report[ValidationReportKey.STEPS].find((step) => step[StepValidationKey.VERDICT] === StepVerdict.FAILED);
  if (!failed) return null;
  const position = steps.findIndex((step) => step[PlanStepKey.IDENTIFIER] === failed[StepValidationKey.STEP]);
  const detail = (failed[StepValidationKey.DETAIL] ?? '').split('\n').map((line) => line.trim()).filter(Boolean).join(' ');
  if (detail && position >= 0) return { text: `at step ${position + 1} (${label(steps[position])}): ${detail}`, detailed: true };
  return { text: `at step ${position + 1}: ${REASON_TEXTS[failed[StepValidationKey.REASON]] ?? 'it did not succeed'}`, detailed: false };
}

/**
 * @param {Object} scan A `SceneScan`.
 * @returns {string} What the page says about the scan: how many objects the plan holds,
 *   whether they were seen or assumed from the twin, and how many found objects no
 *   model matches.
 */
export function scanMessage(scan) {
  const count = scan[SceneScanKey.OBJECTS].length;
  const objects = count === 1 ? '1 object' : `${count} objects`;
  const source = scan[SceneScanKey.GROUNDING] === DetectionGrounding.ASSUMED ? 'assumed, as the camera does not see the table' : 'seen by the camera';
  const unrecognized = scan[SceneScanKey.UNRECOGNIZED];
  const left = unrecognized > 0 ? ` ${unrecognized} unrecognized.` : '';
  return `Scanned: ${objects}, ${source}.${left}`;
}

/**
 * @param {string} request What the person asked for, as the subject of a sentence.
 * @param {Error} error Why it failed.
 * @returns {string} What the page says about it: the plan builder's reason for a
 *   refusal, else that the request got no answer, as when the connection dropped.
 */
export function failureMessage(request, error) {
  const message = error instanceof RequestRefused ? error.message : `${request} got no answer (${error.message}).`;
  return message.length <= FAILURE_LENGTH_LIMIT ? message : `${message.slice(0, FAILURE_LENGTH_LIMIT - 1)}…`;
}

/**
 * What the 3D view shows, kept in its label's `data-mode`.
 */
export const ViewMode = Object.freeze({ PLAN: 'plan', SIMULATION: 'simulation', REAL: 'real', RESULT: 'result' });

/**
 * What the 3D view's label says while it shows where a simulated run left the objects.
 */
export const RUN_RESULT_VIEW = 'Where the run left the objects';

/**
 * The button that starts the plan with its robots and objects where a simulated run
 * left them.
 */
export const CONTINUE_FROM_RUN = 'Continue from here';

/**
 * What the page says once a run that moved objects ended: a simulated run leaves the
 * plan's objects where they started, so the plan runs again as it was; a run on the
 * real robot moved the real objects, so the plan's objects follow them.
 */
export const RunResultText = Object.freeze({
  SIMULATED: `The plan's robot and objects stay where they started, so the plan can run again; the 3D view shows where the run left them. "${CONTINUE_FROM_RUN}" starts the plan there.`,
  REAL: 'The robot moved the objects: the plan\'s objects now stand where the run left them. Undo takes them back.',
});

/**
 * @param {Object} facts What decides the view:
 * @param {boolean} facts.published Whether a run publishes its world.
 * @param {boolean} [facts.starting] Whether a run goes whose world is not published yet,
 *   as while it builds its world and grounds its plan.
 * @param {boolean} [facts.result] Whether the view shows where a simulated run that
 *   ended left the objects.
 * @param {string|null} facts.mode The `RunMode` of the run.
 * @param {boolean} facts.real Whether the robot run mode moves the real robot.
 * @param {boolean} facts.mirroring Whether the robot stands in the posture the real
 *   robot's drivers report.
 * @returns {{mode: string, text: string}} What the 3D view shows, as a `ViewMode` and
 *   as its label says.
 */
export function viewMode(facts) {
  if (!facts.published && facts.result) return { mode: ViewMode.RESULT, text: RUN_RESULT_VIEW };
  if (!facts.published) {
    if (facts.starting) return { mode: ViewMode.PLAN, text: 'Starting the run…' };
    return { mode: ViewMode.PLAN, text: facts.mirroring ? 'Not running (real)' : 'Not running' };
  }
  if (facts.mode === RunMode.ROBOT && facts.real) return { mode: ViewMode.REAL, text: 'Real robot (live)' };
  return { mode: ViewMode.SIMULATION, text: facts.mode === RunMode.STAGE ? 'Simulation (live scene)' : 'Simulation (live)' };
}

/**
 * @param {Array<Object>} surfaces Surfaces or annotations, each with a type and a name.
 * @returns {Map<string, Array<string>>} Their names by type.
 */
function namesByType(surfaces) {
  const byType = new Map();
  for (const surface of surfaces) byType.set(surface[SurfaceKey.TYPE], [...(byType.get(surface[SurfaceKey.TYPE]) ?? []), surface[SurfaceKey.NAME]]);
  return byType;
}

// %% environment

/**
 * What the page needs of the browser.
 */
export { BuilderTopic };

export class BuilderEnvironment {
  /**
   * @param {Object} parts The parts, by name: `document`, `api` (a `PlanBuilderApi`),
   *   `live` (makes a `LiveClient` for a base URL), `storage` (a `Storage`), `query`
   *   (the page's `URLSearchParams`), `createScene` (builds a `PlanScene` in a container
   *   with listeners, or null without WebGL), `timer` (`repeat(callback, interval)`
   *   answering a handle, `cancel(handle)`) and, optionally, `clock` (answers the time in
   *   milliseconds; `Date.now` by default), `window` (the page's window, which asks
   *   before the page is left with unsaved changes; null by default), `pageShown`
   *   (whether the top bar links a page, by its identity; every page by default) and
   *   `snapshot` (renders an object model's picture as a PNG data URL, or null when the
   *   browser cannot render; null by default), `importModule` (imports a browser module
   *   by its URL, a goal editor's; `import()` by default) and `sdk` (the plugin SDK a
   *   goal editor is handed; empty by default) and `updates` (the viewer's update
   *   stream, `UpdateStream`; null by default, which asks for every change).
   */
  constructor(parts) {
    /**
     * The page's document.
     * @type {Document}
     */
    this.document = parts.document;
    /**
     * The plan builder's routes.
     * @type {import('./builder-api.js').PlanBuilderApi}
     */
    this.api = parts.api;
    /**
     * Makes the client of a live publisher.
     * @type {function(string): import('./live-client.js').LiveClient}
     */
    this.live = parts.live;
    /**
     * The browser's storage.
     * @type {Storage}
     */
    this.storage = parts.storage;
    /**
     * The page's query parameters.
     * @type {URLSearchParams}
     */
    this.query = parts.query;
    /**
     * Builds the 3D view, or null when the browser cannot show one.
     * @type {(function(HTMLElement, PlanSceneListeners): import('./plan-scene.js').PlanScene)|null}
     */
    this.createScene = parts.createScene;
    /**
     * Calls a callback repeatedly.
     * @type {{repeat: function(function(): void, number): *, cancel: function(*): void}}
     */
    this.timer = parts.timer;
    /**
     * Answers the time in milliseconds, which the status area counts waits with.
     * @type {function(): number}
     */
    this.clock = parts.clock ?? (() => Date.now());
    /**
     * The page's window, or null.
     * @type {EventTarget|null}
     */
    this.window = parts.window ?? null;
    /**
     * Whether the top bar links a page, by its identity, so the page points only at
     * pages the product offers.
     * @type {function(string): boolean}
     */
    this.pageShown = parts.pageShown ?? (() => true);
    /**
     * Renders an object model's picture as a PNG data URL, or null.
     * @type {(function(string): Promise<string>)|null}
     */
    this.snapshot = parts.snapshot ?? null;
    /**
     * Imports a browser module by its URL.
     * @type {function(string): Promise<Object>}
     */
    this.importModule = parts.importModule ?? ((url) => import(url));
    /**
     * The plugin SDK, `/sdk/v1/index.js`, which a goal editor is handed.
     * @type {Object}
     */
    this.sdk = parts.sdk ?? {};
    /**
     * The viewer's update stream, which delivers the run, the posture, the layouts
     * and a run's live world as they change; null to ask for them by their routes.
     * @type {import('../../../core/updates.js').UpdateStream|null}
     */
    this.updates = parts.updates ?? null;
  }
}

// %% page

/**
 * @param {Array<Object>} arms The `ArmReport` of each arm of a mirrored posture.
 * @returns {string|null} Which arms' drivers went silent and for how long, or null
 *   while every arm reads as live.
 */
export function postureSilence(arms) {
  if (arms.length === 0) return 'No joint states from the robot yet';
  const silent = arms.filter((arm) => !arm[ArmReportKey.LIVE]).map((arm) => {
    const name = arm[ArmReportKey.ARM].replaceAll('_', ' ');
    const age = arm[ArmReportKey.AGE_SECONDS];
    const since = age === undefined || age === null ? 'yet' : `for ${Math.ceil(age)} s`;
    return `${name[0].toUpperCase()}${name.slice(1)}: no joint states ${since}`;
  });
  return silent.length === 0 ? null : silent.join('; ');
}

export class BuilderPage {
  /**
   * What the page needs of the browser.
   * @type {BuilderEnvironment}
   */
  #environment;

  /**
   * Builds the page's frame and owns its listeners.
   * @type {Elements}
   */
  #elements;

  /**
   * The plan, once the catalog arrived.
   * @type {PlanState|null}
   */
  state = null;

  /**
   * The identity of the saved plan being edited, or null for a new plan.
   * @type {string|null}
   */
  #planIdentifier = null;

  /**
   * The plan as it was last saved, opened or started, as JSON text, which tells
   * whether it has unsaved changes; null when that is not known, as for a plan a reload
   * restored from an older page.
   * @type {string|null}
   */
  #baseline = null;

  /**
   * The sync whose changes the person is asked to confirm: what it leaves the objects as
   * and the objects, as JSON text, it was worked out from; null while none is asked.
   * @type {{result: import('./object-sync.js').SyncResult, before: string}|null}
   */
  #pendingSync = null;

  /**
   * Replaces the plan once the person confirms losing its unsaved changes, or null while
   * nothing waits for that.
   * @type {function(): void|null}
   */
  #pendingReplace = null;

  /**
   * Called when the person keeps their plan instead of the replacement asked about, or
   * null.
   * @type {function(): void|null}
   */
  #pendingKept = null;

  /**
   * The version of the shared plan the page knows, which it shows when it is an
   * agent's that came after the page opened.
   * @type {number}
   */
  #sharedVersion = 0;

  /**
   * Whether the page shows the plan an agent works on, so the person's edits are
   * shared back; from the first plan the agent shared after the page opened.
   * @type {boolean}
   */
  #sharing = false;

  /**
   * The agent's plan the page took last, as JSON text: edits beyond it are the
   * person's, which a new plan of the agent never replaces without asking.
   * @type {string|null}
   */
  #agentPlan = null;

  /**
   * The plan and identity the page shared or took last, as `#sharedKey` gives them.
   * @type {string|null}
   */
  #sharedSent = null;

  /**
   * The agent's validation the page followed last, by its `SharedValidationKey.SINCE`.
   * @type {number|null}
   */
  #followedValidation = null;

  /**
   * Settles the agent's validation the page follows now, or null.
   * @type {{since: number, resolve: function(Object): void, reject: function(Error): void}|null}
   */
  #agentAnswer = null;

  /**
   * The plan's changes Undo and Redo travel, cleared for another plan.
   * @type {PlanHistory}
   */
  #history = new PlanHistory();

  /**
   * What had the keyboard focus before the confirmation of a replacement took it, given
   * back when the confirmation closes; null when nothing had it.
   * @type {HTMLElement|null}
   */
  #focusBeforeConfirm = null;

  /**
   * The page's parts.
   * @type {Object}
   */
  #parts = {};

  /**
   * The 3D view, or null without WebGL.
   * @type {import('./plan-scene.js').PlanScene|null}
   */
  #scene = null;

  /**
   * The environment the 3D view shows.
   * @type {string|null|undefined}
   */
  #shownEnvironment = undefined;

  /**
   * The shown environment's semantic annotation names by their class, as a plan run
   * finds them.
   * @type {Map<string, Array<string>>}
   */
  #environmentAnnotations = new Map();

  /**
   * The live publisher started demos publish on.
   * @type {import('./live-client.js').LiveClient|null}
   */
  #live = null;

  /**
   * The demo process's last status.
   * @type {Object}
   */
  #run = { [RunStatusKey.STATE]: RunState.IDLE };

  /**
   * The banner of the safety stop of the demo started last.
   */
  #safetyBanner = new SafetyStopBanner();

  /**
   * What the live world showed last: its object keys, poses and plan statuses.
   * @type {{keys: Map<string, string>, objects: Map<string, Array<number>>, robots: Map<string, Object>, statuses: Array<string|null>, surfaces: Map<string, Array<string>>, published: boolean}}
   */
  #world = PageWorld.empty();

  /**
   * Whether the plan column shows the run view rather than the editable steps.
   * @type {boolean}
   */
  #runShown = false;

  /**
   * The images of the latest perception step the live plan showed, each with the URL
   * it is served at; kept once the run ended.
   * @type {Array<Object>}
   */
  #cameraImages = [];

  /**
   * The constraint requests sent to the live plan, by node and text.
   * @type {Set<string>}
   */
  #attached = new Set();

  /**
   * The latest validation: the plan as it was validated, as JSON text, the
   * `ValidationReport` and whether the live scene changed since; null before one. A
   * plan or a scene that changed since is not validated.
   * @type {{plan: string, report: Object, sceneChanged: boolean}|null}
   */
  #validation = null;

  /**
   * The validation waiting for its answer: the plan sent, as JSON text, and whether it
   * was cancelled as the plan changed since; null while none waits.
   * @type {{plan: string, cancelled: boolean}|null}
   */
  #validating = null;

  /**
   * Picks the steps of the page's own validation out of the motions the plan builder
   * sends, which the 3D view plays back.
   * @type {PreviewFeed}
   */
  #previewFeed = new PreviewFeed();

  /**
   * The trail the latest validation left in the 3D view: the plan it validated, as
   * JSON text, and how many steps it played; null while there is none.
   * @type {{plan: string, steps: number}|null}
   */
  #trail = null;

  /**
   * Whether the 3D view shows the trail of the latest validation.
   * @type {boolean}
   */
  #trailShown = true;

  /**
   * Asks for the validation's motion while the update stream is not open, or null.
   * @type {*}
   */
  #previewPolling = null;

  /**
   * The validation a run on the real robot took away as it started, which it gives
   * back when its check refused it before anything moved; null otherwise.
   * @type {{plan: string, report: Object, sceneChanged: boolean}|null}
   */
  #validationTaken = null;

  /**
   * The plan, as JSON text, whose validation the last run on the real robot used up as
   * it ended; null when no ended run used one.
   * @type {string|null}
   */
  #validationUsedBy = null;

  /**
   * What each robot model reaches, by the model's name: its `RobotReach` once the plan
   * builder answered, null while it is asked or when it could not be measured.
   * @type {Map<string, Object|null>}
   */
  #reaches = new Map();

  /**
   * Each robot model's question of what it reaches, by the model's name, settled once
   * answered or failed.
   * @type {Map<string, Promise<void>>}
   */
  #reachAsked = new Map();

  /**
   * The handle of the polling, or null.
   * @type {*}
   */
  #polling = null;

  /**
   * The interval, in milliseconds, the run is asked for at.
   * @type {number}
   */
  #pollInterval = POLL_INTERVAL;

  /**
   * The demo file of the run this page started last, or null.
   * @type {string|null}
   */
  #startedPath = null;

  /**
   * The handle of following the live robots and objects, or null.
   * @type {*}
   */
  #following = null;

  /**
   * Whether the live robots and objects are asked for right now, so asks do not pile
   * up.
   * @type {boolean}
   */
  #followed = false;

  /**
   * The joint positions the real robot's drivers reported last, by joint name; empty
   * while the builder is not attached to the real robot.
   * @type {Object<string, number>}
   */
  #mirrored = {};

  /**
   * Why the mirrored posture may not show where the real robot stands, or null while
   * it does or while the builder is not attached to the real robot.
   * @type {string|null}
   */
  #postureStale = null;

  /**
   * Whether the plan builder last said it mirrors the real robot's posture.
   * @type {boolean}
   */
  #mirroring = false;

  /**
   * Whether a poll is answered right now, so polls do not pile up.
   * @type {boolean}
   */
  #polled = false;

  /**
   * Whether the stream delivered something while a poll was answered, so the poll
   * runs again once it is answered.
   * @type {boolean}
   */
  #pollAgain = false;

  /**
   * Whether the stream delivered a moved robot or object while the live world was
   * asked for, so it is followed again once answered.
   * @type {boolean}
   */
  #followAgain = false;

  /**
   * Whether a validation, a scan or the start of a run waits for its answer, during
   * which no other of them starts.
   * @type {boolean}
   */
  #waiting = false;

  /**
   * The output of the process behind the latest failed request, shown as the run
   * output until the next request, or null.
   * @type {string|null}
   */
  #failureOutput = null;

  /**
   * Whether the plan is being saved, during which it is not changed, opened or saved.
   * @type {boolean}
   */
  #savingPlan = false;

  /**
   * Whether the progress of the run started last is hidden, since the plan changed
   * after it ended.
   * @type {boolean}
   */
  #progressHidden = false;

  /**
   * The plan the run started last ran, as JSON text, with its objects where the run
   * left them once it ended, or null when the page did not start it, as after a
   * reload; once the run ended, its progress counts only while the plan stays so.
   * @type {string|null}
   */
  #runPlan = null;

  /**
   * Where and why the plan of the simulation started last failed its validation, which
   * its status and outcome say; null when it did not, or for a run on the real robot.
   * @type {string|null}
   */
  #runFailedValidation = null;

  /**
   * The template the plan shown started from, by its identity, or null.
   * @type {string|null}
   */
  #startedFrom = null;

  /**
   * The template choices shown, as JSON, or null before they were.
   * @type {string|null}
   */
  #templateChoicesShown = null;

  /**
   * The plan document kept as the draft last, as JSON, or null before one was.
   * @type {string|null}
   */
  #draftKept = null;

  /**
   * The poses the live world of the run of the plan last showed its objects at, by
   * identity, which the plan takes once the run ended; null while no run of the plan
   * published its world, as for a staged scene, which runs no plan.
   * @type {Map<string, Array<number>>|null}
   */
  #runObjects = null;

  /**
   * The live robots of the run of the plan as its live world last showed them, by the
   * plan's robot identity, kept with {@link #runObjects}; null while no run of the plan
   * published its world.
   * @type {Map<string, Object>|null}
   */
  #runRobots = null;

  /**
   * Where a simulated run of the plan that ended left its objects and robots, each
   * that differs from the plan's, which the 3D view shows as the run's result while the
   * plan stays as the run ran it, and which "Continue from here" writes into the plan;
   * null when none differs or no such run ended.
   * @type {RunEnd|null}
   */
  #runResult = null;

  /**
   * The validation, scan or run start waiting for its answer, or null.
   * @type {FlowRequest|null}
   */
  #request = null;

  /**
   * How the latest step ended, `{tone, text, validation}`, which the status area shows
   * until something new starts; null before one. `validation` marks the outcome of a
   * validation.
   * @type {{tone: string, text: string, validation?: boolean}|null}
   */
  #outcome = null;

  /**
   * What the status area counts the elapsed time of, and since when, in milliseconds.
   * @type {{phase: string|null, since: number}}
   */
  #phase = { phase: null, since: 0 };

  /**
   * Whether a stop waits for the run to end, which takes a run on the real robot a
   * while as it halts the arms first.
   * @type {boolean}
   */
  #stopping = false;

  /**
   * Why the plan builder did not answer the latest poll, or null once it answered.
   * @type {string|null}
   */
  #unanswered = null;

  /**
   * Since when, by the environment's clock, the plan builder has not answered, or null
   * while it answers.
   * @type {number|null}
   */
  #unansweredSince = null;

  /**
   * When, by the environment's clock, a plan builder that does not answer is polled
   * next, and the wait after that poll, in milliseconds.
   * @type {{at: number, wait: number}}
   */
  #retry = { at: 0, wait: 0 };

  /**
   * How far the page is, for people and for tools such as the screenshot command.
   * @type {PageStatus}
   */
  #pageStatus;

  /**
   * The goal editors that suit the robot profile, as `GoalEditorDeclaration`s.
   * @type {Array<Object>}
   */
  #goalEditors = [];

  /**
   * The goal mode while a goal editor is open, else null.
   * @type {GoalMode|null}
   */
  #goalMode = null;

  /**
   * The chooser of goal editors, once opened.
   * @type {GoalEditorChooser|null}
   */
  #goalChooser = null;

  /**
   * Where the 3D view looked and which marker was picked before the goal mode, which
   * Cancel goes back to.
   * @type {{viewpoint: (Object|null), selection: (Object|null)}|null}
   */
  #beforeGoal = null;

  /**
   * What the status line says once the page waits for nothing.
   * @type {string}
   */
  #readyText = '';

  /**
   * The page's root element.
   * @type {HTMLElement}
   */
  #root;

  /**
   * The line showing the page's state, alone in the page until the catalog arrived.
   * @type {HTMLElement}
   */
  #statusLine;

  /**
   * @param {HTMLElement} root The page's root element.
   * @param {BuilderEnvironment} environment What the page needs of the browser.
   */
  constructor(root, environment) {
    this.#root = root;
    this.#environment = environment;
    this.#elements = new Elements(environment.document);
    this.#statusLine = this.#elements.create('p', 'status-line');
    this.#pageStatus = new PageStatus(environment.document.documentElement, this.#statusLine);
  }

  /**
   * Load the catalog and the plan the query names, or start a new plan.
   * @returns {Promise<void>} Settles once the page shows the plan.
   */
  async start() {
    this.#pageStatus.loading('Loading the catalog…');
    this.#root.replaceChildren(this.#statusLine);
    const catalog = await this.#environment.api.catalog().catch((error) => {
      this.#pageStatus.failed(`Could not load the catalog: ${error.message}`);
      return null;
    });
    if (!catalog) return;
    this.#live = this.#environment.live(catalog[PlanBuilderCatalogKey.LIVE_URL]);
    const query = this.#environment.query;
    const environments = catalog[PlanBuilderCatalogKey.ENVIRONMENTS].map((entry) => entry[IndexEntryKey.NAME]);
    const asked = query.get(PlanBuilderPageParameter.ENVIRONMENT);
    const profile = catalog[PlanBuilderCatalogKey.PROFILE];
    const configured = profile?.[RobotProfileKey.ENVIRONMENT] ?? null;
    const environment = environments.includes(asked) ? asked : (configured ?? environments[0] ?? null);
    this.#adopt(PlanState.fresh(catalog, environment, profile?.[RobotProfileKey.ROBOT] ?? null));
    this.#layout();
    await this.#loadGoalEditors();
    const saved = query.get(PlanBuilderPageParameter.PLAN);
    const draft = this.#environment.storage.getItem(draftKey(profile));
    const kept = draft === null ? null : JSON.parse(draft);
    if (saved) await this.#open(saved);
    else if (restoresDraft(kept)) this.#restore(kept);
    const missing = catalog[PlanBuilderCatalogKey.MISSING];
    this.#readyText = missing.length ? `CRAM is missing ${missing.join(', ')}: plans can be edited, not run.` : READY;
    this.#pageStatus.ready(this.#readyText);
    this.render();
    if (this.#environment.window) {
      this.#elements.listen(this.#environment.window, DomEvent.BEFORE_UNLOAD, (event) => this.#beforeLeaving(event));
      this.#elements.listen(this.#environment.window, DomEvent.KEY_DOWN, (event) => this.#historyKey(event));
      this.#elements.listen(this.#environment.window, DomEvent.KEY_DOWN, (event) => this.#turnKey(event));
    }
    // a plan an agent shared before the page opened is not shown: only its next change
    this.#sharedVersion = (await this.#environment.api.sharedPlan?.().catch(() => null))?.[SharedPlanKey.VERSION] ?? 0;
    this.#listenToUpdates();
    this.#schedulePolls();
    // the run and the posture are known at once, not only after the first interval
    await this.#poll();
  }

  /**
   * Say in the status line that the page could not start, ending the waiting sign.
   * @param {string} message Why.
   */
  fail(message) {
    this.#pageStatus.failed(`The plan builder could not start: ${message}`);
  }

  /**
   * Follow the run, the posture, the layouts and a run's live world in the viewer's
   * update stream, which shows each change as it arrives; while the stream is not
   * open, the page asks for them as before.
   */
  #listenToUpdates() {
    const updates = this.#environment.updates;
    if (!updates) return;
    updates.on(BuilderTopic.RUN, () => this.#poll());
    for (const route of WORLD_PARTS) updates.on(liveTopic(BuilderTopic.LIVE, route), () => this.#poll());
    for (const route of MOVING_PARTS) updates.on(liveTopic(BuilderTopic.LIVE, route), () => this.#follow());
    updates.on(BuilderTopic.POSTURE, () => this.#follow());
    updates.on(BuilderTopic.LAYOUTS, (layouts) => this.#takeLayouts(layouts));
    updates.on(BuilderTopic.VALIDATION_PREVIEW, (preview) => this.#takePreview(preview));
    updates.on(BuilderTopic.SHARED_PLAN, (shared) => this.#takeShared(shared));
    updates.onState(() => this.#schedulePolls());
    updates.follow(this.#followedTopics());
    updates.start();
  }

  /**
   * @returns {Array<string>} The topics the page follows now: the run, the posture, the
   *   layouts and the validation's motion, and the live world while a run publishes one
   *   the page shows.
   */
  #followedTopics() {
    const world = this.#publishes(this.#run) && !this.#quietTwin() ? [...WORLD_PARTS, ...MOVING_PARTS].map((route) => liveTopic(BuilderTopic.LIVE, route)) : [];
    return [BuilderTopic.RUN, BuilderTopic.POSTURE, BuilderTopic.LAYOUTS, BuilderTopic.VALIDATION_PREVIEW, BuilderTopic.SHARED_PLAN, ...world];
  }

  /**
   * @param {string} topic A topic of the update stream.
   * @param {function(): Promise<*>} ask Reads it by its route.
   * @returns {Promise<*>} What the open stream delivered last, else the route's answer.
   */
  #read(topic, ask) {
    const updates = this.#environment.updates;
    return updates ? updates.read(topic, ask) : ask();
  }

  /**
   * Show the furniture of the plan's environment where another page moved it.
   * @param {Array<Object>} layouts The kept `EnvironmentLayout`s.
   */
  #takeLayouts(layouts) {
    const catalog = this.state?.catalog;
    if (!catalog) return;
    const environment = this.state.field(PlanKey.ENVIRONMENT) || null;
    const before = layoutOf(catalog[PlanBuilderCatalogKey.LAYOUTS] ?? [], environment);
    const after = layoutOf(layouts, environment);
    catalog[PlanBuilderCatalogKey.LAYOUTS] = layouts;
    if (environment === null || JSON.stringify(after) === JSON.stringify(before)) return;
    // the shown furniture moves in place; an environment still loading is shown anew
    if (environment === this.#shownEnvironment && this.#scene?.arrange(environment, before, after)) return;
    this.#shownEnvironment = undefined;
    this.#showScene();
  }

  /**
   * Ask for the run every `POLL_INTERVAL` while the page follows one (or waits for its
   * own request, or for a plan builder that does not answer), else every
   * `IDLE_POLL_INTERVAL`, and for the live robots and objects as often as the scene
   * page did; nothing while the update stream is open.
   */
  #schedulePolls() {
    const timer = this.#environment.timer;
    if (this.#environment.updates?.open) {
      // the stream delivers each change; nothing is asked meanwhile
      for (const handle of [this.#polling, this.#following]) if (handle !== null) timer.cancel(handle);
      this.#polling = null;
      this.#following = null;
      return;
    }
    if (this.#following === null) this.#following = timer.repeat(() => this.#follow(), PollInterval.STATE);
    const interval = this.#followsRun() ? POLL_INTERVAL : IDLE_POLL_INTERVAL;
    if (this.#polling !== null && this.#pollInterval === interval) return;
    if (this.#polling !== null) this.#environment.timer.cancel(this.#polling);
    this.#pollInterval = interval;
    this.#polling = this.#environment.timer.repeat(() => this.#poll(), interval);
  }

  /**
   * @returns {boolean} Whether something the page shows may change without its own
   *   doing: a demo runs that is not the twin staged in simulation for the scene page,
   *   the page waits for a request or stops a run, or the plan builder does not answer.
   */
  #followsRun() {
    if (this.#request !== null || this.#stopping || this.#unanswered !== null) return true;
    return ACTIVE_STATES.includes(this.#run[RunStatusKey.STATE]) && !this.#quietTwin();
  }

  /**
   * @returns {boolean} Whether a live scene runs: a world staged by this page or the
   *   scene page's twin.
   */
  #liveSceneRuns() {
    return this.#run[RunStatusKey.STATE] === RunState.RUNNING && this.#run[RunStatusKey.MODE] === RunMode.STAGE;
  }

  /**
   * @returns {boolean} Whether the demo running is the twin staged in simulation by
   *   another page, the scene page: nothing moves in it, so its world is read once and
   *   not followed.
   */
  #quietTwin() {
    return this.#run[RunStatusKey.SIMULATED_TWIN] === true && this.#run[RunStatusKey.PATH] !== this.#startedPath;
  }

  /**
   * Show the plan in every part.
   */
  render() {
    this.#cancelOutdatedValidation();
    const state = this.state;
    const parts = this.#parts;
    parts.name.value = state.field(PlanKey.NAME);
    parts.task.value = state.field(PlanKey.TASK);
    parts.environment.render();
    this.#elements.options(parts.saved, this.#planChoices(), OPEN_PROMPT.value);
    this.#showTemplateChoices();
    parts.robots.render();
    parts.steps.render(this.#world.statuses, this.#world.observations, this.#stepValidations());
    parts.objects.render(this.#selection()?.kind === MarkerKind.OBJECT ? this.#selection().identifier : null);
    parts.constraints.render();
    const robot = state.activeRobot();
    if (robot) this.#environment.storage.setItem(ROBOT_MODEL_KEY, robot[PlannedRobotKey.MODEL]);
    this.#keepDraft();
    this.#shareEdits();
    parts.agentNote.hidden = !this.#sharing;
    parts.replaceConfirm.hidden = this.#pendingReplace === null;
    parts.describeGoal.hidden = this.#goalEditors.length === 0;
    parts.describeGoal.disabled = this.lockedByRun() !== null;
    parts.describeGoal.title = this.lockedByRun() ?? '';
    this.#showRun();
    this.#askReach();
    this.#showScene();
  }

  // %% editing

  /**
   * Apply a change of the plan and show it; a change the plan refuses is reported. A
   * change of the plan is noted for Undo.
   * @param {function(): *} change The change.
   * @param {string|null} label What Undo names the change, or null to name it by what
   *   changed in the plan.
   */
  edit(change, label = null) {
    const before = JSON.stringify(this.state.document);
    // the boundary where an edit the plan refuses becomes a message for the person
    try {
      change();
    } catch (error) {
      if (!(error instanceof PlanRefused)) throw error;
      this.report(error.message, Tone.ERROR);
    }
    if (JSON.stringify(this.state.document) !== before) {
      this.#remember(before, label);
      // a changed plan is edited, no longer the one the run ended with
      if (!this.#performing()) this.#runShown = false;
    }
    this.render();
  }

  /**
   * Note a change of the plan for Undo.
   * @param {string} before The plan before the change, as JSON text.
   * @param {string|null} label What Undo names the change, or null to name it by what
   *   changed in the plan.
   */
  #remember(before, label) {
    this.#history.record(before, label ?? describeChange(JSON.parse(before), this.state.document, (step) => this.state.stepLabel(step)));
  }

  /**
   * Take back the latest change of the plan, unless a run locks the plan.
   */
  undo() {
    this.#travel(HistoryTravel.UNDO);
  }

  /**
   * Make the change taken back last again, unless a run locks the plan.
   */
  redo() {
    this.#travel(HistoryTravel.REDO);
  }

  /**
   * Show the plan on the other side of a change in the history. This changes the plan
   * like any edit: it counts as unsaved and as validated only while it is the plan the
   * latest validation validated, and objects moved back move in a published live world.
   * @param {string} travel A `HistoryTravel` value.
   */
  #travel(travel) {
    if (this.#historyLocked() !== null) return;
    const label = travel === HistoryTravel.UNDO ? this.#history.undoLabel() : this.#history.redoLabel();
    const current = JSON.stringify(this.state.document);
    const plan = travel === HistoryTravel.UNDO ? this.#history.undo(current) : this.#history.redo(current);
    if (plan === null) return;
    const before = this.state.document;
    this.state.restore(JSON.parse(plan));
    this.#moveLiveObjects(before);
    if (!this.#performing()) this.#runShown = false;
    this.report(`${travel === HistoryTravel.UNDO ? 'Undone' : 'Redone'}: ${label}.`);
    this.render();
  }

  /**
   * Move the objects the plan moved since it was as given in the live world, while it is
   * published, as a dragged object moves there.
   * @param {Object} before The plan document before.
   */
  #moveLiveObjects(before) {
    // the twin staged for the scene page shows the deployment's world, not this plan's
    if (this.#quietTwin()) return;
    const poses = new Map(before[PlanKey.OBJECTS].map((object) => [object[PlannedObjectKey.IDENTIFIER], JSON.stringify(object[PlannedObjectKey.POSE])]));
    for (const object of this.state.objects()) {
      const identifier = object[PlannedObjectKey.IDENTIFIER];
      const key = this.#world.keys.get(identifier);
      if (!key || poses.get(identifier) === JSON.stringify(object[PlannedObjectKey.POSE])) continue;
      this.#live.move(key, object[PlannedObjectKey.POSE], true).catch((error) => this.#reportError(error));
    }
  }

  /**
   * @returns {string|null} Why Undo and Redo may not change the plan now, or null when
   *   they may: not while a run starts or goes, nor while the plan is saved.
   */
  #historyLocked() {
    if (this.#goalMode) return 'Generate a plan from the goal or cancel it first.';
    return this.lockedByRun() ?? (this.#savingPlan ? 'Wait until the plan is saved.' : null);
  }

  /**
   * Undo or redo on Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y (Cmd on macOS), except in a text
   * field, where the browser undoes the typing.
   * @param {KeyboardEvent} event The key pressed.
   */
  #historyKey(event) {
    const travel = historyShortcut(event);
    if (travel === null || editsText(event.target)) return;
    event.preventDefault();
    this.#travel(travel);
  }

  /**
   * Turn the picked object about the vertical on Q (counter-clockwise) or E, as
   * furniture turns on Scene, except while a field or a list has the keyboard.
   * @param {KeyboardEvent} event The key pressed.
   */
  #turnKey(event) {
    if (event.ctrlKey || event.metaKey || event.altKey || editsText(event.target) || event.target?.tagName === 'SELECT') return;
    const selection = this.#selection();
    if (selection?.kind !== MarkerKind.OBJECT) return;
    const key = event.key?.toLowerCase();
    const steps = key === TurnKey.LEFT ? 1 : key === TurnKey.RIGHT ? -1 : 0;
    if (steps === 0) return;
    event.preventDefault();
    this.turnObject(selection.identifier, steps);
  }

  /**
   * Show whether Undo and Redo may be pressed, naming what they would change.
   */
  #showHistory() {
    const locked = this.#historyLocked();
    const buttons = [
      [this.#parts.undo, 'Undo', this.#history.undoLabel(), HistoryShortcut.UNDO],
      [this.#parts.redo, 'Redo', this.#history.redoLabel(), HistoryShortcut.REDO],
    ];
    for (const [button, verb, label, shortcut] of buttons) {
      button.disabled = locked !== null || label === null;
      button.title = locked ?? (label === null ? `Nothing to ${verb.toLowerCase()}.` : `${verb}: ${label} (${shortcut})`);
    }
  }

  /**
   * Write a URDF of the viewer's machine as an environment and start the plan there.
   * @param {string} path The URDF or xacro file.
   * @returns {Promise<void>} Settles once the environment is chosen or refused.
   */
  async loadEnvironment(path) {
    this.report(`Loading ${path}…`, Tone.PROGRESS, true);
    const loaded = await this.#environment.api.loadEnvironment(path).catch((error) => this.#reportError(error));
    if (!loaded) return;
    const entry = loaded[LoadedEnvironmentKey.ENTRY];
    this.state.catalog[PlanBuilderCatalogKey.ENVIRONMENTS].push(entry);
    this.edit(() => this.state.setField(PlanKey.ENVIRONMENT, entry[IndexEntryKey.NAME]));
    this.report(loadedMessage(entry[IndexEntryKey.ENVIRONMENT] ?? entry[IndexEntryKey.NAME], loaded[LoadedEnvironmentKey.MISSING_MESHES]));
  }

  /**
   * @returns {string|null} The robot model the person used last, which a robot is
   *   added as unless they pick another.
   */
  preferredModel() {
    return this.#environment.storage.getItem(ROBOT_MODEL_KEY);
  }

  /**
   * @param {string} identity A page's identity, such as a plugin's name.
   * @returns {boolean} Whether the top bar links the page, so the page may point at it.
   */
  pageShown(identity) {
    return this.#environment.pageShown(identity);
  }

  /**
   * @param {string|null} path A folder of the viewer's machine, or null for the one the
   *   picker showed last, else the home folder.
   * @returns {Promise<Object|null>} The `UrdfFolder`, or null once the refusal is
   *   reported.
   */
  async listFolder(path) {
    const storage = this.#environment.storage;
    const remembered = path === null ? storage.getItem(URDF_FOLDER_KEY) : null;
    const api = this.#environment.api;
    // a remembered folder that is gone opens the home folder instead
    const listing = remembered === null ? api.urdfFolder(path) : api.urdfFolder(remembered).catch(() => api.urdfFolder(null));
    const folder = await listing.catch((error) => this.#reportError(error));
    if (folder) storage.setItem(URDF_FOLDER_KEY, folder[UrdfFolderKey.PATH]);
    return folder;
  }

  /**
   * @param {Object} robot A robot of the plan.
   * @returns {boolean} Whether it is the real robot the builder is attached to: one of
   *   the robot profile's model while the profile's robot run mode moves the real
   *   robot, which a deployment attached to it alone offers.
   */
  realRobot(robot) {
    const profile = this.state.catalog[PlanBuilderCatalogKey.PROFILE];
    return this.#robotExecutor() === ExecutorKind.REAL && robot[PlannedRobotKey.MODEL] === profile?.[RobotProfileKey.ROBOT];
  }

  /**
   * @returns {string|null} How the real robot the builder is attached to syncs the
   *   plan's objects with what it sees, as its profile declares (a `RobotSync`); null in
   *   simulation, where adding objects is the sync, or for a profile declaring none.
   */
  syncKind() {
    const profile = this.state.catalog[PlanBuilderCatalogKey.PROFILE];
    return this.#robotExecutor() === ExecutorKind.REAL ? (profile?.[RobotProfileKey.SYNC] ?? null) : null;
  }

  /**
   * @returns {boolean} Whether no validation, scan or run may start now: one of them
   *   waits for its answer, or a plan runs, which only Stop may end, not another run.
   */
  busy() {
    return this.#waiting || this.#performing();
  }

  /**
   * @returns {boolean} Whether a plan runs or the record of its run is still saved; a
   *   staged live scene runs no plan, and a run started beside it replaces it.
   */
  #performing() {
    return ACTIVE_STATES.includes(this.#run[RunStatusKey.STATE]) && this.#run[RunStatusKey.MODE] !== RunMode.STAGE;
  }

  /**
   * Send a request no other validation, scan or run start may overlap, the buttons
   * starting them disabled until it answers.
   * @param {function(): Promise<*>} send Sends the request.
   * @param {FlowRequest} request What is asked, which the status area shows meanwhile.
   * @returns {Promise<*>} Its answer.
   */
  #waitFor(send, request) {
    this.#waiting = true;
    this.#request = request;
    this.#outcome = null;
    this.#failureOutput = null;
    this.report('');
    this.render();
    return send().finally(() => {
      this.#waiting = false;
      this.#request = null;
      this.render();
    });
  }

  /**
   * @param {string} message What the person should know.
   * @param {string} tone A `Tone` value: `Tone.ERROR` for a failure.
   * @param {boolean=} waiting Whether it says what the page waits for, shown with the
   *   waiting sign until the next message.
   */
  report(message, tone = Tone.IDLE, waiting = false) {
    this.#parts.message.textContent = message;
    this.#parts.message.dataset.tone = tone;
    showBusy(this.#parts.message, waiting);
  }

  /**
   * Report a refused request as an error.
   * @param {Error} error Why it was refused.
   * @returns {null} Nothing, as the request's answer.
   */
  #reportError(error) {
    this.report(error.message, Tone.ERROR);
    return null;
  }

  /**
   * Show how a step of the flow ended in the status area, where it stands until the
   * next step starts or a run ends.
   * @param {string} tone A `Tone` value.
   * @param {string} text What the person should know.
   * @param {boolean} validation Whether it tells how a validation ended, which stands
   *   only while the plan and its scene stay as validated.
   */
  #announce(tone, text, validation = false) {
    this.#outcome = { tone, text, validation };
    this.report('');
    this.render();
  }

  /**
   * Show why a request failed in the status area and the output of the process behind
   * it, if any, as the run output, opened.
   * @param {string} request What the person asked for, as the subject of a sentence.
   * @param {Error} error Why it failed.
   */
  #announceFailure(request, error) {
    this.#failureOutput = error.output ?? null;
    if (this.#failureOutput !== null) this.#parts.logDetails.open = true;
    this.#announce(Tone.ERROR, failureMessage(request, error));
  }

  /**
   * @param {{object: string}} selection The object picked in a list.
   */
  select(selection) {
    const picked = new Selection(MarkerKind.OBJECT, selection.object);
    this.#parts.selection = picked;
    this.#scene?.select(picked);
    this.render();
  }

  /**
   * @param {string} text A sentence.
   * @returns {Promise<Object|null>} The sentence compiled without a step, or null when
   *   it was refused.
   */
  async compileSentence(text) {
    return this.#environment.api.compile({ [ConstraintTextKey.TEXT]: text }).catch((error) => this.#reportError(error));
  }

  /**
   * Compile a sentence for a step of the edited robot and attach it.
   * @param {string} identifier The step.
   * @param {string} text The sentence.
   * @returns {Promise<void>} Settles once it is attached or refused.
   */
  async attachConstraint(identifier, text) {
    const step = this.state.step(identifier);
    const request = {
      [ConstraintTextKey.TEXT]: text,
      [ConstraintTextKey.STEP_ACTION]: step[PlanStepKey.ACTION],
      [ConstraintTextKey.OBJECTS]: this.state.objects().map((item) => item[PlannedObjectKey.IDENTIFIER]),
    };
    const subject = this.state.stepObject(step);
    if (subject !== undefined) request[ConstraintTextKey.STEP_OBJECT] = subject;
    const compiled = await this.#environment.api.compile(request).catch((error) => this.#reportError(error));
    if (!compiled) return;
    if (!compiled[StepConstraintKey.MONITOR_TYPE]) {
      this.report(`No rule reads “${text}”; it is not attached.`);
      return;
    }
    this.edit(() => {
      if (!this.state.attachConstraint(identifier, compiled)) this.report('The step holds that constraint already.');
      else this.report(`Attached “${text}” as ${compiled[StepConstraintKey.SWITCH] ?? compiled[StepConstraintKey.MONITOR_TYPE]}.`);
    });
  }

  /**
   * Take the performing robot's pose in the live world as a pose field's value.
   * @param {string} identifier The step.
   * @param {string} field The pose field.
   */
  useLivePose(identifier, field) {
    const robot = this.#world.robots.get(this.state.activeRobot()[PlannedRobotKey.IDENTIFIER]);
    if (!robot) {
      this.report('Start the live scene to take the robot’s pose from it.');
      return;
    }
    this.edit(() => this.state.setTarget(identifier, field, robot[RobotInstanceKey.POSE].map(PlanPose.rounded)));
  }

  /**
   * @returns {Map<string, Array<string>>} The annotation names by their class: the shown
   *   environment's, and the live world's annotated surfaces while it runs.
   */
  surfaces() {
    const merged = new Map(this.#environmentAnnotations);
    for (const [type, names] of this.#world.surfaces) merged.set(type, [...new Set([...(merged.get(type) ?? []), ...names])]);
    return merged;
  }

  /**
   * Read the environment's semantic annotations and offer them to annotation fields.
   * @param {string|null} environment The environment bundle, or null for the floor.
   * @returns {Promise<void>} Settles once they are shown or refused.
   */
  async #readAnnotations(environment) {
    this.#environmentAnnotations = new Map();
    if (environment === null) return;
    const answer = await this.#environment.api.environmentAnnotations(environment).catch((error) => this.#reportError(error));
    if (!answer || environment !== this.#shownEnvironment) return;
    this.#environmentAnnotations = namesByType(answer[EnvironmentAnnotationsKey.ANNOTATIONS]);
    this.render();
  }

  // %% plans

  /**
   * Start a new plan in the shown environment, from the deployment's twin where the
   * catalog carries one.
   */
  #newPlan() {
    this.#forgetRun();
    this.#planIdentifier = null;
    const profile = this.state.catalog[PlanBuilderCatalogKey.PROFILE];
    this.#adopt(PlanState.fresh(this.state.catalog, this.state.field(PlanKey.ENVIRONMENT) || null, profile?.[RobotProfileKey.ROBOT] ?? null));
    this.report('New plan.');
    this.render();
  }

  /**
   * Start a new plan as a copy of one of the robot profile's templates.
   * @param {string} identifier The template's identity.
   */
  #newFromTemplate(identifier) {
    const template = this.state.catalog[PlanBuilderCatalogKey.TEMPLATES].find((entry) => entry[PlanTemplateKey.IDENTIFIER] === identifier);
    if (!template) return;
    this.#forgetRun();
    this.#planIdentifier = null;
    this.#adopt(new PlanState(this.state.catalog, structuredClone(template[PlanTemplateKey.PLAN])));
    this.#startedFrom = identifier;
    this.report(`New plan from the template ${templateLabel(template[PlanTemplateKey.PLAN][PlanKey.NAME])}.`);
    this.render();
  }

  /**
   * Show a plan, keeping the palette's mode.
   * @param {PlanState} state The plan to show.
   */
  #adopt(state) {
    this.#startedFrom = null;
    state.setDeveloperMode(this.#environment.storage.getItem(DEVELOPER_MODE_KEY) === String(true));
    state.setMarkerSnap((pose) => this.freePlace().snapped(pose));
    this.state = state;
    this.#baseline = JSON.stringify(state.document);
    this.#pendingReplace = null;
    this.#history.clear();
    this.#validationUsedBy = null;
    // the validation was of the plan shown before, which this one never had
    this.#validation = null;
  }

  /**
   * @returns {boolean} Whether the plan changed since it was last saved, opened or
   *   started, or may have.
   */
  #unsaved() {
    return this.#baseline !== JSON.stringify(this.state.document);
  }

  /**
   * Have the browser ask before the page is left while the plan has unsaved changes.
   * @param {BeforeUnloadEvent} event The page about to be left.
   */
  #beforeLeaving(event) {
    // a plan kept as the draft opens again with the page: leaving loses nothing
    if (!this.#unsaved() || this.#draftKept === JSON.stringify(this.state.document)) return;
    event.preventDefault();
    // older browsers ask only for a return value
    event.returnValue = '';
  }

  /**
   * Keep the plan as the profile's draft in the browser, which the page opens with
   * again; a browser that keeps none, as when its storage is full or blocked, is said
   * on the console, and leaving the page then asks first.
   */
  #keepDraft() {
    const state = this.state;
    try {
      this.#environment.storage.setItem(draftKey(state.catalog[PlanBuilderCatalogKey.PROFILE]), JSON.stringify({ identifier: this.#planIdentifier, document: state.document, saved: this.#baseline, template: this.#startedFrom }));
      this.#draftKept = JSON.stringify(state.document);
    } catch (error) {
      console.warn('The plan\'s draft could not be kept in this browser; leaving the page asks first:', error);
    }
  }

  /**
   * Replace the plan at once when it has no unsaved changes, else once the person
   * confirms losing them.
   * @param {function(): void} replace Replaces the plan.
   */
  #replacePlan(replace) {
    if (!this.#unsaved()) {
      replace();
      return;
    }
    this.#askReplace(`“${this.state.field(PlanKey.NAME)}” has unsaved changes.`, REPLACE_LABELS, replace);
  }

  /**
   * Ask the person whether to replace the plan.
   * @param {string} text The question.
   * @param {{keep: string, replace: string}} labels The buttons' texts.
   * @param {function(): void} replace Replaces the plan once the person confirms.
   * @param {function(): void|null} kept Called once the person keeps the plan.
   */
  #askReplace(text, labels, replace, kept = null) {
    const parts = this.#parts;
    parts.replaceText.textContent = text;
    parts.keepPlan.textContent = labels.keep;
    parts.replacePlan.textContent = labels.replace;
    if (this.#pendingReplace === null) this.#focusBeforeConfirm = this.#environment.document.activeElement ?? null;
    this.#pendingReplace = replace;
    this.#pendingKept = kept;
    this.render();
    // the keyboard answers the question first, with the choice that loses nothing
    parts.keepPlan.focus();
  }

  /**
   * Answer a key pressed in the confirmation: Escape keeps editing, Tab past its last
   * button comes back to its first and Shift+Tab the other way round.
   * @param {KeyboardEvent} event The key pressed.
   */
  #confirmKey(event) {
    const parts = this.#parts;
    if (event.key === ConfirmKey.KEEP) {
      event.preventDefault();
      this.#settleReplace(false);
      return;
    }
    if (event.key !== ConfirmKey.NEXT) return;
    const [first, last] = [parts.keepPlan, parts.replacePlan];
    const leaving = event.shiftKey ? event.target === first : event.target === last;
    if (!leaving) return;
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }

  /**
   * Close the confirmation, replacing the plan when the person confirmed.
   * @param {boolean} confirmed Whether the person chose to lose the unsaved changes.
   */
  #settleReplace(confirmed) {
    const replace = this.#pendingReplace;
    const kept = this.#pendingKept;
    const focused = this.#focusBeforeConfirm;
    this.#pendingReplace = null;
    this.#pendingKept = null;
    this.#focusBeforeConfirm = null;
    if (confirmed && replace) replace();
    else {
      if (replace) kept?.();
      this.render();
    }
    focused?.focus();
  }

  // %% the plan an agent works on

  /**
   * Show the plan an agent shared, and follow its validation, as the plan builder
   * pushes or, while the update stream is not open, answers them. Only shown: nothing
   * is validated, staged or run by the page.
   * @param {Object|null} shared The `SharedPlan`, or null.
   */
  #takeShared(shared) {
    if (!shared || !this.state) return;
    const version = shared[SharedPlanKey.VERSION] ?? 0;
    if (version !== this.#sharedVersion) {
      this.#sharedVersion = version;
      if (shared[SharedPlanKey.AUTHOR] === SharedPlanAuthor.AGENT && shared[SharedPlanKey.PLAN]) this.#offerAgentPlan(shared);
    }
    this.#followSharedValidation(shared);
  }

  /**
   * Show an agent's plan at once, unless the person has unsaved edits of their own or
   * a run holds the plan: then the person is asked first.
   * @param {Object} shared The `SharedPlan`.
   */
  #offerAgentPlan(shared) {
    const take = () => this.#takeAgentPlan(shared);
    const edited = this.#unsaved() && JSON.stringify(this.state.document) !== this.#agentPlan;
    if (!edited && this.#planLocked() === null) {
      take();
      return;
    }
    // the agent sees the plan the person keeps
    const kept = () => {
      this.#sharing = true;
      this.#sharedSent = null;
    };
    this.#askReplace(edited ? AgentText.CHANGED_UNSAVED : AgentText.CHANGED, { keep: AgentText.KEEP, replace: AgentText.TAKE }, take, kept);
  }

  /**
   * Show an agent's plan, as the person opening it would.
   * @param {Object} shared The `SharedPlan`.
   */
  #takeAgentPlan(shared) {
    this.#forgetRun();
    this.#planIdentifier = shared[SharedPlanKey.IDENTIFIER] ?? null;
    this.#adopt(new PlanState(this.state.catalog, structuredClone(shared[SharedPlanKey.PLAN])));
    // a plan the agent has not saved is not saved here either
    if (this.#planIdentifier === null) this.#baseline = null;
    this.#agentPlan = JSON.stringify(this.state.document);
    this.#sharedSent = this.#sharedKey();
    this.#sharing = true;
    this.render();
  }

  /**
   * @returns {string} The plan and the identity it is saved under, as the page shares
   *   them.
   */
  #sharedKey() {
    return JSON.stringify([this.#planIdentifier, this.state.document]);
  }

  /**
   * Share the person's edits of the agent's plan, so the agent's next tool works on
   * them; nothing while the person is asked about a plan of the agent's.
   */
  #shareEdits() {
    if (!this.#sharing || this.#pendingKept !== null) return;
    const key = this.#sharedKey();
    if (key === this.#sharedSent) return;
    this.#sharedSent = key;
    // User-facing (approved exception): a share that fails leaves the person's plan as
    // it is and says the agent does not see it.
    this.#environment.api.sharePlan(this.state.document, this.#planIdentifier).then(
      (shared) => {
        this.#sharedVersion = Math.max(this.#sharedVersion, shared[SharedPlanKey.VERSION] ?? 0);
      },
      (error) => this.report(`${AgentText.NOT_SHARED}: ${error.message}`, Tone.WARNING),
    );
  }

  /**
   * @param {Object} shared The `SharedPlan`.
   * @returns {boolean} Whether the page shows that very plan, unasked.
   */
  #showsShared(shared) {
    return this.#sharing && this.#pendingReplace === null && shared[SharedPlanKey.VERSION] === this.#sharedVersion && this.#sharedSent === this.#sharedKey();
  }

  /**
   * Follow an agent's validation of the plan the page shows as if the person had
   * pressed *Validate*: the 3D view plays it, the status area says it runs, and its
   * findings are shown once it ended.
   * @param {Object} shared The `SharedPlan`.
   */
  #followSharedValidation(shared) {
    const validation = shared[SharedPlanKey.VALIDATION] ?? null;
    const following = this.#agentAnswer;
    if (following !== null && validation?.[SharedValidationKey.SINCE] !== following.since) {
      // the plan changed under the validation: it is cancelled and noted nowhere
      this.#agentAnswer = null;
      following.reject(new Error(AgentText.VALIDATION_ENDED));
    }
    if (validation === null || !this.#showsShared(shared)) return;
    const since = validation[SharedValidationKey.SINCE];
    if (this.#agentAnswer === null) {
      if (this.#followedValidation === since || this.busy()) return;
      this.#followedValidation = since;
      const answer = new Promise((resolve, reject) => {
        this.#agentAnswer = { since, resolve, reject };
      });
      this.#validateWith(structuredClone(this.state.document), () => answer, since);
    }
    if (validation[SharedValidationKey.RUNNING]) return;
    const { resolve, reject } = this.#agentAnswer;
    this.#agentAnswer = null;
    const report = validation[SharedValidationKey.REPORT];
    if (report) resolve(report);
    else reject(new Error(validation[SharedValidationKey.REFUSAL] ?? AgentText.VALIDATION_ENDED));
  }

  /**
   * Hide how the run started last went, which concerns the plan shown before; a
   * safety stop still waiting for its acknowledgement stays.
   */
  #forgetRun() {
    this.#progressHidden = true;
    this.#runShown = false;
    this.#outcome = null;
    this.#failureOutput = null;
    this.#parts.runView?.clear();
  }

  // %% free placing

  /**
   * @returns {FreePlace} Free placing for the edited robot: what its model reaches, once
   *   known, from where the plan stands it.
   */
  freePlace() {
    const robot = this.state.activeRobot();
    const reach = robot ? (this.#reaches.get(robot[PlannedRobotKey.MODEL]) ?? null) : null;
    return new FreePlace(reach, robot?.[PlannedRobotKey.POSE] ?? PlanPose.of(0, 0, 0, 0));
  }

  /**
   * @param {string} model An object model's identifier.
   * @returns {Promise<{bottom: number, radius: number}>} The model's extent, as the 3D
   *   view measures it; both 0 without a 3D view or when the model does not load, which
   *   the console is told.
   */
  objectExtent(model) {
    const unknown = { bottom: 0, radius: 0 };
    if (!this.#scene) return Promise.resolve(unknown);
    return this.#scene.modelExtent(model).catch((error) => {
      console.warn(`The extent of ${model} is not known; it is put down at its origin:`, error);
      return unknown;
    });
  }

  /**
   * Ask once what the edited robot's model reaches, and show the plan again once known.
   */
  #askReach() {
    const model = this.state.activeRobot()?.[PlannedRobotKey.MODEL];
    if (!model || this.#reaches.has(model) || !this.#environment.api.reach) return;
    this.#reaches.set(model, null);
    const asked = this.#environment.api.reach(model).then(
      (reach) => {
        this.#reaches.set(model, reach);
        this.render();
      },
      // without a measured reach, markers keep their height and colour
      () => this.#reachAsked.delete(model),
    );
    this.#reachAsked.set(model, asked);
  }

  /**
   * @returns {boolean} Whether what the edited robot's model reaches is still asked.
   */
  reachPending() {
    const model = this.state.activeRobot()?.[PlannedRobotKey.MODEL];
    return Boolean(model) && this.#reachAsked.has(model) && this.#reaches.get(model) === null;
  }

  /**
   * @returns {Promise<void>} Settles once what the edited robot's model reaches is
   *   answered or failed, at once when it was not asked: a new object goes onto its
   *   table only once the table is known.
   */
  reachKnown() {
    const model = this.state.activeRobot()?.[PlannedRobotKey.MODEL];
    return (model && this.#reachAsked.get(model)) || Promise.resolve();
  }

  /**
   * @param {Selection} selection A marker being dragged.
   * @param {Array<number>} pose Where it was dragged.
   * @returns {{pose: Array<number>, reachable: (boolean|null)}} Where it rests on the
   *   surface below it, and whether an arm of the edited robot may reach it there.
   */
  movingMarker(selection, pose) {
    const place = this.freePlace();
    const snapped = place.snapped(pose);
    return { pose: snapped, reachable: place.reaches(snapped) };
  }

  /**
   * @returns {SceneOverlay} The robot profile's zones on the edited robot's table, and
   *   whether an arm may reach each of its free-place markers.
   */
  #overlay() {
    const place = this.freePlace();
    const reachable = new Map();
    for (const step of this.state.steps()) {
      for (const target of this.state.targets(step)) {
        if (target.marker) reachable.set(new Selection(MarkerKind.TARGET, step[PlanStepKey.IDENTIFIER], target.field).key, place.reaches(target.pose));
      }
    }
    const fixed = new Set(this.state.robots().filter((robot) => this.realRobot(robot)).map((robot) => new Selection(MarkerKind.ROBOT, robot[PlannedRobotKey.IDENTIFIER]).key));
    return new SceneOverlay(place.zones(this.state.zones()), reachable, this.#shownPerception(), fixed);
  }

  /**
   * @returns {Object|null} The perception report the 3D view draws while a run is
   *   shown: the latest of the step that failed, else the latest of the run.
   */
  #shownPerception() {
    if (!this.#runShown) return null;
    const progress = this.#progress();
    const failed = progress.current();
    return failed?.perceptions.at(-1) ?? progress.perceptions.at(-1)?.report ?? null;
  }

  /**
   * Switch the palette between the robot profile's skills and every native action.
   * @param {boolean} enabled Whether the palette offers every native action.
   */
  #setDeveloperMode(enabled) {
    this.#environment.storage.setItem(DEVELOPER_MODE_KEY, String(enabled));
    this.state.setDeveloperMode(enabled);
    this.report(enabled ? 'Developer mode: every native action is offered.' : 'The robot profile\'s skills are offered.');
    this.render();
  }

  /**
   * @returns {Array<{value: string, label: string}>} The prompt and the robot profile's
   *   templates.
   */
  #templateChoices() {
    const templates = this.state.catalog[PlanBuilderCatalogKey.TEMPLATES] ?? [];
    const label = (template) => templateLabel(template[PlanTemplateKey.PLAN][PlanKey.NAME]);
    const started = templates.find((template) => template[PlanTemplateKey.IDENTIFIER] === this.#startedFrom);
    // the prompt says which template the plan started from, and choosing it again starts anew
    const prompt = started ? { value: TEMPLATE_PROMPT.value, label: `From the template ${label(started)}` } : TEMPLATE_PROMPT;
    return [prompt, ...templates.map((template) => ({ value: template[PlanTemplateKey.IDENTIFIER], label: label(template) }))];
  }

  /**
   * Show the template choices once they changed, so a choice being browsed with the
   * keys is not reset by a render meanwhile.
   */
  #showTemplateChoices() {
    const templates = this.#parts.templates;
    if (!templates) return;
    const choices = this.#templateChoices();
    const shown = JSON.stringify(choices);
    if (shown === this.#templateChoicesShown) return;
    this.#templateChoicesShown = shown;
    this.#elements.options(templates, choices, TEMPLATE_PROMPT.value);
  }

  /**
   * @param {string} identifier A saved plan's identity.
   * @returns {Promise<void>} Settles once the plan is shown or refused.
   */
  async #open(identifier) {
    const record = await this.#environment.api.plan(identifier).catch((error) => this.#reportError(error));
    if (!record) return;
    this.#planIdentifier = record[PlanRecordKey.IDENTIFIER];
    this.#adopt(new PlanState(this.state.catalog, record[PlanRecordKey.DOCUMENT]));
  }

  /**
   * Show the plan the page showed last, under the identity it was saved under.
   * @param {{identifier: string|null, document: Object}} draft The plan as
   *   `DRAFT_KEY` keeps it, with the template it started from.
   */
  #restore(draft) {
    this.#planIdentifier = draft.identifier;
    this.#adopt(new PlanState(this.state.catalog, draft.document));
    this.#baseline = draft.saved ?? null;
    this.#startedFrom = draft.template ?? null;
  }

  /**
   * Save the plan, under its identity once it has one.
   * @returns {Promise<void>} Settles once it is saved or refused.
   */
  async #save() {
    this.#savingPlan = true;
    this.render();
    const sent = JSON.stringify(this.state.document);
    const saved = await this.#environment.api.save(this.state.document, this.#planIdentifier).catch((error) => this.#reportError(error)).finally(() => {
      this.#savingPlan = false;
      this.render();
    });
    if (!saved) return;
    this.#planIdentifier = saved[PlanRecordKey.IDENTIFIER];
    this.#baseline = sent;
    const plans = await this.#environment.api.plans();
    this.state.catalog[PlanBuilderCatalogKey.PLANS] = plans[PlanBuilderCatalogKey.PLANS];
    this.report(`Saved ${this.state.field(PlanKey.NAME)}.`);
    this.render();
  }

  // %% demos

  /**
   * Generate the demo from the plan and show it in the generated demo's section.
   * @returns {Promise<?Object>} The generated demo, or null once it was refused.
   */
  async #generateDemo() {
    const demo = await this.#environment.api.demo(this.state.document).catch((error) => this.#reportError(error));
    if (!demo) return null;
    this.#parts.output.textContent = demo[DemoSourceKey.SOURCE];
    return demo;
  }

  /**
   * Write the demo into the output directory and show what was written.
   * @returns {Promise<void>} Settles once it is written or refused.
   */
  async #writeDemo() {
    if (!(await this.#generateDemo())) return;
    this.#parts.output.parentElement.open = true;
    const saved = await this.#environment.api.writeDemo(this.state.document).catch((error) => this.#reportError(error));
    if (saved) this.report(`Wrote ${saved[SavedDemoKey.PATH]}; run it with: ${saved[SavedDemoKey.COMMAND]}`);
  }

  /**
   * @param {string} mode A `RunMode` value.
   * @param {boolean} overrideValidation Whether a run needing a validated plan starts
   *   without one.
   * @returns {Promise<void>} Settles once the demo started or was refused.
   */
  async #start(mode, overrideValidation = false) {
    if (this.busy()) return;
    const status = await this.#waitFor(() => this.#environment.api.run(this.state.document, mode, overrideValidation), new FlowRequest(FlowRequest.START, mode)).catch(async (error) => {
      if (!(await this.#lostValidation(error))) this.#announceFailure('The run', error);
      return null;
    });
    if (!status) return;
    const real = mode === RunMode.ROBOT && this.#robotExecutor() === ExecutorKind.REAL;
    if (real) {
      this.#validationTaken = this.#validation;
      this.#validation = null;
    }
    this.#safetyBanner.reset();
    this.#startedPath = status[RunStatusKey.PATH] ?? null;
    this.#runShown = mode !== RunMode.STAGE;
    this.#progressHidden = false;
    this.#runPlan = JSON.stringify(this.state.document);
    this.#runFailedValidation = mode === RunMode.STAGE || real ? null : this.#validationFailure();
    this.#runObjects = null;
    this.#runRobots = null;
    this.#runResult = null;
    this.#cameraImages = [];
    this.#world = PageWorld.empty();
    this.#attached.clear();
    this.#run = status;
    this.#schedulePolls();
    this.render();
  }

  /**
   * @returns {string|null|undefined} The `ExecutorKind` the robot profile runs the robot
   *   run mode with; null when the profile names executors but none for it, so the page
   *   offers no run on the robot; undefined when the server decides alone.
   */
  #robotExecutor() {
    const executors = this.state.catalog[PlanBuilderCatalogKey.PROFILE]?.[RobotProfileKey.EXECUTORS] ?? {};
    if (Object.keys(executors).length === 0) return undefined;
    return executors[RunMode.ROBOT] ?? null;
  }

  /**
   * Run the plan on the robot: once it passed its validation unchanged, or without one
   * in developer mode on a robot that is not the real one.
   * @returns {Promise<void>} Settles once the run started or was refused.
   */
  async #runOnRobot() {
    await this.#start(RunMode.ROBOT, !this.#validationPassed() && this.#mayOverrideValidation());
  }

  /**
   * @returns {boolean} Whether a run on the robot may start without a passed validation:
   *   in developer mode, and on the real robot only where the deployment allows it.
   */
  #mayOverrideValidation() {
    return this.state.developerMode() && (this.#robotExecutor() !== ExecutorKind.REAL || this.state.catalog[PlanBuilderCatalogKey.UNVALIDATED_REAL_RUNS] === true);
  }

  // %% validation

  /**
   * Validate the plan as it stands: every step of its robot is tried in a copy of the
   * twin, nothing moves.
   * @returns {Promise<void>} Settles once the report is shown or the validation refused.
   */
  async validate() {
    if (this.busy()) return;
    const plan = structuredClone(this.state.document);
    await this.#validateWith(plan, () => this.#environment.api.validate(plan));
  }

  /**
   * Validate a plan, or follow its validation by an agent, showing it as it runs and
   * its report once it ended.
   * @param {Object} plan The plan validated.
   * @param {function(): Promise<Object>} ask Asks for the validation, or waits for the
   *   agent's; settles with its `ValidationReport`.
   * @param {number|undefined} since The number of the validation before the agent's;
   *   undefined for the page's own.
   * @returns {Promise<void>} Settles once the report is shown or the validation refused.
   */
  async #validateWith(plan, ask, since = undefined) {
    const validating = { plan: JSON.stringify(plan), cancelled: false };
    this.#validating = validating;
    const send = async () => {
      await this.#beginPreview(validating.plan, since);
      return ask().finally(() => {
        this.#validating = null;
      });
    };
    const report = await this.#waitFor(send, new FlowRequest(FlowRequest.VALIDATE)).catch((error) => {
      if (validating.cancelled) this.#announce(Tone.WARNING, VALIDATION_CANCELLED);
      else this.#announceFailure('The validation', error);
      return null;
    });
    await this.#endPreview();
    if (!report) return;
    this.#validation = { plan: validating.plan, report, sceneChanged: false };
    if (validating.cancelled) this.#announce(Tone.WARNING, VALIDATION_CANCELLED);
    else this.#announce(this.#validationPassed() ? Tone.SUCCESS : Tone.ERROR, validationMessage(report, this.state.steps(), (step) => this.state.stepLabel(step)), true);
  }

  // %% watching the validation

  /**
   * Play the validation about to start in the 3D view: the trail of the one before
   * goes, and each step comes as it is grounded, by the update stream or, while that is
   * not open, by asking every `PREVIEW_POLL_INTERVAL`.
   * @param {string} plan The plan validated, as JSON text.
   * @param {number|undefined} since The number of the validation before an agent's
   *   the page follows; undefined for the page's own.
   * @returns {Promise<void>} Settles once the page knows which validations came before.
   */
  async #beginPreview(plan, since = undefined) {
    if (!this.#scene) return;
    const stream = this.#environment.updates?.open;
    // a page that never heard of a validation learns the latest, so it plays no old one
    if (!stream && this.#previewFeed.known === null) await this.#pollPreview();
    this.#previewFeed.begin(since);
    this.#scene.startValidationPreview?.();
    this.#scene.showValidationTrail?.(this.#trailShown);
    this.#trail = { plan, steps: 0 };
    this.#showTrailToggle();
    if (!stream) this.#previewPolling = this.#environment.timer.repeat(() => this.#pollPreview(), PREVIEW_POLL_INTERVAL);
  }

  /**
   * Take the validation's last steps, which the plan builder holds once it answered, and
   * let the 3D view return the robot once it played them.
   * @returns {Promise<void>} Settles once the last steps are taken.
   */
  async #endPreview() {
    if (this.#previewPolling !== null) this.#environment.timer.cancel(this.#previewPolling);
    this.#previewPolling = null;
    if (!this.#scene || !this.#previewFeed.active) return;
    await this.#pollPreview();
    this.#scene.endValidationPreview?.();
  }

  /**
   * Ask the plan builder for the validation's motion.
   * @returns {Promise<void>} Settles once it is taken.
   */
  async #pollPreview() {
    // User-facing (approved exception): the motion is only shown; a failed read of it
    // leaves the validation and its report as they are.
    const preview = await this.#environment.api.validationPreview?.().catch(() => null);
    this.#takePreview(preview ?? null);
  }

  /**
   * Hand the steps of the page's own validation that a preview brings to the 3D view.
   * @param {Object|null} preview A `ValidationPreview`, or null.
   */
  #takePreview(preview) {
    const steps = this.#previewFeed.take(preview);
    if (!steps.length || !this.#scene || this.#trail === null) return;
    this.#scene.takeValidationMotion?.(steps);
    this.#trail.steps += steps.length;
    this.#showTrailToggle();
  }

  /**
   * Remove the latest validation's trail once the plan differs from the one it
   * validated; its steps no longer describe the plan.
   */
  #dropOutdatedTrail() {
    if (this.#trail === null || this.#trail.plan === JSON.stringify(this.state.document)) return;
    this.#trail = null;
    this.#previewFeed.stop();
    this.#scene?.clearValidationTrail?.();
    this.#showTrailToggle();
  }

  /**
   * Offer the toggle of the trail while the 3D view shows one.
   */
  #showTrailToggle() {
    const toggle = this.#parts.trailToggle;
    if (!toggle) return;
    toggle.hidden = this.#goalMode !== null || this.#trail === null || this.#trail.steps === 0;
    this.#parts.trailCheckbox.checked = this.#trailShown;
  }

  /**
   * @param {boolean} shown Whether the 3D view shows the latest validation's trail.
   */
  #setTrailShown(shown) {
    this.#trailShown = shown;
    this.#scene?.showValidationTrail?.(shown);
  }

  /**
   * Cancel the validation waiting for its answer once the plan differs from the one it
   * validates, so a new one may start as soon as it ended; a plan builder that cannot
   * cancel it is reported, and the validation's report then counts for its plan only.
   */
  #cancelOutdatedValidation() {
    const validating = this.#validating;
    if (validating === null || validating.cancelled || validating.plan === JSON.stringify(this.state.document)) return;
    validating.cancelled = true;
    if (this.#request !== null) this.#request.cancelled = true;
    this.#environment.api.cancelValidation().catch((error) => this.report(`The validation could not be cancelled: ${error.message}`, Tone.ERROR));
  }

  /**
   * @returns {Object|null} The `ValidationReport` of the plan as it stands, null when it
   *   or its scene changed since its latest validation or none ran.
   */
  validatedReport() {
    if (this.#validation === null || this.#validation.plan !== JSON.stringify(this.state.document)) return null;
    // a scene change takes a passed validation away; a failed one keeps its reason
    if (this.#validation.sceneChanged && reportPasses(this.#validation.report)) return null;
    return this.#validation.report;
  }

  /**
   * @returns {string|null} Where and why the plan as it stands failed its validation,
   *   as "at step 2: out of reach", or null when it did not or none ran.
   */
  #validationFailure() {
    const report = this.validatedReport();
    if (report === null) return null;
    return validationFailure(report, this.state.steps(), (step) => this.state.stepLabel(step))?.text ?? null;
  }

  /**
   * Invalidate the validation for good once a live object lies farther than
   * `SCENE_TOLERANCE` from its pose in the plan, which the validation took it at.
   */
  #noteSceneChange() {
    if (this.#validation === null || this.#validation.sceneChanged) return;
    // the twin staged in simulation shows the site's objects, not the plan's scene
    if (this.#run[RunStatusKey.SIMULATED_TWIN] === true) return;
    const moved = this.state.objects().some((object) => {
      const live = this.#world.objects.get(object[PlannedObjectKey.IDENTIFIER]);
      if (live === undefined) return false;
      const planned = object[PlannedObjectKey.POSE];
      return Math.hypot(live[0] - planned[0], live[1] - planned[1], live[2] - planned[2]) > SCENE_TOLERANCE;
    });
    if (!moved) return;
    this.#validation.sceneChanged = true;
    this.render();
  }

  /**
   * Drop the passed validation the page shows once the plan builder holds none, as it
   * restarted, and say so; the plan builder alone decides whether a plan may run.
   */
  #dropLostValidation() {
    if (!this.#validationPassed()) return;
    this.#validation = null;
    this.#announce(Tone.WARNING, VALIDATION_LOST);
  }

  /**
   * @param {Error} error Why the plan builder refused to start a run.
   * @returns {Promise<boolean>} Whether the refusal came as the plan builder holds no
   *   validation of the plan the page shows as validated, which the page then drops.
   */
  async #lostValidation(error) {
    if (error.status !== CONFLICT_STATUS || !this.#validationPassed()) return false;
    const run = await this.#environment.api.runStatus().catch(() => null);
    if (run?.[RunStatusKey.VALIDATION_HELD] !== false) return false;
    this.#dropLostValidation();
    return true;
  }

  /**
   * @returns {boolean} Whether the plan as it stands passed its latest validation.
   */
  #validationPassed() {
    const report = this.validatedReport();
    return report !== null && reportPasses(report);
  }

  /**
   * @returns {Map<string, Object>} How each step fared in the validation of the plan as
   *   it stands, by the step's identity; empty when it is not validated.
   */
  #stepValidations() {
    const report = this.validatedReport();
    return new Map((report?.[ValidationReportKey.STEPS] ?? []).map((step) => [step[StepValidationKey.STEP], step]));
  }

  /**
   * @returns {Promise<void>} Settles once the demo stopped or the stop failed, which is
   *   reported.
   */
  async #stop() {
    if (this.#stopping) return;
    this.#stopping = true;
    this.render();
    const status = await this.#environment.api.stop().catch((error) => {
      this.#outcome = { tone: Tone.ERROR, text: `The run could not be stopped: ${error.message}. Use the emergency stop if the robot still moves.` };
      return null;
    });
    this.#stopping = false;
    if (status) {
      this.#run = status;
      this.#world = PageWorld.empty();
      this.#keepRunObjects();
      this.#outcome = runOutcome(status, this.#progress(), this.#robotExecutor() === ExecutorKind.REAL) ?? { tone: Tone.WARNING, text: 'The run was stopped.' };
    }
    this.render();
  }

  // %% safety stops

  /**
   * Acknowledge the safety stop of the demo, after which the plan restarts from its
   * beginning or is aborted.
   * @returns {Promise<void>} Settles once the plan builder acknowledged it.
   */
  async #acknowledgeStop() {
    const status = await this.#environment.api.acknowledge().catch((error) => {
      this.#announce(Tone.ERROR, failureMessage('The acknowledgement', error));
      return null;
    });
    if (!status) return;
    this.#run = status;
    this.render();
  }

  /**
   * Run the plan again from its beginning, in the mode the stopped demo ran in.
   * @returns {Promise<void>} Settles once the run started or was refused.
   */
  async #restartPlan() {
    const mode = this.#run[RunStatusKey.MODE];
    this.#safetyBanner.settle();
    if (mode === RunMode.ROBOT) await this.#runOnRobot();
    else await this.#start(mode);
    this.render();
  }

  /**
   * Leave the plan stopped and the banner closed.
   */
  #abortPlan() {
    this.#safetyBanner.settle();
    this.#announce(Tone.WARNING, 'The plan was aborted after its safety stop.');
  }

  /**
   * Show the banner of the demo's safety stop, if one is to be dealt with.
   */
  #showSafetyStop() {
    const state = this.#safetyBanner.state(this.#run);
    const parts = this.#parts;
    parts.safety.hidden = state === SafetyBannerState.HIDDEN;
    parts.safety.dataset.state = state;
    if (state === SafetyBannerState.HIDDEN) return;
    const revalidate = this.#revalidate();
    showText(parts.safetyMessage, `${this.#safetyBanner.message(this.#run)}${revalidate ? '. Validate again before restarting.' : ''}`);
    parts.restartPlan.disabled = revalidate || this.busy();
    parts.acknowledgeStop.hidden = state !== SafetyBannerState.VIOLATED;
    parts.restartPlan.hidden = state !== SafetyBannerState.ACKNOWLEDGED;
    parts.abortPlan.hidden = state !== SafetyBannerState.ACKNOWLEDGED;
  }

  /**
   * Write the live world's object and robot poses into the plan.
   */
  #capture() {
    if (!this.#world.published) {
      this.report('Start the live scene to capture poses from it.');
      return;
    }
    this.edit(() => {
      for (const [identifier, pose] of this.#world.objects) this.state.setObjectPose(identifier, pose.map(PlanPose.rounded));
      for (const [identifier, robot] of this.#world.robots) {
        this.state.setRobotPose(identifier, robot[RobotInstanceKey.POSE].map(PlanPose.rounded));
        this.state.setRobotPosture(identifier, robot[RobotInstanceKey.JOINT_POSITIONS] ?? {});
        const objects = new Set(this.state.objects().map((object) => object[PlannedObjectKey.IDENTIFIER]));
        this.state.setRobotHeldObjects(identifier, Object.fromEntries(Object.entries(robot[RobotInstanceKey.HELD_OBJECTS] ?? {}).filter(([object]) => objects.has(object))));
      }
      this.report('Captured the live poses into the plan.');
    }, PageChange.CAPTURE);
  }

  // %% live world

  /**
   * Ask the demo process and, while it runs, its live world for their state; a poll
   * asked for while one is answered, as when the stream delivers a change meanwhile,
   * runs once that one is answered.
   * @returns {Promise<void>} Settles once both answered.
   */
  async #poll() {
    if (this.#polled) {
      this.#pollAgain = true;
      return;
    }
    await this.#pollOnce();
    if (!this.#pollAgain) return;
    this.#pollAgain = false;
    await this.#poll();
  }

  /**
   * Ask the demo process and, while it runs, its live world for their state; read from
   * the update stream while it is open.
   * @returns {Promise<void>} Settles once both answered.
   */
  async #pollOnce() {
    if (this.#polled || !this.state) return;
    if (this.#unanswered !== null && this.#environment.clock() < this.#retry.at) {
      this.#showFlowStatus();
      return;
    }
    this.#polled = true;
    // the open stream pushes the shared plan; else it is asked with the run, and a
    // failed read of it is only a missed look, asked again with the next poll
    if (!this.#environment.updates?.open) this.#takeShared(await this.#environment.api.sharedPlan?.().catch(() => null));
    const validation = this.#validation;
    let answered = false;
    const run = await this.#read(BuilderTopic.RUN, () => this.#environment.api.runStatus()).then(
      (answer) => {
        answered = true;
        this.#unanswered = null;
        this.#unansweredSince = null;
        this.#retry = { at: 0, wait: 0 };
        return answer;
      },
      (error) => {
        const now = this.#environment.clock();
        this.#unanswered = error.message;
        this.#unansweredSince ??= now;
        const wait = Math.min(Math.max(2 * this.#retry.wait, POLL_INTERVAL), UNANSWERED_POLL_LIMIT);
        this.#retry = { at: now + wait, wait };
        return this.#run;
      },
    );
    const previous = this.#run;
    const before = previous[RunStatusKey.STATE];
    this.#run = run;
    if (this.#performing()) this.#progressHidden = false;
    if (before !== run[RunStatusKey.STATE]) this.#noteRunEnd(previous);
    if (!LIVE_STATES.includes(run[RunStatusKey.STATE])) this.#keepRunObjects();
    // a validation answered while the status was asked for is newer than the status
    if (answered && this.#validation === validation && run[RunStatusKey.VALIDATION_HELD] === false) this.#dropLostValidation();
    const kept = this.#quietTwin() && this.#world.published && previous[RunStatusKey.PATH] === run[RunStatusKey.PATH];
    const world = kept ? this.#world : this.#publishes(run) ? await this.#readWorld().catch(() => PageWorld.empty()) : PageWorld.empty();
    if (world.images.length > 0) this.#cameraImages = world.images;
    const changed = before !== run[RunStatusKey.STATE] || world.published !== this.#world.published || world.signature() !== this.#world.signature();
    this.#world = world;
    this.#polled = false;
    this.#noteRunObjects();
    this.#noteSceneChange();
    this.#schedulePolls();
    this.#environment.updates?.follow(this.#followedTopics());
    // without a world to follow, the posture of a robot not mirrored is asked with this poll
    if (!this.#world.published && !this.#postureFollowed()) await this.#followPosture();
    if (changed) this.render();
    else {
      this.#showRun();
      this.#showScene();
    }
  }

  /**
   * @returns {boolean} Whether the posture the plan builder reports is followed as often
   *   as a live world: while it mirrors the real robot, or reported joints of it.
   */
  #postureFollowed() {
    return this.#mirroring || Object.keys(this.#mirrored).length > 0;
  }

  /**
   * Note the object poses and the robots a published live world of a run of the plan
   * shows as the last ones the run left them at.
   */
  #noteRunObjects() {
    if (!this.#world.published || this.#run[RunStatusKey.MODE] === RunMode.STAGE) return;
    this.#runObjects = this.#world.objects;
    this.#runRobots = this.#world.robots;
  }

  /**
   * Once a run of the plan ended, however it ended, take where its live world last
   * showed the objects. A run on the real robot moved the real objects, so the plan's
   * objects follow them and the page says so; a simulated run leaves the plan as it
   * ran, so the same plan runs again, and the 3D view shows where the run left them
   * as its result, with its robots where it left them, from which "Continue from here"
   * continues. An object it showed no pose of keeps its pose. The real robot starts
   * every run where it stands, so a real run leaves the plan's robots alone.
   */
  #keepRunObjects() {
    const left = this.#runObjects;
    const robots = this.#runRobots ?? new Map();
    this.#runObjects = null;
    this.#runRobots = null;
    if (left === null) return;
    const real = this.#run[RunStatusKey.MODE] === RunMode.ROBOT && this.#robotExecutor() === ExecutorKind.REAL;
    if (real) {
      const moved = this.#movedByRun(left);
      if (moved.size === 0) return;
      this.#takeRunObjects(new RunEnd(moved, new Map()), PageChange.KEEP_OBJECTS);
      this.report(RunResultText.REAL);
      return;
    }
    const movedRobots = this.#robotsMovedByRun(robots);
    const held = new Set([...movedRobots.values()].flatMap((robot) => Object.keys(robot[PlannedRobotKey.HELD_OBJECTS])));
    const end = new RunEnd(this.#movedByRun(left, held), movedRobots, this.#run[RunStatusKey.MODE]);
    if (end.isEmpty()) return;
    this.#runResult = end;
    this.report(RunResultText.SIMULATED);
    this.render();
  }

  /**
   * @param {Map<string, Object>} left The live robots a run's live world last showed,
   *   by the plan's robot identity.
   * @returns {Map<string, Object>} Each plan robot the run left elsewhere than the plan
   *   starts it, in another posture or holding other objects: its pose and joint
   *   positions as the live world reports them, exactly where the run left it, and the
   *   plan's objects its grippers hold, as a `PlannedRobot`'s entries, by identity.
   */
  #robotsMovedByRun(left) {
    const objects = new Set(this.state.objects().map((object) => object[PlannedObjectKey.IDENTIFIER]));
    const moved = new Map();
    for (const robot of this.state.robots()) {
      const identifier = robot[PlannedRobotKey.IDENTIFIER];
      const instance = left.get(identifier);
      if (instance === undefined) continue;
      const held = Object.entries(instance[RobotInstanceKey.HELD_OBJECTS] ?? {}).filter(([object]) => objects.has(object));
      const end = {
        [PlannedRobotKey.POSE]: [...instance[RobotInstanceKey.POSE]],
        [PlannedRobotKey.JOINT_POSITIONS]: { ...(instance[RobotInstanceKey.JOINT_POSITIONS] ?? {}) },
        [PlannedRobotKey.HELD_OBJECTS]: Object.fromEntries(held),
      };
      const planned = {
        [PlannedRobotKey.POSE]: robot[PlannedRobotKey.POSE],
        [PlannedRobotKey.JOINT_POSITIONS]: robot[PlannedRobotKey.JOINT_POSITIONS] ?? {},
        [PlannedRobotKey.HELD_OBJECTS]: robot[PlannedRobotKey.HELD_OBJECTS] ?? {},
      };
      if (JSON.stringify(end) !== JSON.stringify(planned)) moved.set(identifier, end);
    }
    return moved;
  }

  /**
   * @param {Map<string, Array<number>>} left Where a run's live world last showed the
   *   objects, by identity.
   * @param {Set<string>} held The objects a robot's gripper holds, whose poses are kept
   *   as the live world reports them, so they stand in the gripper exactly as the run
   *   left them, rather than rounded to the decimals a person edits.
   * @returns {Map<string, Array<number>>} The poses of the plan's objects that differ
   *   from the plan's, by identity, rounded but those held.
   */
  #movedByRun(left, held = new Set()) {
    const moved = new Map();
    for (const object of this.state.objects()) {
      const identifier = object[PlannedObjectKey.IDENTIFIER];
      const pose = held.has(identifier) ? left.get(identifier) : left.get(identifier)?.map(PlanPose.rounded);
      if (pose !== undefined && JSON.stringify(pose) !== JSON.stringify(object[PlannedObjectKey.POSE])) moved.set(identifier, pose);
    }
    return moved;
  }

  /**
   * Put the plan's objects and robots where a run left them, its robots holding what
   * they held and remembering the mode of that run, as a change of the plan like any other: unsaved and no longer
   * validated, but the run still counts against it and its validation stays used by
   * the run.
   * @param {RunEnd} end Where the run left them.
   * @param {string} label What Undo names the change.
   */
  #takeRunObjects(end, label) {
    const ran = JSON.stringify(this.state.document);
    for (const [identifier, pose] of end.objects) this.state.setObjectPose(identifier, pose);
    for (const [identifier, robot] of end.robots) {
      this.state.setRobotPose(identifier, robot[PlannedRobotKey.POSE]);
      this.state.setRobotPosture(identifier, robot[PlannedRobotKey.JOINT_POSITIONS]);
      this.state.setRobotHeldObjects(identifier, robot[PlannedRobotKey.HELD_OBJECTS]);
      if (end.mode !== null) this.state.setRobotContinuedFrom(identifier, end.mode);
    }
    const kept = JSON.stringify(this.state.document);
    this.#runResult = null;
    if (kept === ran) return;
    this.#remember(ran, label);
    // the poses are what the run did, not an edit of the person after it
    if (this.#runPlan === ran) this.#runPlan = kept;
    if (this.#validationUsedBy === ran) this.#validationUsedBy = kept;
    this.render();
  }

  /**
   * Continue from where the simulated run that ended last left the robots and the
   * objects: the plan starts them there, its robots holding what they held, which
   * Undo takes back.
   */
  #continueFromRun() {
    if (!this.#runResultShown() || this.lockedByRun() !== null) return;
    this.#takeRunObjects(this.#runResult, PageChange.CONTINUE_FROM_RUN);
    this.report('');
  }

  /**
   * @returns {boolean} Whether the 3D view shows where the simulated run that ended
   *   last left the robots and the objects: while no world is published and the plan stays as the run
   *   ran it.
   */
  #runResultShown() {
    return this.#runResult !== null && !this.#world.published && !this.#progressHidden && this.#runPlan === JSON.stringify(this.state.document);
  }

  /**
   * @param {Object} run A `RunStatus`.
   * @returns {boolean} Whether the run's live world may be published, so its publisher
   *   is asked for it: once it runs, and for a run on the real robot once it reported
   *   its steps, which it does only after its publisher started. Asked earlier, the
   *   publisher's closed port fails every poll for the half minute a real run prepares.
   */
  #publishes(run) {
    if (!LIVE_STATES.includes(run[RunStatusKey.STATE])) return false;
    // the plan builder says once the world is built; asked earlier, the viewer refuses
    if (run[RunStatusKey.PUBLISHED] === false) return false;
    const real = run[RunStatusKey.MODE] === RunMode.ROBOT && this.#robotExecutor() === ExecutorKind.REAL;
    return !real || (run[RunStatusKey.EVENTS] ?? []).length > 0;
  }

  /**
   * @returns {Promise<PageWorld>} What the live world shows, its constraints sent once
   *   the performing robot's plan is published.
   */
  async #readWorld() {
    const live = this.#live;
    const read = (route, ask) => this.#read(liveTopic(BuilderTopic.LIVE, route), ask);
    const info = await read(LiveRoute.INFO, () => live.info());
    if (!info[LiveInfoKey.RUNNING]) return PageWorld.empty();
    const [catalog, captured, roster, plan, surfaces] = await Promise.all([
      read(LiveRoute.OBJECTS, () => live.objects()),
      read(LiveRoute.CAPTURED_OBJECTS, () => live.capturedObjects()),
      read(LiveRoute.ROBOTS, () => live.robots()),
      read(LiveRoute.PLAN, () => live.plan()),
      read(LiveRoute.SURFACES, () => live.surfaces()),
    ]);
    const keys = LiveNames.objectKeys(catalog);
    const nodes = LiveNames.stepNodes(plan);
    const statuses = this.state.steps().map((step, index) => nodes[index]?.[LivePlanNodeKey.STATUS] ?? null);
    const observations = this.state.steps().map((step, index) => new Map((nodes[index]?.[LivePlanNodeKey.CONSTRAINTS] ?? []).map((observed) => [observed[ConstraintObservationKey.TEXT], observed[ConstraintObservationKey.OBSERVATION] ?? null])));
    if (this.#run[RunStatusKey.MODE] !== RunMode.STAGE) await this.#sendConstraints(plan);
    const seen = (plan[LivePlanKey.NODES] ?? []).filter((node) => (node[LivePlanNodeKey.IMAGES] ?? []).length > 0).at(-1);
    const images = (seen?.[LivePlanNodeKey.IMAGES] ?? []).map((image) => ({ ...image, url: live.perceptionImageUrl(image[PerceptionImageKey.FILE]) }));
    const world = new PageWorld({ keys, objects: new Map(), robots: new Map(), statuses, observations, surfaces: namesByType(surfaces[SurfacesKey.SURFACES] ?? []), images, published: true });
    world.move(roster, captured, this.#robotIdentities());
    return world;
  }

  /**
   * Move the robots and objects of a published live world in the 3D view as often as
   * the scene page does, between the polls of the run and its other parts.
   * @returns {Promise<void>} Settles once the live world answered.
   */
  async #follow() {
    if (this.#followed) {
      this.#followAgain = true;
      return;
    }
    await this.#followOnce();
    if (!this.#followAgain) return;
    this.#followAgain = false;
    await this.#follow();
  }

  /**
   * Move the robots and objects of a published live world in the 3D view once.
   * @returns {Promise<void>} Settles once the live world answered.
   */
  async #followOnce() {
    if (this.#followed || this.#unanswered !== null) return;
    if (!this.#world.published) return this.#postureFollowed() ? this.#followPosture() : undefined;
    // nothing moves in the twin staged in simulation for the scene page
    if (this.#quietTwin()) return;
    this.#followed = true;
    const live = this.#live;
    const answer = await Promise.all([
      this.#read(liveTopic(BuilderTopic.LIVE, LiveRoute.ROBOTS), () => live.robots()),
      this.#read(liveTopic(BuilderTopic.LIVE, LiveRoute.CAPTURED_OBJECTS), () => live.capturedObjects()),
    ]).catch(() => null);
    this.#followed = false;
    if (!answer || !this.#world.published || !this.state) return;
    this.#world.move(...answer, this.#robotIdentities());
    this.#noteRunObjects();
    this.#noteSceneChange();
    this.#showScene();
  }

  /**
   * Put the robot whose plan is edited in the posture the real robot reports, while no
   * run publishes a world.
   * @returns {Promise<void>} Settles once the plan builder answered.
   */
  async #followPosture() {
    this.#followed = true;
    const answer = await this.#read(BuilderTopic.POSTURE, () => this.#environment.api.posture()).catch((error) => error);
    this.#followed = false;
    if (this.#world.published || !this.state) return;
    if (answer instanceof Error) {
      if (!this.#mirroring) return;
      this.#postureStale = `The plan builder does not answer (${answer.message})`;
      this.#showScene();
      return;
    }
    this.#mirrored = answer[RobotPostureKey.JOINT_POSITIONS] ?? {};
    this.#mirroring = answer[RobotPostureKey.MIRRORED] ?? false;
    this.#postureStale = this.#mirroring ? postureSilence(answer[RobotPostureKey.ARMS] ?? []) : null;
    if (this.#mirroring || Object.keys(this.#mirrored).length > 0) this.#showScene();
  }

  /**
   * @returns {Array<string>} The plan's robot identities, which namespace the live
   *   robots' names.
   */
  #robotIdentities() {
    return this.state.robots().map((robot) => robot[PlannedRobotKey.IDENTIFIER]);
  }

  /**
   * Attach the performing robot's constraints to its published plan, each once.
   * @param {Object} plan The live plan.
   * @returns {Promise<void>} Settles once every new constraint was sent.
   */
  async #sendConstraints(plan) {
    for (const request of LiveNames.constraintRequests(plan, this.state.steps())) {
      const key = JSON.stringify(request);
      if (this.#attached.has(key)) continue;
      this.#attached.add(key);
      await this.#live.attach(request).catch((error) => this.report(`The live plan refused a constraint: ${error.message}`, Tone.ERROR));
    }
  }

  /**
   * Apply a marker dragged in the 3D view to the plan, and to the live world for an
   * object while it is published; a robot's marker goes back while a run goes, which
   * says so.
   * @param {Selection} selection The marker.
   * @param {Array<number>} pose Its new pose.
   */
  #placed(selection, pose) {
    if (selection.kind === MarkerKind.ROBOT) {
      // the real robot's marker is fixed in the 3D view; it stands where it is
      const locked = this.realRobot(this.state.robot(selection.identifier)) ? '' : this.lockedByRun();
      if (locked !== null) {
        if (locked) this.report(locked);
        this.render();
        return;
      }
      const height = PlanPose.position(this.state.robot(selection.identifier)[PlannedRobotKey.POSE])[PoseIndex.Z];
      this.edit(() => this.state.setRobotPose(selection.identifier, PlanPose.of(...PlanPose.position(pose).slice(0, 2), height, PlanPose.yaw(pose))));
      return;
    }
    if (selection.kind === MarkerKind.TARGET) {
      this.edit(() => this.state.setTarget(selection.identifier, selection.field, pose));
      return;
    }
    this.placeObject(selection.identifier, this.#rested(selection, pose));
  }

  /**
   * Fill the plan's objects with what the robot finds on its table: where its camera
   * sees the table now through its perception, else as the twin holds them.
   * @returns {Promise<void>} Settles once the objects are filled or the scan refused.
   */
  async scanScene() {
    if (this.busy()) return;
    const scan = await this.#scan('The scan');
    if (!scan) return;
    this.#takeFoundObjects(scan[SceneScanKey.OBJECTS], PageChange.SCAN);
    this.#showScanImages(scan);
    this.#announce(Tone.SUCCESS, scanMessage(scan));
  }

  /**
   * Look once through the attached robot's perception and sync the plan's objects with
   * what it sees, as its profile declares: a robot seeing its whole workspace replaces
   * them, one seeing only what is in view updates those in view. A look that changes an
   * object asks first, listing what changes; applied, it is one Undo step. Nothing
   * moves the robot: the scan only asks its perception, and the plan builder refuses a
   * scan while a plan runs.
   * @returns {Promise<void>} Settles once the changes are offered, applied or refused.
   */
  async syncObjects() {
    const sync = this.syncKind();
    if (sync === null || this.busy()) return;
    this.#settleSync(null);
    const before = JSON.stringify(this.state.objects());
    const scan = await this.#scan(SyncText.request(sync));
    if (!scan) return;
    this.#showScanImages(scan);
    if (JSON.stringify(this.state.objects()) !== before) {
      this.#announce(Tone.WARNING, SyncText.CHANGED_MEANWHILE);
      return;
    }
    if (scan[SceneScanKey.GROUNDING] === DetectionGrounding.ASSUMED) {
      this.#announce(Tone.WARNING, SyncText.NOT_IN_VIEW);
      return;
    }
    const result = syncObjects(this.state.objects(), scan, sync, new Date(this.#environment.clock()).toISOString());
    if (!result.changes()) {
      this.#takeFoundObjects(result.objects, PageChange.SYNC);
      this.#announce(Tone.SUCCESS, SyncText.unchanged(sync));
      return;
    }
    this.#pendingSync = { result, before, sync, unrecognized: scan[SceneScanKey.UNRECOGNIZED] ?? 0 };
    this.#showSyncConfirm();
    this.render();
  }

  /**
   * @param {string} request What the person asked for, as the subject of a sentence.
   * @returns {Promise<Object|null>} The `SceneScan` of the plan's scene, or null once its
   *   failure is shown.
   */
  #scan(request) {
    return this.#waitFor(() => this.#environment.api.scan(this.state.document), new FlowRequest(FlowRequest.SCAN)).catch((error) => {
      this.#announceFailure(request, error);
      return null;
    });
  }

  /**
   * Show what perception saw of a scan, opened; hidden after a scan that drew nothing.
   * @param {Object} scan A `SceneScan`.
   */
  #showScanImages(scan) {
    const images = scan[SceneScanKey.IMAGES] ?? [];
    this.#parts.scanFigures.replaceChildren(...seenImageFigures(this.#elements, images));
    this.#parts.scanImages.hidden = images.length === 0;
    this.#parts.scanImages.open = images.length > 0;
  }

  /**
   * Take over the objects a scan or a sync found, as one Undo step. Where they are found
   * is the robot's view, not the person's edit, and a new scan finds it again: a plan
   * without unsaved changes keeps none, one with some keeps them, so no edit of the
   * person's is ever replaced unasked.
   * @param {Array<Object>} objects The `PlannedObject`s found.
   * @param {string} label What Undo names the change.
   */
  #takeFoundObjects(objects, label) {
    const unchanged = !this.#unsaved();
    this.edit(() => {
      this.state.replaceObjects(objects);
      if (unchanged) this.#baseline = JSON.stringify(this.state.document);
    }, label);
  }

  /**
   * List what the pending sync changes in its confirmation, and show it.
   */
  #showSyncConfirm() {
    const { result, sync, unrecognized } = this.#pendingSync;
    const parts = this.#parts;
    const elements = this.#elements;
    const robot = this.state.catalog[PlanBuilderCatalogKey.PROFILE]?.[RobotProfileKey.LABEL] ?? 'the robot';
    const list = elements.create('ul', 'sync-changes');
    const line = (kind, heading, names) => {
      if (names.length === 0) return;
      const item = elements.create('li', `sync-change ${kind}`);
      item.append(elements.create('strong', null, `${heading}: `), elements.create('span', null, names.join(', ')));
      list.append(item);
    };
    line('added', SyncText.ADDED, result.added);
    line('moved', SyncText.MOVED, result.moved.map((moved) => `${moved.identifier} (${Math.round(moved.distance * 100)} cm)`));
    line('gone', SyncText.gone(sync), result.gone);
    line('kept', SyncText.KEPT, result.kept);
    const notes = [elements.create('p', 'muted', SyncText.UNDO)];
    if (unrecognized > 0) notes.unshift(elements.create('p', 'muted', SyncText.unrecognized(unrecognized)));
    const buttons = elements.create('div', 'button-row');
    buttons.append(parts.keepObjects, parts.applySync);
    parts.syncConfirm.replaceChildren(elements.create('p', 'sync-question', SyncText.question(sync, robot)), list, ...notes, buttons);
    parts.syncConfirm.hidden = false;
    parts.applySync.focus?.();
  }

  /**
   * Answer the pending sync's confirmation.
   * @param {boolean|null} apply Whether to apply its changes, or null to drop it unsaid,
   *   as a new look does.
   */
  #settleSync(apply) {
    const pending = this.#pendingSync;
    this.#pendingSync = null;
    this.#parts.syncConfirm.hidden = true;
    this.#parts.syncConfirm.replaceChildren();
    if (pending === null || apply === null) return;
    if (!apply) {
      this.#announce(Tone.IDLE, SyncText.KEPT_CURRENT);
      return;
    }
    if (this.#performing()) {
      this.#announce(Tone.WARNING, SyncText.RUNNING);
      return;
    }
    if (JSON.stringify(this.state.objects()) !== pending.before) {
      this.#announce(Tone.WARNING, SyncText.CHANGED_MEANWHILE);
      return;
    }
    this.#takeFoundObjects(pending.result.objects, PageChange.SYNC);
    this.#announce(Tone.SUCCESS, SyncText.applied(pending.result));
  }

  /**
   * Turn an object about the vertical where it stands, resting on what holds it there.
   * @param {string} identifier The object's identity.
   * @param {number} steps How many turn steps, positive counter-clockwise seen from
   *   above.
   */
  turnObject(identifier, steps) {
    const turned = turnedBy(this.state.object(identifier)[PlannedObjectKey.POSE], steps);
    this.placeObject(identifier, this.#rested(new Selection(MarkerKind.OBJECT, identifier), turned));
  }

  /**
   * @param {Selection} selection An object's marker.
   * @param {Array<number>} pose A pose for the object.
   * @returns {Array<number>} The pose resting on what holds the object there, as the 3D
   *   view finds it; the pose itself without a 3D view.
   */
  #rested(selection, pose) {
    return this.#scene ? this.#scene.rested(selection, pose) : pose;
  }

  /**
   * @param {string} model An object model's identifier.
   * @param {Array<{position: Array<number>, radius: number}>} taken The plan's objects.
   * @returns {Promise<Array<number>|null>} A pose for a new object of the model on a
   *   free spot of a surface ahead of the edited robot, as the 3D view finds it; null
   *   without a 3D view, without such a spot, or when the model does not load, which
   *   the console is told.
   */
  surfaceSpot(model, taken) {
    if (!this.#scene) return Promise.resolve(null);
    const robotPose = this.state.activeRobot()?.[PlannedRobotKey.POSE] ?? PlanPose.of(0, 0, 0, 0);
    const place = this.freePlace();
    return this.#scene.freeSpot(robotPose, model, taken, (pose) => place.reaches(pose)).catch((error) => {
      console.warn(`No free spot on a surface was found for ${model}; it is put ahead of the robot:`, error);
      return null;
    });
  }

  /**
   * Move an object in the plan and, while its world is published, in the live world.
   * @param {string} identifier The object's identity.
   * @param {Array<number>} pose Where it starts.
   */
  placeObject(identifier, pose) {
    this.edit(() => this.state.setObjectPose(identifier, pose));
    const key = this.#quietTwin() ? undefined : this.#world.keys.get(identifier);
    if (key) this.#live.move(key, pose, true).catch((error) => this.#reportError(error));
  }

  // %% showing

  /**
   * @returns {Selection|null} The selected marker.
   */
  #selection() {
    return this.#parts.selection ?? null;
  }

  /**
   * Show the demo process's state and its newest output.
   */
  #showRun() {
    const state = this.#run[RunStatusKey.STATE];
    const active = ACTIVE_STATES.includes(state);
    const parts = this.#parts;
    parts.runState.dataset.state = state;
    showBusy(parts.runState, active && !this.#world.published);
    const log = this.#run[RunStatusKey.LOG] ?? '';
    showText(parts.log, this.#failureOutput ?? (this.#progressHidden ? '' : state === RunState.STOPPED ? withoutStopTraceback(log) : log));
    // the scene page's twin is no run of this page: there is nothing here to stop
    parts.stop.disabled = !active || this.#stopping || this.#quietTwin();
    // what a person acts on only in developer mode, where the checks are chosen
    parts.runtimeCheck.hidden = !this.state.developerMode() || this.state.catalog[PlanBuilderCatalogKey.PROFILE]?.[RobotProfileKey.PERCEPTION]?.[PerceptionSettingsKey.RUNTIME_CHECK] !== RuntimeCheck.LENIENT;
    parts.capture.disabled = !this.#world.published;
    parts.continueRun.hidden = !this.#runResultShown();
    parts.continueRun.disabled = this.lockedByRun() !== null;
    const blocked = this.#blocked();
    for (const button of [parts.stage, parts.perform, parts.simulate, parts.validate, parts.scan, parts.sync]) button.disabled = blocked !== null;
    // a live scene, the scene page's twin too, runs already: it is not started again
    if (this.#liveSceneRuns()) parts.stage.disabled = true;
    const passed = this.#validationPassed();
    parts.robot.disabled = blocked !== null || !(passed || this.#mayOverrideValidation());
    this.#showSafetyStop();
    this.#showRunView();
    // a sign beside the run on the robot, whose explanation shows when pointed at
    showText(parts.validationState, passed || (this.#performing() && this.#validationTaken !== null) ? '✓' : '⚠');
    parts.validationState.title = this.#validationState(passed);
    parts.validationState.setAttribute('aria-label', parts.validationState.title);
    parts.validationState.dataset.passed = String(passed);
    this.#showFlowStatus();
    this.#showButtons(blocked, passed, active);
    this.#showContinuedMode();
  }

  /**
   * @returns {string|null} Why no validation, scan or run may start now, or null when
   *   they may.
   */
  #blocked() {
    if (this.state.catalog[PlanBuilderCatalogKey.MISSING].length > 0) return 'CRAM is not importable here.';
    if (this.#safetyBanner.blocksRuns(this.#run)) return 'Acknowledge the safety stop first.';
    if (this.#waiting) return 'Wait until the current request is answered.';
    if (this.#performing()) return 'A run is going.';
    return null;
  }

  /**
   * @returns {RunProgress} Where the run started last stands, by the edited robot's steps.
   */
  #progress() {
    const run = this.#runCounted() ? this.#run : { ...this.#run, [RunStatusKey.EVENTS]: [] };
    return RunProgress.of(this.state.steps(), (step) => this.state.stepLabel(step), run, (step) => stepParameters(this.state, step));
  }

  /**
   * @returns {boolean} Whether the events of the run started last count against the
   *   plan as it stands: not once the plan was replaced, nor once a run that ended was
   *   followed by a change of its plan, whose steps it would otherwise count anew.
   */
  #runCounted() {
    if (this.#progressHidden) return false;
    return this.#performing() || this.#runPlan === null || this.#runPlan === JSON.stringify(this.state.document);
  }

  /**
   * Keep how the run started last ended as the outcome the status area shows, and open
   * its output when it failed; a run the plan builder no longer knows, as it restarted,
   * was cut off.
   * @param {Object} previous The `RunStatus` the plan builder reported before.
   */
  #noteRunEnd(previous) {
    if (this.#run[RunStatusKey.STATE] === RunState.REFUSED && this.#validation === null) this.#validation = this.#validationTaken;
    // a run saving its record still runs with the validation it took
    if (!ACTIVE_STATES.includes(this.#run[RunStatusKey.STATE])) {
      if (this.#validationTaken !== null && this.#validation === null) this.#validationUsedBy = this.#validationTaken.plan;
      this.#validationTaken = null;
    }
    const real = this.#robotExecutor() === ExecutorKind.REAL;
    const outcome = cutOffOutcome(previous, this.#run, real) ?? runOutcome(this.#run, this.#progress(), real, this.#runFailedValidation);
    if (outcome === null) return;
    this.#outcome = outcome;
    if (outcome.tone === Tone.ERROR) this.#parts.logDetails.open = true;
  }

  /**
   * @returns {{tone: string, text: string}|null} The outcome the status area shows: the
   *   latest step's, except that the outcome of a validation whose plan or scene changed
   *   since says the plan needs validating again.
   */
  #standingOutcome() {
    if (!this.#outcome?.validation || this.#validation === null || this.validatedReport() !== null) return this.#outcome;
    return { tone: Tone.WARNING, text: this.#validationState(false) };
  }

  /**
   * Show where the flow stands in the status area: what happens, in the colour of its
   * kind, with a spinner and the seconds waited while the page waits.
   */
  #showFlowStatus() {
    const facts = new FlowFacts({
      run: this.#run,
      progress: this.#progress(),
      real: this.#robotExecutor() === ExecutorKind.REAL,
      live: this.#world.published,
      request: this.#request,
      stopping: this.#stopping,
      unanswered: this.#unanswered,
      unansweredFor: this.#unansweredSince === null ? 0 : this.#environment.clock() - this.#unansweredSince,
      safety: this.#safetyBanner.state(this.#run),
      revalidate: this.#revalidate(),
      outcome: this.#standingOutcome(),
      missing: this.state.catalog[PlanBuilderCatalogKey.MISSING],
      failedValidation: this.#runFailedValidation,
      twin: this.#quietTwin(),
    });
    const status = flowStatus(facts);
    const now = this.#environment.clock();
    if (status.phase !== this.#phase.phase) this.#phase = { phase: status.phase, since: now };
    const parts = this.#parts;
    parts.flow.dataset.tone = status.tone;
    parts.flow.dataset.busy = String(status.phase !== null);
    parts.flow.setAttribute('aria-live', status.tone === Tone.ERROR ? 'assertive' : 'polite');
    showText(parts.runState, status.text);
    showText(parts.elapsed, status.phase === null ? '' : `${Math.floor((now - this.#phase.since) / 1000)} s`);
  }

  /**
   * Mark the button whose request the page waits for, the next step of the flow and the
   * reason each start button is disabled.
   * @param {string|null} blocked Why no validation, scan or run may start now.
   * @param {boolean} passed Whether the plan as it stands passed its validation.
   * @param {boolean} active Whether the demo's process runs.
   */
  #showButtons(blocked, passed, active) {
    const parts = this.#parts;
    const request = this.#request;
    const modes = { [RunMode.STAGE]: parts.stage, [RunMode.PERFORM]: parts.perform, [RunMode.SIMULATE]: parts.simulate, [RunMode.ROBOT]: parts.robot };
    const waited = request === null ? null : request.kind === FlowRequest.SCAN ? parts.scan : request.kind === FlowRequest.VALIDATE ? parts.validate : modes[request.mode];
    for (const button of [parts.scan, parts.sync, parts.validate, parts.stage, parts.perform, parts.simulate, parts.robot, parts.stop]) {
      const busy = button === waited || (button === parts.sync && waited === parts.scan) || (button === parts.stop && this.#stopping);
      button.dataset.busy = String(busy);
      button.setAttribute('aria-busy', String(busy));
    }
    // only a run on the real robot waits for a validation; a simulation grounds the plan itself
    parts.validate.classList.toggle('primary', blocked === null && !passed && this.#robotExecutor() === ExecutorKind.REAL);
    for (const button of [parts.scan, parts.sync, parts.validate, parts.stage, parts.perform, parts.simulate]) button.title = button.disabled ? blocked ?? '' : (button.dataset.hint ?? '');
    if (blocked === null && this.#liveSceneRuns()) parts.stage.title = LIVE_SCENE_RUNS;
    parts.robot.title = parts.robot.disabled ? blocked ?? this.#validationState(passed) : (parts.robot.dataset.hint ?? '');
    const locked = this.#planLocked();
    for (const control of [parts.newPlan, parts.saved, parts.save, parts.templates, parts.replacePlan].filter(Boolean)) {
      control.disabled = locked !== null;
      control.title = locked ?? '';
    }
    parts.stop.title = parts.stop.disabled ? (this.#stopping ? 'Stopping the run…' : 'No run to stop.') : 'Stop the run.';
    this.#showHistory();
  }

  /**
   * Offer first the simulated run of the mode the active robot was continued from, and,
   * while it holds what that run left in its grippers, note beside the run buttons that
   * a run of the other kind, with or without physics, may not hold it so. Nothing is
   * refused: the person may run either.
   */
  #showContinuedMode() {
    const parts = this.#parts;
    const robot = this.state.activeRobot();
    const mode = robot?.[PlannedRobotKey.CONTINUED_FROM] ?? null;
    const offered = [[RunMode.PERFORM, parts.perform], [RunMode.SIMULATE, parts.simulate]];
    for (const [shown, button] of offered) button.classList.toggle('primary', shown === mode && !button.hidden);
    const held = Object.keys(robot?.[PlannedRobotKey.HELD_OBJECTS] ?? {});
    const physical = PHYSICAL_EXECUTORS.has(this.#executorOf(mode));
    const otherKind = offered.some(([shown, button]) => !button.hidden && PHYSICAL_EXECUTORS.has(this.#executorOf(shown)) !== physical);
    const note = mode !== null && held.length > 0 && otherKind ? heldModeNote(robot[PlannedRobotKey.LABEL], held, physical) : '';
    showText(parts.modeNote, note);
    parts.modeNote.hidden = note === '';
  }

  /**
   * @param {string|null} mode A `RunMode`.
   * @returns {string|undefined} The `ExecutorKind` a run of the mode executes with: the
   *   robot profile's, else the mode's default.
   */
  #executorOf(mode) {
    const executors = this.state.catalog[PlanBuilderCatalogKey.PROFILE]?.[RobotProfileKey.EXECUTORS] ?? {};
    return executors[mode] ?? DEFAULT_EXECUTORS[mode];
  }

  /**
   * @returns {string|null} Why the robots and the plan may not be changed while a run
   *   starts or goes, or null when no run does.
   */
  lockedByRun() {
    return this.#performing() || this.#request?.kind === FlowRequest.START ? 'Wait until the run ends.' : null;
  }

  /**
   * @returns {string|null} Why the plan may not be changed, opened or saved now, or null
   *   when it may.
   */
  #planLocked() {
    const run = this.lockedByRun();
    if (run !== null) return run;
    if (this.#request !== null) return 'Wait until the current request is answered.';
    if (this.#savingPlan) return 'Wait until the plan is saved.';
    return null;
  }

  /**
   * @returns {boolean} Whether an acknowledged safety stop of a run on the robot needs a
   *   new validation before the plan restarts.
   */
  #revalidate() {
    return this.#safetyBanner.state(this.#run) === SafetyBannerState.ACKNOWLEDGED && this.#run[RunStatusKey.MODE] === RunMode.ROBOT && !this.#validationPassed() && !this.#mayOverrideValidation();
  }

  /**
   * Show the run view in the plan column while a run is to be followed, else the
   * editable steps.
   */
  #showRunView() {
    const parts = this.#parts;
    const robot = this.state.activeRobot();
    parts.steps.list.hidden = this.#runShown;
    parts.runView.element.hidden = !this.#runShown;
    showText(parts.runToggle, this.#runShown ? 'Edit plan' : 'Show run');
    parts.runToggle.hidden = !this.#runShown && (!this.#runCounted() || (this.#run[RunStatusKey.EVENTS] ?? []).length === 0);
    showText(parts.planTitle, `${this.#runShown ? 'Run' : 'Plan'} of ${robot?.[PlannedRobotKey.LABEL] ?? 'no robot'}`);
    if (!this.#runShown) return;
    parts.runView.render(this.#progress(), this.#cameraImages);
  }

  /**
   * @param {boolean} passed Whether the plan as it stands passed its validation.
   * @returns {string} What the page says of the plan's validation, shown when the sign
   *   beside the run on the robot is pointed at.
   */
  #validationState(passed) {
    if (passed) return 'Validated.';
    // a run on the real robot takes the validation away as it starts, for the next run
    if (this.#performing() && this.#validationTaken !== null) return VALIDATED_FOR_THIS_RUN;
    if (this.validatedReport() !== null) return 'Validation failed.';
    const where = this.#robotExecutor() === ExecutorKind.REAL ? 'the real robot' : 'the robot';
    const override = this.#mayOverrideValidation() ? ` Developer mode runs it on ${where} anyway, unchecked.` : '';
    if (this.#validation === null && this.#validationUsedBy === JSON.stringify(this.state.document)) return `${VALIDATION_USED}${override}`;
    if (this.#validation === null) return `Not validated.${override}`;
    return `${this.#validation.sceneChanged ? 'Scene' : 'Plan'} changed since its validation.${override}`;
  }

  /**
   * Show the environment, the markers and the live poses in the 3D view.
   */
  #showScene() {
    if (!this.#scene) return;
    this.#dropOutdatedTrail();
    // the robot's own table holds dragged objects, as the environment's furniture does
    this.#scene.setSupports(this.freePlace().supports());
    if (this.#goalMode && this.#showGoalScene()) return;
    const environment = this.state.field(PlanKey.ENVIRONMENT) || null;
    if (environment !== this.#shownEnvironment) {
      this.#shownEnvironment = environment;
      this.#readAnnotations(environment);
      this.#showEnvironment(environment);
    }
    const result = this.#runResultShown();
    // the plan's own posture, unless the live world, the run's result or the real robot shows another
    const postures = new Map(this.state.robots().filter((robot) => Object.keys(robot[PlannedRobotKey.JOINT_POSITIONS] ?? {}).length > 0).map((robot) => [robot[PlannedRobotKey.IDENTIFIER], robot[PlannedRobotKey.JOINT_POSITIONS]]));
    const robots = new Map();
    for (const [identifier, robot] of this.#world.robots) {
      robots.set(identifier, robot[RobotInstanceKey.POSE]);
      postures.set(identifier, robot[RobotInstanceKey.JOINT_POSITIONS] ?? {});
    }
    if (result) {
      for (const [identifier, robot] of this.#runResult.robots) {
        robots.set(identifier, robot[PlannedRobotKey.POSE]);
        postures.set(identifier, robot[PlannedRobotKey.JOINT_POSITIONS]);
      }
    }
    const edited = this.state.activeRobot()?.[PlannedRobotKey.IDENTIFIER];
    if (!this.#world.published && edited !== undefined && Object.keys(this.#mirrored).length > 0) postures.set(edited, this.#mirrored);
    const stale = !this.#world.published && this.#postureStale !== null ? new Set([edited]) : new Set();
    this.#parts.posture.hidden = stale.size === 0;
    showText(this.#parts.posture, stale.size === 0 ? '' : `${this.#postureStale} — the picture may not match the robot.`);
    const objects = result ? this.#runResult.objects : this.#world.objects;
    this.#scene.show(this.state, { objects, robots, postures, colors: this.#perceivedColors(), stale, unseen: unseenInLatestLook(this.state.objects()) }, this.#overlay());
    const shown = viewMode({ published: this.#world.published, result, starting: LIVE_STATES.includes(this.#run[RunStatusKey.STATE]), mode: this.#run[RunStatusKey.MODE] ?? null, real: this.#robotExecutor() === ExecutorKind.REAL, mirroring: this.#mirroring });
    showText(this.#parts.viewMode, shown.text);
    this.#parts.viewMode.dataset.mode = shown.mode;
  }

  /**
   * @returns {HTMLElement} The folded legend of the 3D view: what each kind of mark
   *   means, in its colour.
   */
  #legend() {
    const elements = this.#elements;
    const list = elements.create('ul');
    for (const entry of LEGEND) {
      const swatch = elements.create('span', 'legend-swatch');
      swatch.dataset.shape = entry.shape;
      swatch.style.color = entry.color;
      swatch.setAttribute('aria-hidden', 'true');
      const item = elements.create('li');
      item.append(swatch, entry.label);
      list.append(item);
    }
    const legend = elements.create('details', 'scene-legend');
    legend.append(elements.create('summary', '', 'Legend'), list);
    return legend;
  }

  /**
   * @returns {Map<string, string>} The color each object a run perceived shows, by the
   *   object's identity, which the 3D view tints it with.
   */
  #perceivedColors() {
    if (!this.#runShown) return new Map();
    const progress = this.#progress();
    return new Map(progress.perceived.filter((seen) => seen.color).map((seen) => [seen.target, seen.color]));
  }

  // %% goal editors

  /**
   * Learn which goal editors suit the robot profile; the console is told of those that
   * could not be loaded.
   * @returns {Promise<void>} Settles once known, or once the list could not be read.
   */
  async #loadGoalEditors() {
    const api = this.#environment.api;
    if (!api.goalEditors) return;
    // the page's boundary for a list it cannot read: the page offers no goal editor and
    // the console says why
    try {
      const listed = await api.goalEditors();
      this.#goalEditors = listed[GoalEditorListKey.EDITORS];
      for (const failed of listed[GoalEditorListKey.UNLOADABLE] ?? []) console.warn(`The goal editor ${failed[GoalEditorKey.IDENTITY]} could not be loaded: ${failed[GoalEditorKey.ERROR]}`);
    } catch (error) {
      console.warn('The goal editors could not be listed; Describe the goal is not offered:', error);
      this.#goalEditors = [];
    }
  }

  /**
   * Open the one goal editor, or the chooser among several.
   */
  #describeGoal() {
    if (this.#goalMode || this.lockedByRun() !== null) return;
    if (this.#goalEditors.length === 1) {
      this.#enterGoalMode(this.#goalEditors[0]);
      return;
    }
    this.#goalChooser ??= new GoalEditorChooser(this.#environment.document, (editor) => this.#enterGoalMode(editor));
    this.#goalChooser.open(this.#goalEditors);
  }

  /**
   * Open a goal editor in the 3D view, in place of the side column, the steps and the
   * run controls; the plan stays as it is until a generated plan replaces it.
   * @param {Object} editor The `GoalEditorDeclaration`.
   * @returns {Promise<void>} Settles once the editor is open or failed to open.
   */
  #enterGoalMode(editor) {
    const parts = this.#parts;
    const environment = this.#environment;
    const api = environment.api;
    this.#beforeGoal = { viewpoint: this.#scene?.viewpoint?.() ?? null, selection: this.#selection() };
    this.#scene?.select(null);
    const mode = new GoalMode({
      document: environment.document,
      editor,
      plan: this.state.document,
      profile: this.state.catalog[PlanBuilderCatalogKey.PROFILE] ?? null,
      objectModels: this.state.catalog[PlanBuilderCatalogKey.OBJECTS] ?? [],
      sdk: environment.sdk,
      load: () => environment.importModule(api.goalEditorModuleUrl(editor)),
      generate: (identity, goal, plan) => api.generateFromGoal(identity, goal, plan),
      ask: (identity, route, body) => api.askGoalEditor(identity, route, body),
      view: {
        redraw: () => this.#showScene(),
        frameOn: (bounds, direction) => this.#scene?.frameOn(bounds, direction),
        select: (selection) => this.#scene?.select(selection),
      },
      accept: (plan) => this.#acceptGenerated(editor, plan),
      cancel: () => this.#leaveGoalMode(true),
    });
    this.#goalMode = mode;
    for (const part of parts.planParts) part.hidden = true;
    // what the view shows is the editor's, not a run's
    if (parts.viewMode) parts.viewMode.hidden = true;
    if (parts.trailToggle) parts.trailToggle.hidden = true;
    parts.builderBar.after(mode.bar);
    parts.main.prepend(mode.side);
    parts.main.classList.add(GOAL_MODE_CLASS);
    this.render();
    return mode.start();
  }

  /**
   * Leave the goal mode, showing the plan builder's parts again and looking from where
   * the view looked before.
   * @param {boolean} restore Whether to pick the marker picked before the mode, as Cancel
   *   does; a replaced plan may no longer hold it.
   */
  #leaveGoalMode(restore) {
    const parts = this.#parts;
    const mode = this.#goalMode;
    if (!mode) return;
    this.#goalMode = null;
    mode.bar.remove();
    mode.side.remove();
    for (const part of parts.planParts) part.hidden = false;
    if (parts.viewMode) parts.viewMode.hidden = false;
    this.#showTrailToggle();
    parts.main.classList.remove(GOAL_MODE_CLASS);
    const before = this.#beforeGoal;
    this.#beforeGoal = null;
    this.render();
    if (!before) return;
    if (before.viewpoint) this.#scene?.lookFrom?.(before.viewpoint);
    if (!restore) return;
    parts.selection = before.selection;
    this.#scene?.select(before.selection);
  }

  /**
   * Replace the plan with a generated one, as one change Undo takes back.
   * @param {Object} editor The `GoalEditorDeclaration` that generated it.
   * @param {Object} plan The generated plan document.
   */
  #acceptGenerated(editor, plan) {
    this.#leaveGoalMode(false);
    this.#forgetRun();
    this.edit(() => this.state.restore(plan), `${GoalModeText.DESCRIBE}: ${editor[GoalEditorKey.TITLE]}`);
    const real = this.#robotExecutor() === ExecutorKind.REAL ? ' Validate it before a run on the real robot.' : '';
    this.report(`Plan generated from the goal: ${stepCount(plan)} steps.${real}`);
  }

  /**
   * Draw what the goal mode shows instead of the plan.
   * @returns {boolean} Whether the goal mode drew the view; false leaves the plan to it.
   */
  #showGoalScene() {
    const shown = this.#goalMode.shown();
    if (shown === null) return false;
    const preview = shown.plan ? new PlanState(this.state.catalog, shown.plan) : null;
    const overlay = (preview === null && shown.overlay) || new SceneOverlay(this.freePlace().zones((preview ?? this.state).zones()));
    this.#scene.show(preview ?? shown.view, { objects: new Map(), robots: new Map() }, overlay);
    return true;
  }

  /**
   * Load an environment into the 3D view, moved as its kept layout says, saying in the
   * status line how far it is.
   * @param {string|null} environment The environment's bundle, or null for the floor.
   */
  #showEnvironment(environment) {
    if (environment) this.#pageStatus.loadingFiles(environment);
    const layout = layoutOf(this.state.catalog[PlanBuilderCatalogKey.LAYOUTS], environment);
    this.#scene.showEnvironment(environment, layout, (done, total) => this.#pageStatus.loadingFiles(environment, done, total)).then(() => {
      if (environment !== this.#shownEnvironment) return;
      this.#pageStatus.ready(this.#readyText);
      this.#scene?.frame();
    });
  }

  // %% layout

  /**
   * Build the page's frame.
   */
  #layout() {
    const elements = this.#elements;
    const parts = this.#parts;
    const document = this.#environment.document;
    parts.name = elements.input('text', PlanAction.NAME, () => this.edit(() => this.state.setField(PlanKey.NAME, parts.name.value.trim())));
    parts.task = elements.input('text', PlanAction.TASK, () => this.edit(() => this.state.setField(PlanKey.TASK, parts.task.value.trim())));
    parts.task.placeholder = TASK_HINT.PLACEHOLDER;
    parts.task.title = TASK_HINT.TITLE;
    parts.environment = new EnvironmentView(document, this);
    parts.saved = this.#choice(PlanAction.OPEN, this.#planChoices(), OPEN_PROMPT.value, (value) => {
      this.#replacePlan(() => {
        this.#forgetRun();
        this.#open(value).then(() => this.render());
      });
    });
    const bar = elements.create('header', 'bar builder-bar');
    const plansRow = elements.create('div', 'button-row');
    parts.newPlan = elements.button('New', PlanAction.NEW, () => this.#replacePlan(() => this.#newPlan()));
    parts.save = elements.button('Save', PlanAction.SAVE, () => this.#save());
    parts.undo = elements.button('Undo', PlanAction.UNDO, () => this.undo());
    parts.redo = elements.button('Redo', PlanAction.REDO, () => this.redo());
    plansRow.append(parts.newPlan, parts.saved, parts.save, parts.undo, parts.redo);
    if ((this.state.catalog[PlanBuilderCatalogKey.TEMPLATES] ?? []).length > 0) {
      parts.templates = this.#choice(PlanAction.NEW_FROM_TEMPLATE, this.#templateChoices(), TEMPLATE_PROMPT.value, (value) => {
        parts.templates.value = TEMPLATE_PROMPT.value;
        this.#replacePlan(() => this.#newFromTemplate(value));
      });
      plansRow.append(parts.templates);
    }
    if (this.state.skills().length > 0) {
      parts.developer = elements.input('checkbox', PlanAction.DEVELOPER_MODE, () => this.#setDeveloperMode(parts.developer.checked));
      parts.developer.checked = this.state.developerMode();
      plansRow.append(elements.label('developer mode', parts.developer));
    }
    parts.replaceText = elements.create('span');
    parts.replacePlan = elements.button(REPLACE_LABELS.replace, PlanAction.REPLACE_PLAN, () => this.#settleReplace(true));
    parts.keepPlan = elements.button(REPLACE_LABELS.keep, PlanAction.KEEP_PLAN, () => this.#settleReplace(false));
    parts.replaceConfirm = elements.create('div', 'replace-confirm');
    parts.replaceConfirm.setAttribute('role', 'alert');
    parts.replaceConfirm.hidden = true;
    parts.replaceConfirm.append(parts.replaceText, parts.keepPlan, parts.replacePlan);
    elements.listen(parts.replaceConfirm, DomEvent.KEY_DOWN, (event) => this.#confirmKey(event));
    parts.agentNote = elements.create('p', 'agent-note', AgentText.EDITING);
    parts.agentNote.setAttribute('role', 'status');
    parts.agentNote.hidden = true;
    bar.append(elements.create('strong', 'builder-title', 'Plan builder'), elements.label('name', parts.name), elements.label('task', parts.task), plansRow, parts.agentNote, parts.replaceConfirm);

    parts.robots = new RobotsView(document, this);
    parts.steps = new StepsView(document, this);
    const api = this.#environment.api;
    const pictures = new ObjectPictures({
      url: (address) => api.thumbnailUrl(address),
      snapshot: this.#environment.snapshot,
      keep: (model, picture) => api.keepThumbnail(model, picture),
    });
    const sync = this.syncKind();
    parts.sync = elements.button(SyncText.button(sync ?? RobotSync.WORKSPACE), PlanAction.SYNC_OBJECTS, () => this.syncObjects());
    parts.sync.dataset.hint = SyncText.hint(sync ?? RobotSync.WORKSPACE);
    parts.sync.hidden = sync === null;
    parts.keepObjects = elements.button(SyncText.KEEP, PlanAction.KEEP_OBJECTS, () => this.#settleSync(false));
    parts.applySync = elements.button(SyncText.APPLY, PlanAction.APPLY_SYNC, () => this.#settleSync(true));
    parts.applySync.className = 'primary';
    parts.syncConfirm = elements.create('div', 'sync-confirm');
    parts.syncConfirm.setAttribute('role', 'alert');
    parts.syncConfirm.hidden = true;
    elements.listen(parts.syncConfirm, DomEvent.KEY_DOWN, (event) => {
      if (event.key !== ConfirmKey.KEEP) return;
      event.preventDefault();
      this.#settleSync(false);
    });
    parts.objects = new ObjectsView(document, this, pictures, { button: parts.sync, confirm: parts.syncConfirm }, () => this.#environment.clock());
    // a profile naming the sentences it offers lets the person write none of their own
    const named = Boolean(this.state.catalog[PlanBuilderCatalogKey.PROFILE]?.[RobotProfileKey.CONSTRAINTS]);
    parts.constraints = new ConstraintsView(document, this, new ConstraintSentences(this.state.catalog[PlanBuilderCatalogKey.CONSTRAINT_RULES], this.#environment.storage, !named));
    const side = elements.create('aside', 'builder-side');
    side.append(
      this.#section('Skills', parts.steps.palette, 'Click or drag a skill into the plan.'),
      this.#section('Constraints', parts.constraints.element, 'Drag a sentence onto a step.'),
      this.#section('Objects', parts.objects.element),
      this.#section('Robots', parts.robots.element, 'Pick a robot to edit its plan.'),
      this.#section('Environment', parts.environment.element),
    );
    parts.planTitle = elements.create('h2');
    parts.runView = new RunView(elements);
    parts.runToggle = elements.button('Show run', PlanAction.TOGGLE_RUN, () => {
      this.#runShown = !this.#runShown;
      this.render();
    });
    parts.describeGoal = elements.button(GoalModeText.DESCRIBE, PlanAction.DESCRIBE_GOAL, () => this.#describeGoal());
    parts.describeGoal.className = 'describe-goal';
    parts.describeGoal.hidden = true;
    const planHead = elements.create('div', 'plan-head');
    planHead.append(parts.planTitle, parts.describeGoal, parts.runToggle);
    const planColumn = elements.create('section', 'builder-plan');
    planColumn.append(planHead, parts.steps.list, parts.runView.element);

    parts.stage = elements.button(RUN_LABELS[RunMode.STAGE], PlanAction.STAGE, () => this.#start(RunMode.STAGE));
    parts.perform = elements.button(RUN_LABELS[RunMode.PERFORM], PlanAction.PERFORM, () => this.#start(RunMode.PERFORM));
    parts.simulate = elements.button(RUN_LABELS[RunMode.SIMULATE], PlanAction.SIMULATE, () => this.#start(RunMode.SIMULATE));
    parts.validate = elements.button('Validate', PlanAction.VALIDATE, () => this.validate());
    parts.validate.dataset.hint = 'Tries every step in simulation; nothing moves.';
    parts.scan = elements.button('Scan scene', PlanAction.SCAN_SCENE, () => this.scanScene());
    parts.scan.dataset.hint = 'Fills the plan\'s objects from the camera.';
    // a profile declaring how its robot syncs offers the sync in the objects list
    // instead, attached to the robot only: in simulation it would re-read the twin
    parts.scan.hidden = Boolean(this.state.catalog[PlanBuilderCatalogKey.PROFILE]?.[RobotProfileKey.SYNC]);
    const executors = this.state.catalog[PlanBuilderCatalogKey.PROFILE]?.[RobotProfileKey.EXECUTORS] ?? {};
    if (executors[RunMode.STAGE] !== ExecutorKind.REAL) parts.stage.dataset.hint = STAGE_TITLE;
    for (const [mode, button] of [[RunMode.PERFORM, parts.perform], [RunMode.SIMULATE, parts.simulate]]) {
      const hint = EXECUTOR_TITLES[executors[mode] ?? DEFAULT_EXECUTORS[mode]];
      if (hint) button.dataset.hint = hint;
    }
    // "Simulate with physics" is offered only where it runs physics; a profile that
    // simulates without, as "Simulate (no physics)" does, is offered that run once
    parts.simulate.hidden = !PHYSICAL_EXECUTORS.has(executors[RunMode.SIMULATE] ?? DEFAULT_EXECUTORS[RunMode.SIMULATE]);
    const robotExecutor = this.#robotExecutor();
    const onRealRobot = robotExecutor === ExecutorKind.REAL;
    parts.robot = elements.button(onRealRobot ? 'Run on the real robot' : 'Run on robot', PlanAction.RUN_ON_ROBOT, () => this.#runOnRobot());
    parts.robot.hidden = robotExecutor === null;
    if (onRealRobot) {
      parts.robot.classList.add('real-robot');
      parts.robot.dataset.hint = EXECUTOR_TITLES[ExecutorKind.REAL];
    }
    parts.stop = elements.button('Stop', PlanAction.STOP, () => this.#stop());
    parts.capture = elements.button('Capture live poses', PlanAction.CAPTURE, () => this.#capture());
    parts.continueRun = elements.button(CONTINUE_FROM_RUN, PlanAction.CONTINUE_FROM_RUN, () => this.#continueFromRun());
    parts.continueRun.hidden = true;
    // the live scene to capture from is a simulated one, whose poses do not belong in a plan for the real robot
    parts.capture.hidden = onRealRobot;
    parts.safetyMessage = elements.create('strong', 'safety-message');
    parts.acknowledgeStop = elements.button('Acknowledge', PlanAction.ACKNOWLEDGE_STOP, () => this.#acknowledgeStop());
    parts.restartPlan = elements.button('Restart from the beginning', PlanAction.RESTART_PLAN, () => this.#restartPlan());
    parts.abortPlan = elements.button('Abort', PlanAction.ABORT_PLAN, () => this.#abortPlan());
    parts.safety = elements.create('div', 'safety-banner');
    parts.safety.setAttribute('role', 'alert');
    parts.safety.hidden = true;
    parts.safety.append(parts.safetyMessage, parts.acknowledgeStop, parts.restartPlan, parts.abortPlan);
    // the flow in its order first, then the simulated runs, the tools, and apart from them all the run on the robot
    const flowRow = elements.create('div', 'button-row flow-actions');
    parts.runtimeCheck = elements.create('span', 'runtime-check', LENIENT_CHECK.LABEL);
    parts.runtimeCheck.title = LENIENT_CHECK.TITLE;
    flowRow.append(parts.scan, parts.validate, parts.stop, parts.runtimeCheck);
    const simulatedRow = elements.create('div', 'button-row');
    parts.modeNote = elements.create('span', 'mode-note');
    parts.modeNote.setAttribute('aria-live', 'polite');
    parts.modeNote.hidden = true;
    simulatedRow.append(parts.stage, parts.perform, parts.simulate, parts.modeNote);
    const toolRow = elements.create('div', 'button-row tool-actions');
    toolRow.append(
      parts.continueRun,
      parts.capture,
      elements.button('Look at the plan', PlanAction.FRAME, () => this.#scene?.frameMarkers()),
      elements.button('Write demo', PlanAction.WRITE_DEMO, () => this.#writeDemo()),
    );
    for (const button of toolRow.children) button.title = TOOL_TITLES[button.dataset.action];
    const robotRow = elements.create('div', ROBOT_RUN_ROW);
    robotRow.hidden = parts.robot.hidden;
    parts.validationState = elements.create('span', 'validation-state');
    robotRow.append(parts.robot, parts.validationState);
    const runRow = elements.create('div', 'run-row');
    runRow.append(flowRow, simulatedRow, toolRow, robotRow);
    parts.runState = elements.create('span', 'run-state');
    parts.elapsed = elements.create('span', 'flow-elapsed');
    parts.flow = elements.create('div', 'flow-status');
    parts.flow.setAttribute('role', 'status');
    const indicator = elements.create('span', 'flow-indicator');
    indicator.setAttribute('aria-hidden', 'true');
    parts.flow.append(indicator, parts.runState, parts.elapsed);
    parts.message = elements.create('span', 'message');
    parts.posture = elements.create('span', 'run-state posture-state');
    parts.posture.dataset.state = RunState.FAILED;
    parts.posture.hidden = true;
    parts.log = elements.create('pre', 'run-log');
    parts.output = elements.create('pre', 'demo-source');
    const stage = elements.create('div', 'builder-stage');
    const controls = elements.create('div', 'builder-controls');
    const lines = elements.create('div', 'status-row');
    lines.append(parts.posture, parts.message);
    controls.append(parts.safety, parts.flow, runRow, lines, this.#statusLine);
    const output = elements.create('div', 'builder-output');
    parts.logDetails = this.#details('Run output', parts.log);
    parts.scanFigures = elements.create('div');
    parts.scanImages = this.#details('What the scan saw', parts.scanFigures);
    parts.scanImages.className = 'scan-images';
    parts.scanImages.hidden = true;
    const demo = this.#details('Generated demo', parts.output);
    // the demo is generated from the plan as it stands whenever its section opens
    elements.listen(demo, DomEvent.TOGGLE, () => demo.open && this.#generateDemo());
    output.append(parts.logDetails, parts.scanImages, demo);
    const view = elements.create('section', 'builder-view');
    view.append(controls, stage, output);
    const main = elements.create('div', 'builder-main');
    main.append(side, planColumn, view);
    // what the goal mode hides while an editor is open, the 3D view staying
    parts.planParts = [bar, side, planColumn, controls, output];
    parts.builderBar = bar;
    parts.main = main;
    // the flow sits after the side panel and the steps; the keyboard reaches it first
    const skip = elements.button('Skip to Scan scene, Validate, Run and Stop', PlanAction.SKIP_TO_FLOW, () => this.#focusFlow(flowRow));
    skip.className = 'skip-link';
    this.#root.replaceChildren(skip, bar, main);
    if (this.#environment.createScene) {
      parts.viewMode = elements.create('span', 'scene-mode');
      parts.trailCheckbox = elements.input('checkbox', PlanAction.SHOW_CHECKED_PATH, () => this.#setTrailShown(parts.trailCheckbox.checked));
      parts.trailCheckbox.checked = this.#trailShown;
      parts.trailToggle = elements.label(SHOW_CHECKED_PATH, parts.trailCheckbox, 'scene-trail');
      parts.trailToggle.title = CHECKED_PATH_TITLE;
      parts.trailToggle.hidden = true;
      stage.append(parts.viewMode, this.#legend(), parts.trailToggle);
      this.#scene = this.#environment.createScene(
        stage,
        new PlanSceneListeners(
          (selection) => {
            if (this.#goalMode) {
              this.#goalMode.scene.picked(selection);
              return;
            }
            parts.selection = selection;
            parts.objects.render(selection?.kind === MarkerKind.OBJECT ? selection.identifier : null);
            const robot = selection?.kind === MarkerKind.ROBOT ? selection.identifier : null;
            if (robot && robot !== this.state.activeRobot()?.[PlannedRobotKey.IDENTIFIER] && this.lockedByRun() === null) this.edit(() => this.state.selectRobot(robot));
          },
          (selection, pose) => (this.#goalMode ? this.#goalMode.scene.placed(selection, pose) : this.#placed(selection, pose)),
          (error) => this.report(error.message, Tone.ERROR),
          (selection, pose) => {
            if (this.#goalMode) return this.#goalMode.scene.moving(selection, pose);
            return selection.kind === MarkerKind.TARGET ? this.movingMarker(selection, pose) : null;
          },
        ),
      );
      // an object is put down by dragging it onto a table, a shelf or another object
      this.#scene.restOnSurfaces();
    } else {
      stage.append(elements.create('p', 'empty', 'This browser cannot show the 3D view; the plan can still be composed.'));
    }
  }

  /**
   * Focus the first flow button that may be pressed now, which during a run is Stop,
   * else the row holding them.
   * @param {HTMLElement} flowRow The row of the flow buttons.
   */
  #focusFlow(flowRow) {
    const parts = this.#parts;
    const button = [parts.scan, parts.validate, parts.robot, parts.stop].find((candidate) => !candidate.disabled && !candidate.hidden);
    if (button) {
      button.focus();
      return;
    }
    flowRow.tabIndex = -1;
    flowRow.focus();
  }

  /**
   * A select whose choice is taken only when the person makes it: picked with the
   * mouse or opened list, or browsed to with the arrow keys and taken with Enter, which
   * a browser changing the value at every arrow key would take at once otherwise.
   * @param {string} action The select's `PlanAction` value.
   * @param {Array<{value: string, label: string}>} options The options; the one with
   *   the empty value chooses nothing.
   * @param {string} value The value selected.
   * @param {function(string): void} choose Called with the chosen value.
   * @returns {HTMLSelectElement} The select.
   */
  #choice(action, options, value, choose) {
    const elements = this.#elements;
    let browsing = false;
    const select = elements.select(action, options, value, (chosen) => {
      if (!browsing && chosen) choose(chosen);
    });
    elements.listen(select, DomEvent.KEY_DOWN, (event) => {
      if (event.key === CHOOSING_KEY) {
        browsing = false;
        select.title = '';
        if (select.value) choose(select.value);
      } else if (!event.altKey && !event.ctrlKey && !event.metaKey && (BROWSING_KEYS.includes(event.key) || /^\S$/u.test(event.key))) {
        browsing = true;
        select.title = BROWSING_HINT;
      }
    });
    elements.listen(select, DomEvent.MOUSE_DOWN, () => {
      browsing = false;
      select.title = '';
    });
    elements.listen(select, DomEvent.BLUR, () => {
      if (!browsing) return;
      browsing = false;
      select.title = '';
      select.value = '';
    });
    return select;
  }

  /**
   * @returns {Array<{value: string, label: string}>} The choices of the saved plans'
   *   select.
   */
  #planChoices() {
    const plans = this.state.catalog[PlanBuilderCatalogKey.PLANS].map((summary) => ({ value: summary[PlanSummaryKey.IDENTIFIER], label: summary[PlanSummaryKey.NAME] }));
    return [OPEN_PROMPT, ...plans];
  }

  /**
   * @param {string} title The section's heading.
   * @param {HTMLElement} content Its content.
   * @param {string=} hint A line explaining it.
   * @returns {HTMLElement} The section.
   */
  #section(title, content, hint = '') {
    const section = this.#elements.create('section', 'builder-section');
    section.append(this.#elements.create('h2', '', title));
    if (hint) section.append(this.#elements.create('p', 'muted', hint));
    section.append(content);
    return section;
  }

  /**
   * @param {string} title The summary.
   * @param {HTMLElement} content What unfolds.
   * @returns {HTMLElement} The folded section.
   */
  #details(title, content) {
    const details = this.#elements.create('details');
    details.append(this.#elements.create('summary', '', title), content);
    return details;
  }

  /**
   * Stop polling and release every part, the 3D view and the listeners.
   */
  dispose() {
    this.#environment.updates?.stop();
    for (const handle of [this.#polling, this.#following, this.#previewPolling]) if (handle !== null) this.#environment.timer.cancel(handle);
    this.#polling = null;
    this.#following = null;
    this.#previewPolling = null;
    for (const part of [this.#parts.environment, this.#parts.robots, this.#parts.steps, this.#parts.objects, this.#parts.constraints]) part?.dispose();
    this.#goalMode?.close();
    this.#goalMode = null;
    this.#goalChooser?.dispose();
    this.#scene?.dispose();
    this.#scene = null;
    this.#elements.dispose();
  }
}

// %% live world

/**
 * Where a run left the plan's objects and robots: each that differs from the plan's.
 */
export class RunEnd {
  /**
   * @param {Map<string, Array<number>>} objects The rounded poses of the objects, by
   *   identity.
   * @param {Map<string, Object>} robots The pose, joint positions and held objects of
   *   the robots, as a `PlannedRobot`'s entries, by identity.
   * @param {string|null} mode The `RunMode` of the run, or null where the plan's robots
   *   do not start from where it left them.
   */
  constructor(objects, robots, mode = null) {
    /**
     * The rounded poses of the objects, by identity.
     * @type {Map<string, Array<number>>}
     */
    this.objects = objects;
    /**
     * The pose, joint positions and held objects of the robots, by identity.
     * @type {Map<string, Object>}
     */
    this.robots = robots;
    /**
     * The `RunMode` of the run, or null.
     * @type {string|null}
     */
    this.mode = mode;
  }

  /**
   * @returns {boolean} Whether the run left everything where the plan starts it.
   */
  isEmpty() {
    return this.objects.size === 0 && this.robots.size === 0;
  }
}

/**
 * What the live world showed at one poll, by the plan's identities.
 */
export class PageWorld {
  /**
   * @param {Object} parts `keys` (object keys by identity), `objects` (poses by
   *   identity), `robots` (live robots by identity), `statuses` (live step statuses by
   *   position), `observations` (each step's constraint observations by text, by
   *   position), `surfaces` (names by type) and `published` (whether a world is up).
   */
  constructor(parts) {
    /**
     * Each object's live key by its identity.
     * @type {Map<string, string>}
     */
    this.keys = parts.keys;
    /**
     * Each object's live pose by its identity.
     * @type {Map<string, Array<number>>}
     */
    this.objects = parts.objects;
    /**
     * Each robot's live instance by its identity.
     * @type {Map<string, Object>}
     */
    this.robots = parts.robots;
    /**
     * The live status of each of the performing robot's steps, by position.
     * @type {Array<string|null>}
     */
    this.statuses = parts.statuses;
    /**
     * What each of the performing robot's constraints observes, by its text, for each
     * step by position.
     * @type {Array<Map<string, string|null>>}
     */
    this.observations = parts.observations;
    /**
     * The live world's surface names by type.
     * @type {Map<string, Array<string>>}
     */
    this.surfaces = parts.surfaces;
    /**
     * The images of the latest perception step of the live plan, each with the `url`
     * it is served at.
     * @type {Array<Object>}
     */
    this.images = parts.images ?? [];
    /**
     * Whether a world is published.
     * @type {boolean}
     */
    this.published = parts.published;
  }

  /**
   * @returns {PageWorld} The state without a live world.
   */
  static empty() {
    return new PageWorld({ keys: new Map(), objects: new Map(), robots: new Map(), statuses: [], observations: [], surfaces: new Map(), images: [], published: false });
  }

  /**
   * Take the live robots and the poses of the live objects this world has keys of.
   * @param {Object} roster The live robots.
   * @param {Object} captured Every free object's pose by key.
   * @param {Array<string>} identities The plan's robot identities.
   */
  move(roster, captured, identities) {
    const poses = captured[ObjectPosesKey.OBJECTS] ?? {};
    this.objects = new Map([...this.keys].filter(([, key]) => poses[key]).map(([identifier, key]) => [identifier, poses[key]]));
    this.robots = LiveNames.robots(roster, identities);
  }

  /**
   * @returns {string} What decides whether the parts besides the 3D view change.
   */
  signature() {
    return JSON.stringify([this.statuses, this.observations.map((observed) => [...observed]), [...this.surfaces], [...this.keys], this.images.map((image) => image.url)]);
  }
}
