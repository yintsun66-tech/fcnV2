// Spoken RFQ terms -> card fields, for the voice-input trial (phase 5). Rule-based on purpose: the
// vocabulary is small and fixed, every rule can be tested, and nothing leaves the browser for this
// step. Speech recognition is the separate, swappable part (voice-input.mjs).
//
// parseUtterance("輝達、特斯拉，六個月，執行價八十，KO一百 daily memory，KI六十五 EKI，求配息")
//   -> { fields: { tenorMonths: "6", strikePct: "80", koBarrierPct: "100", koType: "Daily Memory",
//                  kiBarrierPct: "65", barrierType: "EKI" },
//        target: "couponPaPct", underlyings: ["NVDA", "TSLA"], leftover: "", normalized: "…" }
//
// Recognisers differ in what they emit: browser engines tend to write digits and Traditional
// characters, Whisper often writes Simplified characters and spells letters out ("K O"). The
// keyword lists therefore carry both scripts, and spaced single letters are joined first.
//
// The stages run in a fixed order, and each blanks what it consumed (same length, so positions
// stay comparable):
//   1. underlying names and tickers -- before numerals, so 百度 or 百事 never become numbers;
//   2. the solve-for ("求") term;
//   3. a KI type with its level ("EKI 六十五"), then KI and KO types;
//   4. product and currency;
//   5. Chinese numerals to digits;
//   6. keyword + number pairs;
//   7. a bare tenor ("六個月", "一年半").

// Ticker -> spoken names. Longest names win where one contains another (美超微 before 超微).
// Homophones Whisper has written for a name are listed with it (李萊 for 禮來, 好事多 for 好市多).
const UNDERLYING_ALIASES = Object.freeze({
  NVDA: ["輝達", "辉达", "英偉達", "英伟达", "nvidia"],
  TSLA: ["特斯拉", "tesla"],
  AAPL: ["蘋果", "苹果", "apple"],
  MSFT: ["微軟", "微软", "microsoft"],
  GOOGL: ["谷歌", "google", "alphabet"],
  AMZN: ["亞馬遜", "亚马逊", "amazon"],
  META: ["meta", "meda", "臉書", "脸书", "facebook"],
  AMD: ["超微"],
  SMCI: ["美超微", "super micro", "supermicro"],
  TSM: ["台積電", "台积电", "tsmc"],
  AVGO: ["博通", "broadcom"],
  NFLX: ["網飛", "网飞", "奈飛", "奈飞", "netflix"],
  ORCL: ["甲骨文", "加股文", "oracle"],
  MU: ["美光", "micron"],
  INTC: ["英特爾", "英特尔", "intel"],
  QCOM: ["高通", "qualcomm"],
  PLTR: ["palantir", "帕蘭泰爾", "帕兰泰尔", "帕蘭提爾", "帕兰提尔"],
  COIN: ["coinbase"],
  MSTR: ["微策略", "為策略", "为策略", "microstrategy"],
  CRM: ["salesforce", "賽富時", "赛富时"],
  ADBE: ["adobe", "奧多比", "奥多比"],
  ARM: ["安謀", "安谋"],
  UBER: ["uber", "優步", "优步"],
  DIS: ["迪士尼", "disney"],
  NKE: ["耐吉", "耐克", "nike"],
  BA: ["波音", "boeing"],
  JPM: ["摩根大通", "jp morgan", "jpmorgan"],
  GS: ["高盛", "goldman sachs", "goldman"],
  MS: ["摩根士丹利", "morgan stanley"],
  BAC: ["美國銀行", "美国银行", "bank of america"],
  C: ["花旗", "citigroup"],
  LLY: ["禮來", "礼来", "李萊", "李来", "eli lilly", "lilly"],
  NVO: ["諾和諾德", "诺和诺德", "novo nordisk"],
  PFE: ["輝瑞", "辉瑞", "pfizer"],
  MRK: ["默克", "merck"],
  JNJ: ["嬌生", "娇生", "強生", "强生", "johnson & johnson", "johnson and johnson"],
  ABBV: ["艾伯維", "艾伯维", "abbvie"],
  UNH: ["聯合健康", "联合健康", "unitedhealth"],
  COST: ["好市多", "好事多", "開市客", "开市客", "costco"],
  WMT: ["沃爾瑪", "沃尔玛", "walmart"],
  KO: ["可口可樂", "可口可乐", "coca cola", "coca-cola"],
  PEP: ["百事", "pepsico", "pepsi"],
  MCD: ["麥當勞", "麦当劳", "mcdonald's", "mcdonalds"],
  SBUX: ["星巴克", "starbucks"],
  V: ["visa"],
  MA: ["萬事達", "万事达", "mastercard"],
  XOM: ["埃克森美孚", "埃克森", "exxon"],
  ASML: ["艾司摩爾", "艾司摩尔", "艾斯摩爾", "埃斯摩爾", "埃斯摩尔", "阿斯麥", "阿斯麦"],
  BABA: ["阿里巴巴", "alibaba"],
  JD: ["京東", "京东"],
  PDD: ["拼多多"],
  BIDU: ["百度", "baidu"],
  BHP: ["必和必拓", "必合必拓"],
  CSCO: ["思科", "cisco"],
  IBM: ["ibm"],
  DELL: ["戴爾", "戴尔", "dell"],
  MRVL: ["邁威爾", "迈威尔", "marvell"],
  AMAT: ["應用材料", "应用材料", "applied materials"],
  LRCX: ["科林研發", "科林研发", "lam research"],
  TXN: ["德州儀器", "德州仪器", "texas instruments"],
  ON: ["安森美"],
  SHOP: ["shopify"],
  SNOW: ["snowflake"],
  CRWD: ["crowdstrike"],
  PANW: ["palo alto"],
  HOOD: ["robinhood", "羅賓漢", "罗宾汉"],
  RIVN: ["rivian"]
});

