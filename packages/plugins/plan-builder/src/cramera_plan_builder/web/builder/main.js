/**
 * Starts the builder page in the browser.
 */

import { ViewerRoute } from '../../../protocol.js';
import { ViewerApi } from '../../../core/viewer-api.js';
import { UpdateStream } from '../../../core/updates.js';
import { pageShown } from '../../../app/site-header.js';
import { PlanBuilderApi } from './builder-api.js';
import { BuilderEnvironment, BuilderPage } from './builder-page.js';
import { liveClientOf } from './live-client.js';
import { ObjectSnapshot } from './object-snapshot.js';
import { PlanScene } from './plan-scene.js';
import * as sdk from '../../../sdk/v1/index.js';

/**
 * The viewer's page, relative to the builder page.
 */
const VIEWER_PAGE = '../../';

/**
 * The element the page is built into.
 */
const ROOT_IDENTIFIER = 'plan-builder';

const viewer = new URL(VIEWER_PAGE, window.location.href).href;
const fetch = window.fetch.bind(window);
const api = new PlanBuilderApi(fetch, viewer);
const viewerApi = new ViewerApi(fetch, viewer);
// Without the viewer's information the page points at every page of the viewer; the
// console says why it could not be read.
const info = await viewerApi.info().catch((error) => {
  console.warn('The viewer\'s information could not be read; the page names every page:', error);
  return {};
});
const snapshots = PlanScene.isAvailable(document) ? new ObjectSnapshot() : null;
const environment = new BuilderEnvironment({
  document,
  api,
  live: (base) => liveClientOf(fetch, base, viewerApi.url(ViewerRoute.LIVE_RELAY)),
  storage: window.localStorage,
  query: new URLSearchParams(window.location.search),
  createScene: PlanScene.isAvailable(document) ? (container, listeners) => new PlanScene(container, viewerApi, (model) => api.objectUrl(model), (model) => api.robotUrl(model), listeners) : null,
  window,
  timer: { repeat: (callback, interval) => window.setInterval(callback, interval), cancel: (handle) => window.clearInterval(handle) },
  pageShown: (identity) => pageShown(info, identity),
  snapshot: snapshots ? (model) => snapshots.take(api.objectUrl(model), model) : null,
  importModule: (url) => import(url),
  sdk,
  updates: UpdateStream.of(window, viewer),
});
const root = document.getElementById(ROOT_IDENTIFIER);
const page = new BuilderPage(root, environment);
window.addEventListener('pagehide', () => page.dispose());
page.start().catch((error) => page.fail(error.message));
