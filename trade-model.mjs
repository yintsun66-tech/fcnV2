// The RFQ trade model behind the card editor: field definitions, defaults, the "solve for" rule,
// client-side validation, and the conversions to and from the API. Pure functions only -- no DOM --
// so the rules can be tested on their own. The server (backend/src/validation.ts) remains the
// authority; these checks mirror it so a user sees the problem on the card before sending.

export const MAX_TRADES = 20;
export const MAX_UNDERLYINGS = 5;
// A requested Upfront / NotePrice must lie in this band; the Worker enforces the same range.
export const UPFRONT_MIN = 97;
export const UPFRONT_MAX = 99;
// ADR 0076: an account ADMIN/PS exempted from the band may ask for any price above 0 and up to 100.
export const UPFRONT_EXEMPT_MAX = 100;
export function upfrontLimits(exempt = false) {
  return exempt ? { min: 0, max: UPFRONT_EXEMPT_MAX } : { min: UPFRONT_MIN, max: UPFRONT_MAX };
}
export const PRODUCTS = Object.freeze(["FCN", "DAC"]);
export const CURRENCIES = Object.freeze(["USD", "JPY", "EUR", "HKD", "CNH", "CAD", "GBP", "AUD", "ZAR"]);
export const KO_TYPES = Object.freeze(["Daily", "Daily Memory", "Period End", "Period End Memory"]);
export const BARRIER_TYPES = Object.freeze(["EKI", "AKI", "NONE"]);

// Fixed for every request this tool sends; shown nowhere on the card, sent as is.
export const FIXED_TERMS = Object.freeze({
  observationFrequencyMonths: 1,
  effectiveDateOffsetCalendarDays: 7,
  otc: "Note"
});

// The five price terms. Exactly one is the term the issuers are asked to price (the "solve for"
// term) and is sent blank; the rest must be filled. KI applies only when the barrier type is not
// NONE.
export const PRICE_TERMS = Object.freeze(["couponPaPct", "upfrontOrNotePricePct", "strikePct", "koBarrierPct", "kiBarrierPct"]);
export const TERM_LABELS = Object.freeze({
  product: "商品",
  currency: "幣別",
  tradeDate: "報價日期",
  tenorMonths: "期間",
  guaranteedPeriodsMonths: "保證配息期間",
  underlyings: "連結標的",
  strikePct: "執行價",
  koType: "KO 類型",
  koBarrierPct: "提前出場價 KO",
  couponPaPct: "年化收益率",
  upfrontOrNotePricePct: "Upfront／NotePrice",
  barrierType: "KI 類型",
  kiBarrierPct: "觸及生效價 KI",
  target: "求值欄位"
});

// API targetField values, as the results payload reports them, to the term they price.
const TERM_BY_TARGET_FIELD = Object.freeze({
  COUPON: "couponPaPct",
  PRICE: "upfrontOrNotePricePct",
  STRIKE: "strikePct",
  KO_BARRIER: "koBarrierPct",
  KI_BARRIER: "kiBarrierPct"
});

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const TRADE_DATE_PATTERN = /^\d{2}-(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-\d{2}$/;

// DD-MMM-YY in the user's local calendar, the format the issuers' request tables use.
export function formatTradeDate(date = new Date()) {
  const day = String(date.getDate()).padStart(2, "0");
  return `${day}-${MONTHS[date.getMonth()]}-${String(date.getFullYear()).slice(-2)}`;
}

// "24-Oct-26" -> local midnight of that day, or null when it is not a real DD-MMM-YY date.
export function parseTradeDate(value) {
  const match = /^(\d{2})-([A-Z][a-z]{2})-(\d{2})$/u.exec(String(value ?? "").trim());
  const month = match ? MONTHS.indexOf(match[2]) : -1;
  if (month < 0) return null;
  const date = new Date(2000 + Number(match[3]), month, Number(match[1]));
  return date.getMonth() === month && date.getDate() === Number(match[1]) ? date : null;
}

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];
export const weekdayLabel = date => `週${WEEKDAYS[date.getDay()]}`;
export const isWeekend = date => date.getDay() === 0 || date.getDay() === 6;

// Issuers price on business days only: the RFQ of Saturday 24-Oct-26 had HSBC and GS refuse the
// holiday strike date and most others give no price. Saturday and Sunday move to the Monday after.
// Exchange holidays are not known here.
export function nextBusinessDay(date = new Date()) {
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  next.setDate(next.getDate() + (next.getDay() === 6 ? 2 : next.getDay() === 0 ? 1 : 0));
  return next;
}

