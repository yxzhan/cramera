/**
 * Syncing the plan's objects with what an attached robot sees, as its robot profile
 * declares (`RobotSync`): a robot that sees its whole workspace replaces the objects with
 * what one look finds; a robot that sees only what is in view updates the objects in its
 * camera's view and keeps the others where they were last seen.
 */

import { PlannedObjectKey, RobotSync, SceneScanKey } from '../../../protocol.js';
import { PlanPose } from './poses.js';

/**
 * How far, in metres, an object seen again may lie from where the plan has it and still
 * count as where it was: a camera reports a still object a few millimetres apart from
 * look to look.
 */
export const MOVED_DISTANCE = 0.01;

/**
 * How far, in radians, an object seen again may be turned from how the plan has it and
 * still count as unturned.
 */
export const TURNED_ANGLE = (5 * Math.PI) / 180;

/**
 * What the page says about syncing, in the person's words.
 */
export const SyncText = Object.freeze({
  /**
   * @param {string} sync The robot's `RobotSync`.
   * @returns {string} The button's label.
   */
  button: (sync) => (sync === RobotSync.VIEW ? 'Look from here' : 'Scan the workspace'),
  /**
   * @param {string} sync The robot's `RobotSync`.
   * @returns {string} What the button does, when pointed at.
   */
  hint: (sync) =>
    sync === RobotSync.VIEW
      ? 'Updates the objects the robot sees from where it stands now; the others keep where they were last seen. Nothing moves.'
      : 'Looks through the robot\'s camera once and offers to replace the objects with what it sees. Nothing moves.',
  /**
   * @param {string} sync The robot's `RobotSync`.
   * @returns {string} The request's name, as the subject of a sentence.
   */
  request: (sync) => (sync === RobotSync.VIEW ? 'The look' : 'The scan'),
  /**
   * @param {string} sync The robot's `RobotSync`.
   * @param {string} robot The robot's label.
   * @returns {string} The confirmation's question.
   */
  question: (sync, robot) => (sync === RobotSync.VIEW ? `Update the objects ${robot} sees from here?` : `Replace the objects with what ${robot} sees?`),
  APPLY: 'Apply',
  KEEP: 'Keep the current objects',
  UNDO: 'One Undo brings the objects back.',
  ADDED: 'Added',
  MOVED: 'Moved',
  /**
   * @param {string} sync The robot's `RobotSync`.
   * @returns {string} The heading of the objects a look did not find.
   */
  gone: (sync) => (sync === RobotSync.VIEW ? 'Gone from view' : 'Gone'),
  KEPT: 'Out of view, kept',
  /**
   * @param {number} count How many objects seen no object model matches.
   * @returns {string} What the confirmation says about them.
   */
  unrecognized: (count) => `${count} ${count === 1 ? 'object' : 'objects'} seen that no object model matches ${count === 1 ? 'is' : 'are'} left out.`,
  /**
   * @param {string} sync The robot's `RobotSync`.
   * @returns {string} What the page says when the camera saw everything where the plan has it.
   */
  unchanged: (sync) => (sync === RobotSync.VIEW ? 'Nothing changed in view: the objects the camera sees are where the plan has them.' : 'Nothing changed: the camera sees the objects where the plan has them.'),
  NOT_IN_VIEW: 'The camera does not see the workspace now, so nothing changed. Check the camera, then scan again.',
  CHANGED_MEANWHILE: 'The objects changed while you looked at the changes, so nothing was applied. Look again.',
  RUNNING: 'A run is going, so nothing was applied. Look again once it ends.',
  KEPT_CURRENT: 'The objects stay as they were.',
  /**
   * @param {SyncResult} result An applied sync.
   * @returns {string} What the page says once it was applied.
   */
  applied: (result) => `Objects updated: ${[[result.added.length, 'added'], [result.moved.length, 'moved'], [result.gone.length, 'gone']].filter(([count]) => count > 0).map(([count, what]) => `${count} ${what}`).join(', ')}.`,
});

/**
 * A sync worked out: the objects it leaves the plan with, and what it changes.
 */
export class SyncResult {
  /**
   * @param {Array<Object>} objects The plan's objects after the sync.
   * @param {Array<string>} added The identities of the objects seen that the plan lacked.
   * @param {Array<{identifier: string, distance: number}>} moved The objects seen
   *   elsewhere, with how far, in metres, from where the plan had them.
   * @param {Array<string>} gone The identities of the plan's objects the look did not
   *   find where it looked.
   * @param {Array<string>} kept The identities of the plan's objects out of view.
   */
  constructor(objects, added, moved, gone, kept) {
    this.objects = objects;
    this.added = added;
    this.moved = moved;
    this.gone = gone;
    this.kept = kept;
  }

