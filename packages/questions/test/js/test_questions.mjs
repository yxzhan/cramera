import { test } from 'node:test';
import assert from 'node:assert/strict';

import { BUSY_CLASS } from 'cramera-viewer/core/busy.js';
import { EventBus } from 'cramera-viewer/core/event-bus.js';
import { ViewerApi } from 'cramera-viewer/core/viewer-api.js';
import { PanelHost } from 'cramera-viewer/panels/panel-host.js';
import { QuerySlot } from 'cramera-viewer/panels/query-slot.js';
import {
  AnswerColumn,
  BundleFile,
  GraphViewKey,
  GraphViewName,
  PluginName,
  PresetCatalogKey,
  PresetKey,
  QueryAnswerKey,
  QueryRequestKey,
  QueryScope,
  QueryTranslationKey,
  QuestionMatchKey,
  QuestionRequestKey,
  QuestionsParameter,
  QuestionsRoute,
  RecordedAnswerKey,
  RecordedAnswersKey,
  ReplayWindowKey,
  ScopeDescriptionKey,
  Serving,
  VerbalizationKey,
  ViewerEvent,
  ViewerInfoKey,
} from 'cramera-viewer/protocol.js';
import { FakeDocument } from 'cramera-testing/fake-document.mjs';

import { AnswerView } from '../../src/cramera_questions/web/answer-view.js';
import { VIEW_TITLES } from '../../src/cramera_questions/web/graph-panel.js';
import { graphPanelOf, register } from '../../src/cramera_questions/web/index.js';
import { QuestionsClient } from '../../src/cramera_questions/web/questions-client.js';
import { Hint, QuestionsPanel, Status } from '../../src/cramera_questions/web/questions-panel.js';
import { AnswerSources, NotRecorded, RecordedAnswersClient, SceneSource } from '../../src/cramera_questions/web/recorded-answers.js';

const BASE = 'https://sunava.github.io/cramera/';

const CATALOG = {
  [PresetCatalogKey.OK]: true,
  [PresetCatalogKey.SCOPES]: [{ [ScopeDescriptionKey.NAME]: QueryScope.EPISODIC_MEMORY, [ScopeDescriptionKey.LABEL]: 'Episode' }],
  [PresetCatalogKey.PRESETS]: [
    { [PresetKey.TEXT]: 'which robot is this?', [PresetKey.CODE]: 'the(entity(robot))', [PresetKey.SCOPE]: QueryScope.EPISODIC_MEMORY },
    { [PresetKey.TEXT]: 'what is the robot doing now?', [PresetKey.CODE]: 'live()', [PresetKey.SCOPE]: QueryScope.CURRENT_STATE, [PresetKey.REQUIRES_LIVE]: true },
  ],
};

const ANSWER = {
  [QueryAnswerKey.OK]: true,
  [QueryAnswerKey.ROWS]: [{ x: 1, [AnswerColumn.TYPE]: 'Robot', [AnswerColumn.ENTITY]: 'pr2' }],
  [QueryAnswerKey.COUNT]: 1,
  [QueryAnswerKey.HIGHLIGHT]: ['base_link'],
  [QueryAnswerKey.REPLAY]: [{ [ReplayWindowKey.FIRST_FRAME]: 12, [ReplayWindowKey.LAST_FRAME]: 40 }],
  [QueryAnswerKey.VERBALIZATION]: { [VerbalizationKey.TEXT]: 'the robot', [VerbalizationKey.HTML]: '<b>the robot</b>' },
};

/**
 * @returns {{client: Object, calls: Array}} A client answering from fixed documents.
 */
function fakeClient(match = { [QuestionMatchKey.MATCHED]: true, [QuestionMatchKey.PRESET]: CATALOG[PresetCatalogKey.PRESETS][0] }) {
  const calls = [];
  return {
    calls,
    client: {
      presets: async (scene) => { calls.push(['presets', scene]); return CATALOG; },
      query: async (scene, code, scope) => { calls.push(['query', scene, code, scope]); return ANSWER; },
      question: async (scene, text) => { calls.push(['question', scene, text]); return match; },
    },
  };
}

function published(bus, event) {
  const payloads = [];
  bus.subscribe(event, (payload) => payloads.push(payload));
  return payloads;
}

// %% client

