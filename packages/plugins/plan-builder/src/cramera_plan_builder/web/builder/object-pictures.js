/**
 * The object models' pictures in the object picker: the picture the catalog names, else
 * one rendered in the page, one model after another so the page stays responsive, and
 * handed to the server to keep.
 */

import { ObjectModelKey } from '../../../protocol.js';

export class ObjectPictures {
  /**
   * Turns a picture's address in the catalog into its URL.
   * @type {function(string): string}
   */
  #url;

  /**
   * Renders a model's picture as a data URL, or null where the page cannot render.
   * @type {(function(string): Promise<string>)|null}
   */
  #snapshot;

  /**
   * Hands a rendered picture to the server to keep, or null.
   * @type {(function(string, string): Promise<*>)|null}
   */
  #keep;

  /**
   * Runs a task later, so a render does not hold up what the page does now.
   * @type {function(function(): void): void}
   */
  #schedule;

  /**
   * Tells the console what could not be rendered or kept.
   * @type {function(...*): void}
   */
  #warn;

  /**
   * The pictures rendered in this page, as data URLs, by model.
   * @type {Map<string, string>}
   */
  #rendered = new Map();

  /**
   * The models waiting for their render, in order, each with what is told its picture.
   * @type {Map<string, function(string): void>}
   */
  #waiting = new Map();

  /**
   * Whether a render runs now.
   * @type {boolean}
   */
  #rendering = false;

  /**
   * @param {Object} parts `url` (the URL of a picture's address in the catalog) and,
   *   optionally, `snapshot` (renders a model's picture as a data URL; null by
   *   default, which renders nothing), `keep` (hands a model's rendered picture to the
   *   server), `schedule` (runs a task later; a timeout by default) and `warn` (the
   *   console's warnings by default).
   */
  constructor(parts) {
    this.#url = parts.url;
    this.#snapshot = parts.snapshot ?? null;
    this.#keep = parts.keep ?? null;
    this.#schedule = parts.schedule ?? ((task) => setTimeout(task, 0));
    this.#warn = parts.warn ?? ((...parts) => console.warn(...parts));
  }

  /**
   * @param {Object} model An object model of the catalog.
   * @returns {string|null} The URL of its picture, or null while it has none.
   */
  source(model) {
    const address = model[ObjectModelKey.THUMBNAIL];
    if (address) return this.#url(address);
    return this.#rendered.get(model[ObjectModelKey.IDENTIFIER]) ?? null;
  }

  /**
   * Render a model's picture after those asked for before, unless the page cannot.
   * @param {Object} model An object model of the catalog without a picture.
   * @param {function(string): void} onRendered Told the picture's URL.
   */
  render(model, onRendered) {
    if (this.#snapshot === null) return;
    this.#waiting.set(model[ObjectModelKey.IDENTIFIER], onRendered);
    this.#next();
  }

  /**
   * Forget the renders still waiting; the one running ends and keeps its picture.
   */
  stop() {
    this.#waiting.clear();
  }

  /**
   * Start the next waiting render, unless one runs.
   */
  #next() {
    if (this.#rendering || this.#waiting.size === 0) return;
    const [identifier, onRendered] = this.#waiting.entries().next().value;
    this.#waiting.delete(identifier);
    this.#rendering = true;
    this.#schedule(() => {
      this.#snapshot(identifier)
        .then(
          (picture) => {
            this.#rendered.set(identifier, picture);
            onRendered(picture);
            this.#keep?.(identifier, picture).catch((error) => this.#warn(`The picture of ${identifier} was not kept:`, error));
          },
          // the tile keeps its placeholder
          (error) => this.#warn(`No picture of ${identifier} could be rendered:`, error),
        )
        .finally(() => {
          this.#rendering = false;
          this.#next();
        });
    });
  }
}
