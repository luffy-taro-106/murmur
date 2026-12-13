'use strict';

// One dictation from key press to typed text, transcribed while you talk.
//
// Parakeet is an offline model: it is most accurate when it hears a whole
// phrase. So instead of a lower-quality streaming model, Murmur keeps the
// model busy on whole phrases during the recording:
//
//  1. Silero VAD marks every short pause (~160 ms after you stop).
//  2. At each pause, the open phrase is transcribed straight away in the
//     background ("speculative" decode), and repeated about once a second
//     while you keep talking, which also feeds the live caption on the bar.
//  3. A phrase is final after a 0.5 s pause that follows a finished sentence,
//     or after any 1 s pause. Its text is kept and only new audio is decoded
//     from then on, so the work never grows.
//  4. When you stop, if the latest decode already covers everything you
//     said, its text is used as is. Otherwise only the last phrase is decoded.
//
// So the wait after you let go is usually zero, and at worst one short phrase.

const { VoiceDetector, SAMPLE_RATE, rms } = require('./vad');

const MAX_SECONDS = 20 * 60;
const SENTENCE_PAUSE = Math.round(0.5 * SAMPLE_RATE); // pause after a finished sentence ends a phrase
const COMMIT_PAUSE = Math.round(1.0 * SAMPLE_RATE);   // any pause this long ends a phrase
const PAD = Math.round(0.15 * SAMPLE_RATE);           // silence kept after a phrase
const MAX_PHRASE = 20 * SAMPLE_RATE;                  // force a cut in a monologue
const PREVIEW_EVERY_MS = 900;                         // live caption refresh while talking

class Dictation {
  constructor({ id, mode, source, transcribe, onLimit = () => {}, onUpdate = () => {}, onCommit = () => {}, vad = {} }) {
    this.id = id; this.mode = mode; this.source = source;
    this.transcribe = transcribe; this.onLimit = onLimit;
    this.onUpdate = onUpdate; this.onCommit = onCommit;
    this.vad = new VoiceDetector({ ...vad });
    this.chunks = []; this.openLength = 0; this.openStart = 0; this.position = 0;
    this.texts = [];            // final text of each phrase, in order
    this.emitted = 0;           // phrases already passed to onCommit
    this.chain = Promise.resolve();
    this.jobs = 0;              // queued final decodes
    this.preview = null;        // { start, end, text, promise }
    this.lastPreviewAt = 0;
    this.cancelled = false; this.failure = null; this.finished = false;
    this.appName = '';
    this.startedAt = Date.now();
    this.stats = { previews: 0, reused: 0, decoded: 0 };
  }

  get seconds() { return this.position / SAMPLE_RATE; }
  get engine() { return this.vad.engine; }

  push(frame) {
    if (this.cancelled || this.finished) return;
    this.chunks.push(frame); this.openLength += frame.length; this.position += frame.length;
    const ends = this.vad.accept(frame);
    if (ends.length) this.startPreview(true);
    else if (this.vad.speaking && Date.now() - this.lastPreviewAt > PREVIEW_EVERY_MS) this.startPreview();

    const lastVoice = this.vad.lastVoice;
    const pause = this.vad.speaking || lastVoice <= this.openStart ? 0 : this.position - lastVoice;
    if (pause >= COMMIT_PAUSE || (pause >= SENTENCE_PAUSE && this.sentenceDone(lastVoice))) {
      this.commit(Math.min(this.position, lastVoice + PAD), true);
    } else if (this.openLength >= MAX_PHRASE) {
      // Speech may run on past the cut, so a preview can't stand in here.
      this.commit(this.forcedCut(), false);
    }
    if (this.seconds >= MAX_SECONDS) this.onLimit();
  }

  // ---- audio buffer -------------------------------------------------------
  open(upTo = this.position) {
    const length = Math.max(0, Math.min(this.openLength, upTo - this.openStart));
    const out = new Float32Array(length);
    let at = 0;
    for (const chunk of this.chunks) {
      if (at >= length) break;
      const size = Math.min(chunk.length, length - at);
      out.set(size === chunk.length ? chunk : chunk.subarray(0, size), at); at += size;
    }
    return out;
  }
  take(at) {
    const piece = this.open(at);
    let drop = piece.length;
    while (drop > 0 && this.chunks.length) {
      const chunk = this.chunks[0];
      if (chunk.length <= drop) { drop -= chunk.length; this.chunks.shift(); }
      else { this.chunks[0] = chunk.subarray(drop); drop = 0; }
    }
    this.openStart += piece.length; this.openLength -= piece.length;
    return piece;
  }
  // In a monologue: cut at the last pause if there is one, else the quietest 100 ms of the last 3 s.
  forcedCut() {
    if (this.vad.lastVoice - this.openStart >= 4 * SAMPLE_RATE) return Math.min(this.position, this.vad.lastVoice + PAD);
    const audio = this.open(), from = Math.max(0, audio.length - 3 * SAMPLE_RATE), span = SAMPLE_RATE / 10;
    let best = audio.length, bestLevel = Infinity;
    for (let i = from; i + span <= audio.length; i += span / 2) {
      const level = rms(audio, i, i + span);
      if (level < bestLevel) { bestLevel = level; best = i + span / 2; }
    }
    return this.openStart + best;
  }

