/**
 * Scenes plugins offer that are made when first opened, such as the runs a project
 * stored in a database, which are replayed into a bundle: the scene picker offers them
 * beside the saved bundles until a scenes directory holds them, and opens the bundle
 * once it is made.
 */

import { IndexEntryKey } from '../protocol.js';

// %% offers

/**
 * One scene a plugin offers to make.
 */
export class SceneOffer {
  /**
   * @param {Object} entry The scene as the picker offers it, an index entry by
   *   `IndexEntryKey`: the name of the bundle it is made into, and its robot,
   *   environment and task labels.
   * @param {function(function(string, import('./busy.js').Progress=): void): Promise<string>} make
   *   Makes the bundle, telling how far it is with a sentence and, where known, a
   *   `Progress`; settles with the bundle's name once a scenes directory holds it.
   */
  constructor(entry, make) {
    /**
     * The scene as the picker offers it.
     * @type {Object}
     */
    this.entry = entry;
    /**
     * Makes the bundle.
     * @type {function(function(string, import('./busy.js').Progress=): void): Promise<string>}
     */
    this.make = make;
  }

  /**
   * @returns {string} The name of the bundle the scene is made into.
   */
  get name() {
    return this.entry[IndexEntryKey.NAME];
  }
}

// %% registry

export class SceneOffers {
  /**
   * The offers and notes of every plugin that made some, in the order each first did.
   * @type {Map<string, {offers: Array<SceneOffer>, notes: Array<string>}>}
   */
  #byPlugin = new Map();

  /**
   * Called whenever a plugin changes what it offers.
   * @type {Array<function(): void>}
   */
  #listeners = [];

  /**
   * Offer scenes to make, in place of those the plugin offered before.
   * @param {string} plugin The plugin's name.
   * @param {Array<SceneOffer>} offers The scenes.
   * @param {Array<string>=} notes Sentences the page shows with the scene it shows, such
   *   as why some scenes cannot be offered.
   */
  offer(plugin, offers, notes = []) {
    this.#byPlugin.set(plugin, { offers, notes });
    for (const listener of this.#listeners) listener();
  }

  /**
   * @returns {Array<SceneOffer>} Every scene offered.
   */
  offers() {
    return [...this.#byPlugin.values()].flatMap(({ offers }) => offers);
  }

  /**
   * @returns {Array<string>} Every note of the plugins.
   */
  notes() {
    return [...this.#byPlugin.values()].flatMap(({ notes }) => notes);
  }

  /**
   * @param {string} name A bundle name.
   * @returns {SceneOffer|null} The offer to make that bundle, or null.
   */
  find(name) {
    return this.offers().find((offer) => offer.name === name) ?? null;
  }

  /**
   * @param {function(): void} listener Called whenever a plugin changes what it offers.
   */
  onChange(listener) {
    this.#listeners.push(listener);
  }
}
