// 畫面總管：把 Session 送來的牌桌狀態畫出來，並把玩家的動作送回去。
import { $, h, move, wait, store } from './dom.js';
import { Board, tile, setTile, flipRow, describe } from './tiles.js';
import { AVATARS, HANDS, FIRST_BONUS, LEN, ROWS, DEFAULT_SETTINGS, cleanSettings, cleanName, guessError, mark } from './room.js';
import { Session } from './net.js';
import { sound } from './sound.js';
import { burst } from './fx.js';

const SHOUTS = ['碰！', '槓！', '聽牌了', '快點啦', '神之一手', '救命啊'];
const POOL_NAMES = { easy: '常用字', normal: '進階字', hard: '全部字' };
const MODE_NAMES = { race: '各猜各的', coop: '合力猜' };
const INK = { 中: 'red', 發: 'green', 白: 'blue', 梅: 'red', 蘭: 'green', 竹: 'green', 菊: 'red', 春: 'blue' };
const WHY = {
  noroom: '找不到這個房號，跟朋友確認一下數字。',
  unreachable: '找到房間了，但連不上。換個網路（例如手機熱點）再試。',
  timeout: '連線伺服器沒有回應，稍後再試一次。',
  network: '網路好像斷了，檢查一下再試。',
  full: '這桌已經坐滿 8 個人了。',
  version: '你和莊家的遊戲版本不同，兩邊都重新整理一次。',
  kicked: '莊家請你離開了這桌。',
  replaced: '你在另一個分頁入座了，這邊已離線。',
  lost: '連不回這桌，房間可能已經散了。',
  busy: '暫時開不了新房間，再試一次。',
  nolib: '連線元件沒有載入，重新整理看看。',
};

// ── 個人資料與偏好 ──────────────────────────────────────────

const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => b.toString(36)).join('').slice(0, 14);
const profile = store.get('zp.me', { name: '', avatar: AVATARS[Math.floor(Math.random() * 8)] });
const prefs = { sound: true, contrast: false, felt: 'blue', ...store.get('zp.prefs', {}) };
let hostSettings = cleanSettings(store.get('zp.rules', DEFAULT_SETTINGS));

/** 身分只存在這個分頁：重新整理還是同一個人，另開分頁就是另一位玩家。 */
function myId() {
  let id = store.get('zp.id', null, sessionStorage);
  if (!id) store.set('zp.id', id = newId(), sessionStorage);
  return id;
}

function applyPrefs() {
  sound.on = prefs.sound;
  document.documentElement.dataset.contrast = prefs.contrast ? 'on' : '';
  document.documentElement.dataset.felt = prefs.felt;
  store.set('zp.prefs', prefs);
}

const face = (a) => { const t = tile(a, { zh: true }); if (INK[a]) t.dataset.ink = INK[a]; return t; };
const say = (text) => { $('#live').textContent = text; };
const blankRow = () => Array.from({ length: LEN }, () => tile());

// ── 首頁 ────────────────────────────────────────────────────

const home = $('#home');
const codeTiles = blankRow();
const DEMO = [['house', 'crane'], ['trace', 'crane'], ['crane', 'crane'], ['table', 'light'], ['light', 'light'], ['toast', 'story'], ['story', 'story']];
let demoRun = 0;

function setupHome() {
  $('.logo').append(tile('字', { zh: true }), Object.assign(tile('牌', { zh: true })));
  $('.logo').lastChild.dataset.ink = 'green';
  $('.demo').append(...blankRow());
  $('.code-tiles').append(...codeTiles);
  $('#avatarGrid').append(...AVATARS.map((a) => h('button', { type: 'button', 'aria-label': a, 'data-a': a, onclick: () => { profile.avatar = a; saveProfile(); drawAvatar(); } }, face(a))));
  $('#name').value = profile.name;
  drawAvatar();

  $('#avatarPick').onclick = () => {
    const grid = $('#avatarGrid');
    grid.hidden = !grid.hidden;
    $('#avatarPick').setAttribute('aria-expanded', String(!grid.hidden));
  };
  $('#name').oninput = (e) => { profile.name = e.target.value; saveProfile(); };
  $('#code').oninput = (e) => {
    const next = e.target.value.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/\D/g, '').slice(0, 5);
    if (next.length > drawnCode.length) sound.key();
    e.target.value = next;
    note('');
    drawCode(next);
  };
  $('#code').onfocus = () => drawCode($('#code').value);
  $('#create').onclick = () => { if (readName()) enter((s) => s.create(hostSettings), '開桌中'); };
  $('#sit').onsubmit = (e) => { e.preventDefault(); joinTyped(); };
  $('#solo').onclick = () => enter((s) => s.playSolo(hostSettings), '');
}

let drawnCode = '';
function drawCode(code) {
  codeTiles.forEach((t, i) => {
    if ((code[i] ?? '') !== (drawnCode[i] ?? '')) {
      setTile(t, code[i] ?? '');
      if (code[i]) move(t, [{ transform: 'translateY(-10px)' }, { transform: 'none' }], 120);
    }
    t.classList.toggle('next', i === code.length);
  });
  drawnCode = code;
}

function drawAvatar() {
  $('#avatarPick').replaceChildren(face(profile.avatar));
  for (const b of $('#avatarGrid').children) b.setAttribute('aria-pressed', String(b.dataset.a === profile.avatar));
}
const saveProfile = () => store.set('zp.me', profile);
const note = (text) => { $('#note').textContent = text; };

