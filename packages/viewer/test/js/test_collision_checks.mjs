import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as THREE from 'three';

import { CollisionChecks, CollisionDrawing, PROXIMITY_COLORS, collisionLabel } from '../../src/cramera/web/scene/collision-checks.js';
import {
  CollisionCheckKey,
  CollisionChecksKey,
  CollisionPairKey,
  CollisionProximity,
  RecordedCollisionChecksKey,
} from '../../src/cramera/web/protocol.js';

/**
 * @param {string} other The name of the body the arm is checked against.
 * @returns {Object} A checked pair.
 */
function pair(other) {
  return {
    [CollisionPairKey.BODIES]: ['robot/arm', other],
    [CollisionPairKey.NAMES]: ['robot/arm', other],
    [CollisionPairKey.VIOLATED_DISTANCE]: 0.02,
    [CollisionPairKey.BUFFER_ZONE_DISTANCE]: 0.1,
  };
}

/**
 * @param {number} position The position of the checked pair.
 * @param {number} distance The distance of the pair.
 * @param {string} proximity A `CollisionProximity` value.
 * @returns {Object} A check along x from the origin.
 */
function check(position, distance, proximity) {
  return {
    [CollisionCheckKey.PAIR]: position,
    [CollisionCheckKey.DISTANCE]: distance,
    [CollisionCheckKey.POINTS]: [[0, 0, 1], [distance, 0, 1]],
    [CollisionCheckKey.PROXIMITY]: proximity,
  };
}

const PAIRS = [pair('room/near'), pair('room/close'), pair('room/clear')];

const CHECKS = [
  check(0, 0.01, CollisionProximity.VIOLATED),
  check(1, 0.05, CollisionProximity.BUFFER_ZONE),
  check(2, 0.12, CollisionProximity.CLEAR),
];

/**
 * @param {Array<Object>} checks Checks of `PAIRS`.
 * @returns {Object} A live publisher's checks.
 */
function live(checks = CHECKS) {
  return { [CollisionChecksKey.VERSION]: 1, [CollisionChecksKey.PAIRS]: PAIRS, [CollisionChecksKey.CHECKS]: checks };
}

function fakeView() {
  return { scene: new THREE.Scene(), renders: 0, requestRender() { this.renders += 1; } };
}

/**
 * @param {CollisionChecks} collisions The layer.
 * @param {string} name `not clear`, `clear` or `labels`.
 * @returns {THREE.Group} That part of the layer.
 */
function part(collisions, name) {
  return collisions.group.getObjectByName(name);
}

/**
 * @param {THREE.Group} lines A part of the layer holding one line list.
 * @returns {Array<string>} The colour of each line.
 */
function lineColors(lines) {
  const mesh = lines.children[0]?.children[0];
  if (!mesh) return [];
  return Array.from({ length: mesh.count }, (_, index) => {
    const color = new THREE.Color();
    mesh.getColorAt(index, color);
    return `#${color.getHexString()}`;
  });
}

// %% drawing

test('each check is a line in the colour of its proximity, beside the content', () => {
  const view = fakeView();
  const collisions = new CollisionChecks(view);
  collisions.show(live());
  assert.equal(collisions.group.parent, view.scene);
  assert.equal(collisions.count, 3);
  assert.deepEqual(lineColors(part(collisions, 'not clear')), [PROXIMITY_COLORS[CollisionProximity.VIOLATED], PROXIMITY_COLORS[CollisionProximity.BUFFER_ZONE]]);
  assert.deepEqual(lineColors(part(collisions, 'clear')), [PROXIMITY_COLORS[CollisionProximity.CLEAR]]);
  const [line] = part(collisions, 'clear').children[0].children;
  const matrix = new THREE.Matrix4();
  line.getMatrixAt(0, matrix);
  const scale = new THREE.Vector3().setFromMatrixScale(matrix);
  assert.ok(Math.abs(scale.y - 0.12) < 1e-6);
  assert.ok(Math.abs(scale.x - CollisionDrawing.LINE_WIDTH) < 1e-6);
});

test('only the pairs that are not clear are labelled, halfway between their points', () => {
  const collisions = new CollisionChecks(fakeView());
  collisions.show(live());
  const labels = part(collisions, 'labels').children;
  assert.equal(labels.length, 2);
  assert.ok(Math.abs(labels[1].position.x - 0.025) < 1e-9);
  assert.equal(labels[1].position.z, 1);
});

test('the checks are drawn over the scene, so a line inside penetrating bodies shows', () => {
  const collisions = new CollisionChecks(fakeView());
  collisions.show(live());
  const parts = [];
  collisions.group.traverse((part) => { if (part.material) parts.push(part); });
  assert.equal(parts.length, 4);
  for (const part of parts) {
    assert.equal(part.material.depthTest, false);
    assert.equal(part.renderOrder, CollisionDrawing.RENDER_ORDER);
  }
});

test('a label is as high as its lines', () => {
  const collisions = new CollisionChecks(fakeView());
  collisions.show(live());
  const [sprite] = part(collisions, 'labels').children[0].children;
  assert.ok(Math.abs(sprite.scale.y - 3 * CollisionDrawing.LABEL_HEIGHT) < 1e-9);
});

test('a label names both bodies and their distance', () => {
  assert.equal(collisionLabel(pair('room/near'), check(0, 0.0123, CollisionProximity.VIOLATED)), 'robot/arm\nroom/near\n0.012');
});

test('the checks, their labels and the clear pairs can each be switched off', () => {
  const collisions = new CollisionChecks(fakeView());
  collisions.show(live());
  assert.deepEqual([collisions.shown, collisions.labelsShown, collisions.clearShown], [true, true, true]);
  collisions.setLabelsShown(false);
  collisions.setClearShown(false);
  assert.equal(part(collisions, 'labels').visible, false);
  assert.equal(part(collisions, 'clear').visible, false);
  assert.equal(part(collisions, 'not clear').visible, true);
  collisions.setShown(false);
  assert.equal(collisions.group.visible, false);
});

test('newer checks replace the drawn ones and none clear them', () => {
  const collisions = new CollisionChecks(fakeView());
  collisions.show(live());
  collisions.show(live([CHECKS[2]]));
  assert.equal(collisions.count, 1);
  assert.equal(part(collisions, 'labels').children.length, 0);
  collisions.clear();
  assert.equal(collisions.count, 0);
});

// %% recording

test('a replay draws the checks each frame shows and keeps them while the frame shows the same', () => {
  const view = fakeView();
  const collisions = new CollisionChecks(view);
  collisions.showRecorded({
    [RecordedCollisionChecksKey.PAIRS]: PAIRS,
    [RecordedCollisionChecksKey.SETS]: [CHECKS, [CHECKS[2]]],
    [RecordedCollisionChecksKey.FRAMES]: [-1, 0, 0, 1],
  });
  collisions.showFrame(0);
  assert.equal(collisions.count, 0);
  collisions.showFrame(1);
  assert.equal(collisions.count, 3);
  const drawn = part(collisions, 'clear').children[0];
  const renders = view.renders;
  collisions.showFrame(2);
  assert.equal(part(collisions, 'clear').children[0], drawn);
  assert.equal(view.renders, renders);
  collisions.showFrame(3);
  assert.equal(collisions.count, 1);
  collisions.showFrame(0);
  assert.equal(collisions.count, 0);
});

test('a recording without collision checks draws none at any frame', () => {
  const collisions = new CollisionChecks(fakeView());
  collisions.show(live());
  collisions.showRecorded(null);
  collisions.showFrame(5);
  assert.equal(collisions.count, 0);
});
