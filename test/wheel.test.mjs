// Hold-and-wheel scrubbing through a fake host: a stub window collects the
// listeners, registerKeybinding stands in for core's shortcut dispatcher, a fake
// React renders the HUD, and DOM nodes are plain objects with parent links.
// Run: node --test "test/*.test.mjs"
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { fakeI18n } from "./support/fake-i18n.mjs";

function node(parent = null) {
  return {
    parentElement: parent,
    contains(other) {
      for (let n = other; n; n = n.parentElement) if (n === this) return true;
      return false;
    },
  };
}

const listeners = new Map();
globalThis.window = {
  addEventListener: (type, fn) => listeners.set(type, fn),
  removeEventListener: (type) => listeners.delete(type),
};
const { activate, deactivate } = await import("../index.js");

// Core's ranges as api.develop.controls reports them (src/catalog/develop-controls.ts).
const CONTROLS = {
  exposure: { min: -5, max: 5, step: 0.1 }, shadows: { min: -100, max: 100, step: 1 },
  contrast: { min: -100, max: 100, step: 1 }, sharpening: { min: 0, max: 150, step: 1 },
};

// Local Contrast's Detail as api.params describes it, and core's
// api.params.format (Safelight 3.2.10) for it: stored 1 shows as 200.
const DETAIL = "local-contrast.lightness.detail";
const DESCRIPTORS = {
  [DETAIL]: {
    qualifiedKey: DETAIL, localKey: "detail", stageId: "local-contrast.lightness", stageName: "Local Contrast",
    extensionId: "local-contrast", glslType: "float", default: 1, range: { min: -1, max: 4 }, label: "Detail",
  },
};
const formatDetail = (key, v) => (key === DETAIL ? String(Math.round(v * 100 + 100)) : String(v));

function setup(stored = {}, { format } = {}) {
  const state = {
    photoId: "p1",
    params: { shadows: 0, exposure: 0 },
    paramBag: {},
    setParam: mock.fn((k, v) => { state.params = { ...state.params, [k]: v }; }),
    setDynParam: mock.fn((k, v) => { state.paramBag = { ...state.paramBag, [k]: v }; }),
    commitEdit: mock.fn(),
  };
  const useDevelopStore = () => state;
  useDevelopStore.getState = () => state;
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    useReducer: (_r, init) => [init, () => {}],
    useEffect: (fn) => { fn(); },
    useState: (v) => [v, () => {}],
  };
  const settings = { ...stored };
  const subs = new Set();
  const set = (k, v) => { settings[k] = v; subs.forEach((f) => f()); };
  const actions = new Map();
  const held = new Map();
  let Hud = null;
  activate({
    react,
    stores: { useDevelopStore },
    ui: { Button() {}, Select() {}, NumberInput() {}, Toggle() {}, tokens: {} },
    components: { ShortcutField() {} },
    params: { list: () => Object.values(DESCRIPTORS), get: (k) => DESCRIPTORS[k], ...(format && { format }) },
    develop: {
      adjustments: { list: () => [], get: () => 0, set() {} },
      controls: { list: () => [], get: (k) => CONTROLS[k] },
    },
    settings: {
      get: (k, d) => (k in settings ? settings[k] : d),
      set,
      onChange: (f) => { subs.add(f); return () => subs.delete(f); },
    },
    registerKeybinding: (c) => actions.set(c.id, c),
    unregisterKeybinding: (id) => {
      for (const [key, a] of held) if (a.id === id) { held.delete(key); a.onRelease?.(); }
      actions.delete(id);
    },
    registerSlot: (c) => { Hud = c.component; },
    unregisterSlot() {},
    registerSettings() {},
    i18n: fakeI18n().i18n,
  });

  // The develop canvas area: the overlay layer the HUD mounts in, and the
  // canvas beside it. A side panel and a dialogue live elsewhere in the page.
  const page = node();
  const area = node(page);
  const layer = node(area);
  const canvas = node(area);
  const sidePanel = node(page);
  const dialog = node(page);
  const hudRoot = node(layer);
  const el = Hud();
  if (el && typeof el.props.ref === "function") el.props.ref(hudRoot);

  const keydown = (key) => {
    const a = [...actions.values()].find((x) => x.defaultCombo === key);
    if (!a) return;
    held.set(key, a);
    a.handler();
  };
  const keyup = (key) => {
    const a = held.get(key);
    if (!a) return;
    held.delete(key);
    a.onRelease();
  };
  const wheel = (target, deltaY = -120, shiftKey = false) => {
    const e = { target, deltaY, deltaMode: 0, shiftKey, preventDefault: mock.fn(), stopPropagation: mock.fn() };
    listeners.get("wheel")(e);
    return e;
  };
  const readout = () => {
    const strings = (n) => (!n || typeof n !== "object" ? (typeof n === "string" ? [n] : []) : n.children.flatMap(strings));
    return strings(Hud()).join(" ");
  };
  return { state, settings, set, actions, canvas, sidePanel, dialog, keydown, keyup, wheel, readout };
}

