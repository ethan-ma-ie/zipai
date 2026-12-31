// 字牌本體與牌面。每張牌有正反兩面：正面是象牙白，翻過去才看到線索的顏色。
import { h, move, wait } from './dom.js';
import { LEN, ROWS } from './room.js';
import { sound } from './sound.js';

const FLIP = 460;
const GAP = 130;
const MARK_TEXT = { g: '位置正確', y: '位置不對', x: '沒有' };

export function tile(text = '', { mark = '', zh = false } = {}) {
  const el = h('div', { class: `tile${zh ? ' tile-zh' : ''}` },
    h('div', { class: 'body' },
      h('div', { class: 'face up' }, h('b')),
      h('div', { class: 'face down', 'aria-hidden': 'true' }, h('b'))));
  setTile(el, text, mark);
  return el;
}

export function setTile(el, text, mark = '') {
  for (const b of el.querySelectorAll('b')) b.textContent = text;
  el.dataset.s = mark ? 'open' : text ? 'set' : '';
  el.dataset.m = mark;
}

const bodyOf = (el) => el.firstElementChild;

/** 按順序把一排牌翻開。 */
export function flipRow(tiles, word, marks, { quiet = false, gap = GAP } = {}) {
  return Promise.all(tiles.map(async (el, i) => {
    setTile(el, word[i], marks[i]);
    const done = move(bodyOf(el), [
      { transform: 'translateY(0) rotateX(0)' },
      { transform: 'translateY(-26%) rotateX(100deg) scale(1.08)', offset: 0.55 },
      { transform: 'translateY(0) rotateX(180deg)' },
    ], { duration: FLIP, delay: i * gap, easing: 'cubic-bezier(.45,.05,.4,1)', fill: 'backwards' });
    await done;
    if (!quiet) sound.flip(marks[i], i);
  }));
}

export class Board {
  constructor(root) {
    this.rows = Array.from({ length: ROWS }, () => {
      const tiles = Array.from({ length: LEN }, () => tile());
      const by = h('span', { class: 'by' });
      const el = h('div', { class: 'row' }, by, tiles);
      return { el, tiles, by };
    });
    this.shown = 0;
    root.append(...this.rows.map((r) => r.el));
  }

  clear() {
    this.shown = 0;
    for (const { el, tiles, by } of this.rows) {
      by.textContent = '';
      el.removeAttribute('aria-label');
      el.classList.remove('live');
      for (const t of tiles) { t.style.opacity = ''; setTile(t, ''); }
    }
  }

  /** 正在輸入的那一排。ghost 表示是隊友在打字。 */
  type(row, word, ghost = false) {
    const r = this.rows[row];
    if (!r) return;
    for (const x of this.rows) x.el.classList.toggle('live', x === r);
    r.el.classList.toggle('ghost', ghost);
    r.tiles.forEach((t, i) => {
      const next = word[i] ?? '';
      const now = t.querySelector('b').textContent;
      if (next === now) return;
      setTile(t, next);
      if (next) move(bodyOf(t), [{ transform: 'translateY(-32%) scale(1.14)', opacity: 0.2 }, { transform: 'none', opacity: 1 }], { duration: 110, easing: 'cubic-bezier(.5,0,.9,.5)' });
    });
  }

  put(row, w, m, by = '') {
    const r = this.rows[row];
    r.tiles.forEach((t, i) => setTile(t, w[i], m[i]));
    this.#label(row, w, m, by);
  }

  async reveal(row, w, m, by = '') {
    const r = this.rows[row];
    r.el.classList.remove('live', 'ghost');
    this.#label(row, w, m, by);
    await flipRow(r.tiles, w, m);
  }

  #label(row, w, m, by) {
    this.shown = row + 1;
    this.rows[row].by.textContent = by;
    this.rows[row].el.classList.remove('live', 'ghost');
    this.rows[row].el.setAttribute('role', 'img');
    this.rows[row].el.setAttribute('aria-label', describe(row, w, m));
  }

  shake(row) {
    const r = this.rows[row];
    if (r) move(r.el, [0, -7, 7, -5, 5, -2, 0].map((x) => ({ transform: `translateX(${x}px)` })), 340);
  }

  /** 猜中：整排牌依序彈起。 */
  hop(row) {
    this.rows[row]?.tiles.forEach((t, i) => move(t, [
      { transform: 'none' }, { transform: 'translateY(-34%) rotate(-4deg)', offset: 0.4 },
      { transform: 'translateY(6%)', offset: 0.75 }, { transform: 'none' },
    ], { duration: 520, delay: i * 70, easing: 'ease-out' }));
  }

  /** 大牌砸在桌上，其他牌跟著震一下。 */
  jolt() {
    for (const { tiles } of this.rows) for (const t of tiles) {
      if (!t.dataset.s) continue;
      const y = -4 - Math.random() * 9, r = (Math.random() - 0.5) * 9;
      move(t, [{ transform: 'none' }, { transform: `translateY(${y}px) rotate(${r}deg)`, offset: 0.35 }, { transform: 'none' }], { duration: 260 + Math.random() * 120, easing: 'ease-out' });
    }
  }

  /** 洗牌：桌上的牌推到中間攪一攪，收掉，再擺出新的空位。 */
  async shuffle() {
    const all = this.rows.flatMap((r) => r.tiles);
    const used = all.filter((t) => t.dataset.s);
    if (used.length) {
      sound.shuffle();
      const box = all[0].parentElement.parentElement.getBoundingClientRect();
      const cx = box.left + box.width / 2, cy = box.top + box.height / 2;
      const spread = box.width * 0.42;
      const spot = () => [(Math.random() - 0.5) * 2 * spread, (Math.random() - 0.5) * 1.5 * spread];
      await Promise.all(used.map((t) => {
        const b = t.getBoundingClientRect();
        const dx = cx - b.left - b.width / 2, dy = cy - b.top - b.height / 2;
        const at = ([x, y], rot, extra = '') => `translate(${dx + x}px, ${dy + y}px) rotate(${rot}deg) ${extra}`;
        const turn = (Math.random() - 0.5) * 220;
        return move(t, [
          { transform: 'none' },
          { transform: at(spot(), turn), offset: 0.35 },
          { transform: at(spot(), turn * 1.8), offset: 0.7 },
          { transform: at([0, 0], turn * 2.4, 'scale(.4)'), opacity: 0 },
        ], { duration: 760, easing: 'cubic-bezier(.4,.1,.5,1)' }).then(() => { t.style.opacity = '0'; });
      }));
    }
    this.clear();
    this.rows.forEach(({ tiles }, r) => tiles.forEach((t, c) => move(t, [
      { transform: 'scale(.6)', opacity: 0 }, { transform: 'none', opacity: 1 },
    ], { duration: 200, delay: (r + c) * 22, easing: 'cubic-bezier(.2,.9,.3,1.3)', fill: 'backwards' })));
    await wait(120);
  }
}

export const describe = (row, w, m) => `第 ${row + 1} 次：${[...w].map((c, i) => `${c.toUpperCase()} ${MARK_TEXT[m[i]]}`).join('，')}`;
