// Voice input: the two speech recognisers and the card editor's voice dialog. Loaded on demand,
// the first time someone presses 「語音」 on a card, so the quoting page does not pay for it at
// start-up.
//   B  Workers AI Whisper through POST /api/v1/voice/transcribe: the audio goes only to this
//      system's own Cloudflare account, the same in every browser. The default.
//   A  the browser's SpeechRecognition (zh-TW): no upload of ours, but the browser vendor's cloud
//      does the recognition, and not every browser has it.
// Speech only ever fills a card, after the user has seen the changes and pressed 套用. Nothing
// here sends an RFQ.
import { TERM_LABELS, normalizeUnderlying, setBarrierType, setTarget, validateTrade } from "./trade-model.mjs?v=entry-cards-v1";
import { VOICE_FIELDS, applyUtterance, changedFields, fieldPhrase, fillVoiceDefaults, learnCorrections, parseFieldUtterance, parseUtterance, saidFields, selectSegments } from "./voice-parse.mjs?v=voice-defaults-v1";
import { VOICE_GUIDE } from "./voice-corpus.mjs?v=voice-defaults-v1";
import { prepareSpeech } from "./voice-audio.mjs?v=entry-cards-v1";

// 30 s: enough for a whole card said slowly, and Whisper's own window. At 16 kHz mono that is about
// 0.96 MB, inside the endpoint's 1 MiB limit (backend/src/voice.ts MAX_VOICE_BYTES).
export const MAX_RECORDING_MS = 30_000;
// One field said alone ("一百", "NVDA TSLA") needs a few seconds; a short limit also ends a
// recording someone forgot to stop.
export const FIELD_RECORDING_MS = 10_000;
// Whisper usually answers in 2-4 s; one call in a local run took 50 s. Past this the user retries.
export const TRANSCRIBE_TIMEOUT_MS = 25_000;
// Text typed or dictated with the phone keyboard's microphone is parsed once it has been still this
// long, so it needs no extra press of 依文字重新解析.
export const AUTO_PARSE_DELAY_MS = 1_000;
const TARGET_RATE = 16_000;
const ENGINE_KEY = "fcn-quote-app.voice-engine";

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
export const FIELD_LABELS = Object.freeze({ ...TERM_LABELS, underlyings: "連結標的", target: "求值欄位" });

export function browserRecognitionAvailable() {
  return Boolean(Recognition);
}

export function recordingAvailable() {
  return Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder && window.AudioContext && window.OfflineAudioContext);
}

export function preferredEngine() {
  let stored = null;
  try {
    stored = localStorage.getItem(ENGINE_KEY);
  } catch {
    // Private mode: fall through to the default.
  }
  if (stored === "A" && browserRecognitionAvailable()) return "A";
  if (recordingAvailable()) return "B";
  return browserRecognitionAvailable() ? "A" : "B";
}

export function rememberEngine(engine) {
  try {
    localStorage.setItem(ENGINE_KEY, engine);
  } catch {
    // Private mode: the choice holds for this page view.
  }
}

// Calls onTick(seconds left) at once and whenever the whole-second value changes, until stop() or
// zero. The recognisers stop themselves at MAX_RECORDING_MS; this only shows the time.
export function startCountdown(onTick, totalMs = MAX_RECORDING_MS) {
  const started = performance.now();
  let last = null;
  const timer = setInterval(tick, 200);
  function tick() {
    const left = Math.max(0, Math.ceil((totalMs - (performance.now() - started)) / 1000));
    if (left !== last) {
      last = left;
      onTick(left);
    }
    if (left === 0) clearInterval(timer);
  }
  tick();
  return { stop: () => clearInterval(timer) };
}

// One card field as text: a list joined with 、, the target term as 求, a blank as —.
export function fieldText(trade, field) {
  if (field === "target") return trade.target ? FIELD_LABELS[trade.target] : "—";
  if (field === "underlyings") return trade.underlyings.length ? trade.underlyings.join("、") : "—";
  if (trade.target === field) return "求（待報價）";
  const value = trade[field];
  return value === null || value === undefined || value === "" ? "—" : String(value);
}

