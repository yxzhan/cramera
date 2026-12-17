/**
 * Choosing a bundle by robot, environment and task, the way the scene picker offers
 * them: only combinations that were recorded, or that a plugin offers to make, can be
 * chosen. A robot task the page address names chooses its newest bundle unless the
 * address names one of its bundles, and when it chooses among several, the picker offers
 * only them.
 */

import { isNamedAfter, isRobotTask } from '../core/robot-task.js';
import { IndexEntryKey, IndexKey, RobotTaskKey } from '../protocol.js';

/**
 * The label of a bundle without a robot.
 */
export const WITHOUT_ROBOT = '(no robot)';

/**
 * The label of a bundle without an environment.
 */
export const WITHOUT_ENVIRONMENT = '(no environment)';

// %% choice

export class SceneChoice {
  /**
   * The index entries, followed by the scenes plugins offer to make that the index does
   * not hold yet.
   * @type {Array<Object>}
   */
  #entries;

  /**
   * The entries the pickers offer: every entry, or the bundles of the robot task the
   * page address names, newest first.
   * @type {Array<Object>}
   */
  #offered;

  /**
   * The robot task the page address names, by `RobotTaskKey`, or null.
   * @type {Object|null}
   */
  #wanted;

  /**
   * Whether the page address names a robot task no bundle shows.
   * @type {boolean}
   */
  #missed = false;

  /**
   * The entry chosen now.
   * @type {Object|null}
   */
  #chosen = null;

  /**
   * The entry chosen first, in answer to the page address.
   * @type {Object|null}
   */
  #first = null;

  /**
   * The entry chosen first as the newest bundle of the robot task the page address
   * names, or null when the address chose it by name or named no robot task of it.
   * @type {Object|null}
   */
  #newest = null;

