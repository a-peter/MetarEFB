// Checks of the translations and the runway map, then parser checks, mostly with the sample METARs from the Flow widget.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { build } from "esbuild";
import { ROOT } from "./config.mjs";

const { outputFiles } = await build({
  stdin: { contents: 'export * from "./metar"; export * from "./describe"; export * from "./remarks"; export * from "./i18n"; export * from "./locales"; export * from "./runways"; export * from "./mapLayout"; export * from "./taf"; export * from "./simbrief";', resolveDir: path.join(ROOT, "src") },
  bundle: true,
  format: "esm",
  write: false,
});
const { cloudLine, cloudText, parseMetar, flightCategory, colourState, describeMetar, describeRemarks, windText, setLanguage, translationName, t, en, LANGUAGES, layoutRunways, layoutMap, project, unproject, fitView, panView, zoomView, SURFACE_COLORS, parseTaf, isCurrent, isExpired, parseFlightPlan, problemOf, isOutdated, plannedRunways } = await import(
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

// Every runway surface of the SDK has a colour.
const sdkTypes = await readFile(path.join(ROOT, "node_modules/@microsoft/msfs-sdk/msfssdk.d.ts"), "utf8");
const surfaces = sdkTypes.match(/enum RunwaySurfaceType \{([^}]*)\}/)[1].match(/\w+ = \d+/g);
assert.ok(surfaces.length >= 32);
assert.deepEqual(surfaces.filter((s) => !SURFACE_COLORS[s.split(" = ")[1]]), []);

// Map of the nearby airports: all of them are visible, the closest scale is limited, labels do not cover each other.
{
  const center = { lat: 52.36, lon: 13.5 };
  const nearby = [[0.6, 271], [5.6, 251], [6.7, 149], [7.8, 328], [8, 348], [8.4, 46], [8.9, 297], [9.2, 115], [10.2, 148], [10.9, 321]].map(([nm, deg], i) => ({
    ident: `ED${10 + i}`,
    category: i % 2 ? "MVFR" : undefined,
    lat: center.lat + (nm / 60) * Math.cos((deg * Math.PI) / 180),
    lon: center.lon + ((nm / 60) * Math.sin((deg * Math.PI) / 180)) / Math.cos((center.lat * Math.PI) / 180),
  }));
  for (const [width, height] of [[448, 460], [660, 280]]) {
    const view = fitView(center, nearby, width, height, 16);
    const { radiusNm } = view;
    const { markers, scaleBar } = layoutMap(view, center, nearby, width, height, 16);
    if (width > 500) continue; // little space, so some have no label
    assert.ok(markers.every(({ x, y }) => x > 0 && y > 0 && x < width && y < height));
    assert.ok(markers.every(({ label: l }) => l.left >= 0 && l.top >= 0 && l.left + l.width <= width && l.top + l.height <= height));
    const covers = (a, b) => a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;
    assert.ok(markers.every((a, i) => markers.every((b, k) => i === k || !covers(a.label, b.label))), "labels are free");
    assert.equal(scaleBar.width, 7 * 16, "the scale bar always has the same width");
    assert.ok(Math.abs((scaleBar.width / scaleBar.nm) * radiusNm - Math.max(width, height) / 2) < 1e-6);
  }
  assert.ok(Math.abs(fitView(center, [center], 400, 400, 16).radiusNm - 2) < 1e-9);
  const near = project({ lat: 60, lon: 179.9 }, { lat: 60.1, lon: -179.9 });
  assert.ok(Math.abs(near.x - 6) < 0.05 && Math.abs(near.y + 6) < 0.05, "across the 180th meridian");

  // Zooming keeps the place under the mouse, dragging moves the map with it.
  const view = { center: { lat: 47.26, lon: 11.35 }, radiusNm: 25 };
  const pixels = (v, place) => { const { x, y } = project(v.center, place); return [x, y].map((n) => (n * 200) / v.radiusNm); };
  const place = unproject(view.center, 10, -5);
  const same = (a, b) => assert.ok(a.every((n, i) => Math.abs(n - b[i]) < 0.5), `${a} ${b}`);
  same(pixels(view, place), [80, -40]);
  same(pixels(zoomView(view, 0.5, 80, -40, 400), place), [80, -40]);
  assert.equal(zoomView(view, 0.5, 80, -40, 400).radiusNm, 12.5);
  same(pixels(panView(view, 30, 50, 400), place), [110, 10]);
}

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
assert.deepEqual([m.tempC, flightCategory(m).label], [6, "MVFR"]); // exactly 3000 ft

