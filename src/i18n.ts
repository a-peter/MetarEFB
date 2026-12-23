import { en, LANGUAGES, Texts } from "./locales";

export type TextKey = keyof Texts;

let current: Partial<Texts> = en;

/** The best match for a language tag such as "de-DE", else English. */
const findTexts = (tag: string): Partial<Texts> => LANGUAGES[tag] || LANGUAGES[tag.split("-")[0]] || en;

/** The name of the language used for a language tag, or null if that is English. */
export function translationName(tag: string): string | null {
  const texts = findTexts(tag);
  return texts === en ? null : texts["language.name"] || tag;
}

/** Selects the language for a language tag. Returns whether the language changed. */
export function setLanguage(tag: string): boolean {
  const texts = findTexts(tag);
  const changed = texts !== current;
  current = texts;
  return changed;
}

export const hasText = (key: string): key is TextKey => Object.prototype.hasOwnProperty.call(en, key);

/** The text in the current language, with placeholders such as {ident} replaced. */
export function t(key: TextKey, values: Record<string, string | number> = {}): string {
  return (current[key] || en[key]).replace(/\{(\w+)\}/g, (all, name) => (name in values ? String(values[name]) : all));
}
