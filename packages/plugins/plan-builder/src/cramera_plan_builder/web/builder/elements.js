/**
 * Building a part's elements and owning its listeners, so the part removes every
 * listener it added when it is disposed.
 */

import { PlanPose } from './poses.js';

/**
 * The names of the builder's controls, kept in `data-action`, so a control can be
 * found by what it does.
 */
export const PlanAction = Object.freeze({
  NEW: 'new',
  OPEN: 'open',
  SAVE: 'save',
  UNDO: 'undo',
  REDO: 'redo',
  WRITE_DEMO: 'write-demo',
  STAGE: 'stage',
  PERFORM: 'perform',
  SIMULATE: 'simulate',
  VALIDATE: 'validate',
  RUN_ON_ROBOT: 'run-on-robot',
  STOP: 'stop',
  ACKNOWLEDGE_STOP: 'acknowledge-stop',
  RESTART_PLAN: 'restart-plan',
  ABORT_PLAN: 'abort-plan',
  CAPTURE: 'capture',
  NAME: 'name',
  TASK: 'task',
  ENVIRONMENT: 'environment',
  URDF_PATH: 'urdf-path',
  LOAD_URDF: 'load-urdf',
  BROWSE_URDF: 'browse-urdf',
  OPEN_FOLDER: 'open-folder',
  FOLDER_UP: 'folder-up',
  PICK_URDF: 'pick-urdf',
  CLOSE_PICKER: 'close-picker',
  SELECT_ROBOT: 'select-robot',
  ADD_ROBOT: 'add-robot',
  REMOVE_ROBOT: 'remove-robot',
  ROBOT_MODEL: 'robot-model',
  ROBOT_LABEL: 'robot-label',
  POSE: 'pose',
  ADD_STEP: 'add-step',
  ADD_SKILL: 'add-skill',
  DEVELOPER_MODE: 'developer-mode',
  SHOW_CHECKED_PATH: 'show-checked-path',
  NEW_FROM_TEMPLATE: 'new-from-template',
  REMOVE_STEP: 'remove-step',
  MOVE_STEP_UP: 'move-step-up',
  MOVE_STEP_DOWN: 'move-step-down',
  STEP_PARAMETER: 'step-parameter',
  USE_LIVE_POSE: 'use-live-pose',
  ADD_OBJECT: 'add-object',
  SCAN_SCENE: 'scan-scene',
  SYNC_OBJECTS: 'sync-objects',
  APPLY_SYNC: 'apply-sync',
  KEEP_OBJECTS: 'keep-objects',
  PICK_OBJECT: 'pick-object',
  SEARCH_OBJECTS: 'search-objects',
  OBJECT_GROUP: 'object-group',
  CLOSE_OBJECTS: 'close-objects',
  SELECT_OBJECT: 'select-object',
  REMOVE_OBJECT: 'remove-object',
  TURN_OBJECT: 'turn-object',
  CONSTRAINT_TEXT: 'constraint-text',
  ADD_CONSTRAINT: 'add-constraint',
  REMOVE_CONSTRAINT: 'remove-constraint',
  ATTACH_CONSTRAINT: 'attach-constraint',
  DETACH_CONSTRAINT: 'detach-constraint',
  FRAME: 'frame',
  TOGGLE_RUN: 'toggle-run',
  CONTINUE_FROM_RUN: 'continue-from-run',
  REPLACE_PLAN: 'replace-plan',
  KEEP_PLAN: 'keep-plan',
  SKIP_TO_FLOW: 'skip-to-flow',
  DESCRIBE_GOAL: 'describe-goal',
  CHOOSE_GOAL_EDITOR: 'choose-goal-editor',
  CLOSE_GOAL_EDITORS: 'close-goal-editors',
  GENERATE_PLAN: 'generate-plan',
  CANCEL_GOAL: 'cancel-goal',
  USE_GENERATED_PLAN: 'use-generated-plan',
  BACK_TO_GOAL: 'back-to-goal',
  REPLACE_WITH_GENERATED: 'replace-with-generated',
  KEEP_CURRENT_PLAN: 'keep-current-plan',
});

/**
 * The parts of a pose a person edits in number inputs: the input's `data-field`, its
 * label with the unit, and what it means as tooltip. Poses are given in the world
 * frame, whose origin is the environment's.
 */
