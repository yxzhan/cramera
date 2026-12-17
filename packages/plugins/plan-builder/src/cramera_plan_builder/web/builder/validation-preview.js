/**
 * Watching a validation: while the plan builder tries the plan's steps in its copy of
 * the twin, the motion of each step it grounded comes to the page, which plays it back
 * on the 3D view sped up, a step in under a second, and leaves a few see-through
 * afterimages ("ghosts") of the robot and what it carries along the way. Older steps'
 * ghosts fade, so the plan builds up as a trail; a failed step leaves the robot's last
 * reachable pose as an orange ghost. Once the validation ended and every step was
 * played, the robot returns to where the plan starts; the trail stays until the plan
 * changes or is validated again. What is shown changes no verdict.
 */

import * as THREE from 'three';

import { MotionFrameKey, StepMotionKey, ValidationPreviewKey } from '../../../protocol.js';

/**
 * How long, in seconds, the page plays a step: at most `STEP` while it keeps up with the
 * validation, shorter when steps queue up, never shorter than `FASTEST`; a step that does
 * not move shows for `STILL`.
 */
export const PreviewSeconds = Object.freeze({ STEP: 0.8, FASTEST: 0.25, STILL: 0.15 });

/**
 * How many ghosts a moving step leaves, spread evenly along it, the last where it ends.
 */
export const GHOSTS_PER_STEP = 3;

/**
 * How far, in metres or radians, a step has to move anything for it to leave ghosts.
 */
export const MOVING = 0.01;

/**
 * How the ghosts look: their colour, how opaque those of the step played last are, by
 * how much each step older fades them, how faint they get at least, and the colour and
 * opacity of a failed step's ghost.
 */
export const GhostLook = Object.freeze({
  COLOR: 0x60a5fa,
  OPACITY: 0.32,
  FADE: 0.75,
  FAINTEST: 0.07,
  FAILED_COLOR: 0xf97316,
  FAILED_OPACITY: 0.55,
});

/**
 * How many meshes all ghosts together hold at most, so a robot of many meshes stays
 * smooth; the oldest ghosts go first, the failed step's last.
 */
export const GHOST_MESH_LIMIT = 2400;

/**
 * How far, in matrix entries, a link has to stand from where it stood when the trail
 * began to be part of a ghost: what never moves, such as a robot's table, leaves none.
 */
const MOVED_LINK = 1e-4;

/**
 * How far, in matrix entries (metres, or about the angle in radians), a link has to stand from
 * each of its ghosts so far to be ghosted again: an arm resting while the other moves
 * leaves one ghost, not one per step.
 */
const GHOSTED_AGAIN = 0.05;

/**
 * What the toggle of the trail says.
 */
export const SHOW_CHECKED_PATH = 'Show checked path';

/**
 * The tooltip of the toggle of the trail.
 */
export const CHECKED_PATH_TITLE = 'Show or hide the see-through robots the latest validation left along the plan; they change nothing.';

// %% which steps the page plays

/**
 * Picks out of the previews the plan builder sends the steps of the page's own
 * validation, each once: those of the first validation started after the page asked for
 * one, which is newer than every preview the page saw before.
 */
export class PreviewFeed {
  /**
   * The number of the newest validation the page saw a preview of, or null before any.
   * @type {number|null}
   */
  known = null;

  /**
   * The newest validation the page saw before it asked for its own, or null while it
   * plays none.
   * @type {number|null}
   */
  #since = null;

  /**
   * The number of the page's own validation once its first preview came, else null.
   * @type {number|null}
   */
  #adopted = null;

  /**
   * How many steps of the page's own validation were taken.
   * @type {number}
   */
  #taken = 0;

  /**
   * Whether the page's own validation ended, so no more steps come.
   * @type {boolean}
   */
  finished = false;

