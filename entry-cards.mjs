// The entry cards (ADR 0090): the trades of the entry table, each filled in on the quote-image card
// layout, with voice input on the signed-in dynamic site. Loaded only while the card view shows.
//
// The table rows (app.js) stay the single source of truth. A card reads its row; every edit on a
// card is written into the row's own field and announced with the input/change event the table
// itself fires, so the draft, the preview, error clearing, the 求值 lock and the RFQ client behave
// exactly as they do in the table. Copy and delete press the row's own buttons, so their status
// messages and undo are the table's too.
import { BARRIER_TYPES, CURRENCIES, KO_TYPES, MAX_TRADES, MAX_UNDERLYINGS, TERM_LABELS, normalizeUnderlying, priceTermsFor } from "./trade-model.mjs?v=entry-cards-v1";

// Card term -> the entry-table field that holds it.
export const ROW_FIELD = Object.freeze({
  product: "product",
  currency: "currency",
  tradeDate: "tradeDate",
  tenorMonths: "tenor",
  guaranteedPeriodsMonths: "guaranteedPeriods",
  strikePct: "strike",
  koType: "koType",
  koBarrierPct: "koBarrier",
  couponPaPct: "coupon",
  upfrontOrNotePricePct: "upfront",
  barrierType: "barrierType",
  kiBarrierPct: "kiBarrier"
});
export const UNDERLYING_FIELDS = Object.freeze(["bbgCode1", "bbgCode2", "bbgCode3", "bbgCode4", "bbgCode5"]);
// The table's 求值欄位 values and the price terms they name.
const TERM_BY_TARGET = Object.freeze({
  strike: "strikePct", koBarrier: "koBarrierPct", coupon: "couponPaPct", upfront: "upfrontOrNotePricePct", kiBarrier: "kiBarrierPct"
});
const TARGET_BY_TERM = Object.freeze(Object.fromEntries(Object.entries(TERM_BY_TARGET).map(([target, term]) => [term, target])));
// A table field -> the part of a card that shows it (errors land there).
const CARD_FIELD = Object.freeze({
  ...Object.fromEntries(Object.entries(ROW_FIELD).map(([term, name]) => [name, term])),
  ...Object.fromEntries(UNDERLYING_FIELDS.map(name => [name, "underlyings"])),
  targetField: "target"
});

// A row's values (field name -> text) as a card trade, the shape trade-model.mjs and the voice dialog
// use. Codes are read in order and gaps closed, as the RFQ client sends them.
export function tradeFromValues(values) {
  const value = name => String(values?.[name] ?? "").trim();
  const trade = Object.fromEntries(Object.entries(ROW_FIELD).map(([term, name]) => [term, value(name)]));
  trade.underlyings = UNDERLYING_FIELDS.map(value).filter(Boolean);
  trade.target = TERM_BY_TARGET[value("targetField")] ?? null;
  return trade;
}

// A card trade as row values: the target term blank, codes in boxes 1-5 and the rest emptied.
export function valuesFromTrade(trade) {
  const values = Object.fromEntries(Object.entries(ROW_FIELD).map(([term, name]) => [name, String(trade?.[term] ?? "")]));
  const codes = Array.isArray(trade?.underlyings) ? trade.underlyings.slice(0, MAX_UNDERLYINGS) : [];
  UNDERLYING_FIELDS.forEach((name, index) => { values[name] = String(codes[index] ?? ""); });
  values.targetField = TARGET_BY_TERM[trade?.target] ?? "";
  if (values.targetField) values[ROW_FIELD[trade.target]] = "";
  return values;
}

