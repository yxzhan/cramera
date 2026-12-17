import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as THREE from 'three';

import { MotionFrameKey, StepMotionKey, ValidationPreviewKey } from 'cramera-viewer/protocol.js';
import { GHOSTS_PER_STEP, GhostLook, GhostTrail, PreviewFeed, PreviewPlayback, PreviewSeconds, motionMoves } from '../../src/cramera_plan_builder/web/builder/validation-preview.js';

// %% motions

const ROBOT = 'robot_1';
const JOINT = 'robot_1/shoulder';
const STANDING = [0, 0, 0, 0, 0, 0, 1];

/**
 * @returns {Object} A `StepMotion` turning the shoulder from one position to the next,
 *   carrying the objects at the poses given per frame.
 */
const motion = (number, positions, { failed = false, objects = [] } = {}) => ({
  [StepMotionKey.STEP]: `step_${number}`,
  [StepMotionKey.NUMBER]: number,
  [StepMotionKey.ROBOT]: ROBOT,
  [StepMotionKey.FAILED]: failed,
  [StepMotionKey.JOINTS]: [JOINT],
  [StepMotionKey.FRAMES]: positions.map((position, index) => ({
    [MotionFrameKey.POSE]: STANDING,
    [MotionFrameKey.POSITIONS]: [position],
    ...(objects[index] ? { [MotionFrameKey.OBJECTS]: objects[index] } : {}),
  })),
});

const preview = (validation, running, steps) => ({
  [ValidationPreviewKey.VALIDATION]: validation,
  [ValidationPreviewKey.RUNNING]: running,
  [ValidationPreviewKey.STEPS]: steps,
});

/**
 * @returns {Array<Object>} Everything playing for the seconds returns, in steps of a
 *   frame at 60 Hz.
 */
const play = (playback, seconds) => {
  const results = [];
  for (let time = 0; time < seconds - 1e-9; time += 1 / 60) {
    const result = playback.advance(1 / 60);
    if (result) results.push(result);
  }
  return results;
};

// %% which steps are played

test('a preview the page saw before it asked for a validation is not played', () => {
  const feed = new PreviewFeed();
  feed.take(preview(3, false, [motion(1, [0, 1])]));
  feed.begin();

  assert.deepEqual(feed.take(preview(3, false, [motion(1, [0, 1])])), []);
  assert.equal(feed.take(preview(4, true, [motion(1, [0, 1])])).length, 1);
});

test('each step of the page\'s validation is taken once, until it ends', () => {
  const feed = new PreviewFeed();
  feed.begin();
  const first = motion(1, [0, 1]);
  const second = motion(2, [1, 2]);

  assert.deepEqual(feed.take(preview(1, true, [first])), [first]);
  assert.deepEqual(feed.take(preview(1, true, [first])), []);
  assert.equal(feed.finished, false);
  assert.deepEqual(feed.take(preview(1, false, [first, second])), [second]);
  assert.equal(feed.finished, true);
});

test('a validation started after the page\'s own is not mixed into it', () => {
  const feed = new PreviewFeed();
  feed.begin();
  feed.take(preview(1, false, [motion(1, [0, 1])]));

  assert.deepEqual(feed.take(preview(2, true, [motion(1, [5, 6])])), []);
  assert.equal(feed.known, 2);
});

test('an agent\'s validation the page follows is played from its first preview, even one seen already', () => {
  const feed = new PreviewFeed();
  feed.take(preview(5, true, [motion(1, [0, 1])]));
  feed.begin(4);

  assert.equal(feed.take(preview(5, true, [motion(1, [0, 1]), motion(2, [1, 2])])).length, 2);
});

test('a page that asks for no validation plays none', () => {
  const feed = new PreviewFeed();

  assert.deepEqual(feed.take(preview(1, true, [motion(1, [0, 1])])), []);
  assert.equal(feed.active, false);
});

// %% playing back

test('a step plays within the time of one step, through the positions between its frames', () => {
  const playback = new PreviewPlayback();
  playback.restart();
  playback.enqueue([motion(1, [0, 1, 2])]);

  const half = playback.advance(PreviewSeconds.STEP / 2);
  assert.equal(half.moment.robot, ROBOT);
  assert.ok(Math.abs(half.moment.posture[JOINT] - 1) < 1e-9);
  const end = playback.advance(PreviewSeconds.STEP / 2);
  assert.equal(end.moment.posture[JOINT], 2);
});

