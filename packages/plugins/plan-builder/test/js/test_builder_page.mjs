import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  ActionCatalogKey,
  PerceptionImageSource,
  InlineImageKey,
  ActionSchemaKey,
  DetectedObjectText,
  DetectionGrounding,
  DetectionRegionKey,
  RegionKind,
  SceneScanKey,
  ConstraintRequestKey,
  ConstraintRuleKey,
  ConstraintTextKey,
  DemoSourceKey,
  PageState,
  DestinationKey,
  EnvironmentAnnotationsKey,
  SurfaceKey,
  IndexEntryKey,
  LoadedEnvironmentKey,
  UrdfFolderKey,
  PlacementMode,
  PageStateAttribute,
  PlanBuilderCatalogKey,
  PlanBuilderPageParameter,
  PlanKey,
  ObjectModelKey,
  PlannedObjectKey,
  PlannedRobotKey,
  RobotInstanceKey,
  PlanRecordKey,
  PlanStepKey,
  RunMode,
  RunState,
  RunEventKey,
  RunEventKind,
  ArmReportKey,
  RobotPostureKey,
  RunStatusKey,
  SafetyStopKey,
  StepState,
  SavedDemoKey,
  StepConstraintKey,
  StepFailureReason,
  StepValidationKey,
  StepVerdict,
  ValidationReportKey,
  ValidationPreviewKey,
  StepMotionKey,
  ViewerEvent,
  RobotProfileKey,
  RobotSync,
  PerceptionSettingsKey,
  RuntimeCheck,
  ExecutorKind,
  SkillKey,
  PlanTemplateKey,
  ZoneKey,
  SceneBuilderName,
  LiveRoute,
  SharedPlanAuthor,
  SharedPlanKey,
  SharedValidationKey,
} from 'cramera-viewer/protocol.js';
import { BUSY_CLASS, PROGRESS_PROPERTY } from 'cramera-viewer/core/busy.js';
import { EventBus } from 'cramera-viewer/core/event-bus.js';
import { StreamState, UpdateStream, liveTopic } from 'cramera-viewer/core/updates.js';
import { PollInterval } from 'cramera-viewer/live/live-session.js';
import { PanelHost } from 'cramera-viewer/panels/panel-host.js';
import { IMAGE_SOURCES } from 'cramera-viewer/panels/perception-panel.js';
import { AgentText, BuilderEnvironment, BuilderPage, BuilderTopic, PREVIEW_POLL_INTERVAL, CONTINUE_FROM_RUN, DEVELOPER_MODE_KEY, DRAFT_KEY, EXECUTOR_TITLES, FAILURE_LENGTH_LIMIT, RUN_LABELS, LENIENT_CHECK, IDLE_POLL_INTERVAL, POLL_INTERVAL, PageChange, ROBOT_MODEL_KEY, ROBOT_RUN_ROW, RUN_RESULT_VIEW, RunResultText, SCENE_TOLERANCE, TASK_HINT, TOOL_TITLES, URDF_FOLDER_KEY, VALIDATED_FOR_THIS_RUN, VALIDATION_CANCELLED, VALIDATION_LOST, VALIDATION_USED, ViewMode, failureMessage, loadedMessage, scanMessage, viewMode } from '../../src/cramera_plan_builder/web/builder/builder-page.js';
import { NEW_PLAN_NAME } from '../../src/cramera_plan_builder/web/builder/plan-state.js';
import { CONSTRAINT_PLACEHOLDER, NO_SENTENCES, SENTENCES_KEY } from '../../src/cramera_plan_builder/web/builder/constraints-view.js';
import { DRAG_MEDIA_TYPE, DragKind, DragText, DomEvent, PlanAction, PoseAxis } from '../../src/cramera_plan_builder/web/builder/elements.js';
import { LEGEND, MarkerKind, Selection } from '../../src/cramera_plan_builder/web/builder/plan-scene.js';
import { PlanPose } from '../../src/cramera_plan_builder/web/builder/poses.js';
import { OBJECT_GAP } from '../../src/cramera_plan_builder/web/builder/free-place.js';
import { TURN_STEP } from '../../src/cramera_plan_builder/web/builder/surface-place.js';
import { PlaceText } from '../../src/cramera_plan_builder/web/builder/objects-view.js';
import { EMPTY_FOLDER, EnvironmentNote, REAL_ROBOT_POSE, RobotTag, RobotsNote, UrdfButtonTitle } from '../../src/cramera_plan_builder/web/builder/robots-view.js';
import { END_DROP_HINT, NOT_SET, REASON_TEXTS, STEP_PALETTE_SIZE, noAnnotation, stepParameters } from '../../src/cramera_plan_builder/web/builder/steps-view.js';
import { GoalModeText } from '../../src/cramera_plan_builder/web/builder/goal-mode.js';
import { HistoryShortcut } from '../../src/cramera_plan_builder/web/builder/plan-history.js';
import { SafetyStopBanner } from '../../src/cramera_plan_builder/web/builder/safety-stop.js';
import { READY, READY_FOR_REAL_ROBOT, cutOffOutcome } from '../../src/cramera_plan_builder/web/builder/flow-status.js';
import { RequestRefused } from '../../src/cramera_plan_builder/web/builder/builder-api.js';
import { SyncText, unseenInLatestLook } from '../../src/cramera_plan_builder/web/builder/object-sync.js';
import { actionPalette } from '../../src/cramera_plan_builder/web/builder/step-card.js';
import { SHOW_CHECKED_PATH } from '../../src/cramera_plan_builder/web/builder/validation-preview.js';
import { PANEL_TITLE, register } from '../../src/cramera_plan_builder/web/index.js';
import { FakeDocument, FakeStorage } from 'cramera-testing/fake-document.mjs';

const read = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
const RULES = read('../../src/cramera_plan_builder/rules/constraints.json').rules;
const TRACY_REACH = read('dataset/tracy_reach.json');
const ACTIONS = read('../dataset/actions.json');
const byAction = (root, action) => root.findAll((element) => element.dataset.action === action);
const settled = () => new Promise((resolve) => setImmediate(resolve));
const drop = (element, text) => element.dispatch(DomEvent.DROP, { dataTransfer: { getData: (type) => (type === DRAG_MEDIA_TYPE ? text : '') } });

/**
 * The folders the fake viewer's machine holds, by path.
 */
const FOLDERS = {
  '/home/vee': { [UrdfFolderKey.PARENT]: '/home', [UrdfFolderKey.FOLDERS]: ['worlds'], [UrdfFolderKey.FILES]: [] },
  '/home/vee/worlds': { [UrdfFolderKey.PARENT]: '/home/vee', [UrdfFolderKey.FOLDERS]: [], [UrdfFolderKey.FILES]: ['apartment.urdf', 'kitchen.urdf'] },
  '/': { [UrdfFolderKey.PARENT]: null, [UrdfFolderKey.FOLDERS]: [], [UrdfFolderKey.FILES]: [] },
};

/**
 * Answers the page's requests and records what it asked.
 */
class FakeApi {
  constructor() {
    this.catalogAnswer = {
      ...read('dataset/catalog.json'),
      [PlanBuilderCatalogKey.CONSTRAINT_RULES]: RULES,
      [PlanBuilderCatalogKey.ACTIONS]: ACTIONS[ActionCatalogKey.ACTIONS],
      [PlanBuilderCatalogKey.FAILED_ACTION_MODULES]: ACTIONS[ActionCatalogKey.FAILED_MODULES],
    };
    this.saved = [];
    this.compiled = [];
    this.runs = [];
    this.status = { [RunStatusKey.STATE]: RunState.IDLE };
    this.stopped = 0;
    this.loaded = [];
    this.listed = [];
    this.annotationsAsked = [];
    this.annotationsAnswer = { [EnvironmentAnnotationsKey.ANNOTATIONS]: [] };
    this.validated = [];
    this.validationAnswer = (steps) => steps.map((step) => ({ [StepValidationKey.STEP]: step[PlanStepKey.IDENTIFIER], [StepValidationKey.VERDICT]: StepVerdict.VALID }));
    this.reached = [];
    this.scanned = [];
    this.scanAnswer = { [SceneScanKey.OBJECTS]: [], [SceneScanKey.GROUNDING]: DetectionGrounding.PERCEIVED, [SceneScanKey.UNRECOGNIZED]: 0 };
    this.mirrored = {};
    this.mirroredArms = null;
    this.postureFails = false;
  }

  async posture() {
    if (this.postureFails) throw new TypeError('Failed to fetch');
    const posture = { [RobotPostureKey.JOINT_POSITIONS]: structuredClone(this.mirrored) };
    if (this.mirroredArms === null) return posture;
    return { ...posture, [RobotPostureKey.ARMS]: structuredClone(this.mirroredArms), [RobotPostureKey.MIRRORED]: true };
  }

  async validate(plan) {
    this.validated.push(plan);
    const robot = plan[PlanKey.ROBOTS].find((candidate) => candidate[PlannedRobotKey.IDENTIFIER] === plan[PlanKey.SELECTED_ROBOT]) ?? plan[PlanKey.ROBOTS][0];
    return { [ValidationReportKey.STEPS]: this.validationAnswer(robot[PlannedRobotKey.STEPS]), [ValidationReportKey.SECONDS]: 2.5 };
  }

  async validationPreview() {
    this.previewsAsked = (this.previewsAsked ?? 0) + 1;
    return structuredClone(this.preview ?? { [ValidationPreviewKey.VALIDATION]: 0, [ValidationPreviewKey.RUNNING]: false, [ValidationPreviewKey.STEPS]: [] });
  }

  async sharedPlan() {
    return structuredClone(this.shared ?? { [SharedPlanKey.VERSION]: 0 });
  }

  async sharePlan(plan, identifier) {
    this.shares = [...(this.shares ?? []), { plan: structuredClone(plan), identifier }];
    return { [SharedPlanKey.VERSION]: 100 + this.shares.length, [SharedPlanKey.PLAN]: plan, [SharedPlanKey.AUTHOR]: SharedPlanAuthor.PERSON };
  }

  async cancelValidation() {
    this.cancelled = (this.cancelled ?? 0) + 1;
    return { cancelled: true };
  }

  thumbnailUrl(address) {
    return `/plan-builder/${address}`;
  }

  async keepThumbnail(identifier, picture) {
    this.keptPictures = [...(this.keptPictures ?? []), [identifier, picture]];
    return {};
  }

  async reach(model) {
    this.reached.push(model);
    if (this.reachLater) await this.reachLater;
    return structuredClone(this.reachAnswer ?? TRACY_REACH);
  }

  async scan(plan, region) {
    this.scanned.push({ plan, region });
    return structuredClone(this.scanAnswer);
  }

  async environmentAnnotations(environment) {
    this.annotationsAsked.push(environment);
    return structuredClone(this.annotationsAnswer);
  }

  async urdfFolder(path) {
    this.listed.push(path);
    const folder = FOLDERS[path ?? '/home/vee'];
    if (!folder) throw new Error(`'${path}' is no folder on the viewer's machine.`);
    return { [UrdfFolderKey.PATH]: path ?? '/home/vee', ...folder };
  }

  async loadEnvironment(path) {
    this.loaded.push(path);
    if (!path.endsWith('.urdf')) throw new Error(`'${path}' is no URDF or xacro file on the viewer's machine.`);
    const name = path.split('/').at(-1).replace('.urdf', '');
    return { [LoadedEnvironmentKey.ENTRY]: { [IndexEntryKey.NAME]: name, [IndexEntryKey.ENVIRONMENT]: name }, [LoadedEnvironmentKey.MISSING_MESHES]: [] };
  }

  async catalog() {
    return structuredClone(this.catalogAnswer);
  }

  async plans() {
    return { [PlanBuilderCatalogKey.PLANS]: this.saved.map((record) => ({ id: record[PlanRecordKey.IDENTIFIER], name: record[PlanRecordKey.DOCUMENT][PlanKey.NAME] })) };
  }

  async plan(identifier) {
    const found = this.saved.find((record) => record[PlanRecordKey.IDENTIFIER] === identifier);
    if (!found) throw new Error(`No saved plan is named ${identifier}.`);
    return structuredClone(found);
  }

  async save(plan, identifier) {
    const record = { [PlanRecordKey.IDENTIFIER]: identifier ?? `plan-${this.saved.length + 1}`, [PlanRecordKey.DOCUMENT]: plan };
    this.saved.push(record);
    return structuredClone(record);
  }

  async compile(request) {
    this.compiled.push(request);
    const text = request[ConstraintTextKey.TEXT];
    const rule = RULES.find((candidate) => new RegExp(candidate[ConstraintRuleKey.PHRASING]).test(text.toLowerCase()));
    const compiled = { [StepConstraintKey.TEXT]: text };
    if (rule) compiled[StepConstraintKey.MONITOR_TYPE] = rule[ConstraintRuleKey.MONITOR_TYPE];
    if (rule && request[ConstraintTextKey.STEP_ACTION]) compiled[StepConstraintKey.MONITOR] = { type: rule[ConstraintRuleKey.MONITOR_TYPE], params: {} };
    return compiled;
  }

  async demo(plan) {
    return { [DemoSourceKey.FILE_NAME]: `${plan[PlanKey.NAME]}.py`, [DemoSourceKey.SOURCE]: `DEMO = ${JSON.stringify(plan)}` };
  }

  async writeDemo(plan) {
    return { [SavedDemoKey.PATH]: `/demos/${plan[PlanKey.NAME]}.py`, [SavedDemoKey.COMMAND]: `python /demos/${plan[PlanKey.NAME]}.py` };
  }

  async run(plan, mode, overrideValidation = false) {
    this.runs.push({ plan, mode, overrideValidation });
    this.status = { [RunStatusKey.STATE]: RunState.RUNNING, [RunStatusKey.MODE]: mode, [RunStatusKey.LOG]: 'building the world' };
    return structuredClone(this.status);
  }

  async runStatus() {
    return structuredClone(this.status);
  }

  async acknowledge() {
    this.acknowledged = (this.acknowledged ?? 0) + 1;
    const stop = this.status[RunStatusKey.SAFETY_STOP];
    if (stop) this.status = { ...this.status, [RunStatusKey.SAFETY_STOP]: { ...stop, [SafetyStopKey.ACKNOWLEDGED]: true } };
    return structuredClone(this.status);
  }

  async stop() {
    this.stopped += 1;
    this.status = { ...this.status, [RunStatusKey.STATE]: RunState.STOPPED };
    return structuredClone(this.status);
  }

  objectUrl(identifier) {
    return `objects/${identifier}`;
  }

  async goalEditors() {
    return structuredClone(this.goalEditorsAnswer ?? { editors: [], unloadable: [] });
  }

  goalEditorModuleUrl(editor) {
    return `/api/plugins/plan-builder/${editor.module}`;
  }

  generateFromGoal(identity, goal, plan) {
    this.generations = [...(this.generations ?? []), { identity, goal, plan }];
    return this.generator(identity, goal, plan);
  }

  async askGoalEditor(identity, route, body) {
    return { identity, route, body };
  }
}

/**
 * A live publisher answering from the test world, recording moves and constraints.
 */
class FakeLive {
  constructor() {
    this.world = read('dataset/live_world.json');
    this.planAnswer = read('dataset/live_plan.json');
    this.moves = [];
    this.attached = [];
  }

  async info() {
    return this.world.info;
  }

  async objects() {
    return this.world.objects;
  }

  async capturedObjects() {
    return this.world.captured;
  }

  async robots() {
    return this.world.robots;
  }

  async plan() {
    return this.planAnswer;
  }

  async surfaces() {
    return this.world.surfaces;
  }

  async move(key, pose, final) {
    this.moves.push({ key, pose, final });
    return {};
  }

  async attach(request) {
    this.attached.push(request);
    return {};
  }
}

/**
 * A 3D view that records what the page shows.
 */
class FakeScene {
  constructor(listeners) {
    this.listeners = listeners;
    this.environments = [];
    this.shown = null;
    this.selected = null;
    this.framed = 0;
    this.disposed = false;
    this.holding = null;
  }

  async showEnvironment(name, layout = null, onProgress = () => {}) {
    this.environments.push(name);
    if (name) onProgress(1, 2);
    await this.holding;
  }

  arrange(name, before, after) {
    this.arranged = [...(this.arranged ?? []), { name, before, after }];
    return this.environments.at(-1) === name;
  }

  show(state, live, overlay) {
    this.shown = { document: state.document, live, overlay };
  }

  startValidationPreview() {
    this.motions = [];
    this.previewEnded = false;
    this.trailCleared = false;
  }

  takeValidationMotion(motions) {
    this.motions.push(...motions);
  }

  endValidationPreview() {
    this.previewEnded = true;
  }

  clearValidationTrail() {
    this.trailCleared = true;
  }

  showValidationTrail(shown) {
    this.trailShown = shown;
  }

  select(selection) {
    this.selected = selection;
  }

  async modelExtent(model) {
    return this.extents?.[model] ?? { bottom: 0, radius: 0 };
  }

  async freeSpot(robotPose, model, taken, reaches) {
    this.spotsAsked = [...(this.spotsAsked ?? []), { robotPose, model, taken, reaches }];
    return this.spot ?? null;
  }

  setSupports(supports) {
    this.supports = supports;
  }

  restOnSurfaces() {
    this.onSurfaces = true;
  }

  rested(selection, pose) {
    this.restedFor = selection;
    return this.rest === undefined ? pose : PlanPose.moved(pose, [...PlanPose.position(pose).slice(0, 2), this.rest]);
  }

  setMode(mode) {
    this.mode = mode;
  }

  frame() {}

  frameOn(bounds, direction = undefined) {
    this.framedOn = bounds;
    this.framedFrom = direction;
  }

  viewpoint() {
    return structuredClone(this.looking ?? { position: [3, 3, 2], target: [0, 0, 0.8] });
  }

  lookFrom(viewpoint) {
    this.looking = structuredClone(viewpoint);
  }

  frameMarkers() {
    this.framed += 1;
  }

  dispose() {
    this.disposed = true;
  }
}

/**
 * A timer the test triggers by hand.
 */
class FakeTimer {
  constructor() {
    this.callbacks = new Map();
    this.intervals = new Map();
    this.next = 1;
  }

  repeat(callback, interval) {
    const handle = this.next++;
    this.callbacks.set(handle, callback);
    this.intervals.set(handle, interval);
    return handle;
  }

  cancel(handle) {
    this.callbacks.delete(handle);
    this.intervals.delete(handle);
  }

  /**
   * Run only the callbacks repeated every `interval` milliseconds.
   * @param {number} interval The interval in milliseconds.
   */
  async tickEvery(interval) {
    for (const [handle, callback] of [...this.callbacks]) if (this.intervals.get(handle) === interval) await callback();
    await settled();
  }

  async tick() {
    for (const callback of [...this.callbacks.values()]) await callback();
    await settled();
  }
}

/**
 * Build the page without starting it.
 * @param {string} query The page's query.
 * @param {function(Object): void} prepare Prepares the fake API and storage.
 * @param {{pageShown: function(string): boolean}} options Which pages the top bar links,
 *   the plugin modules the page imports and the viewer's update stream.
 */
function newPage(query = '', prepare = () => {}, { pageShown = undefined, importModule = undefined, updates = undefined } = {}) {
  const document = new FakeDocument();
  const api = new FakeApi();
  const live = new FakeLive();
  const timer = new FakeTimer();
  const storage = new FakeStorage();
  prepare({ api, storage });
  let scene = null;
  const clock = { now: 0 };
  const window = new FakeDocument();
  const environment = new BuilderEnvironment({
    document,
    window,
    api,
    live: () => live,
    storage,
    query: new URLSearchParams(query),
    createScene: (container, listeners) => (scene = new FakeScene(listeners)),
    timer,
    clock: () => clock.now,
    pageShown,
    importModule,
    sdk: { SDK_VERSION: 'test' },
    updates,
  });
  const root = document.createElement('div');
  document.body.append(root);
  const page = new BuilderPage(root, environment);
  return { document, api, live, timer, storage, root, page, clock, window, scene: () => scene };
}

/**
 * Open the page, by default adding one robot as the person would.
 * @param {string} query The page's query.
 * @param {function(Object): void} prepare Prepares the fake API and storage.
 * @param {{robot: boolean}} options Whether to add a robot once the page started, and
 *   the options of `newPage`.
 */
async function openPage(query = '', prepare = () => {}, { robot = true, ...options } = {}) {
  const opened = newPage(query, prepare, options);
  await opened.page.start();
  await settled();
  if (robot) byAction(opened.root, PlanAction.ADD_ROBOT)[0]?.click();
  return opened;
}

const message = (root) => root.findAll((element) => element.className === 'message')[0].textContent;
const flow = (root) => root.findAll((element) => element.className === 'flow-status')[0];
const headline = (root) => root.findAll((element) => element.className === 'run-state')[0].textContent;
const statusLine = (root) => root.findAll((element) => element.className === 'status-line')[0];
const runState = (root) => root.findAll((element) => element.className === 'run-state')[0];
const block = (root, action) => root.findAll((element) => element.dataset.action === PlanAction.ADD_STEP && element.dataset.name === action)[0];
const parameter = (root, field) => byAction(root, PlanAction.STEP_PARAMETER).find((element) => element.dataset.field === field);
const steps = (root) => root.findAll((element) => element.dataset.step !== undefined);

/**
 * Choose the plan's first object in every step's object field still on "choose…", as
 * the person does: a new step starts without one.
 */
const chooseFirstObject = (root, page) => {
  const first = page.state.objects()[0][PlannedObjectKey.IDENTIFIER];
  for (;;) {
    const open = byAction(root, PlanAction.STEP_PARAMETER).find((element) => element.dataset.field === 'object_designator' && element.value === '');
    if (!open) return;
    open.value = first;
    open.dispatch(DomEvent.CHANGE);
  }
};

/**
 * Add a copy of the milk, the object the test's live world holds.
 * @param {Object} root The page's root.
 */
async function addMilk(root) {
  await pickObject(root, 'milk.stl');
}

/**
 * Add an object through the object picker, as the person does.
 * @param {Object} root The page's root.
 * @param {string|null} model The model picked; the first tile's when null.
 */
async function pickObject(root, model = null) {
  byAction(root, PlanAction.ADD_OBJECT)[0].click();
  const tiles = byAction(root.ownerDocument.body, PlanAction.PICK_OBJECT);
  (model === null ? tiles[0] : tiles.find((tile) => tile.dataset.model === model)).click();
  await settled();
}

// %% polling

const pollIntervals = (timer) => [...timer.intervals.values()].filter((interval) => interval !== PollInterval.STATE);

test('an idle page asks for the run every IDLE_POLL_INTERVAL, one following a run every POLL_INTERVAL', async () => {
  const opened = await openPage();
  assert.deepEqual(pollIntervals(opened.timer), [IDLE_POLL_INTERVAL]);
  await addMilk(opened.root);
  block(opened.root, 'park_arms').click();
  byAction(opened.root, PlanAction.PERFORM)[0].click();
  await settled();
  assert.deepEqual(pollIntervals(opened.timer), [POLL_INTERVAL]);
  await endRun(opened, RunState.FINISHED);
  assert.deepEqual(pollIntervals(opened.timer), [IDLE_POLL_INTERVAL]);
});

test('the scene\'s twin staged in simulation is read once and not followed, as nothing moves in it', async () => {
  const { api, live, timer } = await openPage();
  const reads = { info: 0, robots: 0 };
  const info = live.info.bind(live);
  const robots = live.robots.bind(live);
  live.info = async () => { reads.info += 1; return info(); };
  live.robots = async () => { reads.robots += 1; return robots(); };
  api.status = { [RunStatusKey.STATE]: RunState.RUNNING, [RunStatusKey.MODE]: RunMode.STAGE, [RunStatusKey.SIMULATED_TWIN]: true, [RunStatusKey.PATH]: 'twin.py' };
  for (let second = 0; second < 5; second += 1) {
    await timer.tick();
    for (let tick = 0; tick < 10; tick += 1) await timer.tickEvery(PollInterval.STATE);
  }
  assert.equal(reads.info, 1);
  assert.equal(reads.robots, 1);
  assert.deepEqual(pollIntervals(timer), [IDLE_POLL_INTERVAL]);
});

test('while only the scene\'s twin runs, nothing of the plan runs: Stop and Start live scene are disabled', async () => {
  const { root, api, timer } = await openPage();
  await addMilk(root);
  block(root, 'park_arms').click();
  assert.equal(byAction(root, PlanAction.STOP)[0].disabled, true);
  api.status = { [RunStatusKey.STATE]: RunState.RUNNING, [RunStatusKey.MODE]: RunMode.STAGE, [RunStatusKey.SIMULATED_TWIN]: true, [RunStatusKey.PATH]: 'twin.py' };
  await timer.tick();
  assert.equal(byAction(root, PlanAction.STOP)[0].disabled, true);
  assert.equal(byAction(root, PlanAction.STAGE)[0].disabled, true);
  assert.match(byAction(root, PlanAction.STAGE)[0].title, /live scene runs/);
  assert.equal(byAction(root, PlanAction.PERFORM)[0].disabled, false);
});

test('a live scene the page started can be stopped and is not started twice', async () => {
  const { root, timer } = await openPage();
  await addMilk(root);
  block(root, 'park_arms').click();
  byAction(root, PlanAction.STAGE)[0].click();
  await settled();
  await timer.tick();
  assert.equal(byAction(root, PlanAction.STOP)[0].disabled, false);
  assert.equal(byAction(root, PlanAction.STAGE)[0].disabled, true);
});

test('moving a plan\'s object leaves the scene\'s twin staged in simulation as it is', async () => {
  const { root, page, api, live, timer } = await openPage();
  await addMilk(root);
  api.status = { [RunStatusKey.STATE]: RunState.RUNNING, [RunStatusKey.MODE]: RunMode.STAGE, [RunStatusKey.SIMULATED_TWIN]: true, [RunStatusKey.PATH]: 'twin.py' };
  await timer.tick();
  page.placeObject(page.state.objects()[0][PlannedObjectKey.IDENTIFIER], [0.5, 0.1, 0.9, 0, 0, 0, 1]);
  await settled();
  assert.deepEqual(live.moves, []);
});

test('without a mirrored robot the posture is asked only with the idle poll; a mirrored one is followed', async () => {
  const { api, timer } = await openPage();
  let asked = 0;
  const posture = api.posture.bind(api);
  api.posture = async () => { asked += 1; return posture(); };
  for (let tick = 0; tick < 20; tick += 1) await timer.tickEvery(PollInterval.STATE);
  const followed = asked;
  await timer.tickEvery(IDLE_POLL_INTERVAL);
  const polled = asked;
  api.mirroredArms = [];
  await timer.tickEvery(IDLE_POLL_INTERVAL);
  const before = asked;
  for (let tick = 0; tick < 5; tick += 1) await timer.tickEvery(PollInterval.STATE);
  assert.equal(followed, 0);
  assert.equal(polled, 1);
  assert.equal(asked - before, 5);
});

// %% starting

test('the page starts a plan in the first environment and is ready', async () => {
  const { document, root, page, api, scene, timer } = await openPage();
  assert.equal(document.documentElement.dataset[PageStateAttribute.STATE], PageState.READY);
  assert.equal(page.state.field(PlanKey.ENVIRONMENT), api.catalogAnswer[PlanBuilderCatalogKey.ENVIRONMENTS][0].name);
  assert.deepEqual(scene().environments, [page.state.field(PlanKey.ENVIRONMENT)]);
  assert.equal(byAction(root, PlanAction.ADD_STEP).length, page.state.offeredActions(page.state.activeRobot()).length);
  assert.equal(timer.callbacks.size, 2);
});

test('the side column offers the skills first and the environment last', async () => {
  const { root } = await openPage();
  const [side] = root.findAll((element) => element.tagName === 'ASIDE');
  const headings = side.children.map((section) => section.children[0].textContent);
  assert.deepEqual(headings, ['Skills', 'Constraints', 'Objects', 'Robots', 'Environment']);
});

test('while the catalog loads the page shows only its status line, with the waiting sign', async () => {
  let answer;
  const { root, page, document } = newPage('', ({ api }) => {
    const catalog = api.catalog();
    api.catalog = () => catalog.then((loaded) => new Promise((resolve) => { answer = () => resolve(loaded); }));
  });
  const started = page.start();
  const [line] = root.children;
  assert.equal(root.children.length, 1);
  assert.equal(line.className, 'status-line');
  assert.equal(line.textContent, 'Loading the catalog…');
  assert.equal(line.classList.contains(BUSY_CLASS), true);
  assert.equal(document.documentElement.dataset[PageStateAttribute.STATE], PageState.LOADING);
  await settled();
  answer();
  await started;
  await settled();
  assert.notEqual(root.children[0], line);
  assert.equal(statusLine(root), line);
  assert.equal(line.classList.contains(BUSY_CLASS), false);
  assert.equal(document.documentElement.dataset[PageStateAttribute.STATE], PageState.READY);
});

test('a catalog that cannot be loaded is said in the status line, without the waiting sign', async () => {
  const { root, page, document } = newPage('', ({ api }) => {
    api.catalog = async () => { throw new Error('The viewer does not answer.'); };
  });
  await page.start();
  const [line] = root.children;
  assert.match(line.textContent, /does not answer/);
  assert.equal(line.classList.contains(BUSY_CLASS), false);
  assert.equal(document.documentElement.dataset[PageStateAttribute.STATE], PageState.FAILED);
});

test('a page that fails after the catalog arrived says so in its status line, without the waiting sign', async () => {
  const { root, page, document } = newPage('', ({ api }) => {
    delete api.catalogAnswer[PlanBuilderCatalogKey.ENVIRONMENTS];
  });
  await page.start().catch((error) => page.fail(error.message));
  const line = statusLine(root);
  assert.equal(root.findAll((element) => element.className === 'status-line').length, 1);
  assert.match(line.textContent, /^The plan builder could not start: /);
  assert.equal(line.classList.contains(BUSY_CLASS), false);
  assert.equal(document.documentElement.dataset[PageStateAttribute.STATE], PageState.FAILED);
});

test('an environment loads into the 3D view with the waiting sign and how many files arrived', async () => {
  const { root, page, scene, document } = await openPage();
  const ready = statusLine(root).textContent;
  let release;
  scene().holding = new Promise((resolve) => { release = resolve; });
  await page.loadEnvironment('/home/vee/worlds/kitchen.urdf');
  const line = statusLine(root);
  assert.equal(line.textContent, 'Loading kitchen: 1 of 2 files');
  assert.equal(line.classList.contains(BUSY_CLASS), true);
  assert.equal(line.style.getPropertyValue(PROGRESS_PROPERTY), '0.500');
  assert.equal(document.documentElement.dataset[PageStateAttribute.STATE], PageState.LOADING);
  release();
  await settled();
  assert.equal(line.textContent, ready);
  assert.equal(line.classList.contains(BUSY_CLASS), false);
  assert.equal(document.documentElement.dataset[PageStateAttribute.STATE], PageState.READY);
});

test('an environment replaced while it still loads leaves the status line to the newer one', async () => {
  const { root, page, scene, document } = await openPage();
  let releaseKitchen;
  scene().holding = new Promise((resolve) => { releaseKitchen = resolve; });
  await page.loadEnvironment('/home/vee/worlds/kitchen.urdf');
  let releaseApartment;
  scene().holding = new Promise((resolve) => { releaseApartment = resolve; });
  await page.loadEnvironment('/home/vee/worlds/apartment.urdf');
  releaseKitchen();
  await settled();
  const line = statusLine(root);
  assert.equal(line.textContent, 'Loading apartment: 1 of 2 files');
  assert.equal(line.classList.contains(BUSY_CLASS), true);
  assert.equal(document.documentElement.dataset[PageStateAttribute.STATE], PageState.LOADING);
  releaseApartment();
  await settled();
  assert.equal(line.classList.contains(BUSY_CLASS), false);
  assert.equal(document.documentElement.dataset[PageStateAttribute.STATE], PageState.READY);
});

test('the page starts in the environment its query names, with the last robot model', async () => {
  const { page } = await openPage(`${PlanBuilderPageParameter.ENVIRONMENT}=nowhere`, ({ storage }) => storage.setItem(ROBOT_MODEL_KEY, 'tracy'));
  assert.equal(page.state.activeRobot()[PlannedRobotKey.MODEL], 'tracy');
  assert.equal(page.state.field(PlanKey.ENVIRONMENT), 'lab');
});

test('the page starts with the robot and environment of the configured profile', async () => {
  const { page, root } = await openPage('', ({ api }) => {
    api.catalogAnswer[PlanBuilderCatalogKey.PROFILE] = { [RobotProfileKey.ROBOT]: 'tracy', [RobotProfileKey.LABEL]: 'Tracy', [RobotProfileKey.ENVIRONMENT]: 'lab' };
  }, { robot: false });
  assert.equal(page.state.activeRobot()[PlannedRobotKey.MODEL], 'tracy');
  assert.equal(page.state.field(PlanKey.ENVIRONMENT), 'lab');
  byAction(root, PlanAction.NEW)[0].click();
  assert.deepEqual(page.state.robots().map((robot) => robot[PlannedRobotKey.MODEL]), ['tracy']);
});

test('the page opens the saved plan its query names', async () => {
  const { page } = await openPage(`${PlanBuilderPageParameter.PLAN}=plan-1`, ({ api }) => {
    api.saved.push({ [PlanRecordKey.IDENTIFIER]: 'plan-1', [PlanRecordKey.DOCUMENT]: { [PlanKey.NAME]: 'opened', [PlanKey.ROBOTS]: [] } });
  }, { robot: false });
  assert.equal(page.state.field(PlanKey.NAME), 'opened');
});

test('without the CRAM workspace the page composes but does not run', async () => {
  const { document, root } = await openPage('', ({ api }) => {
    api.catalogAnswer[PlanBuilderCatalogKey.MISSING] = ['coraplex'];
  });
  assert.match(document.documentElement.dataset[PageStateAttribute.STATUS], /coraplex/);
  assert.equal(byAction(root, PlanAction.STAGE)[0].disabled, true);
  assert.equal(byAction(root, PlanAction.PERFORM)[0].disabled, true);
  assert.equal(byAction(root, PlanAction.SIMULATE)[0].disabled, true);
});

// %% composing

test('clicking an action and dropping one add steps where they land', async () => {
  const { root, page } = await openPage();
  block(root, 'park_arms').click();
  drop(steps(root)[0], DragText.of(DragKind.STEP, 'move_torso'));
  assert.deepEqual(page.state.steps().map((step) => step[PlanStepKey.ACTION]), ['move_torso', 'park_arms']);
  assert.equal(steps(root)[0].findAll((element) => element.className === 'step-name')[0].textContent, page.state.schema('move_torso')[ActionSchemaKey.LABEL]);
  assert.ok(Number(steps(root)[0].dataset.palette) < STEP_PALETTE_SIZE);
  assert.equal(steps(root)[0].dataset.palette, String(actionPalette('move_torso')));
  assert.equal(block(root, 'park_arms').dataset.palette, String(actionPalette('park_arms')));
});

test('an action dropped below the last step is added after it', async () => {
  const { root, page } = await openPage();
  block(root, 'park_arms').click();
  block(root, 'move_torso').click();
  const list = root.findAll((element) => element.className === 'steps')[0];
  const end = list.children.at(-1);
  assert.equal(end.textContent, END_DROP_HINT);
  drop(end, DragText.of(DragKind.STEP, 'navigate'));
  assert.deepEqual(page.state.steps().map((step) => step[PlanStepKey.ACTION]), ['park_arms', 'move_torso', 'navigate']);
});

