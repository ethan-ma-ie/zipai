// 一張牌桌的全部規則。只由莊家（房主）的瀏覽器執行，不碰網路也不碰畫面，所以可以直接在 Node 裡測試。
import { POOLS, isWord } from '../data/words.js';
import { EMOTES, cleanSay, isNG, spoils } from './chat.js';

export const LEN = 5;
export const ROWS = 6;
export const MAX_PLAYERS = 8;
export const NEXT_DELAY = 15_000;
export const FIRST_BONUS = 2;
const GONE_AFTER = 120_000; // 斷線超過這麼久，下一局開始時才收掉座位
const BLINK = 6000; // 重新整理或網路閃斷的緩衝，這段時間內當作人還在
const HISTORY_MAX = 80;
const SAY_GAP = 700; // 兩次喊話至少隔這麼久

export const AVATARS = ['東', '南', '西', '北', '中', '發', '白', '梅', '蘭', '竹', '菊', '春'];

/** 第 n 次猜中 = HANDS[n - 1]。台數照台灣麻將的牌型。 */
export const HANDS = [
  { tai: 24 }, // 天胡
  { tai: 16 }, // 地胡
  { tai: 8 }, // 清一色
  { tai: 4 }, // 碰碰胡
  { tai: 2 }, // 平胡
  { tai: 1 }, // 海底撈月
];

export const DEFAULT_SETTINGS = { mode: 'race', pool: 'easy', limit: 0, hard: false, auto: true, rounds: 0, span: 0 };
export const LIMITS = [0, 120, 180, 300];
// 一場打多長：局數（4 局一圈、16 局一將）和總時間（秒），先到的先結束；都是 0 就一直打下去
export const ROUNDS = [0, 4, 8, 16];
export const SPANS = [0, 900, 1800, 3600];
const newMatch = (from = 0) => ({ from, rounds: 0, span: 0, endsAt: 0, wins: 0, over: false });

export function cleanSettings(raw, base = DEFAULT_SETTINGS) {
  const s = { ...base, ...(raw && typeof raw === 'object' ? raw : {}) };
  return {
    mode: s.mode === 'coop' ? 'coop' : 'race',
    pool: ['easy', 'normal', 'hard'].includes(s.pool) ? s.pool : 'easy',
    limit: LIMITS.includes(s.limit) ? s.limit : 0,
    hard: Boolean(s.hard),
    auto: Boolean(s.auto),
    rounds: ROUNDS.includes(s.rounds) ? s.rounds : 0,
    span: SPANS.includes(s.span) ? s.span : 0,
  };
}

export const cleanName = (raw) => String(raw ?? '').replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, 12) || '無名氏';

/** 比對一次猜測。回傳五個字元：g 位置正確、y 有這個字母但位置不對、x 沒有。重複字母照原版規則計算。 */
export function mark(guess, answer) {
  const out = Array(LEN).fill('x');
  const left = {};
  for (let i = 0; i < LEN; i++) {
    if (guess[i] === answer[i]) out[i] = 'g';
    else left[answer[i]] = (left[answer[i]] ?? 0) + 1;
  }
  for (let i = 0; i < LEN; i++) {
    if (out[i] === 'x' && left[guess[i]] > 0) { out[i] = 'y'; left[guess[i]]--; }
  }
  return out.join('');
}

/** 困難模式：已知的線索一定要用上。沒問題回傳 null。 */
export function hardModeError(guess, rows) {
  for (const { w, m } of rows) {
    for (let i = 0; i < LEN; i++) if (m[i] === 'g' && guess[i] !== w[i]) return { why: 'pos', at: i + 1, ch: w[i] };
  }
  for (const { w, m } of rows) {
    const need = {};
    for (let i = 0; i < LEN; i++) if (m[i] !== 'x') need[w[i]] = (need[w[i]] ?? 0) + 1;
    for (const [ch, n] of Object.entries(need)) if (guess.split(ch).length - 1 < n) return { why: 'has', ch };
  }
  return null;
}

