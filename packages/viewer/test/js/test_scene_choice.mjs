import { test } from 'node:test';
import assert from 'node:assert/strict';

import { SceneChoice, WITHOUT_ENVIRONMENT, WITHOUT_ROBOT, recordedText } from '../../src/cramera/web/panels/scene-choice.js';
import { IndexEntryKey, IndexKey, RobotTaskKey } from '../../src/cramera/web/protocol.js';

/**
 * @param {string} name Bundle name.
 * @param {string} robot Robot label.
 * @param {string|null} environment Environment label.
 * @param {string|null} task Task label.
 * @returns {Object} An index entry.
 */
function entry(name, robot, environment, task) {
  return { [IndexEntryKey.NAME]: name, [IndexEntryKey.ROBOT]: robot, [IndexEntryKey.ENVIRONMENT]: environment, [IndexEntryKey.TASK]: task };
}

const INDEX = {
  [IndexKey.DEFAULT]: 'pr2_kitchen_pick',
  [IndexKey.SCENES]: [
    entry('pr2_kitchen_pick', 'pr2', 'kitchen', 'pick'),
    entry('pr2_kitchen_pour', 'pr2', 'kitchen', 'pour'),
    entry('pr2_warehouse', 'pr2', 'warehouse', 'transport'),
    entry('tiago_kitchen_pick', 'tiago', 'kitchen', 'pick'),
    entry('warehouse_only', '', 'warehouse', null),
    entry('arm_alone', 'arm', null, null),
  ],
};

test('the default bundle is chosen first', () => {
  const choice = new SceneChoice(INDEX);
  assert.equal(choice.scene, 'pr2_kitchen_pick');
  assert.deepEqual([choice.robot, choice.environment, choice.task], ['pr2', 'kitchen', 'pick']);
});

test('pickers offer only what was recorded with the current choice', () => {
  const choice = new SceneChoice(INDEX);
  assert.deepEqual(choice.robots(), [WITHOUT_ROBOT, 'arm', 'pr2', 'tiago'].sort((a, b) => a.localeCompare(b)));
  assert.deepEqual(choice.environments(), ['kitchen', 'warehouse']);
  assert.deepEqual(choice.tasks(), ['pick', 'pour']);
});

test('changing the robot keeps environment and task when they were recorded', () => {
  const choice = new SceneChoice(INDEX);
  choice.chooseRobot('tiago');
  assert.equal(choice.scene, 'tiago_kitchen_pick');
});

test('changing the robot falls back to its first recording otherwise', () => {
  const choice = new SceneChoice(INDEX);
  choice.chooseTask('pour');
  choice.chooseRobot('tiago');
  assert.equal(choice.scene, 'tiago_kitchen_pick');
});

test('changing the environment and task picks the matching bundle', () => {
  const choice = new SceneChoice(INDEX);
  choice.chooseEnvironment('warehouse');
  assert.equal(choice.scene, 'pr2_warehouse');
  choice.chooseEnvironment('kitchen');
  choice.chooseTask('pour');
  assert.equal(choice.scene, 'pr2_kitchen_pour');
});

test('bundles without robot, environment or task get readable labels', () => {
  const choice = new SceneChoice(INDEX);
  choice.chooseScene('warehouse_only');
  assert.deepEqual([choice.robot, choice.environment, choice.task], [WITHOUT_ROBOT, 'warehouse', 'warehouse_only']);
  choice.chooseScene('arm_alone');
  assert.equal(choice.environment, WITHOUT_ENVIRONMENT);
});

test('choosing an unknown bundle keeps the current one', () => {
  const choice = new SceneChoice(INDEX);
  assert.equal(choice.chooseScene('missing'), false);
  assert.equal(choice.scene, 'pr2_kitchen_pick');
});

test('an index without a default starts with its first bundle, an empty one with none', () => {
  assert.equal(new SceneChoice({ [IndexKey.SCENES]: INDEX[IndexKey.SCENES] }).scene, 'pr2_kitchen_pick');
  const empty = new SceneChoice({});
  assert.equal(empty.scene, null);
  assert.deepEqual(empty.robots(), []);
});

// %% recording times

/**
 * 14:03 on 20 November 2026 and 09:05 the next day, in the test's time zone.
 */
const RECORDED = new Date(2026, 10, 20, 14, 3).toISOString();
const LATER = new Date(2026, 10, 21, 9, 5).toISOString();

test('a recording time reads as a local date and minute, and none as nothing', () => {
  assert.equal(recordedText(RECORDED), '2026-11-20 14:03');
  assert.equal(recordedText(undefined), '');
  assert.equal(recordedText('not a time'), '');
});

