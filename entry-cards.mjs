/* (c) FCN/DAC quote tool. All rights reserved. No copying, scraping, redistribution, or use for training or as input of AI systems without written permission. */
import{BARRIER_TYPES as Q,CURRENCIES as Z,KO_TYPES as x,MAX_TRADES as tt,MAX_UNDERLYINGS as C,TERM_LABELS as F,normalizeUnderlying as et,priceTermsFor as rt}from"./trade-model.mjs?v=entry-cards-v1";const $=Object.freeze({product:"product",currency:"currency",tradeDate:"tradeDate",tenorMonths:"tenor",guaranteedPeriodsMonths:"guaranteedPeriods",strikePct:"strike",koType:"koType",koBarrierPct:"koBarrier",couponPaPct:"coupon",upfrontOrNotePricePct:"upfront",barrierType:"barrierType",kiBarrierPct:"kiBarrier"}),m=Object.freeze(["bbgCode1","bbgCode2","bbgCode3","bbgCode4","bbgCode5"]),Y=Object.freeze({strike:"strikePct",koBarrier:"koBarrierPct",coupon:"couponPaPct",upfront:"upfrontOrNotePricePct",kiBarrier:"kiBarrierPct"}),V=Object.freeze(Object.fromEntries(Object.entries(Y).map(([o,n])=>[n,o]))),G=Object.freeze({...Object.fromEntries(Object.entries($).map(([o,n])=>[n,o])),...Object.fromEntries(m.map(o=>[o,"underlyings"])),targetField:"target"});function at(o){const n=f=>String(o?.[f]??"").trim(),u=Object.fromEntries(Object.entries($).map(([f,v])=>[f,n(v)]));return u.underlyings=m.map(n).filter(Boolean),u.target=Y[n("targetField")]??null,u}function ot(o){const n=Object.fromEntries(Object.entries($).map(([f,v])=>[v,String(o?.[f]??"")])),u=Array.isArray(o?.underlyings)?o.underlyings.slice(0,C):[];return m.forEach((f,v)=>{n[f]=String(u[v]??"")}),n.targetField=V[o?.target]??"",n.targetField&&(n[$[o.target]]=""),n}function st(o){return String(o??"").replace(/^第 \d+ 筆交易｜[^：]*：/u,"").trim()}function d(o){return String(o??"").replace(/[&<>"']/gu,n=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[n])}const D=(o,n)=>o.map(u=>`<option value="${d(u)}"${u===n?" selected":""}>${d(u)}</option>`).join("");function ct(o){const{container:n,tableBody:u}=o;let f=!1,v=0;const O=()=>[...u.rows],p=e=>u.rows[e]??null,y=e=>n.querySelector(`.rfq-card[data-index="${e}"]`),h=e=>Number(e.closest(".rfq-card")?.dataset.index??-1),b=(e,t)=>`entry-card-${e}-${t}`;function q(e){const t=Object.fromEntries([...Object.values($),...m,"targetField"].map(r=>[r,o.rowField(e,r)?.value??""]));return at(t)}function H(e){const t=new Map;for(const r of[...Object.values($),...m,"targetField"]){const a=o.rowField(e,r);if(!a?.classList.contains("invalid"))continue;const s=a.parentElement?.querySelector(".field-error")?.textContent??"",l=G[r];t.has(l)||t.set(l,st(s))}return t}function L(e,t,r){const a=t.get(r)??"";return`<p class="rfq-error" id="${b(e,r)}-error"${a?"":" hidden"}>${d(a)}</p>`}function k(e,t,r){return t.has(r)?` aria-invalid="true" aria-describedby="${b(e,r)}-error"`:""}function j(e,t,r,a,s){return`
      <div class="rfq-slot${r.has(a)?" has-error":""}" data-slot="${a}">
        <label class="rfq-label" for="${b(t,a)}">${d(F[a])}</label>
        <div class="rfq-value">
          <input id="${b(t,a)}" data-field="${a}" inputmode="numeric" autocomplete="off"
            value="${d(e[a])}"${k(t,r,a)} />
          <span class="rfq-unit">${d(s)}</span>
        </div>
        ${L(t,r,a)}
      </div>`}function T(e,t,r,a,s="",l=!1){const c=rt(e).includes(a),i=e.target===a,S=F[a];return`
      <div class="rfq-slot rfq-price${i?" is-target":""}${c?"":" is-disabled"}${r.has(a)?" has-error":""}" data-slot="${a}">
        <div class="rfq-slot-head">
          <label class="rfq-label" for="${b(t,a)}">${d(S)}</label>
          <button type="button" class="rfq-solve" data-solve="${a}" aria-pressed="${i}"
            aria-label="以${d(S)}為求值欄位"${c?"":" disabled"}>求</button>
        </div>
        <div class="rfq-value">
          <input id="${b(t,a)}" data-field="${a}" inputmode="decimal" autocomplete="off"
            value="${i?"":d(e[a])}"
            placeholder="${i?"待報價":c?"":"不適用"}"${i?` aria-label="${d(S)}（求值欄位，待發行機構報價）"`:c?"":` aria-label="${d(S)}（目前 KI 類型不適用）"`}${i||!c?" disabled":""}${k(t,r,a)} />
          <span class="rfq-unit">%</span>
          ${l?s:""}
        </div>
        ${l?"":s}
        ${L(t,r,a)}
      </div>`}function K(e,t,r){const a=e.underlyings.map((l,c)=>`
      <span class="rfq-chip">${d(l)}<button type="button" data-remove-underlying="${c}"
        aria-label="移除 ${d(l)}">×</button></span>`).join(""),s=e.underlyings.length>=C;return`
      <section class="rfq-underlyings${r.has("underlyings")?" has-error":""}" data-slot="underlyings">
        <label class="rfq-label" for="${b(t,"underlyings")}">連結標的</label>
        <div class="rfq-chips">
          ${a}
          <input id="${b(t,"underlyings")}" data-underlying-input autocomplete="off" autocapitalize="characters"
            spellcheck="false" placeholder="${s?"最多 5 個":"輸入代號後按 Enter，例如 NVDA"}"${s?" disabled":""}${k(t,r,"underlyings")} />
        </div>
        ${L(t,r,"underlyings")}
      </section>`}function B(e,t,r){const a=q(e),s=H(e),l=o.voiceAvailable()?`<button type="button" data-card-action="voice" aria-label="用語音填第 ${t+1} 張卡">語音</button>`:"",c=s.get("target");return`
      <article class="rfq-card${t===v?" active-trade":""}" id="trade-card-${t+1}" data-index="${t}" aria-label="第 ${t+1} 張詢價卡">
        <header class="rfq-card-hero">
          <div class="rfq-card-top">
            <span class="rfq-card-index">#${t+1}</span>
            <div class="rfq-card-actions">
              <button type="button" data-card-action="up" aria-label="第 ${t+1} 張往前移"${t===0?" disabled":""}>↑</button>
              <button type="button" data-card-action="down" aria-label="第 ${t+1} 張往後移"${t===r-1?" disabled":""}>↓</button>
              ${l}
              <button type="button" data-card-action="copy" aria-label="複製第 ${t+1} 張，加到最後"${r>=tt?" disabled":""}>複製</button>
              <button type="button" data-card-action="remove" aria-label="刪除第 ${t+1} 張"${r<=1?" disabled":""}>刪除</button>
            </div>
          </div>
          <div class="rfq-card-title">
            <div class="rfq-segmented" role="group" aria-label="第 ${t+1} 張的商品">
              ${["FCN","DAC"].map(i=>`<button type="button" data-product="${i}" aria-pressed="${a.product===i}">${i}</button>`).join("")}
            </div>
            <span class="rfq-title-text">報價</span>
            <label class="rfq-currency">
              <span class="visually-hidden">幣別</span>
              <select data-field="currency"${k(t,s,"currency")}>${D(Z,a.currency)}</select>
              <span>本金</span>
            </label>
          </div>
          ${c?`<p class="rfq-error rfq-hero-error" id="${b(t,"target")}-error">${d(c)}</p>`:""}
        </header>
        <div class="rfq-pair rfq-summary">
          ${j(a,t,s,"tenorMonths","個月")}
          ${T(a,t,s,"couponPaPct")}
        </div>
        ${K(a,t,s)}
        <div class="rfq-pair">
          ${T(a,t,s,"strikePct")}
          ${T(a,t,s,"kiBarrierPct",`<select class="rfq-type" data-field="barrierType" aria-label="KI 類型">${D(Q,a.barrierType)}</select>`,!0)}
        </div>
        <div class="rfq-pair">
          ${j(a,t,s,"guaranteedPeriodsMonths","個月")}
          ${T(a,t,s,"koBarrierPct",`<select class="rfq-type" data-field="koType" aria-label="KO 類型">${D(x,a.koType)}</select>`)}
        </div>
        <div class="rfq-pair">
          ${T(a,t,s,"upfrontOrNotePricePct")}
          <div class="rfq-slot rfq-date${s.has("tradeDate")?" has-error":""}" data-slot="tradeDate">
            <label class="rfq-label" for="${b(t,"tradeDate")}">報價日期</label>
            <div class="rfq-value">
              <input id="${b(t,"tradeDate")}" data-field="tradeDate" autocomplete="off" value="${d(a.tradeDate)}"
                placeholder="DD-MMM-YY"${k(t,s,"tradeDate")} />
            </div>
            ${L(t,s,"tradeDate")}
          </div>
        </div>
        <footer class="rfq-card-footer">固定條件：觀察頻率 1 個月・生效 T+7・Note</footer>
      </article>`}function E(){f=!1;const e=O();n.innerHTML=e.map((t,r)=>B(t,r,e.length)).join("")}function W(){f||(f=!0,queueMicrotask(()=>{f&&o.isActive()&&E(),f=!1}))}function w(e,t=null){const r=p(e),a=y(e);if(!r||!a)E();else{const s=document.createElement("template");s.innerHTML=B(r,e,u.rows.length).trim(),a.replaceWith(s.content.firstElementChild)}t&&y(e)?.querySelector(t)?.focus()}function A(e,t,r,a){const s=o.rowField(e,t);s&&(s.value=r,s.dispatchEvent(new Event(a,{bubbles:!0})))}function R(e,t){m.forEach((r,a)=>{o.rowField(e,r).value=t[a]??""}),o.syncUnderlyingEditor(e,t.length),o.rowField(e,m[0]).dispatchEvent(new Event("change",{bubbles:!0}))}async function M(e,t){const r=t.value;if(!r.trim())return;t.value="",await o.ensureBbgLookup();const a=p(e);if(!a)return;const s=et(r,o.bbgLookup),l=q(a).underlyings;if(l.length>=C){o.setStatus("每張卡最多 5 個連結標的。");return}if(l.some(i=>i.toUpperCase()===s)){o.setStatus(`${s} 已在第 ${e+1} 張卡上。`);return}R(a,[...l,s]);const c=r.trim().toUpperCase().split(/\s+/u)[0];o.bbgLookup.has(c)?o.setStatus(`${c} 已補正為 ${s}。`,!0):o.setStatus(`已加入 ${s}；找不到交易所資料時會照輸入保留。`,!0),document.dispatchEvent(new CustomEvent("fcn:underlying-resolved",{detail:{bbgCode:s}})),w(e,"[data-underlying-input]")}function N(e,t){const r=p(e);r&&(R(r,q(r).underlyings.filter((a,s)=>s!==t)),w(e,"[data-underlying-input]"))}function _(e,t){const r=p(e),a=p(e+t);!r||!a||(u.insertBefore(t<0?r:a,t<0?a:r),o.renumberRows(),o.saveDraft(),o.setActiveTrade(e+t,!1),E(),y(e+t)?.querySelector(`[data-card-action="${t<0?"up":"down"}"]:not([disabled])`)?.focus())}function I(e,t){const r=p(e)?.querySelector(t);!r||r.disabled||(r.click(),E())}async function X(e){let t;try{t=await import("./voice-input.mjs?v=voice-defaults-v1")}catch{o.setStatus("無法載入語音功能，請重新整理頁面後再試。");return}await o.ensureBbgLookup();const r=p(e);if(!r)return;const a=q(r);t.openVoiceDialog({index:e,trade:a,lookup:o.bbgLookup.size?o.bbgLookup:null,hints:O().flatMap(s=>q(s).underlyings.map(l=>String(l).trim().split(/\s+/u)[0])),onApply(s,l,c=[]){const i=p(e);if(!i)return;const S=ot(s);for(const[g,J]of Object.entries(S)){const z=o.rowField(i,g);z&&(z.value=J)}o.syncRowUi(i,s.underlyings.length),o.rowField(i,"targetField").dispatchEvent(new Event("change",{bubbles:!0})),s.underlyings.filter(g=>!a.underlyings.includes(g)).forEach(g=>{document.dispatchEvent(new CustomEvent("fcn:underlying-resolved",{detail:{bbgCode:g}}))}),w(e,'[data-card-action="voice"]');const P=`已用語音更新第 ${e+1} 張卡的 ${l.length} 項條件，請確認後再發送詢價。`;if(o.setStatus(P,!0),!c.length)return;const U=c.map(g=>`${g.heard} → ${g.meant}`).join("、");t.rememberCorrections(c).then(g=>{o.setStatus(g?`${P}已記住你的用語：${U}（可在語音視窗的「我的用語」刪除）。`:`${P}你的用語（${U}）這次沒能記住，下次可能需要再改一次。`,!0)})}})}return n.addEventListener("input",e=>{const t=e.target.dataset.field,r=h(e.target);if(!t||r<0||e.target.tagName==="SELECT"||!$[t])return;const a=p(r);a&&A(a,$[t],e.target.value,"input")}),n.addEventListener("change",e=>{const t=e.target.dataset.field,r=h(e.target);if(!t||r<0||e.target.tagName!=="SELECT"||!$[t])return;const a=p(r);a&&(A(a,$[t],e.target.value,"change"),t==="barrierType"&&w(r,'[data-field="barrierType"]'))}),n.addEventListener("click",e=>{const t=h(e.target),r=p(t);if(!r)return;const a=e.target.closest("[data-solve]");if(a){const i=a.dataset.solve;A(r,"targetField",V[i],"change"),w(t,`[data-solve="${i}"]`),o.setStatus(`第 ${t+1} 張卡將請發行機構報「${F[i]}」。`,!0);return}const s=e.target.closest("[data-product]");if(s){A(r,"product",s.dataset.product,"change"),w(t,`[data-product="${s.dataset.product}"]`);return}const l=e.target.closest("[data-remove-underlying]");if(l){N(t,Number(l.dataset.removeUnderlying));return}const c=e.target.closest("[data-card-action]")?.dataset.cardAction;c==="voice"?X(t):c==="up"?_(t,-1):c==="down"?_(t,1):c==="copy"?(I(t,"[data-copy-row]"),y(u.rows.length-1)?.querySelector('[data-card-action="copy"]')?.focus({preventScroll:!0})):c==="remove"&&(I(t,"[data-delete-row]"),y(Math.min(t,u.rows.length-1))?.querySelector('[data-card-action="remove"]:not([disabled]), [data-card-action="copy"]')?.focus())}),n.addEventListener("keydown",e=>{const t=e.target.closest("[data-underlying-input]");if(!t)return;const r=h(t);if(e.key==="Enter"||e.key===","||e.key==="，")e.preventDefault(),M(r,t);else if(e.key==="Backspace"&&!t.value){const a=q(p(r)).underlyings;a.length&&N(r,a.length-1)}}),n.addEventListener("focusin",e=>{const t=h(e.target);t>=0&&t!==v&&o.setActiveTrade(t,!0),e.target.closest("[data-underlying-input]")&&o.ensureBbgLookup()}),n.addEventListener("focusout",e=>{const t=e.target.closest("[data-underlying-input]");t?.value.trim()?M(h(t),t):o.flushRowChanges()}),document.addEventListener("fcn:voice-input",()=>{o.isActive()&&E()}),{refresh:E,scheduleRefresh:W,element:y,elements:()=>[...n.querySelectorAll(".rfq-card")],markActive(e){v=e,n.querySelectorAll(".rfq-card").forEach(t=>t.classList.toggle("active-trade",Number(t.dataset.index)===e))},clearRowErrors(e){const t=y(O().indexOf(e));t&&(t.querySelectorAll(".has-error").forEach(r=>r.classList.remove("has-error")),t.querySelectorAll("[aria-invalid]").forEach(r=>{r.removeAttribute("aria-invalid"),r.removeAttribute("aria-describedby")}),t.querySelectorAll(".rfq-error").forEach(r=>{r.classList.contains("rfq-hero-error")?r.remove():(r.hidden=!0,r.textContent="")}))},focusField(e,t){const r=y(e);if(!r)return;const a=G[t]??t,s=a==="target"?r.querySelector(".rfq-solve:not([disabled])"):a==="product"?r.querySelector('[data-product][aria-pressed="true"], [data-product]'):r.querySelector(`[data-slot="${a}"] input:not([disabled]), [data-slot="${a}"] select, [data-slot="${a}"] .rfq-solve:not([disabled])`)??r.querySelector(`[data-field="${a}"]`);(s?.closest("[data-slot]")??s??r).scrollIntoView({block:"center",behavior:"instant"}),s?.focus({preventScroll:!0})}}}export{$ as ROW_FIELD,m as UNDERLYING_FIELDS,st as cardErrorText,ct as setupEntryCards,at as tradeFromValues,ot as valuesFromTrade};
