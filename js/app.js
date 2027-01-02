// 畫面總管：把 Session 送來的牌桌狀態畫出來，並把玩家的動作送回去。
import { $, h, move, wait, store } from './dom.js';
import { Board, tile, setTile, flipRow, describe } from './tiles.js';
import { AVATARS, HANDS, FIRST_BONUS, LEN, ROWS, DEFAULT_SETTINGS, cleanSettings, cleanName, guessError, mark } from './room.js';
import { Session } from './net.js';
import { sound } from './sound.js';
import { burst } from './fx.js';
import { EMOTES, SAY_MAX, cleanSay, isNG } from './chat.js';
import { t, setLang, currentLang, detectLang } from './i18n.js';

const POOL_NAMES = { easy: 'poolEasy', normal: 'poolNormal', hard: 'poolHard' };
const INK = { 中: 'red', 發: 'green', 白: 'blue', 梅: 'red', 蘭: 'green', 竹: 'green', 菊: 'red', 春: 'blue' };
const WHY = {
  noroom: 'whyNoroom',
  unreachable: 'whyUnreachable',
  timeout: 'whyTimeout',
  network: 'whyNetwork',
  full: 'whyFull',
  version: 'whyVersion',
  kicked: 'whyKicked',
  replaced: 'whyReplaced',
  lost: 'whyLost',
  busy: 'whyBusy',
  nolib: 'whyNolib',
};

// ── 個人資料與偏好 ──────────────────────────────────────────

const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => b.toString(36)).join('').slice(0, 14);
const profile = store.get('zp.me', { name: '', avatar: AVATARS[Math.floor(Math.random() * 8)] });
const prefs = { sound: true, contrast: false, felt: 'blue', ...store.get('zp.prefs', {}) };
setLang(store.get('zp.lang') ?? detectLang(navigator.languages));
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

const face = (a) => { const el = tile(a, { zh: true }); if (INK[a]) el.dataset.ink = INK[a]; return el; };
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
  $('#create').onclick = () => { if (readName()) enter((s) => s.create(hostSettings), t('creating')); };
  $('#sit').onsubmit = (e) => { e.preventDefault(); joinTyped(); };
  $('#solo').onclick = () => enter((s) => s.playSolo(hostSettings), '');
}

let drawnCode = '';
function drawCode(code) {
  codeTiles.forEach((el, i) => {
    if ((code[i] ?? '') !== (drawnCode[i] ?? '')) {
      setTile(el, code[i] ?? '');
      if (code[i]) move(el, [{ transform: 'translateY(-10px)' }, { transform: 'none' }], 120);
    }
    el.classList.toggle('next', i === code.length);
  });
  drawnCode = code;
}

function drawAvatar() {
  $('#avatarPick').replaceChildren(face(profile.avatar));
  for (const b of $('#avatarGrid').children) b.setAttribute('aria-pressed', String(b.dataset.a === profile.avatar));
}
const saveProfile = () => store.set('zp.me', profile);
let noted = []; // 首頁訊息記代號，換語言時才能重畫
const note = (key, ...args) => { noted = [key, ...args]; $('#note').textContent = key ? t(key, ...args) : ''; };

function readName() {
  if (profile.name.trim()) return true;
  note('needName');
  $('#name').focus();
  return false;
}

function joinTyped() {
  if (!readName()) return;
  const code = $('#code').value;
  if (code.length < 5) { note('needCode'); $('#code').focus(); return; }
  enter((s) => s.join(code), t('joining', code));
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
    if (w === answer) row.forEach((el, k) => move(el, [{ transform: 'none' }, { transform: 'translateY(-24%)' }, { transform: 'none' }], { duration: 420, delay: k * 60 }));
    await sleepReal(2100);
    if (run !== demoRun) return;
    row.forEach((el) => setTile(el, ''));
    await sleepReal(260);
  }
}
const sleepReal = (ms) => new Promise((r) => setTimeout(r, ms));