test('a task recorded more than once is offered with its dates and times, so the recordings differ', () => {
  const stamped = (name, robot, recordedAt) => ({ ...entry(name, robot, 'kitchen', 'pick'), [IndexEntryKey.RECORDED_AT]: recordedAt });
  const choice = new SceneChoice({ [IndexKey.SCENES]: [stamped('first', 'pr2', RECORDED), stamped('second', 'pr2', LATER), stamped('tiago', 'tiago', LATER), entry('old', 'pr2', 'kitchen', 'pour')] });
  assert.deepEqual(choice.tasks(), ['pick (2026-11-20 14:03)', 'pick (2026-11-21 09:05)', 'pour']);
  choice.chooseTask('pick (2026-11-20 14:03)');
  assert.equal(choice.scene, 'first');
  choice.chooseRobot('tiago');
  assert.equal(choice.scene, 'tiago');
  assert.equal(choice.task, 'pick', 'a task recorded once keeps its plain label');
});

// %% robot tasks

/**
 * @param {string} name Bundle name.
 * @param {string} robot Robot label.
 * @param {string} environment Environment label.
 * @param {string} task Task label.
 * @param {Object|null} robotTask The robot task it records, by `RobotTaskKey`, or null.
 * @param {string|null} recordedAt When it was saved, or null.
 * @returns {Object} An index entry of a robot task demo's recording.
 */
function recording(name, robot, environment, task, robotTask, recordedAt = null) {
  const recorded = { ...entry(name, robot, environment, task), [IndexEntryKey.ROBOT_TASK]: robotTask };
  if (recordedAt) recorded[IndexEntryKey.RECORDED_AT] = recordedAt;
  return recorded;
}

/**
 * @param {string} environment Environment identifier.
 * @param {string} robot Robot identifier.
 * @param {string} task Task identifier.
 * @returns {Object} A robot task by `RobotTaskKey`.
 */
function robotTask(environment, robot, task) {
  return { [RobotTaskKey.ENVIRONMENT]: environment, [RobotTaskKey.ROBOT]: robot, [RobotTaskKey.TASK]: task };
}

const FAUCET = { [RobotTaskKey.ROBOT]: 'panda_omron', [RobotTaskKey.TASK]: 'TurnOnSinkFaucet' };

const TASKS = {
  [IndexKey.DEFAULT]: 'pr2_kitchen_pick',
  [IndexKey.SCENES]: [
    entry('pr2_kitchen_pick', 'pr2', 'kitchen', 'pick'),
    recording('galley_panda_omron_TurnOnSinkFaucet', 'pandaomron', 'Galley', 'Turn on the sink faucet', robotTask('galley', 'panda_omron', 'TurnOnSinkFaucet'), '2026-12-02T09:00:00Z'),
    recording('loft_panda_omron_TurnOnSinkFaucet', 'pandaomron', 'Loft', 'Turn on the sink faucet', robotTask('loft', 'panda_omron', 'TurnOnSinkFaucet'), '2026-12-02T11:00:00Z'),
    recording('loft_pr2_TurnOnSinkFaucet', 'pr2', 'Loft', 'Turn on the sink faucet', robotTask('loft', 'pr2', 'TurnOnSinkFaucet'), '2026-12-02T12:00:00Z'),
    recording('loft_panda_omron_OpenDrawer', 'pandaomron', 'Loft', 'Open the drawer', robotTask('loft', 'panda_omron', 'OpenDrawer'), '2026-12-02T13:00:00Z'),
    entry('warehouse_tiago_two_totes', 'tiago', 'Small Warehouse Twin', 'TIAGo: A08 + A09 -> in-feed'),
  ],
};

test('a robot task opens its newest bundle and the pickers offer only its bundles', () => {
  const choice = new SceneChoice(TASKS, null, FAUCET);
  assert.equal(choice.scene, 'loft_panda_omron_TurnOnSinkFaucet');
  assert.equal(choice.filtered, true);
  assert.equal(choice.missed, false);
  assert.deepEqual(choice.robots(), ['pandaomron']);
  assert.deepEqual(choice.environments(), ['Galley', 'Loft']);
  assert.deepEqual(choice.tasks(), ['Turn on the sink faucet']);
  assert.equal(choice.isChosenAsNewest('loft_panda_omron_TurnOnSinkFaucet'), true);
  choice.chooseEnvironment('Galley');
  assert.equal(choice.scene, 'galley_panda_omron_TurnOnSinkFaucet');
  assert.equal(choice.isChosenAsNewest('galley_panda_omron_TurnOnSinkFaucet'), false);
});

