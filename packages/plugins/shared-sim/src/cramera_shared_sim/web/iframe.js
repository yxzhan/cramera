/**
 * The lobby's frame on the Shared Sim page, without the page itself: which lobby
 * the frame opens, with which parameters, and how this page's address follows the
 * lobby's (shared-sim-main.js wires them to the page).
 *
 * The lobby is published on its own, at LOBBY; `?lobby=<url>` on this page shows
 * another copy instead (a local `npm start`, a test build), from LOBBY's origin or
 * this computer only, over http(s): the frame may reach the local network, and a
 * `javascript:` address would run in this page's origin.
 * This page's other parameters go to the lobby as they are: `?server=<url>` joins that
 * shared world, `?local` keeps the physics in the page, `?stage=<id>` opens a stage.
 * Without `server` or `local` the lobby gets `?online`: it starts its shared world on
 * Binder as it opens (Start shared world, without the click), unless the last one it
 * joined in this browser still answers, which it rejoins.
 * The lobby gets this page's address as `?embed=`, so the links it gives others (its
 * Share panel, a stage's link) open this page rather than the lobby alone.
 *
 * The lobby tells this page its parameters (the lobby's public/js/app/embed.js),
 * `{type: 'robot-lobby:url', params}`, as it opens and whenever they change (it joined
 * a server, it took a stage); this page's address follows them, without a new history
 * entry, so a reload or a copied link opens the same world. Back and forward need no
 * message: the lobby moves with `location.href`, so they go through the frame's own
 * history, and the lobby tells its parameters again as it reopens.
 * `params` is a list of [name, value] pairs without this page's own `lobby` and the
 * lobby's own `embed` and `online`. Messages are taken only from the lobby's frame and
 * origin, as a `server` carries its access token.
 */

export const LOBBY = 'https://aicor-vrb.github.io/robot-lobby/';

/** This page's parameters that are not the lobby's. */
export const OWN = ['lobby'];

/** The lobby's parameters that are not this page's. */
export const LOBBYS_OWN = ['embed', 'online'];

/** The hosts besides LOBBY's whose lobby `?lobby=` may name: this computer. */
export const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/**
 * @param {string | null} value `?lobby=` of this page.
 * @param {string} base This page's address, which a relative `value` is taken against.
 * @returns {URL | null} The lobby `value` names, if it may be shown: http(s), from
 *   LOBBY's origin or this computer; null otherwise.
 */
export function chosenLobby(value, base) {
  if (!value) return null;
  let url;
  try {
    url = new URL(value, base);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol)) return null;
  if (url.origin === new URL(LOBBY).origin || LOCAL_HOSTS.includes(url.hostname)) return url;
  return null;
}

/**
 * @param {URLSearchParams | string} search A page's parameters.
 * @returns {string[][]} Those this page and the lobby share.
 */
export const shared = (search) =>
  [...new URLSearchParams(search)].filter(
    ([name]) => !OWN.includes(name) && !LOBBYS_OWN.includes(name),
  );

/**
 * @param {string} page This page's address.
 * @returns {{source: URL, embed: URL, rejected: boolean}} The frame's address, this
 *   page's address as the lobby's links name it (only `?lobby=`, the lobby adds its own
 *   parameters to it), and whether a `?lobby=` was given but may not be shown (LOBBY is
 *   shown instead).
 */
export function frameAddresses(page) {
  const here = new URL(page);
  const given = here.searchParams.get('lobby');
  const lobby = chosenLobby(given, here.href);
  const source = new URL(lobby ?? LOBBY);
  for (const [name, value] of shared(here.search)) source.searchParams.set(name, value);
  if (!here.searchParams.has('local') && !here.searchParams.get('server')) {
    source.searchParams.set('online', '');
  }
  const embed = new URL(here.pathname, here.href);
  if (lobby) embed.searchParams.set('lobby', given);
  source.searchParams.set('embed', embed.href);
  return { source, embed, rejected: !!given && !lobby };
}

/**
 * @param {MessageEvent} event A message to this page.
 * @param {Window | null} frameWindow The lobby's frame's window.
 * @param {string} origin The lobby's origin.
 * @returns {string[][] | null} The lobby's parameters the message tells, if it is the
 *   lobby's `robot-lobby:url`; null for any other message.
 */
export function lobbyParams(event, frameWindow, origin) {
  if (!frameWindow || event.source !== frameWindow || event.origin !== origin) return null;
  const { type, params } = event.data ?? {};
  if (type !== 'robot-lobby:url' || !Array.isArray(params)) return null;
  if (!params.every((pair) => Array.isArray(pair) && pair.length === 2)) return null;
  return params.map(([name, value]) => [String(name), String(value)]);
}

/**
 * @param {string[][]} pairs The lobby's parameters.
 * @param {URL} embed This page's address as the lobby's links name it.
 * @param {string} page This page's address now.
 * @returns {URL | null} This page's address with the lobby's parameters, or null if it
 *   holds them already.
 */
export function followed(pairs, embed, page) {
  const here = new URL(page);
  const kept = pairs.filter(([name]) => !OWN.includes(name) && !LOBBYS_OWN.includes(name));
  if (JSON.stringify(shared(here.search)) === JSON.stringify(kept)) return null;
  const next = new URL(embed.href);
  for (const [name, value] of kept) next.searchParams.append(name, value);
  next.hash = here.hash;
  return next;
}
