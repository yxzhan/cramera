/**
 * Putting an object down by hand: the surfaces of the 3D view an object rests on (the
 * environment's furniture and floor, the robot's table and the other objects), the
 * surface the pointer points at, the height an object rests at there without sinking
 * into what is below it, and a free spot on a surface ahead of the robot for a new
 * object.
 *
 * Everything is found by casting rays at the shown meshes, so it holds for any
 * environment, scanned furniture and moved furniture included.
 */

import * as THREE from 'three';

import { TriangleTree } from '../../../scene/triangle-tree.js';
import { TURN_STEP } from '../furniture-arranger.js';
import { OBJECT_AHEAD, OBJECT_CLEARANCE, OBJECT_GAP, RobotFrame } from './free-place.js';
import { PlanPose } from './poses.js';

export { TURN_STEP };

/**
 * The smallest upward part of a face's normal for the face to hold an object, as the
 * top of a table or a shelf does; a steeper face is a side.
 */
export const UPWARD = 0.7;

/**
 * How far above the surface the pointer points at, in metres, another surface under
 * the object still holds it, such as a lip or another object at its edge.
 */
export const STEP_UP = 0.05;

/**
 * How far, in metres, a surface reaches beyond a new object's footprint at least, so
 * the object does not stand at its very edge.
 */
export const EDGE_MARGIN = 0.02;

/**
 * How far apart, in metres, two heights still count as one level surface.
 */
const LEVEL = 0.01;

/**
 * How high above the floor, in metres, a surface is raised, as a table or a shelf is;
 * a new object goes onto a raised surface by preference.
 */
const RAISED = 0.2;

/**
 * How much room above a spot on the floor, in metres, counts as the open, not under a
 * table.
 */
const OPEN_ABOVE = 1;

/**
 * How high above the robot, in metres, the search for a new object's spot looks down
 * from.
 */
const LOOK_DOWN_FROM = 3;

/**
 * The area ahead of the robot a new object's spot is searched in, in metres in the
 * robot's frame, and the spacing of the spots tried.
 */
const SearchArea = Object.freeze({ MIN_X: 0.2, MAX_X: 1.6, MIN_Y: -1.2, MAX_Y: 1.2, SPACING: 0.05 });

/**
 * How far, in metres, the spot where an object is gripped may lie from its origin; a
 * grip farther away, as through a tall object onto the floor behind it, counts as this
 * far.
 */
const LONGEST_GRIP = 0.1;

/**
 * The triangle tree of each geometry a ray was cast at, kept while the geometry is.
 * @type {WeakMap<THREE.BufferGeometry, TriangleTree>}
 */
const TREES = new WeakMap();

/**
 * @param {Array<number>} pose A pose.
 * @param {number} steps How many turn steps to turn it about the vertical: positive
 *   counter-clockwise seen from above.
 * @returns {Array<number>} The pose turned, at the same position.
 */
export function turnedBy(pose, steps) {
  return PlanPose.turned(pose, PlanPose.yaw(pose) + steps * TURN_STEP);
}

// %% an object's footprint

export class Footprint {
  /**
   * @param {{minX: number, maxX: number, minY: number, maxY: number, bottom: number, height: number}=} extent
   *   The model's box at rest in its own frame, seen from above, how far its origin
   *   lies above its lowest point and how tall it is; all 0 where it is not known.
   */
  constructor({ minX = 0, maxX = 0, minY = 0, maxY = 0, bottom = 0, height = 0 } = {}) {
    /** @type {number} */
    this.minX = minX;
    /** @type {number} */
    this.maxX = maxX;
    /** @type {number} */
    this.minY = minY;
    /** @type {number} */
    this.maxY = maxY;
    /**
     * How far the origin lies above the model's lowest point, in metres.
     * @type {number}
     */
    this.bottom = bottom;
    /**
     * How tall the model is, in metres.
     * @type {number}
     */
    this.height = height;
  }

