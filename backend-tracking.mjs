// 「我的商品追蹤」 (ADR 0083). A user follows products by code — typed, pasted or taken from any CSV
// with a 商品代號 column, such as the lifecycle export — and sees, for each one, whether it redeemed
// early, returned its principal or converted into a stock, and how much coupon it has paid so far.
// Every result comes from the central lifecycle record; the user maintains nothing.
// Loaded only when the dialog is first opened, so nothing here can slow or break the quoting flow.

// ---------------------------------------------------------------------------------------------
// Pure helpers (tested in backend/test/backend-tracking.test.ts)

const CODE = /^[A-Z0-9]{2,12}$/u;
const CODE_HEADERS = ["商品代號", "產品編號", "商品代碼", "產品代號"];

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

export function formatPct(value, places = 2) {
  return typeof value === "number" && Number.isFinite(value) ? `${value.toFixed(places)}%` : "—";
}

function formatPeriods(value) {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

function daysBetween(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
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
  if (coupon.basis === "CONDITIONAL") return `${view.productType} 依每日計息條件配息，系統不估算。`;
  if (coupon.basis !== "ESTIMATED") return "配息資料不足，無法估算。";
  const paid = coupon.periodsPaid > 0
    ? `截至 ${formatDate(asOf)} 已領息 ${formatPeriods(coupon.periodsPaid)} 期，共 ${formatPct(coupon.paidPct)}`
    : `截至 ${formatDate(asOf)} 尚未領息`;
  const total = `（年息 ${formatPct(coupon.annualPct)}，全期 ${formatPeriods(coupon.periodsTotal)} 期共 ${formatPct(coupon.totalPct)}）`;
  const next = coupon.nextPaymentDate ? `；下次約 ${formatDate(coupon.nextPaymentDate)} 領 ${formatPct(coupon.nextPaymentPct)}` : "";
  return `${paid}${total}${next}。`;
}

export const OUTCOME_FILTERS = Object.freeze([
  ["", "全部狀態"],
  ["ACTIVE", "存續中"],
  ["EARLY", "提前到期"],
  ["MATURED_PRINCIPAL", "到期還本"],
  ["MATURED_CONVERTED", "到期轉換股票"],
  ["AWAITING_RESULT", "到期結果確認中"]
]);

export function matchesFilter(view, filter) {
  if (!filter) return true;
  if (filter === "EARLY") return view.outcome === "EARLY_REDEEMED" || view.outcome === "EARLY_REDEMPTION_SCHEDULED";
  return view.outcome === filter;
}

export function countOutcomes(views) {
  const counts = { ACTIVE: 0, EARLY: 0, MATURED_PRINCIPAL: 0, MATURED_CONVERTED: 0, AWAITING_RESULT: 0 };
  for (const view of views) {
    const key = view.outcome === "EARLY_REDEEMED" || view.outcome === "EARLY_REDEMPTION_SCHEDULED" ? "EARLY" : view.outcome;
    if (key in counts) counts[key] += 1;
  }
  return counts;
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
  ["已領息期數", view => view.coupon?.basis === "ESTIMATED" ? formatPeriods(view.coupon.periodsPaid) : ""],
  ["已領配息(估)", view => view.coupon?.basis === "ESTIMATED" ? formatPct(view.coupon.paidPct) : ""],
  ["全期配息(估)", view => view.coupon?.basis === "ESTIMATED" ? formatPct(view.coupon.totalPct) : ""],
  ["下次配息日(估)", view => view.coupon?.nextPaymentDate ? formatDate(view.coupon.nextPaymentDate) : ""]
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
// The dialog

const CARD_STATUS = Object.freeze({
  ACTIVE: "status-active",
  EARLY_REDEMPTION_SCHEDULED: "status-completed",
  EARLY_REDEEMED: "status-completed",
  MATURED_PRINCIPAL: "status-completed",
  MATURED_CONVERTED: "status-failed",
  AWAITING_RESULT: "status-active"
});

const ADD_CHUNK = 1_000;

export function createTrackingController({ request, escapeHtml, win = window }) {
  const doc = win.document;
  const dialog = doc.querySelector("#backendTracking");
  const form = doc.querySelector("#backendTrackingAdd");
  const input = doc.querySelector("#backendTrackingCodes");
  const fileInput = doc.querySelector("#backendTrackingFile");
  const errorText = doc.querySelector("#backendTrackingError");
  const statusText = doc.querySelector("#backendTrackingStatus");
  const summaryBox = doc.querySelector("#backendTrackingSummary");
  const listBox = doc.querySelector("#backendTrackingList");
  const filterSelect = doc.querySelector("#backendTrackingFilter");
  const scopeBox = doc.querySelector("#backendTrackingScope");
  const clearButton = doc.querySelector("#backendTrackingClear");
  const tabs = [...doc.querySelectorAll("[data-tracking-tab]")];
  const scopes = [...doc.querySelectorAll("[data-tracking-scope]")];
  let tab = "mine";
  let scope = "mine";
  let data = null;
  let busy = false;

  filterSelect.innerHTML = OUTCOME_FILTERS
    .map(([value, label]) => `<option value="${value}">${escapeHtml(label)}</option>`).join("");

  function setBusy(value) {
    busy = value;
    for (const element of form.querySelectorAll("button, input")) element.disabled = value;
  }

  function shownViews() {
    if (!data) return [];
    return tab === "mine" ? data.products.filter(view => matchesFilter(view, filterSelect.value)) : data.products;
  }

  function card(view) {
    const meta = [
      `交易日 ${formatDate(view.tradeDate)}`,
      `最後評價日 ${formatDate(view.finalValuationDate)}`,
      `到期日 ${formatDate(view.maturityDate)}`
    ];
    if (view.earlyTerminationDate) meta.push(`提前到期日 ${formatDate(view.earlyTerminationDate)}`);
    const removable = tab === "mine" || data?.tracked?.has(view.productCode);
    return `<article class="backend-rfq-card ${CARD_STATUS[view.outcome] ?? ""}">
      <header><div><strong>${escapeHtml(view.productCode)}</strong>
        <small>${escapeHtml([view.issuerDisplayName || view.issuer, view.currency, view.productType].filter(Boolean).join(" · "))}</small></div>
        <span>${escapeHtml(view.outcomeLabel)}</span></header>
      <p class="backend-rfq-underlyings">${escapeHtml((view.underlyings ?? []).join("、") || "—")}</p>
      <div class="backend-rfq-meta">${meta.map(item => `<span>${escapeHtml(item)}</span>`).join("")}</div>
      <p class="backend-rfq-saved-name">${escapeHtml(describeOutcome(view, data.asOf))}</p>
      <small>${escapeHtml(describeCoupon(view, data.asOf))}</small>
      <footer><span></span><div class="backend-rfq-actions">${removable
        ? `<button type="button" class="secondary" data-tracking-remove="${escapeHtml(view.productCode)}">取消追蹤</button>`
        : `<button type="button" class="secondary" data-tracking-follow="${escapeHtml(view.productCode)}">加入追蹤</button>`}</div></footer>
    </article>`;
  }

  function render() {
    tabs.forEach(button => button.setAttribute("aria-selected", String(button.dataset.trackingTab === tab)));
    scopes.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.trackingScope === scope)));
    // style, not the hidden attribute: .backend-results-view sets its own display, which wins over [hidden].
    scopeBox.style.display = tab === "maturing" ? "" : "none";
    filterSelect.style.display = tab === "mine" ? "" : "none";
    clearButton.hidden = tab !== "mine" || !data?.products.length;
    if (!data) { listBox.innerHTML = ""; summaryBox.textContent = ""; return; }
    const views = shownViews();
    if (tab === "mine") {
      const counts = countOutcomes(data.products);
      summaryBox.textContent = data.products.length
        ? `共追蹤 ${data.products.length} 檔：存續中 ${counts.ACTIVE}、提前到期 ${counts.EARLY}、到期還本 ${counts.MATURED_PRINCIPAL}、到期轉換股票 ${counts.MATURED_CONVERTED}${counts.AWAITING_RESULT ? `、確認中 ${counts.AWAITING_RESULT}` : ""}。資料日期 ${formatDate(data.asOf)}。`
        : "";
    } else {
      summaryBox.textContent = `${formatDate(data.window.from)} 至 ${formatDate(data.window.to)} 返還本金的商品${scope === "all" ? "（全部商品）" : "（我的追蹤）"}：${views.length} 檔。`;
    }
    const empty = tab === "mine"
      ? (data.products.length ? "沒有符合篩選的商品。" : "還沒有追蹤任何商品。輸入商品代號，或匯入商品 CSV 就能開始。")
      : "未來兩個月沒有到期的商品。";
    listBox.innerHTML = views.length ? views.map(card).join("") : `<p class="backend-rfq-empty">${escapeHtml(empty)}</p>`;
    if (tab === "mine" && data.missingCodes?.length) {
      statusText.textContent = `下列代號已不在商品目錄中：${data.missingCodes.join("、")}。`;
    }
  }

  async function load() {
    errorText.textContent = "";
    listBox.innerHTML = `<p class="backend-rfq-empty">載入中…</p>`;
    try {
      const mine = await request("/lifecycle/watchlist");
      if (tab === "mine") {
        data = { ...mine, tracked: new Set(mine.products.map(view => view.productCode)) };
      } else {
        const maturing = await request(`/lifecycle/maturing?scope=${scope}`);
        data = { ...maturing, tracked: new Set(mine.products.map(view => view.productCode)) };
      }
    } catch (error) {
      data = null;
      errorText.textContent = error instanceof Error ? error.message : "無法載入商品追蹤。";
    }
    render();
  }

  async function addCodes(codes, source) {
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
      const parts = [`${source}：新加入 ${totals.added} 檔`];
      if (totals.alreadyTracked) parts.push(`${totals.alreadyTracked} 檔原本就在清單`);
      if (totals.unknown.length) {
        const shown = totals.unknown.slice(0, 20).join("、");
        parts.push(`查無此代號 ${totals.unknown.length} 個（${shown}${totals.unknown.length > 20 ? "…" : ""}）`);
      }
      if (totals.invalid.length) parts.push(`格式不符 ${totals.invalid.length} 個`);
      statusText.textContent = `${parts.join("，")}。`;
      if (source === "輸入") input.value = "";
      tab = "mine";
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
  listBox.addEventListener("click", event => {
    const remove = event.target.closest?.("[data-tracking-remove]");
    if (remove) { void removeCodes({ codes: [remove.dataset.trackingRemove] }); return; }
    const follow = event.target.closest?.("[data-tracking-follow]");
    if (follow) void addCodes([follow.dataset.trackingFollow], "加入");
  });
  tabs.forEach(button => button.addEventListener("click", () => {
    if (tab === button.dataset.trackingTab) return;
    tab = button.dataset.trackingTab;
    statusText.textContent = "";
    void load();
  }));
  scopes.forEach(button => button.addEventListener("click", () => {
    if (scope === button.dataset.trackingScope) return;
    scope = button.dataset.trackingScope;
    void load();
  }));
  filterSelect.addEventListener("change", render);
  clearButton.addEventListener("click", () => {
    void removeCodes({ all: true }, `確定要清空追蹤清單（共 ${data?.products.length ?? 0} 檔）？商品本身不受影響，之後可以再加入。`);
  });
  doc.querySelector("#backendTrackingDownload").addEventListener("click", () => {
    const views = shownViews();
    if (!views.length) { errorText.textContent = "目前沒有可下載的商品。"; return; }
    const blob = new Blob([trackingCsv(views)], { type: "text/csv;charset=utf-8" });
    const link = doc.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `${tab === "mine" ? "my-products" : `maturing-${scope}`}-${data.asOf}.csv`;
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
