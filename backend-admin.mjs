// What an operator typed as a price: digits with an optional decimal part, thousands separators
// allowed. Anything else, zero or a negative number is refused rather than guessed at.
export function parseManualEntryPrice(text) {
  const cleaned = String(text).normalize("NFKC").trim().replaceAll(",", "");
  if (!/^\d+(\.\d+)?$/u.test(cleaned)) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) && value > 0 ? value : null;
}

// 債轉股 CSV: the columns the converted view shows, in its order, as it shows them.
function lifecyclePercentText(value) {
  return Number.isFinite(value) ? `${Number(value.toFixed(6))}%` : "";
}

function csvField(value) {
  let text = value == null ? "" : String(value);
  // A cell Excel would read as a formula is written as text.
  if (/^[=+@\t\r]/u.test(text)) text = `'${text}`;
  return /[",\r\n]/u.test(text) ? `"${text.replaceAll("\"", "\"\"")}"` : text;
}

export function convertedProductsCsv(products) {
  const header = ["交易日", "最後評價日", "到期日", "提前到期日", "狀態", "轉換標的", "轉換價", "轉換時收盤價", "前一日收盤價", "發行機構", "商品代號",
    "Product", "Currency", "Guaranteed Periods (m)",
    ...[1, 2, 3, 4, 5].flatMap(index => [`BBG Code ${index}`, `期初進場價 ${index}`]),
    "Strike (%)", "KO Type", "KO Barrier (%)", "Coupon p.a. (%)", "NotePrice (%)", "Tenor", "Barrier Type",
    "KI Barrier (%)", "Observation Frequency"];
  const rows = (products || []).map(product => [
    product.tradeDate, product.finalValuationDate, product.maturityDate, product.earlyTerminationDate, product.status,
    product.conversionUnderlying, product.conversionStrikePrice, product.conversionPriceAtConversion, product.previousClose,
    product.issuerDisplayName || product.issuer,
    product.productCode, product.productType, product.currency, product.guaranteedPeriodsMonths,
    ...[0, 1, 2, 3, 4].flatMap(index => {
      const item = (product.underlyings || [])[index];
      const price = Number(item?.initialEntryPrice);
      return [item?.underlying, item?.initialEntryPrice == null || !Number.isFinite(price) ? "" : price.toFixed(2)];
    }),
    lifecyclePercentText(product.conversionPricePct), product.koObservationType, lifecyclePercentText(product.koBarrierPct),
    lifecyclePercentText(product.couponPaPct), lifecyclePercentText(product.notePricePct), product.tenorLabel,
    product.downsideObservationType, lifecyclePercentText(product.downsideBarrierPct), product.paymentFrequency
  ]);
  // The BOM makes Excel read the file as UTF-8.
  return `\uFEFF${[header, ...rows].map(row => row.map(csvField).join(",")).join("\r\n")}\r\n`;
}

const LIFECYCLE_DATE_LABELS = Object.freeze({ finalValuationDate: "最後評價日", maturityDate: "到期日" });
const MAX_LIFECYCLE_IMPORT_BYTES = 2 * 1024 * 1024;

// ADR 0073. The upload travels as base64 inside JSON; chunks keep String.fromCharCode's argument
// list short enough for every browser.
export function bytesToBase64(bytes) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

export function lifecycleImportSummary(preview) {
  const errors = (preview.errors || []).length;
  const counts = `共 ${preview.rows} 列：新增 ${(preview.created || []).length}、更正 ${(preview.corrected || []).length}、沒有變動 ${preview.unchanged}`;
  if (errors) return `${counts}；有 ${errors} 個錯誤，修正前不能套用。`;
  if (!(preview.created || []).length && !(preview.corrected || []).length) return `${counts}；沒有需要寫入的內容。`;
  return `${counts}。確認無誤後按「套用」。`;
}

// ADR 0072. Accepts 2027/01/22, 2027-01-22, 2027.1.22 or 20270122 and returns an existing
// calendar date as YYYY-MM-DD, or null.
export function parseManualDate(text) {
  const cleaned = String(text).normalize("NFKC").trim();
  const match = /^(\d{4})[/.-]?(\d{1,2})[/.-]?(\d{1,2})$/u.exec(cleaned);
  if (!match || (!/[/.-]/u.test(cleaned) && cleaned.length !== 8)) return null;
  const iso = `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
  const parsed = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === iso ? iso : null;
}

// ADR 0069. What each manual-review code means to the operator, and what to do about it.
const LIFECYCLE_REVIEW_REASONS = Object.freeze({
  LIFECYCLE_SUBJECT_NOT_RECOGNIZED: ["主旨無法辨識", "主旨要有 deal 與商品代碼，代碼前後要有空格（例如 1005 deal-1 PXXX JPM）。修正後重新轉寄。"],
  LIFECYCLE_ISSUER_TABLE_NOT_RECOGNIZED: ["信中沒有可辨識的發行機構表格", "可能是圖片、參考報價或欄位被改過。請轉寄含發行機構原始文字表格的成交信。"],
  LIFECYCLE_QUOTE_COUNT_MISMATCH: ["表格筆數與主旨的商品代碼數不符", "一封信放一個商品；多個商品時，要在同一張表格裡且筆數相同。"],
  LIFECYCLE_MULTIPLE_COMPLETE_QUOTES: ["表格裡有多筆完整報價", "只留下成交的那一筆後重新轉寄。"],
  LIFECYCLE_ISSUER_TABLE_AMBIGUOUS: ["表格同時符合多家發行機構格式", "請洽系統管理者確認。"],
  LIFECYCLE_TRADE_DATE_NOT_FOUND: ["找不到交易日", "表格沒有日期時，主旨要有 MMDD（例如 1005）。"],
  LIFECYCLE_HTML_BODY_NOT_PRESENT: ["郵件沒有 HTML 內文", "請以 HTML 格式轉寄。"],
  LIFECYCLE_TNEF_BODY_NOT_DECODABLE: ["Outlook 附件 winmail.dat 解不開", "請改以 HTML 格式轉寄。"],
  LIFECYCLE_SENDER_NOT_AUTHORIZED: ["寄件者不在允許清單", "請由允許的信箱轉寄。"],
  LIFECYCLE_EARLY_TERMINATION_PRODUCT_NOT_FOUND: ["提前到期通知的商品不在資料庫", "先匯入該商品的成交信，再重寄通知。"],
  LIFECYCLE_EARLY_TERMINATION_PRODUCT_DUPLICATE: ["提前到期附件有重複的商品代碼", "刪除重複列後重寄。"],
  LIFECYCLE_EARLY_TERMINATION_CSV_HEADERS_INVALID: ["提前到期 CSV 表頭不正確", "使用規定的兩個表頭後重寄。"],
  LIFECYCLE_EARLY_TERMINATION_DATE_FORMAT_INVALID: ["提前到期日期格式不正確", "日期用 YYYYMMDD 後重寄。"],
  LIFECYCLE_EARLY_TERMINATION_CSV_AMBIGUOUS: ["一封信有多個提前到期 CSV", "每封只附一個 CSV。"]
});

export function lifecycleReviewReason(errorCode) {
  const known = LIFECYCLE_REVIEW_REASONS[errorCode];
  return known ? { label: known[0], advice: known[1] } : { label: errorCode || "原因不明", advice: "請洽系統管理者。" };
}

// ADR 0071: an early-termination notice now marks the products it can and lists only the missing
// codes, so its review reads differently from a notice that was rejected whole.
export function lifecycleReviewText(review) {
  if (!review?.earlyTermination) return lifecycleReviewReason(review?.errorCode);
  const missing = (review.products || []).length;
  return {
    label: `提前到期通知有 ${missing} 個代號不在資料庫`,
    advice: `其餘 ${review.earlyTermination.appliedCount} 筆已標記提前到期。下列代號請先寄成交信匯入，再寄只含這些代號的 CSV；確定不需要就結案。`
  };
}

export function lifecycleReviewProductLine(review, product) {
  const date = product.earlyTerminationDate ? `（提前到期 ${product.earlyTerminationDate}）` : "";
  if (review?.earlyTermination) {
    return `${product.productCode}${date}：${product.imported ? "成交信已匯入，請重寄 CSV" : "不在資料庫"}`;
  }
  return product.imported
    ? `${product.productCode}：已匯入（交易日 ${product.tradeDate || "—"}）`
    : `${product.productCode}：未匯入`;
}

// ADR 0077: final valuation judgement. Clear cases are written by the system; these are the
// reasons a product is left for ADMIN/PS to decide by hand.
const FINAL_VALUATION_REASONS = Object.freeze({
  CLOSE_UNAVAILABLE: "評價日收盤價抓不到（日股或資料商沒有資料），請依發行機構通知判定",
  NOT_A_TRADING_DAY: "評價日當天該標的沒有交易",
  SPLIT_SUSPECTED: "期初價與交易日收盤相差超過 15%，可能有股票分割",
  NEAR_TIE: "最差與次差標的表現相差不到 0.5%",
  NEAR_BARRIER: "最差標的距轉換價或 KI 價不到 0.5%",
  AKI_PATH: "AKI 商品的最差標的介於 KI 價與轉換價之間，要看存續期間是否曾觸及 KI",
  TERMS_MISSING: "缺轉換價，或下限價觀察方式無法判讀",
  KO_POSSIBLE: "存續期間的收盤曾接近或達到 KO 價，可能已提前出場，請確認是否應為 K"
});

const OUTCOME_LABELS = Object.freeze({ E: "E 到期無交割", S: "S 轉換股票", K: "K 提前出場" });

export function finalValuationReasonText(code) {
  return FINAL_VALUATION_REASONS[code] || code || "原因不明";
}

export function finalValuationOutcomeLabel(result) {
  return OUTCOME_LABELS[result] || "—";
}

// ADR 0080: what the KO schedule found for a review that may have knocked out.
export function finalValuationKoText(ko) {
  if (!ko) return "";
  if (ko.status === "UNKNOWN") {
    const why = { STEP_DOWN: "KO 價逐期遞減，系統尚未支援", ENTRY: "缺期初價", TERMS: "缺 KO 價", CALENDAR: "收盤資料不足" }[ko.reason];
    return `無法計算 KO：${why || "條件不足"}`;
  }
  const parts = [`發行日 ${ko.issueDate || "—"}`, `觀察起 ${ko.observationStart || "—"}`];
  if (ko.status === "KO") parts.push(`KO 日 ${ko.koDate}`);
  if (ko.status === "NEAR") parts.push(`${ko.koDate} 收盤距 KO 價不到 0.5%`);
  if (ko.coupon) parts.push(`當期配息 第 ${ko.coupon.period} 期 ${ko.coupon.n}/${ko.coupon.N}`);
  if (ko.suggestedEarlyTerminationDate) parts.push(`建議提前到期日 ${ko.suggestedEarlyTerminationDate}`);
  return parts.join("｜");
}

// ADR 0086: the recorded early-termination date checked against the KO day the closes show.
const EARLY_TERMINATION_STATUS = Object.freeze({
  MATCH: "相符",
  LAG_DIFFERS: "KO 日相符，付款天數不同",
  MISMATCH: "不符",
  UNCERTAIN: "太接近 KO 價，無法判斷",
  NO_KO: "收盤未達 KO 價",
  UNKNOWN: "無法比對",
  WAITING: "等待收盤資料",
  ACCEPTED: "已採用新日期",
  KEPT: "維持原日期"
});

const EARLY_TERMINATION_UNKNOWN = Object.freeze({
  NO_CLOSES: "含日股或無法辨識的代號，抓不到收盤價",
  SPLIT_SUSPECTED: "期初價與交易日收盤相差超過 15%，可能有股票分割",
  STEP_DOWN: "KO 價逐期遞減，系統尚未支援",
  ENTRY: "缺期初價",
  TERMS: "缺 KO 價或連結標的",
  CALENDAR: "收盤資料不足",
  CLOSES_NOT_YET: "收盤資料尚未涵蓋記錄的日期"
});

export function earlyTerminationStatusLabel(status) {
  return EARLY_TERMINATION_STATUS[status] || status || "—";
}

export function earlyTerminationCheckText(item) {
  if (!item) return "";
  if (item.status === "UNKNOWN") return `無法比對：${EARLY_TERMINATION_UNKNOWN[item.reason] || "條件不足"}`;
  const lag = item.paymentLag == null ? "付款天數未知" : `付款為 KO 後第 ${item.paymentLag} 個營業日`;
  const parts = [];
  if (item.status === "LAG_DIFFERS") {
    parts.push(`KO 日 ${item.koDate} 相符`);
    parts.push(`記錄的日期是 KO 後第 ${item.recordedLag} 個營業日，${item.paymentLag == null ? "這檔商品的付款天數未知" : `規則為第 ${item.paymentLag} 個`}`);
  } else if (item.status === "MISMATCH") {
    parts.push(item.koDate
      ? `收盤 KO 日 ${item.koDate}（${lag}）`
      : `收盤最早在 ${item.nearKoDate || "—"} 接近 KO 價（差距 0.5% 以內），未確實達到`);
    parts.push(`記錄的日期對應 KO 日 ${item.recordedKoDate || "—"}`);
  } else if (item.status === "UNCERTAIN") {
    parts.push(`記錄的日期對應 KO 日 ${item.recordedKoDate || "—"}，當時收盤距 KO 價不到 0.5%`);
    if (item.koDate) parts.push(`以收盤精確計算為 ${item.koDate}（${lag}）`);
  } else if (item.status === "NO_KO") {
    parts.push(`觀察期間（${item.observationStart || "—"} 起，收盤資料至 ${item.closesThrough || "—"}）收盤都未達 KO 價，請確認 KO 價或結果是否為 K`);
  }
  if (item.coupon) parts.push(`當期配息 第 ${item.coupon.period} 期 ${item.coupon.n}/${item.coupon.N}`);
  return parts.join("｜");
}

export function finalValuationLegText(leg) {
  const price = value => Number.isFinite(value)
    ? value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 })
    : "—";
  const change = Number.isFinite(leg?.performance) ? `${((leg.performance - 1) * 100).toFixed(1)}%` : "—";
  return `${leg?.underlying || "—"}：期初 ${price(leg?.entry)}｜評價日收盤 ${price(leg?.close)}｜${change}`;
}

// The product table is 29 columns wide, so a page of 200 rows costs the browser a long layout. Rows
// go in this many at a time, with the page free to paint and answer clicks in between (ADR 0099).
const LIFECYCLE_ROWS_PER_STEP = 50;

export function createAdminController({ request, getUser, escapeHtml, formatDateTime }) {
  const adminRegistrationReviewDialog = document.querySelector("#backendRegistrationReview");
  const adminRegistrationReviewList = document.querySelector("#backendRegistrationReviewList");
  const adminRegistrationReviewError = document.querySelector("#backendRegistrationReviewError");
  const adminRegistrationReviewStatus = document.querySelector("#backendRegistrationReviewStatus");
  const adminRegistrationDuplicateNote = document.querySelector("#backendRegistrationDuplicateNote");
  const adminAccountsDialog = document.querySelector("#backendAccounts");
  const adminAccountsList = document.querySelector("#backendAccountsList");
  const adminAccountsError = document.querySelector("#backendAccountsError");
  const adminAccountsStatus = document.querySelector("#backendAccountsStatus");
  const accountLookupRow = document.querySelector("#backendAccountLookup");
  const accountLookupInput = document.querySelector("#backendAccountLookupInput");
  const accountLookupBtn = document.querySelector("#backendAccountLookupBtn");
  const accountLookupResult = document.querySelector("#backendAccountLookupResult");
  const adminOutboundDialog = document.querySelector("#backendOutboundArchive");
  const adminOutboundList = document.querySelector("#backendOutboundArchiveList");
  const adminOutboundError = document.querySelector("#backendOutboundArchiveError");
  const adminOutboundSubject = document.querySelector("#backendOutboundArchiveSubject");
  const adminOutboundMeta = document.querySelector("#backendOutboundArchiveMeta");
  const adminOutboundFrame = document.querySelector("#backendOutboundArchiveFrame");
  const adminTimelinesDialog = document.querySelector("#backendRfqTimelines");
  const adminTimelinesList = document.querySelector("#backendRfqTimelinesList");
  const adminTimelinesError = document.querySelector("#backendRfqTimelinesError");
  const adminRfqPerformance = document.querySelector("#backendRfqPerformance");
  const adminRfqHealth = document.querySelector("#backendRfqHealth");
  const adminMarketHealth = document.querySelector("#backendMarketHealth");
  const adminLifecycleDialog = document.querySelector("#backendLifecycleProducts");
  const adminLifecycleList = document.querySelector("#backendLifecycleList");
  const adminLifecycleHealth = document.querySelector("#backendLifecycleHealth");
  const adminLifecycleError = document.querySelector("#backendLifecycleError");
  const adminLifecycleExport = document.querySelector("#backendLifecycleExport");
  const adminLifecycleReprocess = document.querySelector("#backendLifecycleReprocess");
  const adminLifecycleImport = document.querySelector("#backendLifecycleImport");
  const adminLifecycleImportFile = document.querySelector("#backendLifecycleImportFile");
  const adminLifecycleImportPreview = document.querySelector("#backendLifecycleImportPreview");
  // ADR 0073: the uploaded file is kept until it is applied or cancelled, because apply sends the
  // same bytes again with the plan hash the preview returned.
  let pendingLifecycleImport = null;
  const adminLifecycleNote = document.querySelector("#backendLifecycleNote");
  const adminLifecycleLoadMore = document.querySelector("#backendLifecycleLoadMore");
  const adminLifecycleFilters = document.querySelector("#backendLifecycleFilters");
  const adminLifecycleFiltersReset = document.querySelector("#backendLifecycleFiltersReset");
  const adminLifecycleTitle = document.querySelector("#backendLifecycleTitle");
  const adminLifecycleStatusLabel = document.querySelector("#backendLifecycleStatusLabel");
  const adminConvertedExport = document.querySelector("#backendConvertedExport");
  const rfqControlsDialog = document.querySelector("#backendRfqControls");
  const rfqControlsError = document.querySelector("#backendRfqControlsError");
  const rfqControlsStatus = document.querySelector("#backendRfqControlsStatus");
  const rfqIntakeBox = document.querySelector("#backendRfqIntake");
  const issuerControlsList = document.querySelector("#backendIssuerControls");
  const blocklistDialog = document.querySelector("#backendBlocklist");
  const blocklistError = document.querySelector("#backendBlocklistError");
  const blocklistStatus = document.querySelector("#backendBlocklistStatus");
  const blocklistForm = document.querySelector("#backendBlocklistForm");
  const blocklistSymbol = document.querySelector("#backendBlocklistSymbol");
  const blocklistReason = document.querySelector("#backendBlocklistReason");
  const blocklistList = document.querySelector("#backendBlocklistList");
  let lifecycleProducts = [];
  let lifecycleTotal = 0;
  let lifecycleLoading = false;
  // The newest list request wins: an answer to an earlier one (another mode or filter) is dropped.
  let lifecycleTicket = 0;
  let lifecyclePanelTicket = 0;
  let lifecycleRowQueue = [];
  let lifecycleRowTimer = null;
  // Whose list, in which mode, is on screen; null when there is none.
  let lifecycleShown = null;
  let lifecycleHealthData = null;
  let lifecycleFinals = null;
  let lifecycleEarlyChecks = null;
  let lifecycleKoWatch = null;
  // 債轉股 reuses this dialog: the same columns, only products recorded as S, plus 轉換標的.
  let lifecycleConvertedMode = false;

  function formatPercent(value) {
    return Number.isFinite(value) ? `${Number(value.toFixed(6))}%` : "—";
  }

  function renderLifecycleHealth(health) {
    const counts = items => Object.fromEntries((items || []).map(item => [item.status, item.count]));
    const messages = counts(health.messages);
    const products = counts(health.products);
    const prices = counts(health.entryPrices);
    const parserErrors = (health.parserErrors || [])
      .map(item => `${escapeHtml(item.errorCode)} ${escapeHtml(item.count)}`)
      .join("｜");
    const reprocessable = Number(health.reprocessableManualReviews || 0);
    adminLifecycleReprocess.hidden = reprocessable < 1;
    adminLifecycleReprocess.textContent = reprocessable > 0
      ? `以新版解析器重試 ${reprocessable} 封`
      : "重新解析待檢查郵件";
    adminLifecycleHealth.innerHTML = `<article><strong>自動入庫狀態</strong>
      <p>郵件：已入庫 ${messages.IMPORTED || 0}｜人工檢查 ${messages.MANUAL_REVIEW || 0}｜已結案 ${messages.DUPLICATE || 0}｜失敗 ${messages.FAILED || 0}</p>
      <p>商品：有效 ${products.ACTIVE || 0}｜待期初價 ${products.PENDING_ENTRY_PRICES || 0}</p>
      <p>期初價：完成 ${prices.AVAILABLE || 0}｜待查 ${prices.PENDING || 0}｜暫無資料 ${prices.UNAVAILABLE || 0}</p>
      ${parserErrors ? `<p>解析錯誤：${parserErrors}</p>` : ""}
      <small>收件地址 ${escapeHtml(health.inboundAddress)}｜更新 ${escapeHtml(formatDateTime(health.generatedAt))}</small>
    </article>${renderManualReviews(health.manualReviews || [])}${renderFinalValuations(lifecycleFinals)}${renderKoWatch(lifecycleKoWatch)}${renderEarlyTerminationChecks(lifecycleEarlyChecks)}`;
    lifecycleHealthData = health;
  }

  async function refreshFinalValuations() {
    lifecycleFinals = await request("/admin/lifecycle/final-valuations");
    if (lifecycleHealthData) renderLifecycleHealth(lifecycleHealthData);
  }

  async function refreshEarlyTerminationChecks() {
    lifecycleEarlyChecks = await request("/admin/lifecycle/early-termination-checks");
    if (lifecycleHealthData) renderLifecycleHealth(lifecycleHealthData);
  }

  // ADR 0094: open products whose stored closes reached the KO, still without an early termination.
  async function refreshKoWatch() {
    lifecycleKoWatch = await request("/admin/lifecycle/ko-watch");
    if (lifecycleHealthData) renderLifecycleHealth(lifecycleHealthData);
  }

  const KO_WATCH_REASONS = {
    NO_CLOSES: "缺收盤價（日股或抓取失敗）", SPLIT_SUSPECTED: "期初價疑似未經分割調整", ENTRY: "缺期初價",
    TERMS: "缺 KO 條件", STEP_DOWN: "KO 逐期遞減", CALENDAR: "收盤日不足"
  };

  function koWatchLegs(item) {
    return (item.legs || []).map(leg => {
      const ko = Number.isFinite(leg.entry) && Number.isFinite(item.koBarrierPct) ? leg.entry * item.koBarrierPct / 100 : null;
      const distance = ko && Number.isFinite(leg.close) ? `${((leg.close / ko - 1) * 100).toFixed(1)}%` : "—";
      return `${escapeHtml(leg.underlying)} ${escapeHtml(leg.close ?? "—")}（距 KO ${escapeHtml(distance)}${leg.lockedOn ? `，${escapeHtml(leg.lockedOn)} 鎖定` : ""}）`;
    }).join("<br>");
  }

  function koWatchRow(item, actionable) {
    const code = escapeHtml(item.productCode);
    const period = item.coupon ? `第 ${escapeHtml(item.coupon.period)} 期 ${escapeHtml(item.coupon.n)}/${escapeHtml(item.coupon.N)}` : "";
    const tight = item.safeKoDate && item.safeKoDate !== item.koDate
      ? `<br><small>距 KO 價 0.5% 內；確定達標日 ${escapeHtml(item.safeKoDate)}</small>`
      : (!item.safeKoDate && item.status === "KO" ? "<br><small>收盤距 KO 價不到 0.5%，請核對條款書</small>" : "");
    const actions = actionable ? `<td><div class="backend-registration-actions">
        <input type="text" inputmode="numeric" data-kw-date aria-label="${code} 提前到期日" placeholder="提前到期日 2026/11/02" value="${escapeHtml(item.suggestedEarlyTerminationDate || "")}">
        <button type="button" class="secondary" data-kw-product="${code}" data-kw-action="ACCEPT">記錄提前到期</button>
        <button type="button" class="secondary" data-kw-product="${code}" data-kw-action="DISMISS">不採用</button>
      </div></td>` : "";
    return `<tr>
      <td><strong>${code}</strong><br><small>${escapeHtml(item.issuer || "")}｜KO ${escapeHtml(formatPercent(item.koBarrierPct))} ${escapeHtml(item.koObservationType || "")}</small></td>
      <td>${escapeHtml(item.koDate || "—")}${tight}${period ? `<br><small>${period}</small>` : ""}</td>
      <td>${escapeHtml(item.suggestedEarlyTerminationDate || "—")}</td>
      <td><small>${koWatchLegs(item)}</small></td>
      ${actions}
    </tr>`;
  }

  function renderKoWatch(watch) {
    if (!watch) return "";
    const counts = watch.counts || {};
    const knocked = watch.knockedOut || [];
    const near = watch.near || [];
    const store = watch.store || {};
    const reasons = Object.entries(watch.unknownReasons || {})
      .map(([reason, count]) => `${KO_WATCH_REASONS[reason] || reason} ${count}`).join("、");
    const summary = [
      `已觸發 ${counts.KO || 0}`, `距 KO 0.5% 內 ${counts.NEAR || 0}`, `未觸發 ${counts.NONE || 0}`,
      `無法判斷 ${counts.UNKNOWN || 0}${reasons ? `（${reasons}）` : ""}`,
      // 「已觸發」 leaves out a KO marked 「不採用」 for the same KO day; it is counted here instead.
      ...(counts.DISMISSED ? [`已標為不採用 ${counts.DISMISSED}`] : [])
    ].join("｜");
    const storeText = store.listings
      ? `收盤資料 ${store.listings} 檔美股，最新 ${store.latest || "—"}，最舊 ${store.oldest || "—"}${store.errors ? `，抓取失敗 ${store.errors} 檔` : ""}${store.fetchedAt ? `；更新 ${formatDateTime(store.fetchedAt)}` : ""}`
      : "收盤資料尚未建立（每天台北 07:20–09:39 更新）";
    const head = "<thead><tr><th>商品</th><th>收盤 KO 日</th><th>建議提前到期日</th><th>各標的收盤</th>";
    const nearBlock = near.length ? `<details>
      <summary>距 KO 價 0.5% 內（${near.length} 檔，僅供參考）</summary>
      <div class="backend-accounts-list"><table>${head}</tr></thead><tbody>${near.map(item => koWatchRow(item, false)).join("")}</tbody></table></div>
    </details>` : "";
    return `<details class="backend-lifecycle-reviews" ${knocked.length ? "open" : ""}>
      <summary>收盤價已達 KO（尚未記錄提前到期 ${knocked.length} 檔）</summary>
      <p><small>系統每天以美股收盤價檢查存續商品是否已觸發 KO；只列出、不自動修改，請依發行機構通知「記錄提前到期」或「不採用」。${escapeHtml(summary)}。${escapeHtml(storeText)}。</small></p>
      ${knocked.length ? `<div class="backend-accounts-list"><table>${head}<th>處理</th></tr></thead><tbody>${knocked.map(item => koWatchRow(item, true)).join("")}</tbody></table></div>` : ""}
      ${nearBlock}
    </details>`;
  }

  async function resolveKoWatch(button) {
    const productCode = button.dataset.kwProduct;
    const action = button.dataset.kwAction;
    const date = button.closest("tr")?.querySelector("input[data-kw-date]")?.value.trim() || "";
    if (action === "ACCEPT" && !date) {
      adminLifecycleError.textContent = `請先填 ${productCode} 的提前到期日。`;
      return;
    }
    const question = action === "ACCEPT"
      ? `確定記錄 ${productCode} 已 KO，提前到期日 ${date}？商品會改為已提前到期。`
      : `確定不採用 ${productCode} 這次的收盤 KO？同一個 KO 日之後不再列出。`;
    if (!window.confirm(question)) return;
    button.disabled = true;
    adminLifecycleError.textContent = "";
    try {
      await request("/admin/lifecycle/ko-watch/resolve", {
        method: "POST",
        body: JSON.stringify(action === "ACCEPT" ? { productCode, action, earlyTerminationDate: date } : { productCode, action })
      });
      await refreshKoWatch();
      if (action === "ACCEPT") void loadLifecycleProducts(true).catch(error => { adminLifecycleError.textContent = error.message; });
    } catch (error) {
      adminLifecycleError.textContent = error.message;
      button.disabled = false;
    }
  }

  function earlyTerminationRow(item) {
    const code = escapeHtml(item.productCode);
    return `<tr>
      <td><strong>${code}</strong><br><small>${escapeHtml(item.issuer || "")}</small></td>
      <td>${escapeHtml(item.earlyTerminationDate)}</td>
      <td>${escapeHtml(item.suggestedEarlyTerminationDate || "—")}</td>
      <td><strong>${escapeHtml(earlyTerminationStatusLabel(item.status))}</strong><br><small>${escapeHtml(earlyTerminationCheckText(item))}</small></td>
      <td><div class="backend-registration-actions">
        <input type="text" inputmode="numeric" data-et-date aria-label="${code} 提前到期日" placeholder="提前到期日 2026/11/02" value="${escapeHtml(item.suggestedEarlyTerminationDate || "")}">
        <button type="button" class="secondary" data-et-product="${code}" data-et-action="ACCEPT">改為此日期</button>
        <button type="button" class="secondary" data-et-product="${code}" data-et-action="KEEP">維持原日期</button>
      </div></td>
    </tr>`;
  }

  function renderEarlyTerminationChecks(checks) {
    if (!checks) return "";
    const counts = checks.counts || {};
    const review = checks.review || [];
    const unknown = checks.unknown || [];
    const summary = ["MATCH", "LAG_DIFFERS", "MISMATCH", "UNCERTAIN", "NO_KO", "UNKNOWN", "WAITING", "ACCEPTED", "KEPT"]
      .filter(status => counts[status])
      .map(status => `${earlyTerminationStatusLabel(status)} ${counts[status]}`);
    if (checks.unchecked) summary.push(`尚未比對 ${checks.unchecked}`);
    if (!summary.length) return "";
    const head = "<thead><tr><th>商品</th><th>已記錄提前到期日</th><th>系統推算</th><th>比對結果</th><th>處理</th></tr></thead>";
    const unknownBlock = unknown.length ? `<details>
      <summary>無法比對（${unknown.length} 檔）</summary>
      <div class="backend-accounts-list"><table>${head}<tbody>${unknown.map(earlyTerminationRow).join("")}</tbody></table></div>
    </details>` : "";
    return `<details class="backend-lifecycle-reviews" ${review.length ? "open" : ""}>
      <summary>提前出場日比對（待確認 ${review.length} 檔）</summary>
      <p><small>系統以每日收盤價推算 KO 日，加上該商品的付款天數得出提前到期日，再和已記錄的日期比對；系統不會自動修改，請依發行機構通知決定。${escapeHtml(summary.join("｜"))}</small></p>
      ${review.length ? `<div class="backend-accounts-list"><table>${head}<tbody>${review.map(earlyTerminationRow).join("")}</tbody></table></div>` : ""}
      ${unknownBlock}
    </details>`;
  }

  async function resolveEarlyTerminationCheck(button) {
    const productCode = button.dataset.etProduct;
    const action = button.dataset.etAction;
    const date = button.closest("tr")?.querySelector("input[data-et-date]")?.value.trim() || "";
    if (action === "ACCEPT" && !date) {
      adminLifecycleError.textContent = `請先填 ${productCode} 的提前到期日。`;
      return;
    }
    const question = action === "ACCEPT"
      ? `確定把 ${productCode} 的提前到期日改為 ${date}？`
      : `確定維持 ${productCode} 目前記錄的提前到期日？之後不再列為待確認。`;
    if (!window.confirm(question)) return;
    button.disabled = true;
    adminLifecycleError.textContent = "";
    try {
      await request("/admin/lifecycle/early-termination-checks/resolve", {
        method: "POST",
        body: JSON.stringify(action === "ACCEPT" ? { productCode, action, earlyTerminationDate: date } : { productCode, action })
      });
      await refreshEarlyTerminationChecks();
      if (action === "ACCEPT") void loadLifecycleProducts(true).catch(error => { adminLifecycleError.textContent = error.message; });
    } catch (error) {
      adminLifecycleError.textContent = error.message;
      button.disabled = false;
    }
  }

  function renderFinalValuations(finals) {
    if (!finals) return "";
    const review = finals.review || [];
    const decided = finals.decided || [];
    const reviewRows = review.map(item => {
      const legs = item.legs || [];
      const suggested = item.suggestion?.underlying || "";
      const options = legs.map(leg => `<option value="${escapeHtml(leg.underlying)}" ${leg.underlying === suggested ? "selected" : ""}>${escapeHtml(leg.underlying)}</option>`).join("");
      const suggestion = item.suggestion
        ? `${finalValuationOutcomeLabel(item.suggestion.result)}${item.suggestion.underlying ? `（${escapeHtml(item.suggestion.underlying)}）` : ""}`
        : "—";
      const terms = `轉換價 ${formatPercent(item.conversionPricePct)}｜KI ${item.downsideBarrierPct == null ? "無" : formatPercent(item.downsideBarrierPct)}（${escapeHtml(item.downsideObservationType || "—")}）`;
      return `<tr>
        <td><strong>${escapeHtml(item.productCode)}</strong><br><small>${escapeHtml(item.issuer || "")}</small></td>
        <td>${escapeHtml(item.finalValuationDate)}</td>
        <td>${(item.reasons || []).map(code => escapeHtml(finalValuationReasonText(code))).join("<br>") || "—"}${item.existingResult === "E" ? "<br><small>目前記錄為 E（回溯檢查）；判定 S 或 K 會改寫</small>" : ""}${item.ko ? `<br><small>${escapeHtml(finalValuationKoText(item.ko))}</small>` : ""}</td>
        <td>${legs.map(leg => `<span>${escapeHtml(finalValuationLegText(leg))}</span>`).join("<br>") || "—"}<br><small>${terms}</small></td>
        <td>${suggestion}</td>
        <td><div class="backend-registration-actions">
          <button type="button" class="secondary" data-fv-product="${escapeHtml(item.productCode)}" data-fv-result="E">判定 E・到期無交割</button>
          <select data-fv-underlying aria-label="${escapeHtml(item.productCode)} 轉換標的">${options}</select>
          <input type="text" inputmode="decimal" data-fv-price aria-label="${escapeHtml(item.productCode)} 轉換時價格" placeholder="轉換時價格（空白＝評價日收盤）">
          <button type="button" class="secondary" data-fv-product="${escapeHtml(item.productCode)}" data-fv-result="S" ${legs.length ? "" : "disabled"}>判定 S・轉換股票</button>
          ${(item.reasons || []).includes("KO_POSSIBLE") ? `<input type="text" inputmode="numeric" data-fv-early aria-label="${escapeHtml(item.productCode)} 提前到期日" placeholder="提前到期日 2026/11/02" value="${escapeHtml(item.ko?.suggestedEarlyTerminationDate || "")}">
          <button type="button" class="secondary" data-fv-product="${escapeHtml(item.productCode)}" data-fv-result="K">判定 K・提前出場</button>` : ""}
        </div></td>
      </tr>`;
    }).join("");
    const decidedRows = decided.map(item => {
      const changed = item.result && item.decidedResult && item.result !== item.decidedResult
        ? `<br><small>之後已改為 ${escapeHtml(finalValuationOutcomeLabel(item.result))}</small>` : "";
      const conversion = item.conversionUnderlying
        ? `${escapeHtml(item.conversionUnderlying)}｜執行價 ${escapeHtml(item.conversionStrikePrice ?? "—")}｜轉換時 ${escapeHtml(item.conversionPriceAtConversion ?? "—")}`
        : "—";
      return `<tr>
        <td>${escapeHtml(item.productCode)}</td>
        <td>${escapeHtml(item.finalValuationDate)}</td>
        <td>${escapeHtml(finalValuationOutcomeLabel(item.decidedResult || item.result))}${changed}</td>
        <td>${conversion}</td>
        <td>${item.status === "RESOLVED" ? "人工判定" : "系統判定"}${item.existingResult === "E" ? (item.decidedResult === "E" ? "<br><small>確認原 E</small>" : "<br><small>原為 E，已改寫</small>") : ""}</td>
      </tr>`;
    }).join("");
    const reviewBlock = review.length ? `<details class="backend-lifecycle-reviews" open>
      <summary>到期判定待檢核（${review.length} 檔）</summary>
      <p><small>系統以最後評價日收盤價判定；以下商品無法自動判定，請依發行機構通知選擇結果。之後上傳 CSV 仍可更正。</small></p>
      <div class="backend-accounts-list"><table><thead><tr>
        <th>商品</th><th>最後評價日</th><th>原因</th><th>各標的表現</th><th>系統建議</th><th>判定</th>
      </tr></thead><tbody>${reviewRows}</tbody></table></div>
    </details>` : "";
    const decidedBlock = decided.length ? `<details class="backend-lifecycle-reviews">
      <summary>最近 45 天的到期判定（${decided.length} 檔）</summary>
      <div class="backend-accounts-list"><table><thead><tr>
        <th>商品</th><th>最後評價日</th><th>結果</th><th>轉換標的</th><th>來源</th>
      </tr></thead><tbody>${decidedRows}</tbody></table></div>
    </details>` : "";
    return reviewBlock + decidedBlock;
  }

  async function resolveFinalValuation(button) {
    const productCode = button.dataset.fvProduct;
    const result = button.dataset.fvResult;
    const row = button.closest("tr");
    const underlying = row?.querySelector("select[data-fv-underlying]")?.value || "";
    const price = row?.querySelector("input[data-fv-price]")?.value.trim() || "";
    const early = row?.querySelector("input[data-fv-early]")?.value.trim() || "";
    if (result === "K" && !early) {
      adminLifecycleError.textContent = `請先填 ${productCode} 的提前到期日。`;
      return;
    }
    const question = result === "E"
      ? `確定將 ${productCode} 判定為到期無交割（E）？`
      : result === "K"
        ? `確定將 ${productCode} 判定為提前出場（K），提前到期日 ${early}？`
        : `確定將 ${productCode} 判定為轉換股票（S），轉換標的 ${underlying}${price ? `、轉換時價格 ${price}` : ""}？`;
    if (!window.confirm(question)) return;
    button.disabled = true;
    adminLifecycleError.textContent = "";
    try {
      await request("/admin/lifecycle/final-valuations/resolve", {
        method: "POST",
        body: JSON.stringify(result === "E"
          ? { productCode, result }
          : result === "K"
            ? { productCode, result, earlyTerminationDate: early }
            : { productCode, result, conversionUnderlying: underlying, priceAtConversion: price || null })
      });
      await refreshFinalValuations();
    } catch (error) {
      adminLifecycleError.textContent = error.message;
      button.disabled = false;
    }
  }

  function renderManualReviews(reviews) {
    if (!reviews.length) return "";
    const rows = reviews.map(review => {
      const reason = lifecycleReviewText(review);
      const products = (review.products || [])
        .map(product => `<span>${escapeHtml(lifecycleReviewProductLine(review, product))}</span>`).join("<br>") || "—";
      const allImported = !review.earlyTermination
        && (review.products || []).length > 0 && review.products.every(product => product.imported);
      const retry = review.retryableByNewParser ? "<br><small>可用上方「以新版解析器重試」再試一次。</small>" : "";
      return `<tr>
        <td>${escapeHtml(formatDateTime(review.receivedAt))}</td>
        <td>${escapeHtml(review.subject)}</td>
        <td><strong>${escapeHtml(reason.label)}</strong><br><small>${escapeHtml(reason.advice)}</small>${retry}</td>
        <td>${products}${allImported ? "<br><small>商品都已由其他郵件匯入，可以結案。</small>" : ""}</td>
        <td><div class="backend-registration-actions">
          <button type="button" class="secondary" data-review-id="${escapeHtml(review.id)}" data-review-resolution="SUPERSEDED">已另行匯入・結案</button>
          <button type="button" class="secondary" data-review-id="${escapeHtml(review.id)}" data-review-resolution="NOT_NEEDED">不需處理・結案</button>
        </div></td>
      </tr>`;
    }).join("");
    return `<details class="backend-lifecycle-reviews" open>
      <summary>人工檢查清單（${reviews.length} 封）</summary>
      <div class="backend-accounts-list"><table><thead><tr>
        <th>收信時間</th><th>主旨</th><th>原因與處理方式</th><th>商品現況</th><th>結案</th>
      </tr></thead><tbody>${rows}</tbody></table></div>
    </details>`;
  }

  function appendLifecycleRows() {
    lifecycleRowTimer = null;
    const body = adminLifecycleList.querySelector(".backend-lifecycle-table tbody");
    if (!body) { lifecycleRowQueue = []; return; }
    body.insertAdjacentHTML("beforeend", lifecycleRowQueue.splice(0, LIFECYCLE_ROWS_PER_STEP).join(""));
    if (lifecycleRowQueue.length) lifecycleRowTimer = setTimeout(appendLifecycleRows, 0);
  }

  // `added` are the products to add under the rows already shown; without it the table is rebuilt.
  function renderLifecycleProducts(products, added = null) {
    adminLifecycleLoadMore.hidden = lifecycleProducts.length >= lifecycleTotal;
    const extending = added !== null && adminLifecycleList.querySelector(".backend-lifecycle-table tbody") !== null;
    if (!extending) {
      clearTimeout(lifecycleRowTimer);
      lifecycleRowTimer = null;
      lifecycleRowQueue = [];
    }
    if (!products.length) {
      adminLifecycleList.innerHTML = lifecycleConvertedMode
        ? "<p class=\"backend-archive-empty\">目前沒有符合篩選條件的債轉股商品。</p>"
        : "<p class=\"backend-archive-empty\">目前沒有符合篩選條件的成交商品。</p>";
      return;
    }
    const underlyingCells = product => Array.from({ length: 5 }, (_, index) => {
      const item = (product.underlyings || [])[index];
      if (!item?.underlying) return "<td>—</td><td>—</td>";
      const price = Number(item.initialEntryPrice);
      const missing = item.initialEntryPrice == null || !Number.isFinite(price);
      // ADMIN and PS can type a close no provider serves (ADR 0063); everyone else just sees 待補.
      const pending = isSupportRole() && product.sourceStatus === "PENDING_ENTRY_PRICES"
        ? `<button type="button" class="secondary" data-entry-price-underlying="${escapeHtml(item.underlying)}" data-entry-price-date="${escapeHtml(product.tradeDate)}">待補・輸入</button>`
        : "待補";
      return `<td>${escapeHtml(item.underlying)}</td><td>${missing ? pending : escapeHtml(price.toFixed(2))}</td>`;
    }).join("");
    // ADR 0072: some issuers' tables carry no final valuation or maturity date; ADMIN and PS can
    // fill an empty one. A parsed date is shown as it is and cannot be changed here.
    const dateCell = (product, field) => {
      if (product[field]) return escapeHtml(product[field]);
      if (!isSupportRole()) return "—";
      return `<button type="button" class="secondary" data-lifecycle-date-field="${escapeHtml(field)}" data-lifecycle-date-product="${escapeHtml(product.productCode)}" data-lifecycle-date-trade="${escapeHtml(product.tradeDate)}">待補・輸入</button>`;
    };
    // A current product with no recorded guaranteed periods (early mail-less records) waits for the
    // number; until then the lifecycle rules count one period. It is filled by the CSV upload,
    // column 「保證配息期數」; the CSV download keeps the cell blank so a re-upload leaves it as it is.
    // An expired product keeps 「—」: the number no longer changes anything.
    const guaranteedPeriodsCell = product => {
      if (product.guaranteedPeriodsMonths != null) return escapeHtml(product.guaranteedPeriodsMonths);
      if (product.status === "expire") return "—";
      return '<span class="backend-lifecycle-status backend-lifecycle-status-expire" title="保證配息期數尚未登錄，系統暫以保證 1 期計算；請用 CSV 上傳的「保證配息期數」欄補上">等待輸入</span>';
    };
    // ADR 0096: the conversion underlying's newest final close; the tooltip names its session. No
    // date means the store does not keep the listing (Tokyo).
    const previousCloseCell = product => {
      const date = product.previousCloseDate || "";
      const title = product.previousClose ? `${date} 收盤` : date ? `尚未取得 ${date} 收盤`
        : product.conversionUnderlying ? "此標的不提供每日收盤" : "";
      return `<td title="${escapeHtml(title)}">${escapeHtml(product.previousClose || "—")}</td>`;
    };
    const rowHtml = product => `<tr class="${product.status === "expire" ? `backend-lifecycle-expired backend-lifecycle-expired-${product.expirationReason === "EARLY_TERMINATION" ? "early" : "maturity"}` : ""}">
      <td>${escapeHtml(product.tradeDate)}</td>
      <td>${dateCell(product, "finalValuationDate")}</td><td>${dateCell(product, "maturityDate")}</td>
      <td>${escapeHtml(product.earlyTerminationDate || "—")}</td>
      <td><span class="backend-lifecycle-status backend-lifecycle-status-${product.status === "expire" ? "expire" : "current"}">${escapeHtml(product.status)}</span></td>
      ${lifecycleConvertedMode ? `<td><strong>${escapeHtml(product.conversionUnderlying || "—")}</strong></td><td>${escapeHtml(product.conversionStrikePrice || "—")}</td><td>${escapeHtml(product.conversionPriceAtConversion || "—")}</td>${previousCloseCell(product)}` : ""}
      <td><strong>${escapeHtml(product.issuerDisplayName || product.issuer)}</strong></td>
      <td><strong>${escapeHtml(product.productCode)}</strong></td>
      <td>${escapeHtml(product.productType)}</td><td>${escapeHtml(product.currency)}</td>
      <td>${guaranteedPeriodsCell(product)}</td>
      ${underlyingCells(product)}
      <td>${escapeHtml(formatPercent(product.conversionPricePct))}</td><td>${escapeHtml(product.koObservationType || "—")}</td>
      <td>${escapeHtml(formatPercent(product.koBarrierPct))}</td><td>${escapeHtml(formatPercent(product.couponPaPct))}</td>
      <td>${escapeHtml(formatPercent(product.notePricePct))}</td><td>${escapeHtml(product.tenorLabel || "—")}</td>
      <td>${escapeHtml(product.downsideObservationType || "—")}</td><td>${escapeHtml(formatPercent(product.downsideBarrierPct))}</td>
      <td>${escapeHtml(product.paymentFrequency || "—")}</td>
    </tr>`;
    lifecycleRowQueue.push(...(extending ? added : products).map(rowHtml));
    if (extending) {
      if (lifecycleRowTimer === null) appendLifecycleRows();
      return;
    }
    adminLifecycleList.innerHTML = `<table class="backend-lifecycle-table"><thead><tr>
      <th>交易日</th><th>最後評價日</th><th>到期日</th><th>提前到期日</th><th>狀態</th>${lifecycleConvertedMode ? "<th>轉換標的</th><th>轉換價</th><th>轉換時收盤價</th><th>前一日收盤價</th>" : ""}<th>發行機構</th>
      <th>商品代號</th><th>Product</th><th>Currency</th><th>Guaranteed Periods (m)</th>
      <th>BBG Code 1</th><th>期初進場價 1</th><th>BBG Code 2</th><th>期初進場價 2</th>
      <th>BBG Code 3</th><th>期初進場價 3</th><th>BBG Code 4</th><th>期初進場價 4</th>
      <th>BBG Code 5</th><th>期初進場價 5</th><th>Strike (%)</th><th>KO Type</th>
      <th>KO Barrier (%)</th><th>Coupon p.a. (%)</th><th>NotePrice (%)</th><th>Tenor</th>
      <th>Barrier Type</th><th>KI Barrier (%)</th><th>Observation Frequency</th>
    </tr></thead><tbody></tbody></table>`;
    appendLifecycleRows();
  }

  function lifecycleFilterParams() {
    const params = new URLSearchParams({ limit: "200", offset: String(lifecycleProducts.length) });
    new FormData(adminLifecycleFilters).forEach((rawValue, key) => {
      const value = String(rawValue).trim();
      if (value) params.set(key, value);
    });
    if (lifecycleConvertedMode) params.set("status", "CONVERTED");
    return params;
  }

  const lifecycleOwner = () => `${getUser()?.id ?? ""}|${getUser()?.role ?? ""}|${lifecycleConvertedMode}`;

  // `reopening` leaves the table alone when the only page it holds comes back unchanged. Every other
  // caller has just changed something, so it always redraws.
  async function loadLifecycleProducts(reset = false, { reopening = false } = {}) {
    if (!reset && lifecycleLoading) return;
    const ticket = ++lifecycleTicket;
    const owner = lifecycleOwner();
    lifecycleLoading = true;
    adminLifecycleLoadMore.disabled = true;
    const params = lifecycleFilterParams();
    if (reset) params.set("offset", "0");
    try {
      const response = await request(`/lifecycle/products?${params}`);
      if (ticket !== lifecycleTicket) return;
      const page = response.products || [];
      const total = response.total || (reset ? page.length : lifecycleProducts.length + page.length);
      if (reopening && lifecycleListShown() && total === lifecycleTotal
          && JSON.stringify(page) === JSON.stringify(lifecycleProducts)) return;
      lifecycleProducts = reset ? page : [...lifecycleProducts, ...page];
      lifecycleTotal = total;
      lifecycleShown = owner;
      renderLifecycleProducts(lifecycleProducts, reset ? null : page);
    } catch (error) {
      if (ticket === lifecycleTicket) throw error;
    } finally {
      if (ticket === lifecycleTicket) {
        lifecycleLoading = false;
        adminLifecycleLoadMore.disabled = false;
        adminLifecycleList.removeAttribute("aria-busy");
      }
    }
  }

  const lifecycleListShown = () => lifecycleShown === lifecycleOwner()
    && adminLifecycleList.querySelector(".backend-lifecycle-table tbody") !== null;

  // Opening the dialog again keeps the list it last showed on screen until the new one arrives, but
  // only for the same sign-in and the same mode.
  async function openLifecycleList(message) {
    if (lifecycleListShown()) adminLifecycleList.setAttribute("aria-busy", "true");
    else {
      showLifecycleMessage(message);
      adminLifecycleLoadMore.hidden = true;
    }
    if (!adminLifecycleDialog.open) adminLifecycleDialog.showModal();
    try {
      await loadLifecycleProducts(true, { reopening: true });
    } catch (error) {
      const kept = lifecycleListShown();
      adminLifecycleError.textContent = kept ? `${error.message}（畫面為先前載入的資料）` : error.message;
      if (!kept) showLifecycleMessage("");
    }
  }

  function showLifecycleMessage(message) {
    lifecycleShown = null;
    adminLifecycleList.innerHTML = message ? `<p class="backend-archive-empty">${message}</p>` : "";
  }

  function setLifecycleMode(converted) {
    if (lifecycleConvertedMode !== converted) adminLifecycleFilters.reset();
    lifecycleConvertedMode = converted;
    adminLifecycleTitle.textContent = converted ? "債轉股商品一覽" : "商品資料一覽";
    adminLifecycleStatusLabel.hidden = converted;
    adminConvertedExport.hidden = !converted;
  }

  // Every page under the current filters, not only the rows loaded so far.
  async function exportConvertedProducts() {
    adminConvertedExport.disabled = true;
    adminLifecycleError.textContent = "";
    try {
      const products = [];
      let total = Infinity;
      while (products.length < total) {
        const params = lifecycleFilterParams();
        params.set("offset", String(products.length));
        const response = await request(`/lifecycle/products?${params}`);
        const page = response.products || [];
        products.push(...page);
        total = Number(response.total ?? products.length);
        if (!page.length) break;
      }
      const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(new Date());
      const url = URL.createObjectURL(new Blob([convertedProductsCsv(products)], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `債轉股商品-${date}.csv`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      adminLifecycleError.textContent = error.message;
    } finally {
      adminConvertedExport.disabled = false;
    }
  }
  adminConvertedExport.addEventListener("click", () => { void exportConvertedProducts(); });

  async function openConvertedProducts() {
    if (!getUser()) return;
    setLifecycleMode(true);
    adminLifecycleError.textContent = "";
    adminLifecycleHealth.innerHTML = "";
    adminLifecycleHealth.hidden = true;
    lifecyclePanelTicket += 1;
    adminLifecycleExport.hidden = true;
    adminLifecycleImport.hidden = true;
    adminLifecycleReprocess.hidden = true;
    clearLifecycleImport();
    adminLifecycleNote.textContent = "到期轉換為股票（S）的商品，欄位與商品資料一覽相同，另列轉換標的、轉換價（期初價 × Strike %）、轉換時收盤價（轉換標的在最後評價日的收盤）與前一日收盤價（轉換標的最近一個已收盤交易日的收盤，每天台北上午更新；更新前或日股顯示 —）；可依目前篩選下載 CSV。結果來自成交／到期郵件、CSV 上傳或期末評價自動判定。";
    await openLifecycleList("正在載入債轉股商品…");
  }

  // The four management panels, read together and drawn once: one after another they took four round
  // trips, and each arrival redrew the block, emptying a date being typed into it.
  async function loadLifecyclePanels() {
    const ticket = ++lifecyclePanelTicket;
    const [health, finals, koWatch, earlyChecks] = await Promise.allSettled([
      request("/admin/lifecycle/health"),
      request("/admin/lifecycle/final-valuations"),
      request("/admin/lifecycle/ko-watch"),
      request("/admin/lifecycle/early-termination-checks")
    ]);
    if (ticket !== lifecyclePanelTicket) return;
    lifecycleFinals = finals.status === "fulfilled" ? finals.value : null;
    lifecycleKoWatch = koWatch.status === "fulfilled" ? koWatch.value : null;
    lifecycleEarlyChecks = earlyChecks.status === "fulfilled" ? earlyChecks.value : null;
    // A panel that failed is left out; it never hides the products or the other panels.
    const failed = [health, finals, koWatch, earlyChecks].find(result => result.status === "rejected");
    if (failed) adminLifecycleError.textContent = failed.reason?.message ?? "部分管理資料無法載入。";
    if (health.status === "fulfilled") renderLifecycleHealth(health.value);
  }

  async function openLifecycleProducts() {
    if (!getUser()) return;
    setLifecycleMode(false);
    const support = isSupportRole();
    adminLifecycleError.textContent = "";
    adminLifecycleHealth.innerHTML = "";
    lifecycleHealthData = null;
    lifecycleFinals = null;
    lifecycleEarlyChecks = null;
    lifecycleKoWatch = null;
    adminLifecycleHealth.hidden = !support;
    adminLifecycleExport.hidden = !support;
    adminLifecycleImport.hidden = !support;
    clearLifecycleImport();
    adminLifecycleReprocess.hidden = true;
    adminLifecycleNote.textContent = support
      ? "所有已登入使用者均可查看；ADMIN／PS 可另外查看入庫健康狀態、下載 44 欄 CSV，並上傳 CSV 新增或更正商品。"
      : "此一覽以成交商品資料庫為準，期初進場價依交易日收盤價補入。";
    lifecyclePanelTicket += 1;
    await Promise.all([
      openLifecycleList("正在載入成交商品…"),
      support ? loadLifecyclePanels() : null
    ]);
  }

  function clearLifecycleImport() {
    pendingLifecycleImport = null;
    adminLifecycleImportPreview.innerHTML = "";
    adminLifecycleImportPreview.hidden = true;
    adminLifecycleImportFile.value = "";
  }

  function renderLifecycleImportPreview(preview) {
    const summary = lifecycleImportSummary(preview);
    const errors = (preview.errors || []).length
      ? `<h3>錯誤（需修正後重新上傳）</h3><div class="backend-accounts-list"><table><thead><tr><th>列</th><th>商品代號</th><th>欄位</th><th>原因</th></tr></thead><tbody>${preview.errors.map(error => `<tr>
          <td>${escapeHtml(error.row)}</td><td>${escapeHtml(error.productCode || "—")}</td>
          <td>${escapeHtml(error.field || "—")}</td><td>${escapeHtml(error.message)}</td>
        </tr>`).join("")}</tbody></table></div>`
      : "";
    const created = (preview.created || []).length
      ? `<h3>新增 ${preview.created.length} 筆</h3><div class="backend-accounts-list"><table><thead><tr><th>列</th><th>商品代號</th><th>發行機構</th><th>交易日</th><th>狀態</th></tr></thead><tbody>${preview.created.map(item => `<tr>
          <td>${escapeHtml(item.row)}</td><td><strong>${escapeHtml(item.productCode)}</strong></td>
          <td>${escapeHtml(item.issuer)}</td><td>${escapeHtml(item.tradeDate)}</td><td>${escapeHtml(item.status)}</td>
        </tr>`).join("")}</tbody></table></div>`
      : "";
    const corrected = (preview.corrected || []).length
      ? `<h3>更正 ${preview.corrected.length} 筆</h3><div class="backend-accounts-list"><table><thead><tr><th>列</th><th>商品代號</th><th>變更（原值 → 新值）</th></tr></thead><tbody>${preview.corrected.map(item => `<tr>
          <td>${escapeHtml(item.row)}</td>
          <td><strong>${escapeHtml(item.productCode)}</strong>${item.previouslyCorrected ? "<br><small>曾以 CSV 更正</small>" : ""}</td>
          <td>${item.changes.map(change => `${escapeHtml(change.field)}：${escapeHtml(change.from || "（空白）")} → ${escapeHtml(change.to || "（空白）")}`).join("<br>")}</td>
        </tr>`).join("")}</tbody></table></div>`
      : "";
    const completions = (preview.symbolCompletions || []).length
      ? `<h3>自動補上交易所代碼 ${preview.symbolCompletions.length} 筆（請確認）</h3><div class="backend-accounts-list"><table><thead><tr><th>列</th><th>商品代號</th><th>欄位</th><th>原值 → 補上後</th></tr></thead><tbody>${preview.symbolCompletions.map(item => `<tr>
          <td>${escapeHtml(item.row)}</td><td><strong>${escapeHtml(item.productCode)}</strong></td>
          <td>${escapeHtml(item.field)}</td><td>${escapeHtml(item.from)} → <strong>${escapeHtml(item.to)}</strong>${(item.alternatives || []).length ? `<br><small>對照表另有 ${escapeHtml(item.alternatives.join("、"))}，若不是這個交易所請在 CSV 寫完整代號</small>` : ""}</td>
        </tr>`).join("")}</tbody></table></div>`
      : "";
    const applicable = !(preview.errors || []).length && ((preview.created || []).length + (preview.corrected || []).length) > 0;
    adminLifecycleImportPreview.innerHTML = `<article>
        <strong>CSV 預覽：${escapeHtml(pendingLifecycleImport?.fileName || "")}</strong>
        <p>${escapeHtml(summary)}</p>
        <p><small>尚未寫入。空白格代表不修改，填「-」代表清空。之後若再匯入同一商品的成交信，會整筆覆蓋這次的更正。</small></p>
        <div class="backend-registration-actions">
          <button type="button" class="primary" data-lifecycle-import="apply" ${applicable ? "" : "disabled"}>套用</button>
          <button type="button" class="secondary" data-lifecycle-import="cancel">取消</button>
        </div>
      </article>${errors}${completions}${created}${corrected}`;
    adminLifecycleImportPreview.hidden = false;
  }

  function renderAdminOutboundList(records) {
    if (!records.length) {
      adminOutboundList.innerHTML = "<p class=\"backend-archive-empty\">尚無已建立的寄件紀錄。</p>";
      return;
    }
    adminOutboundList.innerHTML = `<table><thead><tr><th>時間</th><th>批次</th><th>詢價人</th><th>主旨</th><th>狀態</th><th></th></tr></thead><tbody>${records.map(record => `<tr>
      <td>${escapeHtml(formatDateTime(record.sentAt || record.queuedAt))}</td>
      <td>${escapeHtml(record.batchCode)}</td>
      <td>${escapeHtml(record.requester.displayName)}<small>${escapeHtml(record.requester.username)}</small></td>
      <td>${escapeHtml(record.baseSubject)}</td>
      <td>${escapeHtml(record.status)}</td>
      <td><button type="button" class="secondary backend-archive-view" data-outbound-id="${escapeHtml(record.id)}">檢視</button></td>
    </tr>`).join("")}</tbody></table>`;
  }

  function renderAdminRegistrationList(registrations) {
    if (!registrations.length) {
      adminRegistrationReviewList.innerHTML = "<p class=\"backend-archive-empty\">目前沒有待審核的使用者申請。</p>";
      return;
    }
    adminRegistrationReviewList.innerHTML = `<table><thead><tr><th>申請時間</th><th>行編（登入帳號）</th><th>分行</th><th>操作</th></tr></thead><tbody>${registrations.map(registration => `<tr>
      <td>${escapeHtml(formatDateTime(registration.createdAt))}</td>
      <td>${escapeHtml(registration.employeeNumber)}${registration.username !== registration.employeeNumber ? `<small>既有申請帳號：${escapeHtml(registration.username)}</small>` : ""}</td>
      <td>${escapeHtml(registration.branchName)}</td>
      <td class="backend-registration-actions"><button type="button" class="primary" data-registration-action="approve" data-registration-id="${escapeHtml(registration.id)}" data-registration-name="${escapeHtml(registration.employeeNumber)}">核准</button><button type="button" class="secondary" data-registration-action="reject" data-registration-id="${escapeHtml(registration.id)}" data-registration-name="${escapeHtml(registration.employeeNumber)}">拒絕</button></td>
    </tr>`).join("")}</tbody></table>`;
  }

  function renderDuplicateNote(duplicates) {
    if (!duplicates || !duplicates.count) {
      adminRegistrationDuplicateNote.hidden = true;
      adminRegistrationDuplicateNote.textContent = "";
      return;
    }
    const bits = [];
    if (duplicates.byField?.employeeNumber) bits.push(`${duplicates.byField.employeeNumber} 筆行編已存在`);
    if (duplicates.byField?.username) bits.push(`${duplicates.byField.username} 筆登入帳號已存在`);
    if (duplicates.byField?.unknown) bits.push(`${duplicates.byField.unknown} 筆無法判別`);
    const breakdown = bits.length ? `（${bits.join("、")}）` : "";
    const latest = duplicates.latestAt ? `，最近一次 ${formatDateTime(duplicates.latestAt)}` : "";
    adminRegistrationDuplicateNote.textContent = `⚠ 近 ${duplicates.windowDays} 天有 ${duplicates.count} 筆重複申請被系統擋下${breakdown}${latest}。這些申請的行編或登入帳號已存在，因此未建立帳號、也不會出現在下方名單。`;
    adminRegistrationDuplicateNote.hidden = false;
  }

  async function loadAdminRegistrations(statusMessage = "") {
    adminRegistrationReviewError.textContent = "";
    adminRegistrationReviewStatus.textContent = statusMessage;
    adminRegistrationReviewList.innerHTML = "<p class=\"backend-archive-empty\">正在載入待審核申請…</p>";
    try {
      const data = await request("/admin/registrations");
      renderAdminRegistrationList(data.registrations);
      renderDuplicateNote(data.duplicates);
    } catch (error) {
      adminRegistrationReviewError.textContent = error.message;
      adminRegistrationReviewList.innerHTML = "";
    }
  }

  function isSupportRole() {
    return getUser()?.role === "ADMIN" || getUser()?.role === "PS";
  }

  async function openAdminRegistrationReview() {
    if (!isSupportRole()) return;
    if (!adminRegistrationReviewDialog.open) adminRegistrationReviewDialog.showModal();
    await loadAdminRegistrations();
  }

  async function reviewRegistration(userId, action, displayName) {
    if (!isSupportRole()) return;
    let reason = "";
    if (action === "approve") {
      if (!window.confirm(`確定核准「${displayName}」的使用者申請？`)) return;
    } else {
      const suppliedReason = window.prompt(`請輸入拒絕「${displayName}」的原因（1 至 500 字）：`);
      if (suppliedReason === null) return;
      reason = suppliedReason.trim();
      if (!reason) {
        adminRegistrationReviewError.textContent = "拒絕申請時必須填寫原因。";
        return;
      }
    }

    const buttons = [...adminRegistrationReviewList.querySelectorAll("button")];
    buttons.forEach(item => { item.disabled = true; });
    adminRegistrationReviewError.textContent = "";
    adminRegistrationReviewStatus.textContent = action === "approve" ? "正在核准申請…" : "正在拒絕申請…";
    try {
      await request(`/admin/registrations/${encodeURIComponent(userId)}/${action}`, {
        method: "POST",
        body: action === "reject" ? JSON.stringify({ reason }) : "{}"
      });
      await loadAdminRegistrations(action === "approve" ? `已核准「${displayName}」。` : `已拒絕「${displayName}」。`);
    } catch (error) {
      adminRegistrationReviewError.textContent = error.message;
      adminRegistrationReviewStatus.textContent = "";
      buttons.forEach(item => { item.disabled = false; });
    }
  }

  async function openAdminOutboundArchive() {
    if (getUser()?.role !== "ADMIN") return;
    adminOutboundError.textContent = "";
    adminOutboundList.innerHTML = "<p class=\"backend-archive-empty\">正在載入寄件紀錄…</p>";
    adminOutboundSubject.textContent = "請從上方選擇一封寄件紀錄";
    adminOutboundMeta.textContent = "";
    adminOutboundFrame.srcdoc = "";
    if (!adminOutboundDialog.open) adminOutboundDialog.showModal();
    try {
      renderAdminOutboundList((await request("/admin/outbound-emails?limit=100")).records);
    } catch (error) {
      adminOutboundError.textContent = error.message;
      adminOutboundList.innerHTML = "";
    }
  }

  async function openAdminOutboundRecord(batchId) {
    try {
      adminOutboundError.textContent = "正在載入郵件內容…";
      const { record } = await request(`/admin/outbound-emails/${encodeURIComponent(batchId)}`);
      adminOutboundSubject.textContent = record.subject;
      adminOutboundMeta.textContent = `${record.sender} → ${record.recipient}｜${record.generatedAt}`;
      adminOutboundFrame.srcdoc = record.html;
      adminOutboundError.textContent = "";
    } catch (error) {
      adminOutboundError.textContent = error.message;
      adminOutboundFrame.srcdoc = "";
    }
  }

  function formatDuration(value) {
    if (value === null || value === undefined) return "—";
    const minutes = Math.floor(value / 60);
    const seconds = value % 60;
    return minutes ? `${minutes}分 ${seconds}秒` : `${seconds}秒`;
  }

  function renderAdminRfqTimelines(records) {
    if (!records.length) {
      adminTimelinesList.innerHTML = "<p class=\"backend-archive-empty\">目前沒有 RFQ 處理紀錄。</p>";
      return;
    }
    adminTimelinesList.innerHTML = records.map(record => `
      <article class="backend-timeline-card">
        <header><div><b>${escapeHtml(record.rfqId)}</b><small>${escapeHtml(record.requester.displayName)}｜${escapeHtml(record.requester.branchName)}｜${record.tradeCount} 筆</small></div><span>${escapeHtml(record.workflowStatus)}</span></header>
        <div class="backend-timeline-metrics">
          <span>建立→排隊：<b>${formatDuration(record.durationsSeconds.createdToQueued)}</b></span>
          <span>排隊→首封寄出：<b>${formatDuration(record.durationsSeconds.queueToFirstSent)}</b></span>
          <span>首封→最後寄出：<b>${formatDuration(record.durationsSeconds.firstToLastSent)}</b></span>
          <span>排隊→全部寄完：<b>${formatDuration(record.durationsSeconds.queueToLastSent)}</b></span>
          <span>寄完→首封回覆：<b>${formatDuration(record.durationsSeconds.sentToFirstInbound)}</b></span>
          <span>寄完→完成：<b>${formatDuration(record.durationsSeconds.sentToFinalized)}</b></span>
        </div>
        <p>外寄 ${record.outbound.sent}/${record.outbound.total}｜回信 ${record.inbound.total}（已解析 ${record.inbound.parsed}、逾時 ${record.inbound.late}、待人工 ${record.inbound.manualReview}、未配對 ${record.inbound.unmatched}）｜圖片 ${record.artifacts.ready}/${record.artifacts.total}</p>
        <button type="button" class="secondary" data-parser-preview="${escapeHtml(record.rfqId)}">唯讀解析診斷（不改排名）</button><pre data-parser-preview-result hidden></pre>
        <div class="backend-timeline-issuers">${record.issuerStates.map(item => `<span class="issuer-state status-${item.status.toLowerCase()}"><b>${escapeHtml(item.issuer)}</b>${escapeHtml(item.status)}</span>`).join("")}</div>
        <small>建立 ${escapeHtml(formatDateTime(record.timestamps.createdAt))}｜排隊 ${escapeHtml(formatDateTime(record.timestamps.queuedAt))}｜首封 ${escapeHtml(formatDateTime(record.outbound.firstSentAt))}｜末封 ${escapeHtml(formatDateTime(record.outbound.lastSentAt))}｜截止 ${escapeHtml(formatDateTime(record.timestamps.deadlineAt))}</small>
        ${record.inbound.late > 0
          && ["COMPLETED", "NO_VALID_QUOTE"].includes(record.workflowStatus)
          && (record.finalizationTrigger !== "RECALCULATION"
            || Date.parse(record.timestamps.lastInboundAt) > Date.parse(record.timestamps.finalizedAt))
          ? `<button type="button" class="secondary admin-rfq-recalculate" data-admin-recalculate-rfq="${escapeHtml(record.rfqId)}">納入晚到報價重新排名</button>`
          : ""}
      </article>`).join("");
  }

  function renderAdminRfqPerformance(performance) {
    if (!performance) {
      adminRfqPerformance.innerHTML = "";
      return;
    }
    const averages = performance.averageSeconds || {};
    const small = performance.smallRfq || {};
    const batches = Array.isArray(performance.batches) ? performance.batches : [];
    const smallResult = small.count
      ? `${formatDuration(small.averageQueuedToLastSentSeconds)}｜20 秒內 ${escapeHtml(small.withinTargetCount)}/${escapeHtml(small.count)}（${escapeHtml(small.withinTargetPct)}%）`
      : "尚無三家以下的正式樣本";
    adminRfqPerformance.innerHTML = `
      <section class="backend-health-panel">
        <header><h3>近 ${escapeHtml(performance.windowDays)} 天外寄效能</h3><small>由既有 RFQ／外寄時間戳彙總，不含郵件內容</small></header>
        <div class="backend-health-grid">
          <article><b>建立→排隊</b><strong>${formatDuration(averages.createdToQueued)}</strong><small>${escapeHtml(performance.rfqCount)} 筆 RFQ</small></article>
          <article><b>排隊→首封寄出</b><strong>${formatDuration(averages.queuedToFirstSent)}</strong><small>衡量 Queue 啟動速度</small></article>
          <article><b>首封→最後寄出</b><strong>${formatDuration(averages.firstToLastSent)}</strong><small>衡量多批次分波時間</small></article>
          <article><b>排隊→全部寄完</b><strong>${formatDuration(averages.queuedToLastSent)}</strong><small>${escapeHtml(performance.sentCount)} 筆已寄完</small></article>
          <article><b>三家以下</b><strong>${small.count ? formatDuration(small.averageQueuedToLastSentSeconds) : "—"}</strong><small>${smallResult}</small></article>
        </div>
        ${batches.length ? `<div class="backend-health-alerts">${batches.map(batch => `<span><b>${escapeHtml(batch.batchCode)}</b>平均 ${formatDuration(batch.averageQueueToSentSeconds)}｜最慢 ${formatDuration(batch.maximumQueueToSentSeconds)}</span>`).join("")}</div>` : ""}
      </section>`;
  }

  function renderAdminRfqHealth(health) {
    if (!health) {
      adminRfqHealth.innerHTML = "";
      return;
    }
    const alertLabels = {
      ISSUER_ZERO_INBOUND: "完全未收信",
      ISSUER_PARSE_ERROR: "解析錯誤",
      ISSUER_TIMEOUT: "逾時",
      UNMATCHED_INBOUND: "未配對來信",
      INBOUND_MANUAL_REVIEW: "待人工檢查",
      FAILED_ARTIFACT: "報價圖失敗",
      STALE_EMAIL_PARSE_JOB: "郵件解析工作卡住",
      FAILED_EMAIL_PARSE_JOB: "郵件解析工作失敗",
      STALE_IMAGE_RENDER_JOB: "報價圖工作卡住"
    };
    const pipeline = health.pipeline || {};
    const mail = pipeline.emailParsing || {};
    const image = pipeline.imageRendering || {};
    const auth = pipeline.authentication || {};
    const issuers = Array.isArray(health.issuers) ? health.issuers : [];
    const alerts = health.alerts?.length
      ? `<div class="backend-health-alerts">${health.alerts.map(alert => `<span><b>${escapeHtml(alert.issuer || "系統")}</b>${escapeHtml(alertLabels[alert.code] || alert.code)} ${escapeHtml(alert.count)}</span>`).join("")}</div>`
      : "<p class=\"backend-health-ok\">目前沒有偵測到彙總異常。</p>";
    adminRfqHealth.innerHTML = `
      <section class="backend-health-panel">
        <header><h3>近 ${escapeHtml(health.windowDays)} 天發行機構健康狀態</h3><small>僅為彙總，不含郵件內容與報價數值</small></header>
        ${issuers.length ? `<div class="backend-health-grid">${issuers.map(item => `
          <article>
            <b>${escapeHtml(item.issuer)}</b>
            <strong>${item.validRatePct === null ? "—" : `${escapeHtml(item.validRatePct)}%`}</strong>
            <small>有效 ${escapeHtml(item.validReply)}/${escapeHtml(item.expected)}｜收信 ${escapeHtml(item.inbound)}｜逾時 ${escapeHtml(item.timeout)}｜解析 ${escapeHtml(item.parseError)}｜晚到 ${escapeHtml(item.lateReply)}</small>
          </article>`).join("")}
        </div>` : ""}
        <div class="backend-health-grid">
          <article><b>郵件解析</b><strong>${escapeHtml(mail.failed || 0)} 失敗</strong><small>排隊 ${escapeHtml(mail.queued || 0)}｜執行 ${escapeHtml(mail.running || 0)}｜卡住 ${escapeHtml(mail.staleRunning || 0)}｜重試 ${escapeHtml(mail.retried || 0)}</small></article>
          <article><b>報價圖</b><strong>${escapeHtml(image.localReady || 0)} 次本機成功</strong><small>本機失敗 ${escapeHtml(image.localFailed || 0)}｜平均 ${image.localAverageMs == null ? "—" : `${escapeHtml(image.localAverageMs)} ms`}｜伺服器失敗 ${escapeHtml(image.failed || 0)}｜卡住 ${escapeHtml(image.staleRunning || 0)}</small></article>
          <article><b>登入</b><strong>${escapeHtml(auth.loginSucceeded || 0)} 次成功</strong><small>失敗 ${escapeHtml(auth.loginFailed || 0)}｜平均 ${auth.averageMs == null ? "—" : `${escapeHtml(auth.averageMs)} ms`}｜申請成功 ${escapeHtml(auth.registrationSucceeded || 0)}｜申請失敗 ${escapeHtml(auth.registrationFailed || 0)}</small></article>
        </div>
        ${alerts}
      </section>`;
  }

  function renderAdminMarketHealth(health) {
    if (!health) {
      adminMarketHealth.innerHTML = "";
      return;
    }
    const sources = Array.isArray(health.sources) ? health.sources : [];
    const providerUsage = Array.isArray(health.providerUsageToday) ? health.providerUsageToday : [];
    adminMarketHealth.innerHTML = `
      <section class="backend-health-panel">
        <header><h3>SEC／Twelve Data 公開資料快取</h3><small>不含 API Key、使用者資料或上游回應全文</small></header>
        ${sources.length ? `<div class="backend-health-grid">${sources.map(item => `
          <article>
            <b>${escapeHtml(item.source)}｜${escapeHtml(item.status)}</b>
            <strong>${escapeHtml(item.row_count)}</strong>
            <small>新鮮 ${escapeHtml(item.fresh_count)}｜暫用舊資料 ${escapeHtml(item.stale_count)}｜已過期 ${escapeHtml(item.expired_count)}</small>
          </article>`).join("")}</div>` : "<p class=\"backend-health-ok\">目前尚無公開資料快取。</p>"}
        <div class="backend-health-alerts">
          <span><b>待清理</b>${escapeHtml(health.expiredRows)}</span>
          <span><b>暫用舊資料</b>${escapeHtml(health.staleRows)}</span>
          <span><b>速率限制紀錄</b>${escapeHtml(health.rateLimitRows)}</span>
          ${providerUsage.map(item => `<span><b>${escapeHtml(item.provider)} 今日上游請求</b>${escapeHtml(item.request_count)}</span>`).join("")}
        </div>
      </section>`;
  }

  async function openAdminRfqTimelines() {
    if (getUser()?.role !== "ADMIN") return;
    adminTimelinesError.textContent = "";
    adminRfqPerformance.innerHTML = "";
    adminRfqHealth.innerHTML = "";
    adminMarketHealth.innerHTML = "";
    adminTimelinesList.innerHTML = "<p class=\"backend-archive-empty\">正在載入 RFQ 時間軸…</p>";
    if (!adminTimelinesDialog.open) adminTimelinesDialog.showModal();
    try {
      const [timelineResult, marketResult] = await Promise.allSettled([
        request("/admin/rfq-timelines?limit=50"),
        request("/admin/market-context-health")
      ]);
      if (timelineResult.status === "rejected") throw timelineResult.reason;
      const payload = timelineResult.value;
      renderAdminRfqPerformance(payload.performance);
      renderAdminRfqHealth(payload.health);
      renderAdminRfqTimelines(payload.records);
      if (marketResult.status === "fulfilled") {
        renderAdminMarketHealth(marketResult.value.health);
      } else {
        adminMarketHealth.innerHTML = "<p class=\"backend-archive-empty\">公開資料快取健康狀態目前無法讀取；RFQ 時間軸不受影響。</p>";
      }
    } catch (error) {
      adminTimelinesError.textContent = error.message;
      adminRfqPerformance.innerHTML = "";
      adminRfqHealth.innerHTML = "";
      adminMarketHealth.innerHTML = "";
      adminTimelinesList.innerHTML = "";
    }
  }

  function accountRoleLabel(role) {
    return role === "ADMIN" ? "管理者" : role === "PS" ? "PS" : "一般";
  }

  function accountStatusLabel(status) {
    return { ACTIVE: "使用中", PENDING_APPROVAL: "待審核", REJECTED: "已拒絕", SUSPENDED: "已停權", DISABLED: "已剔除" }[status] || status;
  }

  function renderAdminAccountList(accounts) {
    if (!accounts.length) {
      adminAccountsList.innerHTML = "<p class=\"backend-archive-empty\">目前沒有帳號。</p>";
      return;
    }
    const viewer = getUser()?.role;
    const selfId = getUser()?.id;
    adminAccountsList.innerHTML = `<table><thead><tr><th>建立時間</th><th>使用者</th><th>分行</th><th>身份</th><th>狀態</th><th>上次上線</th><th>操作</th></tr></thead><tbody>${accounts.map(account => {
      const actions = [];
      if (viewer === "ADMIN" && account.role === "USER" && account.status === "ACTIVE") {
        actions.push(`<button type="button" class="primary" data-account-action="promote" data-account-id="${escapeHtml(account.id)}" data-account-name="${escapeHtml(account.displayName)}">升級為PS</button>`);
      }
      if (viewer === "ADMIN" && account.role === "PS") {
        actions.push(`<button type="button" class="secondary" data-account-action="demote" data-account-id="${escapeHtml(account.id)}" data-account-name="${escapeHtml(account.displayName)}">降級為一般</button>`);
      }
      if (account.role === "USER" && account.status !== "DISABLED" && account.id !== selfId) {
        actions.push(`<button type="button" class="secondary" data-account-action="disable" data-account-id="${escapeHtml(account.id)}" data-account-name="${escapeHtml(account.displayName)}">剔除</button>`);
      }
      if ((viewer === "ADMIN" || viewer === "PS") && account.role === "USER" && account.status === "DISABLED" && account.id !== selfId) {
        actions.push(`<button type="button" class="danger" data-account-action="delete" data-account-id="${escapeHtml(account.id)}" data-account-name="${escapeHtml(account.displayName)}" data-account-username="${escapeHtml(account.username)}">刪除帳號個資</button>`);
        if (account.rfqCount > 0) actions.push(`<small>匿名保留 ${escapeHtml(account.rfqCount)} 筆詢價</small>`);
      }
      // ADR 0076: ADMIN and PS can let any active account (themselves included) ask for an Upfront
      // outside 97-99, and take it back.
      if ((viewer === "ADMIN" || viewer === "PS") && account.status === "ACTIVE") {
        actions.push(account.upfrontBandExempt
          ? `<button type="button" class="secondary" data-account-action="upfront-restrict" data-account-id="${escapeHtml(account.id)}" data-account-name="${escapeHtml(account.displayName)}">恢復手收 1%～3%</button>`
          : `<button type="button" class="secondary" data-account-action="upfront-exempt" data-account-id="${escapeHtml(account.id)}" data-account-name="${escapeHtml(account.displayName)}">開放手收不限</button>`);
      }
      return `<tr>
        <td>${escapeHtml(formatDateTime(account.createdAt))}</td>
        <td>${escapeHtml(account.displayName)}<br><small>${escapeHtml(account.username)}</small></td>
        <td>${escapeHtml(account.branchName)}</td>
        <td>${escapeHtml(accountRoleLabel(account.role))}${account.upfrontBandExempt ? "<br><small>手收不限</small>" : ""}</td>
        <td>${escapeHtml(accountStatusLabel(account.status))}${account.lastSelfResetAt ? `<br><small class="backend-account-mark">自助重置 ${escapeHtml(formatDateTime(account.lastSelfResetAt))}</small>` : ""}${account.lastRfqLimitAt ? `<br><small class="backend-account-mark">詢價上限 ${escapeHtml(formatDateTime(account.lastRfqLimitAt))}</small>` : ""}</td>
        <td>${account.lastSeenAt ? escapeHtml(formatDateTime(account.lastSeenAt)) : "尚未登入"}</td>
        <td class="backend-registration-actions">${actions.join("") || "—"}</td>
      </tr>`;
    }).join("")}</tbody></table>`;
  }

  async function loadAdminAccounts(statusMessage = "") {
    adminAccountsError.textContent = "";
    adminAccountsStatus.textContent = statusMessage;
    adminAccountsList.innerHTML = "<p class=\"backend-archive-empty\">正在載入帳號列表…</p>";
    try {
      renderAdminAccountList((await request("/admin/accounts")).accounts);
    } catch (error) {
      adminAccountsError.textContent = error.message;
      adminAccountsList.innerHTML = "";
    }
  }

  async function openAdminAccounts() {
    if (!isSupportRole()) return;
    accountLookupRow.hidden = getUser()?.role !== "ADMIN";
    accountLookupInput.value = "";
    accountLookupResult.textContent = "";
    if (!adminAccountsDialog.open) adminAccountsDialog.showModal();
    await loadAdminAccounts();
  }

  async function lookupAccountByEmployee() {
    if (getUser()?.role !== "ADMIN") return;
    const employeeNumber = accountLookupInput.value.trim();
    accountLookupResult.textContent = "";
    if (!/^[0-9]{5}$/.test(employeeNumber)) { accountLookupResult.textContent = "請輸入五碼行編。"; return; }
    accountLookupBtn.disabled = true;
    try {
      const { account } = await request("/admin/accounts/lookup", { method: "POST", body: JSON.stringify({ employeeNumber }) });
      accountLookupResult.textContent = account
        ? `行編 ${employeeNumber} → ${account.displayName}（登入帳號 ${account.username}｜${account.branchName}｜${accountRoleLabel(account.role)}｜${accountStatusLabel(account.status)}）`
        : `行編 ${employeeNumber}：查無帳號。`;
    } catch (error) {
      accountLookupResult.textContent = error.message;
    } finally {
      accountLookupBtn.disabled = false;
    }
  }

  async function accountAction(userId, action, displayName, username = "") {
    if (!isSupportRole()) return;
    const prompts = {
      promote: `確定將「${displayName}」升級為 PS 帳號？PS 可審核申請並剔除一般帳號。`,
      demote: `確定將「${displayName}」降級為一般帳號？`,
      disable: `確定剔除（停用）帳號「${displayName}」？該帳號將立即無法登入。`,
      "upfront-exempt": `確定讓「${displayName}」不受手收 1%～3% 的限制？該帳號的百元報價(手收)可填大於 0、不超過 100 的數字。`,
      "upfront-restrict": `確定恢復「${displayName}」的手收 1%～3% 限制？該帳號的百元報價(手收)只能再填 97 至 99。`
    };
    let body = "{}";
    if (action === "delete") {
      if (!window.confirm(`刪除「${displayName}」的帳號個資會移除登入資料、加密行編與所有工作階段，且無法復原；歷史詢價與稽核紀錄將匿名保留。確定繼續？`)) return;
      const confirmation = window.prompt(`請輸入登入帳號「${username}」確認刪除帳號個資：`);
      if (confirmation === null) return;
      if (confirmation.trim().toLowerCase() !== username) {
        adminAccountsError.textContent = "確認文字與登入帳號不符，未執行刪除。";
        return;
      }
      body = JSON.stringify({ confirmation });
    } else if (!prompts[action] || !window.confirm(prompts[action])) {
      return;
    }
    const buttons = [...adminAccountsList.querySelectorAll("button")];
    buttons.forEach(item => { item.disabled = true; });
    adminAccountsError.textContent = "";
    adminAccountsStatus.textContent = {
      promote: "正在升級…", demote: "正在降級…", disable: "正在剔除…", delete: "正在刪除帳號個資…",
      "upfront-exempt": "正在設定…", "upfront-restrict": "正在設定…"
    }[action];
    try {
      await request(`/admin/accounts/${encodeURIComponent(userId)}/${action}`, { method: "POST", body });
      const done = {
        promote: `已將「${displayName}」升級為 PS。`,
        demote: `已將「${displayName}」降級為一般帳號。`,
        disable: `已剔除「${displayName}」。`,
        delete: `已刪除「${displayName}」的帳號個資；歷史詢價已匿名保留，原行編現在可重新申請。`,
        // The Worker applies the switch to that account's next request; a page the account already
        // has open keeps its old entry limits until it is reloaded.
        "upfront-exempt": `已開放「${displayName}」手收不限；對方重新整理頁面後，輸入表即可填 97 至 99 以外的百元報價。`,
        "upfront-restrict": `已恢復「${displayName}」的手收 1%～3% 限制，下一次送出詢價起生效。`
      };
      if (userId === getUser()?.id && (action === "upfront-exempt" || action === "upfront-restrict")) {
        // Switched for the viewer's own account: widen or narrow this page's entry form at once.
        const exempt = action === "upfront-exempt";
        getUser().upfrontBandExempt = exempt;
        if (exempt) document.documentElement.dataset.upfrontBand = "exempt";
        else delete document.documentElement.dataset.upfrontBand;
        document.dispatchEvent(new CustomEvent("fcn:upfront-band", { detail: { exempt } }));
      }
      await loadAdminAccounts(done[action]);
    } catch (error) {
      adminAccountsError.textContent = error.message;
      adminAccountsStatus.textContent = "";
      buttons.forEach(item => { item.disabled = false; });
    }
  }


  // ----- RFQ controls (ADR 0060): pause switches and the underlying blocklist, ADMIN and PS -----

  function changedBy(item, at) {
    if (!at) return "—";
    return `${item.updatedBy || item.createdBy ? `${escapeHtml(item.updatedBy || item.createdBy)}・` : ""}${escapeHtml(formatDateTime(at))}`;
  }

  function renderRfqControls(view) {
    const intake = view.intake;
    rfqIntakeBox.className = `backend-rfq-intake ${intake.enabled ? "is-on" : "is-off"}`;
    rfqIntakeBox.innerHTML = `<div>
        <strong>新詢價：${intake.enabled ? "開放中" : "已暫停"}</strong>
        ${!intake.enabled && intake.note ? `<p>${escapeHtml(intake.note)}</p>` : ""}
        <small>最後變更：${changedBy(intake, intake.updatedAt)}</small>
      </div>
      ${intake.enabled
        ? '<button type="button" class="danger" data-intake-switch="off">關機（暫停新詢價）</button>'
        : '<button type="button" class="primary" data-intake-switch="on">重啟（恢復新詢價）</button>'}`;
    issuerControlsList.innerHTML = `<table><thead><tr><th>發行機構</th><th>狀態</th><th>暫停原因</th><th>最後變更</th><th>操作</th></tr></thead><tbody>${view.issuers.map(item => `<tr>
        <td>${escapeHtml(item.issuer)}</td>
        <td>${item.enabled ? "開放" : "<strong>暫停</strong>"}</td>
        <td>${item.enabled || !item.note ? "—" : escapeHtml(item.note)}</td>
        <td>${changedBy(item, item.updatedAt)}</td>
        <td class="backend-registration-actions">${item.enabled
          ? `<button type="button" class="secondary" data-issuer-switch="off" data-issuer="${escapeHtml(item.issuer)}">暫停</button>`
          : `<button type="button" class="primary" data-issuer-switch="on" data-issuer="${escapeHtml(item.issuer)}">恢復</button>`}</td>
      </tr>`).join("")}</tbody></table>`;
  }

  async function loadRfqControls(statusMessage = "") {
    rfqControlsError.textContent = "";
    rfqControlsStatus.textContent = statusMessage;
    try {
      renderRfqControls(await request("/rfq-controls"));
    } catch (error) {
      rfqControlsError.textContent = error.message;
    }
  }

  async function openRfqControls() {
    if (!isSupportRole()) return;
    rfqIntakeBox.innerHTML = "<p class=\"backend-archive-empty\">正在載入…</p>";
    issuerControlsList.innerHTML = "";
    if (!rfqControlsDialog.open) rfqControlsDialog.showModal();
    await loadRfqControls();
  }

  // A pause asks for a reason the requesters will see; turning back on asks nothing.
  async function changeRfqControl(path, enabled, { reasonPrompt, done }) {
    let note = null;
    if (!enabled) {
      note = window.prompt(`${reasonPrompt}（選填，會顯示給詢價者）：`, "");
      if (note === null) return;
    }
    const buttons = [...rfqControlsDialog.querySelectorAll("button[data-intake-switch], button[data-issuer-switch]")];
    buttons.forEach(item => { item.disabled = true; });
    rfqControlsError.textContent = "";
    rfqControlsStatus.textContent = "正在更新…";
    try {
      const view = await request(path, { method: "POST", body: JSON.stringify({ enabled, note }) });
      renderRfqControls(view);
      rfqControlsStatus.textContent = done;
    } catch (error) {
      rfqControlsError.textContent = error.message;
      rfqControlsStatus.textContent = "";
      buttons.forEach(item => { item.disabled = false; });
    }
  }

  function renderBlocklist(view) {
    const items = view.blockedUnderlyings || [];
    blocklistList.innerHTML = items.length
      ? `<table><thead><tr><th>代號</th><th>原因</th><th>加入</th><th>操作</th></tr></thead><tbody>${items.map(item => `<tr>
          <td><strong>${escapeHtml(item.symbol)}</strong></td>
          <td>${item.reason ? escapeHtml(item.reason) : "—"}</td>
          <td>${changedBy(item, item.createdAt)}</td>
          <td class="backend-registration-actions"><button type="button" class="secondary" data-unblock="${escapeHtml(item.symbol)}">移除</button></td>
        </tr>`).join("")}</tbody></table>`
      : "<p class=\"backend-archive-empty\">目前沒有不得連結的標的。</p>";
  }

  async function openBlocklist() {
    if (!isSupportRole()) return;
    blocklistError.textContent = "";
    blocklistStatus.textContent = "";
    blocklistList.innerHTML = "<p class=\"backend-archive-empty\">正在載入…</p>";
    if (!blocklistDialog.open) blocklistDialog.showModal();
    try {
      renderBlocklist(await request("/rfq-controls"));
    } catch (error) {
      blocklistError.textContent = error.message;
      blocklistList.innerHTML = "";
    }
  }

  async function addBlockedUnderlying(event) {
    event.preventDefault();
    const symbol = blocklistSymbol.value.trim();
    if (!symbol) { blocklistError.textContent = "請輸入代號。"; return; }
    const submit = blocklistForm.querySelector("button[type=submit]");
    submit.disabled = true;
    blocklistError.textContent = "";
    blocklistStatus.textContent = "";
    try {
      const view = await request("/admin/underlying-blocklist", {
        method: "POST",
        body: JSON.stringify({ symbol, reason: blocklistReason.value.trim() || null })
      });
      renderBlocklist(view);
      blocklistForm.reset();
      blocklistStatus.textContent = `已加入不得連結標的：${symbol.toUpperCase().split(/\s+/)[0]}。`;
    } catch (error) {
      blocklistError.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  }

  async function removeBlockedUnderlying(symbol) {
    if (!window.confirm(`確定把 ${symbol} 從不得連結標的移除？移除後新詢價可以再連結它。`)) return;
    blocklistError.textContent = "";
    blocklistStatus.textContent = "";
    try {
      renderBlocklist(await request(`/admin/underlying-blocklist/${encodeURIComponent(symbol)}/delete`, { method: "POST", body: "{}" }));
      blocklistStatus.textContent = `已移除：${symbol}。`;
    } catch (error) {
      blocklistError.textContent = error.message;
    }
  }

  document.querySelector("#closeBackendRfqControls").addEventListener("click", () => rfqControlsDialog.close());
  rfqControlsDialog.addEventListener("click", event => {
    const intake = event.target.closest("[data-intake-switch]");
    if (intake) {
      const enabled = intake.dataset.intakeSwitch === "on";
      if (!enabled && !window.confirm("確定關機？關機後所有使用者都不能送出新詢價；已送出的詢價照常收信、比價與產圖。")) return;
      void changeRfqControl("/admin/rfq-controls/intake", enabled, {
        reasonPrompt: "關機原因",
        done: enabled ? "已重啟，使用者可以送出新詢價。" : "已關機，新詢價暫停。"
      });
      return;
    }
    const issuer = event.target.closest("[data-issuer-switch][data-issuer]");
    if (issuer) {
      const enabled = issuer.dataset.issuerSwitch === "on";
      const name = issuer.dataset.issuer;
      void changeRfqControl(`/admin/rfq-controls/issuers/${encodeURIComponent(name)}`, enabled, {
        reasonPrompt: `暫停 ${name} 的原因`,
        done: enabled ? `已恢復 ${name}。` : `已暫停 ${name}，新詢價不會列入它。`
      });
    }
  });
  document.querySelector("#closeBackendBlocklist").addEventListener("click", () => blocklistDialog.close());
  blocklistForm.addEventListener("submit", event => void addBlockedUnderlying(event));
  blocklistList.addEventListener("click", event => {
    const target = event.target.closest("[data-unblock]");
    if (target) void removeBlockedUnderlying(target.dataset.unblock);
  });

  document.querySelector("#closeBackendRegistrationReview").addEventListener("click", () => adminRegistrationReviewDialog.close());
  adminRegistrationReviewList.addEventListener("click", event => {
    const target = event.target.closest("[data-registration-action][data-registration-id]");
    if (target) void reviewRegistration(target.dataset.registrationId, target.dataset.registrationAction, target.dataset.registrationName);
  });
  document.querySelector("#closeBackendOutboundArchive").addEventListener("click", () => adminOutboundDialog.close());
  adminOutboundList.addEventListener("click", event => {
    const target = event.target.closest("[data-outbound-id]");
    if (target) void openAdminOutboundRecord(target.dataset.outboundId);
  });
  document.querySelector("#closeBackendRfqTimelines").addEventListener("click", () => adminTimelinesDialog.close());
  adminTimelinesList.addEventListener("click", async event => {
    const previewButton = event.target.closest("[data-parser-preview]");
    if (previewButton) {
      const output = previewButton.parentElement.querySelector("[data-parser-preview-result]");
      previewButton.disabled = true;
      output.hidden = false;
      output.textContent = "正在重新解析，既有排名不會變更…";
      try { output.textContent = JSON.stringify(await request(`/admin/rfqs/${encodeURIComponent(previewButton.dataset.parserPreview)}/parser-preview`, { timeoutMs: 30000 }), null, 2); }
      catch (error) { output.textContent = error.message; }
      finally { previewButton.disabled = false; }
      return;
    }
    const button = event.target.closest("[data-admin-recalculate-rfq]");
    if (!button || getUser()?.role !== "ADMIN") return;
    if (!window.confirm("確定要以管理者身份將晚到報價納入新的排名版本嗎？")) return;
    button.disabled = true;
    try {
      await request(`/rfqs/${encodeURIComponent(button.dataset.adminRecalculateRfq)}/recalculate`, {
        method: "POST",
        body: "{}"
      });
      await openAdminRfqTimelines();
    } catch (error) {
      adminTimelinesError.textContent = error.message;
      button.disabled = false;
    }
  });
  document.querySelector("#closeBackendAccounts").addEventListener("click", () => adminAccountsDialog.close());
  document.querySelector("#closeBackendLifecycleProducts").addEventListener("click", () => adminLifecycleDialog.close());
  // Manual entry price (ADR 0063): one value for an underlying on a trade date, applied to every
  // product waiting for it.
  adminLifecycleList.addEventListener("click", event => {
    const button = event.target.closest("button[data-entry-price-underlying]");
    if (!button) return;
    const underlying = button.dataset.entryPriceUnderlying;
    const displayDate = button.dataset.entryPriceDate;
    const answer = window.prompt(
      `輸入 ${underlying} 在 ${displayDate} 的收盤價（期初價）。\n會套用到所有等待這個標的、同一交易日的商品，輸入後不能修改。`
    );
    if (answer === null) return;
    const price = parseManualEntryPrice(answer);
    if (price === null) {
      adminLifecycleError.textContent = "期初價必須是大於 0 的數字。";
      return;
    }
    button.disabled = true;
    adminLifecycleError.textContent = "";
    void request("/admin/lifecycle/entry-prices", {
      method: "POST",
      body: JSON.stringify({ underlying, tradeDate: displayDate.replaceAll("/", "-"), price })
    }).then(async result => {
      await loadLifecycleProducts(true);
      adminLifecycleNote.textContent = `已補上 ${result.marketSymbol} ${displayDate} 的期初價 ${result.price}，共 ${result.productsUpdated} 筆商品。`;
    }).catch(error => {
      button.disabled = false;
      adminLifecycleError.textContent = error.message;
    });
  });
  // CSV upload (ADR 0073): choose a file, preview what it would add or correct, then apply.
  adminLifecycleImport.addEventListener("click", () => adminLifecycleImportFile.click());
  adminLifecycleImportFile.addEventListener("change", () => {
    const file = adminLifecycleImportFile.files?.[0];
    if (!file) return;
    adminLifecycleError.textContent = "";
    if (file.size < 1 || file.size > MAX_LIFECYCLE_IMPORT_BYTES) {
      adminLifecycleError.textContent = "CSV 檔案大小必須介於 1 byte 與 2 MiB。";
      adminLifecycleImportFile.value = "";
      return;
    }
    adminLifecycleImport.disabled = true;
    adminLifecycleImportPreview.hidden = false;
    adminLifecycleImportPreview.innerHTML = "<p class=\"backend-archive-empty\">正在檢查 CSV…</p>";
    void file.arrayBuffer().then(async buffer => {
      const upload = { fileName: file.name, contentBase64: bytesToBase64(new Uint8Array(buffer)) };
      const preview = await request("/admin/lifecycle/csv-import/preview", { method: "POST", body: JSON.stringify(upload) });
      pendingLifecycleImport = { ...upload, planHash: preview.planHash };
      renderLifecycleImportPreview(preview);
    }).catch(error => {
      clearLifecycleImport();
      adminLifecycleError.textContent = error.message;
    }).finally(() => {
      adminLifecycleImport.disabled = false;
      adminLifecycleImportFile.value = "";
    });
  });
  adminLifecycleImportPreview.addEventListener("click", event => {
    const button = event.target.closest("button[data-lifecycle-import]");
    if (!button) return;
    if (button.dataset.lifecycleImport === "cancel") {
      clearLifecycleImport();
      return;
    }
    if (!pendingLifecycleImport) return;
    if (!window.confirm("確定要依這份預覽新增與更正商品嗎？套用後會寫入商品資料庫並留下稽核紀錄。")) return;
    button.disabled = true;
    adminLifecycleError.textContent = "";
    void request("/admin/lifecycle/csv-import/apply", { method: "POST", body: JSON.stringify(pendingLifecycleImport) })
      .then(async result => {
        clearLifecycleImport();
        await loadLifecycleProducts(true);
        if (isSupportRole()) renderLifecycleHealth(await request("/admin/lifecycle/health"));
        adminLifecycleNote.textContent = `CSV 已套用：新增 ${result.created} 筆、更正 ${result.corrected} 筆、沒有變動 ${result.unchanged} 筆。`;
      })
      .catch(error => {
        button.disabled = false;
        adminLifecycleError.textContent = error.message;
      });
  });
  // Manual final valuation / maturity date (ADR 0072): fills one empty date of one product.
  adminLifecycleList.addEventListener("click", event => {
    const button = event.target.closest("button[data-lifecycle-date-field]");
    if (!button) return;
    const field = button.dataset.lifecycleDateField;
    const productCode = button.dataset.lifecycleDateProduct;
    const label = LIFECYCLE_DATE_LABELS[field];
    if (!label) return;
    const answer = window.prompt(
      `輸入 ${productCode} 的${label}（例如 2027/01/22 或 20270122）。\n交易日是 ${button.dataset.lifecycleDateTrade}；輸入後不能修改。`
    );
    if (answer === null) return;
    const date = parseManualDate(answer);
    if (date === null) {
      adminLifecycleError.textContent = `${label}格式不正確，請用 YYYY/MM/DD 或 YYYYMMDD。`;
      return;
    }
    button.disabled = true;
    adminLifecycleError.textContent = "";
    void request(`/admin/lifecycle/products/${encodeURIComponent(productCode)}/dates`, {
      method: "POST",
      body: JSON.stringify({ [field]: date })
    }).then(async () => {
      await loadLifecycleProducts(true);
      adminLifecycleNote.textContent = `已補上 ${productCode} 的${label} ${date.replaceAll("-", "/")}。`;
    }).catch(error => {
      button.disabled = false;
      adminLifecycleError.textContent = error.message;
    });
  });
  adminLifecycleFilters.addEventListener("submit", event => {
    event.preventDefault();
    adminLifecycleError.textContent = "";
    showLifecycleMessage("正在套用商品篩選條件…");
    void loadLifecycleProducts(true).catch(error => { adminLifecycleError.textContent = error.message; });
  });
  adminLifecycleFiltersReset.addEventListener("click", event => {
    event.preventDefault();
    adminLifecycleFilters.reset();
    adminLifecycleError.textContent = "";
    showLifecycleMessage("正在載入全部成交商品…");
    void loadLifecycleProducts(true).catch(error => { adminLifecycleError.textContent = error.message; });
  });
  adminLifecycleLoadMore.addEventListener("click", () => {
    void loadLifecycleProducts().catch(error => { adminLifecycleError.textContent = error.message; });
  });
  adminLifecycleHealth.addEventListener("click", async event => {
    const finalButton = event.target.closest("button[data-fv-result]");
    if (finalButton) {
      await resolveFinalValuation(finalButton);
      return;
    }
    const earlyButton = event.target.closest("button[data-et-action]");
    if (earlyButton) {
      await resolveEarlyTerminationCheck(earlyButton);
      return;
    }
    const watchButton = event.target.closest("button[data-kw-action]");
    if (watchButton) {
      await resolveKoWatch(watchButton);
      return;
    }
    const button = event.target.closest("button[data-review-id]");
    if (!button) return;
    const notNeeded = button.dataset.reviewResolution === "NOT_NEEDED";
    const question = notNeeded
      ? "確定這封郵件不需處理並結案？郵件與紀錄都會保留，只是不再列在人工檢查。"
      : "確定這封郵件的商品已由其他郵件匯入並結案？郵件與紀錄都會保留，只是不再列在人工檢查。";
    if (!window.confirm(question)) return;
    button.disabled = true;
    adminLifecycleError.textContent = "";
    try {
      await request(`/admin/lifecycle/reviews/${encodeURIComponent(button.dataset.reviewId)}/resolve`, {
        method: "POST",
        body: JSON.stringify({ resolution: button.dataset.reviewResolution })
      });
      renderLifecycleHealth(await request("/admin/lifecycle/health"));
    } catch (error) {
      adminLifecycleError.textContent = error.message;
      button.disabled = false;
    }
  });
  adminLifecycleReprocess.addEventListener("click", async () => {
    adminLifecycleReprocess.disabled = true;
    adminLifecycleError.textContent = "";
    try {
      const result = await request("/admin/lifecycle/reprocess", { method: "POST", body: "{}" });
      adminLifecycleError.textContent = result.requeuedCount > 0
        ? `已重新排入 ${result.requeuedCount} 封郵件，請稍後重新開啟本頁查看結果。`
        : "目前沒有可使用新版解析器重試的郵件。";
      renderLifecycleHealth(await request("/admin/lifecycle/health"));
    } catch (error) {
      adminLifecycleError.textContent = error.message;
    } finally {
      adminLifecycleReprocess.disabled = false;
    }
  });
  accountLookupBtn.addEventListener("click", () => void lookupAccountByEmployee());
  accountLookupInput.addEventListener("keydown", event => {
    if (event.key === "Enter") {
      event.preventDefault();
      void lookupAccountByEmployee();
    }
  });
  adminAccountsList.addEventListener("click", event => {
    const target = event.target.closest("[data-account-action][data-account-id]");
    if (target) void accountAction(target.dataset.accountId, target.dataset.accountAction, target.dataset.accountName, target.dataset.accountUsername);
  });

  return {
    openRegistrationReview: openAdminRegistrationReview,
    openOutboundArchive: openAdminOutboundArchive,
    openTimelines: openAdminRfqTimelines,
    openAccounts: openAdminAccounts,
    openLifecycleProducts,
    openConvertedProducts,
    openRfqControls,
    openBlocklist
  };
}
