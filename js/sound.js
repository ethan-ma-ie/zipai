// 所有音效都用 Web Audio 即時合成，不需要音檔。主角是麻將牌碰桌面的「喀」聲。
let ctx = null;
let master = null;
let noise = null;

function audio() {
  if (!sound.on) return null;
  if (!ctx) {
    const AC = window.AudioContext ?? window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.5;
    master.connect(ctx.destination);
    noise = ctx.createBuffer(1, ctx.sampleRate * 0.1, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

function clack(at = 0, pitch = 1, gain = 0.5) {
  const a = audio();
  if (!a) return;
  const t = a.currentTime + at;
  const src = a.createBufferSource();
  const band = a.createBiquadFilter();
  const g = a.createGain();
  src.buffer = noise;
  band.type = 'bandpass';
  band.frequency.value = 2600 * pitch;
  band.Q.value = 2.2;
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.045);
  src.connect(band).connect(g).connect(master);
  src.start(t);
  src.stop(t + 0.06);

  const osc = a.createOscillator();
  const og = a.createGain();
  osc.frequency.setValueAtTime(1150 * pitch, t);
  osc.frequency.exponentialRampToValueAtTime(420 * pitch, t + 0.04);
  og.gain.setValueAtTime(gain * 0.45, t);
  og.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
  osc.connect(og).connect(master);
  osc.start(t);
  osc.stop(t + 0.07);
}

/** 像撥弦的短音 */
function pluck(freq, at = 0, gain = 0.16, len = 0.5) {
  const a = audio();
  if (!a) return;
  const t = a.currentTime + at;
  for (const [mult, amp] of [[1, 1], [2, 0.35], [3.01, 0.12]]) {
    const osc = a.createOscillator();
    const g = a.createGain();
    osc.type = 'triangle';
    osc.frequency.value = freq * mult;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain * amp, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0008, t + len / mult);
    osc.connect(g).connect(master);
    osc.start(t);
    osc.stop(t + len);
  }
}

const SCALE = [523.25, 587.33, 659.25, 783.99, 880]; // 宮商角徵羽

export const sound = {
  on: true,
  unlock: () => audio(),
  key: () => clack(0, 0.9 + Math.random() * 0.25, 0.32),
  back: () => clack(0, 0.6, 0.22),
  flip(mark, i) {
    clack(0, { g: 1.15, y: 1, x: 0.72 }[mark], 0.5);
    if (mark === 'g') pluck(SCALE[i], 0, 0.12, 0.45);
  },
  bad: () => { clack(0, 0.45, 0.5); clack(0.07, 0.42, 0.4); },
  slam: () => { clack(0, 0.5, 1); clack(0.015, 0.8, 0.8); },
  shuffle() { for (let i = 0; i < 34; i++) clack(Math.random() * 0.68, 0.7 + Math.random() * 0.6, 0.12 + Math.random() * 0.2); },
  win: () => [0, 2, 3, 4].forEach((n, i) => pluck(SCALE[n] * (i === 3 ? 1.189 : 1), 0.08 + i * 0.09, 0.17, 0.8)),
  lose: () => { pluck(329.63, 0.05, 0.14, 0.6); pluck(261.63, 0.22, 0.14, 0.9); },
  turn: () => { pluck(SCALE[3], 0, 0.13, 0.3); pluck(SCALE[4], 0.1, 0.13, 0.4); },
  shout: () => { clack(0, 1.3, 0.4); clack(0.06, 1.1, 0.3); },
};
