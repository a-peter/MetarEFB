// Parser checks, mostly with the sample METARs from the Flow widget.
import assert from "node:assert/strict";
import path from "node:path";
import { build } from "esbuild";
import { ROOT } from "./config.mjs";

const { outputFiles } = await build({
  entryPoints: [path.join(ROOT, "src/metar.ts")],
  bundle: true,
  format: "esm",
  write: false,
});
const { parseMetar, flightCategory, colourState } = await import(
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

console.log("All METAR checks passed.");
