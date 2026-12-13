'use strict';

// On-device speech-to-text with NVIDIA Parakeet through sherpa-onnx, the same
// runtime and model files Closed Cluely uses. Models come from the official
// k2-fsa/sherpa-onnx release. If Closed Cluely already downloaded one on this
// computer, Murmur uses that copy instead of downloading it again.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const RELEASE = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models';
const MODELS = [
  {
    id: 'parakeet-tdt-v2', name: 'Parakeet TDT 0.6B v2', detail: 'English · most accurate',
    archive: 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8', sizeMB: 482, languages: 'en'
  },
  {
    id: 'parakeet-tdt-v3', name: 'Parakeet TDT 0.6B v3', detail: '25 European languages',
    archive: 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8', sizeMB: 487, languages: 'multi'
  }
];

function loadSherpa() {
  try { return require('sherpa-onnx-node'); } catch (error) { loadSherpa.error = error; return null; }
}

function listFiles(directory) {
  const out = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    let isDir = entry.isDirectory();
    if (entry.isSymbolicLink()) { try { isDir = fs.statSync(full).isDirectory(); } catch { continue; } }
    if (isDir) out.push(...listFiles(full)); else out.push(full);
  }
  return out;
}

// Prefer int8 weights: faster on CPU with negligible accuracy loss.
function pick(files, pattern) {
  const matches = files.filter(file => pattern.test(path.basename(file)));
  return matches.find(file => /int8/.test(file)) || matches[0] || '';
}

function recognizerConfig(directory, threads = 2) {
  const files = listFiles(directory).filter(file => !/test_wavs/.test(file));
  const transducer = {
    encoder: pick(files, /^encoder.*\.onnx$/),
    decoder: pick(files, /^decoder.*\.onnx$/),
    joiner: pick(files, /^joiner.*\.onnx$/)
  };
  const tokens = pick(files, /tokens\.txt$/);
  if (!tokens || Object.values(transducer).some(file => !file)) {
    throw new Error('The speech model files are incomplete. Remove the model and download it again.');
  }
  return {
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: { transducer, modelType: 'nemo_transducer', tokens, numThreads: threads, provider: 'cpu', debug: 0 }
  };
}

// Closed Cluely measured Parakeet on Apple Silicon: 4 threads beat 2 without
// changing the output. Elsewhere use up to 4 threads but leave cores free.
function threadCount({ platform = process.platform, arch = process.arch, cores = os.availableParallelism() } = {}) {
  if (platform === 'darwin' && arch === 'arm64') return Math.min(4, cores);
  return Math.max(1, Math.min(4, Math.floor(cores / 2)));
}

class Speech {
  /**
   * @param {object} opts
   * @param {string} opts.directory      where Murmur keeps its own models
   * @param {string[]} opts.extraDirs    other folders to look in (Closed Cluely's)
   */
  constructor({ directory, extraDirs = [], onChange = () => {}, sherpa = loadSherpa(), fetchImpl = fetch }) {
    this.directory = directory; this.extraDirs = extraDirs; this.onChange = onChange;
    this.sherpa = sherpa; this.fetchImpl = fetchImpl;
    this.downloads = new Map();
    this.loaded = null;          // { id, promise }
    this.lastError = '';
  }

  available() { return !!this.sherpa; }
  runtimeError() { return this.sherpa ? '' : String(loadSherpa.error?.message || 'sherpa-onnx could not load'); }

  ownDir(id) { return path.join(this.directory, id); }

  // Where an installed copy lives: our own folder first, then Closed Cluely's.
  locate(id) {
    for (const base of [this.directory, ...this.extraDirs]) {
      const dir = path.join(base, id);
      if (fs.existsSync(path.join(dir, '.complete'))) return { dir, shared: base !== this.directory };
    }
    return null;
  }

  state() {
    return {
      runtime: this.available(),
      runtimeError: this.runtimeError(),
      loadedModel: this.loaded?.ready ? this.loaded.id : null,
      loading: !!(this.loaded && !this.loaded.ready && !this.loaded.failed),
      lastError: this.lastError,
      models: MODELS.map(model => {
        const found = this.locate(model.id);
        const task = this.downloads.get(model.id);
        return {
          id: model.id, name: model.name, detail: model.detail, sizeMB: model.sizeMB, languages: model.languages,
          installed: !!found, shared: !!found?.shared,
          download: task ? { received: task.received, total: task.total, phase: task.phase } : null
        };
      })
    };
  }

