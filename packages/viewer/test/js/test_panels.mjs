import { test } from 'node:test';
import assert from 'node:assert/strict';

import { DetailsPanel } from '../../src/cramera/web/panels/details-panel.js';
import { DuplicatePanel, PanelHost, SidePanel } from '../../src/cramera/web/panels/panel-host.js';
import { SceneChoice } from '../../src/cramera/web/panels/scene-choice.js';
import { OFFER_ALL_TEXT, ScenePickerView } from '../../src/cramera/web/panels/scene-picker-view.js';
import { PlaybackClock } from '../../src/cramera/web/playback/playback-clock.js';
import { EventMark, formatSeconds, LIVE_NOTE, LOST_NOTE, MarkKind, marksOf, SPEEDS, TimelineView, VIDEO_TEXT } from '../../src/cramera/web/playback/timeline-view.js';
import { DetectedEventKind, IndexEntryKey, IndexKey, RobotTaskKey, SceneKey, SegmentKey } from '../../src/cramera/web/protocol.js';
import { FakeDocument } from './support/fake-document.mjs';

const SEGMENTS = [
  { [SegmentKey.STEP]: 'park', [SegmentKey.START]: 0, [SegmentKey.END]: 9 },
  { [SegmentKey.STEP]: 'pick', [SegmentKey.START]: 20, [SegmentKey.END]: 29 },
];

// %% panel host

test('the first panel is shown and tabs switch between panels', () => {
  const document = new FakeDocument();
  const host = new PanelHost(document.createElement('aside'));
  const first = new SidePanel('a', 'A', document.createElement('section'));
  const second = new SidePanel('b', 'B', document.createElement('section'));
  host.add(first);
  host.add(second);
  assert.equal(host.shown, 'a');
  assert.equal(second.element.hidden, true);
  host.show('b');
  assert.equal(first.element.hidden, true);
  assert.deepEqual(host.identifiers(), ['a', 'b']);
  assert.throws(() => host.add(new SidePanel('a', 'Again', document.createElement('section'))), DuplicatePanel);
});

test('the strip wraps instead of cutting tabs off, and untabbed panels are not chosen first', () => {
  const document = new FakeDocument();
  const host = new PanelHost(document.createElement('aside'));
  host.add(new SidePanel('lab', 'Lab', document.createElement('section')), false);
  host.add(new SidePanel('a', 'A', document.createElement('section')));
  assert.equal(host.shown, 'a');
  assert.equal(host.tabbed('lab'), false);
  assert.equal(host.tabbed('a'), true);
});

test('details name the scene and every file that could not be loaded', () => {
  const document = new FakeDocument();
  const details = new DetailsPanel(document);
  details.show({
    name: 'cell',
    description: { [SceneKey.TASK]: 'pick', [SceneKey.MODELS]: [{ name: 'arm' }], [SceneKey.MISSING_ASSETS]: ['meshes/a.stl'] },
    frames: { frameCount: 10, framesPerSecond: 5 },
    missingFiles: () => ['meshes/b.mtl'],
  });
  const text = details.panel.element.innerText;
  assert.match(text, /cell/);
  assert.match(text, /meshes\/a\.stl, meshes\/b\.mtl/);
  assert.match(text, /10 at 5 per second/);
});

test('details of a live world leave out its reserved name and its single frame, and say how to pick a part', () => {
  const document = new FakeDocument();
  const details = new DetailsPanel(document);
  details.show({ name: '__live__', description: { [SceneKey.MODELS]: [{ name: 'tracy' }] }, frames: { frameCount: 1, framesPerSecond: 1 }, missingFiles: () => [] });
  const text = details.panel.element.innerText;
  assert.doesNotMatch(text, /__live__/);
  assert.doesNotMatch(text, /per second/);
  assert.match(text, /Click a part in the 3D view/);
  details.showSelection({ kind: 'link', name: 'robot_1/table', model: 'tracy' });
  assert.match(details.panel.element.innerText, /Part\s*robot_1\/table/);
  assert.doesNotMatch(details.panel.element.innerText, /Click a part/);
});

// %% picker

