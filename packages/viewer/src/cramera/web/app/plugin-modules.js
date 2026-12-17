/**
 * The browser modules of the viewer's plugins: imported from the URLs the viewer's
 * information lists, each given the same context the built-in parts use.
 */

import { SceneOffers } from '../core/scene-offers.js';
import { PluginKey, ViewerInfoKey } from '../protocol.js';

// %% offered worlds

/**
 * A world a plugin offers the scene page to follow when its address names no scene,
 * such as the deployment's twin, and what the page says about it.
 */
export class WorldOffer {
  /**
   * @param {string} address The live publisher's address.
   * @param {string=} waiting What the page says until the publisher first answers.
   * @param {string=} following What the page says while it follows the world.
   * @param {string=} ended What the page says once the publisher stopped answering.
   * @param {boolean=} badged Whether the 3D view's badge says it follows a live run;
   *   a world where nothing moves, such as a twin staged to be looked at, goes without.
   * @param {function(): Promise<void>=} published Settles once the world is published,
   *   so the page asks its publisher nothing before; at once by default.
   * @param {string|null=} topics The prefix of the publisher's topics in the viewer's
   *   update stream, such as `plan-builder/live`, which the page follows instead of
   *   asking the publisher again and again; null when the stream does not follow it.
   */
  constructor(address, waiting = 'Waiting for the world to be published.', following = 'Showing the world, live.', ended = 'The world is no longer published; the view shows its last state.', badged = true, published = async () => {}, topics = null) {
    /**
     * The live publisher's address.
     * @type {string}
     */
    this.address = address;
    /**
     * What the page says until the publisher first answers.
     * @type {string}
     */
    this.waiting = waiting;
    /**
     * What the page says while it follows the world.
     * @type {string}
     */
    this.following = following;
    /**
     * What the page says once the publisher stopped answering.
     * @type {string}
     */
    this.ended = ended;
    /**
     * Whether the 3D view's badge says it follows a live run.
     * @type {boolean}
     */
    this.badged = badged;
    /**
     * Settles once the world is published.
     * @type {function(): Promise<void>}
     */
    this.published = published;
    /**
     * The prefix of the publisher's topics in the update stream, or null.
     * @type {string|null}
     */
    this.topics = topics;
  }
}

/**
 * The worlds plugins offer the scene page, asked in the order offered.
 */
export class WorldOffers {
  /**
   * Each source of a world, in the order offered.
   * @type {Array<function(): Promise<WorldOffer|null>>}
   */
  #sources = [];

  /**
   * @param {function(): Promise<WorldOffer|null>} source Answers the world the plugin
   *   offers now, or null when it offers none.
   */
  offer(source) {
    this.#sources.push(source);
  }

  /**
   * @returns {Promise<WorldOffer|null>} The world of the first source offering one, or
   *   null when none does; the sources after it are not asked.
   */
  async first() {
    for (const source of this.#sources) {
      const world = await source();
      if (world) return world;
    }
    return null;
  }
}

// %% context

/**
 * What a plugin module receives: the event bus, the side panels, the viewer's routes,
 * the 3D view, the query slot, the viewer's information, the worlds offered to the
 * scene page, its place for next steps, its Knowledge panel and the scenes the scene
 * picker offers to make.
 */
