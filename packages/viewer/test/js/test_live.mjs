import { test } from 'node:test';
import assert from 'node:assert/strict';

import { Application, PageElements } from '../../src/cramera/web/app/application.js';
import { BUSY_CLASS } from '../../src/cramera/web/core/busy.js';
import { EventBus } from '../../src/cramera/web/core/event-bus.js';
import { RequestFailed } from '../../src/cramera/web/core/viewer-api.js';
import { liveAddressOf, sceneOf, withLive } from '../../src/cramera/web/core/scene-address.js';
import { LiveClient, readAddressOf, topicPrefixOf } from '../../src/cramera/web/live/live-client.js';
import { IdleInterval, LiveListener, LiveSession, PollInterval, REST_AFTER } from '../../src/cramera/web/live/live-session.js';
import { DEFAULT_LIVE_ADDRESS, LiveActions, LiveBadge, LiveBadgeState, LivePanel, MarkerNote, offeredText, recordingText } from '../../src/cramera/web/panels/live-panel.js';
import { MarkerNamespace } from '../../src/cramera/web/scene/debug-markers.js';
import {
  Capability,
  CollisionChecksKey,
  DetectedEventsKey,
  LiveInfoKey,
  LiveRoute,
  LiveSceneKey,
  LiveStateKey,
  MarkerOverlayKey,
  MarkerTopicRequestKey,
  MarkerTopicsKey,
  PageState,
  PageStateAttribute,
  RecordingSaveRequestKey,
  RecordingState,
  RecordingStatusKey,
  RobotTaskKey,
  SceneDestination,
  TopicPrefix,
  ViewerEvent,
} from '../../src/cramera/web/protocol.js';
import { UpdateStream, liveTopic } from '../../src/cramera/web/core/updates.js';
import { FakeDocument, FakeStorage } from './support/fake-document.mjs';

const INFO = {
  [LiveInfoKey.PUBLISHER]: 'cramera-bridge 1.0.0',
  [LiveInfoKey.SCENE]: '__live__',
  [LiveInfoKey.BUNDLE_SIGNATURE]: 'world-1',
  [LiveInfoKey.CAPABILITIES]: [Capability.PLAN, Capability.STATECHART, Capability.RECORDING],
};

/**
 * Timers that run only when the test says so.
 */
class ManualTimers {
  constructor() {
    this.intervals = new Map();
    this.next = 1;
  }

  setInterval(callback, milliseconds) {
    const id = this.next++;
    this.intervals.set(id, { callback, milliseconds });
    return id;
  }

  clearInterval(id) {
    this.intervals.delete(id);
  }
}

/**
 * @param {Object<string, *>} answers Answers by route; a function computes one per call.
 * @returns {{client: Object, reads: Array<string>}} A client answering from them.
 */
function fakeClient(answers) {
  const reads = [];
  return {
    reads,
    client: {
      read: async (route) => {
        reads.push(route);
        const answer = typeof answers[route] === 'function' ? answers[route]() : answers[route];
        if (answer instanceof Error) throw answer;
        return answer;
      },
    },
  };
}

function recordingListener() {
  const calls = [];
  const listener = new LiveListener(
    (scene) => calls.push(['scene', scene]),
    (state) => calls.push(['state', state[LiveStateKey.SEQUENCE_NUMBER]]),
    (plan) => calls.push(['plan', plan]),
    (chart) => calls.push(['chart', chart]),
    (status) => calls.push(['recording', status]),
    undefined,
    undefined,
    undefined,
    (detected) => calls.push(['events', detected]),
    (overlay) => calls.push(['markers', overlay[MarkerOverlayKey.VERSION]]),
    (topics) => calls.push(['topics', topics]),
    undefined,
    undefined,
    (checks) => calls.push(['collisions', checks[CollisionChecksKey.VERSION]]),
  );
  return { calls, listener };
}

// %% session

test('a session polls every part at its own interval and stops all of them', () => {
  const timers = new ManualTimers();
  const session = new LiveSession(fakeClient({}).client, timers, new EventBus(), recordingListener().listener);
  session.start();
  assert.deepEqual([...timers.intervals.values()].map((timer) => timer.milliseconds).sort((a, b) => a - b), Object.values(PollInterval).sort((a, b) => a - b));
  session.stop();
  assert.equal(timers.intervals.size, 0);
});

/**
 * An `EventSource` the test drives as the viewer's update stream.
 */
class FakeSource extends EventTarget {
  constructor(url) {
    super();
    this.url = url;
    this.readyState = 0;
  }

  opened() {
    this.readyState = 1;
    this.dispatchEvent(new Event('open'));
  }

  send(route, value) {
    this.dispatchEvent(new MessageEvent(liveTopic(TopicPrefix.LIVE, route), { data: JSON.stringify(value) }));
  }

  dropped() {
    this.readyState = 0;
    this.dispatchEvent(new Event('error'));
  }

  close() {}
}

/**
 * @returns {{updates: UpdateStream, sources: Array<FakeSource>}} A stream the test
 *   drives, and every source it opened.
 */
function fakeStream() {
  const sources = [];
  const updates = new UpdateStream({ open: (url) => { const source = new FakeSource(url); sources.push(source); return source; }, timers: { setTimeout: () => 0, clearTimeout: () => {} }, base: 'http://viewer/' });
  return { updates, sources };
}

