// Preferences and HUD chrome through a fake host: every control is the app's
// ui kit (never a hand-built <button>, <select> or <input>), and every colour is
// a ui token rather than a raw CSS variable. Run: node --test "test/*.test.mjs"
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { fakeI18n } from "./support/fake-i18n.mjs";

const listeners = new Map();
globalThis.window = {
  addEventListener: (type, fn) => listeners.set(type, fn),
  removeEventListener: (type) => listeners.delete(type),
};
const { activate, deactivate } = await import("../index.js");

const Button = () => null;
const Select = () => null;
const NumberInput = () => null;
const Toggle = () => null;
const Badge = () => null;
const Stack = () => null;
const Row = () => null;
const Section = () => null;
const Field = () => null;
const ShortcutField = () => null;
const KIT = [Button, Select, NumberInput, Toggle, Badge, Stack, Row, Section, Field, ShortcutField];
const tokens = {
  border: "T-border", surface2: "T-surface2", textPrimary: "T-primary", textSecondary: "T-secondary",
  textMuted: "T-muted", labelRed: "T-red", fontMono: "T-mono", accent: "T-accent",
  shadowOverlay: "T-shadow-overlay",
};
const CONTROLS = {
  exposure: { min: -5, max: 5, step: 0.1 }, contrast: { min: -100, max: 100, step: 1 },
  whites: { min: -100, max: 100, step: 1 },
};

function host(bindings, stored = {}) {
  const state = { photoId: "p1", params: {}, paramBag: {}, setParam() {}, commitEdit() {} };
  const useDevelopStore = () => state;
  useDevelopStore.getState = () => state;
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat() }),
    useReducer: (_r, init) => [init, () => {}],
    useEffect: (fn) => { fn(); },
    useState: (v) => [v, () => {}],
  };
  const registered = { actions: new Map(), saved: {} };
  const values = { ...stored, ...(bindings ? { bindings } : {}) };
  activate({
    react,
    stores: { useDevelopStore },
    ui: { Button, Select, NumberInput, Toggle, Badge, Stack, Row, Section, Field, tokens },
    params: { list: () => [], get: () => undefined },
    components: { ShortcutField },
    develop: {
      adjustments: { list: () => [], get: () => 0, set() {} },
      controls: { list: () => [], get: (k) => CONTROLS[k] },
    },
    settings: {
      get: (k, d) => (k in values ? values[k] : d),
      set: (k, v) => { registered.saved[k] = v; },
      onChange: () => () => {},
    },
    registerKeybinding: (c) => registered.actions.set(c.id, c),
    unregisterKeybinding: (id) => registered.actions.delete(id),
    registerSlot: (c) => { registered.hud = c.component; },
    unregisterSlot() {},
    registerSettings: (c) => { registered.settings = c.component; },
    i18n: fakeI18n().i18n,
  });
  return registered;
}

/** Every element of a rendered tree, expanding the extension's own components
 *  and the element-valued props a kit component renders (labels, headers). */
function expand(node) {
  if (Array.isArray(node)) return node.flatMap(expand);
  if (!node || typeof node !== "object") return [];
  const own = typeof node.type === "function" && !KIT.includes(node.type);
  const slots = [node.props.label, node.props.right].flatMap(expand);
  const rendered = own ? expand(node.type(node.props)) : node.children.flatMap(expand);
  return [node, ...slots, ...rendered];
}

const styles = (tree) => tree.map((e) => JSON.stringify(e.props.style ?? {}));
const texts = (tree) => tree.flatMap((e) => e.children.filter((c) => typeof c === "string"));

function showReadout(actionId) {
  const { hud, actions } = host();
  const page = { parentElement: null, contains: () => true };
  hud().props.ref({ parentElement: page });
  actions.get(actionId).handler();
  return expand(hud());
}