// Letter groups that are words of this domain, never tickers, even when the exchange table has them.
const NOT_TICKERS = new Set([
  "FCN", "FCM", "DAC", "KO", "KI", "EKI", "AKI", "DM", "NC", "NONE", "NO", "NOTE", "PRICE", "UP", "FRONT",
  "UPFRONT", "DAILY", "MEMORY", "PERIOD", "END", "STRIKE", "COUPON", "TENOR", "KNOCK", "IN", "OUT", "OK",
  "USD", "JPY", "EUR", "HKD", "CNH", "CNY", "CAD", "GBP", "AUD", "ZAR", "THE", "AND", "OR", "TO", "IS",
  "PA", "PCT", "PERCENT", "MONTH", "MONTHS", "YEAR", "YEARS", "EUROPEAN", "AMERICAN", "GUARANTEE",
  "GUARANTEED", "AT", "OF", "ON", "IT", "A", "I"
]);

// Spoken target words -> the price term "求" asks the issuers for.
const TARGET_WORDS = [
  ["年化收益率", "couponPaPct"], ["年化收益", "couponPaPct"], ["收益率", "couponPaPct"], ["年化", "couponPaPct"],
  ["配息率", "couponPaPct"], ["配息", "couponPaPct"], ["票息", "couponPaPct"], ["利率", "couponPaPct"], ["coupon", "couponPaPct"],
  ["執行價", "strikePct"], ["执行价", "strikePct"], ["履約價", "strikePct"], ["履约价", "strikePct"], ["strike", "strikePct"],
  ["提前出場價", "koBarrierPct"], ["提前出场价", "koBarrierPct"], ["提前出場", "koBarrierPct"], ["提前出场", "koBarrierPct"], ["ko", "koBarrierPct"],
  ["觸及生效價", "kiBarrierPct"], ["触及生效价", "kiBarrierPct"], ["觸及生效", "kiBarrierPct"], ["触及生效", "kiBarrierPct"], ["ki", "kiBarrierPct"],
  ["upfront", "upfrontOrNotePricePct"], ["up front", "upfrontOrNotePricePct"], ["前收", "upfrontOrNotePricePct"],
  ["手收", "upfrontOrNotePricePct"], ["note price", "upfrontOrNotePricePct"], ["價格", "upfrontOrNotePricePct"],
  ["价格", "upfrontOrNotePricePct"], ["price", "upfrontOrNotePricePct"]
];

const BARRIER_WORDS = [
  ["無ki", "NONE"], ["无ki", "NONE"], ["沒有ki", "NONE"], ["没有ki", "NONE"], ["不要ki", "NONE"], ["不設ki", "NONE"],
  ["不设ki", "NONE"], ["no ki", "NONE"], ["ki沒有", "NONE"], ["ki没有", "NONE"], ["ki none", "NONE"], ["none", "NONE"],
  ["eki", "EKI"], ["歐式", "EKI"], ["欧式", "EKI"], ["european", "EKI"],
  ["aki", "AKI"], ["美式", "AKI"], ["american", "AKI"]
];

const KO_TYPE_WORDS = [
  ["period end memory", "Period End Memory"], ["期末記憶", "Period End Memory"], ["期末记忆", "Period End Memory"],
  ["daily memory", "Daily Memory"], ["每日記憶", "Daily Memory"], ["每日记忆", "Daily Memory"], ["記憶型", "Daily Memory"],
  ["记忆型", "Daily Memory"], ["memory", "Daily Memory"], ["dm", "Daily Memory"],
  ["period end", "Period End"], ["期末", "Period End"], ["daily", "Daily"], ["每日", "Daily"]
];

const PRODUCT_WORDS = [["fcn", "FCN"], ["fcm", "FCN"], ["dac", "DAC"]];

const CURRENCY_WORDS = [
  ["美元", "USD"], ["美金", "USD"], ["usd", "USD"],
  ["日圓", "JPY"], ["日圆", "JPY"], ["日元", "JPY"], ["日幣", "JPY"], ["日币", "JPY"], ["jpy", "JPY"],
  ["歐元", "EUR"], ["欧元", "EUR"], ["eur", "EUR"],
  ["港幣", "HKD"], ["港币", "HKD"], ["港元", "HKD"], ["hkd", "HKD"],
  ["離岸人民幣", "CNH"], ["离岸人民币", "CNH"], ["人民幣", "CNH"], ["人民币", "CNH"], ["cnh", "CNH"], ["cny", "CNH"],
  ["加幣", "CAD"], ["加币", "CAD"], ["加元", "CAD"], ["cad", "CAD"],
  ["英鎊", "GBP"], ["英镑", "GBP"], ["gbp", "GBP"],
  ["澳幣", "AUD"], ["澳币", "AUD"], ["澳元", "AUD"], ["aud", "AUD"],
  ["南非幣", "ZAR"], ["南非币", "ZAR"], ["蘭特", "ZAR"], ["兰特", "ZAR"], ["zar", "ZAR"]
];

