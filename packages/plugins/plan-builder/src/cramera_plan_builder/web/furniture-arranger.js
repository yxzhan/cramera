/**
 * Moving the furniture of the twin's environment on the viewer's scene page: with
 * *Move furniture* on, the bodies the robot profile lets a person move are highlighted
 * under the pointer, dragged across the floor and turned about the vertical, at once and
 * in the page only. *Done* checks the whole new layout in the twin once and keeps it
 * when no moved body runs into anything new; otherwise the colliding bodies are marked
 * and the bar says what each runs into. *Discard changes* goes back to the kept layout,
 * and *Reset layout* puts every body back where the site places it. Moves not kept when
 * the page is left are discarded.
 */

import * as THREE from 'three';

import { BodyCollisionKey, BodyPoseKey, EnvironmentLayoutKey, LayoutSavingKey, PlacedBodyKey, RobotProfileKey, SupportKey, RectangleKey } from '../../protocol.js';
import { applyPose } from '../../scene/poses.js';
import { ownBounds } from '../../scene/scene-picking.js';
import { applyLayout, bareName, bodyLabel, linkPose, movableLinks, MovableBodies, placeLink, turnedPose } from './builder/environment-layout.js';

/**
 * What the page says and labels, in the person's words.
 */
export const ArrangeText = Object.freeze({
  BUTTON: 'Move furniture',
  DONE: 'Done',
  TURN_LEFT: '⟲ Turn',
  TURN_RIGHT: '⟳ Turn',
  DISCARD: 'Discard changes',
  RESET: 'Reset layout',
  HINT: 'Drag a highlighted chair or table across the floor. Click one, then Turn or the Q and E keys, to turn it. Done checks and keeps the new layout.',
  NONE: 'Nothing in this room can be moved.',
  CHECKING: 'Checking the new layout in the twin…',
  SAVED: 'The new layout is kept. The Plan Builder, its checks and simulations use it.',
  UNCHANGED: 'Nothing was moved.',
  DISCARDED: 'Your changes are discarded; the furniture stands as it was kept.',
  RESET_DONE: 'Every piece of furniture is back where the site places it.',
  RESET_CONFIRM: 'Put every piece of furniture back where the site places it?',
  /** @param {string} label @returns {string} */
  selected: (label) => `The ${label} is chosen: Turn or Q and E turn it.`,
  /**
   * @param {Array<{label: string, obstacles: Array<string>}>} collisions What each
   *   colliding body runs into.
   * @returns {string} Why the layout was not kept and what to do.
   */
  collisions: (collisions) => `Not kept: ${collisions.map(({ label, obstacles }) => `the ${label} runs into ${obstacles.join(' and ')}`).join('; ')}. Move the marked pieces and press Done again, or discard your changes.`,
});

/**
 * How far one turn turns a body, in radians: 15°.
 */
export const TURN_STEP = Math.PI / 12;

/**
 * The keys that turn the chosen body, counter-clockwise and clockwise.
 */
export const TurnKey = Object.freeze({ LEFT: 'q', RIGHT: 'e' });

/**
 * How long, in milliseconds, the bar says a layout was kept before it hides.
 */
export const SAVED_NOTE_DURATION = 6000;

/**
 * How far, in pixels, the pointer may move between press and release for a click.
 */
const CLICK_DISTANCE = 4;

/**
 * The primary pointer button.
 */
const PRIMARY_BUTTON = 0;

/**
 * The colours of the box around the body under the pointer and around a colliding one.
 */
const BoxColor = Object.freeze({ HOVER: 0xf59e0b, COLLISION: 0xef4444 });

/**
 * How far below and above a body's top, in metres, an object stands on it, as the
 * protocol's support says.
 */
const Standing = Object.freeze({ BELOW: 0.03, ABOVE: 0.5 });

/**
 * The pointer's look over a body that can be moved, and while one is dragged.
 */
const Cursor = Object.freeze({ GRAB: 'grab', GRABBING: 'grabbing', NONE: '' });

