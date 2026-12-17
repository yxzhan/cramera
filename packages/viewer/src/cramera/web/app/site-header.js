/**
 * The top bar every page of the viewer shares: the AICOR logo, one link per page (the
 * scene page, the navigation entries the plugins declare and the ontology page), the
 * build stamp and the switch between the colour themes. A product built on cramera may
 * name the pages it links (`ViewerInfoKey.NAVIGATION`); the others stay reachable by
 * their address. A plugin's header module adds items of its own to the `HeaderSlot`s.
 */

import {
  BuildKey,
  HeaderSlot,
  NavigationGroup,
  NavigationKey,
  PageStorageKey,
  PluginKey,
  Theme,
  ViewerInfoKey,
  ViewerRoute,
} from '../protocol.js';
import { withPanel } from '../core/scene-address.js';

/**
 * How many characters of a commit hash the build stamp shows.
 */
export const SHORT_COMMIT = 7;

/**
 * What the AICOR logo shows, for people who cannot see it; a viewer given another logo
 * names its text in its information.
 */
const AICOR_LOGO_TEXT = 'AICOR — Artificial Intelligence Powered Cognition-Enabled Robotics';

/**
 * The status page below the viewer's root.
 */
const STATUS_PAGE = '/status.html';

/**
 * The identity of the scene page's own entry.
 */
export const SCENE_PAGE = 'scene';

/**
 * The text of the scene page's entry.
 */
const SCENE_TITLE = 'Scene';

/**
 * The identity of the ontology page's entry.
 */
export const ONTOLOGY_PAGE = 'ontology';

/**
 * The text of the ontology page's entry.
 */
export const ONTOLOGY_TITLE = 'Ontology';

/**
 * The ontology page below the viewer's root.
 */
export const ONTOLOGY_ROUTE = '/ontology.html';

/**
 * The texts of the theme choice.
 */
const THEME_TITLES = Object.freeze({ [Theme.DARK]: 'Dark', [Theme.LIGHT]: 'Light' });

/**
 * The sign shown before each theme's title.
 */
const THEME_ICONS = Object.freeze({ [Theme.DARK]: '☾', [Theme.LIGHT]: '☀' });

// %% theme

/**
 * The colour theme of a page: dark unless a person chose light; the choice is kept in
 * the browser's local storage where the browser allows it.
 */
export class ThemeSetting {
  /**
   * The page's root element, which carries the theme.
   * @type {HTMLElement}
   */
  #root;

  /**
   * The browser's local storage, or null where the page has none.
   * @type {Storage|null}
   */
  #storage;

  /**
   * @param {HTMLElement} root The page's root element.
   * @param {Storage|null} storage The browser's local storage, or null.
   */
  constructor(root, storage) {
    this.#root = root;
    this.#storage = storage;
  }

  /**
   * @returns {string} The chosen `Theme` value, dark when none was chosen or storage
   *   cannot be read.
   */
  get theme() {
    const stored = this.#stored();
    return Object.values(Theme).includes(stored) ? stored : Theme.DARK;
  }

  /**
   * Show the chosen theme.
   */
  apply() {
    this.#root.dataset.theme = this.theme;
  }

  /**
   * Choose a theme, show it and remember it.
   * @param {string} theme A `Theme` value.
   */
  choose(theme) {
    try {
      this.#storage?.setItem(PageStorageKey.THEME, theme);
    } catch {
      // Storage refused (private window, blocked site data): the choice lasts this page.
    }
    this.#root.dataset.theme = theme;
  }

  /**
   * @returns {string|null} The stored theme, or null.
   */
  #stored() {
    try {
      return this.#storage?.getItem(PageStorageKey.THEME) ?? null;
    } catch {
      return null;
    }
  }
}

/**
 * @param {Window} window The page's window.
 * @returns {Storage|null} Its local storage, or null where the browser refuses it.
 */
