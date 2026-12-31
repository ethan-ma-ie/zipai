// 產生 data/words.js 與 data/meanings.js。平常玩遊戲不需要跑這支，只有想調整字庫時才用。
//
//   node tools/build-words.mjs <ecdict.csv> <opencc-js 的 cn2t.js>
//
// 來源：
//   ecdict.csv  https://github.com/skywind3000/ECDICT        (MIT)
//   cn2t.js     https://github.com/nk2028/opencc-js          (MIT / Apache-2.0)
//
// 可以輸入的字盡量寬鬆：字典裡有的五字母單字，加上字典列出的複數、過去式等變化形都收，只排除縮寫與代號。
// 謎底則要嚴格：自動分級挑出常見字，再加上人工看過的 extra-answers.txt；
// 字典釋義不對的地方由 meanings-fix.txt 蓋過。
import { createReadStream, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const [csvPath, openccPath] = process.argv.slice(2);
if (!openccPath) throw new Error('用法：node tools/build-words.mjs <ecdict.csv> <cn2t.js>');

const OpenCC = createRequire(import.meta.url)(resolve(openccPath));
const toTW = OpenCC.Converter({ from: 'cn', to: 'twp' });

// 不當謎底的字（髒話、歧視、性、專有名詞）。仍然可以拿來猜。
const BLOCK = new Set(`
prick bitch whore pussy penis semen sperm rapes raped raper rapist nigga negro spick dildo boobs horny kinky queer
fagot dykes slave sluts slutt twats vulva pubic pubes anal erect lynch honky gipsy gypsy darky dwarf squaw
jesus paris texas italy japan china henry james peter david simon maria frank jimmy billy bobby harry larry
terry jerry danny kelly susan sarah laura diana helen alice roger louis lewis scott wales india spain egypt
kenya korea nepal libya syria tokyo dutch irish welsh swiss greek roman latin czech april hindu islam
bible allah satan nazis moors tories tommy jenny betty molly nancy sally peggy polly colin derek kevin brian
aryan bosch dirac nobel tesla casey sioux maori malay khmer saudi tibet
isnt arent didnt cant wont dont lets whats thats youre theyre theres
allen costa craig donna julia jones kylie perry paddy denis devon smith mungo benny moron jihad bigot
agnes angus annie aston blake boris bryan cecil celia chris clare clark clive davis delhi dixon eddie edgar
eliot ellen ellie emily erika gavin geoff gerry gould jacob jamie jason jenna joyce julie keith kenny lanka
lenin linda lloyd locke marie moore nigel paula perth poole santa steve trent walsh wayne wendy
`.trim().split(/\s+/));

// 人工挑選的謎底：字 → 分級
const extra = new Map();
{
  let level = null;
  for (const line of readFileSync(new URL('./extra-answers.txt', import.meta.url), 'utf8').split(/\r?\n/)) {
    if (line.startsWith('#')) continue;
    const head = line.match(/^\[(easy|normal|hard)\]$/);
    if (head) { level = head[1]; continue; }
    for (const w of line.split(/\s+/)) if (/^[a-z]{5}$/.test(w) && !extra.has(w)) extra.set(w, level);
  }
}

// 人工校訂的釋義：字 → 中文
const fixed = new Map(readFileSync(new URL('./meanings-fix.txt', import.meta.url), 'utf8').split(/\r?\n/)
  .filter((l) => /^[a-z]{5} \S/.test(l)).map((l) => [l.slice(0, 5), l.slice(6).trim()]));

/** 逐筆讀 RFC 4180 CSV（欄位內有引號、逗號與換行）。 */
async function* readCsv(path) {
  let row = [], cell = '', quoted = false, closing = false;
  for await (const chunk of createReadStream(path, 'utf8')) {
    for (const ch of chunk) {
      if (closing) {
        closing = false;
        if (ch === '"') { cell += '"'; continue; }
        quoted = false;
      }
      if (quoted) { if (ch === '"') closing = true; else cell += ch; continue; }
      if (ch === '"') quoted = true;
      else if (ch === ',') { row.push(cell); cell = ''; }
      else if (ch === '\n') { row.push(cell.replace(/\r$/, '')); yield row; row = []; cell = ''; }
      else cell += ch;
    }
  }
  if (cell || row.length) { row.push(cell); yield row; }
}

/** 把一長串釋義濃縮成一行：最多兩個詞性、每個詞性最多三個意思。 */
function shorten(raw) {
  const lines = raw.split(/\\n|\n/).map((s) => s.trim()).filter((s) => /^(n|v|vt|vi|a|adj|ad|adv|prep|conj|pron|num|art|int|aux|interj)\./.test(s));
  const out = [];
  for (const line of lines) {
    const [, pos, rest] = line.match(/^([a-z]+)\.\s*(.*)$/);
    const senses = rest.split(/[,，;；、]/).map((s) => s.replace(/\(.*?\)|（.*?）|<.*?>|\[.*?\]/g, '').trim())
      .filter((s) => s && s.length <= 10 && !/[()（）<>[\]]/.test(s));
    if (!senses.length) continue;
    const label = { a: 'adj', ad: 'adv', interj: 'int' }[pos] ?? pos;
    out.push(`${label}. ${[...new Set(senses)].slice(0, 3).join('、')}`);
    if (out.length === 2) break;
  }
  // 來源把「像…的」寫成「象…的」，轉繁後要改回來。
  return toTW(out.join('　')).replace(/(^|[、\s])象(?![徵牙棋、\s]|$)/g, '$1像');
}

/** 只有縮寫、代號意思的條目不算單字（例如 abbr.、[計]= …、aaaaa）。 */
function isRealEntry(word, translation) {
  if (!/^[A-Z]?[a-z]{4,5}$/.test(word) || !/[aeiouy]/i.test(word) || /(.)\1\1/i.test(word) || /^[xvi]+$/i.test(word)) return false;
  const lines = translation.split(/\\n|\n/).map((s) => s.trim()).filter(Boolean);
  return lines.some((s) => !/^(abbr\.|\[[^\]]*\]\s*\[?[=(（]|\(?=|=)/.test(s) && !/縮寫|缩写|缩略/.test(s));
}

const pools = { easy: [], normal: [], hard: [] };
const meanings = {};
const guessable = new Set();
let header = null;

for await (const r of readCsv(csvPath)) {
  if (!header) { header = r; continue; }
  const [word, , , translation, , collins, oxford, tag, bnc, frq, exchange] = r;
  if (word.length === 5 && isRealEntry(word, translation)) guessable.add(word.toLowerCase());
  // exchange 的格式是「代號:變化形」，例如 cake 的 s:cakes。
  if (/^[a-z]+$/.test(word)) {
    for (const [, form] of exchange.matchAll(/(?:^|\/)[spdi3rt]:([a-z]{5})(?=\/|$)/g)) guessable.add(form);
  }
  // 有些條目沒列變化形（例如 vlog），規則的 -s 自己補。
  if (/^[a-z]{3}[a-z]$/.test(word) && !/(?:[sxz]|[cs]h|[^aeiou]y)$/.test(word) && isRealEntry(`${word}s`, translation)
    && /(?:^|\\n|\n)\s*(?:n|v|vt|vi)\./.test(translation)) guessable.add(`${word}s`);
  if (!/^[a-z]{5}$/.test(word) || (!guessable.has(word) && !extra.has(word)) || BLOCK.has(word) || meanings[word]) continue;

  // exchange 裡的 0:xxx 代表這個字是 xxx 的變化形（複數、過去式…），原版也不拿這種當謎底。
  const lemma = exchange.match(/(?:^|\/)0:([^/]+)/)?.[1];
  const picked = extra.get(word);
  if (!picked && lemma && lemma !== word) continue;
  if (!picked && /人名|地名/.test(translation) && !collins) continue;

  const tags = new Set(tag.split(' '));
  const rank = Math.min(+frq || 1e9, +bnc || 1e9);
  const stars = +collins || 0;
  const taught = tags.has('cet4') || tags.has('cet6') || tags.has('ky') || stars >= 2;
  let pool = null;
  if (picked) pool = picked;
  else if (tags.has('zk') || tags.has('gk') || oxford === '1' || stars >= 4 || (taught && rank < 7000)) pool = 'easy';
  else if (taught || rank < 9000) pool = 'normal';
  else if ((tags.has('toefl') || tags.has('ielts') || tags.has('gre') || stars >= 1) && rank < 25000) pool = 'hard';
  if (!pool) continue;

  const zh = fixed.get(word) ?? shorten(translation);
  if (!zh) continue;
  pools[pool].push(word);
  meanings[word] = zh;
}

for (const list of Object.values(pools)) list.sort();
const answers = new Set(Object.values(pools).flat());
const missing = [...extra.keys()].filter((w) => !answers.has(w));
if (missing.length) console.warn('extra-answers.txt 裡有些字沒有用上（字典沒有釋義、不能猜，或在排除名單）：', missing.join(' '));
const unused = [...fixed.keys()].filter((w) => !answers.has(w));
if (unused.length) console.warn('meanings-fix.txt 裡有些字不是謎底：', unused.join(' '));
for (const w of answers) guessable.add(w);
const rest = [...guessable].filter((w) => !answers.has(w)).sort();

const banner = '// 由 tools/build-words.mjs 產生，請勿手動修改。資料來源與授權見 THIRD_PARTY.md。\n';
writeFileSync('data/words.js', `${banner}// 每個字固定 5 個字母，直接接在一起省空間。
const split = (s) => s.match(/.{5}/g);
export const POOLS = {
  easy: split('${pools.easy.join('')}'),
  normal: split('${pools.normal.join('')}'),
  hard: split('${pools.hard.join('')}'),
};
const VALID = new Set([...POOLS.easy, ...POOLS.normal, ...POOLS.hard, ...split('${rest.join('')}')]);
export const isWord = (w) => VALID.has(w);
`);
writeFileSync('data/meanings.js', `${banner}export default ${JSON.stringify(meanings)};\n`);
console.log({ easy: pools.easy.length, normal: pools.normal.length, hard: pools.hard.length, answers: answers.size, guessable: guessable.size });