// Keyword -> the field its number fills. Longest first within the one alternation, so 保證配息 is
// read as the guarantee and 執行價格 as the strike, never as 配息 or 價格.
const NUMBER_KEYWORDS = [
  ["保證配息期間", "guaranteedPeriodsMonths"], ["保证配息期间", "guaranteedPeriodsMonths"], ["保證配息", "guaranteedPeriodsMonths"],
  ["保证配息", "guaranteedPeriodsMonths"], ["保證期間", "guaranteedPeriodsMonths"], ["保证期间", "guaranteedPeriodsMonths"],
  ["保證", "guaranteedPeriodsMonths"], ["保证", "guaranteedPeriodsMonths"], ["保息", "guaranteedPeriodsMonths"],
  ["guaranteed", "guaranteedPeriodsMonths"], ["guarantee", "guaranteedPeriodsMonths"], ["nc", "guaranteedPeriodsMonths"],
  ["執行價格", "strikePct"], ["执行价格", "strikePct"], ["執行價", "strikePct"], ["执行价", "strikePct"],
  ["履約價", "strikePct"], ["履约价", "strikePct"], ["行使價", "strikePct"], ["行使价", "strikePct"], ["strike", "strikePct"],
  ["提前出場價", "koBarrierPct"], ["提前出场价", "koBarrierPct"], ["提前出場", "koBarrierPct"], ["提前出场", "koBarrierPct"],
  ["出場價", "koBarrierPct"], ["出场价", "koBarrierPct"], ["敲出", "koBarrierPct"], ["knock out", "koBarrierPct"],
  ["knockout", "koBarrierPct"], ["ko", "koBarrierPct"],
  ["觸及生效價", "kiBarrierPct"], ["触及生效价", "kiBarrierPct"], ["觸及生效", "kiBarrierPct"], ["触及生效", "kiBarrierPct"],
  ["敲入", "kiBarrierPct"], ["knock in", "kiBarrierPct"], ["knockin", "kiBarrierPct"], ["ki", "kiBarrierPct"],
  ["年化收益率", "couponPaPct"], ["年化收益", "couponPaPct"], ["收益率", "couponPaPct"], ["配息率", "couponPaPct"],
  ["年化", "couponPaPct"], ["配息", "couponPaPct"], ["票息", "couponPaPct"], ["利率", "couponPaPct"], ["coupon", "couponPaPct"],
  ["upfront", "upfrontOrNotePricePct"], ["up front", "upfrontOrNotePricePct"], ["前收", "upfrontOrNotePricePct"],
  ["手收", "upfrontOrNotePricePct"], ["note price", "upfrontOrNotePricePct"], ["發行價格", "upfrontOrNotePricePct"],
  ["发行价格", "upfrontOrNotePricePct"], ["發行價", "upfrontOrNotePricePct"], ["发行价", "upfrontOrNotePricePct"],
  ["價格", "upfrontOrNotePricePct"], ["价格", "upfrontOrNotePricePct"], ["price", "upfrontOrNotePricePct"],
  ["期間", "tenorMonths"], ["期间", "tenorMonths"], ["天期", "tenorMonths"], ["年期", "tenorMonths"], ["為期", "tenorMonths"],
  ["为期", "tenorMonths"], ["tenor", "tenorMonths"]
];

// Connective words allowed between a keyword and its number: "執行價是八十", "KO 設在 100".
const LINK = "(?:\\s|[:：=是為为設设在到改成變变約约大概用的]|改成|調到|调到|換成|换成)*";
const NUMBER = "(\\d+(?:\\.\\d+)?)";
const MONTH_UNIT = "(?:個月|个月|月|期|months?)";