test('the client calls the plugin routes below the page base', async () => {
  const requests = [];
  const fetch = async (url, init) => {
    requests.push({ url, init });
    return { ok: true, headers: new Map(), json: async () => ({}) };
  };
  const client = new QuestionsClient(new ViewerApi(fetch, BASE));
  await client.presets('pr2 warehouse');
  await client.query('cell', 'code()', QueryScope.EPISODIC_MEMORY);
  await client.question('cell', 'which robot?');
  const presets = new URL(requests[0].url);
  assert.equal(presets.pathname, `/cramera/api/plugins/${PluginName.QUESTIONS}/${QuestionsRoute.PRESETS}`);
  assert.equal(presets.searchParams.get(QuestionsParameter.SCENE), 'pr2 warehouse');
  assert.deepEqual(JSON.parse(requests[1].init.body), { [QueryRequestKey.SCENE]: 'cell', [QueryRequestKey.CODE]: 'code()', [QueryRequestKey.SCOPE]: QueryScope.EPISODIC_MEMORY });
  assert.deepEqual(JSON.parse(requests[2].init.body), { [QuestionRequestKey.SCENE]: 'cell', [QuestionRequestKey.TEXT]: 'which robot?' });
});

// %% answers

test('an answer shows its English reading as text, describing columns first, and Play NEEM buttons', () => {
  const replayed = [];
  const view = new AnswerView(new FakeDocument(), (window) => replayed.push(window));
  view.show(ANSWER);
  const [reading, count, table] = view.element.children;
  assert.equal(reading.textContent, 'the robot');
  assert.match(count.textContent, /^1 answer$/);
  const headings = table.children[0].children.map((cell) => cell.textContent);
  assert.deepEqual(headings, ['Entity', 'Type', 'x', '']);
  const button = table.children[1].children[3].children[0];
  assert.equal(button.textContent, 'Play NEEM');
  assert.equal(button.title, 'Frames 12 to 40');
  button.dispatch('click');
  assert.deepEqual(replayed, [ANSWER[QueryAnswerKey.REPLAY][0]]);
});

test('pressing an answer\'s row picks its entity, to light it up in the 3D view', () => {
  const picked = [];
  const view = new AnswerView(new FakeDocument(), () => {}, (entity) => picked.push(entity));
  view.show({ ...ANSWER, [QueryAnswerKey.ROWS]: [{ [AnswerColumn.ENTITY]: 'TracyLeftArm' }, { [AnswerColumn.VALUE]: 3 }] });
  const [, , table] = view.element.children;
  table.children[1].dispatch('click');
  table.children[2].dispatch('click');
  assert.deepEqual(picked, ['TracyLeftArm']);
  assert.equal(table.children[1].className, 'pickable');
  assert.equal(table.children[2].className, '');
});

test('a replay window recorded in seconds since the epoch offers no replay', () => {
  const view = new AnswerView(new FakeDocument(), () => {});
  view.show({ ...ANSWER, [QueryAnswerKey.REPLAY]: [{ start: 1790848799.0, end: 1790848801.0 }] });
  const [, , table] = view.element.children;
  assert.deepEqual(table.children[1].children[3].children, []);
});

test('an answer shows the statement it was translated into under its reading', () => {
  const translation = { [QueryTranslationKey.LANGUAGE]: 'SQL', [QueryTranslationKey.STATEMENT]: 'SELECT * FROM robot' };
  const view = new AnswerView(new FakeDocument(), () => {});
  view.show({ ...ANSWER, [QueryAnswerKey.TRANSLATION]: translation });
  const [, shown] = view.element.children;
  const [language, statement] = shown.children;
  assert.equal(language.textContent, `answered in ${translation[QueryTranslationKey.LANGUAGE]}`);
  assert.equal(statement.textContent, translation[QueryTranslationKey.STATEMENT]);
});

test('a failed answer shows its reason', () => {
  const view = new AnswerView(new FakeDocument(), () => {});
  view.show({ [QueryAnswerKey.OK]: false, [QueryAnswerKey.ERROR]: 'NameError: robot' });
  assert.equal(view.element.children[0].className, 'error');
  assert.equal(view.element.children[0].textContent, 'NameError: robot');
});

// %% panel

/**
 * @param {Object} client A client.
 * @returns {SceneSource} The client as the source of a scene, with its catalog.
 */
function sourceOf(client, recordedAt = null) {
  return new SceneSource(client, CATALOG, recordedAt);
}

