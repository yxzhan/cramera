import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ExecutorKind, PlanBuilderCatalogKey, PlanBuilderName, PlanBuilderRoute, RobotProfileKey, RobotSync, RunMode, RunStatusKey, SceneStagingKey, ViewerRoute } from 'cramera-viewer/protocol.js';
import { EventBus } from 'cramera-viewer/core/event-bus.js';
import { PanelHost } from 'cramera-viewer/panels/panel-host.js';
import { WorldOffers } from 'cramera-viewer/app/plugin-modules.js';
import { ViewerApi } from 'cramera-viewer/core/viewer-api.js';
import { register, NEXT_STEP_TEXT } from '../../src/cramera_plan_builder/web/index.js';
import { jointRange, partLabel, RobotPanel } from '../../src/cramera_plan_builder/web/robot-panel.js';
import { PartKey, RobotKey, SceneKey, Serving, SkillKey, ViewerEvent, ViewerInfoKey } from 'cramera-viewer/protocol.js';
import { FakeDocument } from 'cramera-testing/fake-document.mjs';
import { FakeFetch } from './support/fake-fetch.mjs';

const VIEWER = 'http://localhost:8711/';
const route = (path) => `${VIEWER}${ViewerRoute.PLUGIN_API.slice(1)}${PlanBuilderName.PLUGIN}/${path}`;
const LIVE = 'http://127.0.0.1:8765';

/**
 * @param {Object<string, *>} answers The plan builder's answers.
 * @returns {{worlds: WorldOffers, fetch: FakeFetch, actions: Object}} The plugin registered on a scene page.
 */
function sceneWith(answers, info = {}) {
  const document = new FakeDocument();
  const fetch = new FakeFetch(answers);
  const worlds = new WorldOffers();
  const actions = document.createElement('div');
  const context = { bus: new EventBus(), panels: new PanelHost(document.createElement('aside')), api: new ViewerApi(fetch.fetch, VIEWER), worlds, actions, info };
  register(context, document, fetch.fetch);
  return { worlds, fetch, actions };
}

const profiled = { [PlanBuilderCatalogKey.PROFILE]: { [RobotProfileKey.LABEL]: 'Tracy' } };
const staged = (mode) => ({ [SceneStagingKey.LIVE_URL]: LIVE, [SceneStagingKey.RUN]: { [RunStatusKey.STATE]: 'running', [RunStatusKey.MODE]: mode } });

test('the scene page is offered the robot profile\'s twin, staged as a live scene', async () => {
  const { worlds, fetch } = sceneWith({ [route(PlanBuilderRoute.CATALOG)]: profiled, [route(PlanBuilderRoute.SCENE)]: staged(RunMode.STAGE) });
  const world = await worlds.first();
  assert.equal(world.address, LIVE);
  assert.match(world.waiting, /Tracy/);
  assert.match(world.following, /Nothing moves/);
  assert.equal(world.badged, false);
  assert.equal(fetch.sentTo(route(PlanBuilderRoute.SCENE))[0].method, 'POST');
});

test('the twin is followed only once its world is published, so the page asks no publisher still building it', async () => {
  const published = [false, false, true];
  const { worlds, fetch } = sceneWith({
    [route(PlanBuilderRoute.CATALOG)]: profiled,
    [route(PlanBuilderRoute.SCENE)]: { ...staged(RunMode.STAGE), [SceneStagingKey.RUN]: { ...staged(RunMode.STAGE)[SceneStagingKey.RUN], [RunStatusKey.PUBLISHED]: false } },
    [route(PlanBuilderRoute.RUN)]: () => ({ [RunStatusKey.STATE]: 'running', [RunStatusKey.MODE]: RunMode.STAGE, [RunStatusKey.PUBLISHED]: published.shift() ?? true }),
  });
  const world = await worlds.first();
  await world.published();
  assert.equal(fetch.sentTo(route(PlanBuilderRoute.RUN)).length, 3);
  assert.equal(fetch.requests.some((request) => request.url.startsWith(LIVE)), false);
});

