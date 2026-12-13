'use strict';
// Short, soft cues made on the fly (no audio files).
(() => {
  let ctx = null;
  function tone(freqs, { gap = 0.07, length = 0.09, volume = 0.07, type = 'sine' } = {}) {
    try {
      ctx = ctx || new AudioContext();
      const now = ctx.currentTime + 0.01;
      freqs.forEach((freq, i) => {
        const osc = ctx.createOscillator(), gain = ctx.createGain();
        osc.type = type; osc.frequency.value = freq;
        const t = now + i * gap;
        gain.gain.setValueAtTime(0, t);
        gain.gain.linearRampToValueAtTime(volume, t + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
        osc.connect(gain).connect(ctx.destination);
        osc.start(t); osc.stop(t + length + 0.02);
      });
    } catch { /* sound is optional */ }
  }
  window.MurmurSounds = {
    start: () => tone([660, 990]),
    stop: () => tone([990, 740], { volume: 0.05 }),
    cancel: () => tone([440, 330], { volume: 0.045, type: 'triangle' }),
    error: () => tone([300], { volume: 0.05, length: 0.18, type: 'triangle' })
  };
})();
