/**
 * The one sign that a part of a page waits for data: a turning ring before the waiting
 * element's text and, where it is known how much has arrived, a bar along the element's
 * lower edge. `styles/viewer.css` draws both, in either theme, from the class and the
 * style property set here, so the scene page and every plugin's page show waiting alike.
 */

/**
 * The class of an element that waits.
 */
export const BUSY_CLASS = 'busy';

/**
 * The class of a waiting element that knows how much has arrived.
 */
export const PROGRESS_CLASS = 'busy-progress';

/**
 * The style property holding the share that has arrived, from 0 to 1.
 */
export const PROGRESS_PROPERTY = '--progress';

// %% progress

/**
 * How much of a known amount of work is done, such as the files of a scene.
 */
export class Progress {
  /**
   * @param {number} done How many parts are done.
   * @param {number} total How many parts there are.
   */
  constructor(done, total) {
    /**
     * How many parts are done.
     * @type {number}
     */
    this.done = done;
    /**
     * How many parts there are.
     * @type {number}
     */
    this.total = total;
  }

  /**
   * @returns {boolean} Whether the total is known.
   */
  get known() {
    return this.total > 0;
  }

  /**
   * @returns {number} The share done, from 0 to 1; 0 while the total is unknown.
   */
  get fraction() {
    return this.known ? Math.min(Math.max(this.done / this.total, 0), 1) : 0;
  }
}

// %% sign

/**
 * Show or end the waiting sign on an element.
 * @param {HTMLElement} element The element that waits, such as a status line.
 * @param {boolean} busy Whether it waits.
 * @param {Progress|null=} progress How much has arrived, where known.
 */
export function showBusy(element, busy, progress = null) {
  const measured = busy && Boolean(progress?.known);
  element.classList.toggle(BUSY_CLASS, busy);
  element.classList.toggle(PROGRESS_CLASS, measured);
  element.setAttribute('aria-busy', String(busy));
  if (measured) element.style.setProperty(PROGRESS_PROPERTY, progress.fraction.toFixed(3));
  else element.style.removeProperty(PROGRESS_PROPERTY);
}
