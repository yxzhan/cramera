import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IndexEntryKey, StoredRunReplayState, StoredRunsName } from 'cramera-viewer/protocol.js';
import { SceneOffers } from 'cramera-viewer/core/scene-offers.js';
import { RequestFailed } from 'cramera-viewer/core/viewer-api.js';
import { POLL_INTERVAL, STORED_MARK, offeredEntry, problemsOf, register, replayProgress, replayText } from '../../src/cramera_stored_runs/web/index.js';

const DATABASE = 'postgresql://cram:***@db.example/kitchen_runs';

const OVEN = { database: DATABASE, identifier: '12', task: 'open the oven, run 12', robot: 'pr2', environment: 'kitchen', scene: 'open_the_oven-12' };

const DRAWER = { database: DATABASE, identifier: '13', task: 'kitchen_runs, run 13', scene: 'kitchen_runs-13' };

const LISTING = {
  databases: [
    { database: DATABASE, runs: [OVEN, DRAWER] },
    { database: 'sqlite:////gone.sqlite', runs: [], problem: 'no such file' },
  ],
};

const status = (state, extra = {}) => ({ database: DATABASE, run: '12', scene: 'open_the_oven-12', state, done: 0, total: 0, ...extra });

const replays = (...statuses) => ({ replays: statuses });

/**
 * A stand-in for the viewer's routes: answers from a list and records every request.
 */
class FakeApi {
  constructor(answers) {
    this.answers = answers;
    this.requests = [];
  }

  url(route) {
    return new URL(route.replace(/^\//, ''), 'http://localhost:8711/').href;
  }

  async json(url) {
    return this.#answer('GET', url);
  }

  async postJson(url, body) {
    return this.#answer('POST', url, body);
  }

  async #answer(method, url, body) {
    this.requests.push({ method, url, body });
    const answer = this.answers.shift();
    if (answer instanceof Error) throw answer;
    return answer;
  }
}

/**
 * Waits that end at once, recording how long each was to be.
 */
class Timers {
  constructor() {
    this.waits = [];
  }

