'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { VoiceDetector } = require('../src/main/vad');

const tone = seconds => Float32Array.from({ length: Math.round(seconds * 16000) }, (_, i) => 0.2 * Math.sin(i / 8));
const silence = seconds => new Float32Array(Math.round(seconds * 16000));

test('energy detector reports the end of each stretch of speech', () => {
  const v = new VoiceDetector();
  assert.strictEqual(v.engine, 'energy');
  const ends = [];
  for (const part of [silence(0.5), tone(1), silence(0.5), tone(1), silence(0.5)]) ends.push(...v.accept(part));
  assert.strictEqual(ends.length, 2);
  assert.ok(Math.abs(ends[0] / 16000 - 1.5) < 0.1, String(ends));
  assert.ok(Math.abs(ends[1] / 16000 - 3.0) < 0.1, String(ends));
});

test('Silero VAD runs when the speech runtime is available', { skip: !(() => { try { require('sherpa-onnx-node'); return true; } catch { return false; } })() }, () => {
  const sherpa = require('sherpa-onnx-node');
  const v = new VoiceDetector({ sherpa, modelPath: path.join(__dirname, '..', 'assets', 'models', 'silero_vad.onnx') });
  assert.strictEqual(v.engine, 'silero');
  v.accept(silence(1));
  assert.strictEqual(v.heardSpeech, false);
});
