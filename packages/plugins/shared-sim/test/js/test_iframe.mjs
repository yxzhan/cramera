import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LOBBY, chosenLobby, followed, frameAddresses, lobbyParams, shared,
} from '../../src/cramera_shared_sim/web/iframe.js';

const PAGE = 'https://cramera.example.org/plugins/shared-sim/shared-sim.html';
const LOBBY_ORIGIN = new URL(LOBBY).origin;

test('a lobby from the published origin or this computer is shown', () => {
  for (const value of [
    `${LOBBY_ORIGIN}/robot-lobby-test/`,
    'http://localhost:8080/',
    'http://127.0.0.1:5173/index.html',
    'https://[::1]:8443/',
  ]) {
    assert.equal(chosenLobby(value, PAGE)?.href, new URL(value).href, value);
  }
});

test('a lobby that is not http(s) or from elsewhere is not shown', () => {
  for (const value of [
    'javascript:document.title="XSS"//',
    'JavaScript:alert(1)//',
    ' javascript:alert(1)//',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    'https://evil.example.com/',
    'http://localhost.evil.example.com/',
    'https://yxzhan.github.io.evil.example.com/',
    '//evil.example.com/',
    'http://[not a url',
    '',
    null,
  ]) {
    assert.equal(chosenLobby(value, PAGE), null, String(value));
  }
});

test('a javascript: lobby falls back to the published one and stays out of the links', () => {
  const { source, embed, rejected } = frameAddresses(`${PAGE}?lobby=${encodeURIComponent('javascript:alert(1)//')}`);
  assert.equal(rejected, true);
  assert.equal(source.origin + source.pathname, LOBBY);
  assert.equal(embed.href, PAGE);
});

test('without server or local the lobby starts its shared world', () => {
  const { source, embed, rejected } = frameAddresses(`${PAGE}?stage=kitchen`);
  assert.equal(rejected, false);
  assert.equal(source.origin + source.pathname, LOBBY);
  assert.deepEqual([...source.searchParams], [['stage', 'kitchen'], ['online', ''], ['embed', PAGE]]);
  assert.equal(embed.href, PAGE);
});

test('server or local go to the lobby as they are, without online', () => {
  const server = frameAddresses(`${PAGE}?server=${encodeURIComponent('https://hub.example.org/x?token=t')}`).source;
  assert.equal(server.searchParams.get('server'), 'https://hub.example.org/x?token=t');
  assert.equal(server.searchParams.has('online'), false);
  const local = frameAddresses(`${PAGE}?local`).source;
  assert.equal(local.searchParams.has('local'), true);
  assert.equal(local.searchParams.has('online'), false);
});

test('a chosen lobby is opened and kept in the links the lobby gives', () => {
  const { source, embed } = frameAddresses(`${PAGE}?lobby=${encodeURIComponent('http://localhost:8080/')}&local`);
  assert.equal(source.origin, 'http://localhost:8080');
  assert.equal(source.searchParams.get('embed'), `${PAGE}?lobby=${encodeURIComponent('http://localhost:8080/')}`);
  assert.equal(embed.searchParams.get('lobby'), 'http://localhost:8080/');
});

test("this page's and the lobby's own parameters are not shared", () => {
  assert.deepEqual(
    shared('?lobby=http://localhost/&embed=x&online&server=s&stage=k'),
    [['server', 's'], ['stage', 'k']],
  );
});

const frameWindow = {};
const message = (data, { source = frameWindow, origin = LOBBY_ORIGIN } = {}) => ({ data, source, origin });

test("the lobby's url message is taken", () => {
  const pairs = lobbyParams(message({ type: 'robot-lobby:url', params: [['server', 's'], ['stage', 3]] }), frameWindow, LOBBY_ORIGIN);
  assert.deepEqual(pairs, [['server', 's'], ['stage', '3']]);
});

test('messages from another window or origin, or of another kind, are not taken', () => {
  const url = { type: 'robot-lobby:url', params: [['server', 's']] };
  assert.equal(lobbyParams(message(url, { source: {} }), frameWindow, LOBBY_ORIGIN), null);
  assert.equal(lobbyParams(message(url, { origin: 'https://evil.example.com' }), frameWindow, LOBBY_ORIGIN), null);
  assert.equal(lobbyParams(message(url), null, LOBBY_ORIGIN), null);
  assert.equal(lobbyParams(message({ type: 'robot-lobby:params', params: [] }), frameWindow, LOBBY_ORIGIN), null);
  assert.equal(lobbyParams(message({ type: 'robot-lobby:url', params: 'server=s' }), frameWindow, LOBBY_ORIGIN), null);
  assert.equal(lobbyParams(message({ type: 'robot-lobby:url', params: [['a']] }), frameWindow, LOBBY_ORIGIN), null);
  assert.equal(lobbyParams(message(null), frameWindow, LOBBY_ORIGIN), null);
});

test("this page's address follows the lobby's parameters, keeping its hash and lobby", () => {
  const embed = new URL(`${PAGE}?lobby=${encodeURIComponent('http://localhost:8080/')}`);
  const next = followed([['server', 's'], ['stage', 'k']], embed, `${embed.href}&local#view`);
  assert.deepEqual([...next.searchParams], [['lobby', 'http://localhost:8080/'], ['server', 's'], ['stage', 'k']]);
  assert.equal(next.hash, '#view');
});

test('an address that holds the parameters already stays', () => {
  const embed = new URL(PAGE);
  assert.equal(followed([['server', 's']], embed, `${PAGE}?server=s`), null);
  assert.equal(followed([['server', 's'], ['embed', 'x']], embed, `${PAGE}?server=s`), null);
});
