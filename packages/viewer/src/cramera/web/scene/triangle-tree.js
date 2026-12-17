/**
 * The triangles of a geometry sorted into nested boxes, so that a ray tests only the
 * triangles near it: a mesh of a scanned room answers a ray at once, where testing
 * every triangle would take long.
 */

import * as THREE from 'three';

/**
 * The most triangles a box of a `TriangleTree` holds without being split further.
 */
const LEAF_TRIANGLES = 8;

/**
 * The triangles of a geometry sorted into nested boxes in the geometry's own frame, so a
 * ray tests only the triangles near it.
 */
export class TriangleTree {
  /**
   * The corners of every triangle, nine numbers each.
   * @type {Float32Array}
   */
  #corners;

  /**
   * The triangles in the order the boxes hold them.
   * @type {Uint32Array}
   */
  #order;

  /**
   * The outermost box: each box holds its children, or the triangles from `first` on.
   * @type {{box: THREE.Box3, first: number, count: number, children: Array<Object>|null}}
   */
  #root;

  /**
   * @param {THREE.BufferGeometry} geometry A geometry of triangles.
   */
  constructor(geometry) {
    const position = geometry.attributes.position;
    const index = geometry.index;
    const count = Math.floor((index ? index.count : position.count) / 3);
    this.#corners = new Float32Array(count * 9);
    const centres = new Float32Array(count * 3);
    for (let triangle = 0; triangle < count; triangle += 1) {
      for (let corner = 0; corner < 3; corner += 1) {
        const vertex = index ? index.getX(triangle * 3 + corner) : triangle * 3 + corner;
        const offset = triangle * 9 + corner * 3;
        this.#corners[offset] = position.getX(vertex);
        this.#corners[offset + 1] = position.getY(vertex);
        this.#corners[offset + 2] = position.getZ(vertex);
        for (let axis = 0; axis < 3; axis += 1) centres[triangle * 3 + axis] += this.#corners[offset + axis] / 3;
      }
    }
    this.#order = new Uint32Array(count);
    for (let triangle = 0; triangle < count; triangle += 1) this.#order[triangle] = triangle;
    this.#root = this.#box(0, count);
    const unsplit = [this.#root];
    while (unsplit.length > 0) {
      const node = unsplit.pop();
      const halves = this.#split(node, centres);
      if (halves === null) continue;
      node.children = halves.map(([first, size]) => this.#box(first, size));
      unsplit.push(...node.children);
    }
  }

  /**
   * @param {number} first The first triangle of the box, in the tree's order.
   * @param {number} count How many triangles it holds.
   * @returns {{box: THREE.Box3, first: number, count: number, children: null}} A box
   *   around those triangles, not split yet.
   */
  #box(first, count) {
    const box = new THREE.Box3();
    const corner = new THREE.Vector3();
    for (let place = first; place < first + count; place += 1) {
      for (let offset = 0; offset < 9; offset += 3) box.expandByPoint(corner.fromArray(this.#corners, this.#order[place] * 9 + offset));
    }
    return { box, first, count, children: null };
  }

  /**
   * Sort a box's triangles into the halves of its longest side, by their centres.
   * @param {{first: number, count: number}} node A box of the tree.
   * @param {Float32Array} centres The centre of every triangle.
   * @returns {Array<Array<number>>|null} The first triangle and the count of each half,
   *   or null for a box small enough to keep its triangles.
   */
  #split(node, centres) {
    if (node.count <= LEAF_TRIANGLES) return null;
    const low = [Infinity, Infinity, Infinity];
    const high = [-Infinity, -Infinity, -Infinity];
    for (let place = node.first; place < node.first + node.count; place += 1) {
      for (let axis = 0; axis < 3; axis += 1) {
        const centre = centres[this.#order[place] * 3 + axis];
        low[axis] = Math.min(low[axis], centre);
        high[axis] = Math.max(high[axis], centre);
      }
    }
    const axis = [0, 1, 2].reduce((longest, candidate) => (high[candidate] - low[candidate] > high[longest] - low[longest] ? candidate : longest));
    const middle = (low[axis] + high[axis]) / 2;
    let left = node.first;
    let right = node.first + node.count - 1;
    while (left <= right) {
      if (centres[this.#order[left] * 3 + axis] < middle) left += 1;
      else {
        [this.#order[left], this.#order[right]] = [this.#order[right], this.#order[left]];
        right -= 1;
      }
    }
    let size = left - node.first;
    if (size === 0 || size === node.count) size = Math.floor(node.count / 2);
    return [[node.first, size], [node.first + size, node.count - size]];
  }

  /**
   * @param {THREE.Ray} ray A ray in the geometry's own frame.
   * @param {THREE.Vector3} point Receives where the ray meets the nearest triangle.
   * @returns {boolean} Whether the ray meets a triangle, from either side.
   */
  nearest(ray, point) {
    let best = Infinity;
    const [first, second, third, hit, entry] = [0, 1, 2, 3, 4].map(() => new THREE.Vector3());
    const open = [this.#root];
    while (open.length > 0) {
      const node = open.pop();
      if (!node.box.containsPoint(ray.origin) && !(ray.intersectBox(node.box, entry) && entry.distanceTo(ray.origin) < best)) continue;
      if (node.children) {
        open.push(...node.children);
        continue;
      }
      for (let place = node.first; place < node.first + node.count; place += 1) {
        const offset = this.#order[place] * 9;
        first.fromArray(this.#corners, offset);
        second.fromArray(this.#corners, offset + 3);
        third.fromArray(this.#corners, offset + 6);
        if (ray.intersectTriangle(first, second, third, false, hit) === null) continue;
        const distance = hit.distanceTo(ray.origin);
        if (distance < best) {
          best = distance;
          point.copy(hit);
        }
      }
    }
    return best < Infinity;
  }

  /**
   * @param {THREE.Ray} ray A ray in the geometry's own frame.
   * @param {number} far How far along it, in the geometry's own frame, to look.
   * @returns {Array<{distance: number, point: THREE.Vector3, normal: THREE.Vector3}>}
   *   Every triangle the ray meets within that distance, from either side, nearest
   *   first: how far along the ray, where, and the triangle's normal by the order of
   *   its corners, all in the geometry's own frame.
   */
  hits(ray, far) {
    const found = [];
    const [first, second, third, hit, entry] = [0, 1, 2, 3, 4].map(() => new THREE.Vector3());
    const open = [this.#root];
    while (open.length > 0) {
      const node = open.pop();
      if (!node.box.containsPoint(ray.origin) && !(ray.intersectBox(node.box, entry) && entry.distanceTo(ray.origin) <= far)) continue;
      if (node.children) {
        open.push(...node.children);
        continue;
      }
      for (let place = node.first; place < node.first + node.count; place += 1) {
        const offset = this.#order[place] * 9;
        first.fromArray(this.#corners, offset);
        second.fromArray(this.#corners, offset + 3);
        third.fromArray(this.#corners, offset + 6);
        if (ray.intersectTriangle(first, second, third, false, hit) === null) continue;
        const distance = hit.distanceTo(ray.origin);
        if (distance > far) continue;
        const normal = new THREE.Vector3().subVectors(third, second).cross(new THREE.Vector3().subVectors(first, second)).normalize();
        found.push({ distance, point: hit.clone(), normal });
      }
    }
    return found.sort((one, other) => one.distance - other.distance);
  }
}