// ----- A: the browser's SpeechRecognition -----

// Returns { done, stop, cancel }. done resolves { text, latencyMs }; onInterim sees the text as it
// grows.
export function startBrowserRecognition(onInterim = () => {}, { maxMs = MAX_RECORDING_MS } = {}) {
  if (!Recognition) throw new Error("這個瀏覽器沒有內建語音辨識，請改用 Whisper。");
  const recognition = new Recognition();
  recognition.lang = "zh-TW";
  recognition.interimResults = true;
  recognition.continuous = true;
  let finalText = "";
  let interimText = "";
  let stoppedAt = 0;
  let cancelled = false;
  const done = new Promise((resolve, reject) => {
    recognition.onresult = event => {
      interimText = "";
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (result.isFinal) finalText += result[0].transcript;
        else interimText += result[0].transcript;
      }
      onInterim(finalText + interimText);
    };
    recognition.onerror = event => {
      if (event.error === "no-speech" || event.error === "aborted") return;
      reject(new Error(event.error === "not-allowed" ? "麥克風權限被拒絕，請在瀏覽器設定允許後再試。" : `瀏覽器辨識失敗（${event.error}），請改用 Whisper 或直接輸入文字。`));
    };
    recognition.onend = () => {
      if (cancelled) reject(new DOMException("cancelled", "AbortError"));
      else resolve({ text: (finalText + interimText).trim(), dropped: [], latencyMs: stoppedAt ? Math.round(performance.now() - stoppedAt) : null });
    };
  });
  recognition.start();
  const timer = setTimeout(() => stop(), maxMs);
  function stop() {
    clearTimeout(timer);
    if (!stoppedAt) stoppedAt = performance.now();
    recognition.stop();
  }
  function cancel() {
    clearTimeout(timer);
    cancelled = true;
    recognition.abort();
  }
  return { done, stop, cancel };
}

// ----- B: record, convert to 16 kHz mono WAV, send to Whisper -----

export function encodeWav(samples, sampleRate) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const text = (offset, value) => [...value].forEach((character, index) => view.setUint8(offset + index, character.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((sample, index) => {
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(44 + index * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  });
  return new Blob([buffer], { type: "audio/wav" });
}

// Whatever the recorder produced (WebM/Opus, MP4/AAC) -> 16 kHz mono WAV, the one format the
// endpoint accepts, with the silence either side cut and a faint voice raised (voice-audio.mjs).
// Decoding happens here so the Worker spends no CPU on it.
async function toWav(blob) {
  const context = new AudioContext();
  try {
    const decoded = await context.decodeAudioData(await blob.arrayBuffer());
    const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * TARGET_RATE)), TARGET_RATE);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start();
    const rendered = await offline.startRendering();
    return encodeWav(prepareSpeech(rendered.getChannelData(0), TARGET_RATE), TARGET_RATE);
  } finally {
    void context.close();
  }
}

// The caller's cancel signal plus a timeout, without AbortSignal.any (missing before Chrome 116 and
// Safari 17.4). timedOut() tells a timeout from a cancel, which older browsers report alike.
function cancelOrTimeout(signal, milliseconds) {
  const controller = new AbortController();
  let expired = false;
  const timer = setTimeout(() => { expired = true; controller.abort(); }, milliseconds);
  signal.addEventListener("abort", () => controller.abort(), { once: true });
  return { signal: controller.signal, timedOut: () => expired, clear: () => clearTimeout(timer) };
}

function csrfToken() {
  return document.cookie.split("; ").find(entry => entry.startsWith("__Host-fcn_csrf="))?.split("=")[1] ?? "";
}

