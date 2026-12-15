/**
 * A yellow marker at the point the camera orbits around, drawn while a person moves the
 * camera, as RViz does, so that it is clear where the camera is focused.
 */

import * as THREE from 'three';

/**
 * How the marker looks and how long it stays.
 */
export const FocusMarkerDrawing = Object.freeze({
  /**
   * The marker's colour, RViz's yellow.
   */
  COLOR: 0xffd400,
  /**
   * The marker's size, as the share of the camera's distance to its focus, so that it
   * keeps its size on the screen.
   */
  SIZE_SHARE: 0.02,
  /**
   * How long the marker stays after the camera stopped, in milliseconds.
   */
  LINGER_MILLISECONDS: 700,
  /**
   * How many sides the marker's ball has.
   */
  SEGMENTS: 16,
  /**
   * Draw the marker after the scene, so that it shows through what covers its point.
   */
  RENDER_ORDER: 1000,
});

// %% marker

export class CameraFocusMarker {
  /**
   * The ball standing at the camera's focus.
   * @type {THREE.Mesh}
   */
  #ball;

  /**
   * Hides the marker once the camera has rested, or null while none is pending.
   * @type {ReturnType<typeof setTimeout>|null}
   */
  #hiding = null;

  /**
   * The 3D view.
   * @type {{scene: THREE.Scene, camera: THREE.Camera, controls: THREE.EventDispatcher & {target: THREE.Vector3}, requestRender: function(): void}}
   */
  #view;

  /**
   * @param {{scene: THREE.Scene, camera: THREE.Camera, controls: THREE.EventDispatcher & {target: THREE.Vector3}, requestRender: function(): void}} view
   *   The 3D view. The marker sits in its scene, outside the content, so that it is
   *   neither picked nor counted in the content's bounds.
   */
  constructor(view) {
    this.#view = view;
    this.#ball = new THREE.Mesh(
      new THREE.SphereGeometry(1, FocusMarkerDrawing.SEGMENTS, FocusMarkerDrawing.SEGMENTS),
      new THREE.MeshBasicMaterial({ color: FocusMarkerDrawing.COLOR, depthTest: false, transparent: true, toneMapped: false }),
    );
    this.#ball.renderOrder = FocusMarkerDrawing.RENDER_ORDER;
    this.#ball.visible = false;
    view.scene.add(this.#ball);
    view.controls.addEventListener('start', () => this.#show());
    view.controls.addEventListener('change', () => this.#follow());
    view.controls.addEventListener('end', () => this.#hideSoon());
  }

  /**
   * @returns {boolean} Whether the marker is drawn.
   */
  get shown() {
    return this.#ball.visible;
  }

  /**
   * Show the marker at the camera's focus while a person moves the camera.
   */
  #show() {
    this.#cancelHiding();
    this.#ball.visible = true;
    this.#follow();
  }

  /**
   * Keep the marker at the camera's focus, at the same size on the screen.
   */
  #follow() {
    if (!this.#ball.visible) return;
    const target = this.#view.controls.target;
    this.#ball.position.copy(target);
    this.#ball.scale.setScalar(this.#view.camera.position.distanceTo(target) * FocusMarkerDrawing.SIZE_SHARE);
    this.#view.requestRender();
  }

  /**
   * Hide the marker a moment after the camera came to rest, which includes the
   * controls' damping.
   */
  #hideSoon() {
    this.#cancelHiding();
    this.#hiding = setTimeout(() => {
      this.#hiding = null;
      this.#ball.visible = false;
      this.#view.requestRender();
    }, FocusMarkerDrawing.LINGER_MILLISECONDS);
  }

  /**
   * Keep a pending hide from running.
   */
  #cancelHiding() {
    if (this.#hiding !== null) clearTimeout(this.#hiding);
    this.#hiding = null;
  }
}
