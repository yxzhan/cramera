/**
 * The goal mode: a goal editor at work in the plan builder's own 3D view. The mode
 * shows a bar with the editor's title, *Generate plan* and *Cancel*, and a side area the
 * editor fills with its controls. Generating previews the plan the editor's generator
 * built; using it asks before it replaces a plan that has steps.
 *
 * The editor is a browser module exporting `openGoalEditor(context)`, which answers a
 * session `{goal(), close()}`; `goal()` answers the goal (or a promise of it) in the
 * editor's own vocabulary, which its generator reads. The context is a
 * {@link GoalEditorContext}.
 */

import { GeneratedPlanKey, GoalEditorKey, PlanKey, PlannedRobotKey } from '../../../protocol.js';
import { Elements, PlanAction } from './elements.js';

/**
 * The mode's steady texts.
 */
export const GoalModeText = Object.freeze({
  DESCRIBE: 'Describe the goal',
  GENERATE: 'Generate plan',
  CANCEL: 'Cancel',
  USE: 'Use this plan',
  BACK: 'Back to the goal',
  REPLACE: 'Replace',
  KEEP: 'Keep the current plan',
  REPLACE_QUESTION: 'Replace the current plan?',
  LOADING: (title) => `Opening ${title}…`,
  GENERATING: 'Generating the plan…',
  PREVIEW: (steps) => `Preview: ${steps} ${steps === 1 ? 'step' : 'steps'}. Use this plan, then simulate it.`,
  REPLACE_DETAIL: (steps) => `It has ${steps} ${steps === 1 ? 'step' : 'steps'}; Undo brings it back.`,
  PREVIEW_HEADING: 'What the robot will do',
  NO_START: (message) => `The goal editor could not start: ${message}`,
  NO_PLAN: (message) => `No plan was generated: ${message}`,
});

/**
 * Where the mode stands.
 */
export const GoalPhase = Object.freeze({
  LOADING: 'loading',
  EDITING: 'editing',
  GENERATING: 'generating',
  PREVIEW: 'preview',
  CONFIRMING: 'confirming',
  FAILED: 'failed',
});

/**
 * How a status text reads.
 */
export const GoalTone = Object.freeze({ IDLE: 'idle', ERROR: 'error' });

/**
 * @param {Object} plan A plan document.
 * @returns {number} How many steps its robots take together.
 */
export function stepCount(plan) {
  return (plan[PlanKey.ROBOTS] ?? []).reduce((total, robot) => total + (robot[PlannedRobotKey.STEPS] ?? []).length, 0);
}

// %% the scene as an editor sees it

/**
 * The plan builder's 3D view as a goal editor uses it: what it draws, where it looks,
 * and the presses and drags on its markers.
 */
export class GoalScene {
  /**
   * What the editor draws, or null to draw the plan as it stands.
   * @type {{view: Object, overlay: (Object|undefined)}|null}
   */
  drawn = null;

  /**
   * Told a marker picked or let go of nothing: `(selection)`.
   * @type {function(Object|null): void}
   */
  picked = () => {};

  /**
   * Told a marker let go where it was dragged: `(selection, pose)`.
   * @type {function(Object, Array<number>): void}
   */
  placed = () => {};

  /**
   * Asked where a dragged marker rests: `(selection, pose)` answers
   * `{pose, reachable}` or null to leave it where the pointer is.
   * @type {function(Object, Array<number>): (Object|null)}
   */
  moving = () => null;

  /**
   * @param {{redraw: function(): void, frameOn: function(Object, Array<number>=): void, select: function(Object|null): void}} view
   *   The page's 3D view: draws again, looks at a box, picks a marker.
   */
  constructor(view) {
    /**
     * The page's 3D view.
     * @type {{redraw: function(): void, frameOn: function(Object, Array<number>=): void, select: function(Object|null): void}}
     */
    this.view = view;
  }

  /**
   * Draw a plan-shaped view instead of the plan: an object answering `activeRobot()`,
   * `robots()`, `objects()`, `steps()` and `targets(step)` as a plan state does.
   * @param {Object} view The view.
   * @param {Object=} overlay A `SceneOverlay`, such as zones of the editor's own.
   */
  show(view, overlay = undefined) {
    this.drawn = { view, overlay };
    this.view.redraw();
  }

  /**
   * Draw the plan as it stands again.
   */
  showPlan() {
    this.drawn = null;
    this.view.redraw();
  }

  /**
   * @param {{min: Array<number>, max: Array<number>}} bounds The box to look at.
   * @param {Array<number>=} direction Where from the camera looks at it, as a direction
   *   from the box's centre; the view's usual one by default.
   */
  frameOn(bounds, direction = undefined) {
    this.view.frameOn(bounds, direction);
  }