function goHome(message = '') {
  session = null;
  view = null;
  store.set('zp.session', null, sessionStorage);
  history.replaceState(null, '', location.pathname + location.search);
  document.title = t('title');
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
let sent = null; // 已送出、還在等莊家回覆的那個字：{ round, row, w, at }
let resync = false; // 剛重新連上，要把自己打到一半的進度再告訴莊家一次
let dealing = false; // 洗牌中，不收輸入
let ghostWord = '';
let endsAt = 0;
let nextAt = 0;
let matchEnds = 0; // 這一場的總時間到什麼時候
let finalFor = 0; // 已經跳過排名的那一場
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
  const me = who ?? { id: myId(), name: cleanName(profile.name || t('me')), avatar: profile.avatar };
  const s = new Session(me, {
    view: (v) => { if (session === s) onView(v); },
    event: (e) => { if (session === s) onEvent(e); },
    status: (st) => { if (session !== s) return; if (st === 'recovering') resync = true; veil(st === 'recovering' ? t('recovering') : null); },
    closed: (why) => { if (session === s) goHome(WHY[why] ?? 'whyLeft'); },
    save: (data) => { if (session === s) store.set('zp.session', { ...data, me }, sessionStorage); },
  });
  session = s;
  drafts.clear();
  seenRound = resultFor = finalFor = 0;
  typed = ''; sent = null; dealing = false; resync = false;
  queue = Promise.resolve();
  try { await start(s); } catch (e) {
    if (session !== s) return;
    s.left = true;
    goHome(WHY[e.why] ?? 'whyFailed');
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
  matchEnds = v.match?.span ? now + v.match.left : 0;
  if (!v.match?.over && $('#final').open) $('#final').close();
  limitMs = v.rules.limit * 1000;

  if (home.hidden === false) { home.hidden = true; demoRun++; table.hidden = false; veil(null); board.clear(); }
  if (v.code) history.replaceState(null, '', `#${v.code}`);
  table.classList.toggle('in-lobby', v.phase === 'lobby');
  table.classList.toggle('solo', session.solo);
  table.classList.toggle('coop', coopNow(v));
  $('#lobby').hidden = v.phase !== 'lobby';
  drawBar();

  // 換莊家後會用同樣的局數重打一次，所以不能只看局數有沒有變
  if (v.phase !== 'playing' || (prev && myRows(v).length < myRows(prev).length)) seenRound = 0;
  if (v.phase === 'playing' && v.round !== seenRound) {
    const fresh = Boolean(prev) || myRows(v).length === 0;
    seenRound = v.round;
    typed = ''; ghostWord = ''; sent = null;
    drafts.clear();
    dealing = fresh;
    enqueue(() => openRound(v, fresh));
  } else if (!prev && v.phase === 'result') {
    enqueue(() => { board.clear(); myRows(v).forEach((r, i) => board.put(i, r.w, r.m, byOf(v, r))); drawKeys(v); });
  }
  if (sent && myRows(v).length > sent.row) { sent = null; typed = ''; }
  if (coopNow(v) && prev && prev.turn !== v.turn) { ghostWord = ''; typed = v.turn === v.me ? typed : ''; }

  if (v.phase === 'lobby') drawLobby();
  // 重新整理後打到一半的字沒了，別人畫面上的格數也要歸零
  if ((!prev || resync) && canType() && !session.solo) sendDraft();
  resync = false;
  enqueue(() => syncRows(v));
  enqueue(() => drawSeats(v));
  enqueue(() => drawDock(v));
  drawHint();
  drawPrefs();
  if ($('#river').open) drawRiver();
  if ($('#final').open) drawFinal();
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
  if (v === view) say(t('roundStart', roundNo(v)));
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
  const label = h('p', {}, t('hands')[row], h('em', {}, t('gain', gain)));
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
      sent = null;
      refuse(e);
      drawHint();
      break;
    case 'typing':
      if (e.id === view?.me || !coopNow() || view.turn !== e.id) return;
      ghostWord = e.w;
      if (!dealing) board.type(myRows().length, e.w, true);
      break;
    case 'draft':
      if (e.id === view?.me) break; // 自己的格數打字當下就畫了，不用等莊家傳回來
      drafts.set(e.id, e);
      seats.get(e.id)?.showDraft();
      break;
    case 'shout': shoutAt(e.id, t('shouts')[e.k]); break;
    case 'say': if (e.id === view?.me) unsaid = ''; shoutAt(e.id, e.text); break;
    case 'emote': if (EMOTES[e.k]) shoutAt(e.id, t('emotes')[e.k], emoteImg(e.k)); break;
    case 'nosay': sayRefused(e.why); break;
    case 'joined': if (e.id !== view?.me && view) { toast(t('satDown', e.name)); sound.shout(); } break;
    case 'left': toast(t('hasLeft', e.name)); break;
    default:
  }
}

// ── 上方資訊列 ──────────────────────────────────────────────

