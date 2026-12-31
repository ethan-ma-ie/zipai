import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TEXT, t, setLang, detectLang } from '../js/i18n.js';

test('語言：中英文的鍵和型別一致', () => {
  assert.deepEqual(Object.keys(TEXT.en).sort(), Object.keys(TEXT.zh).sort());
  for (const [key, zh] of Object.entries(TEXT.zh)) {
    assert.equal(typeof TEXT.en[key], typeof zh, key);
    if (typeof zh === 'function') continue;
    if (Array.isArray(zh)) assert.equal(TEXT.en[key].length, zh.length, key);
  }
});

test('語言：畫面用到的鍵都存在', () => {
  const app = readFileSync('js/app.js', 'utf8');
  const html = readFileSync('index.html', 'utf8');
  const used = [
    ...app.matchAll(/\bt\('(\w+)'/g), ...app.matchAll(/\bnote\('(\w+)'/g), ...app.matchAll(/'(why[A-Z]\w+)'/g),
    ...html.matchAll(/data-t(?:-[a-z-]+)?="(\w+)"/g),
  ].map((m) => m[1]);
  assert.ok(used.length > 100);
  for (const key of used) assert.ok(key in TEXT.zh, key);
  assert.doesNotMatch(app, /\bt\('\w+'\)\(/, '參數要放進 t() 裡，不是呼叫它的結果');
});

test('語言：切換、單複數、偵測', () => {
  setLang('en');
  assert.equal(t('chances', 1), '1 guess left');
  assert.equal(t('chances', 3), '3 guesses left');
  assert.equal(t('peopleHere', 1), '1 player at this table');
  assert.equal(t('stillGuessing', t('list', ['A', 'B'])), 'Still guessing: A, B');
  setLang('zh');
  assert.equal(t('chances', 3), '還有 3 次機會');
  setLang('亂寫');
  assert.equal(t('join'), '入座');
  assert.equal(detectLang(['en-US', 'zh-TW']), 'zh');
  assert.equal(detectLang(['ja', 'en']), 'en');
  assert.equal(detectLang(undefined), 'en');
});
