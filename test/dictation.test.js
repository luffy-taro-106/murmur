'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Dictation } = require('../src/main/dictation');

const tone = seconds => Float32Array.from({ length: Math.round(seconds * 16000) }, (_, i) => 0.2 * Math.sin(i / 8));
const silence = seconds => new Float32Array(Math.round(seconds * 16000));
const join = (...parts) => { const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
const tick = () => new Promise(resolve => setImmediate(resolve));

// Fake model: "says" how much audio it heard, so tests can see where cuts fell.
function fakeModel() {
  const calls = [];
  const transcribe = async samples => { calls.push(samples.length); await tick(); return `[${(samples.length / 16000).toFixed(1)}s].`; };
  return { calls, transcribe };
}

async function feed(d, audio) {
  for (let i = 0; i < audio.length; i += 1600) { d.push(audio.slice(i, i + 1600)); await tick(); }
}

test('phrases are cut at pauses, transcribed in order, and joined', async () => {
  const model = fakeModel(), commits = [];
  const d = new Dictation({ id: 1, mode: 'handsfree', source: 'mic', transcribe: model.transcribe, onCommit: (text, i) => commits.push(i) });
  await feed(d, join(tone(3), silence(1.2), tone(2), silence(0.3)));
  const text = await d.finish();
  const parts = text.match(/\[(\d+\.\d)s\]/g);
  assert.strictEqual(parts.length, 2, text);
  assert.ok(parseFloat(parts[0].slice(1)) >= 3 && parseFloat(parts[0].slice(1)) < 3.5, text);
  assert.deepStrictEqual(commits, [0]);       // the last phrase is returned by finish(), not committed
  assert.deepStrictEqual(d.pieces.length, 2);
});

test('the text is ready at once when a preview already heard everything', async () => {
  const model = fakeModel();
  const d = new Dictation({ id: 2, mode: 'ptt', source: 'mic', transcribe: model.transcribe });
  await feed(d, join(silence(0.2), tone(2), silence(0.4)));
  const before = model.calls.length;
  await d.finish();
  assert.ok(d.stats.reused >= 1, JSON.stringify(d.stats));
  assert.strictEqual(model.calls.length, before, 'no new decode after stopping');
});

test('live updates carry the words heard so far', async () => {
  const model = fakeModel(), updates = [];
  const d = new Dictation({ id: 3, mode: 'ptt', source: 'mic', transcribe: model.transcribe, onUpdate: u => updates.push(u.text) });
  await feed(d, join(tone(1.5), silence(0.4), tone(1.5)));
  assert.ok(updates.some(Boolean), 'got a live caption before stopping');
  await d.finish();
});

test('silence produces no text and no model call', async () => {
  const model = fakeModel();
  const d = new Dictation({ id: 4, mode: 'ptt', source: 'mic', transcribe: model.transcribe });
  await feed(d, silence(2));
  assert.strictEqual(await d.finish(), '');
  assert.strictEqual(model.calls.length, 0);
});

test('a monologue with no pauses is split into pieces of at most 20 s', async () => {
  const model = fakeModel();
  const d = new Dictation({ id: 5, mode: 'handsfree', source: 'system', transcribe: model.transcribe });
  await feed(d, tone(45));
  const text = await d.finish();
  const parts = text.match(/\[(\d+\.\d)s\]/g).map(p => parseFloat(p.slice(1)));
  assert.ok(parts.length >= 3, text);
  for (const seconds of parts) assert.ok(seconds <= 20.01, text);
  assert.ok(Math.abs(parts.reduce((a, b) => a + b, 0) - 45) < 0.2, text);
});

test('a model failure is reported', async () => {
  const d = new Dictation({ id: 6, mode: 'ptt', source: 'mic', transcribe: async () => { throw new Error('boom'); } });
  await feed(d, tone(1));
  await assert.rejects(d.finish(), /boom/);
});
