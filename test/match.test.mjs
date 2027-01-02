import test from 'node:test';
import assert from 'node:assert/strict';
import { Room, NEXT_DELAY } from '../js/room.js';

function table(settings = {}) {
  const clock = { t: 1_000_000 };
  const env = { now: () => clock.t, random: () => 0.5 };
  const room = new Room({ code: '1', hostId: 'A', settings, ...env });
  for (const id of ['A', 'B']) room.join({ id, name: id });
  const play = () => { // A 猜中、B 放棄
    room.answer = 'crane';
    room.handle('A', { t: 'guess', w: 'crane' });
    room.handle('B', { t: 'giveup' });
    assert.equal(room.phase, 'result');
  };
  const next = () => { clock.t += NEXT_DELAY; room.tick(); };
  return { room, clock, env, play, next };
}

test('賽制：打滿局數就結束，不會自動開下一局，莊家開新的一場才歸零', () => {
  const { room, clock, play, next } = table({ rounds: 4 });
  room.start();
  for (let i = 1; i <= 3; i++) { play(); assert.equal(room.match.over, false); next(); }
  assert.equal(room.phase, 'playing');
  play();
  assert.equal(room.match.over, true);
  assert.equal(room.find('A').wins, 4);
  const { tai } = room.find('A');
  assert.ok(tai > 0);
  clock.t += 999_999; room.tick();
  room.handle('B', { t: 'ready' });
  room.handle('A', { t: 'settings', s: { auto: true } });
  clock.t += 999_999; room.tick();
  assert.equal(room.phase, 'result');
  assert.equal(room.find('A').tai, tai);
  room.handle('A', { t: 'ready' });
  assert.deepEqual([room.phase, room.round, room.match.from, room.match.over, room.find('A').tai, room.find('A').wins], ['playing', 5, 4, false, 0, 0]);
});

test('賽制：總時間到了，打完手上這局才結束', () => {
  const { room, clock, play, next } = table({ span: 900 });
  room.start();
  play(); next();
  clock.t += 900_000; room.tick();
  assert.equal(room.phase, 'playing');
  assert.equal(room.view('A').match.left, 0);
  play();
  assert.equal(room.match.over, true);
});

test('賽制：不限就一直打；中途改長度從下一局重算', () => {
  const { room, play, next } = table();
  room.start();
  for (let i = 0; i < 20; i++) { play(); assert.equal(room.match.over, false); next(); }
  room.handle('A', { t: 'settings', s: { rounds: 4 } });
  play();
  assert.equal(room.match.over, false);
  assert.ok(room.find('A').tai > 0);
  next();
  assert.deepEqual([room.match.from, room.match.rounds, room.find('A').tai], [21, 4, 0]);
  room.handle('A', { t: 'settings', s: { pool: 'hard' } });
  play(); next();
  assert.equal(room.match.from, 21);
  for (const bad of [5, -1, '4', null]) { room.handle('A', { t: 'settings', s: { rounds: bad, span: bad } }); assert.equal(room.settings.rounds, 0); }
});

test('賽制：換莊家後局數、時間和名次都接得上', () => {
  const { room, clock, env, play, next } = table({ rounds: 4, span: 900 });
  room.start(); play(); next();
  clock.t += 60_000;
  const heir = Room.takeOver(room.view('B'), 'B', env);
  assert.deepEqual([heir.match.from, heir.match.rounds, heir.find('A').wins], [0, 4, 1]);
  assert.equal(heir.match.endsAt, room.match.endsAt);
  heir.join({ id: 'B', name: 'B' });
  clock.t += 6000; heir.tick();
  assert.equal(heir.round, 2); // 作廢的那局重打
  const old = room.view('B'); delete old.match; // 舊版莊家
  assert.equal(Room.takeOver(old, 'B', env).match.rounds, 0);

  for (let i = 2; i < 4; i++) { play(); next(); }
  play();
  const done = Room.takeOver(room.view('B'), 'B', env);
  done.join({ id: 'B', name: 'B' });
  clock.t += 60_000; done.tick();
  assert.equal(done.phase, 'result'); // 打完的那一場不會自己重開
  done.handle('B', { t: 'ready' });
  assert.equal(done.phase, 'playing');
});

test('賽制：合力猜算全桌猜中幾局', () => {
  const { room } = table({ mode: 'coop', rounds: 4 });
  room.start();
  room.answer = 'crane';
  room.handle(room.turn, { t: 'guess', w: 'crane' });
  assert.equal(room.view('A').match.wins, 1);
});