const clockText = (ms) => { const s = Math.ceil(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

/** 這一場的第幾局。 */
const roundNo = (v = view) => v.round - (v.match?.from ?? 0);
const roundText = (v = view) => (v.match?.rounds ? t('matchRound', Math.min(roundNo(v), v.match.rounds), v.match.rounds) : t('round', roundNo(v)));

function drawBar() {
  $('#roomBtn').hidden = session.solo;
  $('#roomCode').textContent = view.code;
  const { rules, phase, streak } = view;
  const left = endsAt ? Math.max(0, endsAt - performance.now()) : 0;
  const parts = phase === 'lobby' ? [t('waitingSeats')] : [roundText(), t(session.solo ? 'practice' : rules.mode), t(POOL_NAMES[rules.pool])];
  if (matchEnds && phase !== 'lobby' && !view.match.over) {
    const min = Math.ceil((matchEnds - performance.now()) / 60_000);
    parts.splice(1, 0, min > 0 ? t('matchLeft', min) : t('lastRound'));
  }
  if (rules.hard && phase !== 'lobby') parts.push(t('hardTag'));
  if (coopNow() && streak > 1) parts.push(t('teamStreak', streak));
  if (session.solo && meIn().tai) parts.push(t('total', meIn().tai));
  const info = parts.join(t('gap'));
  $('#info').replaceChildren(info, ...(left ? [t('gap'), h('b', {}, clockText(left))] : []));
  const clock = $('#clock');
  clock.hidden = !endsAt;
  if (endsAt && limitMs) {
    clock.firstElementChild.style.transform = `scaleX(${left / limitMs})`;
    clock.classList.toggle('low', left < 20_000);
  }
}

setInterval(() => {
  if (!view || !session) return;
  if (endsAt || matchEnds) drawBar();
  // 送出的字可能剛好遇到斷線而沒送到。等不到回覆就再送一次，莊家會略過重複的
  if (sent && view.phase === 'playing') {
    if (performance.now() - sent.at > RESEND_AFTER) sendGuess();
    drawHint();
  }
  const count = $('#count');
  if (count) count.textContent = nextAt ? String(Math.max(0, Math.ceil((nextAt - performance.now()) / 1000))) : '';
}, 250);

function flagTitle() {
  const mine = view && document.hidden && view.phase === 'playing' && (coopNow() ? view.turn === view.me : !meIn()?.done);
  document.title = mine ? t('yourTurnTitle') : `${t('name')}${view?.code ? ` ${view.code}` : ''}`;
}
document.addEventListener('visibilitychange', flagTitle);

// ── 座位 ────────────────────────────────────────────────────

const seats = new Map();
const drafts = new Map(); // 每個人正在打的那一排：{ round, row, n }

class Seat {
  constructor(id) {
    this.id = id;
    this.tai = null;
    this.avatar = '';
    this.pic = h('div', { class: 'pic' });
    this.dealer = h('span', { class: 'dealer', title: t('dealerHint') }, t('dealer'));
    this.name = h('span', { class: 'nm' });
    this.score = h('b', {}, '0');
    this.state = h('span', { class: 'st' });
    this.cells = Array.from({ length: LEN * ROWS }, () => h('i'));
    this.mini = h('div', { class: 'mini', 'aria-hidden': 'true' }, this.cells);
    this.kick = h('button', { type: 'button', class: 'kick', onclick: () => { if (confirm(t('kickSure', this.name.title))) session.kick(id); } }, t('kick'));
    this.el = h('div', { class: 'seat' }, this.pic, h('div', { class: 'who-name' }, this.name, h('span', { class: 'sub' }, this.score, t('points'), this.state)), this.mini, this.kick);
  }

  update(p, v) {
    this.last = { p, v };
    if (this.avatar !== p.avatar) { this.pic.replaceChildren(face(p.avatar), this.dealer); this.avatar = p.avatar; }
    this.dealer.hidden = p.id !== v.hostId;
    this.name.replaceChildren(p.name, p.id === v.me ? h('span', { class: 'you' }, t('you')) : '');
    this.el.classList.toggle('me', p.id === v.me);
    this.name.title = p.name;
    this.kick.hidden = v.me !== v.hostId || p.id === v.me;
    this.el.classList.toggle('off', !p.online);
    this.el.classList.toggle('turn', v.phase === 'playing' && v.turn === p.id);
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
      c.classList.remove('typed');
      if (m) { c.dataset.m = m; move(c, [{ transform: 'scale(.2)' }, { transform: 'scale(1.18)', offset: 0.7 }, { transform: 'none' }], { duration: 260, delay: delay++ * 45, fill: 'backwards' }); } else delete c.dataset.m;
    });
    this.showDraft();
  }

  /** 正在打的那一排：打了幾格就亮幾格。直接亮、直接暗，不做動畫，才不會一直閃。 */
  showDraft() {
    if (!this.last) return;
    const { p, v } = this.last;
    const d = drafts.get(p.id);
    const active = v.phase === 'playing' && !coopNow(v) && !p.done && p.online;
    // 自己的翻牌動畫還沒播完時，別人可能已經打到下一排了，所以用比較新的那一排
    const fresh = active && d?.round === v.round && d.row >= p.rows.length;
    const row = fresh ? d.row : p.rows.length;
    const n = fresh ? d.n : 0;
    this.cells.forEach((c, i) => {
      const at = i - row * LEN;
      c.classList.toggle('typed', active && at >= 0 && at < n);
      c.classList.toggle('cur', active && at >= 0 && at < LEN);
    });
    const state = n ? t('drafting', n) : seatState(p, v);
    this.state.textContent = state && t('gap') + state;
  }

  #gain(n) {
    const tag = h('span', { class: 'gain' }, t('gain', n));
    this.el.append(tag);
    move(tag, [{ transform: 'translateY(16px) scale(.6)', opacity: 0 }, { transform: 'none', opacity: 1, offset: 0.2 }, { transform: 'translateY(-4px)', opacity: 1, offset: 0.75 }, { transform: 'translateY(-20px)', opacity: 0 }], { duration: 2000, easing: 'ease-out', keep: true }).then(() => tag.remove());
    move(this.pic, [{ transform: 'none' }, { transform: 'translateY(-10px) rotate(-6deg)' }, { transform: 'none' }], 420);
  }

  shout(text, img) {
    this.bubble?.remove();
    const b = this.bubble = h('span', { class: `bubble${img ? ' emote' : ''}` }, img ?? text);
    this.el.append(b);
    // 靠近畫面邊緣的座位，泡泡往內推，才不會被切掉
    const r = b.getBoundingClientRect();
    b.style.marginLeft = `${Math.max(0, 8 - r.left) - Math.max(0, r.right - innerWidth + 8)}px`;
    move(b, [{ transform: 'scale(.3) rotate(-8deg)', opacity: 0 }, { transform: 'scale(1.12)', opacity: 1, offset: 0.09 }, { transform: 'none', offset: 0.14 }, { transform: 'none', opacity: 1, offset: 0.88 }, { transform: 'translateY(-8px)', opacity: 0 }], { duration: 2400 + (img ? 600 : [...text].length * 90), keep: true }).then(() => b.remove());
  }
}

