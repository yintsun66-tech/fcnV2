// 「我的商品追蹤」 (ADR 0083). A user follows products by code — typed, pasted or taken from any CSV
// with a 商品代號 column, such as the lifecycle export — and sees, for each one, whether it redeemed
// early, returned its principal or converted into a stock, and how much coupon it has paid so far.
// Every result comes from the central lifecycle record; the user maintains nothing.
// Loaded only when the dialog is first opened, so nothing here can slow or break the quoting flow.
//
// ADR 0093: each card answers four questions in a fixed order, one line each — when it ends, what it
// pays, when it can leave early, and which stock it could deliver — with the terms, the prices per
// underlying and the coupon schedule folded into a details section. Amounts are per face amount of
// principal. The list groups by the month a product ends; status chips, a search box and an issuer
// filter replace the old tabs (「未來兩個月到期」 is now a chip). ADR 0100: the principal depends on the
// currency — 1,000,000 JPY, 100,000 ZAR and RMB, 10,000 otherwise.

// ---------------------------------------------------------------------------------------------
// Pure helpers (tested in backend/test/backend-tracking.test.ts)

const CODE = /^[A-Z0-9]{2,12}$/u;
const CODE_HEADERS = ["商品代號", "產品編號", "商品代碼", "產品代號"];

/** The principal the card's amounts are counted on: USD, EUR, GBP, AUD, CAD and any other currency. */
export const FACE_AMOUNT = 10_000;

// ADR 0100 (user rule 2026-12-23): the smallest amount a product is sold in, by its currency —
// 1,000,000 JPY, 100,000 ZAR, 100,000 RMB (CNH offshore, CNY onshore); everything else 10,000.
const FACE_AMOUNTS = Object.freeze({ JPY: 1_000_000, ZAR: 100_000, CNH: 100_000, CNY: 100_000 });

function currencyCode(currency) {
  return String(currency ?? "").trim().toUpperCase();
}

/** ADR 0100: the principal a product's amounts are counted on, by its currency. */
export function faceAmount(currency) {
  return FACE_AMOUNTS[currencyCode(currency)] ?? FACE_AMOUNT;
}

/** The face amount with its currency, for the notes that state it: "1,000,000 JPY", "10,000 USD". */
export function faceText(currency) {
  const code = currencyCode(currency);
  return [faceAmount(code).toLocaleString("en-US"), code].filter(Boolean).join(" ");
}

/** The summary's note: each currency shown with its face amount, smallest first. */
export function faceSummary(views) {
  const codes = [...new Set((views ?? []).map(view => currencyCode(view.currency)).filter(Boolean))]
    .sort((left, right) => faceAmount(left) - faceAmount(right) || left.localeCompare(right));
  return codes.length ? codes.map(faceText).join("、") : FACE_AMOUNT.toLocaleString("en-US");
}

// One formatter for every amount: toLocaleString builds a new one on each call.
const AMOUNT_FORMAT = new Intl.NumberFormat("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const YEN_FORMAT = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

/** Codes typed or pasted: separated by spaces, commas, semicolons or new lines. */
export function splitCodes(text) {
  const codes = [];
  for (const part of String(text ?? "").normalize("NFKC").split(/[\s,;，、；]+/u)) {
    const code = part.trim().toUpperCase();
    if (code && !codes.includes(code)) codes.push(code);
  }
  return codes;
}

/** RFC 4180 rows. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  const source = String(text ?? "").replace(/^﻿/u, "");
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quoted) {
      if (character === "\"") {
        if (source[index + 1] === "\"") { field += "\""; index += 1; } else quoted = false;
      } else field += character;
    } else if (character === "\"") quoted = true;
    else if (character === ",") { row.push(field); field = ""; }
    else if (character === "\n") { row.push(field.replace(/\r$/u, "")); rows.push(row); row = []; field = ""; }
    else field += character;
  }
  if (field !== "" || row.length) { row.push(field.replace(/\r$/u, "")); rows.push(row); }
  return rows.filter(cells => cells.some(cell => cell.trim() !== ""));
}

/**
 * The product codes of a CSV. With a 商品代號 (or 產品編號) header, that column; without one, the
 * first column's cells that look like a code. Returns null when nothing usable is found.
 */
export function codesFromCsv(text) {
  const rows = parseCsv(text);
  if (!rows.length) return null;
  const headerIndex = rows[0].findIndex(cell => CODE_HEADERS.includes(cell.trim()));
  const column = headerIndex >= 0 ? headerIndex : 0;
  const body = headerIndex >= 0 ? rows.slice(1) : rows;
  const codes = [];
  for (const cells of body) {
    const code = String(cells[column] ?? "").normalize("NFKC").trim().toUpperCase();
    if (CODE.test(code) && /[A-Z]/u.test(code) && !codes.includes(code)) codes.push(code);
  }
  return codes.length ? codes : null;
}

/** UTF-8 first (the lifecycle export), then Big5 (files saved by Excel on a Taiwanese Windows). */
export function decodeCsvBytes(bytes) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("big5").decode(bytes);
  }
}

export function formatDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/u.test(String(value ?? "")) ? String(value).replaceAll("-", "/") : "—";
}

/** MM/DD, for dates inside a sentence. */
export function formatShortDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/u.test(String(value ?? "")) ? `${value.slice(5, 7)}/${value.slice(8, 10)}` : "—";
}

export function formatPct(value, places = 2) {
  return typeof value === "number" && Number.isFinite(value) ? `${value.toFixed(places)}%` : "—";
}

/**
 * A percentage of principal as an amount on the face amount of `currency` (ADR 0100):
 * 3.3333 → "333.33", 100.7727 → "10,077.27"; in JPY, on 1,000,000 and in whole yen, 3.3333 → "33,333".
 */
export function formatAmount(pct, currency) {
  if (typeof pct !== "number" || !Number.isFinite(pct)) return "—";
  const face = faceAmount(currency);
  if (currencyCode(currency) === "JPY") return YEN_FORMAT.format(Math.round(pct * face / 100));
  return AMOUNT_FORMAT.format(Math.round(pct * face) / 100);
}

