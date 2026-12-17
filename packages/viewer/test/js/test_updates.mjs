import { test } from 'node:test';
import assert from 'node:assert/strict';

import { LiveRoute, TopicPrefix, UpdateEvent } from '../../src/cramera/web/protocol.js';
import { DROP_WINDOW, MOST_DROPS, RECONNECT_DELAY, RETRY_LATER, StreamState, TopicUnavailable, UpdateStream, liveTopic } from '../../src/cramera/web/core/updates.js';

/**
 * An `EventSource` the test drives.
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

  send(name, value) {
    this.dispatchEvent(new MessageEvent(name, { data: JSON.stringify(value) }));
  }

  dropped() {
    this.readyState = 0;
    this.dispatchEvent(new Event('error'));
  }

  refused() {
    this.readyState = 2;
    this.dispatchEvent(new Event('error'));
  }

  close() {
    this.readyState = 2;
    this.closed = true;
  }
}

class ManualTimeouts {
  constructor() {
    this.pending = new Map();
    this.next = 1;
  }

  setTimeout(callback, milliseconds) {
    const id = this.next++;
    this.pending.set(id, { callback, milliseconds });
    return id;
  }

  clearTimeout(id) {
    this.pending.delete(id);
  }

  runAll() {
    const due = [...this.pending.values()];
    this.pending.clear();
    for (const { callback } of due) callback();
  }
}

class FakeVisibility extends EventTarget {
  constructor() {
    super();
    this.hidden = false;
  }

  turn(hidden) {
    this.hidden = hidden;
    this.dispatchEvent(new Event('visibilitychange'));
  }
}

const RUN = 'plan-builder/run';
const STATE = liveTopic(TopicPrefix.LIVE, LiveRoute.STATE);

function stream({ document = null, open = true } = {}) {
  const sources = [];
  const timers = new ManualTimeouts();
  const clock = { now: 0 };
  const updates = new UpdateStream({
    open: open ? (url) => { const source = new FakeSource(url); sources.push(source); return source; } : () => null,
    timers,
    base: 'http://viewer/',
    document,
    clock: () => clock.now,
  });
  const states = [];
  updates.onState((state) => states.push(state));
  return { updates, sources, timers, states, clock };
}

test('a live topic is named after the route it follows', () => {
  assert.equal(STATE, 'live/state');
  assert.equal(liveTopic('plan-builder/live', LiveRoute.ROBOTS), 'plan-builder/live/robots');
});

test('a stream connects to the topics it follows and delivers their values once open', async () => {
  const { updates, sources, states } = stream();
  const seen = [];
  updates.on(RUN, (value) => seen.push(value));
  updates.follow([STATE, RUN]);
  updates.start();
  assert.equal(sources.length, 1);
  assert.equal(sources[0].url, 'http://viewer/api/updates?topics=live%2Fstate,plan-builder%2Frun');
  assert.equal(updates.state, StreamState.CONNECTING);
  let asked = 0;
  const ask = async () => { asked += 1; return { state: 'asked' }; };
  assert.deepEqual(await updates.read(RUN, ask), { state: 'asked' });
  sources[0].opened();
  sources[0].send(RUN, { state: 'running' });
  assert.deepEqual(seen, [{ state: 'running' }]);
  assert.deepEqual(await updates.read(RUN, ask), { state: 'running' });
  assert.equal(asked, 1);
  // a topic not delivered yet is still asked for
  assert.deepEqual(await updates.read(STATE, ask), { state: 'asked' });
  assert.deepEqual(states, [StreamState.CONNECTING, StreamState.OPEN]);
});

test('a topic delivered as null reads as unavailable, as asking would fail', async () => {
  const { updates, sources } = stream();
  updates.follow([STATE]);
  updates.start();
  sources[0].opened();
  sources[0].send(STATE, null);
  await assert.rejects(updates.read(STATE, async () => ({})), TopicUnavailable);
});

test('following other topics connects anew, following the same ones does not', () => {
  const { updates, sources } = stream();
  updates.follow([RUN]);
  updates.start();
  updates.follow([RUN]);
  assert.equal(sources.length, 1);
  updates.follow([RUN, STATE]);
  assert.equal(sources.length, 2);
  assert.ok(sources[0].closed);
});

test('an open stream delivers until the stream of the topics followed anew opened', async () => {
  const { updates, sources, states } = stream();
  updates.follow([RUN, STATE]);
  updates.start();
  sources[0].opened();
  sources[0].send(RUN, { state: 'running' });
  sources[0].send(STATE, { sequence: 1 });
  updates.follow([RUN]);
  assert.equal(sources.length, 2);
  assert.equal(sources[0].closed, false);
  assert.equal(updates.state, StreamState.OPEN);
  sources[0].send(RUN, { state: 'saving' });
  assert.deepEqual(await updates.read(RUN, async () => null), { state: 'saving' });
  sources[1].send(RUN, { state: 'finished' });
  assert.ok(sources[0].closed);
  assert.deepEqual(await updates.read(RUN, async () => null), { state: 'finished' });
  // a value of a topic no longer followed is asked for
  assert.deepEqual(await updates.read(STATE, async () => 'asked'), 'asked');
  sources[0].send(RUN, { state: 'stale' });
  assert.deepEqual(await updates.read(RUN, async () => null), { state: 'finished' });
  assert.deepEqual(states, [StreamState.CONNECTING, StreamState.OPEN]);
});

test('a stream of topics followed anew that the viewer refuses leaves the open one open, and is tried again later', async () => {
  const { updates, sources, timers } = stream();
  updates.follow([RUN]);
  updates.start();
  sources[0].opened();
  sources[0].send(RUN, { state: 'running' });
  updates.follow([RUN, STATE]);
  sources[1].refused();
  assert.equal(updates.state, StreamState.OPEN);
  assert.equal(sources[0].closed, false);
  assert.ok(sources[1].closed);
  assert.deepEqual(await updates.read(RUN, async () => 'asked'), { state: 'running' });
  assert.equal([...timers.pending.values()][0].milliseconds, RETRY_LATER);
  timers.runAll();
  assert.equal(sources.length, 3);
  assert.match(sources[2].url, /live%2Fstate/);
  sources[2].opened();
  assert.ok(sources[0].closed);
});

test('a stream the viewer refuses has the page ask, and is tried again later', () => {
  const { updates, sources, timers } = stream();
  updates.follow([RUN]);
  updates.start();
  sources[0].refused();
  assert.equal(updates.state, StreamState.ASKING);
  assert.equal([...timers.pending.values()][0].milliseconds, RETRY_LATER);
  timers.runAll();
  assert.equal(sources.length, 2);
  assert.equal(updates.state, StreamState.CONNECTING);
});

test('while a dropped stream reconnects the page asks, and values from before are not used', async () => {
  const { updates, sources } = stream();
  updates.follow([RUN]);
  updates.start();
  sources[0].opened();
  sources[0].send(RUN, { state: 'running' });
  sources[0].dropped();
  assert.equal(updates.state, StreamState.CONNECTING);
  assert.deepEqual(await updates.read(RUN, async () => ({ state: 'asked' })), { state: 'asked' });
  sources[0].opened();
  assert.equal(updates.state, StreamState.OPEN);
});

test('an open stream the browser gave up is connected again soon, the page asking meanwhile', () => {
  const { updates, sources, timers } = stream();
  updates.follow([RUN]);
  updates.start();
  sources[0].opened();
  sources[0].refused();
  assert.equal(updates.state, StreamState.CONNECTING);
  assert.equal([...timers.pending.values()][0].milliseconds, RECONNECT_DELAY);
  timers.runAll();
  assert.equal(sources.length, 2);
  sources[1].opened();
  assert.equal(updates.state, StreamState.OPEN);
});

test('a stream that keeps dropping has the page ask for a while', () => {
  const { updates, sources, clock } = stream();
  updates.follow([RUN]);
  updates.start();
  for (let drop = 0; drop < MOST_DROPS; drop += 1) {
    sources[0].opened();
    clock.now += DROP_WINDOW / (MOST_DROPS + 1);
    sources[0].dropped();
  }
  assert.equal(updates.state, StreamState.ASKING);
  assert.ok(sources[0].closed);
});

test('drops far apart do not stop the stream', () => {
  const { updates, sources, clock } = stream();
  updates.follow([RUN]);
  updates.start();
  for (let drop = 0; drop < MOST_DROPS + 1; drop += 1) {
    sources[0].opened();
    clock.now += DROP_WINDOW;
    sources[0].dropped();
  }
  assert.equal(updates.state, StreamState.CONNECTING);
});

test('topics the viewer stopped reading have the page ask, and the stream is tried again later', () => {
  const { updates, sources, timers } = stream();
  const warn = console.warn;
  console.warn = () => {};
  updates.follow([RUN]);
  updates.start();
  sources[0].opened();
  sources[0].send(UpdateEvent.UNAVAILABLE, [RUN]);
  console.warn = warn;
  assert.equal(updates.state, StreamState.ASKING);
  assert.ok(sources[0].closed);
  timers.runAll();
  assert.equal(sources.length, 2);
});

test('a hidden page closes its stream and asks; shown again, it connects anew', () => {
  const document = new FakeVisibility();
  const { updates, sources } = stream({ document });
  updates.follow([RUN]);
  updates.start();
  sources[0].opened();
  document.turn(true);
  assert.ok(sources[0].closed);
  assert.equal(updates.state, StreamState.ASKING);
  updates.follow([RUN, STATE]);
  assert.equal(sources.length, 1);
  document.turn(false);
  assert.equal(sources.length, 2);
  assert.match(sources[1].url, /live%2Fstate/);
});

test('a browser without server-sent events asks', () => {
  const { updates } = stream({ open: false });
  updates.follow([RUN]);
  updates.start();
  assert.equal(updates.state, StreamState.ASKING);
  assert.equal(updates.open, false);
});

test('a stopped stream is closed and delivers nothing more', () => {
  const { updates, sources } = stream();
  const seen = [];
  updates.on(RUN, (value) => seen.push(value));
  updates.follow([RUN]);
  updates.start();
  sources[0].opened();
  updates.stop();
  sources[0].send(RUN, { state: 'late' });
  assert.deepEqual(seen, []);
  assert.equal(updates.state, StreamState.CLOSED);
});

test('a page still loading asks until it loaded, then connects its stream', () => {
  const document = new FakeVisibility();
  document.readyState = 'loading';
  document.defaultView = new EventTarget();
  const { updates, sources } = stream({ document });
  updates.follow([RUN]);
  updates.start();
  assert.equal(sources.length, 0);
  assert.equal(updates.state, StreamState.ASKING);
  updates.follow([RUN, STATE]);
  assert.equal(sources.length, 0);
  document.readyState = 'complete';
  document.defaultView.dispatchEvent(new Event('load'));
  assert.equal(sources.length, 1);
  assert.match(sources[0].url, /live%2Fstate/);
});

test('a page shown again while it still loads waits for its load before it connects', () => {
  const document = new FakeVisibility();
  document.readyState = 'loading';
  document.defaultView = new EventTarget();
  const { updates, sources } = stream({ document });
  updates.follow([RUN]);
  updates.start();
  document.turn(true);
  document.turn(false);
  assert.equal(sources.length, 0);
  document.readyState = 'complete';
  document.defaultView.dispatchEvent(new Event('load'));
  assert.equal(sources.length, 1);
});

test('a loading document without a window connects at once', () => {
  const document = new FakeVisibility();
  document.readyState = 'loading';
  document.defaultView = null;
  const { updates, sources } = stream({ document });
  updates.follow([RUN]);
  updates.start();
  assert.equal(sources.length, 1);
});
