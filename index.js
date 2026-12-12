// Speed Edit for Safelight
// Copyright (c) 2026 Anthony Reimche. MIT License.

// ── Adjustable parameters ─────────────────────────────────────────────────────
// Every scalar develop slider Speed Edit can drive. signed/unit control the
// on-screen readout; decimals is its fallback when core reports no step. The range and the step are core's own
// (api.develop.controls), so a scrub stops and lands where the panel's slider
// does; step here is only a coarser default notch than core's step.
const PARAMS = {
  exposure:    { label: "Exposure",    step: 0.1,  decimals: 2, signed: true,  unit: "EV" },
  contrast:    { label: "Contrast",    step: 1,    decimals: 0, signed: true,  unit: "" },
  highlights:  { label: "Highlights",  step: 1,    decimals: 0, signed: true,  unit: "" },
  shadows:     { label: "Shadows",     step: 1,    decimals: 0, signed: true,  unit: "" },
  whites:      { label: "Whites",      step: 1,    decimals: 0, signed: true,  unit: "" },
  blacks:      { label: "Blacks",      step: 1,    decimals: 0, signed: true,  unit: "" },
  texture:     { label: "Texture",     step: 1,    decimals: 0, signed: true,  unit: "" },
  clarity:     { label: "Clarity",     step: 1,    decimals: 0, signed: true,  unit: "" },
  dehaze:      { label: "Dehaze",      step: 1,    decimals: 0, signed: true,  unit: "" },
  vibrance:    { label: "Vibrance",    step: 1,    decimals: 0, signed: true,  unit: "" },
  saturation:  { label: "Saturation",  step: 1,    decimals: 0, signed: true,  unit: "" },
  temperature: { label: "Temperature", step: 50,   decimals: 0, signed: false, unit: "K" },
  tint:        { label: "Tint",        step: 1,    decimals: 0, signed: true,  unit: "" },
  sharpening:  { label: "Sharpening",  step: 1,    decimals: 0, signed: false, unit: "" },
};

// `key` is only the default combo of the binding's shortcut: a rebind lives in
// core's shortcut store under the action id, so `id` must outlive edits to the row.
const DEFAULT_BINDINGS = [
  { id: "exposure", key: "A", param: "exposure" },
  { id: "contrast", key: "Z", param: "contrast" },
  { id: "highlights", key: "H", param: "highlights" },
  { id: "shadows", key: "L", param: "shadows" },
  { id: "whites", key: "W", param: "whites" },
  { id: "blacks", key: "N", param: "blacks" },
  { id: "temperature", key: "T", param: "temperature" },
  { id: "tint", key: "Y", param: "tint" },
  { id: "vibrance", key: "I", param: "vibrance" },
  { id: "saturation", key: "C", param: "saturation" },
  { id: "clarity", key: "Q", param: "clarity" },
  { id: "dehaze", key: "E", param: "dehaze" },
  { id: "texture", key: "R", param: "texture" },
];

const CFG_DEFAULTS = { enabled: true, invert: false, showHud: true, fineFactor: 0.2 };
const SLOT_ID = "speed-edit.hud";
const ACTION_PREFIX = "speed-edit.scrub.";

let idSeq = 0;
function freshId(base, taken) {
  let id;
  do { id = base + "-" + Date.now().toString(36) + (idSeq++).toString(36); } while (taken.has(id));
  return id;
}
function withIds(list) {
  const taken = new Set(list.map((b) => b && b.id).filter(Boolean));
  return list.map((b) => {
    if (!b || b.id) return b;
    const id = freshId(b.param || "binding", taken);
    taken.add(id);
    return { ...b, id };
  });
}

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
// The slider's own step, or failing that the smallest the readout can show. A
// notch below it moves the photo without moving the panel; one at or below zero
// would leave the key dead or quietly flip the wheel.
function minStep(meta) { return meta.gridStep > 0 ? meta.gridStep : Math.pow(10, -meta.decimals); }
function normKey(k) { return typeof k === "string" && k.length === 1 ? k.toUpperCase() : k; }
function fmtVal(meta, v) {
  if (meta.format) return meta.format(v);
  let s = String(meta.decimals > 0 ? Number(v.toFixed(meta.decimals)) : Math.round(v));
  if (meta.signed && v > 0) s = "+" + s;
  return meta.unit ? s + " " + meta.unit : s;
}