function seatState(p, v) {
  if (!p.online) return t('offline');
  if (v.phase === 'lobby') return '';
  if (v.phase === 'result') return p.ready ? t('ready') : p.streak > 1 ? t('streak', p.streak) : '';
  if (v.rules.mode === 'coop') return v.turn === p.id ? t('playing') : '';
  if (p.done === 'win') return t('solved', p.rows.length, t('hands')[p.rows.length - 1]);
  if (p.done) return t('missed');
  return p.rows.length ? t('tries', p.rows.length) : t('thinking');
}

const emptySeat = () => h('div', { class: 'seat empty' }, h('div', { class: 'pic' }, tile()), h('span', {}, t('empty')));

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

function shoutAt(id, text, img) {
  if (!text) return;
  sound.shout();
  seats.get(id)?.shout(text, img);
  const who = view?.players.find((p) => p.id === id);
  if (who) say(t('said', who.name, text));
}

const emoteImg = (k) => h('img', { src: `img/emotes/${EMOTES[k]}.svg`, alt: t('emotes')[k], draggable: false });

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
    i === 2 && make('Enter', t('enter'), 'wide'), [...line].map((k) => make(k)), i === 2 && make('Backspace', t('backspace'), 'wide'))));
}

function drawKeys(v, upto = Infinity) {
  const best = {};
  const rank = { x: 1, y: 2, g: 3 };
  for (const r of myRows(v).slice(0, upto)) [...r.w].forEach((c, i) => { if ((rank[best[c]] ?? 0) < rank[r.m[i]]) best[c] = r.m[i]; });
  for (const [k, el] of Object.entries(keyEls)) {
    if (k.length > 1) continue;
    if (best[k]) el.dataset.m = best[k]; else delete el.dataset.m;
    el.setAttribute('aria-label', best[k] ? t('keyMark', k.toUpperCase(), t('marks')[best[k]]) : k.toUpperCase());
  }
}

function press(k) {
  if (!view || view.phase !== 'playing') return;
  if (!canType()) {
    if (coopNow() && view.turn !== view.me && !dealing && k.length === 1) toast(t('notTurn'));
    return;
  }
  const row = myRows().length;
  if (k === 'Enter') return submit();
  if (k === 'Backspace') { if (!typed) return; typed = typed.slice(0, -1); sound.back(); } else { if (typed.length >= LEN) return; typed += k; sound.key(); }
  board.type(row, typed);
  sendDraft();
}

/** 告訴大家自己打到哪裡。 */
function sendDraft() {
  if (coopNow()) return session.send({ t: 'typing', w: typed });
  drafts.set(view.me, { round: view.round, row: myRows().length, n: typed.length });
  seats.get(view.me)?.showDraft();
  session.send({ t: 'draft', n: typed.length });
}

function submit() {
  const rows = myRows();
  const error = guessError(typed, rows, view.rules.hard);
  if (error) return refuse(error);
  sent = { round: view.round, row: rows.length, w: typed, since: performance.now(), at: 0 };
  sendGuess();
}

const RESEND_AFTER = 2500;
function sendGuess() {
  const { round, row, w } = sent;
  sent.at = performance.now();
  session.send({ t: 'guess', w, round, row });
}