test('a scene offers its ready-made questions, and one runs, reads back, highlights and replays', async () => {
  const bus = new EventBus();
  const highlights = published(bus, ViewerEvent.ENTITY_HIGHLIGHTED);
  const frames = published(bus, ViewerEvent.FRAME_REQUESTED);
  const playback = published(bus, ViewerEvent.PLAYBACK_REQUESTED);
  const { client, calls } = fakeClient();
  const panel = new QuestionsPanel(new FakeDocument(), bus);
  panel.showScene('cell', sourceOf({ ...client, readOnly: false }));
  assert.equal(panel.status.textContent, Status.LIVE);
  assert.equal(panel.status.classList.contains(BUSY_CLASS), false);
  const presets = panel.element.findAll((element) => element.className === 'preset');
  assert.deepEqual(presets.map((button) => button.textContent), ['which robot is this?']);
  presets[0].dispatch('click');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(calls.at(-1), ['query', 'cell', 'the(entity(robot))', QueryScope.EPISODIC_MEMORY]);
  assert.deepEqual(highlights, [[], ANSWER[QueryAnswerKey.HIGHLIGHT]]);
  const [reading] = panel.element.findAll((element) => element.className === 'question');
  assert.equal(reading.textContent, ANSWER[QueryAnswerKey.VERBALIZATION][VerbalizationKey.TEXT]);
  const table = panel.element.findAll((element) => element.tagName === 'TABLE')[0];
  table.children[1].children[3].children[0].dispatch('click');
  assert.deepEqual(frames, [12]);
  assert.deepEqual(playback, [true]);
});

test('before anything is asked only the question box says what to do', () => {
  const panel = new QuestionsPanel(new FakeDocument(), new EventBus());
  const [reading] = panel.element.findAll((element) => element.className === 'question');
  assert.equal(reading.hidden, true);
  const [answer] = panel.element.findAll((element) => element.className === 'answer');
  assert.deepEqual(answer.children, []);
  const [question] = panel.element.findAll((element) => element.type === 'search');
  assert.match(question.placeholder, /Ask in plain English/);
  assert.equal(panel.status.textContent, Status.LOADING);
  assert.equal(panel.status.classList.contains(BUSY_CLASS), true);
});

test('the answer shows the waiting sign until it arrives', async () => {
  let answer;
  const client = { readOnly: false, query: () => new Promise((resolve) => { answer = resolve; }) };
  const panel = new QuestionsPanel(new FakeDocument(), new EventBus());
  panel.showScene('cell', sourceOf(client));
  const running = panel.run('the(entity(robot))', QueryScope.EPISODIC_MEMORY);
  const [waiting] = panel.element.findAll((element) => element.textContent === 'Answering…');
  assert.equal(waiting.classList.contains(BUSY_CLASS), true);
  assert.equal(waiting.getAttribute('aria-busy'), 'true');
  answer(ANSWER);
  await running;
  assert.equal(panel.element.findAll((element) => element.classList.contains(BUSY_CLASS)).length, 0);
  assert.equal(panel.element.findAll((element) => element.tagName === 'TABLE').length, 1);
});

test('a question runs the preset it matches, or says why none does', async () => {
  const matched = fakeClient();
  const panel = new QuestionsPanel(new FakeDocument(), new EventBus());
  panel.showScene('cell', sourceOf(matched.client));
  await panel.ask('Which robot is this one?');
  assert.deepEqual(matched.calls.slice(-2).map((call) => call[0]), ['question', 'query']);
  const unmatched = fakeClient({ [QuestionMatchKey.MATCHED]: false, [QuestionMatchKey.REPLY]: 'I do not know that one.' });
  const other = new QuestionsPanel(new FakeDocument(), new EventBus());
  other.showScene('cell', sourceOf(unmatched.client));
  await other.ask('What is the weather?');
  assert.match(other.element.innerText, /I do not know that one\./);
  assert.equal(unmatched.calls.some((call) => call[0] === 'query'), false);
});

test('nothing is asked before a scene is shown or for empty text', async () => {
  const { client, calls } = fakeClient();
  const panel = new QuestionsPanel(new FakeDocument(), new EventBus());
  await panel.ask('which robot?');
  await panel.run('code()', QueryScope.EPISODIC_MEMORY);
  panel.showScene('cell', sourceOf(client));
  await panel.ask('   ');
  assert.deepEqual(calls, []);
});

