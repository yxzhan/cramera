import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ObjectModelKey } from 'cramera-viewer/protocol.js';
import { FakeDocument } from 'cramera-testing/fake-document.mjs';
import { DomEvent, PlanAction } from '../../src/cramera_plan_builder/web/builder/elements.js';
import { ObjectPictures } from '../../src/cramera_plan_builder/web/builder/object-pictures.js';
import { ObjectPicker, PickerText, readableName } from '../../src/cramera_plan_builder/web/builder/object-picker.js';

const settled = () => new Promise((resolve) => setImmediate(resolve));
const byAction = (root, action) => root.findAll((element) => element.dataset.action === action);
const model = (identifier, name, extra = {}) => ({ [ObjectModelKey.IDENTIFIER]: identifier, [ObjectModelKey.NAME]: name, ...extra });

/**
 * A catalog of two groups and models of no group, one model with a shipped picture.
 */
const MODELS = [
  model('milk.stl', 'milk'),
  model('lib/objects/cubes/red_cube/model.urdf', 'Red cube', { [ObjectModelKey.GROUP]: 'Cubes', [ObjectModelKey.THUMBNAIL]: 'object-thumbnails/lib/objects/cubes/red_cube/model.urdf?v=1' }),
  model('lib/objects/lab/scale/model.urdf', 'Laboratory Scale', { [ObjectModelKey.GROUP]: 'Laboratory', [ObjectModelKey.DESCRIPTION]: 'A bench scale with a glass draft shield.' }),
  model('lib/objects/cubes/blue_cube/model.urdf', 'Blue cube', { [ObjectModelKey.GROUP]: 'Cubes' }),
];

/**
 * Renders pictures on demand: each render waits until the test finishes it.
 */
class FakeSnapshots {
  constructor() {
    this.asked = [];
    this.pending = new Map();
  }

  take(identifier) {
    this.asked.push(identifier);
    return new Promise((resolve, reject) => this.pending.set(identifier, { resolve, reject }));
  }

  finish(identifier, picture = `data:image/png;base64,${identifier}`) {
    this.pending.get(identifier).resolve(picture);
    this.pending.delete(identifier);
  }

  fail(identifier) {
    this.pending.get(identifier).reject(new Error('no WebGL'));
    this.pending.delete(identifier);
  }
}

function openPicker({ models = MODELS, snapshots = null } = {}) {
  const document = new FakeDocument();
  const kept = [];
  const warnings = [];
  const pictures = new ObjectPictures({
    url: (address) => `/api/plugins/plan-builder/${address}`,
    snapshot: snapshots ? (identifier) => snapshots.take(identifier) : null,
    keep: async (identifier, picture) => kept.push([identifier, picture]),
    schedule: (task) => task(),
    warn: (...parts) => warnings.push(parts.join(' ')),
  });
  const picked = [];
  const picker = new ObjectPicker(document, pictures, (identifier) => picked.push(identifier));
  picker.open(models);
  const dialog = picker.dialog;
  const tiles = () => byAction(dialog, PlanAction.PICK_OBJECT);
  const shown = () => tiles().filter((tile) => !tile.hidden).map((tile) => tile.dataset.model);
  const search = byAction(dialog, PlanAction.SEARCH_OBJECTS)[0];
  const type = (text) => {
    search.value = text;
    search.dispatch(DomEvent.INPUT);
  };
  return { document, picker, dialog, tiles, shown, search, type, picked, kept, warnings };
}

const headings = (dialog) => dialog.findAll((element) => element.tagName === 'H3' && !element.hidden && !element.parentElement.hidden).map((element) => element.textContent);

// %% tiles

test('the picker opens as a modal dialog of every model, grouped, with the search focused', () => {
  const { document, dialog, shown, search } = openPicker();
  assert.equal(dialog.tagName, 'DIALOG');
  assert.equal(dialog.open, true);
  assert.equal(dialog.parentElement, document.body);
  assert.equal(document.activeElement, search);
  assert.deepEqual(headings(dialog), ['Cubes', 'Laboratory', PickerText.OTHER]);
  assert.deepEqual(shown(), [MODELS[1], MODELS[3], MODELS[2], MODELS[0]].map((item) => item[ObjectModelKey.IDENTIFIER]));
});

test('a tile shows the name, the description and the picture, or a placeholder', () => {
  const { tiles } = openPicker();
  const [red, blue, scale] = tiles();
  assert.match(red.innerText, /Red cube/);
  const picture = red.findAll((element) => element.tagName === 'IMG')[0];
  assert.equal(picture.src, '/api/plugins/plan-builder/object-thumbnails/lib/objects/cubes/red_cube/model.urdf?v=1');
  assert.equal(picture.alt, '');
  assert.equal(blue.findAll((element) => element.tagName === 'IMG').length, 0);
  assert.equal(blue.findAll((element) => element.className === 'tile-picture placeholder').length, 1);
  assert.match(scale.innerText, /A bench scale with a glass draft shield\./);
});

test('a bare mesh\'s file name is shown as words, a name with spaces as given', () => {
  assert.equal(readableName('big-knife'), 'Big knife');
  assert.equal(readableName('miele_washing_machine_body'), 'Miele washing machine body');
  assert.equal(readableName('Laboratory Scale'), 'Laboratory Scale');
  const { tiles } = openPicker();
  assert.match(tiles()[3].innerText, /^Milk/);
});

test('a catalog of no groups shows its tiles without headings', () => {
  const { dialog, shown } = openPicker({ models: [MODELS[0]] });
  assert.deepEqual(headings(dialog), []);
  assert.deepEqual(shown(), ['milk.stl']);
});

