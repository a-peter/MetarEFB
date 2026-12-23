# Translating the METAR app

The app uses the language of the simulator if there is a translation, otherwise English. The user can also choose English.

## For translators

You only need a text editor.

1. Copy `src/locales/en.json` and name the copy after your language, e.g. `fr.json`, or `pt-BR.json` for a regional variant.
2. Translate only the text on the right of each colon:
   `"button.search": "Search"` becomes `"button.search": "Rechercher"`.
3. Save the file as UTF-8 and send it in.

Please note:

- Keep words in curly braces such as `{ident}` exactly as they are. The app replaces them with a value. You may move them
  within the text.
- Keep the quotation marks and the comma at the end of the line. Write a quotation mark inside a text as `\"`.
- Skip what you are unsure about: delete the line or leave the text empty (`""`), and the app shows it in English.
- Keep button texts and labels (`button.`, `label.`) short, there is little room for them.
- Start weather, cloud and wind texts in lower case unless your language requires a capital. The app capitalizes the
  beginning of a line.
- `language.name` is the name of your language in your language, e.g. `Français`.
- Codes such as METAR, QNH, BKN or VFR are the same in all languages.

How the weather texts are combined:

| Text | Use |
| --- | --- |
| `weather.light.RA` | Intensity and weather as one text, so that the words can agree |
| `weather.RA` | Without intensity, e.g. as a further part: "light drizzle and **rain**" |
| `weather.light`, `weather.heavy` | Rare combinations without a text of their own. If the word for "light" depends on the weather, use a neutral form such as "{weather} (light)" |
| `weather.thunderstormWith` | `{weather}` is one of the texts above. Use a comma if "with" would change its form |

## Adding a language

1. Put the file into `src/locales/`.
2. Add it to both lists in `src/locales/index.ts`.
3. Run `npm test`. It reports invalid files, unknown keys, damaged placeholders and missing texts.
4. Check in the simulator that the buttons and labels fit.
