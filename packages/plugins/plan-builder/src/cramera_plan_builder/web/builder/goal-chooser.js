/**
 * The goal editor chooser: a small dialog listing the installed goal editors by title and
 * description, which opens the one picked.
 */

import { GoalEditorKey } from '../../../protocol.js';
import { DomEvent, Elements, PlanAction } from './elements.js';

/**
 * The chooser's steady texts.
 */
export const ChooserText = Object.freeze({
  TITLE: 'Describe the goal',
  LEAD: 'Choose how to describe what the robot should achieve.',
  CLOSE: 'Close',
});

/**
 * The identity of the dialog's title, which names the dialog.
 */
const TITLE_IDENTITY = 'goal-chooser-title';

export class GoalEditorChooser {
  /**
   * The dialog, made at the first opening.
   * @type {HTMLDialogElement|null}
   */
  #dialog = null;

  /**
   * The page's document.
   * @type {Document}
   */
  #document;

  /**
   * Told the declaration of the picked editor.
   * @type {function(Object): void}
   */
  #onChoose;

  /**
   * Owns the dialog and its listeners.
   * @type {Elements}
   */
  #elements;

  /**
   * @param {Document} document The page's document.
   * @param {function(Object): void} onChoose Told the `GoalEditorDeclaration` picked.
   */
  constructor(document, onChoose) {
    this.#document = document;
    this.#onChoose = onChoose;
    this.#elements = new Elements(document);
  }

  /**
   * @returns {HTMLDialogElement|null} The dialog, once opened.
   */
  get dialog() {
    return this.#dialog;
  }

  /**
   * Open the chooser on the editors, the first one focused.
   * @param {Array<Object>} editors The `GoalEditorDeclaration` of each editor.
   */
  open(editors) {
    const elements = this.#elements;
    const dialog = this.#dialog ?? this.#createDialog();
    const head = elements.create('div', 'picker-head');
    const title = elements.create('h2', '', ChooserText.TITLE);
    title.id = TITLE_IDENTITY;
    const closing = elements.button('×', PlanAction.CLOSE_GOAL_EDITORS, () => this.close());
    closing.setAttribute('aria-label', ChooserText.CLOSE);
    closing.title = ChooserText.CLOSE;
    head.append(title, closing);
    const list = elements.create('div', 'goal-editor-list');
    const choices = editors.map((editor) => {
      const choice = elements.button('', PlanAction.CHOOSE_GOAL_EDITOR, () => {
        this.close();
        this.#onChoose(editor);
      });
      choice.className = 'goal-editor-choice';
      choice.dataset.editor = editor[GoalEditorKey.IDENTITY];
      choice.append(elements.create('strong', '', editor[GoalEditorKey.TITLE]), elements.create('span', '', editor[GoalEditorKey.DESCRIPTION] ?? ''));
      return choice;
    });
    list.append(...choices);
    dialog.replaceChildren(head, elements.create('p', 'goal-chooser-lead', ChooserText.LEAD), list);
    if (!dialog.open) dialog.showModal();
    choices[0]?.focus();
  }

  /**
   * Close the chooser.
   */
  close() {
    if (this.#dialog?.open) this.#dialog.close();
  }

  /**
   * Close the chooser and remove its dialog and every listener.
   */
  dispose() {
    this.close();
    this.#elements.dispose();
    this.#dialog?.remove();
    this.#dialog = null;
  }

  /**
   * @returns {HTMLDialogElement} The dialog, in the page's body.
   */
  #createDialog() {
    const dialog = this.#elements.create('dialog', 'object-picker goal-chooser');
    dialog.setAttribute('aria-labelledby', TITLE_IDENTITY);
    this.#elements.listen(dialog, DomEvent.CLICK, (event) => {
      // a click on the backdrop lands on the dialog itself
      if (event.target === dialog) this.close();
    });
    this.#document.body.append(dialog);
    this.#dialog = dialog;
    return dialog;
  }
}
