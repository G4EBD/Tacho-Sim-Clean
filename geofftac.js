/* ===========================================================================
 *  Geofftac — driver-card activity trace (Optac3-style)
 *  ---------------------------------------------------------------------------
 *  Reads the manual-entry trace the simulator wrote to localStorage
 *  ('geofftac.trace'), prepends an example "previous day" (a fixed shift laid
 *  out to END exactly at the last-withdrawal time, so the record is
 *  continuous), splits everything at local midnight, groups by day, and draws
 *  a 24-hour band per day. Static, no framework.
 * ======================================================================== */
(() => {
  "use strict";

  const KEY = "geofftac.trace";
  const DAY_MS = 86400000;

  const COLORS = {
    drive: "#d63b3b", driving: "#d63b3b",
    work: "#3461c9", poa: "#e7c000",
    rest: "#2f9e44", unknown: "#8a8f98",
  };

  // Example "previous day" shift, in order, laid out to END at the withdrawal
  // time (approximates the uploaded Optac screenshot: a busy driving day).
  const SHIFT = [
    { act: "work",  mins: 15 },
    { act: "drive", mins: 95 },
    { act: "rest",  mins: 30 },
    { act: "drive", mins: 110 },
    { act: "work",  mins: 20 },
    { act: "rest",  mins: 45 },
    { act: "drive", mins: 120 },
    { act: "work",  mins: 20 },
    { act: "drive", mins: 100 },
    { act: "rest",  mins: 30 },
    { act: "drive", mins: 75 },
  ];

  const pad = (n) => String(n).padStart(2, "0");
  const midnightOf = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const dayKey = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const midFromKey = (k) => { const [y, m, d] = k.split("-").map(Number); return new Date(y, m - 1, d).getTime(); };
  const fmtDay = (ms) => new Date(ms).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const hhmm = (ms) => { const d = new Date(ms); return pad(d.getHours()) + ":" + pad(d.getMinutes()); };

  // Build the example day's periods, ending at withdrawalMs, clipped to that
  // day's 00:00. The shift itself is recorded (card in) = clean; the leading
  // rest before the shift is a manual entry (drivers don't leave the card in
  // overnight — different coach each day), so it's hatched.
  function buildExample(withdrawalMs) {
    const dayStart = midnightOf(withdrawalMs);
    const ex = [];
    let end = withdrawalMs;
    for (let i = SHIFT.length - 1; i >= 0 && end > dayStart; i--) {
      const start = Math.max(dayStart, end - SHIFT[i].mins * 60000);
      ex.unshift({ activity: SHIFT[i].act, startMs: start, endMs: end });
      end = start;
    }
    if (end > dayStart) ex.unshift({ activity: "rest", startMs: dayStart, endMs: end, manual: true });
    return ex;
  }

  // Split a period at local midnights into same-day segments.
  function splitByDay(p) {
    const out = [];
    let s = p.startMs;
    while (s < p.endMs) {
      const e = Math.min(p.endMs, midnightOf(s) + DAY_MS);
      out.push({ activity: p.activity, manual: p.manual, startMs: s, endMs: e });
      s = e;
    }
    return out;
  }

  function render() {
    const root = document.getElementById("days");
    const holderEl = document.getElementById("holder");

    let payload = null;
    try { payload = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) { /* blocked */ }

    if (!payload || typeof payload.withdrawalMs !== "number") {
      if (holderEl) holderEl.textContent = "";
      root.innerHTML =
        '<p class="gt-empty">No card session to show. Insert the driver card in the ' +
        'simulator, then come back.</p>';
      return;
    }

    if (holderEl) holderEl.textContent = payload.holder ? "Driver: " + payload.holder : "";

    const nowMs = typeof payload.nowMs === "number" ? payload.nowMs : payload.withdrawalMs;

    // Recorded (card-in) example shift = clean; manual entries = hatched.
    const recorded = buildExample(payload.withdrawalMs);
    const manual = (Array.isArray(payload.manual) ? payload.manual : []).map((p) => ({ ...p, manual: true }));
    const periods = recorded.concat(manual);

    // Group same-day segments by date.
    const days = new Map();
    periods.forEach((p) => splitByDay(p).forEach((seg) => {
      const k = dayKey(seg.startMs);
      if (!days.has(k)) days.set(k, []);
      days.get(k).push(seg);
    }));

    // Ensure every day from the example day through "now" appears, even with no
    // bands — an un-entered gap then shows as blank (no data recorded), making
    // clear that skipping manual entries leaves that period unrecorded.
    for (let d = new Date(midnightOf(payload.withdrawalMs)), end = new Date(midnightOf(nowMs));
         d <= end; d.setDate(d.getDate() + 1)) {
      const k = dayKey(d.getTime());
      if (!days.has(k)) days.set(k, []);
    }

    root.innerHTML = "";
    [...days.keys()].sort().forEach((k) => {
      const segs = days.get(k);
      const mid = midFromKey(k);

      const block = document.createElement("div");
      block.className = "gt-day";

      const cap = document.createElement("div");
      cap.className = "gt-day__date";
      cap.textContent = fmtDay(mid);
      block.appendChild(cap);

      const chart = document.createElement("div");
      chart.className = "gt-chart";

      const ruler = document.createElement("div");
      ruler.className = "gt-ruler";
      for (let h = 0; h < 24; h++) {
        const t = document.createElement("span");
        t.className = "gt-tick";
        t.style.left = (h / 24 * 100) + "%";
        t.textContent = h;
        ruler.appendChild(t);
      }
      chart.appendChild(ruler);

      const track = document.createElement("div");
      track.className = "gt-track";
      segs.forEach((seg) => {
        const b = document.createElement("div");
        b.className = "gt-band";
        b.style.left = ((seg.startMs - mid) / DAY_MS * 100) + "%";
        b.style.width = ((seg.endMs - seg.startMs) / DAY_MS * 100) + "%";
        b.style.backgroundColor = COLORS[seg.activity] || COLORS.unknown;
        if (seg.manual) b.classList.add("gt-band--manual");
        b.title = (seg.manual ? "manual entry — " : "") +
          seg.activity + " " + hhmm(seg.startMs) + "–" + hhmm(seg.endMs);
        track.appendChild(b);
      });
      chart.appendChild(track);

      block.appendChild(chart);
      root.appendChild(block);
    });
  }

  render();
})();