/**
 * The class of the scene page's part while furniture is moved.
 */
const ACTIVE_CLASS = 'arranging';

// %% poses

/**
 * @param {Array<number>} pose A pose, `[x, y, z, qx, qy, qz, qw]`.
 * @returns {THREE.Matrix4} Its transform.
 */
function matrixOf(pose) {
  return new THREE.Matrix4().compose(new THREE.Vector3(pose[0], pose[1], pose[2]), new THREE.Quaternion(pose[3], pose[4], pose[5], pose[6]), new THREE.Vector3(1, 1, 1));
}

/**
 * @param {THREE.Matrix4} matrix A transform.
 * @returns {Array<number>} Its pose.
 */
function poseOf(matrix) {
  const position = new THREE.Vector3();
  const orientation = new THREE.Quaternion();
  matrix.decompose(position, orientation, new THREE.Vector3());
  return [position.x, position.y, position.z, orientation.x, orientation.y, orientation.z, orientation.w];
}

/**
 * @param {import('../../scene/scene-view.js').SceneView} view A 3D view.
 * @param {PointerEvent} event A pointer event over its canvas.
 * @returns {THREE.Raycaster} The ray from the camera through the pointer.
 */
export function pointerRay(view, event) {
  const canvas = view.renderer.domElement.getBoundingClientRect();
  const pointer = new THREE.Vector2(((event.clientX - canvas.left) / canvas.width) * 2 - 1, 1 - ((event.clientY - canvas.top) / canvas.height) * 2);
  const ray = new THREE.Raycaster();
  ray.setFromCamera(pointer, view.camera);
  return ray;
}

/**
 * @param {import('../../scene/scene-view.js').SceneView} view A 3D view.
 * @param {PointerEvent} event A pointer event over its canvas.
 * @param {number} height The height of a horizontal plane, in metres.
 * @returns {Array<number>|null} Where the pointer meets the plane, `[x, y]`, or null
 *   when it looks past it.
 */
export function planePoint(view, event, height) {
  const point = pointerRay(view, event).ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -height), new THREE.Vector3());
  return point ? [point.x, point.y] : null;
}

/**
 * @param {Array<number>} first A pose.
 * @param {Array<number>} second Another pose.
 * @returns {boolean} Whether both agree to a tenth of a millimetre.
 */
function samePose(first, second) {
  return first.every((value, index) => Math.abs(value - second[index]) < 1e-4);
}

// %% arranger

export class FurnitureArranger {
  /** @type {import('../../scene/scene-view.js').SceneView} */
  #view;

  /** @type {import('./builder/builder-api.js').PlanBuilderApi} */
  #api;

  /** The environment bundle's name. @type {string} */
  #environment;

  /** @type {MovableBodies} */
  #movable;

  /** The environment's layout as kept now, or null. @type {Object|null} */
  #layout;

  /** The environment's URDF models shown now. @type {Array<THREE.Object3D>} */
  #models = [];

  /** The links a person may move. @type {Array<THREE.Object3D>} */
  #links = [];

  /** The frames of the scene's free objects. @type {Array<THREE.Object3D>} */
  #objects = [];

  /** Where each movable body stands as kept, by its name. @type {Map<string, Array<number>>} */
  #kept = new Map();

  /** Whether furniture is being moved. @type {boolean} */
  #active = false;

  /** The link under the pointer, or null. @type {THREE.Object3D|null} */
  #hovered = null;

  /** The link clicked or moved last, which a turn turns, or null. @type {THREE.Object3D|null} */
  #chosen = null;

  /** The box around the hovered or chosen link. @type {THREE.Box3Helper|null} */
  #highlight = null;

  /** The links the last check found colliding, with their boxes. @type {Map<THREE.Object3D, THREE.Box3Helper>} */
  #colliding = new Map();

  /**
   * The link pressed now, where it stood, the height it was gripped at, the offset from
   * the grip and where the pointer was pressed; null while none is pressed.
   * @type {{link: THREE.Object3D, start: Array<number>, height: number, offset: Array<number>, press: {x: number, y: number}, moved: boolean}|null}
   */
  #press = null;