  /**
   * @param {THREE.Object3D} model A model at rest, at the origin.
   * @returns {Footprint} Its footprint; that of a point for a model without extent.
   */
  static of(model) {
    model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model);
    if (box.isEmpty()) return new Footprint();
    return new Footprint({ minX: box.min.x, maxX: box.max.x, minY: box.min.y, maxY: box.max.y, bottom: Math.max(-box.min.z, 0), height: box.max.z - box.min.z });
  }

  /**
   * @returns {number} The radius of the circle around the origin that holds the
   *   model, seen from above.
   */
  get radius() {
    const reach = (low, high) => Math.max(Math.abs(low), Math.abs(high));
    return Math.hypot(reach(this.minX, this.maxX), reach(this.minY, this.maxY));
  }

  /**
   * @param {number} x Where the origin stands, in world coordinates.
   * @param {number} y Where the origin stands, in world coordinates.
   * @param {number} yaw The model's heading about the vertical.
   * @param {number=} margin How far, in metres, to grow the footprint on every side.
   * @returns {Array<Array<number>>} The points `[x, y]` the model stands on, in world
   *   coordinates: its origin, the corners and the middles of the edges.
   */
  points(x, y, yaw, margin = 0) {
    const [minX, maxX, minY, maxY] = [this.minX - margin, this.maxX + margin, this.minY - margin, this.maxY + margin];
    const [midX, midY] = [(minX + maxX) / 2, (minY + maxY) / 2];
    const [cos, sin] = [Math.cos(yaw), Math.sin(yaw)];
    const local = [[0, 0], [minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY], [midX, minY], [maxX, midY], [midX, maxY], [minX, midY]];
    return local.map(([u, v]) => [x + cos * u - sin * v, y + sin * u + cos * v]);
  }
}

// %% the surfaces

export class Surfaces {
  /**
   * What an object rests on.
   * @type {Array<THREE.Object3D>}
   */
  #objects;

  /**
   * The height of the floor, which holds an object where nothing else does.
   * @type {number}
   */
  #floor;

  /**
   * Each shown mesh with its box, the inverse of its world matrix, the matrix of its
   * normals and which sides of its faces are drawn, once asked for.
   * @type {Array<{mesh: THREE.Mesh, box: THREE.Box3, inverse: THREE.Matrix4, normals: THREE.Matrix3, side: number}>|null}
   */
  #meshes = null;

  /**
   * @param {Array<THREE.Object3D>} objects What an object rests on, with their world
   *   matrices up to date.
   * @param {number=} floor The height of the floor, which holds an object where nothing
   *   else does.
   */
  constructor(objects, floor = 0) {
    this.#objects = objects;
    this.#floor = floor;
  }

  /**
   * @param {THREE.Ray} ray The pointer's ray, from the camera.
   * @returns {{point: THREE.Vector3, normal: THREE.Vector3}|null} The first face the
   *   ray meets, with its normal towards the ray; else where it meets the floor,
   *   facing up; null when it points past the floor too.
   */
  pointed(ray) {
    const [hit] = this.#hits(ray.origin, ray.direction, Infinity);
    if (hit) return hit;
    const point = ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -this.#floor), new THREE.Vector3());
    return point && { point, normal: new THREE.Vector3(0, 0, 1) };
  }

