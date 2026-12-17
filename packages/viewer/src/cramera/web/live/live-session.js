/**
 * A connection to a live publisher: polls its information, state, plan, statechart,
 * recording, the events its detectors saw, its debug markers and its collision checks,
 * keeps only the newest answers, and reports them to the application. Where the viewer's
 * update stream follows the publisher, the session takes each part from the stream as
 * it changes and asks for nothing while the stream is open. A session waiting for a
 * robot task follows only a run of it.
 */

import { isRobotTask } from '../core/robot-task.js';
import { RequestFailed } from '../core/viewer-api.js';
import { Capability, CollisionChecksKey, LiveInfoKey, LiveRoute, LiveSceneKey, LiveStateKey, MarkerOverlayKey, ViewerEvent } from '../protocol.js';
import { StreamState, liveTopic } from '../core/updates.js';

/**
 * How often each part of the publisher is polled, in milliseconds.
 */
export const PollInterval = Object.freeze({ INFO: 1000, STATE: 100, PLAN: 500, RECORDING: 1000, RESOLUTIONS: 400, QUERY_STEPS: 250, DETECTED_EVENTS: 500, MARKER_TOPICS: 2000 });

/**
 * How often each part is polled while the world rests, in milliseconds: a world whose
 * state did not change for `REST_AFTER` is asked rarely, and at the full rate again as
 * soon as a poll of its state sees it change.
 */
export const IdleInterval = Object.freeze({ INFO: 2000, STATE: 1000, PLAN: 2000, RECORDING: 2000, RESOLUTIONS: 2000, QUERY_STEPS: 2000, DETECTED_EVENTS: 2000, MARKER_TOPICS: 5000 });

/**
 * How long, in milliseconds, the world's state must stay unchanged before it rests.
 */
export const REST_AFTER = 2000;

/**
 * How long a read may take before the publisher counts as busy, in milliseconds: a
 * little longer than the viewer's relay waits, so a relayed read hears the relay say so,
 * and a request that never settles does not keep its route from being polled again.
 */
export const READ_TIMEOUT = 35000;

/**
 * The status the viewer's relay answers with when the publisher took a request but did
 * not answer it in time.
 */
const GATEWAY_TIMEOUT = 504;

/**
 * What a read returns when the publisher is there but did not answer in time.
 */
const BUSY = Symbol('busy');

/**
 * @param {Error} error Why a read failed.
 * @returns {boolean} Whether the publisher took the request but did not answer it in
 *   time, as opposed to not being there.
 */
function isBusy(error) {
  return (error instanceof RequestFailed && error.status === GATEWAY_TIMEOUT) || error?.name === 'TimeoutError';
}

// %% callbacks

/**
 * What a session reports to.
 */
