import {
  MAIL_INSTITUTION_ORDER as SHARED_MAIL_INSTITUTION_ORDER,
  branchSubjectLabel,
  buildInstitutionEmail as buildSharedInstitutionEmail,
  buildStaticRequesterSubject,
} from "./backend/shared/email-formats.js?v=ubs-strike-date-v1";
import {
  HOTLIST_CONSENT_KEY,
  hotlistDescriptor,
  hotlistWidgetUrl,
} from "./market-resources.mjs?v=market-hotlist-v4";
import {
  ZIMBRA_URL_STORAGE_KEY,
  buildMailtoUrl,
  buildZimbraComposeUrl,
} from "./mail-compose.mjs?v=zimbra-compose-v1";
import { loadHtml2Canvas } from "./html2canvas-loader.mjs?v=render-fix-v1";
// ADR 0090: the trade-date rules shared with the entry cards (issuers do not price a weekend date).
import { defaultTradeDate, isWeekend, parseTradeDate, tradeDateNotice, weekdayLabel } from "./trade-model.mjs?v=entry-cards-v1";

(() => {
  "use strict";

  const MAX_ROWS = 20;
  // A requested Upfront / NotePrice must lie in this band (the Worker enforces the same range).
  const UPFRONT_MIN = 97;
  const UPFRONT_MAX = 99;
  // ADR 0076: an account ADMIN/PS exempted from the band may ask for any price above 0 and up to 100.
  // Only the signed-in dynamic site marks the page (backend-client.js); the public static copy never
  // does, so the band always applies there. The Worker checks the account again on every request.
  const UPFRONT_EXEMPT_MAX = 100;
  function upfrontLimits() {
    return document.documentElement.dataset.upfrontBand === "exempt"
      ? { exempt: true, min: 0, max: UPFRONT_EXEMPT_MAX }
      : { exempt: false, min: UPFRONT_MIN, max: UPFRONT_MAX };
  }
  // The three sites back each other up. The public static copy only ever names the dynamic site;
  // the dynamic site adds the third one at run time from the Worker (backend-client.js).
  const DYNAMIC_SITE_URL = "https://app.yintsun66.com/";
  const STATIC_SITE_URL = "https://yintsun66-tech.github.io/fcnV2/";
  const DRAFT_STORAGE_KEY = "fcn-quote-app.trade-draft.v1";
  const STATIC_IDENTITY_STORAGE_KEY = "fcn-quote-app.static-requester.v1";
  const ROW_CHANGE_DEBOUNCE_MS = 250;
  // Assembled at runtime so the published file holds no literal address for a crawler grepping
  // public JavaScript for an email pattern. This is obfuscation and not protection: the value is
  // plainly visible to anyone who opens developer tools, it is shown in the send dialog by design,
  // and it has been public in the fcnV2 snapshot since 2026-07-27, so this narrows future automated
  // collection and retracts nothing. Keep the two halves separate if this line is ever edited.
  const MAIL_TO = ["i14053", "firstbank.com.tw"].join("@");
  const DEFAULT_MAIL_SUBJECT = "BMJB[詢價]FCBKTPE: FCN(T+7)";
  const tableBody = document.querySelector("#quoteTable tbody");
  const status = document.querySelector("#status");
  const bbgLookup = new Map();
  const quotePreviewPanel = document.querySelector("#quotePreviewPanel");
  const quoteSheet = document.querySelector("#quoteSheet");
  const issuerDialog = document.querySelector("#issuerDialog");
  const issuerSelect = document.querySelector("#issuerSelect");
  const issuerWarning = document.querySelector("#issuerWarning");
  const emailIssuerDialog = document.querySelector("#emailIssuerDialog");
  const emailIssuerSelect = document.querySelector("#emailIssuerSelect");
  const emailQueueDialog = document.querySelector("#emailQueueDialog");
  const emailQueueProgress = document.querySelector("#emailQueueProgress");
  const emailQueueDetail = document.querySelector("#emailQueueDetail");
  const emailClipboardStatus = document.querySelector("#emailClipboardStatus");
  const zimbraUrlInput = document.querySelector("#zimbraUrl");
  const tradeNavigator = document.querySelector("#tradeNavigator");
  const tradeShortcuts = document.querySelector("#tradeShortcuts");
  const activeTradeLabel = document.querySelector("#activeTradeLabel");
  const staticIdentityNotice = document.querySelector("#staticIdentityNotice");
  const staticIdentitySummary = document.querySelector("#staticIdentitySummary");
  const staticIdentityDialog = document.querySelector("#staticIdentityDialog");
  const staticIdentityForm = document.querySelector("#staticIdentityForm");
  const staticBranchName = document.querySelector("#staticBranchName");
  const staticEmployeeNumber = document.querySelector("#staticEmployeeNumber");
  const staticIdentityError = document.querySelector("#staticIdentityError");
  const toolbarMoreToggle = document.querySelector("#toolbarMoreToggle");
  const toolbarMore = document.querySelector("#toolbarMore");
  const isStaticSite = location.hostname !== "app.yintsun66.com"
    && new URLSearchParams(location.search).get("backend") !== "1";
  let selectedIssuer = "BNP";
  let issuerDialogMode = "download";
  let emailQueue = [];
  let emailQueueIndex = -1;

  /**
   * The mail queue survives a reload.
   *
   * This is the one piece of state whose loss has consequences outside the browser: the operator
   * sends up to eight separate emails by hand, and a reload at email five used to reset the counter
   * with no way to tell which issuers had already received one. Sending again is not free — the
   * issuer receives a duplicate RFQ.
   *
   * The built payloads are stored, not the institution keys, so a resumed run sends exactly what
   * the earlier emails contained even if the table has since been edited. Rebuilding from the
   * current table would silently make email six disagree with emails one to five.
   */
  const MAIL_QUEUE_STORAGE_KEY = "fcn-quote-app.mail-queue.v1";

  function saveMailQueue() {
    try {
      if (!emailQueue.length || emailQueueIndex < 0) {
        window.localStorage.removeItem(MAIL_QUEUE_STORAGE_KEY);
        return;
      }
      window.localStorage.setItem(MAIL_QUEUE_STORAGE_KEY, JSON.stringify({
        version: 1, queue: emailQueue, index: emailQueueIndex, savedAt: Date.now()
      }));
    } catch {
      // Storage full or blocked. The flow still works; only its resumability is lost, and saying so
      // is better than letting the operator believe the progress is safe.
      setStatus("瀏覽器無法保存寄送進度；若中途重新整理將無法接續。");
    }
  }

  /**
   * Offers to resume an interrupted send on load, as a banner rather than a modal.
   *
   * A dialog that opens by itself before the operator has looked at the page gets dismissed on
   * reflex, and dismissing this one silently discards the thing it was protecting. A banner waits.
   */
  function offerMailQueueResume() {
    const saved = readSavedMailQueue();
    if (!saved) return;

    const bar = document.createElement("div");
    bar.className = "resume-bar";
    bar.setAttribute("role", "status");

    const text = document.createElement("span");
    const done = saved.index;
    text.textContent = `上次的詢價郵件流程停在第 ${saved.index + 1} / ${saved.queue.length} 封`
      + (done ? `，前 ${done} 封已寄出。` : "。");

    const resume = document.createElement("button");
    resume.type = "button";
    resume.className = "resume-bar-action";
    resume.textContent = "接續寄送";
    resume.addEventListener("click", async () => {
      emailQueue = saved.queue;
      emailQueueIndex = saved.index;
      bar.remove();
      zimbraUrlInput.value = storedZimbraUrl();
      try { await prepareQueuedEmail(); } catch (error) { setStatus(error.message); }
    });

    const discard = document.createElement("button");
    discard.type = "button";
    discard.className = "resume-bar-dismiss";
    discard.textContent = "放棄這次流程";
    discard.addEventListener("click", () => {
      emailQueue = [];
      emailQueueIndex = -1;
      saveMailQueue();
      bar.remove();
      setStatus("已放棄上次未完成的詢價郵件流程。", true);
    });

    bar.append(text, resume, discard);
    status.insertAdjacentElement("afterend", bar);
  }

  function readSavedMailQueue() {
    try {
      const raw = window.localStorage.getItem(MAIL_QUEUE_STORAGE_KEY);
      if (!raw) return null;
      const saved = JSON.parse(raw);
      if (saved?.version !== 1 || !Array.isArray(saved.queue) || !saved.queue.length) return null;
      if (!Number.isInteger(saved.index) || saved.index < 0 || saved.index >= saved.queue.length) return null;
      return saved;
    } catch { return null; }
  }
  let emailClipboardFormat = "none";
  let rowChangeTimer = 0;
  let bbgLookupPromise = null;
  let activeTradeIndex = 0;
  let tradeScrollFrame = 0;
  let staticIdentity = null;
  // ADR 0090: the entry cards, loaded the first time the card view shows (entry-cards.mjs).
  let cardView = null;
  let cardViewPromise = null;

  const issuerProfiles = {
    BNP: { name: "BNP PARIBAS", shortName: "BNP", theme: "bnp" },
    BARCLAYS: { name: "BARCLAYS", shortName: "BARCLAYS", theme: "barclays" },
    MS: { name: "MORGAN STANLEY", shortName: "MS", theme: "ms", disclaimer: "OBU 不得承做" },
    JPM: { name: "J.P. MORGAN", shortName: "JPM", theme: "jpm" },
    NOMURA: { name: "NOMURA", shortName: "NOMURA", theme: "nomura" },
    UBS: { name: "UBS", shortName: "UBS", theme: "ubs" },
    DBS: { name: "DBS", shortName: "DBS", theme: "dbs" },
    SG: { name: "SOCIETE GENERALE", shortName: "SG", theme: "sg" },
    CITI: { name: "CITIGROUP", shortName: "CITI", theme: "citi" },
    GS: { name: "GOLDMAN SACHS", shortName: "GS", theme: "gs" },
    CA: { name: "CREDIT AGRICOLE CIB", shortName: "CA", theme: "ca" },
    HSBC: { name: "HSBC", shortName: "HSBC", theme: "hsbc" },
  };

  const fields = [
    ["product", "Product"], ["currency", "Currency"], ["guaranteedPeriods", "Guaranteed Periods (m)"],
    ["bbgCode1", "BBG Code 1"], ["bbgCode2", "BBG Code 2"], ["bbgCode3", "BBG Code 3"],
    ["bbgCode4", "BBG Code 4"], ["bbgCode5", "BBG Code 5"], ["strike", "Strike (%)"],
    ["koType", "KO Type"], ["koBarrier", "KO Barrier (%)"], ["coupon", "Coupon p.a. (%)"],
    ["upfront", "Upfront / NotePrice (%)"], ["tenor", "Tenor (m)"], ["barrierType", "Barrier Type"],
    ["kiBarrier", "KI Barrier (%)"], ["observationFrequency", "Observation Frequency (m)"],
    ["otc", "OTC"], ["effectiveDateOffset", "Effective Date Offset (Calendar Days)"], ["tradeDate", "Trade Date"],
  ];
  // Chinese names shown with the English headers of the entry table only; mail, results and images
  // keep the issuers' English labels.
  const zhLabels = {
    product: "產品別", currency: "貨幣別", tradeDate: "交易日", tenor: "天期（月）",
    strike: "轉換價%", koType: "提前出場類別", koBarrier: "提前出場價%", coupon: "年化配息率",
    upfront: "百元報價(手收)", guaranteedPeriods: "保證配息期數", barrierType: "觸及生效類別",
    kiBarrier: "觸及生效價%",
  };
  const targetFields = [
    ["strike", "Strike (%)"],
    ["koBarrier", "KO Barrier (%)"],
    ["coupon", "Coupon p.a. (%)"],
    ["upfront", "Upfront / NotePrice (%)"],
    ["kiBarrier", "KI Barrier (%)"],
  ];
  const underlyingFieldNames = ["bbgCode1", "bbgCode2", "bbgCode3", "bbgCode4", "bbgCode5"];
  const fieldGroups = {
    product: "basic", currency: "basic", tradeDate: "basic", tenor: "basic",
    bbgCode1: "underlying", bbgCode2: "underlying", bbgCode3: "underlying", bbgCode4: "underlying", bbgCode5: "underlying",
    strike: "payoff", koType: "payoff", koBarrier: "payoff", coupon: "payoff", upfront: "payoff",
    guaranteedPeriods: "risk", barrierType: "risk", kiBarrier: "risk", observationFrequency: "risk", otc: "risk", effectiveDateOffset: "risk",
    targetField: "payoff",
  };

  const sourceColumn = (label, name) => ({ label, value: row => rowValue(row, name) });
  const blankColumn = label => ({ label, value: () => "" });
  const productColumn = (label, fcnCode, dacCode) => ({ label, value: row => productForIssuer(row, fcnCode, dacCode) });
  const mailInstitutionOrder = ["BMJB", "NOMURA", "UBS", "DBS", "SG", "CITI", "GS", "CA"];

  // 依附件 Excel 的工作表 A 欄至指定終欄建立欄位；每一筆網頁交易即對應 Excel 的一列。
  const emailInstitutions = {
    BMJB: {
      label: "BNP MS JPM 巴克萊", subject: DEFAULT_MAIL_SUBJECT,
      columns: fields.map(([name, label]) => sourceColumn(label, name)),
    },
    NOMURA: {
      label: "Nomura", subject: "野村[詢價]FCBKTPE: FCN(T+7)",
      columns: [
        productColumn("Product", "FCN", "DRA"), sourceColumn("Currency", "currency"), sourceColumn("Non-call Periods", "guaranteedPeriods"),
        { label: "Guaranteed Coupon Periods", value: row => productForIssuer(row, "", rowValue(row, "guaranteedPeriods")) },
        sourceColumn("BBG Code 1", "bbgCode1"), sourceColumn("BBG Code 2", "bbgCode2"), sourceColumn("BBG Code 3", "bbgCode3"), sourceColumn("BBG Code 4", "bbgCode4"), sourceColumn("BBG Code 5", "bbgCode5"),
        sourceColumn("Strike (%)", "strike"), sourceColumn("KO Type", "koType"), sourceColumn("KO Barrier (%)", "koBarrier"), sourceColumn("Coupon p.a. (%)", "coupon"), sourceColumn("Upfront / NotePrice (%)", "upfront"), sourceColumn("Tenor (m)", "tenor"), sourceColumn("Barrier Type", "barrierType"), sourceColumn("KI Barrier (%)", "kiBarrier"), sourceColumn("Observation Frequency (m)", "observationFrequency"), sourceColumn("OTC", "otc"), blankColumn("Funding Spread (bps)"), { label: "Effective Date Offset", value: () => "7" }, sourceColumn("Trade Date", "tradeDate"),
      ],
    },
    UBS: {
      label: "UBS", subject: "UBS[詢價]FCBKTPE: FCN(T+7)",
      columns: [
        productColumn("Product", "FCN", "WRA"), sourceColumn("Guaranteed Periods (m)", "guaranteedPeriods"), sourceColumn("Currency", "currency"), sourceColumn("BBG Code 1", "bbgCode1"), sourceColumn("BBG Code 2", "bbgCode2"), sourceColumn("BBG Code 3", "bbgCode3"), sourceColumn("BBG Code 4", "bbgCode4"), sourceColumn("BBG Code 5", "bbgCode5"), sourceColumn("Strike (%)", "strike"), sourceColumn("KO Type", "koType"), sourceColumn("KO Barrier (%)", "koBarrier"), sourceColumn("Coupon p.a. (%)", "coupon"), sourceColumn("Upfront / NotePrice (%)", "upfront"), sourceColumn("Tenor (m)", "tenor"), sourceColumn("Barrier Type", "barrierType"), sourceColumn("KI Barrier (%)", "kiBarrier"), sourceColumn("Observation Frequency (m)", "observationFrequency"), sourceColumn("OTC", "otc"), blankColumn("Funding Spread (bps)"), blankColumn("Effective Date Offset"),
      ],
    },
    DBS: {
      label: "DBS", subject: "DBS[詢價]FCBKTPE: FCN(T+7)",
      columns: [
        productColumn("Product", "FCN", "DRA"), sourceColumn("Currency", "currency"), sourceColumn("Guaranteed Periods (m)", "guaranteedPeriods"), sourceColumn("BBG Code 1", "bbgCode1"), sourceColumn("BBG Code 2", "bbgCode2"), sourceColumn("BBG Code 3", "bbgCode3"), sourceColumn("BBG Code 4", "bbgCode4"), sourceColumn("Strike (%)", "strike"), sourceColumn("KO Type", "koType"), sourceColumn("KO Barrier (%)", "koBarrier"), sourceColumn("Coupon p.a. (%)", "coupon"), sourceColumn("Upfront / NotePrice (%)", "upfront"), sourceColumn("Tenor (m)", "tenor"), sourceColumn("Barrier Type", "barrierType"), sourceColumn("KI Barrier (%)", "kiBarrier"), sourceColumn("Observation Frequency (m)", "observationFrequency"), sourceColumn("OTC", "otc"), blankColumn("Funding Spread (bps)"), { label: "Issue Date Lag", value: row => numberOffset(rowValue(row, "effectiveDateOffset"), -2, "BD") },
      ],
    },
    SG: {
      label: "SG", subject: "SG[詢價]FCBKTPE: FCN(T+7)",
      columns: [
        sourceColumn("Trade Date", "tradeDate"), productColumn("Product", "FCN", "DRA"), sourceColumn("Currency", "currency"), sourceColumn("Guaranteed Periods (m)", "guaranteedPeriods"), sourceColumn("BBG Code 1", "bbgCode1"), sourceColumn("BBG Code 2", "bbgCode2"), sourceColumn("BBG Code 3", "bbgCode3"), sourceColumn("BBG Code 4", "bbgCode4"), sourceColumn("BBG Code 5", "bbgCode5"), sourceColumn("Strike (%)", "strike"), sourceColumn("KO Type", "koType"), sourceColumn("KO Barrier (%)", "koBarrier"), sourceColumn("Coupon p.a. (%)", "coupon"), sourceColumn("Upfront / NotePrice (%)", "upfront"), sourceColumn("Tenor (m)", "tenor"), sourceColumn("Barrier Type", "barrierType"), sourceColumn("KI Barrier (%)", "kiBarrier"), sourceColumn("Observation Frequency (m)", "observationFrequency"), { label: "OTC", value: () => "Note" }, blankColumn("Funding Spread (bps)"), { label: "Effective Date Offset(Calendar Days)", value: () => "7" },
      ],
    },
    CITI: {
      label: "CITI", subject: "CITI[詢價]FCBKTPE: FCN(T+7)",
      columns: [
        productColumn("Product", "FCA", "DRA"), sourceColumn("Strike Date", "tradeDate"), sourceColumn("Currency", "currency"), sourceColumn("Tenor (m)", "tenor"), { label: "Issue T+", value: row => numberOffset(rowValue(row, "effectiveDateOffset"), -2) },
        sourceColumn("BBG Code 1", "bbgCode1"), sourceColumn("BBG Code 2", "bbgCode2"), sourceColumn("BBG Code 3", "bbgCode3"), sourceColumn("BBG Code 4", "bbgCode4"), sourceColumn("BBG Code 5", "bbgCode5"), sourceColumn("Strike (%)", "strike"),
        { label: "Barrier Type", value: row => citiBarrierType(rowValue(row, "barrierType")) }, sourceColumn("KI Barrier (%)", "kiBarrier"), sourceColumn("Observation Frequency (m)", "observationFrequency"), { label: "Non Callable Periods", value: row => numberOffset(rowValue(row, "guaranteedPeriods"), -1) }, sourceColumn("KO Barrier (%)", "koBarrier"), { label: "Memory Autocall", value: row => citiMemoryAutocall(rowValue(row, "koType")) }, { label: "Daily KO", value: row => citiDailyKo(rowValue(row, "koType")) }, sourceColumn("Coupon p.a. (%)", "coupon"), { label: "Upfront (%)", value: row => numberOffset(rowValue(row, "upfront"), 0, "", true) }, blankColumn("Notional Amount"), { label: "Format", value: row => rowValue(row, "product") ? "Citi US Issuer" : "" }, blankColumn("Swap Index"), blankColumn("Funding Spread (bps)"),
      ],
    },
    GS: {
      label: "GS", subject: "GS[詢價]FCBKTPE: FCN(T+7)",
      columns: [
        productColumn("Product", "FCN", "DRA"), sourceColumn("Currency", "currency"), sourceColumn("Non-call Periods (m)", "guaranteedPeriods"), sourceColumn("BBG Code 1", "bbgCode1"), sourceColumn("BBG Code 2", "bbgCode2"), sourceColumn("BBG Code 3", "bbgCode3"), sourceColumn("BBG Code 4", "bbgCode4"), sourceColumn("BBG Code 5", "bbgCode5"), sourceColumn("Strike (%)", "strike"), sourceColumn("KO Type", "koType"), sourceColumn("KO Barrier (%)", "koBarrier"), sourceColumn("Coupon p.a. (%)", "coupon"), sourceColumn("Cost (%)", "upfront"), sourceColumn("Tenor (m)", "tenor"), sourceColumn("Barrier Type", "barrierType"), sourceColumn("KI Barrier (%)", "kiBarrier"), sourceColumn("Observation Frequency (m)", "observationFrequency"), sourceColumn("Strike Date", "tradeDate"), sourceColumn("Issue Date (T + ?)", "effectiveDateOffset"),
      ],
    },
    CA: {
      label: "CA", subject: "CA[詢價]FCBKTPE: FCN(T+7)",
      columns: [
        productColumn("Product", "FCN", "DRA"), sourceColumn("Currency", "currency"), sourceColumn("BBG Code 1", "bbgCode1"), sourceColumn("BBG Code 2", "bbgCode2"), sourceColumn("BBG Code 3", "bbgCode3"), sourceColumn("BBG Code 4", "bbgCode4"), sourceColumn("Strike (%)", "strike"), sourceColumn("KO Type", "koType"), sourceColumn("Guaranteed Periods (m)", "guaranteedPeriods"), sourceColumn("KO Barrier (%)", "koBarrier"), sourceColumn("Coupon p.a. (%)", "coupon"), sourceColumn("Upfront / NotePrice (%)", "upfront"), sourceColumn("Tenor (m)", "tenor"), sourceColumn("Barrier Type", "barrierType"), sourceColumn("KI Barrier (%)", "kiBarrier"), sourceColumn("Observation Frequency (m)", "observationFrequency"), sourceColumn("OTC", "otc"), blankColumn("Funding Spread (bps)"), blankColumn("Remarks"),
      ],
    },
  };

  const input = (name, attrs = "") => `<input name="${name}" ${attrs}>`;
  const options = (values, selected) => values.map(v => `<option ${v === selected ? "selected" : ""}>${v}</option>`).join("");
  const select = (name, values, selected) => `<select name="${name}">${options(values, selected)}</select>`;
  const targetSelect = () => `<select name="targetField" aria-label="求值欄位">
    <option value="">請選擇</option>
    ${targetFields.map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}
  </select>`;

  function underlyingEditor() {
    const items = underlyingFieldNames.map((name, index) => `
      <div class="underlying-item" data-underlying-index="${index}"${index ? " hidden" : ""}>
        <span class="underlying-number" aria-hidden="true">${index + 1}</span>
        ${input(name, `autocomplete="off" placeholder="${index ? "例如 NVDA" : "例如 AAPL"}"`)}
        <button type="button" class="underlying-remove" data-remove-underlying="${index}" aria-label="移除第 ${index + 1} 個連結標的">−</button>
      </div>`).join("");
    return `<fieldset class="underlying-editor">
      <legend class="field-label-text">連結標的</legend>
      <div class="underlying-list">${items}</div>
      <button type="button" class="underlying-add" data-add-underlying>＋ 新增標的</button>
      <small>至少 1 個，最多 5 個</small>
    </fieldset>`;
  }

  function formatDate(date = new Date()) {
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return `${String(date.getDate()).padStart(2, "0")}-${months[date.getMonth()]}-${String(date.getFullYear()).slice(-2)}`;
  }

  function setStatus(message = "", success = false) {
    status.textContent = message;
    status.classList.toggle("success", success);
  }

  /**
   * Single-level undo for the two controls that destroy work.
   *
   * An undo rather than a confirmation dialog on purpose. 刪除最後一筆 is a frequent, deliberate
   * action; putting a confirm in front of it slows down every correct use to guard against the rare
   * wrong one, and trains people to dismiss confirmations without reading them. Letting the action
   * happen and offering to take it back costs the careful user nothing.
   *
   * One level, not a stack: it covers the mis-click, which is the actual failure, and a deeper
   * history would imply a guarantee the page cannot keep across a reload.
   */
  const UNDO_WINDOW_MS = 12000;
  let undoTimer = null;

  function undoBar() {
    let bar = document.querySelector("#undoBar");
    if (bar) return bar;
    bar = document.createElement("div");
    bar.id = "undoBar";
    bar.className = "undo-bar";
    bar.setAttribute("role", "status");
    bar.hidden = true;
    status.insertAdjacentElement("afterend", bar);
    return bar;
  }

  function dismissUndo() {
    clearTimeout(undoTimer);
    const bar = document.querySelector("#undoBar");
    if (bar) { bar.hidden = true; bar.replaceChildren(); }
  }

  function offerUndo(message, restore) {
    const bar = undoBar();
    clearTimeout(undoTimer);
    const text = document.createElement("span");
    text.textContent = message;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "undo-bar-action";
    button.textContent = "復原";
    button.addEventListener("click", () => {
      dismissUndo();
      restore();
    });
    bar.replaceChildren(text, button);
    bar.hidden = false;
    undoTimer = setTimeout(dismissUndo, UNDO_WINDOW_MS);
  }

  /** Every field of every row, in order — enough to put the table back exactly as it was. */
  function snapshotRows() {
    return [...tableBody.rows].map(row => ({
      ...Object.fromEntries(fields.map(([name]) => [name, rowField(row, name).value])),
      targetField: rowValue(row, "targetField"),
      underlyingCount: Number(row.dataset.underlyingCount || 1),
    }));
  }

  function restoreRows(rows) {
    tableBody.replaceChildren();
    rows.forEach(values => {
      createRow();
      const row = tableBody.lastElementChild;
      Object.entries(values).forEach(([name, value]) => {
        const field = rowField(row, name);
        if (field) field.value = value;
      });
      // Rows handed over by re-quote carry no target selection: the term the issuers were asked to
      // price arrives as the one blank, so infer it the way a version-1 draft is restored. A snapshot
      // taken from the form always carries its own selection, even an empty one.
      if (!Object.hasOwn(values, "targetField")) rowField(row, "targetField").value = inferTargetField(row);
      syncRowUi(row, Number(values.underlyingCount) || undefined);
    });
    if (!tableBody.rows.length) createRow();
    renumberRows();
    saveDraft();
  }

  function normalizedStaticIdentity(branchName, employeeNumber) {
    const branchLabel = branchSubjectLabel(branchName);
    const normalizedEmployeeNumber = String(employeeNumber ?? "").normalize("NFKC").trim();
    if (!branchLabel) throw new Error("請輸入有效的分行名稱。");
    if (!/^\d{5}$/.test(normalizedEmployeeNumber)) throw new Error("行編必須是五碼數字。");
    return { version: 1, branchLabel, employeeNumber: normalizedEmployeeNumber };
  }

  function loadStaticIdentity() {
    if (!isStaticSite) return null;
    try {
      const stored = JSON.parse(window.localStorage.getItem(STATIC_IDENTITY_STORAGE_KEY) ?? "null");
      if (stored?.version !== 1) return null;
      return normalizedStaticIdentity(stored.branchLabel, stored.employeeNumber);
    } catch {
      return null;
    }
  }

  function syncStaticIdentityUi() {
    if (!isStaticSite) return;
    staticIdentityNotice.hidden = false;
    staticIdentitySummary.textContent = staticIdentity
      ? `${staticIdentity.branchLabel}｜行編 ${staticIdentity.employeeNumber}`
      : "尚未設定";
    if (!quotePreviewPanel.hidden) renderQuoteSheet();
  }

  function showStaticIdentityDialog() {
    if (!isStaticSite || staticIdentityDialog.open) return;
    staticBranchName.value = staticIdentity?.branchLabel ?? "";
    staticEmployeeNumber.value = staticIdentity?.employeeNumber ?? "";
    staticIdentityError.hidden = true;
    staticIdentityDialog.showModal();
    staticBranchName.focus();
  }

  function requireStaticIdentity() {
    if (!isStaticSite || staticIdentity) return true;
    showStaticIdentityDialog();
    setStatus("請先輸入分行名稱與五碼行編，才能開始靜態版詢價或產圖。");
    return false;
  }

  function setupStaticIdentity() {
    if (!isStaticSite) return;
    staticIdentity = loadStaticIdentity();
    syncStaticIdentityUi();
    document.querySelector("#editStaticIdentity").addEventListener("click", showStaticIdentityDialog);
    staticIdentityDialog.addEventListener("cancel", event => {
      if (!staticIdentity) event.preventDefault();
    });
    staticIdentityForm.addEventListener("submit", event => {
      event.preventDefault();
      try {
        const identity = normalizedStaticIdentity(staticBranchName.value, staticEmployeeNumber.value);
        staticIdentity = identity;
        try {
          window.localStorage.setItem(STATIC_IDENTITY_STORAGE_KEY, JSON.stringify(identity));
        } catch {
          setStatus("詢價身分已套用，但瀏覽器無法保存；下次開啟時需重新輸入。", true);
        }
        staticIdentityDialog.close();
        syncStaticIdentityUi();
        if (!status.textContent.includes("無法保存")) setStatus("已儲存靜態版詢價身分。", true);
      } catch (error) {
        staticIdentityError.textContent = error.message;
        staticIdentityError.hidden = false;
      }
    });
    if (!staticIdentity) queueMicrotask(showStaticIdentityDialog);
  }

  // `copyFrom` is true for "copy the first trade" (新增一筆交易) or a row element for 複製此筆.
  function createRow(copyFrom = false) {
    const firstRow = copyFrom === true ? tableBody.rows[0] : copyFrom instanceof HTMLTableRowElement ? copyFrom : null;
    const row = document.createElement("tr");
    row.innerHTML = `
      <td class="row-number"><span class="row-number-text"></span><button type="button" class="row-copy" data-copy-row>複製</button><button type="button" class="row-copy row-delete" data-delete-row>刪除</button></td>
      <td>${select("product", ["FCN", "DAC"], "FCN")}</td>
      <td>${select("currency", ["USD", "JPY", "EUR", "HKD", "CNH", "CAD", "GBP", "AUD", "ZAR"], "USD")}</td>
      <td>${input("tradeDate", `value="${defaultTradeDate()}" placeholder="DD-MMM-YY" required`)}</td>
      <td>${input("tenor", 'type="number" min="1" max="24" value="12" required')}</td>
      <td class="quote-field group-underlying" data-field="underlyings">${underlyingEditor()}</td>
      <td>${targetSelect()}</td>
      <td>${input("strike", 'type="number" min="50" max="100" step="0.01" placeholder="請先選求值欄位"')}</td>
      <td>${select("koType", ["Daily", "Daily Memory", "Period End", "Period End Memory"], "Daily Memory")}</td>
      <td>${input("koBarrier", 'type="number" step="0.01" placeholder="求值留白"')}</td>
      <td>${input("coupon", 'type="number" step="0.01" placeholder="求值留白"')}</td>
      <td>${input("upfront", `type="number" min="${upfrontLimits().min}" max="${upfrontLimits().max}" step="0.01" value="98" placeholder="求值留白"`)}</td>
      <td>${input("guaranteedPeriods", 'type="number" min="1" value="1" required')}</td>
      <td>${select("barrierType", ["EKI", "AKI", "NONE"], "NONE")}</td>
      <td>${input("kiBarrier", 'type="number" step="0.01" placeholder="求值留白"')}</td>
      <td>${input("observationFrequency", 'value="1" readonly')}</td>
      <td>${input("otc", 'value="Note" readonly')}</td>
      <td>${input("effectiveDateOffset", 'value="7" readonly')}</td>`;
    decorateRow(row);
    tableBody.append(row);
    if (firstRow) {
      fields.forEach(([name]) => {
        rowField(row, name).value = rowField(firstRow, name).value;
      });
      rowField(row, "targetField").value = rowValue(firstRow, "targetField");
    }
    syncRowUi(row, firstRow ? Number(firstRow.dataset.underlyingCount) : 1);
    renumberRows();
  }

  function renumberRows() {
    [...tableBody.rows].forEach((row, index) => {
      row.id = `trade-row-${index + 1}`;
      row.querySelector(".row-number-text").textContent = index + 1;
      const copy = row.querySelector("[data-copy-row]");
      copy.title = `複製第 ${index + 1} 筆交易，加到最後一筆`;
      copy.setAttribute("aria-label", copy.title);
      const remove = row.querySelector("[data-delete-row]");
      remove.title = `刪除第 ${index + 1} 筆交易`;
      remove.setAttribute("aria-label", remove.title);
      remove.disabled = tableBody.rows.length <= 1;
    });
    document.querySelector("#quoteCount").textContent = tableBody.rows.length;
    renderTradeShortcuts();
    if (cardsShowing()) cardView.scheduleRefresh();
  }

  function renderTradeShortcuts() {
    if (!tradeShortcuts) return;
    const fragment = document.createDocumentFragment();
    [...tableBody.rows].forEach((row, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "trade-shortcut";
      button.dataset.tradeIndex = String(index);
      button.setAttribute("aria-controls", row.id);
      button.setAttribute("aria-label", `切換至第 ${index + 1} 筆交易`);
      button.textContent = `#${index + 1}`;
      fragment.append(button);
    });
    tradeShortcuts.replaceChildren(fragment);
    setActiveTrade(activeTradeIndex, false);
  }

  function setActiveTrade(index, revealShortcut = true) {
    const rows = [...tableBody.rows];
    if (!rows.length) return;
    activeTradeIndex = Math.min(Math.max(Number(index) || 0, 0), rows.length - 1);
    rows.forEach((row, rowIndex) => row.classList.toggle("active-trade", rowIndex === activeTradeIndex));
    if (cardsShowing()) cardView.markActive(activeTradeIndex);

    const buttons = tradeShortcuts ? [...tradeShortcuts.querySelectorAll(".trade-shortcut")] : [];
    buttons.forEach((button, buttonIndex) => {
      const isActive = buttonIndex === activeTradeIndex;
      button.classList.toggle("is-active", isActive);
      if (isActive) button.setAttribute("aria-current", "true");
      else button.removeAttribute("aria-current");
    });
    if (activeTradeLabel) activeTradeLabel.textContent = `目前：第 ${activeTradeIndex + 1} 筆`;

    const activeButton = buttons[activeTradeIndex];
    if (revealShortcut && activeButton && tradeShortcuts) {
      const containerRect = tradeShortcuts.getBoundingClientRect();
      const buttonRect = activeButton.getBoundingClientRect();
      if (buttonRect.left < containerRect.left || buttonRect.right > containerRect.right) {
        tradeShortcuts.scrollBy({
          left: buttonRect.left + buttonRect.width / 2 - containerRect.left - containerRect.width / 2,
          behavior: "smooth",
        });
      }
    }
  }

  function syncActiveTradeFromViewport() {
    tradeScrollFrame = 0;
    if (!window.matchMedia("(max-width: 760px)").matches || !tradeNavigator) return;
    const rows = cardsShowing() ? cardView.elements() : [...tableBody.rows];
    if (!rows.length) return;
    const anchor = tradeNavigator.getBoundingClientRect().bottom + 16;
    // At the bottom of the page the last trades can never scroll up to the anchor, so the last
    // one on screen is the one in view; otherwise a tap on the final trade snapped back.
    const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
    let visibleIndex = 0;
    rows.forEach((row, index) => {
      const top = row.getBoundingClientRect().top;
      if (top <= anchor || (atEnd && top < window.innerHeight)) visibleIndex = index;
    });
    setActiveTrade(visibleIndex);
  }

  function scheduleTradeViewportSync() {
    if (tradeScrollFrame) return;
    tradeScrollFrame = window.requestAnimationFrame(syncActiveTradeFromViewport);
  }

  // ADR 0090: the trades can be entered in the table or on cards. The choice is html[data-entry-view],
  // set before first paint by the inline script in index.html (cards by default on a phone) and
  // remembered once the user picks one. The table rows stay the data either way; the cards module
  // reads and writes them (entry-cards.mjs) and is loaded only when the cards show.
  const ENTRY_VIEW_KEY = "fcn-quote-app.entry-view.v1";
  const cardsShowing = () => cardView !== null && document.documentElement.dataset.entryView === "cards";
  const tradeElement = index => (cardsShowing() ? cardView.element(index) : tableBody.rows[index]);

  function revealTrade(index) {
    if (cardsShowing()) cardView.refresh();
    tradeElement(index)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function syncEntryViewSwitch() {
    const view = document.documentElement.dataset.entryView === "cards" ? "cards" : "table";
    document.querySelectorAll("[data-view-mode]").forEach(button => {
      button.setAttribute("aria-pressed", String(button.dataset.viewMode === view));
    });
  }

  function loadCardView() {
    cardViewPromise ??= import("./entry-cards.mjs?v=voice-defaults-v1").then(module => {
      cardView = module.setupEntryCards({
        container: document.querySelector("#entryCards"),
        tableBody, rowField, rowValue, syncRowUi, syncUnderlyingEditor, renumberRows, saveDraft, flushRowChanges,
        ensureBbgLookup, bbgLookup, setStatus, setActiveTrade,
        isActive: () => document.documentElement.dataset.entryView === "cards",
        // Voice needs a session, so only the signed-in dynamic site offers it (backend-client.js).
        voiceAvailable: () => !isStaticSite && document.documentElement.dataset.voiceInput === "on",
      });
      cardView.markActive(activeTradeIndex);
      return cardView;
    }).catch(() => {
      cardViewPromise = null;
      document.documentElement.dataset.entryView = "table";
      syncEntryViewSwitch();
      setStatus("無法載入卡片介面，已改用表格。");
      return null;
    });
    return cardViewPromise;
  }

  async function setEntryView(view, remember) {
    if (view === "cards" && !(await loadCardView())) return;
    document.documentElement.dataset.entryView = view;
    if (remember) {
      try { window.localStorage.setItem(ENTRY_VIEW_KEY, view); } catch { /* holds for this page view */ }
    }
    syncEntryViewSwitch();
    if (view === "cards") cardView.refresh();
    scheduleTradeViewportSync();
  }

  function rowValue(row, name) { return row.querySelector(`[name="${name}"]`).value.trim(); }
  function rowField(row, name) { return row.querySelector(`[name="${name}"]`); }

  function saveDraft() {
    const rows = [...tableBody.rows].map(row => ({
      ...Object.fromEntries(fields
        .filter(([name]) => name !== "tradeDate")
        .map(([name]) => [name, rowField(row, name).value])),
      targetField: rowValue(row, "targetField"),
      underlyingCount: Number(row.dataset.underlyingCount || 1),
    }));
    try {
      window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify({ version: 2, rows }));
    } catch {
      setStatus("瀏覽器無法使用本機暫存；輸入資料不會在下次開啟時保留。");
    }
  }

  function applyRowChanges() {
    rowChangeTimer = 0;
    saveDraft();
    if (!quotePreviewPanel.hidden) renderQuoteSheet();
  }

  function scheduleRowChanges() {
    cancelRowChanges();
    rowChangeTimer = setTimeout(applyRowChanges, ROW_CHANGE_DEBOUNCE_MS);
  }

  function flushRowChanges() {
    cancelRowChanges();
    applyRowChanges();
  }

  function cancelRowChanges() {
    if (rowChangeTimer) clearTimeout(rowChangeTimer);
    rowChangeTimer = 0;
  }

  function restoreDraft() {
    try {
      const savedDraft = window.localStorage.getItem(DRAFT_STORAGE_KEY);
      if (!savedDraft) return false;
      const { version, rows } = JSON.parse(savedDraft);
      if (![1, 2].includes(version) || !Array.isArray(rows) || !rows.length) return false;
      rows.slice(0, MAX_ROWS).forEach(values => {
        if (!values || typeof values !== "object") return;
        createRow();
        const row = tableBody.lastElementChild;
        fields.forEach(([name]) => {
          if (name !== "tradeDate" && typeof values[name] === "string") {
            rowField(row, name).value = values[name];
          }
        });
        const savedTarget = version === 2 && typeof values.targetField === "string"
          ? values.targetField
          : inferTargetField(row);
        rowField(row, "targetField").value = savedTarget;
        syncRowUi(row, Number(values.underlyingCount) || undefined);
      });
      return tableBody.rows.length > 0;
    } catch {
      setStatus("本機暫存資料無法還原；目前以新表單開啟。");
      return false;
    }
  }

  function clearSavedDraft() {
    // A pending debounced save would otherwise write the draft back moments after it was cleared.
    cancelRowChanges();
    try {
      window.localStorage.removeItem(DRAFT_STORAGE_KEY);
    } catch {
      setStatus("瀏覽器無法清除本機暫存資料。");
      return;
    }
    tableBody.replaceChildren();
    createRow();
    setStatus("已清除本機暫存與目前輸入資料。", true);
  }

  function syncUnderlyingEditor(row, preferredCount) {
    const highestFilled = underlyingFieldNames.reduce((highest, name, index) => (
      rowValue(row, name) ? index + 1 : highest
    ), 0);
    const count = Math.min(5, Math.max(1, Number(preferredCount) || highestFilled || 1, highestFilled));
    row.dataset.underlyingCount = String(count);
    row.querySelectorAll(".underlying-item").forEach((item, index) => {
      item.hidden = index >= count;
      item.querySelector(".underlying-remove").hidden = count === 1;
    });
    const addButton = row.querySelector("[data-add-underlying]");
    if (addButton) addButton.hidden = count >= 5;
  }

  function inferTargetField(row) {
    const barrierType = rowValue(row, "barrierType");
    const candidates = barrierType === "NONE"
      ? targetFields.filter(([name]) => name !== "kiBarrier")
      : targetFields;
    const blankFields = candidates.filter(([name]) => !rowValue(row, name));
    return blankFields.length === 1 ? blankFields[0][0] : "";
  }

  function syncTargetField(row) {
    const selector = rowField(row, "targetField");
    const selected = selector.value;
    const previous = row.dataset.targetField || "";

    if (previous && previous !== selected) {
      const previousField = rowField(row, previous);
      previousField.readOnly = false;
      previousField.classList.remove("is-target-field");
      if (!previousField.value && Object.hasOwn(previousField.dataset, "valueBeforeTarget")) {
        previousField.value = previousField.dataset.valueBeforeTarget;
      }
      delete previousField.dataset.valueBeforeTarget;
    }

    targetFields.forEach(([name]) => {
      const field = rowField(row, name);
      const isTarget = name === selected;
      if (isTarget && previous !== selected) {
        field.dataset.valueBeforeTarget = field.value;
        field.value = "";
      }
      field.readOnly = isTarget;
      field.classList.toggle("is-target-field", isTarget);
      field.placeholder = field.disabled ? "不適用" : (isTarget ? "詢價中" : "輸入條件");
    });
    row.dataset.targetField = selected;
  }

  function syncConditionalFields(row) {
    const isNone = rowValue(row, "barrierType") === "NONE";
    const kiField = rowField(row, "kiBarrier");
    const kiCell = kiField.closest("td");
    const targetSelector = rowField(row, "targetField");
    const kiOption = targetSelector.querySelector('option[value="kiBarrier"]');

    kiOption.disabled = isNone;
    kiCell.classList.toggle("is-conditionally-hidden", isNone);
    if (isNone) {
      if (targetSelector.value === "kiBarrier") {
        targetSelector.value = "";
        row.dataset.targetField = "";
        delete kiField.dataset.valueBeforeTarget;
        kiField.classList.remove("is-target-field");
      }
      kiField.value = "";
      kiField.disabled = true;
      kiField.placeholder = "不適用";
    } else {
      kiField.disabled = false;
    }
  }

  function syncRowUi(row, preferredUnderlyingCount) {
    syncUnderlyingEditor(row, preferredUnderlyingCount);
    syncConditionalFields(row);
    syncTargetField(row);
  }

  function decorateRow(row) {
    const decoratedFields = [
      ...fields.filter(([name]) => !underlyingFieldNames.includes(name)),
      ["targetField", "求值欄位"],
    ];
    decoratedFields.forEach(([name, englishLabel]) => {
      const label = zhLabels[name] ? `${zhLabels[name]} ${englishLabel}` : englishLabel;
      const field = rowField(row, name);
      const cell = field.closest("td");
      const fieldLabel = document.createElement("label");
      const labelText = document.createElement("span");
      cell.classList.add("quote-field", `group-${fieldGroups[name] || "basic"}`);
      cell.dataset.field = name;
      fieldLabel.className = "field-label";
      labelText.className = "field-label-text";
      labelText.textContent = label;
      field.setAttribute("aria-label", label);
      fieldLabel.append(labelText, field);
      cell.replaceChildren(fieldLabel);
    });
    underlyingFieldNames.forEach((name, index) => {
      rowField(row, name).setAttribute("aria-label", `連結標的 ${index + 1}`);
    });
  }

  function productForIssuer(row, fcnCode, dacCode) {
    const product = rowValue(row, "product");
    if (product === "FCN") return fcnCode;
    if (product === "DAC") return dacCode;
    return "";
  }

  function numberOffset(value, offset = 0, suffix = "", fromOneHundred = false) {
    if (value === "") return "";
    const number = Number(value);
    if (!Number.isFinite(number)) return "";
    const result = fromOneHundred ? 100 - number : number + offset;
    return `${Number.isInteger(result) ? result : result.toFixed(2).replace(/0+$/, "").replace(/\.$/, "")}${suffix}`;
  }

  function citiBarrierType(value) {
    return ({ NONE: "NONE", EKI: "European", AKI: "Daily Close" })[value] || "";
  }

  function citiMemoryAutocall(value) {
    if (!value) return "";
    return /Memory$/i.test(value) ? "TRUE" : "FALSE";
  }

  function citiDailyKo(value) {
    if (!value) return "";
    return /^Daily/i.test(value) ? "TRUE" : "FALSE";
  }

  // Messages name a field the way the form shows it. The target selector has no entry in `fields`,
  // and the five codes are one "連結標的" editor on screen; `fields` keeps its labels unchanged
  // because they also name the email columns.
  const displayLabels = {
    targetField: "求值欄位",
    ...Object.fromEntries(underlyingFieldNames.map((name, index) => [name, `連結標的 ${index + 1}`])),
  };
  const fieldLabel = name => displayLabels[name] || fields.find(([key]) => key === name)?.[1] || name;
  let validationMessage = "";

  function clearFieldErrors(root = tableBody) {
    root.querySelectorAll(".field-error").forEach(el => {
      const field = el.parentElement.querySelector("input, select");
      if (field) {
        const remaining = (field.getAttribute("aria-describedby") || "").split(/\s+/).filter(id => id && id !== el.id);
        if (remaining.length) field.setAttribute("aria-describedby", remaining.join(" "));
        else field.removeAttribute("aria-describedby");
        field.removeAttribute("aria-invalid");
      }
      el.remove();
    });
    root.querySelectorAll(".invalid").forEach(el => el.classList.remove("invalid"));
    root.querySelectorAll(".validation-reveal").forEach(el => el.classList.remove("validation-reveal"));
    if (!cardsShowing()) return;
    if (root === tableBody) cardView.scheduleRefresh();
    else cardView.clearRowErrors(root);
  }

  function showFieldError(row, names, message, focus = true) {
    const uniqueNames = [...new Set(Array.isArray(names) ? names : [names])];
    const sequence = [...tableBody.rows].indexOf(row) + 1;
    const fullMessage = `第 ${sequence} 筆交易｜${uniqueNames.map(fieldLabel).join("、")}：${message}`;
    uniqueNames.forEach(name => {
      const field = rowField(row, name);
      if (!field) return;
      const cell = field.closest("td");
      cell.classList.add("validation-reveal");
      field.classList.add("invalid");
      field.setAttribute("aria-invalid", "true");
      let hint = cell.querySelector(".field-error");
      if (!hint) {
        hint = document.createElement("span");
        hint.className = "field-error";
        hint.id = `trade-error-${sequence}-${name}`;
        field.parentElement.append(hint);
        const describedBy = field.getAttribute("aria-describedby");
        field.setAttribute("aria-describedby", [describedBy, hint.id].filter(Boolean).join(" "));
      }
      hint.textContent = fullMessage;
    });
    if (cardsShowing()) cardView.refresh();
    if (focus) {
      // A modal makes the trade inputs inert. Close only the static issuer picker here;
      // the backend caller closes its progress dialog before displaying server errors.
      if (emailIssuerDialog.open) emailIssuerDialog.close();
      setActiveTrade(sequence - 1);
      if (cardsShowing()) {
        cardView.focusField(sequence - 1, uniqueNames[0]);
      } else {
        const field = rowField(row, uniqueNames[0]);
        field?.focus({ preventScroll: true });
        field?.closest("td").scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      }
    }
    return fullMessage;
  }

  function markInvalid(row, name, message) {
    validationMessage = showFieldError(row, name, message);
    throw new Error(validationMessage);
  }

  function validateRow(row) {
    clearFieldErrors(row);
    const get = name => rowValue(row, name);
    const number = name => Number(get(name));
    const required = ["product", "currency", "guaranteedPeriods", "koType", "tenor", "barrierType", "tradeDate"];
    for (const name of required) if (!get(name)) markInvalid(row, name, "此欄位為必填。");
    if (!["bbgCode1", "bbgCode2", "bbgCode3", "bbgCode4", "bbgCode5"].some(get)) {
      markInvalid(row, "bbgCode1", "BBG Code 1 至 BBG Code 5 至少需填寫一個。");
    }

    if (!/^\d{2}-(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-\d{2}$/.test(get("tradeDate"))) {
      markInvalid(row, "tradeDate", "Trade Date 格式須為 DD-MMM-YY，例如 15-Jul-26。");
    }
    // ADR 0090: issuers do not price a weekend strike date; the Worker refuses one too.
    const tradeDate = parseTradeDate(get("tradeDate"));
    if (!tradeDate) markInvalid(row, "tradeDate", "報價日期不存在。");
    if (isWeekend(tradeDate)) {
      markInvalid(row, "tradeDate", `報價日期 ${get("tradeDate")} 是${weekdayLabel(tradeDate)}，發行機構不以週末報價；請改為營業日，例如 ${defaultTradeDate(tradeDate)}。`);
    }
    if (!Number.isInteger(number("tenor")) || number("tenor") < 1 || number("tenor") > 24) {
      markInvalid(row, "tenor", "Tenor 必須為 1 至 24 的整數。");
    }
    if (!Number.isInteger(number("guaranteedPeriods")) || number("guaranteedPeriods") < 1 || number("guaranteedPeriods") > number("tenor")) {
      markInvalid(row, "guaranteedPeriods", "Guaranteed Periods 必須為 1 至 Tenor 的整數。");
    }
    if (get("strike") && (number("strike") < 50 || number("strike") > 100)) {
      markInvalid(row, "strike", "Strike 必須介於 50% 至 100%。");
    }
    const upfront = upfrontLimits();
    if (upfront.exempt) {
      if (get("upfront") && !(number("upfront") > 0 && number("upfront") <= UPFRONT_EXEMPT_MAX)) {
        markInvalid(row, "upfront", `Upfront / NotePrice 必須大於 0% 且不超過 ${UPFRONT_EXEMPT_MAX}%。`);
      }
    } else if (get("upfront") && !(number("upfront") >= UPFRONT_MIN && number("upfront") <= UPFRONT_MAX)) {
      markInvalid(row, "upfront", `Upfront / NotePrice 必須介於 ${UPFRONT_MIN}% 至 ${UPFRONT_MAX}%。`);
    }
    if (get("barrierType") === "NONE" && get("kiBarrier")) {
      markInvalid(row, "kiBarrier", "Barrier Type 為 NONE 時，KI Barrier 必須留白。");
    }
    const quoteFields = get("barrierType") === "NONE"
      ? ["strike", "koBarrier", "coupon", "upfront"]
      : ["strike", "koBarrier", "coupon", "upfront", "kiBarrier"];
    // The target is chosen explicitly (a UI-only selector); the email and API still derive it from
    // the one blank price term, so the checks below keep that contract exact.
    const targetField = get("targetField");
    if (!targetField) markInvalid(row, "targetField", "請先選擇本筆交易的求值欄位。");
    if (!quoteFields.includes(targetField)) {
      markInvalid(row, "targetField", "目前 Barrier Type 不適用所選的求值欄位。");
    }
    if (get(targetField)) markInvalid(row, targetField, "求值欄位必須保持空白。");
    const missingNonTargets = quoteFields.filter(name => name !== targetField && !get(name));
    if (missingNonTargets.length) {
      markInvalid(row, missingNonTargets, `還有 ${missingNonTargets.length} 欄價格條件未填；除求值欄位外皆須填寫。`);
    }
  }

  // 產圖僅驗證資料完整性與數值範圍；價格求值的留白規則只在寄送詢價時檢查。
  function validateRowForQuoteImage(row) {
    clearFieldErrors(row);
    const get = name => rowValue(row, name);
    const number = name => Number(get(name));
    const required = ["product", "currency", "guaranteedPeriods", "koType", "tenor", "barrierType", "tradeDate"];
    for (const name of required) if (!get(name)) markInvalid(row, name, "此欄位為必填。");
    if (!["bbgCode1", "bbgCode2", "bbgCode3", "bbgCode4", "bbgCode5"].some(get)) {
      markInvalid(row, "bbgCode1", "BBG Code 1 至 BBG Code 5 至少需填寫一個。");
    }
    if (!/^\d{2}-(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-\d{2}$/.test(get("tradeDate"))) {
      markInvalid(row, "tradeDate", "Trade Date 格式須為 DD-MMM-YY，例如 15-Jul-26。");
    }
    if (!Number.isInteger(number("tenor")) || number("tenor") < 1 || number("tenor") > 24) {
      markInvalid(row, "tenor", "Tenor 必須為 1 至 24 的整數。");
    }
    if (!Number.isInteger(number("guaranteedPeriods")) || number("guaranteedPeriods") < 1 || number("guaranteedPeriods") > number("tenor")) {
      markInvalid(row, "guaranteedPeriods", "Guaranteed Periods 必須為 1 至 Tenor 的整數。");
    }
    if (get("strike") && (number("strike") < 50 || number("strike") > 100)) {
      markInvalid(row, "strike", "Strike 必須介於 50% 至 100%。");
    }
  }

  function normaliseBbgCode(field) {
    const raw = field.value.trim().toUpperCase().replace(/\s+/g, " ");
    if (!raw) return;
    const ticker = raw.split(" ")[0];
    const corrected = bbgLookup.get(ticker);
    if (corrected) {
      field.value = corrected;
      setStatus(`${ticker} 已補正為 ${corrected}。`, true);
    } else {
      field.value = raw;
      setStatus("找不到此 ticker 的交易所資料；將保留您的輸入。", false);
    }
    // Announce the resolved underlying so the Cloudflare-mode client can look up its earnings date.
    // Deliberately an event rather than a call: this file is the shared entry form and also runs on
    // the static site, where there is no API to ask. Nothing here waits on or reads a reply, so the
    // quoting flow is identical whether or not anything is listening.
    document.dispatchEvent(new CustomEvent("fcn:underlying-resolved", {
      detail: { bbgCode: field.value }
    }));
  }

  function displayValue(value, fallback = "—") {
    return value === "" || value == null ? fallback : value;
  }

  function displayPercent(value) {
    if (value === "" || value == null) return "—";
    return `${value}%`;
  }

  function displayTicker(value) {
    return value ? value.replace(/\s+[A-Z]{2,3}$/i, "") : "";
  }

  function quoteDataFromRow(row) {
    const get = name => rowValue(row, name);
    const barrierType = get("barrierType");
    const kiBarrier = get("kiBarrier");
    const underlyings = ["bbgCode1", "bbgCode2", "bbgCode3", "bbgCode4", "bbgCode5"]
      .map(name => displayTicker(get(name)))
      .filter(Boolean);
    const guaranteedPeriods = get("guaranteedPeriods");

    return {
      product: get("product"),
      currency: get("currency"),
      tenor: get("tenor"),
      strike: get("strike"),
      koType: get("koType"),
      koBarrier: get("koBarrier"),
      coupon: get("coupon"),
      barrierType,
      kiBarrier,
      guaranteedPeriods,
      tradeDate: get("tradeDate"),
      underlyings,
      isDac: get("product") === "DAC",
    };
  }

  function quoteCardHtml(data, index, profile) {
    const underlyingHtml = data.underlyings.length
      ? data.underlyings.map(ticker => `<li>${escapeHtml(ticker)}</li>`).join("")
      : "<li>—</li>";
    const kiValue = data.barrierType === "NONE" || !data.kiBarrier ? "—" : displayPercent(data.kiBarrier);
    const kiType = data.barrierType === "NONE" ? "—" : data.barrierType;
    const dacNote = data.isDac && data.guaranteedPeriods
      ? `<p class="quote-dac-note">* DAC 第 ${Number(data.guaranteedPeriods) + 1} 個月起為浮動收益</p>`
      : "";
    const makerLabel = isStaticSite && staticIdentity
      ? `<span class="quote-card-maker">製圖行編：${escapeHtml(staticIdentity.employeeNumber)}</span>`
      : "";

    return `<article class="quote-card">
      <header class="quote-card-header">
        <div><span class="quote-card-number">#${index + 1}</span><strong>${escapeHtml(data.product)} 報價</strong><small>(${escapeHtml(data.currency)} 本金)</small></div>
        <span class="quote-card-issuer">${escapeHtml(profile.shortName)}</span>
      </header>
      <div class="quote-card-summary">
        <div><span>期間</span><strong>${displayValue(data.tenor)} 個月</strong></div>
        <div><span>年化收益率</span><strong class="quote-highlight">${displayPercent(data.coupon)}</strong></div>
      </div>
      <div class="quote-card-details">
        <div class="quote-detail underlyings"><span>連結標的</span><ul>${underlyingHtml}</ul></div>
        <div class="quote-detail"><span>執行價</span><strong>${displayPercent(data.strike)}</strong></div>
        <div class="quote-detail"><span>觸及生效價 KI</span><strong>${kiValue}</strong><em>${escapeHtml(kiType)}</em></div>
        <div class="quote-detail"><span>保證配息期間</span><strong>${displayValue(data.guaranteedPeriods)} 個月</strong>${dacNote}</div>
        <div class="quote-detail"><span>提前出場價 KO</span><strong>${displayPercent(data.koBarrier)}</strong><em>${escapeHtml(displayValue(data.koType))}</em></div>
      </div>
      <footer class="quote-card-footer"><span>發行機構：${escapeHtml(profile.name)}${profile.disclaimer ? `（${profile.disclaimer}）` : ""}</span><span>報價日期：${escapeHtml(displayValue(data.tradeDate, ""))}</span>${makerLabel}</footer>
    </article>`;
  }

  function renderQuoteSheet() {
    const profile = issuerProfiles[selectedIssuer];
    const quotes = [...tableBody.rows].map(quoteDataFromRow);
    quotePreviewPanel.hidden = false;
    quoteSheet.className = `quote-sheet theme-${profile.theme}`;
    quoteSheet.innerHTML = `<header class="quote-sheet-header">
      <div><p>STRUCTURED PRODUCT INDICATIVE QUOTATION</p><h2>${escapeHtml(profile.name)}</h2></div>
      <div class="quote-sheet-header-note"><strong>${quotes.length}</strong><span>筆詢價條件</span></div>
    </header>
    <div class="quote-card-grid">${quotes.map((quote, index) => quoteCardHtml(quote, index, profile)).join("")}</div>
    <footer class="quote-sheet-disclaimer">本報價僅供參考，最終條件以發行機構正式報價及相關文件為準。</footer>`;
  }

  function ensureQuoteRowsValid() {
    const rows = [...tableBody.rows];
    if (!rows.length) throw new Error("至少需有一筆詢價交易才可產圖。");
    rows.forEach(validateRowForQuoteImage);
  }

  function showIssuerDialog(mode) {
    issuerDialogMode = mode;
    issuerSelect.value = selectedIssuer;
    issuerWarning.hidden = issuerSelect.value !== "MS";
    document.querySelector("#confirmIssuer").textContent = mode === "preview" ? "更新預覽" : "產出 PNG";
    issuerDialog.showModal();
  }

  // Every await below can stall indefinitely — requestAnimationFrame never fires in a background
  // tab and html2canvas can hang on mobile WebKit. Without a timeout the unsettled promise never
  // reaches the caller's catch and the button stays on 「產圖中…」 forever.
  function withRenderTimeout(promise, milliseconds, message) {
    let timeoutId;
    return Promise.race([
      promise,
      new Promise((_, reject) => { timeoutId = setTimeout(() => reject(new Error(message)), milliseconds); }),
    ]).finally(() => clearTimeout(timeoutId));
  }

  async function downloadQuoteImage() {
    const generateButton = document.querySelector("#generateQuoteImage");
    renderQuoteSheet();
    generateButton.disabled = true;
    generateButton.classList.add("is-loading");
    generateButton.setAttribute("aria-busy", "true");
    const originalText = generateButton.textContent;
    generateButton.textContent = "產圖中…";
    try {
      const html2canvas = await loadHtml2Canvas();
      await withRenderTimeout(
        new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))),
        5_000,
        "產圖逾時（版面），請切回此分頁後再試一次。"
      );
      const canvas = await withRenderTimeout(html2canvas(quoteSheet, {
        backgroundColor: "#ffffff",
        scale: Math.max(2, Math.min(3, window.devicePixelRatio || 2)),
        useCORS: true,
        logging: false,
        scrollX: 0,
        scrollY: -window.scrollY,
        windowWidth: quoteSheet.scrollWidth,
        windowHeight: quoteSheet.scrollHeight,
      }), 20_000, "產圖逾時（繪製），請減少筆數或重新整理後再試。");
      const link = document.createElement("a");
      const datePart = new Date().toISOString().slice(0, 10).replaceAll("-", "");
      link.download = `FCN-DAC-${issuerProfiles[selectedIssuer].shortName}-Quote-${datePart}.png`;
      link.href = canvas.toDataURL("image/png");
      document.body.append(link);
      link.click();
      link.remove();
      setStatus("已產出並下載高解析度報價圖。", true);
    } finally {
      generateButton.disabled = false;
      generateButton.classList.remove("is-loading");
      generateButton.removeAttribute("aria-busy");
      generateButton.textContent = originalText;
    }
  }

  // The exchange table is a 74 KB CSV that only the BBG Code fields need, so it is fetched the
  // first time one of those fields is used instead of on every page load. Fetching it lazily also
  // removes the old race where a fast typist could blur a field before the startup load finished.
  function ensureBbgLookup() {
    if (!bbgLookupPromise) bbgLookupPromise = loadBbgLookup();
    return bbgLookupPromise;
  }

  async function normaliseBbgCodeWhenReady(field) {
    const entered = field.value;
    await ensureBbgLookup();
    // The user may have kept typing while the table was loading; never overwrite a newer value.
    if (field.value !== entered) return;
    normaliseBbgCode(field);
    flushRowChanges();
  }

  async function loadBbgLookup() {
    try {
      const response = await fetch("./交易所查詢0715.csv?v=20261125");
      if (!response.ok) throw new Error("CSV 載入失敗");
      const lines = (await response.text()).replace(/^\uFEFF/, "").trim().split(/\r?\n/);
      lines.slice(1).forEach(line => {
        const [bbgCode, ticker] = line.split(",").map(value => value.trim());
        if (bbgCode && ticker && !bbgLookup.has(ticker.toUpperCase())) bbgLookup.set(ticker.toUpperCase(), bbgCode);
      });
      setStatus(`已載入 ${bbgLookup.size.toLocaleString()} 筆 BBG Code 對照資料。`, true);
    } catch {
      setStatus("無法載入交易所查詢0715.csv；仍可手動輸入完整 BBG Code。", false);
    }
  }

  function buildEmailBody(columns, dataRows) {
    const header = columns.map(column => column.label).join("\t");
    const values = dataRows.map(values => values.join("\t"));
    return [header, ...values].join("\r\n");
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, character => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[character]));
  }

  function buildEmailHtml(columns, dataRows) {
    const headerCells = columns.map(column =>
      `<th style="border:1px solid #ffffff;background:#184e77;color:#ffffff;padding:8px 6px;font:700 11px Arial,Calibri,sans-serif;text-align:center;vertical-align:middle;white-space:nowrap;">${escapeHtml(column.label)}</th>`
    ).join("");
    const tableRows = dataRows.map((values, rowIndex) => {
      const cells = values.map((value, columnIndex) => {
        // 郵件用戶端可能裁掉每列最後一個完全空白的儲存格；以不可見空白保留欄位結構。
        const cellValue = columnIndex === values.length - 1 && value === "" ? "&nbsp;" : escapeHtml(value);
        return `<td style="border:1px solid #b7c9d3;padding:8px 6px;font:11px Arial,Calibri,sans-serif;text-align:center;vertical-align:middle;white-space:nowrap;">${cellValue}</td>`;
      }).join("");
      return `<tr style="background:${rowIndex % 2 ? "#f6fafc" : "#ffffff"};">${cells}</tr>`;
    }).join("");

    return `<!doctype html>
<html><body style="margin:0;font-family:Arial,Calibri,sans-serif;color:#000000;">
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;border:1px solid #b7c9d3;font-family:Arial,Calibri,sans-serif;">
    <thead><tr>${headerCells}</tr></thead>
    <tbody>${tableRows}</tbody>
  </table>
</body></html>`;
  }

  function buildInstitutionEmail(key, rows) {
    const records = rows.map(row => Object.fromEntries(
      fields.map(([name]) => [name, rowValue(row, name)])
    ));
    const email = buildSharedInstitutionEmail(key, records);
    if (!isStaticSite) return email;
    if (!staticIdentity) throw new Error("請先輸入分行名稱與五碼行編。");
    return {
      ...email,
      subject: buildStaticRequesterSubject(email.subject, staticIdentity.branchLabel, staticIdentity.employeeNumber),
    };
  }

  async function copyEmailTable(html, plainText) {
    if (navigator.clipboard?.write && window.ClipboardItem) {
      const item = new ClipboardItem({
        "text/html": new Blob([html], { type: "text/html" }),
        "text/plain": new Blob([plainText], { type: "text/plain" }),
      });
      await navigator.clipboard.write([item]);
      return "html";
    }
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(plainText);
      return "text";
    }
    return "none";
  }

  function validatedMailRows() {
    clearFieldErrors();
    const rows = [...tableBody.rows];
    if (rows.length < 1 || rows.length > MAX_ROWS) throw new Error("詢價交易筆數必須介於 1 至 20 筆。");
    rows.forEach(validateRow);
    return rows;
  }

  // One mapping from the API's term names to this form's field names, shared by the field-error
  // handler and the re-quote loader so the two can never disagree about where a term belongs.
  const formFieldByTermName = {
    product: "product", currency: "currency", tradeDate: "tradeDate", tenorMonths: "tenor",
    guaranteedPeriodsMonths: "guaranteedPeriods", strikePct: "strike", koType: "koType",
    koBarrierPct: "koBarrier", couponPaPct: "coupon", upfrontOrNotePricePct: "upfront",
    barrierType: "barrierType", kiBarrierPct: "kiBarrier", observationFrequencyMonths: "observationFrequency",
    effectiveDateOffsetCalendarDays: "effectiveDateOffset", otc: "otc",
  };

  // ADR 0076: backend-client.js marks the page when the signed-in account is exempt from the Upfront
  // band (and unmarks it on sign-out); rows already on screen take the new limits here.
  document.addEventListener("fcn:upfront-band", () => {
    const { min, max } = upfrontLimits();
    [...tableBody.rows].forEach(row => {
      const field = rowField(row, "upfront");
      if (field) { field.min = String(min); field.max = String(max); }
    });
  });

  // Synchronous bridge: the static and authenticated send flows use the same field UI.
  // No backend module is loaded by the static website.
  document.addEventListener("fcn:validate-trades", event => {
    try {
      const rows = validatedMailRows();
      // ADR 0090: a reminder for the issuer picker when the trades are not dated today.
      event.detail.dateNotice = tradeDateNotice(rows.map(row => rowValue(row, "tradeDate")));
    } catch (error) { event.detail.error = error.message; setStatus(error.message); }
  });

  // Re-quote: the authenticated flow hands over a finished RFQ's trades and this rebuilds the form
  // from them. Trade Date is deliberately not carried over -- the new request is priced today, the
  // same reason restoreDraft leaves it out. The term the issuers were asked to price arrives null
  // and so lands as an empty field, which is exactly the blank the next request needs.
  document.addEventListener("fcn:load-trades", event => {
    const detail = event.detail || {};
    const trades = Array.isArray(detail.trades) ? detail.trades.slice(0, MAX_ROWS) : [];
    if (!trades.length) { detail.error = "這筆詢價沒有可重用的交易條件。"; return; }
    const rows = trades.map(trade => {
      const values = { product: trade.product ?? "", currency: trade.currency ?? "" };
      const underlyings = Array.isArray(trade.underlyings) ? trade.underlyings : [];
      [0, 1, 2, 3, 4].forEach(index => { values[`bbgCode${index + 1}`] = underlyings[index] ?? ""; });
      Object.entries(trade.terms || {}).forEach(([term, value]) => {
        const name = formFieldByTermName[term];
        if (!name || name === "tradeDate") return;
        values[name] = value === null || value === undefined ? "" : String(value);
      });
      return values;
    });
    const before = snapshotRows();
    restoreRows(rows);
    // A <select> silently keeps its current option when handed a value it does not offer, so a term
    // that is no longer selectable would look accepted and be sent as something else. Report those
    // rather than letting them reach an issuer.
    const rejected = [];
    [...tableBody.rows].forEach((row, index) => {
      Object.entries(rows[index] || {}).forEach(([name, value]) => {
        const field = rowField(row, name);
        if (field && value !== "" && field.value !== value) rejected.push(`第 ${index + 1} 筆的 ${name}（${value}）`);
      });
    });
    saveDraft();
    detail.loaded = tableBody.rows.length;
    detail.rejected = rejected;
    detail.skipped = Array.isArray(detail.trades) ? detail.trades.length - trades.length : 0;
    offerUndo(`已載入 ${tableBody.rows.length} 筆原詢價條件。`, () => {
      restoreRows(before);
      saveDraft();
      setStatus("已復原載入前的輸入內容。", true);
    });
  });

  document.addEventListener("fcn:trade-field-errors", event => {
    clearFieldErrors();
    const mapping = formFieldByTermName;
    const messages = [];
    for (const [path, reason] of Object.entries(event.detail.fieldErrors || {})) {
      if (typeof reason !== "string") continue;
      const match = /^trades\.(\d+)(?:\.([A-Za-z]+)(?:\.(\d+))?)?$/.exec(path);
      const row = match && tableBody.rows[Number(match[1])];
      if (!row) { messages.push(reason.trim()); continue; }
      let names = mapping[match[2]] ? [mapping[match[2]]] : [];
      if (match[2] === "underlyings") {
        // The API receives a compact array: a gap in BBG Code 2 must not shift the error to it.
        const filled = [1, 2, 3, 4, 5].map(n => `bbgCode${n}`).filter(name => rowValue(row, name));
        names = match[3] !== undefined ? [filled[Number(match[3])] || "bbgCode1"] : filled.length ? filled : ["bbgCode1"];
      }
      if (!names.length) {
        names = rowValue(row, "barrierType") === "NONE"
          ? ["strike", "koBarrier", "coupon", "upfront"] : ["strike", "koBarrier", "coupon", "upfront", "kiBarrier"];
      }
      messages.push(showFieldError(row, names, reason.trim(), messages.length === 0));
    }
    if (messages.length) {
      validationMessage = messages.join("\n");
      event.detail.message = validationMessage;
      setStatus(validationMessage);
    }
  });

  function currentEmailPayload() {
    return emailQueue[emailQueueIndex] ?? null;
  }

  function updateClipboardStatus(format) {
    emailClipboardStatus.textContent = format === "html"
      ? "HTML 詢價表格已複製。開啟郵件後，請在本文按「貼上」。"
      : format === "text"
        ? "此瀏覽器只允許複製文字格式；開啟郵件後，請在本文按「貼上」。"
        : "瀏覽器未允許剪貼簿存取；使用預設郵件程式時會改把文字內容帶入本文。";
    emailClipboardStatus.dataset.state = format;
  }

  async function copyCurrentEmailTable() {
    const payload = currentEmailPayload();
    if (!payload) return;
    emailClipboardFormat = await copyEmailTable(payload.html, payload.plainText).catch(() => "none");
    updateClipboardStatus(emailClipboardFormat);
  }

  function storedZimbraUrl() {
    try { return localStorage.getItem(ZIMBRA_URL_STORAGE_KEY) ?? ""; }
    catch { return ""; }
  }

  function saveZimbraUrl(url) {
    try { localStorage.setItem(ZIMBRA_URL_STORAGE_KEY, url); }
    catch { /* Private browsing may disable storage; opening Zimbra should still work. */ }
  }

  async function prepareQueuedEmail() {
    const payload = currentEmailPayload();
    if (!payload) return;
    emailQueueProgress.textContent = `第 ${emailQueueIndex + 1} / ${emailQueue.length} 封：${payload.label}`;
    emailQueueDetail.textContent = `收件人：${MAIL_TO}｜主旨：${payload.subject}`;
    const nextButton = document.querySelector("#nextEmailQueue");
    nextButton.textContent = emailQueueIndex === emailQueue.length - 1 ? "這封已完成，結束流程" : "這封已完成，準備下一封";
    if (!emailQueueDialog.open) emailQueueDialog.showModal();
    await copyCurrentEmailTable();
  }

  function openPreparedEmail(mode) {
    const payload = currentEmailPayload();
    if (!payload) return;
    try {
      if (mode === "zimbra") {
        const zimbraUrl = zimbraUrlInput.value.trim();
        const composeUrl = buildZimbraComposeUrl(zimbraUrl, {
          to: MAIL_TO,
          subject: payload.subject,
        });
        saveZimbraUrl(zimbraUrl);
        const opened = window.open(composeUrl, "_blank");
        if (opened) opened.opener = null;
        if (!opened) throw new Error("Edge 已阻擋新分頁，請允許此網站開啟彈出式視窗後再試一次。");
        setStatus(`已開啟 ${payload.label} 的 Zimbra 郵件頁；請貼上已複製的詢價表格並寄出。`, true);
        return;
      }
      const mailBody = emailClipboardFormat === "html" ? "" : payload.plainText;
      window.location.href = buildMailtoUrl({
        to: MAIL_TO,
        subject: payload.subject,
        body: mailBody,
      });
      setStatus(`已交由裝置的預設郵件程式開啟 ${payload.label} 郵件；請貼上表格並寄出。`, true);
    } catch (error) {
      setStatus(error.message);
      emailClipboardStatus.textContent = error.message;
      emailClipboardStatus.dataset.state = "error";
    }
  }

  function showMailIssuerDialog() {
    setStatus();
    if (!requireStaticIdentity()) return;
    try {
      const rows = validatedMailRows();
      const dateNote = document.querySelector("#emailIssuerDateNote");
      const notice = tradeDateNotice(rows.map(row => rowValue(row, "tradeDate")));
      if (dateNote) { dateNote.textContent = notice ?? ""; dateNote.hidden = !notice; }
      emailIssuerDialog.showModal();
    } catch (error) { setStatus(error.message); }
  }

  function setToolbarMoreExpanded(expanded) {
    toolbarMoreToggle.setAttribute("aria-expanded", String(expanded));
    toolbarMore.classList.toggle("is-open", expanded);
  }

  toolbarMoreToggle.addEventListener("click", () => {
    setToolbarMoreExpanded(toolbarMoreToggle.getAttribute("aria-expanded") !== "true");
  });
  toolbarMore.addEventListener("click", event => {
    if (event.target.closest("button,a") && window.matchMedia("(max-width: 760px)").matches) {
      setToolbarMoreExpanded(false);
    }
  });

  // backend-client.js intercepts this button in Cloudflare mode. Validate in capture phase first so
  // both the static and backend paths enforce the same explicit target-field contract.
  document.addEventListener("click", event => {
    if (!event.target.closest("#sendQuotes")) return;
    try {
      [...tableBody.rows].forEach(validateRow);
    } catch (error) {
      event.preventDefault();
      event.stopImmediatePropagation();
      setStatus(error.message);
    }
  }, true);

  document.querySelector("#addRow").addEventListener("click", () => {
    if (tableBody.rows.length >= MAX_ROWS) return setStatus("最多只能新增 20 筆詢價交易。");
    createRow(true);
    setActiveTrade(tableBody.rows.length - 1);
    saveDraft(); setStatus("已複製第 1 筆交易作為新交易預設值。", true);
    revealTrade(tableBody.rows.length - 1);
  });
  document.querySelector("#removeRow").addEventListener("click", () => {
    if (tableBody.rows.length <= 1) return setStatus("至少需保留 1 筆詢價交易。");
    const before = snapshotRows();
    tableBody.lastElementChild.remove(); renumberRows(); saveDraft(); setStatus();
    offerUndo(`已刪除第 ${before.length} 筆交易。`, () => {
      restoreRows(before);
      setStatus(`已復原第 ${before.length} 筆交易。`, true);
    });
  });
  document.querySelector("#clearSavedDraft").addEventListener("click", () => {
    const before = snapshotRows();
    clearSavedDraft();
    offerUndo(`已清除 ${before.length} 筆交易與本機暫存。`, () => {
      restoreRows(before);
      setStatus("已復原清除前的交易資料。", true);
    });
  });
  document.querySelector("#confirmAllQuotes").addEventListener("click", showMailIssuerDialog);
  document.querySelector("#sendQuotes").addEventListener("click", showMailIssuerDialog);
  document.querySelector("#cancelEmailIssuer").addEventListener("click", () => emailIssuerDialog.close());
  document.querySelector("#emailIssuerForm").addEventListener("submit", async event => {
    event.preventDefault();
    try {
      const rows = validatedMailRows();
      const selection = emailIssuerSelect.value;
      emailIssuerDialog.close();
      const availableBatches = SHARED_MAIL_INSTITUTION_ORDER;
      emailQueue = selection === "ALL"
        ? availableBatches.map(key => buildInstitutionEmail(key, rows))
        : [buildInstitutionEmail(selection, rows)];
      emailQueueIndex = 0;
      saveMailQueue();
      zimbraUrlInput.value = storedZimbraUrl();
      await prepareQueuedEmail();
    } catch (error) { setStatus(error.message); }
  });
  document.querySelector("#openDefaultEmail").addEventListener("click", () => openPreparedEmail("default"));
  document.querySelector("#openZimbraEmail").addEventListener("click", () => openPreparedEmail("zimbra"));
  document.querySelector("#copyEmailAgain").addEventListener("click", async () => {
    try {
      await copyCurrentEmailTable();
      setStatus("已重新複製目前郵件的詢價表格。", true);
    } catch (error) { setStatus(error.message); }
  });
  document.querySelector("#cancelEmailQueue").addEventListener("click", () => {
    emailQueue = [];
    emailQueueIndex = -1;
    saveMailQueue();
    emailQueueDialog.close();
    setStatus("已結束全部詢價郵件流程。", true);
  });
  document.querySelector("#nextEmailQueue").addEventListener("click", async () => {
    if (emailQueueIndex >= emailQueue.length - 1) {
      emailQueue = [];
      emailQueueIndex = -1;
      saveMailQueue();
      emailQueueDialog.close();
      setStatus("八封詢價郵件已依序準備完成。", true);
      return;
    }
    emailQueueIndex += 1;
    saveMailQueue();
    try { await prepareQueuedEmail(); } catch (error) { setStatus(error.message); }
  });
  document.querySelector("#generateQuoteImage").addEventListener("click", () => {
    try {
      if (!requireStaticIdentity()) return;
      ensureQuoteRowsValid();
      showIssuerDialog("download");
    } catch (error) { setStatus(error.message); }
  });
  document.querySelector("#changePreviewIssuer").addEventListener("click", () => showIssuerDialog("preview"));
  issuerSelect.addEventListener("change", () => { issuerWarning.hidden = issuerSelect.value !== "MS"; });
  document.querySelector("#cancelIssuer").addEventListener("click", () => issuerDialog.close());
  document.querySelector("#issuerForm").addEventListener("submit", async event => {
    event.preventDefault();
    const mode = issuerDialogMode;
    selectedIssuer = issuerSelect.value;
    issuerDialog.close();
    if (mode === "preview") {
      renderQuoteSheet();
      setStatus("已更新報價單預覽的發行機構。", true);
      return;
    }
    try { await downloadQuoteImage(); } catch (error) { setStatus(error.message); }
  });
  tableBody.addEventListener("focusin", event => {
    const row = event.target.closest("tr");
    if (row) setActiveTrade([...tableBody.rows].indexOf(row));
    if (/^bbgCode[1-5]$/.test(event.target.name)) void ensureBbgLookup();
    // The target term is locked blank so a request cannot go out with it filled. The static flow
    // later fills that same term with the issuer's price to render a quote image, so say how.
    if (event.target.classList?.contains("is-target-field")) {
      setStatus("這一欄是求值欄位，已鎖定為空白。若要填入報價來產圖，請先把「求值欄位」改回「請選擇」。");
    }
  });
  tableBody.addEventListener("blur", event => {
    if (/^bbgCode[1-5]$/.test(event.target.name)) void normaliseBbgCodeWhenReady(event.target);
    flushRowChanges();
  }, true);
  tableBody.addEventListener("click", event => {
    const copyButton = event.target.closest("[data-copy-row]");
    if (copyButton) {
      const source = copyButton.closest("tr");
      if (tableBody.rows.length >= MAX_ROWS) return setStatus(`最多只能新增 ${MAX_ROWS} 筆詢價交易。`);
      const sourceNumber = [...tableBody.rows].indexOf(source) + 1;
      createRow(source);
      setActiveTrade(tableBody.rows.length - 1);
      saveDraft();
      setStatus(`已複製第 ${sourceNumber} 筆交易，新增為第 ${tableBody.rows.length} 筆。`, true);
      revealTrade(tableBody.rows.length - 1);
      return;
    }
    const deleteButton = event.target.closest("[data-delete-row]");
    if (deleteButton) {
      if (tableBody.rows.length <= 1) return setStatus("至少需保留 1 筆詢價交易。");
      const index = [...tableBody.rows].indexOf(deleteButton.closest("tr"));
      if (index < 0) return;
      const before = snapshotRows();
      tableBody.rows[index].remove();
      renumberRows();
      setActiveTrade(Math.min(index, tableBody.rows.length - 1), false);
      saveDraft();
      setStatus();
      offerUndo(`已刪除第 ${index + 1} 筆交易。`, () => {
        restoreRows(before);
        setStatus(`已復原第 ${index + 1} 筆交易。`, true);
      });
      return;
    }
    const addButton = event.target.closest("[data-add-underlying]");
    const removeButton = event.target.closest("[data-remove-underlying]");
    const row = event.target.closest("tr");
    if (!row || (!addButton && !removeButton)) return;

    if (addButton) {
      const nextCount = Math.min(5, Number(row.dataset.underlyingCount || 1) + 1);
      syncUnderlyingEditor(row, nextCount);
      rowField(row, underlyingFieldNames[nextCount - 1]).focus();
      scheduleRowChanges();
      return;
    }

    const removeIndex = Number(removeButton.dataset.removeUnderlying);
    const count = Number(row.dataset.underlyingCount || 1);
    if (count <= 1 || !Number.isInteger(removeIndex)) return;
    for (let index = removeIndex; index < underlyingFieldNames.length - 1; index += 1) {
      rowField(row, underlyingFieldNames[index]).value = rowField(row, underlyingFieldNames[index + 1]).value;
    }
    rowField(row, underlyingFieldNames.at(-1)).value = "";
    syncUnderlyingEditor(row, count - 1);
    scheduleRowChanges();
  });
  tableBody.addEventListener("change", event => {
    const row = event.target.closest("tr");
    if (!row) return;
    if (event.target.name === "barrierType") {
      syncConditionalFields(row);
      syncTargetField(row);
    } else if (event.target.name === "targetField") {
      syncTargetField(row);
    }
  });
  // Persisting the draft reads every field of every row, and the preview rebuilds the whole sheet.
  // Doing that on each keystroke makes typing visibly laggy once the table has many rows and the
  // preview panel is open, so coalesce the work; leaving a field still flushes it immediately.
  ["input", "change"].forEach(eventName => tableBody.addEventListener(eventName, scheduleRowChanges));
  ["input", "change"].forEach(eventName => tableBody.addEventListener(eventName, event => {
    const row = event.target.closest("tr");
    if (!row) return;
    clearFieldErrors(row);
    if (validationMessage && status.textContent === validationMessage) setStatus("條件已修改，請再次點擊發送詢價條件進行檢核。");
  }));
  tradeShortcuts?.addEventListener("click", event => {
    const button = event.target.closest(".trade-shortcut");
    if (!button) return;
    const targetIndex = Number(button.dataset.tradeIndex);
    const target = tradeElement(targetIndex);
    if (!target) return;
    setActiveTrade(targetIndex);
    target.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  window.addEventListener("scroll", scheduleTradeViewportSync, { passive: true });
  window.addEventListener("resize", scheduleTradeViewportSync, { passive: true });

  setupHotlist();

  const dialog = document.querySelector("#helpDialog");
  document.querySelector("#showHelp").addEventListener("click", () => dialog.showModal());
  document.querySelector("#closeHelp").addEventListener("click", () => dialog.close());

  // Market hot lists are opt-in: no third-party frame is created until the user consents, so a
  // plain visit to the quote page never discloses an IP to TradingView.
  function setupHotlist() {
    const panel = document.querySelector("#hotlistPanel");
    if (!panel) return;
    const consent = panel.querySelector("#hotlistConsent");
    const marketSelect = panel.querySelector("#hotlistMarket");
    const loadButton = panel.querySelector("#hotlistLoad");
    const unloadButton = panel.querySelector("#hotlistUnload");
    const status = panel.querySelector("#hotlistStatus");
    const host = panel.querySelector("#hotlistWidget");
    const screensNav = panel.querySelector("#hotlistScreens");
    const exchanges = panel.querySelector("#hotlistExchanges");

    let stored = null;
    try {
      stored = localStorage.getItem(HOTLIST_CONSENT_KEY);
    } catch {
      // private mode or blocked storage: treat as no stored consent
    }
    consent.checked = stored === "1";

    // Rebuilds the ranking links and exchange caption for the selected market. These are plain
    // links to TradingView's own pages, so they need no consent and work for both markets.
    function syncMarket() {
      const descriptor = hotlistDescriptor(marketSelect.value);
      if (!descriptor) return;
      exchanges.textContent = descriptor.exchanges;
      screensNav.replaceChildren(...descriptor.screens.map(screen => {
        const link = document.createElement("a");
        link.href = screen.url;
        link.target = "_blank";
        link.rel = "noopener noreferrer nofollow";
        link.textContent = screen.label;
        return link;
      }));
      loadButton.hidden = !descriptor.embeddable || !unloadButton.hidden;
    }

    function unload() {
      host.replaceChildren();
      unloadButton.hidden = true;
      loadButton.hidden = false;
      status.textContent = "";
    }

    function load() {
      if (!consent.checked) {
        status.textContent = "請先勾選同意，才會載入外部熱門榜。";
        return;
      }
      const descriptor = hotlistDescriptor(marketSelect.value);
      if (!descriptor) {
        status.textContent = "不支援的市場。";
        return;
      }
      // TradingView's free widgets cover US exchanges only; their Japan-looking values silently
      // return US rows. Say so plainly rather than show US stocks under a Japan label.
      if (!descriptor.embeddable) {
        unload();
        status.textContent = `${descriptor.label}沒有可內嵌的即時熱門榜（TradingView 免費 widget 僅提供美股），請改用上方排行連結開啟 TradingView 網站。`;
        return;
      }
      let url;
      try {
        url = hotlistWidgetUrl(marketSelect.value);
      } catch (error) {
        status.textContent = error.message;
        return;
      }
      const frame = document.createElement("iframe");
      frame.title = `${descriptor.label} 熱門榜`;
      frame.loading = "lazy";
      frame.referrerPolicy = "no-referrer";
      // Matches the already-deployed Phase 2 chart widget, which is confirmed working in production.
      frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox");
      frame.src = url;
      host.replaceChildren(frame);
      loadButton.hidden = true;
      unloadButton.hidden = false;
      status.textContent = `${descriptor.label}｜資料由 TradingView 提供，可能為延遲或收盤資料。`;
    }

    consent.addEventListener("change", () => {
      try {
        if (consent.checked) localStorage.setItem(HOTLIST_CONSENT_KEY, "1");
        else localStorage.removeItem(HOTLIST_CONSENT_KEY);
      } catch {
        // storage failures must not block the panel
      }
      if (!consent.checked) unload();
    });
    marketSelect.addEventListener("change", () => {
      syncMarket();
      if (!unloadButton.hidden) load();
    });
    loadButton.addEventListener("click", load);
    unloadButton.addEventListener("click", () => { unload(); syncMarket(); });
    syncMarket();
  }

  // 整欄套用: a picker in each editable header sets that column of every trade at once. Fixed columns
  // have none. A price term that is a row's 求值欄位 stays blank in that row, and KI Barrier is
  // skipped where Barrier Type is NONE. 連結標的 offers each trade's set of underlyings, read when
  // the picker opens, plus 自訂… for tickers completed from the exchange table. One undo restores
  // the whole table.
  const CUSTOM_FILL = "__custom__";
  const COLUMN_FILL_PRESETS = {
    tradeDate: () => [[defaultTradeDate(), `下一個營業日 ${defaultTradeDate()}`]],
    tenor: () => [3, 6, 9, 12, 18, 24].map(value => [String(value), `${value} 個月`]),
    strike: () => [60, 65, 70, 75, 80, 85, 90, 95, 100].map(value => [String(value), `${value}%`]),
    koBarrier: () => [100, 102, 103, 105].map(value => [String(value), `${value}%`]),
    coupon: () => [],
    upfront: () => [97, 97.5, 98, 98.5, 99].map(value => [String(value), `${value}%`]),
    guaranteedPeriods: () => [1, 2, 3, 6].map(value => [String(value), `${value} 期`]),
    kiBarrier: () => [50, 55, 60, 65, 70].map(value => [String(value), `${value}%`]),
  };

  const rowUnderlyings = row => underlyingFieldNames.map(name => rowValue(row, name).trim()).filter(Boolean);

  function underlyingFillOptions() {
    const seen = new Set();
    const choices = [];
    [...tableBody.rows].forEach((row, index) => {
      const codes = rowUnderlyings(row);
      const key = codes.join(",");
      if (!codes.length || seen.has(key)) return;
      seen.add(key);
      choices.push([key, `同第 ${index + 1} 筆：${codes.join("、")}`]);
    });
    return [...choices, [CUSTOM_FILL, "自訂…"]];
  }

  function columnFillOptions(name) {
    if (name === "underlyings") return underlyingFillOptions();
    if (COLUMN_FILL_PRESETS[name]) return [...COLUMN_FILL_PRESETS[name](), [CUSTOM_FILL, "自訂…"]];
    return [...rowField(tableBody.rows[0], name).options]
      .filter(option => option.value)
      .map(option => [option.value, option.textContent]);
  }

  // 連結標的 for every trade: the codes of one trade, or tickers typed after 自訂…, each completed
  // from the exchange table the way a typed underlying is.
  async function fillUnderlyings(chosen, title) {
    let codes = chosen === CUSTOM_FILL ? null : chosen.split(",").filter(Boolean);
    if (!codes) {
      const entered = window.prompt("輸入要套用到每一筆交易的連結標的，以逗號分隔，例如 NVDA, TSLA（交易所代號會自動補上）：", "");
      if (entered === null || !entered.trim()) return;
      await ensureBbgLookup();
      codes = [];
      for (const raw of entered.split(/[,，、;；]+/)) {
        const code = raw.trim().toUpperCase().replace(/\s+/g, " ");
        if (!code) continue;
        const completed = bbgLookup.get(code.split(" ")[0]) || code;
        if (!codes.includes(completed)) codes.push(completed);
      }
      if (codes.length > underlyingFieldNames.length) {
        return setStatus(`連結標的最多 ${underlyingFieldNames.length} 個，這次輸入了 ${codes.length} 個。`);
      }
      if (!codes.length) return;
    }
    const before = snapshotRows();
    let changed = 0;
    [...tableBody.rows].forEach(row => {
      if (rowUnderlyings(row).join(",") === codes.join(",")) return;
      underlyingFieldNames.forEach((name, index) => { rowField(row, name).value = codes[index] ?? ""; });
      syncUnderlyingEditor(row, codes.length);
      changed += 1;
    });
    clearFieldErrors();
    flushRowChanges();
    setStatus(`已將「${title}」${codes.join("、")} 套用到 ${changed} 筆交易。`, true);
    if (!changed) return;
    document.dispatchEvent(new CustomEvent("fcn:underlying-resolved", { detail: { bbgCode: codes[0] } }));
    offerUndo(`已整欄套用「${title}」。`, () => {
      restoreRows(before);
      setStatus("已復原整欄套用前的交易資料。", true);
    });
  }

  function fillColumn(name, chosen, title) {
    if (name === "underlyings") { void fillUnderlyings(chosen, title); return; }
    let value = chosen;
    if (chosen === CUSTOM_FILL) {
      const entered = window.prompt(`輸入要套用到每一筆交易的「${title}」：`, "");
      value = entered === null ? "" : entered.trim();
      if (!value) return;
    }
    const before = snapshotRows();
    let changed = 0;
    const skipped = [];
    [...tableBody.rows].forEach((row, index) => {
      const field = rowField(row, name);
      if (name === "targetField") {
        const option = [...field.options].find(item => item.value === value);
        if (!option || option.disabled) { skipped.push(index + 1); return; }
      } else if (rowValue(row, "targetField") === name || field.disabled) {
        skipped.push(index + 1);
        return;
      }
      if (field.value === value) return;
      field.value = value;
      if (name === "barrierType") syncConditionalFields(row);
      if (name === "barrierType" || name === "targetField") syncTargetField(row);
      changed += 1;
    });
    clearFieldErrors();
    flushRowChanges();
    const note = skipped.length ? `；第 ${skipped.join("、")} 筆是求值欄位或不適用，已略過` : "";
    setStatus(`已將「${title}」套用到 ${changed} 筆交易${note}。`, true);
    if (changed) {
      offerUndo(`已整欄套用「${title}」。`, () => {
        restoreRows(before);
        setStatus("已復原整欄套用前的交易資料。", true);
      });
    }
  }

  function setupColumnFill() {
    document.querySelectorAll("#quoteTable thead th[data-column]").forEach(header => {
      const name = header.dataset.column;
      const title = header.querySelector(".th-zh")?.textContent || header.textContent.replace("*", "").trim();
      const picker = document.createElement("select");
      picker.className = "column-fill";
      picker.setAttribute("aria-label", `整欄套用：${title}`);
      picker.title = "選一個值，套用到這一欄的每一筆交易";
      const fillPickerOptions = () => {
        picker.innerHTML = `<option value="">整欄套用</option>${columnFillOptions(name)
          .map(([value, label]) => `<option value="${escapeHtml(value)}">${escapeHtml(label)}</option>`).join("")}`;
      };
      fillPickerOptions();
      // The underlyings change as trades are typed, so their choices are read when the picker opens.
      if (name === "underlyings") ["focus", "mousedown"].forEach(type => picker.addEventListener(type, fillPickerOptions));
      picker.addEventListener("change", () => {
        const chosen = picker.value;
        picker.value = "";
        if (chosen) fillColumn(name, chosen, title);
      });
      header.append(picker);
    });
  }

  function renderBackupSites() {
    const nav = document.querySelector("#backupSites");
    if (!nav) return;
    const [url, label] = isStaticSite ? [DYNAMIC_SITE_URL, "動態版（主站）"] : [STATIC_SITE_URL, "靜態版"];
    const lead = document.createElement("span");
    lead.textContent = "備援網址：";
    const link = document.createElement("a");
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener";
    link.textContent = label;
    nav.replaceChildren(lead, link);
    nav.hidden = false;
  }

  if (!restoreDraft()) createRow();
  setupColumnFill();
  document.querySelectorAll("[data-view-mode]").forEach(button => {
    button.addEventListener("click", () => {
      const view = button.dataset.viewMode === "cards" ? "cards" : "table";
      if (button.getAttribute("aria-pressed") === "true" && (view === "table" || cardsShowing())) return;
      void setEntryView(view, true).then(() => {
        if (document.documentElement.dataset.entryView !== view) return;
        setStatus(view === "cards"
          ? (isStaticSite ? "已切換為卡片模式。" : "已切換為卡片模式；登入後可按卡片上的「語音」用說的填。")
          : (isStaticSite ? "已切換為表格模式。" : "已切換為表格模式；語音輸入只在卡片模式提供。"), true);
      });
    });
  });
  syncEntryViewSwitch();
  if (document.documentElement.dataset.entryView === "cards") void setEntryView("cards", false);
  renderBackupSites();
  setupStaticIdentity();
  scheduleTradeViewportSync();
  offerMailQueueResume();
})();
