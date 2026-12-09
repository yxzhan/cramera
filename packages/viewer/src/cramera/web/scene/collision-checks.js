/**
 * The collision checks of a run, drawn the way CRAM's
 * `CollisionVisualizationMarkerPublisher` draws them in RViz: a line between the closest
 * points of every checked body pair, red where the pair violates its collision rule,
 * yellow inside the rule's buffer zone and green where it is clear, and a label with
 * both bodies' names and their distance on every pair that is not clear. They are drawn
 * over the scene, so that a pair whose bodies penetrate shows although its line lies
 * inside them. Live the newest checks are drawn; in a replay those of the frame shown.
 */

import * as THREE from 'three';

import {
  CollisionCheckKey,
  CollisionChecksKey,
  CollisionPairKey,
  CollisionProximity,
  MarkerKey,
  MarkerKind,
  RecordedCollisionChecksKey,
} from '../protocol.js';
import { MarkerBuilder, disposeDrawing } from './debug-markers.js';

/**
 * How collision checks are drawn, as CRAM's publisher draws them by default.
 */
export const CollisionDrawing = Object.freeze({
  /**
   * The width of a line, in metres.
   */
  LINE_WIDTH: 0.005,
  /**
   * The height of one line of a label, in metres.
   */
  LABEL_HEIGHT: 0.03,
  /**
   * The render order that draws the checks after the scene.
   */
  RENDER_ORDER: 10,
  /**
   * Decimal places of a labelled distance.
   */
  DISTANCE_DIGITS: 3,
});

/**
 * The colour of each proximity.
 */
export const PROXIMITY_COLORS = Object.freeze({
  [CollisionProximity.VIOLATED]: '#ff0000',
  [CollisionProximity.BUFFER_ZONE]: '#ffff00',
  [CollisionProximity.CLEAR]: '#00ff00',
});

/**
 * The pose of a drawing given in world coordinates.
 */
const WORLD_POSE = Object.freeze([0, 0, 0, 0, 0, 0, 1]);

/**
 * The frame of a recording before collisions were first checked.
 */
const NO_CHECKS = -1;

// %% one result

/**
 * @param {Object} pair A checked pair.
 * @param {Object} check A check of it.
 * @returns {string} Both bodies' names and their distance, one per line.
 */
export function collisionLabel(pair, check) {
  const [first, second] = pair[CollisionPairKey.NAMES] ?? [];
  return `${first}\n${second}\n${check[CollisionCheckKey.DISTANCE].toFixed(CollisionDrawing.DISTANCE_DIGITS)}`;
}

/**
 * Draw a drawing over the scene: neither hidden by nor hiding what is in front of it.
 * @param {THREE.Object3D} drawing A drawing of the checks.
 * @returns {THREE.Object3D} The drawing.
 */
function overScene(drawing) {
  drawing.traverse((part) => {
    part.renderOrder = CollisionDrawing.RENDER_ORDER;
    if (!part.material) return;
    part.material.depthTest = false;
    part.material.depthWrite = false;
  });
  return drawing;
}

/**
 * @param {Array<Object>} checks Checks.
 * @returns {Object} A line list joining each check's closest points in its colour, as a
 *   debug marker.
 */
function lineList(checks) {
  const color = (check) => PROXIMITY_COLORS[check[CollisionCheckKey.PROXIMITY]] ?? PROXIMITY_COLORS[CollisionProximity.CLEAR];
  return {
    [MarkerKey.KIND]: MarkerKind.LINE_LIST,
    [MarkerKey.POSE]: WORLD_POSE,
    [MarkerKey.SCALE]: [CollisionDrawing.LINE_WIDTH, 0, 0],
    [MarkerKey.COLOR]: PROXIMITY_COLORS[CollisionProximity.CLEAR],
    [MarkerKey.OPACITY]: 1,
    [MarkerKey.POINTS]: checks.flatMap((check) => check[CollisionCheckKey.POINTS]),
    [MarkerKey.COLORS]: checks.flatMap((check) => [color(check), color(check)]),
  };
}

/**
 * @param {Object} pair A checked pair.
 * @param {Object} check A check of it.
 * @returns {Object} The check's label halfway between its closest points, as a debug
 *   marker.
 */
function label(pair, check) {
  const [first, second] = check[CollisionCheckKey.POINTS];
  const text = collisionLabel(pair, check);
  return {
    [MarkerKey.KIND]: MarkerKind.TEXT,
    [MarkerKey.POSE]: [(first[0] + second[0]) / 2, (first[1] + second[1]) / 2, (first[2] + second[2]) / 2, 0, 0, 0, 1],
    [MarkerKey.SCALE]: [0, 0, CollisionDrawing.LABEL_HEIGHT * text.split('\n').length],
    [MarkerKey.COLOR]: PROXIMITY_COLORS[check[CollisionCheckKey.PROXIMITY]],
    [MarkerKey.OPACITY]: 1,
    [MarkerKey.TEXT]: text,
  };
}

// %% recording

/**
 * The collision checks a recording went through, `collision_checks.json`.
 */
export class RecordedCollisionChecks {
  /**
   * @param {Object} document The content of `collision_checks.json`.
   */
  constructor(document) {
    /**
     * Every pair checked during the run.
     * @type {Array<Object>}
     */
    this.pairs = document[RecordedCollisionChecksKey.PAIRS] ?? [];
    /**
     * The distinct results.
     * @type {Array<Array<Object>>}
     */
    this.sets = document[RecordedCollisionChecksKey.SETS] ?? [];
    /**
     * The result shown at each frame.
     * @type {Array<number>}
     */
    this.frames = document[RecordedCollisionChecksKey.FRAMES] ?? [];
  }

