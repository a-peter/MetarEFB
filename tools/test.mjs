// Checks of the translations and the runway map, then parser checks, mostly with the sample METARs from the Flow widget.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { build } from "esbuild";
import { ROOT } from "./config.mjs";

const { outputFiles } = await build({
  stdin: { contents: 'export * from "./metar"; export * from "./describe"; export * from "./i18n"; export * from "./locales"; export * from "./runways";', resolveDir: path.join(ROOT, "src") },
  bundle: true,
  format: "esm",
  write: false,
});
const { cloudText, parseMetar, flightCategory, colourState, describeMetar, windText, setLanguage, t, en, LANGUAGES, layoutRunways } = await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString("base64")}`
);

// Translations: missing texts are only reported, because the app shows the English ones instead.
const placeholders = (text) => (text.match(/\{\w*\}?|\}/g) || []).sort().join(" ");
const problems = [];
const localeFiles = (await readdir(path.join(ROOT, "src/locales"))).filter((f) => f.endsWith(".json"));
for (const file of localeFiles) {
  const code = file.replace(".json", "");
  let texts;
  try {
    texts = JSON.parse((await readFile(path.join(ROOT, "src/locales", file), "utf8")).replace(/^\uFEFF/, ""));
  } catch (e) {
    problems.push(`${file}: no valid JSON (${e.message})`);
    continue;
  }
  if (!LANGUAGES[code]) problems.push(`${file}: not listed in src/locales/index.ts`);
  for (const [key, text] of Object.entries(texts)) {
    if (!(key in en)) problems.push(`${file}: unknown key "${key}"`);
    else if (typeof text !== "string") problems.push(`${file}: "${key}" is no text`);
    else if (text && placeholders(text) !== placeholders(en[key])) {
      problems.push(`${file}: "${key}" needs the placeholders ${placeholders(en[key]) || "(none)"}`);
    }
  }
  const missing = Object.keys(en).filter((key) => !texts[key]);
  if (missing.length) console.warn(`${file}: ${missing.length} texts missing, shown in English: ${missing.join(", ")}`);
}
assert.deepEqual(problems, []);

// Runway map, with runways as the simulator reports them.
const MAP = 240;
const airports = JSON.parse(await readFile(path.join(ROOT, "tools/runways.json"), "utf8"));
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
for (const [ident, runways] of Object.entries(airports)) {
  const strips = layoutRunways(runways, MAP);
  const scales = strips.map((s, i) => distance(s.start, s.end) / runways[i].length);
  assert.ok(Math.max(...scales) - Math.min(...scales) < 1e-9, `${ident}: all lengths have the same scale`);

  const ends = strips.flatMap((s) => [s.start, s.end]);
  const labels = strips.flatMap((s) => s.labels);
  labels.forEach((label, i) => {
    const name = `${ident} ${label.text}`;
    assert.ok([label.x, label.y].every((v) => v > 5 && v < MAP - 5), `${name} is inside the square`);
    assert.ok(ends.every((end, j) => j === i || distance(label, end) > distance(label, ends[i])), `${name} is at its own runway`);
    for (const other of labels.slice(i + 1)) {
      const isApart = Math.abs(label.x - other.x) > (label.text.length + other.text.length) * 3.9 || Math.abs(label.y - other.y) > 11;
      assert.ok(isApart, `${name} does not overlap ${other.text}`);
    }
  });
}
{
  const [r0927, r18C, r18L, r18R] = layoutRunways(airports.EHAM, MAP);
  assert.deepEqual([r0927, r18C, r18L, r18R].map((s) => s.labels.map((l) => l.text).join("/")), ["09/27", "18C/36C", "18L/36R", "18R/36L"]);
  assert.ok(r18R.end.x < r18C.start.x && r18C.start.x < r18L.start.x, "west to east");
  assert.ok(r18R.end.y < r18C.end.y && r18R.start.y < r18R.end.y, "18R is in the north and begins there");
  assert.deepEqual(layoutRunways([], MAP), []);

  // Close parallel runways do not touch: 17C/17R and 18L/18R in Dallas.
  const dallas = layoutRunways(airports.KDFW, MAP);
  const strip = (name) => dallas.find((s) => s.labels.some((l) => l.text === name));
  for (const [one, two] of [["17C", "17R"], ["18L", "18R"]]) {
    const [a, b] = [strip(one), strip(two)];
    const gap = Math.abs((a.start.x + a.end.x - b.start.x - b.end.x) / 2) - (a.width + b.width) / 2;
    assert.ok(gap > 2, `gap between ${one} and ${two}: ${gap}`);
  }
}

let m = parseMetar("METAR EDDH 221250Z AUTO 14005KT 100V180 9000 BKN004 05/04 Q1009 TEMPO 4500 BR");
assert.equal(m.icao, "EDDH");
assert.deepEqual([m.time, m.day], ["12:50Z", 22]);
assert.deepEqual(m.wind, { degrees: 140, speed: 5, gusts: null, from: 100, to: 180 });
assert.equal(m.visibility.meters, 9000);
assert.deepEqual(m.clouds, [{ code: "BKN", height: 400 }]);
assert.deepEqual([m.tempC, m.dewC, m.qnhHpa], [5, 4, 1009]);
assert.deepEqual(m.conditions, []); // BR belongs to the TEMPO group
assert.equal(flightCategory(m).label, "LIFR");
assert.equal(colourState(m).label, "YLO");

m = parseMetar("KLAX 221436Z 10006KT 1 3/4SM R25L/4500VP6000FT BCFG BR BKN270 11/10 A3001 RMK AO2 VIS SE-S 1 FG SCT000");
assert.equal(m.visibility.miles, 1.75);
assert.deepEqual(m.conditions, ["BCFG", "BR"]);
assert.deepEqual(m.clouds, [{ code: "BKN", height: 27000 }]);
assert.equal(m.qnhInhg, 30.01);
assert.equal(m.qnhHpa, 1016);

m = parseMetar("ENDU 220920Z VRB01KT 9999 1800W BCFG FEW001 SCT004 BKN045 M01/M01 Q1026 TEMPO 1200 PRFG BKN004");
assert.equal(m.wind.degrees, null);
assert.equal(m.visibility.text, ">= 10 km");
assert.deepEqual([m.tempC, m.dewC], [-1, -1]);
assert.equal(m.clouds.length, 3);

m = parseMetar("EDWE 281420Z AUTO 24003KT 210V270 0600 R25/0800N FG VV/// 02/02 Q1031");
assert.deepEqual([m.visibility.meters, m.clouds.length, m.conditions[0]], [600, 0, "FG"]);

m = parseMetar("LOWS 281420Z 35004KT 0900 R15/1400D FZFG VV002 M03/M03 Q1028");
assert.deepEqual(m.clouds, [{ code: "VV", height: 200 }]);

m = parseMetar("UUEE 281400Z 24010G15MPS CAVOK 07/M06 Q1018 NOSIG");
assert.deepEqual([m.wind.speed, m.wind.gusts, m.dewC], [19, 29, -6]);
assert.equal(flightCategory(m).label, "VFR");

// Missing groups must neither throw nor swallow the following ones.
m = parseMetar("XXXX 281400Z AUTO /////KT //// // ////// ///// Q1018");
assert.deepEqual([m.wind, m.visibility, m.tempC, m.qnhHpa], [null, null, null, 1018]);

// Cumulonimbus and towering cumulus, also without height or amount.
m = parseMetar("ENBR 221650Z 18015KT 9999 FEW012CB SCT020TCU BKN///CB //////TCU BKN030/// ////// 06/03 Q0998");
assert.deepEqual(m.clouds, [
  { code: "FEW", height: 1200, type: "CB" },
  { code: "SCT", height: 2000, type: "TCU" },
  { code: "BKN", height: null, type: "CB" },
  { code: "///", height: null, type: "TCU" },
  { code: "BKN", height: 3000 },
]);
assert.deepEqual(m.clouds.map(cloudText), [
  "FEW CB 1200 ft", "SCT TCU 2000 ft", "BKN CB (height unknown)", "TCU (height unknown)", "BKN 3000 ft",
]);
assert.deepEqual([m.tempC, flightCategory(m).label], [6, "VFR"]);

// Plain text of the coded groups.
assert.deepEqual(describeMetar("METAR EHAM 221625Z 20001KT 9999 -DZRA FEW009 BKN014CB 07/06 Q1009 TEMPO BKN009"), {
  observed: [
    ["-DZRA", "Light drizzle and rain"],
    ["FEW009", "Few clouds (1-2/8) at 900 ft above airfield"],
    ["BKN014CB", "Broken clouds (5-7/8) at 1400 ft above airfield, cumulonimbus (thundercloud)"],
  ],
  supplementary: [["TEMPO", "Forecast (next 2 h), temporarily: broken clouds (5-7/8) at 900 ft above airfield"]],
});
const meaning = (group) => (describeMetar(`XXXX 281400Z AUTO ${group} 07/06 Q1018`).observed[0] || [])[1];
for (const [group, text] of [
  // All codes of the DWD table "Present or forecast weather", then usual combinations.
  ["DZ", "Moderate drizzle"],
  ["RA", "Moderate rain"],
  ["SN", "Moderate snow"],
  ["SG", "Moderate snow grains"],
  ["PL", "Moderate ice pellets"],
  ["GR", "Moderate hail"],
  ["GS", "Moderate small hail or snow pellets"],
  ["UP", "Unknown precipitation"],
  ["BR", "Mist"],
  ["FG", "Fog"],
  ["FU", "Smoke"],
  ["VA", "Volcanic ash"],
  ["DU", "Widespread dust"],
  ["SA", "Sand"],
  ["HZ", "Haze"],
  ["PO", "Dust or sand whirls"],
  ["SQ", "Squalls"],
  ["FC", "Funnel cloud or tornado"],
  ["SS", "Moderate sandstorm"],
  ["DS", "Moderate duststorm"],
  ["-RA", "Light rain"],
  ["+SN", "Heavy snow"],
  ["+DS", "Heavy duststorm"],
  ["MIFG", "Shallow fog"],
  ["BCFG", "Patches of fog"],
  ["PRFG", "Partial fog"],
  ["DRSN", "Low drifting snow"],
  ["DRDU", "Low drifting dust"],
  ["BLSN", "Blowing snow"],
  ["+BLSN", "Heavy blowing snow"],
  ["BLSA", "Blowing sand"],
  ["SH", "Showers"],
  ["SHRA", "Moderate showers of rain"],
  ["-SHRASN", "Light showers of rain and snow"],
  ["SHGS", "Moderate showers of small hail or snow pellets"],
  ["SHUP", "Showers of unknown precipitation"],
  ["TS", "Thunderstorm"],
  ["TSRA", "Thunderstorm with moderate rain"],
  ["+TSRAGR", "Thunderstorm with heavy rain and hail"],
  ["TSUP", "Thunderstorm with unknown precipitation"],
  ["FZRA", "Moderate freezing rain"],
  ["-FZDZ", "Light freezing drizzle"],
  ["FZFG", "Freezing fog"],
  ["FZUP", "Unknown freezing precipitation"],
  ["VCFG", "Fog in the vicinity"],
  ["VCSH", "Showers in the vicinity"],
  ["VCTS", "Thunderstorm in the vicinity"],
  ["VCPO", "Dust or sand whirls in the vicinity"],
  ["VCBLSN", "Blowing snow in the vicinity"],
  ["+RASNPL", "Heavy rain, snow and ice pellets"],
  ["+FC", "Tornado or waterspout"],
]) {
  assert.equal(meaning(group), text, group);
  assert.deepEqual(parseMetar(`XXXX 281400Z ${group} BKN008 07/06 Q1018`).conditions, [group]);
}
for (const [group, text] of [
  ["VV002", "Sky obscured, vertical visibility 200 ft above airfield"],
  ["SCT020TCU", "Scattered clouds (3-4/8) at 2000 ft above airfield, towering cumulus"],
  ["BKN///CB", "Broken clouds (5-7/8) at unknown height, cumulonimbus (thundercloud)"],
  ["//////CB", "Clouds of unknown amount at unknown height, cumulonimbus (thundercloud)"],
  ["CAVOK", "Visibility 10 km or more, no significant clouds or weather"],
  ["XXYY", undefined],
]) {
  assert.equal(meaning(group), text, group);
}
assert.deepEqual(describeMetar("METAR EDDH 221250Z 9000 05/04 Q1009 BECMG FM1330 24015G25KT 4500 BR NSC TEMPO TL1500 +SHRA RMK QFE 750").supplementary, [
  ["BECMG", "Forecast (next 2 h), becoming: from 13:30Z; wind 240° / 15 kt, gusts 25 kt; visibility 4500 m; mist; no significant clouds"],
  ["TEMPO", "Forecast (next 2 h), temporarily: until 15:00Z; heavy showers of rain"],
  ["RMK", "QFE 750"],
]);
// Recent weather is no current condition.
const recent = "METAR EDDF 061150Z 23008KT 4000 -DZ BKN008 03/02 Q1008 RESN NOSIG";
assert.deepEqual(parseMetar(recent).conditions, ["-DZ"]);
assert.deepEqual(describeMetar(recent).supplementary, [
  ["RESN", "Recent snow"],
  ["NOSIG", "Forecast (next 2 h): no significant changes"],
]);

assert.equal(meaning("+TS"), "Heavy thunderstorm");
assert.equal(meaning("-UP"), "Light unknown precipitation");
assert.equal(windText(parseMetar("XXXX VRB03KT").wind), "variable / 3 kt");
assert.equal(windText(parseMetar("XXXX 00000KT").wind), "calm");

// Language selection and the German texts.
assert.deepEqual(["de-DE", "de-DE", "xx-XX", "", "de"].map(setLanguage), [true, false, true, false, true]);
for (const [group, text] of [
  ["-RA", "Leichter Regen"],
  ["-DZRA", "Leichter Sprühregen und Regen"],
  ["+RASNPL", "Starker Regen, Schnee und Eiskörner"],
  ["-SHRA", "Leichte Regenschauer"],
  ["-SHRASN", "Leichte Schauer (Regen und Schnee)"],
  ["+TSRAGR", "Gewitter, starker Regen und Hagel"],
  ["VCTS", "Gewitter in der Umgebung"],
  ["+BLSN", "Schneetreiben (stark)"],
  ["BKN014CB", "Durchbrochene Bewölkung (5-7/8) in 1400 ft über dem Platz, Cumulonimbus (Gewitterwolke)"],
]) {
  assert.equal(meaning(group), text, group);
}
assert.deepEqual(describeMetar(recent).supplementary, [
  ["RESN", "Kürzlich: Schnee"],
  ["NOSIG", "Vorhersage (nächste 2 h): keine signifikanten Änderungen"],
]);
// An unfinished translation falls back to English.
LANGUAGES.xx = { "button.search": "Zoek", "button.nearby": "" };
setLanguage("xx-XX");
assert.deepEqual([t("button.search"), t("button.nearby"), t("status.loading", { ident: "EHAM" })], ["Zoek", "Nearby", "Loading EHAM ..."]);

console.log("All checks passed.");
