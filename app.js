/* ===========================================================================
 *  DTCO 4.x Simulator — generic flow engine
 *  ---------------------------------------------------------------------------
 *  This file is a STATE-MACHINE INTERPRETER ONLY. It deliberately contains no
 *  screen wording, no menu structure and no flow logic. All of that lives in
 *  flow.yaml. To change what the unit says or does, edit flow.yaml — not here.
 *  The only reason to touch this file is to add a brand-new node *type* to the
 *  generic vocabulary (and document it in flow.yaml's header).
 * ======================================================================== */

(() => {
  "use strict";

  // ---- DOM handles --------------------------------------------------------
  const screenEl = document.getElementById("screen-text");
  const slot1El  = document.getElementById("slot-1");
  const slot1St  = document.getElementById("slot-1-state");
  const slot2El  = document.getElementById("slot-2");
  const slot2St  = document.getElementById("slot-2-state");
  const loaderEl = document.getElementById("loader");
  const loaderMsg = document.getElementById("loader-msg");
  const fileInput = document.getElementById("yaml-file");
  const resetBtn  = document.getElementById("reset");
  const dbgNode   = document.getElementById("dbg-node");
  const dbgCountry= document.getElementById("dbg-country");
  const dbgBlocks = document.getElementById("dbg-blocks");
  const dbgNow    = document.getElementById("dbg-now");
  const dbgWd     = document.getElementById("dbg-wd");
  const gapD      = document.getElementById("gap-d");
  const gapH      = document.getElementById("gap-h");
  const gapM      = document.getElementById("gap-m");
  const screenBox = document.getElementById("screen");
  const printerEl = document.querySelector(".printer");
  const eggMenu   = document.getElementById("egg-menu");
  const eggOpts   = document.getElementById("egg-opts");
  const eggClose  = document.getElementById("egg-close");

  // ---- Engine state -------------------------------------------------------
  let flow = null;        // parsed YAML
  let ctx = {};           // runtime context variables
  let nodeId = null;      // current node id
  let ui = {};            // transient per-node widget state
  let cardIn = false;     // driver-1 card present?
  let cardIn2 = false;    // driver-2 card present?
  let eggGlitch = false;  // easter-egg "Dowsett" mode — freezes + scrambles screen
  let eggTimer = null;    // glitch scramble timer
  let printerClicks = 0;  // hidden-menu trigger counter
  let printerTimer = null;
  let splashTimer = null;
  let blinkTimer = null;  // flashes the active manual-entry field
  let currentGapMin = 0;  // "time since card removed" (minutes), trainer-set

  // =========================================================================
  //  Loading flow.yaml (fetch, with a file-picker fallback for file://)
  // =========================================================================
  async function loadFlow() {
    try {
      const res = await fetch("flow.yaml", { cache: "no-store" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      startFlow(jsyaml.load(await res.text()));
      loaderEl.hidden = true;
    } catch (err) {
      loaderEl.hidden = false;
      loaderMsg.innerHTML =
        "Could not fetch <code>flow.yaml</code> (" + String(err.message || err) +
        "). This is normal when opening via <code>file://</code> — pick the file manually:";
    }
  }

  fileInput.addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        startFlow(jsyaml.load(reader.result));
        loaderEl.hidden = true;
      } catch (err) {
        loaderMsg.textContent = "Failed to parse YAML: " + err.message;
      }
    };
    reader.readAsText(file);
  });

  resetBtn.addEventListener("click", () => { clearTrace(); loadFlow(); });

  // =========================================================================
  //  Flow lifecycle
  // =========================================================================
  function startFlow(parsed) {
    flow = parsed;
    const c = flow.meta && flow.meta.clock;
    currentGapMin = (c && Number(c.default_gap_min)) || currentGapMin || 0;
    syncGapInputs();
    resetFlow();
  }

  // Reset context to the YAML defaults, recompute the clock, and go to start.
  function resetFlow() {
    ctx = deepClone(flow.context || {});
    computeClock(currentGapMin);
    updateClockReadout();
    cardIn = false;
    cardIn2 = false;
    stopGlitch();              // clear the easter-egg gag on any reset
    closeEggMenu();
    updateSlot();
    enterNode(flow.start);
  }

  // Fill the time context vars named in meta.clock from the real wall clock
  // minus the configured gap. base_date is midnight of the withdrawal day, so
  // the existing minutes-since-base_date model keeps working unchanged.
  function computeClock(gapMin) {
    const c = flow.meta && flow.meta.clock;
    if (!c) return;
    const now = new Date(); now.setSeconds(0, 0);
    const wd  = new Date(now.getTime() - gapMin * 60000);
    const base = new Date(wd.getFullYear(), wd.getMonth(), wd.getDate());
    const toMin = (d) => Math.round((d - base) / 60000);
    if (c.base_date)  ctx[c.base_date]  = `${base.getFullYear()}-${pad(base.getMonth() + 1)}-${pad(base.getDate())}`;
    if (c.withdrawal) ctx[c.withdrawal] = toMin(wd);
    if (c.now)        ctx[c.now]        = toMin(now);
    if (c.cursor)     ctx[c.cursor]     = toMin(wd);
  }

  // ---- Trainer "time since card removed" control (days / hours / minutes) -
  function syncGapInputs() {
    if (gapD) gapD.value = Math.floor(currentGapMin / 1440);
    if (gapH) gapH.value = Math.floor((currentGapMin % 1440) / 60);
    if (gapM) gapM.value = currentGapMin % 60;
  }

  function onGapChange() {
    const d = clamp(parseInt(gapD && gapD.value, 10) || 0, 0, 99);
    const h = clamp(parseInt(gapH.value, 10) || 0, 0, 23);
    const m = clamp(parseInt(gapM.value, 10) || 0, 0, 59);
    if (gapD) gapD.value = d; gapH.value = h; gapM.value = m;   // reflect clamping back
    currentGapMin = d * 1440 + h * 60 + m;
    if (flow) resetFlow();
  }

  function updateClockReadout() {
    const c = flow.meta && flow.meta.clock;
    if (dbgNow) dbgNow.textContent = (c && c.now)        ? fmtFullDateTime(num(ctx[c.now]))        : "—";
    if (dbgWd)  dbgWd.textContent  = (c && c.withdrawal) ? fmtFullDateTime(num(ctx[c.withdrawal])) : "—";
  }

  function node() { return flow.nodes[nodeId]; }

  function enterNode(id) {
    if (splashTimer) { clearTimeout(splashTimer); splashTimer = null; }
    stopBlink();
    if (!flow.nodes[id]) {
      screenEl.textContent = "!! unknown node:\n   " + id;
      return;
    }
    nodeId = id;
    const n = node();
    ui = {};

    switch (n.type) {
      case "action":            // side-effect node: apply `set`, optional save, jump
        applySet(n.set);
        if (n.save_trace) saveTrace(n.save_trace);
        return enterNode(n.next);

      case "branch":            // conditional jump on a context var's truthiness
        return enterNode(ctx[n.on_var] ? n.if_true : n.if_false);

      case "cycle": {           // step ctx[var] to the next of `values` (no-op if
        const vals = n.values || [];            // the current value isn't in the list)
        const i = vals.indexOf(ctx[n.var]);
        if (i >= 0) ctx[n.var] = vals[(i + 1) % vals.length];
        return enterNode(n.next);
      }

      case "confirm":
        ui.choice = n.default === "no" ? "no" : "yes";
        break;

      case "select":
      case "menu":
        ui.index = 0;
        break;

      case "activity_block":
        ui.field = 0;                      // 0=mode, 1=date, 2=hour, 3=minute
        ui.actIndex = 0;
        ui.endMin = num(ctx[n.target]);    // end defaults to "now"
        ui.blinkOn = true;
        startBlink();                      // flash the active field
        break;

    }

    // Any node may declare `auto_advance: { after_ms, to }` to show itself for a
    // moment and then jump on (ok/back skip it early — see handleTyped).
    if (n.auto_advance) {
      splashTimer = setTimeout(() => enterNode(n.auto_advance.to), n.auto_advance.after_ms || 1500);
    }
    render();
  }

  // =========================================================================
  //  Rendering
  // =========================================================================
  function render() {
    if (eggGlitch) return;            // the glitch timer owns the screen
    const n = node();
    let lines;

    if (n.type === "activity_block") {
      lines = renderActivityBlock(n);
    } else {
      lines = (n.display || []).map(renderTemplate);

      // Append a single compact widget row for the current node type, so the
      // whole thing fits a 2-line dot-matrix screen like the real unit.
      switch (n.type) {
        case "confirm": {
          const yes = n.yes_label || "Yes";
          const no  = n.no_label  || "No";
          const a = ui.choice === "yes" ? "▶" : " ";
          const b = ui.choice === "no"  ? "▶" : " ";
          lines.push(`${a}${yes}  ${b}${no}`);
          break;
        }
        case "select": {
          const opts = n.options || [];
          lines.push(`‹ ${opts[ui.index]} ›  (${ui.index + 1}/${opts.length})`);
          break;
        }
        case "menu": {
          const items = n.items || [];
          const it = items[ui.index];
          lines.push(`‹ ${it ? it.label : ""} ›`);
          break;
        }
      }
    }

    // Clip to the screen's row count (declared in meta.display.rows).
    const rows = (flow.meta && flow.meta.display && flow.meta.display.rows) || 2;
    screenEl.textContent = lines.slice(0, rows).join("\n");

    dbgNode.textContent    = nodeId;
    dbgCountry.textContent = ctx.begin_country ?? "—";
    dbgBlocks.textContent  = Array.isArray(ctx.blocks) ? ctx.blocks.length : 0;
  }

  // Two-line renderer for activity_block (real-tacho manual entry).
  // Top line = the fixed "from" datetime (last withdrawal / last entry).
  // Bottom line = four editable fields: mode, date, hour, minute. The active
  // field (ui.field: 0=mode, 1=date, 2=hour, 3=minute) flashes — it blanks
  // while ui.blinkOn is false. Time renders as HH:MM (the colon never blinks).
  function renderActivityBlock(n) {
    const acts = n.activities || [];
    const act = acts[ui.actIndex] || {};
    const d = baseDatePlus(ui.endMin);
    const top = (n.display && n.display[0])
      ? renderTemplate(n.display[0])
      : fmtFullDateTime(num(ctx[n.start]));
    const parts = [
      act.code || act.label || "",   // 0 mode
      fmtDate4(ui.endMin),           // 1 date  DD.MM.YYYY
      pad(d.getHours()),             // 2 hour  HH (24h)
      pad(d.getMinutes()),           // 3 minute MM
    ];
    const f = parts.map((v, i) => (i === ui.field && !ui.blinkOn ? " ".repeat(v.length) : v));
    return [top, `${f[0]} ${f[1]} ${f[2]}:${f[3]}`];
  }

  // =========================================================================
  //  Action dispatch  (buttons -> engine)
  // =========================================================================
  function dispatch(action) {
    if (!flow || eggGlitch) return;   // gag mode freezes all tacho input
    const n = node();

    // Insert (either slot): only when empty AND the current node accepts it
    // (the home screen). Then follow the node's handler into the read sequence.
    if (action === "insert_card_1" || action === "insert_card_2") {
      const two = action.endsWith("2");
      if (two ? cardIn2 : cardIn) return;
      if (!(n.on && n.on[action])) return;       // can only insert from the home screen
      if (two) { cardIn2 = true; }
      else { cardIn = true; clearTrace(); }      // a fresh driver-1 card starts a clean trace
      updateSlot();
      enterNode(n.on[action]);
      return;
    }

    // Eject (either slot): only where the current node allows it (the home
    // screen). Elsewhere the card stays in, with a brief "not possible" message.
    if (action === "eject_card_1" || action === "eject_card_2") {
      const two = action.endsWith("2");
      if (n.on && n.on[action]) {
        if (two) cardIn2 = false; else cardIn = false;
        updateSlot();
        enterNode(n.on[action]);
      } else if (two ? cardIn2 : cardIn) {
        flashMessage(flow.meta && flow.meta.eject_blocked_msg);
      }
      return;
    }

    // Let interactive node types consume nav buttons first.
    if (handleTyped(n, action)) return;

    // Otherwise fall back to the node's generic `on:` transition map.
    if (n.on && n.on[action]) enterNode(n.on[action]);
  }

  // Briefly show a message over the current screen, then redraw the node.
  function flashMessage(msg, ms) {
    if (!msg) return;
    stopBlink();
    if (splashTimer) { clearTimeout(splashTimer); splashTimer = null; }
    screenEl.textContent = msg;
    splashTimer = setTimeout(() => { splashTimer = null; enterNode(nodeId); }, ms || 1500);
  }

  // Returns true if the action was consumed by the node type.
  function handleTyped(n, action) {
    // ok/back skip an auto_advance node immediately (any type).
    if (n.auto_advance && (action === "ok" || action === "back")) {
      enterNode(n.auto_advance.to); return true;
    }
    switch (n.type) {
      case "confirm":
        if (action === "up" || action === "down") {
          ui.choice = ui.choice === "yes" ? "no" : "yes"; render(); return true;
        }
        if (action === "ok") { enterNode(n[ui.choice]); return true; }
        return false;

      case "select":
        if (action === "up")   { ui.index = wrap(ui.index - 1, n.options.length); render(); return true; }
        if (action === "down") { ui.index = wrap(ui.index + 1, n.options.length); render(); return true; }
        if (action === "ok")   {
          if (n.writes) ctx[n.writes] = n.options[ui.index];
          enterNode(n.next); return true;
        }
        return false;

      case "menu":
        if (action === "up")   { ui.index = wrap(ui.index - 1, n.items.length); render(); return true; }
        if (action === "down") { ui.index = wrap(ui.index + 1, n.items.length); render(); return true; }
        if (action === "ok")   { enterNode(n.items[ui.index].to); return true; }
        return false;

      case "activity_block":
        return handleActivityBlock(n, action);
    }
    return false;
  }

  function handleActivityBlock(n, action) {
    const acts = n.activities || [];
    const fromMin = num(ctx[n.start]);
    const targetMin = num(ctx[n.target]);   // "now" — the future ceiling

    if (action === "up" || action === "down") {
      ui.blinkOn = true;                    // show the value while editing
      const dir = action === "up" ? 1 : -1;
      if (ui.field === 0) {
        ui.actIndex = wrap(ui.actIndex - dir, acts.length);   // ▼ = next mode
      } else {
        // Build a candidate end. Hour/minute roll within their own range and
        // never carry into each other or the date. Date steps ±1 day.
        const d = baseDatePlus(ui.endMin);
        const nd = new Date(d);
        if (ui.field === 1)      nd.setDate(d.getDate() + dir);
        else if (ui.field === 2) nd.setHours((d.getHours() + dir + 24) % 24);
        else                     nd.setMinutes((d.getMinutes() + dir + 60) % 60);
        let cand = minutesSinceBase(nd);
        // Date field: if stepping onto the start's own day lands at/before the
        // start time (because the end's time-of-day is earlier than the start's),
        // keep the date change but snap the time to one minute after the start.
        if (ui.field === 1 && cand <= fromMin &&
            Math.floor(cand / 1440) === Math.floor(fromMin / 1440)) {
          cand = fromMin + 1;
        }
        // Otherwise reject anything in the future or before the start (this is
        // what makes "can't set the date to today while the time is ahead" happen).
        if (cand > fromMin && cand <= targetMin) ui.endMin = cand;
      }
      render(); return true;
    }

    if (action === "ok") {
      if (ui.field < 3) { ui.field++; ui.blinkOn = true; render(); return true; }
      // last field confirmed -> store the period (no per-entry "save?" prompt)
      const arr = Array.isArray(ctx[n.append_to]) ? ctx[n.append_to] : (ctx[n.append_to] = []);
      arr.push({ activity: acts[ui.actIndex].key, from: fromMin, to: ui.endMin });
      ctx[n.start] = ui.endMin;                 // advance the rolling "from"
      if (ui.endMin >= targetMin) enterNode(n.on_complete); // final entry -> confirm
      else enterNode(nodeId);                   // loop: add another period
      return true;
    }

    if (action === "back") {
      if (ui.field > 0) { ui.field--; ui.blinkOn = true; render(); return true; }
      return false;       // on the first field: let n.on.back fire (cancel)
    }
    return false;
  }

  // =========================================================================
  //  Helpers
  // =========================================================================
  function applySet(set) {
    if (!set) return;
    for (const [k, v] of Object.entries(set)) {
      if (typeof v === "string" && v.startsWith("@")) ctx[k] = deepClone(ctx[v.slice(1)]);
      else ctx[k] = deepClone(v);
    }
  }

  // Persist the manual-entry trace for the Geofftac page (additive; never throws).
  // cfg names the context vars: { key, periods, withdrawal, now, holder }.
  function saveTrace(cfg) {
    try {
      const ms = (min) => baseDatePlus(min).getTime();
      const periods = (ctx[cfg.periods] || []).map((b) => ({
        activity: b.activity, startMs: ms(b.from), endMs: ms(b.to),
      }));
      const payload = {
        savedAt: Date.now(),
        holder: ctx[cfg.holder] || "",
        withdrawalMs: ms(num(ctx[cfg.withdrawal])),
        nowMs: ms(num(ctx[cfg.now])),
        manual: periods,
      };
      localStorage.setItem(cfg.key || "geofftac.trace", JSON.stringify(payload));
    } catch (e) {
      /* localStorage may be blocked (private mode / some file:// browsers) */
    }
  }

  // Wipe the saved Geofftac trace (on Reload or a fresh driver-1 card insert),
  // so stale manual entries don't linger when no new entry is made.
  function clearTrace() {
    try { localStorage.removeItem("geofftac.trace"); } catch (e) { /* blocked */ }
  }

  // ---- Easter egg: hidden driver-name menu --------------------------------
  function eggCfg() { return (flow && flow.meta && flow.meta.easter_egg) || {}; }

  function openEggMenu() {
    if (!eggOpts || !eggMenu) return;
    eggOpts.innerHTML = "";
    (eggCfg().names || []).forEach((name) => {
      const b = document.createElement("button");
      b.className = "egg__opt";
      b.textContent = name;
      b.addEventListener("click", () => selectName(name));
      eggOpts.appendChild(b);
    });
    eggMenu.hidden = false;
  }
  function closeEggMenu() { if (eggMenu) eggMenu.hidden = true; }

  function selectName(name) {
    ctx.card_holder = name;
    closeEggMenu();
    if (name === eggCfg().glitch_name) startGlitch();
    else { stopGlitch(); render(); }
  }

  function startGlitch() {
    eggGlitch = true;
    stopBlink();
    if (screenBox) screenBox.classList.add("screen--glitch");
    const base = eggCfg().glitch_text || ["", ""];
    const junk = "▓▒░#@%&*?!/\\=+";
    const scramble = (s) => s.replace(/\S/g, (ch) =>
      Math.random() < 0.5 ? junk[(Math.random() * junk.length) | 0] : ch);
    const tick = () => {
      const clean = Math.random() < 0.18;     // occasional legible frame
      screenEl.textContent = base.map((l) => (clean ? l : scramble(l))).join("\n");
    };
    tick();
    eggTimer = setInterval(tick, 120);
  }
  function stopGlitch() {
    eggGlitch = false;
    if (eggTimer) { clearInterval(eggTimer); eggTimer = null; }
    if (screenBox) screenBox.classList.remove("screen--glitch");
  }

  // {{var}}  {{var|time}}  {{var|hhmm}}  {{var|count}}
  function renderTemplate(line) {
    return String(line).replace(/\{\{\s*([\w.]+)\s*(?:\|\s*(\w+)\s*)?\}\}/g, (_, key, filter) => {
      let val = ctx[key];
      switch (filter) {
        case "datetime": return fmtFullDateTime(num(val));
        case "time":     return fmtDateTime(num(val));
        case "hhmm":     return fmtHHMM(num(val));
        case "count":    return String(Array.isArray(val) ? val.length : 0);
        default:         return val == null ? "" : String(val);
      }
    });
  }

  function fmtFullDateTime(min) {
    const d = baseDatePlus(min);
    return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  function fmtDateTime(min) {
    const d = baseDatePlus(min);
    return `${pad(d.getDate())}.${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  function fmtDate4(min) {
    const d = baseDatePlus(min);
    return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
  }
  function fmtHHMM(min) {
    const d = baseDatePlus(min);
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  function baseMidnight() {
    return new Date((ctx.base_date || "2000-01-01") + "T00:00:00");
  }
  function baseDatePlus(min) {
    return new Date(baseMidnight().getTime() + (Number(min) || 0) * 60000);
  }
  function minutesSinceBase(d) {
    return Math.round((d.getTime() - baseMidnight().getTime()) / 60000);
  }

  // Flash the active manual-entry field at ~1 Hz.
  function startBlink() {
    stopBlink();
    blinkTimer = setInterval(() => { ui.blinkOn = !ui.blinkOn; render(); }, 500);
  }
  function stopBlink() {
    if (blinkTimer) { clearInterval(blinkTimer); blinkTimer = null; }
  }

  function updateSlot() {
    slot1El.classList.toggle("is-inserted", cardIn);
    slot1St.textContent = cardIn ? "card in" : "empty";
    if (slot2El) {
      slot2El.classList.toggle("is-inserted", cardIn2);
      slot2St.textContent = cardIn2 ? "card in" : "empty";
    }
  }

  const pad = (x) => String(x).padStart(2, "0");
  const num = (x) => Number(x) || 0;
  const wrap = (i, len) => (len ? (i + len) % len : 0);
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const deepClone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));

  // =========================================================================
  //  Input wiring
  // =========================================================================
  // Press-and-hold auto-repeat for ▲/▼ (e.g. holding ▼ runs the time field
  // back at ~5 min/sec, accelerating on long holds). Other buttons fire once.
  const REPEATABLE = new Set(["up", "down"]);
  const HOLD_DELAY = 400;       // ms before auto-repeat starts
  const HOLD_RATE = 180;        // ms between repeats (~5.5/sec)
  const HOLD_FAST_AFTER = 1600; // ms held before speeding up
  const HOLD_FAST_RATE = 70;    // ms between repeats once fast (~14/sec)
  let holdTimer = null;

  function startHold(action) {
    dispatch(action);
    if (!REPEATABLE.has(action)) return;
    const t0 = Date.now();
    const tick = () => {
      dispatch(action);
      const rate = Date.now() - t0 > HOLD_FAST_AFTER ? HOLD_FAST_RATE : HOLD_RATE;
      holdTimer = setTimeout(tick, rate);
    };
    holdTimer = setTimeout(tick, HOLD_DELAY);
  }
  function stopHold() {
    if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
  }

  // Long-press: holding a mapped button for LONGPRESS_MS fires a different
  // action (hold "1" to eject the card). A short tap does nothing.
  const LONGPRESS = { combi_1: "eject_card_1", combi_2: "eject_card_2" };
  const LONGPRESS_MS = 1500;
  let lpTimer = null;

  function startPress(action) {
    if (action in LONGPRESS) {
      lpTimer = setTimeout(() => { lpTimer = null; dispatch(LONGPRESS[action]); }, LONGPRESS_MS);
      return;                       // no immediate action for long-press buttons
    }
    startHold(action);
  }
  function endPress(action) {
    stopHold();
    if (lpTimer) {                       // released before long-press fired = short tap
      clearTimeout(lpTimer); lpTimer = null;
      dispatch(action);                  // fire the button's normal (short) action
    }
  }

  document.querySelectorAll(".btn[data-action]").forEach((b) => {
    const action = b.dataset.action;
    b.addEventListener("pointerdown", (e) => { e.preventDefault(); startPress(action); });
    b.addEventListener("pointerup", () => endPress(action));
    b.addEventListener("pointerleave", () => endPress(action));
    b.addEventListener("pointercancel", () => endPress(action));
  });

  // Click a slot to INSERT a card (when empty). Eject is long-press "1"/"2" only.
  slot1El.addEventListener("click", () => { if (!cardIn) dispatch("insert_card_1"); });
  if (slot2El) slot2El.addEventListener("click", () => { if (!cardIn2) dispatch("insert_card_2"); });

  // Trainer gap control: recompute the clock when days/hours/minutes change.
  if (gapD) gapD.addEventListener("change", onGapChange);
  if (gapH) gapH.addEventListener("change", onGapChange);
  if (gapM) gapM.addEventListener("change", onGapChange);

  // Easter egg: rapid clicks on the printer tray open the hidden name menu.
  if (printerEl) printerEl.addEventListener("click", () => {
    const need = eggCfg().trigger_clicks || 10;
    printerClicks++;
    clearTimeout(printerTimer);
    printerTimer = setTimeout(() => { printerClicks = 0; }, 1500);   // reset if you pause
    if (printerClicks >= need) { printerClicks = 0; openEggMenu(); }
  });
  if (eggClose) eggClose.addEventListener("click", closeEggMenu);
  if (eggMenu) eggMenu.addEventListener("click", (e) => { if (e.target === eggMenu) closeEggMenu(); });

  // Keyboard convenience.
  document.addEventListener("keydown", (e) => {
    const map = {
      ArrowUp: "up", ArrowDown: "down", ArrowLeft: "back",
      Enter: "ok", " ": "ok", Escape: "back", Backspace: "back",
    };
    const action = map[e.key];
    if (action) { e.preventDefault(); dispatch(action); }
    else if (e.key.toLowerCase() === "i" && !cardIn) dispatch("insert_card_1");
  });

  // Go.
  loadFlow();
})();