const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
const isAsciiWord = value => /^[a-z0-9 .&'-]+$/u.test(value);

// One alternation over the given words, longest first; ASCII words must not touch other letters.
function alternation(words) {
  const sorted = [...words].sort((a, b) => b.length - a.length);
  return sorted.map(word => (isAsciiWord(word) ? `(?<![a-z])${escapeRegExp(word)}(?![a-z])` : escapeRegExp(word))).join("|");
}

function blank(text, start, end) {
  return text.slice(0, start) + " ".repeat(end - start) + text.slice(end);
}

// Whisper's habits on short clips: a sign-off it invents after trailing silence, and homophones of
// this vocabulary (技藝 for 記憶, 佩希 for 配息). Measured with synthetic speech on 2026-10-22.
const HALLUCINATIONS = /(?:謝謝|谢谢|感謝|感谢)(?:收看|觀看|观看|聆聽|聆听|大家)|(?:字幕|請不吝|请不吝|訂閱|订阅).*$/gu;
const HOMOPHONES = [
  [/技藝|技艺|記意|纪意|紀憶/gu, "記憶"],
  [/佩希|佩西|配希|配西|沛希|配席|配习|配習/gu, "配息"],
  // 資金價 for 執行價 was reported by a user on 2026-10-22.
  [/資金價|资金价|直行價|直行价/gu, "執行價"]
];
const SPOKEN_NUMERAL = "[零〇一二兩两三四五六七八九十百\\d]";

// Full-width forms to ASCII, lower case, "百分之八十" to "八十%", spelled-out letters joined
// ("N V D A" -> "nvda", "k.o." -> "ko"), and the recogniser slips above repaired.
export function normalizeTranscript(raw) {
  let text = String(raw ?? "").normalize("NFKC").toLowerCase().replace(/�/gu, " ");
  text = text.replace(HALLUCINATIONS, " ");
  for (const [pattern, replacement] of HOMOPHONES) text = text.replace(pattern, replacement);
  // Spaces between Chinese characters are the recogniser's, not the speaker's; punctuation, which
  // does separate clauses ("九十八，九個月"), becomes a space only after this.
  text = text.replace(/(\p{Script=Han})\s+(?=\p{Script=Han})/gu, "$1");
  // A ticker said letter by letter comes back as "N V D A", "N.V.D.A." or "N-V-D-A". Joined before
  // punctuation turns into spaces, so the 、 in "N V D A、T S L A" still separates the two tickers.
  text = text.replace(/(?<![a-z])[a-z](?:[\s.-]+[a-z])+(?![a-z])\.?/gu, match => match.replace(/[\s.-]+/gu, ""));
  text = text.replace(/[，,。、；;！!？?]/gu, " ");
  // No spaces between Chinese and Latin or digits, so "沒有 KI" reads like "沒有KI" and "KO 一百"
  // like "KO一百". Spaces between Latin words ("daily memory") stay.
  text = text.replace(/(\p{Script=Han})\s+(?=[a-z0-9])/gu, "$1").replace(/([a-z0-9%])\s+(?=\p{Script=Han})/gu, "$1");
  // "E KI" after a level comes out as 一KI (or 依, 伊, 易), "A KI" as 欸KI: "七十一KI" is 70 EKI.
  text = text.replace(new RegExp(`(${SPOKEN_NUMERAL})[一依伊易]ki(?![a-z])`, "gu"), "$1 eki");
  text = text.replace(/[欸诶]ki(?![a-z])/gu, " aki");
  // 十 straight after a term comes back as its homophone 時 (or 實, 石): "配息時" is 配息十 and
  // "配息時二" 配息十二. Seen twice in the synthetic-speech runs.
  text = text.replace(/(配息|收益率|年化|票息|執行價|执行价|期間|期间|保證|保证|手收|upfront|ko|ki)(?:是)?[時时實实石]/gu, "$1十");
  // "手收或 upfront 2%" read straight off the guide: either word names the same term.
  text = text.replace(/手收(?:或|or)up ?front|up ?front(?:或|or)手收/gu, "upfront");
  text = text.replace(/百分之([零〇一二兩两三四五六七八九十百點点\d.]+)/gu, "$1%");
  text = text.replace(/趴/gu, "%");
  return text;
}

const DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 兩: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const UNITS = { 十: 10, 百: 100, 千: 1000 };

// "一百零二" -> 102, "九十八" -> 98, "一百二" -> 120, "八五" -> 85, "十二點五" -> 12.5.
export function chineseNumeral(value) {
  const [integerPart, fractionPart] = value.split(/[點点]/u);
  let number;
  if (![...integerPart].some(character => character in UNITS)) {
    number = Number([...integerPart].map(character => DIGITS[character]).join("") || "0");
  } else {
    const characters = [...integerPart];
    let total = 0;
    let current = 0;
    characters.forEach((character, position) => {
      if (character in UNITS) {
        total += (current || 1) * UNITS[character];
        current = 0;
        return;
      }
      current = DIGITS[character];
      // A final digit straight after 百 or 千 is shorthand for the next unit down: 一百二 = 120.
      const previous = characters[position - 1];
      if (position === characters.length - 1 && UNITS[previous] >= 100 && current !== 0) current *= UNITS[previous] / 10;
    });
    number = total + current;
  }
  if (fractionPart) number = Number(`${number}.${[...fractionPart].map(character => DIGITS[character]).join("")}`);
  return number;
}

function convertNumerals(text) {
  return text.replace(/[零〇一二兩两三四五六七八九十百千]+(?:[點点][零〇一二兩两三四五六七八九]+)?/gu, match => {
    // A lone 一 or 兩 inside words such as 一下 or 兩個 is still a number; that is harmless here.
    return String(chineseNumeral(match));
  });
}

function formatNumber(value) {
  return String(Number(value));
}

// Collects every match of a word table, blanking each; returns [{ value, index }].
function takeWords(state, table) {
  const lookup = new Map(table.map(([word, value]) => [word, value]));
  const pattern = new RegExp(alternation(table.map(([word]) => word)), "gu");
  const found = [...state.text.matchAll(pattern)].map(match => ({ value: lookup.get(match[0]), index: match.index, length: match[0].length }));
  for (const { index, length } of found) state.text = blank(state.text, index, index + length);
  return found;
}

// The underlyings this desk asks for most, most popular first (an estimate; reorder or extend it as
// demand shifts). It breaks ties when letters said slowly split into groups that are tickers in their
// own right: "SP CX" is read as SPCX, more popular than SP or CX, not as those two.
export const POPULAR_TICKERS = Object.freeze([
  "NVDA", "TSLA", "AAPL", "MSFT", "AMZN", "META", "GOOGL", "AVGO", "TSM", "AMD", "PLTR", "NFLX", "SPCX",
  "SMCI", "HOOD", "COIN", "MSTR", "MU", "ORCL", "ARM", "INTC", "QCOM", "UBER", "CRM", "ADBE", "ASML", "SHOP",
  "SNOW", "CRWD", "PANW", "RIVN", "BABA", "PDD", "JD", "BIDU", "LLY", "NVO", "UNH", "JPM", "GS",
  "MS", "BAC", "V", "MA", "COST", "WMT", "DIS", "NKE", "BA", "XOM"
]);
const POPULARITY = new Map(POPULAR_TICKERS.map((ticker, rank) => [ticker, rank]));
const popularity = ticker => POPULARITY.get(ticker) ?? Number.POSITIVE_INFINITY;

// The tickers of the named companies above, and of the popular list, count as known even without
// the exchange table, since users are told to say the ticker ("N V D A") rather than an English
// name they may mispronounce.
const BUILTIN_TICKERS = new Set([...Object.keys(UNDERLYING_ALIASES), ...POPULAR_TICKERS]);
const SPLITTABLE_TICKERS = [...BUILTIN_TICKERS].filter(ticker => ticker.length >= 2 && !NOT_TICKERS.has(ticker));

// "NVDATSLA" -> ["NVDA", "TSLA"], or null when the letters do not split wholly into built-in tickers.
function splitIntoTickers(letters) {
  const ways = [[]];
  for (let end = 1; end <= letters.length; end += 1) {
    ways[end] = null;
    for (const ticker of SPLITTABLE_TICKERS) {
      const start = end - ticker.length;
      if (start >= 0 && ways[start] && letters.slice(start, end) === ticker) {
        ways[end] = [...ways[start], ticker];
        break;
      }
    }
  }
  return ways[letters.length];
}

function takeUnderlyings(state, knownTickers) {
  const aliasTable = Object.entries(UNDERLYING_ALIASES).flatMap(([ticker, names]) => names.map(name => [name, ticker]));
  const found = takeWords(state, aliasTable);
  // Letters said slowly come back as groups ("sp cx" for SPCX). Neighbouring groups that together
  // make a ticker more popular than every group alone are read as that one ticker; "nvda tsla" or
  // "amd mu" stay two, since no popular ticker is made of them.
  for (const run of [...state.text.matchAll(/(?<![a-z])[a-z]{1,4}(?:\s+[a-z]{1,4})+(?![a-z])/gu)]) {
    const words = [...run[0].matchAll(/[a-z]+/gu)];
    let first = 0;
    while (first < words.length) {
      let next = first + 1;
      for (let last = Math.min(words.length, first + 4); last > first + 1; last -= 1) {
        const group = words.slice(first, last);
        const ticker = group.map(word => word[0]).join("").toUpperCase();
        if (ticker.length > 5 || popularity(ticker) >= Math.min(...group.map(word => popularity(word[0].toUpperCase())))) continue;
        const start = run.index + group[0].index;
        const end = run.index + group[group.length - 1].index + group[group.length - 1][0].length;
        found.push({ value: ticker, index: start });
        state.text = blank(state.text, start, end);
        next = last;
        break;
      }
      first = next;
    }
  }
  // Bare tickers ("nvda", "tsla"): the built-in ones, and any other the exchange table knows.
  for (const match of state.text.matchAll(/(?<![a-z])[a-z]{2,5}(?![a-z])/gu)) {
    const ticker = match[0].toUpperCase();
    if (NOT_TICKERS.has(ticker) || !(BUILTIN_TICKERS.has(ticker) || knownTickers?.has(ticker))) continue;
    found.push({ value: ticker, index: match.index });
    state.text = blank(state.text, match.index, match.index + match[0].length);
  }
  // Two tickers spelled without a pause run together ("nvdatsla"). A run that splits wholly into
  // built-in tickers is taken as those; only the short built-in list is used, so an ordinary word
  // does not split into exchange-table tickers by chance.
  for (const match of state.text.matchAll(/(?<![a-z])[a-z]{4,15}(?![a-z])/gu)) {
    const parts = splitIntoTickers(match[0].toUpperCase());
    if (!parts || parts.length < 2) continue;
    let offset = match.index;
    for (const part of parts) {
      found.push({ value: part, index: offset });
      offset += part.length;
    }
    state.text = blank(state.text, match.index, match.index + match[0].length);
  }
  const ordered = found.sort((a, b) => a.index - b.index).map(entry => entry.value);
  return [...new Set(ordered)];
}

// "求配息", "配息用求的", "配息求值".
function takeTarget(state) {
  const words = alternation(TARGET_WORDS.map(([word]) => word));
  const lookup = new Map(TARGET_WORDS);
  const before = new RegExp(`求(?:值|一下)?\\s*(?:的)?\\s*(${words})`, "u");
  const after = new RegExp(`(${words})\\s*(?:用|要)?\\s*求(?:值|的)?`, "u");
  for (const pattern of [before, after]) {
    const match = pattern.exec(state.text);
    if (!match) continue;
    state.text = blank(state.text, match.index, match.index + match[0].length);
    return lookup.get(match[1]) ?? null;
  }
  return null;
}

// Below this, a figure said for Upfront is the fee, not the price: 手收 2% is a price of 98. Note
// prices sit near 100, fees at a few percent, so the two never meet.
const UPFRONT_FEE_BELOW = 50;

function takeKeywordNumbers(state, fields, notes) {
  const lookup = new Map(NUMBER_KEYWORDS);
  const pattern = new RegExp(`(${alternation(NUMBER_KEYWORDS.map(([word]) => word))})${LINK}${NUMBER}\\s*(%|${MONTH_UNIT}|年半|年)?`, "gu");
  const consumed = [];
  for (const match of state.text.matchAll(pattern)) {
    const field = lookup.get(match[1]);
    const unit = match[3] ?? "";
    let value = Number(match[2]);
    if (field === "tenorMonths" && unit.startsWith("年")) value = value * 12 + (unit === "年半" ? 6 : 0);
    if (fields[field] === undefined) {
      if (field === "upfrontOrNotePricePct" && value < UPFRONT_FEE_BELOW) {
        const price = Math.round((100 - value) * 1e6) / 1e6;
        notes.push(`手收 ${formatNumber(value)}% 已換算為 Upfront ${formatNumber(price)}%。`);
        value = price;
      }
      fields[field] = formatNumber(value);
    }
    consumed.push([match.index, match.index + match[0].length]);
  }
  for (const [start, end] of consumed) state.text = blank(state.text, start, end);
}

// "EKI 六十五": a KI type followed by a level sets both. Runs before the plain type words, while the
// numerals are still Chinese. A figure followed by a month or year unit is a tenor, not a level:
// in "KI 六十五 AKI，九個月" the 九 belongs to 九個月.
const SPOKEN_NUMBER = "[零〇一二兩两三四五六七八九十百千]+(?:[點点][零〇一二兩两三四五六七八九]+)?|\\d+(?:\\.\\d+)?";
const BARRIER_LEVEL_WORDS = [["eki", "EKI"], ["歐式", "EKI"], ["欧式", "EKI"], ["aki", "AKI"], ["美式", "AKI"]];

function takeBarrierLevel(state, fields) {
  const lookup = new Map(BARRIER_LEVEL_WORDS);
  const pattern = new RegExp(`(${alternation(BARRIER_LEVEL_WORDS.map(([word]) => word))})${LINK}(${SPOKEN_NUMBER})(?!\\s*(?:個月|个月|月|期|年|[零〇一二兩两三四五六七八九十百千\\d]))\\s*%?`, "gu");
  for (const match of [...state.text.matchAll(pattern)]) {
    if (fields.kiBarrierPct === undefined) {
      fields.barrierType = lookup.get(match[1]);
      fields.kiBarrierPct = formatNumber(/^\d/u.test(match[2]) ? Number(match[2]) : chineseNumeral(match[2]));
    }
    state.text = blank(state.text, match.index, match.index + match[0].length);
  }
}

// A tenor said without a keyword: "六個月" (after numerals: "6個月"), "一年半", "半年", "兩年".
function takeBareTenor(state, fields) {
  const patterns = [
    [/(\d+(?:\.\d+)?)\s*年半/u, match => Number(match[1]) * 12 + 6],
    [/(\d+(?:\.\d+)?)\s*年(?!期)/u, match => Number(match[1]) * 12],
    [/半年/u, () => 6],
    [new RegExp(`(\\d+)\\s*(?:個月|个月|months?)`, "u"), match => Number(match[1])]
  ];
  for (const [pattern, toMonths] of patterns) {
    const match = pattern.exec(state.text);
    if (!match) continue;
    if (fields.tenorMonths === undefined) fields.tenorMonths = formatNumber(toMonths(match));
    state.text = blank(state.text, match.index, match.index + match[0].length);
    return;
  }
}

const FILLER = /[\s%:：=]|的|是|為|为|設|设|在|到|跟|和|與|与|還有|还有|然後|然后|標的|标的|連結|连结|商品|幣別|币别|本金|這張|这张|我要|我想|幫我|帮我|詢價|询价|報價|报价|一下|改成|換成|换成|調到|调到|類型|类型|嗯|呃|好|張|张|卡|請|请|用/gu;

// The personal lexicon (ADR 0090): one account's "heard -> meant" pairs, applied before anything
// else so they win over the shared repairs. One pass, longest "heard" first, so a replacement is
// never itself replaced. Returns the text and the pairs that matched.
function applyLexicon(text, lexicon) {
  const entries = (Array.isArray(lexicon) ? lexicon : [])
    .map(entry => ({ heard: String(entry?.heard ?? "").normalize("NFKC").toLowerCase().trim(), meant: String(entry?.meant ?? "").normalize("NFKC").trim() }))
    .filter(entry => entry.heard && entry.meant)
    .sort((a, b) => b.heard.length - a.heard.length);
  if (!entries.length) return { text, applied: [] };
  const byHeard = new Map(entries.map(entry => [entry.heard, entry.meant]));
  const pattern = new RegExp(entries.map(entry => escapeRegExp(entry.heard)).join("|"), "gu");
  const applied = new Map();
  const replaced = text.replace(pattern, heard => {
    applied.set(heard, byHeard.get(heard));
    return ` ${byHeard.get(heard).toLowerCase()} `;
  });
  return { text: replaced, applied: [...applied].map(([heard, meant]) => ({ heard, meant })) };
}

// The utterance as card fields. `knownTickers` (a Set of upper-case tickers, from the exchange
// table) lets a bare ticker such as "NVDA" count; without it only the named aliases do. `lexicon`
// is the speaker's personal "heard -> meant" list.
export function parseUtterance(raw, { knownTickers = null, lexicon = null } = {}) {
  const personal = applyLexicon(String(raw ?? "").normalize("NFKC").toLowerCase(), lexicon);
  const normalized = normalizeTranscript(personal.text);
  const state = { text: normalized };
  const fields = {};
  const notes = [];

  const underlyings = takeUnderlyings(state, knownTickers);
  const target = takeTarget(state);

  takeBarrierLevel(state, fields);
  const barrier = takeWords(state, BARRIER_WORDS);
  if (barrier.length) fields.barrierType = barrier[barrier.length - 1].value;
  const koType = takeWords(state, KO_TYPE_WORDS);
  if (koType.length) fields.koType = koType[koType.length - 1].value;
  const product = takeWords(state, PRODUCT_WORDS);
  if (product.length) fields.product = product[product.length - 1].value;
  const currency = takeWords(state, CURRENCY_WORDS);
  if (currency.length) fields.currency = currency[currency.length - 1].value;

  state.text = convertNumerals(state.text);
  takeKeywordNumbers(state, fields, notes);
  takeBareTenor(state, fields);

  const leftover = state.text.replace(FILLER, " ").replace(/\s+/gu, " ").trim();
  for (const { heard, meant } of personal.applied) notes.push(`依你的用語：「${heard}」→「${meant}」。`);
  return { fields, target, underlyings: underlyings.length ? underlyings : null, leftover, notes, normalized, lexiconApplied: personal.applied };
}

// ----- learning a personal lexicon from the user's own corrections (ADR 0090) -----

const MAX_LEARNED = 3;
const NUMERAL_CHARACTER = /[\d零〇一二兩两三四五六七八九十百千點点.%]/u;
const isHanWord = character => /\p{Script=Han}/u.test(character) && !NUMERAL_CHARACTER.test(character);

function prepareForLearning(text) {
  return String(text ?? "").normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
}

// Changed regions between two unit lists, from their longest common subsequence:
// [{ before: [start, end), after: [start, end) }].
function changedRegions(before, after) {
  const rows = before.length + 1;
  const columns = after.length + 1;
  const lengths = Array.from({ length: rows }, () => new Uint16Array(columns));
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      lengths[i][j] = before[i] === after[j] ? lengths[i + 1][j + 1] + 1 : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
    }
  }
  const regions = [];
  let i = 0;
  let j = 0;
  let open = null;
  const close = () => { if (open) { open.before[1] = i; open.after[1] = j; regions.push(open); open = null; } };
  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && before[i] === after[j]) {
      close();
      i += 1;
      j += 1;
    } else {
      open ??= { before: [i, i], after: [j, j] };
      if (j < after.length && (i === before.length || lengths[i][j + 1] >= lengths[i + 1][j])) j += 1;
      else i += 1;
    }
  }
  close();
  return regions;
}