export const PoseAxis = Object.freeze({
  X: Object.freeze({ field: 'x', label: 'x (m)', title: 'x in metres, world frame.' }),
  Y: Object.freeze({ field: 'y', label: 'y (m)', title: 'y in metres, world frame.' }),
  Z: Object.freeze({ field: 'z', label: 'z (m)', title: 'Height in metres, world frame.' }),
  YAW: Object.freeze({ field: 'yaw°', label: 'rotation (°)', title: 'Heading in degrees: 0° along x, 90° along y.' }),
});

/**
 * The position axes of a pose, in the order of its coordinates.
 */
export const POSITION_AXES = Object.freeze([PoseAxis.X, PoseAxis.Y, PoseAxis.Z]);

/**
 * The DOM events the builder listens to.
 */
export const DomEvent = Object.freeze({
  CLICK: 'click',
  CHANGE: 'change',
  INPUT: 'input',
  CLOSE: 'close',
  KEY_DOWN: 'keydown',
  MOUSE_DOWN: 'mousedown',
  BLUR: 'blur',
  DRAG_START: 'dragstart',
  DRAG_ENTER: 'dragenter',
  DRAG_OVER: 'dragover',
  DRAG_LEAVE: 'dragleave',
  DROP: 'drop',
  TOGGLE: 'toggle',
  BEFORE_UNLOAD: 'beforeunload',
});

/**
 * What a dragged palette entry carries, as `<kind>:<value>` in the drag's text.
 */
export const DragKind = Object.freeze({ STEP: 'step', SKILL: 'skill', CONSTRAINT: 'constraint' });

/**
 * The media type of a drag's text.
 */
export const DRAG_MEDIA_TYPE = 'text/plain';

/**
 * Separates a drag's kind from its value.
 */
const DRAG_SEPARATOR = ':';

// %% steady text

/**
 * Show a text in an element, writing it only when it changed: writing a text replaces
 * the element's text node, which drops a selection the person made in it, and the page
 * shows its state again at every poll.
 * @param {HTMLElement} element The element.
 * @param {string} text The text it shows.
 */
export function showText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

/**
 * Show children in an element, replacing its children only when the new ones differ
 * from them, so the text in them stays selectable across the polls that show it again.
 * @param {HTMLElement} parent The element.
 * @param {Array<HTMLElement>} children The children it shows.
 */
export function showChildren(parent, children) {
  const current = [...(parent.childNodes ?? parent.children)];
  if (current.length === children.length && children.every((child, index) => child.isEqualNode(current[index]))) return;
  parent.replaceChildren(...children);
}

/**
 * Children of an element that are dragged or clicked, with the listeners they own, shown
 * again only when they changed. The page shows itself again whenever a poll finds the
 * live world changed; a palette entry replaced between the press on it and the move
 * that starts the drag, or the release that clicks it, takes the drag or the click with
 * it, in Firefox and Chrome alike.
 */
export class SteadyChildren {
  /**
   * The element holding the children.
   * @type {HTMLElement}
   */
  #parent;

  /**
   * Owns the listeners of the shown children.
   * @type {Elements}
   */
  #shown;

  /**
   * @param {HTMLElement} parent The element holding the children.
   * @param {Document} document The document the children belong to.
   */
  constructor(parent, document) {
    this.#parent = parent;
    this.#shown = new Elements(document);
  }

