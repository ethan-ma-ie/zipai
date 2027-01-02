// 連線層。莊家的瀏覽器負責跑 Room，其他人透過 WebRTC 連過來；沒有自己的後端。
//
// 房號就是莊家在配對伺服器上登記的名字，同一時間只有一個人能登記，
// 所以莊家斷線時，剩下的人去搶登記同一個房號，搶到的就是新莊家，房號不變。
import { Room } from './room.js';
import { PEER_OPTIONS, ROOM_PREFIX } from './config.js';

const PROTOCOL = 1;
const BEAT_EVERY = 3000;
const DEAD_AFTER = 10_000;
const RECOVER_FOR = 90_000; // 要比配對伺服器清掉失聯房號的時間（約 60 秒）久
const HOST_GRACE = 2500; // 莊家可能只是重新整理，先等一下再搶位子

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (why) => Object.assign(new Error(why), { why });

function openPeer(id) {
  return new Promise((resolve, reject) => {
    if (!window.Peer) return reject(fail('nolib'));
    const peer = id ? new window.Peer(id, { debug: 0, ...PEER_OPTIONS }) : new window.Peer({ debug: 0, ...PEER_OPTIONS });
    const timer = setTimeout(() => { peer.destroy(); reject(fail('timeout')); }, 12_000);
    peer.on('open', () => { clearTimeout(timer); resolve(peer); });
    peer.on('error', (e) => { clearTimeout(timer); reject(fail(e.type)); });
  });
}

/** 登記房號。已經有人用了就回傳 null。 */
async function claim(code) {
  try { return await openPeer(ROOM_PREFIX + code); } catch (e) {
    if (e.why === 'unavailable-id') return null;
    throw e;
  }
}

/** 連到某個房號的莊家。找不到這個房就回傳 null。 */
async function dial(code) {
  const peer = await openPeer();
  return new Promise((resolve, reject) => {
    const conn = peer.connect(ROOM_PREFIX + code, { reliable: true, serialization: 'json' });
    const give = (fn, value) => { clearTimeout(timer); fn(value); };
    const timer = setTimeout(() => { peer.destroy(); reject(fail('unreachable')); }, 12_000);
    conn.on('open', () => give(resolve, { peer, conn }));
    peer.on('error', (e) => {
      if (conn.open) return;
      peer.destroy();
      if (e.type === 'peer-unavailable') give(resolve, null); else give(reject, fail(e.type));
    });
  });
}

export class Session {
  /**
   * @param me   { id, name, avatar }
   * @param on   { view, event, status, closed, save }
   */
  constructor(me, on) {
    this.me = me;
    this.on = on;
    this.code = null;
    this.role = null;
    this.solo = false;
    this.view = null;
    this.left = false;
  }

  // ── 進房 ──────────────────────────────────────────────────

  async create(settings) {
    for (let i = 0; i < 6; i++) {
      const code = String(10_000 + Math.floor(Math.random() * 90_000));
      const peer = await claim(code);
      if (this.left) return peer?.destroy();
      if (peer) return this.#host(peer, new Room({ code, hostId: this.me.id, settings }));
    }
    throw fail('busy');
  }

  async join(code) {
    const link = await dial(code);
    if (this.left) return link?.peer.destroy();
    if (!link) throw fail('noroom');
    this.#guest(code, link);
  }

  playSolo(settings) {
    this.solo = true;
    const room = new Room({ code: '', hostId: this.me.id, settings: { ...settings, mode: 'race' } });
    this.#host(null, room);
    room.start();
  }

  /** 重新整理之後回到原本的桌。saved 是上次 on.save 交出去的內容。 */
  async resume(saved) {
    if (saved.solo) {
      this.solo = true;
      return this.#host(null, Room.revive(saved.room, this.me.id));
    }
    if (saved.room) {
      const peer = await claim(saved.code);
      if (this.left) return peer?.destroy();
      if (peer) return this.#host(peer, Room.revive(saved.room, this.me.id));
    }
    return this.join(saved.code);
  }

  // ── 對外動作 ──────────────────────────────────────────────

  /** 回傳有沒有送出去（斷線中就是沒有）。 */
  send(msg) {
    if (this.role === 'host') this.room.handle(this.me.id, msg);
    else if (this.conn?.open) this.conn.send(msg);
    else return false;
    return true;
  }

  kick(id) {
    if (this.role !== 'host' || id === this.me.id) return;
    const link = this.links.get(id);
    link?.conn.send({ t: 'kicked' });
    this.links.delete(id);
    this.room.remove(id);
    setTimeout(() => link?.conn.close(), 300);
  }

  /** 離開牌桌。莊家離開時把整桌交給下一位，那一局可以繼續。 */
  leave() {
    if (this.left) return;
    this.left = true;
    clearInterval(this.timer);
    if (this.role === 'host') {
      this.room.onChange = this.room.onEvent = () => {};
      this.room.remove(this.me.id);
      const heir = this.room.online[0];
      for (const [id, { conn }] of this.links) conn.send({ t: 'bye', state: id === heir?.id ? this.room.toJSON() : null });
    } else if (this.conn?.open) {
      this.conn.send({ t: 'leave' });
    }
    const { peer } = this;
    peer?.disconnect(); // 馬上讓出房號，已經建立的連線還在
    setTimeout(() => peer?.destroy(), 600); // 讓最後的訊息送完
  }

  // ── 莊家 ──────────────────────────────────────────────────