test('the environment narrows a robot task to one bundle, which leaves the pickers whole', () => {
  const choice = new SceneChoice(TASKS, null, { ...FAUCET, [RobotTaskKey.ENVIRONMENT]: 'galley' });
  assert.equal(choice.scene, 'galley_panda_omron_TurnOnSinkFaucet');
  assert.equal(choice.filtered, false);
  assert.deepEqual(choice.robots(), ['pandaomron', 'pr2', 'tiago']);
});

test('a robot task is matched ignoring case and separators, and by its labels', () => {
  const spelled = new SceneChoice(TASKS, null, { [RobotTaskKey.ROBOT]: 'PandaOmron', [RobotTaskKey.TASK]: 'turn-on-sink-faucet' });
  assert.equal(spelled.scene, 'loft_panda_omron_TurnOnSinkFaucet');
  const labelled = new SceneChoice(TASKS, null, { [RobotTaskKey.TASK]: 'Turn on the sink faucet' });
  assert.equal(labelled.scene, 'loft_pr2_TurnOnSinkFaucet');
  assert.deepEqual(labelled.robots(), ['pandaomron', 'pr2']);
});

test('without a time of saving, the bundle the index lists last is the newest', () => {
  const index = {
    [IndexKey.SCENES]: [
      recording('a_pr2_pick', 'pr2', 'A', 'pick', robotTask('a', 'pr2', 'pick')),
      recording('b_pr2_pick', 'pr2', 'B', 'pick', robotTask('b', 'pr2', 'pick')),
    ],
  };
  assert.equal(new SceneChoice(index, null, { [RobotTaskKey.ROBOT]: 'pr2', [RobotTaskKey.TASK]: 'pick' }).scene, 'b_pr2_pick');
});

test('a bundle recording no robot task is matched by the name a robot task demo gives it', () => {
  const choice = new SceneChoice(TASKS, null, { [RobotTaskKey.ROBOT]: 'tiago', [RobotTaskKey.TASK]: 'two_totes' });
  assert.equal(choice.scene, 'warehouse_tiago_two_totes');
  assert.equal(new SceneChoice(TASKS, null, { [RobotTaskKey.ROBOT]: 'tiago', [RobotTaskKey.TASK]: 'totes' }).missed, true);
  assert.deepEqual(choice.robotTaskOf('warehouse_tiago_two_totes'), { [RobotTaskKey.ROBOT]: 'tiago', [RobotTaskKey.TASK]: 'two_totes' });
});

test('the requested bundle is opened when it is of the robot task, the newest otherwise', () => {
  const requested = new SceneChoice(TASKS, 'galley_panda_omron_TurnOnSinkFaucet', FAUCET);
  assert.equal(requested.scene, 'galley_panda_omron_TurnOnSinkFaucet');
  assert.equal(requested.filtered, false);
  assert.equal(requested.isChosenAsNewest('galley_panda_omron_TurnOnSinkFaucet'), false);
  const other = new SceneChoice(TASKS, 'pr2_kitchen_pick', FAUCET);
  assert.equal(other.scene, 'loft_panda_omron_TurnOnSinkFaucet');
  assert.equal(other.filtered, true);
  assert.equal(other.isChosenAsNewest('loft_panda_omron_TurnOnSinkFaucet'), true);
  assert.equal(new SceneChoice(TASKS, 'pr2_kitchen_pour', null).scene, 'pr2_kitchen_pick');
  assert.equal(new SceneChoice(TASKS, 'loft_pr2_TurnOnSinkFaucet', null).scene, 'loft_pr2_TurnOnSinkFaucet');
});

test('a robot task no bundle shows is reported and the requested or default bundle opened', () => {
  const missed = new SceneChoice(TASKS, null, { [RobotTaskKey.ROBOT]: 'stretch', [RobotTaskKey.TASK]: 'pick' });
  assert.equal(missed.missed, true);
  assert.equal(missed.filtered, false);
  assert.equal(missed.scene, 'pr2_kitchen_pick');
  assert.equal(missed.isChosenAsNewest('pr2_kitchen_pick'), false);
  assert.equal(new SceneChoice(TASKS, 'loft_pr2_TurnOnSinkFaucet', { [RobotTaskKey.ROBOT]: 'stretch' }).scene, 'loft_pr2_TurnOnSinkFaucet');
});

test('choosing a bundle outside the robot task, or asking for all, offers every bundle', () => {
  const choice = new SceneChoice(TASKS, null, FAUCET);
  assert.equal(choice.chooseScene('pr2_kitchen_pick'), true);
  assert.equal(choice.filtered, false);
  assert.deepEqual(choice.robots(), ['pandaomron', 'pr2', 'tiago']);
  const asked = new SceneChoice(TASKS, null, FAUCET);
  asked.offerAll();
  assert.equal(asked.filtered, false);
  assert.equal(asked.scene, 'loft_panda_omron_TurnOnSinkFaucet');
});