assert.deepEqual(parseMetar("XXXX SCT020TCU BKN010CB OVC030 BKN///CB //////TCU VV002").clouds.map(cloudLine), [
  "2000 ft: Scattered clouds (3-4/8), towering cumulus",
  "1000 ft: Broken clouds (5-7/8), cumulonimbus (thundercloud)",
  "3000 ft: Overcast (8/8)",
  "Broken clouds (5-7/8) at unknown height, cumulonimbus (thundercloud)",
  "Clouds of unknown amount at unknown height, towering cumulus",
  "Sky obscured, vertical visibility 200 ft above airfield",
]);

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
]);
// Recent weather is no current condition.
const recent = "METAR EDDF 061150Z 23008KT 4000 -DZ BKN008 03/02 Q1008 RESN NOSIG";
assert.deepEqual(parseMetar(recent).conditions, ["-DZ"]);
assert.deepEqual(describeMetar(recent).supplementary, [
  ["RESN", "Recent snow"],
  ["NOSIG", "Forecast (next 2 h): no significant changes"],
]);

// US reports, with the examples of FAA-H-8083-28A, chapter 24.4.
m = parseMetar("METAR KOKC 011955Z AUTO 22015G25KT 180V250 3/4SM R17L/2600FT +TSRA BR OVC010CB 18/16 A2992 RMK AO2 TSB25 TS OHD MOV E SLP132");
assert.deepEqual([m.icao, m.time, m.day, m.visibility.text, m.conditions, m.tempC, m.dewC, m.qnhInhg], ["KOKC", "19:55Z", 1, "3/4 SM", ["+TSRA", "BR"], 18, 16, 29.92]);
assert.deepEqual(m.wind, { degrees: 220, speed: 15, gusts: 25, from: 180, to: 250 });
assert.deepEqual(["M1/4SM", "1 1/2SM", "5SM", "P6SM", "10SM"].map((v) => parseMetar(`SPECI KAAA 011955Z 340112KT ${v} 02/ A2992`).visibility.text), ["< 1/4 SM", "1 1/2 SM", "5 SM", ">= 6 SM", ">= 10 SM"]);
m = parseMetar("SPECI KAAA 011955Z COR 340112KT 10SM CLR 02/ A2992");
assert.deepEqual([m.icao, m.wind.speed, m.tempC, m.dewC, m.qnhInhg], ["KAAA", 112, 2, null, 29.92]);
for (const [groups, category] of [["10SM BKN031", "VFR"], ["10SM OVC030", "MVFR"], ["5SM CLR", "MVFR"], ["3SM CLR", "MVFR"], ["2 1/2SM CLR", "IFR"], ["10SM BKN005", "IFR"], ["10SM VV004", "LIFR"], ["M1/4SM CLR", "LIFR"]]) {
  assert.equal(flightCategory(parseMetar(`KAAA 011955Z 00000KT ${groups} 02/01 A2992`)).label, category, groups);
}
for (const [group, text] of [
  ["R17L/2600FT", "Runway visual range on runway 17L: 2600 ft"],
  ["R01L/0600V1000FT", "Runway visual range on runway 01L: 600 to 1000 ft, varying"],
  ["R01L/M0600FT", "Runway visual range on runway 01L: < 600 ft"],
  ["R27/P6000FT", "Runway visual range on runway 27: > 6000 ft"],
  ["R25/0800N", "Runway visual range on runway 25: 800 m, no change"],
  ["-FZRAPL", "Light freezing rain and ice pellets"],
  ["VCBLSA", "Blowing sand in the vicinity"],
  ["OVC///", "Overcast (8/8), height not reported or below the airfield"],
  ["CLR", "No clouds detected by the automatic station (USA: up to 12000 ft)"],
]) assert.equal(meaning(group), text, group);

