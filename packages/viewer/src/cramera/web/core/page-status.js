/**
 * How far the page is: written to the root element's data attributes for tools such
 * as the screenshot command, and shown in the status line for people, with the waiting
 * sign while the page loads.
 */

import { PageState, PageStateAttribute } from '../protocol.js';
import { Progress, showBusy } from './busy.js';

// %% status

export class PageStatus {
  /**
   * The root element whose data attributes carry the state.
   * @type {HTMLElement}
   */
  #root;

  /**
   * The element showing the status line.
   * @type {HTMLElement}
   */
  #line;

  /**
   * @param {HTMLElement} root The page's root element.
   * @param {HTMLElement} line The element showing the status line.
   */
  constructor(root, line) {
    this.#root = root;
    this.#line = line;
  }

  /**
   * @param {string} text What the page is loading.
   * @param {import('./busy.js').Progress|null=} progress How much has arrived, where known.
   */
  loading(text, progress = null) {
    this.#show(PageState.LOADING, text);
    showBusy(this.#line, true, progress);
  }

  /**
   * Say how many of a scene's files have arrived, with the bar once their number is known.
   * @param {string} name What loads, such as a bundle's name.
   * @param {number=} done How many of its files arrived.
   * @param {number=} total How many files it has; 0 while that is not known.
   */
  loadingFiles(name, done = 0, total = 0) {
    const progress = new Progress(done, total);
    this.loading(progress.known ? `Loading ${name}: ${done} of ${total} files` : `Loading ${name}…`, progress);
  }

  /**
   * @param {string} text What the page shows.
   */
  ready(text) {
    this.#show(PageState.READY, text);
    showBusy(this.#line, false);
  }

  /**
   * @param {string} text Why the page cannot show its scene.
   */
  failed(text) {
    this.#show(PageState.FAILED, text);
    showBusy(this.#line, false);
  }

  /**
   * @returns {string|undefined} The current `PageState` value.
   */
  get state() {
    return this.#root.dataset[PageStateAttribute.STATE];
  }

  /**
   * @param {string} state A `PageState` value.
   * @param {string} text The status line.
   */
  #show(state, text) {
    this.#root.dataset[PageStateAttribute.STATE] = state;
    this.#root.dataset[PageStateAttribute.STATUS] = text;
    this.#line.textContent = text;
    this.#line.dataset.state = state;
  }
}
