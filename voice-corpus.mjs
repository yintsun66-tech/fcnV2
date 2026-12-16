// The 30 phrases of the voice-input trial (phase 5). The lab page asks the user to read each one
// and scores what the recogniser plus voice-parse.mjs made of it; the unit tests check that the
// parser alone gets every one right from a clean transcript. `expect` lists only what the phrase
// says: fields, the "求" target and the underlying tickers in spoken order.
export const VOICE_CORPUS = Object.freeze([
  { say: "輝達、特斯拉，六個月，執行價八十，KO 一百 daily memory，KI 六十五 EKI，求配息",
    expect: { fields: { tenorMonths: "6", strikePct: "80", koBarrierPct: "100", koType: "Daily Memory", kiBarrierPct: "65", barrierType: "EKI" },
      target: "couponPaPct", underlyings: ["NVDA", "TSLA"] } },
  { say: "FCN 美元，蘋果、微軟、谷歌，十二個月，保證一個月，執行價八十五，KO 一百零二，沒有 KI，upfront 九十八，求配息",
    expect: { fields: { product: "FCN", currency: "USD", tenorMonths: "12", guaranteedPeriodsMonths: "1", strikePct: "85", koBarrierPct: "102",
      barrierType: "NONE", upfrontOrNotePricePct: "98" }, target: "couponPaPct", underlyings: ["AAPL", "MSFT", "GOOGL"] } },
  { say: "台積電、博通、超微，九個月，執行價七十五，KO 一百 daily，KI 六十 AKI，配息十二，求 upfront",
    expect: { fields: { tenorMonths: "9", strikePct: "75", koBarrierPct: "100", koType: "Daily", kiBarrierPct: "60", barrierType: "AKI", couponPaPct: "12" },
      target: "upfrontOrNotePricePct", underlyings: ["TSM", "AVGO", "AMD"] } },
  { say: "DAC，亞馬遜和 Meta，一年，KO 一百，配息八，求執行價",
    expect: { fields: { product: "DAC", tenorMonths: "12", koBarrierPct: "100", couponPaPct: "8" }, target: "strikePct", underlyings: ["AMZN", "META"] } },
  { say: "特斯拉，半年，保證三個月，KO 一百零五，KI 五十五 EKI，配息二十，upfront 九十九，求執行價",
    expect: { fields: { tenorMonths: "6", guaranteedPeriodsMonths: "3", koBarrierPct: "105", kiBarrierPct: "55", barrierType: "EKI", couponPaPct: "20",
      upfrontOrNotePricePct: "99" }, target: "strikePct", underlyings: ["TSLA"] } },
  { say: "輝達、美光，三個月，執行價八十，配息十五，upfront 九十八，求 KO",
    expect: { fields: { tenorMonths: "3", strikePct: "80", couponPaPct: "15", upfrontOrNotePricePct: "98" }, target: "koBarrierPct", underlyings: ["NVDA", "MU"] } },
  { say: "蘋果，十八個月，執行價八十五，KO 一百，KI 七十 EKI，配息九，upfront 一百，求 KI",
    expect: { fields: { tenorMonths: "18", strikePct: "85", koBarrierPct: "100", kiBarrierPct: "70", barrierType: "EKI", couponPaPct: "9",
      upfrontOrNotePricePct: "100" }, target: "kiBarrierPct", underlyings: ["AAPL"] } },
  { say: "執行價改成八十二",
    expect: { fields: { strikePct: "82" }, target: null, underlyings: null } },
  { say: "求配息",
    expect: { fields: {}, target: "couponPaPct", underlyings: null } },
  { say: "KO 改一百零三，daily memory",
    expect: { fields: { koBarrierPct: "103", koType: "Daily Memory" }, target: null, underlyings: null } },
  { say: "標的換成 Netflix 和甲骨文",
    expect: { fields: {}, target: null, underlyings: ["NFLX", "ORCL"] } },
  { say: "幣別日幣",
    expect: { fields: { currency: "JPY" }, target: null, underlyings: null } },
  { say: "歐元，艾司摩爾",
    expect: { fields: { currency: "EUR" }, target: null, underlyings: ["ASML"] } },
  { say: "期間兩年，保證六個月",
    expect: { fields: { tenorMonths: "24", guaranteedPeriodsMonths: "6" }, target: null, underlyings: null } },
  { say: "執行價百分之八十五",
    expect: { fields: { strikePct: "85" }, target: null, underlyings: null } },
  { say: "配息十二點五，求 upfront",
    expect: { fields: { couponPaPct: "12.5" }, target: "upfrontOrNotePricePct", underlyings: null } },
  { say: "不要 KI",
    expect: { fields: { barrierType: "NONE" }, target: null, underlyings: null } },
  { say: "Palantir、Coinbase、微策略，六個月，KO 九十五，求配息",
    expect: { fields: { tenorMonths: "6", koBarrierPct: "95" }, target: "couponPaPct", underlyings: ["PLTR", "COIN", "MSTR"] } },
  { say: "高通、英特爾，KI 六十 EKI",
    expect: { fields: { kiBarrierPct: "60", barrierType: "EKI" }, target: null, underlyings: ["QCOM", "INTC"] } },
  { say: "禮來、諾和諾德，十二個月，執行價八十",
    expect: { fields: { tenorMonths: "12", strikePct: "80" }, target: null, underlyings: ["LLY", "NVO"] } },
  { say: "好市多、沃爾瑪、可口可樂",
    expect: { fields: {}, target: null, underlyings: ["COST", "WMT", "KO"] } },
  { say: "Upfront 九十七點五",
    expect: { fields: { upfrontOrNotePricePct: "97.5" }, target: null, underlyings: null } },
  { say: "KO 類型期末記憶",
    expect: { fields: { koType: "Period End Memory" }, target: null, underlyings: null } },
  { say: "KO 一百 period end",
    expect: { fields: { koBarrierPct: "100", koType: "Period End" }, target: null, underlyings: null } },
  { say: "澳幣，必和必拓",
    expect: { fields: { currency: "AUD" }, target: null, underlyings: ["BHP"] } },
  { say: "FCN，微軟、甲骨文、Salesforce，一年，保證兩個月，執行價八十，KO 一百 daily memory，KI 六十五 AKI，upfront 九十八，求配息",
    expect: { fields: { product: "FCN", tenorMonths: "12", guaranteedPeriodsMonths: "2", strikePct: "80", koBarrierPct: "100", koType: "Daily Memory",
      kiBarrierPct: "65", barrierType: "AKI", upfrontOrNotePricePct: "98" }, target: "couponPaPct", underlyings: ["MSFT", "ORCL", "CRM"] } },
  { say: "波音、迪士尼、耐吉，九個月，KI 五十 EKI，求執行價",
    expect: { fields: { tenorMonths: "9", kiBarrierPct: "50", barrierType: "EKI" }, target: "strikePct", underlyings: ["BA", "DIS", "NKE"] } },
  { say: "保證三期",
    expect: { fields: { guaranteedPeriodsMonths: "3" }, target: null, underlyings: null } },
  { say: "執行價八十，KO 一百，KI 六十，求配息",
    expect: { fields: { strikePct: "80", koBarrierPct: "100", kiBarrierPct: "60" }, target: "couponPaPct", underlyings: null } },
  { say: "一年半，配息十，求 KO",
    expect: { fields: { tenorMonths: "18", couponPaPct: "10" }, target: "koBarrierPct", underlyings: null } }
]);