const remarks = (text, report = "KOKC 011955Z 22015KT 10SM 18/16 A2992") => describeRemarks(`${report} RMK ${text}`);
for (const [code, text] of [
  ["TORNADO B13 6 NE", "Tornado: began 19:13Z, 6 mi northeast"],
  ["AO1", "Automatic station, cannot tell rain from snow"],
  ["AO2", "Automatic station, can tell rain from snow"],
  ["PK WND 28045/15", "Peak wind 280° / 45 kt at 19:15Z"],
  ["PK WND 340112/1850", "Peak wind 340° / 112 kt at 18:50Z"],
  ["WSHFT 30 FROPA", "Wind shift at 19:30Z, front passage"],
  ["TWR VIS 1 1/2", "Visibility from the tower 1 1/2 SM"],
  ["VIS 1/2V2", "Visibility varying between 1/2 SM and 2 SM"],
  ["VIS 1 1/2V2 1/2", "Visibility varying between 1 1/2 SM and 2 1/2 SM"],
  ["VIS NE 2 1/2", "Visibility northeast: 2 1/2 SM"],
  ["VIS 2 1/2 RWY11", "Visibility runway 11: 2 1/2 SM"],
  ["OCNL LTGICCG NW", "Lightning: occasional, in cloud, cloud to ground, northwest"],
  ["FRQ LTG VC", "Lightning: frequent, in the vicinity"],
  ["LTG DSNT W", "Lightning: distant (more than 10 mi), west"],
  ["LTG DSNT NE AND S-W", "Lightning: distant (more than 10 mi), northeast and south to west"],
  ["TSB0159E30", "Thunderstorm: began 01:59Z, ended 19:30Z"],
  ["TS SE MOV NE", "Thunderstorm: southeast, moving northeast"],
  ["VCSH E", "Showers in the vicinity: east"],
  ["GR 1 3/4", "Hailstones up to 1 3/4 in (4.4 cm)"],
  ["GR LESS THAN 1/4", "Hailstones smaller than 1/4 in (0.6 cm)"],
  ["VIRGA", "Virga (precipitation not reaching the ground)"],
  ["VIRGA SW", "Virga (precipitation not reaching the ground): southwest"],
  ["CIG 005V010", "Ceiling varying between 500 and 1000 ft above airfield"],
  ["FG SCT000", "Fog at the surface, hides 3-4/8 of the sky"],
  ["FU BKN020", "Smoke at 2000 ft above airfield, hides 5-7/8 of the sky"],
  ["BKN014 V OVC", "Cloud cover at 1400 ft above airfield varying: broken clouds (5-7/8) to overcast (8/8)"],
  ["CB W MOV E", "Cumulonimbus (thundercloud): west, moving east"],
  ["CB DSNT W", "Cumulonimbus (thundercloud): distant (more than 10 mi), west"],
  ["TCU W", "Towering cumulus: west"],
  ["ACSL SW-W", "Standing lenticular altocumulus (mountain waves): southwest to west"],
  ["CIG 002 RWY11", "Ceiling runway 11: 200 ft above airfield"],
  ["PRESRR", "Pressure rising rapidly"],
  ["PRESFR", "Pressure falling rapidly"],
  ["SLP132", "Sea level pressure 1013.2 hPa"],
  ["SLPNO", "Sea level pressure not available"],
  ["ACFT MSHP", "Aircraft mishap"],
  ["NOSPECI", "No special reports between the regular ones"],
  ["SNINCR 2/10", "Snow increasing rapidly: 2 in (5 cm) in the last hour, 10 in (25 cm) on the ground"],
  ["T00261015", "Temperature 2.6°C (37°F), dew point -1.5°C (29°F)"],
  ["T0026", "Temperature 2.6°C (37°F), dew point missing"],
  ["CHINO RWY31C", "Second ceiling sensor not working (runway 31C)"],
  ["VISNO", "Second visibility sensor not working"],
  ["$", "Station needs maintenance"],
  // Additive data
  ["P0009", "Precipitation in the last hour: 0.09 in (2.3 mm)"],
  ["P0000", "Precipitation in the last hour: trace, not measurable"],
  ["60217", "Precipitation in the last 3 h: 2.17 in (55.1 mm)"],
  ["70125", "Precipitation in the last 24 h: 1.25 in (31.8 mm)"],
  ["10142", "Highest temperature in the last 6 h: 14.2°C (58°F)"],
  ["21001", "Lowest temperature in the last 6 h: -0.1°C (32°F)"],
  ["400461006", "Last 24 h: highest 4.6°C (40°F), lowest -0.6°C (31°F)"],
  ["52032", "Pressure change in the last 3 h: +3.2 hPa"],
  ["58033", "Pressure change in the last 3 h: -3.3 hPa"],
]) {
  assert.deepEqual(remarks(code), [[code, text]], code);
}
assert.deepEqual(remarks("RAB05E30SNB20E55 RAESNB42"), [
  ["RAB05E30", "Rain: began 19:05Z, ended 19:30Z"], ["SNB20E55", "Snow: began 19:20Z, ended 19:55Z"],
  ["RAE", "Rain: ended 19:42Z"], ["SNB42", "Snow: began 19:42Z"],
]);
assert.deepEqual(remarks("LTG DSNT S SLP086 VIS 2 CIG 002V005").map((r) => r[0]), ["LTG DSNT S", "SLP086", "RMK", "CIG 002V005"]);
// The missing digits of the sea level pressure follow from the QNH.
assert.equal(remarks("SLP982", "KAAA 011955Z 18/16 A2948")[0][1], "Sea level pressure 998.2 hPa");
assert.equal(remarks("SLP520", "PAFA 011955Z M40/M43 A3106")[0][1], "Sea level pressure 1052.0 hPa");
assert.equal(remarks("60217", "KOKC 012353Z 18/16 A2992")[0][1], "Precipitation in the last 6 h: 2.17 in (55.1 mm)");
// Plain language and codes of other countries stay as they are, in one row.
assert.deepEqual(remarks("MT. AUGUSTINE VOLCANO 70 MILES SW ERUPTED AT 231505 $"), [["RMK", "MT. AUGUSTINE VOLCANO 70 MILES SW ERUPTED AT 231505"], ["$", "Station needs maintenance"]]);
assert.deepEqual(remarks("QFE 750 60005", "EDDH 011955Z Q1010"), [["RMK", "QFE 750 60005"]]);
assert.deepEqual([describeRemarks("EDDH 011955Z Q1010"), describeRemarks("EDDH 011955Z Q1010 RMK")], [[], []]);

