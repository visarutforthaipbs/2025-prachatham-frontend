// Plays the on-device Thai voice in public/tts/v1. No React here: the component subscribes to `onChange`.
// Browsers report "ended" up to 0.7 s late, so phrases are joined into long stretches instead of
// being played one by one: otherwise every breath would become a hole.
// Clips go through one <audio> element, not Web Audio: it keeps the pitch when the speed changes,
// ignores the iPhone silent switch and keeps playing with the screen locked.

export const TTS_BASE = "/tts/v1";
/** voice + dictionaries + engine as sent over the network. Shown to the reader before the first download. */
export const TTS_DOWNLOAD_MB = 16;

export type AiVoiceState = {
  status: "idle" | "loading" | "playing" | "paused";
  /** 0–100 while the voice downloads, null once it is on the device. */
  percent: number | null;
  idx: number;
  total: number;
  /** The device makes speech slower than it plays. */
  slow: boolean;
  error: string | null;
};
export const AI_IDLE: AiVoiceState = { status: "idle", percent: null, idx: 0, total: 0, slow: false, error: null };

type Reply =
  | { t: "progress"; done: number; total: number }
  | { t: "ready" }
  | { t: "total"; n: number; run: number }
  | { t: "clip"; i: number; run: number; pcm: Int16Array<ArrayBuffer>; rate: number; gap: number; ms: number }
  | { t: "error"; message: string };

type Clip = { pcm: Int16Array<ArrayBuffer>; rate: number; gap: number; sec: number };

const AHEAD_SECONDS = 60;
/** Speech that must be ready before a stretch starts, so it does not run dry at once. */
const START_SECONDS = 4;
/** From here on a stretch may end, at the next full stop or paragraph. */
const STRETCH_SECONDS = 25;
const STOP_GAP = 0.3;

export function canUseAiVoice(): boolean {
  if (typeof window === "undefined" || typeof WebAssembly === "undefined" || !("DecompressionStream" in window) || !("Worker" in window)) return false;
  const saver = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
  return !saver;
}

/** Visible article text, one entry per block. */
export function articleParagraphs(root: HTMLElement): string[] {
  const el = root.cloneNode(true) as HTMLElement;
  el.querySelectorAll("script,style,iframe,noscript,svg,button").forEach((n) => n.remove());
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) walker.currentNode.nodeValue = (walker.currentNode.nodeValue || "").replace(/\s+/g, " ");
  el.querySelectorAll("br").forEach((n) => n.replaceWith("\n"));
  el.querySelectorAll("td,th").forEach((n) => n.append(" "));
  el.querySelectorAll("p,h1,h2,h3,h4,h5,h6,li,div,figure,figcaption,blockquote,tr").forEach((n) => { n.prepend("\n"); n.append("\n"); });
  return (el.textContent || "").split("\n").map((s) => s.trim()).filter(Boolean);
}

function wavUrl(rate: number, samples: number, parts: BlobPart[]): string {
  const v = new DataView(new ArrayBuffer(44));
  const put = (o: number, t: string) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  put(0, "RIFF"); v.setUint32(4, 36 + samples * 2, true); put(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); put(36, "data"); v.setUint32(40, samples * 2, true);
  return URL.createObjectURL(new Blob([v.buffer, ...parts], { type: "audio/wav" }));
}

export class AiVoice {
  private state = AI_IDLE;
  private worker: Worker | null = null;
  private audio: HTMLAudioElement | null = null;
  /** Made but not yet handed to the audio element. */
  private clips = new Map<number, Clip>();
  /** What the audio element holds: first phrase, and the second at which each phrase ends. */
  private stretch: { url: string; from: number; ends: number[] } | null = null;
  private run = 0;
  private asking = false;
  private nextAsk = 0;
  private wanted = 0;
  private rate = 1;
  private made = { sec: 0, ms: 0 };

  constructor(private onChange: (s: AiVoiceState) => void, private onFinish: () => void) {}

  private set(patch: Partial<AiVoiceState>) {
    this.state = { ...this.state, ...patch };
    this.onChange(this.state);
  }

  /** Must be called from a tap or click. */
  play(paragraphs: string[], from = 0) {
    this.clear();
    if (!this.audio) {
      this.audio = new Audio();
      this.audio.addEventListener("ended", () => this.ended());
      this.audio.addEventListener("timeupdate", () => this.tick());
    }
    // Silence, played inside the tap: iOS then lets the real speech start by itself later.
    const hush = wavUrl(8000, 800, [new Int16Array(800)]);
    this.audio.src = hush;
    this.audio.play().catch(() => {}).finally(() => URL.revokeObjectURL(hush));
    this.wanted = from;
    this.set({ ...AI_IDLE, status: "loading", percent: this.worker ? null : 0, idx: from });
    if (!this.worker) {
      this.worker = new Worker(`${TTS_BASE}/worker.js`, { type: "module" });
      this.worker.onmessage = (e: MessageEvent<Reply>) => this.reply(e.data);
      this.worker.onerror = () => this.fail("worker");
      this.worker.postMessage({ t: "load" });
    }
    this.worker.postMessage({ t: "text", paragraphs, run: this.run });
  }