// The reading guide shown in the card's voice dialog (voice-input.mjs). Every phrase is tested to
// fill a card the way its label says (voice-parse.test.mjs), so the guide cannot drift from the parser.
export const VOICE_GUIDE = Object.freeze({
  // The one line the voice dialog shows; the rest sits under 「念法說明與設定」 (ADR 0090).
  short: "NVDA、TSLA，六個月，執行價八十，KO 一百，求配息",
  sample: "NVDA、TSLA，六個月，執行價八十，KO 一百，EKI 六十五，手收或 upfront 2%，求配息",
  examples: Object.freeze([
    { label: "沒有 KI", say: "AAPL、MSFT，一年，執行價八十五，KO 一百，沒有 KI，求配息" },
    { label: "求 Upfront", say: "TSM、AVGO，九個月，執行價七十五，KO 一百零二，EKI 六十，配息十二，求 upfront" },
    { label: "DAC、求執行價", say: "DAC，NVDA，三個月，KO 一百，配息十，求執行價" },
    { label: "全部說清楚", say: "FCN 美元，NVDA、TSLA，六個月，保證一個月，執行價八十，KO 一百 daily memory，EKI 六十五，upfront 九十八，求配息" },
    { label: "不用預設值", say: "日圓，AAPL，一年，保證三個月，執行價八十，KO 一百零三 period end，upfront 九十九，求配息" }
  ]),
  tips: Object.freeze([
    "標的一律建議念美股代號，比念英文公司名稱準確：同一個代號的字母連著念，不同代號之間稍微停一下，例如「NVDA、TSLA」。字母拆開時，系統會優先組成較熱門的代號，例如「SP、CX」會辨識為 SPCX。",
    "一定要說「求」：求配息、求執行價、求 KO 或求 upfront，就是請發行機構報價的那一格。",
    "沒說 KO 類型時一律用 Daily Memory；「EKI 六十五」會同時設定 KI 類型和數值。",
    "「手收 2%」或「upfront 2%」會換算成 Upfront 98%；直接說「upfront 九十八」也可以。",
    "沒說的條件一律用預設值：美元、6 個月、保息 1 個月、KO Daily Memory 100、沒有 KI、Upfront 98（手收 2%），卡片上原本的值也會被換掉；要用別的值就一起說出來。只想改一格時，直接在卡片上改比較快。",
    "一次錄音只說一張卡，最多 30 秒；錄完先列出要改的欄位，按「套用」才會改卡片，也不會送出詢價。"
  ])
});

// Field-by-field comparison of a parse with an entry's expectation. Every expected key counts, and
// so does any extra field the parse invented. Returns { exact, checks: [{ key, expected, actual, ok }] }.
export function scoreParse(parsed, expect) {
  const checks = [];
  const keys = new Set([...Object.keys(expect.fields), ...Object.keys(parsed.fields)]);
  for (const key of keys) {
    const expected = expect.fields[key] ?? null;
    const actual = parsed.fields[key] ?? null;
    checks.push({ key, expected, actual, ok: expected === actual });
  }
  checks.push({ key: "target", expected: expect.target, actual: parsed.target, ok: expect.target === parsed.target });
  const expectedUnderlyings = expect.underlyings?.join(", ") ?? null;
  const actualUnderlyings = parsed.underlyings?.join(", ") ?? null;
  checks.push({ key: "underlyings", expected: expectedUnderlyings, actual: actualUnderlyings, ok: expectedUnderlyings === actualUnderlyings });
  return { exact: checks.every(check => check.ok), checks };
}