test("preferences are built from the ui kit alone", (t) => {
  t.after(deactivate);
  const tree = expand(host().settings());
  assert.deepEqual(tree.filter((e) => typeof e.type === "string" && e.type !== "span" && e.type !== "div"), []);
  for (const kit of [Button, Select, NumberInput, Toggle, Stack, Row, Section, Field, ShortcutField]) {
    assert.ok(tree.some((e) => e.type === kit), `${kit.name} is missing`);
  }
});

test("preferences take their colours from the ui tokens", (t) => {
  t.after(deactivate);
  const tree = expand(host([{ id: "a", key: "A", param: "exposure" }, { id: "b", key: "A", param: "contrast" }]).settings());
  assert.equal(styles(tree).filter((s) => s.includes("var(--")).length, 0);
  assert.ok(styles(tree).some((s) => s.includes("T-muted")));
});

test("preferences set no type inline and carry no help text", (t) => {
  t.after(deactivate);
  const tree = expand(host().settings());
  assert.equal(styles(tree).filter((s) => /fontSize|fontFamily|letterSpacing|textTransform/.test(s)).length, 0);
  assert.deepEqual(texts(tree).filter((s) => /Hold a key|Tip:|^step$/.test(s)), []);
  const enable = tree.find((e) => e.type === Toggle && e.props.label?.children?.includes("Enable Speed Edit"));
  assert.match(enable.props.label.props.title, /roll the wheel/);
  assert.ok(tree.some((e) => e.type === NumberInput && e.props.title === "Step per wheel notch"));
  assert.ok(tree.some((e) => e.type === Section && e.props.title === "Key bindings"));
});

test("the readout takes its colours from the ui tokens", (t) => {
  t.after(deactivate);
  const shown = showReadout("speed-edit.scrub.shadows");
  assert.ok(shown.some((e) => e.props.style?.border?.includes("T-border")));
  assert.equal(styles(shown).filter((s) => s.includes("var(--")).length, 0);
});

test("the readout is a kit badge and a value, with no caption or shadow literal", (t) => {
  t.after(deactivate);
  const shown = showReadout("speed-edit.scrub.shadows");
  assert.ok(shown.some((e) => e.type === Badge && e.children.includes("Shadows")));
  assert.equal(styles(shown).filter((s) => /fontSize|rgba/.test(s)).length, 0);
  assert.deepEqual(texts(shown).filter((s) => /scroll|Shift/.test(s)), []);
});

test("bare text takes core's 11px type class, not the page's 16px default", (t) => {
  t.after(deactivate);
  const chip = showReadout("speed-edit.scrub.shadows").find((e) => e.children.some((c) => c?.props?.style?.fontWeight === 600));
  assert.match(chip.props.className, /\btext-\[11px\]/, "the readout value falls to 16px");
  deactivate();
  const arrow = expand(host().settings()).find((e) => e.type === "span" && e.children.includes("→"));
  assert.match(arrow.props.className ?? "", /\btext-\[11px\]/, "the binding arrow falls to 16px");
});

test("each binding's key is core's shortcut field for its action, not a recorder of its own", (t) => {
  t.after(deactivate);
  const tree = expand(host([{ id: "one", key: "A", param: "exposure" }, { id: "two", param: "contrast" }]).settings());
  const fields = tree.filter((e) => e.type === ShortcutField).map((e) => e.props.actionId);
  assert.deepEqual(fields, ["speed-edit.scrub.one", "speed-edit.scrub.two"]);
  assert.ok(!tree.some((e) => e.type === Button && e.children.some((c) => /press/.test(String(c)))));
  assert.ok(!tree.some((e) => e.type === Badge && /duplicate|used by/.test(e.children.join(""))));
});

test("the bindings stand aside while Speed Edit is off, since none of their keys are live", (t) => {
  t.after(deactivate);
  const tree = expand(host(undefined, { enabled: false }).settings());
  assert.ok(!tree.some((e) => e.type === Section && e.props.title === "Key bindings"));
  assert.ok(!tree.some((e) => e.type === ShortcutField));
});