// Returns { done, stop, cancel } once the microphone is open. done resolves { text, dropped,
// latencyMs }: Whisper's invented closing segments are already removed (selectSegments).
// `field` asks the endpoint for a prompt suited to one field said alone, and `hints` puts the
// speaker's own tickers first in Whisper's prompt (backend/src/voice.ts).
export async function startWhisperRecognition({ knownTickers = null, onStopped = () => {}, maxMs = MAX_RECORDING_MS, field = null, hints = [] } = {}) {
  if (!recordingAvailable()) throw new Error("這個瀏覽器無法錄音，請改用瀏覽器內建辨識或直接輸入文字。");
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (error) {
    throw new Error(error?.name === "NotAllowedError" ? "麥克風權限被拒絕，請在瀏覽器設定允許後再試。" : "無法開啟麥克風。");
  }
  const recorder = new MediaRecorder(stream);
  const chunks = [];
  const abort = new AbortController();
  let stoppedAt = 0;
  recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
  const done = new Promise((resolve, reject) => {
    recorder.onstop = async () => {
      stream.getTracks().forEach(track => track.stop());
      if (abort.signal.aborted) { reject(new DOMException("cancelled", "AbortError")); return; }
      onStopped();
      const limit = cancelOrTimeout(abort.signal, TRANSCRIBE_TIMEOUT_MS);
      try {
        const wav = await toWav(new Blob(chunks, { type: recorder.mimeType }));
        const response = await fetch("/api/v1/voice/transcribe", {
          method: "POST",
          credentials: "same-origin",
          headers: {
            "content-type": "audio/wav",
            "x-csrf-token": csrfToken(),
            ...(field ? { "x-voice-field": field } : {}),
            ...(hints.length ? { "x-voice-hints": hints.join(",") } : {})
          },
          body: wav,
          signal: limit.signal
        });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(response.status === 401 ? "登入已失效，請重新登入後再試。" : body?.error?.message?.trim() || `Whisper 辨識失敗（${response.status}）。`);
        }
        const selected = selectSegments(body.segments, body.audioSeconds, { knownTickers });
        const text = (Array.isArray(body.segments) && body.segments.length ? selected.text : String(body.text ?? "")).trim();
        resolve({ text, dropped: selected.dropped, latencyMs: Math.round(performance.now() - stoppedAt) });
      } catch (error) {
        if (limit.timedOut()) reject(new Error("Whisper 超過 25 秒沒有回應，請再試一次。"));
        else reject(error);
      } finally {
        limit.clear();
      }
    };
  });
  recorder.start();
  const timer = setTimeout(() => stop(), maxMs);
  function stop() {
    clearTimeout(timer);
    if (recorder.state === "inactive") return;
    stoppedAt = performance.now();
    recorder.stop();
  }
  function cancel() {
    clearTimeout(timer);
    abort.abort();
    if (recorder.state !== "inactive") recorder.stop();
  }
  return { done, stop, cancel };
}

// ----- the card editor's voice dialog -----

let dialog = null;
let view = null;
let state = null; // { index, before, after, notes, leftover, lookup, knownTickers, hints, onApply, session, recognized, parsedText, fieldAnswers }
let autoParseTimer = 0;
const MODEL = { setTarget, setBarrierType, normalizeUnderlying };
// What the 「還缺」 buttons call each field, and an example answer shown while recording it.
const FIELD_SHORT = Object.freeze({
  underlyings: "標的", tenorMonths: "期間", guaranteedPeriodsMonths: "保證期間", strikePct: "執行價", koBarrierPct: "KO",
  kiBarrierPct: "KI", couponPaPct: "配息", upfrontOrNotePricePct: "Upfront", target: "求哪一格"
});
const FIELD_EXAMPLE = Object.freeze({
  underlyings: "NVDA、TSLA", tenorMonths: "六個月", guaranteedPeriodsMonths: "一個月", strikePct: "八十", koBarrierPct: "一百",
  kiBarrierPct: "EKI 六十五，或「沒有」", couponPaPct: "十二", upfrontOrNotePricePct: "九十八，或「手收 2%」", target: "配息"
});
const PROMPT_TICKER = /^[A-Z][A-Z0-9.]{0,5}$/u;
const MAX_PROMPT_HINTS = 10;
// The signed-in user's personal lexicon (ADR 0090), loaded on the first opening and kept in step
// with every change; null until loaded.
let lexiconEntries = null;

