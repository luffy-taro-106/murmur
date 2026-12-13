// Loads the speech model outside Electron and times one sample clip.
// Usage: node scripts/dev/speech-check.js [folder that holds stt-models]
const path = require('node:path');
const os = require('node:os');
const { Speech } = require(path.join(__dirname, '..', '..', 'src', 'main', 'speech.js'));
const sherpa = require('sherpa-onnx-node');

(async () => {
  const extra = process.argv[2] ? [process.argv[2]] : [];
  const s = new Speech({ directory: path.join(os.tmpdir(), 'murmur-models'), extraDirs: extra });
  console.log(JSON.stringify(s.state().models));
  let t = Date.now(); await s.warmup('parakeet-tdt-v2'); console.log('load+warm ms', Date.now() - t);
  const w = sherpa.readWave(s.testClip('parakeet-tdt-v2'));
  t = Date.now(); const text = await s.transcribe('parakeet-tdt-v2', w.samples);
  console.log('decode ms', Date.now() - t, 'for', w.samples.length / w.sampleRate, 's');
  console.log(text);
})().catch(e => { console.error('ERR', e); process.exit(1); });