function refuse({ why, at, ch }) {
  const text = {
    short: typed.length ? t('short', LEN - typed.length) : t('typeFirst'),
    notword: t('notword', typed.toUpperCase()),
    dup: t('dup'),
    pos: t('hardPos', at, ch?.toUpperCase()),
    has: t('hardHas', ch?.toUpperCase()),
    turn: t('notTurn'),
    over: t('over'),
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
  else if (/^(Enter|NumpadEnter|Backspace)$/.test(e.code)) k = e.code.replace('Numpad', '');
  if (/^[a-z]$/i.test(k)) {
    k = k.toLowerCase();
    // 關掉對話框後焦點會回到按鈕上；開始打字就放掉，不然 Enter 會按到那顆按鈕而不是送出
    if (document.activeElement?.tagName === 'BUTTON') document.activeElement.blur();
  }
  else if (/^[1-6]$/.test(k) && !session.solo) return void session.send({ t: 'shout', k: k - 1 });
  else if (k === '/' && !session.solo) { e.preventDefault(); return toggleShouts(true); }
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
  if (view.phase === 'lobby') text = view.players.length > 1 ? t('peopleHere', view.players.length) : t('shareCode');
  else if (playing && coopNow()) {
    const mine = view.turn === view.me;
    text = mine ? t('yourTurn') : t('turnOf', view.players.find((x) => x.id === view.turn)?.name ?? '…');
    p.className = mine ? 'mine' : '';
    if (mine) act = t('passNext'); else if (amHost()) act = t('skip');
  } else if (playing && !meIn()?.done) {
    text = t('chances', ROWS - myRows().length);
    act = performance.now() < sureUntil ? t('giveUpSure') : t('giveUp');
  }
  if (playing && sent && performance.now() - sent.since > 1000) text = t('sending');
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

let toastTimer = 0;
/** 顯示與否只看 class 和計時器，不靠動畫，掉幀或關掉動畫時也一定看得到。 */
function toast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), 2000);
  move(el, [{ transform: 'translateY(-10px)' }, { transform: 'none' }], 150);
}

// ── 下方：鍵盤、等別人、結算 ──────────────────────────────────

let meanings = null;
/** 中文介面顯示中文意思，英文介面給字典連結（字庫只有中文釋義）。 */
async function meaning(word) {
  if (currentLang() !== 'zh') return h('a', { href: `https://en.wiktionary.org/wiki/${word}`, target: '_blank', rel: 'noopener noreferrer' }, t('lookUp'));
  meanings ??= (await import('../data/meanings.js')).default;
  return meanings[word] ?? '';
}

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
      h('div', {}, h('h2', {}, t(win ? 'wonWaiting' : 'outWaiting')), h('p', { class: 'waiting' }, rest.length ? t('stillGuessing', t('list', rest)) : '')),
      h('div', { class: 'acts' }, v.me === v.hostId && h('button', { type: 'button', class: 'btn btn-ivory', onclick: () => session.send({ t: 'endround' }) }, t('endRound'))));
  } else if (over) drawResult(v, box);
}