/** 送出前的檢查。畫面端先用一次（馬上回饋），莊家端再用一次（以莊家為準）。 */
export function guessError(guess, rows, hard) {
  if (typeof guess !== 'string' || !/^[a-z]{5}$/.test(guess)) return { why: 'short' };
  if (!isWord(guess)) return { why: 'notword' };
  if (rows.some((r) => r.w === guess)) return { why: 'dup' };
  return hard ? hardModeError(guess, rows) : null;
}

export class Room {
  constructor({ code, hostId, settings, now = Date.now, random = Math.random }) {
    Object.assign(this, {
      code, hostId, now, random,
      settings: cleanSettings(settings),
      rules: cleanSettings(settings),
      phase: 'lobby', // lobby → playing → result → playing …
      round: 0,
      answer: null,
      endsAt: 0,
      nextAt: 0,
      players: [],
      team: { rows: [], done: null, gained: 0 },
      turn: null,
      streak: 0,
      match: newMatch(), // 這一場：第 from + 1 局開始
      history: [],
      used: [],
      notice: null,
      onChange: () => {},
      onEvent: () => {},
    });
  }

  // ── 存檔與接手 ────────────────────────────────────────────

  toJSON() {
    const { code, hostId, settings, rules, phase, round, answer, endsAt, nextAt, players, team, turn, streak, match, history, used, notice } = this;
    return { code, hostId, settings, rules, phase, round, answer, endsAt, nextAt, players, team, turn, streak, match, history, used, notice };
  }

  /** 從完整存檔復原（莊家重新整理，或離開前把整桌交給下一位）。 */
  static revive(data, hostId, env = {}) {
    const room = new Room({ code: data.code, hostId, settings: data.settings, ...env });
    Object.assign(room, structuredClone(data), { hostId });
    for (const p of room.players) if (p.id !== hostId) room.#markGone(p);
    return room;
  }

  /** 莊家突然斷線時，由其他玩家手上的畫面資料接手。謎底沒人知道，所以這局作廢、分數保留。 */
  static takeOver(view, hostId, env = {}) {
    const room = new Room({ code: view.code, hostId, settings: view.settings, ...env });
    room.players = view.players.map((p) => ({ ...room.#seat(p), tai: p.tai, wins: p.wins ?? 0, streak: p.streak, goneAt: room.now(), online: false }));
    room.history = view.history;
    room.used = view.history.map((h) => h.w);
    room.streak = view.streak;
    room.round = view.phase === 'playing' ? view.round - 1 : view.round;
    if (view.phase !== 'lobby') {
      room.phase = 'result';
      room.notice = 'takeover';
      room.nextAt = room.now() + 6000;
    }
    if (view.match) {
      const { left, ...match } = view.match;
      room.match = { ...match, endsAt: match.span ? room.now() + left : 0 };
      if (match.over) room.nextAt = 0;
    }
    return room;
  }

  // ── 玩家進出 ──────────────────────────────────────────────

  #seat({ id, name, avatar }) {
    return { id, name: cleanName(name), avatar, online: true, goneAt: 0, tai: 0, wins: 0, streak: 0, rows: [], done: null, gained: 0, first: false, ready: false };
  }

  #freeAvatar(wanted, selfId) {
    const taken = new Set(this.players.filter((p) => p.id !== selfId).map((p) => p.avatar));
    if (AVATARS.includes(wanted) && !taken.has(wanted)) return wanted;
    return AVATARS.find((a) => !taken.has(a));
  }

  #markGone(p) {
    if (!p.online) return;
    p.online = false;
    p.goneAt = this.now();
    p.ready = false;
  }

  find(id) { return this.players.find((p) => p.id === id); }
  get online() { return this.players.filter((p) => p.online); }
  #here(p) { return Boolean(p) && (p.online || this.now() - p.goneAt < BLINK); }