const settledLive = () => new Promise((resolve) => setImmediate(resolve));

test('a session following the update stream asks nothing while it is open and shows each part as it arrives', async () => {
  const { client, reads } = fakeClient({ [LiveRoute.INFO]: INFO, [LiveRoute.STATE]: { [LiveStateKey.SEQUENCE_NUMBER]: 1 } });
  const timers = new ManualTimers();
  const { updates, sources } = fakeStream();
  const { calls, listener } = recordingListener();
  const session = new LiveSession(client, timers, new EventBus(), listener, () => 0, updates, TopicPrefix.LIVE);
  session.start();
  assert.match(sources[0].url, /topics=.*live%2Fstate/);
  sources[0].opened();
  assert.equal(timers.intervals.size, 0);
  await settledLive();
  reads.length = 0;
  sources[0].send(LiveRoute.INFO, INFO);
  sources[0].send(LiveRoute.STATECHART, {});
  sources[0].send(LiveRoute.PLAN, { nodes: [] });
  sources[0].send(LiveRoute.STATE, { [LiveStateKey.SEQUENCE_NUMBER]: 2 });
  await settledLive();
  session.sceneShown();
  await settledLive();
  sources[0].send(LiveRoute.STATE, { [LiveStateKey.SEQUENCE_NUMBER]: 3 });
  await settledLive();
  assert.deepEqual(calls.filter(([kind]) => kind === 'state').map(([, sequence]) => sequence), [2, 3]);
  assert.ok(calls.some(([kind]) => kind === 'plan'));
  assert.deepEqual(reads, []);
  session.stop();
});

test('a state that arrived before the scene was shown applies once it is', async () => {
  const { client } = fakeClient({ [LiveRoute.INFO]: INFO });
  const { updates, sources } = fakeStream();
  const { calls, listener } = recordingListener();
  const session = new LiveSession(client, new ManualTimers(), new EventBus(), listener, () => 0, updates, TopicPrefix.LIVE);
  session.start();
  sources[0].opened();
  sources[0].send(LiveRoute.INFO, INFO);
  sources[0].send(LiveRoute.STATE, { [LiveStateKey.SEQUENCE_NUMBER]: 7 });
  await settledLive();
  assert.deepEqual(calls.filter(([kind]) => kind === 'state'), []);
  session.sceneShown();
  await settledLive();
  assert.deepEqual(calls.filter(([kind]) => kind === 'state').map(([, sequence]) => sequence), [7]);
});

test('while the update stream is not open, the session polls as it does without one', () => {
  const timers = new ManualTimers();
  const { updates, sources } = fakeStream();
  const session = new LiveSession(fakeClient({}).client, timers, new EventBus(), recordingListener().listener, () => 0, updates, TopicPrefix.LIVE);
  session.start();
  assert.equal(timers.intervals.size, Object.keys(PollInterval).length);
  sources[0].opened();
  assert.equal(timers.intervals.size, 0);
  sources[0].dropped();
  assert.equal(timers.intervals.size, Object.keys(PollInterval).length);
  session.stop();
  assert.equal(timers.intervals.size, 0);
});

test('the stream follows the default publisher the viewer relays, and a publisher a plugin offered with its topics', () => {
  const relay = 'http://viewer/api/live/';
  assert.equal(topicPrefixOf('http://127.0.0.1:8765', relay), TopicPrefix.LIVE);
  assert.equal(topicPrefixOf('http://127.0.0.1:8798', relay), null);
  assert.equal(topicPrefixOf('http://127.0.0.1:8798', relay, 'plan-builder/live'), 'plan-builder/live');
});

/**
 * Run the session's timers for a while, the clock advancing in steps of the fastest one.
 * @param {ManualTimers} timers The session's timers.
 * @param {{now: number}} clock The session's clock.
 * @param {number} milliseconds How long.
 */
async function runFor(timers, clock, milliseconds) {
  const end = clock.now + milliseconds;
  while (clock.now < end) {
    clock.now += PollInterval.STATE;
    for (const timer of [...timers.intervals.values()]) if (clock.now % timer.milliseconds === 0) await timer.callback();
  }
}

test('a world that rests is polled at the idle intervals, one that moves at the full rate again', async () => {
  let sequence = 1;
  const { client, reads } = fakeClient({
    [LiveRoute.INFO]: INFO,
    [LiveRoute.LIVE_SCENE]: { [LiveSceneKey.SCENE]: '__live__' },
    [LiveRoute.STATE]: () => ({ [LiveStateKey.SEQUENCE_NUMBER]: sequence }),
    [LiveRoute.PLAN]: {},
    [LiveRoute.STATECHART]: {},
    [LiveRoute.RECORDING]: {},
  });
  const timers = new ManualTimers();
  const clock = { now: 0 };
  const session = new LiveSession(client, timers, new EventBus(), recordingListener().listener, () => clock.now);
  session.start();
  await new Promise((resolve) => setImmediate(resolve));
  session.sceneShown();
  await runFor(timers, clock, REST_AFTER);
  reads.length = 0;
  await runFor(timers, clock, 10000);
  const resting = reads.filter((route) => route === LiveRoute.STATE).length;
  const restingPlans = reads.filter((route) => route === LiveRoute.PLAN).length;
  reads.length = 0;
  sequence += 1;
  await runFor(timers, clock, PollInterval.STATE + IdleInterval.STATE);
  reads.length = 0;
  for (let step = 0; step < 10; step += 1) {
    sequence += 1;
    await runFor(timers, clock, PollInterval.STATE);
  }
  const moving = reads.filter((route) => route === LiveRoute.STATE).length;
  session.stop();
  assert.ok(resting > 0 && resting <= 10000 / IdleInterval.STATE + 1, `the resting state was read ${resting} times in 10 s`);
  assert.ok(restingPlans <= 10000 / IdleInterval.PLAN + 1, `the resting plan was read ${restingPlans} times in 10 s`);
  assert.equal(moving, 10);
});