export class LiveListener {
  /**
   * @param {function(string): void} showScene Shows the bundle of the publisher's world.
   * @param {function(Object): void} showState Applies a new world state.
   * @param {function(Object): void} showPlan Shows the executing plan.
   * @param {function(Object): void} showStatechart Shows the ticked statechart.
   * @param {function(Object): void} showRecording Shows the recording's status.
   * @param {function(Object): void} showResolutions Shows how the plans' open parts were
   *   resolved.
   * @param {function(Object): void} showQuerySteps Shows the queries the process asked.
   * @param {function(): number|null} shownRevision The revision of the query steps
   *   shown, so only a newer one is read whole.
   * @param {function(Object): void} showDetectedEvents Shows the events the detectors
   *   saw so far.
   * @param {function(Object): void} showMarkers Draws a new marker overlay.
   * @param {function(Object): void} showMarkerTopics Shows the marker topics read and on
   *   offer.
   * @param {function(boolean): void} showBusy Says whether the publisher took the
   *   request for its information but did not answer it in time.
   * @param {function(Object): void} showOtherRun Shows that the publisher runs another
   *   robot task than the one the session waits for, given the publisher's information.
   * @param {function(Object): void} showCollisionChecks Draws new collision checks.
   */
  constructor(showScene, showState, showPlan, showStatechart, showRecording, showResolutions = () => {}, showQuerySteps = () => {}, shownRevision = () => null, showDetectedEvents = () => {}, showMarkers = () => {}, showMarkerTopics = () => {}, showBusy = () => {}, showOtherRun = () => {}, showCollisionChecks = () => {}) {
    /**
     * Shows the bundle of the publisher's world.
     * @type {function(string): void}
     */
    this.showScene = showScene;
    /**
     * Applies a new world state.
     * @type {function(Object): void}
     */
    this.showState = showState;
    /**
     * Shows the executing plan.
     * @type {function(Object): void}
     */
    this.showPlan = showPlan;
    /**
     * Shows the ticked statechart.
     * @type {function(Object): void}
     */
    this.showStatechart = showStatechart;
    /**
     * Shows the recording's status.
     * @type {function(Object): void}
     */
    this.showRecording = showRecording;
    /**
     * Shows how the plans' open parts were resolved.
     * @type {function(Object): void}
     */
    this.showResolutions = showResolutions;
    /**
     * Shows the queries the process asked.
     * @type {function(Object): void}
     */
    this.showQuerySteps = showQuerySteps;
    /**
     * The revision of the query steps shown.
     * @type {function(): number|null}
     */
    this.shownRevision = shownRevision;
    /**
     * Shows the events the detectors saw so far.
     * @type {function(Object): void}
     */
    this.showDetectedEvents = showDetectedEvents;
    /**
     * Draws a new marker overlay.
     * @type {function(Object): void}
     */
    this.showMarkers = showMarkers;
    /**
     * Shows the marker topics read and on offer.
     * @type {function(Object): void}
     */
    this.showMarkerTopics = showMarkerTopics;
    /**
     * Says whether the publisher is busy.
     * @type {function(boolean): void}
     */
    this.showBusy = showBusy;
    /**
     * Shows that the publisher runs another robot task than the one waited for.
     * @type {function(Object): void}
     */
    this.showOtherRun = showOtherRun;
    /**
     * Draws new collision checks.
     * @type {function(Object): void}
     */
    this.showCollisionChecks = showCollisionChecks;
  }
}

/**
 * The parts the session follows in the update stream, each with the reads it makes of
 * the publisher; a part that arrives runs that read again.
 */
const STREAMED_PARTS = Object.freeze({
  [LiveRoute.INFO]: (session) => session.pollInfo(),
  [LiveRoute.STATE]: (session) => session.pollState(),
  [LiveRoute.PLAN]: (session) => session.pollPlan(),
  [LiveRoute.STATECHART]: (session) => session.pollPlan(),
  [LiveRoute.RECORDING]: (session) => session.pollRecording(),
  [LiveRoute.RESOLUTIONS]: (session) => session.pollResolutions(),
  [LiveRoute.QUERY_STEPS]: (session) => session.pollQuerySteps(),
  [LiveRoute.DETECTED_EVENTS]: (session) => session.pollDetectedEvents(),
  [LiveRoute.MARKER_TOPICS]: (session) => session.pollMarkerTopics(),
});

// %% session

export class LiveSession {
  /**
   * The publisher's routes.
   * @type {import('./live-client.js').LiveClient}
   */
  client;

  /**
   * Starts and stops timers; `window` in the browser.
   * @type {{setInterval: Function, clearInterval: Function}}
   */
  #timers;

  /**
   * The bus connection changes are published on.
   * @type {import('../core/event-bus.js').EventBus}
   */
  #bus;

  /**
   * What the session reports to.
   * @type {LiveListener}
   */
  #listener;

  /**
   * The running timers.
   * @type {Array<number>}
   */
  #intervals = [];

  /**
   * The viewer's update stream of the publisher, or null to poll it.
   * @type {import('../core/updates.js').UpdateStream|null}
   */
  #updates = null;