// A field error as app.js writes it ("第 2 筆交易｜Strike (%)：…"), without the prefix the card does
// not need: the card is already that trade, and the slot is already that field.
export function cardErrorText(message) {
  return String(message ?? "").replace(/^第 \d+ 筆交易｜[^：]*：/u, "").trim();
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/gu, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

const options = (values, selected) => values
  .map(value => `<option value="${escapeHtml(value)}"${value === selected ? " selected" : ""}>${escapeHtml(value)}</option>`).join("");

// api: what app.js lends the cards. See setupEntryCards' call in app.js.
export function setupEntryCards(api) {
  const { container, tableBody } = api;
  let pending = false;
  let activeIndex = 0;

  const rows = () => [...tableBody.rows];
  const rowAt = index => tableBody.rows[index] ?? null;
  const cardAt = index => container.querySelector(`.rfq-card[data-index="${index}"]`);
  const indexOf = element => Number(element.closest(".rfq-card")?.dataset.index ?? -1);
  const slotId = (index, field) => `entry-card-${index}-${field}`;

  function tradeOf(row) {
    const values = Object.fromEntries([...Object.values(ROW_FIELD), ...UNDERLYING_FIELDS, "targetField"]
      .map(name => [name, api.rowField(row, name)?.value ?? ""]));
    return tradeFromValues(values);
  }

  // The row's current errors, by card field: the fields app.js marked invalid and their hint text.
  function errorsOf(row) {
    const errors = new Map();
    for (const name of [...Object.values(ROW_FIELD), ...UNDERLYING_FIELDS, "targetField"]) {
      const field = api.rowField(row, name);
      if (!field?.classList.contains("invalid")) continue;
      const hint = field.parentElement?.querySelector(".field-error")?.textContent ?? "";
      const cardField = CARD_FIELD[name];
      if (!errors.has(cardField)) errors.set(cardField, cardErrorText(hint));
    }
    return errors;
  }

  function errorLine(index, errors, field) {
    const message = errors.get(field) ?? "";
    return `<p class="rfq-error" id="${slotId(index, field)}-error"${message ? "" : " hidden"}>${escapeHtml(message)}</p>`;
  }

  function invalid(index, errors, field) {
    return errors.has(field) ? ` aria-invalid="true" aria-describedby="${slotId(index, field)}-error"` : "";
  }

  function numberSlot(trade, index, errors, field, unit) {
    return `
      <div class="rfq-slot${errors.has(field) ? " has-error" : ""}" data-slot="${field}">
        <label class="rfq-label" for="${slotId(index, field)}">${escapeHtml(TERM_LABELS[field])}</label>
        <div class="rfq-value">
          <input id="${slotId(index, field)}" data-field="${field}" inputmode="numeric" autocomplete="off"
            value="${escapeHtml(trade[field])}"${invalid(index, errors, field)} />
          <span class="rfq-unit">${escapeHtml(unit)}</span>
        </div>
        ${errorLine(index, errors, field)}
      </div>`;
  }

  // A price slot with the 求 toggle that makes it the term the issuers price, and an optional type
  // selector (KO type, KI type) under the value.
  function priceSlot(trade, index, errors, field, extra = "") {
    const applicable = priceTermsFor(trade).includes(field);
    const isTarget = trade.target === field;
    const label = TERM_LABELS[field];
    return `
      <div class="rfq-slot rfq-price${isTarget ? " is-target" : ""}${applicable ? "" : " is-disabled"}${errors.has(field) ? " has-error" : ""}" data-slot="${field}">
        <div class="rfq-slot-head">
          <label class="rfq-label" for="${slotId(index, field)}">${escapeHtml(label)}</label>
          <button type="button" class="rfq-solve" data-solve="${field}" aria-pressed="${isTarget}"
            aria-label="以${escapeHtml(label)}為求值欄位"${applicable ? "" : " disabled"}>求</button>
        </div>
        <div class="rfq-value">
          <input id="${slotId(index, field)}" data-field="${field}" inputmode="decimal" autocomplete="off"
            value="${isTarget ? "" : escapeHtml(trade[field])}"
            placeholder="${isTarget ? "待報價" : applicable ? "" : "不適用"}"${isTarget ? ` aria-label="${escapeHtml(label)}（求值欄位，待發行機構報價）"` : applicable ? "" : ` aria-label="${escapeHtml(label)}（目前 KI 類型不適用）"`}${isTarget || !applicable ? " disabled" : ""}${invalid(index, errors, field)} />
          <span class="rfq-unit">%</span>
        </div>
        ${extra}
        ${errorLine(index, errors, field)}
      </div>`;
  }

  function underlyingBlock(trade, index, errors) {
    const chips = trade.underlyings.map((code, chipIndex) => `
      <span class="rfq-chip">${escapeHtml(code)}<button type="button" data-remove-underlying="${chipIndex}"
        aria-label="移除 ${escapeHtml(code)}">×</button></span>`).join("");
    const full = trade.underlyings.length >= MAX_UNDERLYINGS;
    return `
      <section class="rfq-underlyings${errors.has("underlyings") ? " has-error" : ""}" data-slot="underlyings">
        <label class="rfq-label" for="${slotId(index, "underlyings")}">連結標的</label>
        <div class="rfq-chips">
          ${chips}
          <input id="${slotId(index, "underlyings")}" data-underlying-input autocomplete="off" autocapitalize="characters"
            spellcheck="false" placeholder="${full ? "最多 5 個" : "輸入代號後按 Enter，例如 NVDA"}"${full ? " disabled" : ""}${invalid(index, errors, "underlyings")} />
        </div>
        ${errorLine(index, errors, "underlyings")}
      </section>`;
  }

  function cardHtml(row, index, count) {
    const trade = tradeOf(row);
    const errors = errorsOf(row);
    const voice = api.voiceAvailable()
      ? `<button type="button" data-card-action="voice" aria-label="用語音填第 ${index + 1} 張卡">語音</button>`
      : "";
    const targetError = errors.get("target");
    return `
      <article class="rfq-card${index === activeIndex ? " active-trade" : ""}" id="trade-card-${index + 1}" data-index="${index}" aria-label="第 ${index + 1} 張詢價卡">
        <header class="rfq-card-hero">
          <div class="rfq-card-top">
            <span class="rfq-card-index">#${index + 1}</span>
            <div class="rfq-card-actions">
              <button type="button" data-card-action="up" aria-label="第 ${index + 1} 張往前移"${index === 0 ? " disabled" : ""}>↑</button>
              <button type="button" data-card-action="down" aria-label="第 ${index + 1} 張往後移"${index === count - 1 ? " disabled" : ""}>↓</button>
              ${voice}
              <button type="button" data-card-action="copy" aria-label="複製第 ${index + 1} 張，加到最後"${count >= MAX_TRADES ? " disabled" : ""}>複製</button>
              <button type="button" data-card-action="remove" aria-label="刪除第 ${index + 1} 張"${count <= 1 ? " disabled" : ""}>刪除</button>
            </div>
          </div>
          <div class="rfq-card-title">
            <div class="rfq-segmented" role="group" aria-label="第 ${index + 1} 張的商品">
              ${["FCN", "DAC"].map(product => `<button type="button" data-product="${product}" aria-pressed="${trade.product === product}">${product}</button>`).join("")}
            </div>
            <span class="rfq-title-text">報價</span>
            <label class="rfq-currency">
              <span class="visually-hidden">幣別</span>
              <select data-field="currency"${invalid(index, errors, "currency")}>${options(CURRENCIES, trade.currency)}</select>
              <span>本金</span>
            </label>
          </div>
          ${targetError ? `<p class="rfq-error rfq-hero-error" id="${slotId(index, "target")}-error">${escapeHtml(targetError)}</p>` : ""}
        </header>
        <div class="rfq-pair rfq-summary">
          ${numberSlot(trade, index, errors, "tenorMonths", "個月")}
          ${priceSlot(trade, index, errors, "couponPaPct")}
        </div>
        ${underlyingBlock(trade, index, errors)}
        <div class="rfq-pair">
          ${priceSlot(trade, index, errors, "strikePct")}
          ${priceSlot(trade, index, errors, "kiBarrierPct", `<select class="rfq-type" data-field="barrierType" aria-label="KI 類型">${options(BARRIER_TYPES, trade.barrierType)}</select>`)}
        </div>
        <div class="rfq-pair">
          ${numberSlot(trade, index, errors, "guaranteedPeriodsMonths", "個月")}
          ${priceSlot(trade, index, errors, "koBarrierPct", `<select class="rfq-type" data-field="koType" aria-label="KO 類型">${options(KO_TYPES, trade.koType)}</select>`)}
        </div>
        <div class="rfq-pair">
          ${priceSlot(trade, index, errors, "upfrontOrNotePricePct")}
          <div class="rfq-slot rfq-note">
            <span class="rfq-label">固定條件</span>
            <p>觀察頻率 1 個月・生效 T+7・Note</p>
          </div>
        </div>
        <footer class="rfq-card-footer${errors.has("tradeDate") ? " has-error" : ""}" data-slot="tradeDate">
          <label for="${slotId(index, "tradeDate")}">報價日期</label>
          <input id="${slotId(index, "tradeDate")}" data-field="tradeDate" autocomplete="off" value="${escapeHtml(trade.tradeDate)}"
            placeholder="DD-MMM-YY"${invalid(index, errors, "tradeDate")} />
          ${errorLine(index, errors, "tradeDate")}
        </footer>
      </article>`;
  }

  function refresh() {
    pending = false;
    const all = rows();
    container.innerHTML = all.map((row, index) => cardHtml(row, index, all.length)).join("");
  }

  // Many table changes arrive in a burst (restoring a draft creates the rows one by one): draw once.
  function scheduleRefresh() {
    if (pending) return;
    pending = true;
    queueMicrotask(() => { if (pending && api.isActive()) refresh(); pending = false; });
  }

  function renderCard(index, focusSelector = null) {
    const row = rowAt(index);
    const card = cardAt(index);
    if (!row || !card) { refresh(); } else {
      const template = document.createElement("template");
      template.innerHTML = cardHtml(row, index, tableBody.rows.length).trim();
      card.replaceWith(template.content.firstElementChild);
    }
    if (focusSelector) cardAt(index)?.querySelector(focusSelector)?.focus();
  }

  // Writes one value into the row and fires the event the table fires for it.
  function writeField(row, name, value, eventName) {
    const field = api.rowField(row, name);
    if (!field) return;
    field.value = value;
    field.dispatchEvent(new Event(eventName, { bubbles: true }));
  }

  function writeUnderlyings(row, codes) {
    UNDERLYING_FIELDS.forEach((name, index) => { api.rowField(row, name).value = codes[index] ?? ""; });
    api.syncUnderlyingEditor(row, codes.length);
    api.rowField(row, UNDERLYING_FIELDS[0]).dispatchEvent(new Event("change", { bubbles: true }));
  }

  async function addUnderlying(index, input) {
    const raw = input.value;
    if (!raw.trim()) return;
    input.value = "";
    await api.ensureBbgLookup();
    const row = rowAt(index);
    if (!row) return;
    const code = normalizeUnderlying(raw, api.bbgLookup);
    const codes = tradeOf(row).underlyings;
    if (codes.length >= MAX_UNDERLYINGS) { api.setStatus("每張卡最多 5 個連結標的。"); return; }
    if (codes.some(existing => existing.toUpperCase() === code)) { api.setStatus(`${code} 已在第 ${index + 1} 張卡上。`); return; }
    writeUnderlyings(row, [...codes, code]);
    const ticker = raw.trim().toUpperCase().split(/\s+/u)[0];
    if (api.bbgLookup.has(ticker)) api.setStatus(`${ticker} 已補正為 ${code}。`, true);
    else api.setStatus(`已加入 ${code}；找不到交易所資料時會照輸入保留。`, true);
    // As a typed underlying does in the table: the RFQ client may look up its earnings date.
    document.dispatchEvent(new CustomEvent("fcn:underlying-resolved", { detail: { bbgCode: code } }));
    renderCard(index, "[data-underlying-input]");
  }

  function removeUnderlying(index, chipIndex) {
    const row = rowAt(index);
    if (!row) return;
    writeUnderlyings(row, tradeOf(row).underlyings.filter((_, position) => position !== chipIndex));
    renderCard(index, "[data-underlying-input]");
  }

  function move(index, delta) {
    const row = rowAt(index);
    const other = rowAt(index + delta);
    if (!row || !other) return;
    tableBody.insertBefore(delta < 0 ? row : other, delta < 0 ? other : row);
    api.renumberRows();
    api.saveDraft();
    api.setActiveTrade(index + delta, false);
    refresh();
    cardAt(index + delta)?.querySelector(`[data-card-action="${delta < 0 ? "up" : "down"}"]:not([disabled])`)?.focus();
  }

  // Copy and delete press the row's own buttons: the table's status line, scroll and undo apply.
  function pressRowButton(index, selector) {
    const button = rowAt(index)?.querySelector(selector);
    if (!button || button.disabled) return;
    button.click();
    refresh();
  }

  // Voice input for one card (signed-in dynamic site only). The dialog shows what speech would change
  // and touches the card only on 套用; sending stays a separate step.
  async function openVoice(index) {
    let voice;
    try {
      voice = await import("./voice-input.mjs?v=voice-defaults-v1");
    } catch {
      api.setStatus("無法載入語音功能，請重新整理頁面後再試。");
      return;
    }
    await api.ensureBbgLookup();
    const row = rowAt(index);
    if (!row) return;
    const before = tradeOf(row);
    voice.openVoiceDialog({
      index,
      trade: before,
      lookup: api.bbgLookup.size ? api.bbgLookup : null,
      // The tickers on every card, so Whisper hears this user's usual names first.
      hints: rows().flatMap(other => tradeOf(other).underlyings.map(code => String(code).trim().split(/\s+/u)[0])),
      onApply(next, fields, learned = []) {
        const target = rowAt(index);
        if (!target) return;
        const values = valuesFromTrade(next);
        for (const [name, value] of Object.entries(values)) {
          const field = api.rowField(target, name);
          if (field) field.value = value;
        }
        api.syncRowUi(target, next.underlyings.length);
        api.rowField(target, "targetField").dispatchEvent(new Event("change", { bubbles: true }));
        next.underlyings.filter(code => !before.underlyings.includes(code)).forEach(code => {
          document.dispatchEvent(new CustomEvent("fcn:underlying-resolved", { detail: { bbgCode: code } }));
        });
        renderCard(index, '[data-card-action="voice"]');
        const updated = `已用語音更新第 ${index + 1} 張卡的 ${fields.length} 項條件，請確認後再發送詢價。`;
        api.setStatus(updated, true);
        if (!learned.length) return;
        // A correction the user made to the recognised text, remembered for this account.
        const pairs = learned.map(pair => `${pair.heard} → ${pair.meant}`).join("、");
        void voice.rememberCorrections(learned).then(saved => {
          api.setStatus(saved
            ? `${updated}已記住你的用語：${pairs}（可在語音視窗的「我的用語」刪除）。`
            : `${updated}你的用語（${pairs}）這次沒能記住，下次可能需要再改一次。`, true);
        });
      }
    });
  }

  container.addEventListener("input", event => {
    const field = event.target.dataset.field;
    const index = indexOf(event.target);
    if (!field || index < 0 || event.target.tagName === "SELECT" || !ROW_FIELD[field]) return;
    const row = rowAt(index);
    if (row) writeField(row, ROW_FIELD[field], event.target.value, "input");
  });

  container.addEventListener("change", event => {
    const field = event.target.dataset.field;
    const index = indexOf(event.target);
    if (!field || index < 0 || event.target.tagName !== "SELECT" || !ROW_FIELD[field]) return;
    const row = rowAt(index);
    if (!row) return;
    writeField(row, ROW_FIELD[field], event.target.value, "change");
    // KI type NONE takes the KI value and a KI target away: draw the card again.
    if (field === "barrierType") renderCard(index, '[data-field="barrierType"]');
  });

  container.addEventListener("click", event => {
    const index = indexOf(event.target);
    const row = rowAt(index);
    if (!row) return;
    const solve = event.target.closest("[data-solve]");
    if (solve) {
      const term = solve.dataset.solve;
      writeField(row, "targetField", TARGET_BY_TERM[term], "change");
      renderCard(index, `[data-solve="${term}"]`);
      api.setStatus(`第 ${index + 1} 張卡將請發行機構報「${TERM_LABELS[term]}」。`, true);
      return;
    }
    const product = event.target.closest("[data-product]");
    if (product) {
      writeField(row, "product", product.dataset.product, "change");
      renderCard(index, `[data-product="${product.dataset.product}"]`);
      return;
    }
    const chip = event.target.closest("[data-remove-underlying]");
    if (chip) { removeUnderlying(index, Number(chip.dataset.removeUnderlying)); return; }
    const action = event.target.closest("[data-card-action]")?.dataset.cardAction;
    if (action === "voice") void openVoice(index);
    else if (action === "up") move(index, -1);
    else if (action === "down") move(index, 1);
    else if (action === "copy") {
      pressRowButton(index, "[data-copy-row]");
      cardAt(tableBody.rows.length - 1)?.querySelector('[data-card-action="copy"]')?.focus({ preventScroll: true });
    } else if (action === "remove") {
      pressRowButton(index, "[data-delete-row]");
      cardAt(Math.min(index, tableBody.rows.length - 1))?.querySelector('[data-card-action="remove"]:not([disabled]), [data-card-action="copy"]')?.focus();
    }
  });

  container.addEventListener("keydown", event => {
    const input = event.target.closest("[data-underlying-input]");
    if (!input) return;
    const index = indexOf(input);
    if (event.key === "Enter" || event.key === "," || event.key === "，") {
      event.preventDefault();
      void addUnderlying(index, input);
    } else if (event.key === "Backspace" && !input.value) {
      const codes = tradeOf(rowAt(index)).underlyings;
      if (codes.length) removeUnderlying(index, codes.length - 1);
    }
  });

  container.addEventListener("focusin", event => {
    const index = indexOf(event.target);
    if (index >= 0 && index !== activeIndex) api.setActiveTrade(index, true);
    if (event.target.closest("[data-underlying-input]")) void api.ensureBbgLookup();
  });

  container.addEventListener("focusout", event => {
    const input = event.target.closest("[data-underlying-input]");
    if (input?.value.trim()) void addUnderlying(indexOf(input), input);
    else api.flushRowChanges();
  });

  // Signing in or out shows or hides 語音.
  document.addEventListener("fcn:voice-input", () => { if (api.isActive()) refresh(); });

  return {
    refresh,
    scheduleRefresh,
    element: cardAt,
    elements: () => [...container.querySelectorAll(".rfq-card")],
    markActive(index) {
      activeIndex = index;
      container.querySelectorAll(".rfq-card").forEach(card => card.classList.toggle("active-trade", Number(card.dataset.index) === index));
    },
    // Typing into a card clears that trade's errors, as typing into a row does: no redraw, so the
    // caret stays where it is.
    clearRowErrors(row) {
      const card = cardAt(rows().indexOf(row));
      if (!card) return;
      card.querySelectorAll(".has-error").forEach(element => element.classList.remove("has-error"));
      card.querySelectorAll("[aria-invalid]").forEach(element => {
        element.removeAttribute("aria-invalid");
        element.removeAttribute("aria-describedby");
      });
      card.querySelectorAll(".rfq-error").forEach(element => {
        if (element.classList.contains("rfq-hero-error")) element.remove();
        else { element.hidden = true; element.textContent = ""; }
      });
    },
    focusField(index, name) {
      const card = cardAt(index);
      if (!card) return;
      const field = CARD_FIELD[name] ?? name;
      const control = field === "target"
        ? card.querySelector(".rfq-solve:not([disabled])")
        : field === "product"
          ? card.querySelector('[data-product][aria-pressed="true"], [data-product]')
          : card.querySelector(`[data-slot="${field}"] input:not([disabled]), [data-slot="${field}"] select, [data-slot="${field}"] .rfq-solve:not([disabled])`)
            ?? card.querySelector(`[data-field="${field}"]`);
      // Centre the failing slot, not the card: a card taller than a phone screen would
      // otherwise hide a footer error such as the trade date below the fold.
      (control?.closest("[data-slot]") ?? control ?? card).scrollIntoView({ block: "center", behavior: "instant" });
      control?.focus({ preventScroll: true });
    }
  };
}