  async download(id) {
    const model = MODELS.find(item => item.id === id);
    if (!model) throw new Error('Unknown model.');
    if (this.locate(id)) return;
    if (this.downloads.has(id)) return;
    const task = { received: 0, total: model.sizeMB * 1e6, phase: 'downloading', controller: new AbortController() };
    this.downloads.set(id, task); this.onChange();
    const target = this.ownDir(id), staging = `${target}.part`, archive = `${target}.tar.bz2`;
    const ticker = setInterval(() => this.onChange(), 500);
    try {
      fs.mkdirSync(this.directory, { recursive: true });
      fs.rmSync(staging, { recursive: true, force: true });
      const response = await this.fetchImpl(`${RELEASE}/${model.archive}.tar.bz2`, { signal: task.controller.signal, redirect: 'follow' });
      if (!response.ok || !response.body) throw new Error(`Download failed (${response.status}). Check your connection and try again.`);
      task.total = Number(response.headers.get('content-length')) || task.total;
      const counter = new Transform({ transform(chunk, _enc, done) { task.received += chunk.length; done(null, chunk); } });
      await pipeline(Readable.fromWeb(response.body), counter, fs.createWriteStream(archive), { signal: task.controller.signal });
      task.phase = 'extracting'; this.onChange();
      fs.mkdirSync(staging, { recursive: true });
      // bsdtar ships with macOS and Windows 10+, and reads bzip2.
      await new Promise((resolve, reject) => {
        const child = spawn('tar', ['-xjf', archive, '-C', staging], { stdio: 'ignore', windowsHide: true });
        child.on('error', reject);
        child.on('exit', code => code === 0 ? resolve() : reject(new Error('The model archive could not be extracted.')));
      });
      fs.rmSync(archive, { force: true });
      recognizerConfig(staging); // validate
      fs.writeFileSync(path.join(staging, '.complete'), new Date().toISOString());
      fs.rmSync(target, { recursive: true, force: true });
      fs.renameSync(staging, target);
    } catch (error) {
      fs.rmSync(staging, { recursive: true, force: true }); fs.rmSync(archive, { force: true });
      throw task.controller.signal.aborted ? new Error('Download cancelled.') : error;
    } finally {
      clearInterval(ticker); this.downloads.delete(id); this.onChange();
    }
  }

  cancelDownload(id) { this.downloads.get(id)?.controller.abort(); }

  remove(id) {
    if (this.loaded?.id === id) this.loaded = null;
    fs.rmSync(this.ownDir(id), { recursive: true, force: true });
    this.onChange();
  }

  // Load (once) and keep warm only the selected model.
  recognizer(id) {
    if (!this.sherpa) return Promise.reject(new Error(`The speech engine could not load: ${this.runtimeError()}`));
    if (this.loaded?.id === id && !this.loaded.failed) return this.loaded.promise;
    const found = this.locate(id);
    if (!found) {
      const model = MODELS.find(item => item.id === id);
      return Promise.reject(new Error(`${model ? model.name : 'The speech model'} isn't downloaded yet. Open Murmur → Model to get it.`));
    }
    const entry = { id, ready: false, failed: false };
    entry.promise = (async () => {
      const config = recognizerConfig(found.dir, threadCount());
      const recognizer = this.sherpa.OfflineRecognizer.createAsync
        ? await this.sherpa.OfflineRecognizer.createAsync(config)
        : new this.sherpa.OfflineRecognizer(config);
      entry.ready = true; this.lastError = ''; this.onChange();
      return recognizer;
    })().catch(error => { entry.failed = true; this.lastError = error.message; this.onChange(); throw error; });
    this.loaded = entry; this.onChange();
    return entry.promise;
  }

  async warmup(id) {
    if (!this.available() || !this.locate(id)) return false;
    const recognizer = await this.recognizer(id);
    // A short silent decode primes ONNX Runtime so the first dictation is fast.
    await decode(recognizer, new Float32Array(8000));
    return true;
  }

  async transcribe(id, samples) {
    const recognizer = await this.recognizer(id);
    return decode(recognizer, samples);
  }

  // Path of the sample clip that ships inside the model archive, for the
  // speed test on the Model page.
  testClip(id) {
    const found = this.locate(id);
    if (!found) return '';
    const clip = listFiles(found.dir).find(file => /test_wavs[\\/]0\.wav$/.test(file));
    return clip || '';
  }
}

async function decode(recognizer, samples) {
  const stream = recognizer.createStream();
  stream.acceptWaveform({ samples, sampleRate: 16000 });
  const result = recognizer.decodeAsync ? await recognizer.decodeAsync(stream) : (recognizer.decode(stream), recognizer.getResult(stream));
  return String(result?.text || '').trim();
}

module.exports = { Speech, MODELS, recognizerConfig, threadCount, loadSherpa };