test('the scene picker offers the recorded combinations and reports the chosen bundle', () => {
  const document = new FakeDocument();
  const chosen = [];
  const index = {
    [IndexKey.SCENES]: [
      { [IndexEntryKey.NAME]: 'one', [IndexEntryKey.ROBOT]: 'pr2', [IndexEntryKey.ENVIRONMENT]: 'kitchen', [IndexEntryKey.TASK]: 'pick' },
      { [IndexEntryKey.NAME]: 'two', [IndexEntryKey.ROBOT]: 'tiago', [IndexEntryKey.ENVIRONMENT]: 'kitchen', [IndexEntryKey.TASK]: 'pick' },
    ],
  };
  const root = document.createElement('nav');
  new ScenePickerView(root, new SceneChoice(index), (name) => chosen.push(name));
  const robot = root.children[0].children[1];
  assert.equal(robot.disabled, false);
  assert.equal(root.children[1].children[1].disabled, true);
  robot.value = 'tiago';
  robot.dispatch('change');
  assert.deepEqual(chosen, ['two']);
});

test('a picker offering only a robot task\'s bundles offers every bundle on request', () => {
  const document = new FakeDocument();
  const chosen = [];
  const robotTask = (environment) => ({ [RobotTaskKey.ENVIRONMENT]: environment, [RobotTaskKey.ROBOT]: 'pr2', [RobotTaskKey.TASK]: 'pick' });
  const index = {
    [IndexKey.SCENES]: [
      { [IndexEntryKey.NAME]: 'galley_pr2_pick', [IndexEntryKey.ROBOT]: 'pr2', [IndexEntryKey.ENVIRONMENT]: 'Galley', [IndexEntryKey.TASK]: 'pick', [IndexEntryKey.ROBOT_TASK]: robotTask('galley') },
      { [IndexEntryKey.NAME]: 'loft_pr2_pick', [IndexEntryKey.ROBOT]: 'pr2', [IndexEntryKey.ENVIRONMENT]: 'Loft', [IndexEntryKey.TASK]: 'pick', [IndexEntryKey.ROBOT_TASK]: robotTask('loft') },
      { [IndexEntryKey.NAME]: 'tiago_cell', [IndexEntryKey.ROBOT]: 'tiago', [IndexEntryKey.ENVIRONMENT]: 'Cell', [IndexEntryKey.TASK]: 'pour' },
    ],
  };
  const root = document.createElement('nav');
  const choice = new SceneChoice(index, null, { [RobotTaskKey.ROBOT]: 'pr2', [RobotTaskKey.TASK]: 'pick' });
  new ScenePickerView(root, choice, (name) => chosen.push(name));
  assert.equal(root.dataset.filtered, 'true');
  assert.equal(root.children.length, 4);
  assert.equal(root.children[0].children[1].disabled, true);
  const environment = root.children[1].children[1];
  assert.equal(environment.disabled, false);
  environment.value = 'Galley';
  environment.dispatch('change');
  assert.deepEqual(chosen, ['galley_pr2_pick']);
  const all = root.children[3];
  assert.equal(all.textContent, OFFER_ALL_TEXT);
  all.click();
  assert.equal(root.dataset.filtered, 'false');
  assert.equal(root.children.length, 3);
  assert.equal(root.children[0].children[1].disabled, false);
  assert.equal(choice.scene, 'galley_pr2_pick');
});

test('with nothing chosen yet, a picker of one label lets it be chosen', () => {
  const document = new FakeDocument();
  const chosen = [];
  const choice = new SceneChoice({});
  choice.update({}, [{ [IndexEntryKey.NAME]: 'open_the_oven-12', [IndexEntryKey.ROBOT]: 'pr2', [IndexEntryKey.ENVIRONMENT]: 'kitchen', [IndexEntryKey.TASK]: 'open the oven, run 12 (stored run)' }]);
  const root = document.createElement('nav');
  new ScenePickerView(root, choice, (name) => chosen.push(name));
  assert.equal(root.hidden, false);
  const robot = root.children[0].children[1];
  assert.equal(robot.disabled, false);
  assert.equal(root.children[1].children[1].disabled, true);
  robot.value = 'pr2';
  robot.dispatch('change');
  assert.deepEqual(chosen, ['open_the_oven-12']);
  assert.equal(root.children[0].children[1].disabled, true);
});