export class PluginContext {
  /**
   * @param {import('../core/event-bus.js').EventBus} bus The application's event bus.
   * @param {import('../panels/panel-host.js').PanelHost} panels The side panels.
   * @param {import('../core/viewer-api.js').ViewerApi} api The viewer's routes.
   * @param {import('../scene/scene-view.js').SceneView} view The 3D view.
   * @param {import('../panels/query-slot.js').QuerySlot} query The slot above the side
   *   panels one plugin may fill with its question panel.
   * @param {Object} info The viewer's information, which says how it is served.
   * @param {WorldOffers} worlds The worlds plugins offer the scene page to follow.
   * @param {HTMLElement|null} actions The scene page's place for the next steps
   *   plugins offer, such as a link to their page, or null where there is none.
   * @param {import('../panels/knowledge-panel.js').KnowledgePanel|null} knowledge The
   *   scene page's Knowledge panel, which plugins add views to, or null.
   * @param {SceneOffers=} scenes The scenes plugins offer to make when first opened,
   *   which the scene picker offers beside the saved bundles.
   */
  constructor(bus, panels, api, view, query, info, worlds = new WorldOffers(), actions = null, knowledge = null, scenes = new SceneOffers()) {
    /**
     * The application's event bus.
     * @type {import('../core/event-bus.js').EventBus}
     */
    this.bus = bus;
    /**
     * The side panels.
     * @type {import('../panels/panel-host.js').PanelHost}
     */
    this.panels = panels;
    /**
     * The viewer's routes.
     * @type {import('../core/viewer-api.js').ViewerApi}
     */
    this.api = api;
    /**
     * The 3D view.
     * @type {import('../scene/scene-view.js').SceneView}
     */
    this.view = view;
    /**
     * The slot above the side panels one plugin may fill with its question panel.
     * @type {import('../panels/query-slot.js').QuerySlot}
     */
    this.query = query;
    /**
     * The viewer's information.
     * @type {Object}
     */
    this.info = info;
    /**
     * The worlds plugins offer the scene page to follow when its address names no
     * scene.
     * @type {WorldOffers}
     */
    this.worlds = worlds;
    /**
     * The scene page's place for the next steps plugins offer, or null.
     * @type {HTMLElement|null}
     */
    this.actions = actions;
    /**
     * The scene page's Knowledge panel, which plugins add views to, or null.
     * @type {import('../panels/knowledge-panel.js').KnowledgePanel|null}
     */
    this.knowledge = knowledge;
    /**
     * The scenes plugins offer to make when first opened.
     * @type {SceneOffers}
     */
    this.scenes = scenes;
  }

  /**
   * @returns {PluginContext} The context of a plugin the top bar links to: its panels
   *   have no tab, as the top bar shows them.
   */
  withoutTabs() {
    return new PluginContext(this.bus, this.panels.withoutTabs(), this.api, this.view, this.query, this.info, this.worlds, this.actions, this.knowledge, this.scenes);
  }
}

// %% loading

/**
 * A plugin module that exports no `register` function.
 */
export class PluginWithoutRegistration extends Error {
  /**
   * @param {string} name The plugin's name.
   */
  constructor(name) {
    super(`The browser module of plugin ${name} exports no register function.`);
    /**
     * The plugin's name.
     * @type {string}
     */
    this.name = name;
  }
}

export class PluginModules {
  /**
   * Imports a module by URL; the browser's dynamic `import`.
   * @type {function(string): Promise<Object>}
   */
  #importModule;

  /**
   * @param {function(string): Promise<Object>} importModule Imports a module by URL.
   */
  constructor(importModule) {
    this.#importModule = importModule;
  }

  /**
   * Import and register every plugin module: first those of plugins without a
   * navigation entry, which add to the scene page only, then those the header links
   * to, whose panels get no tab; each group in the order the viewer lists them.
   * @param {Object} info The viewer's information.
   * @param {PluginContext} context What each module receives.
   * @param {function(string): string} resolve The absolute URL of a module path.
   * @returns {Promise<Array<string>>} The names of the registered plugins.
   * @throws {PluginWithoutRegistration} When a module exports no `register` function.
   */
  async register(info, context, resolve) {
    const registered = [];
    const plugins = info[ViewerInfoKey.PLUGINS] ?? [];
    const ordered = [...plugins.filter((plugin) => !plugin[PluginKey.NAVIGATION]), ...plugins.filter((plugin) => plugin[PluginKey.NAVIGATION])];
    for (const plugin of ordered) {
      const module = plugin[PluginKey.MODULE];
      if (!module) continue;
      const imported = await this.#importModule(resolve(module));
      if (typeof imported.register !== 'function') throw new PluginWithoutRegistration(plugin[PluginKey.NAME]);
      await imported.register(plugin[PluginKey.NAVIGATION] ? context.withoutTabs() : context);
      registered.push(plugin[PluginKey.NAME]);
    }
    return registered;
  }
}
