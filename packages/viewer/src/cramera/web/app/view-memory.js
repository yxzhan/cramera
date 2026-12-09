/**
 * What a browser tab remembers of the scene page: the scene it showed, the camera and
 * the selection, so the scene page opened again after another page of the viewer, such
 * as the plan builder, continues where it was. Its files then come from the browser's
 * cache, which the viewer lets keep them.
 */

import { PageStorageKey } from '../protocol.js';

/**
 * @param {*} value A remembered value.
 * @returns {boolean} Whether it is a point: three finite numbers.
 */
function isPoint(value) {
  return Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
}

/**
 * The scene page's view as a tab remembers it.
 */
export class RememberedView {
  /**
   * @param {string} scene The shown bundle's name.
   * @param {Array<number>} position Where the camera stood.
   * @param {Array<number>} target Where the camera looked.
   * @param {Object|null} selection The selected link or object, as `selectionOf`
   *   describes it, or null.
   */
  constructor(scene, position, target, selection) {
    /**
     * The shown bundle's name.
     * @type {string}
     */
    this.scene = scene;
    /**
     * Where the camera stood.
     * @type {Array<number>}
     */
    this.position = position;
    /**
     * Where the camera looked.
     * @type {Array<number>}
     */
    this.target = target;
    /**
     * The selected link or object, or null.
     * @type {Object|null}
     */
    this.selection = selection;
  }

  /**
   * @param {*} data A view as it was remembered.
   * @returns {RememberedView|null} The view, or null when the data is none.
   */
  static of(data) {
    if (typeof data?.scene !== 'string' || !isPoint(data.position) || !isPoint(data.target)) return null;
    const selection = data.selection && typeof data.selection === 'object' ? data.selection : null;
    return new RememberedView(data.scene, data.position, data.target, selection);
  }
}

/**
 * The scene page's view, remembered in a tab's session storage.
 */
export class ViewMemory {
  /**
   * The tab's session storage, or null where the page has none.
   * @type {Storage|null}
   */
  #storage;

  /**
   * @param {Storage|null} storage The tab's session storage, or null.
   */
  constructor(storage) {
    this.#storage = storage;
  }

  /**
   * @param {Window} window The page's window.
   * @returns {ViewMemory} The memory of the window's tab; one that remembers nothing
   *   where the browser refuses session storage.
   */
  static of(window) {
    try {
      return new ViewMemory(window.sessionStorage);
    } catch {
      return new ViewMemory(null);
    }
  }

  /**
   * @returns {RememberedView|null} The view the tab remembers, or null.
   */
  recall() {
    try {
      return RememberedView.of(JSON.parse(this.#storage?.getItem(PageStorageKey.VIEW) ?? 'null'));
    } catch {
      return null;
    }
  }

  /**
   * Forget the remembered view, as when the page starts following a live run.
   */
  forget() {
    try {
      this.#storage?.removeItem(PageStorageKey.VIEW);
    } catch {
      // Storage refused: nothing was remembered.
    }
  }

  /**
   * @param {RememberedView} view The view to remember.
   */
  keep(view) {
    try {
      this.#storage?.setItem(PageStorageKey.VIEW, JSON.stringify(view));
    } catch {
      // Storage refused (blocked site data, full): the scene page starts afresh.
    }
  }
}