const sameMeaning = (a, b) => JSON.stringify([a.fields, a.target, a.underlyings]) === JSON.stringify([b.fields, b.target, b.underlyings]);

// What to remember when a user corrects the recogniser's text and applies the card: the pairs that
// turn the recognised text into the corrected one. Conservative on purpose; it learns nothing when
// - the correction does not change what the card gets;
// - a change only adds, only removes, or touches numbers, punctuation or spacing;
// - more than three places changed (a rewrite, not a mishearing);
// - the pairs, applied to the recognised text, do not give exactly the corrected card.
// A changed span is widened to whole Latin words and, for Chinese, to three characters where its
// unchanged neighbours allow, so 資金→執行 is kept as 資金價→執行價.
export function learnCorrections(recognized, edited, options = {}) {
  // Units, not characters: a run of Latin letters or digits is one unit (a ticker or a number is
  // replaced whole, never split on a shared letter), every other character is one.
  const units = text => prepareForLearning(text).match(/[a-z0-9]+|[\s\S]/gu) ?? [];
  const before = units(recognized);
  const after = units(edited);
  if (!before.length || !after.length || before.length > 200 || after.length > 200) return [];
  if (before.join("") === after.join("")) return [];
  const plain = { knownTickers: options.knownTickers ?? null };
  const editedParse = parseUtterance(edited, plain);
  if (sameMeaning(parseUtterance(recognized, plain), editedParse)) return [];

  const pairs = [];
  for (const region of changedRegions(before, after)) {
    let [b0, b1] = region.before;
    let [a0, a1] = region.after;
    const removed = before.slice(b0, b1).join("");
    const added = after.slice(a0, a1).join("");
    if (!removed.trim() || !added.trim()) continue;
    if (NUMERAL_CHARACTER.test(removed) || NUMERAL_CHARACTER.test(added)) continue;
    if (!/\p{L}/u.test(removed) || !/\p{L}/u.test(added)) continue;
    const sameAt = (bi, ai) => bi >= 0 && ai >= 0 && bi < before.length && ai < after.length && before[bi] === after[ai];
    const length = () => before.slice(b0, b1).join("").length;
    // Chinese: up to three characters, right side first.
    for (let step = 0; step < 2 && length() < 3 && sameAt(b1, a1) && isHanWord(before[b1]); step += 1) { b1 += 1; a1 += 1; }
    for (let step = 0; step < 2 && length() < 3 && sameAt(b0 - 1, a0 - 1) && isHanWord(before[b0 - 1]); step += 1) { b0 -= 1; a0 -= 1; }
    const heard = before.slice(b0, b1).join("").trim();
    // A phrase the parser already understands (a ticker, a name, a term) is real vocabulary: learning
    // TSLA -> AAPL would turn every genuine TSLA into AAPL. Only unknown phrases are learned.
    if (!isEmptyParse(parseUtterance(heard, plain))) continue;
    const lowerMeant = after.slice(a0, a1).join("").trim();
    // A ticker reads better as one: "nvda" is kept as NVDA.
    const meant = /^[a-z]{1,5}$/u.test(lowerMeant) ? lowerMeant.toUpperCase() : lowerMeant;
    if ([...heard].length < 2 || [...heard].length > 12 || [...meant].length < 1 || [...meant].length > 16) continue;
    if (!pairs.some(pair => pair.heard === heard)) pairs.push({ heard, meant });
  }
  if (!pairs.length || pairs.length > MAX_LEARNED) return [];
  return sameMeaning(parseUtterance(recognized, { ...plain, lexicon: pairs }), editedParse) ? pairs : [];
}

