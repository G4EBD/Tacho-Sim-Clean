# Tacho-Simulator

A simple, static, browser-based simulator of a **VDO DTCO 4.0 / 4.1** tachograph unit.
It focuses on getting the **driver-card insertion + manual-entry procedure** logically
correct, with buttons roughly where the real unit has them and a believable display.

## The one rule

**The entire flow lives in [`flow.yaml`](flow.yaml).** `app.js` is only a generic
state-machine engine — it has no screens, wording, or flow logic baked in. To fix a
prompt, change wording, reorder steps, or extend the menu, **edit `flow.yaml` and
reload the page**. You never need to touch the JavaScript.

See [`CLAUDE.md`](CLAUDE.md) for the architecture rules and the YAML node-type contract.

## Running it

Browsers block `fetch()` of `flow.yaml` from `file://`, so the cleanest way is to serve
the folder over HTTP. Any of these work:

**Local server (recommended for editing):**
```bash
python3 -m http.server 8000
# then open http://localhost:8000/
```

**Host it (share a URL):** enable **GitHub Pages** on this repo
(Settings → Pages → deploy from `main`, root). The site is fully static, so it just works.

**Double-click `index.html` (`file://`):** the page loads, detects it can't fetch the
YAML, and shows a **"Load flow YAML…"** file picker — choose `flow.yaml` to start.

## Using the simulator

1. Click **slot 1** (or press `i`) to insert the driver card.
2. The unit reads the card, shows the last withdrawal time, then offers manual entries.
3. Navigate with the on-screen **▲ ▼ / OK / ◄** buttons, or the keyboard:
   `↑ ↓` move, `Enter` = OK, `Esc`/`←` = back.

### The modelled flow
```
idle → insert card → reading → last withdrawal → "Add entries?"
   ├─ yes → add activity block(s) until the gap to "now" is filled → "Save entries?"
   │                                                                      → begin country
   └─ no  ─────────────────────────────────────────────────────────────→ begin country
begin country → "card accepted" → ready to drive
```

The rest of the main menu (printouts, settings, etc.) is intentionally stubbed; add those
branches in `flow.yaml` when needed.

## Files

| File | Purpose |
|------|---------|
| `flow.yaml` | The entire flow — **edit this** |
| `app.js` | Generic engine (no flow content) |
| `index.html` / `styles.css` | The unit's chassis, display and buttons |
| `vendor/js-yaml.min.js` | Vendored YAML parser (no npm/build step) |
| `CLAUDE.md` | Architecture rules + YAML contract |
