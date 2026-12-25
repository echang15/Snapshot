// Synthesised rink sounds, so there are no audio files to ship.
let ctx, noise, out, level = 1;
/** 0 is silent, 1 is full. Takes effect at once, even on a sound that is playing. */
export function setVolume(v) { level = v; if (out) out.gain.value = v; }
export function unlock() {
  if (!ctx) {
    ctx = new AudioContext();
    out = ctx.createGain(); out.gain.value = level; out.connect(ctx.destination);
    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  ctx.resume();
}
function env(peak, len, delay = 0) {
  const g = ctx.createGain(), t = ctx.currentTime + delay;
  g.gain.setValueAtTime(peak, t); g.gain.exponentialRampToValueAtTime(0.001, t + len);
  g.connect(out); return g;
}
function tone(freq, type, peak, len) {
  const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq;
  o.connect(env(peak, len)); o.start(); o.stop(ctx.currentTime + len); return o;
}
function hiss(freq, peak, len) {
  const s = ctx.createBufferSource(), f = ctx.createBiquadFilter();
  s.buffer = noise; s.loop = true; f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = 0.8;
  s.connect(f); f.connect(env(peak, len)); s.start(); s.stop(ctx.currentTime + len);
}
export function play(name) {
  if (!ctx || ctx.state !== 'running') return;
  if (name === 'save') { hiss(350, 0.9, 0.16); tone(95, 'sine', 0.7, 0.14); }
  else if (name === 'glove') { hiss(1100, 0.8, 0.09); tone(160, 'sine', 0.4, 0.08); }
  else if (name === 'post') { for (const [f, p] of [[1180, 0.4], [1930, 0.25], [3120, 0.15]]) tone(f, 'sine', p, 0.9); }
  else if (name === 'miss') { hiss(240, 0.7, 0.2); tone(70, 'sine', 0.6, 0.25); }
  else if (name === 'goal') { for (const f of [233, 294, 349]) tone(f, 'sawtooth', 0.09, 1.3); hiss(900, 0.16, 1.8); }
  else if (name === 'whistle') { for (const f of [2750, 2890]) tone(f, 'square', 0.05, 0.45); hiss(2800, 0.15, 0.4); }
  else if (name === 'stride') hiss(2600, 0.10, 0.13);
  else if (name === 'beep') tone(880, 'sine', 0.2, 0.12);
}
