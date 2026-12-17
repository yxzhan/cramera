/**
 * The object picker: a dialog of every object model as a tile with its picture, its name
 * and a short description, grouped as the catalog groups them, with a search and the
 * keyboard to find and pick one.
 */

import { ObjectModelKey } from '../../../protocol.js';
import { DomEvent, Elements, PlanAction } from './elements.js';

/**
 * The picker's steady texts.
 */
export const PickerText = Object.freeze({
  TITLE: 'Add object',
  SEARCH: 'Search objects',
  ALL: 'All',
  OTHER: 'Other objects',
  CLOSE: 'Close',
  NONE: (query) => `No object matches “${query}”.`,
});

/**
 * The keys the picker answers.
 */
const PickerKey = Object.freeze({
  RIGHT: 'ArrowRight',
  LEFT: 'ArrowLeft',
  DOWN: 'ArrowDown',
  UP: 'ArrowUp',
  PICK: 'Enter',
  CLOSE: 'Escape',
});

/**
 * @param {string} name An object model's name, which for a bare mesh is its file name,
 *   such as `big-knife`.
 * @returns {string} The name as words, such as `Big knife`; a name with spaces as given.
 */
export function readableName(name) {
  if (name.includes(' ')) return name;
  const words = name.replace(/[_-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The identity of the dialog's title, which names the dialog.
 */
const TITLE_IDENTITY = 'object-picker-title';

// %% picker

export class ObjectPicker {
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
   * The models' pictures.
   * @type {import('./object-pictures.js').ObjectPictures}
   */
  #pictures;

  /**
   * Told the identifier of the picked model.
   * @type {function(string): void}
   */
  #onPick;

  /**
   * Owns the listeners of the shown content, replaced at every opening.
   * @type {Elements}
   */
  #shown;

  /**
   * Owns the dialog's own listeners.
   * @type {Elements}
   */
  #own;

  /**
   * The parts the search and the group chips filter.
   * @type {{search: HTMLInputElement, none: HTMLElement, groups: Array<{title: string, section: HTMLElement, tiles: Array<{tile: HTMLElement, text: string}>}>, chips: Array<HTMLElement>, group: (string|null)}|null}
   */
  #parts = null;

  /**
   * @param {Document} document The page's document.
   * @param {import('./object-pictures.js').ObjectPictures} pictures The models' pictures.
   * @param {function(string): void} onPick Told the identifier of the picked model.
   */
  constructor(document, pictures, onPick) {
    this.#document = document;
    this.#pictures = pictures;
    this.#onPick = onPick;
    this.#shown = new Elements(document);
    this.#own = new Elements(document);
  }

  /**
   * @returns {HTMLDialogElement|null} The dialog, once opened.
   */
  get dialog() {
    return this.#dialog;
  }

  /**
   * Open the picker on the catalog's models, the search empty and focused.
   * @param {Array<Object>} models The catalog's object models, none of them hidden.
   */
  open(models) {
    const dialog = this.#dialog ?? this.#createDialog();
    this.#shown.dispose();
    const elements = (this.#shown = new Elements(this.#document));
    const head = elements.create('div', 'picker-head');
    const title = elements.create('h2', '', PickerText.TITLE);
    title.id = TITLE_IDENTITY;
    const closing = elements.button('×', PlanAction.CLOSE_OBJECTS, () => this.close());
    closing.setAttribute('aria-label', PickerText.CLOSE);
    closing.title = PickerText.CLOSE;
    head.append(title, closing);
    const search = elements.input('search', PlanAction.SEARCH_OBJECTS, () => {});
    search.placeholder = PickerText.SEARCH;
    search.setAttribute('aria-label', PickerText.SEARCH);
    search.autocomplete = 'off';
    elements.listen(search, DomEvent.INPUT, () => this.#filter());
    elements.listen(search, DomEvent.KEY_DOWN, (event) => this.#searchKey(event));
    const groups = this.#groups(models).map(([titleText, members]) => this.#section(titleText, members));
    const titled = groups.length > 1 || groups[0]?.title !== PickerText.OTHER;
    for (const group of groups) group.heading.hidden = !titled;
    const chips = titled ? [PickerText.ALL, ...groups.map((group) => group.title)].map((text, index) => this.#chip(text, index === 0 ? null : text)) : [];
    const chipRow = elements.create('div', 'picker-groups');
    chipRow.setAttribute('role', 'group');
    chipRow.setAttribute('aria-label', 'Groups');
    chipRow.append(...chips);
    chipRow.hidden = chips.length === 0;
    const grid = elements.create('div', 'picker-grid');
    grid.append(...groups.map((group) => group.section));
    const none = elements.create('p', 'picker-none');
    none.hidden = true;
    dialog.replaceChildren(head, search, chipRow, grid, none);
    this.#parts = { search, none, groups, chips, group: null };
    this.#showChips();
    if (!dialog.open) dialog.showModal();
    search.focus();
  }

  /**
   * Close the picker, forgetting the pictures still waiting for their render.
   */
  close() {
    this.#pictures.stop();
    if (this.#dialog?.open) this.#dialog.close();
  }

  /**
   * Close the picker and remove its dialog and every listener.
   */
  dispose() {
    this.close();
    this.#shown.dispose();
    this.#own.dispose();
    this.#dialog?.remove();
    this.#dialog = null;
  }

  // %% building

  /**
   * @returns {HTMLDialogElement} The dialog, in the page's body, so the page's updates
   *   do not move it while it is open.
   */
  #createDialog() {
    const dialog = this.#own.create('dialog', 'object-picker');
    dialog.setAttribute('aria-labelledby', TITLE_IDENTITY);
    this.#own.listen(dialog, DomEvent.KEY_DOWN, (event) => this.#dialogKey(event));
    this.#own.listen(dialog, DomEvent.CLOSE, () => this.#pictures.stop());
    this.#own.listen(dialog, DomEvent.CLICK, (event) => {
      // a click on the backdrop lands on the dialog itself
      if (event.target === dialog) this.close();
    });
    this.#document.body.append(dialog);
    this.#dialog = dialog;
    return dialog;
  }

  /**
   * @param {Array<Object>} models The catalog's object models.
   * @returns {Array<[string, Array<Object>]>} The models by group title, the groups in
   *   the order they first appear, the models of no group last.
   */
  #groups(models) {
    const groups = new Map();
    const others = [];
    for (const model of models) {
      const group = model[ObjectModelKey.GROUP];
      if (!group) {
        others.push(model);
        continue;
      }
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push(model);
    }
    const listed = [...groups.entries()];
    if (others.length > 0) listed.push([PickerText.OTHER, others]);
    return listed;
  }

  /**
   * @param {string} title The group's title.
   * @param {Array<Object>} models Its models.
   * @returns {{title: string, heading: HTMLElement, section: HTMLElement, tiles: Array<{tile: HTMLElement, text: string}>}}
   *   The group's section of tiles.
   */
  #section(title, models) {
    const elements = this.#shown;
    const section = elements.create('section', 'picker-group');
    const heading = elements.create('h3', '', title);
    const list = elements.create('div', 'picker-tiles');
    const tiles = models.map((model) => ({ tile: this.#tile(model), text: [model[ObjectModelKey.NAME], readableName(model[ObjectModelKey.NAME]), model[ObjectModelKey.DESCRIPTION] ?? '', model[ObjectModelKey.GROUP] ?? ''].join(' ').toLowerCase() }));
    list.append(...tiles.map((entry) => entry.tile));
    section.append(heading, list);
    return { title, heading, section, tiles };
  }

  /**
   * @param {Object} model An object model.
   * @returns {HTMLButtonElement} Its tile, which picks it.
   */
  #tile(model) {
    const elements = this.#shown;
    const identifier = model[ObjectModelKey.IDENTIFIER];
    const tile = elements.button('', PlanAction.PICK_OBJECT, () => this.#pick(identifier));
    tile.className = 'object-tile';
    tile.dataset.model = identifier;
    const description = model[ObjectModelKey.DESCRIPTION];
    if (description) tile.title = description;
    const frame = elements.create('span', 'tile-frame');
    const source = this.#pictures.source(model);
    frame.append(source === null ? elements.create('span', 'tile-picture placeholder') : this.#picture(source));
    if (source === null) this.#pictures.render(model, (picture) => frame.replaceChildren(this.#picture(picture)));
    const text = elements.create('span', 'tile-text');
    text.append(elements.create('span', 'tile-name', readableName(model[ObjectModelKey.NAME])));
    if (description) text.append(elements.create('span', 'tile-description', description));
    tile.append(frame, text);
    return tile;
  }

  /**
   * @param {string} source A picture's URL.
   * @returns {HTMLImageElement} The picture, which the tile's name describes.
   */
  #picture(source) {
    const picture = this.#shown.create('img', 'tile-picture');
    picture.alt = '';
    picture.loading = 'lazy';
    picture.src = source;
    return picture;
  }

  /**
   * @param {string} text The chip's text.
   * @param {string|null} group The group it shows, or null for every group.
   * @returns {HTMLButtonElement} The chip.
   */
  #chip(text, group) {
    const chip = this.#shown.button(text, PlanAction.OBJECT_GROUP, () => {
      this.#parts.group = group;
      this.#showChips();
      this.#filter();
    });
    chip.className = 'picker-chip';
    chip.dataset.group = group ?? '';
    return chip;
  }

  // %% finding

  /**
   * Mark the chip of the shown group as pressed.
   */
  #showChips() {
    for (const chip of this.#parts.chips) chip.setAttribute('aria-pressed', String(chip.dataset.group === (this.#parts.group ?? '')));
  }

  /**
   * Show the tiles of the chosen group whose name, description or group holds the
   * search's text, the groups that show any, and a note when none does.
   */
  #filter() {
    const parts = this.#parts;
    const query = parts.search.value.trim();
    const wanted = query.toLowerCase();
    let shown = 0;
    for (const group of parts.groups) {
      const chosen = parts.group === null || parts.group === group.title;
      let visible = 0;
      for (const { tile, text } of group.tiles) {
        tile.hidden = !chosen || !text.includes(wanted);
        if (!tile.hidden) visible += 1;
      }
      group.section.hidden = visible === 0;
      shown += visible;
    }
    parts.none.hidden = shown > 0;
    parts.none.textContent = shown > 0 ? '' : PickerText.NONE(query);
  }

  /**
   * @returns {Array<HTMLElement>} The tiles shown now, in order.
   */
  #shownTiles() {
    return this.#parts.groups.flatMap((group) => group.tiles.map((entry) => entry.tile)).filter((tile) => !tile.hidden);
  }

  /**
   * @param {string} identifier The picked model.
   */
  #pick(identifier) {
    this.close();
    this.#onPick(identifier);
  }

  // %% keyboard

  /**
   * Enter picks the first tile shown; the down arrow moves to it.
   * @param {KeyboardEvent} event A key pressed in the search.
   */
  #searchKey(event) {
    const first = this.#shownTiles()[0];
    if (!first) return;
    if (event.key === PickerKey.PICK) {
      event.preventDefault();
      this.#pick(first.dataset.model);
      return;
    }
    if (event.key !== PickerKey.DOWN) return;
    event.preventDefault();
    event.stopPropagation?.();
    first.focus();
  }

  /**
   * The arrows move between the shown tiles; Escape closes the picker.
   * @param {KeyboardEvent} event A key pressed in the dialog.
   */
  #dialogKey(event) {
    if (event.key === PickerKey.CLOSE) {
      event.preventDefault();
      this.close();
      return;
    }
    const tiles = this.#shownTiles();
    const index = tiles.indexOf(event.target);
    const moves = { [PickerKey.RIGHT]: 1, [PickerKey.LEFT]: -1, [PickerKey.DOWN]: 1, [PickerKey.UP]: -1 };
    if (index < 0 || !(event.key in moves)) return;
    event.preventDefault();
    const vertical = event.key === PickerKey.DOWN || event.key === PickerKey.UP;
    const target = vertical ? ObjectPicker.#rowNeighbour(tiles, index, moves[event.key]) : index + moves[event.key];
    tiles[Math.min(Math.max(target, 0), tiles.length - 1)].focus();
  }

  /**
   * @param {Array<HTMLElement>} tiles The tiles shown, in order.
   * @param {number} index The focused tile's index.
   * @param {number} direction 1 for the row below, -1 for the row above.
   * @returns {number} The index of the tile in the next row nearest below or above the
   *   focused one; the next tile where the layout is not known.
   */
  static #rowNeighbour(tiles, index, direction) {
    const here = tiles[index];
    if (typeof here.offsetTop !== 'number') return index + direction;
    const beyond = tiles.filter((tile) => (direction > 0 ? tile.offsetTop > here.offsetTop : tile.offsetTop < here.offsetTop));
    if (beyond.length === 0) return index;
    const row = direction > 0 ? Math.min(...beyond.map((tile) => tile.offsetTop)) : Math.max(...beyond.map((tile) => tile.offsetTop));
    const inRow = beyond.filter((tile) => tile.offsetTop === row);
    const nearest = inRow.reduce((best, tile) => (Math.abs(tile.offsetLeft - here.offsetLeft) < Math.abs(best.offsetLeft - here.offsetLeft) ? tile : best));
    return tiles.indexOf(nearest);
  }
}
