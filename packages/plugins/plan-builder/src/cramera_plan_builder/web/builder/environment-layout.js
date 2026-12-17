/**
 * An environment's furniture where a person moved it, in the 3D views: finding a body's
 * link among the environment's URDF models, standing it at a pose by moving the fixed
 * joint above it, and which bodies a person may move at all.
 *
 * Every pose is the pose of a body's own frame in world coordinates, as an
 * `EnvironmentLayout` writes it: `[x, y, z, qx, qy, qz, qw]`.
 */

import * as THREE from 'three';

import { EnvironmentLayoutKey, PlacedBodyKey } from '../../../protocol.js';

/**
 * What separates the prefix of a link name from the name.
 */
const PREFIX_SEPARATOR = '/';

/**
 * What separates the kind of a converted bundle's body from the rest of its name.
 */
const KIND_SEPARATOR = '__';

/**
 * The type of a joint that holds its child in place.
 */
const FIXED_JOINT = 'fixed';

// %% names

/**
 * @param {string} name A link name, possibly behind a prefix ending in `/`.
 * @returns {string} The name without its prefix.
 */
export function bareName(name) {
  return name.slice(name.lastIndexOf(PREFIX_SEPARATOR) + 1);
}

/**
 * @param {string} name A body's link name.
 * @returns {string} How a person is told of it: its kind, the part of its name before
 *   `__`, in lower case words, such as `table`.
 */
export function bodyLabel(name) {
  const bare = bareName(name);
  return bare.split(KIND_SEPARATOR)[0].replaceAll('_', ' ').trim().toLowerCase() || bare;
}

/**
 * The bodies of an environment a person may move, named by shell-style patterns of
 * their link names, such as `Table__*`.
 */
export class MovableBodies {
  /**
   * The patterns as regular expressions.
   * @type {Array<RegExp>}
   */
  #patterns;

  /**
   * @param {Array<string>} patterns The patterns; none makes every body fixed.
   */
  constructor(patterns = []) {
    this.#patterns = patterns.map((pattern) => new RegExp(`^${[...pattern].map((character) => (character === '*' ? '.*' : character === '?' ? '.' : character.replace(/[.+^${}()|[\]\\]/g, '\\$&'))).join('')}$`));
  }

  /**
   * @returns {boolean} Whether any body may move.
   */
  get any() {
    return this.#patterns.length > 0;
  }

  /**
   * @param {string} name A body's link name, possibly behind a prefix.
   * @returns {boolean} Whether a pattern matches it.
   */
  isMovable(name) {
    const bare = bareName(name);
    return this.#patterns.some((pattern) => pattern.test(bare));
  }
}

// %% links

/**
 * @param {Array<THREE.Object3D>} models The environment's URDF models.
 * @returns {Array<THREE.Object3D>} Every link of the models.
 */
function linksOf(models) {
  return models.flatMap((model) => Object.values(model.links ?? {}));
}

/**
 * @param {Array<THREE.Object3D>} models The environment's URDF models.
 * @param {string} body A body's link name, with or without a prefix.
 * @returns {THREE.Object3D|null} Its link, or null when no model has it.
 */
export function linkOf(models, body) {
  const bare = bareName(body);
  return linksOf(models).find((link) => bareName(link.urdfName ?? link.name) === bare) ?? null;
}

/**
 * @param {Array<THREE.Object3D>} models The environment's URDF models.
 * @param {MovableBodies} movable The bodies a person may move.
 * @returns {Array<THREE.Object3D>} The links of the bodies a person may move that a fixed
 *   joint holds in place.
 */
export function movableLinks(models, movable) {
  return linksOf(models).filter((link) => link.parent?.isURDFJoint && link.parent.jointType === FIXED_JOINT && movable.isMovable(link.urdfName ?? link.name));
}

/**
 * @param {THREE.Object3D} link A link.
 * @returns {Array<number>} Where its frame stands, `[x, y, z, qx, qy, qz, qw]`.
 */
