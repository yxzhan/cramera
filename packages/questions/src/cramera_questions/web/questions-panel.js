/**
 * The question panel in the viewer's query slot: a box for queries in the entity query
 * language with its Run button, a box for questions in plain language, the question
 * read back in English, the scene's ready-made questions and the answer. With recorded
 * answers only the ready-made questions can be asked, and the boxes say why.
 */

import {
  PresetCatalogKey,
  PresetKey,
  QueryAnswerKey,
  QuestionMatchKey,
  ReplayWindowKey,
  ScopeDescriptionKey,
  VerbalizationKey,
  ViewerEvent,
} from '../../protocol.js';
import { showBusy } from '../../core/busy.js';
import { AnswerView } from './answer-view.js';

/**
 * What the panel says to guide a person: the query box's placeholder, what Run and Ask
 * say when their box is empty, and why it cannot evaluate queries. Before anything is
 * asked, only the boxes' placeholders say what to do; the question and the answer stay
 * empty.
 */
export const Hint = Object.freeze({
  QUERY: 'Type a query in the entity query language (EQL), for example the(entity(robot))',
  EMPTY_QUERY: 'Type a query in the box above before pressing Run, for example the(entity(robot)), or pick one of the ready-made questions below.',
  EMPTY_QUESTION: 'Type a question before pressing Ask, for example: which robot is this?',
  RECORDED: 'Recorded answers: this page cannot evaluate queries, so the ready-made questions show the answers recorded with cramera-record-answers. Run the viewer in a CRAM workspace to ask your own.',
  QUERY_DISABLED: 'Queries need the viewer running in a CRAM workspace; pick a recorded question below.',
});

/**
 * What the status in the card's head says.
 */
export const Status = Object.freeze({
  LIVE: 'EQL ready',
  LOADING: 'loading…',
  UNAVAILABLE: 'EQL unavailable',
  NO_SCENE: 'no scene',
});

// %% panel

export class QuestionsPanel {
  /**
   * The panel's element.
   * @type {HTMLElement}
   */
  element;

  /**
   * The status shown in the card's head.
   * @type {HTMLElement}
   */
  status;

  /**
   * The application's event bus.
   * @type {import('../../core/event-bus.js').EventBus}
   */
  #bus;

  /**
   * Where the shown scene's questions are answered, or null before one is shown.
   * @type {Object|null}
   */
  #client = null;

  /**
   * The shown bundle, or null before one is shown.
   * @type {string|null}
   */
  #scene = null;

  /**
   * The ready-made questions.
   * @type {HTMLElement}
   */
  #presets;

  /**
   * The scope choice of typed queries.
   * @type {HTMLSelectElement}
   */
  #scope;

  /**
   * The typed question and its button.
   * @type {{input: HTMLInputElement, button: HTMLButtonElement}}
   */
  #question;

  /**
   * The typed query and its button.
   * @type {{input: HTMLTextAreaElement, button: HTMLButtonElement}}
   */
  #code;

  /**
   * The question read back in English.
   * @type {HTMLElement}
   */
  #reading;

  /**
   * The note saying the answers are recorded.
   * @type {HTMLElement}
   */
  #note;

  /**
   * The answer.
   * @type {AnswerView}
   */
  #answer;