function readName() {
  if (profile.name.trim()) return true;
  note('先寫個名字，朋友才認得你。');
  $('#name').focus();
  return false;
}

function joinTyped() {
  if (!readName()) return;
  const code = $('#code').value;
  if (code.length < 5) { note('房號是五個數字。'); $('#code').focus(); return; }
  enter((s) => s.join(code), `前往 ${code} 號桌`);
}

/** 首頁那排牌會自己示範怎麼玩 */
async function demo() {
  const run = ++demoRun;
  const row = [...$('.demo').children];
  for (let i = 0; run === demoRun && !home.hidden; i = (i + 1) % DEMO.length) {
    const [w, answer] = DEMO[i];
    for (let c = 0; c < LEN; c++) {
      setTile(row[c], w[c]);
      move(row[c].firstElementChild, [{ transform: 'translateY(-30%)', opacity: 0 }, { transform: 'none', opacity: 1 }], 120);
      await sleepReal(95);
    }
    await sleepReal(350);
    if (run !== demoRun) return;
    await flipRow(row, w, mark(w, answer), { quiet: true });
    if (w === answer) row.forEach((t, k) => move(t, [{ transform: 'none' }, { transform: 'translateY(-24%)' }, { transform: 'none' }], { duration: 420, delay: k * 60 }));
    await sleepReal(2100);
    if (run !== demoRun) return;
    row.forEach((t) => setTile(t, ''));
    await sleepReal(260);
  }
}
const sleepReal = (ms) => new Promise((r) => setTimeout(r, ms));

function goHome(message = '') {
  session = null;
  view = null;
  store.set('zp.session', null, sessionStorage);
  history.replaceState(null, '', location.pathname + location.search);
  document.title = '字牌：多人猜字';
  for (const d of document.querySelectorAll('dialog[open]')) d.close();
  veil(null);
  $('#table').hidden = true;
  home.hidden = false;
  note(message);
  demo();
}

// ── 進出牌桌 ────────────────────────────────────────────────

let session = null;
let view = null; // 最新的牌桌狀態
let seenRound = 0; // 已經排進動畫的局數
let resultFor = 0; // 已經播過結算的局數
let typed = '';
let sent = false; // 已送出、還在等莊家回覆
let dealing = false; // 洗牌中，不收輸入
let ghostWord = '';
let endsAt = 0;
let nextAt = 0;
let limitMs = 0;
let queue = Promise.resolve(); // 動畫一段一段排隊播

function enqueue(fn) {
  const mine = session;
  queue = queue.then(() => (mine === session ? fn() : null)).catch((e) => console.error(e));
}

async function enter(start, text, who = null) {
  if (session) return;
  sound.unlock();
  note('');
  if (text) veil(text);
  const me = who ?? { id: myId(), name: cleanName(profile.name || '我'), avatar: profile.avatar };
  const s = new Session(me, {
    view: (v) => { if (session === s) onView(v); },
    event: (e) => { if (session === s) onEvent(e); },
    status: (st) => { if (session === s) veil(st === 'recovering' ? '連線斷了，正在接回這桌' : null); },
    closed: (why) => { if (session === s) goHome(WHY[why] ?? '已離開這桌。'); },
    save: (data) => { if (session === s) store.set('zp.session', { ...data, me }, sessionStorage); },
  });
  session = s;
  seenRound = resultFor = 0;
  typed = ''; sent = false; dealing = false;
  queue = Promise.resolve();
  try { await start(s); } catch (e) {
    if (session !== s) return;
    s.left = true;
    goHome(WHY[e.why] ?? '連線失敗，再試一次。');
  }
}

function leaveTable() {
  session?.leave();
  goHome();
}

let veilTimer = 0;
function veil(text) {
  clearTimeout(veilTimer);
  if (text == null) { $('#veil').hidden = true; return; }
  $('#veilText').textContent = text;
  veilTimer = setTimeout(() => { $('#veil').hidden = false; }, 250);
}

// ── 收到新狀態 ──────────────────────────────────────────────

const board = new Board($('#board'));
const table = $('#table');
const coopNow = (v = view) => v.rules.mode === 'coop' && v.phase !== 'lobby';
const meIn = (v = view) => v.players.find((p) => p.id === v.me);
const myRows = (v = view) => (coopNow(v) ? v.team.rows : meIn(v)?.rows ?? []);
const amHost = () => view?.hostId === view?.me;
const canType = () => view?.phase === 'playing' && !dealing && !sent && (coopNow() ? view.turn === view.me && !view.team.done : !meIn()?.done);