  join({ id, name, avatar }) {
    const known = this.find(id);
    if (known) {
      Object.assign(known, { online: true, goneAt: 0, name: cleanName(name), avatar: this.#freeAvatar(avatar, id) });
      this.onChange();
      return true;
    }
    if (this.players.length >= MAX_PLAYERS) {
      const ghost = this.players.find((p) => !p.online);
      if (!ghost) return false;
      this.players.splice(this.players.indexOf(ghost), 1);
    }
    this.players.push(this.#seat({ id, name, avatar: this.#freeAvatar(avatar, id) }));
    this.#keepTurnValid();
    this.onEvent(null, { t: 'joined', id, name: cleanName(name) });
    this.onChange();
    return true;
  }

  /** 斷線：座位和分數先留著，等對方回來。 */
  drop(id) {
    const p = this.find(id);
    if (!p?.online) return;
    this.#markGone(p);
    this.#afterLeave();
  }

  /** 主動離開或被請離：座位直接清掉。 */
  remove(id) {
    const i = this.players.findIndex((p) => p.id === id);
    if (i < 0) return;
    const [p] = this.players.splice(i, 1);
    this.onEvent(null, { t: 'left', name: p.name });
    this.#afterLeave();
  }

  #afterLeave() {
    this.#keepTurnValid();
    if (this.phase === 'playing') this.#endIfDone();
    else if (this.phase === 'result') this.#startIfReady();
    this.onChange();
  }

  // ── 玩家動作 ──────────────────────────────────────────────

  handle(id, msg) {
    const p = this.find(id);
    if (!p || !msg) return;
    const host = id === this.hostId;
    switch (msg.t) {
      case 'guess': return this.#guess(p, msg);
      case 'typing':
        if (this.#isTurn(p) && /^[a-z]{0,5}$/.test(msg.w)) this.onEvent(null, { t: 'typing', id, w: msg.w });
        return;
      case 'draft': // 各猜各的：讓大家看到打到第幾格，只有格數，沒有字母
        if (this.phase === 'playing' && this.rules.mode === 'race' && !p.done && Number.isInteger(msg.n) && msg.n >= 0 && msg.n <= LEN) {
          this.onEvent(null, { t: 'draft', id, round: this.round, row: p.rows.length, n: msg.n });
        }
        return;
      case 'giveup': return this.#giveUp(p);
      case 'pass':
        if (this.phase === 'playing' && this.rules.mode === 'coop' && (host || this.turn === id)) { this.#nextTurn(); this.onChange(); }
        return;
      case 'ready':
        if (this.phase !== 'result') return;
        if (host && (!this.settings.auto || this.match.over)) return this.start();
        if (this.match.over) return; // 新的一場由莊家開
        p.ready = true;
        this.#startIfReady();
        return this.onChange();
      case 'shout':
        if (Number.isInteger(msg.k) && msg.k >= 0 && msg.k < 6) this.#speak(p, { t: 'shout', id, k: msg.k });
        return;
      case 'emote':
        if (Number.isInteger(msg.k) && msg.k >= 0 && msg.k < EMOTES.length) this.#speak(p, { t: 'emote', id, k: msg.k });
        return;
      case 'say': {
        const text = cleanSay(msg.text);
        if (!text) return;
        if (isNG(text)) return this.onEvent(id, { t: 'nosay', why: 'ng' });
        // 只擋已經猜完的人。還在猜的人如果也擋，就等於能拿喊話來試答案
        if (this.phase === 'playing' && p.done && spoils(text, this.answer)) return this.onEvent(id, { t: 'nosay', why: 'spoiler' });
        return this.#speak(p, { t: 'say', id, text });
      }
      case 'start': if (host && this.phase === 'lobby') this.start(); return;
      case 'settings': if (host) { this.settings = cleanSettings(msg.s, this.settings); this.#syncNext(); this.onChange(); } return;
      case 'endround': if (host && this.phase === 'playing') this.#end(); return;
      default:
    }
  }

  #speak(p, event) {
    if (this.now() - (p.shoutAt ?? 0) <= SAY_GAP) return this.onEvent(p.id, { t: 'nosay', why: 'slow' });
    p.shoutAt = this.now();
    this.onEvent(null, event);
  }

  #isTurn(p) { return this.phase === 'playing' && this.rules.mode === 'coop' && this.turn === p.id && !this.team.done; }

  #guess(p, { w, round, row }) {
    const coop = this.rules.mode === 'coop';
    // 沒收到回覆的人會重送；已經收過的那一次，或上一局才送到的，就不再處理
    if (Number.isInteger(round) && round !== this.round) return;
    if (Number.isInteger(row) && row !== (coop ? this.team : p).rows.length) return;
    if (this.phase !== 'playing') return this.onEvent(p.id, { t: 'reject', why: 'over' });
    if (coop && !this.#isTurn(p)) return this.onEvent(p.id, { t: 'reject', why: 'turn' });
    if (!coop && p.done) return this.onEvent(p.id, { t: 'reject', why: 'over' });

    const side = coop ? this.team : p;
    const error = guessError(w, side.rows, this.rules.hard);
    if (error) return this.onEvent(p.id, { t: 'reject', ...error });

    side.rows.push({ w, m: mark(w, this.answer), ...(coop && { by: p.id }) });
    if (w === this.answer) {
      side.done = 'win';
      const { tai } = HANDS[side.rows.length - 1];
      if (coop) {
        side.gained = tai;
      } else {
        p.first = this.players.length > 1 && !this.players.some((o) => o !== p && o.done === 'win');
        p.gained = tai + (p.first ? FIRST_BONUS : 0);
        p.tai += p.gained;
        p.wins += 1;
      }
    } else if (side.rows.length >= ROWS) {
      side.done = 'lose';
    } else if (coop) {
      this.#nextTurn();
    }
    this.#endIfDone();
    this.onChange();
  }

  #giveUp(p) {
    if (this.phase !== 'playing' || this.rules.mode === 'coop' || p.done) return;
    p.done = 'lose';
    this.#endIfDone();
    this.onChange();
  }

  #nextTurn() {
    const seats = this.players;
    const from = seats.findIndex((p) => p.id === this.turn);
    for (let i = 1; i <= seats.length; i++) {
      const p = seats[(from + i + seats.length) % seats.length];
      if (p.online) { this.turn = p.id; return; }
    }
    this.turn = null;
  }

  #keepTurnValid() {
    if (this.phase === 'playing' && this.rules.mode === 'coop' && !this.#here(this.find(this.turn))) this.#nextTurn();
  }

  // ── 開局與結算 ────────────────────────────────────────────

  start() {
    const now = this.now();
    this.players = this.players.filter((p) => p.online || now - p.goneAt < GONE_AFTER);
    this.rules = { ...this.settings };
    const { rounds, span } = this.rules;
    if (!this.match.from && !this.round) Object.assign(this.match, { rounds, span, endsAt: span ? now + span * 1000 : 0 });
    else if (this.match.over || this.match.rounds !== rounds || this.match.span !== span) this.#newMatch(now);
    this.round += 1;
    this.answer = this.#draw();
    this.phase = 'playing';
    this.notice = null;
    this.nextAt = 0;
    this.endsAt = this.rules.limit ? now + this.rules.limit * 1000 : 0;
    this.team = { rows: [], done: null, gained: 0 };
    for (const p of this.players) Object.assign(p, { rows: [], done: null, gained: 0, first: false, ready: false });
    const online = this.online;
    this.turn = this.rules.mode === 'coop' && online.length ? online[(this.round - 1) % online.length].id : null;
    this.onChange();
  }

  /** 打完一場，或改了一場的長度：分數歸零，重新算局數。 */
  #newMatch(now) {
    const { rounds, span } = this.rules;
    this.match = { ...newMatch(this.round), rounds, span, endsAt: span ? now + span * 1000 : 0 };
    this.streak = 0;
    for (const p of this.players) Object.assign(p, { tai: 0, wins: 0, streak: 0 });
  }

  /** 抽一個這桌還沒出過的字。整個字庫都出完了才會重複。 */
  #draw() {
    const levels = { easy: ['easy'], normal: ['easy', 'normal'], hard: ['easy', 'normal', 'hard'] }[this.rules.pool];
    const all = levels.flatMap((k) => POOLS[k]);
    const used = new Set(this.used);
    let fresh = all.filter((w) => !used.has(w));
    if (!fresh.length) { this.used = []; fresh = all; }
    const word = fresh[Math.floor(this.random() * fresh.length)];
    this.used.push(word);
    return word;
  }

