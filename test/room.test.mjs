import test from 'node:test';
import assert from 'node:assert/strict';
import { Room, mark, hardModeError, guessError, HANDS, FIRST_BONUS, NEXT_DELAY, MAX_PLAYERS } from '../js/room.js';
import { POOLS, isWord } from '../data/words.js';
import meanings from '../data/meanings.js';

function table(names = ['A', 'B'], settings = {}) {
  const clock = { t: 1_000_000 };
  const events = [];
  const room = new Room({ code: '12345', hostId: names[0], settings, now: () => clock.t, random: () => 0.5 });
  room.onEvent = (to, e) => events.push({ to, ...e });
  for (const n of names) room.join({ id: n, name: n });
  return { room, clock, events };
}
/** 開局並指定謎底 */
function deal(room, answer = 'crane') { room.start(); room.answer = answer; }
const WRONG = ['about', 'light', 'sound', 'mouth', 'world', 'pizza'];

test('比對：一般、重複字母', () => {
  assert.equal(mark('crane', 'crane'), 'ggggg');
  assert.equal(mark('slate', 'crane'), 'xxgxg');
  assert.equal(mark('speed', 'abide'), 'xxyxy');
  assert.equal(mark('allow', 'label'), 'yyyxx');
  assert.equal(mark('eerie', 'crepe'), 'yxyxg'); // 三個 e 只有兩個會亮
  assert.equal(mark('llama', 'label'), 'gyyxx');
});

test('困難模式：綠色要留在原位，黃色要用到', () => {
  const rows = [{ w: 'slate', m: mark('slate', 'crane') }];
  assert.deepEqual(hardModeError('bring', rows), { why: 'pos', at: 3, ch: 'a' });
  assert.equal(hardModeError('brake', rows), null);
  assert.deepEqual(hardModeError('light', [{ w: 'about', m: 'yxxxx' }]), { why: 'has', ch: 'a' });
});

test('送出檢查', () => {
  assert.equal(guessError('abc', [], false).why, 'short');
  assert.equal(guessError(null, [], false).why, 'short');
  assert.equal(guessError('zzzzz', [], false).why, 'notword');
  assert.equal(guessError('crane', [{ w: 'crane', m: 'xxxxx' }], false).why, 'dup');
  assert.equal(guessError('crane', [], true), null);
});

test('字庫：謎底都能猜、都有中文、沒有重複', () => {
  const all = Object.values(POOLS).flat();
  assert.equal(new Set(all).size, all.length);
  for (const w of all) { assert.ok(isWord(w), w); assert.ok(meanings[w], w); }
  assert.ok(POOLS.easy.length >= 1000);
  assert.ok(all.length >= 2600);
});

test('字庫：字典查得到的字都能猜，代號和亂打的不行', () => {
  for (const w of ['ghost', 'women', 'cakes', 'donut', 'vlogs', 'emoji', 'tokyo', 'kevin']) assert.equal(guessError(w, [], false), null, w);
  for (const w of ['aaaaa', 'zzzzz', 'asdfg', 'ifpri']) assert.equal(guessError(w, [], false)?.why, 'notword', w);
});

test('競速：先猜中的加台，大家都結束才結算', () => {
  const { room } = table();
  deal(room);
  room.handle('A', { t: 'guess', w: 'slate' });
  room.handle('A', { t: 'guess', w: 'crane' });
  assert.equal(room.phase, 'playing');
  assert.equal(room.find('A').tai, HANDS[1].tai + FIRST_BONUS);
  room.handle('B', { t: 'guess', w: 'crane' });
  assert.equal(room.find('B').tai, HANDS[0].tai);
  assert.equal(room.phase, 'result');
  assert.equal(room.history.at(-1).w, 'crane');
});

test('猜六次沒中就是流局', () => {
  const { room } = table(['A']);
  deal(room);
  for (const w of WRONG) room.handle('A', { t: 'guess', w });
  assert.equal(room.find('A').done, 'lose');
  assert.equal(room.phase, 'result');
});

