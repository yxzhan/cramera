import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as THREE from 'three';

import { CameraFocusMarker, FocusMarkerDrawing } from '../../src/cramera/web/scene/camera-focus-marker.js';

function fakeView() {
  const controls = new THREE.EventDispatcher();
  controls.target = new THREE.Vector3(1, 2, 3);
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(1, 2, 13);
  return { scene: new THREE.Scene(), camera, controls, renders: 0, requestRender() { this.renders += 1; } };
}

const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

test('the marker is out of sight until the camera is moved by hand', () => {
  const view = fakeView();
  const marker = new CameraFocusMarker(view);
  assert.equal(marker.shown, false);
  view.controls.dispatchEvent({ type: 'change' });
  assert.equal(marker.shown, false);
});

test('the marker stands at the focus, as large on the screen whatever the distance', () => {
  const view = fakeView();
  const marker = new CameraFocusMarker(view);
  view.controls.dispatchEvent({ type: 'start' });
  const [ball] = view.scene.children;
  assert.equal(marker.shown, true);
  assert.deepEqual(ball.position.toArray(), [1, 2, 3]);
  assert.ok(Math.abs(ball.scale.x - 10 * FocusMarkerDrawing.SIZE_SHARE) < 1e-9);
  view.controls.target.set(0, 0, 0);
  view.camera.position.set(0, 0, 50);
  view.controls.dispatchEvent({ type: 'change' });
  assert.deepEqual(ball.position.toArray(), [0, 0, 0]);
  assert.ok(Math.abs(ball.scale.x - 50 * FocusMarkerDrawing.SIZE_SHARE) < 1e-9);
  assert.ok(view.renders > 0);
});

test('the marker is yellow, drawn over the scene, and is no part of the content', () => {
  const view = fakeView();
  new CameraFocusMarker(view);
  const [ball] = view.scene.children;
  assert.equal(ball.material.color.getHex(), FocusMarkerDrawing.COLOR);
  assert.equal(ball.material.depthTest, false);
});

test('the marker stays a moment after the camera rests, then goes', async () => {
  const view = fakeView();
  const marker = new CameraFocusMarker(view);
  view.controls.dispatchEvent({ type: 'start' });
  view.controls.dispatchEvent({ type: 'end' });
  assert.equal(marker.shown, true);
  await wait(FocusMarkerDrawing.LINGER_MILLISECONDS + 100);
  assert.equal(marker.shown, false);
});

test('moving the camera again keeps the marker from going', async () => {
  const view = fakeView();
  const marker = new CameraFocusMarker(view);
  view.controls.dispatchEvent({ type: 'start' });
  view.controls.dispatchEvent({ type: 'end' });
  await wait(FocusMarkerDrawing.LINGER_MILLISECONDS / 2);
  view.controls.dispatchEvent({ type: 'start' });
  await wait(FocusMarkerDrawing.LINGER_MILLISECONDS);
  assert.equal(marker.shown, true);
  view.controls.dispatchEvent({ type: 'end' });
  await wait(FocusMarkerDrawing.LINGER_MILLISECONDS + 100);
  assert.equal(marker.shown, false);
});