async function lexiconCall(path, body) {
  const response = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    credentials: "same-origin",
    headers: body === undefined ? {} : { "content-type": "application/json", "x-csrf-token": csrfToken() },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.error?.message?.trim() || `「我的用語」無法更新（${response.status}）。`);
  lexiconEntries = Array.isArray(payload.entries) ? payload.entries : [];
  return lexiconEntries;
}

async function loadLexicon() {
  try {
    await lexiconCall("/api/v1/voice/lexicon");
  } catch {
    // Signed out or offline: voice input still works without the personal pairs.
    lexiconEntries ??= [];
  }
}

// Saves pairs learned from a correction. Returns false instead of throwing: the card is already
// updated, and a pair not saved only means the same mishearing needs correcting again.
export async function rememberCorrections(pairs) {
  if (!pairs.length) return true;
  try {
    await lexiconCall("/api/v1/voice/lexicon", { entries: pairs.map(pair => ({ ...pair, source: "LEARNED" })) });
    return true;
  } catch {
    return false;
  }
}

function renderLexicon() {
  const entries = lexiconEntries ?? [];
  view.lexiconSummary.textContent = `我的用語（${entries.length}）`;
  view.lexiconList.innerHTML = entries.length
    ? entries.map(entry => `
      <li><span class="voice-lexicon-pair">${escapeHtml(entry.heard)} → ${escapeHtml(entry.meant)}</span>
        <small>${entry.source === "MANUAL" ? "自己新增" : `自動學到 · ${Number(entry.useCount) || 1} 次`}</small>
        <button type="button" class="secondary" data-lexicon-delete="${escapeHtml(entry.id)}"
          aria-label="刪除 ${escapeHtml(entry.heard)} → ${escapeHtml(entry.meant)}">刪除</button></li>`).join("")
    : `<li class="is-empty">還沒有用語。</li>`;
}

async function addLexiconEntry() {
  const heard = view.lexiconHeard.value.trim();
  const meant = view.lexiconMeant.value.trim();
  if (!heard || !meant) { setStatus("請填「我說的」和「意思是」。"); return; }
  try {
    await lexiconCall("/api/v1/voice/lexicon", { entries: [{ heard, meant, source: "MANUAL" }] });
    view.lexiconHeard.value = "";
    view.lexiconMeant.value = "";
    renderLexicon();
    setStatus(`已新增用語：${heard} → ${meant}。`, true);
    if (view.text.value.trim() || state?.fieldAnswers.size) parseText();
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "無法新增用語。");
  }
}

async function deleteLexiconEntry(id) {
  const entry = (lexiconEntries ?? []).find(item => item.id === id);
  try {
    await lexiconCall(`/api/v1/voice/lexicon/${encodeURIComponent(id)}/delete`, {});
    renderLexicon();
    setStatus(entry ? `已刪除用語：${entry.heard} → ${entry.meant}。` : "已刪除用語。", true);
    if (view.text.value.trim() || state?.fieldAnswers.size) parseText();
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "無法刪除用語。");
  }
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/gu, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
}