  #host(peer, room) {
    Object.assign(this, { role: 'host', code: room.code, peer, room, conn: null, links: new Map(), lastBeat: 0 });
    room.hostId = this.me.id;
    room.onChange = () => this.#publish();
    room.onEvent = (to, e) => {
      for (const [id, { conn }] of this.links) if (!to || to === id) conn.send(e);
      if (!to || to === this.me.id) this.on.event(e);
    };
    peer?.on('connection', (conn) => this.#accept(conn));
    peer?.on('disconnected', () => this.#keepListed(peer));
    clearInterval(this.timer);
    this.timer = setInterval(() => { room.tick(); this.#beat(); }, 250);
    this.on.status('ok');
    room.join(this.me);
  }

  /** 和配對伺服器斷線不影響正在玩的人，但新朋友會進不來，所以要一直試著登記回去。 */
  async #keepListed(peer) {
    await sleep(2500);
    if (this.left || this.peer !== peer || peer.destroyed || !peer.disconnected) return;
    if (peer.taken && !this.links.size) { // 房號已被別人接手（例如手機鎖屏太久），改以玩家身分回去
      peer.destroy();
      clearInterval(this.timer);
      this.role = 'guest';
      return this.#recover();
    }
    peer.once('error', (e) => { peer.taken = e.type === 'unavailable-id'; });
    peer.reconnect();
  }

  #accept(conn) {
    let id = null;
    conn.on('data', (msg) => {
      if (this.left || !msg) return;
      if (!id) {
        if (msg.t !== 'hello' || typeof msg.id !== 'string' || msg.id.length > 40 || msg.id === this.me.id) return;
        if (msg.v !== PROTOCOL) return conn.send({ t: 'refused', why: 'version' });
        const old = this.links.get(msg.id);
        this.links.set(msg.id, { conn, seen: Date.now() });
        if (!this.room.join(msg)) {
          this.links.delete(msg.id);
          return conn.send({ t: 'refused', why: 'full' });
        }
        id = msg.id;
        if (old && old.conn !== conn) { old.conn.send({ t: 'refused', why: 'replaced' }); setTimeout(() => old.conn.close(), 300); }
        return;
      }
      const link = this.links.get(id);
      if (link?.conn !== conn) return;
      link.seen = Date.now();
      if (msg.t === 'leave') { this.links.delete(id); this.room.remove(id); conn.close(); } else if (msg.t !== 'pong') this.room.handle(id, msg);
    });
    conn.on('close', () => {
      if (this.left || this.links.get(id)?.conn !== conn) return;
      this.links.delete(id);
      this.room.drop(id);
    });
  }

  #publish() {
    if (this.pending) return;
    this.pending = true;
    queueMicrotask(() => {
      this.pending = false;
      if (this.left || this.role !== 'host') return;
      for (const [id, { conn }] of this.links) if (conn.open) conn.send({ t: 'view', v: this.room.view(id) });
      this.view = this.room.view(this.me.id);
      this.on.save({ code: this.code, solo: this.solo, room: this.room.toJSON() });
      this.on.view(this.view);
    });
  }

  #beat() {
    const now = Date.now();
    if (now - this.lastBeat < BEAT_EVERY) return;
    this.lastBeat = now;
    for (const { conn, seen } of [...this.links.values()]) {
      if (now - seen > DEAD_AFTER) conn.close();
      else if (conn.open) conn.send({ t: 'ping' });
    }
  }

  // ── 玩家 ──────────────────────────────────────────────────

  #guest(code, { peer, conn }) {
    Object.assign(this, { role: 'guest', code, peer, conn, room: null });
    let seen = Date.now();
    conn.on('data', (msg) => {
      if (this.left || this.conn !== conn || !msg) return;
      seen = Date.now();
      switch (msg.t) {
        case 'ping': return conn.send({ t: 'pong' });
        case 'view':
          this.view = msg.v;
          this.on.save({ code, solo: false });
          this.on.status('ok');
          return this.on.view(msg.v);
        case 'bye': return this.#lost(conn, msg.state ?? null, true);
        case 'kicked': return this.#close('kicked');
        case 'refused': return this.#close(msg.why);
        default: this.on.event(msg);
      }
    });
    conn.on('close', () => this.#lost(conn));
    clearInterval(this.timer);
    this.timer = setInterval(() => { if (Date.now() - seen > DEAD_AFTER) this.#lost(conn); }, 1000);
    conn.send({ t: 'hello', v: PROTOCOL, ...this.me });
  }

  #close(why) {
    this.left = true;
    clearInterval(this.timer);
    this.peer?.destroy();
    this.on.closed(why);
  }

  #lost(conn, state = null, goodbye = false) {
    if (this.left || this.conn !== conn) return;
    this.conn = null;
    clearInterval(this.timer);
    this.peer?.destroy();
    this.#recover(state, goodbye);
  }

  /** 連線斷了：一邊試著連回莊家，一邊按座位順序嘗試接手當莊。 */
  async #recover(state = null, goodbye = false) {
    this.on.status('recovering');
    const { code, view } = this;
    const heirs = view ? view.players.filter((p) => p.online && p.id !== view.hostId).map((p) => p.id) : [];
    const turn = Math.max(0, heirs.indexOf(this.me.id));
    const start = Date.now();
    const myTurnAt = start + (goodbye ? 0 : HOST_GRACE) + turn * 4000;

    if (goodbye) await sleep(turn ? 1500 : 250); // 等舊莊家讓出房號；其他人多等一下，讓接手的人先就位
    while (!this.left && Date.now() - start < RECOVER_FOR) {
      if (view && Date.now() >= myTurnAt) {
        const peer = await claim(code).catch(() => null);
        if (this.left) return peer?.destroy();
        if (peer) return this.#host(peer, state ? Room.revive(state, this.me.id) : Room.takeOver(view, this.me.id));
      }
      const link = await dial(code).catch(() => null);
      if (this.left) return link?.peer.destroy();
      if (link) return this.#guest(code, link);
      await sleep(800);
    }
    if (!this.left) this.#close('lost');
  }
}