test('a drag or click started on the palette or a sentence outlives the page showing itself again', async () => {
  const { root, page } = await openPage();
  const sentence = () => root.findAll((element) => element.className === 'sentence')[0];
  const pressed = block(root, 'park_arms');
  const pressedSentence = sentence();
  // a poll that finds the live world changed shows the page again while the button is held
  page.render();
  // compared as a boolean: printing the fake elements of a failed comparison never ends
  assert.ok(block(root, 'park_arms') === pressed, 'the pressed palette entry was replaced');
  assert.ok(sentence() === pressedSentence, 'the pressed sentence was replaced');
  const dragged = [];
  const dataTransfer = { setData: (type, text) => dragged.push([type, text]) };
  pressed.dispatch(DomEvent.DRAG_START, { dataTransfer });
  pressedSentence.dispatch(DomEvent.DRAG_START, { dataTransfer });
  assert.deepEqual(dragged, [
    [DRAG_MEDIA_TYPE, DragText.of(DragKind.STEP, 'park_arms')],
    [DRAG_MEDIA_TYPE, DragText.of(DragKind.CONSTRAINT, pressedSentence.children[0].textContent)],
  ]);
  pressed.click();
  page.render();
  block(root, 'park_arms').click();
  assert.deepEqual(page.state.steps().map((step) => step[PlanStepKey.ACTION]), ['park_arms', 'park_arms']);
});

test('a step card is replaced only when what it shows changed, and the others stay in place', async () => {
  const { root, page } = await openPage();
  await pickObject(root);
  block(root, 'pick_up').click();
  chooseFirstObject(root, page);
  block(root, 'park_arms').click();
  const list = root.findAll((element) => element.className === 'steps')[0];
  const [first, second, end] = list.children;
  const listeners = first.listenerCount(DomEvent.DROP);
  page.render();
  assert.deepEqual(list.children, [first, second, end]);
  assert.equal(first.listenerCount(DomEvent.DROP), listeners);
  page.edit(() => page.state.removeStep(page.state.steps()[0][PlanStepKey.IDENTIFIER]));
  assert.equal(list.children.length, 2);
  assert.notEqual(list.children[0], first);
  assert.equal(list.children[1], end);
});

test('a drop on a step or below the last one lands after the page showed itself again', async () => {
  const { root, page } = await openPage();
  await pickObject(root);
  block(root, 'pick_up').click();
  chooseFirstObject(root, page);
  const list = root.findAll((element) => element.className === 'steps')[0];
  const [card, end] = list.children;
  // a render that changes nothing of them keeps the step and the place below it, with
  // the drag that rests over them
  page.render();
  assert.equal(list.children[0], card);
  assert.equal(list.children[1], end);
  // a drag entering the new element is taken at once, not only at its next dragover:
  // a release in between would otherwise be refused
  let accepted = 0;
  for (const target of list.children) target.dispatch(DomEvent.DRAG_ENTER, { preventDefault: () => (accepted += 1) });
  assert.equal(accepted, list.children.length);
  drop(end, DragText.of(DragKind.STEP, 'park_arms'));
  drop(card, DragText.of(DragKind.CONSTRAINT, RULES[0][ConstraintRuleKey.SENTENCE]));
  await settled();
  assert.deepEqual(page.state.steps().map((step) => step[PlanStepKey.ACTION]), ['pick_up', 'park_arms']);
  assert.equal(page.state.steps()[0][PlanStepKey.CONSTRAINTS].length, 1);
});

test('the palette groups the actions and names why others are not available', async () => {
  const { root, page } = await openPage('', ({ storage }) => storage.setItem(ROBOT_MODEL_KEY, 'tracy'));
  const groups = root.findAll((element) => element.className === 'palette-group').map((element) => element.dataset.group);
  assert.deepEqual(groups, [...new Set(page.state.offeredActions(page.state.activeRobot()).map((schema) => schema[ActionSchemaKey.GROUP]))]);
  const refused = root.findAll((element) => element.className === 'block unavailable');
  const reasons = new Map(refused.map((element) => [element.dataset.name, element.children[1].textContent]));
  const unavailable = ACTIONS[ActionCatalogKey.ACTIONS].find((schema) => !schema[ActionSchemaKey.AVAILABLE]);
  assert.equal(reasons.get(unavailable[ActionSchemaKey.NAME]), unavailable[ActionSchemaKey.UNAVAILABLE_REASON]);
  assert.match(reasons.get('move_torso'), /torso_state/);
  const notice = root.findAll((element) => element.className === 'notice')[0];
  assert.match(notice.textContent, new RegExp(ACTIONS[ActionCatalogKey.FAILED_MODULES][0].module));
});

test('a gripper step offers its enumerations with the choices of the robot', async () => {
  const { root, page } = await openPage('', ({ storage }) => storage.setItem(ROBOT_MODEL_KEY, 'stretch'));
  block(root, 'set_gripper').click();
  const gripper = parameter(root, 'gripper');
  const motion = parameter(root, 'motion');
  assert.deepEqual(gripper.children.map((option) => option.value), ['both']);
  assert.deepEqual(motion.children.map((option) => option.value), ['open', 'close', 'medium']);
  motion.value = 'close';
  motion.dispatch(DomEvent.CHANGE);
  assert.equal(page.state.steps()[0][PlanStepKey.VALUES].motion, 'close');
  assert.equal(root.findAll((element) => element.className === 'more-options').length, 0);
});

test('optional fields fold under more options and keep their defaults until set', async () => {
  const { root, page } = await openPage();
  await pickObject(root);
  block(root, 'pick_up').click();
  const values = () => page.state.steps()[0][PlanStepKey.VALUES];
  assert.equal(root.findAll((element) => element.className === 'more-options').length, 1);
  assert.match(root.findAll((element) => element.className === 'derived')[0].textContent, /derived from arm and object_designator/);
  const stall = parameter(root, 'tolerate_grasp_stall');
  stall.checked = true;
  stall.dispatch(DomEvent.CHANGE);
  assert.equal(values().tolerate_grasp_stall, true);
  const friction = parameter(root, 'object_friction');
  assert.equal(friction.placeholder, 'default');
  friction.value = '0.4';
  friction.dispatch(DomEvent.CHANGE);
  assert.equal(values().object_friction, 0.4);
  const cleared = parameter(root, 'object_friction');
  cleared.value = '';
  cleared.dispatch(DomEvent.CHANGE);
  assert.equal('object_friction' in values(), false);
});

test('an annotation without a live entity is typed by name', async () => {
  const { root, page } = await openPage();
  await pickObject(root);
  block(root, 'cutting').click();
  const tool = parameter(root, 'tool');
  assert.ok(root.findAll((element) => element.className === 'empty').some((element) => element.textContent === noAnnotation('tool')));
  tool.value = 'knife';
  tool.dispatch(DomEvent.CHANGE);
  assert.equal(page.state.steps()[0][PlanStepKey.VALUES].tool, 'knife');
  const stride = parameter(root, 'pointer_stride');
  stride.value = '2.6';
  stride.dispatch(DomEvent.CHANGE);
  assert.equal(page.state.steps()[0][PlanStepKey.VALUES].pointer_stride, 3);
});

test('an annotation field offers the environment\'s annotations of its class', async () => {
  const { root, page, api } = await openPage('', ({ api }) => {
    api.annotationsAnswer[EnvironmentAnnotationsKey.ANNOTATIONS] = [
      { [SurfaceKey.TYPE]: 'tool', [SurfaceKey.NAME]: 'knife_block_knife' },
      { [SurfaceKey.TYPE]: 'tool', [SurfaceKey.NAME]: 'drawer_knife' },
      { [SurfaceKey.TYPE]: 'handle', [SurfaceKey.NAME]: 'handle_cab1_top_door' },
    ];
  });
  await settled();
  assert.deepEqual(api.annotationsAsked, [page.state.field(PlanKey.ENVIRONMENT)]);
  await pickObject(root);
  block(root, 'cutting').click();
  const tool = parameter(root, 'tool');
  assert.equal(tool.tagName, 'SELECT');
  assert.deepEqual(tool.children.map((option) => option.value).slice(1), ['knife_block_knife', 'drawer_knife']);
  tool.value = 'drawer_knife';
  tool.dispatch(DomEvent.CHANGE);
  assert.equal(page.state.steps()[0][PlanStepKey.VALUES].tool, 'drawer_knife');
});

test('the empty floor offers no annotations and asks for none', async () => {
  const { root, api } = await openPage();
  await settled();
  const environment = byAction(root, PlanAction.ENVIRONMENT)[0];
  environment.value = '';
  environment.dispatch(DomEvent.CHANGE);
  await settled();
  assert.equal(api.annotationsAsked.length, 1);
  await pickObject(root);
  block(root, 'cutting').click();
  assert.equal(parameter(root, 'tool').tagName, 'INPUT');
});

test('a step that no longer fits its action shows why', async () => {
  const { page, root } = await openPage(`${PlanBuilderPageParameter.PLAN}=plan-1`, ({ api }) => {
    api.saved.push({
      [PlanRecordKey.IDENTIFIER]: 'plan-1',
      [PlanRecordKey.DOCUMENT]: {
        [PlanKey.NAME]: 'stale',
        [PlanKey.ROBOTS]: [{ id: 'robot_1', model: 'pr2', label: 'PR2 1', pose: [0, 0, 0, 0, 0, 0, 1], steps: [{ id: 'step_1', action: 'search', values: {} }] }],
      },
    });
  }, { robot: false });
  const problems = root.findAll((element) => element.className === 'step-problem').map((element) => element.textContent);
  assert.deepEqual(problems, page.state.problems(page.state.steps()[0]));
  assert.equal(steps(root)[0].findAll((element) => element.className === 'step-name')[0].textContent, 'search');
});

test('a required object a step has no value for shows choose… instead of looking chosen', async () => {
  const { root, page } = await openPage();
  block(root, 'pick_up').click();
  await addMilk(root);
  const object = parameter(root, 'object_designator');
  assert.deepEqual([object.value, object.children[0].textContent], ['', 'choose…']);
  const milk = page.state.objects()[0][PlannedObjectKey.IDENTIFIER];
  object.value = milk;
  object.dispatch(DomEvent.CHANGE);
  assert.equal(page.state.steps()[0][PlanStepKey.VALUES].object_designator, milk);
  assert.equal(parameter(root, 'object_designator').children.some((option) => option.textContent === 'choose…'), false);
});

test('a step is moved and removed with its controls', async () => {
  const { root, page } = await openPage();
  block(root, 'park_arms').click();
  block(root, 'move_torso').click();
  byAction(root, PlanAction.MOVE_STEP_DOWN)[0].click();
  assert.equal(page.state.steps()[0][PlanStepKey.ACTION], 'move_torso');
  byAction(root, PlanAction.REMOVE_STEP)[0].click();
  assert.deepEqual(page.state.steps().map((step) => step[PlanStepKey.ACTION]), ['park_arms']);
});

test('a refused edit is reported', async () => {
  const { root, page } = await openPage();
  for (let count = 0; count <= page.state.limits.maximumSteps; count += 1) block(root, 'park_arms').click();
  assert.match(message(root), /At most/);
});

test('a dropped sentence is compiled for its step and attached', async () => {
  const { root, page, api } = await openPage();
  await pickObject(root);
  block(root, 'pick_up').click();
  chooseFirstObject(root, page);
  drop(steps(root)[0], DragText.of(DragKind.CONSTRAINT, RULES[0][ConstraintRuleKey.SENTENCE]));
  await settled();
  const [request] = api.compiled;
  assert.equal(request[ConstraintTextKey.STEP_ACTION], 'pick_up');
  assert.equal(request[ConstraintTextKey.STEP_OBJECT], page.state.objects()[0][PlannedObjectKey.IDENTIFIER]);
  assert.equal(page.state.steps()[0][PlanStepKey.CONSTRAINTS][0][StepConstraintKey.MONITOR_TYPE], RULES[0][ConstraintRuleKey.MONITOR_TYPE]);
  assert.equal(root.findAll((element) => element.className === 'chip').length, 1);
});

test('a sentence no rule reads is not attached', async () => {
  const { root, page } = await openPage();
  block(root, 'park_arms').click();
  drop(steps(root)[0], DragText.of(DragKind.CONSTRAINT, 'Sing while working'));
  await settled();
  assert.deepEqual(page.state.steps()[0][PlanStepKey.CONSTRAINTS], []);
  assert.match(message(root), /No rule/);
});

test('a written sentence joins the palette and the browser keeps it', async () => {
  const { root, storage } = await openPage();
  const input = byAction(root, PlanAction.CONSTRAINT_TEXT)[0];
  input.value = 'Keep the cup level';
  byAction(root, PlanAction.ADD_CONSTRAINT)[0].click();
  await settled();
  assert.deepEqual(JSON.parse(storage.getItem(SENTENCES_KEY)).map((sentence) => sentence[StepConstraintKey.TEXT]), ['Keep the cup level']);
  assert.equal(byAction(root, PlanAction.REMOVE_CONSTRAINT).length, 1);
  byAction(root, PlanAction.REMOVE_CONSTRAINT)[0].click();
  assert.deepEqual(JSON.parse(storage.getItem(SENTENCES_KEY)), []);
});

test('a profile naming the sentences it offers shows only those, and no field to write others', async () => {
  const look = RULES.find((rule) => rule[ConstraintRuleKey.SENTENCE] === 'Look where it operates');
  const { root } = await openPage('', ({ api, storage }) => {
    api.catalogAnswer[PlanBuilderCatalogKey.PROFILE] = { [RobotProfileKey.ROBOT]: 'tracy', [RobotProfileKey.LABEL]: 'Tracy', [RobotProfileKey.CONSTRAINTS]: ['Look where it operates'] };
    // the server offers the profile's rules only
    api.catalogAnswer[PlanBuilderCatalogKey.CONSTRAINT_RULES] = [look];
    storage.setItem(SENTENCES_KEY, JSON.stringify([{ [StepConstraintKey.TEXT]: 'Keep the cup level', [StepConstraintKey.MONITOR_TYPE]: 'VectorsAligned' }]));
  }, { robot: false });
  const sentences = root.findAll((element) => element.className === 'sentence-text').map((element) => element.textContent);
  assert.deepEqual(sentences, ['Look where it operates']);
  assert.deepEqual([byAction(root, PlanAction.CONSTRAINT_TEXT).length, byAction(root, PlanAction.ADD_CONSTRAINT).length], [0, 0]);
});

test('the field to write a sentence suggests one for no particular object', async () => {
  const { root } = await openPage();
  const input = byAction(root, PlanAction.CONSTRAINT_TEXT)[0];
  assert.equal(input.placeholder, CONSTRAINT_PLACEHOLDER);
  assert.doesNotMatch(input.placeholder, /milk|bowl|cup/i);
});

test('a profile offering no sentence says so instead of showing an empty palette', async () => {
  const { root } = await openPage('', ({ api }) => {
    api.catalogAnswer[PlanBuilderCatalogKey.PROFILE] = { [RobotProfileKey.ROBOT]: 'tracy', [RobotProfileKey.LABEL]: 'Tracy', [RobotProfileKey.CONSTRAINTS]: [] };
    api.catalogAnswer[PlanBuilderCatalogKey.CONSTRAINT_RULES] = [];
  }, { robot: false });
  const notes = root.findAll((element) => element.className === 'no-sentences').map((element) => element.textContent);
  assert.deepEqual(notes, [NO_SENTENCES]);
  // a profile naming its sentences, none among them, leaves out the field to write one
  assert.equal(byAction(root, PlanAction.CONSTRAINT_TEXT).length, 0);
});

test('robots are added, edited and removed', async () => {
  const { root, page } = await openPage();
  byAction(root, PlanAction.ADD_ROBOT)[0].click();
  assert.equal(page.state.robots().length, 2);
  const label = byAction(root, PlanAction.ROBOT_LABEL)[0];
  label.value = 'Helper';
  label.dispatch(DomEvent.CHANGE);
  assert.equal(page.state.activeRobot()[PlannedRobotKey.LABEL], 'Helper');
  const x = byAction(root, PlanAction.POSE).find((input) => input.dataset.field === 'x');
  x.value = '2.5';
  x.dispatch(DomEvent.CHANGE);
  assert.equal(PlanPose.position(page.state.activeRobot()[PlannedRobotKey.POSE])[0], 2.5);
  byAction(root, PlanAction.REMOVE_ROBOT)[0].click();
  assert.equal(page.state.robots().length, 1);
});

test('pose inputs are labelled with their unit and explain the world frame and the rotation', async () => {
  const { root } = await openPage();
  await pickObject(root);
  block(root, 'navigate').click();
  const labels = root.findAll((element) => element.className === 'number');
  const shown = (row) => row.findAll((element) => element.className === 'number').map((label) => [label.children[0].textContent, label.title]);
  const rows = root.findAll((element) => element.className === 'pose-row');
  const expected = (...axes) => axes.map((axis) => [axis.label, axis.title]);
  const robotRow = root.findAll((element) => element.className === 'robot-settings')[0].findAll((element) => element.className === 'pose-row')[0];
  assert.deepEqual(shown(robotRow), expected(PoseAxis.X, PoseAxis.Y, PoseAxis.YAW));
  for (const row of rows.filter((candidate) => candidate !== robotRow)) assert.deepEqual(shown(row), expected(PoseAxis.X, PoseAxis.Y, PoseAxis.Z, PoseAxis.YAW));
  assert.equal(labels.length, 3 + 4 + 4);
  for (const axis of Object.values(PoseAxis)) assert.match(axis.title, axis === PoseAxis.YAW ? /Heading in degrees/ : /world frame/);
});

test('the task field says it is a note for people that the robot does not act on', async () => {
  const { root } = await openPage();
  const task = byAction(root, PlanAction.TASK)[0];
  assert.equal(task.placeholder, TASK_HINT.PLACEHOLDER);
  assert.equal(task.title, TASK_HINT.TITLE);
});

test('the name is edited in the bar and the environment in its section', async () => {
  const { root, page, scene } = await openPage();
  const name = byAction(root, PlanAction.NAME)[0];
  name.value = 'milk_run';
  name.dispatch(DomEvent.CHANGE);
  const bar = root.findAll((element) => element.className === 'bar builder-bar')[0];
  assert.equal(bar.findAll((element) => element.dataset.action === PlanAction.ENVIRONMENT).length, 0);
  const environment = byAction(root, PlanAction.ENVIRONMENT)[0];
  environment.value = '';
  environment.dispatch(DomEvent.CHANGE);
  assert.equal(page.state.field(PlanKey.NAME), 'milk_run');
  assert.equal(page.state.field(PlanKey.ENVIRONMENT), '');
  assert.deepEqual(scene().environments.at(-1), null);
});

const environmentNote = (root) => root.findAll((element) => element.className === 'muted environment-note')[0].textContent;

test('the environment section says where the robots start', async () => {
  const { root } = await openPage();
  assert.equal(environmentNote(root), EnvironmentNote.chosen('Test laboratory'));
  const environment = byAction(root, PlanAction.ENVIRONMENT)[0];
  environment.value = '';
  environment.dispatch(DomEvent.CHANGE);
  assert.equal(environmentNote(root), EnvironmentNote.EMPTY_FLOOR);
});

test('without an environment on offer the section says where environments come from', async () => {
  const { root, page } = await openPage('', ({ api }) => {
    api.catalogAnswer[PlanBuilderCatalogKey.ENVIRONMENTS] = [];
  });
  assert.equal(page.state.field(PlanKey.ENVIRONMENT), '');
  assert.equal(environmentNote(root), EnvironmentNote.NONE_OFFERED);
});

test('a robot profile naming no environment says the robot brings its own surroundings, not that one is missing', async () => {
  const { root } = await openPage('', ({ api }) => {
    api.catalogAnswer[PlanBuilderCatalogKey.ENVIRONMENTS] = [];
    api.catalogAnswer[PlanBuilderCatalogKey.PROFILE] = SKILLED_PROFILE;
  }, { pageShown: () => false });
  assert.equal(environmentNote(root), EnvironmentNote.ROBOT_SURROUNDINGS);
  assert.doesNotMatch(EnvironmentNote.ROBOT_SURROUNDINGS, /No environment yet/);
});

test('where the top bar hides the scene builder, the section points at the URDF field only', async () => {
  const asked = [];
  const { root } = await openPage('', ({ api }) => {
    api.catalogAnswer[PlanBuilderCatalogKey.ENVIRONMENTS] = [];
  }, { pageShown: (identity) => { asked.push(identity); return false; } });
  assert.equal(environmentNote(root), EnvironmentNote.NONE_OFFERED_HERE);
  assert.doesNotMatch(EnvironmentNote.NONE_OFFERED_HERE, /Scene Builder/);
  assert.ok(asked.includes(SceneBuilderName.PLUGIN));
});

test('a URDF loaded from its path is offered and becomes the environment', async () => {
  const { root, page, api, scene } = await openPage();
  const path = byAction(root, PlanAction.URDF_PATH)[0];
  path.value = '  /worlds/apartment.urdf ';
  byAction(root, PlanAction.LOAD_URDF)[0].click();
  await settled();
  assert.deepEqual(api.loaded, ['/worlds/apartment.urdf']);
  assert.equal(page.state.field(PlanKey.ENVIRONMENT), 'apartment');
  const offered = byAction(root, PlanAction.ENVIRONMENT)[0].children.map((option) => option.value);
  assert.deepEqual(offered.slice(-1), ['apartment']);
  assert.equal(environmentNote(root), EnvironmentNote.chosen('apartment'));
  assert.equal(scene().environments.at(-1), 'apartment');
  assert.equal(message(root), 'Loaded apartment.');
});

test('loading a URDF shows the waiting sign until it is offered', async () => {
  const { root, page } = await openPage();
  const loading = page.loadEnvironment('/home/vee/worlds/kitchen.urdf');
  const line = root.findAll((element) => element.className === 'message')[0];
  assert.equal(line.textContent, 'Loading /home/vee/worlds/kitchen.urdf…');
  assert.equal(line.classList.contains(BUSY_CLASS), true);
  await loading;
  assert.equal(line.classList.contains(BUSY_CLASS), false);
});

test('a path the viewer refuses keeps the environment and says why', async () => {
  const { root, page, api } = await openPage();
  const chosen = page.state.field(PlanKey.ENVIRONMENT);
  byAction(root, PlanAction.LOAD_URDF)[0].click();
  assert.deepEqual(api.loaded, []);
  byAction(root, PlanAction.URDF_PATH)[0].value = '/worlds/apartment.stl';
  byAction(root, PlanAction.LOAD_URDF)[0].click();
  await settled();
  assert.equal(page.state.field(PlanKey.ENVIRONMENT), chosen);
  assert.match(message(root), /no URDF or xacro file/);
});

const picker = (root) => root.findAll((element) => element.className === 'urdf-picker')[0];
const pickerButton = (root, action, name) => byAction(root, action).find((element) => element.dataset.name === name);

test('the picker browses folders and a picked URDF becomes the environment', async () => {
  const { root, page, api, storage } = await openPage();
  assert.equal(picker(root).hidden, true);
  byAction(root, PlanAction.BROWSE_URDF)[0].click();
  await settled();
  assert.equal(picker(root).hidden, false);
  assert.deepEqual(api.listed, [null]);
  pickerButton(root, PlanAction.OPEN_FOLDER, 'worlds').click();
  await settled();
  assert.deepEqual(byAction(root, PlanAction.PICK_URDF).map((button) => button.dataset.name), ['apartment.urdf', 'kitchen.urdf']);
  assert.equal(storage.getItem(URDF_FOLDER_KEY), '/home/vee/worlds');
  pickerButton(root, PlanAction.PICK_URDF, 'kitchen.urdf').click();
  await settled();
  assert.deepEqual(api.loaded, ['/home/vee/worlds/kitchen.urdf']);
  assert.equal(byAction(root, PlanAction.URDF_PATH)[0].value, '/home/vee/worlds/kitchen.urdf');
  assert.equal(page.state.field(PlanKey.ENVIRONMENT), 'kitchen');
  assert.equal(picker(root).hidden, true);
});

test('Load stands beside the path it loads and Browse says a picked URDF loads at once', async () => {
  const { root } = await openPage();
  const row = root.findAll((element) => element.className === 'urdf-row')[0];
  assert.deepEqual(row.children.map((element) => element.dataset.action), [PlanAction.URDF_PATH, PlanAction.LOAD_URDF, PlanAction.BROWSE_URDF]);
  assert.equal(byAction(root, PlanAction.LOAD_URDF)[0].title, UrdfButtonTitle.LOAD);
  assert.equal(byAction(root, PlanAction.BROWSE_URDF)[0].title, UrdfButtonTitle.BROWSE);
});

test('the picker opens on the folder it showed last, goes up and closes', async () => {
  const { root, api } = await openPage('', ({ storage }) => storage.setItem(URDF_FOLDER_KEY, '/home/vee/worlds'));
  byAction(root, PlanAction.BROWSE_URDF)[0].click();
  await settled();
  assert.deepEqual(api.listed, ['/home/vee/worlds']);
  byAction(root, PlanAction.FOLDER_UP)[0].click();
  await settled();
  assert.deepEqual(api.listed.at(-1), '/home/vee');
  byAction(root, PlanAction.CLOSE_PICKER)[0].click();
  assert.equal(picker(root).hidden, true);
});

test('a remembered folder that is gone opens the home folder', async () => {
  const { root, api } = await openPage('', ({ storage }) => storage.setItem(URDF_FOLDER_KEY, '/gone'));
  byAction(root, PlanAction.BROWSE_URDF)[0].click();
  await settled();
  assert.deepEqual(api.listed, ['/gone', null]);
  assert.ok(pickerButton(root, PlanAction.OPEN_FOLDER, 'worlds'));
});

test('the root has no way up and an empty folder says so', async () => {
  const { root } = await openPage('', ({ storage }) => storage.setItem(URDF_FOLDER_KEY, '/'));
  byAction(root, PlanAction.BROWSE_URDF)[0].click();
  await settled();
  assert.equal(byAction(root, PlanAction.FOLDER_UP)[0].disabled, true);
  assert.equal(picker(root).findAll((element) => element.textContent === EMPTY_FOLDER).length, 1);
});

test('a loaded environment names its first missing meshes', () => {
  assert.equal(loadedMessage('apartment', ['a.dae']), 'Loaded apartment; missing meshes: a.dae');
  assert.match(loadedMessage('apartment', ['a', 'b', 'c', 'd']), /missing meshes: a, b, c, …$/);
});

const robotEntries = (root) => byAction(root, PlanAction.SELECT_ROBOT);

test('the robots are listed and the one whose plan is edited is marked', async () => {
  const { root, page } = await openPage();
  byAction(root, PlanAction.ADD_ROBOT)[0].click();
  const [first, second] = page.state.robots().map((robot) => robot[PlannedRobotKey.IDENTIFIER]);
  assert.deepEqual(robotEntries(root).map((entry) => entry.dataset.robot), [first, second]);
  const pressed = () => robotEntries(root).filter((entry) => entry.getAttribute('aria-pressed') === 'true').map((entry) => entry.dataset.robot);
  assert.deepEqual(pressed(), [page.state.activeRobot()[PlannedRobotKey.IDENTIFIER]]);
  robotEntries(root).find((entry) => entry.dataset.robot === first).click();
  assert.equal(page.state.activeRobot()[PlannedRobotKey.IDENTIFIER], first);
  assert.deepEqual(pressed(), [first]);
  assert.equal(root.findAll((element) => element.tagName === 'H2' && element.textContent.startsWith('Plan of'))[0].textContent, `Plan of ${page.state.activeRobot()[PlannedRobotKey.LABEL]}`);
});

test('a robot picked in the 3D view becomes the one whose plan is edited', async () => {
  const { root, page, scene } = await openPage();
  byAction(root, PlanAction.ADD_ROBOT)[0].click();
  const [first] = page.state.robots().map((robot) => robot[PlannedRobotKey.IDENTIFIER]);
  scene().listeners.onPick(new Selection(MarkerKind.ROBOT, first));
  assert.equal(page.state.activeRobot()[PlannedRobotKey.IDENTIFIER], first);
});

test('a new plan starts without a robot, and the last robot can be removed', async () => {
  const { root, page } = await openPage('', () => {}, { robot: false });
  assert.deepEqual(page.state.robots(), []);
  assert.ok(root.findAll((element) => element.textContent === RobotsNote.NONE_ADDED).length === 1);
  assert.equal(root.findAll((element) => element.tagName === 'H2' && element.textContent === 'Plan of no robot').length, 1);
  byAction(root, PlanAction.ADD_ROBOT)[0].click();
  assert.equal(page.state.robots().length, 1);
  byAction(root, PlanAction.REMOVE_ROBOT)[0].click();
  assert.deepEqual(page.state.robots(), []);
  assert.equal(page.state.activeRobot(), null);
});

test('a new plan from the bar starts without a robot too', async () => {
  const { root, page } = await openPage();
  assert.equal(page.state.robots().length, 1);
  byAction(root, PlanAction.NEW)[0].click();
  byAction(root, PlanAction.REPLACE_PLAN)[0].click();
  await settled();
  assert.deepEqual(page.state.robots(), []);
});

/**
 * @returns {Promise<Object>} A deployment's twin: a robot without steps and the milk.
 */
async function twinWithMilk() {
  const { root, page } = await openPage();
  await addMilk(root);
  return { ...structuredClone(page.state.document), [PlanKey.NAME]: 'twin' };
}

test('a new plan starts from the twin the scene page shows: its robot and its objects', async () => {
  const twin = await twinWithMilk();
  const { root, page } = await openPage('', ({ api }) => {
    api.catalogAnswer[PlanBuilderCatalogKey.TWIN] = twin;
  }, { robot: false });
  assert.equal(page.state.field(PlanKey.NAME), NEW_PLAN_NAME);
  assert.deepEqual(page.state.objects(), twin[PlanKey.OBJECTS]);
  assert.deepEqual(page.state.robots(), twin[PlanKey.ROBOTS]);
  byAction(root, PlanAction.NEW)[0].click();
  byAction(root, PlanAction.REPLACE_PLAN)[0]?.click();
  await settled();
  assert.deepEqual(page.state.objects(), twin[PlanKey.OBJECTS]);
  assert.equal(page.state.field(PlanKey.NAME), NEW_PLAN_NAME);
});

test('a draft of the profile is restored over the twin', async () => {
  const twin = await twinWithMilk();
  const { page } = await openPage('', ({ api, storage }) => {
    api.catalogAnswer[PlanBuilderCatalogKey.TWIN] = twin;
    storage.setItem(DRAFT_KEY, JSON.stringify({ identifier: null, document: { [PlanKey.NAME]: 'drafted' }, saved: null }));
  }, { robot: false });
  assert.equal(page.state.field(PlanKey.NAME), 'drafted');
  assert.deepEqual(page.state.objects(), []);
});

/**
 * @param {Object} document A plan document.
 * @param {Object} changes What the draft holds besides the plan.
 * @returns {string} The draft the page keeps of the plan, untouched since it was
 *   started: its plan as it was started.
 */
const untouchedDraft = (document, changes = {}) => JSON.stringify({ identifier: null, document, saved: JSON.stringify(document), ...changes });

test('an untouched draft, as an empty plan kept before plans started from the twin, does not hide the twin', async () => {
  const twin = await twinWithMilk();
  const kept = { [PlanKey.NAME]: NEW_PLAN_NAME, [PlanKey.ROBOTS]: twin[PlanKey.ROBOTS], [PlanKey.OBJECTS]: [] };
  const { page } = await openPage('', ({ api, storage }) => {
    api.catalogAnswer[PlanBuilderCatalogKey.TWIN] = twin;
    storage.setItem(DRAFT_KEY, untouchedDraft(kept));
  }, { robot: false });
  assert.deepEqual(page.state.objects(), twin[PlanKey.OBJECTS]);
  assert.deepEqual(page.state.robots(), twin[PlanKey.ROBOTS]);
});

test('an untouched draft of a template picked before the page kept which one does not come back as a template', async () => {
  const twin = await twinWithMilk();
  const template = { [PlanKey.NAME]: 'Park both arms', [PlanKey.ROBOTS]: twin[PlanKey.ROBOTS] };
  const { root, page } = await openPage('', ({ api, storage }) => {
    api.catalogAnswer[PlanBuilderCatalogKey.TWIN] = twin;
    api.catalogAnswer[PlanBuilderCatalogKey.TEMPLATES] = [{ [PlanTemplateKey.IDENTIFIER]: 'park', [PlanTemplateKey.PLAN]: template }];
    storage.setItem(DRAFT_KEY, untouchedDraft(template));
  }, { robot: false });
  assert.equal(page.state.field(PlanKey.NAME), NEW_PLAN_NAME);
  assert.deepEqual(page.state.objects(), twin[PlanKey.OBJECTS]);
  const picker = byAction(root, PlanAction.NEW_FROM_TEMPLATE)[0];
  assert.equal(picker.value, '');
  assert.equal(picker.children.find((option) => option.value === picker.value).textContent, 'Start from a template…');
});

test('a saved plan kept as the draft comes back, under its identity, even untouched', async () => {
  const twin = await twinWithMilk();
  const { page } = await openPage('', ({ api, storage }) => {
    api.catalogAnswer[PlanBuilderCatalogKey.TWIN] = twin;
    storage.setItem(DRAFT_KEY, untouchedDraft({ [PlanKey.NAME]: 'sort the cubes' }, { identifier: 'sort' }));
  }, { robot: false });
  assert.equal(page.state.field(PlanKey.NAME), 'sort the cubes');
});

test('a template the person picked comes back with a reload, and the choice names it', async () => {
  const opened = await withTemplate();
  const picker = byAction(opened.root, PlanAction.NEW_FROM_TEMPLATE)[0];
  picker.value = 'park';
  picker.dispatch(DomEvent.CHANGE);
  byAction(opened.root, PlanAction.REPLACE_PLAN)[0].click();
  await settled();

  const { root, page } = await reload(opened, ({ api }) => {
    api.catalogAnswer[PlanBuilderCatalogKey.TEMPLATES] = opened.api.catalogAnswer[PlanBuilderCatalogKey.TEMPLATES];
  });

  assert.equal(page.state.field(PlanKey.NAME), 'Park both arms');
  const reloaded = byAction(root, PlanAction.NEW_FROM_TEMPLATE)[0];
  assert.equal(reloaded.children.find((option) => option.value === reloaded.value).textContent, 'From the template Park both arms');
});

test('no template is chosen on a first open: the choice shows none and the plan is the twin', async () => {
  const twin = await twinWithMilk();
  const { root, page } = await openPage('', ({ api }) => {
    api.catalogAnswer[PlanBuilderCatalogKey.TWIN] = twin;
    api.catalogAnswer[PlanBuilderCatalogKey.TEMPLATES] = [{ [PlanTemplateKey.IDENTIFIER]: 'park', [PlanTemplateKey.PLAN]: { [PlanKey.NAME]: 'Park both arms', [PlanKey.ROBOTS]: [] } }];
  }, { robot: false });
  const picker = byAction(root, PlanAction.NEW_FROM_TEMPLATE)[0];
  assert.equal(picker.value, '');
  assert.equal(picker.children.find((option) => option.value === picker.value).textContent, 'Start from a template…');
  assert.equal(page.state.field(PlanKey.NAME), NEW_PLAN_NAME);
  assert.deepEqual(page.state.objects(), twin[PlanKey.OBJECTS]);
});

test('a robot is added as the model the person used last', async () => {
  const { root, page } = await openPage('', ({ storage }) => storage.setItem(ROBOT_MODEL_KEY, 'tracy'), { robot: false });
  const [model] = byAction(root, PlanAction.ROBOT_MODEL);
  assert.equal(model.value, 'tracy');
  byAction(root, PlanAction.ADD_ROBOT)[0].click();
  assert.equal(page.state.activeRobot()[PlannedRobotKey.MODEL], 'tracy');
});

