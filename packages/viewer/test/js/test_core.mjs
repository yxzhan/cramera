import { test } from 'node:test';
import assert from 'node:assert/strict';

import { EventBus } from '../../src/cramera/web/core/event-bus.js';
import { BUSY_CLASS, Progress, PROGRESS_CLASS, PROGRESS_PROPERTY, showBusy } from '../../src/cramera/web/core/busy.js';
import { PageStatus } from '../../src/cramera/web/core/page-status.js';
import { RequestFailed, ViewerApi } from '../../src/cramera/web/core/viewer-api.js';
import { SceneOffer, SceneOffers } from '../../src/cramera/web/core/scene-offers.js';
import { ErrorKey, IndexEntryKey, PageState, PageStateAttribute, RobotTaskKey, ViewerEvent, ViewerRoute } from '../../src/cramera/web/protocol.js';
import { FakeDocument } from './support/fake-document.mjs';

// %% event bus

test('listeners receive the payloads of their event in subscription order', () => {
  const bus = new EventBus();
  const received = [];
  bus.subscribe(ViewerEvent.FRAME_CHANGED, (frame) => received.push(['first', frame]));
  bus.subscribe(ViewerEvent.FRAME_CHANGED, (frame) => received.push(['second', frame]));
  bus.subscribe(ViewerEvent.SCENE_LOADED, () => received.push(['other']));
  bus.publish(ViewerEvent.FRAME_CHANGED, 7);
  assert.deepEqual(received, [['first', 7], ['second', 7]]);
});

test('an unsubscribed listener is no longer called', () => {
  const bus = new EventBus();
  let calls = 0;
  const unsubscribe = bus.subscribe(ViewerEvent.FRAME_CHANGED, () => calls++);
  unsubscribe();
  bus.publish(ViewerEvent.FRAME_CHANGED, 1);
  assert.equal(calls, 0);
  assert.equal(bus.listenerCount(ViewerEvent.FRAME_CHANGED), 0);
});

test('a listener that unsubscribes while being called does not disturb the others', () => {
  const bus = new EventBus();
  const received = [];
  const unsubscribe = bus.subscribe(ViewerEvent.FRAME_CHANGED, () => { received.push('once'); unsubscribe(); });
  bus.subscribe(ViewerEvent.FRAME_CHANGED, () => received.push('always'));
  bus.publish(ViewerEvent.FRAME_CHANGED, 1);
  bus.publish(ViewerEvent.FRAME_CHANGED, 2);
  assert.deepEqual(received, ['once', 'always', 'always']);
});

// %% page status

test('the page status writes the state for tools and the line for people', () => {
  const document = new FakeDocument();
  const line = document.createElement('p');
  const status = new PageStatus(document.documentElement, line);
  status.loading('Loading cell');
  assert.equal(status.state, PageState.LOADING);
  status.ready('Showing cell');
  assert.equal(document.documentElement.dataset[PageStateAttribute.STATE], PageState.READY);
  assert.equal(document.documentElement.dataset[PageStateAttribute.STATUS], 'Showing cell');
  assert.equal(line.textContent, 'Showing cell');
  status.failed('Scene missing');
  assert.equal(line.dataset.state, PageState.FAILED);
});

test('the page status shows the waiting sign while the page loads, with the progress it knows', () => {
  const document = new FakeDocument();
  const line = document.createElement('p');
  const status = new PageStatus(document.documentElement, line);
  status.loading('Loading cell: 2 of 8 files', new Progress(2, 8));
  assert.equal(line.classList.contains(BUSY_CLASS), true);
  assert.equal(line.style.getPropertyValue(PROGRESS_PROPERTY), '0.250');
  status.ready('Showing cell');
  assert.equal(line.classList.contains(BUSY_CLASS), false);
  assert.equal(line.style.getPropertyValue(PROGRESS_PROPERTY), '');
  status.loading('Loading other');
  assert.equal(line.classList.contains(PROGRESS_CLASS), false);
  status.failed('Scene missing');
  assert.equal(line.getAttribute('aria-busy'), 'false');
});

