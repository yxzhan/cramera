/**
 * The plan's free objects: adding copies of object models through the object picker,
 * each resting on a free spot of a surface ahead of the robot, syncing them with what an
 * attached robot sees, where each starts and when it was last seen, turning the picked
 * one, and removing them.
 */

import { PlanBuilderCatalogKey, PlannedObjectKey } from '../../../protocol.js';
import { Elements, KeyedChildren, PlanAction } from './elements.js';
import { ObjectPicker } from './object-picker.js';
import { lastSeenText } from './object-sync.js';
import { PlanPose } from './poses.js';
import { TurnKey } from '../furniture-arranger.js';

/**
 * Said in place of the Add object button when the catalog offers no object models.
 */
export const NO_OBJECT_MODELS = 'The CRAM workspace offers no object models here.';

/**
 * What the picked object's entry says and labels, in the person's words.
 */
export const PlaceText = Object.freeze({
  HINT: `Drag it in the 3D view onto a table, a shelf or another object. Turn, or the ${TurnKey.LEFT.toUpperCase()} and ${TurnKey.RIGHT.toUpperCase()} keys, turn it.`,
  TURN_LEFT: '⟲ Turn',
  TURN_RIGHT: '⟳ Turn',
  WAITING: 'Finding a free spot for the object; the first time after the start takes some seconds.',
});

// %% view

export class ObjectsView {
  /**
   * The view's element.
   * @type {HTMLElement}
   */
  element;

  /**
   * The page that applies the person's edits.
   * @type {Object}
   */
  #editor;

  /**
   * Owns the listeners of the parts kept across renders: Add object.
   * @type {Elements}
   */
  #shown;

  /**
   * The dialog the person picks an object model in.
   * @type {ObjectPicker}
   */
  #picker;

  /**
   * Answers the time now, in milliseconds since the epoch.
   * @type {function(): number}
   */
  #clock;

  /**
   * The page's sync button and its confirmation, shown beside Add object; the page
   * keeps them across renders.
   * @type {{button: HTMLElement|null, confirm: HTMLElement|null}}
   */
  #sync;

  /**
   * Add object and the page's sync button, kept across renders.
   * @type {HTMLElement}
   */
  #adding;

  /**
   * The list of the objects, kept across renders.
   * @type {HTMLElement}
   */
  #list;

  /**
   * The view's parts: Add object, the sync's confirmation and the list.
   * @type {KeyedChildren}
   */
  #parts;

  /**
   * The objects' entries, by object, each kept while it shows the same.
   * @type {KeyedChildren}
   */
  #entries;

  /**
   * @param {Document} document The page's document.
   * @param {Object} editor The page: `state` (the `PlanState`), `edit(change)`,
   *   `placeObject(identifier, pose)` (moves an object in the plan and, while live, in
   *   the live world), `turnObject(identifier, steps)` (turns an object by turn steps
   *   where it stands), `select(selection)`, `freePlace()` (the edited robot's
   *   `FreePlace`), `objectExtent(model)` (answers a model's `bottom` and `radius`, as
   *   `PlanScene.modelExtent`), `reachPending()` and `reachKnown()` (whether what the
   *   robot reaches is still asked, and settles once it is known), `report(text)`
   *   (says something to the person) and `surfaceSpot(model, taken)` (answers a pose
   *   on a free spot of a surface ahead of the robot, or null).
   * @param {import('./object-pictures.js').ObjectPictures} pictures The object models'
   *   pictures.
   * @param {{button: HTMLElement|null, confirm: HTMLElement|null}=} sync The page's sync
   *   button and the confirmation of a sync's changes, which the view places.
   * @param {function(): number=} clock Answers the time now, in milliseconds since the
   *   epoch, which a last-seen note is told against.
   */
  constructor(document, editor, pictures, sync = { button: null, confirm: null }, clock = () => Date.now()) {
    this.#editor = editor;
    this.#sync = sync;
    this.#clock = clock;
    this.#shown = new Elements(document);
    this.element = this.#shown.create('div', 'objects');
    this.#picker = new ObjectPicker(document, pictures, (model) => this.#add(model));
    this.#adding = this.#shown.create('div', 'button-row');
    const add = this.#shown.button('Add object', PlanAction.ADD_OBJECT, () => this.#picker.open(this.#editor.state.catalog[PlanBuilderCatalogKey.OBJECTS]));
    add.setAttribute('aria-haspopup', 'dialog');
    this.#adding.append(add, ...[this.#sync.button].filter(Boolean));
    this.#list = this.#shown.create('ul', 'object-list');
    this.#parts = new KeyedChildren(this.element, document);
    this.#entries = new KeyedChildren(this.#list, document);
  }