test('a twin whose demo ended is not waited for', async () => {
  const { worlds, fetch } = sceneWith({
    [route(PlanBuilderRoute.CATALOG)]: profiled,
    [route(PlanBuilderRoute.SCENE)]: { ...staged(RunMode.STAGE), [SceneStagingKey.RUN]: { ...staged(RunMode.STAGE)[SceneStagingKey.RUN], [RunStatusKey.PUBLISHED]: false } },
    [route(PlanBuilderRoute.RUN)]: { [RunStatusKey.STATE]: 'failed', [RunStatusKey.MODE]: RunMode.STAGE },
  });
  const world = await worlds.first();
  await world.published();
  assert.equal(fetch.sentTo(route(PlanBuilderRoute.RUN)).length, 1);
});

/**
 * @param {string|undefined} sync How the profile's robot syncs, or undefined for none.
 * @returns {Object} The catalog of Tracy's profile attached to the real robot.
 */
const attached = (sync) => ({ [PlanBuilderCatalogKey.PROFILE]: { [RobotProfileKey.LABEL]: 'Tracy', [RobotProfileKey.EXECUTORS]: { [RunMode.ROBOT]: ExecutorKind.REAL }, ...(sync ? { [RobotProfileKey.SYNC]: sync } : {}) } });

test('attached to the real robot the twin holds no objects yet, and the page says where to sync them', async () => {
  const cases = [
    [RobotSync.WORKSPACE, /No objects yet: scan the workspace in the Plan Builder\./],
    [RobotSync.VIEW, /No objects yet: use Look from here in the Plan Builder\./],
    [undefined, /No objects are shown: the real robot's camera finds them when a plan runs\./],
  ];
  for (const [sync, said] of cases) {
    const { worlds } = sceneWith({ [route(PlanBuilderRoute.CATALOG)]: attached(sync), [route(PlanBuilderRoute.SCENE)]: staged(RunMode.STAGE) });
    const world = await worlds.first();
    assert.match(world.following, said);
    assert.match(world.following, /^Tracy and its world/);
  }
});

test('in simulation the twin shows its objects and says nothing of syncing', async () => {
  const { worlds } = sceneWith({ [route(PlanBuilderRoute.CATALOG)]: { [PlanBuilderCatalogKey.PROFILE]: { [RobotProfileKey.LABEL]: 'Tracy', [RobotProfileKey.SYNC]: RobotSync.WORKSPACE } }, [route(PlanBuilderRoute.SCENE)]: staged(RunMode.STAGE) });
  const world = await worlds.first();
  assert.doesNotMatch(world.following, /No objects/);
});

test('while a plan runs the scene page follows its world and says so', async () => {
  const { worlds } = sceneWith({ [route(PlanBuilderRoute.CATALOG)]: profiled, [route(PlanBuilderRoute.SCENE)]: staged(RunMode.SIMULATE) });
  const world = await worlds.first();
  assert.match(world.following, /run started in the Plan Builder/);
  assert.equal(world.badged, true);
});

test('without a robot profile nothing is staged and the scene page shows its scenes', async () => {
  const { worlds, fetch } = sceneWith({ [route(PlanBuilderRoute.CATALOG)]: { [PlanBuilderCatalogKey.PROFILE]: null } });
  assert.equal(await worlds.first(), null);
  assert.deepEqual(fetch.sentTo(route(PlanBuilderRoute.SCENE)), []);
});

test('a static site offers no twin and asks the plan builder nothing', async () => {
  const { worlds, fetch } = sceneWith({}, { [ViewerInfoKey.SERVING]: Serving.STATIC });
  assert.equal(await worlds.first(), null);
  assert.deepEqual(fetch.requests, []);
});

test('the scene page offers building a plan as its next step', () => {
  const { actions } = sceneWith({ [route(PlanBuilderRoute.CATALOG)]: profiled });
  const [link] = actions.children;
  assert.equal(link.textContent, NEXT_STEP_TEXT);
  assert.ok(link.href.endsWith('builder.html'));
  assert.ok(link.className.includes('primary'));
});

// %% the Robot panel

const SKILLS = [{ [SkillKey.LABEL]: 'Park arms', [SkillKey.DOCUMENTATION]: 'Moves both arms into their parking pose.' }, { [SkillKey.LABEL]: 'Pick' }];
const PARTS = [{ [PartKey.NAME]: 'TracyLeftArm', [PartKey.ROLE]: 'arm', [PartKey.SIDE]: 'left', [PartKey.LINKS]: ['left_shoulder', 'left_wrist'] }, { [PartKey.NAME]: 'Gripper', [PartKey.ROLE]: 'end_effector', [PartKey.LINKS]: ['finger'] }];
const link = (name) => ({ isURDFLink: true, urdfName: name });
const MODEL = {
  joints: {
    base: { urdfName: 'base', jointType: 'fixed', children: [link('table')] },
    shoulder: { urdfName: 'left_shoulder_pan_joint', jointType: 'revolute', limit: { lower: -Math.PI, upper: Math.PI }, children: [link('left_shoulder')] },
    finger: { urdfName: 'finger_joint', jointType: 'prismatic', limit: { lower: 0, upper: 0.04 }, children: [link('finger')] },
  },
};
const SCENE = { description: { [SceneKey.ROBOT]: { [RobotKey.NAME]: 'tracy', [RobotKey.PART_ANNOTATIONS]: PARTS } }, models: { robotModels: () => [MODEL] } };

const texts = (element, tag) => element.findAll((child) => child.tagName === tag.toUpperCase()).map((child) => child.textContent);

test('the Robot panel lists the profile\'s skills in its words, the robot\'s parts and its movable joints', () => {
  const document = new FakeDocument();
  const panel = new RobotPanel(document, new EventBus());
  assert.deepEqual(texts(panel.element, 'p'), ['No robot is shown yet.']);
  panel.showProfile({ [RobotProfileKey.LABEL]: 'Tracy', [RobotProfileKey.SKILLS]: SKILLS });
  panel.showScene(SCENE);
  assert.deepEqual(texts(panel.element, 'h2'), ['Tracy']);
  assert.deepEqual(texts(panel.element, 'strong'), ['Park arms', 'Pick']);
  assert.ok(texts(panel.element, 'span').includes('Moves both arms into their parking pose.'));
  assert.deepEqual(texts(panel.element, 'summary'), ['Joints (2)']);
  assert.deepEqual(texts(panel.element, 'button'), ['Left arm', 'Gripper', 'left_shoulder_pan_joint', 'finger_joint']);
});

test('pressing a part or a joint lights it up in the 3D view and leaves the camera alone', () => {
  const document = new FakeDocument();
  const bus = new EventBus();
  const lit = [];
  const framed = [];
  bus.subscribe(ViewerEvent.ENTITY_HIGHLIGHTED, (keys) => lit.push(keys));
  bus.subscribe(ViewerEvent.FOCUS_REQUESTED, (keys) => framed.push(keys));
  const panel = new RobotPanel(document, bus);
  bus.publish(ViewerEvent.SCENE_LOADED, SCENE);
  const buttons = panel.element.findAll((child) => child.tagName === 'BUTTON');
  buttons[0].click();
  buttons[2].click();
  assert.deepEqual(lit, [['TracyLeftArm'], ['left_shoulder']]);
  assert.deepEqual(framed, []);
});

test('parts and joint ranges are worded for people', () => {
  assert.equal(partLabel(PARTS[0]), 'Left arm');
  assert.equal(partLabel(PARTS[1]), 'Gripper');
  assert.equal(jointRange(MODEL.joints.shoulder), '-180° to 180°');
  assert.equal(jointRange(MODEL.joints.finger), '0 to 40 mm');
  assert.equal(jointRange({ jointType: 'continuous' }), '');
});
