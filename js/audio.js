// audio.js — 외부 파일 없이 Web Audio로 만든 효과음
let ac = null;
let noiseBuf = null;

export function initAudio() {
  try {
    if (!ac) {
      ac = new (window.AudioContext || window.webkitAudioContext)();
      noiseBuf = ac.createBuffer(1, ac.sampleRate * 1.5, ac.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    if (ac.state === 'suspended') ac.resume();
  } catch (e) {
    ac = null;
  }
}

function noise(dur, freq, vol) {
  if (!ac) return;
  const src = ac.createBufferSource();
  src.buffer = noiseBuf;
  const f = ac.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.setValueAtTime(freq, ac.currentTime);
  f.frequency.exponentialRampToValueAtTime(Math.max(40, freq * 0.15), ac.currentTime + dur);
  const g = ac.createGain();
  g.gain.setValueAtTime(vol, ac.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + dur);
  src.connect(f).connect(g).connect(ac.destination);
  src.start();
  src.stop(ac.currentTime + dur);
}

function tone(freq, dur, vol, type = 'sine', endFreq) {
  if (!ac) return;
  const o = ac.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, ac.currentTime);
  if (endFreq) o.frequency.exponentialRampToValueAtTime(endFreq, ac.currentTime + dur);
  const g = ac.createGain();
  g.gain.setValueAtTime(vol, ac.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + dur);
  o.connect(g).connect(ac.destination);
  o.start();
  o.stop(ac.currentTime + dur);
}

export const sfx = {
  fire() { noise(0.3, 2500, 0.35); tone(160, 0.15, 0.2, 'square', 60); },
  boom(r) { noise(0.6 + r / 60, 900, 0.7); tone(90, 0.5, 0.4, 'sine', 30); },
  bounce() { tone(500, 0.12, 0.15, 'triangle', 250); },
  amp() { tone(400, 0.3, 0.15, 'sawtooth', 1200); },
  tower() { [440, 660, 990].forEach((f, i) => setTimeout(() => tone(f, 0.2, 0.1, 'sine'), i * 90)); },
  teleport() { tone(1500, 0.35, 0.12, 'sine', 200); setTimeout(() => tone(300, 0.3, 0.1, 'sine', 1400), 120); },
  heal() { [523, 659, 784].forEach((f, i) => setTimeout(() => tone(f, 0.18, 0.1, 'sine'), i * 80)); },
  buy() { tone(880, 0.08, 0.1, 'square'); setTimeout(() => tone(1320, 0.1, 0.08, 'square'), 70); },
  turn() { tone(660, 0.1, 0.12, 'triangle'); setTimeout(() => tone(880, 0.12, 0.12, 'triangle'), 110); },
  win() { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => tone(f, 0.25, 0.15, 'triangle'), i * 130)); },
  lose() { [392, 330, 262].forEach((f, i) => setTimeout(() => tone(f, 0.3, 0.15, 'triangle'), i * 180)); },
};
