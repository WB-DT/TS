// Quote workspace in three steps:
//   1 Read & verify     read each saved file with OCR and check every line against the file
//   2 Quote             one view: match our items, upload pricing files, run the cross-reference, price every line
//   3 Review & submit   checks, exports, load form, submit for revision
// The server keeps stage numbers 1 to 5. Stages 2 to 4 all open the Quote view; stage 5 is Review & submit.

function initializeQuoteStages() {
  const root = document.querySelector("#qs-root");
  if (!root || root.dataset.initialized === "true") return;
  root.dataset.initialized = "true";

  const STEPS = [
    { label: "Read & verify", stage: 1 },
    { label: "Quote", stage: 4 },
    { label: "Review & submit", stage: 5 },
  ];
  const stepOf = (stage) => (stage <= 1 ? 0 : stage >= 5 ? 2 : 1);
  const TAG_CLASS = {
    "Combo pack": "t-combo", "Combo pack total": "t-combo-total", "Suggested alternative": "t-alt", "Item N/A": "t-na",
    Blind: "t-blind", "Couldn't quote section": "t-na", "Look at this": "t-look", "Current price on account": "t-current",
    "Base cost": "t-base", Deviation: "t-deviation", "Pack Ship": "t-pack", "Large opportunity": "t-large",
  };
  const TAG_HELP = {
    "Combo pack": "This line is one item of a combo pack.",
    "Combo pack total": "The last line of a combo pack, where its lines are added up.",
    "Suggested alternative": "A line we added below the customer's item to suggest a cheaper option. Not included in the totals.",
    "Item N/A": "We can't provide this item. With 3 or more, they move to 'Items we couldn't quote' on the customer file.",
    Blind: "We can't beat their price. The customer file shows our price with no comparison or savings.",
    "Couldn't quote section": "Move this line to 'Items we couldn't quote' on the customer file.",
    "Look at this": "Asks the reviser to take a closer look. Add a reviewer note for them.",
    "Current price on account": "Internal: the price may be negative but it's already on the account. Never on the customer file.",
    "Base cost": "Internal: the cost shown is base cost.",
    Deviation: "From the cross-reference: a deviation cost may apply. Get the deviation price (manual for now).",
    "Pack Ship": "From the cross-reference: never on a load form; can go on a favorites list.",
    "Large opportunity": "Quantity 20 or more in JanSan or Food Service.",
  };
  const PRICING_FILES = [
    { kind: "account", label: "Customer account pricing", hint: "Current Price Tool items" },
    { kind: "house", label: "House account pricing", hint: "House CPT" },
    { kind: "costing", label: "Costing report", hint: "Costing Tool data" },
  ];
  const ICON = {
    eye: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6z"/><circle cx="12" cy="12" r="2.5"/><path d="M4 20L20 4"/></svg>',
    lock: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
  };

  const picker = root.querySelector("#qs-picker");
  const view = root.querySelector("#qs-view");
  let state = null;          // what the server sent
  let lines = [];            // the working copy being edited
  let selectedFileId = null;
  let showArchived = false;
  let busy = false;
  // Quote view only
  let selected = new Set();  // line indexes ticked in the grid
  let tab = "lines";         // lines | notes
  let searchOpen = false;
  let filters = {};
  let preview = null;        // null | customer | loadform
  let previewFull = false;
  let detailsOpen = false;

  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const money = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? "—" : `$${Number(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
  const pct = (v) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? "—" : `${(v * 100).toFixed(1)}%`);
  const val = (v) => (v === null || v === undefined ? "" : esc(v));
  const numIn = (v) => { const n = Number(String(v ?? "").replace(/[$,%\s]/g, "")); return String(v ?? "").trim() === "" || !Number.isFinite(n) ? null : n; };
  const hasTag = (l, t) => (l.tags || []).includes(t) || (l.autoTags || []).includes(t);
  const isQuoter = () => state?.viewerRole === "Quoter" || !state?.viewerRole;

  async function api(url, options = {}) {
    const response = await fetch(url, options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Something went wrong.");
    return data;
  }
  const json = (method, body) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  function setState(next) {
    state = next;
    lines = next.lines.map((l) => ({ ...l }));
    selected = new Set([...selected].filter((i) => i < lines.length));
    if (!selectedFileId || !state.files.some((f) => f.id === selectedFileId)) selectedFileId = state.files.find((f) => !f.archivedAt)?.id || null;
    render();
  }

  function message(text, tone = "") {
    const box = view.querySelector("#qs-message");
    if (box) { box.className = `request-feedback ${tone}`; box.textContent = text; }
  }

  async function run(task, working) {
    if (busy) return;
    busy = true;
    if (working) message(working);
    try { await task(); } catch (error) { message(error.message, "is-error"); } finally { busy = false; }
  }

  // Calculated fields are rebuilt by the server, so only the editable fields are sent back.
  const saveLines = () => api(`/api/qs/${state.quote.id}/lines`, json("PUT", { lines: lines.map(({ calc, margin, gp, priceAtTarget, priceAt25Margin, savings, autoTags, remembered,
    prefilled, priceState, theirExtended, ourExtended, extendedCost, ...keep }) => keep) }));
  const goTo = async (stage) => setState(await api(`/api/qs/${state.quote.id}/state`, json("PUT", { stage })));

  // Business days between two dates, not counting the start day.
  function businessDays(fromSeconds) {
    if (!fromSeconds) return null;
    const day = new Date(Number(fromSeconds) * 1000); day.setHours(0, 0, 0, 0);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    let count = 0;
    while (day < today) { day.setDate(day.getDate() + 1); if (day.getDay() !== 0 && day.getDay() !== 6) count += 1; }
    return count;
  }

  // ---------------------------------------------------------------- page frame

  function render() {
    if (!state) return;
    const focused = document.activeElement?.dataset?.f ? `[data-f="${document.activeElement.dataset.f}"][data-i="${document.activeElement.dataset.i}"]` : null;
    const q = state.quote;
    const step = stepOf(state.stage);
    view.innerHTML = `
      <div class="qs-header">
        <div><h1 class="qs-title">${esc(q.number)} · ${esc(q.accountName || "Account")} <span class="qs-muted">${esc(q.accountNumber || "")}</span></h1>
          <p class="section-description">${esc(q.type || "Quote")} · ${esc(q.status)}${q.ppl ? ` · PPL ${esc(q.ppl)}` : ""}${q.assignedTo ? ` · ${esc(q.assignedTo)}` : ""}</p></div>
        ${trackerHtml()}
      </div>
      ${detailsHtml()}
      <ol class="qs-stagebar" aria-label="Quote steps">
        ${STEPS.map((s, i) => {
          const cls = i < step ? "is-done" : i === step ? "is-current" : "";
          return `<li class="${cls}"><button type="button" data-stage="${s.stage}" ${i > step ? "disabled" : ""} aria-current="${i === step ? "step" : "false"}"><span class="qs-num">${i < step ? "✓" : i + 1}</span><span>${s.label}</span></button></li>`;
        }).join("")}
      </ol>
      <p class="request-feedback" id="qs-message" role="status" aria-live="polite"></p>
      <div id="qs-stage"></div>`;
    const stageEl = view.querySelector("#qs-stage");
    [renderExtract, renderQuote, renderSubmit][step](stageEl);
    if (step === 1) applyFilters();
    if (focused) view.querySelector(focused)?.focus();
  }

  // Standard quotes count business days from the rep's submission. ASAP quotes show the needed-by date instead.
  function trackerHtml() {
    const q = state.quote;
    if (q.priority === "ASAP") {
      return `<div class="qs-tracker"><strong>ASAP</strong><span>${q.neededBy ? `Needed by ${esc(q.neededBy)}` : "No needed-by date"}</span></div>`;
    }
    const days = businessDays(q.submittedAt);
    const target = q.leadTimeDays;
    if (days === null || !target) return "";
    const tone = days > target ? "is-late" : days >= target - 1 ? "is-close" : "";
    const note = days > target ? `${days - target} day${days - target === 1 ? "" : "s"} past the target` : days >= target - 1 ? "Getting close" : "On track";
    return `<div class="qs-tracker ${tone}"><strong>Day ${days} of ${target}</strong><span>${note}</span>
      <span class="qs-tracker-bar" aria-hidden="true"><i style="width:${Math.min(100, Math.round((days / target) * 100))}%"></i></span></div>`;
  }

  // The rep's request, collapsible so the grid keeps the room.
  function detailsHtml() {
    const q = state.quote;
    const fields = [["Account", [q.accountNumber, q.accountName].filter(Boolean).join(" · ")], ["Priority", q.priority], ["Request type", q.requestType],
      ["Ship to", q.shipTo], ["PPL", q.ppl], ["Template", q.template]].filter(([, v]) => v);
    const notes = [q.customerNeeds && ["Customer needs", q.customerNeeds], q.notes && ["Rep notes", q.notes]].filter(Boolean);
    return `<section class="qs-details${detailsOpen ? " is-open" : ""}">
      <button type="button" class="qs-details-toggle" id="qs-details" aria-expanded="${detailsOpen}">
        <strong>Request details</strong><span class="qs-muted">${esc(fields.slice(0, 4).map(([, v]) => v).join(" · "))}</span>
        ${notes.length ? `<span class="status-pill status-pill--info">${notes.length} note${notes.length === 1 ? "" : "s"}</span>` : ""}
        <span class="qs-details-chev">${detailsOpen ? "Hide" : "Show"}</span></button>
      ${detailsOpen ? `<div class="qs-details-body"><dl class="qs-fields">${fields.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>
        ${notes.map(([k, v]) => `<div class="qs-request-note"><strong>${esc(k)}</strong><p>${esc(v)}</p></div>`).join("") || '<p class="qs-muted">No notes from the rep.</p>'}</div>` : ""}
    </section>`;
  }

  // ---------------------------------------------------------------- step 1: read & verify

  function renderExtract(el) {
    const files = state.files.filter((f) => showArchived || !f.archivedAt);
    const archivedCount = state.files.filter((f) => f.archivedAt).length;
    const selectedFile = state.files.find((f) => f.id === selectedFileId);
    const canPreview = selectedFile && /pdf|image/.test(selectedFile.fileType || "");
    const unconfirmed = lines.filter((l) => !l.confirmed).length;
    el.innerHTML = `
      <div class="qs-split">
        <section class="qs-panel">
          <h3 class="qs-h">Files</h3>
          <ul class="qs-files">${files.map((f) => `
            <li class="${f.id === selectedFileId ? "is-selected" : ""}${f.archivedAt ? " is-archived" : ""}">
              <button type="button" class="qs-file-name" data-select="${f.id}">${esc(f.fileName)}${f.archivedAt ? " (archived)" : ""}</button>
              <span class="qs-file-actions">
                <a href="${f.url}" target="_blank" rel="noopener" title="Open in a new window">Open ↗</a>
                ${f.archivedAt ? `<button type="button" data-unarchive="${f.id}">Restore</button>`
                  : `<button type="button" data-extract="${f.id}">Read</button><button type="button" data-archive="${f.id}" title="Hide from this list. The file is kept and can still be opened.">Archive</button>`}
              </span></li>`).join("") || '<li class="qs-muted">No files yet.</li>'}</ul>
          ${archivedCount ? `<label class="qs-check"><input type="checkbox" id="qs-show-archived"${showArchived ? " checked" : ""}/> Show archived (${archivedCount})</label>` : ""}
          <div class="qs-add"><label class="visually-hidden" for="qs-add-file">Add a file</label><input id="qs-add-file" type="file" accept=".pdf,.png,.jpg,.jpeg,.tif,.tiff,.bmp,.webp,.xlsx,.xls"/><button type="button" class="secondary-button" id="qs-add">Add file</button></div>
          ${canPreview ? `<iframe class="qs-preview" src="${selectedFile.url}" title="Preview of ${esc(selectedFile.fileName)}"></iframe>`
            : selectedFile ? `<p class="qs-muted">No preview for this file type. Use Open ↗.</p>` : ""}
        </section>
        <section class="qs-panel">
          <div class="qs-row-head"><h3 class="qs-h">Lines · ${lines.length} found · ${lines.length - unconfirmed} confirmed</h3>
            <span><button type="button" class="secondary-button" id="qs-confirm-all">Confirm all</button> <button type="button" class="secondary-button" id="qs-add-line">Add line</button></span></div>
          <div class="table-scroll"><table class="qs-table"><thead><tr><th>✓</th><th>#</th><th>Their item</th><th>Description</th><th>Qty</th><th>UOM</th><th>Price</th><th>Line total</th><th></th></tr></thead>
          <tbody>${lines.map((l, i) => `
            <tr class="${l.confirmed ? "" : "is-unconfirmed"}" title="${esc(l.source_text || "Typed in")}">
              <td><input type="checkbox" data-f="confirmed" data-i="${i}" aria-label="Confirm line ${i + 1}"${l.confirmed ? " checked" : ""}/></td><td>${i + 1}</td>
              <td><input data-f="their_item" data-i="${i}" value="${val(l.their_item)}" class="qs-in w-item" aria-label="Their item, line ${i + 1}"/></td>
              <td><input data-f="description" data-i="${i}" value="${val(l.description)}" class="qs-in w-desc" aria-label="Description, line ${i + 1}"/></td>
              <td><input data-f="qty" data-i="${i}" value="${val(l.qty)}" class="qs-in w-num" aria-label="Quantity, line ${i + 1}"/></td>
              <td><input data-f="their_uom" data-i="${i}" value="${val(l.their_uom)}" class="qs-in w-uom" aria-label="UOM, line ${i + 1}"/></td>
              <td><input data-f="their_price" data-i="${i}" value="${val(l.their_price)}" class="qs-in w-num" aria-label="Price, line ${i + 1}"/></td>
              <td><input data-f="their_extended" data-i="${i}" value="${val(l.their_extended)}" class="qs-in w-num" aria-label="Line total, line ${i + 1}"/></td>
              <td><button type="button" class="qs-x" data-remove="${i}" aria-label="Remove line ${i + 1}">×</button></td></tr>`).join("")}</tbody></table></div>
          ${lines.length ? "" : '<p class="qs-muted">Click <b>Read</b> on a file to pull its lines, or add lines by hand.</p>'}
          <div class="qs-actions"><button type="button" class="secondary-button" data-save>Save</button>
            <button type="button" class="settings-save-button" data-goto="4" ${lines.length && !unconfirmed ? "" : "disabled"}>Items verified · continue</button>
            ${unconfirmed ? `<span class="qs-muted">Confirm every line to continue.</span>` : ""}</div>
        </section>
      </div>`;
  }

  // ---------------------------------------------------------------- step 2: the quote view

  // The template's columns, in the template's order. The first four stay pinned while scrolling sideways.
  const COLUMNS = [
    { key: "their_item", label: "Competitor item", pin: 3, text: (l) => l.their_item, cell: (l) => `<span class="qs-code qs-copy" title="Click to copy">${esc(l.their_item || "—")}</span>` },
    { key: "our_item", label: "Our item", pin: 4, text: (l) => l.our_item, cell: (l, i) => `<input data-f="our_item" data-i="${i}" value="${val(l.our_item)}" class="qs-in w-item" aria-label="Our item, line ${i + 1}"/>
        ${!l.our_item && l.remembered ? `<button type="button" class="qs-chip" data-remember="${i}" title="Last used by ${esc(l.remembered.lastUsedBy || "")}">Use ${esc(l.remembered.ourItem)} ${esc(l.remembered.ourUom || "")} · ${l.remembered.timesUsed}×</button>` : ""}` },
    { key: "description", label: "Our item description", text: (l) => l.calc?.ourDescription || l.description, cell: (l) => `<span class="qs-copy qs-desc" title="Click to copy">${esc(l.calc?.ourDescription || l.description || "")}</span>` },
    { key: "their_uom", label: "Competitor UOM", text: (l) => l.their_uom, cell: (l) => esc(l.their_uom || "—") },
    { key: "our_uom", label: "Our UOM", text: (l) => l.our_uom, cell: (l, i) => `<input data-f="our_uom" data-i="${i}" value="${val(l.our_uom)}" class="qs-in w-uom${l.our_uom && l.their_uom && String(l.our_uom).toUpperCase() !== String(l.their_uom).toUpperCase() ? " is-uom-diff" : ""}" aria-label="Our UOM, line ${i + 1}"/>` },
    { key: "qty", label: "Quantity", num: true, text: (l) => l.qty, cell: (l, i) => `<input data-f="qty" data-i="${i}" value="${val(l.qty)}" class="qs-in w-qty" aria-label="Quantity, line ${i + 1}"/>` },
    { key: "their_price", label: "Competitor item price", num: true, text: (l) => l.their_price, cell: (l) => (hasTag(l, "Blind") ? '<span class="qs-muted">Blind</span>' : money(l.their_price)) },
    { key: "their_ext", label: "Competitor extended price", num: true, text: () => "", cell: (l) => (hasTag(l, "Blind") ? "" : money(l.theirExtended)) },
    { key: "our_ext", label: "Our extended price", num: true, text: () => "", cell: (l) => money(l.ourExtended) },
    { key: "sell_price", label: "Our sell price", num: true, text: (l) => l.sell_price, cell: sellCell },
    { key: "save_pct", label: "Savings %", num: true, text: () => "", cell: (l) => savingsCell(l, true) },
    { key: "save_amt", label: "Savings $", num: true, text: () => "", cell: (l) => savingsCell(l, false) },
    { key: "customer_note", label: "Notes for customer", text: (l) => l.customer_note, cell: (l, i) => `<select data-f="customer_note" data-i="${i}" class="qs-in w-note" aria-label="Customer note, line ${i + 1}"><option value="">—</option>${state.options.notes.map((s) => `<option${l.customer_note === s ? " selected" : ""}>${esc(s)}</option>`).join("")}</select>` },
    { key: "cost", label: "Cost", num: true, text: () => "", cell: (l) => (l.calc ? `${money(l.calc.cost)}<div class="xr-src">${esc(l.calc.costSource || "")}</div>` : "—") },
    { key: "ext_cost", label: "Extended cost", num: true, text: () => "", cell: (l) => money(l.extendedCost) },
    { key: "margin", label: "Margin", num: true, text: () => "", cell: (l) => `<span class="${l.margin !== null && l.margin < 0 ? "qs-negative" : ""}">${pct(l.margin)}</span>` },
    { key: "target", label: "Target margin", num: true, text: () => "", cell: (l, i) => `<input data-f="target_margin" data-i="${i}" value="${l.target_margin === null || l.target_margin === undefined ? "" : +(l.target_margin * 100).toFixed(2)}" class="qs-in w-pct" inputmode="decimal" placeholder="%" aria-label="Target margin, line ${i + 1}"/>` },
    { key: "at_target", label: "Price at target margin", num: true, text: () => "", cell: (l, i) => (l.priceAtTarget !== null && l.priceState !== "locked" ? `<button type="button" class="qs-linkish" data-fill="target" data-i="${i}" title="Use this price">${money(l.priceAtTarget)}</button>` : money(l.priceAtTarget)) },
    { key: "method", label: "Pricing method", text: (l) => l.calc?.pricingMethod, cell: (l) => esc(l.calc?.pricingMethod || (l.calc ? "—" : "")) },
    { key: "status", label: "Mark as", text: (l) => l.line_status, cell: (l, i) => `<select data-f="line_status" data-i="${i}" class="qs-in w-status" aria-label="Mark line ${i + 1} as"><option value="">—</option>${state.options.statuses.map((s) => `<option${l.line_status === s ? " selected" : ""}>${esc(s)}</option>`).join("")}</select>` },
    { key: "tags", label: "Tags", text: (l) => [...(l.autoTags || []), ...(l.tags || [])].join(" "), cell: (l) => tagChips(l) },
  ];

  function tagChips(l) {
    return [...(l.autoTags || []), ...(l.tags || [])].map((t) => `<span class="qs-tag ${TAG_CLASS[t] || ""}" title="${esc(TAG_HELP[t] || "")}">${esc(t)}</span>`).join("");
  }

  // Three price states: open, yellow for a PPL price (a warning that can be overridden), locked for CTLGPKE (reviser only).
  function sellCell(l, i) {
    const locked = l.priceState === "locked" && isQuoter();
    const cls = l.priceState === "locked" ? " is-locked" : l.priceState === "ppl" ? " is-ppl" : "";
    const help = l.priceState === "locked" ? "CTLGPKE: the account price stays. Only the reviser can change it."
      : l.priceState === "ppl" ? "From a PPL: already established with the customer. Change it only with good reason."
        : l.prefilled ? "Pre-filled with the account's current price." : "";
    return `<span class="qs-sell${cls}" title="${esc(help)}">${l.priceState === "locked" ? ICON.lock : ""}<input data-f="sell_price" data-i="${i}" value="${l.sell_price === null || l.sell_price === undefined ? "" : val(Number(l.sell_price).toFixed(2))}" class="qs-in w-num" inputmode="decimal" placeholder="—" aria-label="Our sell price, line ${i + 1}"${locked ? " disabled" : ""}/></span>`;
  }

  function savingsCell(l, asPercent) {
    if (hasTag(l, "Blind") || l.savings === null || l.savings === undefined) return hasTag(l, "Blind") ? '<span class="qs-muted">hidden</span>' : "—";
    const theirPrice = Number(l.their_price);
    if (asPercent) return `<span class="${l.savings < 0 ? "qs-negative" : "qs-saves"}">${theirPrice ? pct(l.savings / theirPrice) : "—"}</span>`;
    const qty = Number(l.qty);
    return `<span class="${l.savings < 0 ? "qs-negative" : "qs-saves"}">${money(Number.isFinite(qty) && l.qty !== null ? l.savings * qty : l.savings)}</span>`;
  }

  function lineNumberCell(l, i) {
    const notes = Boolean(l.comment || l.customer_note);
    return `<div class="qs-lineno"><button type="button" class="qs-ins" data-ins="${i}" title="Insert a line above line ${i + 1}" aria-label="Insert a line above line ${i + 1}">+</button>
      <span>${i + 1}</span>${notes ? '<i class="qs-dot" title="This line has notes"></i>' : ""}${hasTag(l, "Blind") ? `<span class="qs-eye" title="Blind: the customer sees our price only">${ICON.eye}</span>` : ""}</div>`;
  }

  function rowClass(l) {
    const rowTag = ["Suggested alternative", "Item N/A", "Combo pack total", "Combo pack"].find((t) => hasTag(l, t));
    return [rowTag ? TAG_CLASS[rowTag] : "", l.calc ? "" : "is-unpriced"].filter(Boolean).join(" ");
  }

  function renderQuote(el) {
    const s = state.summary;
    const notesCount = lines.filter((l) => l.comment || l.customer_note).length;
    const remembered = lines.filter((l) => !l.our_item && l.remembered).length;
    const found = lines.filter((l) => l.calc).length;
    const matched = lines.filter((l) => l.our_item && l.our_uom && !l.line_status).length;
    el.innerHTML = `
      <div class="xr-cards qs-summary">
        <div class="xr-card"><strong>${money(s.competitorTotal)}</strong><span>Competitor total</span></div>
        <div class="xr-card"><strong>${money(s.ourTotal)}</strong><span>Our total</span></div>
        <div class="xr-card is-good"><strong>${money(s.savingsTotal)} · ${pct(s.savingsPct)}</strong><span>Customer savings</span></div>
        <div class="xr-card"><strong>${pct(s.margin)}</strong><span>Gross profit margin</span></div>
        <div class="xr-card${s.withSellPrice < s.priced ? " is-warn" : ""}"><strong>${s.withSellPrice} / ${s.priced}</strong><span>Priced lines with a sell price</span></div>
      </div>
      <section class="qs-panel qs-ws">
        <div class="qs-toolbar">
          ${PRICING_FILES.map((f) => {
            const info = state.pricingFiles[f.kind];
            return `<label class="qs-upload${info ? " is-done" : ""}" title="${esc(f.hint)}${info ? ` · ${esc(info.fileName)}, ${Number(info.rows).toLocaleString()} rows` : ""}">
              <input type="file" accept=".xlsx,.xls,.csv" data-upload="${f.kind}" class="visually-hidden"/>
              <i aria-hidden="true"></i>${esc(f.label)} <span class="qs-muted">${info ? "uploaded" : "waiting"}</span></label>`;
          }).join("")}
          <button type="button" class="settings-save-button" id="qs-run">Run cross-reference</button>
          <span class="qs-muted">${found} of ${matched} matched lines found in the pricing files</span>
          <span class="qs-spacer"></span>
          <button type="button" class="secondary-button${searchOpen ? " is-on" : ""}" id="qs-search" title="Ctrl+G">Search columns</button>
          <button type="button" class="secondary-button${preview === "customer" ? " is-on" : ""}" data-preview="customer">Preview customer file</button>
          <button type="button" class="secondary-button${preview === "loadform" ? " is-on" : ""}" data-preview="loadform">Preview load form</button>
        </div>
        ${state.costingHeaders.length ? `<label class="xr-cost qs-costcol">Costing report column used for cost <select id="qs-cost-column">
          ${state.costingHeaders.map((h) => `<option value="${esc(h)}"${h === state.costColumn ? " selected" : ""}>${esc(h)}</option>`).join("")}
          <option value=""${state.costColumn === "" ? " selected" : ""}>Don't use the costing report</option></select></label>` : ""}
        <div class="qs-toolbar qs-linetools" role="toolbar" aria-label="Line tools">
          <span class="qs-muted">${selected.size ? `${selected.size} selected` : "Select lines to use these tools"}</span>
          <button type="button" class="secondary-button" data-tool="add">Add line</button>
          <button type="button" class="secondary-button" data-tool="remove">Remove line</button>
          <button type="button" class="secondary-button" data-tool="alt" title="Copy the selected line below it as a suggested alternative">Suggested alternative</button>
          <button type="button" class="secondary-button" data-tool="rerun" title="Paste this item's rows from the pricing files so the cross-reference can price it">Re-run cross-reference</button>
          <button type="button" class="secondary-button" data-tool="combo">Combo pack</button>
          <button type="button" class="secondary-button" data-tool="calc">Margin calculator</button>
          ${remembered ? `<button type="button" class="secondary-button" id="qs-use-all">Use all remembered (${remembered})</button>` : ""}
          <span class="qs-spacer"></span>
          <button type="button" class="secondary-button" data-tool="blind" title="The customer sees only item, description, UOM, count and price">Blind</button>
          <button type="button" class="secondary-button" data-tool="note">Note</button>
        </div>
        <div class="qs-tabs" role="tablist">
          <button type="button" role="tab" data-tab="lines" aria-selected="${tab === "lines"}" class="${tab === "lines" ? "is-on" : ""}">Lines <span class="qs-muted">${lines.length}</span></button>
          <button type="button" role="tab" data-tab="notes" aria-selected="${tab === "notes"}" class="${tab === "notes" ? "is-on" : ""}">Notes <span class="qs-muted">${notesCount}</span></button>
        </div>
        <div class="qs-ws-body${preview ? " has-preview" : ""}${previewFull ? " is-full" : ""}">
          <div class="qs-ws-main">${tab === "lines" ? gridHtml() : notesHtml()}</div>
          ${preview ? previewHtml() : ""}
        </div>
        <div class="qs-actions"><button type="button" class="secondary-button" data-save>Save</button>
          <button type="button" class="settings-save-button" data-goto="5">Pricing done · review</button>
          <span class="qs-muted">Prices save as you go. Suggested alternatives are left out of the totals.</span></div>
      </section>
      ${dialogsHtml()}`;
  }

  function gridHtml() {
    if (!lines.length) return '<p class="qs-muted">No lines yet. Go back to Read & verify, or use Add line.</p>';
    const head = COLUMNS.map((c) => `<th scope="col" class="${c.pin ? `pin pin-${c.pin}` : ""}${c.num ? " num" : ""}">${esc(c.label)}</th>`).join("");
    const filterRow = searchOpen ? `<tr class="qs-filter-row"><th class="pin pin-1"></th><th class="pin pin-2"></th>${COLUMNS.map((c) => `<th class="${c.pin ? `pin pin-${c.pin}` : ""}">${c.text(lines[0]) === "" && c.key !== "tags" ? "" : `<input data-filter="${c.key}" value="${val(filters[c.key])}" class="qs-in" placeholder="Search" aria-label="Search ${esc(c.label)}"/>`}</th>`).join("")}</tr>` : "";
    const rows = lines.map((l, i) => `<tr class="${rowClass(l)}${selected.has(i) ? " is-selected" : ""}" data-row="${i}">
        <td class="pin pin-1"><input type="checkbox" data-sel="${i}" aria-label="Select line ${i + 1}"${selected.has(i) ? " checked" : ""}/></td>
        <td class="pin pin-2">${lineNumberCell(l, i)}</td>
        ${COLUMNS.map((c) => `<td class="${c.pin ? `pin pin-${c.pin}` : ""}${c.num ? " num" : ""}">${c.cell(l, i)}</td>`).join("")}</tr>`).join("");
    const s = state.summary;
    const totals = `<tr class="qs-totals"><td class="pin pin-1"></td><td class="pin pin-2"></td><td class="pin pin-3">Totals</td><td class="pin pin-4"></td>
      ${COLUMNS.slice(2).map((c) => `<td class="${c.num ? "num" : ""}">${{
        their_ext: money(s.competitorTotal), our_ext: money(s.ourTotal), save_amt: `<span class="qs-saves">${money(s.savingsTotal)}</span>`,
        save_pct: `<span class="qs-saves">${pct(s.savingsPct)}</span>`, ext_cost: money(s.costTotal), margin: pct(s.margin),
      }[c.key] || ""}</td>`).join("")}</tr>`;
    return `<div class="qs-grid-wrap"><table class="qs-grid"><thead><tr><th scope="col" class="pin pin-1"><span class="visually-hidden">Select</span></th><th scope="col" class="pin pin-2">Line</th>${head}</tr>${filterRow}</thead>
      <tbody>${rows}</tbody><tfoot>${totals}</tfoot></table></div>`;
  }

  // Hides rows that don't match the column searches (Ctrl+G).
  function applyFilters() {
    const active = Object.entries(filters).filter(([, v]) => v && v.trim());
    for (const row of view.querySelectorAll(".qs-grid tbody tr[data-row]")) {
      const l = lines[Number(row.dataset.row)];
      const show = active.every(([key, value]) => {
        const col = COLUMNS.find((c) => c.key === key);
        return String(col?.text(l) ?? "").toLowerCase().includes(value.trim().toLowerCase());
      });
      row.hidden = !show;
    }
  }

  function notesHtml() {
    const items = [];
    lines.forEach((l, i) => {
      if (l.customer_note) items.push({ i, type: "Customer note", tone: "success", text: l.customer_note });
      if (l.comment) items.push({ i, type: "Reviewer note", tone: "info", text: l.comment });
      if (hasTag(l, "Look at this") && !l.comment) items.push({ i, type: "Reviewer note", tone: "info", text: "Look at this line." });
    });
    if (!items.length) return '<p class="qs-muted">No notes yet. Select a line and choose Note to add one.</p>';
    return `<ul class="qs-feed">${items.map((n) => `<li><button type="button" class="qs-chip qs-goto" data-jump="${n.i}">Line ${n.i + 1}</button>
      <span class="status-pill status-pill--${n.tone}">${n.type}</span><p>${esc(n.text)}</p></li>`).join("")}</ul>`;
  }

  // ---------------------------------------------------------------- previews

  const LOAD_FORM_SKIP = (l) => !l.our_item || !l.our_uom || l.line_status || hasTag(l, "Item N/A") || hasTag(l, "Pack Ship") || l.sell_price === null || l.sell_price === undefined;

  function previewHtml() {
    const head = `<div class="qs-preview-head"><div class="qs-tabs">
        <button type="button" data-preview="customer" class="${preview === "customer" ? "is-on" : ""}">Customer file</button>
        <button type="button" data-preview="loadform" class="${preview === "loadform" ? "is-on" : ""}">Load form</button></div>
      <span><button type="button" class="secondary-button" id="qs-full">${previewFull ? "Side panel" : "Full screen"}</button>
      <button type="button" class="qs-x" id="qs-close-preview" aria-label="Close preview">×</button></span></div>`;
    return `<aside class="qs-preview-panel" aria-label="Preview">${head}${preview === "customer" ? customerPreview() : loadFormPreview()}</aside>`;
  }

  function customerPreview() {
    const s = state.summary;
    const rows = lines.map((l, i) => {
      const status = l.line_status;
      const blind = hasTag(l, "Blind");
      const alt = hasTag(l, "Suggested alternative");
      const ours = status ? `<span class="qs-muted">${esc(status)}</span>` : hasTag(l, "Item N/A") ? "N/A" : esc(l.our_item || "");
      return `<tr class="${alt ? "t-alt" : ""}"><td>${i + 1}</td><td>${alt ? '<span class="qs-tag t-alt">Suggested alternative</span><br/>' : ""}<b>${ours}</b><div class="qs-muted">${esc(l.calc?.ourDescription || l.description || "")}</div></td>
        <td>${blind ? "" : esc(l.their_item || "")}</td><td class="num">${val(l.qty)} ${esc(l.our_uom || l.their_uom || "")}</td>
        <td class="num">${blind || status ? "" : money(l.their_price)}</td><td class="num"><b>${status ? "" : money(l.sell_price)}</b></td>
        <td class="num qs-saves">${blind || status || l.savings === null ? "" : pct(Number(l.their_price) ? l.savings / Number(l.their_price) : null)}</td></tr>`;
    }).join("");
    return `<div class="qs-preview-body">
      <div class="xr-cards"><div class="xr-card is-good"><strong>${money(s.savingsTotal)}</strong><span>Total savings · ${pct(s.savingsPct)}</span></div>
        <div class="xr-card"><strong>${money(s.ourTotal)}</strong><span>Our total</span></div><div class="xr-card"><strong>${money(s.competitorTotal)}</strong><span>Their total today</span></div></div>
      <table class="qs-table qs-mini"><thead><tr><th>#</th><th>Our item</th><th>Your item</th><th class="num">Qty</th><th class="num">Your price</th><th class="num">Our price</th><th class="num">Save</th></tr></thead><tbody>${rows}</tbody></table>
      <p class="qs-muted">Blind lines show our price only. Cost, margin, tags and reviewer notes never reach the customer.</p>
      ${state.customerFileUrl ? `<a class="secondary-button" href="${esc(state.customerFileUrl)}" target="_blank" rel="noopener">Open the customer PDF ↗</a>` : ""}
    </div>`;
  }

  function loadFormPreview() {
    const seen = new Set();
    const rows = [];
    lines.forEach((l) => {
      if (LOAD_FORM_SKIP(l)) return;
      const key = `${l.our_item}|${l.our_uom}`.toUpperCase();
      if (seen.has(key)) return;
      seen.add(key);
      rows.push(l);
    });
    const diff = lines.map((l, i) => ({ l, i })).filter(({ l }) => l.our_uom && l.their_uom && String(l.our_uom).toUpperCase() !== String(l.their_uom).toUpperCase());
    const skipped = lines.filter((l) => l.our_item && LOAD_FORM_SKIP(l)).length;
    return `<div class="qs-preview-body">
      <p class="request-feedback is-info">Prototype preview: our item, our UOM and our price only. The load form always uses the UOM in our system.</p>
      <table class="qs-table qs-mini"><thead><tr><th>Our item</th><th>Our UOM</th><th class="num">Our price</th></tr></thead>
      <tbody>${rows.map((l) => `<tr><td class="qs-code">${esc(String(l.our_item).toUpperCase())}</td><td>${esc(String(l.our_uom).toUpperCase())}</td><td class="num">${money(l.sell_price)}</td></tr>`).join("") || '<tr><td colspan="3" class="qs-muted">No lines are ready yet: each needs our item, our UOM and a sell price.</td></tr>'}</tbody></table>
      ${skipped ? `<p class="qs-muted">${skipped} line${skipped === 1 ? " is" : "s are"} left out: Pack Ship, N/A, marked lines or no sell price.</p>` : ""}
      ${diff.length ? `<h4 class="qs-h">UOM differs from the customer's</h4><table class="qs-table qs-mini"><thead><tr><th>Line</th><th>Load form</th><th>Customer's UOM</th></tr></thead>
        <tbody>${diff.map(({ l, i }) => `<tr><td>${i + 1}</td><td>${esc(String(l.our_uom).toUpperCase())}</td><td>${esc(l.their_uom)}</td></tr>`).join("")}</tbody></table>` : ""}
    </div>`;
  }

  // ---------------------------------------------------------------- dialogs for the line tools

  function dialogsHtml() {
    return `
      <dialog class="qs-dialog" id="qs-calc-dialog" aria-labelledby="qs-calc-title"><form method="dialog" id="qs-calc-form">
        <h3 id="qs-calc-title" class="qs-h">Margin calculator</h3>
        <p class="section-description" id="qs-calc-line"></p>
        <div class="qs-two"><label>Cost<input name="cost" readonly/></label><label>Competitor price<input name="their" readonly/></label></div>
        <div class="qs-two"><label>Price<input name="price" inputmode="decimal"/></label><label>Margin %<input name="margin" inputmode="decimal"/></label></div>
        <p class="qs-muted" id="qs-calc-saves"></p>
        <div class="qs-actions"><button type="submit" class="settings-save-button" value="apply">Use this price</button><button type="submit" class="secondary-button" value="cancel" formnovalidate>Close</button></div>
      </form></dialog>
      <dialog class="qs-dialog" id="qs-note-dialog" aria-labelledby="qs-note-title"><form method="dialog" id="qs-note-form">
        <h3 id="qs-note-title" class="qs-h">Note</h3>
        <p class="section-description" id="qs-note-line"></p>
        <label>Note for the reviser (internal)<textarea name="comment" rows="3" class="qs-note"></textarea></label>
        <label>Note for the customer<select name="customer_note"><option value="">—</option>${state.options.notes.map((n) => `<option>${esc(n)}</option>`).join("")}</select></label>
        <label class="qs-check"><input type="checkbox" name="look"/> Ask the reviser to look at this line</label>
        <div class="qs-actions"><button type="submit" class="settings-save-button" value="apply">Save note</button><button type="submit" class="secondary-button" value="cancel" formnovalidate>Cancel</button></div>
      </form></dialog>
      <dialog class="qs-dialog" id="qs-rerun-dialog" aria-labelledby="qs-rerun-title"><form method="dialog" id="qs-rerun-form">
        <h3 id="qs-rerun-title" class="qs-h">Re-run the cross-reference for one item</h3>
        <p class="section-description" id="qs-rerun-line">Copy this item's row from each pricing source and paste it here. No headers needed.</p>
        <label>1. House account pricing<textarea name="house" rows="2" class="qs-note" placeholder="Paste the row"></textarea></label>
        <label>2. Costing report<textarea name="costing" rows="2" class="qs-note" placeholder="Paste the row"></textarea></label>
        <label>3. Customer account pricing<textarea name="account" rows="2" class="qs-note" placeholder="Paste the row"></textarea></label>
        <div class="qs-actions"><button type="submit" class="settings-save-button" value="apply">Add rows and re-run</button><button type="submit" class="secondary-button" value="cancel" formnovalidate>Cancel</button></div>
      </form></dialog>`;
  }

  function firstSelected() {
    const i = [...selected].sort((a, b) => a - b)[0];
    if (i === undefined) { message("Select a line first.", "is-error"); return null; }
    return i;
  }

  function openCalc() {
    const i = firstSelected(); if (i === null) return;
    const l = lines[i];
    const d = view.querySelector("#qs-calc-dialog");
    const f = d.querySelector("form");
    d.dataset.i = i;
    view.querySelector("#qs-calc-line").textContent = `Line ${i + 1} · ${l.our_item || l.their_item || ""}`;
    f.cost.value = l.calc?.cost ?? "";
    f.their.value = l.their_price ?? "";
    f.price.value = l.sell_price ?? "";
    f.margin.value = l.margin === null || l.margin === undefined ? "" : (l.margin * 100).toFixed(1);
    calcSaves(f);
    d.showModal();
  }

  function calcSaves(f) {
    const price = numIn(f.price.value);
    const their = numIn(f.their.value);
    view.querySelector("#qs-calc-saves").textContent = price !== null && their ? `The customer saves ${money(their - price)} per unit (${pct((their - price) / their)}).` : "";
  }

  function openNote() {
    const i = firstSelected(); if (i === null) return;
    const l = lines[i];
    const d = view.querySelector("#qs-note-dialog");
    const f = d.querySelector("form");
    d.dataset.i = i;
    view.querySelector("#qs-note-line").textContent = `Line ${i + 1} · ${l.our_item || l.their_item || ""}`;
    f.comment.value = l.comment || "";
    f.customer_note.value = l.customer_note || "";
    f.look.checked = (l.tags || []).includes("Look at this");
    d.showModal();
  }

  function toggleTag(tag) {
    if (!selected.size) { message("Select a line first.", "is-error"); return; }
    const on = ![...selected].every((i) => (lines[i].tags || []).includes(tag));
    for (const i of selected) {
      const l = lines[i];
      l.tags = (l.tags || []).filter((t) => t !== tag);
      if (on) l.tags.push(tag);
    }
    run(async () => { setState(await saveLines()); message(`${tag} ${on ? "added to" : "removed from"} ${selected.size} line${selected.size === 1 ? "" : "s"}.`, "is-success"); });
  }

  function lineTool(tool) {
    const sorted = [...selected].sort((a, b) => a - b);
    if (tool === "add") {
      const at = sorted.length ? sorted[sorted.length - 1] + 1 : lines.length;
      lines.splice(at, 0, { id: null, confirmed: true, tags: [] });
      selected = new Set([at]);
      return run(async () => setState(await saveLines()));
    }
    if (tool === "remove") {
      if (!sorted.length) return message("Select a line first.", "is-error");
      for (const i of sorted.reverse()) lines.splice(i, 1);
      selected = new Set();
      return run(async () => { setState(await saveLines()); message("Removed.", "is-success"); });
    }
    if (tool === "alt") {
      if (!sorted.length) return message("Select a line first.", "is-error");
      for (const i of sorted.reverse()) {
        const l = lines[i];
        lines.splice(i + 1, 0, { id: null, confirmed: true, their_item: l.their_item, description: l.description, qty: l.qty, their_uom: l.their_uom,
          their_price: l.their_price, their_extended: l.their_extended, file_id: l.file_id, customer_note: "*Suggested Alternative", tags: ["Suggested alternative"] });
      }
      selected = new Set();
      return run(async () => { setState(await saveLines()); message("Suggested alternative added below. Enter our item, then use Re-run cross-reference if it isn't in the pricing files.", "is-success"); });
    }
    if (tool === "combo") return toggleTag("Combo pack");
    if (tool === "blind") return toggleTag("Blind");
    if (tool === "calc") return openCalc();
    if (tool === "note") return openNote();
    if (tool === "rerun") {
      const i = firstSelected(); if (i === null) return undefined;
      const d = view.querySelector("#qs-rerun-dialog");
      d.dataset.i = i;
      view.querySelector("#qs-rerun-line").textContent = `Line ${i + 1} · ${lines[i].our_item || "enter our item first"}. Copy this item's row from each pricing source and paste it here. No headers needed.`;
      return d.showModal();
    }
    return undefined;
  }

  // ---------------------------------------------------------------- step 3: review & submit

  function renderSubmit(el) {
    const s = state.summary;
    const missing = lines.filter((l) => l.calc && (l.sell_price === null || l.sell_price === "")).length;
    const issues = [
      missing && `${missing} priced line${missing === 1 ? " has" : "s have"} no sell price`,
      s.negative && `${s.negative} line${s.negative === 1 ? " is" : "s are"} below cost`,
      s.lookAt && `${s.lookAt} line${s.lookAt === 1 ? " is" : "s are"} flagged "Look at this"`,
      s.couldntQuoteSection && `${s.naCount} items N/A: they'll move to "Items we couldn't quote" on the customer file`,
    ].filter(Boolean);
    const canSubmit = ["Assigned", "Returned to quoter", "In progress"].includes(state.quote.status);
    el.innerHTML = `
      <div class="xr-cards">
        <div class="xr-card"><strong>${s.lines}</strong><span>Lines</span></div>
        <div class="xr-card"><strong>${money(s.ourTotal)}</strong><span>Our total</span></div>
        <div class="xr-card is-good"><strong>${money(s.savingsTotal)} · ${pct(s.savingsPct)}</strong><span>Customer savings</span></div>
        <div class="xr-card"><strong>${money(s.gp)}</strong><span>Gross profit</span></div>
        <div class="xr-card"><strong>${pct(s.margin)}</strong><span>Margin</span></div>
      </div>
      <section class="qs-panel">
        <h3 class="qs-h">Before you submit</h3>
        ${issues.length ? `<ul class="qs-issues">${issues.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : '<p class="request-feedback is-success">Nothing flagged.</p>'}
        <h3 class="qs-h">Files</h3>
        <div class="qs-exports">
          ${state.customerFileUrl ? `<a class="secondary-button" href="${esc(state.customerFileUrl)}" target="_blank" rel="noopener">Customer PDF ↗</a>` : ""}
          <a class="secondary-button" href="/api/qs/${state.quote.id}/export/customer">Customer file (Excel)</a>
          <a class="secondary-button" href="/api/qs/${state.quote.id}/export/internal">Internal file</a>
          <a class="secondary-button" href="/api/qs/${state.quote.id}/export/favorites">Favorites list</a>
          <button type="button" class="secondary-button" id="qs-load-form">Load form…</button>
        </div>
        <h3 class="qs-h">Note for the reviser</h3>
        <label class="visually-hidden" for="qs-note">Note for the reviser</label>
        <textarea id="qs-note" class="qs-note" rows="3" placeholder="Anything the reviser should know"></textarea>
        <div class="qs-actions"><button type="button" class="settings-save-button" id="qs-submit" ${canSubmit ? "" : "disabled"}>Submit for revision</button>
          <span class="qs-muted">${canSubmit ? "Sends the quote to the revision log." : `This quote is ${esc(state.quote.status)}.`}</span></div>
      </section>
      <dialog class="qs-dialog" id="qs-lf-dialog" aria-labelledby="qs-lf-title">
        <form method="dialog" id="qs-lf-form">
          <h3 id="qs-lf-title" class="qs-h">Load form details</h3>
          <p class="section-description">Pack Ship, N/A and lines without a sell price are left out automatically.</p>
          <label>Contract number (PPL)<input name="contractNumber" required value="${val(state.quote.ppl)}"/></label>
          <label>Description<input name="description" value="${val([state.quote.accountNumber, state.quote.accountName].filter(Boolean).join(" - "))}"/></label>
          <div class="qs-two"><label>Start date<input name="startDate" type="date" required value="${new Date().toISOString().slice(0, 10)}"/></label><label>End date<input name="endDate" type="date" required/></label></div>
          <div class="qs-two"><label>Contract type<input name="contractType" required value="MASTER PPL"/></label><label>Classification<input name="classification" required value="M"/></label></div>
          <label>Contract owner<input name="contractOwner" required value=""/></label>
          <p class="request-feedback" id="qs-lf-status" role="status"></p>
          <div class="qs-actions"><button type="submit" class="settings-save-button" value="create">Create load form</button><button type="button" class="secondary-button" id="qs-lf-cancel">Cancel</button></div>
        </form>
      </dialog>`;
  }

  // ---------------------------------------------------------------- events

  view.addEventListener("click", (event) => {
    const copy = event.target.closest(".qs-copy");
    if (copy && navigator.clipboard) {
      navigator.clipboard.writeText(copy.textContent.trim()).then(() => message(`Copied ${copy.textContent.trim()}`, "is-success")).catch(() => {});
      return undefined;
    }
    const t = event.target.closest("button, [data-select]");
    if (!t || !state) return undefined;
    const id = state.quote.id;
    if (t.id === "qs-details") { detailsOpen = !detailsOpen; return render(); }
    if (t.dataset.stage) return run(async () => { await saveLines(); await goTo(Number(t.dataset.stage)); });
    if (t.dataset.goto) return run(async () => { await saveLines(); await goTo(Number(t.dataset.goto)); }, "Saving…");
    if (t.dataset.select) { selectedFileId = t.dataset.select; return render(); }
    if (t.dataset.extract) return run(async () => {
      await saveLines();
      const result = await api(`/api/qs/${id}/files/${t.dataset.extract}/extract`, { method: "POST" });
      selectedFileId = t.dataset.extract;
      setState(result);
      const x = result.extraction;
      message(`${x.fileName}: ${x.found} lines read with ${x.engine}${x.needsReview ? `, ${x.needsReview} flagged` : ""}${x.totalsMatch ? ", and they add up to the document's total" : ""}.${x.warnings.length ? ` ${x.warnings.join(" ")}` : ""}`, x.found ? "is-success" : "is-error");
    }, "Reading the file… photos can take up to a minute the first time.");
    if (t.dataset.archive || t.dataset.unarchive) return run(async () => setState(await api(`/api/qs/${id}/files/${t.dataset.archive || t.dataset.unarchive}/archive`, json("POST", { archived: Boolean(t.dataset.archive) }))));
    if (t.id === "qs-add") return run(async () => {
      const input = view.querySelector("#qs-add-file");
      if (!input.files.length) throw new Error("Choose a file first.");
      const body = new FormData(); body.append("file", input.files[0]);
      setState(await api(`/api/qs/${id}/files`, { method: "POST", body }));
    }, "Saving the file…");
    if (t.id === "qs-confirm-all") { lines.forEach((l) => { l.confirmed = true; }); return render(); }
    if (t.id === "qs-add-line") { lines.push({ id: null, confirmed: false, tags: [] }); return render(); }
    if (t.dataset.remove) { lines.splice(Number(t.dataset.remove), 1); return render(); }
    if (t.dataset.remember) { const l = lines[Number(t.dataset.remember)]; l.our_item = l.remembered.ourItem; l.our_uom = l.remembered.ourUom; return run(async () => setState(await saveLines())); }
    if (t.id === "qs-use-all") { lines.forEach((l) => { if (!l.our_item && l.remembered) { l.our_item = l.remembered.ourItem; l.our_uom = l.remembered.ourUom; } }); return run(async () => setState(await saveLines())); }
    if (t.dataset.save !== undefined) return run(async () => { setState(await saveLines()); message("Saved.", "is-success"); }, "Saving…");
    if (t.id === "qs-run") return run(async () => {
      setState(await saveLines());
      const found = lines.filter((l) => l.calc).length;
      message(`Cross-reference ran: ${found} of ${lines.filter((l) => l.our_item && l.our_uom && !l.line_status).length} matched lines found in the pricing files.`, "is-success");
    }, "Running the cross-reference…");
    if (t.dataset.ins !== undefined) { const at = Number(t.dataset.ins); lines.splice(at, 0, { id: null, confirmed: true, tags: [] }); selected = new Set([at]); return run(async () => setState(await saveLines())); }
    if (t.dataset.tool) return lineTool(t.dataset.tool);
    if (t.dataset.tab) { tab = t.dataset.tab; return render(); }
    if (t.dataset.jump !== undefined) { tab = "lines"; selected = new Set([Number(t.dataset.jump)]); render(); view.querySelector(`tr[data-row="${t.dataset.jump}"]`)?.scrollIntoView({ block: "center" }); return undefined; }
    if (t.id === "qs-search") { searchOpen = !searchOpen; if (!searchOpen) filters = {}; render(); view.querySelector("[data-filter]")?.focus(); return undefined; }
    if (t.dataset.preview) { preview = preview === t.dataset.preview && !t.closest(".qs-preview-panel") ? null : t.dataset.preview; return render(); }
    if (t.id === "qs-full") { previewFull = !previewFull; return render(); }
    if (t.id === "qs-close-preview") { preview = null; previewFull = false; return render(); }
    if (t.dataset.fill) {
      const l = lines[Number(t.dataset.i)];
      l.sell_price = { account: l.calc.accountPrice, target: l.priceAtTarget, blind: l.priceAt25Margin }[t.dataset.fill];
      return run(async () => setState(await saveLines()));
    }
    if (t.id === "qs-load-form") { view.querySelector("#qs-lf-dialog").showModal(); return undefined; }
    if (t.id === "qs-lf-cancel") { view.querySelector("#qs-lf-dialog").close(); return undefined; }
    if (t.id === "qs-submit") return run(async () => {
      const note = view.querySelector("#qs-note").value.trim();
      if (note) await api(`/api/quotes/${id}/comments`, json("POST", { body: note }));
      if (state.quote.status !== "In progress") await api(`/api/quotes/${id}/status`, json("POST", { status: "In progress" }));
      await api(`/api/quotes/${id}/status`, json("POST", { status: "In revision" }));
      await openQuote(id);
      message("Submitted. The quote is in the revision log.", "is-success");
    }, "Submitting…");
    return undefined;
  });

  view.addEventListener("change", (event) => {
    const t = event.target;
    if (t.id === "qs-show-archived") { showArchived = t.checked; render(); return; }
    if (t.id === "qs-cost-column") { run(async () => setState(await api(`/api/qs/${state.quote.id}/state`, json("PUT", { costColumn: t.value })))); return; }
    if (t.dataset.upload) {
      if (!t.files.length) return;
      const body = new FormData(); body.append("file", t.files[0]);
      run(async () => { setState(await api(`/api/qs/${state.quote.id}/pricing/${t.dataset.upload}`, { method: "POST", body })); message("Uploaded. The cross-reference has run on it.", "is-success"); }, "Uploading…");
      return;
    }
    if (t.dataset.sel !== undefined) {
      const i = Number(t.dataset.sel);
      if (t.checked) selected.add(i); else selected.delete(i);
      t.closest("tr")?.classList.toggle("is-selected", t.checked);
      const count = view.querySelector(".qs-linetools .qs-muted");
      if (count) count.textContent = selected.size ? `${selected.size} selected` : "Select lines to use these tools";
      return;
    }
    if (t.dataset.f === undefined) return;
    const l = lines[Number(t.dataset.i)];
    const f = t.dataset.f;
    if (f === "confirmed") l.confirmed = t.checked;
    else if (f === "target_margin") { const n = numIn(t.value); l.target_margin = n === null ? null : n / 100; }
    else if (["qty", "their_price", "their_extended", "sell_price"].includes(f)) l[f] = numIn(t.value);
    else l[f] = t.value;
    if (stepOf(state.stage) === 1) run(async () => setState(await saveLines())); // recalculate margins right away
    else if (f === "confirmed") render();
  });

  view.addEventListener("input", (event) => {
    const t = event.target;
    if (t.dataset.filter !== undefined) { filters[t.dataset.filter] = t.value; applyFilters(); return; }
    const form = t.closest("#qs-calc-form");
    if (!form) return;
    const cost = numIn(form.cost.value);
    if (t.name === "price") { const p = numIn(t.value); form.margin.value = p && cost !== null ? (((p - cost) / p) * 100).toFixed(1) : ""; }
    if (t.name === "margin") { const m = numIn(t.value); form.price.value = m !== null && m < 100 && cost !== null ? (Math.ceil((cost / (1 - m / 100)) * 100) / 100).toFixed(2) : ""; }
    calcSaves(form);
  });

  view.addEventListener("submit", (event) => {
    const form = event.target;
    if (form.id === "qs-calc-form" || form.id === "qs-note-form" || form.id === "qs-rerun-form") {
      const dialog = form.closest("dialog");
      if (event.submitter?.value !== "apply") return;
      const i = Number(dialog.dataset.i);
      const l = lines[i];
      if (form.id === "qs-calc-form") {
        event.preventDefault();
        if (l.priceState === "locked" && isQuoter()) { dialog.close(); message("This price is locked (CTLGPKE). Only the reviser can change it.", "is-error"); return; }
        const price = numIn(form.price.value);
        if (price === null) return;
        l.sell_price = price;
        dialog.close();
        run(async () => { setState(await saveLines()); message(`Line ${i + 1} priced at ${money(price)}.`, "is-success"); });
      } else if (form.id === "qs-note-form") {
        event.preventDefault();
        l.comment = form.comment.value.trim() || null;
        l.customer_note = form.customer_note.value || null;
        l.tags = (l.tags || []).filter((tag) => tag !== "Look at this");
        if (form.look.checked) l.tags.push("Look at this");
        dialog.close();
        run(async () => { setState(await saveLines()); message(`Note saved on line ${i + 1}.`, "is-success"); });
      } else {
        event.preventDefault();
        const pasted = ["house", "costing", "account"].map((kind) => ({ kind, text: form[kind].value.trim() })).filter((p) => p.text);
        dialog.close();
        if (!pasted.length) { message("Paste at least one row.", "is-error"); return; }
        run(async () => {
          let next = null;
          for (const p of pasted) next = await api(`/api/qs/${state.quote.id}/pricing/${p.kind}/rows`, json("POST", { text: p.text }));
          setState(next);
          message(lines[i]?.calc ? `Line ${i + 1} is priced from the pasted rows.` : `Rows added. Line ${i + 1} still isn't found: check that our item and UOM match the pasted rows.`, lines[i]?.calc ? "is-success" : "is-error");
        }, "Adding rows and re-running…");
      }
      return;
    }
    if (form.id !== "qs-lf-form") return;
    event.preventDefault();
    const status = form.querySelector("#qs-lf-status");
    const body = Object.fromEntries(new FormData(form).entries());
    run(async () => {
      const response = await fetch(`/api/qs/${state.quote.id}/export/load-form`, json("POST", body));
      if (!response.ok) { const data = await response.json().catch(() => ({})); throw new Error(data.error || "The load form couldn't be created."); }
      const blob = await response.blob();
      const name = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") || "")?.[1] || "Load Form.csv";
      const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: name });
      document.body.append(link); link.click(); link.remove();
      form.closest("dialog").close();
      message(`Load form created: ${name}`, "is-success");
    });
    status.textContent = "";
  });

  // Ctrl+G opens a search box at the top of every column.
  document.addEventListener("keydown", (event) => {
    if (!state || stepOf(state.stage) !== 1 || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "g") return;
    event.preventDefault();
    searchOpen = true;
    tab = "lines";
    render();
    view.querySelector("[data-filter]")?.focus();
  });

  // ---------------------------------------------------------------- choosing a quote

  async function openQuote(id) {
    view.innerHTML = '<p class="request-feedback">Loading…</p>';
    try {
      selected = new Set(); filters = {}; searchOpen = false;
      setState(await api(`/api/qs/${encodeURIComponent(id)}`));
      history.replaceState(null, "", `?id=${encodeURIComponent(id)}`);
      picker.value = id;
    } catch (error) {
      view.innerHTML = `<p class="request-feedback is-error">${esc(error.message)}</p>`;
    }
  }

  const quotes = window.__workspaceQuotes || [];
  picker.innerHTML = `<option value="">Choose a quote…</option>${quotes.map((q) => `<option value="${esc(q.databaseId)}">${esc(q.id)} · ${esc(q.companyName || q.accountName || "")} · ${esc(q.status)}</option>`).join("")}`;
  picker.addEventListener("change", () => { if (picker.value) openQuote(picker.value); });
  const fromUrl = new URLSearchParams(window.location.search).get("id");
  if (fromUrl) openQuote(fromUrl);
  else view.innerHTML = '<p class="empty-items">Choose a quote to start. Its files are saved with it and can be opened at any stage.</p>';
}

document.addEventListener("workspace:ready", initializeQuoteStages);
if (document.body.dataset.workspaceReady === "true") initializeQuoteStages();