export function localStorageOf(window) {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

// %% navigation

/**
 * One link of the top bar.
 */
export class PageLink {
  /**
   * @param {string} identity The page's identity: `SCENE_PAGE` or a plugin's name.
   * @param {string} title The link's text.
   * @param {string} href Where it leads.
   * @param {string|null} panel The panel it shows on the scene page, or null for a page.
   */
  constructor(identity, title, href, panel) {
    /**
     * The page's identity.
     * @type {string}
     */
    this.identity = identity;
    /**
     * The link's text.
     * @type {string}
     */
    this.title = title;
    /**
     * Where it leads.
     * @type {string}
     */
    this.href = href;
    /**
     * The panel it shows on the scene page, or null for a page of its own.
     * @type {string|null}
     */
    this.panel = panel;
  }
}

/**
 * @param {Object} info The viewer's information.
 * @param {string} identity A page's identity: `SCENE_PAGE`, `ONTOLOGY_PAGE` or a
 *   plugin's name.
 * @returns {boolean} Whether the top bar links the page: always, unless the product
 *   names the pages it links and this is none of them.
 */
export function pageShown(info, identity) {
  const named = info[ViewerInfoKey.NAVIGATION];
  return !Array.isArray(named) || named.includes(identity);
}

/**
 * @param {Object} info The viewer's information.
 * @param {function(string): string} url The URL of a viewer route.
 * @returns {Array<PageLink>} The scene page's link, then one per plugin entry, ordered
 *   by group and title, then the ontology page's link; of these, the ones the product
 *   names, where it names any.
 */
export function pageLinksOf(info, url) {
  const groups = Object.values(NavigationGroup);
  const viewer = url('/');
  const entries = (info[ViewerInfoKey.PLUGINS] ?? [])
    .filter((plugin) => plugin[PluginKey.NAVIGATION])
    .map((plugin) => ({ name: plugin[PluginKey.NAME], entry: plugin[PluginKey.NAVIGATION] }))
    .sort((first, second) =>
      groups.indexOf(first.entry[NavigationKey.GROUP]) - groups.indexOf(second.entry[NavigationKey.GROUP])
      || first.entry[NavigationKey.TITLE].localeCompare(second.entry[NavigationKey.TITLE]));
  return [
    new PageLink(SCENE_PAGE, SCENE_TITLE, viewer, null),
    ...entries.map(({ name, entry }) => {
      const page = entry[NavigationKey.PAGE];
      return page
        ? new PageLink(name, entry[NavigationKey.TITLE], url(page), null)
        : new PageLink(name, entry[NavigationKey.TITLE], withPanel(viewer, name).href, name);
    }),
    new PageLink(ONTOLOGY_PAGE, ONTOLOGY_TITLE, url(ONTOLOGY_ROUTE), null),
  ].filter((link) => pageShown(info, link.identity));
}

/**
 * @param {string} address The URL of a browser module.
 * @returns {Promise<Object>} The module.
 */
const importModule = (address) => import(address);

/**
 * @param {Object} info The viewer's information.
 * @returns {string} The viewer's version, with the commit and time of a published build
 *   and the build of the deployment it runs in.
 */
export function versionOf(info) {
  const build = info[ViewerInfoKey.BUILD];
  const stamp = build ? ` · ${build[BuildKey.COMMIT].slice(0, SHORT_COMMIT)} · ${build[BuildKey.BUILT_AT]}` : '';
  const deployment = info[ViewerInfoKey.DEPLOYMENT] ? ` · build ${info[ViewerInfoKey.DEPLOYMENT]}` : '';
  return `v${info[ViewerInfoKey.VERSION] ?? '?'}${stamp}${deployment}`;
}

// %% header

export class SiteHeader {
  /**
   * The header element.
   * @type {HTMLElement}
   */
  #root;

  /**
   * The URL of a viewer route.
   * @type {function(string): string}
   */
  #url;

  /**
   * The identity of the page the header is on.
   * @type {string}
   */
  #page;

  /**
   * The identity of the link marked as the current page.
   * @type {string}
   */
  #current;

  /**
   * The panel shown on this page, or null for none.
   * @type {string|null}
   */
  #panel = null;

  /**
   * The links shown.
   * @type {Array<PageLink>}
   */
  #links = [];

  /**
   * Shows a plugin's panel on this page instead of following its link, or null on a
   * page without the scene's panels.
   * @type {function(string): void|null}
   */
  #showPanel;

  /**
   * The links.
   * @type {HTMLElement}
   */
  #navigation;

  /**
   * The build stamp.
   * @type {HTMLAnchorElement}
   */
  #version;

  /**
   * The logo.
   * @type {HTMLImageElement}
   */
  #logo;

  /**
   * The link to the viewer's start page, holding the logo.
   * @type {HTMLAnchorElement}
   */
  #brand;

  /**
   * The actions on the right: the build stamp and the theme switch.
   * @type {HTMLElement}
   */
  #actions;

  /**
   * The theme switch.
   * @type {HTMLElement}
   */
  #theme;

  /**
   * One element per `HeaderSlot`, made when the first header module is added.
   * @type {Object<string, HTMLElement>|null}
   */
  #slots = null;

  /**
   * The names of the plugins whose header modules were added.
   * @type {Set<string>}
   */
  #added = new Set();

  /**
   * Imports a browser module by its URL.
   * @type {function(string): Promise<Object>}
   */
  #import;

  /**
   * Settles once the header modules of the last shown information added their items.
   * @type {Promise<void>}
   */
  items = Promise.resolve();

  /**
   * @param {HTMLElement} root The header element.
   * @param {function(string): string} url The URL of a viewer route.
   * @param {ThemeSetting} theme The page's theme.
   * @param {string} current The identity of the page the header is on.
   * @param {function(string): void|null} showPanel Shows a plugin's panel on this page,
   *   or null on a page without the scene's panels.
   * @param {function(string): Promise<Object>} load Imports a browser module by its URL.
   */
  constructor(root, url, theme, current, showPanel = null, load = importModule) {
    const document = root.ownerDocument;
    this.#root = root;
    this.#url = url;
    this.#page = current;
    this.#current = current;
    this.#showPanel = showPanel;
    this.#import = load;
    const brand = document.createElement('a');
    brand.className = 'brand';
    brand.href = url('/');
    brand.setAttribute('aria-label', 'cramera home');
    const logo = document.createElement('img');
    logo.className = 'logo';
    logo.src = url(ViewerRoute.LOGO);
    logo.alt = AICOR_LOGO_TEXT;
    this.#logo = logo;
    brand.append(logo);
    this.#brand = brand;
    this.#navigation = document.createElement('nav');
    this.#navigation.className = 'page-tabs';
    this.#navigation.setAttribute('aria-label', 'Pages');
    const actions = document.createElement('div');
    actions.className = 'topbar-actions';
    this.#version = document.createElement('a');
    this.#version.className = 'version';
    this.#version.id = 'viewer-version';
    this.#version.href = url(STATUS_PAGE);
    this.#version.title = 'Which build this is';
    this.#theme = this.#themeSwitch(theme);
    this.#actions = actions;
    actions.append(this.#version, this.#theme);
    root.replaceChildren(brand, this.#navigation, actions);
  }

  /**
   * Show the pages and the build the viewer's information names.
   * @param {Object} info The viewer's information.
   * @returns {Array<PageLink>} The links shown.
   */
  show(info) {
    const document = this.#root.ownerDocument;
    const links = pageLinksOf(info, this.#url);
    this.#links = links;
    if (this.#panel !== null) this.#current = this.#panelPage();
    this.#navigation.replaceChildren(
      ...links.map((link) => {
        const anchor = document.createElement('a');
        anchor.href = link.href;
        anchor.textContent = link.title;
        anchor.dataset.page = link.identity;
        if (link.identity === this.#current) anchor.setAttribute('aria-current', 'page');
        if (link.panel && this.#showPanel) {
          anchor.addEventListener('click', (event) => {
            event.preventDefault();
            this.#showPanel(link.panel);
          });
        }
        return anchor;
      }),
    );
    this.#version.textContent = versionOf(info);
    this.#logo.alt = info[ViewerInfoKey.LOGO_TEXT] ?? AICOR_LOGO_TEXT;
    this.items = this.#addItems(info);
    return links;
  }

  /**
   * Let each plugin's header module add its items, once per plugin.
   * @param {Object} info The viewer's information.
   * @returns {Promise<void>} Settles once every module added its items or failed.
   */
  async #addItems(info) {
    const modules = (info[ViewerInfoKey.PLUGINS] ?? [])
      .filter((plugin) => plugin[PluginKey.HEADER] && !this.#added.has(plugin[PluginKey.NAME]));
    if (modules.length === 0) return;
    const slots = this.#ensureSlots();
    const context = { info, url: this.#url, page: this.#page };
    await Promise.all(modules.map((plugin) => {
      const name = plugin[PluginKey.NAME];
      this.#added.add(name);
      // A plugin whose header module fails adds nothing; the top bar and the other
      // plugins' items stay, and the console says which plugin failed and why.
      return this.#import(this.#url(plugin[PluginKey.HEADER]))
        .then((module) => module.addHeaderItems(slots, context))
        .catch((error) => console.error(`The header items of the plugin ${name} could not be added:`, error));
    }));
  }

  /**
   * @returns {Object<string, HTMLElement>} One element per `HeaderSlot`: the start slot
   *   after the logo, the end slot before the theme switch.
   */
  #ensureSlots() {
    if (this.#slots) return this.#slots;
    const document = this.#root.ownerDocument;
    const slot = (name) => {
      const element = document.createElement('div');
      element.className = `topbar-slot topbar-slot-${name}`;
      element.dataset.slot = name;
      return element;
    };
    this.#slots = { [HeaderSlot.START]: slot(HeaderSlot.START), [HeaderSlot.END]: slot(HeaderSlot.END) };
    this.#root.replaceChildren(this.#brand, this.#slots[HeaderSlot.START], this.#navigation, this.#actions);
    this.#actions.replaceChildren(this.#version, this.#slots[HeaderSlot.END], this.#theme);
    return this.#slots;
  }

  /**
   * Mark the link that shows a panel as the current page; a panel no link shows, such
   * as the panel of a plugin whose link leads to a page of its own, leaves the page the
   * header is on marked.
   * @param {string|null} panel The identity of the panel shown, or null for none.
   */
  markPanel(panel) {
    this.#panel = panel;
    this.markCurrent(this.#panelPage());
  }

  /**
   * @returns {string} The identity of the link that shows the shown panel, or of the
   *   page the header is on when none does.
   */
  #panelPage() {
    return this.#links.find((link) => link.panel !== null && link.panel === this.#panel)?.identity ?? this.#page;
  }

  /**
   * Mark which page the header's link points at as the current one, such as a
   * plugin's panel shown on the scene page.
   * @param {string} identity A page's identity: `SCENE_PAGE` or a plugin's name.
   */
  markCurrent(identity) {
    this.#current = identity;
    for (const anchor of this.#navigation.children) {
      if (anchor.dataset.page === identity) anchor.setAttribute('aria-current', 'page');
      else anchor.setAttribute('aria-current', 'false');
    }
  }

  /**
   * @param {ThemeSetting} theme The page's theme.
   * @returns {HTMLElement} One button per theme, the chosen one pressed, so the choice is
   *   always in sight and one click away.
   */
  #themeSwitch(theme) {
    const document = this.#root.ownerDocument;
    const group = document.createElement('div');
    group.className = 'theme-switch';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', 'Theme');
    const buttons = Object.entries(THEME_TITLES).map(([value, title]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.theme = value;
      button.textContent = `${THEME_ICONS[value]} ${title}`;
      button.title = `Show the ${title.toLowerCase()} theme`;
      return button;
    });
    const show = () => {
      for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.theme === theme.theme));
    };
    for (const button of buttons) {
      button.addEventListener('click', () => {
        theme.choose(button.dataset.theme);
        show();
      });
    }
    show();
    group.append(...buttons);
    return group;
  }
}