  /**
   * @param {Document} document The page.
   * @param {import('../../core/event-bus.js').EventBus} bus The application's event bus.
   */
  constructor(document, bus) {
    this.#bus = bus;
    this.element = document.createElement('section');
    this.element.className = 'questions';
    this.status = document.createElement('span');
    this.status.className = 'knowledge-status';
    const box = document.createElement('div');
    box.className = 'query-box';
    const bar = document.createElement('div');
    bar.className = 'query-bar';
    const code = document.createElement('textarea');
    code.rows = 2;
    code.spellcheck = false;
    code.placeholder = Hint.QUERY;
    code.setAttribute('aria-label', 'Query in the entity query language');
    const run = document.createElement('button');
    run.type = 'button';
    run.className = 'run';
    run.textContent = 'Run';
    run.addEventListener('click', () => this.run(code.value, this.#scope.value));
    bar.append(code, run);
    this.#code = { input: code, button: run };
    const ask = document.createElement('form');
    ask.className = 'ask';
    const question = document.createElement('input');
    question.type = 'search';
    question.placeholder = 'Ask in plain English, for example: which robot is this?';
    question.setAttribute('aria-label', 'Question');
    const askButton = document.createElement('button');
    askButton.textContent = 'Ask';
    this.#scope = document.createElement('select');
    this.#scope.setAttribute('aria-label', 'Query scope');
    ask.append(question, this.#scope, askButton);
    ask.addEventListener('submit', (event) => {
      event.preventDefault();
      this.ask(question.value);
    });
    this.#question = { input: question, button: askButton };
    box.append(bar, ask);
    const body = document.createElement('div');
    body.className = 'console-body';
    this.#reading = document.createElement('p');
    this.#reading.className = 'question';
    this.#note = document.createElement('p');
    this.#note.className = 'recorded-note';
    this.#note.hidden = true;
    this.#presets = document.createElement('div');
    this.#presets.className = 'presets';
    this.#answer = new AnswerView(document, (window) => this.#replay(window), (entity) => this.#bus.publish(ViewerEvent.ENTITY_HIGHLIGHTED, [entity]));
    body.append(this.#reading, this.#note, this.#presets, this.#answer.element);
    this.element.append(box, body);
    this.#showReading(null);
    this.#answer.clear();
    this.showLoading();
  }

  /**
   * Say that the shown scene's questions are being read, until `showScene` shows them.
   */
  showLoading() {
    this.status.textContent = Status.LOADING;
    showBusy(this.status, true);
  }

  /**
   * Say that no scene can be asked about, unless one was shown before: the viewer could
   * not show the scene it loaded.
   */
  showSceneFailed() {
    if (this.#scene) return;
    this.status.textContent = Status.NO_SCENE;
    showBusy(this.status, false);
  }

  /**
   * Show a scene's ready-made questions, answered by the client the scene's source
   * chose.
   * @param {string} scene The shown bundle.
   * @param {import('./recorded-answers.js').SceneSource} source Where the scene's
   *   questions are answered, with its ready-made questions.
   */
  showScene(scene, source) {
    this.#scene = scene;
    this.#client = source.client;
    this.#bus.publish(ViewerEvent.ENTITY_HIGHLIGHTED, []);
    this.#showReading(null);
    this.#answer.clear();
    const readOnly = source.client.readOnly;
    this.#setReadOnly(readOnly);
    showBusy(this.status, false);
    const catalog = source.catalog;
    if (catalog[PresetCatalogKey.OK] === false) {
      this.#presets.replaceChildren();
      this.status.textContent = Status.UNAVAILABLE;
      this.#answer.message(catalog[PresetCatalogKey.ERROR] ?? 'This scene cannot be asked.', true);
      return;
    }
    this.status.textContent = readOnly ? `recorded answers · ${source.recordedAt ?? ''}`.trim() : Status.LIVE;
    this.#showScopes(catalog[PresetCatalogKey.SCOPES] ?? []);
    this.#showPresets(catalog[PresetCatalogKey.PRESETS] ?? [], readOnly);
  }

  /**
   * Answer a plain-language question through the preset it matches.
   * @param {string} text The question.
   * @returns {Promise<void>} Settles once answered.
   */
  async ask(text) {
    if (!this.#scene) return;
    if (!text.trim()) {
      this.#answer.message(Hint.EMPTY_QUESTION);
      return;
    }
    this.#answer.waiting('Thinking…');
    const match = await this.#client.question(this.#scene, text).catch((error) => ({ [QuestionMatchKey.OK]: false, [QuestionMatchKey.REPLY]: error.message }));
    const preset = match[QuestionMatchKey.PRESET];
    if (!match[QuestionMatchKey.MATCHED] || !preset) {
      this.#answer.message(match[QuestionMatchKey.REPLY] ?? 'No ready-made question matches.', match[QuestionMatchKey.OK] === false);
      return;
    }
    await this.run(preset[PresetKey.CODE], preset[PresetKey.SCOPE], preset[PresetKey.VERBALIZATION]);
  }

  /**
   * Run a query and show its answer, lighting up what it names.
   * @param {string} code The query.
   * @param {string} scope The `QueryScope` it ranges over.
   * @param {Object|null} reading The query read back in English, if known beforehand.
   * @returns {Promise<void>} Settles once answered.
   */
  async run(code, scope, reading = null) {
    if (!this.#scene) return;
    if (!code.trim()) {
      this.#answer.message(Hint.EMPTY_QUERY);
      return;
    }
    this.#code.input.value = code;
    this.#scope.value = scope;
    this.#showReading(reading);
    this.#answer.waiting('Answering…');
    const answer = await this.#client.query(this.#scene, code, scope).catch((error) => ({ [QueryAnswerKey.OK]: false, [QueryAnswerKey.ERROR]: error.message }));
    this.#showReading(answer[QueryAnswerKey.VERBALIZATION] ?? reading);
    this.#answer.show(answer);
    this.#bus.publish(ViewerEvent.ENTITY_HIGHLIGHTED, answer[QueryAnswerKey.HIGHLIGHT] ?? []);
  }

  /**
   * @param {Object|null} reading A query read back in English, or null for none.
   */
  #showReading(reading) {
    const text = reading?.[VerbalizationKey.TEXT];
    this.#reading.textContent = text ?? '';
    this.#reading.hidden = !text;
  }

  /**
   * @param {boolean} readOnly Whether only the recorded questions can be asked.
   */
  #setReadOnly(readOnly) {
    for (const control of [this.#code.input, this.#code.button, this.#question.input, this.#question.button, this.#scope]) control.disabled = readOnly;
    this.#code.input.placeholder = readOnly ? Hint.QUERY_DISABLED : Hint.QUERY;
    this.#code.input.title = readOnly ? Hint.QUERY_DISABLED : '';
    this.#note.hidden = !readOnly;
    this.#note.textContent = Hint.RECORDED;
  }

  /**
   * @param {Array<Object>} scopes The scopes a query may range over.
   */
  #showScopes(scopes) {
    const document = this.element.ownerDocument;
    this.#scope.replaceChildren(
      ...scopes.map((scope) => {
        const option = document.createElement('option');
        option.value = scope[ScopeDescriptionKey.NAME];
        option.textContent = scope[ScopeDescriptionKey.LABEL];
        return option;
      }),
    );
  }

  /**
   * @param {Array<Object>} presets The ready-made questions.
   * @param {boolean} readOnly Whether the answers are recorded, so questions about a
   *   live run cannot be asked.
   */
  #showPresets(presets, readOnly) {
    const document = this.element.ownerDocument;
    const buttons = presets
      .filter((preset) => !preset[PresetKey.REQUIRES_LIVE])
      .map((preset) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'preset';
        button.textContent = preset[PresetKey.TEXT];
        button.addEventListener('click', () => this.run(preset[PresetKey.CODE], preset[PresetKey.SCOPE], preset[PresetKey.VERBALIZATION] ?? null));
        return button;
      });
    this.#presets.replaceChildren(...buttons);
    this.#presets.dataset.recorded = String(readOnly);
  }

  /**
   * Jump to shortly before a row's moment and play it.
   * @param {Object} window The row's replay window, in frames of the shown recording.
   */
  #replay(window) {
    this.#bus.publish(ViewerEvent.FRAME_REQUESTED, window[ReplayWindowKey.FIRST_FRAME]);
    this.#bus.publish(ViewerEvent.PLAYBACK_REQUESTED, true);
  }
}