export function defaultTradeDate(today = new Date()) {
  return formatTradeDate(nextBusinessDay(today));
}

// The reminder shown before sending (the issuer picker), or null when every card is priced today.
export function tradeDateNotice(tradeDates, today = new Date()) {
  const todayText = formatTradeDate(today);
  const dates = [...new Set(tradeDates.map(value => String(value ?? "").trim()))]
    .map(value => ({ value, date: parseTradeDate(value) }))
    .filter(entry => entry.date);
  if (!dates.length || dates.every(entry => entry.value === todayText)) return null;
  const midnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const past = dates.find(entry => entry.date < midnight);
  if (past) return `報價日期 ${past.value}（${weekdayLabel(past.date)}）早於今天 ${todayText}，請確認卡片上的日期。`;
  const label = dates.map(entry => `${entry.value}（${weekdayLabel(entry.date)}）`).join("、");
  return isWeekend(today)
    ? `今天是${weekdayLabel(today)}，發行機構不以週末報價，報價日期用下一個營業日 ${label}。`
    : `報價日期為 ${label}，不是今天 ${todayText}。`;
}

export function newTrade(today = new Date()) {
  return {
    product: "FCN",
    currency: "USD",
    tradeDate: defaultTradeDate(today),
    tenorMonths: "12",
    guaranteedPeriodsMonths: "1",
    underlyings: [],
    strikePct: "",
    koType: "Daily Memory",
    koBarrierPct: "",
    couponPaPct: "",
    upfrontOrNotePricePct: "98",
    barrierType: "NONE",
    kiBarrierPct: "",
    target: null
  };
}

export function copyTrade(trade) {
  return { ...trade, underlyings: [...trade.underlyings] };
}

// The price terms that apply to a trade: KI drops out when the barrier type is NONE.
export function priceTermsFor(trade) {
  return trade.barrierType === "NONE" ? PRICE_TERMS.filter(term => term !== "kiBarrierPct") : [...PRICE_TERMS];
}

// Choosing a target clears that term, since it is the one the issuers fill in. Choosing the same
// term again keeps it as the target: a target can only be replaced, never left unset by a click.
export function setTarget(trade, term) {
  if (!priceTermsFor(trade).includes(term)) return trade;
  return { ...trade, target: term, [term]: "" };
}

// NONE has no KI: its value goes, and a KI target is released so the user picks another.
export function setBarrierType(trade, barrierType) {
  const next = { ...trade, barrierType };
  if (barrierType === "NONE") {
    next.kiBarrierPct = "";
    if (next.target === "kiBarrierPct") next.target = null;
  }
  return next;
}

const text = value => String(value ?? "").trim();
const isNumber = value => text(value) !== "" && Number.isFinite(Number(text(value)));

