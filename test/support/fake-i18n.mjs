// A stand-in for api.i18n: it reads `messages`, keyed by the English, fills
// `{name}` placeholders the way core does, and records every key asked for.
// `change(language, messages)` switches language and tells the listeners.

const fill = (text, values) =>
  text.replace(/\{(\w+)\}/g, (token, name) => (values?.[name] === undefined ? token : String(values[name])));

export function fakeI18n({ language = "en", messages = {} } = {}) {
  const asked = new Set();
  const listeners = new Set();
  let current = { language, messages };
  const t = (key, values) => {
    asked.add(key);
    return fill(current.messages[key] ?? key, values);
  };
  const i18n = {
    t,
    useT: () => t,
    language: () => current.language,
    useLanguage: () => current.language,
    onChange: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const change = (nextLanguage, nextMessages) => {
    current = { language: nextLanguage, messages: nextMessages };
    for (const listener of listeners) listener(nextLanguage);
  };
  return { i18n, asked, change };
}