  /**
   * @param {number} frame A trajectory frame.
   * @returns {number} The position of the result the frame shows, or -1 for none.
   */
  setAt(frame) {
    return this.frames[frame] ?? NO_CHECKS;
  }
}

// %% layer

export class CollisionChecks {
  /**
   * Every drawing of the checks.
   * @type {THREE.Group}
   */
  group = new THREE.Group();

  /**
   * The lines of the pairs that are not clear.
   * @type {THREE.Group}
   */
  #close = new THREE.Group();

  /**
   * The lines of the clear pairs.
   * @type {THREE.Group}
   */
  #clear = new THREE.Group();

  /**
   * The labels of the pairs that are not clear.
   * @type {THREE.Group}
   */
  #labels = new THREE.Group();

  /**
   * The recording's checks, or null live and for a recording without.
   * @type {RecordedCollisionChecks|null}
   */
  #recorded = null;

  /**
   * The position of the recorded result drawn, or -1.
   * @type {number}
   */
  #shownSet = NO_CHECKS;

  /**
   * How many checks are drawn.
   * @type {number}
   */
  #count = 0;

  /**
   * Builds the lines and labels.
   * @type {MarkerBuilder}
   */
  #builder;

  /**
   * The 3D view.
   * @type {import('./scene-view.js').SceneView}
   */
  #view;

  /**
   * @param {import('./scene-view.js').SceneView} view The 3D view, beside whose content
   *   the checks are drawn, so they are neither picked nor framed.
   * @param {Document|null} document The page, which draws the labels.
   */
  constructor(view, document = null) {
    this.#view = view;
    this.#builder = new MarkerBuilder(document);
    this.group.name = 'collision checks';
    this.#close.name = 'not clear';
    this.#clear.name = 'clear';
    this.#labels.name = 'labels';
    this.group.add(this.#close, this.#clear, this.#labels);
    view.scene.add(this.group);
  }

  /**
   * @returns {boolean} Whether the checks are drawn.
   */
  get shown() {
    return this.group.visible;
  }

  /**
   * @param {boolean} shown Whether to draw the checks.
   */
  setShown(shown) {
    this.group.visible = shown;
    this.#view.requestRender();
  }

  /**
   * @returns {boolean} Whether the pairs that are not clear are labelled.
   */
  get labelsShown() {
    return this.#labels.visible;
  }

  /**
   * @param {boolean} shown Whether to label the pairs that are not clear.
   */
  setLabelsShown(shown) {
    this.#labels.visible = shown;
    this.#view.requestRender();
  }

  /**
   * @returns {boolean} Whether the clear pairs are drawn.
   */
  get clearShown() {
    return this.#clear.visible;
  }

  /**
   * @param {boolean} shown Whether to draw the clear pairs.
   */
  setClearShown(shown) {
    this.#clear.visible = shown;
    this.#view.requestRender();
  }

  /**
   * @returns {number} How many checks are drawn.
   */
  get count() {
    return this.#count;
  }

  /**
   * Draw a live publisher's newest checks.
   * @param {Object} checks The checks.
   */
  show(checks) {
    this.#recorded = null;
    this.#draw(checks[CollisionChecksKey.PAIRS] ?? [], checks[CollisionChecksKey.CHECKS] ?? []);
  }

  /**
   * Take a recording's checks, drawn by `showFrame`, or none.
   * @param {Object|null} document The recording's `collision_checks.json`, or null.
   */
  showRecorded(document) {
    this.#recorded = document ? new RecordedCollisionChecks(document) : null;
    this.#shownSet = NO_CHECKS;
    this.#draw([], []);
  }

  /**
   * Draw the checks a frame of the recording shows; nothing changes while the frame
   * shows the same result.
   * @param {number} frame The frame.
   */
  showFrame(frame) {
    if (!this.#recorded) return;
    const position = this.#recorded.setAt(frame);
    if (position === this.#shownSet) return;
    this.#shownSet = position;
    this.#draw(this.#recorded.pairs, this.#recorded.sets[position] ?? []);
  }

  /**
   * Remove every check, as when the publisher is left.
   */
  clear() {
    this.showRecorded(null);
  }

  /**
   * @param {Array<Object>} pairs The checked pairs.
   * @param {Array<Object>} checks The checks, their pairs positions in `pairs`.
   */
  #draw(pairs, checks) {
    for (const group of [this.#close, this.#clear, this.#labels]) {
      for (const drawing of [...group.children]) {
        drawing.removeFromParent();
        disposeDrawing(drawing);
      }
    }
    const isClear = (check) => check[CollisionCheckKey.PROXIMITY] === CollisionProximity.CLEAR;
    const close = checks.filter((check) => !isClear(check));
    const clear = checks.filter(isClear);
    if (close.length) this.#close.add(overScene(this.#builder.build(lineList(close))));
    if (clear.length) this.#clear.add(overScene(this.#builder.build(lineList(clear))));
    for (const check of close) {
      const pair = pairs[check[CollisionCheckKey.PAIR]];
      if (pair) this.#labels.add(overScene(this.#builder.build(label(pair, check))));
    }
    this.#count = checks.length;
    this.#view.requestRender();
  }
}