test('a connection is announced once and the world\'s scene shown when its model changes', async () => {
  let signature = 'world-1';
  const { client } = fakeClient({ [LiveRoute.INFO]: () => ({ ...INFO, [LiveInfoKey.BUNDLE_SIGNATURE]: signature }) });
  const bus = new EventBus();
  const connected = [];
  bus.subscribe(ViewerEvent.LIVE_CONNECTED, (info) => connected.push(info));
  const { calls, listener } = recordingListener();
  const session = new LiveSession(client, new ManualTimers(), bus, listener);
  await session.pollInfo();
  await session.pollInfo();
  signature = 'world-2';
  await session.pollInfo();
  assert.equal(connected.length, 1);
  assert.deepEqual(calls, [['scene', '__live__'], ['scene', '__live__']]);
  assert.equal(session.offers(Capability.RECORDING), true);
  assert.equal(session.offers(Capability.TELEOPERATION), false);
});

test('a publisher that stops answering is reported as disconnected', async () => {
  let answering = true;
  const { client } = fakeClient({ [LiveRoute.INFO]: () => (answering ? INFO : new Error('refused')) });
  const bus = new EventBus();
  const disconnected = [];
  bus.subscribe(ViewerEvent.LIVE_DISCONNECTED, () => disconnected.push(true));
  const session = new LiveSession(client, new ManualTimers(), bus, recordingListener().listener);
  await session.pollInfo();
  answering = false;
  await session.pollInfo();
  await session.pollInfo();
  assert.deepEqual(disconnected, [true]);
  assert.equal(session.info, null);
});

test('a busy publisher keeps its connection and is told apart from one that is gone', async () => {
  let answer = INFO;
  const { client } = fakeClient({ [LiveRoute.INFO]: () => answer });
  const bus = new EventBus();
  const disconnected = [];
  bus.subscribe(ViewerEvent.LIVE_DISCONNECTED, () => disconnected.push(true));
  const busy = [];
  const listener = new LiveListener(() => {}, () => {}, () => {}, () => {}, () => {}, undefined, undefined, undefined, undefined, undefined, undefined, (state) => busy.push(state));
  const session = new LiveSession(client, new ManualTimers(), bus, listener);
  await session.pollInfo();
  answer = new RequestFailed('/api/live/info', 504, 'The live publisher is busy');
  await session.pollInfo();
  assert.equal(session.busy, true);
  assert.deepEqual(session.info, INFO);
  assert.deepEqual(disconnected, []);
  answer = INFO;
  await session.pollInfo();
  answer = new RequestFailed('/api/live/info', 503, 'No live publisher answers');
  await session.pollInfo();
  assert.deepEqual(busy, [true, false]);
  assert.deepEqual(disconnected, [true]);
  assert.equal(session.busy, false);
});

test('every read gives up in time, and one that did counts the publisher as busy', async () => {
  const signals = [];
  const client = {
    read: async (route, signal) => {
      signals.push(signal);
      throw new DOMException('The operation timed out.', 'TimeoutError');
    },
  };
  const session = new LiveSession(client, new ManualTimers(), new EventBus(), recordingListener().listener);
  await session.pollInfo();
  await session.pollInfo();
  assert.equal(session.busy, true);
  assert.equal(session.info, null);
  assert.equal(signals.length, 2);
  assert.ok(signals.every((signal) => signal instanceof AbortSignal));
});

