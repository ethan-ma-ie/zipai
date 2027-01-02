export const $ = (sel, root = document) => root.querySelector(sel);

/** 建立元素。文字一律走 textContent，所以玩家名字不會被當成 HTML。 */
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter((x) => x != null && x !== false));
  return el;
}

export const calm = matchMedia('(prefers-reduced-motion: reduce)');
/** 不需要播動畫：使用者要求減少動態，或分頁在背景（瀏覽器會暫停背景分頁的動畫）。 */
const still = () => calm.matches || document.hidden;
export const wait = (ms) => new Promise((r) => setTimeout(r, still() ? 0 : ms));

/** element.animate 的包裝。一定會在預定時間內結束：動畫被瀏覽器暫停或掉幀時，時間一到就直接跳到最後的樣子，不會卡在半路。 */
export function move(el, frames, opts) {
  // keep：這段是要讓人讀的字（提示、喊話），減少動態時也要停留一樣久，不然等於沒出現
  const { keep = false, ...o } = typeof opts === 'number' ? { duration: opts } : opts;
  if (keep ? document.hidden : still()) { o.duration = 1; o.delay = 0; }
  const limit = o.duration + (o.delay ?? 0) + 120;
  const anim = el.animate(frames, o);
  const timer = setTimeout(() => anim.finish(), limit);
  return anim.finished.catch(() => {}).finally(() => clearTimeout(timer));
}

export const store = {
  get(key, fallback = null, area = localStorage) {
    try { return JSON.parse(area.getItem(key)) ?? fallback; } catch { return fallback; }
  },
  set(key, value, area = localStorage) {
    try { if (value == null) area.removeItem(key); else area.setItem(key, JSON.stringify(value)); } catch { /* 無痕模式 */ }
  },
};