test('the page status counts a scene\'s files once their number is known', () => {
  const document = new FakeDocument();
  const line = document.createElement('p');
  const status = new PageStatus(document.documentElement, line);
  status.loadingFiles('cell');
  assert.equal(line.textContent, 'Loading cell…');
  assert.equal(line.classList.contains(PROGRESS_CLASS), false);
  status.loadingFiles('cell', 3, 12);
  assert.equal(line.textContent, 'Loading cell: 3 of 12 files');
  assert.equal(line.style.getPropertyValue(PROGRESS_PROPERTY), '0.250');
  assert.equal(status.state, PageState.LOADING);
});

// %% waiting sign

test('the waiting sign marks an element, with a bar only where the amount is known', () => {
  const element = new FakeDocument().createElement('p');
  showBusy(element, true);
  assert.equal(element.classList.contains(BUSY_CLASS), true);
  assert.equal(element.getAttribute('aria-busy'), 'true');
  assert.equal(element.classList.contains(PROGRESS_CLASS), false);
  showBusy(element, true, new Progress(3, 12));
  assert.equal(element.classList.contains(PROGRESS_CLASS), true);
  assert.equal(element.style.getPropertyValue(PROGRESS_PROPERTY), '0.250');
  showBusy(element, true, new Progress(0, 0));
  assert.equal(element.classList.contains(PROGRESS_CLASS), false);
  assert.equal(element.style.getPropertyValue(PROGRESS_PROPERTY), '');
  showBusy(element, false, new Progress(12, 12));
  assert.equal(element.classList.contains(BUSY_CLASS), false);
  assert.equal(element.classList.contains(PROGRESS_CLASS), false);
  assert.equal(element.getAttribute('aria-busy'), 'false');
});

test('progress is a share from 0 to 1, and 0 while the total is unknown', () => {
  assert.equal(new Progress(5, 10).fraction, 0.5);
  assert.equal(new Progress(14, 10).fraction, 1);
  assert.equal(new Progress(3, 0).known, false);
  assert.equal(new Progress(3, 0).fraction, 0);
});

// %% API

/**
 * @param {Object<string, {status: number, body: *, type?: string}>} answers Answers by URL.
 * @returns {{fetch: Function, requested: Array<string>}} A fetch function and the URLs it was asked for.
 */
function fakeFetch(answers) {
  const requested = [];
  const fetch = async (url) => {
    requested.push(url);
    const answer = answers[url];
    return {
      ok: answer.status < 400,
      status: answer.status,
      statusText: 'Status text',
      headers: new Map([['Content-Type', answer.type ?? 'application/json']]),
      json: async () => answer.body,
    };
  };
  return { fetch, requested };
}

test('routes resolve against the base, so the viewer works below a path', async () => {
  const base = 'https://sunava.github.io/cramera/';
  const { fetch, requested } = fakeFetch({ [`${base}api/info`]: { status: 200, body: { version: '1.0.0' } } });
  const api = new ViewerApi(fetch, base);
  assert.deepEqual(await api.info(), { version: '1.0.0' });
  assert.equal(requested[0], base + ViewerRoute.INFO.slice(1));
  assert.equal(api.sceneFileUrl('cell one', 'scene.json'), `${base}scenes/cell%20one/scene.json`);
});

test('an error answer names the reason the viewer gave', async () => {
  const base = 'http://localhost:8711/';
  const url = `${base}api/scenes`;
  const { fetch } = fakeFetch({ [url]: { status: 404, body: { [ErrorKey.ERROR]: 'No such scene.' } } });
  await assert.rejects(new ViewerApi(fetch, base).scenes(), (error) => error instanceof RequestFailed && error.status === 404 && error.reason === 'No such scene.');
});

test('an error answer that is not JSON falls back to the status text', async () => {
  const base = 'http://localhost:8711/';
  const url = `${base}scenes/cell/scene.json`;
  const { fetch } = fakeFetch({ [url]: { status: 502, body: null, type: 'text/html' } });
  await assert.rejects(new ViewerApi(fetch, base).sceneJson('cell', 'scene.json'), (error) => error.reason === 'Status text');
});

