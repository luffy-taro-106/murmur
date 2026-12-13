'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Hotkeys, keyChoices, defaultKey, TAP_MS, DOUBLE_TAP_MS } = require('../src/main/hotkeys');

const hook = { UiohookKey: { Escape: 1, AltRight: 3640, MetaRight: 3676, CtrlRight: 3613, ShiftRight: 54, Alt: 56, F13: 91, F14: 92, F15: 93, F18: 101, F19: 102, E: 18 } };

function setup() {
  let clock = 1000;
  const keys = new Hotkeys({ hook, now: () => clock });
  keys.setKey({ code: 3640 });
  const events = [];
  for (const name of ['press', 'release', 'tap', 'handsfree', 'chord', 'escape']) keys.on(name, () => events.push(name));
  return { keys, events, advance: ms => { clock += ms; } };
}

test('hold and release is push-to-talk', () => {
  const { keys, events, advance } = setup();
  keys.onDown(3640); keys.onDown(3640); // auto-repeat ignored
  advance(TAP_MS + 200); keys.onUp(3640);
  assert.deepStrictEqual(events, ['press', 'release']);
});

test('double tap starts hands-free', () => {
  const { keys, events, advance } = setup();
  keys.onDown(3640); advance(80); keys.onUp(3640);
  advance(150); keys.onDown(3640); advance(60); keys.onUp(3640);
  assert.deepStrictEqual(events, ['press', 'handsfree']);
});

test('a single tap reports a tap after the window', async () => {
  const { keys, events, advance } = setup();
  keys.onDown(3640); advance(80); keys.onUp(3640);
  await new Promise(r => setTimeout(r, DOUBLE_TAP_MS + 40));
  assert.deepStrictEqual(events, ['press', 'tap']);
});

test('another key while held is a chord, and Esc cancels', () => {
  const { keys, events, advance } = setup();
  keys.onDown(3640); keys.onDown(18); advance(500); keys.onUp(3640); keys.onDown(1);
  assert.deepStrictEqual(events, ['press', 'chord', 'escape']);
});

test('capture returns the next key without acting on it', async () => {
  const { keys, events } = setup();
  const next = keys.captureNext();
  keys.onDown(92);
  assert.strictEqual(await next, 92);
  assert.deepStrictEqual(events, []);
});

test('default keys per platform', () => {
  assert.strictEqual(defaultKey('darwin', hook).code, 3640);
  assert.strictEqual(defaultKey('win32', hook).code, 3613);
  assert.ok(keyChoices('darwin', hook)[0].label.includes('Option'));
});