// Tiny external store so the HUD (a React component) re-renders when the wheel
// handlers (plain DOM callbacks) push a new value. Avoids any host-version
// dependency on a particular zustand entry point.
function makeStore(React, initial) {
  let state = initial;
  const subs = new Set();
  return {
    set(patch) { state = { ...state, ...patch }; subs.forEach((f) => f()); },
    use() {
      const [, force] = React.useReducer((x) => x + 1, 0);
      React.useEffect(() => { subs.add(force); return () => { subs.delete(force); }; }, []);
      return state;
    },
  };
}

let cleanup = null;

export function activate(api) {
  const React = api.react;
  const h = React.createElement;
  const { Button, Select, NumberInput, Toggle, Badge, Stack, Row, Section, Field, tokens } = api.ui;
  const { ShortcutField } = api.components;
  const useDevelopStore = api.stores.useDevelopStore;

  const da = api.develop.adjustments;

  // ── runtime state ───────────────────────────────────────────────────────────
  let cfg = { ...CFG_DEFAULTS };
  let bindings = new Map();      // row id -> { id, key, param, step? }
  const held = new Set();        // row ids whose keys are down (insertion order)
  let activeId = null;           // the most recently pressed held binding drives the wheel
  let accum = 0;                 // sub-step accumulator (smooth trackpads / fine mode)
  let accumParam = null;
  let hudRoot = null;            // the HUD's element, mounted while the Develop canvas is on screen
  const registered = new Map();  // action id -> "label|default combo" as last registered
  let commitDirty = false, commitLabel = "Speed Edit";
  let hideTimer = null;

  const hud = makeStore(React, { on: false, label: "", value: "" });

  function loadConfig() {
    cfg.enabled = !!api.settings.get("enabled", CFG_DEFAULTS.enabled);
    cfg.invert = !!api.settings.get("invert", CFG_DEFAULTS.invert);
    cfg.showHud = !!api.settings.get("showHud", CFG_DEFAULTS.showHud);
    cfg.fineFactor = clamp(Number(api.settings.get("fineFactor", CFG_DEFAULTS.fineFactor)) || CFG_DEFAULTS.fineFactor, 0.02, 1);
    let raw = api.settings.get("bindings", null);
    if (Array.isArray(raw) && raw.some((b) => b && !b.id)) {
      raw = withIds(raw);
      api.settings.set("bindings", raw);
    }
    const list = Array.isArray(raw) ? raw : DEFAULT_BINDINGS;
    bindings = new Map();
    for (const b of list) {
      // Keep any entry with a target; the target (core param OR an extension
      // uniform) is resolved lazily so a binding survives the extension that
      // owns it loading after us — or being momentarily absent.
      if (!b || !b.id || !b.param) continue;
      bindings.set(b.id, {
        id: b.id, key: b.key ? normKey(b.key) : "", param: b.param,
        step: typeof b.step === "number" && b.step > 0 ? b.step : undefined,
      });
    }
    syncShortcuts();
  }

  // ── target resolution (built-in params + other extensions' sliders) ───────────
  // Built-in scalars live on the develop store's `params`; extension sliders are
  // uniforms in `paramBag`, keyed "<stageId>.<uniform>". When the host exposes
  // api.params (read-only stage-uniform descriptors) we can target those too.
  function descriptorFor(param) {
    try { return api.params.get(param) || null; } catch (_) { return null; }
  }
  function decimalsForStep(step) {
    if (!(step > 0) || step >= 1) return 0;
    return Math.min(4, Math.ceil(-Math.log10(step)));
  }
  // Core nested adjustments (vignette/grain/…) from the host, keyed by their
  // dotted id ("vignette.amount"), normalized to the same meta shape. Built once.
  let _adjMap = null;
  function adjMap() {
    if (_adjMap) return _adjMap;
    _adjMap = new Map();
    try {
      for (const a of da.list() || []) {
        _adjMap.set(a.key, {
          // HUD label is qualified ("Vignette · Amount"); the dropdown item
          // stays short ("Amount") under its group heading.
          label: a.group ? a.group + " · " + a.label : a.label,
          group: a.group, min: a.min, max: a.max, step: a.step, gridStep: a.step,
          decimals: a.step < 1 ? decimalsForStep(a.step) : 0,
          signed: a.min < 0, unit: "", adj: true, def: a.default,
        });
      }
    } catch (_) {}
    return _adjMap;
  }
  const _coreMeta = new Map();
  function coreMeta(param) {
    let meta = _coreMeta.get(param);
    if (!meta) {
      const range = api.develop.controls.get(param);
      const gridStep = range && range.step > 0 ? range.step : null;
      meta = {
        ...PARAMS[param],
        min: range && typeof range.min === "number" ? range.min : null,
        max: range && typeof range.max === "number" ? range.max : null,
        gridStep,
        // Every scrub lands on core's step, so print the places that step
        // can show: Exposure's 0.1 reads +0.3, as the Basic panel prints it.
        decimals: gridStep ? decimalsForStep(gridStep) : PARAMS[param].decimals,
        step: gridStep ? Math.max(PARAMS[param].step, gridStep) : PARAMS[param].step,
        own: true,
      };
      _coreMeta.set(param, meta);
    }
    return meta;
  }
  function metaFor(param) {
    if (PARAMS[param]) return coreMeta(param);
    const adj = adjMap().get(param);
    if (adj) return adj;
    const d = descriptorFor(param);
    if (!d || (d.glslType !== "float" && d.glslType !== "int")) return null;
    // Core's own stages (vignette/grain/denoise) drive their uniforms from
    // structured params, NOT paramBag, so setDynParam can't move them — only
    // genuine extension stages are scrubbable this way.
    if (isBuiltinExt(d.extensionId)) return null;
    const isInt = d.glslType === "int";
    const r = d.range || null;
    const span = r ? r.max - r.min : 0;
    const step = r && r.step != null ? r.step : isInt ? 1 : span > 0 ? span / 100 : 0.1;
    const uniformLabel = d.label || d.localKey || param;
    const stageLabel = d.stageName || prettyId(d.stageId);
    return {
      // HUD label qualified by the owning stage ("Halation · Amount").
      label: stageLabel ? stageLabel + " · " + uniformLabel : uniformLabel,
      min: r ? r.min : null,
      max: r ? r.max : null,
      step,
      gridStep: r && r.step > 0 ? r.step : null,
      decimals: isInt ? 0 : decimalsForStep(step),
      signed: r ? r.min < 0 : true,
      unit: "",
      dynamic: true,
      def: typeof d.default === "number" ? d.default : 0,
      // In the slider's own units (Local Contrast's Detail 1.75 reads 275).
      // Cores before Safelight 3.2.10 have no api.params.format.
      format: typeof api.params.format === "function" ? (v) => api.params.format(param, v) : null,
    };
  }
  function readVal(param, meta) {
    if (meta.adj) return da.get(param);
    const ds = useDevelopStore.getState();
    if (!meta.dynamic) return Number(ds.params[param]) || 0;
    const v = (ds.paramBag || {})[param];
    return typeof v === "number" ? v : meta.def || 0;
  }
  function writeVal(param, value, meta) {
    if (meta.adj) { da.set(param, value); return; }
    const ds = useDevelopStore.getState();
    if (meta.dynamic) ds.setDynParam(param, value);
    else ds.setParam(param, value);
  }
  function prettyId(s) {
    const seg = String(s || "").split("/").pop().split(".").pop().replace(/[-_]/g, " ").trim();
    return seg ? seg.replace(/\b\w/g, (c) => c.toUpperCase()) : "";
  }
  function isBuiltinExt(id) { return id === "core" || (typeof id === "string" && id.startsWith("core.")); }
  // Heading for a stage's group: the owning extension's name (third-party) and/or
  // the stage name, so the list says WHERE each slider comes from. Falls back to
  // prettified ids on hosts that don't yet provide stageName/extensionName.
  function groupTitle(d, t) {
    const stage = d.stageName || prettyId(d.stageId);
    if (isBuiltinExt(d.extensionId)) return stage || t("Built-in");
    const ext = d.extensionName || prettyId(d.extensionId);
    if (ext && stage && ext.toLowerCase() !== stage.toLowerCase()) return ext + " · " + stage;
    return ext || stage || t("Extension");
  }

  // Speed Edit's own slider names are translated here; another module's come
  // as that module names them. Undo steps keep the English (meta.label).
  function shownLabel(meta) { return meta.own ? api.i18n.t(meta.label) : meta.label; }

  function labelFor(param) {
    const meta = metaFor(param);
    return meta ? shownLabel(meta) : prettyId(param);
  }

  // ── shortcuts: one hold action per binding, dispatched by core ────────────────
  // Re-registering an unchanged action would repeat core's clash warning on
  // every settings change, so only new or changed ones are sent.
  function syncShortcuts() {
    const want = new Map();
    // A second binding to one slider is numbered, so the Shortcuts page can
    // tell the two apart.
    const labelOf = new Map();
    const seen = new Map();
    if (cfg.enabled) for (const b of bindings.values()) {
      want.set(ACTION_PREFIX + b.id, b);
      const n = (seen.get(b.param) || 0) + 1;
      seen.set(b.param, n);
      // The label names a slider of any module, so it is translated here and
      // registered again when the language changes.
      const target = labelFor(b.param);
      labelOf.set(b.id, n > 1 ? api.i18n.t("Scrub {target} ({number})", { target, number: n }) : api.i18n.t("Scrub {target}", { target }));
    }
    for (const id of [...registered.keys()]) {
      if (want.has(id)) continue;
      registered.delete(id);
      api.unregisterKeybinding(id);
    }
    for (const [id, b] of want) {
      const label = labelOf.get(b.id);
      const sig = label + "|" + b.key;
      if (registered.get(id) === sig) continue;
      registered.set(id, sig);
      api.registerKeybinding({
        id, label, category: "Develop", defaultCombo: b.key, kind: "hold",
        handler: () => press(b.id),
        onRelease: () => release(b.id),
      });
    }
  }

  // ── history commit (one undo step per scrub session) ─────────────────────────
  // A session ends on key release, on a switch to another key, or when core
  // releases the key for a key-up the window never receives.
  function flushCommit() {
    if (commitDirty) {
      commitDirty = false;
      try { useDevelopStore.getState().commitEdit(commitLabel); } catch (_) {}
    }
  }
  function markDirty(label) {
    commitDirty = true;
    commitLabel = label;
  }

  function canvasMounted() { return hudRoot !== null; }
  // The overlay layer the HUD mounts in covers the canvas, and its parent holds
  // the canvas itself, so a wheel whose target sits in there is over the image
  // (or a core overlay on it), never a side panel or a dialogue on top.
  function overCanvas(target) {
    const area = hudRoot && hudRoot.parentElement && hudRoot.parentElement.parentElement;
    return !!area && !!target && area.contains(target);
  }

  // ── HUD ──────────────────────────────────────────────────────────────────────
  function cancelHide() { if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; } }
  function hideHudSoon() { cancelHide(); hideTimer = setTimeout(() => { hud.set({ on: false }); hideTimer = null; }, 750); }
  function showHud(meta, value) {
    if (!cfg.showHud) return;
    cancelHide();
    hud.set({ on: true, label: shownLabel(meta), value: fmtVal(meta, value) });
  }

  // ── input handlers ────────────────────────────────────────────────────────────
  function press(id) {
    const b = bindings.get(id);
    if (!b) return;
    held.add(id);
    if (activeId !== id) {
      flushCommit();          // a new key starts a new scrub session
      accum = 0;
      accumParam = b.param;
    }
    activeId = id;
    const meta = metaFor(b.param);
    if (canvasMounted() && meta) showHud(meta, readVal(b.param, meta));
  }

  function release(id) {
    if (!held.has(id)) return;
    held.delete(id);
    if (activeId === id) {
      flushCommit();
      const rest = [...held];
      activeId = rest.length ? rest[rest.length - 1] : null;
      if (activeId) {
        const b = bindings.get(activeId);
        accum = 0;
        accumParam = b ? b.param : null;
        const meta = b ? metaFor(b.param) : null;
        if (meta && canvasMounted()) showHud(meta, readVal(b.param, meta));
      } else {
        hideHudSoon();
      }
    }
  }

  function onWheel(e) {
    if (!cfg.enabled || !activeId || !overCanvas(e.target)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return; // leave system/zoom gestures alone
    const b = bindings.get(activeId);
    if (!b) return;
    const meta = metaFor(b.param);
    if (!meta) return;
    const ds = useDevelopStore.getState();
    if (!ds.photoId) return;

    e.preventDefault();
    e.stopPropagation();

    let unit = e.deltaY;
    if (e.deltaMode === 1) unit *= 16;        // lines → ~px
    else if (e.deltaMode === 2) unit *= 120;  // pages → ~notches
    const notches = -unit / 120;              // wheel up (deltaY < 0) increases

    const step = b.step != null ? b.step : meta.step;
    const fine = e.shiftKey ? cfg.fineFactor : 1;
    const dir = cfg.invert ? -1 : 1;
    const delta = notches * step * fine * dir;

    if (accumParam !== b.param) { flushCommit(); accumParam = b.param; accum = 0; }
    accum += delta;

    // Emit whole slider steps; carry the remainder so fine mode, smooth
    // trackpads and small saved notches still land where the panel's slider can.
    const grid = minStep(meta);
    const scale = Math.pow(10, meta.decimals);
    const units = accum / grid;
    const whole = units >= 0 ? Math.floor(units + 1e-9) : Math.ceil(units - 1e-9);
    if (whole === 0) return;
    const applied = whole * grid;
    accum -= applied;

    const cur = readVal(b.param, meta);
    let next = cur + applied;
    if (meta.min != null) next = Math.max(meta.min, next);
    if (meta.max != null) next = Math.min(meta.max, next);
    next = meta.decimals > 0 ? Math.round(next * scale) / scale : Math.round(next);
    if (next !== cur) {
      writeVal(b.param, next, meta);
      markDirty(meta.label);
    }
    showHud(meta, next);
  }

  const wheelOpts = { capture: true, passive: false };
  window.addEventListener("wheel", onWheel, wheelOpts);

  loadConfig();
  const offSettings = api.settings.onChange(() => loadConfig());
  const offLanguage = api.i18n.onChange(() => syncShortcuts());

  // ── HUD overlay (rendered over the Develop canvas) ────────────────────────────
  const setHudRoot = (el) => { hudRoot = el; };
  const hudAnchor = { position: "absolute", inset: 0, pointerEvents: "none" };
  const hudWrap = {
    position: "absolute", top: "12px", left: "50%", transform: "translateX(-50%)",
    display: "flex", flexDirection: "column", alignItems: "center", gap: "2px",
    pointerEvents: "none", zIndex: 30,
  };
  const hudInner = {
    display: "flex", alignItems: "baseline", gap: "7px", padding: "4px 9px",
    borderRadius: "7px", border: `1px solid ${tokens.border}`, boxShadow: tokens.shadowOverlay,
    background: `color-mix(in srgb, ${tokens.surface2} 88%, transparent)`,
    backdropFilter: "blur(6px)",
  };
  const hudValue = { fontWeight: 600, fontVariantNumeric: "tabular-nums", color: tokens.textPrimary };

  function Hud() {
    const st = hud.use();
    // Always mounted, empty while hidden, so its element marks the canvas area.
    if (!cfg.showHud || !st.on) return h("div", { ref: setHudRoot, style: hudAnchor });
    return h("div", { ref: setHudRoot, style: hudAnchor },
      h("div", { style: hudWrap },
        // Nothing above the overlay sets a size, so unsized text would render
        // at 16px; core's own canvas notices use this class.
        h("div", { className: "text-[11px]", style: hudInner },
          h(Badge, null, st.label),
          h("span", { style: hudValue }, st.value),
        ),
      ),
    );
  }
  api.registerSlot({ id: SLOT_ID, slot: "develop-canvas-overlay", component: Hud, order: 1000 });

  // ── Preferences ▸ Speed Edit ──────────────────────────────────────────────────
  // One width for every key cell (in em, so Larger text widens it too), right
  // aligned as the Shortcuts page sets them, so the sliders line up row to row.
  const keyCell = { flex: "0 0 auto", minWidth: "9em", display: "flex", justifyContent: "flex-end" };
  function Settings() {
    const t = api.i18n.useT();
    const [, bump] = React.useReducer((x) => x + 1, 0);
    React.useEffect(() => api.settings.onChange(() => bump()), []);
    // Another extension's slider may have registered since its binding did, so
    // its shortcut's label can now name the stage.
    React.useEffect(() => { syncShortcuts(); });

    const enabled = !!api.settings.get("enabled", CFG_DEFAULTS.enabled);
    const invert = !!api.settings.get("invert", CFG_DEFAULTS.invert);
    const showHud = !!api.settings.get("showHud", CFG_DEFAULTS.showHud);
    const fineFactor = Number(api.settings.get("fineFactor", CFG_DEFAULTS.fineFactor)) || CFG_DEFAULTS.fineFactor;
    const rawBindings = api.settings.get("bindings", null);
    const list = withIds((Array.isArray(rawBindings) ? rawBindings : DEFAULT_BINDINGS).filter(Boolean));

    const saveList = (next) => api.settings.set("bindings", next);
    const setRow = (i, patch) => { const next = list.map((b, j) => (j === i ? { ...b, ...patch } : b)); saveList(next); };
    const removeRow = (i) => saveList(list.filter((_, j) => j !== i));
    const ids = () => new Set(list.map((b) => b.id));
    const addRow = () => saveList([...list, { id: freshId("binding", ids()), param: "exposure" }]);
    // Fresh ids, so a rebind of an old default doesn't outlive the reset.
    const resetRows = () => {
      const taken = ids();
      saveList(DEFAULT_BINDINGS.map((b) => {
        const id = freshId(b.param, taken);
        taken.add(id);
        return { ...b, id };
      }));
    };

    // First (untitled) group = the built-in sliders; no heading so the dropdown
    // trigger shows them plainly ("Exposure"), while extension groups keep a
    // heading so a selection reads "Spektrafilm · Halation · Amount".
    const groups = [{ items: Object.keys(PARAMS).map((k) => ({ value: k, label: t(PARAMS[k].label) })) }];
    const allValues = new Set(groups[0].items.map((o) => o.value));
    try {
      const byGroup = new Map();
      for (const a of da.list() || []) {
        let g = byGroup.get(a.group);
        if (!g) { g = { title: a.group, items: [] }; byGroup.set(a.group, g); }
        g.items.push({ value: a.key, label: a.label });
        allValues.add(a.key);
      }
      for (const g of byGroup.values()) groups.push(g);
    } catch (_) {}
    try {
      const byStage = new Map();
      for (const d of api.params.list() || []) {
        if (!d || (d.glslType !== "float" && d.glslType !== "int") || !d.range) continue;
        // Skip core's own stages — structured-param driven, not paramBag (see metaFor).
        if (isBuiltinExt(d.extensionId)) continue;
        let g = byStage.get(d.stageId);
        if (!g) { g = { title: groupTitle(d, t), items: [] }; byStage.set(d.stageId, g); }
        g.items.push({ value: d.qualifiedKey, label: d.label || d.localKey || d.qualifiedKey });
        allValues.add(d.qualifiedKey);
      }
      const extGroups = [...byStage.values()].filter((g) => g.items.length);
      extGroups.sort((a, b) => a.title.localeCompare(b.title));
      for (const g of extGroups) { g.items.sort((a, b) => a.label.localeCompare(b.label)); groups.push(g); }
    } catch (_) {}

    const rows = list.map((b, i) => {
      const meta = metaFor(b.param) || { step: 1, decimals: 0 };
      // Keep the row readable even if its target's extension is currently absent.
      const rowGroups = allValues.has(b.param)
        ? groups
        : [{ items: [{ value: b.param || "", label: t("{target} — unavailable", { target: b.param || "—" }) }] }].concat(groups);
      return h(Row, { key: b.id, gap: 8 },
        h("div", { className: "text-[11px]", style: keyCell }, h(ShortcutField, { actionId: ACTION_PREFIX + b.id })),
        h("span", { className: "text-[11px]", style: { color: tokens.textMuted, flex: "0 0 auto" } }, "→"),
        h("div", { style: { flex: "1 1 auto", minWidth: 0 } },
          h(Select, { value: b.param, groups: rowGroups, onChange: (v) => setRow(i, { param: v }) }),
        ),
        h(NumberInput, {
          value: b.step > 0 ? b.step : meta.step, width: "60px",
          step: minStep(meta),
          min: minStep(meta),
          title: t("Step per wheel notch"),
          onChange: (v) => setRow(i, { step: Math.max(minStep(meta), Number(v) || 0) }),
        }),
        h(Button, { variant: "ghost", size: "sm", onClick: () => removeRow(i), title: t("Remove binding"), style: { color: tokens.textMuted, flex: "0 0 auto" } }, "✕"),
      );
    });

    return h(Stack, { gap: 16 },
      h(Stack, { gap: 10 },
        h(Toggle, {
          checked: enabled,
          label: h("span", { title: t("Hold a bound key and roll the wheel over the image to move that slider. Release to commit one undo step; hold Shift for fine steps. Scrubs move the photo's own sliders, not a mask's.") }, t("Enable Speed Edit")),
          onChange: (v) => api.settings.set("enabled", v),
        }),
        h(Toggle, { checked: showHud, label: t("Show value readout on the image"), onChange: (v) => api.settings.set("showHud", v) }),
        h(Toggle, { checked: invert, label: t("Invert wheel direction"), onChange: (v) => api.settings.set("invert", v) }),
        h(Field, { label: t("Fine-step multiplier (Shift)") },
          h(NumberInput, { value: fineFactor, width: "62px", step: 0.05, onChange: (v) => api.settings.set("fineFactor", clamp(v, 0.02, 1)) }),
        ),
      ),

      enabled ? h(Section, {
        title: t("Key bindings"),
        right: h(Row, { gap: 6 },
          h(Button, { variant: "secondary", size: "sm", onClick: addRow }, t("+ Add")),
          h(Button, { variant: "ghost", size: "sm", onClick: resetRows }, t("Reset defaults")),
        ),
      }, ...rows) : null,
    );
  }

  api.registerSettings({
    title: "Speed Edit",
    order: 50,
    fields: [],
    component: Settings,
    keywords: ["keyboard", "wheel", "scroll", "shortcut", "scrub", "speed", "exposure", "contrast", "tactile"],
  });

  cleanup = () => {
    window.removeEventListener("wheel", onWheel, wheelOpts);
    offSettings();
    offLanguage();
    for (const id of registered.keys()) api.unregisterKeybinding(id);
    registered.clear();
    flushCommit();
    api.unregisterSlot(SLOT_ID);
  };
}

export function deactivate() {
  if (cleanup) { cleanup(); cleanup = null; }
}
