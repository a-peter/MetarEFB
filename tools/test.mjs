// Parser checks, mostly with the sample METARs from the Flow widget.
import assert from "node:assert/strict";
import path from "node:path";
import { build } from "esbuild";
import { ROOT } from "./config.mjs";

const { outputFiles } = await build({
  stdin: { contents: 'export * from "./metar"; export * from "./describe";', resolveDir: path.join(ROOT, "src") },
  bundle: true,
  format: "esm",
  write: false,
});
const { parseMetar, flightCategory, colourState, describeMetar } = await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString("base64")}`
);

let m = parseMetar("METAR EDDH 221250Z AUTO 14005KT 100V180 9000 BKN004 05/04 Q1009 TEMPO 4500 BR");
assert.equal(m.icao, "EDDH");
assert.equal(m.time, "12:50Z (day 22)");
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

// Plain text of the coded groups.
assert.deepEqual(describeMetar("METAR EHAM 221625Z 20001KT 9999 -DZRA FEW009 BKN014CB 07/06 Q1009 TEMPO BKN009"), {
  observed: [
    ["-DZRA", "Light drizzle and rain"],
    ["FEW009", "Few clouds (1-2/8) at 900 ft above airfield"],
    ["BKN014CB", "Broken clouds (5-7/8) at 1400 ft above airfield, cumulonimbus"],
  ],
  supplementary: [["TEMPO", "Forecast (next 2 h), temporarily: broken clouds (5-7/8) at 900 ft above airfield"]],
});
const meaning = (group) => (describeMetar(`XXXX 281400Z AUTO ${group} 07/06 Q1018`).observed[0] || [])[1];
for (const [group, text] of [
  ["+TSRAGR", "Thunderstorm with heavy rain and hail"],
  ["TS", "Thunderstorm"],
  ["-SHRASN", "Light rain and snow showers"],
  ["VCSH", "Showers in the vicinity"],
  ["VCTS", "Thunderstorm in the vicinity"],
  ["BCFG", "Patches of fog"],
  ["FZFG", "Freezing fog"],
  ["-FZDZ", "Light freezing drizzle"],
  ["+FC", "Tornado or waterspout"],
  ["VV002", "Sky obscured, vertical visibility 200 ft above airfield"],
  ["CAVOK", "Visibility 10 km or more, no significant clouds or weather"],
  ["XXYY", undefined],
]) {
  assert.equal(meaning(group), text, group);
}
assert.deepEqual(describeMetar("METAR EDDH 221250Z 9000 05/04 Q1009 BECMG FM1330 24015G25KT 4500 BR NSC TEMPO TL1500 +SHRA RMK QFE 750").supplementary, [
  ["BECMG", "Forecast (next 2 h), becoming: from 13:30Z; wind 240° / 15 kt, gusts 25 kt; visibility 4500 m; mist; no significant clouds"],
  ["TEMPO", "Forecast (next 2 h), temporarily: until 15:00Z; heavy rain showers"],
  ["RMK", "QFE 750"],
]);
// Recent weather is no current condition.
const recent = "METAR EDDF 061150Z 23008KT 4000 -DZ BKN008 03/02 Q1008 RESN NOSIG";
assert.deepEqual(parseMetar(recent).conditions, ["-DZ"]);
assert.deepEqual(describeMetar(recent).supplementary, [
  ["RESN", "Recent snow"],
  ["NOSIG", "Forecast (next 2 h): no significant changes"],
]);

console.log("All METAR checks passed.");
