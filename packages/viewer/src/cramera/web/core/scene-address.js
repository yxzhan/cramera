/**
 * How a page address names what the page shows: `?scene=<name>`, `?live=<address>`,
 * `?robot=<robot>&task=<task>&environment=<environment>`, `?layout=scene`,
 * `?panel=<identity>` and `?fullscreen`.
 */

import { PageLayout, PageParameter, RobotTaskKey } from '../protocol.js';

/**
 * The query parameter naming the shown bundle.
 */
export const SCENE_PARAMETER = PageParameter.SCENE;

/**
 * The query parameter naming the live publisher the page follows.
 */
export const LIVE_PARAMETER = PageParameter.LIVE;

/**
 * The query parameter naming each part of a robot task, by its `RobotTaskKey`.
 */
export const ROBOT_TASK_PARAMETERS = Object.freeze({
  [RobotTaskKey.ROBOT]: PageParameter.ROBOT,
  [RobotTaskKey.TASK]: PageParameter.TASK,
  [RobotTaskKey.ENVIRONMENT]: PageParameter.ENVIRONMENT,
});

// %% addresses

/**
 * @param {string} href A page address.
 * @returns {string|null} The bundle it names, or null.
 */
export function sceneOf(href) {
  return new URL(href).searchParams.get(SCENE_PARAMETER);
}

/**
 * @param {string} href A page address.
 * @param {string} name A bundle name.
 * @param {Object|null} robotTask The robot task the bundle shows, by `RobotTaskKey`, or
 *   null for none.
 * @returns {URL} The address showing that bundle instead of following a live publisher,
 *   naming its robot task as {@link withRobotTask} does.
 */
export function withScene(href, name, robotTask = null) {
  const url = new URL(href);
  url.searchParams.delete(LIVE_PARAMETER);
  url.searchParams.set(SCENE_PARAMETER, name);
  return withRobotTask(url.href, robotTask);
}

/**
 * @param {string} href A page address.
 * @param {Object} robotTask A robot task, by `RobotTaskKey`.
 * @returns {URL} The address showing the newest bundle of the robot task, naming it as
 *   {@link withRobotTask} does, instead of a bundle or a live publisher.
 */
export function withNewest(href, robotTask) {
  const url = new URL(href);
  url.searchParams.delete(LIVE_PARAMETER);
  url.searchParams.delete(SCENE_PARAMETER);
  return withRobotTask(url.href, robotTask);
}

/**
 * @param {string} href A page address.
 * @returns {Object|null} The robot task it names, by `RobotTaskKey` and without the parts
 *   it leaves out, or null when it names none.
 */
export function robotTaskOf(href) {
  const query = new URL(href).searchParams;
  const named = Object.entries(ROBOT_TASK_PARAMETERS).filter(([, parameter]) => query.get(parameter));
  if (named.length === 0) return null;
  return Object.fromEntries(named.map(([part, parameter]) => [part, query.get(parameter)]));
}

/**
 * @param {string} href A page address.
 * @param {Object|null} robotTask A robot task by `RobotTaskKey`, or null for none.
 * @returns {URL} The address naming its robot and task, and its environment where the
 *   address narrowed to one already; the parts it lacks are left out.
 */
export function withRobotTask(href, robotTask) {
  const url = new URL(href);
  for (const [part, parameter] of Object.entries(ROBOT_TASK_PARAMETERS)) {
    const value = robotTask?.[part];
    const kept = part !== RobotTaskKey.ENVIRONMENT || url.searchParams.has(parameter);
    if (value && kept) url.searchParams.set(parameter, value);
    else url.searchParams.delete(parameter);
  }
  return url;
}

/**
 * @param {string} href A page address.
 * @returns {string|null} The live publisher it names, or null.
 */
export function liveAddressOf(href) {
  return new URL(href).searchParams.get(LIVE_PARAMETER);
}

/**
 * @param {string} href A page address.
 * @param {string} address A live publisher's address.
 * @param {Object|null} robotTask The robot task whose run the page waits for, by
 *   `RobotTaskKey`, or null to show whatever runs.
 * @returns {URL} The address following that publisher instead of a bundle.
 */
export function withLive(href, address, robotTask = null) {
  const url = new URL(href);
  url.searchParams.delete(SCENE_PARAMETER);
  url.searchParams.set(LIVE_PARAMETER, address);
  return withRobotTask(url.href, robotTask);
}

/**
 * @param {string} href A page address.
 * @returns {string|null} The `PageLayout` value it names, or null for the full page.
 */
export function layoutOf(href) {
  return new URL(href).searchParams.get(PageParameter.LAYOUT);
}

/**
 * @param {string} href The address of the page as it is shown.
 * @returns {URL} The address of the scene alone, as a popped-out window shows it.
 */
export function sceneAlone(href) {
  const url = new URL(href);
  url.searchParams.delete(PageParameter.PANEL);
  url.searchParams.set(PageParameter.LAYOUT, PageLayout.SCENE);
  return url;
}

/**
 * @param {string} href A page address.
 * @returns {string|null} The identity of the panel it shows first, or null.
 */
export function panelOf(href) {
  return new URL(href).searchParams.get(PageParameter.PANEL);
}

/**
 * @param {string} viewer The address of the viewer's page.
 * @param {string} panel A panel's identity.
 * @returns {URL} The viewer's page showing that panel first.
 */
export function withPanel(viewer, panel) {
  const url = new URL(viewer);
  url.searchParams.set(PageParameter.PANEL, panel);
  return url;
}

/**
 * @param {string} href A page address.
 * @returns {boolean} Whether it asks for the page on the full screen.
 */
export function fullscreenOf(href) {
  return new URL(href).searchParams.has(PageParameter.FULLSCREEN);
}
