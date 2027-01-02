// 胡牌時噴出來的小牌。畫在一張蓋住全螢幕、點不到的 canvas 上。
import { $, calm } from './dom.js';

const canvas = $('#fx');
const g = canvas.getContext('2d');
let bits = [];
let running = false;
let deadline = 0;
const MAX_MS = 4000; // 手機卡頓或切到別的分頁時動畫會停住，時間到就直接收掉

/** 畫布跟著畫面大小走。設定寬高時瀏覽器會順便清空整張畫布。 */
function fit() {
  const dpr = Math.min(devicePixelRatio || 1, 2);
  canvas.width = innerWidth * dpr;
  canvas.height = innerHeight * dpr;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
}
// 手機鍵盤彈出或網址列伸縮時，畫面高度會在特效播到一半時改變
addEventListener('resize', () => { if (running) fit(); });

/** 清整張畫布，不看目前的畫面大小，才不會留下殘影。 */
function wipe() {
  g.save();
  g.resetTransform();
  g.clearRect(0, 0, canvas.width, canvas.height);
  g.restore();
}

export function burst(x, y, count = 70) {
  if (calm.matches) return;
  fit();
  clearTimeout(deadline);
  deadline = setTimeout(stop, MAX_MS);
  for (let i = 0; i < count; i++) {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.5;
    const v = 5 + Math.random() * 11;
    bits.push({
      x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 3,
      r: Math.random() * 6.28, vr: (Math.random() - 0.5) * 0.3,
      f: Math.random() * 6.28, vf: 0.1 + Math.random() * 0.2,
      w: 9 + Math.random() * 7, ink: ['#c8372c', '#1f8f63', '#24406e'][i % 3], life: 1,
    });
  }
  if (!running) { running = true; last = performance.now(); requestAnimationFrame(frame); }
}

/** 收掉整張畫布。 */
function stop() {
  clearTimeout(deadline);
  bits = [];
  running = false;
  canvas.width = canvas.height = 0;
}

let last = 0;
function frame(now) {
  if (!running) return;
  const dt = Math.min((now - last) / 16.7, 3);
  last = now;
  wipe();
  bits = bits.filter((b) => b.y < innerHeight + 40 && b.life > 0);
  for (const b of bits) {
    b.vy += 0.42 * dt;
    b.vx *= 0.988 ** dt;
    b.x += b.vx * dt; b.y += b.vy * dt; b.r += b.vr * dt; b.f += b.vf * dt;
    b.life -= 0.006 * dt;
    const tilt = Math.cos(b.f);
    const ht = b.w * 1.3 * Math.max(Math.abs(tilt), 0.12);
    g.save();
    g.translate(b.x, b.y);
    g.rotate(b.r);
    g.globalAlpha = Math.min(1, b.life * 3);
    g.fillStyle = tilt > 0 ? '#17694c' : '#cdbb8c';
    g.beginPath(); g.roundRect(-b.w / 2, -ht / 2 + 2.5, b.w, ht, 2.5); g.fill();
    g.fillStyle = tilt > 0 ? '#f8f2e2' : '#1f8f63';
    g.beginPath(); g.roundRect(-b.w / 2, -ht / 2, b.w, ht, 2.5); g.fill();
    if (tilt > 0.3) { g.fillStyle = b.ink; g.beginPath(); g.arc(0, 0, b.w * 0.2, 0, 6.28); g.fill(); }
    g.restore();
  }
  if (bits.length) requestAnimationFrame(frame);
  else stop();
}