function drawResult(v, box) {
  const done = Boolean(v.match?.over);
  const host = v.me === v.hostId;
  const key = `${v.round}/${v.notice ?? ''}/${v.settings.auto}/${done}/${host}`;
  if (box.dataset.round !== key) {
    box.dataset.round = key;
    const me = meIn(v);
    const side = coopNow(v) ? v.team : me;
    const n = side?.rows.length ?? 0;
    const win = side?.done === 'win';
    const canNext = done ? host : v.settings.auto || host;
    let title = win ? t('hands')[n - 1] : t(v.rules.mode !== 'coop' && v.players.some((p) => p.done === 'win') ? 'youMissed' : 'noWin');
    if (v.notice === 'takeover') title = t('newHost', v.players.find((p) => p.id === v.hostId)?.name);
    const mean = h('p', { class: 'mean' });
    const answer = v.answer ? blankRow() : [];
    box.replaceChildren(
      h('div', {},
        h('h2', {}, title, win && v.notice !== 'takeover' && h('em', {}, t('gain', (coopNow(v) ? v.team : me).gained))),
        answer.length > 0 && h('div', { class: 'ans', role: 'img', 'aria-label': t('answerIs', v.answer) }, answer),
        mean,
        h('p', { class: 'waiting', id: 'readyText' })),
      h('div', { class: 'acts' },
        canNext && (done || v.notice !== 'takeover') && h('button', { type: 'button', class: 'btn btn-main', id: 'nextBtn', onclick: () => session.send({ t: 'ready' }) }, done ? t('newMatch') : `${t('next')} `, !done && v.settings.auto && h('b', { id: 'count' })),
        done && h('button', { type: 'button', class: 'link', onclick: () => showFinal() }, t('standings')),
        n > 0 && v.notice !== 'takeover' && h('button', { type: 'button', class: 'link', onclick: () => copy(resultText(v), t('resultCopied')) }, t('copyResult'))));
    if (v.notice === 'takeover' && !done) mean.textContent = t('newHostNote');
    if (done && finalFor !== v.round) {
      finalFor = v.round;
      // 先讓大家看一下最後一個謎底，再跳排名
      setTimeout(() => { if (view?.match?.over && view.round === v.round && !document.querySelector('dialog[open]')) { showFinal(); sound.win(); } }, 2200);
    }
    if (v.answer) {
      answer.forEach((el, i) => { setTile(el, v.answer[i]); move(el, [{ transform: 'translateY(26px) rotate(8deg)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 260, delay: i * 60, fill: 'backwards', easing: 'cubic-bezier(.2,.9,.3,1.2)' }); });
      meaning(v.answer).then((m) => mean.replaceChildren(m));
      if (resultFor !== v.round) {
        resultFor = v.round;
        if (!win) sound.lose();
        say(t('list', [title, t('answerIs', v.answer)]));
      }
    }
  }
  const ready = v.players.filter((p) => p.online && p.ready).length;
  const total = v.players.filter((p) => p.online).length;
  $('#nextBtn')?.classList.toggle('on', Boolean(meIn(v)?.ready));
  const canNext = v.settings.auto || host;
  $('#readyText').textContent = done ? (host ? '' : t('waitHostMatch')) : !canNext ? t('waitHostNext') : v.settings.auto && total > 1 && ready ? t('readyCount', ready, total) : '';
}

/** 打完一場的排名。台數一樣就並列。 */
function showFinal() {
  drawFinal();
  if (!$('#final').open) $('#final').showModal();
}

function drawFinal() {
  const v = view;
  const total = roundNo(v);
  const host = amHost();
  const coop = v.rules.mode === 'coop';
  const list = [...v.players].sort((a, b) => b.tai - a.tai || b.wins - a.wins);
  const rank = (p) => 1 + list.filter((x) => x.tai > p.tai).length;
  $('#finalBody').replaceChildren(
    coop ? h('p', { class: 'final-team' }, t('finalTeam', v.match.wins, total)) : '',
    h('ol', { class: 'final' }, list.map((p) => h('li', { class: [p.id === v.me && 'me', !coop && p.tai > 0 && rank(p) === 1 && 'top'].filter(Boolean).join(' ') },
      coop || session.solo ? '' : h('b', { class: 'rank' }, String(rank(p))),
      face(p.avatar),
      h('span', { class: 'final-name' }, p.name, coop ? '' : h('small', {}, t('finalRow', p.wins, total))),
      h('b', {}, t('finalScore', p.tai))))),
    h('p', { class: 'fine' }, host ? t('finalNote') : t('waitHostMatch')),
    host ? h('button', { type: 'button', class: 'btn btn-main', onclick: () => session.send({ t: 'ready' }) }, t('newMatch')) : '');
}

function resultText(v) {
  const rows = myRows(v);
  const win = rows.at(-1)?.m === 'ggggg';
  const box = prefs.contrast ? { g: '🟧', y: '🟦', x: '⬛' } : { g: '🟥', y: '🟦', x: '⬛' };
  return [t('resultText', roundNo(v), win ? t('hands')[rows.length - 1] : t('noWin'), `${win ? rows.length : 'X'}/${ROWS}`),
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
        h('p', {}, t('room')),
        h('div', { role: 'img', 'aria-label': t('roomIs', view.code) }, digits),
        h('button', { type: 'button', class: 'chip', onclick: invite }, t('copyInvite'))),
      lobby.opts.el,
      host ? h('button', { type: 'button', class: 'btn btn-main', onclick: () => session.send({ t: 'start' }) }, t('start')) : h('p', { class: 'waiting' }, t('waitHostStart')));
    digits.forEach((el, i) => {
      setTimeout(() => sound.key(), 90 * i + 140);
      move(el, [{ transform: 'translateY(-60px) rotate(-14deg)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 240, delay: 90 * i, fill: 'backwards', easing: 'cubic-bezier(.5,0,.8,.6)' });
    });
  }
  lobby.opts.sync();
}

const OPTIONS = [
  ['mode', 'optMode', [['race', 'race'], ['coop', 'coop']]],
  ['pool', 'optPool', [['easy', 'easy'], ['normal', 'normal'], ['hard', 'hard']]],
  ['limit', 'optLimit', [[0, 'noLimit'], [120, 'minutes', 2], [180, 'minutes', 3], [300, 'minutes', 5]]],
  ['rounds', 'optRounds', [[0, 'noLimit'], [4, 'count', 4], [8, 'count', 8], [16, 'count', 16]]],
  ['span', 'optSpan', [[0, 'noLimit'], [900, 'minutes', 15], [1800, 'minutes', 30], [3600, 'minutes', 60]]],
  ['hard', 'optHard', [[false, 'off'], [true, 'on']]],
  ['auto', 'optAuto', [[true, 'autoOn'], [false, 'autoOff']]],
];

let optSerial = 0;
/** label 與選項都是 i18n 的鍵；選項是 [值, 鍵, ...參數]。 */
function segment(label, choices, onPick) {
  const name = `opt${++optSerial}`;
  const inputs = choices.map(([value, key, ...args]) => {
    const input = h('input', { type: 'radio', name, onchange: () => { sound.key(); onPick(value); } });
    return { value, input, el: h('label', {}, input, h('span', {}, t(key, ...args))) };
  });
  return {
    el: h('fieldset', { class: 'opt' }, h('legend', {}, t(label)), h('div', { class: 'seg' }, inputs.map((i) => i.el))),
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
      h('h3', {}, t(host ? 'tableRulesHost' : 'tableRulesGuest')),
      tablePrefs.opts.el,
      h('p', { class: 'fine match-note' }, t('matchNote')),
      host && playing ? h('div', { class: 'host-acts' }, h('button', { type: 'button', class: 'chip', onclick: () => { session.send({ t: 'endround' }); $('#prefs').close(); } }, t('endEarly'))) : '');
  }
  tablePrefs.opts.sync();
}

function setupMyPrefs() {
  const langs = segment('optLang', [['zh', 'langZh'], ['en', 'langEn']], changeLang);
  langs.sync(currentLang());
  const items = [
    ['sound', 'optSound', [[false, 'off'], [true, 'on']]],
    ['contrast', 'optContrast', [[false, 'off'], [true, 'on']]],
    ['felt', 'optFelt', [['blue', 'blue'], ['green', 'green'], ['wine', 'wine']]],
  ].map(([key, label, choices]) => {
    const seg = segment(label, choices, (value) => { prefs[key] = value; applyPrefs(); if (key === 'sound') sound.key(); });
    seg.sync(prefs[key]);
    return seg.el;
  });
  $('#myPrefs').replaceChildren(h('div', { class: 'opts' }, langs.el, items));
}

function setupHelp() {
  const line = (word, marks, text) => {
    const tiles = blankRow();
    tiles.forEach((el, i) => setTile(el, word[i], marks[i] === '.' ? '' : marks[i]));
    return h('div', {}, h('span', { 'aria-hidden': 'true' }, tiles), h('p', {}, text));
  };
  $('#helpTiles').replaceChildren(
    line('crane', 'g....', t('helpGood')),
    line('light', '..y..', t('helpNear')),
    line('mouse', '...x.', t('helpNone')));
  $('#hands').replaceChildren(...HANDS.map((x, i) => h('li', {}, h('b', {}, t('hands')[i]), h('small', {}, t('handRow', i + 1, x.tai)))));
}

async function drawRiver() {
  const list = [...view.history].reverse();
  const means = await Promise.all(list.map((x) => meaning(x.w)));
  if (!view) return;
  $('#riverList').replaceChildren(...(list.length ? list.map((x, i) => h('li', {}, h('b', {}, x.w), h('span', {}, means[i]),
    h('small', {}, t('round', x.n) + t('gap') + (x.by.length ? t('list', x.by.map((b) => t('riverBy', b.name || t('wholeTable'), b.tries))) : t('noWin'))))) : [h('li', { class: 'none' }, t('riverNone'))]));
}

// ── 複製 ────────────────────────────────────────────────────

const inviteUrl = () => `${location.origin}${location.pathname}#${view.code}`;
const invite = () => copy(`${t('invite', view.code)}\n${inviteUrl()}`, t('inviteCopied'));

async function copy(text, done) {
  try { await navigator.clipboard.writeText(text); } catch {
    const area = h('textarea', { style: 'position:fixed;opacity:0' });
    area.value = text;
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    if (!ok) return toast(t('copyFailed'));
  }
  toast(done);
}

// ── 語言 ────────────────────────────────────────────────────

/** 把 index.html 裡標了 data-t 的地方換成目前的語言。data-t="鍵"，或 data-t-屬性="鍵"。 */
function drawText() {
  document.documentElement.lang = t('htmlLang');
  for (const el of document.querySelectorAll('[data-t]')) {
    el.replaceChildren(...t(el.dataset.t).split('\n').flatMap((line, i) => (i ? [h('br'), line] : [line])));
  }
  for (const attr of ['aria-label', 'title', 'placeholder']) {
    for (const el of document.querySelectorAll(`[data-t-${attr}]`)) el.setAttribute(attr, t(el.getAttribute(`data-t-${attr}`)));
  }
  $('#lang').lang = t('htmlLang') === 'en' ? 'zh-Hant-TW' : 'en';
}

let unsaid = ''; // 剛送出的那句話
function setupShouts() {
  const send = (msg) => { session.send(msg); toggleShouts(false); };
  const input = h('input', { type: 'text', id: 'sayText', maxLength: SAY_MAX * 2, autocomplete: 'off', enterKeyHint: 'send', 'aria-label': t('sayLabel'), placeholder: t('sayPlaceholder') });
  const form = h('form', { class: 'say' }, input, h('button', { type: 'submit', onmousedown: (e) => e.preventDefault() }, t('saySend')));
  // 上面的 mousedown：按送出時輸入欄不失焦，面板才不會在手指放開前跑位
  form.onsubmit = (e) => {
    e.preventDefault();
    const text = cleanSay(input.value);
    if (!text) return input.focus();
    if (isNG(text)) { sayRefused('ng'); return input.select(); }
    unsaid = text;
    input.value = '';
    if (!session.send({ t: 'say', text })) { input.value = text; toast(t('sayOffline')); return; }
    toggleShouts(false);
  };
  $('#shouts').replaceChildren(
    form,
    h('div', { class: 'quick' }, t('shouts').map((text, k) => h('button', { type: 'button', onclick: () => send({ t: 'shout', k }) }, h('kbd', {}, String(k + 1)), text))),
    h('div', { class: 'emotes', role: 'group', 'aria-label': t('emoteLabel') }, EMOTES.map((_, k) => h('button', { type: 'button', title: t('emotes')[k], onclick: () => send({ t: 'emote', k }) }, emoteImg(k)))),
  );
}

function sayRefused(why) {
  const text = { ng: t('sayNg'), slow: t('saySlow'), spoiler: t('saySpoiler') }[why];
  if (!text) return;
  toast(text);
  sound.bad();
  if (unsaid && !$('#sayText').value) $('#sayText').value = unsaid; // 被退回來的話留著，不用重打
  unsaid = '';
}

/** 換語言：不用重新整理，連線與牌局都不受影響。 */
function changeLang(next) {
  setLang(next);
  store.set('zp.lang', next);
  drawText();
  setupHelp();
  setupMyPrefs();
  setupShouts();
  for (const k of ['Enter', 'Backspace']) { const label = t(k.toLowerCase()); keyEls[k].textContent = label; keyEls[k].setAttribute('aria-label', label); }
  if ($('#prefs').open) $('#myPrefs input:checked').focus();
  note(...noted);
  if (!view) { document.title = t('title'); return; }

  // 有記住上次畫了什麼的地方要清掉，才會整塊重畫
  seats.clear();
  $('#seatsL').replaceChildren();
  $('#seatsR').replaceChildren();
  lobby.code = '';
  tablePrefs.key = '';
  delete $('#result').dataset.round;
  flagTitle();
  drawBar();
  drawHint();
  drawPrefs();
  if (view.phase === 'lobby') drawLobby();
  if ($('#river').open) drawRiver();
  if ($('#final').open) drawFinal();
  enqueue(() => { drawSeats(view); drawDock(view); if (view.phase !== 'lobby') drawKeys(view); });
}

// ── 啟動 ────────────────────────────────────────────────────

applyPrefs();
drawText();
setupHome();
setupKeys();
setupHelp();
setupMyPrefs();
$('.veil-tiles').append(...[...'WORDS'].map((c) => tile(c)));
$('#veilCancel').onclick = leaveTable;
$('#roomBtn').onclick = invite;
$('#leave').onclick = () => { if (session?.solo || view?.phase === 'lobby' || confirm(t('leaveSure'))) leaveTable(); };
$('#hintBtn').onclick = hintAction;
$('#shoutBtn').onclick = () => toggleShouts();
setupShouts();
$('#lang').onclick = () => changeLang(currentLang() === 'zh' ? 'en' : 'zh');
function toggleShouts(open = $('#shouts').hidden) {
  $('#shouts').hidden = !open;
  $('#shoutBtn').setAttribute('aria-expanded', String(open));
  const input = $('#sayText');
  // 手機不自動跳鍵盤，不然會擋住下面的預設句和表情
  if (open) { if (matchMedia('(pointer: fine)').matches) input.focus(); } else input.blur();
}
$('#shouts').addEventListener('keydown', (e) => { if (e.key === 'Escape') toggleShouts(false); });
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
  enter((s) => s.resume(saved), t('resuming'), saved.me);
} else if (linked) {
  $('#code').value = linked;
  drawCode(linked);
  note(profile.name ? 'linked' : 'linkedNoName', linked);
  if (!profile.name) $('#name').focus();
}
addEventListener('hashchange', () => {
  const code = location.hash.match(/^#(\d{5})$/)?.[1];
  if (!code || session) return;
  $('#code').value = code;
  drawCode(code);
});