test('a session waiting for a robot task follows only a run of it', async () => {
  const faucet = { [RobotTaskKey.ENVIRONMENT]: 'loft', [RobotTaskKey.ROBOT]: 'panda_omron', [RobotTaskKey.TASK]: 'TurnOnSinkFaucet' };
  const drawer = { ...faucet, [RobotTaskKey.TASK]: 'OpenDrawer' };
  let running = drawer;
  const { client, reads } = fakeClient({
    [LiveRoute.INFO]: () => (running === null ? new Error('refused') : { ...INFO, [LiveInfoKey.ROBOT_TASK]: running }),
    [LiveRoute.STATE]: { [LiveStateKey.SEQUENCE_NUMBER]: 1 },
    [LiveRoute.PLAN]: { nodes: [] },
  });
  const bus = new EventBus();
  const events = [];
  bus.subscribe(ViewerEvent.LIVE_CONNECTED, () => events.push('connected'));
  bus.subscribe(ViewerEvent.LIVE_DISCONNECTED, () => events.push('disconnected'));
  const others = [];
  const calls = [];
  const listener = new LiveListener((scene) => calls.push(['scene', scene]), () => calls.push(['state']), () => calls.push(['plan']), () => {}, () => {}, undefined, undefined, undefined, undefined, undefined, undefined, undefined, (info) => others.push(info[LiveInfoKey.ROBOT_TASK]));
  const session = new LiveSession(client, new ManualTimers(), bus, listener, undefined, null, '', { [RobotTaskKey.ROBOT]: 'PandaOmron', [RobotTaskKey.TASK]: 'TurnOnSinkFaucet' });
  await session.pollInfo();
  await session.pollPlan();
  assert.equal(session.info, null);
  assert.deepEqual(others, [drawer]);
  assert.deepEqual(calls, []);
  assert.equal(reads.includes(LiveRoute.PLAN), false);
  running = faucet;
  await session.pollInfo();
  session.sceneShown();
  await session.pollState();
  assert.deepEqual(calls, [['scene', '__live__'], ['state']]);
  running = drawer;
  await session.pollInfo();
  await session.pollState();
  assert.deepEqual(events, ['connected', 'disconnected']);
  assert.deepEqual(calls, [['scene', '__live__'], ['state']]);
  running = faucet;
  await session.pollInfo();
  assert.deepEqual(calls.at(-1), ['scene', '__live__']);
});

test('a session waiting for a robot task does not follow a run that names none', async () => {
  const { client } = fakeClient({ [LiveRoute.INFO]: INFO });
  const others = [];
  const listener = new LiveListener(() => assert.fail('no scene is shown'), () => {}, () => {}, () => {}, () => {}, undefined, undefined, undefined, undefined, undefined, undefined, undefined, (info) => others.push(info));
  const session = new LiveSession(client, new ManualTimers(), new EventBus(), listener, undefined, null, '', { [RobotTaskKey.ROBOT]: 'pr2' });
  await session.pollInfo();
  assert.deepEqual(others, [INFO]);
});

test('states apply only once the scene is shown, newest first, never an older one', async () => {
  const sequence = [3, 2, 5];
  const { client } = fakeClient({ [LiveRoute.INFO]: INFO, [LiveRoute.STATE]: () => ({ [LiveStateKey.SEQUENCE_NUMBER]: sequence.shift() }) });
  const { calls, listener } = recordingListener();
  const session = new LiveSession(client, new ManualTimers(), new EventBus(), listener);
  await session.pollState();
  await session.pollInfo();
  await session.pollState();
  session.sceneShown();
  for (let poll = 0; poll < 3; poll++) await session.pollState();
  assert.deepEqual(calls.filter(([kind]) => kind === 'state'), [['state', 3], ['state', 5]]);
});

test('a slow answer is not overtaken by a second request to the same route', async () => {
  let release;
  const slow = new Promise((resolve) => { release = resolve; });
  const reads = [];
  const client = { read: (route) => { reads.push(route); return route === LiveRoute.INFO ? Promise.resolve(INFO) : slow; } };
  const session = new LiveSession(client, new ManualTimers(), new EventBus(), recordingListener().listener);
  await session.pollInfo();
  session.sceneShown();
  const first = session.pollState();
  await session.pollState();
  release({ [LiveStateKey.SEQUENCE_NUMBER]: 1 });
  await first;
  assert.equal(reads.filter((route) => route === LiveRoute.STATE).length, 1);
});

test('plan, statechart and recording are read only when offered', async () => {
  const offered = fakeClient({ [LiveRoute.INFO]: INFO, [LiveRoute.PLAN]: { p: 1 }, [LiveRoute.STATECHART]: { c: 1 }, [LiveRoute.RECORDING]: { r: 1 } });
  const { calls, listener } = recordingListener();
  const session = new LiveSession(offered.client, new ManualTimers(), new EventBus(), listener);
  await session.pollInfo();
  await session.pollPlan();
  await session.pollRecording();
  assert.deepEqual(calls.slice(1), [['plan', { p: 1 }], ['chart', { c: 1 }], ['recording', { r: 1 }]]);
  const bare = fakeClient({ [LiveRoute.INFO]: { ...INFO, [LiveInfoKey.CAPABILITIES]: [] } });
  const quiet = new LiveSession(bare.client, new ManualTimers(), new EventBus(), recordingListener().listener);
  await quiet.pollInfo();
  await quiet.pollPlan();
  await quiet.pollRecording();
  assert.deepEqual(bare.reads, [LiveRoute.INFO]);
});

test('the detected events are read only when the publisher\'s detectors watch the run', async () => {
  const detected = { [DetectedEventsKey.EVENTS]: [] };
  const watching = fakeClient({ [LiveRoute.INFO]: { ...INFO, [LiveInfoKey.CAPABILITIES]: [Capability.DETECTED_EVENTS] }, [LiveRoute.DETECTED_EVENTS]: detected });
  const { calls, listener } = recordingListener();
  const session = new LiveSession(watching.client, new ManualTimers(), new EventBus(), listener);
  await session.pollInfo();
  await session.pollDetectedEvents();
  assert.deepEqual(calls.slice(1), [['events', detected]]);
  const bare = fakeClient({ [LiveRoute.INFO]: INFO });
  const quiet = new LiveSession(bare.client, new ManualTimers(), new EventBus(), recordingListener().listener);
  await quiet.pollInfo();
  await quiet.pollDetectedEvents();
  assert.deepEqual(bare.reads, [LiveRoute.INFO]);
});