assert.equal(meaning("+TS"), "Heavy thunderstorm");
assert.equal(meaning("-UP"), "Light unknown precipitation");
assert.equal(windText(parseMetar("XXXX VRB03KT").wind), "variable / 3 kt");
assert.equal(windText(parseMetar("XXXX 00000KT").wind), "calm");

// TAFs, as the simulator delivered them on 27 December 2026.
{
  const now = new Date("2026-12-27T15:36:00Z");
  const iso = (date) => date.toISOString().slice(8, 16).replace("T", " ");
  const row = (p) => [iso(p.from), iso(p.to), p.prevailing ? "" : `${p.temporary ? "TEMPO" : ""}${p.probability || ""}`, p.category && p.category.label].join("|");

  let taf = parseTaf("TAF EDDF 271100Z 2712/2818 23007KT 9999 SCT015 BKN025 BECMG 2712/2714 SCT030 BECMG 2721/2724 BKN025 BECMG 2801/2803 23013KT TEMPO 2803/2809 RA BKN014 PROB40 TEMPO 2805/2815 26015G25KT", now);
  assert.deepEqual([taf.icao, iso(taf.issued), iso(taf.from), iso(taf.to)], ["EDDF", "27 11:00", "27 12:00", "28 18:00"]);
  assert.deepEqual(taf.periods.map(row), [
    "27 12:00|27 21:00||VFR", // replaces the first line, which would end when it begins
    "27 21:00|28 01:00||MVFR",
    "28 01:00|28 18:00||MVFR",
    "28 03:00|28 09:00|TEMPO|MVFR",
    "28 05:00|28 15:00|TEMPO40|", // only wind
  ]);
  assert.deepEqual(taf.periods[0].conditions.clouds, [{ code: "SCT", height: 3000 }]);
  assert.equal(iso(taf.periods[1].changeUntil), "28 00:00"); // hour 24
  const last = taf.periods[2].conditions; // wind from this change, the rest from earlier ones
  assert.deepEqual([last.wind.speed, last.visibility.meters, last.clouds[0].height], [13, 9999, 2500]);
  assert.deepEqual(taf.periods.map((p) => isCurrent(p, now)), [true, false, false, false, false]);
  assert.equal(isExpired(taf, now), false);

  taf = parseTaf("TAF KJFK 271432Z 2715/2818 VRB04KT P6SM FEW010 BKN150 BKN250 FM271600 VRB05KT P6SM SCT080 FM280500 04012G25KT P6SM OVC030 TEMPO 2805/2808 5SM -RA BKN020 FM280800 04023G33KT 1 1/2SM -RA BR SCT008 OVC020 WS020/04045KT FM281000 03025G40KT 3SM -RA BR OVC008", now);
  assert.deepEqual(taf.periods.map(row), [
    "27 15:00|27 16:00||VFR", "27 16:00|28 05:00||VFR", "28 05:00|28 08:00||MVFR", "28 05:00|28 08:00|TEMPO|MVFR",
    "28 08:00|28 10:00||IFR", "28 10:00|28 18:00||IFR",
  ]);
  assert.deepEqual([taf.periods[4].conditions.shear.height, taf.periods[4].conditions.shear.wind.speed], [2000, 45]);
  assert.equal(taf.periods[4].conditions.visibility.miles, 1.5);
  assert.equal(taf.periods[5].conditions.shear, null); // FM replaces everything
  assert.deepEqual(taf.periods[5].conditions.weather, ["-RA", "BR"]);

  taf = parseTaf("TAF AMD LOWI 271302Z 2713/2812 VRB04KT 4000 -RA BKN030 TX05/2812Z TNM01/2802Z BECMG 2714/2716 CAVOK PROB30 2802/2808 0400 FZFG VV001 BECMG 2809/2811 9999 NSW NSC", now);
  assert.deepEqual([taf.maxima[0].tempC, taf.minima[0].tempC, iso(taf.minima[0].time)], [5, -1, "28 02:00"]);
  assert.deepEqual(taf.periods.map(row), ["27 13:00|27 14:00||IFR", "27 14:00|28 09:00||VFR", "28 02:00|28 08:00|30|LIFR", "28 09:00|28 12:00||VFR"]);
  assert.deepEqual([taf.periods[1].conditions.weather, taf.periods[1].conditions.clouds], [[], []]); // CAVOK ends both
  assert.deepEqual([taf.periods[3].conditions.weather, taf.periods[3].conditions.noClouds], [["NSW"], "NSC"]);

  // An old TAF belongs to the past, also across the turn of the year. Cancelled and empty ones are none.
  assert.ok(isExpired(parseTaf("TAF ETNH 170824Z 1709/1718 22006KT 9000 -RA BKN010", now), now));
  taf = parseTaf("TAF EDDH 312300Z 0100/0206 22006KT 9999 SCT030", new Date("2026-12-31T23:30:00Z"));
  assert.deepEqual([taf.from.toISOString(), taf.to.toISOString()], ["2027-01-01T00:00:00.000Z", "2027-01-02T06:00:00.000Z"]);
  assert.deepEqual(["", "TAF EDDH 271100Z NIL", "TAF AMD EDDH 271300Z 2713/2818 CNL"].map((raw) => parseTaf(raw, now)), [null, null, null]);
}