function onView(v) {
  const prev = view;
  view = v;
  const now = performance.now();
  endsAt = v.endsIn ? now + v.endsIn : 0;
  nextAt = v.nextIn ? now + v.nextIn : 0;
  limitMs = v.rules.limit * 1000;

  if (home.hidden === false) { home.hidden = true; demoRun++; table.hidden = false; veil(null); board.clear(); }
  if (v.code) history.replaceState(null, '', `#${v.code}`);
  table.classList.toggle('in-lobby', v.phase === 'lobby');
  table.classList.toggle('solo', session.solo);
  table.classList.toggle('coop', coopNow(v));
  $('#lobby').hidden = v.phase !== 'lobby';
  drawBar();

  if (v.phase === 'playing' && v.round !== seenRound) {
    const fresh = Boolean(prev) || myRows(v).length === 0;
    seenRound = v.round;
    typed = ''; ghostWord = ''; sent = false;
    dealing = fresh;
    enqueue(() => openRound(v, fresh));
  } else if (!prev && v.phase === 'result') {
    enqueue(() => { board.clear(); myRows(v).forEach((r, i) => board.put(i, r.w, r.m, byOf(v, r))); drawKeys(v); });
  }
  if (sent && myRows(v).length > sent - 1) { sent = false; typed = ''; }
  if (coopNow(v) && prev && prev.turn !== v.turn) { ghostWord = ''; typed = v.turn === v.me ? typed : ''; }

  if (v.phase === 'lobby') drawLobby();
  enqueue(() => syncRows(v));
  enqueue(() => drawSeats(v));
  enqueue(() => drawDock(v));
  drawHint();
  drawPrefs();
  if ($('#river').open) drawRiver();
}

const byOf = (v, row) => (row.by ? v.players.find((p) => p.id === row.by)?.avatar ?? '' : '');

/** 分頁在背景待太久時會累積好幾局，過期的就不用再播了。 */
const stale = (v) => v.round !== view?.round;

async function openRound(v, fresh) {
  if (stale(v)) return;
  $('#stamp').replaceChildren();
  if (fresh) await board.shuffle(); else board.clear();
  if (!fresh) myRows(v).forEach((r, i) => board.put(i, r.w, r.m, byOf(v, r)));
  drawKeys(v);
  dealing = false;
  drawHint();
  if (v === view) say(`第 ${v.round} 局開始`);
  if (coopNow(v) && v.turn === v.me) sound.turn();
  flagTitle();
}

async function syncRows(v) {
  if (v.phase === 'lobby' || stale(v)) return;
  const rows = myRows(v);
  while (board.shown < rows.length) {
    const i = board.shown;
    const r = rows[i];
    say(describe(i, r.w, r.m));
    await board.reveal(i, r.w, r.m, byOf(v, r));
    drawKeys(v, i + 1);
    if (r.m === 'ggggg') { await wait(60); await celebrate(v, i); }
  }
  if (v.phase === 'playing' && canType() && typed) board.type(rows.length, typed);
  if (coopNow(v) && v.turn === v.me && v.phase === 'playing' && turnRang !== `${v.round}.${rows.length}`) {
    turnRang = `${v.round}.${rows.length}`;
    if (rows.length) sound.turn();
    flagTitle();
  }
}
let turnRang = '';