  #endIfDone() {
    if (this.phase !== 'playing') return;
    const over = this.rules.mode === 'coop' ? this.team.done : this.online.length > 0 && this.players.every((p) => p.done || !this.#here(p));
    if (over) this.#end();
  }

  #end() {
    const coop = this.rules.mode === 'coop';
    if (coop) {
      this.team.done ??= 'lose';
      this.streak = this.team.done === 'win' ? this.streak + 1 : 0;
      if (this.team.done === 'win') this.match.wins += 1;
      if (this.team.done === 'win') for (const p of this.online) { p.gained = this.team.gained; p.tai += p.gained; }
    } else {
      for (const p of this.players) {
        if (p.online || p.rows.length) p.done ??= 'lose';
        if (p.done) p.streak = p.done === 'win' ? p.streak + 1 : 0;
      }
    }
    this.history.push({
      w: this.answer,
      n: this.round,
      by: coop
        ? (this.team.done === 'win' ? [{ name: '', tries: this.team.rows.length }] : [])
        : this.players.filter((p) => p.done === 'win').map((p) => ({ name: p.name, tries: p.rows.length })),
    });
    this.history = this.history.slice(-HISTORY_MAX);
    this.phase = 'result';
    this.endsAt = 0;
    const { match } = this;
    match.over = Boolean((match.rounds && this.round - match.from >= match.rounds) || (match.endsAt && this.now() >= match.endsAt));
    this.#syncNext(true);
    this.onChange();
  }

  #syncNext(reset = false) {
    if (this.phase !== 'result') return;
    if (!this.settings.auto || this.match.over) this.nextAt = 0;
    else if (reset || !this.nextAt) this.nextAt = this.now() + NEXT_DELAY;
  }

  #startIfReady() {
    if (this.notice !== 'takeover' && !this.match.over && this.online.length && this.online.every((p) => p.ready)) this.start();
  }

  /** 由連線層定時呼叫，處理時間到、自動開下一局，以及真的不回來的人。 */
  tick() {
    const now = this.now();
    if (this.phase === 'playing' && this.endsAt && now >= this.endsAt) this.#end();
    else if (this.phase === 'result' && this.nextAt && now >= this.nextAt) this.start();
    else if (this.phase === 'playing') {
      const { turn } = this;
      this.#keepTurnValid();
      this.#endIfDone();
      if (this.turn !== turn) this.onChange();
    }
  }

  // ── 給每位玩家看的畫面資料 ─────────────────────────────────

  /** 還沒猜完的人只拿得到別人的顏色，拿不到字母，更拿不到謎底。 */
  view(id) {
    const now = this.now();
    const over = this.phase === 'result';
    const reveal = over || Boolean(this.find(id)?.done);
    return {
      code: this.code,
      me: id,
      hostId: this.hostId,
      phase: this.phase,
      round: this.round,
      settings: this.settings,
      rules: this.rules,
      turn: this.turn,
      team: this.team,
      streak: this.streak,
      match: { from: this.match.from, rounds: this.match.rounds, span: this.match.span, wins: this.match.wins, over: this.match.over, left: this.match.endsAt ? Math.max(0, this.match.endsAt - now) : 0 },
      notice: this.notice,
      endsIn: this.endsAt ? Math.max(0, this.endsAt - now) : 0,
      nextIn: this.nextAt ? Math.max(0, this.nextAt - now) : 0,
      answer: over ? this.answer : null,
      history: this.history,
      players: this.players.map((p) => ({
        id: p.id, name: p.name, avatar: p.avatar, online: p.online, tai: p.tai, wins: p.wins, streak: p.streak,
        done: p.done, gained: p.gained, first: p.first, ready: p.ready,
        rows: p.rows.map((r) => (reveal || p.id === id ? { w: r.w, m: r.m } : { m: r.m })),
      })),
    };
  }
}