  /**
   * The first choice is the requested bundle, unless the page address names a robot task
   * the bundle is not of: then it is the newest bundle of that robot task, and when
   * several bundles are of it, the pickers offer only them. Without either, it is the
   * index's default bundle, or its first.
   * @param {Object} index The scenes index.
   * @param {string|null} requested The bundle the page address names, or null.
   * @param {Object|null} wanted The robot task the page address names, by
   *   `RobotTaskKey`, or null.
   */
  constructor(index, requested = null, wanted = null) {
    this.#entries = index[IndexKey.SCENES] ?? [];
    this.#offered = this.#entries;
    this.#wanted = wanted;
    const named = (name) => this.#entries.find((entry) => entry[IndexEntryKey.NAME] === name);
    const preferred = named(index[IndexKey.DEFAULT]) ?? this.#entries[0] ?? null;
    if (wanted) {
      const matches = newestFirst(this.#entries).filter((entry) => isOfRobotTask(wanted, entry));
      this.#missed = matches.length === 0;
      this.#chosen = matches.find((entry) => entry[IndexEntryKey.NAME] === requested) ?? null;
      if (!this.#chosen && matches.length > 0) {
        this.#chosen = this.#newest = matches[0];
        if (matches.length > 1) this.#offered = matches;
      }
    }
    this.#chosen ??= named(requested) ?? preferred;
    this.#first = this.#chosen;
  }

  /**
   * @returns {string|null} The chosen bundle's name, or null for an empty index.
   */
  get scene() {
    return this.#chosen?.[IndexEntryKey.NAME] ?? null;
  }

  /**
   * @returns {boolean} Whether the pickers offer only the bundles of the robot task the
   *   page address names.
   */
  get filtered() {
    return this.#offered !== this.#entries;
  }

  /**
   * @returns {boolean} Whether the page address names a robot task that no bundle shows.
   */
  get missed() {
    return this.#missed;
  }

  /**
   * @param {string} name A bundle name.
   * @returns {boolean} Whether the bundle was chosen as the newest of the robot task the
   *   page address names; the address then names the robot task without the bundle, so
   *   that it keeps opening the newest.
   */
  isChosenAsNewest(name) {
    return this.#newest !== null && this.#newest[IndexEntryKey.NAME] === name;
  }

  /**
   * Offer every bundle again, not only those of the robot task the page address names.
   */
  offerAll() {
    this.#offered = this.#entries;
  }

  /**
   * Take a newer index and the scenes plugins offer to make: the pickers offer those
   * after the saved bundles, so a choice that falls back prefers a saved bundle, until
   * the index holds a bundle of their name. What is chosen stays chosen.
   * @param {Object} index The scenes index.
   * @param {Array<Object>=} offered The scenes plugins offer to make, as index entries.
   */
  update(index, offered = []) {
    const saved = index[IndexKey.SCENES] ?? [];
    const names = new Set(saved.map(nameOf));
    const entries = [...saved, ...offered.filter((entry) => !names.has(nameOf(entry)))];
    const current = (entry) => (entry ? (entries.find((candidate) => nameOf(candidate) === nameOf(entry)) ?? null) : null);
    this.#offered = this.filtered ? this.#offered.map(current).filter(Boolean) : entries;
    this.#entries = entries;
    this.#chosen = current(this.#chosen) ?? this.#chosen;
    this.#first = current(this.#first);
    this.#newest = current(this.#newest);
  }

  /**
   * @param {string} name A bundle name.
   * @returns {Object|null} The robot task the page address names while the bundle is
   *   shown, by `RobotTaskKey`: for the bundle chosen first, the one the address named,
   *   so that a robot task no bundle shows yet stays asked for; else the one the bundle
   *   records, else the one the address named when the bundle is of it, else null.
   */
  robotTaskOf(name) {
    const entry = this.#entries.find((candidate) => candidate[IndexEntryKey.NAME] === name);
    if (!entry) return null;
    if (this.#wanted && entry === this.#first) return this.#wanted;
    const recorded = entry[IndexEntryKey.ROBOT_TASK];
    if (recorded) return recorded;
    return this.#wanted && isOfRobotTask(this.#wanted, entry) ? this.#wanted : null;
  }

  /**
   * @returns {Array<string>} Every robot label offered, sorted.
   */
  robots() {
    return this.#distinct(this.#offered.map(robotOf));
  }

  /**
   * @returns {Array<string>} The environment labels recorded with the chosen robot.
   */
  environments() {
    return this.#distinct(this.#matching({ robot: this.robot }).map(environmentOf));
  }

  /**
   * @returns {Array<string>} The task labels recorded with the chosen robot and environment.
   */
  tasks() {
    return this.#distinct(this.#matching({ robot: this.robot, environment: this.environment }).map((entry) => this.#taskOf(entry)));
  }

  /**
   * @returns {string|null} The chosen robot label.
   */
  get robot() {
    return this.#chosen ? robotOf(this.#chosen) : null;
  }

  /**
   * @returns {string|null} The chosen environment label.
   */
  get environment() {
    return this.#chosen ? environmentOf(this.#chosen) : null;
  }

  /**
   * @returns {string|null} The chosen task label.
   */
  get task() {
    return this.#chosen ? this.#taskOf(this.#chosen) : null;
  }

  /**
   * Choose a bundle by name; one the pickers do not offer has them offer every bundle.
   * @param {string} name A bundle name.
   * @returns {boolean} Whether the index holds it.
   */
  chooseScene(name) {
    const entry = this.#entries.find((candidate) => candidate[IndexEntryKey.NAME] === name);
    if (!entry) return false;
    if (!this.#offered.includes(entry)) this.offerAll();
    this.#chosen = entry;
    return true;
  }

  /**
   * Choose a robot; the environment and task stay when that robot was recorded with
   * them, else the first recorded ones are taken.
   * @param {string} robot A robot label.
   */
  chooseRobot(robot) {
    this.#choose({ robot, environment: this.environment, task: this.task }, { robot });
  }

  /**
   * Choose an environment for the chosen robot; the task stays when recorded.
   * @param {string} environment An environment label.
   */
  chooseEnvironment(environment) {
    this.#choose({ robot: this.robot, environment, task: this.task }, { robot: this.robot, environment });
  }

  /**
   * Choose a task for the chosen robot and environment.
   * @param {string} task A task label.
   */
  chooseTask(task) {
    this.#choose({ robot: this.robot, environment: this.environment, task }, { robot: this.robot, environment: this.environment });
  }

  /**
   * @param {Object} wanted The labels to match exactly.
   * @param {Object} fallback The labels to match when no entry matches `wanted`.
   */
  #choose(wanted, fallback) {
    // a task recorded at another time with the other robot or environment is the same task
    const sameTask = { ...wanted, task: undefined, plainTask: this.#chosen ? plainTaskOf(this.#chosen) : undefined };
    this.#chosen = this.#matching(wanted)[0] ?? this.#matching(sameTask)[0] ?? this.#matching(fallback)[0] ?? this.#chosen;
  }

  /**
   * @param {{robot?: string, environment?: string, task?: string, plainTask?: string}} labels
   *   The labels to match; `plainTask` matches the task without its recording time.
   * @returns {Array<Object>} The offered entries with all given labels.
   */
  #matching(labels) {
    return this.#offered.filter(
      (entry) =>
        (labels.robot === undefined || robotOf(entry) === labels.robot) &&
        (labels.environment === undefined || environmentOf(entry) === labels.environment) &&
        (labels.task === undefined || this.#taskOf(entry) === labels.task) &&
        (labels.plainTask === undefined || plainTaskOf(entry) === labels.plainTask),
    );
  }

  /**
   * @param {Object} entry An index entry.
   * @returns {string} Its task label: its task, followed by when it was recorded where
   *   the index says so and another bundle has the same robot, environment and task,
   *   which tells repeated recordings of one task apart.
   */
  #taskOf(entry) {
    const recorded = recordedText(entry[IndexEntryKey.RECORDED_AT]);
    const repeated = this.#entries.some(
      (other) =>
        other !== entry &&
        robotOf(other) === robotOf(entry) &&
        environmentOf(other) === environmentOf(entry) &&
        plainTaskOf(other) === plainTaskOf(entry),
    );
    return recorded && repeated ? `${plainTaskOf(entry)} (${recorded})` : plainTaskOf(entry);
  }

