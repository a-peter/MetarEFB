// Plain text for the coded groups of a METAR, e.g. "-DZRA" -> "Light drizzle and rain".
import { CloudLayer, parseMetar } from "./metar";

/** Codes and wording follow the table "Present or forecast weather" of the DWD brochure METAR / TREND / TAF. */
const PHENOMENA: Record<string, string> = {
  DZ: "drizzle",
  RA: "rain",
  SN: "snow",
  SG: "snow grains",
  IC: "ice crystals",
  PL: "ice pellets",
  GR: "hail",
  GS: "small hail or snow pellets",
  UP: "unknown precipitation",
  BR: "mist",
  FG: "fog",
  FU: "smoke",
  VA: "volcanic ash",
  DU: "widespread dust",
  SA: "sand",
  HZ: "haze",
  PY: "spray",
  PO: "dust or sand whirls",
  SQ: "squalls",
  FC: "funnel cloud or tornado",
  SS: "sandstorm",
  DS: "duststorm",
};

/** Only for these a missing sign means "moderate"; fog, for example, has no intensity. */
const WITH_INTENSITY = /DZ|RA|SN|SG|PL|GR|GS|SS|DS/;

const DESCRIPTORS: Record<string, string> = {
  MI: "shallow",
  PR: "partial",
  BC: "patches of",
  DR: "low drifting",
  BL: "blowing",
  FZ: "freezing",
};

const CLOUDS: Record<CloudLayer["code"], string> = {
  FEW: "few clouds (1-2/8)",
  SCT: "scattered clouds (3-4/8)",
  BKN: "broken clouds (5-7/8)",
  OVC: "overcast (8/8)",
  VV: "sky obscured, vertical visibility",
  "///": "clouds of unknown amount",
};

const CLOUD_TYPES = { CB: "cumulonimbus (thundercloud)", TCU: "towering cumulus" };

const FIXED: Record<string, string> = {
  CAVOK: "visibility 10 km or more, no significant clouds or weather",
  NSW: "no significant weather",
  NSC: "no significant clouds",
  NCD: "no clouds detected",
  SKC: "sky clear",
  CLR: "sky clear",
};

const TREND_TIMES: Record<string, string> = { FM: "from", TL: "until", AT: "at" };

/** A trend is a landing forecast for the two hours after the observation. */
const TREND_PREFIX = "Forecast (next 2 h)";

const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

function joinWords(words: string[]): string {
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/** Weather group such as "-DZRA", or null if it contains an unknown code. */
function describeCondition(group: string): string | null {
  const [, prefix = "", codes] = group.match(/^(\+|-|VC|RE)?((?:[A-Z]{2})+)$/) || [];
  if (!codes) return null;
  if (prefix === "+" && codes === "FC") return "tornado or waterspout";

  const adjectives: string[] = [];
  const phenomena: string[] = [];
  let showers = false;
  let thunderstorm = false;
  for (const code of codes.match(/../g) || []) {
    if (code === "SH") showers = true;
    else if (code === "TS") thunderstorm = true;
    else if (DESCRIPTORS[code]) adjectives.push(DESCRIPTORS[code]);
    else if (code === "DU" && adjectives.length) phenomena.push("dust"); // blowing or drifting
    else if (PHENOMENA[code]) phenomena.push(PHENOMENA[code]);
    else return null;
  }

  const isModerate = !prefix && WITH_INTENSITY.test(codes) && !/BL|DR/.test(codes);
  const intensity = prefix === "-" ? "light" : prefix === "+" ? "heavy" : isModerate ? "moderate" : "";
  const what = [...adjectives, joinWords(phenomena)].join(" ").replace("freezing unknown", "unknown freezing");
  const showersOf = showers ? (what ? "showers of" : "showers") : "";
  let text = [intensity, showersOf, what].filter(Boolean).join(" ");
  // The intensity belongs to the precipitation, not to the thunderstorm.
  if (thunderstorm) text = text ? `thunderstorm with ${text}` : "thunderstorm";
  if (prefix === "VC") text += " in the vicinity";
  if (prefix === "RE") text = `recent ${text}`;
  return text;
}

/** Weather, clouds and fixed codes, or null for all other groups. */
function describeWeather(token: string): string | null {
  if (FIXED[token]) return FIXED[token];
  const { clouds } = parseMetar(`XXXX ${token}`);
  if (clouds.length) {
    const [{ code, type, height }] = clouds;
    const at = height === null ? "at unknown height" : `${code === "VV" ? "" : "at "}${height} ft above airfield`;
    return `${CLOUDS[code]} ${at}${type ? `, ${CLOUD_TYPES[type]}` : ""}`;
  }
  return describeCondition(token);
}

/** A group of a trend forecast; unknown ones are shown as they are. */
function describeTrendGroup(token: string): string {
  const time = token.match(/^(FM|TL|AT)(\d\d)(\d\d)$/);
  if (time) return `${TREND_TIMES[time[1]]} ${time[2]}:${time[3]}Z`;
  const weather = describeWeather(token);
  if (weather) return weather;
  const { wind, visibility } = parseMetar(`XXXX ${token}`);
  if (wind) {
    const direction = wind.degrees === null ? "variable" : `${wind.degrees}°`;
    return `wind ${direction} / ${wind.speed} kt${wind.gusts ? `, gusts ${wind.gusts} kt` : ""}`;
  }
  return visibility ? `visibility ${visibility.text}` : token;
}

export interface MetarDescription {
  /** Pairs of code and meaning, in the order of the report. */
  observed: [string, string][];
  /** Recent weather, trend forecast and remarks, which do not describe the current weather. */
  supplementary: [string, string][];
}

export function describeMetar(raw: string): MetarDescription {
  const observed: [string, string][] = [];
  const supplementary: [string, string][] = [];
  let trend: { code: string; groups: string[] } | null = null;
  const endTrend = (): void => {
    if (!trend) return;
    const start = trend.code === "TEMPO" ? "temporarily" : "becoming";
    supplementary.push([trend.code, `${TREND_PREFIX}, ${start}: ${trend.groups.map(describeTrendGroup).join("; ")}`]);
    trend = null;
  };

  const [report, ...remarks] = raw.trim().split(/\s+RMK\s+/);
  for (const token of report.replace(/^(METAR|SPECI)\s+/, "").replace(/^COR\s+/, "").split(/\s+/).slice(1)) {
    if (token === "TEMPO" || token === "BECMG") {
      endTrend();
      trend = { code: token, groups: [] };
    } else if (token === "NOSIG") {
      endTrend();
      supplementary.push([token, `${TREND_PREFIX}: no significant changes`]);
    } else if (trend) {
      (trend as { groups: string[] }).groups.push(token);
    } else {
      const text = describeWeather(token);
      if (text) (/^RE/.test(token) ? supplementary : observed).push([token, capitalize(text)]);
    }
  }
  endTrend();
  if (remarks.length) supplementary.push(["RMK", remarks.join(" ")]);
  return { observed, supplementary };
}