  /**
   * The prefix of the publisher's topics in the update stream.
   * @type {string}
   */
  #topicPrefix = '';

  /**
   * Whether the session runs, between `start` and `stop`.
   * @type {boolean}
   */
  #running = false;

  /**
   * The routes a part arrived for while their read was in flight, read again once it
   * answered.
   * @type {Set<string>}
   */
  #arrived = new Set();

  /**
   * The publisher's last information, or null while it does not answer.
   * @type {Object|null}
   */
  info = null;

  /**
   * Whether the publisher took the last request for its information but did not answer
   * it in time: it is there, but busy, and a connection stays up meanwhile.
   * @type {boolean}
   */
  busy = false;

  /**
   * The bundle signature whose scene is shown.
   * @type {string|null}
   */
  #shownSignature = null;

  /**
   * The newest state applied.
   * @type {number}
   */
  #sequenceNumber = -1;

  /**
   * Whether the publisher's scene is shown, so states can be applied.
   * @type {boolean}
   */
  #sceneShown = false;

  /**
   * The version of the marker overlay drawn, or null before one is.
   * @type {number|null}
   */
  #markersVersion = null;

  /**
   * The version of the collision checks drawn, or null before any are.
   * @type {number|null}
   */
  #collisionChecksVersion = null;

  /**
   * The requests in flight, by route, so a slow answer is not overtaken.
   * @type {Set<string>}
   */
  #pending = new Set();

  /**
   * When the world last changed, connected or was shown, by the session's clock.
   * @type {number}
   */
  #changedAt = 0;

  /**
   * When each part was last polled, by its `PollInterval` name.
   * @type {Map<string, number>}
   */
  #polledAt = new Map();

  /**
   * The session's clock, in milliseconds.
   * @type {function(): number}
   */
  #clock;

  /**
   * The robot task whose run the session follows, by `RobotTaskKey`, or null to follow
   * whatever runs.
   * @type {Object|null}
   */
  #wanted;