test('the live client reads and posts relative to the publisher address', async () => {
  const requests = [];
  const fetch = async (url, init) => { requests.push({ url, init }); return { ok: true, headers: new Map(), json: async () => ({}) }; };
  const client = new LiveClient(fetch, 'http://127.0.0.1:8765');
  await client.read(LiveRoute.STATE);
  await client.saveRecording({ [RecordingSaveRequestKey.NAME]: 'run' });
  assert.equal(requests[0].url, `http://127.0.0.1:8765${LiveRoute.STATE}`);
  assert.equal(requests[1].url, `http://127.0.0.1:8765${LiveRoute.RECORDING_SAVE}`);
  assert.equal(requests[1].init.method, 'POST');
});

test('the markers are read when a state names a version not drawn yet, and only then', async () => {
  const versions = [1, 1, 2];
  let sequence = 0;
  let version = 0;
  const { client, reads } = fakeClient({
    [LiveRoute.INFO]: { ...INFO, [LiveInfoKey.CAPABILITIES]: [Capability.MARKERS] },
    [LiveRoute.STATE]: () => {
      version = versions.shift();
      return { [LiveStateKey.SEQUENCE_NUMBER]: ++sequence, [LiveStateKey.MARKERS_VERSION]: version };
    },
    [LiveRoute.MARKERS]: () => ({ [MarkerOverlayKey.VERSION]: version, [MarkerOverlayKey.MARKERS]: [] }),
  });
  const { calls, listener } = recordingListener();
  const session = new LiveSession(client, new ManualTimers(), new EventBus(), listener);
  await session.pollInfo();
  session.sceneShown();
  for (let poll = 0; poll < 3; poll++) await session.pollState();
  assert.deepEqual(calls.filter(([kind]) => kind === 'markers'), [['markers', 1], ['markers', 2]]);
  assert.equal(reads.filter((route) => route === LiveRoute.MARKERS).length, 2);
});

test('markers that could not be read are read again while the world rests', async () => {
  let failing = true;
  const { client, reads } = fakeClient({
    [LiveRoute.INFO]: { ...INFO, [LiveInfoKey.CAPABILITIES]: [Capability.MARKERS] },
    [LiveRoute.STATE]: { [LiveStateKey.SEQUENCE_NUMBER]: 1, [LiveStateKey.MARKERS_VERSION]: 2 },
    [LiveRoute.MARKERS]: () => (failing ? new Error('refused') : { [MarkerOverlayKey.VERSION]: 2, [MarkerOverlayKey.MARKERS]: [] }),
  });
  const { calls, listener } = recordingListener();
  const session = new LiveSession(client, new ManualTimers(), new EventBus(), listener);
  await session.pollInfo();
  session.sceneShown();
  await session.pollState();
  failing = false;
  await session.pollState();
  await session.pollState();
  assert.deepEqual(calls.filter(([kind]) => kind === 'markers'), [['markers', 2]]);
  assert.equal(reads.filter((route) => route === LiveRoute.MARKERS).length, 2);
});

test('the markers and their topics are not read from a publisher that offers none', async () => {
  const { client, reads } = fakeClient({ [LiveRoute.INFO]: INFO, [LiveRoute.STATE]: { [LiveStateKey.SEQUENCE_NUMBER]: 1, [LiveStateKey.MARKERS_VERSION]: 3 } });
  const session = new LiveSession(client, new ManualTimers(), new EventBus(), recordingListener().listener);
  await session.pollInfo();
  session.sceneShown();
  await session.pollState();
  await session.pollMarkerTopics();
  assert.deepEqual(reads.filter((route) => route === LiveRoute.MARKERS || route === LiveRoute.MARKER_TOPICS), []);
});

test('the collision checks are read when a state names a version not drawn yet, and only when offered', async () => {
  const versions = [0, 3, 3, 4];
  let sequence = 0;
  let version = 0;
  const state = () => {
    version = versions.shift();
    return { [LiveStateKey.SEQUENCE_NUMBER]: ++sequence, [LiveStateKey.COLLISION_CHECKS_VERSION]: version };
  };
  const { client, reads } = fakeClient({
    [LiveRoute.INFO]: { ...INFO, [LiveInfoKey.CAPABILITIES]: [Capability.COLLISION_CHECKS] },
    [LiveRoute.STATE]: state,
    [LiveRoute.COLLISION_CHECKS]: () => ({ [CollisionChecksKey.VERSION]: version, [CollisionChecksKey.PAIRS]: [], [CollisionChecksKey.CHECKS]: [] }),
  });
  const { calls, listener } = recordingListener();
  const session = new LiveSession(client, new ManualTimers(), new EventBus(), listener);
  await session.pollInfo();
  session.sceneShown();
  for (let poll = 0; poll < 4; poll++) await session.pollState();
  assert.deepEqual(calls.filter(([kind]) => kind === 'collisions'), [['collisions', 0], ['collisions', 3], ['collisions', 4]]);
  assert.equal(reads.filter((route) => route === LiveRoute.COLLISION_CHECKS).length, 3);
  const bare = fakeClient({ [LiveRoute.INFO]: INFO, [LiveRoute.STATE]: { [LiveStateKey.SEQUENCE_NUMBER]: 1, [LiveStateKey.COLLISION_CHECKS_VERSION]: 2 } });
  const quiet = new LiveSession(bare.client, new ManualTimers(), new EventBus(), recordingListener().listener);
  await quiet.pollInfo();
  quiet.sceneShown();
  await quiet.pollState();
  assert.deepEqual(bare.reads.filter((route) => route === LiveRoute.COLLISION_CHECKS), []);
});

