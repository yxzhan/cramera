import { test } from 'node:test';
import assert from 'node:assert/strict';

import { DetectionGrounding, PlannedObjectKey, RobotSync, SceneScanKey } from 'cramera-viewer/protocol.js';
import { MOVED_DISTANCE, SyncText, lastSeenText, syncObjects, unseenInLatestLook } from '../../src/cramera_plan_builder/web/builder/object-sync.js';

const cube = (identifier, x, y, extra = {}) => ({ [PlannedObjectKey.IDENTIFIER]: identifier, [PlannedObjectKey.MODEL]: `cubes/${identifier}.urdf`, [PlannedObjectKey.POSE]: [x, y, 0.906, 0, 0, 0, 1], ...extra });
const scanOf = (objects, seen, inView = []) => ({ [SceneScanKey.OBJECTS]: objects, [SceneScanKey.GROUNDING]: DetectionGrounding.PERCEIVED, [SceneScanKey.SEEN]: seen, [SceneScanKey.IN_VIEW]: inView });
const ids = (objects) => objects.map((item) => item[PlannedObjectKey.IDENTIFIER]);
const TIME = '2026-11-28T14:02:00.000Z';

/**
 * The plan holds a red, a yellow and a blue cube; the camera sees the red one 5 cm
 * further left, the yellow one where it was, and a green one the plan lacks.
 */
const PLAN = [cube('red_cube', 0.55, 0.1), cube('yellow_cube', 0.55, 0.2), cube('blue_cube', 0.55, 0.3)];
const LOOK = scanOf([cube('red_cube', 0.55, 0.15), cube('yellow_cube', 0.552, 0.2), cube('blue_cube', 0.55, 0.3), cube('green_cube', 0.6, 0.0)], ['red_cube', 'yellow_cube', 'green_cube'], ['red_cube', 'yellow_cube']);

test('a scan of the workspace replaces the objects with what the camera sees', () => {
  const result = syncObjects(PLAN, LOOK, RobotSync.WORKSPACE, TIME);
  assert.deepEqual(ids(result.objects), ['red_cube', 'yellow_cube', 'green_cube']);
  assert.deepEqual(result.added, ['green_cube']);
  assert.deepEqual(result.moved.map((moved) => moved.identifier), ['red_cube']);
  assert.ok(Math.abs(result.moved[0].distance - 0.05) < 1e-9);
  assert.deepEqual(result.gone, ['blue_cube']);
  assert.equal(result.changes(), true);
  assert.deepEqual(result.objects[0][PlannedObjectKey.POSE], [0.55, 0.15, 0.906, 0, 0, 0, 1]);
});

test('an object seen within a centimetre of its place keeps the plan\'s pose', () => {
  const result = syncObjects(PLAN, LOOK, RobotSync.WORKSPACE, TIME);
  assert.ok(0.002 < MOVED_DISTANCE);
  assert.deepEqual(result.objects[1], PLAN[1]);
});

test('an object seen turned counts as moved', () => {
  const turned = cube('red_cube', 0.55, 0.1);
  turned[PlannedObjectKey.POSE] = [0.55, 0.1, 0.906, 0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)];
  const result = syncObjects([PLAN[0]], scanOf([turned], ['red_cube']), RobotSync.WORKSPACE, TIME);
  assert.deepEqual(result.moved.map((moved) => moved.identifier), ['red_cube']);
});

test('a scan of the workspace stamps no last-seen time: everything was just seen', () => {
  const result = syncObjects(PLAN, LOOK, RobotSync.WORKSPACE, TIME);
  assert.ok(result.objects.every((item) => !(PlannedObjectKey.LAST_SEEN in item)));
});

test('a look from here updates what is in view and keeps the objects out of view', () => {
  const result = syncObjects(PLAN, { ...LOOK, [SceneScanKey.IN_VIEW]: ['red_cube', 'yellow_cube'] }, RobotSync.VIEW, TIME);
  assert.deepEqual(ids(result.objects), ['red_cube', 'yellow_cube', 'blue_cube', 'green_cube']);
  assert.deepEqual(result.gone, []);
  assert.deepEqual(result.kept, ['blue_cube']);
  assert.equal(result.objects[0][PlannedObjectKey.LAST_SEEN], TIME);
  assert.equal(result.objects[3][PlannedObjectKey.LAST_SEEN], TIME);
  assert.deepEqual(result.objects[2], PLAN[2]);
});

test('a look from here removes an object in view the camera did not see', () => {
  const result = syncObjects(PLAN, scanOf(PLAN, ['red_cube'], ['red_cube', 'blue_cube']), RobotSync.VIEW, TIME);
  assert.deepEqual(result.gone, ['blue_cube']);
  assert.deepEqual(result.kept, ['yellow_cube']);
});

test('a look that saw everything where the plan has it changes nothing', () => {
  const result = syncObjects(PLAN, scanOf(PLAN, ids(PLAN), ids(PLAN)), RobotSync.WORKSPACE, TIME);
  assert.equal(result.changes(), false);
  assert.deepEqual(result.objects, PLAN);
});

test('an earlier scanner that names nothing seen finds every object gone from the workspace', () => {
  const result = syncObjects(PLAN, { [SceneScanKey.OBJECTS]: PLAN, [SceneScanKey.GROUNDING]: DetectionGrounding.PERCEIVED }, RobotSync.WORKSPACE, TIME);
  assert.deepEqual(result.gone, ids(PLAN));
});

test('the objects the latest look did not see are those last seen before it', () => {
  const objects = [cube('a', 0, 0, { [PlannedObjectKey.LAST_SEEN]: '2026-11-28T14:00:00Z' }), cube('b', 0, 0, { [PlannedObjectKey.LAST_SEEN]: '2026-11-28T14:05:00Z' }), cube('c', 0, 0)];
  assert.deepEqual([...unseenInLatestLook(objects)], ['a']);
  assert.deepEqual([...unseenInLatestLook([cube('c', 0, 0)])], []);
});

test('the last-seen note says the time of day, and the date on another day', () => {
  const seen = new Date(2026, 10, 28, 9, 5).toISOString();
  assert.equal(lastSeenText(seen, new Date(2026, 10, 28, 18, 0).getTime()), 'last seen 09:05');
  assert.equal(lastSeenText(seen, new Date(2026, 10, 30, 8, 0).getTime()), 'last seen 28 Nov 09:05');
});

test('the button says what the robot does by how it syncs', () => {
  assert.equal(SyncText.button(RobotSync.WORKSPACE), 'Scan the workspace');
  assert.equal(SyncText.button(RobotSync.VIEW), 'Look from here');
  assert.equal(SyncText.applied({ added: ['g'], moved: [], gone: ['b', 'c'] }), 'Objects updated: 1 added, 2 gone.');
});
