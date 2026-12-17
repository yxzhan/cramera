/**
 * The viewer's update stream as a page follows it: the values of the topics the page
 * names arrive as server-sent events as soon as they change, so the page does not ask for
 * them again and again. While the stream is not open (before it connects, while it
 * reconnects, after the viewer refused it, or while the page is hidden), the page reads
 * by asking, as it did without a stream, and the stream says so.
 */

import { UpdateEvent, UpdatesParameter, ViewerRoute } from '../protocol.js';

/**
 * Where a stream stands.
 */
export const StreamState = Object.freeze({
  /** Not started, or stopped. */
  CLOSED: 'closed',
  /** Connecting, or connecting again after the connection dropped; the page asks. */
  CONNECTING: 'connecting',
  /** Open: the followed values arrive as they change. */
  OPEN: 'open',
  /** Refused, failing or hidden: the page asks until the stream is tried again. */
  ASKING: 'asking',
});

/**
 * Milliseconds a stream the viewer refused, or that kept dropping, waits before it is
 * tried again; meanwhile the page asks.
 */
export const RETRY_LATER = 30000;

/**
 * How often an open stream may drop within `DROP_WINDOW` before the page asks instead
 * for `RETRY_LATER`.
 */
export const MOST_DROPS = 3;

/**
 * Milliseconds within which `MOST_DROPS` drops send the page to asking.
 */
export const DROP_WINDOW = 60000;

/**
 * Milliseconds before a stream that was open and that the browser gave up connects
 * again, as the browser itself does after a drop it retries.
 */
export const RECONNECT_DELAY = 2000;

/**
 * The `readyState` of an `EventSource` that will not connect again by itself.
 */
const SOURCE_CLOSED = 2;

/**
 * @param {string} prefix A topic prefix, such as `TopicPrefix.LIVE` or
 *   `plan-builder/live`.
 * @param {string} route A `LiveRoute` value.
 * @returns {string} The topic following that read of the live publisher.
 */
export function liveTopic(prefix, route) {
  return `${prefix}${route}`;
}

/**
 * The value of a topic the stream did not deliver, or delivered as null: what reading
 * it by asking would have failed with.
 */
export class TopicUnavailable extends Error {}

export class UpdateStream {
  /**
   * Opens an event source for a URL: `(url) => new EventSource(url)` in the browser, or
   * null where there is none.
   * @type {function(string): EventTarget|null}
   */
  #open;

  /**
   * Starts and cancels the retry: `window` in the browser.
   * @type {{setTimeout: Function, clearTimeout: Function}}
   */
  #timers;

  /**
   * The page's document, whose visibility closes the stream; null to keep it open.
   * @type {Document|null}
   */
  #document;

  /**
   * The URL of the viewer's routes, ending in `/`.
   * @type {string}
   */
  #base;

  /**
   * The followed topics.
   * @type {Array<string>}
   */
  #topics = [];

  /**
   * The event source while connected or connecting.
   * @type {EventTarget|null}
   */
  #source = null;

  /**
   * The source of the topics followed anew while the open one still delivers the
   * others, until it opens; null otherwise.
   * @type {EventTarget|null}
   */
  #next = null;

  /**
   * The newest value of each topic since the stream opened, by topic.
   * @type {Map<string, *>}
   */
  #latest = new Map();

  /**
   * The handlers of each topic's values, by topic.
   * @type {Map<string, Array<function(*): void>>}
   */
  #handlers = new Map();

  /**
   * Called with each new `StreamState`.
   * @type {Array<function(string): void>}
   */
  #stateHandlers = [];

  /**
   * @type {string}
   */
  #state = StreamState.CLOSED;

  /**
   * The pending retry, or null.
   * @type {*}
   */
  #retry = null;

  /**
   * When, by `Date.now()`, the open stream dropped lately.
   * @type {Array<number>}
   */
  #drops = [];

  /**
   * The time in milliseconds.
   * @type {function(): number}
   */
  #clock;

  /**
   * Whether the stream waits for the page's load event to connect.
   * @type {boolean}
   */
  #waitingForLoad = false;

  /**
   * Whether the stream was started and not stopped.
   * @type {boolean}
   */
  #started = false;

  /**
   * Removes the visibility listener.
   * @type {function(): void}
   */
  #unlisten = () => {};

  /**
   * @param {Object} parts The stream's parts.
   * @param {function(string): EventTarget|null} parts.open Opens an event source.
   * @param {{setTimeout: Function, clearTimeout: Function}} parts.timers Starts and cancels the retry.
   * @param {string} parts.base The URL of the viewer's routes, ending in `/`.
   * @param {Document|null=} parts.document The page's document; while it is hidden,
   *   the stream is closed and the page asks, as browsers allow only a few connections
   *   per server across all tabs.
   * @param {function(): number=} parts.clock The time in milliseconds.
   */
  constructor({ open, timers, base, document = null, clock = () => Date.now() }) {
    this.#open = open;
    this.#timers = timers;
    this.#base = base;
    this.#document = document;
    this.#clock = clock;
  }

