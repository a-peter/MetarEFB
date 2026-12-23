// METAR parsing, adapted from the Flow widget Metar2, which in turn is based on
// https://github.com/fboes/metar-parser Copyright (c) 2019 Frank Boës (MIT)

export interface Wind {
  /** Degrees true, or null if variable. */
  degrees: number | null;
  /** Knots. */
  speed: number;
  gusts: number | null;
  from: number | null;
  to: number | null;
}

export interface Visibility {
  meters: number;
  miles: number;
  text: string;
}

export interface CloudLayer {
  /** "///" if an automated station could not determine the amount. */
  code: "FEW" | "SCT" | "BKN" | "OVC" | "VV" | "///";
  /** Feet above ground, or null if not reported. */
  height: number | null;
  /** Cumulonimbus or towering cumulus. */
  type?: "CB" | "TCU";
}

export interface MetarData {
  icao: string;
  /** Time of observation, e.g. "12:50Z". */
  time: string | null;
  /** Day of the month. */
  day: number | null;
  wind: Wind | null;
  visibility: Visibility | null;
  conditions: string[];
  clouds: CloudLayer[];
  tempC: number | null;
  dewC: number | null;
  qnhHpa: number | null;
  qnhInhg: number | null;
}

const METERS_PER_MILE = 1609.344;
const HPA_PER_INHG = 33.863889532611;
const KNOTS: Record<string, number> = { KT: 1, MPS: 1.943844, KMH: 0.539957 };

/** Whole miles and fraction, e.g. "1 3/4". */
function milesText(numerator: number, denominator: number): string {
  const whole = Math.floor(numerator / denominator);
  const rest = numerator % denominator;
  return rest ? `${whole ? `${whole} ` : ""}${rest}/${denominator}` : String(whole);
}

const signed = (text: string): number => Number(text.replace("M", "-"));

export function parseMetar(raw: string): MetarData {
  const data: MetarData = {
    icao: "",
    time: null,
    day: null,
    wind: null,
    visibility: null,
    conditions: [],
    clouds: [],
    tempC: null,
    dewC: null,
    qnhHpa: null,
    qnhInhg: null,
  };

  const tokens = raw
    .trim()
    .replace(/^(METAR|SPECI)\s+/, "")
    .replace(/^COR\s+/, "")
    // "1 3/4SM" -> "7/4SM"
    .replace(/(\s)(\d+)\s(\d)\/(\d+)SM/, (_all, space, whole, num, den) =>
      `${space}${Number(whole) * Number(den) + Number(num)}/${den}SM`)
    .split(/\s+/);

  data.icao = tokens.shift() || "";

  for (const token of tokens) {
    // Everything after these is a trend forecast or a remark, not the observation.
    if (/^(TEMPO|BECMG|NOSIG|RMK)$/.test(token)) break;

    let m: RegExpMatchArray | null;
    if (!data.time && (m = token.match(/^(\d\d)(\d\d)(\d\d)Z$/))) {
      data.time = `${m[2]}:${m[3]}Z`;
      data.day = Number(m[1]);
    } else if (!data.wind && (m = token.match(/^(\d{3}|VRB)P?(\d+)(?:GP?(\d+))?(KT|MPS|KMH)$/))) {
      const factor = KNOTS[m[4]];
      data.wind = {
        degrees: m[1] === "VRB" ? null : Number(m[1]),
        speed: Math.round(Number(m[2]) * factor),
        gusts: m[3] ? Math.round(Number(m[3]) * factor) : null,
        from: null,
        to: null,
      };
    } else if (data.wind && (m = token.match(/^(\d{3})V(\d{3})$/))) {
      data.wind.from = Number(m[1]);
      data.wind.to = Number(m[2]);
    } else if (token === "CAVOK") {
      data.visibility = { meters: 9999, miles: 10, text: "CAVOK" };
    } else if (!data.visibility && (m = token.match(/^([MP])?(\d+)(?:\/(\d+))?SM$/))) {
      const denominator = Number(m[3] || 1);
      const miles = Number(m[2]) / denominator;
      const prefix = m[1] === "M" ? "< " : m[1] === "P" || miles >= 10 ? ">= " : "";
      data.visibility = {
        meters: Math.round(miles * METERS_PER_MILE),
        miles,
        text: `${prefix}${milesText(Number(m[2]), denominator)} SM`,
      };
    } else if (!data.visibility && (m = token.match(/^(\d{4})(NDV)?$/))) {
      const meters = Number(m[1]);
      data.visibility = {
        meters,
        miles: meters === 9999 ? 10 : meters / METERS_PER_MILE,
        text: meters === 9999 ? ">= 10 km" : `${meters} m`,
      };
    } else if ((m = token.match(/^(FEW|SCT|BKN|OVC|VV)(\d{3})(CB|TCU)?/) || token.match(/^(\w{3}|\/{3})(\d{3}|\/{3})(CB|TCU)$/))) {
      // Amount or height may be missing ("BKN///CB", "//////CB"), which only matters for these cloud types.
      const layer: CloudLayer = { code: m[1] as CloudLayer["code"], height: m[2] === "///" ? null : Number(m[2]) * 100 };
      if (m[3]) layer.type = m[3] as CloudLayer["type"];
      data.clouds.push(layer);
    } else if (data.tempC === null && (m = token.match(/^(M?\d+)\/(M?\d+)?$/))) {
      data.tempC = signed(m[1]);
      data.dewC = m[2] ? signed(m[2]) : null;
    } else if (data.qnhHpa === null && (m = token.match(/^([QA])(\d{4})/))) {
      const value = Number(m[2]);
      data.qnhHpa = m[1] === "Q" ? value : Math.round((value / 100) * HPA_PER_INHG);
      data.qnhInhg = m[1] === "Q" ? value / HPA_PER_INHG : value / 100;
    } else if (/^(\+|-|VC)?(?!RE)([A-Z]{2}){1,4}$/.test(token) && token !== "AUTO") {
      // "RE.." is recent weather, which was over at the time of observation.
      data.conditions.push(token);
    }
  }
  return data;
}