  /**
   * @param {import('./live-client.js').LiveClient} client The publisher's routes.
   * @param {{setInterval: Function, clearInterval: Function}} timers Starts and stops timers.
   * @param {import('../core/event-bus.js').EventBus} bus The bus connection changes are published on.
   * @param {LiveListener} listener What the session reports to.
   * @param {function(): number} clock The time in milliseconds.
   * @param {import('../core/updates.js').UpdateStream|null} updates The viewer's update
   *   stream of the publisher, or null to poll it.
   * @param {string} topicPrefix The prefix of the publisher's topics in the stream,
   *   such as `TopicPrefix.LIVE`.
   * @param {Object|null} wanted The robot task whose run to follow, by `RobotTaskKey`, or
   *   null to follow whatever runs.
   */
  constructor(client, timers, bus, listener, clock = () => Date.now(), updates = null, topicPrefix = '', wanted = null) {
    this.client = client;
    this.#timers = timers;
    this.#bus = bus;
    this.#listener = listener;
    this.#wanted = wanted;
    this.#clock = clock;
    this.#updates = updates;
    this.#topicPrefix = topicPrefix;
    if (!updates) return;
    for (const [route, read] of Object.entries(STREAMED_PARTS)) updates.on(liveTopic(topicPrefix, route), () => this.#arrive(route, read));
    updates.onState((state) => {
      if (!this.#running) return;
      if (state === StreamState.OPEN) this.#stopTimers();
      else if (this.#intervals.length === 0) this.#startTimers();
    });
  }

  /**
   * Start following the publisher: by the update stream, and by polling while the
   * stream is not open.
   */
  start() {
    this.stop();
    this.#running = true;
    this.#changed();
    if (this.#updates) {
      this.#updates.follow(Object.keys(STREAMED_PARTS).map((route) => liveTopic(this.#topicPrefix, route)));
      this.#updates.start();
    }
    if (!this.#updates?.open && this.#intervals.length === 0) this.#startTimers();
    this.pollInfo();
  }

  #startTimers() {
    this.#every('INFO', () => this.pollInfo());
    this.#every('STATE', () => this.pollState());
    this.#every('PLAN', () => this.pollPlan());
    this.#every('RECORDING', () => this.pollRecording());
    this.#every('RESOLUTIONS', () => this.pollResolutions());
    this.#every('QUERY_STEPS', () => this.pollQuerySteps());
    this.#every('DETECTED_EVENTS', () => this.pollDetectedEvents());
    this.#every('MARKER_TOPICS', () => this.pollMarkerTopics());
  }

  #stopTimers() {
    for (const interval of this.#intervals) this.#timers.clearInterval(interval);
    this.#intervals = [];
    this.#polledAt.clear();
  }

  /**
   * A part of the publisher arrived in the update stream: read it, or once the read in
   * flight answered.
   * @param {string} route The part's `LiveRoute`.
   * @param {function(LiveSession): Promise<void>} read Reads it and reports it.
   */
  #arrive(route, read) {
    if (!this.#running) return;
    if (this.#pending.has(route)) {
      this.#arrived.add(route);
      return;
    }
    read(this);
  }

  /**
   * Stop following the publisher.
   */
  stop() {
    this.#running = false;
    this.#updates?.stop();
    this.#arrived.clear();
    this.#stopTimers();
    if (this.info) this.#bus.publish(ViewerEvent.LIVE_DISCONNECTED, null);
    this.info = null;
    this.busy = false;
    this.#shownSignature = null;
    this.#sceneShown = false;
    this.#markersVersion = null;
    this.#collisionChecksVersion = null;
  }

  /**
   * @returns {boolean} Whether the publisher's scene is shown.
   */
  get showsScene() {
    return this.#sceneShown;
  }

  /**
   * @param {string} capability A `Capability` value.
   * @returns {boolean} Whether the connected publisher offers it.
   */
  offers(capability) {
    return (this.info?.[LiveInfoKey.CAPABILITIES] ?? []).includes(capability);
  }

  /**
   * Tell the session that the publisher's scene is shown, so states apply to it.
   */
  sceneShown() {
    this.#changed();
    this.#sceneShown = true;
    this.#sequenceNumber = -1;
    this.#markersVersion = null;
    this.#collisionChecksVersion = null;
    // a world that rests sends no state again; the one the stream delivered applies now
    if (this.#updates?.open) this.pollState();
  }

  /**
   * Read the publisher's information; when the world's model changed, have the
   * publisher bundle it unless it names its bundle already, and show that bundle. A
   * publisher that is busy keeps its connection. A run of another robot task than the one
   * waited for is not followed: the session waits as for a publisher that does not
   * answer, and the last state stays shown.
   * @returns {Promise<void>} Settles once read or failed.
   */
  async pollInfo() {
    const info = await this.#attempt(LiveRoute.INFO);
    if (info === undefined) return;
    this.#noteBusy(info === BUSY);
    if (info === BUSY) return;
    const followed = info !== null && (!this.#wanted || isRobotTask(this.#wanted, info[LiveInfoKey.ROBOT_TASK] ?? null));
    if (!followed) {
      if (this.info) this.#changed();
      if (this.info) this.#bus.publish(ViewerEvent.LIVE_DISCONNECTED, null);
      this.info = null;
      if (info === null) return;
      this.#shownSignature = null;
      this.#sceneShown = false;
      this.#listener.showOtherRun(info);
      return;
    }
    const connected = !this.info;
    if (connected) this.#changed();
    if (connected) this.#bus.publish(ViewerEvent.LIVE_CONNECTED, info);
    this.info = info;
    // the parts the stream delivered before the publisher was known are read now
    if (connected && this.#updates?.open) for (const [route, read] of Object.entries(STREAMED_PARTS)) if (route !== LiveRoute.INFO) this.#arrive(route, read);
    const signature = info[LiveInfoKey.BUNDLE_SIGNATURE] ?? null;
    if (signature === this.#shownSignature) return;
    const scene = info[LiveInfoKey.SCENE] ?? (await this.#once(LiveRoute.LIVE_SCENE))?.[LiveSceneKey.SCENE];
    if (!scene) return;
    this.#shownSignature = signature;
    this.#sceneShown = false;
    this.#listener.showScene(scene);
  }

  /**
   * Read the world state and apply it when it is newer than the last one, and the marker
   * overlay and the collision checks when the state names a version not drawn yet.
   * @returns {Promise<void>} Settles once read or failed.
   */
  async pollState() {
    if (!this.info || !this.#sceneShown) return;
    const state = await this.#once(LiveRoute.STATE);
    if (!state) return;
    if (state[LiveStateKey.SEQUENCE_NUMBER] > this.#sequenceNumber) {
      this.#changed();
      this.#sequenceNumber = state[LiveStateKey.SEQUENCE_NUMBER];
      this.#listener.showState(state);
    }
    await Promise.all([
      this.#readMarkers(state[LiveStateKey.MARKERS_VERSION]),
      this.#readCollisionChecks(state[LiveStateKey.COLLISION_CHECKS_VERSION]),
    ]);
  }

  /**
   * Read the marker topics read and on offer when the publisher reads markers.
   * @returns {Promise<void>} Settles once read or failed.
   */
  async pollMarkerTopics() {
    if (!this.info || !this.offers(Capability.MARKERS)) return;
    const topics = await this.#once(LiveRoute.MARKER_TOPICS);
    if (topics) this.#listener.showMarkerTopics(topics);
  }

  /**
   * Read the marker overlay unless its version is drawn; a version that could not be
   * read is read again with the next poll, although the world rests.
   * @param {number|undefined} version The version a state names.
   * @returns {Promise<void>} Settles once read or failed.
   */
  async #readMarkers(version) {
    if (version === undefined || version === this.#markersVersion || !this.offers(Capability.MARKERS)) return;
    const overlay = await this.#once(LiveRoute.MARKERS);
    if (!overlay || !this.#sceneShown) return;
    this.#markersVersion = overlay[MarkerOverlayKey.VERSION];
    this.#listener.showMarkers(overlay);
  }

  /**
   * Read the collision checks unless their version is drawn; a version that could not
   * be read is read again with the next poll.
   * @param {number|undefined} version The version a state names.
   * @returns {Promise<void>} Settles once read or failed.
   */
  async #readCollisionChecks(version) {
    if (version === undefined || version === this.#collisionChecksVersion || !this.offers(Capability.COLLISION_CHECKS)) return;
    const checks = await this.#once(LiveRoute.COLLISION_CHECKS);
    if (!checks || !this.#sceneShown) return;
    this.#collisionChecksVersion = checks[CollisionChecksKey.VERSION];
    this.#listener.showCollisionChecks(checks);
  }

  /**
   * Read the plan and the statechart when the publisher offers them.
   * @returns {Promise<void>} Settles once read or failed.
   */
  async pollPlan() {
    if (!this.info) return;
    const [plan, chart] = await Promise.all([
      this.offers(Capability.PLAN) ? this.#once(LiveRoute.PLAN) : null,
      this.offers(Capability.STATECHART) ? this.#once(LiveRoute.STATECHART) : null,
    ]);
    if (plan) this.#listener.showPlan(plan);
    if (chart) this.#listener.showStatechart(chart);
  }

  /**
   * Read the recording's status when the publisher records.
   * @returns {Promise<void>} Settles once read or failed.
   */
  async pollRecording() {
    if (!this.info || !this.offers(Capability.RECORDING)) return;
    const status = await this.#once(LiveRoute.RECORDING);
    if (status) this.#listener.showRecording(status);
  }

  /**
   * Read how the plans' open parts were resolved when the publisher publishes it.
   * @returns {Promise<void>} Settles once read or failed.
   */
  async pollResolutions() {
    if (!this.info || !this.offers(Capability.RESOLUTIONS)) return;
    const resolutions = await this.#once(LiveRoute.RESOLUTIONS);
    if (resolutions) this.#listener.showResolutions(resolutions);
  }

  /**
   * Read the queries the process asked when the publisher publishes them, naming the
   * revision shown so an unchanged one is not read whole.
   * @returns {Promise<void>} Settles once read or failed.
   */
  async pollQuerySteps() {
    if (!this.info || !this.offers(Capability.QUERY_STEPS)) return;
    const steps = await this.#once(LiveRoute.QUERY_STEPS, (signal) => this.client.readQuerySteps(this.#listener.shownRevision(), signal));
    if (steps) this.#listener.showQuerySteps(steps);
  }

  /**
   * Read the events the detectors saw when the publisher's detectors watch the run.
   * @returns {Promise<void>} Settles once read or failed.
   */
  async pollDetectedEvents() {
    if (!this.info || !this.offers(Capability.DETECTED_EVENTS)) return;
    const detected = await this.#once(LiveRoute.DETECTED_EVENTS);
    if (detected) this.#listener.showDetectedEvents(detected);
  }

  /**
   * @param {string} route A `LiveRoute` value.
   * @param {function(AbortSignal): Promise<Object>} read Reads the route, cancelled by
   *   the signal; a plain read by default.
   * @returns {Promise<Object|null|undefined>} The answer, null when the publisher did
   *   not answer, undefined when a request to the route is still in flight or the open
   *   update stream is yet to deliver the part.
   */
  async #once(route, read) {
    const answer = await this.#attempt(route, read);
    return answer === BUSY ? null : answer;
  }

  /**
   * @param {string} route A `LiveRoute` value.
   * @param {function(AbortSignal): Promise<Object>} read Reads the route, cancelled by
   *   the signal; a plain read by default.
   * @returns {Promise<Object|null|undefined|symbol>} The answer, `BUSY` when the
   *   publisher took the request but did not answer it in time, null when it did not
   *   answer otherwise, undefined when a request to the route is still in flight.
   */
  async #attempt(route, read = (signal) => this.client.read(route, signal)) {
    if (this.#pending.has(route)) return undefined;
    // a part the open stream follows but did not deliver yet arrives on its own
    const topic = liveTopic(this.#topicPrefix, route);
    if (this.#updates?.open && this.#updates.follows(topic) && !this.#updates.knows(topic)) return undefined;
    this.#pending.add(route);
    const ask = this.#updates ? (signal) => this.#updates.read(topic, () => read(signal)) : read;
    const answer = await ask(AbortSignal.timeout(READ_TIMEOUT)).catch((error) => (isBusy(error) ? BUSY : null));
    this.#pending.delete(route);
    if (this.#arrived.delete(route)) queueMicrotask(() => this.#arrive(route, STREAMED_PARTS[route]));
    return answer;
  }

  /**
   * Note that the world changed, so every part is polled at its full rate again.
   */
  #changed() {
    this.#changedAt = this.#clock();
  }

  /**
   * @param {boolean} busy Whether the publisher took the last request for its
   *   information but did not answer it in time.
   */
  #noteBusy(busy) {
    if (busy === this.busy) return;
    this.busy = busy;
    this.#listener.showBusy(busy);
  }

  /**
   * @param {string} part The part's name in `PollInterval` and `IdleInterval`.
   * @param {function(): Promise<void>} poll The poll to repeat: at the part's full rate, and at
   *   its idle interval while the world rests.
   */
  #every(part, poll) {
    const tick = () => {
      const now = this.#clock();
      const rests = now - this.#changedAt >= REST_AFTER;
      if (rests && now - (this.#polledAt.get(part) ?? -Infinity) < IdleInterval[part]) return;
      this.#polledAt.set(part, now);
      return poll();
    };
    this.#intervals.push(this.#timers.setInterval(tick, PollInterval[part]));
  }
}
