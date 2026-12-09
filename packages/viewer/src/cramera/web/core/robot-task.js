/**
 * Whether a bundle or a live run is of the robot task a page address names: its robot,
 * its task and, when the address narrows it, its environment.
 */

import { RobotTaskKey } from '../protocol.js';

/**
 * What separates the environment, the robot and the task in a robot task demo's
 * recording name, `<environment>_<robot>_<task>`.
 */
export const NAME_PART_SEPARATOR = '_';

// %% matching

/**
 * @param {string} text An identifier or a label.
 * @returns {string} The text without case and without anything but letters and digits,
 *   so that `panda_omron`, `PandaOmron` and `Panda Omron` compare alike.
 */
export function comparable(text) {
  return String(text).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

/**
 * Whether a bundle or a run is of the robot task an address names: each part the
 * address names, robot, task and environment, is that part's identifier or one of its
 * labels, compared as {@link comparable} text.
 * @param {Object} wanted The robot task the address names, by `RobotTaskKey`; parts it
 *   leaves out match every bundle.
 * @param {Object|null} robotTask The `RobotTask` the bundle or run records, or null.
 * @param {Object} labels The labels shown for the bundle, by `RobotTaskKey`.
 * @returns {boolean} Whether it matches.
 */
export function isRobotTask(wanted, robotTask, labels = {}) {
  return Object.values(RobotTaskKey).every((part) => {
    if (wanted[part] === undefined) return true;
    const names = [robotTask?.[part], labels[part]].filter(Boolean).map(comparable);
    return names.includes(comparable(wanted[part]));
  });
}

/**
 * Whether a bundle's name is the one a robot task demo records the robot task under,
 * `<environment>_<robot>_<task>`, in any environment when the address names none; for
 * bundles saved before they recorded their robot task.
 * @param {Object} wanted The robot task the address names, by `RobotTaskKey`.
 * @param {string} name A bundle name.
 * @returns {boolean} Whether the name is that robot task's; false when the address does
 *   not name both robot and task.
 */
export function isNamedAfter(wanted, name) {
  const robot = wanted[RobotTaskKey.ROBOT];
  const task = wanted[RobotTaskKey.TASK];
  if (robot === undefined || task === undefined) return false;
  const tail = [robot, task].join(NAME_PART_SEPARATOR).toLowerCase();
  const environment = wanted[RobotTaskKey.ENVIRONMENT];
  const lowered = name.toLowerCase();
  if (environment !== undefined) return lowered === [environment.toLowerCase(), tail].join(NAME_PART_SEPARATOR);
  return lowered.endsWith(NAME_PART_SEPARATOR + tail);
}

/**
 * @param {Object} wanted The robot task an address names, by `RobotTaskKey`.
 * @returns {string} It in words, such as `panda_omron doing TurnOnSinkFaucet in
 *   robocasa_kitchen`.
 */
export function describeRobotTask(wanted) {
  const robot = wanted[RobotTaskKey.ROBOT] ?? 'any robot';
  const task = wanted[RobotTaskKey.TASK] ?? 'any task';
  const environment = wanted[RobotTaskKey.ENVIRONMENT];
  return `${robot} doing ${task}` + (environment === undefined ? '' : ` in ${environment}`);
}
