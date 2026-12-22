// All languages of the app. A new one needs its file in this folder and a line in each of the two lists below.
import de from "./de.json";
import en from "./en.json";

/** English is the template: it defines all keys and stands in for missing translations. */
export type Texts = typeof en;
export { en };

/** By language ("de") or, for regional variants, language and country ("pt-BR"). */
export const LANGUAGES: Record<string, Partial<Texts>> = { de, en };