function formatPeriods(value) {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

/** A term percentage without trailing zeros: 80 → "80%", 72.5 → "72.5%". */
function termPct(value) {
  return typeof value === "number" && Number.isFinite(value) ? `${Number(value.toFixed(4))}%` : "—";
}

export function daysBetween(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** The ticker without its US exchange code (NVDA UQ → NVDA); other markets keep theirs (7203 JT). */
export function shortSymbol(code) {
  const text = String(code ?? "").trim();
  return text.replace(/\s+U[A-Z]$/u, "");
}

/**
 * A price at a percentage of the entry, four decimals rounded half up (the user's rule of
 * 2026-12-04 for Strike, KO and KI prices); null when either is missing.
 */
export function pricedAt(entry, pct) {
  if (typeof entry !== "number" || !(entry > 0) || typeof pct !== "number" || !(pct > 0)) return null;
  const raw = entry * pct / 100;
  return Number(`${Math.round(Number(`${Number(raw.toPrecision(12))}e4`))}e-4`);
}

/** Each underlying with its entry price and the Strike, KO and KI prices on it. */
export function legPrices(view) {
  const terms = view.terms ?? {};
  return (view.underlyings ?? []).map((underlying, index) => {
    const entry = (view.entryPrices ?? [])[index] ?? null;
    return {
      underlying,
      entry,
      strike: pricedAt(entry, terms.strikePct),
      ko: pricedAt(entry, terms.koBarrierPct),
      ki: pricedAt(entry, terms.kiBarrierPct)
    };
  });
}

/** +8.2% / -6.1%, from a ratio less one. */
export function formatSigned(ratio) {
  if (typeof ratio !== "number" || !Number.isFinite(ratio)) return "—";
  const pct = Math.round(ratio * 1000) / 10;
  return `${pct > 0 ? "+" : ""}${pct.toFixed(1)}%`;
}

const hasKnockIn = terms => typeof terms.kiBarrierPct === "number" && terms.kiBarrierPct > 0
  && String(terms.kiType ?? "").trim().toUpperCase() !== "NONE";

/**
 * ADR 0094: each underlying against the latest stored close — how far from its KO price (`toKo`,
 * negative while below it) and from its floor (`toFloor`: the knock-in price, or the strike price
 * when there is no knock-in or it is not below the strike). Null when any close or price is missing.
 */
export function priceLegs(view) {
  const prices = view.prices;
  if (!prices || !Array.isArray(prices.closes)) return null;
  const terms = view.terms ?? {};
  const floorIsStrike = !hasKnockIn(terms) || terms.kiBarrierPct >= (terms.strikePct ?? 0);
  const legs = legPrices(view).map((leg, index) => {
    const close = prices.closes[index];
    const floor = floorIsStrike ? leg.strike : leg.ki;
    return {
      ...leg,
      close: typeof close === "number" && close > 0 ? close : null,
      floor,
      floorIsStrike,
      lockedOn: (prices.lockedOn ?? [])[index] ?? null
    };
  });
  if (!legs.length || legs.some(leg => leg.close === null || leg.entry === null || leg.ko === null || leg.floor === null)) return null;
  return legs.map(leg => ({
    ...leg,
    performance: leg.close / leg.entry,
    toKo: leg.close / leg.ko - 1,
    toFloor: leg.close / leg.floor - 1
  }));
}

/** The weakest underlying first (lowest close against its entry). */
function byPerformance(legs) {
  return [...legs].sort((left, right) => left.performance - right.performance);
}

const UNKNOWN_PRICES = Object.freeze({
  NO_CLOSES: "日股收盤價無法自動取得",
  SPLIT_SUSPECTED: "期初價與交易日收盤相差超過 15%，可能有股票分割",
  ENTRY: "缺期初價",
  TERMS: "缺 KO 價",
  STEP_DOWN: "KO 價逐期遞減，系統尚未支援",
  CALENDAR: "收盤資料不足"
});

function staleNote(view) {
  return view.prices?.stale && view.prices.asOf ? `價格截至 ${formatShortDate(view.prices.asOf)}` : "";
}

const isOpen = view => view.outcome === "ACTIVE" || view.outcome === "EARLY_REDEMPTION_SCHEDULED";

/** How near a date is: "danger" within two days, "warn" within seven. */
function nearness(days) {
  if (days <= 2) return "danger";
  if (days <= 7) return "warn";
  return "";
}

function countdown(asOf, date) {
  const days = daysBetween(asOf, date);
  if (!Number.isFinite(days) || days < 0) return null;
  return { text: days === 0 ? "今日" : `${days} 天後`, level: nearness(days) };
}

/** The 到期 line: when the principal comes back. */
export function maturityLine(view, asOf) {
  if (view.outcome === "EARLY_REDEMPTION_SCHEDULED") {
    return {
      label: "出場",
      main: `${formatDate(view.earlyTerminationDate)} 提前出場`,
      chip: countdown(asOf, view.earlyTerminationDate),
      note: "已確定提前到期，當天返還本金與當期配息"
    };
  }
  if (view.outcome === "AWAITING_RESULT") {
    return {
      label: "到期",
      main: view.maturityDate ? formatDate(view.maturityDate) : "到期日未定",
      chip: view.maturityDate ? countdown(asOf, view.maturityDate) : null,
      note: `已於 ${formatShortDate(view.finalValuationDate)} 評價，等待交割與到期結果`
    };
  }
  if (!view.maturityDate) return { label: "到期", main: "到期日未定", chip: null, note: "" };
  const chip = countdown(asOf, view.maturityDate);
  return {
    label: "到期",
    main: formatDate(view.maturityDate),
    chip: chip && chip.text === "今日" ? { ...chip, text: "今日到期" } : chip,
    note: view.finalValuationDate ? `最後評價 ${formatShortDate(view.finalValuationDate)}` : ""
  };
}

const ACCRUAL_MISSING = Object.freeze({
  NO_CLOSES: "日股收盤價無法自動取得，計息天數無法計算",
  PENDING: "計息天數將於每日收盤檢查後顯示",
  NO_RECORD: "系統沒有該期間的收盤紀錄",
  SPLIT_SUSPECTED: "期初價與交易日收盤相差超過 15%，計息天數暫不計算",
  ENTRY: "缺期初價，計息天數無法計算"
});

function accrualMissingText(coupon) {
  return coupon.missingReason ? ACCRUAL_MISSING[coupon.missingReason] ?? "計息天數無法計算" : "";
}

/** ADR 0095: the payment row of a date, with what decided it (保證, n/N 天, 計息中). */
function paymentNote(view, date) {
  return (view.couponPayments ?? []).find(row => row[0] === date)?.[2] ?? "";
}

/** ADR 0095: whether every underlying's latest close is at or above its strike, the coupon barrier. */
function latestDayAccrues(view) {
  const legs = priceLegs(view);
  if (!legs || view.prices.stale || legs.some(leg => leg.strike === null)) return null;
  return legs.every(leg => leg.close >= leg.strike);
}

function paidText(coupon, currency) {
  if (!(coupon.periodsPaid > 0)) return "尚未領息";
  return coupon.paidPct === null
    ? `已領 ${coupon.periodsPaid} 期（部分金額未計）`
    : `已領 ${formatPeriods(coupon.periodsPaid)} 期共 ${formatAmount(coupon.paidPct, currency)}（${formatPct(coupon.paidPct)}）`;
}

/**
 * ADR 0095: the 配息 line of an open daily-accrual product: the running period's coupon days so far
 * and what they already pay, or the next payment when it is decided before that.
 */
export function accrualCouponLine(view) {
  const coupon = view.coupon;
  const annual = `年息 ${termPct(coupon.annualPct)}`;
  const current = coupon.current;
  const nextDecided = coupon.nextPaymentDate && coupon.nextPaymentPct !== null;
  if (current && !(nextDecided && coupon.nextPaymentDate < current.paymentDate)) {
    const parts = [
      `已過 ${current.counted}/${current.N} 天${current.counted > current.n ? `，${current.counted - current.n} 天未達轉換價` : ""}`,
      `${formatShortDate(current.paymentDate)} 付，全期達標最多 ${formatAmount(current.maxPct, view.currency)}`
    ];
    if (current.omitted) parts.push(`缺 ${current.omitted} 天收盤（不計）`);
    if (current.near) parts.push(`${current.near} 天距轉換價不到 0.5%`);
    parts.push(paidText(coupon, view.currency), annual, staleNote(view));
    const accrues = latestDayAccrues(view);
    return {
      main: `本期已累積 ${formatAmount(current.minPct, view.currency)}（${current.n}/${current.N} 天）`,
      chip: accrues === null ? null : accrues ? { text: "最新一日計息", level: "safe" } : { text: "最新一日未計息", level: "warn" },
      note: parts.filter(Boolean).join(" · ")
    };
  }
  if (!coupon.nextPaymentDate) return { main: "已無未付配息", note: [paidText(coupon, view.currency), annual].join(" · ") };
  const note = paymentNote(view, coupon.nextPaymentDate);
  const main = nextDecided
    ? `下次 ${formatShortDate(coupon.nextPaymentDate)} 領 ${formatAmount(coupon.nextPaymentPct, view.currency)}（${formatPct(coupon.nextPaymentPct)}）`
    : `下次 ${formatShortDate(coupon.nextPaymentDate)} 配息，金額依每日計息`;
  const parts = [];
  if (note === "保證") parts.push(`保證配息，第 ${coupon.guaranteedPeriods + 1} 期起每日計息`);
  else if (note) parts.push(`計息 ${note}`);
  if (current) parts.push(`本期已累積 ${formatAmount(current.minPct, view.currency)}（${current.n}/${current.N} 天）`);
  parts.push(accrualMissingText(coupon), paidText(coupon, view.currency), annual);
  return { main, note: parts.filter(Boolean).join(" · ") };
}

/** The 配息 line: the next coupon of an open product. */
export function couponLine(view) {
  const coupon = view.coupon ?? {};
  const annual = typeof coupon.annualPct === "number" ? `年息 ${termPct(coupon.annualPct)}` : "";
  if (coupon.basis === "ACCRUAL") return accrualCouponLine(view);
  if (coupon.basis === "CONDITIONAL") {
    return { main: "依每日計息條件配息", note: [annual, "系統不估算"].filter(Boolean).join(" · ") };
  }
  if (coupon.basis !== "ESTIMATED") return { main: "配息資料不足", note: annual };
  const main = coupon.nextPaymentDate
    ? `下次 ${formatShortDate(coupon.nextPaymentDate)} 領 ${formatAmount(coupon.nextPaymentPct, view.currency)}（${formatPct(coupon.nextPaymentPct)}）`
    : "已無未付配息";
  const paid = coupon.periodsPaid > 0
    ? `已領 ${formatPeriods(coupon.periodsPaid)} 期共 ${formatAmount(coupon.paidPct, view.currency)}（${formatPct(coupon.paidPct)}）`
    : "尚未領息";
  return { main, note: [paid, annual].join(" · ") };
}

function koTermsText(view) {
  const terms = view.terms ?? {};
  if (terms.koBarrierPct == null) return "";
  const type = view.exit ? (view.exit.memory ? "記憶式" : "") : terms.koType ?? "";
  return `KO ${termPct(terms.koBarrierPct)}${type ? `・${type}` : ""}`;
}

function accrualText(knocked) {
  if (knocked.n != null && knocked.N) return knocked.atLeast ? `本金＋已累積 ${knocked.n}/${knocked.N} 天配息` : `本金＋配息 ${knocked.n}/${knocked.N}`;
  return "本金＋當期配息";
}

/** 領回 and what a KO pays: principal and the KO period's coupon; a daily accrual's days so far are a floor (ADR 0095). */
function knockOutPays(knocked, currency) {
  if (typeof knocked.couponPct !== "number") return "領回本金＋當期累積配息";
  return `領回${knocked.atLeast ? "至少" : ""} ${formatAmount(100 + knocked.couponPct, currency)}（${accrualText(knocked)}）`;
}

/** Which underlyings the product still waits on, farthest from their KO price first. */
function waitingText(legs, memory) {
  const waiting = legs.filter(leg => memory ? leg.lockedOn === null : leg.toKo < 0).sort((left, right) => left.toKo - right.toKo);
  const list = waiting.map(leg => `${shortSymbol(leg.underlying)}（${formatSigned(leg.toKo)}）`).join("、");
  const near = waiting.some(leg => leg.toKo >= -0.03);
  // One underlying has nothing to lock beside itself.
  if (memory && legs.length > 1) {
    const locked = legs.length - waiting.length;
    return { text: `已鎖定 ${locked}/${legs.length} 檔${list ? `，在等 ${list}` : ""}`, near };
  }
  return { text: list ? `在等 ${list}` : "各標的都在 KO 價之上", near };
}

/**
 * The 出場 line: a KO the closes found (ADR 0094); else which underlyings the product waits on and
 * how far each is from its KO price; then when it can next leave early and what a KO then would pay.
 */
export function exitLine(view, asOf) {
  const exit = view.exit;
  const prices = view.prices;
  if (prices?.status === "KO" && prices.koDate) {
    const knocked = prices.knockOut ?? {};
    const pays = typeof knocked.couponPct === "number" ? `，可領 ${formatAmount(100 + knocked.couponPct, view.currency)}（${accrualText(knocked)}）`
      : view.coupon?.basis === "ACCRUAL" ? "，可領本金＋當期累積配息" : "";
    const parts = [`預估 ${formatShortDate(knocked.paymentDate)} 出場${pays}`, "以發行機構通知為準"];
    if (!prices.certain) parts.push("當天收盤距 KO 價不到 0.5%");
    return { main: `收盤價已觸發 KO（${formatShortDate(prices.koDate)}）`, chip: { text: "待確認", level: "" }, note: parts.join(" · ") };
  }
  if (!exit) {
    const ko = koTermsText(view);
    return { main: ko || "—", note: ko ? "此類商品不估算出場日" : "" };
  }
  const every = exit.observation === "PERIOD_END" ? "每期期末" : "每日";
  if (!exit.nextObservationDate) {
    return { main: "已無提前出場機會", note: `${formatShortDate(view.finalValuationDate)} 最後評價決定到期結果` };
  }
  const guaranteed = asOf < exit.observationStart;
  const when = guaranteed
    ? `保證期至 ${formatShortDate(exit.observationStart)}，之後${every}觀察`
    : `最早 ${formatShortDate(exit.nextObservationDate)} 可出場（${every}觀察）`;
  const knocked = exit.ifKnockedOut;
  const pays = knocked
    ? `若${guaranteed ? "首日" : "當日"} KO，${formatShortDate(knocked.paymentDate)} ${knockOutPays(knocked, view.currency)}`
    : "";
  const legs = priceLegs(view);
  if (legs) {
    const waiting = waitingText(legs, exit.memory);
    const parts = [when, pays];
    if (prices.status === "NEAR" && prices.koDate) parts.push(`${formatShortDate(prices.koDate)} 收盤距 KO 價不到 0.5%，以發行機構通知為準`);
    parts.push(staleNote(view));
    return {
      main: waiting.text,
      chip: waiting.near ? { text: "接近 KO", level: prices.stale ? "" : "warn" } : null,
      note: parts.filter(Boolean).join(" · "),
      muted: Boolean(prices.stale)
    };
  }
  const parts = [koTermsText(view), pays];
  if (prices?.status === "UNKNOWN") parts.push(UNKNOWN_PRICES[prices.reason] ?? "收盤價無法判斷");
  return { main: guaranteed ? `保證期內，${formatShortDate(exit.observationStart)} 起${every}觀察 KO` : `下次觀察 ${formatShortDate(exit.nextObservationDate)}（${every}）`, note: parts.filter(Boolean).join("；") };
}

/** Floor distance bands of the spec: safe above 15%, watch 5–15%, danger below 5% or broken. */
function floorLevel(toFloor) {
  if (toFloor < 0.05) return { text: toFloor < 0 ? "已跌破" : "危險", level: "danger" };
  if (toFloor <= 0.15) return { text: "留意", level: "warn" };
  return { text: "安全", level: "safe" };
}

/**
 * The 接股 line: the weakest underlying and how far it is from the floor, and what a maturity today
 * would deliver (ADR 0094). Without closes, the terms still say where conversion starts.
 */
export function conversionLine(view) {
  const terms = view.terms ?? {};
  const legs = priceLegs(view);
  if (!legs) {
    const strike = terms.strikePct != null ? `轉換價 ${termPct(terms.strikePct)}` : "";
    const floor = terms.kiBarrierPct != null
      ? `下限 KI ${termPct(terms.kiBarrierPct)}${terms.kiType ? `（${terms.kiType}）` : ""}`
      : (terms.strikePct != null ? "無 KI，跌破轉換價即接股" : "");
    const reason = view.prices?.status === "UNKNOWN" ? UNKNOWN_PRICES[view.prices.reason] ?? "" : "";
    return { main: "價格資料不足", note: [reason, floor, strike].filter(Boolean).join(" · "), muted: true };
  }
  const [worst, second] = byPerformance(legs);
  const symbol = shortSymbol(worst.underlying);
  const touched = view.prices.kiTouchedOn;
  const knockIn = hasKnockIn(terms);
  const akiType = String(terms.kiType ?? "").trim().toUpperCase() === "AKI";
  const band = touched && !worst.floorIsStrike ? { text: `${formatShortDate(touched)} 已觸及 KI`, level: "danger" } : floorLevel(worst.toFloor);
  const main = `最弱 ${symbol}，距下限 ${formatSigned(worst.toFloor)}`;
  // A maturity today: a knock-in event (always, without a knock-in) and the worst below its strike.
  const knockedIn = !knockIn || (akiType && touched !== null) || worst.close <= worst.ki;
  const delivers = knockedIn && worst.strike !== null && worst.close < worst.strike;
  const today = delivers
    ? `若今日到期：接 ${symbol} 約 ${(faceAmount(view.currency) / worst.strike).toFixed(2)} 股，約當面額 ${formatPct(worst.close / worst.strike * 100, 1)}`
    : "若今日到期：還本";
  const parts = [today];
  if (second) parts.push(`次弱 ${shortSymbol(second.underlying)} 距下限 ${formatSigned(second.toFloor)}`);
  if (worst.floorIsStrike) parts.push("無 buffer，下限即轉換價");
  parts.push(staleNote(view));
  // Old closes read gray (the spec's §6): the numbers stand, the colour does not.
  if (view.prices.stale) return { main, chip: { text: band.text, level: "" }, note: parts.filter(Boolean).join(" · "), muted: true };
  return { main, chip: band, note: parts.filter(Boolean).join(" · "), level: band.level === "danger" ? "danger" : "" };
}

/** The 結果 line of a product that has ended. */
export function resultLine(view) {
  const held = view.issueDate && view.endDate ? daysBetween(view.issueDate, view.endDate) : null;
  const holding = Number.isFinite(held) && held > 0 ? `持有 ${held} 天` : "";
  const what = {
    EARLY_REDEEMED: view.earlyTerminationDate ? `${formatDate(view.earlyTerminationDate)} 提前出場` : "已提前出場",
    MATURED_PRINCIPAL: `${formatDate(view.maturityDate)} 到期還本`,
    MATURED_CONVERTED: `${formatDate(view.maturityDate)} 到期轉換股票`
  }[view.outcome] ?? view.outcomeLabel ?? "";
  return { main: what, note: holding };
}

/** The 配息 line of a product that has ended: everything it paid, and as a yearly rate. */
export function paidLine(view) {
  const coupon = view.coupon ?? {};
  const held = view.issueDate && view.endDate ? daysBetween(view.issueDate, view.endDate) : null;
  if (coupon.basis === "ACCRUAL") {
    // ADR 0095: every coupon decided, or what is known and how many periods are not.
    const annual = `年息 ${termPct(coupon.annualPct)}`;
    if (coupon.pendingPeriods > 0) {
      return {
        main: `已知 ${formatAmount(coupon.knownPct, view.currency)}（${formatPct(coupon.knownPct)}），另 ${coupon.pendingPeriods} 期金額未計`,
        note: [accrualMissingText(coupon) || "計息天數不足", annual].join(" · ")
      };
    }
    const yearly = view.outcome !== "MATURED_CONVERTED" && Number.isFinite(held) && held > 0
      ? `年化約 ${formatPct(coupon.knownPct / held * 365)}`
      : "";
    return {
      main: `共領 ${coupon.periodsTotal} 期 ${formatAmount(coupon.knownPct, view.currency)}（${formatPct(coupon.knownPct)}）`,
      note: [yearly, "每日計息", annual].filter(Boolean).join(" · ")
    };
  }
  if (coupon.basis !== "ESTIMATED") return couponLine(view);
  const main = `共領 ${formatPeriods(coupon.periodsTotal)} 期 ${formatAmount(coupon.totalPct, view.currency)}（${formatPct(coupon.totalPct)}）`;
  const yearly = view.outcome !== "MATURED_CONVERTED" && Number.isFinite(held) && held > 0
    ? `年化約 ${formatPct(coupon.totalPct / held * 365)}`
    : "";
  return { main, note: [yearly, `年息 ${termPct(coupon.annualPct)}`].filter(Boolean).join(" · ") };
}

/**
 * ADR 0097: the shares actually delivered. All twenty term sheets checked (12 FCN, 8 DAC／DRA)
 * deliver the count rounded down to a whole share and pay the fraction in cash at the final
 * valuation close. A Tokyo listing gets no count: JPM and SG round to the trading unit instead.
 */
export function deliveredSharesRemark(conversion, currency) {
  const rule = "依產品說明書股數無條件捨去至整數";
  const strike = conversion?.strikePrice;
  if (typeof strike !== "number" || !(strike > 0) || / JT$/u.test(String(conversion.underlying ?? "").trim())) {
    return `${rule}，零股以最後評價日收盤價折算現金`;
  }
  const ratio = Math.round(faceAmount(currency) / strike * 10_000) / 10_000;
  const whole = Math.floor(ratio);
  const fraction = Math.round((ratio - whole) * 10_000) / 10_000;
  if (fraction === 0) return `${rule}：實際交付 ${whole} 股`;
  return `${rule}：實際交付 ${whole} 股，零股 ${fraction.toFixed(fraction >= 0.005 ? 2 : 4)} 股以最後評價日收盤價折算現金`;
}

/** The 接股 line of a product that converted: which stock, how many shares per face amount (ADR 0100), and their value. */
export function deliveredLine(view) {
  const conversion = view.conversion ?? {};
  const stock = conversion.underlying ? shortSymbol(conversion.underlying) : "標的待確認";
  const shares = typeof conversion.strikePrice === "number" && conversion.strikePrice > 0
    ? `每 ${faceAmount(view.currency).toLocaleString("en-US")} 約 ${(faceAmount(view.currency) / conversion.strikePrice).toFixed(2)} 股`
    : "";
  const parts = [];
  if (typeof conversion.strikePrice === "number") parts.push(`轉換價 ${conversion.strikePrice}`);
  if (conversion.priceNeedsReview) parts.push("轉換時價格待確認");
  else if (typeof conversion.valuePct === "number") {
    parts.push(`轉換時收盤 ${conversion.priceAtConversion}，價值約面額 ${formatPct(conversion.valuePct, 1)}`);
  }
  return { main: [stock, shares].filter(Boolean).join(" · "), remark: deliveredSharesRemark(conversion, view.currency), note: parts.join(" · ") };
}

/** One sentence on where the product stands, and where its principal went. */
export function describeOutcome(view, asOf) {
  switch (view.outcome) {
    case "ACTIVE": {
      if (!view.maturityDate) return "存續中。";
      const days = daysBetween(asOf, view.maturityDate);
      return `存續中，預計 ${formatDate(view.maturityDate)} 到期${days >= 0 ? `（還有 ${days} 天）` : ""}。`;
    }
    case "EARLY_REDEMPTION_SCHEDULED":
      return `已確定提前到期，${formatDate(view.earlyTerminationDate)} 返還本金。`;
    case "EARLY_REDEEMED":
      return view.earlyTerminationDate
        ? `已於 ${formatDate(view.earlyTerminationDate)} 提前到期，本金已返還。`
        : "已提前到期，本金已返還。";
    case "MATURED_PRINCIPAL":
      return `已於 ${formatDate(view.maturityDate)} 到期，未轉換股票，本金已返還。`;
    case "MATURED_CONVERTED": {
      const conversion = view.conversion ?? {};
      const stock = conversion.underlying ? `${conversion.underlying} 股票` : "股票（標的待確認）";
      const strike = typeof conversion.strikePrice === "number" ? `，轉換價 ${conversion.strikePrice}` : "";
      let value = "";
      if (conversion.priceNeedsReview) value = "；轉換時價格待確認";
      else if (typeof conversion.valuePct === "number") {
        value = `；以轉換時價格 ${conversion.priceAtConversion} 計，股票價值約為本金的 ${formatPct(conversion.valuePct)}`;
      }
      return `已於 ${formatDate(view.maturityDate)} 到期，本金轉換為 ${stock}${strike}${value}。`;
    }
    case "AWAITING_RESULT":
      return "已過最後評價日，到期結果確認中。";
    default:
      return view.outcomeLabel ?? "";
  }
}

/** One sentence on the coupons paid by the query date. */
export function describeCoupon(view, asOf) {
  const coupon = view.coupon ?? {};
  if (coupon.basis === "ACCRUAL") {
    const paid = coupon.periodsPaid > 0
      ? `截至 ${formatDate(asOf)} 已領息 ${coupon.periodsPaid} 期${coupon.paidPct === null ? "（部分金額未計）" : `，共 ${formatPct(coupon.paidPct)}`}`
      : `截至 ${formatDate(asOf)} 尚未領息`;
    const current = coupon.current ? `；本期 ${coupon.current.n}/${coupon.current.N} 天達標，已累積 ${formatPct(coupon.current.minPct)}` : "";
    return `${paid}（年息 ${formatPct(coupon.annualPct)}，前 ${coupon.guaranteedPeriods} 期保證，之後每日計息）${current}。`;
  }
  if (coupon.basis === "CONDITIONAL") return `${view.productType} 依每日計息條件配息，系統不估算。`;
  if (coupon.basis !== "ESTIMATED") return "配息資料不足，無法估算。";
  const paid = coupon.periodsPaid > 0
    ? `截至 ${formatDate(asOf)} 已領息 ${formatPeriods(coupon.periodsPaid)} 期，共 ${formatPct(coupon.paidPct)}`
    : `截至 ${formatDate(asOf)} 尚未領息`;
  const total = `（年息 ${formatPct(coupon.annualPct)}，全期 ${formatPeriods(coupon.periodsTotal)} 期共 ${formatPct(coupon.totalPct)}）`;
  const next = coupon.nextPaymentDate ? `；下次約 ${formatDate(coupon.nextPaymentDate)} 領 ${formatPct(coupon.nextPaymentPct)}` : "";
  return `${paid}${total}${next}。`;
}

/**
 * The status chips, in order. SOON is 「兩個月內到期」: principal due back from today to two months
 * ahead. KO_SEEN (ADR 0094): open products the closes show as knocked out, still to be confirmed.
 */
export const OUTCOME_FILTERS = Object.freeze([
  ["", "全部"],
  ["ACTIVE", "存續中"],
  ["KO_SEEN", "收盤已達 KO"],
  ["EARLY", "提前到期"],
  ["MATURED_PRINCIPAL", "到期還本"],
  ["MATURED_CONVERTED", "轉換股票"],
  ["AWAITING_RESULT", "確認中"],
  ["SOON", "兩個月內到期"]
]);

/** Whether a product's principal is still to come back within the window (as the server's isMaturingWithin). */
export function isMaturingSoon(view, window) {
  if (!window || !isOpen(view)) return false;
  return Boolean(view.endDate) && view.endDate >= window.from && view.endDate <= window.to;
}

export function matchesFilter(view, filter, window = null) {
  if (!filter) return true;
  if (filter === "EARLY") return view.outcome === "EARLY_REDEEMED" || view.outcome === "EARLY_REDEMPTION_SCHEDULED";
  if (filter === "SOON") return isMaturingSoon(view, window);
  if (filter === "KO_SEEN") return isKnockOutSeen(view);
  return view.outcome === filter;
}

/** ADR 0094: an open product whose closes reached its KO, not yet recorded. */
export function isKnockOutSeen(view) {
  return view.outcome === "ACTIVE" && view.prices?.status === "KO" && Boolean(view.prices.koDate);
}

/** Code, issuer or any underlying contains the text (case and width ignored). */
export function matchesQuery(view, query) {
  const needle = String(query ?? "").normalize("NFKC").trim().toUpperCase();
  if (!needle) return true;
  return [view.productCode, view.issuerDisplayName, view.issuer, ...(view.underlyings ?? [])]
    .some(value => String(value ?? "").toUpperCase().includes(needle));
}

export function countOutcomes(views, window = null) {
  const counts = { ACTIVE: 0, KO_SEEN: 0, EARLY: 0, MATURED_PRINCIPAL: 0, MATURED_CONVERTED: 0, AWAITING_RESULT: 0 };
  let soon = 0;
  for (const view of views) {
    const key = view.outcome === "EARLY_REDEEMED" || view.outcome === "EARLY_REDEMPTION_SCHEDULED" ? "EARLY" : view.outcome;
    if (key in counts) counts[key] += 1;
    if (isKnockOutSeen(view)) counts.KO_SEEN += 1;
    if (window && isMaturingSoon(view, window)) soon += 1;
  }
  return window ? { ...counts, SOON: soon } : counts;
}

/** Still to end, or ended but not settled: listed by its end date, soonest first. */
const isPending = view => isOpen(view) || view.outcome === "AWAITING_RESULT";

/**
 * The list order of the spec: products still to end by their end date (early termination, else
 * maturity), soonest first; then ended ones, most recent first; a missing date last in its part.
 */
export function sortForList(views) {
  return [...views].sort((left, right) => {
    const pending = isPending(left);
    if (pending !== isPending(right)) return pending ? -1 : 1;
    const a = left.endDate ?? null;
    const b = right.endDate ?? null;
    if (a === b) return String(left.productCode).localeCompare(String(right.productCode));
    if (a === null) return 1;
    if (b === null) return -1;
    return pending ? a.localeCompare(b) : b.localeCompare(a);
  });
}

/** The orders of the sort menu, within each month group (ADR 0094). */
export const SORT_ORDERS = Object.freeze([
  ["date", "依到期日"],
  ["risk", "接股風險高者先"],
  ["exit", "接近出場者先"]
]);

/**
 * A product's place in the risk order: the weakest underlying's distance to the floor, a touched
 * knock-in first; in the exit order: a KO the closes found first, then the farthest waiting
 * underlying's distance to its KO price, nearest first. Products without closes go last.
 */
export function sortKey(view, order) {
  if (order === "exit" && isKnockOutSeen(view)) return -Infinity;
  const legs = view.outcome === "ACTIVE" ? priceLegs(view) : null;
  if (!legs) return Infinity;
  if (order === "risk") {
    const worst = byPerformance(legs)[0];
    return view.prices.kiTouchedOn && !worst.floorIsStrike ? -1e9 : worst.toFloor;
  }
  const memory = Boolean(view.exit?.memory);
  const waiting = legs.filter(leg => memory ? leg.lockedOn === null : leg.toKo < 0);
  return waiting.length ? -Math.min(...waiting.map(leg => leg.toKo)) : 0;
}

/** A month group's products in the chosen order; the date order keeps `sortForList`'s. */
export function sortGroup(views, order) {
  if (order !== "risk" && order !== "exit") return views;
  return views.map(view => ({ view, key: sortKey(view, order) }))
    .sort((left, right) => left.key - right.key || (left.key === right.key ? 0 : left.key === Infinity ? 1 : -1))
    .map(item => item.view);
}

/** Consecutive runs of a `sortForList` list by the month a product ends. */
export function groupByMonth(views) {
  const groups = [];
  for (const view of views) {
    const date = /^\d{4}-\d{2}/u.exec(String(view.endDate ?? ""))?.[0] ?? null;
    const open = isPending(view);
    const label = date
      ? `${date.slice(0, 4)} 年 ${Number(date.slice(5, 7))} 月${open ? "到期" : "結束"}`
      : (open ? "到期日未定" : "結束日未定");
    const last = groups.at(-1);
    if (last && last.label === label) last.views.push(view);
    else groups.push({ label, views: [view] });
  }
  return groups;
}

const CSV_COLUMNS = [
  ["商品代號", view => view.productCode],
  ["發行機構", view => view.issuerDisplayName || view.issuer],
  ["類型", view => view.productType],
  ["幣別", view => view.currency],
  ["連結標的", view => (view.underlyings ?? []).join(" / ")],
  ["交易日", view => formatDate(view.tradeDate)],
  ["最後評價日", view => formatDate(view.finalValuationDate)],
  ["到期日", view => formatDate(view.maturityDate)],
  ["狀態", view => view.outcomeLabel],
  ["提前到期日", view => view.earlyTerminationDate ? formatDate(view.earlyTerminationDate) : ""],
  ["本金返還日", view => view.outcome === "MATURED_CONVERTED" ? "" : view.endDate ? formatDate(view.endDate) : ""],
  ["轉換標的", view => view.conversion?.underlying ?? ""],
  ["轉換價", view => view.conversion?.strikePrice ?? ""],
  ["轉換時價格", view => view.conversion?.priceAtConversion ?? ""],
  ["年化配息率", view => typeof view.coupon?.annualPct === "number" ? formatPct(view.coupon.annualPct) : ""],
  ["已領息期數", view => ["ESTIMATED", "ACCRUAL"].includes(view.coupon?.basis) ? formatPeriods(view.coupon.periodsPaid) : ""],
  ["已領配息(估)", view => view.coupon?.basis === "ESTIMATED" || (view.coupon?.basis === "ACCRUAL" && view.coupon.paidPct !== null)
    ? formatPct(view.coupon.paidPct) : ""],
  ["全期配息(估)", view => view.coupon?.basis === "ESTIMATED" ? formatPct(view.coupon.totalPct)
    : view.coupon?.basis === "ACCRUAL" && !view.coupon.pendingPeriods ? formatPct(view.coupon.knownPct) : ""],
  ["下次配息日(估)", view => view.coupon?.nextPaymentDate ? formatDate(view.coupon.nextPaymentDate) : ""],
  // ADR 0095: a daily accrual's running period — days at or above the strike / the period's days.
  ["本期計息天數", view => view.coupon?.basis === "ACCRUAL" && view.coupon.current
    ? `${view.coupon.current.n}/${view.coupon.current.N}（已過 ${view.coupon.current.counted} 天）` : ""],
  ["收盤判定", view => ({ KO: "已觸發 KO（待確認）", NEAR: "距 KO 不到 0.5%", NONE: "未觸發", UNKNOWN: "無法判斷" })[view.prices?.status] ?? ""],
  ["收盤 KO 日", view => view.prices?.koDate ? formatDate(view.prices.koDate) : ""],
  ["收盤資料日", view => view.prices?.asOf ? formatDate(view.prices.asOf) : ""]
];

function csvCell(value) {
  const text = String(value ?? "");
  // A leading =, +, - or @ would run as a formula in Excel.
  const safe = /^[=+\-@]/u.test(text) ? `'${text}` : text;
  return /[",\n\r]/u.test(safe) ? `"${safe.replaceAll("\"", "\"\"")}"` : safe;
}

/** The list as a CSV Excel opens correctly (UTF-8 with BOM, CRLF). */
export function trackingCsv(views) {
  const lines = [CSV_COLUMNS.map(([header]) => header).join(",")];
  for (const view of views) lines.push(CSV_COLUMNS.map(([, read]) => csvCell(read(view))).join(","));
  return `﻿${lines.join("\r\n")}\r\n`;
}

// ---------------------------------------------------------------------------------------------
// The card

function priceText(value, places) {
  return typeof value === "number" && Number.isFinite(value) ? value.toFixed(places) : "—";
}

/**
 * One card as HTML. `escapeHtml` is the page's; `tracked` says whether the card's product is on the
 * user's list (a product shown from 「含未追蹤商品」 may not be). `lazyDetails` leaves 「條款與明細」
 * empty for the dialog to fill when it is opened: its tables are most of a card's HTML, and a long
 * list built them all on every filter and keystroke (ADR 0099).
 */
export function trackingCardHtml(view, { asOf, escapeHtml, tracked = true, lazyDetails = false }) {
  const e = value => escapeHtml(String(value ?? ""));
  // `remark` sits directly under the main figure, above the note (ADR 0097: the 接股 share count).
  const line = (label, { main, note, chip, muted, level, remark }) => `<div class="tracking-line${muted ? " is-muted" : ""}${level ? ` is-${level}` : ""}">
      <dt>${e(label)}</dt><dd><span class="tracking-main">${e(main)}</span>${chip ? ` <span class="tracking-chip${chip.level ? ` is-${chip.level}` : ""}">${e(chip.text)}</span>` : ""}${remark ? `<small>${e(remark)}</small>` : ""}${note ? `<small>${e(note)}</small>` : ""}</dd>
    </div>`;
  const open = isOpen(view) || view.outcome === "AWAITING_RESULT";
  const lines = [];
  if (view.outcome === "ACTIVE") {
    const maturity = maturityLine(view, asOf);
    lines.push(line(maturity.label, maturity), line("配息", couponLine(view)), line("出場", exitLine(view, asOf)), line("接股", conversionLine(view)));
  } else if (open) {
    const maturity = maturityLine(view, asOf);
    lines.push(line(maturity.label, maturity), line("配息", couponLine(view)));
  } else {
    lines.push(line("結果", resultLine(view)), line("配息", paidLine(view)));
    if (view.outcome === "MATURED_CONVERTED") lines.push(line("接股", { ...deliveredLine(view), level: "danger" }));
  }
  const symbols = (view.underlyings ?? []).map(shortSymbol).join("、") || "—";
  const header = [view.issuerDisplayName || view.issuer, view.currency, view.productType].filter(Boolean).join(" · ");
  return `<article class="backend-rfq-card tracking-card ${open ? "is-open" : "is-ended"}${view.outcome === "MATURED_CONVERTED" ? " is-converted" : ""}">
    <header><div><strong>${e(view.productCode)}</strong><small>${e(header)}</small></div>
      <span class="tracking-badge">${e(view.outcomeLabel)}</span></header>
    <p class="tracking-underlyings">${e(symbols)}</p>
    <dl class="tracking-lines">${lines.join("")}</dl>
    <details class="tracking-details"${lazyDetails ? ` data-tracking-details="${e(view.productCode)}"` : ""}>
      <summary>條款與明細</summary>${lazyDetails ? "" : trackingDetailsHtml(view, { asOf, escapeHtml, tracked })}
    </details>
  </article>`;
}

/** What 「條款與明細」 unfolds to: the terms, the prices per underlying, the coupon schedule. */
export function trackingDetailsHtml(view, { asOf, escapeHtml, tracked = true }) {
  const e = value => escapeHtml(String(value ?? ""));
  const terms = view.terms ?? {};
  const facts = [
    ["交易日", formatDate(view.tradeDate)],
    ["發行日", view.issueDate ? `${formatDate(view.issueDate)}（估）` : "—"],
    ["最後評價日", formatDate(view.finalValuationDate)],
    ["到期日", formatDate(view.maturityDate)],
    ...(view.earlyTerminationDate ? [["提前到期日", formatDate(view.earlyTerminationDate)]] : []),
    ["天期", terms.tenor || "—"],
    ["保證配息", terms.guaranteedPeriods == null ? "—" : `${terms.guaranteedPeriods} 期`],
    ["年息", termPct(view.coupon?.annualPct)],
    ["轉換價", termPct(terms.strikePct)],
    ["KO", terms.koBarrierPct == null ? "—" : `${termPct(terms.koBarrierPct)}${terms.koType ? `（${terms.koType}）` : ""}`],
    ["下限 KI", terms.kiBarrierPct == null ? "無" : `${termPct(terms.kiBarrierPct)}${terms.kiType ? `（${terms.kiType}）` : ""}`]
  ];
  const legs = legPrices(view);
  // ADR 0094: an open product adds the latest close, the distances to KO and to the floor, and the
  // day each underlying locked (Memory).
  const priced = view.outcome === "ACTIVE" ? priceLegs(view) : null;
  const toneOfFloor = toFloor => toFloor < 0.05 ? "is-danger" : toFloor <= 0.15 ? "is-warn" : "";
  const legRows = legs.map((leg, index) => {
    const live = priced?.[index];
    const extra = priced
      ? `<td>${e(priceText(live.close, 2))}</td><td class="${live.toKo >= -0.03 && live.toKo < 0 ? "is-warn" : ""}">${e(formatSigned(live.toKo))}</td>
        <td class="${toneOfFloor(live.toFloor)}">${e(formatSigned(live.toFloor))}</td><td class="${live.lockedOn ? "is-locked" : ""}">${e(live.lockedOn ? formatShortDate(live.lockedOn) : "—")}</td>`
      : "";
    return `<tr><th scope="row">${e(leg.underlying)}</th><td>${e(priceText(leg.entry, 2))}</td>
      <td>${e(priceText(leg.strike, 4))}</td><td>${e(priceText(leg.ko, 4))}</td><td>${e(priceText(leg.ki, 4))}</td>${extra}</tr>`;
  }).join("");
  const legHead = `<th>標的</th><th>期初價</th><th>轉換價</th><th>KO 價</th><th>KI 價</th>${priced ? "<th>收盤</th><th>距 KO</th><th>距下限</th><th>鎖定日</th>" : ""}`;
  const pricesNote = priced
    ? `<p class="tracking-footnote">收盤截至 ${e(formatDate(view.prices.asOf))}；距下限以${priced[0].floorIsStrike ? "轉換價" : "KI 價"}計。收盤價判斷僅供參考，以發行機構通知為準。</p>`
    : "";
  const payments = view.couponPayments ?? [];
  // ADR 0095: a daily accrual's rows say what decided each coupon (保證, n/N 天, 計息中).
  const accrual = view.coupon?.basis === "ACCRUAL";
  const paymentRows = payments.map(([date, pct, note], index) => `<tr class="${date <= asOf ? "is-paid" : ""}"><td>${index + 1}</td>
      <td>${e(formatDate(date))}</td>${accrual ? `<td>${e(note || "—")}</td>` : ""}<td>${e(formatAmount(pct, view.currency))}</td><td>${e(formatPct(pct))}</td><td>${date <= asOf ? "已領" : "未到"}</td></tr>`).join("");
  const paymentNoteText = accrual
    ? `前 ${view.coupon.guaranteedPeriods} 期保證配息；之後每期＝年息 ÷ 12 × 達標天數 ÷ 當期交易日數，達標指所有標的收盤都不低於轉換價。週末與交易所休市日不計入天數；交易所臨時停止交易的日子依發行機構條款處理。天數依每日收盤估算${view.coupon.asOf ? `（截至 ${formatDate(view.coupon.asOf)}）` : ""}，金額以面額 ${faceText(view.currency)} 計；實際以發行機構通知為準。`
    : `配息依發行日起每月一期估算，金額以面額 ${faceText(view.currency)} 計；實際以發行機構通知為準。`;
  const action = tracked
    ? `<button type="button" class="secondary" data-tracking-remove="${e(view.productCode)}">取消追蹤</button>`
    : `<button type="button" class="secondary" data-tracking-follow="${e(view.productCode)}">加入追蹤</button>`;
  return `
      <dl class="tracking-facts">${facts.map(([label, value]) => `<div><dt>${e(label)}</dt><dd>${e(value)}</dd></div>`).join("")}</dl>
      ${legs.length ? `<div class="tracking-table"><table><thead><tr>${legHead}</tr></thead><tbody>${legRows}</tbody></table></div>${pricesNote}` : ""}
      ${payments.length ? `<div class="tracking-table"><table><thead><tr><th>期</th><th>付款日</th>${accrual ? "<th>計息</th>" : ""}<th>金額</th><th>配息</th><th></th></tr></thead><tbody>${paymentRows}</tbody></table></div>
      <p class="tracking-footnote">${e(paymentNoteText)}</p>` : ""}
      <div class="tracking-actions">${action}</div>`;
}

// ---------------------------------------------------------------------------------------------
// The dialog

const ADD_CHUNK = 1_000;
const PAGE = 120;
const SEARCH_DELAY_MS = 120;

export function createTrackingController({ request, escapeHtml, getUser = () => null, win = window }) {
  const doc = win.document;
  const dialog = doc.querySelector("#backendTracking");
  const form = doc.querySelector("#backendTrackingAdd");
  const input = doc.querySelector("#backendTrackingCodes");
  const fileInput = doc.querySelector("#backendTrackingFile");
  const errorText = doc.querySelector("#backendTrackingError");
  const statusText = doc.querySelector("#backendTrackingStatus");
  const summaryBox = doc.querySelector("#backendTrackingSummary");
  const listBox = doc.querySelector("#backendTrackingList");
  const chipsBox = doc.querySelector("#backendTrackingChips");
  const searchInput = doc.querySelector("#backendTrackingSearch");
  const issuerSelect = doc.querySelector("#backendTrackingIssuer");
  const sortSelect = doc.querySelector("#backendTrackingSort");
  const allToggle = doc.querySelector("#backendTrackingAll");
  const allLabel = doc.querySelector("#backendTrackingAllLabel");
  const clearButton = doc.querySelector("#backendTrackingClear");
  const moreButton = doc.querySelector("#backendTrackingMore");
  let filter = "";
  let mine = null;
  let others = null;
  let shown = PAGE;
  let busy = false;
  // Whose list `mine` is, so a list left from another sign-in on this page is never shown.
  let ownerId = null;
  let loadTicket = 0;
  let searchTimer = null;
  // The views on screen by product code, for filling 「條款與明細」 on opening.
  let onScreen = new Map();

  function setBusy(value) {
    busy = value;
    for (const element of form.querySelectorAll("button, input")) element.disabled = value;
  }

  /** 「含未追蹤商品」 swaps the list for every product of the catalog due within two months. */
  const showingAll = () => filter === "SOON" && allToggle.checked && others !== null;

  function source() {
    if (!mine) return [];
    return showingAll() ? others.products : mine.products;
  }

  function shownViews() {
    const issuer = issuerSelect.value;
    return sortForList(source().filter(view => (showingAll() || matchesFilter(view, filter, mine.window))
      && matchesQuery(view, searchInput.value)
      && (!issuer || (view.issuerDisplayName || view.issuer) === issuer)));
  }

  function renderChips() {
    const counts = countOutcomes(mine?.products ?? [], mine?.window ?? null);
    const total = mine?.products.length ?? 0;
    chipsBox.innerHTML = OUTCOME_FILTERS
      .filter(([value]) => value !== "AWAITING_RESULT" || counts.AWAITING_RESULT || filter === value)
      .map(([value, label]) => {
        const count = value ? counts[value] ?? 0 : total;
        return `<button type="button" data-tracking-filter="${value}" aria-pressed="${filter === value}">${escapeHtml(label)} <span>${count}</span></button>`;
      }).join("");
  }

  function renderIssuers() {
    const current = issuerSelect.value;
    const issuers = [...new Set(source().map(view => view.issuerDisplayName || view.issuer).filter(Boolean))].sort();
    issuerSelect.innerHTML = `<option value="">全部發行機構</option>${issuers
      .map(issuer => `<option value="${escapeHtml(issuer)}">${escapeHtml(issuer)}</option>`).join("")}`;
    issuerSelect.value = issuers.includes(current) ? current : "";
  }

  function render() {
    allLabel.hidden = filter !== "SOON";
    clearButton.hidden = !mine?.products.length;
    renderChips();
    if (!mine) { listBox.innerHTML = ""; summaryBox.textContent = ""; moreButton.hidden = true; return; }
    renderIssuers();
    const views = shownViews();
    const window = mine.window;
    const scope = showingAll()
      ? `${formatDate(window.from)} 至 ${formatDate(window.to)} 返還本金的全部商品 ${views.length} 檔`
      : `顯示 ${views.length} 檔`;
    const pricedAsOf = views.map(view => view.prices?.asOf).filter(Boolean).sort().at(-1);
    const prices = pricedAsOf
      ? `美股收盤截至 ${formatDate(pricedAsOf)}，日股收盤無法自動取得。`
      : "每日收盤價尚未更新，距 KO 與距下限暫不顯示。";
    summaryBox.textContent = mine.products.length || showingAll()
      ? `${scope}。資料日期 ${formatDate(mine.asOf)}；金額以面額 ${faceSummary(views)} 計。${prices}`
      : "";
    if (!views.length) {
      const empty = !mine.products.length && !showingAll()
        ? "還沒有追蹤任何商品。輸入商品代號，或匯入商品 CSV 就能開始。"
        : filter === "SOON" ? "未來兩個月沒有到期的商品。" : "沒有符合篩選的商品。";
      listBox.innerHTML = `<p class="backend-rfq-empty">${escapeHtml(empty)}</p>`;
      moreButton.hidden = true;
      return;
    }
    // Groups of the whole filtered list, so a heading counts its month even before 「顯示更多」.
    let budget = shown;
    const html = [];
    for (const group of groupByMonth(views)) {
      if (budget <= 0) break;
      const cards = sortGroup(group.views, sortSelect.value).slice(0, budget);
      budget -= cards.length;
      html.push(`<h3 class="tracking-group">${escapeHtml(group.label)}<span>${group.views.length} 檔</span></h3>${cards
        .map(view => trackingCardHtml(view, { asOf: mine.asOf, escapeHtml, tracked: mine.tracked.has(view.productCode), lazyDetails: true })).join("")}`);
    }
    onScreen = new Map(views.map(view => [view.productCode, view]));
    listBox.innerHTML = html.join("");
    moreButton.hidden = views.length <= shown;
    moreButton.textContent = `顯示更多（還有 ${views.length - shown} 檔）`;
    if (mine.missingCodes?.length) statusText.textContent = `下列代號已不在商品目錄中：${mine.missingCodes.join("、")}。`;
  }

  function fillDetails(details) {
    const view = details?.dataset.trackingDetails ? onScreen.get(details.dataset.trackingDetails) : null;
    if (!view || !mine) return;
    delete details.dataset.trackingDetails;
    details.insertAdjacentHTML("beforeend", trackingDetailsHtml(view, {
      asOf: mine.asOf, escapeHtml, tracked: mine.tracked.has(view.productCode)
    }));
  }

  // A list already on screen stays there while a newer one is read, and is left alone when nothing
  // changed, so opening the dialog again neither blanks it nor loses the scroll position.
  async function load() {
    const ticket = ++loadTicket;
    const user = getUser()?.id ?? null;
    if (user !== ownerId) { mine = null; others = null; ownerId = user; }
    const before = mine ? mine.source : null;
    errorText.textContent = "";
    if (mine) listBox.setAttribute("aria-busy", "true");
    else listBox.innerHTML = `<p class="backend-rfq-empty">載入中…</p>`;
    const wantsAll = filter === "SOON" && allToggle.checked;
    try {
      const [list, all] = await Promise.all([
        request("/lifecycle/watchlist"),
        wantsAll ? request("/lifecycle/maturing?scope=all") : null
      ]);
      if (ticket !== loadTicket) return;
      const source = JSON.stringify([list, all]);
      if (source === before) return;
      mine = { ...list, source, tracked: new Set(list.products.map(view => view.productCode)) };
      others = all;
    } catch (error) {
      if (ticket !== loadTicket) return;
      const message = error instanceof Error ? error.message : "無法載入商品追蹤。";
      errorText.textContent = mine ? `${message}（畫面為先前載入的資料）` : message;
      if (mine) return;
    } finally {
      if (ticket === loadTicket) listBox.removeAttribute("aria-busy");
    }
    render();
  }

  async function addCodes(codes, sourceName) {
    if (!codes.length) { errorText.textContent = "請輸入至少一個商品代號。"; return; }
    errorText.textContent = "";
    statusText.textContent = `正在加入 ${codes.length} 個代號…`;
    setBusy(true);
    const totals = { added: 0, alreadyTracked: 0, unknown: [], invalid: [] };
    try {
      for (let index = 0; index < codes.length; index += ADD_CHUNK) {
        const result = await request("/lifecycle/watchlist", {
          method: "POST",
          body: JSON.stringify({ codes: codes.slice(index, index + ADD_CHUNK) }),
          timeoutMs: 30_000
        });
        totals.added += result.added.length;
        totals.alreadyTracked += result.alreadyTracked.length;
        totals.unknown.push(...result.unknown);
        totals.invalid.push(...result.invalid);
      }
      const parts = [`${sourceName}：新加入 ${totals.added} 檔`];
      if (totals.alreadyTracked) parts.push(`${totals.alreadyTracked} 檔原本就在清單`);
      if (totals.unknown.length) {
        const listed = totals.unknown.slice(0, 20).join("、");
        parts.push(`查無此代號 ${totals.unknown.length} 個（${listed}${totals.unknown.length > 20 ? "…" : ""}）`);
      }
      if (totals.invalid.length) parts.push(`格式不符 ${totals.invalid.length} 個`);
      statusText.textContent = `${parts.join("，")}。`;
      if (sourceName === "輸入") input.value = "";
      await load();
    } catch (error) {
      statusText.textContent = "";
      errorText.textContent = error instanceof Error ? error.message : "加入追蹤失敗。";
    } finally {
      setBusy(false);
    }
  }

  async function removeCodes(body, confirmText) {
    if (confirmText && !win.confirm(confirmText)) return;
    errorText.textContent = "";
    try {
      await request("/lifecycle/watchlist/remove", { method: "POST", body: JSON.stringify(body) });
      statusText.textContent = "";
      await load();
    } catch (error) {
      errorText.textContent = error instanceof Error ? error.message : "取消追蹤失敗。";
    }
  }

  form.addEventListener("submit", event => {
    event.preventDefault();
    if (!busy) void addCodes(splitCodes(input.value), "輸入");
  });
  doc.querySelector("#backendTrackingImport").addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (!file || busy) return;
    if (file.size > 5_000_000) { errorText.textContent = "檔案超過 5 MB，請只保留商品代號欄後再匯入。"; return; }
    const codes = codesFromCsv(decodeCsvBytes(new Uint8Array(await file.arrayBuffer())));
    if (!codes) { errorText.textContent = "檔案中找不到「商品代號」欄，也沒有可辨識的商品代號。"; return; }
    await addCodes(codes, `匯入 ${file.name}`);
  });
  // The click comes before the section opens, so it opens already filled; toggle covers the browser
  // opening it by itself (find in page) and does not bubble, hence the capture.
  listBox.addEventListener("toggle", event => fillDetails(event.target), true);
  listBox.addEventListener("click", event => {
    const summary = event.target.closest?.("summary");
    if (summary) { fillDetails(summary.parentElement); return; }
    const remove = event.target.closest?.("[data-tracking-remove]");
    if (remove) { void removeCodes({ codes: [remove.dataset.trackingRemove] }); return; }
    const follow = event.target.closest?.("[data-tracking-follow]");
    if (follow) void addCodes([follow.dataset.trackingFollow], "加入");
  });
  chipsBox.addEventListener("click", event => {
    const chip = event.target.closest?.("[data-tracking-filter]");
    if (!chip || chip.dataset.trackingFilter === filter) return;
    filter = chip.dataset.trackingFilter;
    shown = PAGE;
    statusText.textContent = "";
    if (filter === "SOON" && allToggle.checked && others === null) void load();
    else render();
  });
  allToggle.addEventListener("change", () => {
    shown = PAGE;
    if (allToggle.checked && others === null) void load();
    else render();
  });
  searchInput.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { shown = PAGE; render(); }, SEARCH_DELAY_MS);
  });
  issuerSelect.addEventListener("change", () => { shown = PAGE; render(); });
  sortSelect.addEventListener("change", () => render());
  moreButton.addEventListener("click", () => { shown += PAGE; render(); });
  clearButton.addEventListener("click", () => {
    void removeCodes({ all: true }, `確定要清空追蹤清單（共 ${mine?.products.length ?? 0} 檔）？商品本身不受影響，之後可以再加入。`);
  });
  doc.querySelector("#backendTrackingDownload").addEventListener("click", () => {
    const views = shownViews();
    if (!views.length) { errorText.textContent = "目前沒有可下載的商品。"; return; }
    const blob = new Blob([trackingCsv(views)], { type: "text/csv;charset=utf-8" });
    const link = doc.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `${showingAll() ? "maturing-all" : "my-products"}-${mine.asOf}.csv`;
    doc.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  });
  doc.querySelector("#closeBackendTracking").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", event => {
    if (event.target === dialog) dialog.close();
  });

  return {
    async openTracking() {
      errorText.textContent = "";
      if (!dialog.open) dialog.showModal();
      await load();
    }
  };
}