  /** Whether a check or reset waits for its answer. @type {boolean} */
  #busy = false;

  /** Hides the bar's note of a kept layout, while one shows. @type {number|null} */
  #noteTimer = null;

  /** The canvas and document listeners, to remove them again. @type {Array<[Object, string, function(Event): void]>} */
  #listeners = [];

  /** The toggle among the scene page's actions. @type {HTMLButtonElement} */
  button;

  /** The bar over the 3D view while furniture is moved. @type {HTMLElement} */
  bar;

  /** What the bar says. @type {HTMLElement} */
  #message;

  /** The bar's buttons. @type {HTMLElement} */
  #buttons;

  /**
   * @param {Document} document The scene page's document.
   * @param {import('../../scene/scene-view.js').SceneView} view The scene page's 3D view.
   * @param {import('./builder/builder-api.js').PlanBuilderApi} api The plan builder's routes.
   * @param {string} environment The twin's environment bundle.
   * @param {MovableBodies} movable The bodies a person may move.
   * @param {Object|null} layout The environment's kept `EnvironmentLayout`, or null.
   */
  constructor(document, view, api, environment, movable, layout) {
    this.#view = view;
    this.#api = api;
    this.#environment = environment;
    this.#movable = movable;
    this.#layout = layout;
    this.button = document.createElement('button');
    this.button.type = 'button';
    this.button.className = 'secondary arrange-toggle';
    this.button.textContent = ArrangeText.BUTTON;
    this.button.setAttribute('aria-pressed', 'false');
    this.button.addEventListener('click', () => (this.#active ? this.finish() : this.setActive(true)));
    this.bar = document.createElement('div');
    this.bar.className = 'arrange-bar';
    this.bar.hidden = true;
    this.#message = document.createElement('p');
    this.#message.className = 'arrange-message';
    this.#message.setAttribute('role', 'status');
    this.#buttons = document.createElement('div');
    this.#buttons.className = 'arrange-buttons';
    this.#buttons.append(
      this.#barButton(document, ArrangeText.TURN_LEFT, () => this.turnChosen(TURN_STEP)),
      this.#barButton(document, ArrangeText.TURN_RIGHT, () => this.turnChosen(-TURN_STEP)),
      this.#barButton(document, ArrangeText.DISCARD, () => this.discardChanges()),
      this.#barButton(document, ArrangeText.RESET, () => this.resetLayout(globalThis.confirm ?? (() => true))),
      this.#barButton(document, ArrangeText.DONE, () => this.finish(), 'primary'),
    );
    this.bar.append(this.#message, this.#buttons);
    view.renderer.domElement.parentElement?.append(this.bar);
    const canvas = view.renderer.domElement;
    this.#listen(canvas, 'pointerdown', (event) => this.#pressed(event));
    this.#listen(canvas, 'pointermove', (event) => this.#pointerMoved(event));
    this.#listen(canvas, 'pointerup', (event) => this.#released(event));
    this.#listen(canvas, 'pointercancel', () => this.#cancelPress());
    this.#listen(canvas, 'pointerleave', () => this.#hover(null));
    this.#listen(document, 'keydown', (event) => this.#keyPressed(event));
  }

  /**
   * @returns {boolean} Whether furniture is being moved.
   */
  get active() {
    return this.#active;
  }

  /**
   * @returns {Object|null} The environment's layout as kept now.
   */
  get layout() {
    return this.#layout;
  }

  /**
   * @returns {string} What the bar says now.
   */
  get message() {
    return this.#message.textContent;
  }

  /**
   * @returns {Array<string>} The names of the bodies the last check found colliding.
   */
  collidingBodies() {
    return [...this.#colliding.keys()].map((link) => this.#nameOf(link));
  }

  /**
   * Take the environment's models and free objects of a newly shown scene: each moved
   * body stands where the layout keeps it, and moves not kept are gone.
   * @param {Array<THREE.Object3D>} models The scene's environment models.
   * @param {Array<THREE.Object3D>=} objects The frames of the scene's free objects.
   */
  showModels(models, objects = []) {
    this.#cancelPress();
    this.#hover(null);
    this.#chosen = null;
    this.#clearCollisions();
    this.#models = models;
    this.#objects = objects;
    applyLayout(models, this.#layout);
    this.#links = movableLinks(models, this.#movable);
    this.#kept = new Map(this.#links.map((link) => [this.#nameOf(link), linkPose(link)]));
    this.#view.requestRender();
  }

  /**
   * @returns {Array<string>} The names of the bodies a person may move in the shown scene.
   */
  movableBodies() {
    return this.#links.map((link) => this.#nameOf(link));
  }

  /**
   * @returns {Array<THREE.Object3D>} The links standing elsewhere than kept.
   */
  changedLinks() {
    return this.#links.filter((link) => !samePose(linkPose(link), this.#kept.get(this.#nameOf(link))));
  }

  /**
   * Turn moving furniture on, or off once nothing is left unkept.
   * @param {boolean} active Whether furniture is to be moved.
   */
  setActive(active) {
    clearTimeout(this.#noteTimer);
    this.#noteTimer = null;
    this.#active = active;
    this.#cancelPress();
    this.#hover(null);
    this.#chosen = null;
    this.#showHighlight();
    this.bar.hidden = !active;
    this.#buttons.hidden = false;
    this.button.setAttribute('aria-pressed', String(active));
    this.button.classList.toggle(ACTIVE_CLASS, active);
    if (active) this.#say(this.#links.length ? ArrangeText.HINT : ArrangeText.NONE);
  }

  /**
   * Turn the chosen body about the vertical through its middle, in the page only.
   * @param {number} angle How far, in radians, counter-clockwise.
   */
  turnChosen(angle) {
    const link = this.#chosen;
    if (!this.#active || this.#busy || !link) return;
    const centre = ownBounds(link).getCenter(new THREE.Vector3());
    placeLink(link, turnedPose(linkPose(link), [centre.x, centre.y], angle));
    this.#showHighlight();
  }

  /**
   * Check the whole new layout in the twin and keep it when no moved body runs into
   * anything new; the colliding bodies are marked otherwise, and moving goes on.
   * @returns {Promise<void>} Settles once the layout was kept or found colliding.
   */
  finish() {
    if (!this.#active || this.#busy) return Promise.resolve();
    this.#cancelPress();
    if (this.changedLinks().length === 0) {
      this.#clearCollisions();
      this.setActive(false);
      return Promise.resolve();
    }
    const bodies = this.#links
      .filter((link) => this.#isPlaced(link))
      .map((link) => ({ [BodyPoseKey.BODY]: this.#nameOf(link), [BodyPoseKey.POSE]: linkPose(link) }));
    this.#busy = true;
    this.#say(ArrangeText.CHECKING);
    // the page stays usable and says why, when the plan builder refuses the check
    return this.#api.saveEnvironmentLayout(this.#environment, bodies).then(
      (saving) => {
        this.#busy = false;
        const collisions = saving[LayoutSavingKey.COLLISIONS] ?? [];
        if (collisions.length) this.#markCollisions(collisions);
        else this.#keep(saving[LayoutSavingKey.LAYOUT]);
      },
      (error) => {
        this.#busy = false;
        console.warn('The new layout could not be checked:', error);
        this.#say(error.message);
      },
    );
  }

  /**
   * Put every body back where it stands as kept.
   */
  discardChanges() {
    if (this.#busy) return;
    this.#cancelPress();
    for (const link of this.#links) placeLink(link, this.#kept.get(this.#nameOf(link)));
    this.#clearCollisions();
    this.#showHighlight();
    this.#say(ArrangeText.DISCARDED);
  }

  /**
   * Put every body back where the site places it, once the person agrees; moves not
   * kept go with it.
   * @param {function(string): boolean} confirm Asks the person.
   * @returns {Promise<void>} Settles once the layout was reset or the reset refused.
   */
  resetLayout(confirm) {
    if (this.#busy || !confirm(ArrangeText.RESET_CONFIRM)) return Promise.resolve();
    this.#busy = true;
    const kept = this.#layout;
    // the page stays usable and says why, when the plan builder refuses the reset
    return this.#api.resetEnvironmentLayout(this.#environment).then(
      (layout) => {
        this.#busy = false;
        this.discardChanges();
        for (const placed of kept?.[EnvironmentLayoutKey.BODIES] ?? []) this.#carryObjects(placed, placed[PlacedBodyKey.POSE], placed[PlacedBodyKey.ORIGINAL]);
        applyLayout(this.#models, kept, PlacedBodyKey.ORIGINAL);
        this.#layout = layout;
        this.#kept = new Map(this.#links.map((link) => [this.#nameOf(link), linkPose(link)]));
        this.#showHighlight();
        this.#say(ArrangeText.RESET_DONE);
      },
      (error) => {
        this.#busy = false;
        console.warn('The layout could not be reset:', error);
        this.#say(error.message);
      },
    );
  }

  /**
   * Remove the listeners, the bar and the highlights.
   */
  dispose() {
    for (const [target, type, listener] of this.#listeners) target.removeEventListener(type, listener);
    this.#listeners = [];
    clearTimeout(this.#noteTimer);
    this.#highlight?.removeFromParent();
    this.#clearCollisions();
    this.bar.remove();
  }

  // %% keeping a layout

  /**
   * @param {THREE.Object3D} link A movable link.
   * @returns {boolean} Whether it stands elsewhere than the bundle places it: moved now,
   *   or kept moved.
   */
  #isPlaced(link) {
    const name = this.#nameOf(link);
    const kept = (this.#layout?.[EnvironmentLayoutKey.BODIES] ?? []).some((placed) => bareName(placed[PlacedBodyKey.BODY]) === name);
    return kept || !samePose(linkPose(link), this.#kept.get(name));
  }

  /**
   * Take a kept layout: the objects standing on a moved body move along, and moving ends.
   * @param {Object} layout The `EnvironmentLayout` kept now.
   */
  #keep(layout) {
    for (const placed of layout[EnvironmentLayoutKey.BODIES] ?? []) {
      const name = bareName(placed[PlacedBodyKey.BODY]);
      const before = this.#kept.get(name);
      if (before && !samePose(before, placed[PlacedBodyKey.POSE])) this.#carryObjects(placed, before, placed[PlacedBodyKey.POSE]);
    }
    for (const placed of this.#layout?.[EnvironmentLayoutKey.BODIES] ?? []) {
      const name = bareName(placed[PlacedBodyKey.BODY]);
      const stays = (layout[EnvironmentLayoutKey.BODIES] ?? []).some((entry) => bareName(entry[PlacedBodyKey.BODY]) === name);
      if (!stays) this.#carryObjects(placed, placed[PlacedBodyKey.POSE], placed[PlacedBodyKey.ORIGINAL]);
    }
    this.#layout = layout;
    this.#kept = new Map(this.#links.map((link) => [this.#nameOf(link), linkPose(link)]));
    this.#clearCollisions();
    this.setActive(false);
    this.bar.hidden = false;
    this.#buttons.hidden = true;
    this.#say(ArrangeText.SAVED);
    this.#noteTimer = setTimeout(() => {
      if (!this.#active) this.bar.hidden = true;
    }, SAVED_NOTE_DURATION);
  }

  /**
   * Move the scene's objects standing on a body along with it.
   * @param {Object} placed The body's `PlacedBody`: where the bundle places it and its top there.
   * @param {Array<number>} from Where the body stood.
   * @param {Array<number>} to Where it stands now.
   */
  #carryObjects(placed, from, to) {
    const support = placed[PlacedBodyKey.SUPPORT];
    if (!support) return;
    const area = support[SupportKey.AREA];
    const top = support[SupportKey.TOP];
    const backToBundle = matrixOf(placed[PlacedBodyKey.ORIGINAL]).multiply(matrixOf(from).invert());
    const motion = matrixOf(to).multiply(matrixOf(from).invert());
    for (const holder of this.#objects) {
      holder.updateWorldMatrix(true, false);
      const where = new THREE.Vector3().setFromMatrixPosition(holder.matrixWorld).applyMatrix4(backToBundle);
      const stands = where.x >= area[RectangleKey.MIN_X] && where.x <= area[RectangleKey.MAX_X] && where.y >= area[RectangleKey.MIN_Y] && where.y <= area[RectangleKey.MAX_Y] && where.z >= top - Standing.BELOW && where.z <= top + Standing.ABOVE;
      if (!stands) continue;
      const moved = motion.clone().multiply(holder.matrixWorld);
      applyPose(holder, poseOf(holder.parent ? holder.parent.matrixWorld.clone().invert().multiply(moved) : moved));
      holder.updateMatrixWorld(true);
    }
    this.#view.requestRender();
  }

  /**
   * Mark the colliding bodies and say what each runs into.
   * @param {Array<Object>} collisions The `BodyCollision`s.
   */
  #markCollisions(collisions) {
    this.#clearCollisions();
    const described = [];
    for (const collision of collisions) {
      const name = bareName(collision[BodyCollisionKey.BODY]);
      const link = this.#links.find((candidate) => this.#nameOf(candidate) === name);
      described.push({ label: bodyLabel(name), obstacles: collision[BodyCollisionKey.OBSTACLES] });
      if (!link) continue;
      const box = new THREE.Box3Helper(ownBounds(link), BoxColor.COLLISION);
      this.#colliding.set(link, box);
      this.#view.scene.add(box);
    }
    this.#view.requestRender();
    this.#say(ArrangeText.collisions(described));
  }

  /**
   * Remove the marks of colliding bodies.
   */
  #clearCollisions() {
    for (const box of this.#colliding.values()) box.removeFromParent();
    this.#colliding.clear();
  }

  // %% pointer

  /**
   * @param {PointerEvent} event A press on the canvas.
   */
  #pressed(event) {
    if (!this.#active || this.#busy || event.button !== PRIMARY_BUTTON) return;
    const hit = this.#hitAt(event);
    if (!hit) return;
    const { link, point } = hit;
    const start = linkPose(link);
    this.#press = { link, start, height: point.z, offset: [start[0] - point.x, start[1] - point.y], press: { x: event.clientX, y: event.clientY }, moved: false };
    this.#view.controls.enabled = false;
    this.#setCursor(Cursor.GRABBING);
  }

  /**
   * @param {PointerEvent} event A move over the canvas.
   */
  #pointerMoved(event) {
    if (!this.#active) return;
    const press = this.#press;
    if (!press) {
      this.#hover(this.#busy ? null : (this.#hitAt(event)?.link ?? null));
      return;
    }
    press.moved ||= Math.hypot(event.clientX - press.press.x, event.clientY - press.press.y) > CLICK_DISTANCE;
    if (!press.moved) return;
    const point = planePoint(this.#view, event, press.height);
    if (!point) return;
    placeLink(press.link, [point[0] + press.offset[0], point[1] + press.offset[1], ...press.start.slice(2)]);
    this.#showHighlight();
  }

  /**
   * @param {PointerEvent} event The release.
   */
  #released(event) {
    const press = this.#press;
    if (!press) return;
    this.#press = null;
    this.#view.controls.enabled = true;
    this.#setCursor(this.#hovered ? Cursor.GRAB : Cursor.NONE);
    this.#chosen = press.link;
    this.#showHighlight();
    if (!press.moved) this.#say(ArrangeText.selected(bodyLabel(this.#nameOf(press.link))));
  }

  /**
   * End a press, the pressed body back where it stood when it was dragged.
   */
  #cancelPress() {
    const press = this.#press;
    this.#press = null;
    if (!press) return;
    this.#view.controls.enabled = true;
    if (press.moved) placeLink(press.link, press.start);
    this.#setCursor(Cursor.NONE);
  }

  /**
   * @param {KeyboardEvent} event A key pressed on the page.
   */
  #keyPressed(event) {
    if (!this.#active || event.target?.closest?.('input, textarea, select')) return;
    const key = event.key?.toLowerCase();
    if (key === TurnKey.LEFT) this.turnChosen(TURN_STEP);
    else if (key === TurnKey.RIGHT) this.turnChosen(-TURN_STEP);
  }

  // %% looking

  /**
   * @param {PointerEvent} event A pointer event over the canvas.
   * @returns {{link: THREE.Object3D, point: THREE.Vector3}|null} The nearest movable
   *   link under the pointer and where the pointer meets it, or null.
   */
  #hitAt(event) {
    const ray = pointerRay(this.#view, event);
    const candidates = this.#links.filter((link) => ray.ray.intersectsBox(ownBounds(link)));
    let nearest = null;
    for (const link of candidates) {
      const hit = ray.intersectObject(link, true).find((candidate) => candidate.object.isMesh && candidate.object.visible && this.#ownerOf(candidate.object) === link);
      if (hit && (!nearest || hit.distance < nearest.distance)) nearest = { link, point: hit.point, distance: hit.distance };
    }
    return nearest ? { link: nearest.link, point: nearest.point } : null;
  }

  /**
   * @param {THREE.Object3D} object A mesh.
   * @returns {THREE.Object3D|null} The link it belongs to.
   */
  #ownerOf(object) {
    for (let current = object; current; current = current.parent) if (current.isURDFLink) return current;
    return null;
  }

  /**
   * @param {THREE.Object3D|null} link The link under the pointer, or null.
   */
  #hover(link) {
    if (link === this.#hovered) return;
    this.#hovered = link;
    if (!this.#press) this.#setCursor(link ? Cursor.GRAB : Cursor.NONE);
    this.#showHighlight();
  }

  /**
   * Draw the box around the link pressed, hovered or chosen, and keep the boxes of the
   * colliding links around them.
   */
  #showHighlight() {
    this.#highlight?.removeFromParent();
    this.#highlight = null;
    const link = this.#active ? (this.#press?.link ?? this.#hovered ?? this.#chosen) : null;
    if (link) {
      this.#highlight = new THREE.Box3Helper(ownBounds(link), BoxColor.HOVER);
      this.#view.scene.add(this.#highlight);
    }
    for (const [colliding, box] of this.#colliding) box.box.copy(ownBounds(colliding));
    this.#view.requestRender();
  }

  // %% elements

  /**
   * @param {THREE.Object3D} link A link.
   * @returns {string} Its name without a prefix.
   */
  #nameOf(link) {
    return bareName(link.urdfName ?? link.name);
  }

  /**
   * @param {string} cursor The pointer's look over the canvas.
   */
  #setCursor(cursor) {
    this.#view.renderer.domElement.style.cursor = cursor;
  }

  /**
   * @param {string} text What the bar says.
   */
  #say(text) {
    this.#message.textContent = text;
  }

  /**
   * @param {Document} document The page's document.
   * @param {string} text The button's text.
   * @param {function(): void} action What a click does.
   * @param {string=} kind The button's look.
   * @returns {HTMLButtonElement} A button of the bar.
   */
  #barButton(document, text, action, kind = 'secondary') {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = kind;
    button.textContent = text;
    button.addEventListener('click', action);
    return button;
  }

  /**
   * @param {Object} target The canvas or the document.
   * @param {string} type An event type.
   * @param {function(Event): void} listener Its listener.
   */
  #listen(target, type, listener) {
    target.addEventListener(type, listener);
    this.#listeners.push([target, type, listener]);
  }
}

/**
 * @param {Object|null} profile The catalog's robot profile, or null.
 * @returns {MovableBodies} The bodies of its environment a person may move.
 */
export function movableBodiesOf(profile) {
  return new MovableBodies(profile?.[RobotProfileKey.MOVABLE_BODIES] ?? []);
}