test('steps queued behind the one playing are played faster, never faster than the fastest', () => {
  const playback = new PreviewPlayback();
  playback.restart();
  playback.enqueue([motion(1, [0, 1]), motion(2, [1, 2]), motion(3, [2, 3]), motion(4, [3, 4]), motion(5, [4, 5]), motion(6, [5, 6])]);

  const first = playback.advance(PreviewSeconds.FASTEST);
  assert.equal(first.moment.posture[JOINT], 1);
  const second = playback.advance(PreviewSeconds.FASTEST / 2);
  assert.ok(Math.abs(second.moment.posture[JOINT] - 1.5) < 1e-9);
});

test('a moving step leaves its ghosts along the way, the last where it ends; a still one none', () => {
  const playback = new PreviewPlayback();
  playback.restart();
  playback.enqueue([motion(1, [0, 0]), motion(2, [0, 3])]);

  const ghosts = play(playback, 2).flatMap((result) => result.ghosts);
  assert.equal(ghosts.length, GHOSTS_PER_STEP);
  assert.deepEqual(ghosts.map((ghost) => ghost.step), Array(GHOSTS_PER_STEP).fill(1));
  assert.equal(ghosts.at(-1).moment.posture[JOINT], 3);
  assert.ok(ghosts.every((ghost) => !ghost.failed));
});

test('a failed step leaves the robot\'s last reachable pose as a failure ghost', () => {
  const playback = new PreviewPlayback();
  playback.restart();
  playback.enqueue([motion(1, [0, 0.5, 0.7], { failed: true })]);

  const ghosts = play(playback, 2).flatMap((result) => result.ghosts);
  assert.equal(ghosts.filter((ghost) => ghost.failed).length, 1);
  assert.equal(ghosts.at(-1).failed, true);
  assert.equal(ghosts.at(-1).moment.posture[JOINT], 0.7);
});

test('a step that failed before it moved still leaves a failure ghost', () => {
  const playback = new PreviewPlayback();
  playback.restart();
  playback.enqueue([motion(1, [0.4], { failed: true })]);

  const ghosts = play(playback, 1).flatMap((result) => result.ghosts);
  assert.deepEqual(ghosts.map((ghost) => ghost.failed), [true]);
});

test('an object a step carried stays where it put it while the next steps play', () => {
  const playback = new PreviewPlayback();
  playback.restart();
  const placed = [0.6, 0.1, 1, 0, 0, 0, 1];
  playback.enqueue([motion(1, [0, 1], { objects: [{ cube: [0.4, 0, 1, 0, 0, 0, 1] }, { cube: placed }] }), motion(2, [1, 0])]);

  const results = play(playback, 2);
  const last = results.at(-1).moment;
  assert.deepEqual(last.objects.get('cube'), placed);
  assert.equal(last.posture[JOINT], 0);
});

test('the robot returns only once the validation ended and every step was played', () => {
  const playback = new PreviewPlayback();
  playback.restart();
  playback.enqueue([motion(1, [0, 1])]);

  assert.ok(play(playback, 2).every((result) => !result.returned));
  assert.equal(playback.advance(1 / 60), null);
  playback.end();
  assert.equal(playback.advance(1 / 60).returned, true);
  assert.equal(playback.advance(1 / 60), null);
  assert.equal(playback.busy, false);
});

test('a step moving nothing is still', () => {
  assert.equal(motionMoves(motion(1, [0.2, 0.2, 0.2])), false);
  assert.equal(motionMoves(motion(1, [0.2, 0.5])), true);
  assert.equal(motionMoves(motion(1, [0, 0], { objects: [{ cube: [0, 0, 1, 0, 0, 0, 1] }, { cube: [0, 0, 1.2, 0, 0, 0, 1] }] })), true);
});

// %% ghosts

/**
 * @returns {{robot: THREE.Group, table: THREE.Mesh, arm: THREE.Mesh}} A robot of a table
 *   that never moves and an arm that does.
 */
const robotMarker = () => {
  const robot = new THREE.Group();
  const table = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 0.1), new THREE.MeshStandardMaterial());
  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.5), new THREE.MeshStandardMaterial());
  robot.add(table, arm);
  return { robot, table, arm };
};

const ghostMeshes = (trail) => {
  const found = [];
  trail.group.traverse((child) => child.isMesh && found.push(child));
  return found;
};