function buildDialog() {
  dialog = document.createElement("dialog");
  dialog.className = "voice-dialog";
  dialog.setAttribute("aria-labelledby", "voiceDialogTitle");
  dialog.innerHTML = `
    <div class="voice-dialog-head">
      <h2 id="voiceDialogTitle">語音填卡</h2>
      <button type="button" class="voice-dialog-close" data-voice="close" aria-label="關閉語音填卡">×</button>
    </div>
    <p class="voice-dialog-sample">直接說條件，例如：${escapeHtml(VOICE_GUIDE.short)}</p>
    <button type="button" class="primary voice-dialog-record" data-voice="record" aria-pressed="false">按下開始說話</button>
    <p class="voice-dialog-privacy" data-voice="privacy" hidden></p>
    <p class="status voice-dialog-status" data-voice="status" role="status" aria-live="polite"></p>
    <div class="voice-dialog-missing" data-voice="missing" hidden></div>
    <label class="voice-dialog-label" for="voiceDialogText">辨識文字（可以修改）</label>
    <textarea id="voiceDialogText" rows="2" data-voice="text"></textarea>
    <section class="voice-dialog-preview" aria-labelledby="voiceDialogChanges">
      <h3 id="voiceDialogChanges">將套用的變更</h3>
      <ul data-voice="changes"></ul>
      <ul class="voice-dialog-notes" data-voice="notes"></ul>
    </section>
    <div class="voice-dialog-actions">
      <button type="button" class="secondary" data-voice="cancel">取消</button>
      <button type="button" class="primary" data-voice="apply" disabled>套用</button>
    </div>
    <details class="voice-dialog-more">
      <summary>念法說明與設定</summary>
      <table class="voice-dialog-examples">
        <thead><tr><th scope="col">情況</th><th scope="col">念法</th></tr></thead>
        <tbody>${VOICE_GUIDE.examples.map(example => `<tr><th scope="row">${escapeHtml(example.label)}</th><td>${escapeHtml(example.say)}</td></tr>`).join("")}</tbody>
      </table>
      <ul class="voice-dialog-tips">${VOICE_GUIDE.tips.map(tip => `<li>${escapeHtml(tip)}</li>`).join("")}</ul>
      <p class="voice-dialog-hint">iPhone 也可以點文字框，按鍵盤上的麥克風直接說（鍵盤請切到「中文（台灣）」）。</p>
      <fieldset class="voice-dialog-engines">
        <legend>辨識方式</legend>
        <label><input type="radio" name="voiceEngine" value="B" /> Whisper（本系統）</label>
        <label><input type="radio" name="voiceEngine" value="A" /> 瀏覽器內建</label>
      </fieldset>
      <details class="voice-dialog-lexicon">
        <summary data-voice="lexiconSummary">我的用語</summary>
        <p class="voice-dialog-hint">系統聽錯、你在文字框改正後按「套用」，就會記住，下次自動改正（只學這個視窗錄音的結果）；也可以自己新增，例如「老黃 → NVDA」。只對你的帳號有效。</p>
        <ul class="voice-dialog-lexicon-list" data-voice="lexiconList"></ul>
        <div class="voice-dialog-lexicon-add">
          <label>我說的<input data-voice="lexiconHeard" maxlength="12" autocomplete="off" /></label>
          <label>意思是<input data-voice="lexiconMeant" maxlength="16" autocomplete="off" /></label>
          <button type="button" class="secondary" data-voice="lexiconAdd">新增</button>
        </div>
      </details>
    </details>`;
  document.body.append(dialog);
  view = Object.fromEntries([...dialog.querySelectorAll("[data-voice]")].map(element => [element.dataset.voice, element]));
  view.record.addEventListener("click", () => void toggleRecording());
  // 「還缺」: a button records that one field; an answer already given can be taken back.
  view.missing.addEventListener("click", event => {
    const field = event.target.closest("[data-voice-field]")?.dataset.voiceField;
    if (field) { void toggleRecording(field); return; }
    const undo = event.target.closest("[data-voice-undo]")?.dataset.voiceUndo;
    if (undo && state.fieldAnswers.delete(undo)) parseText();
  });
  // While an input method is still composing (注音, 倉頡), the box holds unfinished text: wait for
  // compositionend.
  view.text.addEventListener("input", event => {
    if (event.isComposing) clearTimeout(autoParseTimer);
    else scheduleParse();
  });
  view.text.addEventListener("compositionend", scheduleParse);
  view.apply.addEventListener("click", applyChanges);
  view.cancel.addEventListener("click", () => dialog.close());
  view.close.addEventListener("click", () => dialog.close());
  view.lexiconAdd.addEventListener("click", () => void addLexiconEntry());
  view.lexiconList.addEventListener("click", event => {
    const id = event.target.closest("[data-lexicon-delete]")?.dataset.lexiconDelete;
    if (id) void deleteLexiconEntry(id);
  });
  dialog.querySelectorAll('input[name="voiceEngine"]').forEach(input => input.addEventListener("change", () => {
    rememberEngine(input.value);
    describeEngine();
  }));
  // Escape, the close button and 取消 all end here: a recording in progress is discarded.
  dialog.addEventListener("close", () => {
    clearTimeout(autoParseTimer);
    state?.countdown?.stop();
    state?.session?.cancel();
    if (state) state.session = null;
  });
}