test('不會洩漏謎底或別人的字母', () => {
  const { room } = table();
  deal(room);
  room.handle('A', { t: 'guess', w: 'slate' });
  const seen = JSON.stringify(room.view('B'));
  assert.ok(!seen.includes('crane'));
  assert.ok(!seen.includes('slate'));
  assert.equal(room.view('B').players[0].rows[0].m, 'xxgxg');
  assert.equal(room.view('A').players[0].rows[0].w, 'slate');
  room.handle('B', { t: 'giveup' });
  assert.equal(room.view('B').players[0].rows[0].w, 'slate'); // 結束後可以旁觀
  assert.equal(room.view('B').answer, null);
});

test('合作：輪流猜、不能搶、斷線自動跳過', () => {
  const { room, events, clock } = table(['A', 'B', 'C'], { mode: 'coop' });
  deal(room);
  assert.equal(room.turn, 'A');
  room.handle('B', { t: 'guess', w: 'slate' });
  assert.equal(events.at(-1).why, 'turn');
  room.handle('A', { t: 'guess', w: 'slate' });
  assert.equal(room.turn, 'B');
  room.drop('B');
  assert.equal(room.turn, 'B'); // 可能只是重新整理
  clock.t += 6000; room.tick();
  assert.equal(room.turn, 'C');
  room.handle('C', { t: 'guess', w: 'crane' });
  assert.equal(room.phase, 'result');
  assert.equal(room.streak, 1);
  assert.equal(room.find('A').tai, HANDS[1].tai);
  assert.equal(room.find('B').tai, 0);
});

test('斷線的人不會卡住整桌，回來分數還在', () => {
  const { room, clock } = table();
  deal(room);
  room.handle('B', { t: 'guess', w: 'crane' });
  room.drop('A');
  room.tick();
  assert.equal(room.phase, 'playing'); // 重新整理的空檔不能害他少玩一局
  clock.t += 6000; room.tick();
  assert.equal(room.phase, 'result');
  room.join({ id: 'A', name: 'A' });
  assert.equal(room.players.length, 2);
  room.drop('B');
  room.join({ id: 'B', name: 'B' });
  assert.equal(room.find('B').tai, HANDS[0].tai + FIRST_BONUS);
});

test('時間到會結算，之後自動開下一局', () => {
  const { room, clock } = table(['A', 'B'], { limit: 120 });
  room.start();
  clock.t += 119_000; room.tick();
  assert.equal(room.phase, 'playing');
  clock.t += 1_000; room.tick();
  assert.equal(room.phase, 'result');
  clock.t += NEXT_DELAY; room.tick();
  assert.equal(room.phase, 'playing');
  assert.equal(room.round, 2);
});

test('全部按下一局就立刻開始；關掉自動時由莊家開', () => {
  const { room } = table();
  deal(room);
  room.handle('A', { t: 'endround' });
  room.handle('A', { t: 'ready' });
  assert.equal(room.phase, 'result');
  room.handle('B', { t: 'ready' });
  assert.equal(room.round, 2);
  room.handle('A', { t: 'settings', s: { auto: false } });
  room.handle('A', { t: 'endround' });
  assert.equal(room.nextAt, 0);
  room.handle('A', { t: 'ready' });
  assert.equal(room.round, 3);
});

test('只有莊家能改設定、開始、結束', () => {
  const { room } = table();
  room.handle('B', { t: 'start' });
  assert.equal(room.phase, 'lobby');
  room.handle('B', { t: 'settings', s: { mode: 'coop' } });
  assert.equal(room.settings.mode, 'race');
  room.handle('A', { t: 'start' });
  room.handle('B', { t: 'endround' });
  assert.equal(room.phase, 'playing');
});

