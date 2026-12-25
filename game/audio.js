// Rink sounds. The recordings are made by tools/build_sounds.py; an echo is added here so they all
// sound as if they were in the same big building.
const FILES = ['pads1', 'pads2', 'glove', 'stick', 'post', 'boards', 'net', 'stride1', 'stride2', 'stride3', 'stop', 'horn', 'buzzer', 'whistle', 'cheer', 'ohh', 'crowd'];
// event: [files to choose from, loudness, how much of the arena you hear]
const EVENTS = {
  save: [['pads1', 'pads2'], 0.9, 0.25], glove: [['glove'], 0.9, 0.25], stick: [['stick'], 0.6, 0.2], post: [['post'], 0.8, 0.5], boards: [['boards'], 0.8, 0.45],
  net: [['net'], 0.35, 0.1], stride: [['stride1', 'stride2', 'stride3'], 0.28, 0.1], stop: [['stop'], 0.4, 0.15], horn: [['horn'], 0.6, 0.5], buzzer: [['buzzer'], 0.4, 0.5],
  whistle: [['whistle'], 0.3, 0.45], cheer: [['cheer'], 0.75, 0.2], ohh: [['ohh'], 0.6, 0.2],
};
let ctx, out, echo, murmur, level = 1, tension = 0;
const clips = {};

/** 0 is silent, 1 is full. Takes effect at once, even on a sound that is playing. */
export function setVolume(v) { level = v; if (out) out.gain.value = v; }

/** How worked up the crowd is while you play, 0 to 1. */
export function setTension(v) { if (murmur && Math.abs(v - tension) > 0.02) { tension = v; murmur.gain.setTargetAtTime(0.16 + 0.24 * v, ctx.currentTime, 0.6); } }

/** Browsers only allow sound after a key or click, so this is called from those. */
export function unlock() {
  if (!ctx) {
    ctx = new AudioContext();
    out = ctx.createGain(); out.gain.value = level;
    const limit = ctx.createDynamicsCompressor(); limit.threshold.value = -9; limit.ratio.value = 8; out.connect(limit); limit.connect(ctx.destination);
    // The echo of a rink: about two seconds, duller as it fades.
    const n = ctx.sampleRate * 2.2, room = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = room.getChannelData(c); let v = 0; for (let i = 0; i < n; i++) { const u = i / n; v += (Math.random() * 2 - 1 - v) * (0.75 - 0.6 * u); d[i] = i < ctx.sampleRate * 0.018 ? 0 : v * (1 - u) ** 2 * Math.exp(-u * 4); } }
    echo = ctx.createConvolver(); echo.buffer = room; echo.connect(out);
    for (const f of FILES) fetch(`assets/sounds/${f}.ogg`).then((r) => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); }).then((b) => ctx.decodeAudioData(b)).then((b) => { clips[f] = b; if (f === 'crowd') startCrowd(b); }).catch((e) => console.warn(`No sound for ${f}:`, e));
    document.addEventListener('visibilitychange', () => (document.hidden ? ctx.suspend() : ctx.resume()));
  }
  ctx.resume();
}
/** Seconds until a sound played now is heard. Infinite when there is none. */
export const soundDelay = () => (ctx?.state === 'running' && level > 0 ? (ctx.baseLatency || 0) + (ctx.outputLatency || 0) : Infinity);
function startCrowd(buffer) {
  const s = ctx.createBufferSource(); s.buffer = buffer; s.loop = true;
  murmur = ctx.createGain(); murmur.gain.value = 0; murmur.gain.setTargetAtTime(0.16, ctx.currentTime, 1.5); s.connect(murmur); murmur.connect(out); s.start();
}
/** rate: 0.5 plays it at half speed. delay: seconds from now. */
export function play(name, { gain = 1, rate = 1, delay = 0 } = {}) {
  if (!ctx || ctx.state !== 'running') return;
  if (name === 'beep' || name === 'go') {
    const go = name === 'go';
    const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime; o.type = go ? 'square' : 'sine'; o.frequency.value = go ? 1320 : 880; g.gain.setValueAtTime(go ? 0.22 : 0.16, t); g.gain.exponentialRampToValueAtTime(0.001, t + (go ? 0.4 : 0.14));
    o.connect(g); g.connect(out); g.connect(echo); o.start(); o.stop(t + 0.45); return;
  }
  if (name === 'drum' || name === 'boom') { // for the match intro: a low skin drum, and a much bigger one
    const big = name === 'boom', t = ctx.currentTime + delay, long = big ? 1.5 : 0.35, o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(big ? 120 : 105, t); o.frequency.exponentialRampToValueAtTime(big ? 34 : 52, t + long * 0.5); g.gain.setValueAtTime((big ? 0.9 : 0.4) * gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + long);
    o.connect(g); g.connect(out); g.connect(echo); o.start(t); o.stop(t + long); return;
  }
  const [files, loud, wet] = EVENTS[name], b = clips[files[Math.random() * files.length | 0]]; if (!b) return;
  const s = ctx.createBufferSource(), g = ctx.createGain(), w = ctx.createGain();
  s.buffer = b; s.playbackRate.value = rate * (0.96 + Math.random() * 0.08); g.gain.value = loud * gain; w.gain.value = wet;
  s.connect(g); g.connect(out); g.connect(w); w.connect(echo); s.start(ctx.currentTime + delay);
}