function selectedEngine() {
  return dialog.querySelector('input[name="voiceEngine"]:checked')?.value ?? "B";
}

function describeEngine() {
  const engine = selectedEngine();
  // Whisper, the default, is this system's own account and needs no notice; the browser's
  // recogniser sends the voice to its vendor, which the user should see before speaking.
  view.privacy.hidden = engine === "B";
  view.privacy.textContent = engine === "B" ? "" : "由瀏覽器廠商（Google、Microsoft 或 Apple）的雲端辨識。";
  const available = engine === "B" ? recordingAvailable() : browserRecognitionAvailable();
  view.record.disabled = !available;
  if (!available) setStatus(engine === "B" ? "這個瀏覽器無法錄音，請改用瀏覽器內建辨識或直接輸入文字。" : "這個瀏覽器沒有內建語音辨識，請改用 Whisper 或直接輸入文字。");
  else setStatus("");
}

function setStatus(message, success = false) {
  view.status.textContent = message;
  view.status.classList.toggle("success", success);
}

function setRecordButton(mode) {
  const labels = { idle: "按下開始說話", recording: "說完按這裡停止", working: "辨識中…" };
  view.record.textContent = labels[mode];
  view.record.setAttribute("aria-pressed", String(mode === "recording"));
  view.record.disabled = mode === "working";
  // One recording at a time: the 「還缺」 buttons wait while the microphone or Whisper is busy.
  view.missing.querySelectorAll("[data-voice-field]").forEach(button => { button.disabled = mode !== "idle"; });
}

// Tickers for Whisper's prompt: the ones on this page's cards, then those in the personal lexicon.
// Only ticker-shaped words go, and the endpoint checks them again.
function promptHints() {
  const fromLexicon = (lexiconEntries ?? []).map(entry => String(entry.meant ?? "").trim().toUpperCase());
  return [...new Set([...state.hints, ...fromLexicon])].filter(value => PROMPT_TICKER.test(value)).slice(0, MAX_PROMPT_HINTS);
}

// The whole card by default; with `field`, a short answer for that one field (「還缺」).
async function toggleRecording(field = null) {
  // `current` is this dialog opening; a later opening gets its own state, which this recording's
  // clean-up must not touch.
  const current = state;
  if (current.session) {
    current.countdown?.stop();
    current.session.stop();
    setStatus("辨識中…", true);
    return;
  }
  const engine = selectedEngine();
  if (!field) current.recognized = "";
  // B reports the end of recording (by the button or at the time limit) before it uploads.
  const recordingEnded = () => {
    current.countdown?.stop();
    if (state !== current) return;
    setRecordButton("working");
    setStatus("辨識中…", true);
  };
  const maxMs = field ? FIELD_RECORDING_MS : MAX_RECORDING_MS;
  try {
    current.session = engine === "A"
      ? startBrowserRecognition(text => { if (!field) view.text.value = text; }, { maxMs })
      : await startWhisperRecognition({ knownTickers: current.knownTickers, onStopped: recordingEnded, maxMs, field, hints: promptHints() });
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "無法開始錄音。");
    return;
  }
  setRecordButton("recording");
  const speaking = field ? `請說${FIELD_SHORT[field]}，例如「${FIELD_EXAMPLE[field]}」` : engine === "A" ? "請說話" : "錄音中";
  current.countdown = startCountdown(left => {
    if (state === current) setStatus(left > 0 ? `${speaking}…剩 ${left} 秒` : "辨識中…", true);
  }, maxMs);
  try {
    const outcome = await current.session.done;
    if (state !== current) return;
    if (field) {
      takeFieldAnswer(field, outcome.text);
      return;
    }
    view.text.value = outcome.text;
    // Kept apart from the box, which the user may correct: the difference is what gets learned.
    current.recognized = outcome.text;
    if (!outcome.text) { setStatus("沒有聽到內容，請再說一次。"); return; }
    const dropped = outcome.dropped.length ? `已略過 Whisper 自行補上的「${outcome.dropped.join("、")}」。` : "";
    parseText(dropped);
  } catch (error) {
    if (state === current && error?.name !== "AbortError") setStatus(error instanceof Error ? error.message : "辨識失敗，請再試一次。");
  } finally {
    current.countdown?.stop();
    current.session = null;
    if (state === current && dialog.open) setRecordButton("idle");
  }
}