async function celebrate(v, row) {
  const hand = HANDS[row];
  const me = meIn(v);
  const gain = coopNow(v) ? hand.tai : hand.tai + (me?.first ? FIRST_BONUS : 0);
  sound.win();
  board.hop(row);
  await wait(420);
  const big = tile('胡', { zh: true });
  big.dataset.ink = 'red';
  const label = h('p', {}, hand.name, h('em', {}, `+${gain} 台`));
  $('#stamp').replaceChildren(big, label);
  const spot = big.getBoundingClientRect();
  move(label, [{ transform: 'scale(.5)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 240, delay: 340, easing: 'cubic-bezier(.2,1.2,.4,1.2)', fill: 'both' });
  await move(big, [
    { transform: 'translateY(-46vh) rotate(-28deg) scale(1.7)', opacity: 0 },
    { transform: 'rotate(-7deg)', opacity: 1 },
  ], { duration: 300, easing: 'cubic-bezier(.6,0,.9,.6)', fill: 'forwards' });
  sound.slam();
  board.jolt();
  burst(spot.left + spot.width / 2, spot.top + spot.height * 0.6, 60 + hand.tai * 4);
  move(big, [{ transform: 'rotate(-7deg)' }, { transform: 'rotate(-7deg) scale(1.07, .94)' }, { transform: 'rotate(-7deg)' }], { duration: 160, fill: 'forwards' });
  await wait(1400);
  const stamp = $('#stamp');
  await Promise.all([...stamp.children].map((el) => move(el, [{ opacity: 1 }, { opacity: 0, translate: '0 -24px' }], { duration: 220, fill: 'forwards' })));
  stamp.replaceChildren();
}

function onEvent(e) {
  switch (e.t) {
    case 'reject':
      sent = false;
      refuse(e);
      break;
    case 'typing':
      if (e.id === view?.me || !coopNow() || view.turn !== e.id) return;
      ghostWord = e.w;
      if (!dealing) board.type(myRows().length, e.w, true);
      break;
    case 'shout': shoutAt(e.id, SHOUTS[e.k]); break;
    case 'joined': if (e.id !== view?.me && view) { toast(`${e.name} 入座`); sound.shout(); } break;
    case 'left': toast(`${e.name} 離開了`); break;
    default:
  }
}

// ── 上方資訊列 ──────────────────────────────────────────────

const clockText = (ms) => { const s = Math.ceil(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

function drawBar() {
  $('#roomBtn').hidden = session.solo;
  $('#roomCode').textContent = view.code;
  const { rules, round, phase, streak } = view;
  const left = endsAt ? Math.max(0, endsAt - performance.now()) : 0;
  const parts = phase === 'lobby' ? ['等人入座'] : [`第 ${round} 局`, session.solo ? '練習' : MODE_NAMES[rules.mode], POOL_NAMES[rules.pool]];
  if (rules.hard && phase !== 'lobby') parts.push('困難');
  if (coopNow() && streak > 1) parts.push(`連莊 ${streak}`);
  if (session.solo && meIn().tai) parts.push(`累計 ${meIn().tai} 台`);
  const info = parts.join('　');
  $('#info').replaceChildren(info, ...(left ? ['　', h('b', {}, clockText(left))] : []));
  const clock = $('#clock');
  clock.hidden = !endsAt;
  if (endsAt && limitMs) {
    clock.firstElementChild.style.transform = `scaleX(${left / limitMs})`;
    clock.classList.toggle('low', left < 20_000);
  }
}

setInterval(() => {
  if (!view || !session) return;
  if (endsAt) drawBar();
  const count = $('#count');
  if (count) count.textContent = nextAt ? String(Math.max(0, Math.ceil((nextAt - performance.now()) / 1000))) : '';
}, 250);

function flagTitle() {
  const mine = view && document.hidden && view.phase === 'playing' && (coopNow() ? view.turn === view.me : !meIn()?.done);
  document.title = mine ? '● 輪到你了｜字牌' : `字牌${view?.code ? ` ${view.code}` : ''}`;
}
document.addEventListener('visibilitychange', flagTitle);

// ── 座位 ────────────────────────────────────────────────────

const seats = new Map();

class Seat {
  constructor(id) {
    this.id = id;
    this.tai = null;
    this.avatar = '';
    this.pic = h('div', { class: 'pic' });
    this.dealer = h('span', { class: 'dealer', title: '莊家（房主）' }, '莊');
    this.name = h('span', { class: 'nm' });
    this.score = h('b', {}, '0');
    this.state = h('span', { class: 'st' });
    this.cells = Array.from({ length: LEN * ROWS }, () => h('i'));
    this.mini = h('div', { class: 'mini', 'aria-hidden': 'true' }, this.cells);
    this.kick = h('button', { type: 'button', class: 'kick', onclick: () => { if (confirm(`請 ${this.name.title} 離開這桌？`)) session.kick(id); } }, '請離');
    this.el = h('div', { class: 'seat' }, this.pic, h('div', { class: 'who-name' }, this.name, h('span', { class: 'sub' }, this.score, ' 台', this.state)), this.mini, this.kick);
  }

  update(p, v) {
    if (this.avatar !== p.avatar) { this.pic.replaceChildren(face(p.avatar), this.dealer); this.avatar = p.avatar; }
    this.dealer.hidden = p.id !== v.hostId;
    this.name.replaceChildren(p.name, p.id === v.me ? h('span', { class: 'you' }, '（你）') : '');
    this.el.classList.toggle('me', p.id === v.me);
    this.name.title = p.name;
    this.kick.hidden = v.me !== v.hostId || p.id === v.me;
    this.el.classList.toggle('off', !p.online);
    this.el.classList.toggle('turn', v.phase === 'playing' && v.turn === p.id);
    this.state.textContent = seatState(p, v);

    if (this.tai !== null && p.tai > this.tai) this.#gain(p.tai - this.tai);
    this.tai = p.tai;
    this.score.textContent = p.tai;

    this.mini.hidden = coopNow(v) || v.phase === 'lobby';
    let delay = 0;
    this.cells.forEach((c, i) => {
      const row = p.rows[Math.floor(i / LEN)];
      const m = row?.m[i % LEN] ?? '';
      const letter = p.id === v.me ? '' : row?.w?.[i % LEN] ?? '';
      if (c.textContent !== letter) c.textContent = letter;
      if ((c.dataset.m ?? '') === m) return;
      if (m) { c.dataset.m = m; move(c, [{ transform: 'scale(.2)' }, { transform: 'scale(1.18)', offset: 0.7 }, { transform: 'none' }], { duration: 260, delay: delay++ * 45, fill: 'backwards' }); } else delete c.dataset.m;
    });
  }

  #gain(n) {
    const tag = h('span', { class: 'gain' }, `+${n} 台`);
    this.el.append(tag);
    move(tag, [{ transform: 'translateY(16px) scale(.6)', opacity: 0 }, { transform: 'none', opacity: 1, offset: 0.2 }, { transform: 'translateY(-4px)', opacity: 1, offset: 0.75 }, { transform: 'translateY(-20px)', opacity: 0 }], { duration: 2000, easing: 'ease-out' }).then(() => tag.remove());
    move(this.pic, [{ transform: 'none' }, { transform: 'translateY(-10px) rotate(-6deg)' }, { transform: 'none' }], 420);
  }

  shout(text) {
    this.bubble?.remove();
    const b = this.bubble = h('span', { class: 'bubble' }, text);
    this.el.append(b);
    move(b, [{ transform: 'scale(.3) rotate(-8deg)', opacity: 0 }, { transform: 'scale(1.12)', opacity: 1, offset: 0.09 }, { transform: 'none', offset: 0.14 }, { transform: 'none', opacity: 1, offset: 0.88 }, { transform: 'translateY(-8px)', opacity: 0 }], 2400).then(() => b.remove());
  }
}

function seatState(p, v) {
  if (!p.online) return '　斷線中';
  if (v.phase === 'lobby') return '';
  if (v.phase === 'result') return p.ready ? '　準備好了' : p.streak > 1 ? `　連胡 ${p.streak}` : '';
  if (v.rules.mode === 'coop') return v.turn === p.id ? '　出牌中' : '';
  if (p.done === 'win') return `　${HANDS[p.rows.length - 1].name}`;
  if (p.done) return '　沒猜到';
  return p.rows.length ? `　猜了 ${p.rows.length} 次` : '　思考中';
}

const emptySeat = () => h('div', { class: 'seat empty' }, h('div', { class: 'pic' }, tile()), h('span', {}, '空位'));

function drawSeats(v) {
  if (session.solo) return;
  for (const id of [...seats.keys()]) if (!v.players.some((p) => p.id === id)) { seats.get(id).el.remove(); seats.delete(id); }
  const sides = [[], []];
  v.players.forEach((p, i) => {
    if (!seats.has(p.id)) seats.set(p.id, new Seat(p.id));
    sides[i % 2].push(seats.get(p.id).el);
  });
  ['#seatsL', '#seatsR'].forEach((sel, s) => {
    const box = $(sel);
    const want = sides[s];
    const have = [...box.children].filter((el) => !el.classList.contains('empty'));
    const empties = Math.max(0, 2 - want.length);
    const same = have.length === want.length && have.every((el, i) => el === want[i]) && box.children.length === want.length + empties;
    if (!same) box.replaceChildren(...want, ...Array.from({ length: empties }, emptySeat));
    box.classList.toggle('crowd', want.length > 2);
  });
  for (const p of v.players) seats.get(p.id).update(p, v);
}

function shoutAt(id, text) {
  if (!text) return;
  sound.shout();
  seats.get(id)?.shout(text);
}

// ── 鍵盤 ────────────────────────────────────────────────────

const keyEls = {};
function setupKeys() {
  const make = (k, label, cls = '') => {
    const b = h('button', { type: 'button', class: `key ${cls}`, tabIndex: -1, 'aria-label': label ?? k.toUpperCase() }, cls ? label : k);
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); press(k); });
    b.addEventListener('click', (e) => { if (e.detail === 0) press(k); }); // 螢幕報讀器觸發的點擊
    return (keyEls[k] = b);
  };
  $('#keys').append(...['qwertyuiop', 'asdfghjkl', 'zxcvbnm'].map((line, i) => h('div', {},
    i === 2 && make('Enter', '送出', 'wide'), [...line].map((k) => make(k)), i === 2 && make('Backspace', '刪除', 'wide'))));
}

function drawKeys(v, upto = Infinity) {
  const best = {};
  const rank = { x: 1, y: 2, g: 3 };
  for (const r of myRows(v).slice(0, upto)) [...r.w].forEach((c, i) => { if ((rank[best[c]] ?? 0) < rank[r.m[i]]) best[c] = r.m[i]; });
  for (const [k, el] of Object.entries(keyEls)) {
    if (k.length > 1) continue;
    if (best[k]) el.dataset.m = best[k]; else delete el.dataset.m;
    el.setAttribute('aria-label', k.toUpperCase() + ({ g: '，位置正確', y: '，位置不對', x: '，沒有' }[best[k]] ?? ''));
  }
}

function press(k) {
  if (!view || view.phase !== 'playing') return;
  if (!canType()) {
    if (coopNow() && view.turn !== view.me && !dealing && k.length === 1) toast('還沒輪到你');
    return;
  }
  const row = myRows().length;
  if (k === 'Enter') return submit();
  if (k === 'Backspace') { if (!typed) return; typed = typed.slice(0, -1); sound.back(); } else { if (typed.length >= LEN) return; typed += k; sound.key(); }
  board.type(row, typed);
  if (coopNow()) session.send({ t: 'typing', w: typed });
}

function submit() {
  const rows = myRows();
  const error = guessError(typed, rows, view.rules.hard);
  if (error) return refuse(error);
  sent = rows.length + 1;
  session.send({ t: 'guess', w: typed });
}

function refuse({ why, at, ch }) {
  const text = {
    short: typed.length ? `還差 ${LEN - typed.length} 個字母` : '先打五個字母',
    notword: `字庫裡沒有 ${typed.toUpperCase()}`,
    dup: '這個字猜過了',
    pos: `困難模式：第 ${at} 格要放 ${ch?.toUpperCase()}`,
    has: `困難模式：要用到 ${ch?.toUpperCase()}`,
    turn: '還沒輪到你',
    over: '這局已經結束了',
  }[why];
  if (text) toast(text);
  sound.bad();
  board.shake(myRows().length);
}

addEventListener('keydown', (e) => {
  if (!view || !session || e.ctrlKey || e.metaKey || e.altKey) return;
  if (document.querySelector('dialog[open]') || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
  let k = e.key;
  // 注音或其他中文輸入法開著時，key 會是 Process 或注音符號，改看實體按鍵
  if (!/^[a-z]$/i.test(k) && /^Key[A-Z]$/.test(e.code)) k = e.code[3];
  if (/^[a-z]$/i.test(k)) k = k.toLowerCase();
  else if (/^[1-6]$/.test(k) && !session.solo) return void session.send({ t: 'shout', k: k - 1 });
  else if (k === 'Enter' && document.activeElement?.tagName === 'BUTTON') return;
  else if (k === 'Enter' && view.phase === 'result') { $('#nextBtn')?.click(); return; }
  else if (k !== 'Enter' && k !== 'Backspace') return;
  e.preventDefault();
  if (e.repeat && k !== 'Backspace') return;
  const el = keyEls[k];
  el?.classList.add('press');
  setTimeout(() => el?.classList.remove('press'), 90);
  press(k);
});

// 用滑鼠點過的按鈕不留焦點，免得之後按 Enter 又觸發一次
addEventListener('click', (e) => { if (e.detail > 0 && !table.hidden) e.target.closest('#table button')?.blur(); });

// ── 提示列 ──────────────────────────────────────────────────

let sureUntil = 0;
function drawHint() {
  const p = $('#hintText');
  const b = $('#hintBtn');
  const playing = view.phase === 'playing';
  $('.shout-wrap').hidden = session.solo;
  let text = '';
  let act = '';
  p.className = '';
  if (view.phase === 'lobby') text = view.players.length > 1 ? `${view.players.length} 個人在這桌` : '把房號傳給朋友';
  else if (playing && coopNow()) {
    const mine = view.turn === view.me;
    text = mine ? '輪到你猜，大家看得到你打的字' : `輪到 ${view.players.find((x) => x.id === view.turn)?.name ?? '…'}`;
    p.className = mine ? 'mine' : '';
    if (mine) act = '讓下一位'; else if (amHost()) act = '跳過這位';
  } else if (playing && !meIn()?.done) {
    text = `還有 ${ROWS - myRows().length} 次機會`;
    act = performance.now() < sureUntil ? '確定放棄？' : '放棄這局';
  }
  p.textContent = text;
  b.hidden = !act;
  b.textContent = act;
}

function hintAction() {
  if (coopNow()) return session.send({ t: 'pass' });
  if (performance.now() < sureUntil) { sureUntil = 0; session.send({ t: 'giveup' }); return; }
  sureUntil = performance.now() + 3000;
  drawHint();
  setTimeout(() => { if (view) drawHint(); }, 3050);
}

function toast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.getAnimations().forEach((a) => a.cancel());
  move(el, [{ opacity: 0, transform: 'translateY(-10px)' }, { opacity: 1, transform: 'none', offset: 0.08 }, { opacity: 1, transform: 'none', offset: 0.88 }, { opacity: 0, transform: 'translateY(-6px)' }], 1900);
}

// ── 下方：鍵盤、等別人、結算 ──────────────────────────────────

let meanings = null;
const loadMeanings = async () => (meanings ??= (await import('../data/meanings.js')).default);

function drawDock(v) {
  const keys = $('#keys');
  const box = $('#result');
  const waiting = v.phase === 'playing' && !coopNow(v) && meIn(v)?.done;
  const over = v.phase === 'result';
  keys.style.visibility = waiting || over ? 'hidden' : '';
  keys.classList.toggle('idle', coopNow(v) && v.turn !== v.me);
  box.hidden = !(waiting || over);
  if (waiting) {
    delete box.dataset.round;
    const rest = v.players.filter((p) => p.online && !p.done).map((p) => p.name);
    const win = meIn(v).done === 'win';
    box.replaceChildren(
      h('div', {}, h('h2', {}, win ? '胡了，等其他人猜完' : '這局先看別人猜'), h('p', { class: 'waiting' }, rest.length ? `還在猜：${rest.join('、')}` : '')),
      h('div', { class: 'acts' }, v.me === v.hostId && h('button', { type: 'button', class: 'btn btn-ivory', onclick: () => session.send({ t: 'endround' }) }, '結束這局')));
  } else if (over) drawResult(v, box);
}

function drawResult(v, box) {
  const key = `${v.round}/${v.notice ?? ''}/${v.settings.auto}`;
  if (box.dataset.round !== key) {
    box.dataset.round = key;
    const me = meIn(v);
    const side = coopNow(v) ? v.team : me;
    const n = side?.rows.length ?? 0;
    const win = side?.done === 'win';
    const canNext = v.settings.auto || v.me === v.hostId;
    let title = win ? HANDS[n - 1].name : v.rules.mode !== 'coop' && v.players.some((p) => p.done === 'win') ? '這局沒猜到' : '流局';
    if (v.notice === 'takeover') title = `換 ${v.players.find((p) => p.id === v.hostId)?.name} 當莊`;
    const mean = h('p', { class: 'mean' });
    const answer = v.answer ? blankRow() : [];
    box.replaceChildren(
      h('div', {},
        h('h2', {}, title, win && v.notice !== 'takeover' && h('em', {}, `+${(coopNow(v) ? v.team : me).gained} 台`)),
        answer.length > 0 && h('div', { class: 'ans', role: 'img', 'aria-label': `謎底是 ${v.answer}` }, answer),
        mean,
        h('p', { class: 'waiting', id: 'readyText' })),
      h('div', { class: 'acts' },
        canNext && v.notice !== 'takeover' && h('button', { type: 'button', class: 'btn btn-main', id: 'nextBtn', onclick: () => session.send({ t: 'ready' }) }, '下一局 ', v.settings.auto && h('b', { id: 'count' })),
        n > 0 && v.notice !== 'takeover' && h('button', { type: 'button', class: 'link', onclick: () => copy(resultText(v), '戰績複製好了，貼到聊天室吧') }, '複製戰績')));
    if (v.notice === 'takeover') mean.textContent = '原本的莊家斷線了。分數都在，馬上重新開一局。';
    if (v.answer) {
      answer.forEach((t, i) => { setTile(t, v.answer[i]); move(t, [{ transform: 'translateY(26px) rotate(8deg)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 260, delay: i * 60, fill: 'backwards', easing: 'cubic-bezier(.2,.9,.3,1.2)' }); });
      loadMeanings().then((d) => { mean.textContent = d[v.answer] ?? ''; });
      if (resultFor !== v.round) {
        resultFor = v.round;
        if (!win) sound.lose();
        say(`${title}，謎底是 ${v.answer}`);
      }
    }
  }
  const ready = v.players.filter((p) => p.online && p.ready).length;
  const total = v.players.filter((p) => p.online).length;
  $('#nextBtn')?.classList.toggle('on', Boolean(meIn(v)?.ready));
  const canNext = v.settings.auto || v.me === v.hostId;
  $('#readyText').textContent = !canNext ? '等莊家開下一局' : v.settings.auto && total > 1 && ready ? `${ready}/${total} 人準備好了` : '';
}

function resultText(v) {
  const rows = myRows(v);
  const win = rows.at(-1)?.m === 'ggggg';
  const box = prefs.contrast ? { g: '🟧', y: '🟦', x: '⬛' } : { g: '🟥', y: '🟦', x: '⬛' };
  return [`字牌 第 ${v.round} 局　${win ? HANDS[rows.length - 1].name : '流局'} ${win ? rows.length : 'X'}/${ROWS}`,
    ...rows.map((r) => [...r.m].map((c) => box[c]).join('')), ...(v.code ? [inviteUrl()] : [])].join('\n');
}

// ── 等人開局 ────────────────────────────────────────────────

const lobby = { host: null, code: '', opts: null };
function drawLobby() {
  const host = amHost();
  if (lobby.host !== host || lobby.code !== view.code) {
    Object.assign(lobby, { host, code: view.code, opts: optionList(() => view.settings, () => amHost()) });
    const digits = [...view.code].map((d) => tile(d));
    $('#lobby').replaceChildren(
      h('div', { class: 'lobby-code' },
        h('p', {}, '房號'),
        h('div', { role: 'img', 'aria-label': `房號 ${view.code}` }, digits),
        h('button', { type: 'button', class: 'chip', onclick: invite }, '複製邀請連結')),
      lobby.opts.el,
      host ? h('button', { type: 'button', class: 'btn btn-main', onclick: () => session.send({ t: 'start' }) }, '開局') : h('p', { class: 'waiting' }, '等莊家按開局。'));
    digits.forEach((t, i) => {
      setTimeout(() => sound.key(), 90 * i + 140);
      move(t, [{ transform: 'translateY(-60px) rotate(-14deg)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 240, delay: 90 * i, fill: 'backwards', easing: 'cubic-bezier(.5,0,.8,.6)' });
    });
  }
  lobby.opts.sync();
}

const OPTIONS = [
  ['mode', '玩法', [['race', '各猜各的'], ['coop', '合力猜']]],
  ['pool', '謎底', [['easy', '常用字'], ['normal', '進階字'], ['hard', '全部字']]],
  ['limit', '時間', [[0, '不限'], [120, '2 分'], [180, '3 分'], [300, '5 分']]],
  ['hard', '困難模式', [[false, '關'], [true, '開']]],
  ['auto', '下一局', [[true, '自動開始'], [false, '莊家開始']]],
];

let optSerial = 0;
function segment(label, choices, onPick) {
  const name = `opt${++optSerial}`;
  const inputs = choices.map(([value, text]) => {
    const input = h('input', { type: 'radio', name, onchange: () => { sound.key(); onPick(value); } });
    return { value, input, el: h('label', {}, input, h('span', {}, text)) };
  });
  return {
    el: h('fieldset', { class: 'opt' }, h('legend', {}, label), h('div', { class: 'seg' }, inputs.map((i) => i.el))),
    sync(value, editable = true) { for (const i of inputs) { i.input.checked = i.value === value; i.input.disabled = !editable; } },
  };
}

function optionList(get, editable, solo = false) {
  const list = OPTIONS.filter(([key]) => !(solo && key === 'mode')).map(([key, label, choices]) => ({
    key,
    seg: segment(label, choices, (value) => {
      hostSettings = cleanSettings({ [key]: value }, { ...get() });
      store.set('zp.rules', hostSettings);
      session.send({ t: 'settings', s: { [key]: value } });
    }),
  }));
  const el = h('div', { class: 'opts' }, list.map((x) => x.seg.el));
  return { el, sync() { el.classList.toggle('locked', !editable()); for (const { key, seg } of list) seg.sync(get()[key], editable()); } };
}

// ── 對話框 ──────────────────────────────────────────────────

const tablePrefs = { host: null, opts: null };
function drawPrefs() {
  if (!$('#prefs').open) return;
  const host = amHost();
  const playing = view.phase === 'playing';
  const key = `${host}/${playing}/${session.solo}`;
  if (tablePrefs.key !== key) {
    tablePrefs.key = key;
    tablePrefs.opts = optionList(() => view.settings, amHost, session.solo);
    $('#tablePrefs').replaceChildren(
      h('h3', {}, host ? '這桌的玩法（下一局生效）' : '這桌的玩法（莊家才能改）'),
      tablePrefs.opts.el,
      host && playing ? h('div', { class: 'host-acts' }, h('button', { type: 'button', class: 'chip', onclick: () => { session.send({ t: 'endround' }); $('#prefs').close(); } }, '提早結束這局')) : '');
  }
  tablePrefs.opts.sync();
}

function setupMyPrefs() {
  const items = [
    ['sound', '音效', [[false, '關'], [true, '開']]],
    ['contrast', '色弱配色', [[false, '關'], [true, '開']]],
    ['felt', '桌布', [['blue', '靛藍'], ['green', '墨綠'], ['wine', '酒紅']]],
  ].map(([key, label, choices]) => {
    const seg = segment(label, choices, (value) => { prefs[key] = value; applyPrefs(); if (key === 'sound') sound.key(); });
    seg.sync(prefs[key]);
    return seg.el;
  });
  $('#myPrefs').append(h('div', { class: 'opts' }, items));
}

function setupHelp() {
  const line = (word, marks, text) => {
    const tiles = blankRow();
    tiles.forEach((t, i) => setTile(t, word[i], marks[i] === '.' ? '' : marks[i]));
    return h('div', {}, h('span', { 'aria-hidden': 'true' }, tiles), h('p', {}, text));
  };
  $('#helpTiles').append(
    line('crane', 'g....', 'C 的位置正確。'),
    line('light', '..y..', '謎底有 G，但不在這一格。'),
    line('mouse', '...x.', '謎底沒有 S。'));
  $('#hands').append(...HANDS.map((x, i) => h('li', {}, h('b', {}, x.name), h('small', {}, `${i + 1} 次猜中，${x.tai} 台`))));
}

async function drawRiver() {
  const d = await loadMeanings();
  if (!view) return;
  const list = [...view.history].reverse();
  $('#riverList').replaceChildren(...(list.length ? list.map((x) => h('li', {}, h('b', {}, x.w), h('span', {}, d[x.w] ?? ''),
    h('small', {}, `第 ${x.n} 局　${x.by.length ? x.by.map((b) => `${b.name} ${b.tries} 次`).join('、') : '流局'}`))) : [h('li', { class: 'none' }, '還沒有出過字，猜完一局就會排在這裡。')]));
}

// ── 複製 ────────────────────────────────────────────────────

const inviteUrl = () => `${location.origin}${location.pathname}#${view.code}`;
const invite = () => copy(`來猜字，房號 ${view.code}\n${inviteUrl()}`, '邀請連結複製好了');

async function copy(text, done) {
  try { await navigator.clipboard.writeText(text); } catch {
    const area = h('textarea', { style: 'position:fixed;opacity:0' });
    area.value = text;
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    if (!ok) return toast('複製失敗，請手動複製網址');
  }
  toast(done);
}

// ── 啟動 ────────────────────────────────────────────────────

applyPrefs();
setupHome();
setupKeys();
setupHelp();
setupMyPrefs();
$('.veil-tiles').append(...[...'WORDS'].map((c) => tile(c)));
$('#veilCancel').onclick = leaveTable;
$('#roomBtn').onclick = invite;
$('#leave').onclick = () => { if (session?.solo || view?.phase === 'lobby' || confirm('離開這桌？')) leaveTable(); };
$('#hintBtn').onclick = hintAction;
$('#shoutBtn').onclick = () => toggleShouts();
$('#shouts').append(...SHOUTS.map((text, k) => h('button', { type: 'button', onclick: () => { session.send({ t: 'shout', k }); toggleShouts(false); } }, h('kbd', {}, String(k + 1)), text)));
function toggleShouts(open = $('#shouts').hidden) {
  $('#shouts').hidden = !open;
  $('#shoutBtn').setAttribute('aria-expanded', String(open));
}
addEventListener('pointerdown', (e) => { if (!e.target.closest('.shout-wrap')) toggleShouts(false); });
for (const b of document.querySelectorAll('[data-open]')) {
  b.onclick = () => {
    $(`#${b.dataset.open}`).showModal();
    if (b.dataset.open === 'river') drawRiver();
    if (b.dataset.open === 'prefs') drawPrefs();
  };
}
for (const d of document.querySelectorAll('dialog')) d.addEventListener('click', (e) => { if (e.target === d) d.close(); });

const linked = location.hash.match(/^#(\d{5})$/)?.[1];
const saved = store.get('zp.session', null, sessionStorage);
home.hidden = false;
demo();
if (saved && (saved.solo ? !linked : !linked || saved.code === linked)) {
  enter((s) => s.resume(saved), '回到剛剛那桌', saved.me);
} else if (linked) {
  $('#code').value = linked;
  drawCode(linked);
  note(profile.name ? `按「入座」加入 ${linked} 號桌。` : `寫個名字，就能加入 ${linked} 號桌。`);
  if (!profile.name) $('#name').focus();
}
addEventListener('hashchange', () => {
  const code = location.hash.match(/^#(\d{5})$/)?.[1];
  if (!code || session) return;
  $('#code').value = code;
  drawCode(code);
});