  /**
   * @param {number} x A point's x, in world coordinates.
   * @param {number} y A point's y, in world coordinates.
   * @param {number} from The height looked down from.
   * @returns {number} The height of the first surface below the point, else the
   *   floor's.
   */
  below(x, y, from) {
    const hit = this.#hits(new THREE.Vector3(x, y, from), new THREE.Vector3(0, 0, -1), Math.max(from - this.#floor, 0)).find(({ normal }) => normal.z > 0);
    return hit ? Math.max(hit.point.z, this.#floor) : this.#floor;
  }

  /**
   * @param {number} x Where the object's origin stands.
   * @param {number} y Where the object's origin stands.
   * @param {number} yaw Its heading about the vertical.
   * @param {Footprint} footprint Its footprint.
   * @param {number} from The height looked down from.
   * @returns {number} The height of its origin resting on the highest surface below
   *   any point it stands on, so it sinks into nothing there.
   */
  rest(x, y, yaw, footprint, from) {
    return Math.max(...footprint.points(x, y, yaw).map(([px, py]) => this.below(px, py, from))) + footprint.bottom;
  }

  /**
   * @param {THREE.Ray} ray The pointer's ray, from the camera.
   * @param {Footprint} footprint The dragged object's footprint.
   * @param {number} yaw Its heading.
   * @param {Array<number>=} offset From the pointed spot to the object's origin,
   *   `[x, y]`.
   * @returns {Array<number>|null} Where the object's origin rests, `[x, y, z]`: on the
   *   surface the pointer points at; in front of a side it points at, on what is below;
   *   null while the pointer points past the floor.
   */
  place(ray, footprint, yaw, offset = [0, 0]) {
    const pointed = this.pointed(ray);
    if (!pointed) return null;
    const { point, normal } = pointed;
    let [x, y] = [point.x + offset[0], point.y + offset[1]];
    if (normal.z >= UPWARD) return [x, y, this.rest(x, y, yaw, footprint, point.z + STEP_UP)];
    // a side: the object stands in front of it, on what is below
    const sideways = Math.hypot(normal.x, normal.y);
    if (sideways > 0) {
      const away = footprint.radius + EDGE_MARGIN;
      x += (normal.x / sideways) * away;
      y += (normal.y / sideways) * away;
    }
    return [x, y, this.rest(x, y, yaw, footprint, point.z)];
  }

  /**
   * @param {Array<number>} robotPose Where the robot stands.
   * @param {Footprint} footprint The new object's footprint.
   * @param {Array<{position: Array<number>, radius: number}>} taken The plan's objects:
   *   each one's position and the radius of the circle around it seen from above.
   * @param {function(Array<number>): (boolean|null)=} reaches Whether an arm may reach
   *   a pose; false only where none can.
   * @returns {Array<number>|null} A pose for the new object resting on a surface ahead
   *   of the robot, facing as the robot does: the spot nearest `OBJECT_AHEAD` ahead of
   *   it on a raised surface, such as a table, the object wholly on the surface with
   *   room above it, clear of every object and not out of reach; else such a spot on
   *   the floor clear of the furniture, in the open before under a table; null when
   *   there is none.
   */
  freeSpot(robotPose, footprint, taken, reaches = () => null) {
    const frame = new RobotFrame(robotPose);
    const top = frame.position[2] + LOOK_DOWN_FROM;
    const others = taken.map((object) => ({ position: object.position, apart: Math.max(OBJECT_CLEARANCE, object.radius + footprint.radius + OBJECT_GAP) }));
    const raised = [];
    const low = [];
    for (const [ahead, side] of Surfaces.#grid()) {
      const [x, y] = frame.toWorld([ahead, side, 0]);
      const distance = Math.hypot(ahead - OBJECT_AHEAD, side);
      const levels = this.#hits(new THREE.Vector3(x, y, top), new THREE.Vector3(0, 0, -1), top - this.#floor).filter(({ normal }) => normal.z >= UPWARD).map(({ point }) => point.z);
      if (!levels.some((height) => height <= this.#floor + LEVEL)) levels.push(this.#floor);
      for (const height of levels) (height - this.#floor >= RAISED ? raised : low).push({ x, y, height, distance });
    }
    const byDistance = (one, other) => one.distance - other.distance;
    const fits = ({ x, y, height }) => {
      const pose = PlanPose.of(x, y, height + footprint.bottom, frame.yaw);
      return others.every(({ position, apart }) => Math.hypot(x - position[0], y - position[1]) >= apart - 1e-9) && this.#roomOn(x, y, height, frame.yaw, footprint) && reaches(pose) !== false;
    };
    low.sort(byDistance);
    // on the floor, a spot in the open comes before one under a table
    const clear = (above) => (candidate) => fits(candidate) && this.#clearOfMeshes(candidate, frame.yaw, footprint, above);
    const spot = raised.sort(byDistance).find(fits) ?? low.find(clear(OPEN_ABOVE)) ?? low.find(clear(footprint.height)) ?? low.find(fits);
    if (!spot) return null;
    return PlanPose.of(PlanPose.rounded(spot.x), PlanPose.rounded(spot.y), PlanPose.rounded(spot.height + footprint.bottom), frame.yaw);
  }

  /**
   * @returns {Array<Array<number>>} The spots tried for a new object, `[ahead, side]`
   *   in the robot's frame.
   */
  static #grid() {
    const spots = [];
    const steps = (from, to) => Array.from({ length: Math.round((to - from) / SearchArea.SPACING) + 1 }, (_, index) => from + index * SearchArea.SPACING);
    for (const ahead of steps(SearchArea.MIN_X, SearchArea.MAX_X)) for (const side of steps(SearchArea.MIN_Y, SearchArea.MAX_Y)) spots.push([ahead, side]);
    return spots;
  }

  /**
   * @param {number} x Where the object's origin would stand.
   * @param {number} y Where the object's origin would stand.
   * @param {number} height The height of the surface it would stand on.
   * @param {number} yaw Its heading.
   * @param {Footprint} footprint Its footprint.
   * @returns {boolean} Whether the surface holds the whole footprint, with a margin,
   *   level, and nothing hangs into the room the object takes above it.
   */
  #roomOn(x, y, height, yaw, footprint) {
    const from = height + footprint.height + LEVEL;
    return footprint.points(x, y, yaw, EDGE_MARGIN).every(([px, py]) => Math.abs(this.below(px, py, from) - height) <= LEVEL);
  }

  /**
   * @param {{x: number, y: number, height: number}} spot A spot on a low surface.
   * @param {number} yaw The object's heading.
   * @param {Footprint} footprint Its footprint.
   * @param {number} above How high above the spot, in metres, the room must be clear.
   * @returns {boolean} Whether the room above the object's footprint there, with a
   *   margin, keeps clear of the box around every mesh, such as a table's legs above
   *   the floor.
   */
  #clearOfMeshes({ x, y, height }, yaw, footprint, above) {
    const corners = footprint.points(x, y, yaw, EDGE_MARGIN);
    const room = new THREE.Box3(new THREE.Vector3(Math.min(...corners.map(([px]) => px)), Math.min(...corners.map(([, py]) => py)), height + LEVEL), new THREE.Vector3(Math.max(...corners.map(([px]) => px)), Math.max(...corners.map(([, py]) => py)), height + Math.max(above, LEVEL)));
    return this.#shownMeshes().every(({ box }) => !box.intersectsBox(room));
  }

  /**
   * @returns {Array<{mesh: THREE.Mesh, box: THREE.Box3, inverse: THREE.Matrix4, normals: THREE.Matrix3, side: number}>}
   *   Each shown mesh with its box in world coordinates, the inverse of its world
   *   matrix, the matrix of its normals and which sides of its faces are drawn.
   */
  #shownMeshes() {
    if (this.#meshes === null) {
      this.#meshes = [];
      for (const object of this.#objects) {
        object.traverse((child) => {
          if (!child.isMesh || !child.geometry?.attributes.position || !Surfaces.#shown(child)) return;
          const side = [child.material].flat()[0]?.side ?? THREE.FrontSide;
          this.#meshes.push({ mesh: child, box: new THREE.Box3().setFromObject(child), inverse: child.matrixWorld.clone().invert(), normals: new THREE.Matrix3().getNormalMatrix(child.matrixWorld), side });
        });
      }
    }
    return this.#meshes;
  }

  /**
   * @param {THREE.Vector3} origin Where the ray starts.
   * @param {THREE.Vector3} direction Its direction, of length 1.
   * @param {number} far How far it reaches.
   * @returns {Array<{point: THREE.Vector3, normal: THREE.Vector3}>} Where it meets a
   *   shown mesh, nearest first, with the face's normal in world coordinates turned
   *   towards the ray: a face drawn from both sides, as a scan's often is, faces
   *   whoever looks at it, whichever way its corners run.
   */
  #hits(origin, direction, far) {
    const ray = new THREE.Ray(origin, direction);
    const entry = new THREE.Vector3();
    const found = [];
    for (const { mesh, box, inverse, normals, side } of this.#shownMeshes()) {
      if (!box.containsPoint(origin) && !(ray.intersectBox(box, entry) && entry.distanceTo(origin) <= far)) continue;
      const local = ray.clone().applyMatrix4(inverse);
      const localFar = Number.isFinite(far) ? local.origin.distanceTo(ray.at(far, new THREE.Vector3()).applyMatrix4(inverse)) : Infinity;
      if (!TREES.has(mesh.geometry)) TREES.set(mesh.geometry, new TriangleTree(mesh.geometry));
      for (const hit of TREES.get(mesh.geometry).hits(local, localFar)) {
        // a face is met only from a side it is drawn on, as the view shows it
        const front = hit.normal.dot(local.direction) < 0;
        if ((side === THREE.FrontSide && !front) || (side === THREE.BackSide && front)) continue;
        const point = hit.point.applyMatrix4(mesh.matrixWorld);
        const normal = hit.normal.applyNormalMatrix(normals);
        found.push({ distance: point.distanceTo(origin), point, normal: normal.dot(direction) > 0 ? normal.negate() : normal });
      }
    }
    return found.filter(({ distance }) => distance <= far).sort((one, other) => one.distance - other.distance);
  }