test('每個會改變狀態的動作都會通知畫面', () => {
  const { room, clock } = table(['A', 'B'], { limit: 120 });
  let seen = null;
  room.onChange = () => { seen = room.phase; };
  const after = (fn) => { seen = null; fn(); return seen; };
  assert.equal(after(() => room.handle('A', { t: 'start' })), 'playing');
  assert.equal(after(() => room.handle('A', { t: 'endround' })), 'result');
  assert.equal(after(() => room.handle('A', { t: 'ready' })), 'result');
  assert.equal(after(() => room.handle('B', { t: 'ready' })), 'playing');
  assert.equal(after(() => { clock.t += 120_000; room.tick(); }), 'result');
  assert.equal(after(() => { clock.t += NEXT_DELAY; room.tick(); }), 'playing');
  assert.equal(after(() => room.handle('B', { t: 'giveup' })), 'playing');
  assert.equal(after(() => room.handle('A', { t: 'settings', s: { mode: 'coop' } })), 'playing');
  assert.equal(after(() => room.remove('A')), 'result');
});

test('滿桌會拒絕，但會讓出斷線的位子', () => {
  const ids = Array.from({ length: MAX_PLAYERS }, (_, i) => `p${i}`);
  const { room } = table(ids);
  assert.equal(new Set(room.players.map((p) => p.avatar)).size, MAX_PLAYERS);
  assert.equal(room.join({ id: 'late', name: 'late' }), false);
  room.drop('p3');
  assert.equal(room.join({ id: 'late', name: 'late' }), true);
  assert.equal(room.find('p3'), undefined);
});

test('一直玩：整個字庫出完之前不會重複', () => {
  const { room } = table(['A']);
  const seen = new Set();
  for (let i = 0; i < POOLS.easy.length; i++) { room.start(); seen.add(room.answer); }
  assert.equal(seen.size, POOLS.easy.length);
  room.start();
  assert.ok(room.answer);
});

test('接手：莊家斷線後分數保留、這局重開；交接則完整延續', () => {
  const { room, clock } = table(['A', 'B', 'C']);
  deal(room);
  room.handle('B', { t: 'guess', w: 'crane' });
  const next = Room.takeOver(structuredClone(room.view('B')), 'B', { now: () => clock.t });
  next.join({ id: 'B', name: 'B' });
  next.join({ id: 'C', name: 'C' });
  assert.equal(next.find('B').tai, HANDS[0].tai + FIRST_BONUS);
  clock.t += 6000; next.tick();
  assert.equal(next.phase, 'playing');
  assert.equal(next.round, 1);
  assert.equal(next.hostId, 'B');

  const handed = Room.revive(JSON.parse(JSON.stringify(room)), 'B', { now: () => clock.t });
  assert.equal(handed.answer, 'crane');
  assert.equal(handed.find('B').rows.length, 1);
  assert.equal(handed.find('C').online, false);
  assert.equal(handed.phase, 'playing'); // B 猜完了，但先等 A、C 連回來
  handed.tick();
  assert.equal(handed.phase, 'playing');
  clock.t += 6000; handed.tick();
  assert.equal(handed.phase, 'result');
});

test('亂七八糟的訊息不會弄壞牌桌', () => {
  const { room } = table();
  deal(room);
  for (const msg of [null, {}, { t: 'guess' }, { t: 'guess', w: {} }, { t: 'typing', w: 5 }, { t: 'shout', k: 99 }, { t: 'settings', s: 3 }]) {
    room.handle('B', msg); room.handle('A', msg);
  }
  assert.equal(room.phase, 'playing');
  room.join({ id: 'X', name: '\u0000  很長很長很長很長很長很長很長\n', avatar: '<b>' });
  assert.ok(room.find('X').name.length <= 12);
});

test('重送的猜測只算一次，上一局才送到的不算', () => {
  const { room, events } = table();
  deal(room);
  const first = { t: 'guess', w: 'about', round: room.round, row: 0 };
  room.handle('A', first);
  room.handle('A', first);
  assert.equal(room.find('A').rows.length, 1);
  assert.equal(events.filter((e) => e.t === 'reject').length, 0);
  room.handle('A', { t: 'guess', w: 'light', round: room.round - 1, row: 1 });
  assert.equal(room.find('A').rows.length, 1);
  room.handle('A', { t: 'guess', w: 'light' }); // 舊版玩家不帶局數
  assert.equal(room.find('A').rows.length, 2);
});
