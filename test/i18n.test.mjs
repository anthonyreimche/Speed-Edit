// Speed Edit in the interface's language (Safelight 3.2.11, #326). Its text is
// keyed by the English: Preferences ▸ Speed Edit and the readout read it
// through api.i18n, and its settings section's title Safelight translates under
// the same key. A shortcut's label names a slider of any module, so Speed Edit
// translates it itself and registers it again when the language changes. Every
// locale file translates every key Speed Edit shows.
// Run: node --test "test/*.test.mjs"
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fakeI18n } from "./support/fake-i18n.mjs";

globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
const { activate, deactivate } = await import("../index.js");

const ROOT = new URL("../", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("safelight.json", ROOT), "utf8"));
const locale = (code) => JSON.parse(readFileSync(new URL(`locales/${code}.json`, ROOT), "utf8"));
const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

const Kit = new Proxy({}, { get: (_t, name) => Object.defineProperty(() => null, "name", { value: String(name) }) });
const { Button, Select, NumberInput, Toggle, Badge, Stack, Row, Section, Field, ShortcutField } = Kit;
const KIT = [Button, Select, NumberInput, Toggle, Badge, Stack, Row, Section, Field, ShortcutField];
const CONTROLS = { exposure: { min: -5, max: 5, step: 0.1 }, shadows: { min: -100, max: 100, step: 1 } };
// Another extension's slider, so the target menu has a group for it.
const DESCRIPTORS = {
  "halation.amount": {
    qualifiedKey: "halation.amount", localKey: "amount", stageId: "halation", stageName: "Halation",
    extensionId: "film", extensionName: "Film", glslType: "float", default: 0, range: { min: 0, max: 1 }, label: "Amount",
  },
};

function host({ bindings, stored = {}, language } = {}) {
  const { i18n, asked, change } = fakeI18n(language);
  const state = { photoId: "p1", params: {}, paramBag: {}, setParam() {}, commitEdit() {} };
  const useDevelopStore = () => state;
  useDevelopStore.getState = () => state;
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat() }),
    useReducer: (_r, init) => [init, () => {}],
    useEffect: () => {},
  };
  const registered = { actions: new Map(), sections: [], asked, change };
  const values = { ...stored, ...(bindings ? { bindings } : {}) };
  activate({
    react,
    stores: { useDevelopStore },
    ui: { Button, Select, NumberInput, Toggle, Badge, Stack, Row, Section, Field, tokens: {} },
    params: { list: () => Object.values(DESCRIPTORS), get: (k) => DESCRIPTORS[k] },
    components: { ShortcutField },
    develop: {
      adjustments: { list: () => [], get: () => 0, set() {} },
      controls: { list: () => [], get: (k) => CONTROLS[k] },
    },
    settings: { get: (k, d) => (k in values ? values[k] : d), set() {}, onChange: () => () => {} },
    registerKeybinding: (c) => registered.actions.set(c.id, c),
    unregisterKeybinding: (id) => registered.actions.delete(id),
    registerSlot: (c) => { registered.hud = c.component; },
    unregisterSlot() {},
    registerSettings: (c) => { registered.sections.push(c); },
    i18n,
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

function showReadout(h, actionId) {
  h.hud().props.ref({ parentElement: { parentElement: null, contains: () => true } });
  h.actions.get(actionId).handler();
  return expand(h.hud());
}

/** The literals the source hands to t(), which also covers words no state
 *  below reaches ("Built-in", "Extension"). */
function sourceKeys() {
  const source = readFileSync(new URL("index.js", ROOT), "utf8");
  return [...source.matchAll(/(?:^|[^\w$])t\(\s*"((?:[^"\\]|\\.)*)"/g)].map((m) => JSON.parse(`"${m[1]}"`));
}

/** Every key Speed Edit shows: what it registers, what Preferences and the
 *  readout ask for, on and off, with a binding to a slider that's gone, and
 *  every literal it translates. */
function shownKeys() {
  const keys = new Set([manifest.name, ...sourceKeys()]);
  const states = [
    { bindings: [{ id: "a", key: "A", param: "exposure" }, { id: "b", key: "S", param: "exposure" }, { id: "c", param: "gone.slider" }] },
    { stored: { enabled: false } },
  ];
  for (const state of states) {
    const h = host(state);
    for (const s of h.sections) if (s.title) keys.add(s.title);
    expand(h.sections[0].component());
    if (state.bindings) showReadout(h, "speed-edit.scrub.a");
    for (const k of h.asked) keys.add(k);
    deactivate();
  }
  return [...keys].sort();
}

test("declares the languages it ships, and needs the Safelight that reads them", () => {
  const files = readdirSync(new URL("locales/", ROOT)).map((f) => f.replace(/\.json$/, "")).sort();
  assert.deepEqual([...manifest.languages.available].sort(), files);
  assert.equal(manifest.minAppVersion, "3.2.11");
});

test("translates every key it shows, in every language, with the same placeholders", () => {
  const keys = shownKeys();
  for (const code of manifest.languages.available) {
    const table = locale(code);
    assert.deepEqual(keys.filter((k) => !(k in table)), [], `${code} is missing`);
    assert.deepEqual(Object.keys(table).filter((k) => !keys.includes(k)), [], `${code} has unused`);
    for (const k of keys) assert.deepEqual(placeholders(table[k]), placeholders(k), `${code} ${k}`);
  }
});

test("shows Preferences and the readout in the language in use, keeping Undo's step names in English", (t) => {
  t.after(deactivate);
  const fr = locale("fr");
  const h = host({ bindings: [{ id: "a", key: "A", param: "exposure" }], language: { language: "fr", messages: fr } });
  const tree = expand(h.sections[0].component());
  assert.ok(tree.some((e) => e.type === Section && e.props.title === fr["Key bindings"]));
  assert.ok(tree.some((e) => e.type === NumberInput && e.props.title === fr["Step per wheel notch"]));
  const options = tree.find((e) => e.type === Select).props.groups[0].items.map((o) => o.label);
  assert.ok(options.includes(fr.Exposure) && !options.includes("Exposure"));
  assert.ok(showReadout(h, "speed-edit.scrub.a").some((e) => e.type === Badge && e.children.includes(fr.Exposure)));
});

test("names each shortcut in the language in use, and again when it changes", (t) => {
  t.after(deactivate);
  const de = locale("de");
  const zh = locale("zh-Hans");
  const h = host({
    bindings: [{ id: "a", key: "A", param: "exposure" }, { id: "b", key: "S", param: "exposure" }, { id: "c", key: "H", param: "halation.amount" }],
    language: { language: "de", messages: de },
  });
  const label = (id) => h.actions.get(`speed-edit.scrub.${id}`).label;
  assert.equal(label("a"), de["Scrub {target}"].replace("{target}", de.Exposure));
  assert.equal(label("b"), de["Scrub {target} ({number})"].replace("{target}", de.Exposure).replace("{number}", "2"));
  assert.equal(label("c"), de["Scrub {target}"].replace("{target}", "Halation · Amount"));
  h.change("zh-Hans", zh);
  assert.equal(label("a"), zh["Scrub {target}"].replace("{target}", zh.Exposure));
});