  /**
   * Show the objects.
   * @param {string|null} selected The identity of the selected object, or null.
   */
  render(selected = null) {
    const state = this.#editor.state;
    const models = state.catalog[PlanBuilderCatalogKey.OBJECTS];
    if (models.length === 0) {
      this.#parts.show([{ key: 'empty', build: (elements) => elements.create('p', 'empty', NO_OBJECT_MODELS) }]);
      return;
    }
    // an entry is kept only for the same object at the same pose, so its listeners act
    // on what it shows
    this.#entries.show(state.objects().map((item) => ({ key: JSON.stringify(item), build: (elements) => this.#entry(elements, item, selected) })));
    this.#parts.show([
      { key: 'adding', build: () => this.#adding },
      ...[this.#sync.confirm].filter(Boolean).map((confirm) => ({ key: 'confirm', build: () => confirm })),
      { key: 'list', build: () => this.#list },
    ]);
  }

  /**
   * @param {Elements} elements Make the entry and own its listeners.
   * @param {Object} item An object of the plan.
   * @param {string|null} selected The identity of the selected object, or null.
   * @returns {HTMLElement} The object's entry: its name, start position and heading.
   */
  #entry(elements, item, selected) {
    const state = this.#editor.state;
    const identifier = item[PlannedObjectKey.IDENTIFIER];
    const pose = item[PlannedObjectKey.POSE];
    const entry = elements.create('li', identifier === selected ? 'object selected' : 'object');
    entry.dataset.object = identifier;
    const head = elements.create('div', 'object-head');
    head.append(
      elements.button(identifier, PlanAction.SELECT_OBJECT, () => this.#editor.select({ object: identifier })),
      elements.button('×', PlanAction.REMOVE_OBJECT, () => this.#editor.edit(() => this.#editor.state.removeObject(identifier))),
    );
    const row = elements.poseRow(pose, (moved) => this.#editor.placeObject(identifier, moved));
    entry.append(head, row);
    if (identifier === selected) {
      const turns = elements.create('div', 'button-row');
      turns.append(
        elements.button(PlaceText.TURN_LEFT, PlanAction.TURN_OBJECT, () => this.#editor.turnObject(identifier, 1)),
        elements.button(PlaceText.TURN_RIGHT, PlanAction.TURN_OBJECT, () => this.#editor.turnObject(identifier, -1)),
      );
      entry.append(elements.create('p', 'hint', PlaceText.HINT), turns);
    }
    const seen = item[PlannedObjectKey.LAST_SEEN];
    if (seen) {
      const note = elements.create('span', 'last-seen', lastSeenText(seen, this.#clock()));
      note.title = `The robot's camera last saw ${identifier} here at ${new Date(seen).toLocaleString()}.`;
      entry.append(note);
    }
    return entry;
  }

  /**
   * Add a copy of a model resting on a free spot of the edited robot's table, else of a
   * surface ahead of the robot the 3D view finds, such as a table of the environment,
   * else ahead of the robot, and select it.
   * @param {string} model The picked model's identifier.
   * @returns {Promise<void>} Settles once the object is added.
   */
  async #add(model) {
    const waiting = this.#editor.reachPending();
    if (waiting) this.#editor.report(PlaceText.WAITING);
    await this.#editor.reachKnown();
    if (waiting) this.#editor.report('');
    const state = this.#editor.state;
    const [extent, ...extents] = await Promise.all([model, ...state.objects().map((item) => item[PlannedObjectKey.MODEL])].map((each) => this.#editor.objectExtent(each)));
    const taken = state.objects().map((item, index) => ({ position: PlanPose.position(item[PlannedObjectKey.POSE]), radius: extents[index]?.radius ?? 0 }));
    const free = this.#editor.freePlace().freeSpot(taken, extent.radius);
    const spot = free === null ? await this.#editor.surfaceSpot(model, taken) : PlanPose.moved(free, PlanPose.position(free).map((value, axis) => (axis === 2 ? value + extent.bottom : value)));
    let added = null;
    this.#editor.edit(() => {
      added = state.addObject(model, spot);
    });
    if (added !== null) this.#editor.select({ object: added });
  }

  /**
   * Remove every listener and the picker's dialog.
   */
  dispose() {
    this.#entries.dispose();
    this.#parts.dispose();
    this.#shown.dispose();
    this.#picker.dispose();
  }
}