test('the query box\'s placeholder reads as a hint with an example, not as a typed query', () => {
  const panel = new QuestionsPanel(new FakeDocument(), new EventBus());
  panel.showScene('cell', sourceOf(fakeClient().client));
  const [code] = panel.element.findAll((element) => element.tagName === 'TEXTAREA');
  assert.equal(code.placeholder, Hint.QUERY);
  assert.match(code.placeholder, /^Type a query/);
  assert.match(code.placeholder, /for example the\(entity\(robot\)\)/);
});

test('Run with an empty query box says what to type instead of doing nothing', async () => {
  const { client, calls } = fakeClient();
  const panel = new QuestionsPanel(new FakeDocument(), new EventBus());
  panel.showScene('cell', sourceOf(client));
  const [run] = panel.element.findAll((element) => element.className === 'run');
  run.dispatch('click');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(calls, []);
  const [answer] = panel.element.findAll((element) => element.className === 'answer');
  assert.equal(answer.innerText, Hint.EMPTY_QUERY);
});

test('Ask with an empty question box says what to type instead of doing nothing', async () => {
  const { client, calls } = fakeClient();
  const panel = new QuestionsPanel(new FakeDocument(), new EventBus());
  panel.showScene('cell', sourceOf(client));
  await panel.ask('  ');
  assert.deepEqual(calls, []);
  const [answer] = panel.element.findAll((element) => element.className === 'answer');
  assert.equal(answer.innerText, Hint.EMPTY_QUESTION);
});

test('a scene whose questions cannot be listed says why', () => {
  const panel = new QuestionsPanel(new FakeDocument(), new EventBus());
  const failed = { [PresetCatalogKey.OK]: false, [PresetCatalogKey.ERROR]: 'krrood is missing' };
  panel.showScene('cell', new SceneSource(fakeClient().client, failed, null));
  assert.equal(panel.status.textContent, Status.UNAVAILABLE);
  assert.match(panel.element.innerText, /krrood is missing/);
});

test('recorded answers disable the query boxes and say why', () => {
  const panel = new QuestionsPanel(new FakeDocument(), new EventBus());
  panel.showScene('cell', sourceOf({ ...fakeClient().client, readOnly: true }, '2026-10-23T10:00:00Z'));
  const [code] = panel.element.findAll((element) => element.tagName === 'TEXTAREA');
  const [question] = panel.element.findAll((element) => element.tagName === 'INPUT');
  assert.equal(code.disabled, true);
  assert.equal(question.disabled, true);
  assert.equal(code.placeholder, Hint.QUERY_DISABLED);
  const [note] = panel.element.findAll((element) => element.className === 'recorded-note');
  assert.equal(note.hidden, false);
  assert.equal(note.textContent, Hint.RECORDED);
  assert.equal(panel.status.textContent, 'recorded answers · 2026-10-23T10:00:00Z');
});

// %% recorded answers

const RECORDED = {
  [RecordedAnswersKey.FORMAT_VERSION]: '1.0',
  [RecordedAnswersKey.SCENE]: 'cell',
  [RecordedAnswersKey.RECORDED_AT]: '2026-10-23T10:00:00Z',
  [RecordedAnswersKey.PRESETS]: CATALOG,
  [RecordedAnswersKey.ANSWERS]: [
    { [RecordedAnswerKey.CODE]: 'the(entity(robot))', [RecordedAnswerKey.SCOPE]: QueryScope.EPISODIC_MEMORY, [RecordedAnswerKey.ANSWER]: ANSWER },
  ],
  [RecordedAnswersKey.GRAPHS]: [{ [GraphViewKey.VIEW]: GraphViewName.PLAN, [GraphViewKey.NODES]: [] }],
};

/**
 * @param {Object<string, Object>} files The answer of each path below the base.
 * @param {Array<string>} requested Collects the requested URLs.
 * @returns {function(string): Promise<Object>} A fetch answering only those files.
 */
function filesFetch(files, requested = []) {
  return async (url) => {
    requested.push(url);
    const path = new URL(url).pathname.replace('/cramera/', '');
    const found = files[path];
    return found
      ? { ok: true, status: 200, headers: new Map(), json: async () => found }
      : { ok: false, status: 404, statusText: 'Not Found', headers: new Map(), json: async () => ({}) };
  };
}