test("each binding is a hold shortcut core dispatches, with no key listener of its own", (t) => {
  t.after(deactivate);
  const { actions } = setup();
  assert.ok(!listeners.has("keydown") && !listeners.has("keyup") && !listeners.has("blur"));
  const shadows = actions.get("speed-edit.scrub.shadows");
  assert.equal(shadows.kind, "hold");
  assert.equal(shadows.category, "Develop");
  assert.equal(shadows.defaultCombo, "L");
  assert.equal(shadows.label, "Scrub Shadows");
  assert.equal(typeof shadows.onRelease, "function");
});

test("the default keys leave core's and other extensions' bare keys alone", (t) => {
  t.after(deactivate);
  const { actions } = setup();
  assert.ok(actions.size > 0);
  const taken = ["S", "B", "V", "O", "M", "G", "D", "F", "J", "K", "P", "U", "X", "Tab", "[", "]", ",", "."];
  for (const a of actions.values()) assert.ok(!taken.includes(a.defaultCombo), `${a.defaultCombo} is bound by default`);
});

test("wheel over a side panel or a dialogue scrolls it, not the held slider", (t) => {
  t.after(deactivate);
  const { state, canvas, sidePanel, dialog, keydown, wheel } = setup();
  keydown("L");
  const overPanel = wheel(sidePanel);
  const overDialog = wheel(dialog);
  assert.equal(state.params.shadows, 0, "an off-canvas wheel moved the slider");
  assert.equal(overPanel.preventDefault.mock.callCount(), 0);
  assert.equal(overDialog.preventDefault.mock.callCount(), 0);
  const overImage = wheel(canvas);
  assert.equal(state.params.shadows, 1);
  assert.equal(overImage.preventDefault.mock.callCount(), 1);
});

test("one hold is one undo step, committed on release however long it lasts", (t) => {
  mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => { mock.timers.reset(); deactivate(); });
  const { state, canvas, keydown, keyup, wheel } = setup();
  keydown("L");
  wheel(canvas);
  mock.timers.tick(1000);
  wheel(canvas);
  mock.timers.tick(1000);
  assert.equal(state.commitEdit.mock.callCount(), 0, "committed mid-hold");
  keyup("L");
  assert.equal(state.commitEdit.mock.callCount(), 1);
  assert.equal(state.params.shadows, 2);
});

test("the latest key held drives the wheel, and letting it go hands back to the one before", (t) => {
  t.after(deactivate);
  const { state, canvas, keydown, keyup, wheel } = setup();
  keydown("L");
  keydown("A");
  wheel(canvas);
  assert.equal(state.params.exposure, 0.1);
  keyup("A");
  assert.equal(state.commitEdit.mock.callCount(), 1);
  wheel(canvas);
  assert.equal(state.params.shadows, 1);
});

test("turning Speed Edit off takes its shortcuts away, and on brings them back", (t) => {
  t.after(deactivate);
  const { set, actions } = setup();
  const count = actions.size;
  assert.ok(count > 0);
  set("enabled", false);
  assert.equal(actions.size, 0);
  set("enabled", true);
  assert.equal(actions.size, count);
});

test("switching off mid-hold commits the scrub", (t) => {
  t.after(deactivate);
  const { state, canvas, set, keydown, wheel } = setup();
  keydown("L");
  wheel(canvas);
  set("enabled", false);
  assert.equal(state.commitEdit.mock.callCount(), 1);
  assert.equal(wheel(canvas).preventDefault.mock.callCount(), 0);
});

test("a removed binding's shortcut goes, and the others keep theirs", (t) => {
  t.after(deactivate);
  const { settings, set, actions } = setup();
  set("bindings", [{ id: "exposure", key: "A", param: "exposure" }, { id: "shadows", key: "L", param: "shadows" }]);
  assert.deepEqual([...actions.keys()].sort(), ["speed-edit.scrub.exposure", "speed-edit.scrub.shadows"]);
  set("bindings", settings.bindings.filter((b) => b.id !== "exposure"));
  assert.deepEqual([...actions.keys()], ["speed-edit.scrub.shadows"]);
});

test("bindings saved before shortcuts had ids get lasting ones, their keys kept as defaults", (t) => {
  t.after(deactivate);
  const { settings, actions } = setup({ bindings: [{ key: "A", param: "exposure" }, { key: "Q", param: "exposure", step: 0.5 }] });
  const ids = settings.bindings.map((b) => b.id);
  assert.equal(new Set(ids).size, 2);
  assert.ok(ids.every((id) => typeof id === "string" && id.length > 0));
  assert.deepEqual(settings.bindings.map((b) => b.key), ["A", "Q"]);
  assert.deepEqual(ids.map((id) => actions.get("speed-edit.scrub." + id).defaultCombo), ["A", "Q"]);
});

test("a binding keeps its shortcut when its slider changes", (t) => {
  t.after(deactivate);
  const { settings, set, actions } = setup({ bindings: [{ id: "one", key: "A", param: "exposure" }] });
  set("bindings", [{ ...settings.bindings[0], param: "contrast" }]);
  assert.equal(actions.get("speed-edit.scrub.one").label, "Scrub Contrast");
});

