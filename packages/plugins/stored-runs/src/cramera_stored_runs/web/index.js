/**
 * The runs a project stored in a database, offered in the scene picker beside the saved
 * bundles: a run not replayed yet is replayed into its bundle when it is first chosen,
 * which the status line follows, and the picker then opens the bundle.
 */

import {
  IndexEntryKey,
  StoredRunChoiceKey,
  StoredRunDatabaseKey,
  StoredRunListingKey,
  StoredRunReplayRequestKey,
  StoredRunReplaysKey,
  StoredRunReplayState,
  StoredRunReplayStatusKey,
  StoredRunsName,
  StoredRunsRoute,
  ViewerRoute,
} from '../../protocol.js';
import { Progress } from '../../core/busy.js';
import { SceneOffer } from '../../core/scene-offers.js';

/**
 * What a run's task label is followed by in the picker until it is replayed.
 */
export const STORED_MARK = '(stored run)';

/**
 * How often a replay's progress is read, in milliseconds.
 */
export const POLL_INTERVAL = 500;

/**
 * The HTTP status of a request to replay a run whose replay has not ended yet.
 */
const CONFLICT = 409;

// %% words

/**
 * @param {Object} run A run as the listing names it, by `StoredRunChoiceKey`.
 * @returns {Object} The run as the picker offers it, an index entry naming the bundle
 *   it is replayed into, its task label marked as a stored run.
 */
export function offeredEntry(run) {
  return {
    [IndexEntryKey.NAME]: run[StoredRunChoiceKey.SCENE],
    [IndexEntryKey.ROBOT]: run[StoredRunChoiceKey.ROBOT] ?? null,
    [IndexEntryKey.ENVIRONMENT]: run[StoredRunChoiceKey.ENVIRONMENT] ?? null,
    [IndexEntryKey.TASK]: `${run[StoredRunChoiceKey.TASK]} ${STORED_MARK}`,
  };
}

/**
 * @param {Object} run A run as the listing names it.
 * @param {Object} status How far its replay is, by `StoredRunReplayStatusKey`.
 * @returns {string} How far, in a sentence.
 */
export function replayText(run, status) {
  const replaying = `Replaying ${run[StoredRunChoiceKey.TASK]}`;
  const state = status[StoredRunReplayStatusKey.STATE];
  if (state === StoredRunReplayState.WAITING) return `${replaying}: waiting to start…`;
  if (state === StoredRunReplayState.BUILDING) return `${replaying}: building its world…`;
  if (state === StoredRunReplayState.RECORDING) {
    return `${replaying}: frame ${status[StoredRunReplayStatusKey.DONE]} of ${status[StoredRunReplayStatusKey.TOTAL]}`;
  }
  if (state === StoredRunReplayState.WRITING) return `${replaying}: writing its bundle…`;
  return `${replaying}: done`;
}

/**
 * @param {Object} status How far a replay is.
 * @returns {Progress|null} How many of its frames are recorded, once that is known.
 */
export function replayProgress(status) {
  const total = status[StoredRunReplayStatusKey.TOTAL] ?? 0;
  return total > 0 ? new Progress(status[StoredRunReplayStatusKey.DONE] ?? 0, total) : null;
}

/**
 * @param {Object} listing The runs of the configured databases, by `StoredRunListingKey`.
 * @returns {Array<string>} A sentence for each database whose runs could not be listed.
 */
export function problemsOf(listing) {
  return (listing[StoredRunListingKey.DATABASES] ?? [])
    .filter((database) => database[StoredRunDatabaseKey.PROBLEM])
    .map((database) => `The runs of ${database[StoredRunDatabaseKey.DATABASE]} could not be listed: ${database[StoredRunDatabaseKey.PROBLEM]}`);
}

// %% runs

export class StoredRuns {
  /**
   * The viewer's routes.
   * @type {import('../../core/viewer-api.js').ViewerApi}
   */
  #api;

  /**
   * Waits between two readings of a replay's progress.
   * @type {{setTimeout: function(function(): void, number): *}}
   */
  #timers;

  /**
   * @param {import('../../core/viewer-api.js').ViewerApi} api The viewer's routes.
   * @param {{setTimeout: function(function(): void, number): *}} timers Waits between
   *   two readings of a replay's progress.
   */
  constructor(api, timers) {
    this.#api = api;
    this.#timers = timers;
  }