const RECORDED_PATH = `scenes/cell/${BundleFile.RECORDED_ANSWERS}`;

test('recorded answers answer the recorded queries and views, and nothing else', async () => {
  const requested = [];
  const client = new RecordedAnswersClient(new ViewerApi(filesFetch({ [RECORDED_PATH]: RECORDED }, requested), BASE));
  assert.equal(client.readOnly, true);
  assert.deepEqual(await client.presets('cell'), CATALOG);
  assert.deepEqual(await client.query('cell', 'the(entity(robot))', QueryScope.EPISODIC_MEMORY), ANSWER);
  assert.deepEqual(await client.query('cell', 'other()', QueryScope.EPISODIC_MEMORY), { [QueryAnswerKey.OK]: false, [QueryAnswerKey.ERROR]: NotRecorded.QUERY });
  assert.equal((await client.graph('cell', GraphViewName.PLAN))[GraphViewKey.VIEW], GraphViewName.PLAN);
  assert.equal((await client.graph('cell', GraphViewName.KINEMATICS))[GraphViewKey.ERROR], NotRecorded.VIEW);
  assert.equal((await client.question('cell', 'which robot?'))[QuestionMatchKey.MATCHED], false);
  assert.equal(requested.length, 1);
});

test('a scene without recorded answers says so', async () => {
  const client = new RecordedAnswersClient(new ViewerApi(filesFetch({}), BASE));
  assert.equal((await client.presets('cell'))[PresetCatalogKey.ERROR], NotRecorded.SCENE);
  assert.equal((await client.graph('cell', GraphViewName.PLAN))[GraphViewKey.ERROR], NotRecorded.SCENE);
});

test('the routes answer where they list the scene\'s questions, else the recorded answers', async () => {
  const api = new ViewerApi(filesFetch({ [RECORDED_PATH]: RECORDED }), BASE);
  const recorded = new RecordedAnswersClient(api);
  const answering = { presets: async () => CATALOG, readOnly: false };
  const served = await new AnswerSources(answering, recorded).forScene('cell');
  assert.equal(served.client, answering);
  assert.equal(served.recordedAt, null);
  const missing = { presets: async () => ({ [PresetCatalogKey.OK]: false, [PresetCatalogKey.ERROR]: 'krrood is missing' }) };
  const fallback = await new AnswerSources(missing, recorded).forScene('cell');
  assert.equal(fallback.client, recorded);
  assert.equal(fallback.recordedAt, RECORDED[RecordedAnswersKey.RECORDED_AT]);
  const unreachable = { presets: async () => { throw new Error('404'); } };
  assert.equal((await new AnswerSources(unreachable, recorded).forScene('cell')).client, recorded);
  const staticSite = await new AnswerSources(null, recorded).forScene('cell');
  assert.equal(staticSite.client, recorded);
  const nothing = await new AnswerSources(missing, new RecordedAnswersClient(new ViewerApi(filesFetch({}), BASE))).forScene('cell');
  assert.equal(nothing.client, missing);
  assert.equal(nothing.catalog[PresetCatalogKey.ERROR], 'krrood is missing');
  const nothingStatic = await new AnswerSources(null, new RecordedAnswersClient(new ViewerApi(filesFetch({}), BASE))).forScene('cell');
  assert.equal(nothingStatic.catalog[PresetCatalogKey.ERROR], NotRecorded.SCENE);
});

// %% registration

/**
 * @param {Object} info The viewer's information.
 * @param {function} fetch Answers the requests.
 * @returns {{context: Object, document: FakeDocument}} What register receives.
 */
function contextOf(info, fetch) {
  const document = new FakeDocument();
  const bus = new EventBus();
  const panels = new PanelHost(document.createElement('aside'));
  const query = new QuerySlot(document.createElement('section'));
  const view = { renderer: { domElement: { ownerDocument: document } } };
  return { document, context: { bus, panels, query, api: new ViewerApi(fetch, BASE), view, info } };
}