// %% scene addresses

import { robotTaskOf, SCENE_PARAMETER, sceneOf, withLive, withNewest, withRobotTask, withScene } from '../../src/cramera/web/core/scene-address.js';
import { comparable, describeRobotTask, isNamedAfter, isRobotTask } from '../../src/cramera/web/core/robot-task.js';

test('a page address names the bundle to show', () => {
  assert.equal(sceneOf(`https://sunava.github.io/cramera/?${SCENE_PARAMETER}=cell&x=1`), 'cell');
  assert.equal(sceneOf('https://sunava.github.io/cramera/'), null);
  assert.equal(withScene('https://sunava.github.io/cramera/?x=1', 'a b').href, 'https://sunava.github.io/cramera/?x=1&scene=a+b');
});

test('a page address names a robot task by its robot, task and environment', () => {
  const href = 'http://localhost:8711/?robot=panda_omron&task=TurnOnSinkFaucet&live=http://127.0.0.1:8765';
  assert.deepEqual(robotTaskOf(href), { [RobotTaskKey.ROBOT]: 'panda_omron', [RobotTaskKey.TASK]: 'TurnOnSinkFaucet' });
  assert.deepEqual(robotTaskOf('http://localhost:8711/?environment=loft&task='), { [RobotTaskKey.ENVIRONMENT]: 'loft' });
  assert.equal(robotTaskOf('http://localhost:8711/?scene=cell'), null);
});

test('showing a bundle names its robot and task, and its environment only where the address did', () => {
  const faucet = { [RobotTaskKey.ENVIRONMENT]: 'loft', [RobotTaskKey.ROBOT]: 'pr2', [RobotTaskKey.TASK]: 'TurnOnSinkFaucet' };
  const shown = withScene('http://localhost:8711/?live=http://127.0.0.1:8765&panel=live', 'loft_pr2_TurnOnSinkFaucet', faucet);
  assert.equal(shown.href, 'http://localhost:8711/?panel=live&scene=loft_pr2_TurnOnSinkFaucet&robot=pr2&task=TurnOnSinkFaucet');
  const narrowed = withScene('http://localhost:8711/?environment=galley&robot=pr2', 'loft_pr2_TurnOnSinkFaucet', faucet);
  assert.deepEqual(robotTaskOf(narrowed.href), faucet);
  const plain = withScene(narrowed.href, 'cell', null);
  assert.equal(plain.href, 'http://localhost:8711/?scene=cell');
  assert.equal(withRobotTask('http://localhost:8711/?robot=pr2', { [RobotTaskKey.ROBOT]: 'tiago' }).href, 'http://localhost:8711/?robot=tiago');
});

test('the newest bundle of a robot task is named by the robot task alone', () => {
  const faucet = { [RobotTaskKey.ENVIRONMENT]: 'loft', [RobotTaskKey.ROBOT]: 'pr2', [RobotTaskKey.TASK]: 'TurnOnSinkFaucet' };
  const newest = withNewest('http://localhost:8711/?scene=galley_pr2_TurnOnSinkFaucet&robot=pr2&task=TurnOnSinkFaucet&panel=live', faucet);
  assert.equal(newest.href, 'http://localhost:8711/?robot=pr2&task=TurnOnSinkFaucet&panel=live');
  assert.equal(sceneOf(newest.href), null);
});

test('following a live publisher keeps the robot task it waits for', () => {
  const wanted = { [RobotTaskKey.ROBOT]: 'panda_omron', [RobotTaskKey.TASK]: 'TurnOnSinkFaucet' };
  const live = withLive('http://localhost:8711/?scene=cell&robot=pr2&task=pick', 'http://127.0.0.1:8765', wanted);
  assert.equal(live.searchParams.get('live'), 'http://127.0.0.1:8765');
  assert.equal(sceneOf(live.href), null);
  assert.deepEqual(robotTaskOf(live.href), wanted);
  assert.equal(robotTaskOf(withLive(live.href, 'http://127.0.0.1:8765').href), null);
});