// %% detecting

const SCANNED_CUBES = [
  { [PlannedObjectKey.IDENTIFIER]: 'red_cube', [PlannedObjectKey.MODEL]: 'aicor/objects/cubes/red_cube/model.urdf', [PlannedObjectKey.POSE]: [0.55, 0.1, 0.909, 0, 0, 0, 1] },
  { [PlannedObjectKey.IDENTIFIER]: 'blue_cube', [PlannedObjectKey.MODEL]: 'aicor/objects/cubes/blue_cube/model.urdf', [PlannedObjectKey.POSE]: [0.55, 0.3, 0.909, 0, 0, 0, 1] },
];

/**
 * An image RoboKudo drew of what it saw, as a report carries it.
 */
const drawn = { [InlineImageKey.TITLE]: 'PointCloudClusterExtractor', [InlineImageKey.SOURCE]: PerceptionImageSource.ROBOKUDO, [InlineImageKey.URL]: 'data:image/png;base64,iVBORw0KGgo=' };

/**
 * @returns {Array<Array<string>>} The src, alt and caption of each image under `element`.
 */
const shownImages = (element) => element.findAll((child) => child.tagName === 'FIGURE').map((figure) => {
  const [image] = figure.findAll((child) => child.tagName === 'IMG');
  const [caption] = figure.findAll((child) => child.tagName === 'FIGCAPTION');
  return [image.src, image.alt, caption.textContent];
});

/**
 * What a figure of {@link drawn} shows.
 */
const DRAWN_SHOWN = [drawn[InlineImageKey.URL], drawn[InlineImageKey.TITLE], `${drawn[InlineImageKey.TITLE]} (${IMAGE_SOURCES[PerceptionImageSource.ROBOKUDO]})`];

test('scanning the scene fills the objects with what the robot finds', async () => {
  const { root, page, api } = await openPage();
  api.scanAnswer[SceneScanKey.OBJECTS] = SCANNED_CUBES;
  byAction(root, PlanAction.SCAN_SCENE)[0].click();
  await settled();
  assert.equal(api.scanned.length, 1);
  assert.deepEqual(page.state.objects(), SCANNED_CUBES);
  assert.equal(headline(root), scanMessage(api.scanAnswer));
  assert.equal(flow(root).dataset.tone, 'success');
});

test('a scan shows what perception saw, opened, and the next scan without images hides it', async () => {
  const { root, api } = await openPage();
  api.scanAnswer[SceneScanKey.IMAGES] = [drawn];
  byAction(root, PlanAction.SCAN_SCENE)[0].click();
  await settled();
  const [seen] = root.findAll((element) => element.className === 'scan-images');
  assert.equal(seen.hidden, false);
  assert.equal(seen.open, true);
  assert.deepEqual(shownImages(seen), [DRAWN_SHOWN]);
  api.scanAnswer[SceneScanKey.IMAGES] = [];
  byAction(root, PlanAction.SCAN_SCENE)[0].click();
  await settled();
  assert.equal(seen.hidden, true);
  assert.deepEqual(shownImages(seen), []);
});

test('a scan assumed from the twin says it is checked again when the plan runs', () => {
  const scan = { [SceneScanKey.OBJECTS]: SCANNED_CUBES, [SceneScanKey.GROUNDING]: DetectionGrounding.ASSUMED, [SceneScanKey.UNRECOGNIZED]: 2 };
  assert.match(scanMessage(scan), /assumed, as the camera does not see the table.*2 unrecognized/);
});

test('a detect step looks at the whole table', async () => {
  const { root, page } = await openPage();
  block(root, 'detect').click();
  assert.deepEqual(page.state.steps()[0][PlanStepKey.VALUES].region, { [DetectionRegionKey.KIND]: RegionKind.TABLE });
  assert.equal(parameter(root, 'region').value, RegionKind.TABLE);
});

test('a later step names the object a detect step finds', async () => {
  const { root, page } = await openPage();
  await pickObject(root);
  block(root, 'detect').click();
  block(root, 'pick_up').click();
  const [detect, pick] = page.state.steps();
  const found = `${DetectedObjectText.PREFIX}${detect[PlanStepKey.IDENTIFIER]}`;
  const object = parameter(root, 'object_designator');
  assert.ok(object.children.map((option) => option.value).includes(found));
  object.value = found;
  object.dispatch(DomEvent.CHANGE);
  assert.equal(page.state.step(pick[PlanStepKey.IDENTIFIER])[PlanStepKey.VALUES].object_designator, found);
  assert.deepEqual(page.state.problems(page.state.step(pick[PlanStepKey.IDENTIFIER])), []);
});

test('a later step names what a detect step finds by the number and name its card shows', async () => {
  const { root, page } = await openPage();
  await pickObject(root);
  block(root, 'detect').click();
  block(root, 'pick_up').click();
  // moved behind a step added later, the detect step's identity no longer matches its number
  block(root, 'park_arms').click();
  const detect = page.state.steps()[0];
  page.edit(() => page.state.moveStep(page.state.steps()[2][PlanStepKey.IDENTIFIER], -2));
  const card = steps(root).find((element) => element.dataset.step === detect[PlanStepKey.IDENTIFIER]);
  const text = (className) => card.findAll((element) => element.className === className)[0].textContent;
  const found = parameter(root, 'object_designator').children.find((option) => option.value === `${DetectedObjectText.PREFIX}${detect[PlanStepKey.IDENTIFIER]}`);
  assert.equal(found.textContent, `found by ${text('step-number')}. ${text('step-name')}`);
});

test('a step before the detect step cannot name what it finds', async () => {
  const { root, page } = await openPage();
  await pickObject(root);
  block(root, 'pick_up').click();
  block(root, 'detect').click();
  const [pick, detect] = page.state.steps();
  const choices = page.state.objectChoices(pick[PlanStepKey.IDENTIFIER]).map((choice) => choice.value);
  assert.equal(choices.includes(`${DetectedObjectText.PREFIX}${detect[PlanStepKey.IDENTIFIER]}`), false);
});

// %% 3D view

test('a dragged object moves in the plan and, while live, in the live world', async () => {
  const { root, page, live, timer, api, scene } = await openPage();
  await addMilk(root);
  byAction(root, PlanAction.STAGE)[0].click();
  await settled();
  await timer.tick();
  const milk = page.state.objects()[0][PlannedObjectKey.IDENTIFIER];
  const pose = PlanPose.of(2, 1, 0.9, 0);
  scene().listeners.onPlace(new Selection(MarkerKind.OBJECT, milk), pose);
  await settled();
  assert.deepEqual(page.state.object(milk)[PlannedObjectKey.POSE], pose);
  assert.deepEqual(live.moves, [{ key: 'key-milk', pose, final: true }]);
  assert.equal(api.runs[0].mode, RunMode.STAGE);
});

test('an object edited in the list moves in the live world too', async () => {
  const { root, page, live, timer } = await openPage();
  await addMilk(root);
  byAction(root, PlanAction.STAGE)[0].click();
  await settled();
  await timer.tick();
  const entry = root.findAll((element) => element.dataset.object !== undefined)[0];
  const x = byAction(entry, PlanAction.POSE).find((input) => input.dataset.field === 'x');
  x.value = '3';
  x.dispatch(DomEvent.CHANGE);
  await settled();
  const pose = page.state.objects()[0][PlannedObjectKey.POSE];
  assert.equal(PlanPose.position(pose)[0], 3);
  assert.deepEqual(live.moves, [{ key: 'key-milk', pose, final: true }]);
});

test('a dragged robot stays on the floor and a target takes the dragged pose', async () => {
  const { root, page, scene } = await openPage();
  block(root, 'navigate').click();
  const lifted = [1, 2, 0.5, 0, 0, Math.sin(0.25), Math.cos(0.25)];
  const robot = page.state.activeRobot()[PlannedRobotKey.IDENTIFIER];
  scene().listeners.onPlace(new Selection(MarkerKind.ROBOT, robot), lifted);
  scene().listeners.onPlace(new Selection(MarkerKind.TARGET, page.state.steps()[0][PlanStepKey.IDENTIFIER], 'target_location'), lifted);
  const pose = page.state.robot(robot)[PlannedRobotKey.POSE];
  assert.deepEqual(PlanPose.position(pose), [1, 2, 0]);
  assert.ok(Math.abs(PlanPose.yaw(pose) - 0.5) < 1e-9);
  assert.deepEqual(page.state.steps()[0][PlanStepKey.VALUES].target_location, lifted);
});

test('a robot whose root is its pelvis keeps its height when it is dragged or edited', async () => {
  const { root, page, scene } = await openPage('', ({ storage }) => storage.setItem(ROBOT_MODEL_KEY, 'unitree_g1'));
  const robot = page.state.activeRobot()[PlannedRobotKey.IDENTIFIER];
  scene().listeners.onPlace(new Selection(MarkerKind.ROBOT, robot), [1, 2, 0, 0, 0, 0, 1]);
  assert.deepEqual(PlanPose.position(page.state.robot(robot)[PlannedRobotKey.POSE]), [1, 2, 0.7923]);
  const x = byAction(root, PlanAction.POSE).find((input) => input.dataset.field === 'x');
  x.value = '3';
  x.dispatch(DomEvent.CHANGE);
  assert.deepEqual(PlanPose.position(page.state.robot(robot)[PlannedRobotKey.POSE]), [3, 2, 0.7923]);
});

test('every tool button of the 3D view says what it does as its tooltip', async () => {
  const { root } = await openPage();
  const tools = root.findAll((element) => element.className === 'button-row tool-actions')[0].children;
  assert.deepEqual(tools.map((button) => button.dataset.action), Object.keys(TOOL_TITLES));
  assert.deepEqual(tools.map((button) => button.title), Object.values(TOOL_TITLES));
});

test('a picked object is marked in the list', async () => {
  const { root, page, scene } = await openPage();
  await pickObject(root);
  const milk = page.state.objects()[0][PlannedObjectKey.IDENTIFIER];
  scene().listeners.onPick(new Selection(MarkerKind.OBJECT, milk));
  assert.equal(root.findAll((element) => element.dataset.object === milk)[0].className, 'object selected');
  byAction(root, PlanAction.FRAME)[0].click();
  assert.equal(scene().framed, 1);
  byAction(root, PlanAction.SELECT_OBJECT)[0].click();
  assert.equal(scene().selected.identifier, milk);
});

test('Add object opens the picker of every model, and a pick adds the object, selects it and undoes', async () => {
  const { document, root, page, api, scene } = await openPage();
  byAction(root, PlanAction.ADD_OBJECT)[0].click();
  const [dialog] = document.body.findAll((element) => element.tagName === 'DIALOG');
  assert.equal(dialog.open, true);
  const tiles = byAction(dialog, PlanAction.PICK_OBJECT);
  assert.deepEqual(tiles.map((tile) => tile.dataset.model), api.catalogAnswer[PlanBuilderCatalogKey.OBJECTS].map((model) => model.id));
  tiles[1].click();
  assert.equal(dialog.open, false);
  await settled();
  const [added] = page.state.objects();
  assert.equal(added[PlannedObjectKey.MODEL], 'milk.stl');
  assert.equal(scene().selected.identifier, added[PlannedObjectKey.IDENTIFIER]);
  assert.equal(root.findAll((element) => element.dataset.object === added[PlannedObjectKey.IDENTIFIER])[0].className, 'object selected');
  const undo = byAction(root, PlanAction.UNDO)[0];
  assert.match(undo.title, /^Undo: Add milk/);
  undo.click();
  assert.deepEqual(page.state.objects(), []);
});

test('a new object rests on a free spot of the robot\'s table, apart from the objects there', async () => {
  const { root, page, scene } = await openPage();
  await settled();
  scene().extents = { 'big-knife.stl': { bottom: 0.025, radius: 0.2 }, 'milk.stl': { bottom: 0, radius: 0.05 } };
  await pickObject(root);
  await pickObject(root, 'milk.stl');
  const [first, second] = page.state.objects().map((item) => PlanPose.position(item[PlannedObjectKey.POSE]));
  const height = TRACY_REACH.table.height;
  assert.deepEqual([first[2], second[2]], [PlanPose.rounded(height + 0.025), height]);
  assert.ok(Math.hypot(first[0] - second[0], first[1] - second[1]) >= 0.2 + 0.05 + OBJECT_GAP - 1e-9);
});

test('a new object at a robot without a table rests on the free spot the 3D view finds ahead of it', async () => {
  const { root, page, scene } = await openPage('', ({ api }) => (api.reachAnswer = { ...TRACY_REACH, table: null }));
  await settled();
  scene().spot = PlanPose.of(1.1, 0.2, 0.775, 0);
  await pickObject(root, 'milk.stl');
  const [added] = page.state.objects();
  assert.deepEqual(added[PlannedObjectKey.POSE], scene().spot);
  const [asked] = scene().spotsAsked;
  assert.equal(asked.model, 'milk.stl');
  assert.deepEqual(asked.robotPose, page.state.activeRobot()[PlannedRobotKey.POSE]);
  assert.equal(asked.reaches(PlanPose.of(50, 0, 0, 0)), false);
});

test('a new object waits for what the robot reaches before it is put down on its table', async () => {
  let answer = null;
  const { root, page, scene } = await openPage('', ({ api }) => (api.reachLater = new Promise((resolve) => (answer = resolve))));
  await settled();
  await pickObject(root, 'milk.stl');
  assert.deepEqual(page.state.objects(), []);
  assert.equal(message(root), PlaceText.WAITING);
  answer();
  await settled();
  assert.equal(message(root), '');
  assert.equal(PlanPose.position(page.state.objects()[0][PlannedObjectKey.POSE])[2], TRACY_REACH.table.height);
  assert.equal(scene().spotsAsked, undefined);
});

test('once the reach could not be measured a new object is put down without waiting', async () => {
  const { root, page, api } = await openPage('', ({ api }) => (api.reachLater = { then: (_, reject) => reject(new Error('no reach')) }));
  await settled();
  api.reachLater = null;
  await pickObject(root, 'milk.stl');
  assert.equal(page.state.objects().length, 1);
  assert.notEqual(message(root), PlaceText.WAITING);
});

test('a new object goes onto the robot\'s own table without asking the 3D view', async () => {
  const { root, page, scene } = await openPage();
  await settled();
  await pickObject(root, 'milk.stl');
  assert.equal(PlanPose.position(page.state.objects()[0][PlannedObjectKey.POSE])[2], TRACY_REACH.table.height);
  assert.equal(scene().spotsAsked, undefined);
});

test('the robot\'s table holds the objects dragged in the 3D view onto its surfaces', async () => {
  const { scene } = await openPage();
  await settled();
  assert.equal(scene().onSurfaces, true);
  assert.equal(scene().supports.length, 1);
  assert.ok(scene().supports[0].corners.every((corner) => corner[2] === TRACY_REACH.table.height));
});

test('an object dropped in the 3D view rests where the view says it rests', async () => {
  const { root, page, scene } = await openPage();
  await settled();
  await pickObject(root, 'milk.stl');
  const milk = page.state.objects()[0][PlannedObjectKey.IDENTIFIER];
  scene().rest = 0.95;
  scene().listeners.onPlace(new Selection(MarkerKind.OBJECT, milk), PlanPose.of(0.6, 0.1, 0.3, 0));
  assert.deepEqual(PlanPose.position(page.state.objects()[0][PlannedObjectKey.POSE]), [0.6, 0.1, 0.95]);
});

/**
 * Press a key on the page's window.
 * @param {Object} window The page's window.
 * @param {Object} keys The key and its modifiers, as a `KeyboardEvent` has them.
 * @param {Object} target What has the keyboard focus.
 * @returns {boolean} Whether the page kept the browser from acting on the key.
 */
const press = (window, keys, target = {}) => {
  let prevented = false;
  window.dispatch(DomEvent.KEY_DOWN, { target, ...keys, preventDefault: () => (prevented = true) });
  return prevented;
};

test('Q and E turn the picked object about the vertical by one step, resting it again, and undo', async () => {
  const { root, page, scene, window } = await openPage();
  await settled();
  await pickObject(root, 'milk.stl');
  const pose = () => page.state.objects()[0][PlannedObjectKey.POSE];
  const before = PlanPose.yaw(pose());
  scene().rest = 0.9;
  press(window, { key: 'q' });
  assert.ok(Math.abs(PlanPose.yaw(pose()) - (before + TURN_STEP)) < 1e-9);
  assert.equal(PlanPose.position(pose())[2], 0.9);
  assert.equal(scene().restedFor.identifier, page.state.objects()[0][PlannedObjectKey.IDENTIFIER]);
  press(window, { key: 'E' });
  press(window, { key: 'e' });
  assert.ok(Math.abs(PlanPose.yaw(pose()) - (before - TURN_STEP)) < 1e-9);
  byAction(root, PlanAction.UNDO)[0].click();
  assert.ok(Math.abs(PlanPose.yaw(pose()) - before) < 1e-9);
});

test('a key typed into a field or with no object picked turns nothing', async () => {
  const { root, page, scene, window } = await openPage();
  await settled();
  await pickObject(root, 'milk.stl');
  const pose = structuredClone(page.state.objects()[0][PlannedObjectKey.POSE]);
  press(window, { key: 'q' }, { tagName: 'INPUT', type: 'text' });
  press(window, { key: 'q' }, { tagName: 'INPUT', type: 'number' });
  assert.deepEqual(page.state.objects()[0][PlannedObjectKey.POSE], pose);
  scene().listeners.onPick(null);
  press(window, { key: 'e' });
  assert.deepEqual(page.state.objects()[0][PlannedObjectKey.POSE], pose);
});

test('the picked object\'s entry says how to place it and offers both turns', async () => {
  const { root, page } = await openPage();
  await settled();
  await pickObject(root, 'milk.stl');
  const entry = root.findAll((element) => element.className === 'object selected')[0];
  assert.ok(entry.findAll((element) => element.textContent === PlaceText.HINT).length === 1);
  const pose = () => page.state.objects()[0][PlannedObjectKey.POSE];
  const before = PlanPose.yaw(pose());
  const turn = (index) => byAction(root.findAll((element) => element.className === 'object selected')[0], PlanAction.TURN_OBJECT)[index];
  assert.deepEqual([turn(0).textContent, turn(1).textContent], [PlaceText.TURN_LEFT, PlaceText.TURN_RIGHT]);
  turn(0).click();
  turn(0).click();
  turn(1).click();
  assert.ok(Math.abs(PlanPose.yaw(pose()) - (before + TURN_STEP)) < 1e-9);
  const others = root.findAll((element) => element.className === 'object');
  assert.ok(others.every((other) => byAction(other, PlanAction.TURN_OBJECT).length === 0));
});

test('an empty catalog says it offers no object models', async () => {
  const { root } = await openPage('', ({ api }) => (api.catalogAnswer[PlanBuilderCatalogKey.OBJECTS] = []));
  assert.equal(byAction(root, PlanAction.ADD_OBJECT).length, 0);
  assert.ok(root.findAll((element) => element.className === 'empty').some((element) => /no object models/.test(element.textContent)));
});

// %% running

test('a performing run shows the live statuses and attaches its constraints once', async () => {
  const { root, page, live, timer } = await openPage();
  await pickObject(root);
  block(root, 'park_arms').click();
  block(root, 'pick_up').click();
  drop(steps(root)[1], DragText.of(DragKind.CONSTRAINT, RULES[0][ConstraintRuleKey.SENTENCE]));
  await settled();
  byAction(root, PlanAction.PERFORM)[0].click();
  await settled();
  await timer.tick();
  await timer.tick();
  const statuses = root.findAll((element) => element.className === 'node-status').map((element) => element.textContent);
  assert.deepEqual(statuses, ['SUCCEEDED', 'RUNNING']);
  assert.equal(live.attached.length, 1);
  assert.equal(live.attached[0][ConstraintRequestKey.TEXT], page.state.steps()[1][PlanStepKey.CONSTRAINTS][0][StepConstraintKey.TEXT]);
  assert.deepEqual(root.findAll((element) => element.className === 'observation').map((element) => element.textContent), ['TRUE']);
  assert.match(headline(root), /^Simulation: /);
});

test('a performing run moves the robot and the objects in the 3D view as often as the scene page', async () => {
  const { root, page, live, timer, scene } = await openPage();
  await addMilk(root);
  byAction(root, PlanAction.PERFORM)[0].click();
  await settled();
  await timer.tick();
  const moved = structuredClone(live.world);
  moved.robots.robots[0].jointPositions = { 'robot_1/torso_lift_joint': 0.1 };
  moved.captured.objects['key-milk'] = [1.25, 0.5, 1.2, 0, 0, 0, 1];
  live.world = moved;
  await timer.tickEvery(PollInterval.STATE);
  const robot = page.state.activeRobot()[PlannedRobotKey.IDENTIFIER];
  const milk = page.state.objects()[0][PlannedObjectKey.IDENTIFIER];
  assert.deepEqual(scene().shown.live.postures.get(robot), moved.robots.robots[0].jointPositions);
  assert.deepEqual(scene().shown.live.objects.get(milk), moved.captured.objects['key-milk']);
});

test('without a run the robot stands in the posture the real robot reports', async () => {
  const { page, api, timer, scene } = await openPage();
  api.mirrored = { left_shoulder_pan_joint: 0.3 };
  await timer.tickEvery(IDLE_POLL_INTERVAL);
  const robot = page.state.activeRobot()[PlannedRobotKey.IDENTIFIER];
  assert.deepEqual(scene().shown.live.postures.get(robot), api.mirrored);

  api.mirrored = { left_shoulder_pan_joint: -0.4 };
  await timer.tickEvery(PollInterval.STATE);
  assert.deepEqual(scene().shown.live.postures.get(robot), api.mirrored);
});

const postureLine = (root) => root.findAll((element) => (element.className ?? '').includes('posture-state'))[0];
const arm = (name, age, live) => ({ [ArmReportKey.ARM]: name, ...(age === null ? {} : { [ArmReportKey.AGE_SECONDS]: age }), [ArmReportKey.LIVE]: live });

test('an arm whose driver went silent greys the robot and says so until it reports again', async () => {
  const { page, api, timer, scene, root } = await openPage();
  const robot = page.state.activeRobot()[PlannedRobotKey.IDENTIFIER];
  api.mirrored = { left_shoulder_pan_joint: 0.3 };
  api.mirroredArms = [arm('left_arm', 4.2, false), arm('right_arm', 0.05, true)];
  await timer.tickEvery(IDLE_POLL_INTERVAL);
  assert.deepEqual([...scene().shown.live.stale], [robot]);
  assert.equal(postureLine(root).hidden, false);
  assert.equal(postureLine(root).textContent, 'Left arm: no joint states for 5 s — the picture may not match the robot.');

  api.mirroredArms = [arm('left_arm', 0.05, true), arm('right_arm', 0.05, true)];
  await timer.tickEvery(PollInterval.STATE);
  assert.deepEqual([...scene().shown.live.stale], []);
  assert.equal(postureLine(root).hidden, true);
});

test('both arms silent, or never reported, are each named', async () => {
  const { api, timer, root } = await openPage();
  api.mirroredArms = [arm('left_arm', 2, false), arm('right_arm', null, false)];
  await timer.tickEvery(IDLE_POLL_INTERVAL);
  assert.equal(postureLine(root).textContent, 'Left arm: no joint states for 2 s; Right arm: no joint states yet — the picture may not match the robot.');
});

test('a mirror that never reported greys the robot', async () => {
  const { page, api, timer, scene, root } = await openPage();
  api.mirroredArms = [];
  await timer.tickEvery(IDLE_POLL_INTERVAL);
  assert.deepEqual([...scene().shown.live.stale], [page.state.activeRobot()[PlannedRobotKey.IDENTIFIER]]);
  assert.equal(postureLine(root).textContent, 'No joint states from the robot yet — the picture may not match the robot.');
});

test('a posture the plan builder no longer answers greys the robot', async () => {
  const { page, api, timer, scene, root } = await openPage();
  api.mirroredArms = [arm('left_arm', 0.05, true), arm('right_arm', 0.05, true)];
  await timer.tickEvery(IDLE_POLL_INTERVAL);
  api.postureFails = true;
  await timer.tickEvery(PollInterval.STATE);
  assert.deepEqual([...scene().shown.live.stale], [page.state.activeRobot()[PlannedRobotKey.IDENTIFIER]]);
  assert.equal(postureLine(root).textContent, 'The plan builder does not answer (Failed to fetch) — the picture may not match the robot.');
});

test('a simulated robot is never greyed for its posture', async () => {
  const { api, timer, scene, root } = await openPage();
  api.postureFails = true;
  await timer.tickEvery(PollInterval.STATE);
  assert.equal(scene().shown.live.stale?.size ?? 0, 0);
  assert.equal(postureLine(root).hidden, true);
});

test('a run in physics asks for the physics run mode and attaches its constraints', async () => {
  const { root, api, live, timer } = await openPage();
  await pickObject(root);
  block(root, 'park_arms').click();
  block(root, 'pick_up').click();
  drop(steps(root)[1], DragText.of(DragKind.CONSTRAINT, RULES[0][ConstraintRuleKey.SENTENCE]));
  await settled();
  byAction(root, PlanAction.SIMULATE)[0].click();
  await settled();
  await timer.tick();
  assert.equal(api.runs[0].mode, RunMode.SIMULATE);
  assert.match(headline(root), /^Simulation/);
  assert.equal(live.attached.length, 1);
});

test('a started run shows the waiting sign until its world is live', async () => {
  const { root, timer } = await openPage();
  assert.equal(runState(root).classList.contains(BUSY_CLASS), false);
  byAction(root, PlanAction.STAGE)[0].click();
  await settled();
  assert.equal(runState(root).dataset.state, RunState.RUNNING);
  assert.equal(runState(root).classList.contains(BUSY_CLASS), true);
  await timer.tick();
  assert.match(runState(root).textContent, /live/);
  assert.equal(runState(root).classList.contains(BUSY_CLASS), false);
});

test('live poses are captured into the plan and the surfaces offered', async () => {
  const { root, page, live, timer } = await openPage();
  await addMilk(root);
  block(root, 'transport').click();
  byAction(root, PlanAction.STAGE)[0].click();
  await settled();
  await timer.tick();
  byAction(root, PlanAction.CAPTURE)[0].click();
  const milk = page.state.objects()[0];
  assert.deepEqual(milk[PlannedObjectKey.POSE], live.world.captured.objects['key-milk']);
  const robot = page.state.activeRobot();
  assert.deepEqual(robot[PlannedRobotKey.POSE], live.world.robots.robots[0].pose);
  assert.deepEqual(robot[PlannedRobotKey.JOINT_POSITIONS], live.world.robots.robots[0].jointPositions);
  assert.deepEqual(robot[PlannedRobotKey.HELD_OBJECTS], {});
  const table = live.world.surfaces.surfaces[0].type;
  page.state.setValue(page.state.steps()[0][PlanStepKey.IDENTIFIER], 'target_location', { [DestinationKey.PLACEMENT]: PlacementMode.SURFACE, [DestinationKey.SURFACE_TYPE]: table });
  page.render();
  const which = parameter(root, DestinationKey.SURFACE_NAME);
  assert.deepEqual(which.children.map((option) => option.value), ['', 'lab/table', 'lab/side_table']);
});

test('the live robot pose becomes a pose target, once there is one', async () => {
  const { root, page, timer } = await openPage();
  block(root, 'navigate').click();
  byAction(root, PlanAction.USE_LIVE_POSE)[0].click();
  assert.match(message(root), /live scene/);
  byAction(root, PlanAction.STAGE)[0].click();
  await settled();
  await timer.tick();
  byAction(root, PlanAction.USE_LIVE_POSE)[0].click();
  assert.deepEqual(page.state.steps()[0][PlanStepKey.VALUES].target_location, [0.5, -0.25, 0, 0, 0, 0, 1]);
});

test('capturing without a live world says so, and stopping ends the run', async () => {
  const { root, api, timer } = await openPage();
  byAction(root, PlanAction.CAPTURE)[0].click();
  assert.match(message(root), /live scene/);
  byAction(root, PlanAction.STAGE)[0].click();
  await settled();
  byAction(root, PlanAction.STOP)[0].click();
  await settled();
  await timer.tick();
  assert.equal(api.stopped, 1);
  assert.equal(root.findAll((element) => element.className === 'run-state')[0].dataset.state, RunState.STOPPED);
});

// %% plans and demos

test('a saved plan keeps its identity and is offered to open', async () => {
  const { root, api } = await openPage();
  byAction(root, PlanAction.SAVE)[0].click();
  await settled();
  byAction(root, PlanAction.SAVE)[0].click();
  await settled();
  assert.deepEqual(api.saved.map((record) => record[PlanRecordKey.IDENTIFIER]), ['plan-1', 'plan-1']);
  const choices = byAction(root, PlanAction.OPEN)[0].children.map((option) => option.value);
  assert.deepEqual(choices, ['', 'plan-1', 'plan-1']);
  const open = byAction(root, PlanAction.OPEN)[0];
  open.value = 'plan-1';
  open.dispatch(DomEvent.CHANGE);
  await settled();
  byAction(root, PlanAction.NEW)[0].click();
  assert.match(message(root), /New plan/);
});