  /**
   * @returns {boolean} Whether the sync adds, moves or removes an object.
   */
  changes() {
    return this.added.length + this.moved.length + this.gone.length > 0;
  }
}

/**
 * @param {Array<number>} before A pose.
 * @param {Array<number>} after Another pose.
 * @returns {number} The angle, in radians, turning one orientation into the other.
 */
function turned(before, after) {
  const dot = [3, 4, 5, 6].reduce((sum, index) => sum + before[index] * after[index], 0);
  return 2 * Math.acos(Math.min(1, Math.abs(dot)));
}

/**
 * Work out what a look leaves the plan's objects as.
 * @param {Array<Object>} objects The plan's objects.
 * @param {Object} scan The `SceneScan` of the look, of these objects.
 * @param {string} sync How the robot syncs, a `RobotSync`.
 * @param {string} time When the robot looked, as an ISO 8601 time; a robot that sees
 *   only what is in view stamps the objects it saw with it.
 * @returns {SyncResult} An object seen keeps its place unless it lies more than
 *   {@link MOVED_DISTANCE} away or is turned more than {@link TURNED_ANGLE}; one the plan
 *   holds that the look did not find is gone, where a robot that sees only what is in
 *   view keeps it while it lay out of view; a new object seen is added.
 */
export function syncObjects(objects, scan, sync, time) {
  const seen = new Set(scan[SceneScanKey.SEEN] ?? []);
  const inView = new Set(scan[SceneScanKey.IN_VIEW] ?? []);
  const scanned = new Map(scan[SceneScanKey.OBJECTS].map((item) => [item[PlannedObjectKey.IDENTIFIER], item]));
  const held = new Set(objects.map((item) => item[PlannedObjectKey.IDENTIFIER]));
  const stamped = (item) => (sync === RobotSync.VIEW ? { ...item, [PlannedObjectKey.LAST_SEEN]: time } : { ...item });
  const result = new SyncResult([], [], [], [], []);
  for (const item of objects) {
    const identifier = item[PlannedObjectKey.IDENTIFIER];
    if (seen.has(identifier) && scanned.has(identifier)) {
      const pose = item[PlannedObjectKey.POSE];
      const found = scanned.get(identifier)[PlannedObjectKey.POSE];
      const distance = Math.hypot(...PlanPose.position(found).map((value, axis) => value - PlanPose.position(pose)[axis]));
      const moved = distance > MOVED_DISTANCE || turned(pose, found) > TURNED_ANGLE;
      if (moved) result.moved.push({ identifier, distance });
      result.objects.push(stamped(moved ? { ...item, [PlannedObjectKey.POSE]: found } : item));
    } else if (sync === RobotSync.WORKSPACE || inView.has(identifier)) {
      result.gone.push(identifier);
    } else {
      result.kept.push(identifier);
      result.objects.push(item);
    }
  }
  for (const item of scan[SceneScanKey.OBJECTS]) {
    const identifier = item[PlannedObjectKey.IDENTIFIER];
    if (held.has(identifier) || !seen.has(identifier)) continue;
    result.added.push(identifier);
    result.objects.push(stamped(item));
  }
  return result;
}

/**
 * @param {Array<Object>} objects The plan's objects.
 * @returns {Set<string>} The identities of the objects the robot's latest look did not
 *   see: those last seen before the newest time any object was seen. An object never
 *   seen, as one added by hand, is none of them.
 */
export function unseenInLatestLook(objects) {
  const times = objects.map((item) => item[PlannedObjectKey.LAST_SEEN]).filter(Boolean);
  if (times.length === 0) return new Set();
  const latest = times.reduce((newest, time) => (Date.parse(time) > Date.parse(newest) ? time : newest));
  return new Set(objects.filter((item) => item[PlannedObjectKey.LAST_SEEN] && Date.parse(item[PlannedObjectKey.LAST_SEEN]) < Date.parse(latest)).map((item) => item[PlannedObjectKey.IDENTIFIER]));
}

/**
 * @param {string} time When an object was last seen, as an ISO 8601 time.
 * @param {number} now The time now, in milliseconds since the epoch.
 * @returns {string} The object's note: "last seen" and the time of day, with the date
 *   when it was not today.
 */
export function lastSeenText(time, now) {
  const seen = new Date(time);
  const pad = (value) => String(value).padStart(2, '0');
  const clock = `${pad(seen.getHours())}:${pad(seen.getMinutes())}`;
  const today = new Date(now).toDateString() === seen.toDateString();
  return today ? `last seen ${clock}` : `last seen ${seen.getDate()} ${seen.toLocaleString('en', { month: 'short' })} ${clock}`;
}