test('a robot task matches identifiers or labels alike in case and separators', () => {
  const recorded = { [RobotTaskKey.ENVIRONMENT]: 'loft', [RobotTaskKey.ROBOT]: 'panda_omron', [RobotTaskKey.TASK]: 'TurnOnSinkFaucet' };
  assert.equal(comparable('Panda Omron'), comparable('panda_omron'));
  assert.equal(isRobotTask({ [RobotTaskKey.ROBOT]: 'PandaOmron', [RobotTaskKey.TASK]: 'turnonsinkfaucet' }, recorded), true);
  assert.equal(isRobotTask({ [RobotTaskKey.ROBOT]: 'pr2' }, recorded, { [RobotTaskKey.ROBOT]: 'pr2' }), true);
  assert.equal(isRobotTask({ [RobotTaskKey.ENVIRONMENT]: 'galley' }, recorded), false);
  assert.equal(isRobotTask({ [RobotTaskKey.ROBOT]: 'pr2' }, null), false);
  assert.equal(isRobotTask({}, null), true);
});

test('a name is a robot task demo\'s when it ends in robot and task, after the environment named', () => {
  const wanted = { [RobotTaskKey.ROBOT]: 'tiago', [RobotTaskKey.TASK]: 'two_totes' };
  assert.equal(isNamedAfter(wanted, 'warehouse_tiago_two_totes'), true);
  assert.equal(isNamedAfter({ ...wanted, [RobotTaskKey.ENVIRONMENT]: 'Warehouse' }, 'warehouse_tiago_two_totes'), true);
  assert.equal(isNamedAfter({ ...wanted, [RobotTaskKey.ENVIRONMENT]: 'hall' }, 'warehouse_tiago_two_totes'), false);
  assert.equal(isNamedAfter({ [RobotTaskKey.ROBOT]: 'tiago' }, 'warehouse_tiago_two_totes'), false);
  assert.equal(isNamedAfter(wanted, 'tiago_two_totes'), false);
});

test('a robot task reads as words', () => {
  assert.equal(describeRobotTask({ [RobotTaskKey.ROBOT]: 'pr2', [RobotTaskKey.TASK]: 'pick', [RobotTaskKey.ENVIRONMENT]: 'loft' }), 'pr2 doing pick in loft');
  assert.equal(describeRobotTask({ [RobotTaskKey.TASK]: 'pick' }), 'any robot doing pick');
});

test('a JSON document is posted with its media type and the answer decoded', async () => {
  const base = 'http://localhost:8711/';
  const requests = [];
  const fetch = async (url, init) => {
    requests.push({ url, init });
    return { ok: true, status: 200, headers: new Map(), json: async () => ({ answered: true }) };
  };
  const answer = await new ViewerApi(fetch, base).postJson(`${base}api/plugins/questions/query`, { code: 'x' });
  assert.deepEqual(answer, { answered: true });
  assert.equal(requests[0].init.method, 'POST');
  assert.equal(requests[0].init.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(requests[0].init.body), { code: 'x' });
});

// %% scene offers

test('a plugin\'s offers replace those it made before, and each change is told', () => {
  const offers = new SceneOffers();
  const changes = [];
  offers.onChange(() => changes.push(offers.offers().map((offer) => offer.name)));
  const offer = (name) => new SceneOffer({ [IndexEntryKey.NAME]: name }, async () => name);
  offers.offer('stored-runs', [offer('a'), offer('b')], ['one database could not be read']);
  offers.offer('other', [offer('c')]);
  offers.offer('stored-runs', [offer('b')]);
  assert.deepEqual(changes, [['a', 'b'], ['a', 'b', 'c'], ['b', 'c']]);
  assert.deepEqual(offers.notes(), []);
  assert.equal(offers.find('c').name, 'c');
  assert.equal(offers.find('a'), null);
});