  /**
   * Take only the steps of a validation started from now on, or after the validation
   * numbered `since`.
   * @param {number|undefined} since The number of the validation started before the
   *   one to take, as an agent's validation the page follows says; undefined for the
   *   page's own, which starts after every validation it heard of.
   */
  begin(since = undefined) {
    this.#since = since ?? this.known ?? 0;
    this.#adopted = null;
    this.#taken = 0;
    this.finished = false;
  }

  /**
   * Take no more steps, as the plan changed since the validation began.
   */
  stop() {
    this.#since = null;
  }

  /**
   * @returns {boolean} Whether the page waits for or plays its own validation's steps.
   */
  get active() {
    return this.#since !== null;
  }

  /**
   * @param {Object|null} preview A `ValidationPreview`, or null.
   * @returns {Array<Object>} The `StepMotion`s of the page's own validation it brings
   *   that were not taken before, in order; none for another validation's.
   */
  take(preview) {
    if (!preview) return [];
    const validation = preview[ValidationPreviewKey.VALIDATION] ?? 0;
    this.known = Math.max(this.known ?? 0, validation);
    if (this.#since === null || validation <= this.#since) return [];
    this.#adopted ??= validation;
    if (validation !== this.#adopted) return [];
    const steps = preview[ValidationPreviewKey.STEPS] ?? [];
    const fresh = steps.slice(this.#taken);
    this.#taken = steps.length;
    this.finished = !preview[ValidationPreviewKey.RUNNING];
    return fresh;
  }
}

// %% playing back

/**
 * @param {Object} motion A `StepMotion`.
 * @returns {boolean} Whether the step moves the robot or an object by more than
 *   `MOVING`.
 */
export function motionMoves(motion) {
  const frames = motion[StepMotionKey.FRAMES] ?? [];
  if (frames.length < 2) return false;
  const first = frames[0];
  const apart = (a = [], b = []) => a.some((value, index) => Math.abs(value - (b[index] ?? value)) > MOVING);
  return frames.some(
    (frame) =>
      apart(frame[MotionFrameKey.POSE], first[MotionFrameKey.POSE]) ||
      apart(frame[MotionFrameKey.POSITIONS], first[MotionFrameKey.POSITIONS]) ||
      Object.entries(frame[MotionFrameKey.OBJECTS] ?? {}).some(([identity, pose]) => apart(pose, first[MotionFrameKey.OBJECTS]?.[identity])),
  );
}

/**
 * @param {Array<number>} a A pose, `[x, y, z, qx, qy, qz, qw]`.
 * @param {Array<number>} b Another.
 * @param {number} share How far from `a` to `b`, from 0 to 1.
 * @returns {Array<number>} The pose between them: its position on the straight line,
 *   its orientation turned the shorter way.
 */
export function posesBetween(a, b, share) {
  const position = a.slice(0, 3).map((value, index) => value + (b[index] - value) * share);
  const from = new THREE.Quaternion(...a.slice(3, 7));
  const turned = from.slerp(new THREE.Quaternion(...b.slice(3, 7)), share);
  return [...position, turned.x, turned.y, turned.z, turned.w];
}

/**
 * The robot and the objects at one moment of a played step.
 */
export class PlayedMoment {
  /**
   * @param {string} robot The identity of the plan's robot.
   * @param {Array<number>} pose Where the robot's description starts.
   * @param {Object<string, number>} posture Its joint positions by prefixed name.
   * @param {Map<string, Array<number>>} objects Where each object a step moved so far
   *   lies, by its identity.
   */
  constructor(robot, pose, posture, objects) {
    this.robot = robot;
    this.pose = pose;
    this.posture = posture;
    this.objects = objects;
  }
}

/**
 * A ghost the played step leaves: where the robot and the objects the step moves stand
 * then, the step's place in the trail and whether it failed there.
 */
export class DueGhost {
  /**
   * @param {PlayedMoment} moment Where everything stands.
   * @param {Set<string>} carried The objects the step moves, which the ghost shows.
   * @param {number} step The step's place among the steps played, from 0.
   * @param {boolean} failed Whether it is the last reachable pose of a failed step.
   */
  constructor(moment, carried, step, failed) {
    this.moment = moment;
    this.carried = carried;
    this.step = step;
    this.failed = failed;
  }
}

/**
 * Plays the steps of a validation one after another, faster while more wait, and says
 * which ghosts each leaves; time is what the caller hands to {@link advance}.
 */
export class PreviewPlayback {
  /**
   * The steps waiting to be played.
   * @type {Array<Object>}
   */
  #queue = [];

  /**
   * The step playing now, how long it plays, how far it got and which of its ghosts are
   * still due, as shares of its time; null while none plays.
   * @type {{motion: Object, seconds: number, elapsed: number, ghosts: Array<number>, step: number}|null}
   */
  #current = null;

  /**
   * How many steps were played.
   * @type {number}
   */
  #played = 0;

  /**
   * Where each object a step moved lies after it, by its identity.
   * @type {Map<string, Array<number>>}
   */
  #objects = new Map();

  /**
   * Whether no more steps come.
   * @type {boolean}
   */
  #ended = false;

  /**
   * Whether the robot was sent back to where the plan starts.
   * @type {boolean}
   */
  #returned = true;

  /**
   * Start over: nothing queued or played, and more steps to come.
   */
  restart() {
    this.#queue = [];
    this.#current = null;
    this.#played = 0;
    this.#objects = new Map();
    this.#ended = false;
    this.#returned = false;
  }

  /**
   * @param {Array<Object>} motions `StepMotion`s to play after those queued.
   */
  enqueue(motions) {
    this.#queue.push(...motions);
  }

  /**
   * Say no more steps come: once every step is played, the robot returns.
   */
  end() {
    this.#ended = true;
  }

  /**
   * @returns {boolean} Whether a step plays or waits, or the robot still has to return.
   */
  get busy() {
    return this.#current !== null || this.#queue.length > 0 || !this.#returned;
  }

  /**
   * Let time pass.
   * @param {number} seconds The time since the previous call.
   * @returns {{moment: (PlayedMoment|null), ghosts: Array<DueGhost>, returned: boolean}|null}
   *   Where the robot and the objects stand now and the ghosts left meanwhile; with
   *   `returned`, the robot goes back to where the plan starts; null while nothing
   *   changes.
   */
  advance(seconds) {
    if (!this.busy) return null;
    const ghosts = [];
    let left = seconds;
    let moment = null;
    while (this.#current !== null || this.#startNext()) {
      const current = this.#current;
      const used = Math.min(current.seconds - current.elapsed, left);
      current.elapsed += used;
      left -= used;
      const share = current.seconds > 0 ? current.elapsed / current.seconds : 1;
      while (current.ghosts.length && current.ghosts[0] <= share + 1e-9) {
        const at = current.ghosts.shift();
        ghosts.push(new DueGhost(this.#momentAt(current.motion, at), this.#carried(current.motion), current.step, false));
      }
      moment = this.#momentAt(current.motion, share);
      if (share < 1) return { moment, ghosts, returned: false };
      if (current.motion[StepMotionKey.FAILED]) ghosts.push(new DueGhost(moment, this.#carried(current.motion), current.step, true));
      this.#keepObjects(current.motion);
      this.#current = null;
      if (left <= 0) break;
    }
    if (this.#current === null && this.#queue.length === 0 && this.#ended && !this.#returned) {
      this.#returned = true;
      return { moment: null, ghosts, returned: true };
    }
    return moment || ghosts.length ? { moment, ghosts, returned: false } : null;
  }

  /**
   * Start playing the next queued step, its time shortened by how many wait.
   * @returns {boolean} Whether a step was queued.
   */
  #startNext() {
    const motion = this.#queue.shift();
    if (!motion) return false;
    const moves = motionMoves(motion);
    const waiting = this.#queue.length + 1;
    const seconds = moves ? Math.max(PreviewSeconds.FASTEST, PreviewSeconds.STEP / waiting) : PreviewSeconds.STILL;
    const ghosts = moves ? Array.from({ length: GHOSTS_PER_STEP }, (_, index) => (index + 1) / GHOSTS_PER_STEP) : [];
    // a failed step's last ghost is its failure ghost
    if (motion[StepMotionKey.FAILED]) ghosts.pop();
    this.#current = { motion, seconds, elapsed: 0, ghosts, step: this.#played };
    this.#played += 1;
    return true;
  }

  /**
   * @param {Object} motion A `StepMotion`.
   * @returns {Set<string>} The objects it moves.
   */
  #carried(motion) {
    return new Set((motion[StepMotionKey.FRAMES] ?? []).flatMap((frame) => Object.keys(frame[MotionFrameKey.OBJECTS] ?? {})));
  }

  /**
   * Keep where a played step left the objects it moved.
   * @param {Object} motion A `StepMotion`.
   */
  #keepObjects(motion) {
    const last = (motion[StepMotionKey.FRAMES] ?? []).at(-1);
    for (const [identity, pose] of Object.entries(last?.[MotionFrameKey.OBJECTS] ?? {})) this.#objects.set(identity, pose);
  }

  /**
   * @param {Object} motion A `StepMotion`.
   * @param {number} share How far through it, from 0 to 1.
   * @returns {PlayedMoment} The robot and the objects there, between the two frames
   *   around it.
   */
  #momentAt(motion, share) {
    const frames = motion[StepMotionKey.FRAMES] ?? [];
    const along = share * (frames.length - 1);
    const index = Math.min(Math.floor(along), Math.max(frames.length - 2, 0));
    const before = frames[index] ?? {};
    const after = frames[index + 1] ?? before;
    const part = Math.min(Math.max(along - index, 0), 1);
    const joints = motion[StepMotionKey.JOINTS] ?? [];
    const positions = (before[MotionFrameKey.POSITIONS] ?? []).map((value, at) => value + ((after[MotionFrameKey.POSITIONS] ?? [])[at] - value) * part);
    const posture = Object.fromEntries(joints.map((joint, at) => [joint, positions[at]]).filter(([, value]) => Number.isFinite(value)));
    const objects = new Map(this.#objects);
    const beforeObjects = before[MotionFrameKey.OBJECTS] ?? {};
    const afterObjects = after[MotionFrameKey.OBJECTS] ?? {};
    for (const [identity, pose] of Object.entries(beforeObjects)) objects.set(identity, afterObjects[identity] ? posesBetween(pose, afterObjects[identity], part) : pose);
    const pose = before[MotionFrameKey.POSE] && after[MotionFrameKey.POSE] ? posesBetween(before[MotionFrameKey.POSE], after[MotionFrameKey.POSE], part) : null;
    return new PlayedMoment(motion[StepMotionKey.ROBOT], pose, posture, objects);
  }
}

// %% ghosts

/**
 * The ghosts of a validation: copies of the robot's moving links and of the objects a
 * step carries, standing where they stood, drawn see-through in one colour. A ghost
 * shares its meshes' geometry with the marker it copies, each step's ghosts share one
 * material, and the meshes of all ghosts together stay below a limit.
 */
export class GhostTrail {
  /**
   * The ghosts, added to the scene once.
   * @type {THREE.Group}
   */
  group = new THREE.Group();

  /**
   * The meshes all ghosts together hold at most.
   * @type {number}
   */
  #meshLimit;

  /**
   * The ghosts, oldest first: each one's group, its step and whether it failed.
   * @type {Array<{group: THREE.Group, step: number, failed: boolean}>}
   */
  #ghosts = [];

  /**
   * Each step's material, by the step's place in the trail; the failed step's apart.
   * @type {Map<number, THREE.Material>}
   */
  #materials = new Map();

  /**
   * The failed step's material, or null.
   * @type {THREE.Material|null}
   */
  #failedMaterial = null;

  /**
   * Where each mesh of the robot stood when the trail began, by the mesh.
   * @type {WeakMap<THREE.Object3D, THREE.Matrix4>}
   */
  #start = new WeakMap();

  /**
   * Where each link of a marker stands in the ghosts so far, by the link's mesh.
   * @type {WeakMap<THREE.Object3D, Array<THREE.Matrix4>>}
   */
  #ghosted = new WeakMap();

  /**
   * The newest step that left a ghost.
   * @type {number}
   */
  #newest = 0;

  /**
   * @param {number=} meshLimit The meshes all ghosts together hold at most.
   */
  constructor(meshLimit = GHOST_MESH_LIMIT) {
    this.#meshLimit = meshLimit;
    this.group.name = 'validation ghosts';
  }

  /**
   * @returns {number} How many ghosts the trail holds.
   */
  get size() {
    return this.#ghosts.length;
  }

  /**
   * @returns {number} How many meshes the ghosts hold together.
   */
  get meshes() {
    return this.#ghosts.reduce((sum, ghost) => sum + ghost.group.children.length, 0);
  }

  /**
   * Remove every ghost and note where the robot's links stand now, which no ghost
   * repeats.
   * @param {THREE.Object3D|null} robot The robot's marker, or null.
   */
  begin(robot) {
    this.clear();
    this.#start = new WeakMap();
    if (robot) this.noteStart(robot);
  }

  /**
   * Note where the robot's links stand now, which no ghost repeats.
   * @param {THREE.Object3D} robot The robot's marker.
   */
  noteStart(robot) {
    robot.updateMatrixWorld(true);
    robot.traverse((child) => child.isMesh && this.#start.set(child, child.matrixWorld.clone()));
  }

  /**
   * Leave a ghost of the robot and of the objects as their markers stand now.
   * @param {THREE.Object3D|null} robot The robot's marker, or null.
   * @param {Array<THREE.Object3D>} objects The markers of the objects the step carries.
   * @param {number} step The step's place in the trail.
   * @param {boolean} failed Whether it is the last reachable pose of a failed step.
   */
  add(robot, objects, step, failed) {
    const material = failed ? this.#failed() : this.#stepMaterial(step);
    const links = this.#movedLinks(robot, objects, true);
    // a failed step that moved nothing new still shows where the robot stands
    const chosen = links.length || !failed ? links : this.#movedLinks(robot, objects, false);
    if (!chosen.length) return;
    const ghost = new THREE.Group();
    for (const child of chosen) {
      const ghosted = this.#ghosted.get(child) ?? [];
      ghosted.push(child.matrixWorld.clone());
      this.#ghosted.set(child, ghosted);
      const copy = new THREE.Mesh(child.geometry, material);
      copy.matrixAutoUpdate = false;
      copy.matrix.copy(child.matrixWorld);
      copy.matrixWorldNeedsUpdate = true;
      copy.renderOrder = 1;
      copy.raycast = () => {};
      ghost.add(copy);
    }
    this.#ghosts.push({ group: ghost, step, failed });
    this.group.add(ghost);
    this.#newest = Math.max(this.#newest, step);
    this.#keepBelowLimit();
    this.#fade();
  }

  /**
   * @param {THREE.Object3D|null} robot The robot's marker, or null.
   * @param {Array<THREE.Object3D>} objects The markers of the objects the step carries.
   * @param {boolean} unghosted Whether to leave out links standing where one of their
   *   ghosts stands.
   * @returns {Array<THREE.Mesh>} The meshes a ghost copies: every mesh of the objects,
   *   and those of the robot that left where they stood when the trail began.
   */
  #movedLinks(robot, objects, unghosted) {
    const links = [];
    for (const marker of [robot, ...objects]) {
      if (!marker) continue;
      marker.updateMatrixWorld(true);
      const fixed = marker === robot;
      marker.traverse((child) => {
        if (!child.isMesh || !child.visible) return;
        const start = fixed ? this.#start.get(child) : undefined;
        if (start && !GhostTrail.#apart(start, child.matrixWorld, MOVED_LINK)) return;
        const ghosted = this.#ghosted.get(child) ?? [];
        if (unghosted && ghosted.some((matrix) => !GhostTrail.#apart(matrix, child.matrixWorld, GHOSTED_AGAIN))) return;
        links.push(child);
      });
    }
    return links;
  }

  /**
   * @param {boolean} shown Whether the ghosts are drawn.
   */
  show(shown) {
    this.group.visible = shown;
  }

  /**
   * Remove every ghost and free its materials; the meshes' geometry belongs to the
   * markers.
   */
  clear() {
    for (const ghost of this.#ghosts) ghost.group.removeFromParent();
    this.#ghosts = [];
    for (const material of this.#materials.values()) material.dispose();
    this.#materials.clear();
    this.#failedMaterial?.dispose();
    this.#failedMaterial = null;
    this.#ghosted = new WeakMap();
    this.#newest = 0;
  }

  /**
   * @param {number} step A step's place in the trail.
   * @returns {number} How opaque its ghosts are drawn now, or null without any.
   */
  opacityOf(step) {
    return this.#materials.get(step)?.opacity ?? null;
  }

  /**
   * @returns {Array<{step: number, failed: boolean, material: THREE.Material}>} The
   *   ghosts, oldest first.
   */
  ghosts() {
    return this.#ghosts.map((ghost) => ({ step: ghost.step, failed: ghost.failed, material: ghost.group.children[0].material, group: ghost.group }));
  }

  /**
   * @param {number} step A step's place in the trail.
   * @returns {THREE.Material} Its ghosts' material, made once.
   */
  #stepMaterial(step) {
    if (!this.#materials.has(step)) this.#materials.set(step, GhostTrail.#material(GhostLook.COLOR, GhostLook.OPACITY));
    return this.#materials.get(step);
  }

  /**
   * @returns {THREE.Material} The failed step's ghosts' material, made once.
   */
  #failed() {
    this.#failedMaterial ??= GhostTrail.#material(GhostLook.FAILED_COLOR, GhostLook.FAILED_OPACITY);
    return this.#failedMaterial;
  }

  /**
   * @param {number} color The colour.
   * @param {number} opacity How opaque.
   * @returns {THREE.Material} A see-through material that hides nothing behind it.
   */
  static #material(color, opacity) {
    return new THREE.MeshLambertMaterial({ color, transparent: true, opacity, depthWrite: false });
  }

  /**
   * Fade each step's ghosts by how many steps are newer.
   */
  #fade() {
    for (const [step, material] of this.#materials) {
      material.opacity = Math.max(GhostLook.FAINTEST, GhostLook.OPACITY * GhostLook.FADE ** (this.#newest - step));
    }
  }

  /**
   * Remove the oldest ghosts, the failed step's last, until the meshes fit the limit;
   * the newest ghost always stays.
   */
  #keepBelowLimit() {
    while (this.meshes > this.#meshLimit && this.#ghosts.length > 1) {
      const index = Math.max(0, this.#ghosts.findIndex((ghost) => !ghost.failed));
      const [removed] = this.#ghosts.splice(index, 1);
      removed.group.removeFromParent();
      if (!this.#ghosts.some((ghost) => ghost.step === removed.step && !ghost.failed) && !removed.failed) {
        this.#materials.get(removed.step)?.dispose();
        this.#materials.delete(removed.step);
      }
    }
  }

  /**
   * @param {THREE.Matrix4} a A matrix.
   * @param {THREE.Matrix4} b Another.
   * @param {number} tolerance How far entries may differ.
   * @returns {boolean} Whether any of their entries differ by more than the tolerance.
   */
  static #apart(a, b, tolerance) {
    return a.elements.some((value, index) => Math.abs(value - b.elements[index]) > tolerance);
  }
}