  /**
   * Have the scene picker offer the runs of the configured databases, or say why it
   * cannot.
   * @param {import('../../core/scene-offers.js').SceneOffers} scenes The scenes the
   *   picker offers to make.
   * @returns {Promise<void>} Settles once offered.
   */
  async offerTo(scenes) {
    const listing = await this.#api.json(this.#url(StoredRunsRoute.RUNS)).catch((error) => {
      scenes.offer(StoredRunsName.PLUGIN, [], [`Stored runs could not be listed: ${error.reason ?? error.message}`]);
      return null;
    });
    if (!listing) return;
    const runs = (listing[StoredRunListingKey.DATABASES] ?? []).flatMap((database) => database[StoredRunDatabaseKey.RUNS] ?? []);
    scenes.offer(
      StoredRunsName.PLUGIN,
      runs.map((run) => new SceneOffer(offeredEntry(run), (report) => this.replay(run, report))),
      problemsOf(listing),
    );
  }

  /**
   * Replay a run into its bundle, telling how far it is until it ended; a run another
   * page has the viewer replay already is followed until that replay ends.
   * @param {Object} run A run as the listing names it.
   * @param {function(string, Progress=): void} report Told how far the replay is.
   * @returns {Promise<string>} Settles with the bundle's name once it is written.
   * @throws {Error} When the run could not be replayed, or the viewer no longer knows
   *   its replay, as after it started again.
   */
  async replay(run, report) {
    const request = {
      [StoredRunReplayRequestKey.DATABASE]: run[StoredRunChoiceKey.DATABASE],
      [StoredRunReplayRequestKey.RUN]: run[StoredRunChoiceKey.IDENTIFIER],
    };
    let status = await this.#api.postJson(this.#url(StoredRunsRoute.REPLAY), request).catch((error) => {
      if (error.status !== CONFLICT) throw error;
      return { [StoredRunReplayStatusKey.STATE]: StoredRunReplayState.WAITING };
    });
    while (!isEnded(status)) {
      report(replayText(run, status), replayProgress(status));
      await new Promise((resolve) => this.#timers.setTimeout(resolve, POLL_INTERVAL));
      const replays = await this.#api.json(this.#url(StoredRunsRoute.REPLAYS));
      status = (replays[StoredRunReplaysKey.REPLAYS] ?? []).find((replay) => isOfRun(replay, run));
      // a viewer started again since knows no replay of before; the page must not wait for it
      if (!status) throw new Error(`the viewer no longer replays ${run[StoredRunChoiceKey.TASK]}; choose it again`);
    }
    if (status[StoredRunReplayStatusKey.STATE] === StoredRunReplayState.FAILED) {
      throw new Error(status[StoredRunReplayStatusKey.PROBLEM] ?? 'the replay failed');
    }
    return status[StoredRunReplayStatusKey.SCENE];
  }

  /**
   * @param {string} route A route of the plugin.
   * @returns {string} Its URL.
   */
  #url(route) {
    return this.#api.url(`${ViewerRoute.PLUGIN_API}${StoredRunsName.PLUGIN}/${route}`);
  }
}

/**
 * @param {Object} status How far a replay is.
 * @returns {boolean} Whether it ended, replayed or failed.
 */
function isEnded(status) {
  const state = status[StoredRunReplayStatusKey.STATE];
  return state === StoredRunReplayState.REPLAYED || state === StoredRunReplayState.FAILED;
}

/**
 * @param {Object} status How far a replay is.
 * @param {Object} run A run as the listing names it.
 * @returns {boolean} Whether it is the replay of that run.
 */
function isOfRun(status, run) {
  return (
    status[StoredRunReplayStatusKey.DATABASE] === run[StoredRunChoiceKey.DATABASE] &&
    status[StoredRunReplayStatusKey.RUN] === run[StoredRunChoiceKey.IDENTIFIER]
  );
}

// %% registration

/**
 * Offer the stored runs in the scene picker; the page does not wait for the databases
 * to be listed.
 * @param {import('../../app/plugin-modules.js').PluginContext} context What the viewer offers.
 * @param {{setTimeout: function(function(): void, number): *}=} timers Waits between two
 *   readings of a replay's progress.
 * @returns {StoredRuns} The runs.
 */
export function register(context, timers = globalThis) {
  const runs = new StoredRuns(context.api, timers);
  runs.offerTo(context.scenes);
  return runs;
}