// A field answer is kept apart from the text box and applied after it, so it holds whatever the
// box says; the box, and what is learned from correcting it, stay as they were.
function takeFieldAnswer(field, text) {
  const answer = parseFieldUtterance(field, text, { knownTickers: state.knownTickers, lexicon: lexiconEntries ?? [] });
  const phrase = fieldPhrase(field, answer);
  if (!phrase) {
    setStatus(text ? `沒有聽出${FIELD_SHORT[field]}（聽到「${text}」），請再說一次。` : "沒有聽到內容，請再說一次。");
    return;
  }
  state.fieldAnswers.set(field, answer);
  parseText(`已補上「${phrase}」。`);
}

function scheduleParse() {
  clearTimeout(autoParseTimer);
  autoParseTimer = setTimeout(() => {
    // A recording in progress writes the box itself and parses when it ends.
    if (dialog.open && !state.session) parseText();
  }, AUTO_PARSE_DELAY_MS);
}

function parseText(prefix = "") {
  clearTimeout(autoParseTimer);
  const text = view.text.value.trim();
  state.parsedText = text;
  if (!text && !state.fieldAnswers.size) {
    // An emptied box must not leave the previous preview ready to apply.
    Object.assign(state, { after: null, notes: [], leftover: "" });
    renderPreview();
    setStatus("請先說話，或輸入文字。");
    return;
  }
  const model = { ...MODEL, lookup: state.lookup };
  const parsed = parseUtterance(text, { knownTickers: state.knownTickers, lexicon: lexiconEntries ?? [] });
  let { trade, notes } = applyUtterance(state.before, parsed, model);
  for (const answer of state.fieldAnswers.values()) {
    const applied = applyUtterance(trade, answer, model);
    trade = applied.trade;
    notes = [...notes, ...applied.notes];
  }
  // What none of them said takes the house default, even over a value the card had (ADR 0090,
  // ADR 0091), once speech has changed something: words that filled nothing must not turn into a
  // preview of defaults alone.
  if (changedFields(state.before, trade).length) {
    const said = saidFields(parsed, ...state.fieldAnswers.values());
    const defaults = fillVoiceDefaults(state.before, trade, { said });
    trade = defaults.trade;
    notes = [...notes, ...defaults.notes];
  }
  state.after = trade;
  state.notes = [...new Set(notes)];
  state.leftover = parsed.leftover;
  renderPreview();
  const fields = changedFields(state.before, state.after);
  setStatus(fields.length ? `${prefix}請確認下列 ${fields.length} 項變更，再按「套用」。` : `${prefix}沒有聽出要改的條件，請再說一次或修改文字。`, fields.length > 0);
}

function renderPreview() {
  const fields = state.after ? changedFields(state.before, state.after) : [];
  view.changes.innerHTML = fields.map(field => `
    <li><span class="voice-change-label">${escapeHtml(FIELD_LABELS[field])}</span>
      <span class="voice-change-before">${escapeHtml(fieldText(state.before, field))}</span>
      <span class="voice-change-arrow" aria-label="改為">→</span>
      <strong class="voice-change-after">${escapeHtml(fieldText(state.after, field))}</strong></li>`).join("");
  const notes = [...state.notes];
  if (state.leftover) notes.push(`沒有用到的字：${state.leftover}`);
  view.notes.innerHTML = notes.map(note => `<li>${escapeHtml(note)}</li>`).join("");
  view.apply.disabled = fields.length === 0;
  renderMissing();
}

