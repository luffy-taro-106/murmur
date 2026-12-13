// Measures how long you wait for text after you stop talking.
// Replays a WAV in real time (100 ms frames, like the bar sends) into a
// Dictation while the model transcribes in the background, then times finish().
//
// Usage: node scripts/dev/latency-bench.js <stt-models folder> [path to dictation.js]
const path = require('node:path');
const os = require('node:os');
const { performance } = require('node:perf_hooks');
const { setTimeout: delay } = require('node:timers/promises');
const sherpa = require('sherpa-onnx-node');
const { Speech } = require(path.join(__dirname, '..', '..', 'src', 'main', 'speech.js'));

const modelsDir = process.argv[2];
const impl = require(path.resolve(process.argv[3] || path.join(__dirname, '..', '..', 'src', 'main', 'dictation.js')));
const MODEL = 'parakeet-tdt-v2';

const silence = s => new Float32Array(Math.round(s * 16000));
const join = parts => { const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
const words = t => t.toLowerCase().replace(/[^\p{L}\p{N}' ]+/gu, ' ').split(/\s+/).filter(Boolean);
function wer(ref, hyp) {
  const r = words(ref), h = words(hyp), d = Array.from({ length: r.length + 1 }, (_, i) => [i, ...Array(h.length).fill(0)]);
  for (let j = 1; j <= h.length; j++) d[0][j] = j;
  for (let i = 1; i <= r.length; i++) for (let j = 1; j <= h.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1));
  return r.length ? d[r.length][h.length] / r.length : 0;
}

async function run(speech, audio, label) {
  let firstTextAt = null; const t0 = performance.now();
  const d = new impl.Dictation({
    id: 1, mode: 'handsfree', source: 'mic',
    transcribe: samples => speech.transcribe(MODEL, samples),
    vad: { sherpa, modelPath: path.join(__dirname, '..', '..', 'assets', 'models', 'silero_vad.onnx') },
    onUpdate: u => { if (firstTextAt == null && (u.committed?.length || u.partial)) firstTextAt = performance.now() - t0; }
  });
  for (let i = 0; i < audio.length; i += 1600) {
    d.push(audio.slice(i, i + 1600));
    const wait = t0 + Math.min(audio.length, i + 1600) / 16 - performance.now();
    if (wait > 0) await delay(wait);
  }
  const stop = performance.now();
  const text = await d.finish();
  return { label, engine: d.engine, stats: d.stats, seconds: +(audio.length / 16000).toFixed(1), stopToTextMs: Math.round(performance.now() - stop), firstTextMs: firstTextAt == null ? null : Math.round(firstTextAt), text };
}

(async () => {
  const speech = new Speech({ directory: path.join(os.tmpdir(), 'murmur-models'), extraDirs: [modelsDir] });
  await speech.warmup(MODEL);
  const clip = sherpa.readWave(speech.testClip(MODEL)).samples;
  const reference = await speech.transcribe(MODEL, clip);
  const scenarios = [
    ['push-to-talk, 7 s sentence', join([silence(0.3), clip, silence(0.3)]), reference],
    ['hands-free, 34 s with pauses', join([silence(0.3), clip, silence(0.35), clip, silence(1.0), clip, silence(0.5), clip, silence(0.3)]), Array(4).fill(reference).join(' ')]
  ];
  const results = [];
  for (const [label, audio, ref] of scenarios) {
    for (let round = 0; round < 3; round++) {
      const r = await run(speech, audio, label);
      results.push({ ...r, wer: +wer(ref, r.text).toFixed(3), exact: r.text === ref });
    }
  }
  for (const r of results) console.log(JSON.stringify({ ...r, text: r.text.slice(0, 90) }));
  speech.dispose?.();
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