test('the generated demo is generated as its section opens, and written', async () => {
  const { root, page } = await openPage();
  const output = root.findAll((element) => element.className === 'demo-source')[0];
  assert.ok(!output.parentElement.open);
  output.parentElement.open = true;
  output.parentElement.dispatch(DomEvent.TOGGLE);
  await settled();
  assert.match(output.textContent, new RegExp(page.state.field(PlanKey.NAME)));
  byAction(root, PlanAction.WRITE_DEMO)[0].click();
  await settled();
  assert.match(message(root), /python \/demos\//);
});

test('a written demo is shown in the generated demo at once', async () => {
  const { root, page } = await openPage();
  byAction(root, PlanAction.WRITE_DEMO)[0].click();
  await settled();
  const output = root.findAll((element) => element.className === 'demo-source')[0];
  assert.equal(output.parentElement.open, true);
  assert.match(output.textContent, new RegExp(page.state.field(PlanKey.NAME)));
  assert.match(message(root), /python \/demos\//);
});

test('disposing the page stops polling and releases the view', async () => {
  const { root, page, timer, scene } = await openPage();
  page.dispose();
  assert.equal(timer.callbacks.size, 0);
  assert.equal(scene().disposed, true);
  assert.equal(byAction(root, PlanAction.SAVE)[0].listenerCount(DomEvent.CLICK), 0);
});

// %% panel

test('the panel is the plan view: its heading and the recorded plan, nothing else', () => {
  const document = new FakeDocument();
  const bus = new EventBus();
  const panels = new PanelHost(document.createElement('nav'), document.createElement('div'));
  const panel = register({ bus, panels }, document);
  bus.publish(ViewerEvent.SCENE_LOADING, 'lab');
  assert.equal(PANEL_TITLE, 'Plan View');
  assert.equal(panel.element.children[0].textContent, PANEL_TITLE);
  assert.equal(panel.element.children.length, 2);
  assert.equal(panel.element.findAll((element) => element.tagName === 'A').length, 0);
  panel.dispose();
});

test('unfolded options stay unfolded while the plan changes', async () => {
  const { root } = await openPage();
  block(root, 'park_arms').click();
  const more = root.findAll((element) => element.className === 'more-options')[0];
  more.open = true;
  more.dispatch(DomEvent.TOGGLE);
  block(root, 'move_torso').click();
  assert.equal(root.findAll((element) => element.className === 'more-options')[0].open, true);
  const unfolded = root.findAll((element) => element.className === 'more-options')[0];
  unfolded.open = false;
  unfolded.dispatch(DomEvent.TOGGLE);
  block(root, 'move_torso').click();
  assert.equal(root.findAll((element) => element.className === 'more-options')[0].open, false);
});

// %% robot profile

const SKILLED_PROFILE = {
  [RobotProfileKey.ROBOT]: 'tracy',
  [RobotProfileKey.LABEL]: 'Tracy',
  [RobotProfileKey.SKILLS]: [{ [SkillKey.IDENTIFIER]: 'park', [SkillKey.LABEL]: 'Park arms', [SkillKey.ACTION]: 'park_arms', [SkillKey.VALUES]: { arm: 'both' }, [SkillKey.FIELDS]: [] }],
};

test('with a profile of skills the palette offers skills until developer mode is on', async () => {
  const { root, page, storage } = await openPage('', ({ api }) => {
    api.catalogAnswer[PlanBuilderCatalogKey.PROFILE] = SKILLED_PROFILE;
  }, { robot: false });
  assert.equal(byAction(root, PlanAction.ADD_STEP).length, 0);
  byAction(root, PlanAction.ADD_SKILL)[0].click();
  assert.equal(page.state.steps()[0][PlanStepKey.SKILL], 'park');
  const developer = byAction(root, PlanAction.DEVELOPER_MODE)[0];
  developer.checked = true;
  developer.dispatch(DomEvent.CHANGE);
  assert.equal(byAction(root, PlanAction.ADD_SKILL).length, 0);
  assert.equal(byAction(root, PlanAction.ADD_STEP).length, page.state.offeredActions(page.state.activeRobot()).length);
  assert.equal(storage.getItem(DEVELOPER_MODE_KEY), 'true');
});

/**
 * A profile whose skills name the fields a person edits, as the Tracy profile does.
 */
const CURATED_PROFILE = {
  ...SKILLED_PROFILE,
  [RobotProfileKey.SKILLS]: [
    { ...SKILLED_PROFILE[RobotProfileKey.SKILLS][0], [SkillKey.DOCUMENTATION]: 'Moves both arms into their parking pose.' },
    { [SkillKey.IDENTIFIER]: 'detect', [SkillKey.LABEL]: 'Detect', [SkillKey.ACTION]: 'detect', [SkillKey.FIELDS]: ['region', 'object_sem_annotation', 'color'], [SkillKey.DOCUMENTATION]: 'Looks for an object of a kind and color.' },
  ],
};
const skillBlock = (root, identifier) => byAction(root, PlanAction.ADD_SKILL).find((element) => element.dataset.skill === identifier);
const stepTitles = (root) => root.findAll((element) => element.className === 'step-name').map((element) => element.title);
const setDeveloperMode = (root, enabled) => {
  const developer = byAction(root, PlanAction.DEVELOPER_MODE)[0];
  developer.checked = enabled;
  developer.dispatch(DomEvent.CHANGE);
};

test('a step of a skill shows the fields its skill names directly, in developer mode its optional ones fold', async () => {
  const { root } = await openPage('', ({ api }) => {
    api.catalogAnswer[PlanBuilderCatalogKey.PROFILE] = CURATED_PROFILE;
  }, { robot: false });
  skillBlock(root, 'detect').click();
  const folds = () => root.findAll((element) => element.className === 'more-options');
  assert.equal(folds().length, 0);
  assert.deepEqual(['region', 'object_sem_annotation', 'color'].map((field) => parameter(root, field) !== undefined), [true, true, true]);
  setDeveloperMode(root, true);
  assert.equal(folds().length, 1);
});

test('a step of a skill is described as its skill in the palette, while skills are offered', async () => {
  const { root } = await openPage('', ({ api }) => {
    api.catalogAnswer[PlanBuilderCatalogKey.PROFILE] = CURATED_PROFILE;
  }, { robot: false });
  skillBlock(root, 'park').click();
  skillBlock(root, 'detect').click();
  assert.deepEqual(stepTitles(root), CURATED_PROFILE[RobotProfileKey.SKILLS].map((skill) => skill[SkillKey.DOCUMENTATION]));
  assert.equal(root.findAll((element) => element.className === 'step-skill-note').length, 0);
});

test('a step of a skill says plainly what simulation does not check about it', async () => {
  const unchecked = 'the contact between the canister and the tray; no force is measured.';
  const profile = {
    ...CURATED_PROFILE,
    [RobotProfileKey.SKILLS]: [
      ...CURATED_PROFILE[RobotProfileKey.SKILLS],
      { [SkillKey.IDENTIFIER]: 'insert', [SkillKey.LABEL]: 'Insert', [SkillKey.ACTION]: 'park_arms', [SkillKey.FIELDS]: [], [SkillKey.NOT_CHECKED_IN_SIMULATION]: unchecked },
    ],
  };
  const { root } = await openPage('', ({ api }) => {
    api.catalogAnswer[PlanBuilderCatalogKey.PROFILE] = profile;
  }, { robot: false });
  skillBlock(root, 'park').click();
  skillBlock(root, 'insert').click();
  const notes = root.findAll((element) => element.className === 'step-simulation-note');
  assert.deepEqual(notes.map((note) => note.textContent), [`Not checked in simulation: ${unchecked}`]);
});

test('a template of the profile starts a new plan as its copy', async () => {
  const template = { [PlanKey.NAME]: 'Park both arms', [PlanKey.ROBOTS]: [] };
  const { root, page } = await openPage('', ({ api }) => {
    api.catalogAnswer[PlanBuilderCatalogKey.PROFILE] = SKILLED_PROFILE;
    api.catalogAnswer[PlanBuilderCatalogKey.TEMPLATES] = [{ [PlanTemplateKey.IDENTIFIER]: 'park', [PlanTemplateKey.PLAN]: template }];
  }, { robot: false });
  const picker = byAction(root, PlanAction.NEW_FROM_TEMPLATE)[0];
  picker.value = 'park';
  picker.dispatch(DomEvent.CHANGE);
  assert.equal(page.state.field(PlanKey.NAME), 'Park both arms');
});

test('a template is offered by a name for people, and the plan shows which template it started from', async () => {
  const template = { [PlanKey.NAME]: 'park_both_arms', [PlanKey.ROBOTS]: [] };
  const { root, page } = await openPage('', ({ api }) => {
    api.catalogAnswer[PlanBuilderCatalogKey.PROFILE] = SKILLED_PROFILE;
    api.catalogAnswer[PlanBuilderCatalogKey.TEMPLATES] = [{ [PlanTemplateKey.IDENTIFIER]: 'park', [PlanTemplateKey.PLAN]: template }];
  }, { robot: false });
  const picker = byAction(root, PlanAction.NEW_FROM_TEMPLATE)[0];
  assert.deepEqual(picker.children.map((option) => option.textContent), ['Start from a template…', 'Park both arms']);
  picker.value = 'park';
  picker.dispatch(DomEvent.CHANGE);
  assert.equal(page.state.field(PlanKey.NAME), 'park_both_arms');
  assert.equal(picker.children.find((option) => option.value === picker.value).textContent, 'From the template Park both arms');
  byAction(root, PlanAction.NEW)[0].click();
  byAction(root, PlanAction.REPLACE_PLAN)[0]?.click();
  await settled();
  assert.equal(picker.children.find((option) => option.value === picker.value).textContent, 'Start from a template…');
});

// %% validation

const robotRun = (root) => byAction(root, PlanAction.RUN_ON_ROBOT)[0];
const validation = (root) => root.findAll((element) => element.className === 'step-validation').map((element) => element.textContent);

/**
 * Open a page whose plan parks the arms, picks an object up and places it.
 * @param {function(Object): void} prepare Prepares the fake API and storage.
 */
async function pickAndPlace(prepare = () => {}) {
  const opened = await openPage('', prepare);
  await pickObject(opened.root);
  for (const action of ['park_arms', 'pick_up', 'place']) block(opened.root, action).click();
  return opened;
}

test('a simulated run, with physics or without, starts at once without a validation and asks for none', async () => {
  for (const [action, mode] of [[PlanAction.PERFORM, RunMode.PERFORM], [PlanAction.SIMULATE, RunMode.SIMULATE]]) {
    const { root, api } = await pickAndPlace();
    const button = byAction(root, action)[0];
    assert.equal(button.disabled, false);
    button.click();
    await settled();
    assert.deepEqual(api.runs.map((run) => [run.mode, run.overrideValidation]), [[mode, false]]);
    assert.equal(api.validated.length, 0);
  }
});

test('in simulation Validate is offered, not marked as the step to take first', async () => {
  const { root } = await pickAndPlace(profileRunning({ [RunMode.PERFORM]: ExecutorKind.KINEMATIC, [RunMode.SIMULATE]: ExecutorKind.PHYSICS }));
  assert.equal(headline(root), READY);
  const validate = byAction(root, PlanAction.VALIDATE)[0];
  assert.equal(validate.disabled, false);
  assert.equal(validate.classList.contains('primary'), false);
});

test('the run on the robot stays disabled until the plan passes its validation', async () => {
  const { root, api } = await pickAndPlace();
  assert.equal(robotRun(root).disabled, true);
  byAction(root, PlanAction.VALIDATE)[0].click();
  await settled();
  assert.equal(api.validated.length, 1);
  assert.equal(robotRun(root).disabled, false);
  assert.deepEqual(steps(root).map((card) => card.dataset.validation), [StepVerdict.VALID, StepVerdict.VALID, StepVerdict.VALID]);
  assert.match(headline(root), /^Validated in 2\.5 s\./);
  robotRun(root).click();
  await settled();
  assert.deepEqual([api.runs[0].mode, api.runs[0].overrideValidation], [RunMode.ROBOT, false]);
});

/**
 * @param {Object<string, string>} executors The executor of each run mode.
 * @returns {function(Object): void} Prepares the fake API to serve a profile of Tracy
 *   whose run modes execute so.
 */
const profileRunning = (executors) => ({ api }) => {
  api.catalogAnswer[PlanBuilderCatalogKey.PROFILE] = { [RobotProfileKey.ROBOT]: 'tracy', [RobotProfileKey.LABEL]: 'Tracy', [RobotProfileKey.EXECUTORS]: executors };
};

test('a profile running the robot run mode on the real robot marks it and offers it for a validated plan only', async () => {
  const { root, api } = await pickAndPlace(profileRunning({ [RunMode.ROBOT]: ExecutorKind.REAL }));
  assert.equal(robotRun(root).hidden, false);
  assert.match(robotRun(root).textContent, /real robot/);
  assert.equal(robotRun(root).classList.contains('real-robot'), true);
  assert.equal(robotRun(root).disabled, true);
  byAction(root, PlanAction.VALIDATE)[0].click();
  await settled();
  assert.equal(robotRun(root).disabled, false);
  robotRun(root).click();
  await settled();
  assert.deepEqual([api.runs[0].mode, api.runs[0].overrideValidation], [RunMode.ROBOT, false]);
  assert.match(headline(root), /^Real robot: preparing the run…/);
  assert.match(headline(root), /emergency stop/);
  assert.equal(robotRun(root).disabled, true);
});

test('the run on the real robot stands in a row of its own, apart from validation and the simulated runs', async () => {
  const { root } = await pickAndPlace(profileRunning({ [RunMode.ROBOT]: ExecutorKind.REAL, [RunMode.SIMULATE]: ExecutorKind.SIMULATED }));
  const row = robotRun(root).parentElement;
  assert.equal(row.className, ROBOT_RUN_ROW);
  assert.deepEqual(row.children.filter((child) => child.tagName === 'BUTTON'), [robotRun(root)]);
  for (const action of [PlanAction.VALIDATE, PlanAction.SCAN_SCENE, PlanAction.SIMULATE, PlanAction.PERFORM, PlanAction.STAGE]) assert.notEqual(byAction(root, action)[0].parentElement, row);
});

// %% the real robot

const realRobotPage = () => openPage('', profileRunning({ [RunMode.ROBOT]: ExecutorKind.REAL }), { robot: false });

test('attached to the real robot, its robot cannot be removed and stands where the real robot is', async () => {
  const { root, page } = await realRobotPage();
  assert.equal(page.state.activeRobot()[PlannedRobotKey.MODEL], 'tracy');
  assert.equal(byAction(root, PlanAction.REMOVE_ROBOT).length, 0);
  assert.equal(byAction(root, PlanAction.POSE).length, 0);
  const facts = root.findAll((element) => element.className === 'robot-facts')[0].textContent;
  assert.match(facts, new RegExp(REAL_ROBOT_POSE));
  assert.doesNotMatch(facts, /starts at/);
});

test('attached to the real robot, its robot is fixed in the 3D view and stays where it stands', async () => {
  const { page, scene } = await realRobotPage();
  const robot = page.state.activeRobot();
  const before = robot[PlannedRobotKey.POSE];
  assert.ok(scene().shown.overlay.fixed.has(new Selection(MarkerKind.ROBOT, robot[PlannedRobotKey.IDENTIFIER]).key));
  scene().listeners.onPlace(new Selection(MarkerKind.ROBOT, robot[PlannedRobotKey.IDENTIFIER]), PlanPose.of(1, 1, 0, 0));
  assert.deepEqual(page.state.activeRobot()[PlannedRobotKey.POSE], before);
});

test('attached to the real robot, a robot of another model is still a simulated one', async () => {
  const { root, page } = await realRobotPage();
  const model = byAction(root, PlanAction.ROBOT_MODEL).at(-1);
  model.value = 'stretch';
  model.dispatch(DomEvent.CHANGE);
  byAction(root, PlanAction.ADD_ROBOT)[0].click();
  assert.equal(page.state.activeRobot()[PlannedRobotKey.MODEL], 'stretch');
  assert.equal(byAction(root, PlanAction.REMOVE_ROBOT).length, 1);
  assert.equal(byAction(root, PlanAction.POSE).length, 3);
});

test('in simulation the robot can be removed and its start pose edited', async () => {
  const { root } = await openPage('', profileRunning({ [RunMode.SIMULATE]: ExecutorKind.PHYSICS }), { robot: false });
  assert.equal(byAction(root, PlanAction.REMOVE_ROBOT).length, 1);
  assert.equal(byAction(root, PlanAction.POSE).length, 3);
});

const validationState = (root) => root.findAll((element) => element.className === 'validation-state')[0].title;

test('a plan builder that restarted while idle drops the validation the page showed', async () => {
  const { root, api, timer } = await pickAndPlace(profileRunning({ [RunMode.ROBOT]: ExecutorKind.REAL }));
  byAction(root, PlanAction.VALIDATE)[0].click();
  await settled();
  assert.match(validationState(root), /^Validated\./);
  api.status = { [RunStatusKey.STATE]: RunState.IDLE, [RunStatusKey.VALIDATION_HELD]: false };
  await timer.tick();
  assert.doesNotMatch(validationState(root), /^Validated\./);
  assert.equal(headline(root), VALIDATION_LOST);
  assert.equal(flow(root).dataset.tone, 'warning');
  assert.equal(robotRun(root).disabled, true);
});

test('a plan builder holding the validation keeps it on the page', async () => {
  const { root, api, timer } = await pickAndPlace(profileRunning({ [RunMode.ROBOT]: ExecutorKind.REAL }));
  byAction(root, PlanAction.VALIDATE)[0].click();
  await settled();
  api.status = { [RunStatusKey.STATE]: RunState.IDLE, [RunStatusKey.VALIDATION_HELD]: true };
  await timer.tick();
  assert.match(validationState(root), /^Validated\./);
  assert.equal(robotRun(root).disabled, false);
});

test('a status asked for before the validation was answered does not drop it', async () => {
  const { root, api, timer } = await pickAndPlace(profileRunning({ [RunMode.ROBOT]: ExecutorKind.REAL }));
  let answer = null;
  api.runStatus = () => new Promise((resolve) => {
    answer = () => resolve({ [RunStatusKey.STATE]: RunState.IDLE, [RunStatusKey.VALIDATION_HELD]: false });
  });
  const polled = timer.tick();
  await settled();
  byAction(root, PlanAction.VALIDATE)[0].click();
  await settled();
  answer();
  await polled;
  assert.match(validationState(root), /^Validated\./);
});

test('a run refused as the restarted plan builder holds no validation says so', async () => {
  const { root, api } = await pickAndPlace(profileRunning({ [RunMode.ROBOT]: ExecutorKind.REAL }));
  byAction(root, PlanAction.VALIDATE)[0].click();
  await settled();
  api.status = { [RunStatusKey.STATE]: RunState.IDLE, [RunStatusKey.VALIDATION_HELD]: false };
  api.run = async () => {
    throw new RequestRefused(409, "A 'robot' run needs the plan to pass its validation first; validate the plan as it stands now.");
  };
  robotRun(root).click();
  await settled();
  await settled();
  assert.equal(headline(root), VALIDATION_LOST);
  assert.doesNotMatch(validationState(root), /^Validated\./);
  assert.equal(robotRun(root).disabled, true);
});

test('a run refused while the plan builder holds a validation shows its refusal', async () => {
  const { root, api } = await pickAndPlace(profileRunning({ [RunMode.ROBOT]: ExecutorKind.REAL }));
  byAction(root, PlanAction.VALIDATE)[0].click();
  await settled();
  api.status = { [RunStatusKey.STATE]: RunState.IDLE, [RunStatusKey.VALIDATION_HELD]: true };
  const refusal = 'Acknowledge the safety stop first.';
  api.run = async () => {
    throw new RequestRefused(409, refusal);
  };
  robotRun(root).click();
  await settled();
  await settled();
  assert.match(headline(root), new RegExp(refusal));
  assert.match(validationState(root), /^Validated\./);
});

test('developer mode does not let a plan run on the real robot without a passed validation', async () => {
  const { root, api } = await pickAndPlace((opened) => {
    profileRunning({ [RunMode.ROBOT]: ExecutorKind.REAL })(opened);
    opened.storage.setItem(DEVELOPER_MODE_KEY, String(true));
  });
  assert.equal(robotRun(root).disabled, true);
  assert.doesNotMatch(root.findAll((element) => element.className === 'validation-state')[0].title, /Developer mode/);
  byAction(root, PlanAction.VALIDATE)[0].click();
  await settled();
  robotRun(root).click();
  await settled();
  assert.deepEqual([api.runs[0].mode, api.runs[0].overrideValidation], [RunMode.ROBOT, false]);
});

test('developer mode runs on the real robot without a passed validation where the deployment allows it, and says so', async () => {
  const { root, api } = await pickAndPlace((opened) => {
    profileRunning({ [RunMode.ROBOT]: ExecutorKind.REAL })(opened);
    opened.api.catalogAnswer[PlanBuilderCatalogKey.UNVALIDATED_REAL_RUNS] = true;
    opened.storage.setItem(DEVELOPER_MODE_KEY, String(true));
  });
  assert.equal(robotRun(root).disabled, false);
  assert.match(root.findAll((element) => element.className === 'validation-state')[0].title, /Developer mode runs it on the real robot anyway, unchecked/);
  robotRun(root).click();
  await settled();
  assert.deepEqual([api.runs[0].mode, api.runs[0].overrideValidation], [RunMode.ROBOT, true]);
});

test('a profile offering no run on the robot hides its button', async () => {
  const { root } = await pickAndPlace(profileRunning({ [RunMode.PERFORM]: ExecutorKind.KINEMATIC }));
  assert.equal(robotRun(root).hidden, true);
});

test('a pick out of reach fails its validation as unreachable and the robot run stays disabled', async () => {
  const { root } = await pickAndPlace(({ api }) => {
    api.validationAnswer = (planned) => planned.map((step, index) => ({
      [StepValidationKey.STEP]: step[PlanStepKey.IDENTIFIER],
      [StepValidationKey.VERDICT]: [StepVerdict.VALID, StepVerdict.FAILED, StepVerdict.UNCHECKED][index],
      ...(index === 1 ? { [StepValidationKey.REASON]: StepFailureReason.UNREACHABLE } : {}),
    }));
  });
  byAction(root, PlanAction.VALIDATE)[0].click();
  await settled();
  const failing = steps(root).filter((card) => card.dataset.validation === StepVerdict.FAILED);
  assert.equal(failing.length, 1);
  assert.equal(failing[0], steps(root)[1]);
  assert.match(validation(root)[1], new RegExp(REASON_TEXTS[StepFailureReason.UNREACHABLE]));
  assert.match(headline(root), /step 2: out of reach/);
  assert.equal(flow(root).dataset.tone, 'error');
  assert.equal(robotRun(root).disabled, true);
});

test('a failed step shows what the validation found and suggests on its card, not only on hover', async () => {
  const detail = 'No arm can pick red_cube at (0.55, 0.30): the right arm is 1.4 mm past its box.\nSuggestion: Choose another arm.';
  const { root } = await pickAndPlace(({ api }) => {
    api.validationAnswer = (planned) => planned.map((step, index) => ({
      [StepValidationKey.STEP]: step[PlanStepKey.IDENTIFIER],
      [StepValidationKey.VERDICT]: [StepVerdict.VALID, StepVerdict.FAILED, StepVerdict.UNCHECKED][index],
      ...(index === 1 ? { [StepValidationKey.REASON]: StepFailureReason.SAFETY_LIMIT, [StepValidationKey.DETAIL]: detail } : {}),
    }));
  });
  byAction(root, PlanAction.VALIDATE)[0].click();
  await settled();
  const details = (card) => card.findAll((element) => element.className === 'step-validation-detail').map((element) => element.textContent);
  assert.deepEqual(steps(root).map(details), [[], [detail], []]);
});

test('a step that did not succeed leads with the reason the validation found, the general words only without one', async () => {
  const reason = 'No arm holds the red cube when this step starts: put a Pick of the red cube before it.';
  const { root } = await pickAndPlace(({ api }) => {
    api.validationAnswer = (planned) => planned.map((step, index) => ({
      [StepValidationKey.STEP]: step[PlanStepKey.IDENTIFIER],
      [StepValidationKey.VERDICT]: index === 2 ? StepVerdict.UNCHECKED : StepVerdict.FAILED,
      [StepValidationKey.REASON]: StepFailureReason.UNSUCCESSFUL,
      ...(index === 1 ? { [StepValidationKey.DETAIL]: `${reason}\nSuggestion: Move the Pick up.` } : {}),
    }));
  });
  byAction(root, PlanAction.VALIDATE)[0].click();
  await settled();
  const details = (card) => card.findAll((element) => element.className === 'step-validation-detail').map((element) => element.textContent);
  assert.equal(validation(root)[1], `Fails: ${reason}`);
  assert.deepEqual(details(steps(root)[1]), ['Suggestion: Move the Pick up.']);
  assert.equal(validation(root)[0], `Fails: ${REASON_TEXTS[StepFailureReason.UNSUCCESSFUL]}.`);
});

test('an assumed step and the arm chosen automatically are shown on their steps', async () => {
  const { root } = await pickAndPlace(({ api }) => {
    api.validationAnswer = (planned) => planned.map((step, index) => ({
      [StepValidationKey.STEP]: step[PlanStepKey.IDENTIFIER],
      [StepValidationKey.VERDICT]: index === 0 ? StepVerdict.ASSUMED : StepVerdict.VALID,
      ...(index === 1 ? { [StepValidationKey.ARM]: 'right' } : {}),
    }));
  });
  byAction(root, PlanAction.VALIDATE)[0].click();
  await settled();
  assert.match(validation(root)[0], /Not seen by the camera/);
  assert.match(validation(root)[1], /Arm: right, chosen automatically/);
  assert.equal(robotRun(root).disabled, false);
  assert.match(headline(root), /1 step not seen by the camera/);
});

test('a step that was not perceived shows what perception saw under its validation, opened', async () => {
  const { root } = await pickAndPlace(({ api }) => {
    api.validationAnswer = (planned) => planned.map((step, index) => ({
      [StepValidationKey.STEP]: step[PlanStepKey.IDENTIFIER],
      [StepValidationKey.VERDICT]: index === 0 ? StepVerdict.FAILED : StepVerdict.UNCHECKED,
      ...(index === 0 ? { [StepValidationKey.REASON]: StepFailureReason.NOT_PERCEIVED, [StepValidationKey.IMAGES]: [drawn] } : {}),
    }));
  });
  byAction(root, PlanAction.VALIDATE)[0].click();
  await settled();
  const [seen, ...others] = steps(root).map((card) => card.findAll((element) => element.className === 'step-images'));
  assert.deepEqual(others, [[], []]);
  const [shown] = seen;
  assert.equal(shown.tagName, 'DETAILS');
  assert.equal(shown.open, true);
  assert.deepEqual(shownImages(shown), [DRAWN_SHOWN]);
});

test('an edit of the plan or its scene invalidates the validation', async () => {
  const { root, page } = await pickAndPlace();
  byAction(root, PlanAction.VALIDATE)[0].click();
  await settled();
  const object = page.state.objects()[0][PlannedObjectKey.IDENTIFIER];
  page.placeObject(object, PlanPose.of(3, 3, 0, 0));
  assert.equal(robotRun(root).disabled, true);
  assert.deepEqual(steps(root).map((card) => card.dataset.validation), [undefined, undefined, undefined]);
  assert.match(root.findAll((element) => element.className === 'validation-state')[0].title, /Plan changed since its validation/);
  assert.match(headline(root), /^Plan changed since its validation\./);
  assert.equal(flow(root).dataset.tone, 'warning');
});

test('an edit after a failed validation no longer shows the failure in the status', async () => {
  const { root, page } = await pickAndPlace(({ api }) => {
    api.validationAnswer = (planned) => planned.map((step, index) => ({
      [StepValidationKey.STEP]: step[PlanStepKey.IDENTIFIER],
      [StepValidationKey.VERDICT]: index === 1 ? StepVerdict.FAILED : StepVerdict.VALID,
      ...(index === 1 ? { [StepValidationKey.REASON]: StepFailureReason.UNREACHABLE } : {}),
    }));
  });
  byAction(root, PlanAction.VALIDATE)[0].click();
  await settled();
  page.placeObject(page.state.objects()[0][PlannedObjectKey.IDENTIFIER], PlanPose.of(3, 3, 0, 0));
  assert.match(headline(root), /^Plan changed since its validation\./);
});

test('a live object moved away from its pose in the plan invalidates the validation for good', async () => {
  const { root, page, live, timer } = await openPage();
  await addMilk(root);
  for (const action of ['park_arms', 'pick_up', 'place']) block(root, action).click();
  const planned = page.state.objects()[0][PlannedObjectKey.POSE];
  const standing = structuredClone(live.world);
  standing.captured.objects['key-milk'] = structuredClone(planned);
  live.world = standing;
  byAction(root, PlanAction.VALIDATE)[0].click();
  await settled();
  byAction(root, PlanAction.STAGE)[0].click();
  await settled();
  await timer.tick();
  const validatedWhileLive = robotRun(root).disabled === false;
  const moved = structuredClone(standing);
  moved.captured.objects['key-milk'] = [planned[0] + 2 * SCENE_TOLERANCE, ...planned.slice(1)];
  live.world = moved;
  await timer.tickEvery(PollInterval.STATE);
  live.world = standing;
  await timer.tick();
  assert.equal(validatedWhileLive, true);
  assert.equal(robotRun(root).disabled, true);
  assert.deepEqual(steps(root).map((card) => card.dataset.validation), [undefined, undefined, undefined]);
  assert.match(root.findAll((element) => element.className === 'validation-state')[0].title, /Scene changed since its validation/);
});

/**
 * Open a page with the milk, three steps and a validation failing the pick as unreachable.
 * @returns {Promise<Object>} The opened page, validated.
 */
async function failedValidation() {
  const opened = await openPage('', ({ api }) => {
    api.validationAnswer = (planned) => planned.map((step, index) => ({
      [StepValidationKey.STEP]: step[PlanStepKey.IDENTIFIER],
      [StepValidationKey.VERDICT]: [StepVerdict.VALID, StepVerdict.FAILED, StepVerdict.UNCHECKED][index],
      ...(index === 1 ? { [StepValidationKey.REASON]: StepFailureReason.UNREACHABLE } : {}),
    }));
  });
  await addMilk(opened.root);
  for (const action of ['park_arms', 'pick_up', 'place']) block(opened.root, action).click();
  byAction(opened.root, PlanAction.VALIDATE)[0].click();
  await settled();
  return opened;
}

test('the scene twin staged in simulation is not the plan\'s scene, so its objects never invalidate a validation', async () => {
  const { root, page, api, live, timer } = await openPage();
  await addMilk(root);
  for (const action of ['park_arms', 'pick_up', 'place']) block(root, action).click();
  byAction(root, PlanAction.VALIDATE)[0].click();
  await settled();
  const planned = page.state.objects()[0][PlannedObjectKey.POSE];
  const twin = structuredClone(live.world);
  twin.captured.objects['key-milk'] = [planned[0] + 2 * SCENE_TOLERANCE, ...planned.slice(1)];
  live.world = twin;
  api.status = { [RunStatusKey.STATE]: RunState.RUNNING, [RunStatusKey.MODE]: RunMode.STAGE, [RunStatusKey.SIMULATED_TWIN]: true };
  await timer.tick();
  await timer.tickEvery(PollInterval.STATE);
  assert.equal(robotRun(root).disabled, false);
  assert.equal(validationState(root), 'Validated.');
});

test('a failed validation keeps saying why it failed once the live scene changes', async () => {
  const { root, page, api, live, timer } = await failedValidation();
  const reason = headline(root);
  assert.match(reason, new RegExp(REASON_TEXTS[StepFailureReason.UNREACHABLE]));
  const planned = page.state.objects()[0][PlannedObjectKey.POSE];
  const moved = structuredClone(live.world);
  moved.captured.objects['key-milk'] = [planned[0] + 2 * SCENE_TOLERANCE, ...planned.slice(1)];
  live.world = moved;
  api.status = { [RunStatusKey.STATE]: RunState.RUNNING, [RunStatusKey.MODE]: RunMode.STAGE, [RunStatusKey.SIMULATED_TWIN]: false };
  await timer.tick();
  await timer.tickEvery(PollInterval.STATE);
  assert.equal(headline(root), reason);
  assert.match(validationState(root), /^Validation failed/);
});

test('a simulation of a plan that failed its validation says so while it runs and when it ends', async () => {
  const opened = await failedValidation();
  byAction(opened.root, PlanAction.PERFORM)[0].click();
  await settled();
  await opened.timer.tick();
  assert.match(headline(opened.root), /failed its validation/);
  await endRun(opened, RunState.FINISHED);
  assert.match(headline(opened.root), /finished, but the plan failed its validation/);
  assert.match(headline(opened.root), new RegExp(REASON_TEXTS[StepFailureReason.UNREACHABLE]));
});

test('developer mode runs on the robot without a passed validation', async () => {
  const { root, api } = await openPage('', ({ api: fake }) => {
    fake.catalogAnswer[PlanBuilderCatalogKey.PROFILE] = SKILLED_PROFILE;
  }, { robot: false });
  byAction(root, PlanAction.ADD_SKILL)[0].click();
  assert.equal(robotRun(root).disabled, true);
  const developer = byAction(root, PlanAction.DEVELOPER_MODE)[0];
  developer.checked = true;
  developer.dispatch(DomEvent.CHANGE);
  assert.equal(robotRun(root).disabled, false);
  robotRun(root).click();
  await settled();
  assert.deepEqual([api.runs[0].mode, api.runs[0].overrideValidation], [RunMode.ROBOT, true]);
});

test('the physics run is an optional dry-run, not gated by the validation', async () => {
  const { root } = await pickAndPlace();
  const dryRun = byAction(root, PlanAction.SIMULATE)[0];
  assert.equal(dryRun.textContent, RUN_LABELS[RunMode.SIMULATE]);
  assert.equal(dryRun.disabled, false);
});

test('each simulated run button says whether it simulates physics', async () => {
  const { root } = await pickAndPlace();
  const perform = byAction(root, PlanAction.PERFORM)[0];
  const simulate = byAction(root, PlanAction.SIMULATE)[0];
  assert.deepEqual([perform.textContent, simulate.textContent], ['Simulate (no physics)', 'Simulate with physics']);
  assert.equal(perform.title, EXECUTOR_TITLES[ExecutorKind.KINEMATIC]);
  assert.equal(simulate.title, EXECUTOR_TITLES[ExecutorKind.PHYSICS]);
  for (const kind of [ExecutorKind.KINEMATIC, ExecutorKind.PHYSICS, ExecutorKind.PERCEIVED_PHYSICS]) assert.match(EXECUTOR_TITLES[kind], /physics/i);
  assert.match(EXECUTOR_TITLES[ExecutorKind.KINEMATIC], /No physics/);
  assert.match(EXECUTOR_TITLES[ExecutorKind.PHYSICS], /MuJoCo physics/);
});

test('a simulated run button follows the executor the robot profile names for its run', async () => {
  const { root } = await pickAndPlace(profileRunning({ [RunMode.SIMULATE]: ExecutorKind.PERCEIVED_PHYSICS, [RunMode.ROBOT]: ExecutorKind.REAL }));
  assert.equal(byAction(root, PlanAction.SIMULATE)[0].title, EXECUTOR_TITLES[ExecutorKind.PERCEIVED_PHYSICS]);
  assert.match(EXECUTOR_TITLES[ExecutorKind.PERCEIVED_PHYSICS], /camera/);
});

test('a profile whose simulation runs without physics offers no run that says it has physics', async () => {
  const { root } = await pickAndPlace(profileRunning({ [RunMode.SIMULATE]: ExecutorKind.KINEMATIC }));
  assert.equal(byAction(root, PlanAction.SIMULATE)[0].hidden, true);
  assert.equal(byAction(root, PlanAction.PERFORM)[0].hidden, false);
});

// %% safety stops

/**
 * Open a page, dry-run a plan in physics and have a safety limit stop it.
 */
async function safetyStopped() {
  const opened = await openPage();
  const { root, api, timer } = opened;
  await pickObject(root);
  block(root, 'park_arms').click();
  byAction(root, PlanAction.SIMULATE)[0].click();
  await settled();
  api.status = {
    [RunStatusKey.STATE]: RunState.SAFETY_STOPPED,
    [RunStatusKey.MODE]: RunMode.SIMULATE,
    [RunStatusKey.SAFETY_STOP]: { [SafetyStopKey.CONSTRAINT]: 'Left arm workspace', [SafetyStopKey.ACKNOWLEDGED]: false },
  };
  await timer.tick();
  return opened;
}

const banner = (root) => root.findAll((element) => element.className === 'safety-banner')[0];
const runButtons = (root) => [PlanAction.STAGE, PlanAction.PERFORM, PlanAction.SIMULATE, PlanAction.VALIDATE, PlanAction.RUN_ON_ROBOT].map((action) => byAction(root, action)[0]);

test('a safety stop shows its banner and blocks every run until it is acknowledged', async () => {
  const { root, api } = await safetyStopped();
  assert.equal(banner(root).hidden, false);
  const shown = root.findAll((element) => element.className === 'safety-message')[0].textContent;
  assert.equal(shown, new SafetyStopBanner().message(api.status));
  assert.ok(runButtons(root).every((button) => button.disabled));
  assert.equal(byAction(root, PlanAction.ACKNOWLEDGE_STOP)[0].hidden, false);
  assert.equal(byAction(root, PlanAction.RESTART_PLAN)[0].hidden, true);
  assert.equal(api.runs.length, 1);
});

test('an acknowledged safety stop restarts the plan from its beginning', async () => {
  const { root, api } = await safetyStopped();
  byAction(root, PlanAction.ACKNOWLEDGE_STOP)[0].click();
  await settled();
  assert.equal(api.acknowledged, 1);
  assert.equal(byAction(root, PlanAction.RESTART_PLAN)[0].hidden, false);
  assert.equal(byAction(root, PlanAction.SIMULATE)[0].disabled, false);
  byAction(root, PlanAction.RESTART_PLAN)[0].click();
  await settled();
  assert.deepEqual(api.runs.map((run) => run.mode), [RunMode.SIMULATE, RunMode.SIMULATE]);
  assert.deepEqual(api.runs[1].plan, api.runs[0].plan);
  assert.equal(banner(root).hidden, true);
});

test('an acknowledged safety stop can be aborted without running again', async () => {
  const { root, api } = await safetyStopped();
  byAction(root, PlanAction.ACKNOWLEDGE_STOP)[0].click();
  await settled();
  byAction(root, PlanAction.ABORT_PLAN)[0].click();
  await settled();
  assert.equal(banner(root).hidden, true);
  assert.equal(api.runs.length, 1);
  assert.equal(byAction(root, PlanAction.SIMULATE)[0].disabled, false);
});

// %% run view

const runView = (root) => root.findAll((element) => element.className === 'run-view')[0];

test('a performing run shows the run view in place of the steps until the person edits again', async () => {
  const { root, api } = await safetyStopped();
  const [step] = api.runs[0].plan[PlanKey.ROBOTS][0][PlannedRobotKey.STEPS];
  const identifier = step[PlanStepKey.IDENTIFIER];
  api.status = {
    ...api.status,
    [RunStatusKey.EVENTS]: [
      { [RunEventKey.KIND]: RunEventKind.STEP, [RunEventKey.STEP]: identifier, [RunEventKey.STATE]: StepState.PENDING },
      { [RunEventKey.KIND]: RunEventKind.STEP, [RunEventKey.STEP]: identifier, [RunEventKey.STATE]: StepState.FAILED, [RunEventKey.ATTEMPT]: 1, [RunEventKey.ATTEMPTS]: 3, [RunEventKey.REASON]: 'Left arm workspace' },
      { [RunEventKey.KIND]: RunEventKind.SAFETY_STOP, [RunEventKey.STEP]: identifier, [RunEventKey.CONSTRAINT]: 'Left arm workspace' },
    ],
  };
  byAction(root, PlanAction.ACKNOWLEDGE_STOP)[0].click();
  await settled();
  assert.equal(runView(root).hidden, false);
  assert.equal(banner(root).hidden, false);
  const [shown] = runView(root).findAll((element) => element.className === 'run-step');
  assert.equal(shown.dataset.state, StepState.FAILED);
  assert.match(runView(root).innerText, /Stopped by a safety limit in 1\. /);
  byAction(root, PlanAction.TOGGLE_RUN)[0].click();
  assert.equal(runView(root).hidden, true);
  assert.equal(byAction(root, PlanAction.TOGGLE_RUN)[0].hidden, false);
});

/**
 * Count every write of an element's text from now on.
 * @param {Array<Object>} elements Fake elements.
 * @returns {Array<Object>} The elements whose text was written since, filled as it is.
 */
function textWrites(elements) {
  const written = [];
  for (const element of elements) {
    let text = element.textContent;
    Object.defineProperty(element, 'textContent', {
      get: () => text,
      set: (value) => {
        written.push(element);
        text = value;
      },
    });
  }
  return written;
}

test('polls that change nothing leave the shown text and elements alone, so a selection in them stays', async () => {
  const { root, api, timer } = await safetyStopped();
  const [step] = api.runs[0].plan[PlanKey.ROBOTS][0][PlannedRobotKey.STEPS];
  const identifier = step[PlanStepKey.IDENTIFIER];
  api.status = {
    ...api.status,
    [RunStatusKey.LOG]: 'building the world\nstep 1 failed',
    [RunStatusKey.EVENTS]: [
      { [RunEventKey.KIND]: RunEventKind.STEP, [RunEventKey.STEP]: identifier, [RunEventKey.STATE]: StepState.FAILED, [RunEventKey.ATTEMPT]: 1, [RunEventKey.ATTEMPTS]: 3, [RunEventKey.REASON]: 'Left arm workspace' },
      { [RunEventKey.KIND]: RunEventKind.SAFETY_STOP, [RunEventKey.STEP]: identifier, [RunEventKey.CONSTRAINT]: 'Left arm workspace' },
    ],
  };
  await timer.tick();
  assert.equal(runView(root).hidden, false);
  const shown = root.findAll(() => true);
  const written = textWrites(shown);
  await timer.tick();
  await timer.tick();
  assert.deepEqual(written.map((element) => element.className || element.tagName), []);
  const after = root.findAll(() => true);
  assert.equal(after.length, shown.length);
  assert.ok(after.every((element, index) => element === shown[index]));
});

test('a poll that changes the run log writes the new log', async () => {
  const { root, api, timer } = await openPage();
  byAction(root, PlanAction.SIMULATE)[0].click();
  await settled();
  const log = root.findAll((element) => element.className === 'run-log')[0];
  api.status = { ...api.status, [RunStatusKey.LOG]: 'building the world\nmoving' };
  await timer.tick();
  assert.equal(log.textContent, 'building the world\nmoving');
});

// %% what the 3D view shows

test('the 3D view is labelled with what it shows', () => {
  assert.deepEqual(viewMode({ published: false, mode: null, real: false, mirroring: false }), { mode: ViewMode.PLAN, text: 'Not running' });
  assert.deepEqual(viewMode({ published: false, mode: null, real: true, mirroring: true }), { mode: ViewMode.PLAN, text: 'Not running (real)' });
  assert.deepEqual(viewMode({ published: false, starting: true, mode: RunMode.SIMULATE, real: false, mirroring: false }), { mode: ViewMode.PLAN, text: 'Starting the run…' });
  assert.deepEqual(viewMode({ published: true, mode: RunMode.STAGE, real: false, mirroring: false }), { mode: ViewMode.SIMULATION, text: 'Simulation (live scene)' });
  assert.deepEqual(viewMode({ published: true, mode: RunMode.SIMULATE, real: false, mirroring: false }), { mode: ViewMode.SIMULATION, text: 'Simulation (live)' });
  assert.deepEqual(viewMode({ published: true, mode: RunMode.ROBOT, real: false, mirroring: false }), { mode: ViewMode.SIMULATION, text: 'Simulation (live)' });
  assert.deepEqual(viewMode({ published: true, mode: RunMode.ROBOT, real: true, mirroring: true }), { mode: ViewMode.REAL, text: 'Real robot (live)' });
  assert.deepEqual(viewMode({ published: true, mode: RunMode.SIMULATE, real: true, mirroring: true }), { mode: ViewMode.SIMULATION, text: 'Simulation (live)' });
  assert.deepEqual(viewMode({ published: false, result: true, mode: RunMode.SIMULATE, real: false, mirroring: false }), { mode: ViewMode.RESULT, text: RUN_RESULT_VIEW });
});

const viewLabel = (root) => root.findAll((element) => element.className === 'scene-mode')[0];
const legend = (root) => root.findAll((element) => element.className === 'scene-legend')[0];

test('the 3D view says it shows the plan until a run publishes its world, then that it is simulated', async () => {
  const { root, timer } = await openPage();
  assert.equal(viewLabel(root).textContent, 'Not running');
  assert.equal(viewLabel(root).dataset.mode, ViewMode.PLAN);
  byAction(root, PlanAction.SIMULATE)[0].click();
  await settled();
  await timer.tick();
  assert.equal(viewLabel(root).textContent, 'Simulation (live)');
  assert.equal(viewLabel(root).dataset.mode, ViewMode.SIMULATION);
});

test('the 3D view says a run starts until its world is published', async () => {
  const { root, timer, live } = await openPage();
  const up = live.world;
  live.world = { ...up, info: { ...up.info, running: false } };
  byAction(root, PlanAction.SIMULATE)[0].click();
  await settled();
  await timer.tick();
  assert.equal(viewLabel(root).textContent, 'Starting the run…');
  assert.equal(viewLabel(root).dataset.mode, ViewMode.PLAN);
  live.world = up;
  await timer.tick();
  assert.equal(viewLabel(root).textContent, 'Simulation (live)');
});

test('the 3D view has a folded legend naming every kind of marker it draws', async () => {
  const { root } = await openPage();
  const shown = legend(root);
  assert.equal(shown.tagName, 'DETAILS');
  assert.equal(shown.open ?? false, false);
  const entries = shown.findAll((element) => element.tagName === 'LI');
  assert.equal(entries.length, LEGEND.length);
  assert.deepEqual(entries.map((entry) => entry.innerText), LEGEND.map((entry) => entry.label));
  for (const label of ['Robot', 'Object', 'Target pose', 'reaches', 'cannot reach', 'Zone']) assert.ok(LEGEND.some((entry) => entry.label.includes(label)), label);
});

test('the run view shows each step\'s parameters as the step cards name them', async () => {
  const { root, page } = await pickAndPlace(profileRunning({ [RunMode.ROBOT]: ExecutorKind.REAL }));
  const object = page.state.objects()[0][PlannedObjectKey.IDENTIFIER];
  const pick = page.state.steps()[1][PlanStepKey.IDENTIFIER];
  page.edit(() => page.state.setValue(pick, 'object_designator', object));
  validateButton(root).click();
  await settled();
  robotRun(root).click();
  await settled();
  const shown = runView(root).findAll((element) => element.className === 'run-step-parameters');
  assert.equal(shown.length, 3);
  const [park, picking] = shown.map((element) => element.innerText);
  assert.match(park, /^arm: /);
  assert.ok(picking.startsWith(`object designator: ${object} · arm: `), picking);
});

test('a step\'s parameters name its destination as its card does and leave out unset options and the grasp', async () => {
  const { page } = await pickAndPlace();
  const object = page.state.objects()[0][PlannedObjectKey.IDENTIFIER];
  const place = page.state.steps()[2][PlanStepKey.IDENTIFIER];
  page.state.setValue(place, 'object_designator', object);
  page.state.setValue(place, 'target_location', { [DestinationKey.PLACEMENT]: PlacementMode.POSE, [DestinationKey.POSE]: PlanPose.of(0.5, -0.25, 0.8, Math.PI / 2) });
  page.state.setValue(place, 'arm', null);
  const shown = stepParameters(page.state, page.state.step(place));
  assert.deepEqual(shown.map((parameter) => [parameter.field, parameter.text]), [
    ['object_designator', object],
    ['target_location', 'at x 0.5, y -0.25, z 0.8 m, heading 90°'],
    ['arm', NOT_SET],
  ]);
});

test('a staged live scene keeps the editable steps', async () => {
  const { root } = await openPage();
  byAction(root, PlanAction.STAGE)[0].click();
  await settled();
  assert.equal(runView(root).hidden, true);
});

// %% placing

const ZONED_PROFILE = {
  [RobotProfileKey.ROBOT]: 'tracy',
  [RobotProfileKey.LABEL]: 'Tracy',
  [RobotProfileKey.ZONES]: [
    { [ZoneKey.IDENTIFIER]: 'left_tray', [ZoneKey.LABEL]: 'Left tray', [ZoneKey.AREA]: { minX: 0.6, maxX: 0.8, minY: 0.3, maxY: 0.5 } },
    { [ZoneKey.IDENTIFIER]: 'center', [ZoneKey.LABEL]: 'Center', [ZoneKey.AREA]: { minX: 0.6, maxX: 0.8, minY: -0.1, maxY: 0.1 } },
  ],
};

/**
 * Open a page of Tracy's zoned profile whose plan picks the first of two objects and
 * places it.
 */
async function tracyPlacing() {
  const opened = await openPage('', ({ api }) => {
    api.catalogAnswer[PlanBuilderCatalogKey.PROFILE] = ZONED_PROFILE;
  }, { robot: false });
  await settled();
  await pickObject(opened.root);
  await pickObject(opened.root);
  for (const action of ['pick_up', 'place']) block(opened.root, action).click();
  chooseFirstObject(opened.root, opened.page);
  const place = opened.page.state.steps()[1];
  const choose = (mode) => {
    const select = parameter(opened.root, 'target_location');
    select.value = mode;
    select.dispatch(DomEvent.CHANGE);
  };
  return { ...opened, place: place[PlanStepKey.IDENTIFIER], choose };
}

const target = (page, identifier) => page.state.step(identifier)[PlanStepKey.VALUES].target_location;
const markerInput = (root, axis) => root.findAll((element) => element.dataset.marker === 'true')[0].findAll((element) => element.dataset.field === axis)[0];

test('the reach of the edited robot is asked once and the profile zones lie on its table', async () => {
  const { api, page, scene } = await tracyPlacing();
  assert.equal(page.state.activeRobot()[PlannedRobotKey.MODEL], 'tracy');
  assert.deepEqual(api.reached, ['tracy']);
  assert.deepEqual(scene().shown.overlay.zones.map((zone) => zone.identifier), ['left_tray', 'center']);
});

test('a place step goes into a zone or on top of another object', async () => {
  const { root, page, place, choose } = await tracyPlacing();
  const modes = parameter(root, 'target_location').children.map((option) => option.value);
  assert.ok([PlacementMode.ZONE, PlacementMode.ON_TOP_OF, PlacementMode.MARKER].every((mode) => modes.includes(mode)));
  choose(PlacementMode.ZONE);
  assert.equal(target(page, place)[DestinationKey.PLACEMENT], PlacementMode.ZONE);
  assert.equal(target(page, place)[DestinationKey.ZONE], 'left_tray');
  const zone = parameter(root, DestinationKey.ZONE);
  zone.value = 'center';
  zone.dispatch(DomEvent.CHANGE);
  assert.equal(target(page, place)[DestinationKey.ZONE], 'center');
  choose(PlacementMode.ON_TOP_OF);
  const [placed, other] = page.state.objects().map((item) => item[PlannedObjectKey.IDENTIFIER]);
  assert.equal(page.state.stepObject(page.state.step(place)), placed);
  assert.equal(target(page, place)[DestinationKey.OBJECT], other);
  assert.deepEqual(parameter(root, DestinationKey.OBJECT).children.map((option) => option.value), [other]);
  assert.deepEqual(page.state.problems(page.state.step(place)), []);
});

test('a place step goes into a container object the plan holds, offered once it holds one', async () => {
  const tote = { [ObjectModelKey.IDENTIFIER]: 'library/objects/tote/model.urdf', [ObjectModelKey.NAME]: 'Tote', [ObjectModelKey.CONTAINER]: true };
  const opened = await openPage('', ({ api }) => {
    api.catalogAnswer[PlanBuilderCatalogKey.PROFILE] = ZONED_PROFILE;
    api.catalogAnswer[PlanBuilderCatalogKey.OBJECTS] = [...api.catalogAnswer[PlanBuilderCatalogKey.OBJECTS], tote];
  }, { robot: false });
  await settled();
  await pickObject(opened.root);
  for (const action of ['pick_up', 'place']) block(opened.root, action).click();
  chooseFirstObject(opened.root, opened.page);
  const place = opened.page.state.steps()[1][PlanStepKey.IDENTIFIER];
  const modes = () => parameter(opened.root, 'target_location').children.map((option) => option.value);
  assert.ok(!modes().includes(PlacementMode.INTO));
  await pickObject(opened.root, tote[ObjectModelKey.IDENTIFIER]);
  assert.ok(modes().includes(PlacementMode.INTO));
  const select = parameter(opened.root, 'target_location');
  select.value = PlacementMode.INTO;
  select.dispatch(DomEvent.CHANGE);
  const [, container] = opened.page.state.objects().map((item) => item[PlannedObjectKey.IDENTIFIER]);
  assert.equal(target(opened.page, place)[DestinationKey.PLACEMENT], PlacementMode.INTO);
  assert.equal(target(opened.page, place)[DestinationKey.OBJECT], container);
  assert.deepEqual(parameter(opened.root, DestinationKey.OBJECT).children.map((option) => option.value), [container]);
  assert.deepEqual(opened.page.state.problems(opened.page.state.step(place)), []);
});

test('dragging the marker updates its numeric fields and editing them moves the marker', async () => {
  const { root, page, place, choose, scene } = await tracyPlacing();
  choose(PlacementMode.MARKER);
  const selection = new Selection(MarkerKind.TARGET, place, 'target_location');
  const dragged = [0.7, -0.2, 1.3, 0, 0, Math.sin(0.5), Math.cos(0.5)];
  const moving = scene().listeners.onMove(selection, dragged);
  assert.deepEqual(PlanPose.position(moving.pose), [0.7, -0.2, 0.88]);
  assert.equal(moving.reachable, true);
  scene().listeners.onPlace(selection, dragged);
  assert.equal(markerInput(root, 'x').value, '0.7');
  assert.equal(markerInput(root, 'y').value, '-0.2');
  assert.equal(markerInput(root, 'yaw°').value, String(PlanPose.degrees(1)));
  const x = markerInput(root, 'x');
  x.value = '0.5';
  x.dispatch(DomEvent.CHANGE);
  const shown = scene().shown.document[PlanKey.ROBOTS][0][PlannedRobotKey.STEPS][1][PlanStepKey.VALUES].target_location;
  assert.equal(shown[DestinationKey.PLACEMENT], PlacementMode.MARKER);
  assert.deepEqual(PlanPose.position(shown[DestinationKey.POSE]), [0.5, -0.2, 0.88]);
  assert.ok(Math.abs(PlanPose.yaw(shown[DestinationKey.POSE]) - 1) < 1e-9);
});

test('a marker dragged out of reach turns red and stays red where it is put down', async () => {
  const { page, place, choose, scene } = await tracyPlacing();
  choose(PlacementMode.MARKER);
  const selection = new Selection(MarkerKind.TARGET, place, 'target_location');
  assert.equal(scene().shown.overlay.reachable.get(selection.key), true);
  const beyond = PlanPose.of(1.5, 0.1, 0.9, 0);
  const moving = scene().listeners.onMove(selection, beyond);
  assert.equal(moving.reachable, false);
  assert.deepEqual(PlanPose.position(moving.pose), [1.5, 0.1, 0]);
  scene().listeners.onPlace(selection, beyond);
  assert.deepEqual(PlanPose.position(target(page, place)[DestinationKey.POSE]), [1.5, 0.1, 0]);
  assert.equal(scene().shown.overlay.reachable.get(selection.key), false);
});

test('a detect step looks in a zone or around a marker', async () => {
  const { root, page } = await openPage('', ({ api }) => {
    api.catalogAnswer[PlanBuilderCatalogKey.PROFILE] = ZONED_PROFILE;
  }, { robot: false });
  await settled();
  await pickObject(root);
  block(root, 'detect').click();
  const detect = page.state.steps()[0][PlanStepKey.IDENTIFIER];
  const region = parameter(root, 'region');
  region.value = RegionKind.ZONE;
  region.dispatch(DomEvent.CHANGE);
  assert.deepEqual(page.state.step(detect)[PlanStepKey.VALUES].region, { [DetectionRegionKey.KIND]: RegionKind.ZONE, [DetectionRegionKey.ZONE]: 'left_tray' });
  const kind = parameter(root, 'region');
  kind.value = RegionKind.MARKER;
  kind.dispatch(DomEvent.CHANGE);
  const marker = page.state.step(detect)[PlanStepKey.VALUES].region;
  assert.equal(marker[DetectionRegionKey.KIND], RegionKind.MARKER);
  assert.equal(PlanPose.position(marker[DetectionRegionKey.POSE])[2], 0.88);
  assert.deepEqual(page.state.targets(page.state.step(detect)).map((found) => found.marker), [true]);
});

// %% waiting and failing

/**
 * @returns {{promise: Promise<*>, resolve: function(*): void, reject: function(*): void}}
 *   An answer the test gives when it chooses.
 */
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolving, rejecting) => {
    resolve = resolving;
    reject = rejecting;
  });
  return { promise, resolve, reject };
}