export const celsiusToFahrenheit = (c: number): number => c * 1.8 + 32;
export const metersToFeet = (m: number): number => m * 3.28084;

export function relativeHumidity(tempC: number, dewC: number): number {
  const a = 17.625;
  const b = 243.04;
  return Math.round(100 * Math.exp((a * dewC) / (b + dewC) - (a * tempC) / (b + tempC)));
}

/** See https://en.wikipedia.org/wiki/Density_altitude */
export function densityAltitude(elevationFt: number, qnhHpa: number, tempC: number): number {
  const pressureAltitude = elevationFt + 27.3 * (1013.25 - qnhHpa);
  const isaTemp = 15 - 0.00198 * pressureAltitude;
  return pressureAltitude + 118.8 * (tempC - isaTemp);
}

/** Lowest broken/overcast layer or vertical visibility, in feet. */
function ceiling(metar: MetarData): number {
  return metar.clouds
    .filter((c) => c.code === "BKN" || c.code === "OVC" || c.code === "VV")
    .reduce((min, c) => (c.height === null ? min : Math.min(min, c.height)), 99999);
}

export interface Badge {
  label: string;
  background: string;
  color: string;
}

const badge = (label: string, background: string, color = "#fff"): Badge => ({ label, background, color });

/** Limits as in FAA-H-8083-28A, 3.4.2.14: exactly 3000 ft or 5 SM still are MVFR. */
export function flightCategory(metar: MetarData): Badge {
  const ceil = ceiling(metar);
  const miles = metar.visibility ? metar.visibility.miles : 10;
  if (ceil < 500 || miles < 1) return badge("LIFR", "#aa00ff");
  if (ceil < 1000 || miles < 3) return badge("IFR", "#d50000");
  if (ceil <= 3000 || miles <= 5) return badge("MVFR", "#2979ff");
  return badge("VFR", "#00c853");
}

/** See https://en.wikipedia.org/wiki/Colour_state */
export function colourState(metar: MetarData): Badge {
  const ceil = ceiling(metar);
  const meters = metar.visibility ? metar.visibility.meters : 9999;
  if (ceil >= 20000 && meters >= 8000) return badge("BLU+", "#0000ff");
  if (ceil >= 2500 && meters >= 8000) return badge("BLU", "#2979ff");
  if (ceil >= 1500 && meters >= 5000) return badge("WHT", "#fff", "#000");
  if (ceil >= 700 && meters >= 3700) return badge("GRN", "#00c853");
  if (ceil >= 300 && meters >= 1600) return badge("YLO", "#ffea00", "#000");
  if (ceil >= 200 && meters >= 800) return badge("AMB", "#ff9100", "#000");
  return badge("RED", "#d50000");
}