  /**
   * @param {Object|null} selection The marker to pick, or null for none.
   */
  select(selection) {
    this.view.select(selection);
  }

  /**
   * @param {function(Object|null): void} listener Told the marker pressed.
   */
  onPick(listener) {
    this.picked = listener;
  }

  /**
   * @param {function(Object, Array<number>): void} listener Told a marker let go.
   */
  onPlace(listener) {
    this.placed = listener;
  }

  /**
   * @param {function(Object, Array<number>): (Object|null)} listener Asked where a
   *   dragged marker rests.
   */
  onMove(listener) {
    this.moving = listener;
  }
}

/**
 * What a goal editor's `openGoalEditor(context)` receives.
 */
export class GoalEditorContext {
  /**
   * @param {Object} parts The parts, by name: `document`, `side` (the element for the
   *   editor's controls), `plan` (a copy of the plan the goal starts from), `profile`
   *   (the robot profile, or null), `objectModels` (the catalog's object models),
   *   `scene` (a {@link GoalScene}), `sdk` (the plugin SDK), `ask(route, body)` (posts
   *   to one of the editor's own routes), `setReady(ready, hint)`, `status(text, tone)`
   *   and `generate()`.
   */
  constructor(parts) {
    /** @type {Document} */
    this.document = parts.document;
    /**
     * The element the editor puts its controls in, such as a text field.
     * @type {HTMLElement}
     */
    this.side = parts.side;
    /**
     * A copy of the plan the goal starts from; the plan itself does not change while the
     * mode is open.
     * @type {Object}
     */
    this.plan = parts.plan;
    /**
     * The robot profile, with its skills and zones, or null.
     * @type {Object|null}
     */
    this.profile = parts.profile;
    /**
     * The catalog's object models.
     * @type {Array<Object>}
     */
    this.objectModels = parts.objectModels;
    /**
     * The 3D view.
     * @type {GoalScene}
     */
    this.scene = parts.scene;
    /**
     * The plugin SDK, `/sdk/v1/index.js`: the protocol's keys, `SceneOverlay`,
     * `MarkerKind` and the rest.
     * @type {Object}
     */
    this.sdk = parts.sdk;
    /**
     * Posts a body to one of the editor's own routes and answers the decoded answer; it
     * rejects with the server's message.
     * @type {function(string, *): Promise<*>}
     */
    this.ask = parts.ask;
    /**
     * Says whether *Generate plan* may be pressed, and if not, why.
     * @type {function(boolean, string=): void}
     */
    this.setReady = parts.setReady;
    /**
     * Shows a line in the mode's bar, such as progress or an error: `(text, tone)` with
     * a `GoalTone`.
     * @type {function(string, string=): void}
     */
    this.status = parts.status;
    /**
     * Generates the plan, as *Generate plan* does, such as on Enter in a text field.
     * @type {function(): Promise<void>}
     */
    this.generate = parts.generate;
  }
}

// %% mode

export class GoalMode {
  /**
   * Where the mode stands.
   * @type {string}
   */
  phase = GoalPhase.LOADING;

  /**
   * The plan the generator built, once generated.
   * @type {Object|null}
   */
  generated = null;

  /**
   * The editor's session, once opened.
   * @type {{goal: function(): *, close: function(): void}|null}
   */
  #session = null;

  /**
   * Counts generations, so an answer arriving after Cancel or Back is dropped.
   * @type {number}
   */
  #generation = 0;

  /**
   * Whether the editor lets *Generate plan* be pressed.
   * @type {boolean}
   */
  #ready = true;

  /**
   * Why the editor does not let *Generate plan* be pressed.
   * @type {string}
   */
  #hint = '';

  /**
   * @type {Elements}
   */
  #elements;

  /**
   * @type {Object}
   */
  #parts = {};

  /**
   * @param {Object} parts The parts, by name: `document`, `editor` (the
   *   `GoalEditorDeclaration`), `plan` (the plan document as it stands), `profile`,
   *   `objectModels`, `sdk`, `load` (imports the editor's module), `generate(identity,
   *   goal, plan)`, `ask(identity, route, body)`, `view` (the 3D view, see
   *   {@link GoalScene}), `accept(plan, summary)` (replaces the plan) and `cancel()`
   *   (leaves the mode).
   */
  constructor(parts) {
    this.editor = parts.editor;
    this.plan = structuredClone(parts.plan);
    this.scene = new GoalScene(parts.view);
    this.#elements = new Elements(parts.document);
    this.#parts = { ...parts };
    this.#build();
  }

