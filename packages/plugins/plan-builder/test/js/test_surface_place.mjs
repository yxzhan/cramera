import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as THREE from 'three';

import { OBJECT_AHEAD, OBJECT_CLEARANCE } from '../../src/cramera_plan_builder/web/builder/free-place.js';
import { PlanPose } from '../../src/cramera_plan_builder/web/builder/poses.js';
import { Footprint, ObjectGrip, Surfaces, TURN_STEP, turnedBy } from '../../src/cramera_plan_builder/web/builder/surface-place.js';

// %% a room: a floor, a table ahead of the robot, a shelf above part of it

const TABLE_TOP = 0.75;
const SHELF_TOP = 1.3;
const near = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) < tolerance, `${actual} is not ${expected}`);

/**
 * @param {Array<number>} size The box's size.
 * @param {Array<number>} centre Its centre.
 * @returns {THREE.Mesh} A box of furniture.
 */
const box = (size, centre) => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshStandardMaterial());
  mesh.position.set(...centre);
  mesh.updateMatrixWorld(true);
  return mesh;
};

/** @returns {THREE.Mesh} The floor, its top at 0. */
const floor = () => box([20, 20, 0.02], [0, 0, -0.01]);

/** @returns {THREE.Group} A table from x 0.5 to 1.3 and y -0.6 to 0.6, its top at 0.75. */
const table = () => {
  const group = new THREE.Group();
  group.add(box([0.8, 1.2, 0.04], [0.9, 0, TABLE_TOP - 0.02]));
  for (const [x, y] of [[0.55, -0.55], [0.55, 0.55], [1.25, -0.55], [1.25, 0.55]]) group.add(box([0.04, 0.04, TABLE_TOP - 0.04], [x, y, (TABLE_TOP - 0.04) / 2]));
  group.updateMatrixWorld(true);
  return group;
};

/** @returns {THREE.Mesh} A shelf board high above the table's far half. */
const shelf = () => box([0.4, 1.2, 0.02], [1.1, 0, SHELF_TOP - 0.01]);

/** A 5 cm cube whose origin is at its centre. */
const CUBE = new Footprint({ minX: -0.025, maxX: 0.025, minY: -0.025, maxY: 0.025, bottom: 0.025, height: 0.05 });

/**
 * @param {Array<number>} from Where the camera stands.
 * @param {Array<number>} at A point it looks through.
 * @returns {THREE.Ray} The pointer's ray from the camera through the point.
 */
const pointer = (from, at) => new THREE.Ray(new THREE.Vector3(...from), new THREE.Vector3(...at).sub(new THREE.Vector3(...from)).normalize());

const CAMERA = [-1, -1.5, 2];
const AT_ORIGIN = PlanPose.of(0, 0, 0, 0);

// %% the footprint

test('a footprint is measured from the model at rest, its corners turned with the object', () => {
  const model = box([0.2, 0.1, 0.3], [0, 0, 0.05]);
  const footprint = Footprint.of(model);
  near(footprint.bottom, 0.1);
  near(footprint.height, 0.3);
  near(footprint.radius, Math.hypot(0.1, 0.05));
  const corners = footprint.points(1, 2, Math.PI / 2);
  assert.ok(corners.some(([x, y]) => Math.abs(x - 0.95) < 1e-6 && Math.abs(y - 2.1) < 1e-6), JSON.stringify(corners));
  assert.ok(corners.every(([x, y]) => Math.abs(x - 1) <= 0.05 + 1e-6 && Math.abs(y - 2) <= 0.1 + 1e-6));
});

test('a model of unknown extent has a point for a footprint', () => {
  const footprint = new Footprint();
  assert.equal(footprint.radius, 0);
  assert.deepEqual(footprint.points(1, 2, 0).map(([x, y]) => `${x},${y}`).filter((point, index, all) => all.indexOf(point) === index), ['1,2']);
});

// %% resting on what is below

test('an object over the table rests on its top, beside it on the floor', () => {
  const surfaces = new Surfaces([floor(), table()]);
  near(surfaces.rest(0.9, 0, 0, CUBE, 2), TABLE_TOP + CUBE.bottom);
  near(surfaces.rest(2, 0, 0, CUBE, 2), CUBE.bottom);
});

test('an object partly over the table edge rests on the table, never sinking into it', () => {
  const surfaces = new Surfaces([floor(), table()]);
  near(surfaces.rest(0.49, 0, 0, CUBE, 2), TABLE_TOP + CUBE.bottom);
});

test('without any surface an object rests on the floor height', () => {
  near(new Surfaces([], 0.1).rest(0, 0, 0, CUBE, 2), 0.1 + CUBE.bottom);
});

