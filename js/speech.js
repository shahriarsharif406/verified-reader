// Read-aloud with a moving highlight, using the browser's own speech voices (Web Speech API).
// Nothing is sent anywhere by this code. Some browsers do voice synthesis on a server, so the app
// shows which voices work offline and prefers those.

const SENTENCE_END = /[.!?]["”')\]]?$/;

/** Splits a document into short chunks (sentence-sized): long utterances are unreliable in some browsers. */
export function buildChunks(doc) {
  const chunks = [];
  const cut = (words, extra = {}) => {
    let cur = [];
    let len = 0;
    let first = true;
    const emit = () => {
      if (!cur.length) return;
      chunks.push({ words: cur, kind: extra.kind, prefix: first ? extra.prefix || "" : "" });
      first = false;
      cur = [];
      len = 0;
    };
    for (const w of words) {
      cur.push(w);
      len += w.text.length + 1;
      if ((SENTENCE_END.test(w.text) && len >= 80) || len >= 220) emit();
    }
    emit();
  };
  for (const el of doc.elements) {
    if (el.type === "heading") cut(el.words, { kind: "heading" });
    else if (el.type === "paragraph") cut(el.words, { kind: "paragraph" });
    else if (el.type === "list") el.items.forEach((it, k) => cut(it, { kind: "item", prefix: el.ordered ? `${k + 1}.` : "" }));
  }
  return chunks;
}

export class Reader {
  constructor(handlers = {}) {
    this.h = handlers; // onWord(word|null), onState(state), onVoices(list)
    this.supported = typeof window !== "undefined" && "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;
    this.chunks = [];
    this.index = 0;
    this.state = "idle";
    this.rate = 1;
    this.sayUnsure = true;
    this.voiceURI = "";
    this.token = 0;
    this.timers = [];
    if (this.supported) {
      const update = () => this.h.onVoices && this.h.onVoices(this.voices());
      window.speechSynthesis.addEventListener("voiceschanged", update);
      setTimeout(update, 0);
    }
  }

  voices() {
    if (!this.supported) return [];
    const all = window.speechSynthesis.getVoices().filter((v) => /^en/i.test(v.lang));
    return all.sort((a, b) => Number(b.localService) - Number(a.localService) || a.name.localeCompare(b.name));
  }

  load(chunks) {
    this.stop();
    this.chunks = chunks;
    this.index = 0;
  }

  setRate(r) { this.rate = r; }
  setVoice(uri) { this.voiceURI = uri; }
  setSayUnsure(v) { this.sayUnsure = !!v; }

  _setState(s) {
    this.state = s;
    this.h.onState && this.h.onState(s, this.index, this.chunks.length);
  }

  _clearTimers() {
    this.timers.forEach(clearTimeout);
    this.timers = [];
  }

  _build(chunk) {
    let text = chunk.prefix ? chunk.prefix + " " : "";
    const map = [];
    chunk.words.forEach((w) => {
      const start = text.length;
      text += w.text;
      const end = text.length;
      if (this.sayUnsure && w.state === "unsure") text += ", unsure,";
      map.push({ start, end: text.length, word: w, wordEnd: end });
      text += " ";
    });
    return { text: text.trim(), map };
  }

  _speak() {
    if (!this.supported) return;
    if (this.index >= this.chunks.length) {
      this.h.onWord && this.h.onWord(null);
      this.index = 0;
      this._setState("idle");
      return;
    }
    const my = ++this.token;
    const chunk = this.chunks[this.index];
    const { text, map } = this._build(chunk);
    const u = new SpeechSynthesisUtterance(text);
    const voice = this.voices().find((v) => v.voiceURI === this.voiceURI);
    if (voice) { u.voice = voice; u.lang = voice.lang; } else u.lang = "en-US";
    u.rate = this.rate;
    let gotBoundary = false;
    const show = (entry) => this.h.onWord && this.h.onWord(entry ? entry.word : null);
    u.onstart = () => {
      show(map[0]);
      this.timers.push(setTimeout(() => {
        if (gotBoundary || my !== this.token) return;
        // this voice gives no word events: step the highlight at an estimated speaking speed
        const cps = 14 * this.rate;
        map.forEach((entry, k) => {
          this.timers.push(setTimeout(() => { if (my === this.token) show(entry); }, (entry.start / cps) * 1000 - 900 > 0 ? (entry.start / cps) * 1000 - 900 : 0));
        });
      }, 900));
    };
    u.onboundary = (e) => {
      if (my !== this.token) return;
      if (e.name && e.name !== "word") return;
      gotBoundary = true;
      const entry = map.find((m) => e.charIndex >= m.start && e.charIndex < m.end) || null;
      if (entry) show(entry);
    };
    u.onend = () => {
      if (my !== this.token || this.state !== "playing") return;
      this._clearTimers();
      this.index += 1;
      this._speak();
    };
    u.onerror = (e) => {
      if (my !== this.token) return;
      if (e.error === "canceled" || e.error === "interrupted") return;
      this._clearTimers();
      this.h.onWord && this.h.onWord(null);
      this._setState("idle");
      this.h.onError && this.h.onError(e.error || "speech error");
    };
    window.speechSynthesis.speak(u);
  }

  play() {
    if (!this.supported || !this.chunks.length) return;
    window.speechSynthesis.cancel();
    this._clearTimers();
    this._setState("playing");
    setTimeout(() => this._speak(), 40);
  }

  pause() {
    if (this.state !== "playing") return;
    this.token++;
    this._clearTimers();
    window.speechSynthesis.cancel();
    this._setState("paused");
  }

  stop() {
    this.token++;
    this._clearTimers();
    if (this.supported) window.speechSynthesis.cancel();
    this.index = 0;
    this.h.onWord && this.h.onWord(null);
    if (this.state !== "idle") this._setState("idle");
  }

  jump(delta) {
    if (!this.chunks.length) return;
    this.index = Math.max(0, Math.min(this.chunks.length - 1, this.index + delta));
    if (this.state === "playing") this.play();
    else {
      const first = this.chunks[this.index].words[0];
      this.h.onWord && this.h.onWord(first);
      this.h.onJump && this.h.onJump(this.index, this.chunks.length);
    }
  }

  /** start reading from the chunk that holds this word */
  playFromWord(word) {
    const k = this.chunks.findIndex((c) => c.words.includes(word));
    if (k >= 0) this.index = k;
    this.play();
  }
}