const validateButton = (root) => byAction(root, PlanAction.VALIDATE)[0];
const scanButton = (root) => byAction(root, PlanAction.SCAN_SCENE)[0];

test('a validation that has not answered yet cannot be started twice, nor a scan or a run beside it', async () => {
  const { root, api } = await pickAndPlace();
  const answer = deferred();
  const validate = api.validate.bind(api);
  api.validate = (plan) => {
    api.validated.push(plan);
    return answer.promise.then(() => validate(plan));
  };
  validateButton(root).click();
  await settled();
  validateButton(root).click();
  await settled();
  assert.equal(api.validated.length, 1);
  assert.equal(validateButton(root).disabled, true);
  assert.equal(scanButton(root).disabled, true);
  assert.equal(robotRun(root).disabled, true);
  answer.resolve();
  await settled();
  await settled();
  assert.equal(validateButton(root).disabled, false);
  assert.equal(scanButton(root).disabled, false);
  assert.equal(robotRun(root).disabled, false);
});

/**
 * Make the fake plan builder's validations wait until they are cancelled, then refuse
 * as the plan builder does.
 * @param {FakeApi} api The fake plan builder.
 */
function validationsWaitingForCancel(api) {
  const cancelled = deferred();
  const cancel = api.cancelValidation.bind(api);
  api.cancelValidation = async () => {
    const answer = await cancel();
    cancelled.reject(new RequestRefused(409, 'The validation was cancelled before it ended; nothing was validated.'));
    return answer;
  };
  api.validate = (plan) => {
    api.validated.push(plan);
    return cancelled.promise;
  };
}

test('a plan changed while it is validated cancels the validation at once and says so', async () => {
  const { root, page, api } = await pickAndPlace();
  validationsWaitingForCancel(api);
  validateButton(root).click();
  await settled();
  const object = page.state.objects()[0][PlannedObjectKey.IDENTIFIER];
  page.placeObject(object, PlanPose.of(3, 3, 0, 0));
  assert.equal(headline(root), 'Cancelling the validation: the plan changed…');
  page.placeObject(object, PlanPose.of(2, 2, 0, 0));
  await settled();
  await settled();
  assert.equal(api.cancelled, 1);
  assert.equal(headline(root), VALIDATION_CANCELLED);
  assert.equal(flow(root).dataset.tone, 'warning');
  assert.equal(validateButton(root).disabled, false);
  assert.equal(robotRun(root).disabled, true);
});

// %% watching the validation

/**
 * @returns {Object} A `ValidationPreview` of the validation with the number, of a step
 *   motion per number given.
 */
const validationPreview = (validation, running, numbers) => ({
  [ValidationPreviewKey.VALIDATION]: validation,
  [ValidationPreviewKey.RUNNING]: running,
  [ValidationPreviewKey.STEPS]: numbers.map((number) => ({ [StepMotionKey.STEP]: `step_${number}`, [StepMotionKey.NUMBER]: number, [StepMotionKey.ROBOT]: 'robot_1', [StepMotionKey.FRAMES]: [] })),
});

const motionSteps = (scene) => scene.motions.map((motion) => motion[StepMotionKey.NUMBER]);
const trailToggle = (root) => byAction(root, PlanAction.SHOW_CHECKED_PATH)[0];

/**
 * Validate the plan while the test hands out the validation's motion.
 * @returns {Promise<Object>} The opened page, with `answer` resolving the validation.
 */
async function validatingWithPreview(prepare = () => {}) {
  const opened = await pickAndPlace(prepare);
  const { api, root } = opened;
  api.preview = validationPreview(3, false, [1, 2]);
  const answer = deferred();
  const validate = api.validate.bind(api);
  api.validate = (plan) => answer.promise.then(() => validate(plan));
  validateButton(root).click();
  await settled();
  return { ...opened, answer };
}

test('while it validates, the 3D view plays each step of the page\'s own validation as it comes, not one before', async () => {
  const { api, scene, timer, answer } = await validatingWithPreview();
  assert.deepEqual(scene().motions, []);

  api.preview = validationPreview(4, true, [1]);
  await timer.tickEvery(PREVIEW_POLL_INTERVAL);
  assert.deepEqual(motionSteps(scene()), [1]);
  await timer.tickEvery(PREVIEW_POLL_INTERVAL);
  assert.deepEqual(motionSteps(scene()), [1]);
  assert.equal(scene().previewEnded, false);

  api.preview = validationPreview(4, false, [1, 2, 3]);
  answer.resolve();
  await settled();
  await settled();
  assert.deepEqual(motionSteps(scene()), [1, 2, 3]);
  assert.equal(scene().previewEnded, true);
  assert.ok(![...timer.intervals.values()].includes(PREVIEW_POLL_INTERVAL));
});

test('the validation\'s motion comes by the update stream while it is open, without asking', async () => {
  const opened = await openStreamedPage();
  const { api, root, stream, scene } = opened;
  await pickObject(root);
  for (const action of ['park_arms', 'pick_up', 'place']) block(root, action).click();
  stream().send(BuilderTopic.VALIDATION_PREVIEW, validationPreview(7, false, [1]));
  await settled();
  const answer = deferred();
  const validate = api.validate.bind(api);
  api.validate = (plan) => answer.promise.then(() => validate(plan));
  validateButton(root).click();
  await settled();

  stream().send(BuilderTopic.VALIDATION_PREVIEW, validationPreview(8, true, [1, 2]));
  await settled();
  assert.deepEqual(motionSteps(scene()), [1, 2]);
  assert.equal(api.previewsAsked, undefined);
  api.preview = validationPreview(8, false, [1, 2]);
  answer.resolve();
  await settled();
  await settled();
  assert.equal(scene().previewEnded, true);
});

test('the checked path can be hidden and shown once the validation left one', async () => {
  const { root, api, timer, scene, answer } = await validatingWithPreview();
  assert.equal(trailToggle(root).parentElement.hidden, true);
  api.preview = validationPreview(4, false, [1]);
  await timer.tickEvery(PREVIEW_POLL_INTERVAL);
  answer.resolve();
  await settled();
  await settled();

  const toggle = trailToggle(root);
  assert.equal(toggle.parentElement.hidden, false);
  assert.ok(toggle.parentElement.findAll((element) => element.textContent === SHOW_CHECKED_PATH).length > 0);
  assert.equal(toggle.checked, true);
  toggle.checked = false;
  toggle.dispatch(DomEvent.CHANGE);
  assert.equal(scene().trailShown, false);
  toggle.checked = true;
  toggle.dispatch(DomEvent.CHANGE);
  assert.equal(scene().trailShown, true);
});

test('editing the plan after its validation removes the checked path and its toggle', async () => {
  const { root, page, api, timer, scene, answer } = await validatingWithPreview();
  api.preview = validationPreview(4, false, [1]);
  await timer.tickEvery(PREVIEW_POLL_INTERVAL);
  answer.resolve();
  await settled();
  await settled();
  assert.equal(scene().trailCleared, false);

  block(root, 'park_arms').click();
  await settled();

  assert.equal(scene().trailCleared, true);
  assert.equal(trailToggle(root).parentElement.hidden, true);
  api.preview = validationPreview(4, false, [1, 2]);
  page.render();
  assert.deepEqual(motionSteps(scene()), [1]);
});

test('a render that leaves the plan as it is validated does not cancel the validation', async () => {
  const { root, page, api } = await pickAndPlace();
  const answer = deferred();
  const validate = api.validate.bind(api);
  api.validate = (plan) => answer.promise.then(() => validate(plan));
  validateButton(root).click();
  await settled();
  page.render();
  answer.resolve();
  await settled();
  await settled();
  assert.equal(api.cancelled, undefined);
  assert.equal(robotRun(root).disabled, false);
});

test('while a plan runs only Stop is offered, so nothing replaces the run or validates beside it', async () => {
  const { root, api, timer } = await pickAndPlace(profileRunning({ [RunMode.ROBOT]: ExecutorKind.REAL }));
  validateButton(root).click();
  await settled();
  robotRun(root).click();
  await settled();
  await timer.tick();
  assert.deepEqual(runButtons(root).map((button) => button.disabled), [true, true, true, true, true]);
  assert.equal(scanButton(root).disabled, true);
  assert.equal(byAction(root, PlanAction.STOP)[0].disabled, false);
  api.status = { ...api.status, [RunStatusKey.STATE]: RunState.FINISHED };
  await timer.tick();
  assert.equal(validateButton(root).disabled, false);
  assert.equal(scanButton(root).disabled, false);
});

test('a run on the real robot its check refused before anything moved keeps the validation and says what to do', async () => {
  const { root, api, timer } = await pickAndPlace(profileRunning({ [RunMode.ROBOT]: ExecutorKind.REAL }));
  validateButton(root).click();
  await settled();
  robotRun(root).click();
  await settled();
  assert.equal(robotRun(root).disabled, true);
  const reason = 'The real robot is not ready: the arm watchdog is not running. No motion was started. Run ./aicor start in the platform\'s folder to start it again, then run the plan again.';
  api.status = { ...api.status, [RunStatusKey.STATE]: RunState.REFUSED, [RunStatusKey.RETURN_CODE]: 0, [RunStatusKey.LOG]: `[run] ${reason}`, [RunStatusKey.EVENTS]: [{ kind: RunEventKind.REFUSED, reason }] };
  await timer.tick();
  assert.equal(headline(root), reason);
  assert.equal(robotRun(root).disabled, false);
  robotRun(root).click();
  await settled();
  assert.deepEqual(api.runs.map((run) => run.overrideValidation), [false, false]);
});

/**
 * @param {Object} root The page's root.
 * @returns {Array<Object>} Every control of the robots section that changes the robots.
 */
const robotControls = (root) => {
  const [robots] = root.findAll((element) => element.className === 'robots');
  return [PlanAction.ADD_ROBOT, PlanAction.REMOVE_ROBOT, PlanAction.SELECT_ROBOT, PlanAction.ROBOT_LABEL, PlanAction.ROBOT_MODEL, PlanAction.POSE].flatMap((action) => byAction(robots, action));
};

test('while a run goes the robot card says its plan runs and the robots cannot be changed', async () => {
  const { root, api, timer } = await pickAndPlace(profileRunning({ [RunMode.ROBOT]: ExecutorKind.REAL }));
  const tag = () => root.findAll((element) => element.className === 'robot-editing').map((element) => element.textContent);
  assert.deepEqual(tag(), [RobotTag.EDITING]);
  validateButton(root).click();
  await settled();
  robotRun(root).click();
  await settled();
  assert.deepEqual(tag(), [RobotTag.RUNNING]);
  assert.ok(robotControls(root).length > 0);
  assert.deepEqual(robotControls(root).filter((control) => !control.disabled).map((control) => control.dataset.action), []);
  api.status = { ...api.status, [RunStatusKey.STATE]: RunState.FINISHED, [RunStatusKey.RETURN_CODE]: 0 };
  await timer.tick();
  assert.deepEqual(tag(), [RobotTag.EDITING]);
  assert.deepEqual(robotControls(root).filter((control) => control.disabled).map((control) => control.dataset.action), []);
});

test('while a run goes a robot is neither chosen nor moved in the 3D view', async () => {
  const { root, page, scene } = await pickAndPlace(profileRunning({ [RunMode.ROBOT]: ExecutorKind.REAL }));
  byAction(root, PlanAction.ADD_ROBOT)[0].click();
  const [first, second] = page.state.robots().map((robot) => robot[PlannedRobotKey.IDENTIFIER]);
  robotEntries(root).find((entry) => entry.dataset.robot === first).click();
  validateButton(root).click();
  await settled();
  robotRun(root).click();
  await settled();
  const before = JSON.stringify(page.state.document);
  scene().listeners.onPick(new Selection(MarkerKind.ROBOT, second));
  scene().listeners.onPlace(new Selection(MarkerKind.ROBOT, first), [2, 2, 0, 0, 0, 0, 1]);
  assert.equal(page.state.activeRobot()[PlannedRobotKey.IDENTIFIER], first);
  assert.equal(JSON.stringify(page.state.document), before);
});

test('while the run\'s record is saved the page says so, offers only Stop and shows a failed save', async () => {
  const { root, api, timer } = await pickAndPlace(profileRunning({ [RunMode.ROBOT]: ExecutorKind.REAL }));
  validateButton(root).click();
  await settled();
  robotRun(root).click();
  await settled();
  api.status = { ...api.status, [RunStatusKey.STATE]: RunState.SAVING };
  await timer.tick();
  const runState = root.findAll((element) => element.className === 'run-state')[0];
  assert.match(runState.textContent, /saving its record/i);
  assert.match(runState.textContent, /saving its record/);
  assert.deepEqual(runButtons(root).map((button) => button.disabled), [true, true, true, true, true]);
  assert.equal(scanButton(root).disabled, true);
  assert.equal(byAction(root, PlanAction.STOP)[0].disabled, false);
  api.status = { ...api.status, [RunStatusKey.STATE]: RunState.SAVE_FAILED };
  await timer.tick();
  assert.match(runState.textContent, /saving its record failed/);
  assert.equal(validateButton(root).disabled, false);
});

// %% what the run on the real robot tells

const runtimeCheckLabel = (root) => root.findAll((element) => element.className === 'runtime-check')[0];

/**
 * Validate the pick and place plan and start it on the real robot.
 * @param {function(Object): void} prepare Prepares the fake API and storage further.
 */
async function runningOnTracy(prepare = () => {}) {
  const opened = await pickAndPlace((parts) => {
    profileRunning({ [RunMode.ROBOT]: ExecutorKind.REAL })(parts);
    prepare(parts);
  });
  validateButton(opened.root).click();
  await settled();
  robotRun(opened.root).click();
  await settled();
  return opened;
}

test('a run of a validated plan on the real robot keeps saying the plan was validated for it', async () => {
  const { root, api, timer } = await runningOnTracy();
  await timer.tick();
  assert.equal(validationState(root), VALIDATED_FOR_THIS_RUN);
  api.status = { ...api.status, [RunStatusKey.STATE]: RunState.SAVING };
  await timer.tick();
  assert.equal(validationState(root), VALIDATED_FOR_THIS_RUN);
  api.status = { ...api.status, [RunStatusKey.STATE]: RunState.FINISHED };
  await timer.tick();
  assert.equal(validationState(root), VALIDATION_USED);
});

test('after a run on the real robot the page says the run used the validation, not that the plan was never validated', async () => {
  const { root, api, timer } = await runningOnTracy();
  api.status = { ...api.status, [RunStatusKey.STATE]: RunState.FINISHED };
  await timer.tick();
  assert.equal(validationState(root), VALIDATION_USED);
  assert.equal(robotRun(root).title, VALIDATION_USED);
  block(root, 'park_arms').click();
  assert.equal(validationState(root), 'Not validated.');
});

test('a finished run with a step that went ahead without the camera confirming its object is a notice naming the step', async () => {
  const { root, api, timer, page } = await runningOnTracy();
  const robotSteps = page.state.steps().map((step) => step[PlanStepKey.IDENTIFIER]);
  const done = (identifier) => ({ [RunEventKey.KIND]: RunEventKind.STEP, [RunEventKey.STEP]: identifier, [RunEventKey.STATE]: StepState.DONE });
  api.status = {
    ...api.status,
    [RunStatusKey.STATE]: RunState.FINISHED,
    [RunStatusKey.EVENTS]: [
      done(robotSteps[0]),
      { [RunEventKey.KIND]: RunEventKind.CONTINUED_UNSEEN, [RunEventKey.STEP]: robotSteps[1], [RunEventKey.TARGET]: 'milk_1', [RunEventKey.REASON]: 'RoboKudo did not answer' },
      done(robotSteps[1]),
      done(robotSteps[2]),
    ],
  };
  await timer.tick();
  assert.match(headline(root), /^The run on the real robot finished\. Not confirmed by the camera: 2\. .* \(milk 1\)\.$/);
  assert.equal(flow(root).dataset.tone, 'warning');
  const marked = runView(root).findAll((element) => element.className === 'run-step' && element.dataset.unseen === 'true');
  assert.deepEqual(marked.map((element) => element.dataset.step), [robotSteps[1]]);
});

test('a run the plan builder lost to its restart says it was cut off, not only that it is ready', async () => {
  const { root, api, timer } = await runningOnTracy();
  await timer.tick();
  api.status = { [RunStatusKey.STATE]: RunState.IDLE };
  await timer.tick();
  assert.equal(headline(root), cutOffOutcome({ [RunStatusKey.STATE]: RunState.RUNNING, [RunStatusKey.MODE]: RunMode.ROBOT }, api.status, true).text);
  assert.equal(flow(root).dataset.tone, 'warning');
});

test('a new plan or another template leaves no step count of the run before', async () => {
  const { root, api, timer, page } = await runningOnTracy();
  const robotSteps = page.state.steps().map((step) => step[PlanStepKey.IDENTIFIER]);
  api.status = {
    ...api.status,
    [RunStatusKey.STATE]: RunState.FINISHED,
    [RunStatusKey.EVENTS]: robotSteps.map((identifier) => ({ [RunEventKey.KIND]: RunEventKind.STEP, [RunEventKey.STEP]: identifier, [RunEventKey.STATE]: StepState.DONE })),
  };
  await timer.tick();
  const summary = () => runView(root).findAll((element) => element.className === 'run-summary')[0].textContent;
  assert.equal(summary(), '3 of 3 steps done.');
  byAction(root, PlanAction.NEW)[0].click();
  byAction(root, PlanAction.REPLACE_PLAN)[0].click();
  await timer.tick();
  assert.equal(summary(), '');
});

test('a profile with the lenient runtime check says so beside the run controls in developer mode, and a strict one does not', async () => {
  const { root } = await openPage('', ({ api, storage }) => {
    profileRunning({ [RunMode.ROBOT]: ExecutorKind.REAL })({ api });
    api.catalogAnswer[PlanBuilderCatalogKey.PROFILE][RobotProfileKey.PERCEPTION] = { [PerceptionSettingsKey.RUNTIME_CHECK]: RuntimeCheck.LENIENT };
    storage.setItem(DEVELOPER_MODE_KEY, String(true));
  });
  const label = runtimeCheckLabel(root);
  assert.equal(label.hidden, false);
  assert.equal(label.textContent, LENIENT_CHECK.LABEL);
  assert.equal(label.title, LENIENT_CHECK.TITLE);
  const strict = await openPage('', profileRunning({ [RunMode.ROBOT]: ExecutorKind.REAL }));
  assert.equal(runtimeCheckLabel(strict.root).hidden, true);
});

test('outside developer mode the camera check is not shown, as it says nothing a person acts on', async () => {
  const { root } = await openPage('', ({ api }) => {
    profileRunning({ [RunMode.ROBOT]: ExecutorKind.REAL })({ api });
    api.catalogAnswer[PlanBuilderCatalogKey.PROFILE][RobotProfileKey.PERCEPTION] = { [PerceptionSettingsKey.RUNTIME_CHECK]: RuntimeCheck.LENIENT };
  });
  assert.equal(runtimeCheckLabel(root).hidden, true);
});

test('the camera check is said in plain words: a step goes ahead where the plan expects the object, which a step planned again moves', () => {
  assert.equal(LENIENT_CHECK.LABEL, 'Goes ahead if the camera misses an object');
  assert.match(LENIENT_CHECK.TITLE, /goes ahead where the plan expects it/);
  assert.doesNotMatch(LENIENT_CHECK.TITLE, /validated/);
});

test('live poses are offered for capture only from a simulated live scene, not beside the real robot', async () => {
  const simulated = await openPage();
  assert.equal(byAction(simulated.root, PlanAction.CAPTURE)[0].hidden, false);
  const real = await openPage('', profileRunning({ [RunMode.ROBOT]: ExecutorKind.REAL }));
  assert.equal(byAction(real.root, PlanAction.CAPTURE)[0].hidden, true);
});

test('stopping says so until the run ended, and a stop that fails says why', async () => {
  const { root, api } = await openPage();
  byAction(root, PlanAction.SIMULATE)[0].click();
  await settled();
  const answer = deferred();
  const stop = api.stop.bind(api);
  api.stop = () => answer.promise.then(() => stop());
  const stopButton = byAction(root, PlanAction.STOP)[0];
  stopButton.click();
  await settled();
  assert.match(headline(root), /Stopping/);
  assert.equal(stopButton.disabled, true);
  answer.resolve();
  await settled();
  await settled();
  assert.match(headline(root), /stopped/);

  api.status = { ...api.status, [RunStatusKey.STATE]: RunState.RUNNING };
  api.stop = async () => {
    throw new Error('Failed to fetch');
  };
  byAction(root, PlanAction.SIMULATE)[0].click();
  await settled();
  byAction(root, PlanAction.STOP)[0].click();
  await settled();
  assert.match(headline(root), /could not be stopped.*Failed to fetch/);
  assert.equal(flow(root).dataset.tone, 'error');
  assert.equal(byAction(root, PlanAction.STOP)[0].disabled, false);
});

