/**
 * The Shared Sim page: Robot Lobby in a frame under cramera's top bar. The addresses
 * and the messages are iframe.js's; this file wires them to the page.
 */

import { frameAddresses, followed, lobbyParams } from './iframe.js';

const frame = document.querySelector('.shared-sim-frame');
const { source, embed, rejected } = frameAddresses(location.href);

if (rejected) {
  console.warn('Shared Sim: ?lobby= must be http(s), from the published lobby or this computer; showing the published lobby.');
}

window.addEventListener('message', (event) => {
  const pairs = lobbyParams(event, frame.contentWindow, source.origin);
  if (!pairs) return;
  const next = followed(pairs, embed, location.href);
  if (next) history.replaceState(history.state, '', next);
});

frame.src = source.href;
