'use strict';
// Audio capture for dictation.
//   mic     your microphone (noise suppression on, so the room stays out)
//   system  sound playing on the laptop: a loopback device such as BlackHole
//           if one is installed or chosen, otherwise the OS loopback
//           (Windows, and macOS 14.2+ with Screen & System Audio permission)
//   both    the two mixed together
(() => {
  const LOOPBACK = /blackhole|loopback|soundflower|vb-?cable|cable output|voicemeeter|stereo mix|aggregate|multi-?output|murmur/i;
  let context = null, node = null, streams = [], flushing = null;

  async function devices() {
    try { return (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput' && d.deviceId !== 'communications'); }
    catch { return []; }
  }
  const isLoopback = label => LOOPBACK.test(label || '');

  async function openDevice(device, voice) {
    return navigator.mediaDevices.getUserMedia({
      audio: {
        ...(device ? { deviceId: { exact: device.deviceId } } : {}),
        // A microphone benefits from processing; a loopback feed must stay untouched.
        echoCancellation: voice, noiseSuppression: voice, autoGainControl: voice,
        channelCount: voice ? 1 : { ideal: 2 }
      },
      video: false
    });
  }

  async function openMic(label) {
    const list = await devices();
    let device = null;
    if (label) {
      device = list.find(d => d.label === label);
      if (!device) throw new Error(`“${label}” isn’t connected. Pick another microphone in Settings.`);
    }
    try { return await openDevice(device, true); }
    catch (error) { throw friendly(error, 'microphone'); }
  }

  async function openSystem(label, platform) {
    const list = await devices();
    // A chosen or installed loopback device is the most reliable route on a Mac.
    let device = label ? list.find(d => d.label === label) : null;
    if (label && !device) throw new Error(`“${label}” isn’t connected. Pick another system audio input in Settings.`);
    if (!device && platform === 'darwin') device = list.find(d => isLoopback(d.label)) || null;
    if (device) {
      try { return await openDevice(device, false); } catch (error) { throw friendly(error, 'system'); }
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
      for (const track of stream.getVideoTracks()) { track.stop(); stream.removeTrack(track); }
      if (!stream.getAudioTracks().length) throw new Error('no-audio');
      return stream;
    } catch (error) {
      throw new Error(platform === 'darwin'
        ? 'Can’t hear system audio yet. Allow Screen & System Audio Recording for Murmur, or install BlackHole (Settings → Audio).'
        : 'Can’t hear system audio. Check Settings → Audio.');
    }
  }

  function friendly(error, kind) {
    const name = error?.name || '';
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      return new Error(kind === 'microphone' ? 'Microphone access is off. Allow Murmur in Privacy → Microphone.' : 'Audio access is off for Murmur.');
    }
    if (name === 'NotFoundError' || name === 'OverconstrainedError') return new Error('No microphone found.');
    if (name === 'NotReadableError') return new Error('Another app is using the microphone.');
    return new Error(error?.message || 'Couldn’t open the audio input.');
  }

  /**
   * @param {{source:string, micLabel:string, systemLabel:string, platform:string}} job
   * @param {(samples: Float32Array) => void} onFrame
   * @param {(level: {rms:number, peak:number}) => void} onLevel
   * @param {() => void} onEnded   the input went away (unplugged, sharing stopped)
   */
  async function start(job, onFrame, onLevel, onEnded) {
    await stop(true);
    const wantMic = job.source === 'mic' || job.source === 'both';
    const wantSystem = job.source === 'system' || job.source === 'both';
    const opened = [];
    try {
      if (wantMic) opened.push(await openMic(job.micLabel));
      if (wantSystem) opened.push(await openSystem(job.systemLabel, job.platform));
    } catch (error) {
      for (const s of opened) for (const t of s.getTracks()) t.stop();
      throw error;
    }
    streams = opened;
    context = new AudioContext({ sampleRate: 16000, latencyHint: 'interactive' });
    await context.audioWorklet.addModule('../shared/capture-worklet.js');
    node = new AudioWorkletNode(context, 'murmur-capture', { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 2, channelCountMode: 'explicit' });
    node.port.onmessage = event => {
      const data = event.data;
      if (data instanceof Float32Array) onFrame(data);
      else if (data?.type === 'level') onLevel(data);
      else if (data?.type === 'flushed') node.flushed?.();
    };
    for (const stream of streams) {
      context.createMediaStreamSource(stream).connect(node);
      for (const track of stream.getAudioTracks()) track.addEventListener('ended', () => onEnded?.());
    }
    if (context.state !== 'running') await context.resume();
    const labels = streams.map(s => s.getAudioTracks()[0]?.label).filter(Boolean);
    return { label: labels.join(' + ') || 'Audio input' };
  }

  // Sends the last partial frame, then releases every device.
  async function stop(discard = false) {
    if (flushing) return flushing;
    flushing = (async () => {
      try {
        if (node && !discard && context?.state === 'running') {
          await new Promise(resolve => { const t = setTimeout(resolve, 1500); node.flushed = () => { clearTimeout(t); resolve(); }; node.port.postMessage({ type: 'flush' }); });
        }
      } finally {
        try { node?.disconnect(); } catch {}
        if (node) node.port.onmessage = null;
        for (const s of streams) for (const t of s.getTracks()) t.stop();
        streams = []; node = null;
        if (context) { const c = context; context = null; try { await c.close(); } catch {} }
      }
    })();
    try { await flushing; } finally { flushing = null; }
  }

  window.MurmurCapture = { start, stop, devices, isLoopback };
})();
