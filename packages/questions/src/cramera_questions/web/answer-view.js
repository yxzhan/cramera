/**
 * An answer to a query: the query read back as English, the statement in another
 * query language it was answered by, its rows as a table, and a way to replay the
 * moment a row is about.
 */

import { AnswerColumn, QueryAnswerKey, QueryTranslationKey, ReplayWindowKey, VerbalizationKey } from '../../protocol.js';
import { showBusy } from '../../core/busy.js';

/**
 * The columns that describe a row rather than hold a value, shown first.
 */
const DESCRIBING_COLUMNS = Object.freeze([AnswerColumn.ENTITY, AnswerColumn.TYPE]);

/**
 * The headings of the describing columns.
 */
const DESCRIBING_HEADINGS = Object.freeze({ [AnswerColumn.ENTITY]: 'Entity', [AnswerColumn.TYPE]: 'Type' });

/**
 * @param {Object|null} window A row's replay window.
 * @returns {boolean} Whether it names frames of the shown recording; answers recorded
 *   before replay windows named frames wrote seconds since the epoch, which no frame
 *   can be found for.
 */
function namesFrames(window) {
  return Number.isInteger(window?.[ReplayWindowKey.FIRST_FRAME]) && Number.isInteger(window?.[ReplayWindowKey.LAST_FRAME]);
}

/**
 * The class of a row naming an entity, which a press picks.
 */
const PICKABLE_ROW = 'pickable';

// %% view

export class AnswerView {
  /**
   * The answer's element.
   * @type {HTMLElement}
   */
  element;

  /**
   * Called with a row's replay window, in frames of the shown recording, when a person
   * asks to replay it.
   * @type {function(Object): void}
   */
  #onReplay;

  /**
   * Called with a row's entity when a person presses the row.
   * @type {function(string): void}
   */
  #onPick;

  /**
   * @param {Document} document The page.
   * @param {function(Object): void} onReplay Called with a row's replay window.
   * @param {function(string): void=} onPick Called with a row's entity when a person
   *   presses the row, such as to light it up in the 3D view.
   */
  constructor(document, onReplay, onPick = () => {}) {
    this.element = document.createElement('div');
    this.element.className = 'answer';
    this.#onReplay = onReplay;
    this.#onPick = onPick;
  }

  /**
   * Show no answer.
   */
  clear() {
    this.element.replaceChildren();
  }

  /**
   * @param {Object} answer A query answer.
   */
  show(answer) {
    if (answer[QueryAnswerKey.OK] === false) {
      this.message(answer[QueryAnswerKey.ERROR] ?? 'The query could not be answered.', true);
      return;
    }
    const document = this.element.ownerDocument;
    const parts = [];
    const wording = answer[QueryAnswerKey.VERBALIZATION]?.[VerbalizationKey.TEXT];
    if (wording) {
      const reading = document.createElement('p');
      reading.className = 'reading';
      reading.textContent = wording;
      parts.push(reading);
    }
    const translation = answer[QueryAnswerKey.TRANSLATION];
    if (translation) parts.push(this.#translation(translation));
    const rows = answer[QueryAnswerKey.ROWS] ?? [];
    const count = document.createElement('p');
    count.className = 'count';
    count.textContent = `${answer[QueryAnswerKey.COUNT] ?? rows.length} ${rows.length === 1 ? 'answer' : 'answers'}${answer[QueryAnswerKey.MORE] ? ', more than shown' : ''}`;
    parts.push(count);
    if (rows.length) parts.push(this.#table(rows, answer[QueryAnswerKey.REPLAY] ?? []));
    this.element.replaceChildren(...parts);
  }

  /**
   * @param {Object} translation The statement in another query language the query was
   *   answered by.
   * @returns {HTMLElement} The statement under the language it is written in.
   */
  #translation(translation) {
    const document = this.element.ownerDocument;
    const language = document.createElement('p');
    language.className = 'translation-language';
    language.textContent = `answered in ${translation[QueryTranslationKey.LANGUAGE]}`;
    const statement = document.createElement('pre');
    statement.textContent = translation[QueryTranslationKey.STATEMENT];
    const shown = document.createElement('div');
    shown.className = 'translation';
    shown.append(language, statement);
    return shown;
  }

  /**
   * @param {string} text What to say instead of an answer.
   * @param {boolean} failed Whether it reports a failure.
   */
  message(text, failed = false) {
    this.element.replaceChildren(this.#message(text, failed));
  }

  /**
   * Say that the answer is on its way, with the waiting sign.
   * @param {string} text What the panel waits for.
   */
  waiting(text) {
    const message = this.#message(text, false);
    showBusy(message, true);
    this.element.replaceChildren(message);
  }

  /**
   * @param {string} text What to say instead of an answer.
   * @param {boolean} failed Whether it reports a failure.
   * @returns {HTMLElement} The message.
   */
  #message(text, failed) {
    const message = this.element.ownerDocument.createElement('p');
    message.className = failed ? 'error' : 'empty';
    message.textContent = text;
    return message;
  }

  /**
   * @param {Array<Object>} rows The answer rows.
   * @param {Array<Object|null>} replay The replay window of each row.
   * @returns {HTMLElement} The rows as a table.
   */
  #table(rows, replay) {
    const document = this.element.ownerDocument;
    const valueColumns = [...new Set(rows.flatMap((row) => Object.keys(row)))].filter((column) => !DESCRIBING_COLUMNS.includes(column));
    const columns = [...DESCRIBING_COLUMNS.filter((column) => rows.some((row) => column in row)), ...valueColumns];
    const table = document.createElement('table');
    const head = document.createElement('tr');
    for (const column of [...columns, '']) {
      const cell = document.createElement('th');
      cell.textContent = DESCRIBING_HEADINGS[column] ?? column;
      head.append(cell);
    }
    table.append(head);
    rows.forEach((row, position) => {
      const line = document.createElement('tr');
      const entity = row[AnswerColumn.ENTITY];
      line.className = entity === undefined ? '' : PICKABLE_ROW;
      if (entity !== undefined) {
        line.title = `Light up ${entity} in the 3D view`;
        line.addEventListener('click', () => this.#onPick(String(entity)));
      }
      for (const column of columns) {
        const cell = document.createElement('td');
        cell.textContent = row[column] === undefined ? '' : String(row[column]);
        line.append(cell);
      }
      const action = document.createElement('td');
      const window = replay[position];
      if (namesFrames(window)) {
        const button = document.createElement('button');
        button.textContent = 'Play NEEM';
        button.title = `Frames ${window[ReplayWindowKey.FIRST_FRAME]} to ${window[ReplayWindowKey.LAST_FRAME]}`;
        button.addEventListener('click', () => this.#onReplay(window));
        action.append(button);
      }
      line.append(action);
      table.append(line);
    });
    return table;
  }
}