  setTimeout(callback, milliseconds) {
    this.waits.push(milliseconds);
    callback();
  }
}

/**
 * @param {Array} answers What the viewer answers, in order.
 * @returns {Object} The plugin registered with a stand-in viewer, once it offered its runs.
 */
async function registered(answers) {
  const api = new FakeApi(answers);
  const scenes = new SceneOffers();
  const changes = [];
  scenes.onChange(() => changes.push(scenes.offers().map((offer) => offer.name)));
  const timers = new Timers();
  const runs = register({ api, scenes }, timers);
  await new Promise((resolve) => setTimeout(resolve, 0));
  return { api, scenes, changes, timers, runs };
}

// %% words

test('a run is offered under its bundle name, its task marked as stored', () => {
  assert.deepEqual(offeredEntry(OVEN), {
    [IndexEntryKey.NAME]: 'open_the_oven-12',
    [IndexEntryKey.ROBOT]: 'pr2',
    [IndexEntryKey.ENVIRONMENT]: 'kitchen',
    [IndexEntryKey.TASK]: `open the oven, run 12 ${STORED_MARK}`,
  });
  assert.equal(offeredEntry(DRAWER)[IndexEntryKey.ROBOT], null);
});

test('a replay is told in a sentence, with the frames recorded once their number is known', () => {
  assert.equal(replayText(OVEN, status(StoredRunReplayState.WAITING)), 'Replaying open the oven, run 12: waiting to start…');
  assert.equal(replayText(OVEN, status(StoredRunReplayState.BUILDING)), 'Replaying open the oven, run 12: building its world…');
  assert.equal(replayText(OVEN, status(StoredRunReplayState.RECORDING, { done: 30, total: 90 })), 'Replaying open the oven, run 12: frame 30 of 90');
  assert.equal(replayText(OVEN, status(StoredRunReplayState.WRITING, { done: 90, total: 90 })), 'Replaying open the oven, run 12: writing its bundle…');
  assert.equal(replayProgress(status(StoredRunReplayState.BUILDING)), null);
  assert.equal(replayProgress(status(StoredRunReplayState.RECORDING, { done: 30, total: 90 })).fraction, 1 / 3);
});

test('a database whose runs could not be listed is named with its problem', () => {
  assert.deepEqual(problemsOf(LISTING), ['The runs of sqlite:////gone.sqlite could not be listed: no such file']);
  assert.deepEqual(problemsOf({}), []);
});

// %% offering

test('the runs of every database are offered, with the problems as notes', async () => {
  const { api, scenes, changes } = await registered([LISTING]);
  assert.equal(api.requests[0].url, `http://localhost:8711/api/plugins/${StoredRunsName.PLUGIN}/runs`);
  assert.deepEqual(changes, [['open_the_oven-12', 'kitchen_runs-13']]);
  assert.deepEqual(scenes.notes(), problemsOf(LISTING));
  assert.equal(scenes.find('kitchen_runs-13').entry[IndexEntryKey.TASK], `kitchen_runs, run 13 ${STORED_MARK}`);
});

test('runs that cannot be listed are not offered, and the page says why', async () => {
  const { scenes } = await registered([new RequestFailed('/runs', 503, 'cramera_bridge cannot be found.')]);
  assert.deepEqual(scenes.offers(), []);
  assert.deepEqual(scenes.notes(), ['Stored runs could not be listed: cramera_bridge cannot be found.']);
});

// %% replaying

test('making an offered run replays it, telling how far, and settles with its bundle', async () => {
  const { api, scenes, timers } = await registered([
    LISTING,
    status(StoredRunReplayState.WAITING),
    replays(status(StoredRunReplayState.BUILDING)),
    replays(status(StoredRunReplayState.RECORDING, { done: 45, total: 90 })),
    replays(status(StoredRunReplayState.REPLAYED)),
  ]);
  const reports = [];

  const scene = await scenes.find('open_the_oven-12').make((text, progress) => reports.push([text, progress?.fraction ?? null]));

  assert.equal(scene, 'open_the_oven-12');
  assert.deepEqual(api.requests[1], {
    method: 'POST',
    url: `http://localhost:8711/api/plugins/${StoredRunsName.PLUGIN}/replay`,
    body: { database: DATABASE, run: '12' },
  });
  assert.deepEqual(reports, [
    ['Replaying open the oven, run 12: waiting to start…', null],
    ['Replaying open the oven, run 12: building its world…', null],
    ['Replaying open the oven, run 12: frame 45 of 90', 0.5],
  ]);
  assert.deepEqual(timers.waits, [POLL_INTERVAL, POLL_INTERVAL, POLL_INTERVAL]);
});

test('a run whose bundle exists opens at once', async () => {
  const { api, scenes } = await registered([LISTING, status(StoredRunReplayState.REPLAYED)]);
  assert.equal(await scenes.find('open_the_oven-12').make(() => {}), 'open_the_oven-12');
  assert.equal(api.requests.length, 2);
});

test('a failed replay fails the making with its problem', async () => {
  const { scenes } = await registered([LISTING, status(StoredRunReplayState.WAITING), replays(status(StoredRunReplayState.FAILED, { problem: 'the source broke' }))]);
  await assert.rejects(scenes.find('open_the_oven-12').make(() => {}), /the source broke/);
});

test('a run another page has replayed already is followed until its replay ends', async () => {
  const { scenes } = await registered([
    LISTING,
    new RequestFailed('/replay', 409, 'open the oven, run 12 is being replayed already'),
    replays(status(StoredRunReplayState.REPLAYED)),
  ]);
  assert.equal(await scenes.find('open_the_oven-12').make(() => {}), 'open_the_oven-12');
});

test('a refused replay fails the making', async () => {
  const { scenes } = await registered([LISTING, new RequestFailed('/replay', 404, 'No run')]);
  await assert.rejects(scenes.find('open_the_oven-12').make(() => {}), /No run/);
});

test('a replay the viewer no longer knows, as after it started again, fails the making', async () => {
  const { scenes } = await registered([LISTING, status(StoredRunReplayState.BUILDING), replays()]);
  await assert.rejects(scenes.find('open_the_oven-12').make(() => {}), /the viewer no longer replays open the oven, run 12; choose it again/);
});
