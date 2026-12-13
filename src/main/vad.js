'use strict';

// Finds where speech starts and stops in a live 16 kHz stream.
//
// Silero VAD (the same model Closed Cluely ships, run through sherpa-onnx)
// reports every short pause, about 160 ms after you stop. Murmur uses those
// moments to transcribe what you've said so far while you're still holding the
// key, so the text is usually ready by the time you let go.
//
// If the native runtime or the model file is missing, an energy detector with
// an adaptive noise floor stands in.

const fs = require('node:fs');

const SAMPLE_RATE = 16000;
const WINDOW = 512; // 32 ms, Silero's window at 16 kHz

function rms(samples, start = 0, end = samples.length) {
  let sum = 0;
  for (let i = start; i < end; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / Math.max(1, end - start));
}

class SileroDetector {
  constructor(sherpa, modelPath, { threshold = 0.5, pauseMs = 160, minSpeechMs = 120 } = {}) {
    this.vad = new sherpa.Vad({
      sileroVad: {
        model: modelPath, threshold,
        minSilenceDuration: pauseMs / 1000, minSpeechDuration: minSpeechMs / 1000,
        maxSpeechDuration: 60, windowSize: WINDOW
      },
      sampleRate: SAMPLE_RATE, numThreads: 1, provider: 'cpu', debug: 0
    }, 90);
    this.engine = 'silero';
  }
  get speaking() { return this.vad.isDetected(); }
  window(frame) { this.vad.acceptWaveform(frame); return this.drain(); }
  drain() {
    const ends = [];
    while (!this.vad.isEmpty()) {
      const segment = this.vad.front(false);
      ends.push(segment.start + segment.samples.length);
      this.vad.pop();
    }
    return ends;
  }
  flush() { this.vad.flush(); const ends = this.drain(); this.vad.reset(); return ends; }
}

class EnergyDetector {
  constructor({ pauseMs = 160, minSpeechMs = 120 } = {}) {
    this.pauseWindows = Math.max(1, Math.round(pauseMs / 32));
    this.startWindows = Math.max(1, Math.round(minSpeechMs / 32));
    this.floor = 0.004; this.loud = 0; this.quiet = 0; this.inSpeech = false; this.position = 0;
    this.engine = 'energy';
  }
  get speaking() { return this.inSpeech; }
  window(frame) {
    this.position += frame.length;
    const level = rms(frame);
    // Capped, so steady sound never starts to count as silence.
    this.floor = level < this.floor ? this.floor * 0.8 + level * 0.2 : Math.min(0.015, this.floor * 0.9998 + level * 0.0002);
    const voiced = level > Math.max(0.008, this.floor * 3);
    if (voiced) { this.loud++; this.quiet = 0; } else { this.quiet++; this.loud = 0; }
    if (!this.inSpeech && this.loud >= this.startWindows) this.inSpeech = true;
    if (this.inSpeech && this.quiet >= this.pauseWindows) {
      this.inSpeech = false;
      return [this.position - this.quiet * WINDOW];
    }
    return [];
  }
  flush() {
    if (!this.inSpeech) return [];
    this.inSpeech = false;
    return [this.position - this.quiet * WINDOW];
  }
}

/**
 * Wraps either detector. accept() returns the absolute sample positions where
 * a stretch of speech ended; `lastVoice` is the latest such position.
 */
class VoiceDetector {
  constructor({ sherpa = null, modelPath = '', ...options } = {}) {
    let detector = null;
    if (sherpa?.Vad && modelPath && fs.existsSync(modelPath)) {
      try { detector = new SileroDetector(sherpa, modelPath, options); } catch { detector = null; }
    }
    this.detector = detector || new EnergyDetector(options);
    this.pending = new Float32Array(0);
    this.position = 0;
    this.lastVoice = 0;
    this.heardSpeech = false;
  }
  get engine() { return this.detector.engine; }
  get speaking() { return this.detector.speaking; }

  accept(samples) {
    const joined = new Float32Array(this.pending.length + samples.length);
    joined.set(this.pending); joined.set(samples, this.pending.length);
    const ends = [];
    let offset = 0;
    for (; offset + WINDOW <= joined.length; offset += WINDOW) {
      ends.push(...this.detector.window(joined.subarray(offset, offset + WINDOW)));
      this.position += WINDOW;
      if (this.detector.speaking) this.heardSpeech = true;
    }
    this.pending = joined.slice(offset);
    return this.note(ends);
  }

  flush() {
    if (this.pending.length) {
      const last = new Float32Array(WINDOW); last.set(this.pending);
      this.detector.window(last);
      this.position += this.pending.length;
      this.pending = new Float32Array(0);
    }
    return this.note(this.detector.flush());
  }

  note(ends) {
    const clamped = ends.map(end => Math.min(end, this.position));
    for (const end of clamped) { this.lastVoice = Math.max(this.lastVoice, end); this.heardSpeech = true; }
    return clamped;
  }
}

module.exports = { VoiceDetector, EnergyDetector, SAMPLE_RATE, WINDOW, rms };