  // ---- decoding -----------------------------------------------------------
  // A preview runs only when nothing final is waiting, so it never delays text.
  // A pause (`atPause`) always gets its own preview unless one already covers
  // it, because that is the one the final text will most likely reuse.
  startPreview(atPause = false) {
    this.lastPreviewAt = Date.now();
    if (this.jobs > 0 || this.cancelled || this.failure) return;
    const running = this.preview?.running && this.preview.start === this.openStart;
    if (running && (!atPause || this.preview.end >= this.vad.lastVoice)) return;
    if (!this.vad.heardSpeech || this.vad.lastVoice <= this.openStart && !this.vad.speaking) return;
    const start = this.openStart, end = this.position, audio = this.open(end);
    const preview = { start, end, text: '', running: true };
    this.stats.previews++;
    preview.promise = this.transcribe(audio).then(text => {
      preview.text = text || ''; preview.running = false;
      if (this.preview === preview && !this.finished) this.update();
      return preview.text;
    }, error => { preview.running = false; preview.failed = error; return null; });
    this.preview = preview;
  }

  // A preview can stand in for a final decode when it heard the same phrase
  // from the same start and nothing was said after the audio it covered.
  usablePreview(start, speechEnd) {
    const p = this.preview;
    return p && !p.failed && p.start === start && p.end >= speechEnd ? p : null;
  }

  // The phrase so far was heard in full and the model ended it as a sentence,
  // so cutting here can't split a sentence in two.
  sentenceDone(speechEnd) {
    const p = this.usablePreview(this.openStart, speechEnd);
    return !!p && !p.running && /[.?!]["'”’)\]]?$/.test(p.text.trim());
  }

  // `atPause`: the cut is in a pause with no speech after it, so a preview
  // that ran a little past the cut heard only silence there.
  commit(at, atPause) {
    const start = this.openStart;
    const reuse = atPause ? this.usablePreview(start, this.vad.lastVoice) : null;
    const piece = this.take(at);
    const index = this.texts.length;
    this.texts.push(null);
    if (this.preview?.start === start) this.preview = null;
    this.jobs++;
    this.chain = this.chain.then(async () => {
      if (this.cancelled || this.failure) return;
      try {
        let text = reuse ? await reuse.promise : null;
        if (text == null) { text = rms(piece) > 0.002 ? await this.transcribe(piece) : ''; this.stats.decoded++; }
        else this.stats.reused++;
        this.texts[index] = text || '';
      } catch (error) { this.failure = error; }
      finally { this.jobs--; }
      this.emit();
    });
  }

  emit() {
    while (this.emitted < this.texts.length && this.texts[this.emitted] != null) {
      const text = this.texts[this.emitted++];
      if (!this.cancelled) this.onCommit(text, this.emitted - 1);
    }
    this.update();
  }

  update() {
    if (this.cancelled) return;
    const committed = this.texts.filter(Boolean).join(' ');
    const partial = this.preview && this.preview.start === this.openStart ? this.preview.text : '';
    this.onUpdate({ committed, partial, text: [committed, partial].filter(Boolean).join(' ') });
  }

  /** Stop listening and return the full text as soon as it is known. */
  async finish() {
    this.finished = true;
    this.vad.flush();
    const start = this.openStart, speechEnd = this.vad.lastVoice;
    const hasSpeech = (this.vad.speaking || speechEnd > start) && this.openLength > 0;
    if (hasSpeech) {
      const reuse = this.usablePreview(start, speechEnd);
      const piece = this.take(this.position);
      const index = this.texts.length;
      this.texts.push(null);
      this.jobs++;
      this.chain = this.chain.then(async () => {
        if (this.cancelled || this.failure) return;
        try {
          let text = reuse ? await reuse.promise : null;
          if (text == null) { text = await this.transcribe(piece); this.stats.decoded++; }
          else this.stats.reused++;
          this.texts[index] = text || '';
        } catch (error) { this.failure = error; }
        finally { this.jobs--; }
      });
    }
    // A running preview of older audio may still hold the decoder; don't wait for it.
    await this.chain;
    if (this.failure) throw this.failure;
    this.pieces = this.texts.map(text => text || '');
    return this.pieces.filter(Boolean).join(' ').replace(/[ \t]+/g, ' ').trim();
  }

  cancel() { this.cancelled = true; }
}

module.exports = { Dictation, MAX_SECONDS };
