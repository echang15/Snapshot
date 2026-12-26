// The announcer's voice over the arena's speakers. The server makes each line on this computer; if its voice isn't
// installed, the browser's own is used, but only one that works offline, so names are never sent anywhere.
import { speak, hushSpeech, speechOn } from './audio.js';

export const VOICES = { am_fenrir: '1', am_michael: '2', am_onyx: '3', am_adam: '4', am_puck: '5', am_echo: '6', off: 'off' };
const lines = new Map(); // text -> promise of its sound, or null if it can't be had
let voice = 'am_fenrir', installed = null, queue = [], talking = null, turn = 0;

export function setVoice(v) { if (v !== voice) { hush(); lines.clear(); } voice = v; }

async function make(text) {
  installed ??= fetch('/api/voice').then((r) => r.json()).then((d) => d.ready, () => false);
  if (!await installed) return null;
  try {
    const r = await fetch('/api/voice', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, voice }) });
    return r.ok ? await r.arrayBuffer() : null;
  } catch { return null; }
}
/** Has lines made ahead of time, in order, so they come without a wait. */
export function prepare(...texts) {
  if (voice === 'off') return;
  for (const t of texts) if (t && !lines.has(t)) { lines.set(t, make(t)); if (lines.size > 60) lines.delete(lines.keys().next().value); }
}

/** Says something once he has finished what he is saying. */
export function say(...texts) {
  if (voice === 'off' || !speechOn()) return;
  prepare(...texts); queue.push(...texts.filter(Boolean)); if (!talking) next();
}
export function hush() { turn++; queue = []; talking = null; hushSpeech(); globalThis.speechSynthesis?.cancel(); }
export const busy = () => !!talking;

async function next() {
  const mine = turn, text = talking = queue.shift(); if (!text) { talking = null; return; }
  const sound = await lines.get(text); if (mine !== turn) return;
  await (sound ? speak(sound.slice(0)) : aloud(text)); if (mine === turn) next();
}
function aloud(text) {
  const synth = globalThis.speechSynthesis, mine = synth?.getVoices().filter((v) => v.localService && v.lang.startsWith('en')) ?? []; if (!mine.length) return;
  return new Promise((done) => {
    const u = new SpeechSynthesisUtterance(text); u.voice = mine.find((v) => /david|mark|guy|daniel|alex/i.test(v.name)) || mine[0]; u.pitch = 0.8; u.onend = u.onerror = done; setTimeout(done, 12000); synth.speak(u);
  });
}