test('a ghost shares the geometry of the links that moved and leaves out those that did not', () => {
  const { robot, arm } = robotMarker();
  const trail = new GhostTrail();
  trail.begin(robot);
  arm.position.x = 0.3;

  trail.add(robot, [], 0, false);

  const [copy] = ghostMeshes(trail);
  assert.equal(ghostMeshes(trail).length, 1);
  assert.equal(copy.geometry, arm.geometry);
  assert.ok(Math.abs(copy.matrix.elements[12] - 0.3) < 1e-9);
  assert.equal(copy.material.transparent, true);
});

test('a link standing where one of its ghosts stands is not ghosted again', () => {
  const { robot, arm } = robotMarker();
  const hand = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.05), new THREE.MeshStandardMaterial());
  robot.add(hand);
  const trail = new GhostTrail();
  trail.begin(robot);
  arm.position.x = 0.3;
  hand.position.x = 0.3;
  trail.add(robot, [], 0, false);
  hand.position.x = 0.6;

  trail.add(robot, [], 1, false);
  trail.add(robot, [], 2, false);

  assert.deepEqual(trail.ghosts().map((ghost) => ghost.group.children.length), [2, 1]);
});

test('a failure ghost shows only what moved since, or where the robot stands when nothing did', () => {
  const { robot, arm } = robotMarker();
  const hand = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.05), new THREE.MeshStandardMaterial());
  robot.add(hand);
  const trail = new GhostTrail();
  trail.begin(robot);
  arm.position.x = 0.3;
  hand.position.x = 0.3;
  trail.add(robot, [], 0, false);
  hand.position.x = 0.6;
  trail.add(robot, [], 1, true);
  trail.add(robot, [], 2, true);

  assert.deepEqual(trail.ghosts().map((ghost) => ghost.group.children.length), [2, 1, 2]);
});

test('the ghosts of an older step fade, down to the faintest', () => {
  const { robot, arm } = robotMarker();
  const trail = new GhostTrail();
  trail.begin(robot);
  for (let step = 0; step < 12; step += 1) {
    arm.position.x = 0.1 * (step + 1);
    trail.add(robot, [], step, false);
  }

  assert.equal(trail.opacityOf(11), GhostLook.OPACITY);
  assert.ok(trail.opacityOf(10) < trail.opacityOf(11));
  assert.equal(trail.opacityOf(0), GhostLook.FAINTEST);
});

test('the oldest ghosts go once the meshes reach the limit; a failed step\'s ghost stays', () => {
  const { robot, arm } = robotMarker();
  const trail = new GhostTrail(3);
  trail.begin(robot);
  arm.position.x = 0.5;
  trail.add(robot, [], 0, true);
  for (let step = 1; step <= 4; step += 1) {
    arm.position.x = 0.1 * step;
    trail.add(robot, [], step, false);
  }

  assert.equal(trail.meshes, 3);
  assert.deepEqual(trail.ghosts().map((ghost) => [ghost.step, ghost.failed]), [[0, true], [3, false], [4, false]]);
  assert.equal(trail.opacityOf(1), null);
});

test('a failed step\'s ghost is drawn in the failure colour', () => {
  const { robot, arm } = robotMarker();
  const trail = new GhostTrail();
  trail.begin(robot);
  arm.position.x = 0.5;

  trail.add(robot, [], 0, true);

  const [ghost] = trail.ghosts();
  assert.equal(ghost.material.color.getHex(), GhostLook.FAILED_COLOR);
  assert.equal(ghost.material.opacity, GhostLook.FAILED_OPACITY);
});

test('a carried object\'s ghost is drawn whole', () => {
  const { robot } = robotMarker();
  const cube = new THREE.Group();
  cube.add(new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.05), new THREE.MeshStandardMaterial()));
  const trail = new GhostTrail();
  trail.begin(robot);

  trail.add(robot, [cube], 0, false);

  assert.equal(trail.meshes, 1);
});

test('the trail can be hidden and cleared, freeing its materials', () => {
  const { robot, arm } = robotMarker();
  const trail = new GhostTrail();
  trail.begin(robot);
  arm.position.x = 0.5;
  trail.add(robot, [], 0, false);
  const [{ material }] = trail.ghosts();
  let disposed = false;
  material.addEventListener('dispose', () => (disposed = true));

  trail.show(false);
  assert.equal(trail.group.visible, false);
  trail.clear();
  assert.equal(trail.size, 0);
  assert.equal(trail.group.children.length, 0);
  assert.equal(disposed, true);
});