test('the markers are read again once the scene is shown anew', async () => {
  let sequence = 0;
  const { client, reads } = fakeClient({
    [LiveRoute.INFO]: { ...INFO, [LiveInfoKey.CAPABILITIES]: [Capability.MARKERS] },
    [LiveRoute.STATE]: () => ({ [LiveStateKey.SEQUENCE_NUMBER]: ++sequence, [LiveStateKey.MARKERS_VERSION]: 4 }),
    [LiveRoute.MARKERS]: { [MarkerOverlayKey.VERSION]: 4, [MarkerOverlayKey.MARKERS]: [] },
  });
  const session = new LiveSession(client, new ManualTimers(), new EventBus(), recordingListener().listener);
  await session.pollInfo();
  session.sceneShown();
  await session.pollState();
  session.sceneShown();
  await session.pollState();
  assert.equal(reads.filter((route) => route === LiveRoute.MARKERS).length, 2);
});

// %% panels

test('the Live panel connects, reports what the publisher offers, and drives the recording', async () => {
  const actions = [];
  const panel = new LivePanel(new FakeDocument(), new LiveActions(
    (address) => actions.push(['connect', address]),
    () => actions.push(['disconnect']),
    async () => actions.push(['stop']),
    async (request) => { actions.push(['save', request]); return { scene: request[RecordingSaveRequestKey.NAME] }; },
    async () => actions.push(['discard']),
  ));
  const [form, state, recording, notice] = panel.panel.element.children;
  assert.equal(form.children[0].value, DEFAULT_LIVE_ADDRESS);
  form.dispatch('submit');
  panel.showConnecting(true, INFO, 'http://127.0.0.1:9000');
  assert.match(state.textContent, /cramera-bridge 1\.0\.0/);
  assert.equal(panel.panel.element.dataset.connected, 'true');
  form.dispatch('submit');
  panel.showRecording({ [RecordingStatusKey.STATE]: RecordingState.RECORDING, [RecordingStatusKey.FRAME_COUNT]: 12, [RecordingStatusKey.DURATION_SECONDS]: 1.5 });
  recording.children[1].dispatch('click');
  panel.showRecording({ [RecordingStatusKey.STATE]: RecordingState.FINALIZED });
  assert.equal(recording.children.length, 1);
  panel.showRecording({ [RecordingStatusKey.STATE]: RecordingState.FINALIZED, [RecordingStatusKey.SCENE_NAME]: '__recording__' });
  const save = recording.children[1];
  save.children[0].value = 'my_run';
  save.children[1].value = SceneDestination.LOCAL;
  save.dispatch('submit');
  await new Promise((resolve) => setTimeout(resolve, 0));
  recording.children[2].dispatch('click');
  assert.deepEqual(actions.map((action) => action[0]), ['connect', 'disconnect', 'stop', 'save', 'discard']);
  assert.deepEqual(actions[3][1], { [RecordingSaveRequestKey.NAME]: 'my_run', [RecordingSaveRequestKey.DESTINATION]: SceneDestination.LOCAL });
  panel.showRecording({ [RecordingStatusKey.STATE]: RecordingState.IDLE });
  assert.match(notice.textContent, /Saved as my_run/);
  panel.showConnecting(false, null);
  assert.equal(recording.children.length, 0);
});

test('the Live panel keeps the name being typed while the same recording status is read again', () => {
  const panel = new LivePanel(new FakeDocument(), new LiveActions(() => {}, () => {}, async () => {}, async () => {}, async () => {}));
  const [, , recording] = panel.panel.element.children;
  const ended = (frames) => ({
    [RecordingStatusKey.STATE]: RecordingState.FINALIZED,
    [RecordingStatusKey.SCENE_NAME]: '__recording__',
    [RecordingStatusKey.FRAME_COUNT]: frames,
  });
  panel.showConnecting(true, INFO, 'http://127.0.0.1:9000');
  panel.showRecording(ended(40));
  const save = recording.children[1];
  save.children[0].value = 'my_run';
  panel.showRecording(ended(40));
  panel.showRecording(ended(41));
  assert.equal(recording.children[1], save);
  assert.equal(save.children[0].value, 'my_run');
  assert.match(recording.children[0].textContent, /41 frames/);
  panel.showRecording({ [RecordingStatusKey.STATE]: RecordingState.IDLE });
  assert.equal(recording.children.length, 1);
  panel.showRecording(ended(41));
  assert.notEqual(recording.children[1], save);
  assert.equal(recording.children[1].children[0].value, '');
});