test('registering fills the query slot, adds a tab per graph view and follows the shown scene', async () => {
  const requested = [];
  const answers = { [`api/plugins/${PluginName.QUESTIONS}/${QuestionsRoute.PRESETS}`]: CATALOG, [`api/plugins/${PluginName.QUESTIONS}/${QuestionsRoute.GRAPH}`]: { [GraphViewKey.NODES]: [] } };
  const { document, context } = contextOf({ [ViewerInfoKey.SERVING]: Serving.SERVER }, filesFetch(answers, requested));
  const panel = register(context);
  assert.equal(context.query.occupant, PluginName.QUESTIONS);
  assert.deepEqual(context.panels.identifiers(), Object.keys(VIEW_TITLES).map(graphPanelOf));
  assert.equal(document.head.children.length, 1);
  context.bus.publish(ViewerEvent.SCENE_LOADED, { name: 'cell' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(panel.element.findAll((element) => element.className === 'preset').length, 1);
  assert.ok(requested.every((url) => url.includes('/api/plugins/')));
});

test('where the scene page has a Knowledge panel, the graph views join it, the world\'s first', async () => {
  const { KnowledgePanel } = await import('cramera-viewer/panels/knowledge-panel.js');
  const { context, document } = contextOf({ [ViewerInfoKey.SERVING]: Serving.SERVER }, filesFetch({}));
  context.knowledge = new KnowledgePanel(document);
  register(context);
  assert.deepEqual(context.panels.identifiers(), []);
  assert.equal(context.knowledge.shown, graphPanelOf(GraphViewName.KINEMATICS));
  const switches = context.knowledge.panel.element.children[1].children.map((button) => button.textContent);
  assert.deepEqual(switches, [VIEW_TITLES[GraphViewName.KINEMATICS], VIEW_TITLES[GraphViewName.PLAN], VIEW_TITLES[GraphViewName.STATECHART]]);
});

test('while a loaded scene\'s questions are read, the panel and every graph tab show the waiting sign', async () => {
  let answer;
  const pending = new Promise((resolve) => { answer = resolve; });
  const fetch = async (url) => {
    await pending;
    return filesFetch({ [`api/plugins/${PluginName.QUESTIONS}/${QuestionsRoute.PRESETS}`]: CATALOG, [`api/plugins/${PluginName.QUESTIONS}/${QuestionsRoute.GRAPH}`]: { [GraphViewKey.NODES]: [] } })(url);
  };
  const { context } = contextOf({ [ViewerInfoKey.SERVING]: Serving.SERVER }, fetch);
  const tabs = [];
  const add = context.panels.add.bind(context.panels);
  context.panels.add = (side, tabbed) => { tabs.push(side); return add(side, tabbed); };
  const panel = register(context);
  context.bus.publish(ViewerEvent.SCENE_LOADED, { name: 'cell' });
  const waiting = () => tabs.map((tab) => tab.element.findAll((element) => element.className === 'graph-empty')[0].classList.contains(BUSY_CLASS));
  assert.equal(panel.status.classList.contains(BUSY_CLASS), true);
  assert.deepEqual(waiting(), Object.keys(VIEW_TITLES).map(() => true));
  answer();
  for (let turn = 0; turn < 6; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(panel.status.classList.contains(BUSY_CLASS), false);
  assert.deepEqual(waiting(), Object.keys(VIEW_TITLES).map(() => false));
});

test('a first scene that cannot be shown ends the waiting sign; a scene shown before stays asked', () => {
  const { context } = contextOf({ [ViewerInfoKey.SERVING]: Serving.SERVER }, filesFetch({}));
  const panel = register(context);
  context.bus.publish(ViewerEvent.SCENE_FAILED, 'No such scene');
  assert.equal(panel.status.textContent, Status.NO_SCENE);
  assert.equal(panel.status.classList.contains(BUSY_CLASS), false);
  panel.showScene('cell', sourceOf({ ...fakeClient().client, readOnly: false }));
  context.bus.publish(ViewerEvent.SCENE_FAILED, 'No such scene');
  assert.equal(panel.status.textContent, Status.LIVE);
});

test('on a static site registering reads the recorded answers and asks no route', async () => {
  const requested = [];
  const { context } = contextOf({ [ViewerInfoKey.SERVING]: Serving.STATIC }, filesFetch({ [RECORDED_PATH]: RECORDED }, requested));
  const panel = register(context);
  context.bus.publish(ViewerEvent.SCENE_LOADED, { name: 'cell' });
  for (let turn = 0; turn < 4; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(requested.length > 0);
  assert.ok(requested.every((url) => url.endsWith(RECORDED_PATH)));
  assert.match(panel.status.textContent, /recorded answers/);
});