export function linkPose(link) {
  link.updateWorldMatrix(true, false);
  const position = new THREE.Vector3();
  const orientation = new THREE.Quaternion();
  link.matrixWorld.decompose(position, orientation, new THREE.Vector3());
  return [position.x, position.y, position.z, orientation.x, orientation.y, orientation.z, orientation.w];
}

/**
 * Stand a link's frame at a pose by moving the fixed joint holding it.
 * @param {THREE.Object3D} link A link held by a fixed joint.
 * @param {Array<number>} pose The pose of its frame in world coordinates.
 */
export function placeLink(link, pose) {
  const joint = link.parent;
  joint.parent.updateWorldMatrix(true, false);
  link.updateMatrix();
  const wanted = new THREE.Matrix4().compose(new THREE.Vector3(pose[0], pose[1], pose[2]), new THREE.Quaternion(pose[3], pose[4], pose[5], pose[6]), new THREE.Vector3(1, 1, 1));
  const local = new THREE.Matrix4().copy(joint.parent.matrixWorld).invert().multiply(wanted).multiply(new THREE.Matrix4().copy(link.matrix).invert());
  local.decompose(joint.position, joint.quaternion, new THREE.Vector3());
  joint.updateMatrixWorld(true);
}

/**
 * Stand each body a layout moved at its pose.
 * @param {Array<THREE.Object3D>} models The environment's URDF models.
 * @param {Object|null} layout The environment's `EnvironmentLayout`, or null.
 * @param {string=} key Which pose of each moved body: where it stands now, or where the
 *   bundle places it.
 * @returns {Array<string>} The bodies the layout names that no model has.
 */
export function applyLayout(models, layout, key = PlacedBodyKey.POSE) {
  const missing = [];
  for (const placed of layout?.[EnvironmentLayoutKey.BODIES] ?? []) {
    const link = linkOf(models, placed[PlacedBodyKey.BODY]);
    if (!link || !link.parent?.isURDFJoint) missing.push(placed[PlacedBodyKey.BODY]);
    else placeLink(link, placed[key]);
  }
  return missing;
}

/**
 * The bodies a layout names that the drawn bundle should have but lacks. A bundle may
 * be drawn with the layout of another bundle it was cut from, sharing its world frame
 * and its bodies' names, such as the room around a table cut from a whole building:
 * the bodies outside the cut are missing from it by design.
 * @param {Object|null} layout The `EnvironmentLayout` the bundle is drawn with, or null.
 * @param {string} environment The drawn bundle's name.
 * @param {Array<string>} missing The bodies the layout names that the bundle lacks, as
 *   `applyLayout` returns them.
 * @returns {Array<string>} All of them for the bundle's own layout; none for the layout
 *   of the bundle it was cut from.
 */
export function missingBodies(layout, environment, missing) {
  return layout?.[EnvironmentLayoutKey.ENVIRONMENT] === environment ? missing : [];
}

/**
 * @param {Array<Object>} layouts The catalog's `EnvironmentLayout`s.
 * @param {string|null} environment An environment bundle's name, or null.
 * @returns {Object|null} Its layout, or null when none of its bodies was moved.
 */
export function layoutOf(layouts, environment) {
  return (layouts ?? []).find((layout) => layout[EnvironmentLayoutKey.ENVIRONMENT] === environment) ?? null;
}

// %% turning

/**
 * @param {Array<number>} pose A body's pose.
 * @param {Array<number>} centre The point it turns about, `[x, y]`.
 * @param {number} angle How far it turns about the vertical, in radians, counter-clockwise.
 * @returns {Array<number>} The pose turned about the vertical through the point.
 */
export function turnedPose(pose, centre, angle) {
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const x = pose[0] - centre[0];
  const y = pose[1] - centre[1];
  const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), angle);
  const orientation = turn.multiply(new THREE.Quaternion(pose[3], pose[4], pose[5], pose[6]));
  return [centre[0] + cosine * x - sine * y, centre[1] + sine * x + cosine * y, pose[2], orientation.x, orientation.y, orientation.z, orientation.w];
}