// Language selection and the German texts.
assert.deepEqual(["de-DE", "de-DE", "xx-XX", "", "de"].map(setLanguage), [true, false, true, false, true]);
assert.deepEqual(["de-DE", "en-US", "xx-XX", ""].map(translationName), ["Deutsch", null, null, null]);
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
// Flight plans in the form of SimBrief's answers: all values are texts, empty ones are {}.
{
  const airport = (icao_code, name, plan_rwy) => ({ icao_code, iata_code: {}, name, plan_rwy });
  const answer = {
    params: { units: "kgs", time_generated: "1798448400" },
    general: { icao_airline: {}, flight_number: "123", initial_altitude: "34000", route_distance: "215", air_distance: "220", route: "ANEKI Y163 HERBI" },
    origin: airport("EDDF", "FRANKFURT/MAIN", "25C"),
    destination: airport("EDDM", "MUNICH", "26L"),
    alternate: [airport("EDDN", "NURNBERG", "28"), airport("EDDS", "STUTTGART", "25")],
    aircraft: { icaocode: "A20N", reg: "DAINA" },
    atc: { callsign: "DLH123" },
    times: { est_time_enroute: "3180", sched_out: "1798452000", sched_in: "1798456200" },
    fuel: { plan_ramp: "5432" },
  };
  const plan = parseFlightPlan(answer);
  assert.deepEqual([plan.callsign, plan.aircraft, plan.distanceNm, plan.durationMinutes, plan.cruiseFt, plan.fuel], ["DLH123", "A20N, DAINA", 215, 53, 34000, "5432 kg"]);
  assert.deepEqual([plan.origin.ident, plan.origin.runway, plan.origin.time.toISOString()], ["EDDF", "25C", new Date(1798452000000).toISOString()]);
  assert.deepEqual([plan.destination.ident, plan.alternate.ident, plan.alternate.time], ["EDDM", "EDDN", null]);
  assert.equal(parseFlightPlan({ ...answer, alternate: airport("EDDN", {}, {}) }).alternate.name, "");
  for (const alternate of [undefined, {}, [], ""]) assert.equal(parseFlightPlan({ ...answer, alternate }).alternate, null);

  // Outdated two hours after the planned departure, but in the air only two hours after the arrival
  const later = (time, minutes) => new Date(time.getTime() + minutes * 60000);
  const { origin: { time: off }, destination: { time: on } } = plan;
  assert.deepEqual([-60, 119, 121].map((m) => isOutdated(plan, later(off, m), false)), [false, false, true]);
  assert.deepEqual([119, 121].map((m) => isOutdated(plan, later(on, m), true)), [false, true]);
  assert.equal(isOutdated(parseFlightPlan({ ...answer, times: {} }), later(on, 9999), false), false);

  assert.deepEqual(["EDDF", "EDDN", "EDDH"].map((i) => plannedRunways(plan, i)), [["25C"], ["28"], []]);
  const roundTrip = parseFlightPlan({ ...answer, destination: airport("EDDF", "FRANKFURT/MAIN", "7R") });
  assert.deepEqual(plannedRunways(roundTrip, "EDDF"), ["25C", "07R"]);

  // Without the optional parts, and without a flight plan
  const { origin, destination } = answer;
  const minimal = parseFlightPlan({ origin, destination });
  assert.deepEqual([minimal.callsign, minimal.fuel, minimal.durationMinutes, minimal.created], ["", "", null, null]);
  for (const json of [null, "", [], {}, { fetch: { status: "Error" } }, { ...answer, destination: {} }]) assert.equal(parseFlightPlan(json), null);
  const problem = (status) => problemOf({ fetch: { status } });
  assert.deepEqual([problem("Error: Unknown UserID"), problem("Error: No flight plan on file"), problemOf({})], ["unknownPilotId", "noFlightPlan", "noConnection"]);
}

// An unfinished translation falls back to English.
LANGUAGES.xx = { "button.search": "Zoek", "button.nearby": "" };
setLanguage("xx-XX");
assert.deepEqual([t("button.search"), t("button.nearby"), t("status.loading", { ident: "EHAM" })], ["Zoek", "Nearby", "Loading EHAM ..."]);

console.log("All checks passed.");