// %% finding

test('typing filters the tiles by name, description and group, and says when none matches', () => {
  const { dialog, shown, type } = openPicker();
  type('CUBE');
  assert.deepEqual(shown(), [MODELS[1], MODELS[3]].map((item) => item[ObjectModelKey.IDENTIFIER]));
  assert.deepEqual(headings(dialog), ['Cubes']);
  type('glass');
  assert.deepEqual(shown(), [MODELS[2][ObjectModelKey.IDENTIFIER]]);
  type('laboratory');
  assert.deepEqual(shown(), [MODELS[2][ObjectModelKey.IDENTIFIER]]);
  type('anvil');
  assert.deepEqual(shown(), []);
  const none = dialog.findAll((element) => element.className === 'picker-none')[0];
  assert.equal(none.hidden, false);
  assert.match(none.textContent, /anvil/);
  type('');
  assert.equal(shown().length, MODELS.length);
  assert.equal(none.hidden, true);
});

test('a group chip shows only its group, together with the search', () => {
  const { dialog, shown, type } = openPicker();
  const chips = byAction(dialog, PlanAction.OBJECT_GROUP);
  assert.deepEqual(chips.map((chip) => chip.textContent), [PickerText.ALL, 'Cubes', 'Laboratory', PickerText.OTHER]);
  chips[1].click();
  assert.equal(chips[1].getAttribute('aria-pressed'), 'true');
  assert.deepEqual(shown(), [MODELS[1], MODELS[3]].map((item) => item[ObjectModelKey.IDENTIFIER]));
  type('blue');
  assert.deepEqual(shown(), [MODELS[3][ObjectModelKey.IDENTIFIER]]);
  chips[0].click();
  type('');
  assert.equal(shown().length, MODELS.length);
});

// %% keyboard

test('the arrow keys move between the shown tiles and Enter in the search picks the first', () => {
  const { document, dialog, tiles, type, search, picked } = openPicker();
  // a key pressed on a tile reaches the dialog's listener, as it bubbles in the browser
  const key = (target, name) => (target === search ? search : dialog).dispatch(DomEvent.KEY_DOWN, { key: name, target });
  key(search, 'ArrowDown');
  assert.equal(document.activeElement, tiles()[0]);
  key(tiles()[0], 'ArrowRight');
  assert.equal(document.activeElement, tiles()[1]);
  key(tiles()[1], 'ArrowLeft');
  assert.equal(document.activeElement, tiles()[0]);
  key(tiles()[0], 'ArrowUp');
  assert.equal(document.activeElement, tiles()[0]);
  type('scale');
  key(search, 'Enter');
  assert.deepEqual(picked, [MODELS[2][ObjectModelKey.IDENTIFIER]]);
  assert.equal(dialog.open, false);
});

test('Escape and the close button close the picker without picking', () => {
  const { picker, dialog, picked } = openPicker();
  dialog.dispatch(DomEvent.KEY_DOWN, { key: 'Escape' });
  assert.equal(dialog.open, false);
  picker.open(MODELS);
  byAction(dialog, PlanAction.CLOSE_OBJECTS)[0].click();
  assert.equal(dialog.open, false);
  assert.deepEqual(picked, []);
});

test('picking a tile hands its model over and closes the picker', () => {
  const { dialog, tiles, picked } = openPicker();
  tiles()[1].click();
  assert.deepEqual(picked, [MODELS[3][ObjectModelKey.IDENTIFIER]]);
  assert.equal(dialog.open, false);
});

// %% pictures

test('the models without a picture are rendered one after another and kept', async () => {
  const snapshots = new FakeSnapshots();
  const { tiles, kept } = openPicker({ snapshots });
  const blue = MODELS[3][ObjectModelKey.IDENTIFIER];
  assert.deepEqual(snapshots.asked, [blue]);
  snapshots.finish(blue);
  await settled();
  const picture = tiles()[1].findAll((element) => element.tagName === 'IMG')[0];
  assert.equal(picture.src, `data:image/png;base64,${blue}`);
  assert.deepEqual(kept, [[blue, picture.src]]);
  assert.equal(snapshots.asked.length, 2);
});

test('a failed render leaves the placeholder and is told on the console', async () => {
  const snapshots = new FakeSnapshots();
  const { tiles, warnings } = openPicker({ snapshots });
  snapshots.fail(MODELS[3][ObjectModelKey.IDENTIFIER]);
  await settled();
  assert.equal(tiles()[1].findAll((element) => element.className === 'tile-picture placeholder').length, 1);
  assert.match(warnings[0], /Blue cube|blue_cube/);
  assert.equal(snapshots.asked.length, 2);
});

test('closing the picker stops the renders still waiting', async () => {
  const snapshots = new FakeSnapshots();
  const { picker } = openPicker({ snapshots });
  picker.close();
  snapshots.finish(MODELS[3][ObjectModelKey.IDENTIFIER]);
  await settled();
  assert.equal(snapshots.asked.length, 1);
});

test('a picture rendered once is shown again without rendering', async () => {
  const snapshots = new FakeSnapshots();
  const { picker, tiles } = openPicker({ snapshots });
  const blue = MODELS[3][ObjectModelKey.IDENTIFIER];
  snapshots.finish(blue);
  await settled();
  picker.close();
  picker.open(MODELS);
  assert.equal(tiles()[1].findAll((element) => element.tagName === 'IMG')[0].src, `data:image/png;base64,${blue}`);
  assert.equal(snapshots.asked.filter((asked) => asked === blue).length, 1);
});
