// 喊話的文字與表情。送出的人先檢查一次（馬上回饋），莊家再檢查一次（以莊家為準）。不碰畫面，可以直接測試。

export const SAY_MAX = 30;

/** 表情圖檔在 img/emotes/。順序就是傳送時的代號，只能往後加。 */
export const EMOTES = ['joy', 'cool', 'think', 'shock', 'cry', 'huff', 'plead', 'sleep', 'like', 'clap', 'fire', 'party'];

/** 整理成一行、去掉看不見的字元、限制長度（以字計，不會把表情符號切一半）。 */
export const cleanSay = (raw) => (typeof raw === 'string'
  ? [...raw.slice(0, 400).replace(/\s+/g, ' ').replace(/\p{C}/gu, '').trim()].slice(0, SAY_MAX).join('').trim()
  : '');

// ── NG 字 ───────────────────────────────────────────────────
// 擋：髒話、性字眼、歧視字眼、叫人去死。
// 不擋：朋友間常見的輕微用語（靠北、笨蛋、白癡、damn、wtf 之類）。
// 要增減就改下面兩張表，改完跑 npm test，確認沒有誤擋正常的話。

/** 中文：去掉空白和標點後，出現在句子任何地方都算。一般詞語會用到的字要寫清楚前後文。 */
const NG_ZH = [
  /^[幹干肏]+$/, /[幹肏](你|妳|您|恁|拎|林娘|他媽|她媽|死你|爆你|破你)/, /干(你|妳|您)(娘|媽|妈|老)/,
  /[操草曹](你|妳|您|尼|泥|他)(媽|妈|馬|马|娘|全家|老|祖|逼|屄)/, /操(死|爆)?(你|妳|您)(?!作|場|场|心|的)/,
  /(他|你|妳|她|踏|塌)(媽|妈)的(?![生手家車车名電电話话朋包飯饭])/, /^(媽|妈)的/, /特(麼|么)的/,
  /(雞|鸡|機|机|積|基)(巴|掰)(?!士)/, /(雞|鸡)八(?!塊|块|隻|只|分|個|个|點|点)/, /g8|ㄐㄅ|ㄍㄋㄋ|ㄍㄋㄇ|ㄍㄢˋ?ㄋ/, /懶(叫|趴|较)|懒(叫|趴)/, /屌(你|妳|您)/, /老(二|2)(很|好)?(大|小|硬)/,
  /(傻|煞|沙|啥)(逼|屄|筆|笔|叉)/, /[屄]/, /臭(逼|婊)/, /婊子?/, /賤(人|貨|婢|逼)|贱(人|货|婢|逼)/, /破麻|妓女|蕩婦|荡妇/,
  /智障|腦殘|脑残|低能(?!量|耗|階|阶|見|见)|弱智|死殘障/,
  /(性|口|肛|乳)交(?!流|代|通|易|換|换|給|给|錯|错)/, /做愛(?!心|情|吃|玩)|做爱(?!心|情|吃|玩)|打炮|約炮|约炮|打手(槍|枪)|打(飛機|飞机)(?!場|场|票)/,
  /強姦|强奸|輪姦|轮奸|強暴|迷姦|姦(你|妳)|自慰|手淫|射精|精液|陰(莖|道|蒂|毛|唇)|阴(茎|道|蒂|毛|唇)|龜頭|龟头|屁眼|淫(蕩|荡|娃|水)/,
  /支那|黑鬼|尼哥|死(gay|同性|娘炮|人妖|甲)/,
  /(你|妳|您)?去死(?!角|海|背|守)|死全家|全家死|死(媽|妈)(?!寶|宝)|(媽|妈)死|去(自殺|自杀|跳樓|跳楼|上吊)|(自殺|自杀)(吧|啦|好)/,
];

/** 英文：一個字一個字比對，所以 class、Scunthorpe、rapper 這種剛好含到的不會中。 */
const NG_EN = [
  /fuck|fvck|phuck/, /^(mother)?f(u|c)?k(er|ers|in|ing|u|you|off)?$|^fuk|^fuq/, /^(bull|horse|dip|dog)?shit/, /^bi+(t|a?t)ch/, /^cunt/, /^twats?$/,
  /^nigg(a|ah|as|az|er|ers)$/, /^fag(s|got|gots|gy)?$/, /^(chink|gook|spic|kike|wetback|trann(y|ie)|dyke)s?$/, /^retard/,
  /^(ass|arse|butt)holes?$|^(dumb|jack)ass(es)?$/, /^dick(s|head|heads)?$/, /^(cock|cocks)$|^cocksuck/, /^puss(y|ies)$/, /^(whore|slut|skank)s?$|^slutty$/,
  /^rap(e|ed|es|ist|ists|ing)$/, /^(penis|penises|vagina|vaginas|dildos?|jizz|cum|cumming|milfs?|boobs?|tits|titties|boner|blowjobs?|handjobs?|orgasm|masturbat\w*)$/, /^porn/, /^wank/,
  /^kys$|^killyourself$/, /^(cnm|cnmb|nmsl|tmd|tnnd|gnn|ganniniang)$/,
];
const NG_RAW = /\bf[*#_.-]{1,3}c?k|\bsh[*#]t|\bb[*#]{1,2}t?ch|\bc[*#]nt|\bn[*#]gg|\bd[*#]ck\b|\bkill\s*(your|ur)\s*self|\bgo\s+die\b/;
const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i' };

export function isNG(raw) {
  // 全形轉半形、去掉重音和看不見的字元，免得換個寫法就繞過去
  const text = String(raw).normalize('NFKD').replace(/[\p{M}\p{C}]/gu, '').normalize('NFC').toLowerCase();
  if (NG_RAW.test(text)) return true;

  const dense = text.replace(/[\s\p{P}\p{S}]/gu, '');
  if (NG_ZH.some((re) => re.test(dense))) return true;

  // 夾在字母中間或開頭的數字、符號當字母看：sh1t、b!tch、$hit
  const plain = text.replace(/[013457@$!](?=[a-z])|(?<=[a-z])[013457@$](?![a-z])/g, (c) => LEET[c]);
  const words = [plain, text].flatMap((s) => s
    .replace(/(?<![a-z])(?:[a-z][\s\p{P}\p{S}]+){2,}[a-z](?![a-z])/gu, (m) => m.replace(/[^a-z]/g, '')) // f u c k、f.u.c.k
    .split(/[^a-z]+/));
  return words.some((w) => w && [w, w.replace(/(.)\1{2,}/g, '$1'), w.replace(/(.)\1{2,}/g, '$1$1')].some((x) => NG_EN.some((re) => re.test(x))));
}

/** 已經知道謎底的人不能把它講出來，拆開寫也不行。 */
export const spoils = (raw, answer) => String(raw).normalize('NFKC').toLowerCase().replace(/[^a-z]/g, '').includes(answer);