test('the scene picker shows the notes of the plugins that offer scenes below its pickers', () => {
  const document = new FakeDocument();
  const index = { [IndexKey.SCENES]: [{ [IndexEntryKey.NAME]: 'one', [IndexEntryKey.ROBOT]: 'pr2', [IndexEntryKey.ENVIRONMENT]: 'kitchen', [IndexEntryKey.TASK]: 'pick' }] };
  const notes = ['The runs of sqlite:////gone.sqlite could not be listed: no such file'];
  const root = document.createElement('nav');
  const picker = new ScenePickerView(root, new SceneChoice(index), () => {}, () => notes);
  assert.equal(root.children.length, 4);
  assert.equal(root.children[3].className, 'picker-notes');
  assert.equal(root.children[3].children[0].textContent, notes[0]);
  notes.pop();
  picker.render();
  assert.equal(root.children.length, 3);
});

test('the scene picker says while the chosen scene loads', () => {
  const root = new FakeDocument().createElement('nav');
  const picker = new ScenePickerView(root, new SceneChoice({}), () => {});
  picker.setBusy(true);
  assert.equal(root.getAttribute('aria-busy'), 'true');
  picker.setBusy(false);
  assert.equal(root.getAttribute('aria-busy'), 'false');
});

// %% timeline

test('the controls stay disabled for a still scene and follow a recording\'s clock', () => {
  const document = new FakeDocument();
  const root = document.createElement('footer');
  const sought = [];
  const timeline = new TimelineView(root, (frame) => sought.push(frame), () => {});
  const [buttons, scrub] = root.children;
  const [play, , speed] = buttons.children;
  const [track, text] = scrub.children;
  const [slider, marks] = track.children;
  assert.equal(play.disabled, true);
  assert.equal(slider.disabled, true);
  const clock = new PlaybackClock(10, 31);
  timeline.show(clock, SEGMENTS);
  assert.equal(play.disabled, false);
  assert.equal(speed.children.length, SPEEDS.length);
  assert.equal(marks.children[1].style.left, `${(100 * 20) / 30}%`);
  play.dispatch('click');
  assert.equal(clock.playing, true);
  assert.equal(play.getAttribute('aria-pressed'), 'true');
  speed.value = '4';
  speed.dispatch('change');
  assert.equal(clock.speed, 4);
  slider.value = '12';
  slider.dispatch('input');
  assert.deepEqual(sought, [12]);
  clock.seek(25);
  timeline.update(1);
  assert.equal(marks.children[1].classList.contains('current'), true);
  assert.equal(marks.children[0].classList.contains('current'), false);
  assert.equal(text.textContent, `${formatSeconds(2.5)} / ${formatSeconds(clock.duration)}`);
  assert.equal(text.title, 'frame 25');
  marks.children[0].dispatch('click');
  assert.deepEqual(sought, [12, 0]);
  timeline.show(new PlaybackClock(10, 1), []);
  assert.equal(play.disabled, true);
  assert.equal(marks.children.length, 0);
});

test('the marks show where steps start, pick up and let go, by kind', () => {
  const segments = [
    { [SegmentKey.STEP]: 'reach', [SegmentKey.START]: 0, [SegmentKey.END]: 40, [SegmentKey.PICKS]: 'milk', [SegmentKey.ATTACH]: 10, [SegmentKey.DETACH]: 30 },
    { [SegmentKey.STEP]: 'park', [SegmentKey.START]: 41, [SegmentKey.END]: 50 },
  ];
  const marks = marksOf(segments);
  assert.deepEqual(marks.map((mark) => [mark.kind, mark.frame, mark.segment]), [
    [MarkKind.STEP, 0, 0],
    [MarkKind.PICK, 10, 0],
    [MarkKind.RELEASE, 30, 0],
    [MarkKind.STEP, 41, 1],
  ]);
  assert.match(marks[1].text, /milk/);
  const document = new FakeDocument();
  const root = document.createElement('footer');
  new TimelineView(root, () => {}, () => {}).show(new PlaybackClock(10, 51), segments);
  const drawn = root.children[1].children[0].children[1].children;
  assert.deepEqual(drawn.map((mark) => mark.className), marks.map((mark) => `mark mark-${mark.kind}`));
});