test("a scrub reaches the end of core's own range for the slider", (t) => {
  t.after(deactivate);
  const { state, canvas, set, keydown, wheel } = setup();
  set("bindings", [{ id: "sharp", key: "K", param: "sharpening" }]);
  state.params.sharpening = 148;
  keydown("K");
  wheel(canvas);
  wheel(canvas);
  wheel(canvas);
  assert.equal(state.params.sharpening, 150);
});

test("a step per notch saved at zero or below falls back to the slider's own step", (t) => {
  t.after(deactivate);
  const { state, canvas, keydown, wheel } = setup({
    bindings: [{ id: "a", key: "L", param: "shadows", step: -3 }, { id: "b", key: "A", param: "exposure", step: 0 }],
  });
  keydown("L");
  wheel(canvas, -240);
  assert.equal(state.params.shadows, 2, "a negative step flipped the wheel");
  keydown("A");
  wheel(canvas);
  assert.equal(state.params.exposure, 0.1, "a zero step left the key dead");
});

test("two bindings to one slider get shortcuts the Shortcuts page can tell apart", (t) => {
  t.after(deactivate);
  const { set, actions } = setup();
  set("bindings", [
    { id: "one", key: "A", param: "exposure" },
    { id: "two", key: "Z", param: "contrast" },
    { id: "three", key: "Q", param: "exposure" },
  ]);
  assert.equal(actions.get("speed-edit.scrub.one").label, "Scrub Exposure");
  assert.equal(actions.get("speed-edit.scrub.two").label, "Scrub Contrast");
  assert.equal(actions.get("speed-edit.scrub.three").label, "Scrub Exposure (2)");
  const labels = [...actions.values()].map((a) => a.label);
  assert.equal(new Set(labels).size, labels.length);
});

test("an exposure notch is core's slider step, so the Basic panel moves with every notch", (t) => {
  t.after(deactivate);
  const { state, canvas, keydown, wheel } = setup();
  keydown("A");
  wheel(canvas);
  assert.equal(state.params.exposure, 0.1);
  wheel(canvas);
  wheel(canvas);
  assert.equal(state.params.exposure, 0.3);
});

test("fine and saved sub-step notches gather into whole core steps", (t) => {
  t.after(deactivate);
  const { state, canvas, keydown, keyup, wheel } = setup({
    bindings: [{ id: "a", key: "A", param: "exposure" }, { id: "b", key: "Q", param: "exposure", step: 0.05 }],
  });
  keydown("A");
  for (let i = 0; i < 4; i++) wheel(canvas, -120, true);
  assert.equal(state.params.exposure, 0, "a fine notch left the panel's step");
  wheel(canvas, -120, true);
  assert.equal(state.params.exposure, 0.1);
  keyup("A");
  keydown("Q");
  wheel(canvas);
  assert.equal(state.params.exposure, 0.1, "a saved 0.05 notch left the panel's step");
  wheel(canvas);
  assert.equal(state.params.exposure, 0.2);
});

test("the readout prints exposure to the places core's 0.1 step can land on, as the Basic panel does", (t) => {
  t.after(deactivate);
  const { canvas, keydown, wheel, readout } = setup();
  keydown("A");
  wheel(canvas);
  wheel(canvas);
  wheel(canvas);
  assert.equal(readout(), "Exposure +0.3 EV");
});

test("the readout drops trailing zeros the way the Basic panel's slider does", (t) => {
  t.after(deactivate);
  const { canvas, keydown, wheel, readout } = setup();
  keydown("A");
  assert.equal(readout(), "Exposure 0 EV");
  for (let i = 0; i < 60; i++) wheel(canvas);
  assert.equal(readout(), "Exposure +5 EV");
  for (let i = 0; i < 120; i++) wheel(canvas, 120);
  assert.equal(readout(), "Exposure -5 EV");
  for (let i = 0; i < 45; i++) wheel(canvas);
  assert.equal(readout(), "Exposure -0.5 EV");
});

test("an extension slider reads in its own units where core can say them (Safelight 3.2.10)", (t) => {
  t.after(deactivate);
  const { canvas, keydown, wheel, readout } = setup({ bindings: [{ id: "detail", key: "D", param: DETAIL }] }, { format: formatDetail });
  keydown("D");
  assert.equal(readout(), "Local Contrast · Detail 200");
  wheel(canvas);
  assert.equal(readout(), "Local Contrast · Detail 205");
});

test("an extension slider reads as stored on a core without api.params.format", (t) => {
  t.after(deactivate);
  const { canvas, keydown, wheel, readout } = setup({ bindings: [{ id: "detail", key: "D", param: DETAIL }] });
  keydown("D");
  assert.equal(readout(), "Local Contrast · Detail +1");
  wheel(canvas);
  assert.equal(readout(), "Local Contrast · Detail +1.05");
});