  /**
   * @param {THREE.Object3D} object A part of the scene.
   * @returns {boolean} Whether it and every part holding it are shown.
   */
  static #shown(object) {
    for (let current = object; current; current = current.parent) if (!current.visible) return false;
    return true;
  }
}

// %% gripping an object

export class ObjectGrip {
  /**
   * From the pointed spot to the object's origin, `[x, y]`.
   * @type {Array<number>}
   */
  #offset;

  /**
   * @type {Surfaces}
   */
  #surfaces;

  /**
   * @param {Array<number>} position Where the gripped object's origin is.
   * @param {THREE.Ray} press The pointer's ray where it was pressed.
   * @param {Surfaces} surfaces What the object rests on, itself left out.
   */
  constructor(position, press, surfaces) {
    this.#surfaces = surfaces;
    const pointed = surfaces.pointed(press);
    const offset = pointed ? [position[0] - pointed.point.x, position[1] - pointed.point.y] : [0, 0];
    const length = Math.hypot(...offset);
    this.#offset = length > LONGEST_GRIP ? offset.map((value) => (value * LONGEST_GRIP) / length) : offset;
  }

  /**
   * @param {THREE.Ray} ray The pointer's ray now.
   * @param {Footprint} footprint The object's footprint.
   * @param {number} yaw Its heading.
   * @returns {Array<number>|null} Where the object's origin rests, `[x, y, z]`, the
   *   gripped spot staying under the pointer; null while the pointer points past the
   *   floor.
   */
  follow(ray, footprint, yaw) {
    return this.#surfaces.place(ray, footprint, yaw, this.#offset);
  }
}
