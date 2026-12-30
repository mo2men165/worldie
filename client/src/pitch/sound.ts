/** Every sound is synthesised, so there is nothing to download and nothing to license. */
let ac: AudioContext | null = null;
let master: GainNode, crowd: GainNode, crowdTone: BiquadFilterNode, noiseBuf: AudioBuffer;
let muted = localStorage.getItem('worldie:mute') === '1';

function start() {
  if (ac) return;
  ac = new AudioContext();
  master = ac.createGain(); master.gain.value = muted ? 0 : 0.8;
  const comp = ac.createDynamicsCompressor();
  master.connect(comp).connect(ac.destination);
  noiseBuf = ac.createBuffer(1, ac.sampleRate * 3, ac.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  // Crowd bed: noise through a voice-shaped band, breathing slowly.
  const src = ac.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
  crowdTone = ac.createBiquadFilter(); crowdTone.type = 'bandpass'; crowdTone.frequency.value = 520; crowdTone.Q.value = 0.6;
  crowd = ac.createGain(); crowd.gain.value = 0.035;
  const lfo = ac.createOscillator(), depth = ac.createGain(); lfo.frequency.value = 0.17; depth.gain.value = 0.012;
  lfo.connect(depth).connect(crowd.gain); lfo.start();
  src.connect(crowdTone).connect(crowd).connect(master); src.start();
}
export function unlock() { start(); if (ac!.state === 'suspended') void ac!.resume(); }
export const isMuted = () => muted;
export function setMuted(m: boolean) { muted = m; localStorage.setItem('worldie:mute', m ? '1' : '0'); if (ac) master.gain.setTargetAtTime(m ? 0 : 0.8, ac.currentTime, 0.05); }

function env(g: GainNode, t: number, peak: number, attack: number, decay: number) {
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
}
function tone(type: OscillatorType, from: number, to: number, peak: number, len: number, delay = 0, attack = 0.004) {
  if (!ac || muted) return;
  const t = ac.currentTime + delay, o = ac.createOscillator(), g = ac.createGain();
  o.type = type; o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + len);
  env(g, t, peak, attack, len); o.connect(g).connect(master); o.start(t); o.stop(t + attack + len + 0.05);
}
function hiss(type: BiquadFilterType, from: number, to: number, q: number, peak: number, attack: number, decay: number, delay = 0) {
  if (!ac || muted) return;
  const t = ac.currentTime + delay, s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
  s.buffer = noiseBuf; s.loop = true; f.type = type; f.Q.value = q; f.frequency.setValueAtTime(from, t); f.frequency.exponentialRampToValueAtTime(to, t + attack + decay);
  env(g, t, peak, attack, decay); s.connect(f).connect(g).connect(master); s.start(t, Math.random() * 2); s.stop(t + attack + decay + 0.1);
}
const swell = (level: number, pitch: number, hold: number, fall: number) => {
  if (!ac) return;
  const t = ac.currentTime;
  crowd.gain.cancelScheduledValues(t); crowd.gain.setTargetAtTime(level, t, 0.09); crowd.gain.setTargetAtTime(0.035, t + hold, fall);
  crowdTone.frequency.cancelScheduledValues(t); crowdTone.frequency.setTargetAtTime(pitch, t, 0.12); crowdTone.frequency.setTargetAtTime(520, t + hold, fall);
};

export const sfx = {
  kick: (p = 1) => { tone('sine', 150 * (0.8 + p * 0.3), 42, 0.5 + p * 0.35, 0.13); hiss('highpass', 1800, 900, 0.5, 0.16 * p, 0.002, 0.05); },
  net: (p = 1) => { hiss('bandpass', 3800, 900, 0.7, 0.3 * p, 0.01, 0.3); tone('triangle', 120, 60, 0.2 * p, 0.12); },
  bar: () => { tone('triangle', 1240, 1180, 0.32, 0.7); tone('sine', 1870, 1800, 0.16, 0.5); tone('square', 620, 600, 0.06, 0.2); },
  save: () => { tone('sine', 210, 80, 0.5, 0.1); hiss('lowpass', 900, 300, 0.6, 0.3, 0.003, 0.09); },
  whoosh: () => hiss('bandpass', 400, 3200, 1.4, 0.3, 0.28, 0.25),
  whistle: (n = 1) => { for (let i = 0; i < n; i++) { const d = i * 0.24, l = i === n - 1 && n > 1 ? 0.55 : 0.17; tone('square', 2350, 2320, 0.07, l, d, 0.01); tone('square', 2480, 2440, 0.06, l, d, 0.01); hiss('bandpass', 2400, 2400, 6, 0.09, 0.01, l, d); } },
  roar: (tier: number) => swell(0.08 + tier * 0.055, 620 + tier * 90, 0.5 + tier * 0.45, 0.9),
  groan: () => swell(0.13, 330, 0.45, 0.6),
  hush: () => swell(0.008, 300, 1.1, 0.5),
  tick: (hot = false) => tone('square', hot ? 1250 : 880, hot ? 1200 : 860, 0.05, 0.04),
  thud: () => tone('sine', 72, 40, 0.55, 0.18),
  boom: () => { tone('sine', 110, 24, 0.95, 0.9); hiss('lowpass', 2600, 90, 0.4, 0.85, 0.004, 1.1); swell(0.2, 700, 0.7, 0.8); },
  tap: () => tone('triangle', 520, 700, 0.12, 0.05),
  pop: () => tone('sine', 420, 980, 0.18, 0.08),
  snap: () => { hiss('highpass', 2600, 1400, 0.8, 0.5, 0.001, 0.06, 0.62); tone('square', 660, 660, 0.09, 0.1, 0.66); tone('square', 990, 990, 0.09, 0.22, 0.76); },
  score: (n: number) => { const s = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24]; tone('square', 392 * 2 ** (s[Math.min(n, 10)] / 12), 392 * 2 ** (s[Math.min(n, 10)] / 12), 0.07, 0.12); },
  fanfare: () => [0, 4, 7, 12, 16, 19, 24].forEach((s, i) => { tone('square', 392 * 2 ** (s / 12), 392 * 2 ** (s / 12), 0.08, i === 6 ? 0.7 : 0.13, i * 0.085); tone('triangle', 196 * 2 ** (s / 12), 196 * 2 ** (s / 12), 0.14, 0.18, i * 0.085); }),
  sad: () => [7, 5, 3, 0].forEach((s, i) => tone('triangle', 220 * 2 ** (s / 12), 214 * 2 ** (s / 12), 0.16, 0.24, i * 0.17)),
};
