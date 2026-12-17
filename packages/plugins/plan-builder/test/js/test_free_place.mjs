import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { ZoneKey } from 'cramera-viewer/protocol.js';
import { FreePlace, OBJECT_AHEAD, OBJECT_CLEARANCE, OBJECT_GAP, RobotFrame } from '../../src/cramera_plan_builder/web/builder/free-place.js';
import { PlanPose } from '../../src/cramera_plan_builder/web/builder/poses.js';

const TRACY_REACH = JSON.parse(readFileSync(new URL('dataset/tracy_reach.json', import.meta.url), 'utf8'));
const AT_ORIGIN = PlanPose.of(0, 0, 0, 0);
const LEFT_TRAY = { [ZoneKey.IDENTIFIER]: 'left_tray', [ZoneKey.LABEL]: 'Left tray', [ZoneKey.AREA]: { minX: 0.6, maxX: 0.8, minY: 0.3, maxY: 0.5 } };
const close = (actual, expected) => actual.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) < 1e-9, `${actual} is not ${expected}`));

test('a marker over the table rests on its top, upright, keeping its heading', () => {
  const place = new FreePlace(TRACY_REACH, AT_ORIGIN);
  const tilted = [0.6, 0.3, 1.4, 0.1, 0, Math.sin(0.25), Math.cos(0.25)];
  const snapped = place.snapped(tilted);
  assert.deepEqual(PlanPose.position(snapped), [0.6, 0.3, 0.88]);
  assert.ok(Math.abs(PlanPose.yaw(snapped) - PlanPose.yaw(tilted)) < 0.05);
  assert.equal(snapped[3], 0);
});

test('a marker beside the table rests on the floor and no arm reaches it', () => {
  const place = new FreePlace(TRACY_REACH, AT_ORIGIN);
  const beyond = place.snapped(PlanPose.of(1.5, 0.1, 0.9, 0));
  assert.deepEqual(PlanPose.position(beyond), [1.5, 0.1, 0]);
  assert.equal(place.reaches(beyond), false);
  assert.equal(place.reaches(place.snapped(PlanPose.of(0.6, 0.3, 0, 0))), true);
});

test('the table and the reach move with the robot', () => {
  const turned = PlanPose.of(2, 1, 0, Math.PI / 2);
  const place = new FreePlace(TRACY_REACH, turned);
  const ahead = new RobotFrame(turned).toWorld([0.6, 0, 0]);
  close(ahead, [2, 1.6, 0]);
  assert.equal(PlanPose.position(place.snapped(PlanPose.of(...ahead.slice(0, 2), 0, 0)))[2], 0.88);
  assert.equal(PlanPose.position(place.snapped(PlanPose.of(2.6, 0.5, 0, 0)))[2], 0);
});

test('without a known reach a marker keeps its height and its reach is unknown', () => {
  const place = new FreePlace(null, AT_ORIGIN);
  assert.deepEqual(PlanPose.position(place.snapped(PlanPose.of(0.6, 0.3, 0.5, 0))), [0.6, 0.3, 0.5]);
  assert.equal(place.reaches(PlanPose.of(9, 9, 0, 0)), null);
  assert.deepEqual(place.zones([LEFT_TRAY]), []);
});

test('a zone lies on the table top, its corners in world coordinates', () => {
  const [zone] = new FreePlace(TRACY_REACH, PlanPose.of(1, 0, 0, 0)).zones([LEFT_TRAY]);
  assert.equal(zone.identifier, 'left_tray');
  assert.equal(zone.corners.length, 4);
  close(zone.corners[0].slice(0, 2), [1.6, 0.3]);
  close(zone.corners[2].slice(0, 2), [1.8, 0.5]);
  assert.ok(zone.corners.every((corner) => corner[2] > 0.88 && corner[2] < 0.89));
});

// %% a free spot for a new object

test('a new object gets the free spot on the table nearest the middle ahead of the robot', () => {
  const place = new FreePlace(TRACY_REACH, AT_ORIGIN);
  const first = place.freeSpot([]);
  assert.deepEqual(PlanPose.position(first), [OBJECT_AHEAD, 0, 0.88]);
  const second = place.freeSpot([{ position: PlanPose.position(first), radius: 0 }]);
  const [x, y, z] = PlanPose.position(second);
  assert.equal(z, 0.88);
  assert.ok(Math.hypot(x - OBJECT_AHEAD, y) >= OBJECT_CLEARANCE - 1e-9, `${x}, ${y} is too near the first object`);
  assert.ok(place.reaches(second));
});

test('the free spots stay on the table, apart from every object, and run out', () => {
  const place = new FreePlace(TRACY_REACH, AT_ORIGIN);
  const taken = [];
  for (;;) {
    const spot = place.freeSpot(taken);
    if (spot === null) break;
    const [x, y, z] = PlanPose.position(spot);
    assert.equal(z, 0.88);
    assert.ok(x > 0 && x < 1.18 && y > -0.8 && y < 0.8, `${x}, ${y} is off the table`);
    assert.ok(taken.every(({ position: [otherX, otherY] }) => Math.hypot(x - otherX, y - otherY) >= OBJECT_CLEARANCE - 1e-9));
    taken.push({ position: PlanPose.position(spot), radius: 0 });
  }
  assert.ok(taken.length > 10);
});

test('a large object keeps its own size clear of the objects there and inside the table', () => {
  const place = new FreePlace(TRACY_REACH, AT_ORIGIN);
  const rack = { position: [OBJECT_AHEAD, 0, 0.88], radius: 0.12 };
  const [x, y] = PlanPose.position(place.freeSpot([rack], 0.2));
  assert.ok(Math.hypot(x - OBJECT_AHEAD, y) >= 0.12 + 0.2 + OBJECT_GAP - 1e-9, `${x}, ${y} overlaps the rack`);
  assert.ok(x - 0.2 >= 0 && x + 0.2 <= 1.18 && Math.abs(y) + 0.2 <= 0.8, `${x}, ${y} leaves the table`);
  assert.equal(place.freeSpot([], 5), null);
});

test('the free spot moves with the robot, and is not known without its table', () => {
  const turned = PlanPose.of(2, 1, 0, Math.PI / 2);
  close(PlanPose.position(new FreePlace(TRACY_REACH, turned).freeSpot([])), [2, 1 + OBJECT_AHEAD, 0.88]);
  assert.equal(new FreePlace(null, AT_ORIGIN).freeSpot([]), null);
  assert.equal(new FreePlace({ ...TRACY_REACH, table: null }, AT_ORIGIN).freeSpot([]), null);
});

// %% the table's top as a support

test('the table\'s top holds objects at its height, with the robot', () => {
  const [top] = new FreePlace(TRACY_REACH, PlanPose.of(1, 0, 0, 0)).supports();
  assert.equal(top.corners.length, 4);
  close(top.corners[0], [1, -0.8, 0.88]);
  close(top.corners[2], [2.18, 0.8, 0.88]);
  assert.deepEqual(new FreePlace(null, AT_ORIGIN).supports(), []);
  assert.deepEqual(new FreePlace({ ...TRACY_REACH, table: null }, AT_ORIGIN).supports(), []);
});