// Errors as { field, message }, field being a term name, "underlyings" or "target".
// `options.upfrontBandExempt` is the signed-in account's ADR 0076 exemption from the Upfront band.
export function validateTrade(trade, options = {}) {
  const errors = [];
  const add = (field, message) => errors.push({ field, message });
  if (!PRODUCTS.includes(trade.product)) add("product", "請選擇 FCN 或 DAC。");
  if (!CURRENCIES.includes(trade.currency)) add("currency", "請選擇幣別。");
  if (!TRADE_DATE_PATTERN.test(text(trade.tradeDate))) add("tradeDate", "報價日期格式須為 DD-MMM-YY，例如 21-Oct-26。");
  else {
    const date = parseTradeDate(trade.tradeDate);
    if (!date) add("tradeDate", "報價日期不存在。");
    else if (isWeekend(date)) {
      add("tradeDate", `報價日期 ${text(trade.tradeDate)} 是${weekdayLabel(date)}，發行機構不以週末報價；請改為營業日，例如 ${defaultTradeDate(date)}。`);
    }
  }
  const tenor = Number(text(trade.tenorMonths));
  if (!Number.isInteger(tenor) || tenor < 1 || tenor > 24) add("tenorMonths", "期間必須為 1 至 24 的整數（月）。");
  const guaranteed = Number(text(trade.guaranteedPeriodsMonths));
  if (!Number.isInteger(guaranteed) || guaranteed < 1 || (Number.isInteger(tenor) && guaranteed > tenor)) {
    add("guaranteedPeriodsMonths", "保證配息期間必須為 1 至期間月數的整數。");
  }
  const underlyings = trade.underlyings.map(text).filter(Boolean);
  if (underlyings.length < 1 || underlyings.length > MAX_UNDERLYINGS) add("underlyings", "連結標的需要 1 至 5 個。");
  else if (new Set(underlyings.map(code => code.toUpperCase())).size !== underlyings.length) add("underlyings", "連結標的不得重複。");
  if (!KO_TYPES.includes(trade.koType)) add("koType", "請選擇 KO 類型。");
  if (!BARRIER_TYPES.includes(trade.barrierType)) add("barrierType", "請選擇 KI 類型。");
  if (trade.barrierType === "NONE" && text(trade.kiBarrierPct)) add("kiBarrierPct", "KI 類型為 NONE 時，KI 必須留白。");

  const terms = priceTermsFor(trade);
  if (!trade.target) add("target", "請在收益率、Upfront、執行價、KO 或 KI 其中一格按「求」，指定要詢價的欄位。");
  else if (!terms.includes(trade.target)) add("target", "目前的 KI 類型不適用所選的求值欄位。");
  else if (text(trade[trade.target])) add(trade.target, "求值欄位必須保持空白。");
  for (const term of terms) {
    if (term === trade.target) continue;
    if (!isNumber(trade[term])) add(term, `${TERM_LABELS[term]}必須填寫數字（求值欄位除外）。`);
  }
  if (trade.target !== "strikePct" && isNumber(trade.strikePct)) {
    const strike = Number(text(trade.strikePct));
    if (strike < 50 || strike > 100) add("strikePct", "執行價必須介於 50% 至 100%。");
  }
  if (trade.target !== "upfrontOrNotePricePct" && isNumber(trade.upfrontOrNotePricePct)) {
    const upfront = Number(text(trade.upfrontOrNotePricePct));
    if (options.upfrontBandExempt) {
      if (!(upfront > 0 && upfront <= UPFRONT_EXEMPT_MAX)) {
        add("upfrontOrNotePricePct", `Upfront／NotePrice 必須大於 0% 且不超過 ${UPFRONT_EXEMPT_MAX}%。`);
      }
    } else if (upfront < UPFRONT_MIN || upfront > UPFRONT_MAX) {
      add("upfrontOrNotePricePct", `Upfront／NotePrice 必須介於 ${UPFRONT_MIN}% 至 ${UPFRONT_MAX}%。`);
    }
  }
  return errors;
}

// Errors for a whole request, each tagged with its trade index.
export function validateTrades(trades, options = {}) {
  if (trades.length < 1 || trades.length > MAX_TRADES) {
    return [{ index: null, field: null, message: `詢價交易需要 1 至 ${MAX_TRADES} 張卡。` }];
  }
  return trades.flatMap((trade, index) => validateTrade(trade, options).map(error => ({ index, ...error })));
}

const nullable = value => (text(value) === "" ? null : Number(text(value)));

// The /api/v1/rfqs/submit trade. The target term goes blank whatever the card holds.
export function toApiTrade(trade, index) {
  const blank = term => (term === trade.target ? null : nullable(trade[term]));
  return {
    sequence: index + 1,
    product: trade.product,
    currency: trade.currency,
    tradeDate: text(trade.tradeDate),
    effectiveDateOffsetCalendarDays: FIXED_TERMS.effectiveDateOffsetCalendarDays,
    tenorMonths: Number(text(trade.tenorMonths)),
    guaranteedPeriodsMonths: Number(text(trade.guaranteedPeriodsMonths)),
    underlyings: trade.underlyings.map(text).filter(Boolean),
    strikePct: blank("strikePct"),
    koType: trade.koType,
    koBarrierPct: blank("koBarrierPct"),
    couponPaPct: blank("couponPaPct"),
    upfrontOrNotePricePct: blank("upfrontOrNotePricePct"),
    barrierType: trade.barrierType,
    kiBarrierPct: trade.barrierType === "NONE" ? null : blank("kiBarrierPct"),
    observationFrequencyMonths: FIXED_TERMS.observationFrequencyMonths,
    otc: FIXED_TERMS.otc
  };
}