  pause() {
    if (this.state.status === "idle") return;
    this.audio?.pause();
    this.set({ status: "paused" });
  }

  resume() {
    if (this.state.status !== "paused") return;
    if (this.stretch && this.audio) {
      this.set({ status: "playing" });
      this.audio.play().catch(() => this.set({ status: "paused" }));
    } else {
      this.set({ status: "loading" });
      this.start();
    }
  }

  stop() {
    this.clear();
    this.set(AI_IDLE);
  }

  setRate(rate: number) {
    this.rate = rate;
    if (this.audio) this.audio.playbackRate = this.audio.defaultPlaybackRate = rate;
  }

  dispose() {
    this.clear();
    this.worker?.terminate();
    this.worker = null;
    this.audio = null;
  }

  private clear() {
    this.run++;
    this.asking = false;
    this.made = { sec: 0, ms: 0 };
    this.audio?.pause();
    this.drop();
    this.clips.clear();
  }

  private drop() {
    if (this.stretch) URL.revokeObjectURL(this.stretch.url);
    this.stretch = null;
  }

  private fail(message: string) {
    this.dispose();
    this.set({ ...AI_IDLE, error: message });
  }

  private reply(m: Reply) {
    if (m.t === "error") return this.fail(m.message);
    if (this.state.status === "idle") return;
    if (m.t === "progress") {
      const percent = Math.min(99, Math.floor((m.done / m.total) * 100));
      if (percent !== this.state.percent) this.set({ percent });
    } else if (m.t === "ready") {
      this.set({ percent: null });
    } else if (m.t === "total") {
      if (m.run !== this.run) return;
      if (!m.n) return this.fail("empty");
      this.nextAsk = this.wanted = Math.min(this.wanted, m.n - 1);
      this.set({ total: m.n, idx: this.wanted });
      this.ask();
    } else if (m.run === this.run) {
      this.asking = false;
      const sec = m.pcm.length / m.rate + m.gap;
      this.clips.set(m.i, { pcm: m.pcm, rate: m.rate, gap: m.gap, sec });
      this.made.sec += sec;
      this.made.ms += m.ms;
      if (this.made.sec > 6) {
        const slow = this.made.ms / 1000 > this.made.sec / this.rate;
        if (slow !== this.state.slow) this.set({ slow });
      }
      if (this.state.status === "loading") this.start();
      this.ask();
    }
  }

  private ask() {
    if (this.asking || this.nextAsk >= this.state.total) return;
    let ahead = 0;
    this.clips.forEach((c) => { ahead += c.sec; });
    if (ahead > AHEAD_SECONDS * this.rate) return;
    this.asking = true;
    this.worker?.postMessage({ t: "say", i: this.nextAsk++, run: this.run });
  }

  /** Join the phrases that are ready into one clip and play it; wait if there is too little. */
  private start() {
    if (!this.audio || this.stretch) return;
    const from = this.state.idx, ready: Clip[] = [], ends: number[] = [];
    let sec = 0;
    for (let c = this.clips.get(from); c; c = this.clips.get(from + ready.length)) {
      ready.push(c);
      ends.push((sec += c.sec));
      if (sec > STRETCH_SECONDS && c.gap >= STOP_GAP) break;
    }
    const last = from + ready.length >= this.state.total;
    if (!ready.length || (sec < START_SECONDS * this.rate && !last)) return;

    const rate = ready[0].rate, parts: BlobPart[] = [];
    let samples = 0;
    ready.forEach((c, k) => {
      // the pause after the last phrase is left out: the change of clip is one already
      const rest = k + 1 < ready.length ? Math.round(c.gap * rate) : 0;
      parts.push(c.pcm, new Int16Array(rest));
      samples += c.pcm.length + rest;
      this.clips.delete(from + k);
    });
    const url = wavUrl(rate, samples, parts);
    this.stretch = { url, from, ends };
    this.audio.defaultPlaybackRate = this.rate;
    this.audio.src = url;
    this.audio.playbackRate = this.rate;
    this.set({ status: "playing" });
    const run = this.run;
    this.audio.play().catch(() => { if (run === this.run && this.state.status === "playing") this.set({ status: "paused" }); });
    this.ask();
  }

  private tick() {
    if (!this.stretch || !this.audio) return;
    const now = this.audio.currentTime, k = this.stretch.ends.findIndex((end) => now < end);
    const idx = this.stretch.from + (k < 0 ? this.stretch.ends.length - 1 : k);
    if (idx !== this.state.idx) this.set({ idx });
  }

  private ended() {
    if (!this.stretch) return; // the opening silence
    const next = this.stretch.from + this.stretch.ends.length;
    this.drop();
    if (next >= this.state.total) {
      this.stop();
      return this.onFinish();
    }
    this.set({ idx: next, status: "loading" });
    this.start();
    this.ask();
  }
}