test('the Live panel shows the waiting sign until the publisher answers', () => {
  const panel = new LivePanel(new FakeDocument(), new LiveActions(() => {}, () => {}, async () => {}, async () => {}, async () => {}));
  const [, state] = panel.panel.element.children;
  panel.showConnecting(true, null, 'http://127.0.0.1:9000');
  assert.match(state.textContent, /Waiting for the publisher/);
  assert.equal(state.classList.contains(BUSY_CLASS), true);
  panel.showConnecting(true, INFO);
  assert.equal(state.classList.contains(BUSY_CLASS), false);
  panel.showConnecting(false, null);
  assert.equal(state.classList.contains(BUSY_CLASS), false);
});

test('the Live panel chooses the marker topics read and the namespaces drawn', async () => {
  const actions = [];
  const panel = new LivePanel(new FakeDocument(), new LiveActions(
    () => {}, () => {}, async () => {}, async () => {}, async () => {},
    async (request) => {
      actions.push(['topic', request]);
      return { [MarkerTopicsKey.ROS]: true, [MarkerTopicsKey.SUBSCRIBED]: ['/a', '/b'], [MarkerTopicsKey.AVAILABLE]: ['/a', '/b'] };
    },
    (topic, namespace, shown) => actions.push(['namespace', topic, namespace, shown]),
  ));
  const markers = panel.panel.element.children[4];
  const [, topics, namespaces, note] = markers.children;
  assert.equal(markers.hidden, true);
  panel.showConnecting(true, { ...INFO, [LiveInfoKey.CAPABILITIES]: [Capability.MARKERS] });
  assert.equal(markers.hidden, false);
  panel.showMarkerTopics({ [MarkerTopicsKey.ROS]: true, [MarkerTopicsKey.SUBSCRIBED]: ['/a'], [MarkerTopicsKey.AVAILABLE]: ['/a', '/b'] });
  assert.deepEqual(topics.children.map((row) => [row.children[1].textContent, row.children[0].checked]), [['/a', true], ['/b', false]]);
  assert.equal(note.textContent, MarkerNote.NO_MARKERS);
  const box = topics.children[1].children[0];
  box.checked = true;
  box.dispatch('change');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(actions[0], ['topic', { [MarkerTopicRequestKey.TOPIC]: '/b', [MarkerTopicRequestKey.SUBSCRIBED]: true }]);
  assert.equal(topics.children[1].children[0].checked, true);
  panel.showMarkerNamespaces([new MarkerNamespace('/a', 'cells', 360, true), new MarkerNamespace('/b', '', 1, false)]);
  assert.deepEqual(namespaces.children.map((row) => [row.children[1].textContent, row.children[0].checked]), [['/a · cells (360)', true], ['/b · (no namespace) (1)', false]]);
  assert.equal(note.textContent, '');
  const cells = namespaces.children[0].children[0];
  cells.checked = false;
  cells.dispatch('change');
  assert.deepEqual(actions[1], ['namespace', '/a', 'cells', false]);
});

test('the Live panel says why it lists no marker namespace', () => {
  const panel = new LivePanel(new FakeDocument(), new LiveActions(() => {}, () => {}, async () => {}, async () => {}, async () => {}));
  const note = panel.panel.element.children[4].children[3];
  panel.showMarkerTopics({ [MarkerTopicsKey.ROS]: false });
  assert.equal(note.textContent, MarkerNote.NO_ROS);
  panel.showMarkerTopics({ [MarkerTopicsKey.ROS]: true, [MarkerTopicsKey.SUBSCRIBED]: [], [MarkerTopicsKey.AVAILABLE]: ['/a'] });
  assert.equal(note.textContent, MarkerNote.NO_TOPIC);
});

test('the Live panel names what the publisher offers in words', () => {
  assert.equal(offeredText([Capability.PLAN, Capability.OBJECT_PLACEMENT]), 'the running plan, moving objects');
  assert.equal(offeredText([]), 'nothing');
  assert.equal(offeredText(['future_capability']), 'future_capability');
});

test('the recording is told in a sentence that counts its frames', () => {
  const status = (state, frames) => ({ [RecordingStatusKey.STATE]: state, [RecordingStatusKey.FRAME_COUNT]: frames, [RecordingStatusKey.DURATION_SECONDS]: 1.25 });
  assert.equal(recordingText(status(RecordingState.RECORDING, 1)), 'Recording the run: 1 frame, 1.3 s.');
  assert.match(recordingText(status(RecordingState.FINALIZED, 12)), /^The recording ended \(12 frames, 1\.3 s\); writing it down/);
  assert.match(recordingText({ ...status(RecordingState.FINALIZED, 12), [RecordingStatusKey.SCENE_NAME]: '__recording__' }), /^The recording ended \(12 frames, 1\.3 s\); save it/);
  assert.equal(recordingText(status(RecordingState.IDLE, 0)), 'Not recording.');
});