// A trade from a results payload, for "ask again": the same terms, priced on the next business day
// (today, on a weekday). The term the issuers were asked to price arrives null and becomes the
// target again.
export function fromResultTrade(resultTrade, today = new Date()) {
  const terms = resultTrade?.terms ?? {};
  const value = term => (terms[term] === null || terms[term] === undefined ? "" : String(terms[term]));
  const trade = {
    ...newTrade(today),
    product: PRODUCTS.includes(resultTrade?.product) ? resultTrade.product : "FCN",
    currency: CURRENCIES.includes(resultTrade?.currency) ? resultTrade.currency : "USD",
    underlyings: Array.isArray(resultTrade?.underlyings) ? resultTrade.underlyings.slice(0, MAX_UNDERLYINGS).map(String) : [],
    tenorMonths: value("tenorMonths"),
    guaranteedPeriodsMonths: value("guaranteedPeriodsMonths"),
    koType: KO_TYPES.includes(terms.koType) ? terms.koType : "Daily Memory",
    barrierType: BARRIER_TYPES.includes(terms.barrierType) ? terms.barrierType : "NONE",
    strikePct: value("strikePct"),
    koBarrierPct: value("koBarrierPct"),
    couponPaPct: value("couponPaPct"),
    upfrontOrNotePricePct: value("upfrontOrNotePricePct"),
    kiBarrierPct: value("kiBarrierPct"),
    target: TERM_BY_TARGET_FIELD[resultTrade?.targetField] ?? null
  };
  return trade.target ? { ...trade, [trade.target]: "" } : trade;
}

// The table view's 連結標的 cell: codes separated by commas (or 、 ；), since a code itself may hold a
// space ("NVDA UQ"). Blank pieces are dropped; at most MAX_UNDERLYINGS are kept.
export function splitUnderlyingText(value) {
  return String(value ?? "").split(/[,，、;；]+/u).map(text).filter(Boolean).slice(0, MAX_UNDERLYINGS);
}

// 整欄套用 in the table view: one value for one field of every trade (for underlyings, a list of
// codes, copied into each trade). A price term that is a trade's
// target stays blank there, KI is skipped where the barrier type is NONE, and a target that does not
// apply to a trade is skipped. Returns the new trades and the 0-based indexes left unchanged.
export function applyColumnValue(trades, field, value) {
  const skipped = [];
  const next = trades.map((trade, index) => {
    if (field === "target") {
      if (!priceTermsFor(trade).includes(value)) { skipped.push(index); return trade; }
      return setTarget(trade, value);
    }
    if (field === "barrierType") return setBarrierType(trade, value);
    if (field === "underlyings") return { ...trade, underlyings: [...value].slice(0, MAX_UNDERLYINGS) };
    if (PRICE_TERMS.includes(field) && (trade.target === field || !priceTermsFor(trade).includes(field))) {
      skipped.push(index);
      return trade;
    }
    return { ...trade, [field]: value };
  });
  return { trades: next, skipped };
}

// A server field-error path, for example "trades.2.underlyings.1" or "trades.0", as
// { index, field, underlyingIndex }. A bare trade path means the price terms as a whole.
export function parseErrorPath(path) {
  const match = /^trades\.(\d+)(?:\.([A-Za-z]+)(?:\.(\d+))?)?$/u.exec(String(path));
  if (!match) return null;
  return {
    index: Number(match[1]),
    field: match[2] === "targetField" ? "target" : match[2] ?? "target",
    underlyingIndex: match[3] === undefined ? null : Number(match[3])
  };
}

// "nvda", "NVDA", "nvda uw" -> "NVDA UW" when the ticker is in the exchange table; otherwise the
// input upper-cased with single spaces, as typed.
export function normalizeUnderlying(raw, lookup) {
  const code = text(raw).toUpperCase().replace(/\s+/gu, " ");
  if (!code) return "";
  const ticker = code.split(" ")[0];
  return lookup?.get(ticker) ?? code;
}

// The exchange table (交易所查詢0715.csv: "BBG Code,Ticker,…") as ticker -> BBG code. The first
// row for a ticker wins.
export function parseExchangeTable(csv) {
  const lookup = new Map();
  const lines = String(csv).replace(/^﻿/u, "").trim().split(/\r?\n/u);
  for (const line of lines.slice(1)) {
    const [bbgCode, ticker] = line.split(",").map(value => value.trim());
    if (bbgCode && ticker && !lookup.has(ticker.toUpperCase())) lookup.set(ticker.toUpperCase(), bbgCode);
  }
  return lookup;
}