  /**
   * @param {Array<string>} labels Labels with repetitions.
   * @returns {Array<string>} Each label once, sorted.
   */
  #distinct(labels) {
    return [...new Set(labels)].sort((first, second) => first.localeCompare(second));
  }
}

// %% robot tasks

/**
 * @param {Object} wanted The robot task a page address names, by `RobotTaskKey`.
 * @param {Object} entry An index entry.
 * @returns {boolean} Whether the bundle is of that robot task: by the robot task it
 *   records and its labels, or, when it records none, by its name.
 */
function isOfRobotTask(wanted, entry) {
  const recorded = entry[IndexEntryKey.ROBOT_TASK] ?? null;
  const labels = {
    [RobotTaskKey.ROBOT]: entry[IndexEntryKey.ROBOT],
    [RobotTaskKey.TASK]: entry[IndexEntryKey.TASK],
    [RobotTaskKey.ENVIRONMENT]: entry[IndexEntryKey.ENVIRONMENT],
  };
  return isRobotTask(wanted, recorded, labels) || (!recorded && isNamedAfter(wanted, entry[IndexEntryKey.NAME]));
}

/**
 * @param {Array<Object>} entries Index entries.
 * @returns {Array<Object>} The entries, the most recently saved first; of entries saved
 *   at the same time or at no known time, the one later in the index first, as an index
 *   lists the bundles it registers last at its end.
 */
function newestFirst(entries) {
  const saved = (entry) => Date.parse(entry[IndexEntryKey.RECORDED_AT] ?? '') || -Infinity;
  return entries
    .map((entry, position) => ({ entry, position }))
    .sort((first, second) => saved(second.entry) - saved(first.entry) || second.position - first.position)
    .map(({ entry }) => entry);
}

// %% labels

/**
 * @param {Object} entry An index entry.
 * @returns {string} Its bundle name.
 */
function nameOf(entry) {
  return entry[IndexEntryKey.NAME];
}

/**
 * @param {Object} entry An index entry.
 * @returns {string} Its robot label.
 */
function robotOf(entry) {
  return entry[IndexEntryKey.ROBOT] || WITHOUT_ROBOT;
}

/**
 * @param {Object} entry An index entry.
 * @returns {string} Its environment label.
 */
function environmentOf(entry) {
  return entry[IndexEntryKey.ENVIRONMENT] || WITHOUT_ENVIRONMENT;
}

/**
 * @param {Object} entry An index entry.
 * @returns {string} Its task, the bundle name when it names no task.
 */
function plainTaskOf(entry) {
  return entry[IndexEntryKey.TASK] || entry[IndexEntryKey.NAME];
}

/**
 * @param {string|undefined} recordedAt When a bundle was recorded, as ISO 8601 text, if
 *   known.
 * @returns {string} The date and minute in the browser's time zone, `2026-11-20 14:03`,
 *   or '' when unknown or unreadable.
 */
export function recordedText(recordedAt) {
  if (!recordedAt) return '';
  const time = new Date(recordedAt);
  if (Number.isNaN(time.getTime())) return '';
  const pad = (value) => String(value).padStart(2, '0');
  return `${time.getFullYear()}-${pad(time.getMonth() + 1)}-${pad(time.getDate())} ${pad(time.getHours())}:${pad(time.getMinutes())}`;
}
