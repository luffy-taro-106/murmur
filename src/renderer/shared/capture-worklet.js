'use strict';
// Runs on the audio thread. The AudioContext runs at 16 kHz, so Chromium has
// already resampled the input. This mixes to mono, sends 100 ms frames for
// transcription and a level about every 32 ms for the meter.
class MurmurCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frame = new Float32Array(1600); this.length = 0;
    this.levelSum = 0; this.levelCount = 0; this.levelPeak = 0;
    this.done = false;
    this.port.onmessage = event => {
      if (event.data?.type !== 'flush') return;
      this.done = true;
      if (this.length) { const tail = this.frame.slice(0, this.length); this.port.postMessage(tail, [tail.buffer]); this.length = 0; }
      this.port.postMessage({ type: 'flushed' });
    };
  }
  process(inputs) {
    if (this.done) return false;
    const input = inputs[0];
    if (!input || !input.length || !input[0]) return true;
    const channels = input.length, n = input[0].length;
    for (let i = 0; i < n; i++) {
      let v = 0;
      for (let c = 0; c < channels; c++) v += input[c][i];
      v /= channels;
      this.frame[this.length++] = v;
      this.levelSum += v * v; this.levelCount++;
      const a = v < 0 ? -v : v; if (a > this.levelPeak) this.levelPeak = a;
      if (this.length === 1600) {
        this.port.postMessage(this.frame, [this.frame.buffer]);
        this.frame = new Float32Array(1600); this.length = 0;
      }
    }
    if (this.levelCount >= 512) {
      this.port.postMessage({ type: 'level', rms: Math.sqrt(this.levelSum / this.levelCount), peak: this.levelPeak });
      this.levelSum = 0; this.levelCount = 0; this.levelPeak = 0;
    }
    return true;
  }
}
registerProcessor('murmur-capture', MurmurCapture);