test('a plan builder that stops answering is shown until it answers again', async () => {
  const { root, api, timer, clock } = await openPage();
  byAction(root, PlanAction.SIMULATE)[0].click();
  await settled();
  const runStatus = api.runStatus.bind(api);
  api.runStatus = async () => {
    throw new TypeError('Failed to fetch');
  };
  await timer.tick();
  const runState = () => headline(root);
  assert.match(runState(), /plan builder does not answer.*Failed to fetch/);
  api.runStatus = runStatus;
  clock.now += POLL_INTERVAL;
  await timer.tick();
  assert.match(runState(), /^Simulation: preparing the run…/);
  assert.doesNotMatch(runState(), /does not answer/);
});

test('a plan builder silent for a while is asked less often, says to start the platform, and is followed closely again once it answers', async () => {
  const { root, api, timer, clock } = await openPage();
  const runStatus = api.runStatus.bind(api);
  const posture = api.posture.bind(api);
  const asked = { runs: 0, postures: 0 };
  api.runStatus = async () => {
    asked.runs += 1;
    throw new TypeError('Failed to fetch');
  };
  api.posture = async () => {
    asked.postures += 1;
    throw new TypeError('Failed to fetch');
  };
  const passSeconds = async (seconds) => {
    for (let second = 0; second < seconds; second += 1) {
      clock.now += POLL_INTERVAL;
      for (let tick = 0; tick < POLL_INTERVAL / PollInterval.STATE; tick += 1) await timer.tickEvery(PollInterval.STATE);
      await timer.tickEvery(POLL_INTERVAL);
      await timer.tickEvery(IDLE_POLL_INTERVAL);
    }
  };
  await passSeconds(5);
  assert.match(headline(root), /^The plan builder does not answer \(Failed to fetch\); retrying\.$/);
  await passSeconds(15);
  assert.match(headline(root), /Is the viewer still running\? Start it again\./);
  assert.ok(asked.runs <= 8, `asked for the run ${asked.runs} times in 20 s`);
  assert.ok(asked.postures <= 10, `asked for the posture ${asked.postures} times in 20 s`);
  api.runStatus = runStatus;
  api.posture = posture;
  await passSeconds(6);
  assert.doesNotMatch(headline(root), /does not answer/);
  const answered = asked.postures;
  let postures = 0;
  api.posture = async () => {
    postures += 1;
    return posture();
  };
  // a robot not mirrored is asked for its posture with the idle poll again
  await timer.tickEvery(IDLE_POLL_INTERVAL);
  assert.equal(postures, 1);
  assert.equal(asked.postures, answered);
});

test('a run on the real robot restarts after its safety stop only once the plan passed a new validation', async () => {
  const { root, api, timer } = await pickAndPlace(profileRunning({ [RunMode.ROBOT]: ExecutorKind.REAL }));
  validateButton(root).click();
  await settled();
  robotRun(root).click();
  await settled();
  api.status = {
    [RunStatusKey.STATE]: RunState.SAFETY_STOPPED,
    [RunStatusKey.MODE]: RunMode.ROBOT,
    [RunStatusKey.SAFETY_STOP]: { [SafetyStopKey.CONSTRAINT]: 'Left arm workspace', [SafetyStopKey.ACKNOWLEDGED]: false },
  };
  await timer.tick();
  byAction(root, PlanAction.ACKNOWLEDGE_STOP)[0].click();
  await settled();
  const restart = () => byAction(root, PlanAction.RESTART_PLAN)[0];
  assert.equal(restart().disabled, true);
  assert.match(root.findAll((element) => element.className === 'safety-message')[0].textContent, /Validate again before restarting/);
  validateButton(root).click();
  await settled();
  await settled();
  assert.equal(restart().disabled, false);
  restart().click();
  await settled();
  assert.deepEqual(api.runs.map((run) => [run.mode, run.overrideValidation]), [[RunMode.ROBOT, false], [RunMode.ROBOT, false]]);
});