const TAIL_SECONDS = 1.2;
const isEmptyParse = parsed => !Object.keys(parsed.fields).length && !parsed.target && !parsed.underlyings;

// Whisper's segments -> the text to parse. On short clips Whisper invents a closing segment over the
// trailing silence ("拜拜", "字幕志願者…", "MING PAO TORONTO"): in the 2026-10-22 synthetic-speech
// run every such segment came after the first, was decoded at a raised temperature or began in the
// clip's last 1.2 s, and held nothing this parser can use. A later segment is dropped only when all
// of that holds, so a real closing "求配息" always stays. Returns { text, dropped }.
export function selectSegments(segments, audioSeconds, options = {}) {
  const kept = [];
  const dropped = [];
  (Array.isArray(segments) ? segments : []).forEach((segment, index) => {
    const text = String(segment?.text ?? "").trim();
    if (!text) return;
    if (index > 0) {
      const raised = Number(segment.temperature) > 0;
      const inTail = Number.isFinite(audioSeconds) && Number(segment.start) >= audioSeconds - TAIL_SECONDS;
      if ((raised || inTail) && isEmptyParse(parseUtterance(text, options))) {
        dropped.push(text);
        return;
      }
    }
    kept.push(text);
  });
  return { text: kept.join(" "), dropped };
}

