/**
 * The scene picker in the header: robot, environment and task, and, while it offers
 * only the bundles of the robot task the page address names, a button offering all;
 * below them, the notes of the plugins that offer scenes, such as a database whose runs
 * could not be listed.
 */

import { SceneChoice } from './scene-choice.js';

/**
 * The text of the button that has the picker offer every bundle again.
 */
export const OFFER_ALL_TEXT = 'All scenes';

// %% view

export class ScenePickerView {
  /**
   * The picker's element.
   * @type {HTMLElement}
   */
  #root;

  /**
   * The choice the pickers show.
   * @type {SceneChoice}
   */
  #choice;

  /**
   * Called with the chosen bundle's name.
   * @type {function(string): void}
   */
  #onChoose;

  /**
   * The notes of the plugins that offer scenes.
   * @type {function(): Array<string>}
   */
  #notes;

  /**
   * @param {HTMLElement} root The picker's element.
   * @param {SceneChoice} choice The choice the pickers show and change.
   * @param {function(string): void} onChoose Called with the chosen bundle's name.
   * @param {function(): Array<string>=} notes The notes of the plugins that offer scenes.
   */
  constructor(root, choice, onChoose, notes = () => []) {
    this.#root = root;
    this.#choice = choice;
    this.#onChoose = onChoose;
    this.#notes = notes;
    this.render();
  }

  /**
   * Say whether the chosen scene is still loading; the status line over the 3D view
   * shows how far.
   * @param {boolean} busy Whether it is loading.
   */
  setBusy(busy) {
    this.#root.setAttribute('aria-busy', String(busy));
  }

  /**
   * Show the pickers for the current choice.
   */
  render() {
    this.#root.hidden = this.#choice.robots().length === 0;
    this.#root.dataset.filtered = String(this.#choice.filtered);
    const pickers = [
      this.#picker('Robot', this.#choice.robots(), this.#choice.robot, (value) => this.#choice.chooseRobot(value)),
      this.#picker('Environment', this.#choice.environments(), this.#choice.environment, (value) => this.#choice.chooseEnvironment(value)),
      this.#picker('Task', this.#choice.tasks(), this.#choice.task, (value) => this.#choice.chooseTask(value)),
    ];
    if (this.#choice.filtered) pickers.push(this.#offerAll());
    const notes = this.#notes();
    if (notes.length) pickers.push(this.#noted(notes));
    this.#root.replaceChildren(...pickers);
  }

  /**
   * @param {Array<string>} notes The notes of the plugins that offer scenes.
   * @returns {HTMLElement} The notes, one line each.
   */
  #noted(notes) {
    const document = this.#root.ownerDocument;
    const element = document.createElement('div');
    element.className = 'picker-notes';
    element.replaceChildren(
      ...notes.map((note) => {
        const line = document.createElement('p');
        line.textContent = note;
        return line;
      }),
    );
    return element;
  }

  /**
   * @returns {HTMLElement} The button that has the pickers offer every bundle again.
   */
  #offerAll() {
    const button = this.#root.ownerDocument.createElement('button');
    button.type = 'button';
    button.className = 'picker-all';
    button.textContent = OFFER_ALL_TEXT;
    button.title = 'Offer every scene, not only those of the robot and task the address names';
    button.addEventListener('click', () => {
      this.#choice.offerAll();
      this.render();
    });
    return button;
  }

  /**
   * @param {string} label The picker's label.
   * @param {Array<string>} options The labels offered.
   * @param {string|null} selected The label chosen now.
   * @param {function(string): void} choose Changes the choice.
   * @returns {HTMLElement} The labelled picker.
   */
  #picker(label, options, selected, choose) {
    const document = this.#root.ownerDocument;
    const wrapper = document.createElement('label');
    wrapper.className = 'picker';
    const caption = document.createElement('span');
    caption.textContent = label;
    const select = document.createElement('select');
    for (const value of options) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = value;
      select.append(option);
    }
    select.value = selected ?? '';
    // with nothing chosen yet, as before the first scene a plugin offers, one label is a choice
    select.disabled = options.length === 0 || (options.length === 1 && selected === options[0]);
    select.addEventListener('change', () => {
      choose(select.value);
      this.render();
      this.#onChoose(this.#choice.scene);
    });
    wrapper.append(caption, select);
    return wrapper;
  }
}
