// All languages of the app. A new one needs its file in this folder and a line in each of the two lists below.
import de from "./de.json";
import en from "./en.json";
import es from "./es.json";
import fi from "./fi.json";
import fr from "./fr.json";
import it from "./it.json";
import ja from "./ja.json";
import ko from "./ko.json";
import nb from "./nb.json";
import nl from "./nl.json";
import pl from "./pl.json";
import pt from "./pt.json";
import ptBR from "./pt-BR.json";
import ru from "./ru.json";
import sv from "./sv.json";
import tr from "./tr.json";
import zhCN from "./zh-CN.json";

/** English is the template: it defines all keys and stands in for missing translations. */
export type Texts = typeof en;
export { en };

/** By language ("de") or, for regional variants, language and country ("pt-BR"). */
export const LANGUAGES: Record<string, Partial<Texts>> = { de, en, es, fi, fr, it, ja, ko, nb, nl, pl, pt, "pt-BR": ptBR, ru, sv, tr, "zh-CN": zhCN };