// 「還缺」: what the card would still need before it can be sent, one button per field, and the
// answers already given one field at a time, each with a way to take it back.
function renderMissing() {
  const card = state.after ?? state.before;
  const exempt = document.documentElement.dataset.upfrontBand === "exempt";
  const errors = new Set(validateTrade(card, { upfrontBandExempt: exempt }).map(error => error.field));
  const missing = VOICE_FIELDS.filter(field => errors.has(field));
  const answers = [...state.fieldAnswers].map(([field, answer]) => [field, fieldPhrase(field, answer)]);
  const idle = !state.session;
  view.missing.hidden = !missing.length && !answers.length;
  view.missing.innerHTML = `
    ${missing.length ? `<p class="voice-dialog-missing-label">還缺，點一下只說這一項：</p>
    <div class="voice-dialog-chips">${missing.map(field => `<button type="button" class="secondary voice-chip" data-voice-field="${field}"${idle ? "" : " disabled"}>${escapeHtml(FIELD_SHORT[field])}</button>`).join("")}</div>`
      : `<p class="voice-dialog-missing-label is-complete">條件齊全，確認後就可以套用。</p>`}
    ${answers.length ? `<div class="voice-dialog-chips">${answers.map(([field, phrase]) => `<button type="button" class="voice-chip is-answer" data-voice-undo="${field}" aria-label="移除補上的 ${escapeHtml(phrase)}">${escapeHtml(phrase)} ×</button>`).join("")}</div>` : ""}`;
}

// 套用: the card changes, and a correction the user made to the recognised text becomes personal
// lexicon pairs (learnCorrections decides, conservatively; typed-only text teaches nothing).
function applyChanges() {
  if (!state.after) return;
  // The text changed after the preview was drawn (套用 pressed within the auto-parse delay): show
  // what the current text does, and let the user confirm that instead.
  if (view.text.value.trim() !== state.parsedText) {
    parseText("文字有變動，已重新解析。");
    return;
  }
  const fields = changedFields(state.before, state.after);
  if (!fields.length) return;
  const { onApply, after, recognized, knownTickers } = state;
  const edited = view.text.value;
  const learned = recognized && edited.trim() !== recognized.trim() ? learnCorrections(recognized, edited, { knownTickers }) : [];
  dialog.close();
  onApply(after, fields, learned);
}

// Opens the dialog for one card. onApply(nextTrade, changedFieldNames, learnedPairs) runs only on
// 套用; the caller saves learned pairs with rememberCorrections. `hints` are tickers the user is
// likely to say (those on the other cards), put first in Whisper's prompt.
export function openVoiceDialog({ index, trade, lookup = null, hints = [], onApply }) {
  if (!dialog) buildDialog();
  state = {
    index, before: trade, after: null, notes: [], leftover: "", lookup, knownTickers: lookup ? new Set(lookup.keys()) : null,
    hints: hints.map(value => String(value ?? "").trim().toUpperCase()), onApply, session: null, countdown: null, recognized: "",
    parsedText: "", fieldAnswers: new Map()
  };
  clearTimeout(autoParseTimer);
  renderLexicon();
  if (lexiconEntries === null) void loadLexicon().then(renderLexicon);
  dialog.querySelector("#voiceDialogTitle").textContent = `語音填第 ${index + 1} 張卡`;
  view.apply.textContent = `套用到第 ${index + 1} 張卡`;
  const engine = preferredEngine();
  dialog.querySelector(`input[name="voiceEngine"][value="${engine}"]`).checked = true;
  dialog.querySelector('input[name="voiceEngine"][value="A"]').disabled = !browserRecognitionAvailable();
  view.text.value = "";
  renderPreview();
  setRecordButton("idle");
  dialog.showModal();
  describeEngine();
  view.record.focus();
}