test('a validation or scan without an answer says which request got none, a refusal says why', async () => {
  const { root, api } = await pickAndPlace();
  api.validate = async () => {
    throw new TypeError('Failed to fetch');
  };
  validateButton(root).click();
  await settled();
  await settled();
  assert.match(headline(root), /^The validation got no answer \(Failed to fetch\)/);
  api.scan = async () => {
    throw new TypeError('NetworkError when attempting to fetch resource.');
  };
  scanButton(root).click();
  await settled();
  await settled();
  assert.match(headline(root), /^The scan got no answer \(NetworkError/);
  api.validate = async () => {
    throw new RequestRefused(500, 'The plan could not be validated: RoboKudo did not answer within 30 s');
  };
  validateButton(root).click();
  await settled();
  await settled();
  assert.equal(headline(root), 'The plan could not be validated: RoboKudo did not answer within 30 s');
  assert.equal(flow(root).dataset.tone, 'error');
});

// %% status area

test('a scan waiting for its answer shows a spinner on its button and the seconds it waited', async () => {
  const { root, api, timer, clock } = await pickAndPlace();
  const answer = deferred();
  const scan = api.scan.bind(api);
  api.scan = (plan) => answer.promise.then(() => scan(plan));
  clock.now = 1000;
  scanButton(root).click();
  assert.equal(headline(root), 'Scanning the scene…');
  assert.deepEqual([flow(root).dataset.tone, flow(root).dataset.busy], ['progress', 'true']);
  assert.equal(scanButton(root).dataset.busy, 'true');
  assert.equal(validateButton(root).dataset.busy, 'false');
  assert.equal(validateButton(root).title, 'Wait until the current request is answered.');
  clock.now = 13900;
  await timer.tick();
  assert.equal(root.findAll((element) => element.className === 'flow-elapsed')[0].textContent, '12 s');
  answer.resolve();
  await settled();
  await settled();
  assert.deepEqual([flow(root).dataset.tone, flow(root).dataset.busy], ['success', 'false']);
  assert.equal(scanButton(root).dataset.busy, 'false');
  assert.equal(root.findAll((element) => element.className === 'flow-elapsed')[0].textContent, '');
});

test('a real run that fails says why instead of running on, and opens its output', async () => {
  const { root, api, timer } = await pickAndPlace(profileRunning({ [RunMode.ROBOT]: ExecutorKind.REAL }));
  validateButton(root).click();
  await settled();
  robotRun(root).click();
  await settled();
  const output = root.findAll((element) => element.tagName === 'DETAILS' && element.children[0]?.textContent === 'Run output')[0];
  assert.equal(output.open ?? false, false);
  api.status = { ...api.status, [RunStatusKey.STATE]: RunState.FAILED, [RunStatusKey.LOG]: 'building the world\nPreflight: no /joint_states within 15 s\n' };
  await timer.tick();
  assert.equal(headline(root), 'The run on the real robot failed: Preflight: no /joint_states within 15 s');
  assert.equal(flow(root).dataset.tone, 'error');
  assert.equal(output.open, true);
  await timer.tick();
  assert.match(headline(root), /failed: Preflight/);
});

test('an error stays in the status area while later routine notes go to the message line', async () => {
  const { root, api } = await pickAndPlace();
  api.scan = async () => {
    throw new RequestRefused(500, 'The scene could not be scanned: RoboKudo did not answer within 30 s');
  };
  scanButton(root).click();
  await settled();
  await settled();
  byAction(root, PlanAction.SAVE)[0].click();
  await settled();
  await settled();
  assert.match(message(root), /^Saved/);
  assert.equal(headline(root), 'The scene could not be scanned: RoboKudo did not answer within 30 s');
  assert.equal(flow(root).dataset.tone, 'error');
});

test('attached to the real robot, the status area starts ready, marks Validate as the next step and says why the robot run waits', async () => {
  const { root } = await pickAndPlace(profileRunning({ [RunMode.ROBOT]: ExecutorKind.REAL }));
  assert.equal(headline(root), READY_FOR_REAL_ROBOT);
  assert.equal(flow(root).dataset.tone, 'idle');
  assert.equal(validateButton(root).classList.contains('primary'), true);
  assert.equal(robotRun(root).title, 'Not validated.');
  assert.equal(byAction(root, PlanAction.SIMULATE)[0].title, EXECUTOR_TITLES[ExecutorKind.PHYSICS]);
  validateButton(root).click();
  await settled();
  assert.equal(validateButton(root).classList.contains('primary'), false);
  assert.match(robotRun(root).title, /emergency stop/);
});

test('a safety stop fills the status area until acknowledged, then says what comes next', async () => {
  const { root, api, timer } = await pickAndPlace(profileRunning({ [RunMode.ROBOT]: ExecutorKind.REAL }));
  validateButton(root).click();
  await settled();
  robotRun(root).click();
  await settled();
  api.status = {
    [RunStatusKey.STATE]: RunState.SAFETY_STOPPED,
    [RunStatusKey.MODE]: RunMode.ROBOT,
    [RunStatusKey.SAFETY_STOP]: { [SafetyStopKey.CONSTRAINT]: 'Left arm workspace', [SafetyStopKey.ACKNOWLEDGED]: false },
  };
  await timer.tick();
  assert.match(headline(root), /^Safety stop: the robot stands still/);
  assert.equal(flow(root).dataset.tone, 'error');
  assert.equal(robotRun(root).title, 'Acknowledge the safety stop first.');
  byAction(root, PlanAction.ACKNOWLEDGE_STOP)[0].click();
  await settled();
  assert.equal(headline(root), 'Safety stop acknowledged: validate again, then restart or abort.');
  byAction(root, PlanAction.ABORT_PLAN)[0].click();
  assert.equal(headline(root), 'The plan was aborted after its safety stop.');
});

// %% failures and plan changes around a run

const runOutput = (root) => root.findAll((element) => element.tagName === 'DETAILS' && element.children[0]?.textContent === 'Run output')[0];
const runLog = (root) => root.findAll((element) => element.className === 'run-log')[0];

for (const [request, click, method] of [['scan', scanButton, 'scan'], ['validation', validateButton, 'validate']]) {
  test(`a failed ${request} shows its reason in the status area and the process's output under Run output`, async () => {
    const { root, api } = await pickAndPlace();
    const reason = `The ${request} failed: RoboKudo did not answer within 30 s`;
    api[method] = async () => {
      throw new RequestRefused(502, reason, 'A module compiled using NumPy 1.x\nTraceback (most recent call last):\nPerceptionSourceDidNotAnswer');
    };
    click(root).click();
    await settled();
    await settled();
    assert.equal(headline(root), reason);
    assert.equal(runOutput(root).open, true);
    assert.equal(runLog(root).textContent, 'A module compiled using NumPy 1.x\nTraceback (most recent call last):\nPerceptionSourceDidNotAnswer');
  });
}

test('the output of a failed request gives way to the run log once something else starts', async () => {
  const { root, api } = await pickAndPlace();
  const scan = api.scan.bind(api);
  api.scan = async () => {
    throw new RequestRefused(502, 'The scene could not be scanned: no answer', 'Traceback');
  };
  scanButton(root).click();
  await settled();
  await settled();
  api.scan = scan;
  byAction(root, PlanAction.SIMULATE)[0].click();
  await settled();
  assert.equal(runLog(root).textContent, 'building the world');
});

test('a failure message is cut to its length limit', () => {
  const message = failureMessage('The scan', new RequestRefused(502, 'x'.repeat(5 * FAILURE_LENGTH_LIMIT)));
  assert.equal(message.length, FAILURE_LENGTH_LIMIT);
  assert.equal(failureMessage('The scan', new RequestRefused(502, 'short')), 'short');
});

const planButtons = (root) => [PlanAction.NEW, PlanAction.OPEN, PlanAction.SAVE, PlanAction.NEW_FROM_TEMPLATE].map((action) => byAction(root, action)[0]);

/**
 * Open a page of a profile with a template whose plan picks and places an object.
 */
async function withTemplate() {
  const template = { [PlanKey.NAME]: 'Park both arms', [PlanKey.ROBOTS]: [] };
  const opened = await pickAndPlace(({ api }) => {
    api.catalogAnswer[PlanBuilderCatalogKey.TEMPLATES] = [{ [PlanTemplateKey.IDENTIFIER]: 'park', [PlanTemplateKey.PLAN]: template }];
  });
  return opened;
}

test('a plan cannot be changed, opened or saved while a run is in progress, and says why', async () => {
  const { root, api, timer } = await withTemplate();
  assert.ok(planButtons(root).every((button) => !button.disabled));
  byAction(root, PlanAction.SIMULATE)[0].click();
  await settled();
  assert.ok(planButtons(root).every((button) => button.disabled && button.title === 'Wait until the run ends.'));
  api.status = { ...api.status, [RunStatusKey.STATE]: RunState.FINISHED };
  await timer.tick();
  assert.ok(planButtons(root).every((button) => !button.disabled));
});

test('a plan cannot be changed, opened or saved while a validation waits for its answer, and another plan never reads as changed since its validation', async () => {
  const { root, api } = await withTemplate();
  const answer = deferred();
  const validate = api.validate.bind(api);
  api.validate = (plan) => answer.promise.then(() => validate(plan));
  validateButton(root).click();
  await settled();
  assert.ok(planButtons(root).every((button) => button.disabled && button.title === 'Wait until the current request is answered.'));
  answer.resolve();
  await settled();
  await settled();
  assert.ok(planButtons(root).every((button) => !button.disabled));
  const picker = byAction(root, PlanAction.NEW_FROM_TEMPLATE)[0];
  picker.value = 'park';
  picker.dispatch(DomEvent.CHANGE);
  byAction(root, PlanAction.REPLACE_PLAN)[0].click();
  await settled();
  assert.equal(robotRun(root).title, 'Not validated.');
});

/**
 * @param {Object} window The page's fake window.
 * @returns {boolean} Whether leaving the page now asks the person first.
 */
/**
 * Let the page's storage keep no draft, as a full or blocked one does, so leaving the
 * page with unsaved changes asks first; the console's warning is kept out of the output.
 * @param {Object} storage The page's fake storage.
 */
const keepNoDraft = (storage) => {
  const set = storage.setItem.bind(storage);
  storage.setItem = (key, value) => {
    if (key.startsWith(DRAFT_KEY)) throw new Error('The quota has been exceeded.');
    set(key, value);
  };
};

const leavingAsks = (window) => {
  let asked = false;
  window.dispatch(DomEvent.BEFORE_UNLOAD, { preventDefault: () => (asked = true) });
  return asked;
};

test('leaving the page does not ask while its unsaved plan is kept as the draft the page opens with again', async () => {
  const { root, window } = await openPage('', () => {}, { robot: false });
  assert.equal(leavingAsks(window), false);
  byAction(root, PlanAction.ADD_ROBOT)[0].click();
  assert.equal(leavingAsks(window), false);
});

test('leaving the page asks first while the unsaved plan could not be kept as a draft, and says so on the console', async () => {
  const warned = [];
  const warn = console.warn;
  console.warn = (...parts) => warned.push(parts.join(' '));
  const { root, window, storage } = await openPage('', () => {}, { robot: false });
  keepNoDraft(storage);
  byAction(root, PlanAction.ADD_ROBOT)[0].click();
  console.warn = warn;
  assert.equal(leavingAsks(window), true);
  assert.ok(warned.some((line) => /draft could not be kept/.test(line)));
  byAction(root, PlanAction.SAVE)[0].click();
  await settled();
  await settled();
  assert.equal(leavingAsks(window), false);
});

test('a disposed page no longer asks before it is left', async () => {
  const { page, window } = await openPage();
  page.dispose();
  assert.equal(window.listenerCount(DomEvent.BEFORE_UNLOAD), 0);
});

test('a plan cannot be changed, opened or saved again while it is saved', async () => {
  const { root, api } = await withTemplate();
  const answer = deferred();
  const save = api.save.bind(api);
  api.save = (plan, identifier) => answer.promise.then(() => save(plan, identifier));
  byAction(root, PlanAction.SAVE)[0].click();
  assert.ok(planButtons(root).every((button) => button.disabled && button.title === 'Wait until the plan is saved.'));
  answer.resolve();
  await settled();
  await settled();
  assert.ok(planButtons(root).every((button) => !button.disabled));
});

test('a plan from a template, a new or an opened plan shows no progress of the run before', async () => {
  const { root, api, timer } = await withTemplate();
  byAction(root, PlanAction.SIMULATE)[0].click();
  await settled();
  const [first] = api.runs[0].plan[PlanKey.ROBOTS][0][PlannedRobotKey.STEPS];
  api.status = {
    ...api.status,
    [RunStatusKey.STATE]: RunState.FINISHED,
    [RunStatusKey.EVENTS]: [{ [RunEventKey.KIND]: RunEventKind.STEP, [RunEventKey.STEP]: first[PlanStepKey.IDENTIFIER], [RunEventKey.STATE]: StepState.DONE }],
  };
  await timer.tick();
  assert.equal(headline(root), 'The simulated run finished.');
  const picker = byAction(root, PlanAction.NEW_FROM_TEMPLATE)[0];
  picker.value = 'park';
  picker.dispatch(DomEvent.CHANGE);
  byAction(root, PlanAction.REPLACE_PLAN)[0].click();
  await timer.tick();
  assert.equal(headline(root), READY);
  assert.equal(runView(root).hidden, true);
  assert.equal(byAction(root, PlanAction.TOGGLE_RUN)[0].hidden, true);
  assert.equal(runLog(root).textContent, '');
});

// %% a reload

/**
 * @param {Object} opened A page as `openPage` answers it.
 * @param {function(Object): void} prepare Prepares the fake API of the reloaded page.
 * @returns {Promise<Object>} The same page loaded again in the same browser: a page of
 *   its own, sharing the browser's storage.
 */
const reload = (opened, prepare = () => {}) => openPage('', (fresh) => {
  fresh.storage.setItem(DRAFT_KEY, opened.storage.getItem(DRAFT_KEY));
  prepare(fresh);
}, { robot: false });

test('a reload keeps the plan as it was edited', async () => {
  const opened = await pickAndPlace();
  opened.page.edit(() => opened.page.state.setField(PlanKey.NAME, 'sort the cubes'));

  const { root, page } = await reload(opened);

  assert.equal(page.state.field(PlanKey.NAME), 'sort the cubes');
  assert.deepEqual(page.state.document, opened.page.state.document);
  assert.equal(steps(root).length, 3);
});

/**
 * @param {string} robot The robot model the profile configures.
 * @param {string} environment The environment the profile configures.
 * @param {Object|null} browser A page as `openPage` answers it, whose browser storage the
 *   page shares, or null for a browser of its own.
 * @returns {Promise<Object>} A page configured with that profile, as after a restart of
 *   the viewer with another robot profile.
 */
const openConfigured = (robot, environment, browser = null) => openPage('', ({ api, storage }) => {
  api.catalogAnswer[PlanBuilderCatalogKey.PROFILE] = { [RobotProfileKey.ROBOT]: robot, [RobotProfileKey.LABEL]: robot, [RobotProfileKey.ENVIRONMENT]: environment };
  for (const [key, value] of browser?.storage.items ?? []) storage.setItem(key, value);
}, { robot: false });

test('a page configured with another robot profile starts afresh, not with the plan left for the first', async () => {
  const first = await openConfigured('tracy', 'lab');
  first.page.edit(() => first.page.state.setField(PlanKey.NAME, 'sort the cubes'));

  const { page } = await openConfigured('pr2', 'kitchen', first);

  assert.notEqual(page.state.field(PlanKey.NAME), 'sort the cubes');
  assert.deepEqual(page.state.robots().map((robot) => robot[PlannedRobotKey.MODEL]), ['pr2']);
  assert.equal(page.state.field(PlanKey.ENVIRONMENT), 'kitchen');
});

test('a page configured with a profile again shows the plan left for it', async () => {
  const first = await openConfigured('tracy', 'lab');
  first.page.edit(() => first.page.state.setField(PlanKey.NAME, 'sort the cubes'));
  const other = await openConfigured('pr2', 'kitchen', first);

  const { page } = await openConfigured('tracy', 'lab', other);

  assert.equal(page.state.field(PlanKey.NAME), 'sort the cubes');
});

test('a page loaded again during a run names the steps of the run as the plan does', async () => {
  const opened = await pickAndPlace();
  const [, pick] = opened.page.state.steps();
  const running = {
    [RunStatusKey.STATE]: RunState.RUNNING,
    [RunStatusKey.MODE]: RunMode.SIMULATE,
    [RunStatusKey.EVENTS]: [{ [RunEventKey.KIND]: RunEventKind.STEP, [RunEventKey.STEP]: pick[PlanStepKey.IDENTIFIER], [RunEventKey.STATE]: StepState.RUNNING }],
  };

  const { root, timer } = await reload(opened, ({ api }) => { api.status = running; });
  await timer.tick();

  assert.match(headline(root), new RegExp(`running 2\\. ${opened.page.state.stepLabel(pick)} `));
});

// %% the output of a stopped run

test('the output of a run the person stopped ends in one plain line, not a traceback', async () => {
  const { root, api, timer } = await pickAndPlace();
  byAction(root, PlanAction.SIMULATE)[0].click();
  await settled();
  byAction(root, PlanAction.STOP)[0].click();
  await settled();
  api.status = {
    ...api.status,
    [RunStatusKey.LOG]: [
      '[run log] step_1: attempt 1/3 running',
      'Traceback (most recent call last):',
      '  File "/workspace/cramera/packages/bridge/src/cramera_bridge/plans/demo.py", line 406, in perform_plan',
      '    self.step_run.perform(performance, extensions, self.first_attempt)',
      '  File "/workspace/cramera/packages/bridge/src/cramera_bridge/execution.py", line 495, in terminate',
      '    raise RealRunTerminated()',
      'cramera_bridge.exceptions.RealRunTerminated: The run on the real robot was asked to end; the robot was halted.',
      'arms halted: zero velocities commanded, every joint reports standing still',
      '',
    ].join('\n'),
  };
  await timer.tick();

  assert.equal(runLog(root).textContent, [
    '[run log] step_1: attempt 1/3 running',
    'The run on the real robot was asked to end; the robot was halted.',
    'arms halted: zero velocities commanded, every joint reports standing still',
    '',
  ].join('\n'));
});

test('the output of a run that failed keeps its traceback', async () => {
  const { root, api, timer } = await pickAndPlace();
  byAction(root, PlanAction.SIMULATE)[0].click();
  await settled();
  const log = 'Traceback (most recent call last):\n  File "demo.py", line 1, in <module>\nValueError: no plan\n';
  api.status = { ...api.status, [RunStatusKey.STATE]: RunState.FAILED, [RunStatusKey.LOG]: log };
  await timer.tick();

  assert.equal(runLog(root).textContent, log);
});

// %% the live publisher of a run

test('a run on the real robot is asked for its live world only once it reported its steps, when its publisher is up', async () => {
  const { root, api, live, timer, page } = await pickAndPlace(profileRunning({ [RunMode.ROBOT]: ExecutorKind.REAL }));
  let asked = 0;
  const info = live.info.bind(live);
  live.info = () => { asked += 1; return info(); };
  byAction(root, PlanAction.VALIDATE)[0].click();
  await settled();
  robotRun(root).click();
  await settled();
  api.status = { ...api.status, [RunStatusKey.STATE]: RunState.RUNNING, [RunStatusKey.MODE]: RunMode.ROBOT, [RunStatusKey.EVENTS]: [] };
  await timer.tick();
  await timer.tick();
  const askedWhilePreparing = asked;
  const [first] = page.state.steps();
  api.status = { ...api.status, [RunStatusKey.EVENTS]: [{ [RunEventKey.KIND]: RunEventKind.STEP, [RunEventKey.STEP]: first[PlanStepKey.IDENTIFIER], [RunEventKey.STATE]: StepState.PENDING }] };
  await timer.tick();

  assert.equal(askedWhilePreparing, 0);
  assert.ok(asked > 0);
});

// %% replacing a plan with unsaved changes

const confirmation = (root) => root.findAll((element) => element.className === 'replace-confirm')[0];
const templatePicker = (root) => byAction(root, PlanAction.NEW_FROM_TEMPLATE)[0];

test('arrow keys in the template choice only browse it, Enter starts from the template shown', async () => {
  const { root, page } = await withTemplate();
  byAction(root, PlanAction.SAVE)[0].click();
  await settled();
  const picker = templatePicker(root);
  picker.dispatch(DomEvent.KEY_DOWN, { key: 'ArrowDown' });
  picker.value = 'park';
  picker.dispatch(DomEvent.CHANGE);
  assert.equal(page.state.steps().length, 3);
  picker.dispatch(DomEvent.KEY_DOWN, { key: 'Enter' });
  assert.equal(page.state.field(PlanKey.NAME), 'Park both arms');
});

test('a template, a new or a saved plan asks before it replaces a plan with unsaved changes', async () => {
  const { root, page, api } = await withTemplate();
  api.saved.push({ [PlanRecordKey.IDENTIFIER]: 'kept', [PlanRecordKey.DOCUMENT]: { [PlanKey.NAME]: 'kept', [PlanKey.ROBOTS]: [] } });
  const picker = templatePicker(root);
  picker.value = 'park';
  picker.dispatch(DomEvent.CHANGE);
  assert.equal(page.state.steps().length, 3);
  assert.equal(confirmation(root).hidden, false);
  assert.match(confirmation(root).innerText, /unsaved changes/);
  byAction(root, PlanAction.KEEP_PLAN)[0].click();
  assert.equal(confirmation(root).hidden, true);
  assert.equal(picker.value, '');
  assert.equal(page.state.steps().length, 3);

  byAction(root, PlanAction.NEW)[0].click();
  assert.equal(page.state.steps().length, 3);
  assert.equal(confirmation(root).hidden, false);
  byAction(root, PlanAction.KEEP_PLAN)[0].click();

  const open = byAction(root, PlanAction.OPEN)[0];
  open.value = 'kept';
  open.dispatch(DomEvent.CHANGE);
  await settled();
  assert.equal(page.state.steps().length, 3);
  byAction(root, PlanAction.REPLACE_PLAN)[0].click();
  await settled();
  assert.equal(page.state.field(PlanKey.NAME), 'kept');
  assert.equal(confirmation(root).hidden, true);
});

test('the confirmation takes the keyboard: Keep editing first, Tab stays inside, Escape keeps editing, focus returns', async () => {
  const { root, page, document } = await withTemplate();
  const picker = templatePicker(root);
  const keep = byAction(root, PlanAction.KEEP_PLAN)[0];
  const replace = byAction(root, PlanAction.REPLACE_PLAN)[0];
  const watched = watchFocus([picker, keep, replace]);
  document.activeElement = picker;
  picker.value = 'park';
  picker.dispatch(DomEvent.CHANGE);
  assert.equal(confirmation(root).hidden, false);
  assert.ok(watched.focused === keep);
  const press = (key, target, shiftKey = false) => {
    let prevented = false;
    confirmation(root).dispatch(DomEvent.KEY_DOWN, { key, shiftKey, target, preventDefault: () => (prevented = true) });
    return prevented;
  };
  assert.equal(press('Tab', keep), false);
  assert.equal(press('Tab', replace), true);
  assert.ok(watched.focused === keep);
  assert.equal(press('Tab', keep, true), true);
  assert.ok(watched.focused === replace);
  press('Escape', replace);
  assert.equal(confirmation(root).hidden, true);
  assert.equal(page.state.steps().length, 3);
  assert.ok(watched.focused === picker);
});

test('a plan saved as it stands, or never changed, is replaced without asking', async () => {
  const { root, page } = await withTemplate();
  byAction(root, PlanAction.SAVE)[0].click();
  await settled();
  const picker = templatePicker(root);
  picker.value = 'park';
  picker.dispatch(DomEvent.CHANGE);
  assert.equal(page.state.field(PlanKey.NAME), 'Park both arms');
  byAction(root, PlanAction.NEW)[0].click();
  assert.equal(confirmation(root).hidden, true);
  assert.equal(page.state.robots().length, 0);
});

test('the positions a scan writes are not unsaved changes of the person', async () => {
  const { root, page, api } = await withTemplate();
  byAction(root, PlanAction.SAVE)[0].click();
  await settled();
  api.scanAnswer[SceneScanKey.OBJECTS] = SCANNED_CUBES;
  byAction(root, PlanAction.SCAN_SCENE)[0].click();
  await settled();
  assert.deepEqual(page.state.objects(), SCANNED_CUBES);
  const picker = templatePicker(root);
  picker.value = 'park';
  picker.dispatch(DomEvent.CHANGE);
  assert.equal(confirmation(root).hidden, true);
  assert.equal(page.state.field(PlanKey.NAME), 'Park both arms');
});

test('an edit before or after a scan is still an unsaved change', async () => {
  const { root, page, api } = await withTemplate();
  byAction(root, PlanAction.SAVE)[0].click();
  await settled();
  api.scanAnswer[SceneScanKey.OBJECTS] = SCANNED_CUBES;
  byAction(root, PlanAction.SCAN_SCENE)[0].click();
  await settled();
  block(root, 'park_arms').click();
  byAction(root, PlanAction.NEW)[0].click();
  assert.equal(confirmation(root).hidden, false);
  byAction(root, PlanAction.KEEP_PLAN)[0].click();

  const edited = await withTemplate();
  byAction(edited.root, PlanAction.SAVE)[0].click();
  await settled();
  block(edited.root, 'park_arms').click();
  edited.api.scanAnswer[SceneScanKey.OBJECTS] = SCANNED_CUBES;
  byAction(edited.root, PlanAction.SCAN_SCENE)[0].click();
  await settled();
  byAction(edited.root, PlanAction.NEW)[0].click();
  assert.equal(confirmation(edited.root).hidden, false);
  assert.equal(edited.page.state.steps().length, 4);
});

test('a reload keeps whether the plan has unsaved changes', async () => {
  const opened = await withTemplate();
  byAction(opened.root, PlanAction.SAVE)[0].click();
  await settled();
  const { root, page } = await reload(opened);
  byAction(root, PlanAction.NEW)[0].click();
  assert.equal(confirmation(root).hidden, true);
  assert.equal(page.state.steps().length, 0);
});

// %% editing after a run

test('an edit after a finished run leaves the run view and does not count the run against the changed plan', async () => {
  const { root, api, timer, page } = await withTemplate();
  byAction(root, PlanAction.SIMULATE)[0].click();
  await settled();
  const steps = api.runs[0].plan[PlanKey.ROBOTS][0][PlannedRobotKey.STEPS];
  api.status = {
    ...api.status,
    [RunStatusKey.STATE]: RunState.FINISHED,
    [RunStatusKey.EVENTS]: steps.map((step) => ({ [RunEventKey.KIND]: RunEventKind.STEP, [RunEventKey.STEP]: step[PlanStepKey.IDENTIFIER], [RunEventKey.STATE]: StepState.DONE })),
  };
  await timer.tick();
  assert.equal(runView(root).hidden, false);
  block(root, 'park_arms').click();
  assert.equal(page.state.steps().length, 4);
  assert.equal(runView(root).hidden, true);
  assert.equal(byAction(root, PlanAction.TOGGLE_RUN)[0].hidden, true);
  assert.equal(root.findAll((element) => element.tagName === 'H2' && /^Plan of /.test(element.textContent)).length, 1);
  assert.doesNotMatch(root.innerText, /of 4 steps done/);
});

// %% objects after a run

/**
 * Open a page whose plan holds the milk of the test's live world and parks the arms,
 * start it in a run mode and let the live world publish once.
 * @param {string} action The `PlanAction` that starts the run.
 * @param {function(Object): (void|Promise<void>)} prepare Prepares the opened page
 *   before the run.
 */
async function runningWithMilk(action = PlanAction.PERFORM, prepare = () => {}) {
  const opened = await openPage();
  await addMilk(opened.root);
  block(opened.root, 'park_arms').click();
  await prepare(opened);
  byAction(opened.root, action)[0].click();
  await settled();
  await opened.timer.tick();
  return opened;
}

/**
 * Move the milk of the live world to a pose and let the page follow it.
 * @param {Object} opened The opened page.
 * @param {Array<number>} pose Where the milk is now.
 */
async function moveLiveMilk(opened, pose) {
  const moved = structuredClone(opened.live.world);
  moved.captured.objects['key-milk'] = pose;
  opened.live.world = moved;
  await opened.timer.tickEvery(PollInterval.STATE);
}

/**
 * Move the robot of the live world and let the page follow it.
 * @param {Object} opened The opened page.
 * @param {Object<string, *>} changes The robot's changed `RobotInstanceKey` entries.
 */
async function moveLiveRobot(opened, changes) {
  const moved = structuredClone(opened.live.world);
  Object.assign(moved.robots.robots[0], changes);
  opened.live.world = moved;
  await opened.timer.tickEvery(PollInterval.STATE);
}

/**
 * End the page's run in a state.
 * @param {Object} opened The opened page.
 * @param {string} state The `RunState` it ends in.
 */
async function endRun(opened, state) {
  opened.api.status = { ...opened.api.status, [RunStatusKey.STATE]: state };
  await opened.timer.tick();
}

const STACKED = [1.5, 0.25, 1.1, 0, 0, 0, 1];
const milkPose = (page) => page.state.objects()[0][PlannedObjectKey.POSE];

const continueButton = (root) => byAction(root, PlanAction.CONTINUE_FROM_RUN)[0];
const shownMilk = (opened) => [...opened.scene().shown.live.objects.values()][0];

test('after a simulated run the plan keeps its objects and the 3D view shows where the run left them', async () => {
  const opened = await runningWithMilk();
  const { root, page, api, window } = opened;
  const started = structuredClone(milkPose(page));
  byAction(root, PlanAction.SAVE)[0].click();
  await settled();
  await settled();
  await moveLiveMilk(opened, STACKED);
  await endRun(opened, RunState.FINISHED);
  assert.deepEqual(milkPose(page), started);
  assert.deepEqual(shownMilk(opened), STACKED);
  assert.equal(viewLabel(root).textContent, RUN_RESULT_VIEW);
  assert.equal(viewLabel(root).dataset.mode, ViewMode.RESULT);
  assert.equal(leavingAsks(window), false);
  assert.equal(continueButton(root).hidden, false);
  assert.equal(message(root), RunResultText.SIMULATED);
  assert.deepEqual(api.runs[0].plan[PlanKey.OBJECTS][0][PlannedObjectKey.POSE], started);
});

test('the same plan runs again from its own objects after a simulated run', async () => {
  const opened = await runningWithMilk(PlanAction.SIMULATE);
  const started = structuredClone(milkPose(opened.page));
  await moveLiveMilk(opened, STACKED);
  await endRun(opened, RunState.FINISHED);
  byAction(opened.root, PlanAction.SIMULATE)[0].click();
  await settled();
  assert.equal(opened.api.runs.length, 2);
  assert.deepEqual(opened.api.runs[1].plan[PlanKey.OBJECTS][0][PlannedObjectKey.POSE], started);
});

test('continuing from where the simulated run left the objects is a labelled change, undone in one step', async () => {
  const opened = await runningWithMilk();
  const { root, page, window, storage } = opened;
  const started = structuredClone(milkPose(page));
  await moveLiveMilk(opened, STACKED);
  await endRun(opened, RunState.FINISHED);
  assert.equal(continueButton(root).textContent, CONTINUE_FROM_RUN);
  keepNoDraft(storage);
  const warn = console.warn;
  console.warn = () => {};
  continueButton(root).click();
  await settled();
  console.warn = warn;
  assert.deepEqual(milkPose(page), STACKED);
  assert.equal(leavingAsks(window), true);
  assert.equal(continueButton(root).hidden, true);
  assert.equal(undoButton(root).title, `Undo: ${PageChange.CONTINUE_FROM_RUN} (Ctrl+Z)`);
  undoButton(root).click();
  assert.deepEqual(milkPose(page), started);
  redoButton(root).click();
  assert.deepEqual(milkPose(page), STACKED);
});

test('the run\'s end stays shown though its world closed before the run ended', async () => {
  const opened = await runningWithMilk(PlanAction.SIMULATE);
  const started = structuredClone(milkPose(opened.page));
  await moveLiveMilk(opened, STACKED);
  const closed = structuredClone(opened.live.world);
  closed.info = { ...closed.info, running: false };
  opened.live.world = closed;
  await opened.timer.tick();
  await endRun(opened, RunState.FAILED);
  assert.deepEqual(milkPose(opened.page), started);
  assert.deepEqual(shownMilk(opened), STACKED);
});

test('a stopped simulated run keeps the plan\'s objects', async () => {
  const opened = await runningWithMilk();
  const started = structuredClone(milkPose(opened.page));
  await moveLiveMilk(opened, STACKED);
  byAction(opened.root, PlanAction.STOP)[0].click();
  await settled();
  assert.deepEqual(milkPose(opened.page), started);
  assert.deepEqual(shownMilk(opened), STACKED);
  assert.deepEqual(opened.api.runs[0].plan[PlanKey.OBJECTS][0][PlannedObjectKey.POSE], started);
});

test('the run\'s end is shown while its record is saved', async () => {
  const opened = await runningWithMilk();
  const started = structuredClone(milkPose(opened.page));
  await moveLiveMilk(opened, STACKED);
  await endRun(opened, RunState.SAVING);
  assert.deepEqual(shownMilk(opened), STACKED);
  await endRun(opened, RunState.FINISHED);
  assert.deepEqual(milkPose(opened.page), started);
});

test('a safety stop in simulation keeps the plan\'s objects', async () => {
  const opened = await runningWithMilk(PlanAction.SIMULATE);
  const started = structuredClone(milkPose(opened.page));
  await moveLiveMilk(opened, STACKED);
  opened.api.status = { ...opened.api.status, [RunStatusKey.STATE]: RunState.SAFETY_STOPPED, [RunStatusKey.SAFETY_STOP]: { [SafetyStopKey.CONSTRAINT]: 'Left arm workspace', [SafetyStopKey.ACKNOWLEDGED]: false } };
  await opened.timer.tick();
  assert.deepEqual(milkPose(opened.page), started);
});

test('continuing leaves an object the live world shows no pose of where it was', async () => {
  const opened = await runningWithMilk(PlanAction.PERFORM, ({ root }) => byAction(root, PlanAction.ADD_OBJECT)[0].click());
  const other = structuredClone(opened.page.state.objects()[1]);
  await moveLiveMilk(opened, STACKED);
  await endRun(opened, RunState.FINISHED);
  continueButton(opened.root).click();
  await settled();
  assert.deepEqual(milkPose(opened.page), STACKED);
  assert.deepEqual(opened.page.state.objects()[1], other);
});

test('a run that leaves the robot and the objects where they were offers no continuing', async () => {
  const opened = await runningWithMilk();
  const { root, page, window } = opened;
  byAction(root, PlanAction.SAVE)[0].click();
  await settled();
  await settled();
  await moveLiveMilk(opened, structuredClone(milkPose(page)));
  const robot = page.state.robots()[0];
  await moveLiveRobot(opened, { [RobotInstanceKey.POSE]: structuredClone(robot[PlannedRobotKey.POSE]), [RobotInstanceKey.JOINT_POSITIONS]: structuredClone(robot[PlannedRobotKey.JOINT_POSITIONS]) });
  page.report('');
  await endRun(opened, RunState.FINISHED);
  assert.equal(leavingAsks(window), false);
  assert.equal(message(root), '');
  assert.equal(continueButton(root).hidden, true);
});

// %% the robot after a run

const LEFT_POSE = [0.9, 0.1, 0.0, 0.0, 0.0, 0.38268, 0.92388];
const LEFT_POSTURE = { 'robot_1/torso_lift_joint': 0.25, 'robot_1/l_gripper_joint': 0.01 };
const LEFT_HOLDING = { milk: 'robot_1/l_gripper_tool_frame' };

/**
 * End a simulated run that picked the milk up and holds it, the robot moved.
 * @param {string} action The `PlanAction` of the button starting the run.
 * @returns {Promise<Object>} The opened page.
 */
async function endedHoldingMilk(action = PlanAction.PERFORM) {
  const opened = await runningWithMilk(action);
  await moveLiveMilk(opened, STACKED);
  await moveLiveRobot(opened, { [RobotInstanceKey.POSE]: LEFT_POSE, [RobotInstanceKey.JOINT_POSITIONS]: LEFT_POSTURE, [RobotInstanceKey.HELD_OBJECTS]: LEFT_HOLDING });
  await endRun(opened, RunState.FINISHED);
  return opened;
}

const plannedRobot = (page) => page.state.robots()[0];
const robotIdentity = (page) => plannedRobot(page)[PlannedRobotKey.IDENTIFIER];

test('the 3D view shows the robot where the simulated run left it, the plan\'s robot unchanged', async () => {
  const opened = await endedHoldingMilk();
  const { page } = opened;
  const shown = opened.scene().shown.live;
  assert.deepEqual(shown.robots.get(robotIdentity(page)), LEFT_POSE);
  assert.deepEqual(shown.postures.get(robotIdentity(page)), LEFT_POSTURE);
  assert.notDeepEqual(plannedRobot(page)[PlannedRobotKey.POSE], LEFT_POSE);
  assert.deepEqual(plannedRobot(page)[PlannedRobotKey.JOINT_POSITIONS], {});
});

test('continuing starts the plan with the robot where the run left it, holding what it held, undone in one step', async () => {
  const opened = await endedHoldingMilk();
  const { root, page, storage } = opened;
  const before = structuredClone(plannedRobot(page));
  keepNoDraft(storage);
  continueButton(root).click();
  await settled();
  const robot = plannedRobot(page);
  assert.deepEqual(robot[PlannedRobotKey.POSE], LEFT_POSE);
  assert.deepEqual(robot[PlannedRobotKey.JOINT_POSITIONS], LEFT_POSTURE);
  assert.deepEqual(robot[PlannedRobotKey.HELD_OBJECTS], LEFT_HOLDING);
  assert.deepEqual(milkPose(page), STACKED);
  undoButton(root).click();
  assert.deepEqual(plannedRobot(page), before);
});

test('an object held at the run\'s end keeps its exact pose in the gripper, another is rounded', async () => {
  const inHand = [1.23456, 0.25432, 1.10987, 0, 0, 0, 1];
  const opened = await runningWithMilk();
  await moveLiveMilk(opened, inHand);
  await moveLiveRobot(opened, { [RobotInstanceKey.POSE]: LEFT_POSE, [RobotInstanceKey.HELD_OBJECTS]: LEFT_HOLDING });
  await endRun(opened, RunState.FINISHED);
  continueButton(opened.root).click();
  await settled();
  assert.deepEqual(milkPose(opened.page), inHand);
  const dropped = await runningWithMilk();
  await moveLiveMilk(dropped, inHand);
  await endRun(dropped, RunState.FINISHED);
  continueButton(dropped.root).click();
  await settled();
  assert.deepEqual(milkPose(dropped.page), inHand.map(PlanPose.rounded));
});

test('the plan continued from a run shows its robot in the posture it starts in', async () => {
  const opened = await endedHoldingMilk();
  continueButton(opened.root).click();
  await settled();
  const shown = opened.scene().shown.live;
  assert.deepEqual(shown.postures.get(robotIdentity(opened.page)), LEFT_POSTURE);
  assert.equal(shown.robots.size, 0);
});

test('a run that moved only the robot offers continuing from where it left it', async () => {
  const opened = await runningWithMilk();
  await moveLiveMilk(opened, structuredClone(milkPose(opened.page)));
  await moveLiveRobot(opened, { [RobotInstanceKey.POSE]: LEFT_POSE });
  await endRun(opened, RunState.FINISHED);
  assert.equal(continueButton(opened.root).hidden, false);
  continueButton(opened.root).click();
  await settled();
  assert.deepEqual(plannedRobot(opened.page)[PlannedRobotKey.POSE], LEFT_POSE);
});

test('a plan continued from a run runs from where the run left the robot', async () => {
  const opened = await endedHoldingMilk();
  continueButton(opened.root).click();
  await settled();
  byAction(opened.root, PlanAction.SIMULATE)[0].click();
  await settled();
  const ran = opened.api.runs.at(-1).plan[PlanKey.ROBOTS][0];
  assert.deepEqual(ran[PlannedRobotKey.POSE], LEFT_POSE);
  assert.deepEqual(ran[PlannedRobotKey.JOINT_POSITIONS], LEFT_POSTURE);
  assert.deepEqual(ran[PlannedRobotKey.HELD_OBJECTS], LEFT_HOLDING);
});

// %% the mode of the run continued from

const modeNote = (root) => root.findAll((element) => element.className === 'mode-note')[0];
const offeredFirst = (root, action) => byAction(root, action)[0].classList.contains('primary');

/**
 * @param {string} action The `PlanAction` of the button starting the run continued from.
 * @returns {Promise<Object>} The opened page, its plan continued from a run of that
 *   button that left the robot holding the milk.
 */
async function continuedHoldingMilk(action) {
  const opened = await endedHoldingMilk(action);
  continueButton(opened.root).click();
  await settled();
  return opened;
}

test('after continuing, the run of the mode continued from is offered first', async () => {
  const opened = await endedHoldingMilk(PlanAction.PERFORM);
  assert.equal(offeredFirst(opened.root, PlanAction.PERFORM), false);
  continueButton(opened.root).click();
  await settled();
  assert.equal(plannedRobot(opened.page)[PlannedRobotKey.CONTINUED_FROM], RunMode.PERFORM);
  assert.equal(offeredFirst(opened.root, PlanAction.PERFORM), true);
  assert.equal(offeredFirst(opened.root, PlanAction.SIMULATE), false);
  const physical = await continuedHoldingMilk(PlanAction.SIMULATE);
  assert.equal(plannedRobot(physical.page)[PlannedRobotKey.CONTINUED_FROM], RunMode.SIMULATE);
  assert.equal(offeredFirst(physical.root, PlanAction.SIMULATE), true);
  assert.equal(offeredFirst(physical.root, PlanAction.PERFORM), false);
});

test('a robot holding an object from a run without physics notes that a run with physics may drop it', async () => {
  const opened = await endedHoldingMilk(PlanAction.PERFORM);
  assert.equal(modeNote(opened.root).hidden, true);
  continueButton(opened.root).click();
  await settled();
  const label = plannedRobot(opened.page)[PlannedRobotKey.LABEL];
  assert.equal(modeNote(opened.root).hidden, false);
  assert.equal(modeNote(opened.root).textContent, `${label} holds the milk from a run without physics. Running with physics may drop it.`);
});

test('a robot holding an object from a run with physics notes that a run without physics may hold it differently', async () => {
  const { root, page } = await continuedHoldingMilk(PlanAction.SIMULATE);
  const label = plannedRobot(page)[PlannedRobotKey.LABEL];
  assert.equal(modeNote(root).hidden, false);
  assert.equal(modeNote(root).textContent, `${label} holds the milk from a run with physics. Running without physics may hold it differently.`);
});

test('the note on the mode goes once the robot holds nothing, the mode stays offered first', async () => {
  const { root, page } = await continuedHoldingMilk(PlanAction.PERFORM);
  page.edit(() => page.state.setObjectPose(page.state.objects()[0][PlannedObjectKey.IDENTIFIER], structuredClone(STACKED)));
  await settled();
  assert.equal(modeNote(root).hidden, true);
  assert.equal(offeredFirst(root, PlanAction.PERFORM), true);
});

test('a robot continued from a run that held nothing offers the mode first without a note', async () => {
  const opened = await runningWithMilk(PlanAction.SIMULATE);
  await moveLiveRobot(opened, { [RobotInstanceKey.POSE]: LEFT_POSE });
  await endRun(opened, RunState.FINISHED);
  continueButton(opened.root).click();
  await settled();
  assert.equal(offeredFirst(opened.root, PlanAction.SIMULATE), true);
  assert.equal(modeNote(opened.root).hidden, true);
});

test('undoing the continuing takes the mode and its note back, redoing brings them again', async () => {
  const { root, page } = await continuedHoldingMilk(PlanAction.PERFORM);
  undoButton(root).click();
  await settled();
  assert.equal(PlannedRobotKey.CONTINUED_FROM in plannedRobot(page), false);
  assert.equal(modeNote(root).hidden, true);
  assert.equal(offeredFirst(root, PlanAction.PERFORM), false);
  redoButton(root).click();
  await settled();
  assert.equal(plannedRobot(page)[PlannedRobotKey.CONTINUED_FROM], RunMode.PERFORM);
  assert.equal(modeNote(root).hidden, false);
  assert.equal(offeredFirst(root, PlanAction.PERFORM), true);
});

test('a reload keeps the mode continued from and its note', async () => {
  const opened = await continuedHoldingMilk(PlanAction.PERFORM);
  const { root, page } = await reload(opened);
  assert.equal(plannedRobot(page)[PlannedRobotKey.CONTINUED_FROM], RunMode.PERFORM);
  assert.equal(offeredFirst(root, PlanAction.PERFORM), true);
  assert.equal(modeNote(root).hidden, false);
});

test('a saved plan continued from a run opens with the mode continued from and its note', async () => {
  const { root, api } = await continuedHoldingMilk(PlanAction.PERFORM);
  byAction(root, PlanAction.SAVE)[0].click();
  await settled();
  await settled();
  const saved = api.saved.at(-1);
  assert.equal(saved[PlanRecordKey.DOCUMENT][PlanKey.ROBOTS][0][PlannedRobotKey.CONTINUED_FROM], RunMode.PERFORM);
  const opened = await openPage(`${PlanBuilderPageParameter.PLAN}=${saved[PlanRecordKey.IDENTIFIER]}`, (fresh) => fresh.api.saved.push(structuredClone(saved)), { robot: false });
  assert.equal(offeredFirst(opened.root, PlanAction.PERFORM), true);
  assert.equal(modeNote(opened.root).hidden, false);
});

test('an edit after a simulated run shows the plan\'s objects again', async () => {
  const opened = await runningWithMilk();
  const started = structuredClone(milkPose(opened.page));
  await moveLiveMilk(opened, STACKED);
  await endRun(opened, RunState.FINISHED);
  block(opened.root, 'park_arms').click();
  await settled();
  assert.equal(opened.scene().shown.live.objects.size, 0);
  assert.equal(continueButton(opened.root).hidden, true);
  assert.deepEqual(milkPose(opened.page), started);
});

test('a staged live scene that ends leaves the plan\'s objects alone', async () => {
  const opened = await runningWithMilk(PlanAction.STAGE);
  const started = structuredClone(milkPose(opened.page));
  await moveLiveMilk(opened, STACKED);
  byAction(opened.root, PlanAction.STOP)[0].click();
  await settled();
  assert.deepEqual(milkPose(opened.page), started);
  assert.equal(continueButton(opened.root).hidden, true);
});

test('a simulated run that moved objects still asks for a new validation before the robot run, which validates the unchanged plan', async () => {
  const opened = await runningWithMilk(PlanAction.SIMULATE, async ({ root, page, live }) => {
    const standing = structuredClone(live.world);
    standing.captured.objects['key-milk'] = structuredClone(page.state.objects()[0][PlannedObjectKey.POSE]);
    live.world = standing;
    validateButton(root).click();
    await settled();
  });
  const started = structuredClone(milkPose(opened.page));
  await moveLiveMilk(opened, STACKED);
  await endRun(opened, RunState.FINISHED);
  // the page's check of the scene stays as strict as before
  assert.equal(robotRun(opened.root).disabled, true);
  assert.equal(validationState(opened.root), 'Scene changed since its validation.');
  validateButton(opened.root).click();
  await settled();
  assert.deepEqual(opened.api.validated.at(-1)[PlanKey.OBJECTS][0][PlannedObjectKey.POSE], started);
});

test('objects a simulated run moved invalidate the validation once the user continues from them', async () => {
  const opened = await runningWithMilk(PlanAction.SIMULATE, async ({ root, page, live }) => {
    const standing = structuredClone(live.world);
    standing.captured.objects['key-milk'] = structuredClone(page.state.objects()[0][PlannedObjectKey.POSE]);
    live.world = standing;
    validateButton(root).click();
    await settled();
  });
  const planned = milkPose(opened.page);
  // nearer than the scene tolerance, so only the kept pose invalidates the validation
  await moveLiveMilk(opened, [planned[0] + SCENE_TOLERANCE / 2, ...planned.slice(1)]);
  await endRun(opened, RunState.FINISHED);
  continueButton(opened.root).click();
  await settled();
  assert.equal(robotRun(opened.root).disabled, true);
  assert.equal(validationState(opened.root), 'Plan changed since its validation.');
});

test('after a run on the real robot the plan\'s objects stand where the run left them, and the page says so', async () => {
  const opened = await openPage('', profileRunning({ [RunMode.ROBOT]: ExecutorKind.REAL }));
  const { root, page, api, timer } = opened;
  await addMilk(root);
  block(root, 'park_arms').click();
  validateButton(root).click();
  await settled();
  robotRun(root).click();
  await settled();
  const [step] = page.state.steps();
  api.status = { ...api.status, [RunStatusKey.EVENTS]: [{ [RunEventKey.KIND]: RunEventKind.STEP, [RunEventKey.STEP]: step[PlanStepKey.IDENTIFIER], [RunEventKey.STATE]: StepState.DONE }] };
  await timer.tick();
  await moveLiveMilk(opened, STACKED);
  await endRun(opened, RunState.FINISHED);
  assert.deepEqual(milkPose(page), STACKED);
  assert.equal(message(root), RunResultText.REAL);
  assert.equal(undoButton(root).title, `Undo: ${PageChange.KEEP_OBJECTS} (Ctrl+Z)`);
  assert.equal(continueButton(root).hidden, true);
  assert.equal(validationState(root), VALIDATION_USED);
  assert.equal(robotRun(root).disabled, true);
});

test('the run view stays after a simulated run, counting the run against the plan', async () => {
  const opened = await runningWithMilk(PlanAction.SIMULATE);
  const steps = opened.api.runs[0].plan[PlanKey.ROBOTS][0][PlannedRobotKey.STEPS];
  opened.api.status = {
    ...opened.api.status,
    [RunStatusKey.EVENTS]: steps.map((step) => ({ [RunEventKey.KIND]: RunEventKind.STEP, [RunEventKey.STEP]: step[PlanStepKey.IDENTIFIER], [RunEventKey.STATE]: StepState.DONE })),
  };
  await moveLiveMilk(opened, STACKED);
  await endRun(opened, RunState.FINISHED);
  assert.equal(runView(opened.root).hidden, false);
  assert.match(opened.root.innerText, /1 of 1 steps? done/);
  continueButton(opened.root).click();
  await settled();
  assert.equal(runView(opened.root).hidden, false);
  assert.match(opened.root.innerText, /1 of 1 steps? done/);
});

// %% a failed validation in the status area

test('a failed validation names the step and repeats what its card says', async () => {
  const detail = 'No arm holds the yellow cube when this step starts.\nSuggestion: Pick the yellow cube in an earlier step.';
  const { root, page } = await pickAndPlace(({ api }) => {
    api.validationAnswer = (planned) => planned.map((step, index) => ({
      [StepValidationKey.STEP]: step[PlanStepKey.IDENTIFIER],
      [StepValidationKey.VERDICT]: [StepVerdict.VALID, StepVerdict.FAILED, StepVerdict.UNCHECKED][index],
      ...(index === 1 ? { [StepValidationKey.REASON]: StepFailureReason.UNSUCCESSFUL, [StepValidationKey.DETAIL]: detail } : {}),
    }));
  });
  validateButton(root).click();
  await settled();
  const label = page.state.stepLabel(page.state.steps()[1]);
  assert.equal(headline(root), `Validation failed at step 2 (${label}): No arm holds the yellow cube when this step starts. Suggestion: Pick the yellow cube in an earlier step. (2.5 s)`);
});

// %% a missing value on the card

test('a step card names a missing value as the field is labelled, in a plain sentence', async () => {
  const { root } = await openPage();
  block(root, 'pick_up').click();
  const problems = root.findAll((element) => element.className === 'step-problem').map((element) => element.textContent);
  assert.ok(problems.includes('Needs a value for “object designator”.'), problems.join(' | '));
  assert.ok(problems.every((problem) => !problem.includes('Field \'')));
});

// %% reaching the flow by keyboard

/**
 * @param {Array<Object>} elements Fake elements.
 * @returns {{focused: Object|null}} Records which of them was focused last.
 */
function watchFocus(elements) {
  const watched = { focused: null };
  for (const element of elements) element.focus = () => (watched.focused = element);
  return watched;
}

test('the page starts with a skip link to the flow buttons, landing on Stop while a run goes on', async () => {
  const { root, api, timer } = await pickAndPlace();
  const skip = root.children[0];
  assert.ok(skip.dataset.action === PlanAction.SKIP_TO_FLOW);
  const flowButtons = [PlanAction.SCAN_SCENE, PlanAction.VALIDATE, PlanAction.RUN_ON_ROBOT, PlanAction.STOP].map((action) => byAction(root, action)[0]);
  const watched = watchFocus(flowButtons);
  skip.click();
  assert.ok(watched.focused === flowButtons[0]);
  byAction(root, PlanAction.SIMULATE)[0].click();
  await settled();
  api.status = { ...api.status, [RunStatusKey.STATE]: RunState.RUNNING, [RunStatusKey.MODE]: RunMode.SIMULATE };
  await timer.tick();
  skip.click();
  assert.ok(watched.focused === flowButtons[3]);
});

// %% undo and redo

const undoButton = (root) => byAction(root, PlanAction.UNDO)[0];
const redoButton = (root) => byAction(root, PlanAction.REDO)[0];
const stepActions = (page) => page.state.activeRobot()[PlannedRobotKey.STEPS].map((planned) => planned[PlanStepKey.ACTION]);

test('Undo and Redo stand beside Save, take back a change and name it', async () => {
  const { root, page } = await openPage();
  assert.equal(undoButton(root).parentElement, byAction(root, PlanAction.SAVE)[0].parentElement);
  assert.match(undoButton(root).title, /^Undo: Add robot \S+/);
  assert.equal(redoButton(root).disabled, true);
  assert.equal(redoButton(root).title, 'Nothing to redo.');
  block(root, 'park_arms').click();
  assert.match(undoButton(root).title, /^Undo: Add step .*park/i);
  undoButton(root).click();
  assert.deepEqual(stepActions(page), []);
  assert.match(message(root), /^Undone: Add step/);
  assert.equal(redoButton(root).disabled, false);
  assert.match(redoButton(root).title, /^Redo: Add step .* \(Ctrl\+Shift\+Z\)$/);
  redoButton(root).click();
  assert.equal(stepActions(page).length, 1);
  assert.equal(redoButton(root).disabled, true);
});

test('every kind of edit is undone one at a time', async () => {
  const { root, page } = await openPage();
  const name = byAction(root, PlanAction.NAME)[0];
  name.value = 'tower';
  name.dispatch(DomEvent.CHANGE);
  await pickObject(root);
  block(root, 'park_arms').click();
  block(root, 'pick_up').click();
  byAction(root, PlanAction.MOVE_STEP_UP)[1].click();
  const object = page.state.objects()[0][PlannedObjectKey.IDENTIFIER];
  byAction(root, PlanAction.REMOVE_OBJECT)[0].click();
  const shown = [];
  while (!undoButton(root).disabled) {
    shown.push(undoButton(root).title.replace(/^Undo: | \(Ctrl\+Z\)$/g, ''));
    undoButton(root).click();
  }
  assert.deepEqual(shown.map((label) => label.split(' ')[0]), ['Remove', 'Move', 'Add', 'Add', 'Add', 'Rename', 'Add']);
  assert.equal(shown[0], `Remove ${object}`);
  assert.deepEqual(page.state.robots(), []);
  assert.equal(page.state.field(PlanKey.NAME), 'new_plan');
});

test('the keyboard undoes and redoes, except in a text field, which keeps its own undo', async () => {
  const { root, page, window } = await openPage();
  block(root, 'park_arms').click();
  assert.equal(press(window, { key: 'z', ctrlKey: true }, byAction(root, PlanAction.NAME)[0]), false);
  assert.equal(stepActions(page).length, 1);
  assert.equal(press(window, { key: 'z', ctrlKey: true }), true);
  assert.deepEqual(stepActions(page), []);
  assert.equal(press(window, { key: 'Z', ctrlKey: true, shiftKey: true }), true);
  assert.equal(stepActions(page).length, 1);
  press(window, { key: 'z', metaKey: true });
  assert.deepEqual(stepActions(page), []);
  press(window, { key: 'y', ctrlKey: true });
  assert.equal(stepActions(page).length, 1);
});

test('a marker dragged in the 3D view is undone in one step, in the live world too', async () => {
  const { root, page, live, timer, scene } = await openPage();
  await addMilk(root);
  byAction(root, PlanAction.STAGE)[0].click();
  await settled();
  await timer.tick();
  const milk = page.state.objects()[0][PlannedObjectKey.IDENTIFIER];
  const started = structuredClone(page.state.object(milk)[PlannedObjectKey.POSE]);
  scene().listeners.onMove(new Selection(MarkerKind.OBJECT, milk), PlanPose.of(1.5, 1, 0.9, 0));
  scene().listeners.onPlace(new Selection(MarkerKind.OBJECT, milk), PlanPose.of(2, 1, 0.9, 0));
  await settled();
  assert.equal(undoButton(root).title, `Undo: Move ${milk} (Ctrl+Z)`);
  undoButton(root).click();
  await settled();
  assert.deepEqual(page.state.object(milk)[PlannedObjectKey.POSE], started);
  assert.deepEqual(live.moves.at(-1), { key: 'key-milk', pose: started, final: true });
  assert.match(undoButton(root).title, /^Undo: Add /);
});

test('undo and redo are refused while a run starts or goes', async () => {
  const { root, page, api, window, timer } = await pickAndPlace();
  const answer = deferred();
  const run = api.run.bind(api);
  api.run = (...asked) => answer.promise.then(() => run(...asked));
  byAction(root, PlanAction.SIMULATE)[0].click();
  assert.equal(undoButton(root).disabled, true);
  assert.equal(undoButton(root).title, 'Wait until the run ends.');
  answer.resolve();
  await settled();
  await settled();
  assert.equal(undoButton(root).disabled, true);
  press(window, { key: 'z', ctrlKey: true });
  page.undo();
  assert.equal(stepActions(page).length, 3);
  api.status = { ...api.status, [RunStatusKey.STATE]: RunState.FINISHED };
  await timer.tick();
  assert.equal(undoButton(root).disabled, false);
});

test('an undo is an edit: it counts as unsaved and needs a new validation, never an older one', async () => {
  const { root, page, window, storage } = await pickAndPlace();
  keepNoDraft(storage);
  const warn = console.warn;
  console.warn = () => {};
  byAction(root, PlanAction.SAVE)[0].click();
  await settled();
  await settled();
  block(root, 'park_arms').click();
  undoButton(root).click();
  console.warn = warn;
  assert.equal(leavingAsks(window), false);
  undoButton(root).click();
  assert.equal(leavingAsks(window), true);
  redoButton(root).click();
  byAction(root, PlanAction.VALIDATE)[0].click();
  await settled();
  assert.equal(robotRun(root).disabled, false);
  block(root, 'park_arms').click();
  byAction(root, PlanAction.VALIDATE)[0].click();
  await settled();
  assert.equal(robotRun(root).disabled, false);
  undoButton(root).click();
  assert.equal(robotRun(root).disabled, true);
  assert.match(validationState(root), /changed since its validation/);
  assert.equal(stepActions(page).length, 3);
});

test('a new plan, a template or an opened plan starts with an empty history', async () => {
  const { root, page } = await withTemplate();
  byAction(root, PlanAction.SAVE)[0].click();
  await settled();
  await settled();
  const picker = byAction(root, PlanAction.NEW_FROM_TEMPLATE)[0];
  picker.value = 'park';
  picker.dispatch(DomEvent.CHANGE);
  assert.deepEqual([undoButton(root).disabled, redoButton(root).disabled], [true, true]);
  byAction(root, PlanAction.ADD_ROBOT)[0].click();
  undoButton(root).click();
  assert.equal(redoButton(root).disabled, false);
  byAction(root, PlanAction.NEW)[0].click();
  assert.deepEqual([undoButton(root).disabled, redoButton(root).disabled], [true, true]);
  byAction(root, PlanAction.ADD_ROBOT)[0].click();
  const open = byAction(root, PlanAction.OPEN)[0];
  open.value = 'plan-1';
  open.dispatch(DomEvent.CHANGE);
  byAction(root, PlanAction.REPLACE_PLAN)[0].click();
  await settled();
  assert.equal(page.state.objects().length, 1);
  assert.deepEqual([undoButton(root).disabled, redoButton(root).disabled], [true, true]);
});

// %% goal editors

const SORTING = { id: 'sorting', title: 'Sorting', description: 'Drag objects into zones.', robots: [], skills: [], module: 'goal-editors/sorting/files/editor.js' };
const SENTENCE = { id: 'sentence', title: 'A sentence', description: 'Type what to do.', robots: [], skills: [], module: 'goal-editors/sentence/files/editor.js' };

/**
 * A goal editor's browser module, which records the context it opened with.
 */
class FakeEditorModule {
  constructor() {
    this.opened = [];
    this.closed = 0;
    this.goalValue = { placements: ['milk'] };
  }

  openGoalEditor(context) {
    this.opened.push(context);
    context.side.append(context.document.createElement('input'));
    return { goal: () => this.goalValue, close: () => (this.closed += 1) };
  }
}

/**
 * A generator the test answers by hand.
 */
function handGenerator(api) {
  const pending = [];
  api.generator = () => new Promise((resolve, reject) => pending.push({ resolve, reject }));
  return pending;
}

/**
 * @returns {Object} A plan the generator answers: the plan given, with one park step.
 */
function generatedFrom(plan) {
  const generated = structuredClone(plan);
  generated[PlanKey.NAME] = 'goal_plan';
  generated[PlanKey.ROBOTS][0][PlannedRobotKey.STEPS] = [{ [PlanStepKey.IDENTIFIER]: 'park_1', [PlanStepKey.ACTION]: 'park_arms', [PlanStepKey.VALUES]: {} }];
  return { plan: generated, summary: ['Park the arms'] };
}

async function openWithEditors(editors, prepare = () => {}) {
  const module = new FakeEditorModule();
  const imported = [];
  const opened = await openPage('', ({ api, storage }) => {
    api.goalEditorsAnswer = { editors, unloadable: [] };
    api.generator = async (identity, goal, plan) => generatedFrom(plan);
    prepare({ api, storage });
  }, { importModule: async (url) => {
    imported.push(url);
    return module;
  } });
  return { ...opened, module, imported };
}

const goalBar = (root) => root.findAll((element) => element.className === 'goal-bar')[0];
const goalStatus = (root) => root.findAll((element) => element.className === 'goal-status')[0].textContent;
const shownButtons = (root) => goalBar(root).findAll((element) => element.tagName === 'BUTTON' && !element.hidden).map((button) => button.dataset.action);
const describe = (root) => byAction(root, PlanAction.DESCRIBE_GOAL)[0];

async function enterGoalMode(root) {
  describe(root).click();
  await settled();
}

test('without a goal editor the page offers no Describe the goal', async () => {
  const { root } = await openPage();
  assert.equal(describe(root).hidden, true);
});

test('one goal editor opens at once in the 3D view, in place of the side column, the steps and the run controls', async () => {
  const { root, module, imported, page } = await openWithEditors([SORTING]);
  assert.equal(describe(root).hidden, false);
  assert.equal(describe(root).textContent, GoalModeText.DESCRIBE);
  await enterGoalMode(root);
  assert.deepEqual(imported, [`/api/plugins/plan-builder/${SORTING.module}`]);
  const bar = goalBar(root);
  assert.equal(bar.findAll((element) => element.className === 'goal-title')[0].textContent, SORTING.title);
  assert.deepEqual(shownButtons(root), [PlanAction.GENERATE_PLAN, PlanAction.CANCEL_GOAL]);
  for (const className of ['bar builder-bar', 'builder-side', 'builder-plan', 'builder-controls', 'builder-output']) {
    assert.equal(root.findAll((element) => element.className === className)[0].hidden, true, className);
  }
  const [context] = module.opened;
  assert.deepEqual(context.plan, page.state.document);
  assert.notEqual(context.plan, page.state.document);
  assert.equal(context.side.children.length, 1);
  assert.equal(context.sdk.SDK_VERSION, 'test');
});

test('several goal editors are offered in a chooser by title and description', async () => {
  const { document, root, imported } = await openWithEditors([SENTENCE, SORTING]);
  describe(root).click();
  const [dialog] = document.body.findAll((element) => element.tagName === 'DIALOG');
  assert.equal(dialog.open, true);
  const choices = byAction(dialog, PlanAction.CHOOSE_GOAL_EDITOR);
  assert.deepEqual(choices.map((choice) => choice.innerText), [`${SENTENCE.title}${SENTENCE.description}`, `${SORTING.title}${SORTING.description}`]);
  choices[1].click();
  await settled();
  assert.equal(dialog.open, false);
  assert.deepEqual(imported, [`/api/plugins/plan-builder/${SORTING.module}`]);
});

test('the editor draws, frames and hears the 3D view while the mode is open', async () => {
  const { root, module, scene, page } = await openWithEditors([SORTING]);
  await enterGoalMode(root);
  const [context] = module.opened;
  const view = { activeRobot: () => null, robots: () => [], objects: () => [], steps: () => [], targets: () => [] };
  context.scene.show(view);
  assert.equal(scene().shown.document, undefined);
  context.scene.frameOn({ min: [0, 0, 0], max: [1, 1, 1] });
  assert.deepEqual(scene().framedOn, { min: [0, 0, 0], max: [1, 1, 1] });
  context.scene.frameOn({ min: [0, 0, 0], max: [1, 1, 1] }, [1, 0, 2]);
  assert.deepEqual(scene().framedFrom, [1, 0, 2]);
  const heard = [];
  context.scene.onPick((selection) => heard.push(['pick', selection]));
  context.scene.onPlace((selection, pose) => heard.push(['place', selection.identifier, pose]));
  const before = JSON.stringify(page.state.document);
  scene().listeners.onPick(new Selection(MarkerKind.OBJECT, 'milk'));
  scene().listeners.onPlace(new Selection(MarkerKind.OBJECT, 'milk'), [1, 2, 0, 0, 0, 0, 1]);
  assert.deepEqual(heard.map((entry) => entry[0]), ['pick', 'place']);
  assert.equal(JSON.stringify(page.state.document), before);
  context.scene.showPlan();
  assert.deepEqual(scene().shown.document, page.state.document);
});

test('Cancel leaves the plan, the camera and the picked marker as they were', async () => {
  const { root, module, scene, page } = await openWithEditors([SORTING]);
  scene().looking = { position: [5, 1, 2], target: [1, 0, 1] };
  const robot = page.state.activeRobot()[PlannedRobotKey.IDENTIFIER];
  scene().listeners.onPick(new Selection(MarkerKind.ROBOT, robot));
  const before = JSON.stringify(page.state.document);
  await enterGoalMode(root);
  assert.equal(scene().selected, null);
  scene().looking = { position: [0.7, 0, 1.6], target: [0.7, 0, 0.8] };
  module.opened[0].scene.show({ activeRobot: () => null, robots: () => [], objects: () => [], steps: () => [], targets: () => [] });
  byAction(root, PlanAction.CANCEL_GOAL)[0].click();
  assert.equal(goalBar(root), undefined);
  assert.equal(module.closed, 1);
  assert.equal(JSON.stringify(page.state.document), before);
  assert.deepEqual(scene().looking, { position: [5, 1, 2], target: [1, 0, 1] });
  assert.equal(scene().selected.identifier, robot);
  assert.deepEqual(scene().shown.document, page.state.document);
  assert.equal(root.findAll((element) => element.className === 'builder-side')[0].hidden, false);
});

test('Generate plan previews the generated plan and its summary, the plan untouched', async () => {
  const { root, api, scene, page } = await openWithEditors([SORTING]);
  const before = JSON.stringify(page.state.document);
  await enterGoalMode(root);
  byAction(root, PlanAction.GENERATE_PLAN)[0].click();
  await settled();
  assert.deepEqual(api.generations.map((entry) => [entry.identity, entry.goal]), [[SORTING.id, { placements: ['milk'] }]]);
  assert.deepEqual(api.generations[0].plan, JSON.parse(before));
  assert.deepEqual(shownButtons(root), [PlanAction.BACK_TO_GOAL, PlanAction.USE_GENERATED_PLAN, PlanAction.CANCEL_GOAL]);
  assert.equal(goalStatus(root), GoalModeText.PREVIEW(1));
  assert.deepEqual(root.findAll((element) => element.tagName === 'LI' && element.parentElement.className === 'goal-summary').map((item) => item.textContent), ['Park the arms']);
  assert.equal(scene().shown.document[PlanKey.NAME], 'goal_plan');
  assert.equal(JSON.stringify(page.state.document), before);
  byAction(root, PlanAction.BACK_TO_GOAL)[0].click();
  assert.deepEqual(shownButtons(root), [PlanAction.GENERATE_PLAN, PlanAction.CANCEL_GOAL]);
});

test('the preview keeps the editor\'s own view, which shows the goal the plan reaches', async () => {
  const { root, module, scene } = await openWithEditors([SORTING]);
  await enterGoalMode(root);
  const view = { activeRobot: () => null, robots: () => [], objects: () => [], steps: () => [], targets: () => [] };
  module.opened[0].scene.show(view);
  byAction(root, PlanAction.GENERATE_PLAN)[0].click();
  await settled();
  assert.equal(scene().shown.document, undefined);
  assert.equal(goalStatus(root), GoalModeText.PREVIEW(1));
});

test('a plan without steps is replaced at once, and the generated plan is not validated', async () => {
  const { root, api, page } = await openWithEditors([SORTING]);
  await enterGoalMode(root);
  byAction(root, PlanAction.GENERATE_PLAN)[0].click();
  await settled();
  byAction(root, PlanAction.USE_GENERATED_PLAN)[0].click();
  assert.equal(goalBar(root), undefined);
  assert.equal(page.state.field(PlanKey.NAME), 'goal_plan');
  assert.deepEqual(page.state.steps().map((step) => step[PlanStepKey.IDENTIFIER]), ['park_1']);
  assert.deepEqual(api.validated, []);
  assert.equal(byAction(root, PlanAction.VALIDATE)[0].hidden, false);
});

test('a plan with steps is replaced only once confirmed, as one change Undo takes back', async () => {
  const { root, page } = await openWithEditors([SORTING]);
  block(root, 'park_arms').click();
  block(root, 'move_torso').click();
  const before = page.state.document;
  await enterGoalMode(root);
  byAction(root, PlanAction.GENERATE_PLAN)[0].click();
  await settled();
  byAction(root, PlanAction.USE_GENERATED_PLAN)[0].click();
  assert.deepEqual(shownButtons(root), [PlanAction.KEEP_CURRENT_PLAN, PlanAction.REPLACE_WITH_GENERATED, PlanAction.CANCEL_GOAL]);
  const question = root.findAll((element) => element.className === 'goal-question')[0];
  assert.equal(question.hidden, false);
  assert.equal(question.innerText, `${GoalModeText.REPLACE_QUESTION}${GoalModeText.REPLACE_DETAIL(2)}`);
  byAction(root, PlanAction.KEEP_CURRENT_PLAN)[0].click();
  assert.deepEqual(shownButtons(root), [PlanAction.BACK_TO_GOAL, PlanAction.USE_GENERATED_PLAN, PlanAction.CANCEL_GOAL]);
  byAction(root, PlanAction.USE_GENERATED_PLAN)[0].click();
  byAction(root, PlanAction.REPLACE_WITH_GENERATED)[0].click();
  assert.deepEqual(page.state.steps().map((step) => step[PlanStepKey.IDENTIFIER]), ['park_1']);
  const undo = byAction(root, PlanAction.UNDO)[0];
  assert.equal(undo.title, `Undo: ${GoalModeText.DESCRIBE}: ${SORTING.title} (${HistoryShortcut.UNDO})`);
  undo.click();
  assert.deepEqual(page.state.document, before);
});

test('a generator that fails shows its message and keeps the goal being edited', async () => {
  const { root, api, page } = await openWithEditors([SORTING]);
  await enterGoalMode(root);
  const pending = handGenerator(api);
  byAction(root, PlanAction.GENERATE_PLAN)[0].click();
  await settled();
  assert.equal(goalStatus(root), GoalModeText.GENERATING);
  assert.equal(byAction(root, PlanAction.GENERATE_PLAN)[0].disabled, true);
  pending[0].reject(new Error('The red cube cannot stand on itself.'));
  await settled();
  assert.equal(goalStatus(root), GoalModeText.NO_PLAN('The red cube cannot stand on itself.'));
  assert.deepEqual(shownButtons(root), [PlanAction.GENERATE_PLAN, PlanAction.CANCEL_GOAL]);
  assert.equal(byAction(root, PlanAction.GENERATE_PLAN)[0].disabled, false);
  assert.equal(page.state.steps().length, 0);
});

test('a generation still running when the mode is cancelled changes nothing', async () => {
  const { root, api, page } = await openWithEditors([SORTING]);
  await enterGoalMode(root);
  const pending = handGenerator(api);
  byAction(root, PlanAction.GENERATE_PLAN)[0].click();
  await settled();
  byAction(root, PlanAction.CANCEL_GOAL)[0].click();
  pending[0].resolve(generatedFrom(page.state.document));
  await settled();
  assert.equal(goalBar(root), undefined);
  assert.equal(page.state.steps().length, 0);
});

test('the editor may hold Generate back with a reason, show progress, and generate itself', async () => {
  const { root, module, api } = await openWithEditors([SORTING]);
  await enterGoalMode(root);
  const [context] = module.opened;
  context.setReady(false, 'Drag a cube first.');
  const generate = byAction(root, PlanAction.GENERATE_PLAN)[0];
  assert.equal(generate.disabled, true);
  assert.equal(generate.title, 'Drag a cube first.');
  context.status('Reading the sentence…');
  assert.equal(goalStatus(root), 'Reading the sentence…');
  context.setReady(true);
  await context.generate();
  assert.equal(api.generations.length, 1);
  assert.deepEqual(await context.ask('arrangement', { a: 1 }), { identity: SORTING.id, route: 'arrangement', body: { a: 1 } });
});

test('an editor that cannot start says so, and Cancel still leaves the mode', async () => {
  const { root } = await openPage('', ({ api }) => {
    api.goalEditorsAnswer = { editors: [SORTING], unloadable: [] };
  }, { importModule: async () => { throw new Error('404 Not Found'); } });
  const errors = [];
  const original = console.error;
  console.error = (...parts) => errors.push(parts);
  await enterGoalMode(root);
  console.error = original;
  assert.equal(goalStatus(root), GoalModeText.NO_START('404 Not Found'));
  assert.equal(errors.length, 1);
  assert.deepEqual(shownButtons(root), [PlanAction.GENERATE_PLAN, PlanAction.CANCEL_GOAL]);
  assert.equal(byAction(root, PlanAction.GENERATE_PLAN)[0].disabled, true);
  byAction(root, PlanAction.CANCEL_GOAL)[0].click();
  assert.equal(goalBar(root), undefined);
});

test('Undo waits while the goal mode is open', async () => {
  const { root } = await openWithEditors([SORTING]);
  block(root, 'park_arms').click();
  await enterGoalMode(root);
  const undo = byAction(root, PlanAction.UNDO)[0];
  assert.equal(undo.disabled, true);
});


// %% syncing with the real world

const syncCube = (identifier, x, y) => ({ [PlannedObjectKey.IDENTIFIER]: identifier, [PlannedObjectKey.MODEL]: `aicor/objects/cubes/${identifier}/model.urdf`, [PlannedObjectKey.POSE]: [x, y, 0.909, 0, 0, 0, 1] });
const SYNC_PLAN = [syncCube('red_cube', 0.55, 0.1), syncCube('yellow_cube', 0.55, 0.2), syncCube('blue_cube', 0.55, 0.3)];

/**
 * What a look reports: the red cube 5 cm away, the yellow one where it was, a green one
 * the plan lacks; the blue one lay in view on a stationary robot's table only.
 */
const SYNC_LOOK = {
  [SceneScanKey.OBJECTS]: [syncCube('red_cube', 0.55, 0.15), syncCube('yellow_cube', 0.55, 0.2), syncCube('blue_cube', 0.55, 0.3), syncCube('green_cube', 0.6, 0.0)],
  [SceneScanKey.GROUNDING]: DetectionGrounding.PERCEIVED,
  [SceneScanKey.UNRECOGNIZED]: 0,
  [SceneScanKey.SEEN]: ['red_cube', 'yellow_cube', 'green_cube'],
  [SceneScanKey.IN_VIEW]: ['red_cube', 'yellow_cube'],
};

/**
 * Open the page for Tracy's profile declaring how it syncs, its robot run mode on the
 * real robot when attached, holding the three cubes.
 */
async function syncingPage(sync, attached = true) {
  const opened = await openPage('', ({ api }) => {
    profileRunning(attached ? { [RunMode.ROBOT]: ExecutorKind.REAL } : { [RunMode.SIMULATE]: ExecutorKind.PHYSICS })({ api });
    api.catalogAnswer[PlanBuilderCatalogKey.PROFILE][RobotProfileKey.SYNC] = sync;
    api.scanAnswer = structuredClone(SYNC_LOOK);
  }, { robot: false });
  opened.page.edit(() => opened.page.state.replaceObjects(structuredClone(SYNC_PLAN)));
  opened.clock.now = Date.parse('2026-11-28T14:02:00Z');
  return opened;
}

const syncButton = (root) => byAction(root, PlanAction.SYNC_OBJECTS)[0];
const syncConfirm = (root) => root.findAll((element) => element.className === 'sync-confirm')[0];
const shownText = (element) => [element, ...element.findAll(() => true)].map((each) => (each.children?.length ? '' : each.textContent ?? '')).join('');
const objectIds = (page) => page.state.objects().map((item) => item[PlannedObjectKey.IDENTIFIER]);

test('in simulation a profile declaring a sync offers neither a scan nor a look: Add object is the sync', async () => {
  for (const sync of [RobotSync.WORKSPACE, RobotSync.VIEW]) {
    const { root } = await syncingPage(sync, false);
    assert.equal(syncButton(root).hidden, true);
    assert.equal(scanButton(root).hidden, true);
    assert.equal(byAction(root, PlanAction.ADD_OBJECT).length, 1);
  }
});

test('a profile declaring no sync keeps Scan scene and offers no sync', async () => {
  const { root } = await openPage('', profileRunning({ [RunMode.ROBOT]: ExecutorKind.REAL }), { robot: false });
  assert.equal(scanButton(root).hidden, false);
  assert.equal(syncButton(root).hidden, true);
});

test('attached to a stationary robot the objects offer Scan the workspace beside Add object', async () => {
  const { root } = await syncingPage(RobotSync.WORKSPACE);
  const button = syncButton(root);
  assert.equal(button.hidden, false);
  assert.equal(button.textContent, 'Scan the workspace');
  assert.equal(button.parentElement, byAction(root, PlanAction.ADD_OBJECT)[0].parentElement);
  assert.equal(scanButton(root).hidden, true);
});

test('a scan of the workspace asks first, listing what is added, moved and gone, and changes nothing yet', async () => {
  const { root, page, api } = await syncingPage(RobotSync.WORKSPACE);
  syncButton(root).click();
  await settled();
  assert.equal(api.scanned.length, 1);
  const confirm = syncConfirm(root);
  assert.equal(confirm.hidden, false);
  assert.match(shownText(confirm), /Replace the objects with what Tracy sees\?/);
  assert.match(shownText(confirm), /Added: green_cube/);
  assert.match(shownText(confirm), /Moved: red_cube \(5 cm\)/);
  assert.match(shownText(confirm), /Gone: blue_cube/);
  assert.doesNotMatch(shownText(confirm), /yellow_cube/);
  assert.deepEqual(objectIds(page), ['red_cube', 'yellow_cube', 'blue_cube']);
});

test('applying a scan of the workspace replaces the objects in one step that Undo takes back', async () => {
  const { root, page } = await syncingPage(RobotSync.WORKSPACE);
  syncButton(root).click();
  await settled();
  byAction(root, PlanAction.APPLY_SYNC)[0].click();
  assert.deepEqual(objectIds(page), ['red_cube', 'yellow_cube', 'green_cube']);
  assert.deepEqual(page.state.objects()[0][PlannedObjectKey.POSE], [0.55, 0.15, 0.909, 0, 0, 0, 1]);
  assert.equal(syncConfirm(root).hidden, true);
  assert.equal(headline(root), 'Objects updated: 1 added, 1 moved, 1 gone.');
  byAction(root, PlanAction.UNDO)[0].click();
  assert.deepEqual(page.state.objects(), SYNC_PLAN);
});

test('keeping the current objects leaves the plan as it was', async () => {
  const { root, page } = await syncingPage(RobotSync.WORKSPACE);
  syncButton(root).click();
  await settled();
  byAction(root, PlanAction.KEEP_OBJECTS)[0].click();
  assert.deepEqual(page.state.objects(), SYNC_PLAN);
  assert.equal(syncConfirm(root).hidden, true);
  assert.equal(headline(root), SyncText.KEPT_CURRENT);
});

test('a scan whose camera does not see the workspace changes nothing and says so', async () => {
  const { root, page, api } = await syncingPage(RobotSync.WORKSPACE);
  api.scanAnswer[SceneScanKey.GROUNDING] = DetectionGrounding.ASSUMED;
  syncButton(root).click();
  await settled();
  assert.equal(syncConfirm(root).hidden, true);
  assert.deepEqual(page.state.objects(), SYNC_PLAN);
  assert.equal(headline(root), SyncText.NOT_IN_VIEW);
  assert.equal(flow(root).dataset.tone, 'warning');
});

test('a scan that sees everything where the plan has it asks nothing', async () => {
  const { root, page, api } = await syncingPage(RobotSync.WORKSPACE);
  api.scanAnswer = { ...api.scanAnswer, [SceneScanKey.OBJECTS]: structuredClone(SYNC_PLAN), [SceneScanKey.SEEN]: ['red_cube', 'yellow_cube', 'blue_cube'] };
  syncButton(root).click();
  await settled();
  assert.equal(syncConfirm(root).hidden, true);
  assert.deepEqual(page.state.objects(), SYNC_PLAN);
  assert.equal(headline(root), SyncText.unchanged(RobotSync.WORKSPACE));
});

test('objects changed while the changes were shown are not overwritten', async () => {
  const { root, page } = await syncingPage(RobotSync.WORKSPACE);
  syncButton(root).click();
  await settled();
  page.edit(() => page.state.removeObject('yellow_cube'));
  byAction(root, PlanAction.APPLY_SYNC)[0].click();
  assert.deepEqual(objectIds(page), ['red_cube', 'blue_cube']);
  assert.equal(headline(root), SyncText.CHANGED_MEANWHILE);
});

test('no scan of the workspace starts while a plan runs, and one refused says why', async () => {
  const { root, api } = await syncingPage(RobotSync.WORKSPACE);
  api.status = { [RunStatusKey.STATE]: RunState.RUNNING, [RunStatusKey.MODE]: RunMode.ROBOT };
  api.scan = async () => {
    throw new RequestRefused(409, "A 'robot' run is in progress; scan once it ends or is stopped.");
  };
  syncButton(root).click();
  await settled();
  await settled();
  assert.equal(headline(root), "A 'robot' run is in progress; scan once it ends or is stopped.");
  assert.equal(syncConfirm(root).hidden, true);
});

test('attached to a mobile robot, Look from here updates what is in view and keeps the rest as last seen', async () => {
  const { root, page, scene } = await syncingPage(RobotSync.VIEW);
  assert.equal(syncButton(root).textContent, 'Look from here');
  syncButton(root).click();
  await settled();
  const confirm = syncConfirm(root);
  assert.match(shownText(confirm), /Update the objects Tracy sees from here\?/);
  assert.match(shownText(confirm), /Out of view, kept: blue_cube/);
  assert.doesNotMatch(shownText(confirm), /Gone/);
  byAction(root, PlanAction.APPLY_SYNC)[0].click();
  assert.deepEqual(objectIds(page), ['red_cube', 'yellow_cube', 'blue_cube', 'green_cube']);
  const seen = Object.fromEntries(page.state.objects().map((item) => [item[PlannedObjectKey.IDENTIFIER], item[PlannedObjectKey.LAST_SEEN] ?? null]));
  assert.deepEqual(seen, { red_cube: '2026-11-28T14:02:00.000Z', yellow_cube: '2026-11-28T14:02:00.000Z', blue_cube: null, green_cube: '2026-11-28T14:02:00.000Z' });
  const notes = root.findAll((element) => element.className === 'last-seen').map((element) => element.parentElement.dataset.object);
  assert.deepEqual(notes, ['red_cube', 'yellow_cube', 'green_cube']);
  assert.deepEqual([...scene().shown.live.unseen], []);
});

test('an object out of view in the next look keeps its last-seen time and is drawn faded', async () => {
  const { root, page, scene, clock, api } = await syncingPage(RobotSync.VIEW);
  syncButton(root).click();
  await settled();
  byAction(root, PlanAction.APPLY_SYNC)[0].click();
  clock.now = Date.parse('2026-11-28T14:10:00Z');
  api.scanAnswer = { ...api.scanAnswer, [SceneScanKey.OBJECTS]: structuredClone(page.state.objects()), [SceneScanKey.SEEN]: ['green_cube'], [SceneScanKey.IN_VIEW]: ['green_cube'] };
  syncButton(root).click();
  await settled();
  assert.equal(syncConfirm(root).hidden, true);
  const red = page.state.objects()[0];
  assert.equal(red[PlannedObjectKey.LAST_SEEN], '2026-11-28T14:02:00.000Z');
  assert.deepEqual([...scene().shown.live.unseen].sort(), ['red_cube', 'yellow_cube']);
  assert.deepEqual([...unseenInLatestLook(page.state.objects())].sort(), ['red_cube', 'yellow_cube']);
});

// %% the update stream

/**
 * An `EventSource` the test drives as the viewer's update stream.
 */
class FakeSource extends EventTarget {
  constructor(url) {
    super();
    this.url = url;
    this.readyState = 0;
    this.closed = false;
  }

  opened() {
    this.readyState = 1;
    this.dispatchEvent(new Event('open'));
  }

  send(topic, value) {
    this.dispatchEvent(new MessageEvent(topic, { data: JSON.stringify(value) }));
  }

  dropped() {
    this.readyState = 0;
    this.dispatchEvent(new Event('error'));
  }

  close() {
    this.closed = true;
  }
}

/**
 * Open the page with an update stream the test drives, and open the stream.
 * @returns {Promise<Object>} The opened page, with `sources` (every stream the page
 *   connected, the newest last) and `asked` (how often each route was asked for).
 */
async function openStreamedPage() {
  const sources = [];
  const updates = new UpdateStream({ open: (url) => { const source = new FakeSource(url); sources.push(source); return source; }, timers: { setTimeout: () => 0, clearTimeout: () => {} }, base: 'http://viewer/' });
  const asked = { run: 0, posture: 0, robots: 0 };
  const opened = await openPage('', ({ api }) => {
    const runStatus = api.runStatus.bind(api);
    const posture = api.posture.bind(api);
    api.runStatus = async () => { asked.run += 1; return runStatus(); };
    api.posture = async () => { asked.posture += 1; return posture(); };
  }, { updates });
  const robots = opened.live.robots.bind(opened.live);
  opened.live.robots = async () => { asked.robots += 1; return robots(); };
  const stream = () => sources.at(-1);
  const result = { ...opened, updates, sources, stream, asked };
  await connected(result);
  return result;
}

/**
 * Open the page's newest stream and send what the viewer sends at once: the run, the
 * posture and the layouts.
 * @param {Object} opened The opened page.
 */
async function connected(opened) {
  const { api, stream, page } = opened;
  stream().opened();
  stream().send(BuilderTopic.RUN, api.status);
  stream().send(BuilderTopic.POSTURE, { [RobotPostureKey.JOINT_POSITIONS]: {} });
  stream().send(BuilderTopic.LAYOUTS, page.state.catalog[PlanBuilderCatalogKey.LAYOUTS] ?? []);
  await settled();
}

/**
 * Push what the test's live world holds now, as the viewer does once a run publishes.
 * @param {Object} opened The opened page.
 */
async function pushWorld(opened) {
  const { live, stream } = opened;
  const answers = { [LiveRoute.INFO]: live.world.info, [LiveRoute.OBJECTS]: live.world.objects, [LiveRoute.CAPTURED_OBJECTS]: live.world.captured, [LiveRoute.ROBOTS]: live.world.robots, [LiveRoute.PLAN]: live.planAnswer, [LiveRoute.SURFACES]: live.world.surfaces };
  for (const [route, value] of Object.entries(answers)) stream().send(liveTopic(BuilderTopic.LIVE, route), value);
  await settled();
}

test('with the update stream open, the page asks for nothing and shows each run as it is pushed', async () => {
  const opened = await openStreamedPage();
  const { root, timer, api, asked, stream } = opened;
  assert.equal(opened.updates.state, StreamState.OPEN);
  assert.equal(timer.callbacks.size, 0);
  assert.match(stream().url, /plan-builder%2Frun/);
  assert.doesNotMatch(stream().url, /plan-builder%2Flive/);
  await addMilk(root);
  block(root, 'park_arms').click();
  byAction(root, PlanAction.PERFORM)[0].click();
  await settled();
  stream().send(BuilderTopic.RUN, api.status);
  await settled();
  assert.match(headline(root), /^Simulation: /);
  // the run publishes its world, which the page follows in a stream of its own
  await connected(opened);
  await pushWorld(opened);
  const before = { ...asked };
  api.status = { ...api.status, [RunStatusKey.STATE]: RunState.FINISHED };
  stream().send(BuilderTopic.RUN, api.status);
  await settled();
  assert.doesNotMatch(headline(root), /^Simulation: /);
  await connected(opened);
  assert.deepEqual(asked, before);
  assert.equal(timer.callbacks.size, 0);
});

test('when the update stream drops, the page asks again until it is open again', async () => {
  const { timer, stream } = await openStreamedPage();
  stream().dropped();
  assert.deepEqual(pollIntervals(timer), [IDLE_POLL_INTERVAL]);
  assert.ok([...timer.intervals.values()].includes(PollInterval.STATE));
  stream().opened();
  assert.equal(timer.callbacks.size, 0);
});

test('while a run publishes its world, the page follows the world in the stream and moves what is pushed', async () => {
  const opened = await openStreamedPage();
  const { root, page, api, live, asked, stream, sources, scene } = opened;
  await addMilk(root);
  byAction(root, PlanAction.PERFORM)[0].click();
  await settled();
  stream().send(BuilderTopic.RUN, api.status);
  await settled();
  // the page follows the run's world from now on, in a stream of its own
  assert.equal(sources.length, 2);
  assert.match(stream().url, /plan-builder%2Flive%2Frobots/);
  await connected(opened);
  await pushWorld(opened);
  const robotsAsked = asked.robots;
  const moved = structuredClone(live.world);
  moved.robots.robots[0].jointPositions = { 'robot_1/torso_lift_joint': 0.1 };
  stream().send(liveTopic(BuilderTopic.LIVE, LiveRoute.ROBOTS), moved.robots);
  await settled();
  const robot = page.state.activeRobot()[PlannedRobotKey.IDENTIFIER];
  assert.deepEqual(scene().shown.live.postures.get(robot), moved.robots.robots[0].jointPositions);
  assert.equal(asked.robots, robotsAsked);
  // the run over, the world is no longer followed
  api.status = { ...api.status, [RunStatusKey.STATE]: RunState.FINISHED };
  stream().send(BuilderTopic.RUN, api.status);
  await settled();
  assert.doesNotMatch(stream().url, /plan-builder%2Flive/);
});

test('a run pushed while the page reads the one before is shown once that one is read', async () => {
  const opened = await openStreamedPage();
  const { root, api, stream } = opened;
  await addMilk(root);
  block(root, 'park_arms').click();
  byAction(root, PlanAction.PERFORM)[0].click();
  await settled();
  // two values in a row, the second while the first is still being shown
  const running = api.status;
  api.status = { ...running, [RunStatusKey.STATE]: RunState.FINISHED };
  stream().send(BuilderTopic.RUN, running);
  stream().send(BuilderTopic.RUN, api.status);
  await settled();
  await settled();
  assert.doesNotMatch(headline(root), /^Simulation: /);
});

test('furniture another page moved is shown where it now stands', async () => {
  const opened = await openStreamedPage();
  const { page, stream, scene } = opened;
  const environment = page.state.field(PlanKey.ENVIRONMENT);
  const shown = scene().environments.length;
  stream().send(BuilderTopic.LAYOUTS, page.state.catalog[PlanBuilderCatalogKey.LAYOUTS] ?? []);
  await settled();
  assert.equal(scene().environments.length, shown);
  const moved = { environment, bodies: [{ body: 'Table__table', pose: [1, 0.3, 0, 0, 0, 0, 1] }] };
  stream().send(BuilderTopic.LAYOUTS, [moved]);
  await settled();
  // the shown environment's furniture moves in place, nothing is loaded again
  assert.equal(scene().environments.length, shown);
  assert.deepEqual(scene().arranged.at(-1), { name: environment, before: null, after: moved });
});

// %% the plan an agent works on

const agentNote = (root) => root.findAll((element) => element.className === 'agent-note')[0];

/**
 * @param {Object} page The page.
 * @param {string} name The agent's plan's name.
 * @returns {Object} A plan an agent made: the page's plan under another name.
 */
const agentPlanFrom = (page, name = 'agent_kitting') => ({ ...structuredClone(page.state.document), [PlanKey.NAME]: name });

/**
 * @returns {Object} A `SharedPlan` an agent shared.
 */
const sharedByAgent = (version, plan, validation = undefined) => ({
  [SharedPlanKey.VERSION]: version,
  [SharedPlanKey.PLAN]: plan,
  [SharedPlanKey.AUTHOR]: SharedPlanAuthor.AGENT,
  ...(validation ? { [SharedPlanKey.VALIDATION]: validation } : {}),
});

/**
 * Open a streamed page whose saved plan parks the arms, picks an object up and places
 * it, and push the agent's copy of it under another name.
 * @returns {Promise<Object>} The opened page, with the agent's `plan`.
 */
async function showingAgentPlan() {
  const opened = await openStreamedPage();
  const { root, page, stream } = opened;
  await pickObject(root);
  for (const action of ['park_arms', 'pick_up', 'place']) block(root, action).click();
  byAction(root, PlanAction.SAVE)[0].click();
  await settled();
  const plan = agentPlanFrom(page);
  stream().send(BuilderTopic.SHARED_PLAN, sharedByAgent(1, plan));
  await settled();
  return { ...opened, plan };
}

test('a plan an agent shares shows at once, with a note, and starts nothing', async () => {
  const { root, page, api, plan } = await showingAgentPlan();

  assert.equal(page.state.field(PlanKey.NAME), plan[PlanKey.NAME]);
  assert.equal(page.state.steps().length, 3);
  assert.equal(agentNote(root).hidden, false);
  assert.equal(agentNote(root).textContent, AgentText.EDITING);
  assert.equal(confirmation(root).hidden, true);
  assert.deepEqual([api.runs, api.validated, api.shares ?? []], [[], [], []]);
});

test('each change the agent shares next replaces the plan shown', async () => {
  const { page, stream, plan } = await showingAgentPlan();
  const changed = { ...plan, [PlanKey.TASK]: 'Carry it further.' };

  stream().send(BuilderTopic.SHARED_PLAN, sharedByAgent(2, changed));
  await settled();

  assert.equal(page.state.field(PlanKey.TASK), 'Carry it further.');
});

test('a plan an agent shared before the page opened is not shown', async () => {
  const sources = [];
  const updates = new UpdateStream({ open: (url) => { const source = new FakeSource(url); sources.push(source); return source; }, timers: { setTimeout: () => 0, clearTimeout: () => {} }, base: 'http://viewer/' });
  const earlier = sharedByAgent(4, { [PlanKey.NAME]: 'earlier', [PlanKey.ROBOTS]: [] });
  const { root, page } = await openPage('', ({ api }) => { api.shared = earlier; }, { updates });
  sources.at(-1).opened();
  sources.at(-1).send(BuilderTopic.SHARED_PLAN, earlier);
  await settled();

  assert.notEqual(page.state.field(PlanKey.NAME), 'earlier');
  assert.equal(agentNote(root).hidden, true);
});

test('with unsaved changes of the person, the page asks before it takes the agent\'s plan', async () => {
  const { root, page, stream, api, plan } = await showingAgentPlan();
  block(root, 'park_arms').click();
  await settled();
  const mine = structuredClone(page.state.document);
  const changed = { ...plan, [PlanKey.TASK]: 'Carry it further.' };

  stream().send(BuilderTopic.SHARED_PLAN, sharedByAgent(2, changed));
  await settled();

  assert.deepEqual(page.state.document, mine);
  assert.equal(confirmation(root).hidden, false);
  assert.match(confirmation(root).innerText, /An agent changed this plan, and your changes are not saved\./);
  assert.equal(byAction(root, PlanAction.KEEP_PLAN)[0].textContent, AgentText.KEEP);
  assert.equal(byAction(root, PlanAction.REPLACE_PLAN)[0].textContent, AgentText.TAKE);
  byAction(root, PlanAction.REPLACE_PLAN)[0].click();
  await settled();
  assert.equal(page.state.field(PlanKey.TASK), 'Carry it further.');
  assert.equal(confirmation(root).hidden, true);
  // the person's own questions keep their own words
  block(root, 'park_arms').click();
  byAction(root, PlanAction.NEW)[0].click();
  assert.equal(byAction(root, PlanAction.KEEP_PLAN)[0].textContent, 'Keep editing');
  // the person's edit before and the one after taking the agent's plan
  assert.equal(api.shares.length, 2);
});

test('keeping the person\'s plan shares it back, so the agent works on it next', async () => {
  const { root, page, stream, api, plan } = await showingAgentPlan();
  block(root, 'park_arms').click();
  await settled();
  const sharedBefore = api.shares.length;
  stream().send(BuilderTopic.SHARED_PLAN, sharedByAgent(2, { ...plan, [PlanKey.TASK]: 'Carry it further.' }));
  await settled();
  assert.equal(api.shares.length, sharedBefore);

  byAction(root, PlanAction.KEEP_PLAN)[0].click();
  await settled();

  assert.equal(page.state.steps().length, 4);
  assert.equal(api.shares.length, sharedBefore + 1);
  assert.deepEqual(api.shares.at(-1).plan, page.state.document);
});

test('the person\'s edits of the agent\'s plan are shared back, each once', async () => {
  const { root, page, api } = await showingAgentPlan();

  block(root, 'park_arms').click();
  await settled();
  page.render();

  assert.equal(api.shares.length, 1);
  assert.deepEqual(api.shares[0].plan, page.state.document);
  assert.equal(api.shares[0].identifier, null);
});

test('a page that never showed an agent\'s plan shares nothing', async () => {
  const { root, api } = await openStreamedPage();
  await addMilk(root);
  block(root, 'park_arms').click();
  await settled();

  assert.equal(api.shares, undefined);
});

/**
 * @returns {Object} The latest validation of a shared plan.
 */
const sharedValidation = (since, ended = {}) => ({ [SharedValidationKey.RUNNING]: Object.keys(ended).length === 0, [SharedValidationKey.SINCE]: since, ...ended });

test('an agent\'s validation of the plan shown plays as if the person pressed Validate', async () => {
  const { root, page, stream, scene, plan, api } = await showingAgentPlan();

  stream().send(BuilderTopic.SHARED_PLAN, sharedByAgent(1, plan, sharedValidation(6)));
  await settled();
  assert.equal(page.busy(), true);
  assert.equal(validateButton(root).dataset.busy, 'true');
  stream().send(BuilderTopic.VALIDATION_PREVIEW, validationPreview(7, true, [1, 2]));
  await settled();
  assert.deepEqual(motionSteps(scene()), [1, 2]);

  const report = await api.validate(page.state.document);
  stream().send(BuilderTopic.SHARED_PLAN, sharedByAgent(1, plan, sharedValidation(6, { [SharedValidationKey.REPORT]: report })));
  await settled();
  await settled();

  assert.equal(page.busy(), false);
  assert.deepEqual(page.validatedReport(), report);
  assert.equal(flow(root).dataset.tone, 'success');
  assert.equal(scene().previewEnded, true);
});

test('an agent\'s refused validation shows why, as the person\'s would', async () => {
  const { root, page, stream, plan } = await showingAgentPlan();

  stream().send(BuilderTopic.SHARED_PLAN, sharedByAgent(1, plan, sharedValidation(6, { [SharedValidationKey.REFUSAL]: 'A plan runs.' })));
  await settled();
  await settled();

  assert.equal(page.busy(), false);
  assert.equal(page.validatedReport(), null);
  assert.equal(flow(root).dataset.tone, 'error');
  assert.match(flow(root).innerText, /A plan runs\./);
});

test('an agent\'s validation of another plan than the one shown is not followed', async () => {
  const { root, page, stream, plan } = await showingAgentPlan();
  block(root, 'park_arms').click();
  await settled();

  stream().send(BuilderTopic.SHARED_PLAN, sharedByAgent(1, plan, sharedValidation(6)));
  await settled();

  assert.equal(page.busy(), false);
});

test('an agent\'s simulation shows as a run, and the page\'s Stop stops it', async () => {
  const { root, stream, api } = await showingAgentPlan();

  api.status = { [RunStatusKey.STATE]: RunState.RUNNING, [RunStatusKey.MODE]: RunMode.PERFORM, [RunStatusKey.LOG]: 'building the world' };
  stream().send(BuilderTopic.RUN, api.status);
  await settled();
  assert.match(headline(root), /^Simulation: /);
  const stop = byAction(root, PlanAction.STOP)[0];
  assert.equal(stop.disabled, false);
  stop.click();
  await settled();

  assert.equal(api.stopped, 1);
  assert.deepEqual(api.runs, []);
});

test('without the update stream, the page asks for the shared plan with the run', async () => {
  const opened = await pickAndPlace();
  const { root, page, api, timer } = opened;
  byAction(root, PlanAction.SAVE)[0].click();
  await settled();
  api.shared = sharedByAgent(1, agentPlanFrom(page));

  await timer.tickEvery(IDLE_POLL_INTERVAL);
  await settled();

  assert.equal(page.state.field(PlanKey.NAME), 'agent_kitting');
});