  /**
   * Show the children `build` makes, unless the shown ones equal them: then the shown
   * ones stay, with their listeners, and the new ones' listeners are removed.
   * @param {function(Elements): Array<HTMLElement>} build Makes the children with the
   *   elements given, which own their listeners.
   */
  show(build) {
    const elements = new Elements(this.#shown.document);
    const children = build(elements);
    const current = [...this.#parent.children];
    if (current.length === children.length && children.every((child, index) => child.isEqualNode(current[index]))) {
      elements.dispose();
      return;
    }
    this.#shown.dispose();
    this.#shown = elements;
    this.#parent.replaceChildren(...children);
  }

  /**
   * Remove the listeners of the shown children.
   */
  dispose() {
    this.#shown.dispose();
  }
}

/**
 * The classes drop targets show while a drag is over them, which a comparison of what
 * an element shows leaves out.
 * @type {Set<string>}
 */
const DROP_HIGHLIGHTS = new Set();

/**
 * The tags of the elements whose state the person changes without changing an
 * attribute.
 */
const STATEFUL_TAGS = Object.freeze(['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON']);

/**
 * @param {HTMLElement} element An element.
 * @returns {Array<HTMLElement>} The element, if it is a control, and every control
 *   below it, in document order.
 */
function statefulIn(element) {
  const own = STATEFUL_TAGS.includes(element.tagName) ? [element] : [];
  return [...own, ...[...(element.children ?? [])].flatMap((child) => statefulIn(child))];
}

/**
 * @param {HTMLElement} shown An element shown.
 * @param {HTMLElement} built An element built to show in its place.
 * @returns {boolean} Whether both show the same: equal nodes, as `isEqualNode` compares
 *   them, whose controls also hold the same value, check, enabled state and title, which
 *   `isEqualNode` does not compare once a script set them.
 */
export function showsTheSame(shown, built) {
  // a drop target a drag rests over is highlighted only while it does
  const highlighted = [shown, ...(shown.findAll?.(() => true) ?? shown.querySelectorAll?.('*') ?? [])].flatMap((element) => [...DROP_HIGHLIGHTS].filter((name) => element.classList?.contains(name)).map((name) => [element, name]));
  for (const [element, name] of highlighted) element.classList.remove(name);
  const equal = shown.isEqualNode(built);
  for (const [element, name] of highlighted) element.classList.add(name);
  if (!equal) return false;
  const before = statefulIn(shown);
  const after = statefulIn(built);
  return before.length === after.length && before.every((control, index) => ['value', 'checked', 'disabled', 'title'].every((name) => control[name] === after[index][name]));
}

/**
 * Children of an element shown by key, each kept, with its listeners and the person's
 * focus, while it shows the same: the page shows itself again whenever the run or the
 * live world changes, and a child replaced between the press on it and the move that
 * starts a drag, or the release that clicks it, takes the drag or the click with it. Only
 * the children that changed are replaced, and the others stay in place.
 */
export class KeyedChildren {
  /**
   * The element holding the children.
   * @type {HTMLElement}
   */
  #parent;

  /**
   * The document the children belong to.
   * @type {Document}
   */
  #document;

  /**
   * The shown children with the elements owning their listeners, by key.
   * @type {Map<string, {element: HTMLElement, elements: Elements}>}
   */
  #shown = new Map();

  /**
   * @param {HTMLElement} parent The element holding the children.
   * @param {Document} document The document the children belong to.
   */
  constructor(parent, document) {
    this.#parent = parent;
    this.#document = document;
  }

  /**
   * Show the children the entries build, in order: a child whose key was shown and that
   * shows the same stays, and the new one's listeners are removed; any other replaces
   * the one shown under its key, whose listeners are removed.
   * @param {Array<{key: string, build: function(Elements): HTMLElement}>} entries Each
   *   child's key, unique among them, and what builds it with the elements given, which
   *   own its listeners; a build may answer an element the caller keeps, shown as it is.
   */
  show(entries) {
    const next = new Map();
    const children = entries.map(({ key, build }) => {
      const elements = new Elements(this.#document);
      const built = build(elements);
      const shown = this.#shown.get(key);
      if (shown && (shown.element === built || showsTheSame(shown.element, built))) {
        if (shown.elements !== elements) elements.dispose();
        next.set(key, shown);
        return shown.element;
      }
      next.set(key, { element: built, elements });
      return built;
    });
    for (const [key, shown] of this.#shown) if (next.get(key) !== shown) shown.elements.dispose();
    this.#shown = next;
    // the children not shown any more leave first, so a kept one is moved only when
    // the order changed: moving it would end a drag or the focus on it
    const parent = this.#parent;
    const wanted = new Set(children);
    for (const child of [...parent.children]) if (!wanted.has(child)) child.remove();
    children.forEach((child, index) => {
      if (parent.children[index] !== child) parent.insertBefore(child, parent.children[index] ?? null);
    });
  }

  /**
   * Remove the listeners of the shown children.
   */
  dispose() {
    for (const shown of this.#shown.values()) shown.elements.dispose();
    this.#shown.clear();
  }
}

// %% drags

export class DragText {
  /**
   * @param {string} kind A `DragKind` value.
   * @param {string} value What is dragged.
   * @returns {string} The drag's text.
   */
  static of(kind, value) {
    return `${kind}${DRAG_SEPARATOR}${value}`;
  }

  /**
   * @param {string} text A drag's text.
   * @param {string} kind A `DragKind` value.
   * @returns {string|null} The dragged value when the drag is of that kind, else null.
   */
  static valueOf(text, kind) {
    const prefix = `${kind}${DRAG_SEPARATOR}`;
    return text.startsWith(prefix) ? text.slice(prefix.length) : null;
  }
}

// %% elements

export class Elements {
  /**
   * The document the elements belong to.
   * @type {Document}
   */
  #document;

  /**
   * Every listener added, to remove them again.
   * @type {Array<[EventTarget, string, function(Event): void]>}
   */
  #listeners = [];

  /**
   * @param {Document} document The document the elements belong to.
   */
  constructor(document) {
    this.#document = document;
  }

  /**
   * @returns {Document} The document the elements belong to.
   */
  get document() {
    return this.#document;
  }

  /**
   * @param {string} tag The element's tag.
   * @param {string=} className Its classes.
   * @param {string=} text Its text, inserted as text, never as HTML.
   * @returns {HTMLElement} The element.
   */
  create(tag, className = '', text = '') {
    const element = this.#document.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  }

  /**
   * @param {string} text The button's text.
   * @param {string} action Its `PlanAction` value.
   * @param {function(): void} onClick Called on every click.
   * @returns {HTMLButtonElement} The button.
   */
  button(text, action, onClick) {
    const button = this.create('button', '', text);
    button.type = 'button';
    button.dataset.action = action;
    this.listen(button, DomEvent.CLICK, onClick);
    return button;
  }

  /**
   * @param {string} type The input's type.
   * @param {string} action Its `PlanAction` value.
   * @param {function(): void} onChange Called when the person commits a change.
   * @returns {HTMLInputElement} The input.
   */
  input(type, action, onChange) {
    const input = this.create('input');
    input.type = type;
    input.dataset.action = action;
    this.listen(input, DomEvent.CHANGE, onChange);
    return input;
  }

  /**
   * @param {string} action The select's `PlanAction` value.
   * @param {Array<{value: string, label: string}>} options The options, in order.
   * @param {string} value The value selected, if an option has it.
   * @param {function(string): void} onChange Called with the picked value.
   * @returns {HTMLSelectElement} The select.
   */
  select(action, options, value, onChange) {
    const select = this.create('select');
    select.dataset.action = action;
    this.options(select, options, value);
    this.listen(select, DomEvent.CHANGE, () => onChange(select.value));
    return select;
  }

  /**
   * Replace a select's options.
   * @param {HTMLSelectElement} select The select.
   * @param {Array<{value: string, label: string}>} options The options, in order.
   * @param {string} value The value to keep selected, if an option has it.
   */
  options(select, options, value) {
    select.replaceChildren(
      ...options.map((option) => {
        const element = this.create('option', '', option.label);
        element.value = option.value;
        return element;
      }),
    );
    select.value = options.some((option) => option.value === value) ? value : (options[0]?.value ?? '');
  }

  /**
   * @param {string} text The label's text.
   * @param {HTMLElement} control The labelled control.
   * @param {string=} className The label's classes.
   * @returns {HTMLLabelElement} The label holding its text and the control.
   */
  label(text, control, className = '') {
    const label = this.create('label', className);
    label.append(this.create('span', '', text), control);
    return label;
  }

  /**
   * @param {{field: string, label: string, title: string}} axis The `PoseAxis` the
   *   input edits.
   * @param {number} value The number shown.
   * @param {string} action Its `PlanAction` value.
   * @param {function(number): void} onChange Called with a finite committed number.
   * @returns {HTMLLabelElement} The number input, labelled with the axis and its unit,
   *   what the axis means as tooltip.
   */
  number(axis, value, action, onChange) {
    const input = this.input('number', action, () => {
      const number = Number(input.value);
      if (input.value !== '' && Number.isFinite(number)) onChange(number);
    });
    input.value = String(value);
    input.step = 'any';
    input.dataset.field = axis.field;
    const label = this.label(axis.label, input, 'number');
    label.title = axis.title;
    return label;
  }

  /**
   * @param {Array<number>|undefined} pose A pose, or undefined for none yet.
   * @param {function(Array<number>): void} onChange Called with the edited pose.
   * @param {boolean} marker Whether the pose is a marker's, whose height follows the
   *   surface below it, so only its position on the surface and its heading are edited.
   * @returns {HTMLElement} The controls of the pose's position and heading.
   */
  poseRow(pose, onChange, marker = false) {
    const target = pose ?? PlanPose.of(0, 0, 0, 0);
    const position = PlanPose.position(target);
    const row = this.create('div', 'pose-row');
    if (marker) row.dataset.marker = 'true';
    const coordinates = (marker ? [PoseAxis.X, PoseAxis.Y] : POSITION_AXES).map((axis, index) =>
      this.number(axis, position[index], PlanAction.POSE, (value) => {
        const moved = [...position];
        moved[index] = value;
        onChange(PlanPose.moved(target, moved));
      }),
    );
    const heading = this.number(PoseAxis.YAW, PlanPose.degrees(PlanPose.yaw(target)), PlanAction.POSE, (value) => onChange(PlanPose.turned(target, PlanPose.radians(value))));
    row.append(...coordinates, heading);
    return row;
  }

  /**
   * @param {HTMLElement} element An element a palette entry can be dragged from.
   * @param {string} text The drag's text, see `DragText`.
   */
  draggable(element, text) {
    element.draggable = true;
    this.listen(element, DomEvent.DRAG_START, (event) => event.dataTransfer?.setData(DRAG_MEDIA_TYPE, text));
  }

  /**
   * @param {HTMLElement} element An element palette entries can be dropped on.
   * @param {string} highlight The class shown while a drag is over it.
   * @param {function(string, Event): void} onDrop Called with the drag's text.
   */
  dropTarget(element, highlight, onDrop) {
    this.#listenToDrops(element, highlight, onDrop, (type, listener) => this.listen(element, type, listener));
  }

  /**
   * A drop target that a render replaces while a drag rests over it: Chrome keeps
   * sending that drag's `dragover` and `drop` to the replaced element until the pointer
   * moves, so its listeners stay with it rather than being removed by `dispose`, and
   * leave with the element.
   * @param {HTMLElement} element An element palette entries can be dropped on.
   * @param {string} highlight The class shown while a drag is over it.
   * @param {function(string, Event): void} onDrop Called with the drag's text.
   */
  lastingDropTarget(element, highlight, onDrop) {
    this.#listenToDrops(element, highlight, onDrop, (type, listener) => element.addEventListener(type, listener));
  }

  /**
   * @param {HTMLElement} element An element palette entries can be dropped on.
   * @param {string} highlight The class shown while a drag is over it.
   * @param {function(string, Event): void} onDrop Called with the drag's text.
   * @param {function(string, function(Event): void): void} listen Adds a listener to
   *   the element.
   */
  #listenToDrops(element, highlight, onDrop, listen) {
    DROP_HIGHLIGHTS.add(highlight);
    // taking the drag as it enters, not only at its next dragover, lets a release in
    // between drop, as on an element a render just put under the pointer
    const accept = (event) => {
      event.preventDefault();
      element.classList.add(highlight);
    };
    listen(DomEvent.DRAG_ENTER, accept);
    listen(DomEvent.DRAG_OVER, accept);
    listen(DomEvent.DRAG_LEAVE, () => element.classList.remove(highlight));
    listen(DomEvent.DROP, (event) => {
      event.preventDefault();
      event.stopPropagation?.();
      element.classList.remove(highlight);
      onDrop(event.dataTransfer?.getData(DRAG_MEDIA_TYPE) ?? '', event);
    });
  }

  /**
   * @param {EventTarget} target What to listen on.
   * @param {string} type The event type.
   * @param {function(Event): void} listener The listener.
   */
  listen(target, type, listener) {
    target.addEventListener(type, listener);
    this.#listeners.push([target, type, listener]);
  }

  /**
   * Remove every listener added.
   */
  dispose() {
    for (const [target, type, listener] of this.#listeners) target.removeEventListener(type, listener);
    this.#listeners = [];
  }
}