  /**
   * The mode's bar.
   * @type {HTMLElement}
   */
  get bar() {
    return this.#parts.bar;
  }

  /**
   * The mode's side area: the editor's controls, or the preview's summary.
   * @type {HTMLElement}
   */
  get side() {
    return this.#parts.side;
  }

  /**
   * @returns {{view: Object, overlay: (Object|undefined)}|{plan: Object}|null} What the
   *   3D view draws: the editor's view, which in the preview shows the goal the plan
   *   reaches; the previewed plan where the editor draws nothing; or the plan as it
   *   stands.
   */
  shown() {
    const previewing = [GoalPhase.PREVIEW, GoalPhase.CONFIRMING].includes(this.phase);
    if (previewing && this.scene.drawn === null) return { plan: this.generated[GeneratedPlanKey.PLAN] };
    return this.scene.drawn;
  }

  /**
   * Load the editor's module and open it on the side area.
   * @returns {Promise<void>} Settles once the editor is open or has failed to open.
   */
  async start() {
    const parts = this.#parts;
    this.#show();
    // the page's boundary for an editor it cannot load or open: the bar says why and
    // the person cancels the mode, as the console is told
    try {
      const module = await parts.load();
      this.phase = GoalPhase.EDITING;
      this.#status('');
      this.#session = module.openGoalEditor(new GoalEditorContext({
        document: parts.document,
        side: parts.editorArea,
        plan: structuredClone(this.plan),
        profile: parts.profile,
        objectModels: parts.objectModels,
        scene: this.scene,
        sdk: parts.sdk,
        ask: (route, body) => parts.ask(this.editor[GoalEditorKey.IDENTITY], route, body),
        setReady: (ready, hint = '') => this.#setReady(ready, hint),
        status: (text, tone = GoalTone.IDLE) => this.#status(text, tone),
        generate: () => this.generate(),
      }));
    } catch (error) {
      console.error(`The goal editor ${this.editor[GoalEditorKey.IDENTITY]} could not start:`, error);
      this.phase = GoalPhase.FAILED;
      this.#status(GoalModeText.NO_START(error.message), GoalTone.ERROR);
    }
    this.#show();
  }

  /**
   * Generate the plan from the editor's goal and preview it.
   * @returns {Promise<void>} Settles once the preview shows or the generation failed.
   */
  async generate() {
    if (this.phase !== GoalPhase.EDITING || !this.#ready) return;
    const generation = ++this.#generation;
    this.phase = GoalPhase.GENERATING;
    this.#status(GoalModeText.GENERATING);
    this.#show();
    const identity = this.editor[GoalEditorKey.IDENTITY];
    let generated;
    // the page's boundary for a generator that fails or refuses the goal: the bar
    // shows its message and the goal stays as the person left it
    try {
      generated = await this.#parts.generate(identity, await this.#session.goal(), this.plan);
    } catch (error) {
      if (generation !== this.#generation) return;
      console.warn(`The goal editor ${identity} generated no plan:`, error);
      this.phase = GoalPhase.EDITING;
      this.#status(GoalModeText.NO_PLAN(error.message), GoalTone.ERROR);
      this.#show();
      return;
    }
    if (generation !== this.#generation) return;
    this.generated = generated;
    this.phase = GoalPhase.PREVIEW;
    this.#status(GoalModeText.PREVIEW(stepCount(generated[GeneratedPlanKey.PLAN])));
    this.#show();
    this.scene.view.redraw();
  }

  /**
   * Leave the preview for the goal as the person left it.
   */
  back() {
    if (this.phase !== GoalPhase.PREVIEW) return;
    this.#generation += 1;
    this.phase = GoalPhase.EDITING;
    this.#status('');
    this.#show();
    this.scene.view.redraw();
  }

  /**
   * Use the previewed plan: at once for a plan without steps, else once confirmed.
   */
  use() {
    if (this.phase !== GoalPhase.PREVIEW) return;
    if (stepCount(this.plan) === 0) {
      this.replace();
      return;
    }
    this.phase = GoalPhase.CONFIRMING;
    this.#show();
    this.#parts.keep.focus();
  }

  /**
   * Go back to the preview without replacing the plan.
   */
  keep() {
    if (this.phase !== GoalPhase.CONFIRMING) return;
    this.phase = GoalPhase.PREVIEW;
    this.#show();
  }

  /**
   * Replace the plan with the previewed one and leave the mode.
   */
  replace() {
    if (![GoalPhase.PREVIEW, GoalPhase.CONFIRMING].includes(this.phase)) return;
    const generated = this.generated;
    this.close();
    this.#parts.accept(generated[GeneratedPlanKey.PLAN], generated[GeneratedPlanKey.SUMMARY] ?? []);
  }

  /**
   * Leave the mode without changing the plan.
   */
  cancel() {
    this.close();
    this.#parts.cancel();
  }

  /**
   * Close the editor and drop a generation still running.
   */
  close() {
    this.#generation += 1;
    const session = this.#session;
    this.#session = null;
    session?.close();
    this.#elements.dispose();
  }

  // %% the bar and the side area

  #build() {
    const elements = this.#elements;
    const parts = this.#parts;
    parts.bar = elements.create('div', 'goal-bar');
    parts.bar.setAttribute('role', 'toolbar');
    parts.bar.setAttribute('aria-label', this.editor[GoalEditorKey.TITLE]);
    parts.title = elements.create('strong', 'goal-title', this.editor[GoalEditorKey.TITLE]);
    parts.status = elements.create('span', 'goal-status');
    parts.status.setAttribute('role', 'status');
    parts.question = elements.create('span', 'goal-question');
    parts.question.setAttribute('role', 'alert');
    parts.question.append(elements.create('strong', '', GoalModeText.REPLACE_QUESTION), elements.create('span', '', GoalModeText.REPLACE_DETAIL(stepCount(this.plan))));
    parts.generateButton = elements.button(GoalModeText.GENERATE, PlanAction.GENERATE_PLAN, () => this.generate());
    parts.generateButton.classList.add('primary');
    parts.use = elements.button(GoalModeText.USE, PlanAction.USE_GENERATED_PLAN, () => this.use());
    parts.use.classList.add('primary');
    parts.back = elements.button(GoalModeText.BACK, PlanAction.BACK_TO_GOAL, () => this.back());
    parts.keep = elements.button(GoalModeText.KEEP, PlanAction.KEEP_CURRENT_PLAN, () => this.keep());
    parts.replaceButton = elements.button(GoalModeText.REPLACE, PlanAction.REPLACE_WITH_GENERATED, () => this.replace());
    parts.replaceButton.classList.add('primary');
    parts.cancelButton = elements.button(GoalModeText.CANCEL, PlanAction.CANCEL_GOAL, () => this.cancel());
    const actions = elements.create('div', 'goal-actions');
    actions.append(parts.question, parts.keep, parts.replaceButton, parts.back, parts.use, parts.generateButton, parts.cancelButton);
    parts.bar.append(parts.title, parts.status, actions);
    parts.side = elements.create('aside', 'builder-side goal-side');
    parts.editorArea = elements.create('div', 'goal-editor');
    parts.preview = elements.create('section', 'goal-preview');
    parts.summary = elements.create('ol', 'goal-summary');
    parts.preview.append(elements.create('h2', '', GoalModeText.PREVIEW_HEADING), parts.summary);
    parts.side.append(parts.editorArea, parts.preview);
  }

  /**
   * Show the buttons and areas of the phase.
   */
  #show() {
    const parts = this.#parts;
    const phase = this.phase;
    const previewing = [GoalPhase.PREVIEW, GoalPhase.CONFIRMING].includes(phase);
    parts.generateButton.hidden = previewing;
    parts.generateButton.disabled = phase !== GoalPhase.EDITING || !this.#ready;
    parts.generateButton.title = phase === GoalPhase.EDITING && !this.#ready ? this.#hint : '';
    parts.use.hidden = phase !== GoalPhase.PREVIEW;
    parts.back.hidden = phase !== GoalPhase.PREVIEW;
    parts.question.hidden = phase !== GoalPhase.CONFIRMING;
    parts.keep.hidden = phase !== GoalPhase.CONFIRMING;
    parts.replaceButton.hidden = phase !== GoalPhase.CONFIRMING;
    parts.editorArea.hidden = previewing;
    parts.preview.hidden = !previewing;
    parts.bar.dataset.phase = phase;
    if (phase === GoalPhase.LOADING) this.#status(GoalModeText.LOADING(this.editor[GoalEditorKey.TITLE]));
    if (previewing) {
      parts.summary.replaceChildren(...(this.generated[GeneratedPlanKey.SUMMARY] ?? []).map((line) => this.#elements.create('li', '', line)));
    }
  }

  /**
   * @param {boolean} ready Whether *Generate plan* may be pressed.
   * @param {string} hint Why not.
   */
  #setReady(ready, hint) {
    this.#ready = ready;
    this.#hint = hint;
    this.#show();
  }

  /**
   * @param {string} text The bar's status line.
   * @param {string} tone A `GoalTone`.
   */
  #status(text, tone = GoalTone.IDLE) {
    this.#parts.status.textContent = text;
    this.#parts.status.dataset.tone = tone;
  }
}
