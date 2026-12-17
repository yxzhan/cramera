/**
 * Renders an object model's picture for the object picker: the model alone, lit and
 * seen from the front, left and above, on a transparent background that suits the dark
 * and the light theme.
 */

import * as THREE from 'three';
import { ObjectPaint, loadObjectModel } from './plan-scene.js';

/**
 * How the picture is taken.
 */
const Snapshot = Object.freeze({
  SIZE: 256,
  FIELD_OF_VIEW: 30,
  VIEW_DIRECTION: Object.freeze([1, -1.1, 0.85]),
  MARGIN: 1.08,
  SKY: 0xffffff,
  GROUND: 0x55606e,
  HEMISPHERE_INTENSITY: 2.4,
  SUN_INTENSITY: 2.2,
  SUN_DIRECTION: Object.freeze([0.6, -0.8, 1.4]),
});

/**
 * A model whose loaded meshes have no extent.
 */
export class EmptyModel extends Error {
  /**
   * @param {string} model The model's identifier.
   */
  constructor(model) {
    super(`The model ${model} has no visible geometry.`);
  }
}

export class ObjectSnapshot {
  /**
   * The renderer, made at the first picture and kept, so the page holds one more
   * drawing context at most.
   * @type {THREE.WebGLRenderer|null}
   */
  #renderer = null;

  /**
   * @param {string} url The URL of the model's mesh or URDF.
   * @param {string} model The model's identifier.
   * @returns {Promise<string>} The picture, a PNG data URL.
   * @throws {EmptyModel} For a model without extent.
   */
  async take(url, model) {
    const loaded = await loadObjectModel(url, model);
    const copy = loaded.clone();
    new ObjectPaint(model, null, false).paint(copy);
    const scene = new THREE.Scene();
    scene.add(copy, new THREE.HemisphereLight(Snapshot.SKY, Snapshot.GROUND, Snapshot.HEMISPHERE_INTENSITY));
    const sun = new THREE.DirectionalLight(Snapshot.SKY, Snapshot.SUN_INTENSITY);
    sun.position.set(...Snapshot.SUN_DIRECTION);
    scene.add(sun);
    const box = new THREE.Box3().setFromObject(copy);
    if (box.isEmpty()) throw new EmptyModel(model);
    const center = box.getCenter(new THREE.Vector3());
    const radius = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 1e-3);
    const camera = new THREE.PerspectiveCamera(Snapshot.FIELD_OF_VIEW, 1, radius / 100, radius * 100);
    camera.up.set(0, 0, 1);
    const distance = (radius * Snapshot.MARGIN) / Math.sin(THREE.MathUtils.degToRad(Snapshot.FIELD_OF_VIEW / 2));
    camera.position.copy(center).addScaledVector(new THREE.Vector3(...Snapshot.VIEW_DIRECTION).normalize(), distance);
    camera.lookAt(center);
    const renderer = this.#renderer ?? this.#createRenderer();
    renderer.render(scene, camera);
    const picture = renderer.domElement.toDataURL('image/png');
    loaded.traverse((child) => child.geometry?.dispose());
    return picture;
  }

  /**
   * @returns {THREE.WebGLRenderer} The renderer, drawing on a transparent background.
   */
  #createRenderer() {
    this.#renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.#renderer.setPixelRatio(1);
    this.#renderer.setSize(Snapshot.SIZE, Snapshot.SIZE, false);
    this.#renderer.setClearColor(0x000000, 0);
    this.#renderer.outputColorSpace = THREE.SRGBColorSpace;
    return this.#renderer;
  }
}