// The card's fields in the order the card shows them, for previews of what speech will change.
export const CARD_FIELDS = Object.freeze(["product", "currency", "underlyings", "tenorMonths", "guaranteedPeriodsMonths", "strikePct",
  "koBarrierPct", "koType", "kiBarrierPct", "barrierType", "couponPaPct", "upfrontOrNotePricePct", "target"]);

// The fields whose value differs between two versions of a card, in card order.
export function changedFields(before, after) {
  return CARD_FIELDS.filter(field => JSON.stringify(before[field] ?? null) !== JSON.stringify(after[field] ?? null));
}

const NUMERIC_FIELDS = ["tenorMonths", "guaranteedPeriodsMonths", "strikePct", "koBarrierPct", "couponPaPct", "upfrontOrNotePricePct", "kiBarrierPct"];

// Applies a parse to one card, through the card model's own rules (passed in, so this module stays
// free of imports): a stated barrier type goes through setBarrierType, "求" through setTarget, and
// a number said for the current target releases that target. A KO type is set only when said;
// fillVoiceDefaults sets Daily Memory when it was not. Returns { trade, notes }.
export function applyUtterance(trade, parsed, { setTarget, setBarrierType, normalizeUnderlying, lookup = null, maxUnderlyings = 5 }) {
  let next = { ...trade, underlyings: [...trade.underlyings] };
  const notes = [...(parsed.notes ?? [])];
  const { fields } = parsed;
  if (fields.product) next.product = fields.product;
  if (fields.currency) next.currency = fields.currency;
  if (fields.koType) next.koType = fields.koType;
  for (const field of NUMERIC_FIELDS) {
    if (fields[field] !== undefined) next[field] = fields[field];
  }
  if (fields.barrierType) {
    next = setBarrierType(next, fields.barrierType);
    if (fields.barrierType === "NONE" && fields.kiBarrierPct !== undefined) notes.push("說了不要 KI，KI 數值已清除。");
  } else if (fields.kiBarrierPct !== undefined && next.barrierType === "NONE") {
    next = setBarrierType(next, "EKI");
    next.kiBarrierPct = fields.kiBarrierPct;
    notes.push("沒有說 KI 類型，已設為 EKI，請確認。");
  }
  if (parsed.target) {
    next = setTarget(next, parsed.target);
  } else if (next.target && fields[next.target] !== undefined) {
    notes.push("原本的求值欄位填了數字，請重新選擇要「求」的欄位。");
    next.target = null;
  }
  if (parsed.underlyings) {
    const codes = [...new Set(parsed.underlyings.map(ticker => normalizeUnderlying(ticker, lookup)))];
    if (codes.length > maxUnderlyings) notes.push(`連結標的最多 ${maxUnderlyings} 個，只保留前 ${maxUnderlyings} 個。`);
    next.underlyings = codes.slice(0, maxUnderlyings);
  }
  return { trade: next, notes };
}

// ----- what was not said (ADR 0090, amended by ADR 0091) -----