test('the badge waits, shows the live run, says when it ended, and opens the Live panel', () => {
  const document = new FakeDocument();
  const element = document.createElement('button');
  let opened = 0;
  const badge = new LiveBadge(element, () => { opened += 1; });
  assert.equal(element.hidden, true);
  badge.show(LiveBadgeState.CONNECTING, 'http://127.0.0.1:18765');
  assert.equal(element.hidden, false);
  assert.match(element.textContent, /^Waiting for 127\.0\.0\.1:18765/);
  assert.equal(element.classList.contains(BUSY_CLASS), true);
  badge.show(LiveBadgeState.LIVE);
  assert.equal(element.dataset.state, LiveBadgeState.LIVE);
  assert.equal(element.classList.contains(BUSY_CLASS), false);
  assert.match(element.textContent, /LIVE/);
  badge.show(LiveBadgeState.LOST);
  assert.match(element.textContent, /ended/);
  element.dispatch('click');
  assert.equal(opened, 1);
  badge.show(LiveBadgeState.OFF);
  assert.equal(element.hidden, true);
});

// %% addresses

test('a page address can follow a live publisher instead of naming a bundle', () => {
  const live = withLive('http://localhost:8711/?scene=cell', 'http://127.0.0.1:8765');
  assert.equal(liveAddressOf(live.href), 'http://127.0.0.1:8765');
  assert.equal(sceneOf(live.href), null);
  assert.equal(liveAddressOf('http://localhost:8711/'), null);
});

test('every page reads the default publisher through the viewer', () => {
  for (const relay of ['http://127.0.0.1:8711/api/live/', 'http://localhost:18711/api/live/', 'http://192.168.1.23:8711/api/live/']) {
    for (const address of [DEFAULT_LIVE_ADDRESS, 'http://localhost:8765', 'http://[::1]:8765/']) {
      assert.equal(readAddressOf(address, relay), relay);
    }
  }
});

test('a page reads any other publisher at the address it names', () => {
  const relay = 'http://192.168.1.23:8711/api/live/';
  for (const address of ['http://127.0.0.1:18765', 'http://192.168.1.23:8765', 'not an address']) {
    assert.equal(readAddressOf(address, relay), address);
  }
});

test('the live client reads through the relay as from the publisher', async () => {
  const requests = [];
  const fetch = async (url) => { requests.push(url); return { ok: true, headers: new Map(), json: async () => ({}) }; };
  const client = new LiveClient(fetch, 'http://192.168.1.23:8711/api/live/');
  await client.read(LiveRoute.STATE);
  await client.readQuerySteps(4);
  assert.deepEqual(requests, ['http://192.168.1.23:8711/api/live/state', 'http://192.168.1.23:8711/api/live/query_steps?revision=4']);
  assert.equal(client.perceptionImageUrl('a b'), 'http://192.168.1.23:8711/api/live/perception_image?key=a%20b');
});

test('a publisher that names no bundle yet is asked to bundle its world', async () => {
  const info = { ...INFO };
  delete info[LiveInfoKey.SCENE];
  const { client, reads } = fakeClient({ [LiveRoute.INFO]: info, [LiveRoute.LIVE_SCENE]: { [LiveSceneKey.SCENE]: '__live__' } });
  const { calls, listener } = recordingListener();
  const session = new LiveSession(client, new ManualTimers(), new EventBus(), listener);
  await session.pollInfo();
  await session.pollInfo();
  assert.deepEqual(calls, [['scene', '__live__']]);
  assert.deepEqual(reads, [LiveRoute.INFO, LiveRoute.LIVE_SCENE, LiveRoute.INFO]);
});

// %% the scene page

/**
 * The scene page's application on a fake document, with the elements it looks up by id,
 * a viewer that never answers and a publisher that never answers.
 * @returns {{application: Application, document: FakeDocument, line: Object}}
 */
function scenePage() {
  const document = new FakeDocument();
  const byId = new Map();
  document.getElementById = (id) => {
    if (!byId.has(id)) byId.set(id, document.createElement('div'));
    return byId.get(id);
  };
  document.defaultView = { open() {} };
  const elements = new PageElements(document);
  const location = { href: 'http://localhost:8711/' };
  const history = { replaceState: (_state, _title, address) => { location.href = String(address); } };
  const silent = () => new Promise(() => {});
  const api = { url: (route) => new URL(route.replace(/^\//, ''), location.href).href, sceneJson: silent };
  const application = new Application(elements, api, location, history, silent, new ManualTimers(), new FakeStorage());
  return { application, document, line: elements.statusLine };
}

test('disconnecting while the page waits for the publisher ends the waiting', () => {
  const { application, document, line } = scenePage();
  application.connectLive('http://localhost:8765');
  assert.equal(document.documentElement.dataset[PageStateAttribute.STATE], PageState.LOADING);
  application.disconnectLive();
  assert.equal(document.documentElement.dataset[PageStateAttribute.STATE], PageState.READY);
  assert.equal(line.classList.contains(BUSY_CLASS), false);
  assert.doesNotMatch(line.textContent, /Waiting/);
});

test('disconnecting while a scene still loads leaves the line to the scene', () => {
  const { application, document, line } = scenePage();
  application.connectLive('http://localhost:8765');
  application.show('cell');
  application.disconnectLive();
  assert.equal(line.textContent, 'Loading cell…');
  assert.equal(document.documentElement.dataset[PageStateAttribute.STATE], PageState.LOADING);
});