test('a hidden part of the environment holds nothing', () => {
  const hidden = table();
  hidden.visible = false;
  near(new Surfaces([floor(), hidden]).rest(0.9, 0, 0, CUBE, 2), CUBE.bottom);
});

// %% dragging with the pointer

test('dragged over the table top an object rests on the top under the pointer', () => {
  const surfaces = new Surfaces([floor(), table()]);
  const [x, y, z] = surfaces.place(pointer(CAMERA, [0.8, 0.1, TABLE_TOP]), CUBE, 0);
  near(x, 0.8);
  near(y, 0.1);
  near(z, TABLE_TOP + CUBE.bottom);
});

test('dragged over the floor beside the table it rests on the floor', () => {
  const surfaces = new Surfaces([floor(), table()]);
  const [x, y, z] = surfaces.place(pointer(CAMERA, [0, 1.2, 0]), CUBE, 0);
  near(x, 0);
  near(y, 1.2);
  near(z, CUBE.bottom);
});

test('dragged onto another object it rests on top of it', () => {
  const other = box([0.05, 0.05, 0.05], [0.8, 0.1, TABLE_TOP + 0.025]);
  const surfaces = new Surfaces([floor(), table(), other]);
  const [, , z] = surfaces.place(pointer(CAMERA, [0.8, 0.1, TABLE_TOP + 0.05]), CUBE, 0);
  near(z, TABLE_TOP + 0.05 + CUBE.bottom);
});

test('pointing at the table\'s side puts the object on the floor in front of it, not inside', () => {
  const surfaces = new Surfaces([floor(), table()]);
  const [x, , z] = surfaces.place(pointer([-1, 0, 0.73], [0.5, 0, 0.73]), CUBE, 0);
  near(z, CUBE.bottom);
  assert.ok(x <= 0.5 - CUBE.radius + 1e-9, `${x} is inside the table`);
});

test('the board of a shelf high above does not catch an object put on the table below it', () => {
  const surfaces = new Surfaces([floor(), table(), shelf()]);
  const [, , z] = surfaces.place(pointer([0, 0, 1.0], [1.1, 0, TABLE_TOP]), CUBE, 0);
  near(z, TABLE_TOP + CUBE.bottom);
});

test('a scanned top drawn from both sides holds an object, whichever way its corners run', () => {
  const top = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 1.2), new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }));
  // its corners run so that its own normal points down
  top.rotation.x = Math.PI;
  top.position.set(0.9, 0, TABLE_TOP);
  top.updateMatrixWorld(true);
  const surfaces = new Surfaces([floor(), top]);
  near(surfaces.place(pointer(CAMERA, [0.8, 0.1, TABLE_TOP]), CUBE, 0)[2], TABLE_TOP + CUBE.bottom);
  near(surfaces.rest(0.9, 0, 0, CUBE, 2), TABLE_TOP + CUBE.bottom);
  near(PlanPose.position(surfaces.freeSpot(AT_ORIGIN, CUBE, []))[2], TABLE_TOP + CUBE.bottom);
});

test('pointing past every surface puts the object on the floor under the pointer', () => {
  const [x, y, z] = new Surfaces([]).place(pointer([0, 0, 2], [1, 0, 0]), CUBE, 0);
  near(x, 1);
  near(y, 0);
  near(z, CUBE.bottom);
});

test('pointing at the sky leaves the object where it is', () => {
  assert.equal(new Surfaces([floor()]).place(pointer([0, 0, 2], [1, 0, 3]), CUBE, 0), null);
});

test('an object stuck inside the table is gripped and dragged out onto its top', () => {
  const surfaces = new Surfaces([floor(), table()]);
  // the object's own marker is not among the surfaces; it sinks into the top
  const grip = new ObjectGrip([0.9, 0, 0.7], pointer(CAMERA, [0.9, 0, 0.7]), surfaces);
  const [x, y, z] = grip.follow(pointer(CAMERA, [1.0, -0.2, TABLE_TOP]), CUBE, 0);
  near(z, TABLE_TOP + CUBE.bottom);
  assert.ok(Math.hypot(x - 1.0, y + 0.2) < 0.15, `${x}, ${y} is far from the pointer`);
});

test('a gripped object keeps where it was gripped under the pointer', () => {
  const surfaces = new Surfaces([floor(), table()]);
  const grip = new ObjectGrip([0.8, 0, TABLE_TOP + 0.025], pointer(CAMERA, [0.82, 0.01, TABLE_TOP]), surfaces);
  const [x, y] = grip.follow(pointer(CAMERA, [1.02, 0.21, TABLE_TOP]), CUBE, 0);
  near(x, 1.0, 1e-6);
  near(y, 0.2, 1e-6);
});