// The house terms for whatever the speaker leaves out: 手收 2% (Upfront 98), USD, six months, one
// guaranteed month, KO Daily Memory at 100, and no KI. An unsaid term takes its default even when
// the card held another value: one recording describes one whole card (ADR 0091).
export const VOICE_DEFAULTS = Object.freeze({
  currency: "USD",
  tenorMonths: "6",
  guaranteedPeriodsMonths: "1",
  koType: "Daily Memory",
  koBarrierPct: "100",
  upfrontOrNotePricePct: "98",
  barrierType: "NONE"
});
const DEFAULT_SAY = Object.freeze({
  currency: "美元",
  tenorMonths: "6 個月",
  guaranteedPeriodsMonths: "保息 1 個月",
  koType: "KO Daily Memory",
  koBarrierPct: "KO 100",
  upfrontOrNotePricePct: "Upfront 98",
  barrierType: "沒有 KI"
});

// The fields one or more parses named, a 求 target included: what the defaults leave alone.
export function saidFields(...parses) {
  const said = new Set();
  for (const parsed of parses) {
    for (const [field, value] of Object.entries(parsed?.fields ?? {})) {
      if (value !== undefined) said.add(field);
    }
    if (parsed?.target) said.add(parsed.target);
  }
  return said;
}

// Sets every default term nobody said, after all the parses of one dialog have been applied to
// `before`. The target is never filled, and the KI type stays while KI was said or is the target.
// A blank product becomes FCN. The note lists only the terms the defaults actually changed.
// Returns { trade, notes }.
export function fillVoiceDefaults(before, after, { said = new Set() } = {}) {
  const next = { ...after, underlyings: [...after.underlyings] };
  const changed = [];
  if (!String(next.product ?? "").trim()) next.product = "FCN";
  for (const [field, value] of Object.entries(VOICE_DEFAULTS)) {
    if (said.has(field) || field === next.target) continue;
    if (field === "barrierType") {
      if (said.has("kiBarrierPct") || next.target === "kiBarrierPct") continue;
      if (next.barrierType === "NONE" && !String(next.kiBarrierPct ?? "").trim()) continue;
      next.barrierType = "NONE";
      next.kiBarrierPct = "";
      changed.push(DEFAULT_SAY[field]);
      continue;
    }
    if (String(next[field] ?? "") === value) continue;
    next[field] = value;
    changed.push(DEFAULT_SAY[field]);
  }
  const notes = changed.length ? [`沒有說的條件用預設值：${changed.join("、")}。`] : [];
  return { trade: next, notes };
}

// ----- one field at a time (ADR 0090) -----

// The fields a short answer can fill, each with the keyword put in front of the answer so a bare
// "一百" reads as that field. Underlyings need no keyword, and the target is asked for with 求.
const FIELD_KEYWORDS = Object.freeze({
  tenorMonths: "期間",
  guaranteedPeriodsMonths: "保證",
  strikePct: "執行價",
  koBarrierPct: "KO",
  kiBarrierPct: "KI",
  couponPaPct: "配息",
  upfrontOrNotePricePct: "upfront"
});
export const VOICE_FIELDS = Object.freeze(["underlyings", ...Object.keys(FIELD_KEYWORDS), "target"]);
// How a phrase names each price term after 求; every word here is in TARGET_WORDS.
const TARGET_SAY = Object.freeze({ couponPaPct: "配息", upfrontOrNotePricePct: "upfront", strikePct: "執行價", koBarrierPct: "KO", kiBarrierPct: "KI" });

// A short answer for one field, such as "一百" for KO or "NVDA TSLA" for the underlyings. Returns a
// parse in parseUtterance's shape that holds that field alone, so a stray word cannot change another
// field; it is empty when the answer has nothing for the field. A KI answer may also set the KI
// type ("EKI 六十五", "沒有 KI"). The keyword goes in front even when the speaker said it too: the
// first keyword then has no number and the second one counts.
export function parseFieldUtterance(field, raw, options = {}) {
  const empty = { fields: {}, target: null, underlyings: null, leftover: "", notes: [], lexiconApplied: [] };
  const answer = String(raw ?? "").trim();
  if (!answer || !VOICE_FIELDS.includes(field)) return empty;
  const say = field === "underlyings" ? answer : field === "target" ? `求 ${answer}` : `${FIELD_KEYWORDS[field]} ${answer}`;
  const parsed = parseUtterance(say, options);
  const result = { ...empty, notes: parsed.notes, lexiconApplied: parsed.lexiconApplied };
  if (field === "underlyings") return parsed.underlyings ? { ...result, underlyings: parsed.underlyings } : empty;
  if (field === "target") return parsed.target ? { ...result, target: parsed.target } : empty;
  if (field === "kiBarrierPct") {
    const { barrierType, kiBarrierPct } = parsed.fields;
    if (barrierType === "NONE") return { ...result, fields: { barrierType } };
    if (kiBarrierPct === undefined) return empty;
    return { ...result, fields: barrierType ? { barrierType, kiBarrierPct } : { kiBarrierPct } };
  }
  return parsed.fields[field] === undefined ? empty : { ...result, fields: { [field]: parsed.fields[field] } };
}

// A field answer as the words it stands for, for the dialog to show what was filled in; it parses
// back to the same answer. Empty when the answer filled nothing.
export function fieldPhrase(field, parsed) {
  const { fields = {}, target = null, underlyings = null } = parsed ?? {};
  if (field === "underlyings") return underlyings?.join("、") ?? "";
  if (field === "target") return target ? `求${TARGET_SAY[target]}` : "";
  if (field === "kiBarrierPct") {
    if (fields.barrierType === "NONE") return "沒有KI";
    if (fields.kiBarrierPct === undefined) return "";
    return `${fields.barrierType ?? "KI"} ${fields.kiBarrierPct}`;
  }
  const value = fields[field];
  if (value === undefined) return "";
  if (field === "tenorMonths") return `${value} 個月`;
  if (field === "guaranteedPeriodsMonths") return `保證 ${value} 個月`;
  return `${FIELD_KEYWORDS[field]} ${value}`;
}
