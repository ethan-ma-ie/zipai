import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { cleanSay, isNG, spoils, EMOTES, SAY_MAX } from '../js/chat.js';
import { Room } from '../js/room.js';
import { POOLS } from '../data/words.js';

test('NG 字：髒話、歧視、性字眼和變形寫法都擋', () => {
  for (const s of ['幹', '幹！！', '幹你娘', '幹 你 娘', '幹.你.娘', '操你媽', '草泥馬', '他媽的', '媽的', '雞掰', '機掰啦', 'G8', '智障喔', '腦殘', '傻逼', '煞筆', '婊子',
    '你去死', '去死啦', '強姦', '支那', '黑鬼', '做愛', '打手槍', '打飛機', '死媽', 'ㄍㄋㄋ', 'fuck', 'FUCK you', 'ｆｕｃｋ', 'f u c k', 'f.u.c.k', 'f*ck', 'fuuuuck', 'fck', 'motherfucker', 'sh1t', '$hit', 'shit!', 'bullshit',
    'b!tch', 'nigger', 'n1gga', 'faggot', 'asshole', 'a$$hole', 'pussy', 'kys', 'kill yourself', 'go die', 'cnm', 'fu\u200bck', 'fúck', '你是bitch吧']) {
    assert.equal(isNG(s), true, s);
  }
});

test('NG 字：正常的話不誤擋', () => {
  for (const s of ['幹嘛', '你在幹嘛', '幹得好', '好能幹', '樹幹', '若干', '操作一下', '體操', '早操', '媽媽的手機', '他媽的生日', '巴士', '計程車機場', '低能量', '懶得猜', '死角', '回去', '死定了', '笑死',
    '性交流', '老二來了', '加油', '三小時', '好屌', '靠北', '白癡喔', '笨蛋', '贏你啦', '做愛心', '基本上', '草泥', '你媽來了', '考試去死背單字', '飛機八點到', '打手機', '打飛機票', '操你的心', '死媽寶', '做愛吃的', '炸雞八塊',
    'class', 'Scunthorpe', 'rapper rapped', 'grape', 'therapist', 'snigger', 'cocktail', 'peacock', 'Dickens', 'assassin', 'pass', 'hello', 'nice one!', 'wtf', 'damn', 'gg', '5 more', '1 2 3', 'I a m', 'shiitake', 'document', 'title', 'hancock', '11:45', 'no!!!']) {
    assert.equal(isNG(s), false, s);
  }
});

test('喊話：整理文字', () => {
  assert.equal(cleanSay('  哈\n\n囉\u200b  '), '哈 囉');
  assert.equal([...cleanSay('😀'.repeat(99))].length, SAY_MAX);
  for (const x of [null, 5, {}, undefined, ' ']) assert.equal(cleanSay(x), '');
  assert.equal(spoils('答案是 C-R-A N E', 'crane'), true);
  assert.equal(spoils('crank', 'crane'), false);
});

test('表情：每個代號都有圖檔', () => {
  for (const e of EMOTES) assert.ok(existsSync(`img/emotes/${e}.svg`), e);
});

function setup(mode = 'race') {
  let now = 1_000_000;
  const events = [];
  const room = new Room({ code: '1', hostId: 'a', settings: { mode }, now: () => now, random: () => 0 });
  room.onEvent = (to, e) => events.push({ to, ...e });
  for (const id of ['a', 'b']) room.join({ id, name: id });
  return { room, events, take: () => events.splice(0), later: (ms = 1000) => { now += ms; } };
}

test('喊話：莊家會擋 NG 字、洗版，以及猜完的人爆雷', () => {
  const { room, take, later } = setup();
  room.start();
  take();
  room.handle('b', { t: 'say', text: '  你好  ' });
  assert.deepEqual(take(), [{ to: null, t: 'say', id: 'b', text: '你好' }]);
  room.handle('b', { t: 'emote', k: 0 });
  assert.deepEqual(take(), [{ to: 'b', t: 'nosay', why: 'slow' }]);
  later();
  room.handle('b', { t: 'say', text: 'f u c k' });
  assert.deepEqual(take(), [{ to: 'b', t: 'nosay', why: 'ng' }]);
  room.handle('b', { t: 'emote', k: 3 });
  assert.deepEqual(take(), [{ to: null, t: 'emote', id: 'b', k: 3 }]);
  for (const msg of [{ t: 'emote', k: 99 }, { t: 'emote', k: 'joy' }, { t: 'say', text: '' }, { t: 'say', text: {} }]) { later(); room.handle('b', msg); }
  assert.deepEqual(take(), []);

  // 還沒猜完的人講到謎底不能有特別反應，不然就能拿喊話來試答案
  room.handle('b', { t: 'say', text: room.answer });
  assert.equal(take()[0].t, 'say');
  later();
  room.handle('b', { t: 'giveup' });
  take();
  room.handle('b', { t: 'say', text: `是 ${room.answer.toUpperCase()}` });
  assert.deepEqual(take(), [{ to: 'b', t: 'nosay', why: 'spoiler' }]);
});

test('即時輸入：只傳格數，不傳字母', () => {
  const { room, take } = setup();
  room.handle('b', { t: 'draft', n: 2 });
  room.start();
  take();
  for (const n of [1, 2, 1]) room.handle('b', { t: 'draft', n });
  assert.deepEqual(take().map((e) => [e.to, e.t, e.id, e.round, e.row, e.n]), [[null, 'draft', 'b', 1, 0, 1], [null, 'draft', 'b', 1, 0, 2], [null, 'draft', 'b', 1, 0, 1]]);
  const wrong = POOLS.easy.find((w) => w !== room.answer);
  room.handle('b', { t: 'guess', w: wrong });
  room.handle('b', { t: 'draft', n: 5, w: 'crane' });
  assert.deepEqual(take(), [{ to: null, t: 'draft', id: 'b', round: 1, row: 1, n: 5 }]);
  for (const n of [-1, 6, 1.5, 'crane', null]) room.handle('b', { t: 'draft', n });
  room.handle('b', { t: 'giveup' });
  room.handle('b', { t: 'draft', n: 1 });
  assert.deepEqual(take(), []);

  const coop = setup('coop');
  coop.room.start();
  coop.take();
  coop.room.handle('a', { t: 'draft', n: 1 });
  assert.deepEqual(coop.take(), []);
});