// %% turning

test('a turn turns about the vertical by one step either way', () => {
  const pose = PlanPose.of(1, 2, 0.8, 0.1);
  near(PlanPose.yaw(turnedBy(pose, 1)), 0.1 + TURN_STEP);
  near(PlanPose.yaw(turnedBy(pose, -1)), 0.1 - TURN_STEP);
  assert.deepEqual(PlanPose.position(turnedBy(pose, 1)), [1, 2, 0.8]);
});

// %% a free spot for a new object

test('a new object gets a free spot on the table ahead of the robot, not the floor', () => {
  const surfaces = new Surfaces([floor(), table()]);
  const spot = surfaces.freeSpot(AT_ORIGIN, CUBE, []);
  const [x, y, z] = PlanPose.position(spot);
  near(z, TABLE_TOP + CUBE.bottom);
  assert.ok(x >= 0.5 && x <= 1.3 && Math.abs(y) <= 0.6, `${x}, ${y} is off the table`);
  assert.ok(Math.hypot(x - OBJECT_AHEAD, y) < 0.15, `${x}, ${y} is not ahead of the robot`);
});

test('a new object keeps clear of the objects there and of the table\'s edges', () => {
  const surfaces = new Surfaces([floor(), table()]);
  const taken = [];
  for (let index = 0; index < 8; index++) {
    const spot = surfaces.freeSpot(AT_ORIGIN, CUBE, taken);
    const [x, y, z] = PlanPose.position(spot);
    near(z, TABLE_TOP + CUBE.bottom);
    assert.ok(x - CUBE.radius >= 0.5 && x + CUBE.radius <= 1.3 && Math.abs(y) + CUBE.radius <= 0.6, `${x}, ${y} leaves the table`);
    assert.ok(taken.every(({ position: [ox, oy] }) => Math.hypot(x - ox, y - oy) >= OBJECT_CLEARANCE - 1e-9), `${x}, ${y} is too near another object`);
    taken.push({ position: [x, y, z], radius: CUBE.radius });
  }
});

test('the spot is found ahead of a robot standing elsewhere and turned', () => {
  const turned = new THREE.Group();
  turned.add(table());
  turned.rotation.z = Math.PI / 2;
  turned.position.set(2, 1, 0);
  turned.updateMatrixWorld(true);
  const spot = new Surfaces([floor(), turned]).freeSpot(PlanPose.of(2, 1, 0, Math.PI / 2), CUBE, []);
  const [x, y, z] = PlanPose.position(spot);
  near(z, TABLE_TOP + CUBE.bottom);
  assert.ok(Math.abs(x - 2) < 0.15 && y > 1.5, `${x}, ${y} is not ahead of the turned robot`);
  near(PlanPose.yaw(spot), Math.PI / 2, 1e-6);
});

test('the table under a shelf is found, not the shelf the arms do not reach', () => {
  const surfaces = new Surfaces([floor(), table(), shelf()]);
  const reaches = (pose) => PlanPose.position(pose)[2] < 1.2;
  const [, , z] = PlanPose.position(surfaces.freeSpot(AT_ORIGIN, CUBE, [], reaches));
  near(z, TABLE_TOP + CUBE.bottom);
});

test('a spot the arms do not reach is not taken while one they reach is free', () => {
  const surfaces = new Surfaces([floor(), table()]);
  const reaches = (pose) => PlanPose.position(pose)[1] > 0.32;
  const [, y] = PlanPose.position(surfaces.freeSpot(AT_ORIGIN, CUBE, [], reaches));
  assert.ok(y > 0.32, `${y} is out of reach`);
});

test('without a raised surface ahead a new object rests on the floor ahead, never in it', () => {
  const spot = new Surfaces([floor()]).freeSpot(AT_ORIGIN, CUBE, []);
  const [x, y, z] = PlanPose.position(spot);
  near(z, CUBE.bottom);
  assert.ok(Math.hypot(x - OBJECT_AHEAD, y) < 0.15, `${x}, ${y} is not ahead of the robot`);
});

test('an object too large for the table goes on the floor', () => {
  const crate = new Footprint({ minX: -0.45, maxX: 0.45, minY: -0.45, maxY: 0.45, bottom: 0.1, height: 0.2 });
  const [x, y, z] = PlanPose.position(new Surfaces([floor(), table()]).freeSpot(AT_ORIGIN, crate, []));
  near(z, crate.bottom);
  // clear of the table's legs and top
  assert.ok(Math.abs(y) - 0.45 >= 0.6 || x - 0.45 >= 1.3 || x + 0.45 <= 0.5, `${x}, ${y} is under the table`);
});
