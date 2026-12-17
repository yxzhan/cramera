import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as THREE from 'three';

import { TriangleTree } from '../../src/cramera/web/scene/triangle-tree.js';

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} is not ${expected}`);
const down = (x, y, z) => new THREE.Ray(new THREE.Vector3(x, y, z), new THREE.Vector3(0, 0, -1));

test('a ray meets every face it passes, nearest first, each with its normal', () => {
  const tree = new TriangleTree(new THREE.BoxGeometry(1, 1, 1));
  const hits = tree.hits(down(0.1, 0.2, 2), Infinity);
  assert.deepEqual(hits.map(({ distance }) => Math.round(distance * 1000) / 1000), [1.5, 2.5]);
  near(hits[0].point.z, 0.5);
  near(hits[0].normal.z, 1);
  near(hits[1].normal.z, -1);
});

test('a ray meets nothing beyond how far it looks, nor beside the geometry', () => {
  const tree = new TriangleTree(new THREE.BoxGeometry(1, 1, 1));
  assert.equal(tree.hits(down(0.1, 0.2, 2), 2).length, 1);
  assert.equal(tree.hits(down(0.1, 0.2, 2), 1).length, 0);
  assert.deepEqual(tree.hits(down(3, 0, 2), Infinity), []);
});

test('the nearest face and all faces agree on a mesh of many triangles', () => {
  const tree = new TriangleTree(new THREE.SphereGeometry(1, 64, 32));
  const point = new THREE.Vector3();
  assert.equal(tree.nearest(down(0.3, 0.1, 3), point), true);
  near(tree.hits(down(0.3, 0.1, 3), Infinity)[0].point.z, point.z);
});
