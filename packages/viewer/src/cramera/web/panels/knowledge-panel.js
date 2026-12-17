/**
 * The Knowledge panel of the scene page: what the twin knows about the shown world, as
 * views one at a time behind a switch. Plugins add their views, such as the questions
 * plugin's graphs of the world's bodies, the plan and its statechart; the viewer adds
 * the classes of the CRAM workspace, browsed in the embedded ontology browser once the
 * view is first shown. A product may dock the query slot at the panel's top, so the
 * questions and the graphs are one panel.
 */

import { SidePanel } from './panel-host.js';
import { OntologyPage } from '../app/ontology-page.js';

/**
 * The panel's identity and tab text.
 */
export const KnowledgePanelName = Object.freeze({ IDENTITY: 'knowledge', TITLE: 'Knowledge' });

/**
 * The view of the workspace's classes.
 */
export const ClassesView = Object.freeze({ IDENTITY: 'classes', TITLE: 'Classes' });

/**
 * The classes the panel's elements carry.
 */
const PanelClass = Object.freeze({
  PANEL: 'knowledge-panel',
  DOCK: 'knowledge-dock',
  SWITCH: 'knowledge-switch',
  VIEW: 'knowledge-view',
  NOTE: 'knowledge-note',
});

/**
 * A window as the embedded ontology browser sees it inside the panel: it starts at the
 * browser's start page and follows no fragment of the scene page.
 */
const EMBEDDED_WINDOW = Object.freeze({ location: Object.freeze({ hash: '' }), addEventListener: () => {} });

// %% panel

export class KnowledgePanel {
  /**
   * The side panel.
   * @type {SidePanel}
   */
  panel;

  /**
   * The views by identity, in the order added.
   * @type {Map<string, {button: HTMLButtonElement, element: HTMLElement, firstShown: function(): void}>}
   */
  #views = new Map();

  /**
   * The document.
   * @type {Document}
   */
  #document;

  /**
   * Where a docked query slot goes.
   * @type {HTMLElement}
   */
  #dock;

  /**
   * The switch between the views.
   * @type {HTMLElement}
   */
  #switch;

  /**
   * The identity of the shown view, or null.
   * @type {string|null}
   */
  #shown = null;

  /**
   * @param {Document} document The page.
   */
  constructor(document) {
    this.#document = document;
    const element = document.createElement('section');
    element.classList.add(PanelClass.PANEL);
    this.#dock = document.createElement('div');
    this.#dock.className = PanelClass.DOCK;
    this.#dock.hidden = true;
    this.#switch = document.createElement('div');
    this.#switch.className = PanelClass.SWITCH;
    this.#switch.setAttribute('role', 'group');
    this.#switch.setAttribute('aria-label', 'Knowledge views');
    element.append(this.#dock, this.#switch);
    this.panel = new SidePanel(KnowledgePanelName.IDENTITY, KnowledgePanelName.TITLE, element);
  }

  /**
   * Add a view; the first view added is shown.
   * @param {string} identity The view's identity.
   * @param {string} title The text of its switch.
   * @param {HTMLElement} element Its content.
   * @param {function(): void=} firstShown Called the first time it is shown, such as to
   *   load what it shows.
   */
  addView(identity, title, element, firstShown = () => {}) {
    const button = this.#document.createElement('button');
    button.type = 'button';
    button.textContent = title;
    button.addEventListener('click', () => this.show(identity));
    this.#switch.append(button);
    element.classList.add(PanelClass.VIEW);
    this.panel.element.append(element);
    let pending = firstShown;
    this.#views.set(identity, { button, element, firstShown: () => { pending(); pending = () => {}; } });
    this.show(this.#shown ?? identity);
  }

  /**
   * Add the view of the CRAM workspace's classes, embedding the ontology browser the
   * first time the view is shown.
   */
  addClasses() {
    const element = this.#document.createElement('div');
    const note = this.#document.createElement('p');
    note.className = PanelClass.NOTE;
    note.textContent = 'The kinds of things the twin knows, such as tables, arms and grippers, and how they relate.';
    const browser = this.#document.createElement('div');
    element.append(note, browser);
    this.addView(ClassesView.IDENTITY, ClassesView.TITLE, element, () => new OntologyPage(browser, EMBEDDED_WINDOW));
  }

  /**
   * @param {string} identity The identity of the view to show.
   */
  show(identity) {
    if (!this.#views.has(identity)) return;
    this.#shown = identity;
    for (const [name, view] of this.#views) {
      view.element.hidden = name !== identity;
      view.button.setAttribute('aria-pressed', String(name === identity));
    }
    this.#views.get(identity).firstShown();
  }

  /**
   * @returns {string|null} The identity of the shown view.
   */
  get shown() {
    return this.#shown;
  }

  /**
   * Show a card at the panel's top, above the views, such as the query slot.
   * @param {HTMLElement} card The card.
   */
  dock(card) {
    this.#dock.append(card);
    this.#dock.hidden = false;
  }
}