test('a bundle names the robot task it records, and a bundle without one none', () => {
  const choice = new SceneChoice(TASKS);
  assert.deepEqual(choice.robotTaskOf('loft_pr2_TurnOnSinkFaucet'), robotTask('loft', 'pr2', 'TurnOnSinkFaucet'));
  assert.equal(choice.robotTaskOf('pr2_kitchen_pick'), null);
  assert.equal(choice.robotTaskOf('missing'), null);
});

test('the bundle opened for a robot task keeps the robot task the address names', () => {
  const spelled = { [RobotTaskKey.ROBOT]: 'PandaOmron', [RobotTaskKey.TASK]: 'TurnOnSinkFaucet' };
  const choice = new SceneChoice(TASKS, null, spelled);
  assert.deepEqual(choice.robotTaskOf(choice.scene), spelled);
  assert.deepEqual(choice.robotTaskOf('galley_panda_omron_TurnOnSinkFaucet'), robotTask('galley', 'panda_omron', 'TurnOnSinkFaucet'));
  const awaited = { [RobotTaskKey.ROBOT]: 'stretch', [RobotTaskKey.TASK]: 'pick' };
  const missed = new SceneChoice(TASKS, 'loft_pr2_TurnOnSinkFaucet', awaited);
  assert.deepEqual(missed.robotTaskOf('loft_pr2_TurnOnSinkFaucet'), awaited);
  assert.equal(missed.robotTaskOf('pr2_kitchen_pick'), null);
});

// %% scenes plugins offer to make

const OFFERED = [entry('open_the_oven-12', 'pr2', 'kitchen', 'open the oven, run 12 (stored run)'), entry('kitchen_runs-13', 'arm', null, 'kitchen_runs, run 13 (stored run)')];

test('the scenes a plugin offers to make are offered after the saved bundles', () => {
  const choice = new SceneChoice(INDEX);
  choice.update(INDEX, OFFERED);
  assert.equal(choice.scene, 'pr2_kitchen_pick');
  assert.deepEqual(choice.tasks(), ['open the oven, run 12 (stored run)', 'pick', 'pour']);
  choice.chooseTask('open the oven, run 12 (stored run)');
  assert.equal(choice.scene, 'open_the_oven-12');
  choice.chooseRobot('arm');
  assert.equal(choice.scene, 'arm_alone', 'a robot whose first entry is saved falls back to the saved bundle');
});

test('an offered scene the index holds is offered as saved, and stays chosen', () => {
  const choice = new SceneChoice(INDEX);
  choice.update(INDEX, OFFERED);
  choice.chooseScene('open_the_oven-12');
  const replayed = { ...INDEX, [IndexKey.SCENES]: [...INDEX[IndexKey.SCENES], entry('open_the_oven-12', 'pr2', 'kitchen', 'open the oven, run 12')] };
  choice.update(replayed, OFFERED);
  assert.equal(choice.scene, 'open_the_oven-12');
  assert.equal(choice.task, 'open the oven, run 12');
  assert.deepEqual(choice.tasks(), ['open the oven, run 12', 'pick', 'pour']);
});

test('an empty index offers the scenes to make without choosing one', () => {
  const choice = new SceneChoice({});
  choice.update({}, OFFERED);
  assert.equal(choice.scene, null);
  assert.deepEqual(choice.robots(), ['arm', 'pr2']);
  choice.chooseRobot('pr2');
  assert.equal(choice.scene, 'open_the_oven-12');
});

test('a robot task keeps its bundles offered alone until every bundle is asked for', () => {
  const choice = new SceneChoice(TASKS, null, FAUCET);
  choice.update(TASKS, [entry('open_the_oven-12', 'pr2', 'kitchen', 'open the oven, run 12 (stored run)')]);
  assert.equal(choice.filtered, true);
  assert.equal(choice.scene, 'loft_panda_omron_TurnOnSinkFaucet');
  assert.ok(choice.isChosenAsNewest('loft_panda_omron_TurnOnSinkFaucet'));
  assert.deepEqual(choice.robots(), ['pandaomron']);
  choice.offerAll();
  assert.deepEqual(choice.robots(), ['pandaomron', 'pr2', 'tiago']);
  choice.chooseScene('open_the_oven-12');
  assert.equal(choice.task, 'open the oven, run 12 (stored run)');
});