test('detected events are ticked under the slider by kind and seek to their frame', () => {
  const document = new FakeDocument();
  const root = document.createElement('footer');
  const sought = [];
  const timeline = new TimelineView(root, (frame) => sought.push(frame), () => {});
  timeline.show(new PlaybackClock(10, 51), []);
  timeline.showEventMarks([new EventMark(25, DetectedEventKind.SUPPORT, '0:02.5 Support: milk · table')]);
  const [tick] = root.children[1].children[0].children[2].children;
  assert.equal(tick.dataset.kind, DetectedEventKind.SUPPORT);
  assert.equal(tick.style.left, '50%');
  assert.match(tick.title, /milk/);
  assert.equal(root.dataset.events, 'true');
  tick.click();
  assert.deepEqual(sought, [25]);
  timeline.show(new PlaybackClock(10, 51), []);
  assert.equal(root.children[1].children[0].children[2].children.length, 0);
  assert.equal(root.dataset.events, 'false');
});

test('a still scene ticks no detected events', () => {
  const document = new FakeDocument();
  const root = document.createElement('footer');
  const timeline = new TimelineView(root, () => {}, () => {});
  timeline.show(new PlaybackClock(10, 1), []);
  timeline.showEventMarks([new EventMark(0, DetectedEventKind.MOTION, 'Translation: milk')]);
  assert.equal(root.children[1].children[0].children[2].children.length, 0);
});

test('the save button is offered only while a live episode can be saved', () => {
  const document = new FakeDocument();
  const root = document.createElement('footer');
  let saves = 0;
  const timeline = new TimelineView(root, () => {}, () => { saves += 1; });
  const save = root.children[0].children[1];
  assert.equal(save.hidden, true);
  timeline.setSaveOffered(true);
  assert.equal(save.hidden, false);
  save.dispatch('click');
  assert.equal(saves, 1);
});

test('while a live run is followed the timeline says so instead of offering playback', () => {
  const document = new FakeDocument();
  const root = document.createElement('footer');
  const timeline = new TimelineView(root, () => {}, () => {});
  const [play, , speed, video, note] = root.children[0].children;
  assert.equal(note.hidden, true);
  timeline.setLive(true);
  assert.equal(root.dataset.live, 'true');
  assert.deepEqual([play.hidden, speed.hidden, video.hidden, note.hidden], [true, true, true, false]);
  assert.equal(note.textContent, LIVE_NOTE);
  timeline.setLive(true, LOST_NOTE);
  assert.equal(note.textContent, LOST_NOTE);
  timeline.setLive(false);
  assert.deepEqual([play.hidden, speed.hidden, video.hidden, note.hidden], [false, false, false, true]);
});

test('the video button films only a recording with frames and says when it films', () => {
  const document = new FakeDocument();
  const root = document.createElement('footer');
  let asked = 0;
  const timeline = new TimelineView(root, () => {}, () => {}, () => { asked += 1; });
  const video = root.children[0].children[3];
  assert.equal(video.disabled, true);
  timeline.show(new PlaybackClock(10, 31), SEGMENTS);
  assert.equal(video.disabled, false);
  assert.equal(video.textContent, VIDEO_TEXT.RECORD);
  video.dispatch('click');
  assert.equal(asked, 1);
  timeline.setFilming(true);
  assert.equal(video.textContent, VIDEO_TEXT.STOP);
  assert.equal(video.getAttribute('aria-pressed'), 'true');
});

test('playback can be started and paused without a click', () => {
  const document = new FakeDocument();
  const root = document.createElement('footer');
  const timeline = new TimelineView(root, () => {}, () => {});
  timeline.setPlaying(true);
  const clock = new PlaybackClock(10, 31);
  timeline.show(clock, SEGMENTS);
  timeline.setPlaying(true);
  const play = root.children[0].children[0];
  assert.equal(clock.playing, true);
  assert.equal(play.getAttribute('aria-pressed'), 'true');
  timeline.setPlaying(false);
  assert.equal(clock.playing, false);
  assert.equal(play.getAttribute('aria-pressed'), 'false');
});

test('durations read as minutes and seconds with tenths', () => {
  assert.equal(formatSeconds(0), '0:00.0');
  assert.equal(formatSeconds(75.25), '1:15.3');
});

test('the scene picker hides when there are no scenes to choose', () => {
  const document = new FakeDocument();
  const root = document.createElement('nav');
  new ScenePickerView(root, new SceneChoice({}), () => {});
  assert.equal(root.hidden, true);
});

// %% panels a product names