  /**
   * @param {Object} window The browser's window.
   * @param {string} base The URL of the viewer's routes, ending in `/`.
   * @returns {UpdateStream} A stream of the page in that window.
   */
  static of(window, base) {
    const open = typeof window.EventSource === 'function' ? (url) => new window.EventSource(url) : () => null;
    return new UpdateStream({ open, timers: window, base, document: window.document });
  }

  /**
   * @returns {string} Where the stream stands, a `StreamState` value.
   */
  get state() {
    return this.#state;
  }

  /**
   * @returns {boolean} Whether the followed values arrive as they change, so the page
   *   need not ask for them.
   */
  get open() {
    return this.#state === StreamState.OPEN;
  }

  /**
   * @param {string} topic A topic.
   * @param {function(*): void} handler Called with each value of the topic the stream
   *   delivers.
   */
  on(topic, handler) {
    this.#handlers.set(topic, [...(this.#handlers.get(topic) ?? []), handler]);
  }

  /**
   * @param {function(string): void} handler Called with each new `StreamState`.
   */
  onState(handler) {
    this.#stateHandlers.push(handler);
  }

  /**
   * Follow these topics from now on; a stream following others connects anew, and the
   * viewer sends each topic's value at once. An open stream delivers until the new
   * one opened, so the page need not ask meanwhile.
   * @param {Array<string>} topics The topics.
   */
  follow(topics) {
    const sorted = [...new Set(topics)].sort();
    if (sorted.join(',') === this.#topics.join(',')) return;
    this.#topics = sorted;
    // a stream waiting to be tried again, or hidden, connects with the topics later
    if (this.#started && this.#retry === null && !this.#document?.hidden && !this.#loading()) this.#connect(true);
  }

  /**
   * Connect, and keep connecting while the page is shown.
   */
  start() {
    if (this.#started) return;
    this.#started = true;
    const visibility = () => {
      if (this.#document?.hidden) this.#hide();
      else if (this.#loading()) this.#connectOnceLoaded();
      else this.#connect();
    };
    if (this.#document) {
      this.#document.addEventListener('visibilitychange', visibility);
      this.#unlisten = () => this.#document.removeEventListener('visibilitychange', visibility);
    }
    visibility();
  }

  /**
   * @returns {boolean} Whether the page is still loading: Firefox now and then breaks
   *   off a stream opened while the page loads ("interrupted while the page was
   *   loading"), so the stream waits until it loaded, the page asking meanwhile.
   */
  #loading() {
    return Boolean(this.#document) && this.#document.readyState !== undefined && this.#document.readyState !== 'complete';
  }

  #connectOnceLoaded() {
    const window = this.#document.defaultView;
    // a document without a window sends no load event to wait for
    if (!window) {
      this.#connect();
      return;
    }
    this.#enter(StreamState.ASKING);
    if (this.#waitingForLoad) return;
    this.#waitingForLoad = true;
    window.addEventListener('load', () => {
      this.#waitingForLoad = false;
      if (this.#started && this.#source === null && this.#retry === null && !this.#document.hidden) this.#connect();
    }, { once: true });
  }

  /**
   * Close the stream for good.
   */
  stop() {
    this.#started = false;
    this.#unlisten();
    this.#unlisten = () => {};
    this.#close();
    this.#cancelRetry();
    this.#enter(StreamState.CLOSED);
  }

  /**
   * @param {string} topic A topic.
   * @returns {boolean} Whether the stream follows the topic.
   */
  follows(topic) {
    return this.#topics.includes(topic);
  }

  /**
   * @param {string} topic A topic.
   * @returns {boolean} Whether the open stream delivered a value of the topic, which
   *   `read` answers without asking.
   */
  knows(topic) {
    return this.open && this.#latest.has(topic);
  }

  /**
   * Read a topic: its newest value while the open stream delivered one, else by asking.
   * @param {string} topic A topic.
   * @param {function(): Promise<*>} ask Reads the value by its route.
   * @returns {Promise<*>} The value; rejected as asking would be when the stream
   *   delivered null, which a topic is while there is nothing to read.
   */
  read(topic, ask) {
    if (!this.knows(topic)) return ask();
    const value = this.#latest.get(topic);
    return value === null ? Promise.reject(new TopicUnavailable(`${topic} has no value`)) : Promise.resolve(value);
  }

  // %% connection

  /**
   * @param {boolean} keepOpen Whether an open stream keeps delivering until the new
   *   one opened.
   */
  #connect(keepOpen = false) {
    this.#cancelRetry();
    if (keepOpen && this.open) this.#closeNext();
    else this.#close();
    if (this.#topics.length === 0) {
      this.#close();
      return;
    }
    const url = `${this.#base}${ViewerRoute.UPDATES.replace(/^\//, '')}?${UpdatesParameter.TOPICS}=${this.#topics.map(encodeURIComponent).join(',')}`;
    const source = this.#open(url);
    if (source === null) {
      this.#close();
      this.#enter(StreamState.ASKING);
      return;
    }
    const topics = this.#topics;
    if (this.#source === null) {
      this.#source = source;
      this.#enter(StreamState.CONNECTING);
    } else {
      this.#next = source;
    }
    const current = () => source === this.#source || source === this.#next;
    source.addEventListener('open', () => {
      if (current()) this.#adopt(source, topics);
    });
    source.addEventListener('error', () => this.#failed(source));
    source.addEventListener(UpdateEvent.UNAVAILABLE, (event) => {
      if (!current()) return;
      console.warn('The viewer stopped reading the topics', event.data, '- the page asks for them instead.');
      this.#askForAWhile();
    });
    for (const topic of topics) {
      source.addEventListener(topic, (event) => {
        if (!current()) return;
        // a value may arrive before the open event in some browsers
        this.#adopt(source, topics);
        const value = JSON.parse(event.data);
        this.#latest.set(topic, value);
        for (const handler of this.#handlers.get(topic) ?? []) handler(value);
      });
    }
  }

  /**
   * Take a source that opened as the stream: a source of topics followed anew replaces
   * the one before, whose values of topics no longer followed are dropped.
   * @param {EventTarget} source The source.
   * @param {Array<string>} topics The topics it follows.
   */
  #adopt(source, topics) {
    if (source === this.#next) {
      this.#source.close();
      this.#source = source;
      this.#next = null;
      for (const topic of [...this.#latest.keys()]) if (!topics.includes(topic)) this.#latest.delete(topic);
    }
    if (source === this.#source) this.#enter(StreamState.OPEN);
  }

  /**
   * @param {EventTarget} source The source that failed.
   */
  #failed(source) {
    if (source === this.#next && source.readyState !== SOURCE_CLOSED) return;
    if (source === this.#next) {
      // the open stream keeps delivering what it follows; the topics followed anew
      // are tried again later
      this.#closeNext();
      this.#retryAfter(RETRY_LATER, true);
      return;
    }
    if (this.#source !== source) return;
    const wasOpen = this.#state === StreamState.OPEN;
    if (source.readyState === SOURCE_CLOSED && !wasOpen) {
      // refused, as when the viewer serves enough streams, or a viewer without them
      this.#askForAWhile();
      return;
    }
    // values sent before are stale until the stream is open again
    this.#latest.clear();
    const now = this.#clock();
    if (wasOpen) this.#drops = [...this.#drops.filter((at) => now - at < DROP_WINDOW), now];
    if (this.#drops.length >= MOST_DROPS) {
      this.#drops = [];
      this.#askForAWhile();
      return;
    }
    this.#enter(StreamState.CONNECTING);
    // the browser connects again by itself after most drops; one it gave up on, as
    // Firefox does now and then with a stream that was open, is connected again here
    if (source.readyState === SOURCE_CLOSED) this.#retryAfter(RECONNECT_DELAY);
  }

  #askForAWhile() {
    this.#close();
    this.#enter(StreamState.ASKING);
    this.#retryAfter(RETRY_LATER);
  }

  /**
   * @param {number} milliseconds How long to wait before the stream connects again,
   *   unless the page is hidden then.
   * @param {boolean=} keepOpen Whether an open stream keeps delivering until the new
   *   one opened.
   */
  #retryAfter(milliseconds, keepOpen = false) {
    this.#cancelRetry();
    this.#retry = this.#timers.setTimeout(() => {
      this.#retry = null;
      if (!this.#document?.hidden) this.#connect(keepOpen);
    }, milliseconds);
  }

  #hide() {
    this.#close();
    this.#cancelRetry();
    this.#enter(StreamState.ASKING);
  }

  #close() {
    this.#closeNext();
    if (this.#source !== null) this.#source.close();
    this.#source = null;
    this.#latest.clear();
  }

  #closeNext() {
    if (this.#next !== null) this.#next.close();
    this.#next = null;
  }

  #cancelRetry() {
    if (this.#retry !== null) this.#timers.clearTimeout(this.#retry);
    this.#retry = null;
  }

  /**
   * @param {string} state The new `StreamState`.
   */
  #enter(state) {
    if (state === this.#state) return;
    this.#state = state;
    for (const handler of this.#stateHandlers) handler(state);
  }
}