test("adding a binding gives it an unbound shortcut of its own", (t) => {
  t.after(deactivate);
  const h = host([{ id: "one", key: "A", param: "exposure" }]);
  const add = expand(h.settings()).find((e) => e.type === Button && e.children.includes("+ Add"));
  add.props.onClick();
  const [kept, added] = h.saved.bindings;
  assert.equal(kept.id, "one");
  assert.ok(added.id && added.id !== "one");
  assert.ok(!added.key);
});

test("reset defaults brings the default keys back under fresh shortcuts", (t) => {
  t.after(deactivate);
  const h = host();
  const before = [...h.actions.keys()];
  const reset = expand(h.settings()).find((e) => e.type === Button && e.children.includes("Reset defaults"));
  reset.props.onClick();
  const after = h.saved.bindings;
  assert.deepEqual(after.map((b) => b.key), before.map((id) => h.actions.get(id).defaultCombo));
  assert.ok(after.every((b) => !before.includes("speed-edit.scrub." + b.id)), "a rebind of the old default would survive the reset");
});

test("the readout floats on core's overlay shadow token, not a class core no longer builds", (t) => {
  t.after(deactivate);
  const shown = showReadout("speed-edit.scrub.shadows");
  assert.ok(!shown.some((e) => /\bshadow-/.test(e.props.className ?? "")), "shadow-lg has no CSS in core");
  assert.ok(shown.some((e) => e.props.style?.boxShadow === "T-shadow-overlay"));
});

test("every binding's key cell is one width, so the sliders line up whatever the key", (t) => {
  t.after(deactivate);
  const tree = expand(host([
    { id: "a", key: "Z", param: "contrast" },
    { id: "b", key: "W", param: "whites" },
    { id: "c", key: "Ctrl+Shift+A", param: "exposure" },
  ]).settings());
  const cells = tree.filter((e) => e.children.some((c) => c?.type === ShortcutField));
  assert.equal(cells.length, 3, "each shortcut field sits in a cell of its own");
  const looks = new Set(cells.map((e) => JSON.stringify(e.props.style)));
  assert.equal(looks.size, 1);
  const { style } = cells[0].props;
  assert.ok(style.minWidth || style.width, "the key cell has no fixed width");
  assert.equal(style.flex, "0 0 auto");
});

test("a step per notch of zero or below is kept above zero", (t) => {
  t.after(deactivate);
  for (const [param, typed] of [["contrast", 0], ["contrast", -3], ["exposure", 0], ["exposure", -0.5]]) {
    const h = host([{ id: "a", key: "Z", param }]);
    const field = expand(h.settings()).find((e) => e.type === NumberInput && e.props.title === "Step per wheel notch");
    assert.ok(field.props.min > 0, "the field offers no minimum");
    field.props.onChange(typed);
    assert.ok(h.saved.bindings[0].step > 0, `${param} saved a step of ${h.saved.bindings[0].step}`);
    deactivate();
  }
});

test("the enable tooltip says scrubs move the photo's own sliders, not a mask's", (t) => {
  t.after(deactivate);
  const tree = expand(host().settings());
  const enable = tree.find((e) => e.type === Toggle && e.props.label?.children?.includes("Enable Speed Edit"));
  assert.match(enable.props.label.props.title, /not a mask/);
});

test("the exposure step field starts at and stops at core's slider step", (t) => {
  t.after(deactivate);
  const h = host([{ id: "a", key: "A", param: "exposure" }]);
  const field = expand(h.settings()).find((e) => e.type === NumberInput && e.props.title === "Step per wheel notch");
  assert.equal(field.props.value, 0.1);
  assert.equal(field.props.min, 0.1);
  assert.equal(field.props.step, 0.1);
  field.props.onChange(0.01);
  assert.equal(h.saved.bindings[0].step, 0.1);
});