test('a product names the panels that get a tab, in its order; the others are shown only on request', async () => {
  const { PanelHost: Host, SidePanel: Panel } = await import('../../src/cramera/web/panels/panel-host.js');
  const document = new FakeDocument();
  const root = document.createElement('aside');
  const host = new Host(root);
  host.limitTabs(['knowledge', 'details']);
  const panel = (name) => new Panel(name, name, document.createElement('section'));
  for (const name of ['segmind', 'details', 'live', 'knowledge']) host.add(panel(name));
  const tabs = root.children[0].children;
  assert.deepEqual(tabs.map((tab) => tab.textContent), ['knowledge', 'details']);
  host.showFirst();
  assert.equal(host.shown, 'knowledge');
  assert.equal(host.tabbed('segmind'), false);
  host.show('live');
  assert.equal(host.shown, 'live');
});

test('without a limit every panel gets a tab in the order added', async () => {
  const { PanelHost: Host, SidePanel: Panel } = await import('../../src/cramera/web/panels/panel-host.js');
  const document = new FakeDocument();
  const root = document.createElement('aside');
  const host = new Host(root);
  host.limitTabs(null);
  for (const name of ['segmind', 'details']) host.add(new Panel(name, name, document.createElement('section')));
  assert.deepEqual(root.children[0].children.map((tab) => tab.textContent), ['segmind', 'details']);
  host.showFirst();
  assert.equal(host.shown, 'segmind');
});

// %% the Knowledge panel

test('the Knowledge panel shows one view at a time, the first added first', async () => {
  const { KnowledgePanel, KnowledgePanelName } = await import('../../src/cramera/web/panels/knowledge-panel.js');
  const document = new FakeDocument();
  const knowledge = new KnowledgePanel(document);
  const kinematics = document.createElement('div');
  const plan = document.createElement('div');
  knowledge.addView('kinematics', 'Kinematics', kinematics);
  knowledge.addView('plan', 'Plan', plan);
  assert.equal(knowledge.panel.identifier, KnowledgePanelName.IDENTITY);
  assert.equal(knowledge.shown, 'kinematics');
  assert.equal(plan.hidden, true);
  const buttons = knowledge.panel.element.findAll((child) => child.tagName === 'BUTTON');
  buttons[1].click();
  assert.equal(knowledge.shown, 'plan');
  assert.equal(kinematics.hidden, true);
  assert.deepEqual(buttons.map((button) => button.getAttribute('aria-pressed')), ['false', 'true']);
});

test('the classes view embeds the ontology browser only once it is shown', async () => {
  const { ClassesView, KnowledgePanel } = await import('../../src/cramera/web/panels/knowledge-panel.js');
  const document = new FakeDocument();
  const knowledge = new KnowledgePanel(document);
  knowledge.addView('kinematics', 'Kinematics', document.createElement('div'));
  knowledge.addClasses();
  const frames = () => knowledge.panel.element.findAll((child) => child.tagName === 'IFRAME');
  assert.equal(frames().length, 0);
  knowledge.show(ClassesView.IDENTITY);
  knowledge.show('kinematics');
  knowledge.show(ClassesView.IDENTITY);
  assert.equal(frames().length, 1);
  assert.match(frames()[0].src, /cram_owlviz/);
});

test('a docked card sits above the views', async () => {
  const { KnowledgePanel } = await import('../../src/cramera/web/panels/knowledge-panel.js');
  const document = new FakeDocument();
  const knowledge = new KnowledgePanel(document);
  const card = document.createElement('section');
  knowledge.dock(card);
  const [dock] = knowledge.panel.element.children;
  assert.equal(dock.hidden, false);
  assert.deepEqual(dock.children, [card]);
});

test('a plugin the top bar links to may still give a panel about the scene a tab', async () => {
  const { PanelHost: Host, SidePanel: Panel } = await import('../../src/cramera/web/panels/panel-host.js');
  const document = new FakeDocument();
  const root = document.createElement('aside');
  const host = new Host(root);
  const untabbed = host.withoutTabs();
  untabbed.add(new Panel('page', 'Page', document.createElement('section')));
  untabbed.addTab(new Panel('robot', 'Robot', document.createElement('section')));
  assert.deepEqual(root.children[0].children.map((tab) => tab.textContent), ['Robot']);
});
