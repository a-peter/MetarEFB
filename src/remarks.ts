// Plain text for the remarks of a METAR (everything after "RMK"), e.g. "PK WND 28045/15" -> "Peak wind 280° / 45 kt at 19:15Z".
// Source: FAA-H-8083-28A, Aviation Weather Handbook, 24.4.3.12 to 24.4.3.14. The additive data, which the handbook only lists,
// follow the Federal Meteorological Handbook No. 1. Everything else stays as it is.
import { capitalize, describeCondition, joinWords, windText } from "./describe";
import { hasText, t, TextKey } from "./i18n";
import { parseMetar } from "./metar";

interface Station {
  /** Hour and minute of the observation. */
  hour: string;
  minute: number;
  qnhHpa: number | null;
}
type Row = [code: string, text: string];
type Rule = [pattern: RegExp, describe: (match: RegExpMatchArray, station: Station) => string | Row[] | null];

const DIRECTION = "(?:NE|NW|SE|SW|N|E|S|W)";
const PLACE = `(?:OHD|VC|DSNT|ALQDS|(?:\\d+ )?${DIRECTION}(?:-${DIRECTION})*)(?![A-Z0-9])`;
/** One or more places, e.g. "DSNT NE AND S-W". */
const PLACES = `${PLACE}(?: (?:AND )?${PLACE})*`;
const MOVEMENT = `(?: MOV (${DIRECTION}(?:-${DIRECTION})*|LTL))?`;
const MILES = "M?(?:\\d+ \\d+/\\d+|\\d+/\\d+|\\d+)";
const RUNWAY = "RWY ?\\d\\d[LCR]?";
const COVER = "FEW|SCT|BKN|OVC";
const EIGHTHS: Record<string, string> = { FEW: "1-2/8", SCT: "3-4/8", BKN: "5-7/8", OVC: "8/8" };

const text = (key: string, values: Record<string, string | number> = {}): string => t(`remark.${key}` as TextKey, values);

/** "NE-S" -> "northeast to south" */
const describeDirection = (code: string): string => code.split("-").map((d) => text(`direction.${d}`)).join(` ${text("to")} `);

function describePlaces(places: string): string {
  const parts: string[] = [];
  let directions: string[] = [];
  const endDirections = (): void => {
    if (directions.length) parts.push(joinWords(directions));
    directions = [];
  };
  for (const place of places.match(new RegExp(PLACE, "g")) || []) {
    const [, miles, direction] = place.match(/^(?:(\d+) )?([NESW]+(?:-[NESW]+)*)$/) || [];
    if (direction) {
      directions.push(miles ? text("miles", { miles, direction: describeDirection(direction) }) : describeDirection(direction));
    } else {
      endDirections();
      parts.push(text(`place.${place}`));
    }
  }
  endDirections();
  return parts.join(", ");
}

const describeMovement = (direction: string): string =>
  direction === "LTL" ? text("movingLittle") : text("moving", { direction: describeDirection(direction) });

/** Minutes past the hour of the observation, or hours and minutes. */
function describeTime(time: string, { hour }: Station): string {
  if (time === "MM") return text("timeUnknown");
  return time.length === 4 ? `${time.slice(0, 2)}:${time.slice(2)}Z` : `${hour}:${time}Z`;
}

/** "B05E30" -> "began 19:05Z, ended 19:30Z". An event without a time has the one of the next event, here given as fallback. */
const describeEvents = (events: string, station: Station, fallback = "MM"): string =>
  (events.match(/[BE](?:\d{4}|\d\d|MM)?/g) || [])
    .map((event) => text(event.charAt(0) === "B" ? "began" : "ended", { time: describeTime(event.slice(1) || fallback, station) }))
    .join(", ");

/** "RAB05E30SNB20" -> one row each for rain and snow, or null if it is something else. */
function describeBeginEnd(code: string, station: Station): Row[] | null {
  const rows: Row[] = [];
  let rest = code;
  while (rest) {
    const match = rest.match(/^((?:[A-Z]{2})+?)((?:[BE](?:\d{4}|\d\d|MM)?)+)/);
    const weather = match && describeCondition(match[1], false);
    if (!match || !weather) return null;
    rest = rest.slice(match[0].length);
    const next = rest.match(/\d{4}|\d\d/);
    rows.push([match[0], text("weather", { weather, details: describeEvents(match[2], station, next ? next[0] : "MM") })]);
  }
  return rows;
}

const tenths = (sign: string, digits: string): number => ((sign === "1" ? -1 : 1) * Number(digits)) / 10;

function describeTemperature(sign: string, digits: string): string {
  const celsius = tenths(sign, digits);
  return `${celsius.toFixed(1)}°C (${Math.round(celsius * 1.8 + 32)}°F)`;
}

/** Hundredths of an inch, as in "P0009". */
function describeAmount(digits: string): string {
  if (/\//.test(digits)) return text("amountUnknown");
  const inches = Number(digits) / 100;
  return inches ? `${inches.toFixed(2)} in (${(inches * 25.4).toFixed(1)} mm)` : text("trace");
}

const describeInches = (inches: number): string => `${inches} in (${Math.round(inches * 2.54)} cm)`;

/** "1 3/4" -> 1.75 */
const parseFraction = (value: string): number =>
  value.split(" ").reduce((sum, part) => sum + Number(part.split("/")[0]) / Number(part.split("/")[1] || 1), 0);

const describeMiles = (miles: string): string => `${miles.replace("M", "< ")} SM`;
const describeSite = (site: string): string => (/^RWY/.test(site) ? text("runway", { runway: site.replace(/^RWY ?/, "") }) : describePlaces(site));
const describeCover = (code: string): string => t(`cloud.${code}` as TextKey);

/** The first digits are missing, so take the pressure that is nearer to the QNH. */
function describeSeaLevelPressure(digits: string, { qnhHpa }: Station): string {
  const low = 900 + Number(digits) / 10;
  const isHigh = qnhHpa === null ? low < 950 : Math.abs(low + 100 - qnhHpa) < Math.abs(low - qnhHpa);
  return text("seaLevelPressure", { pressure: (isHigh ? low + 100 : low).toFixed(1) });
}

const simple = (key: string): (() => string) => () => text(key);

/** In the order of the handbook. Patterns must match whole groups from the start of the remaining remarks. */
const RULES: Rule[] = [
  [new RegExp(`^(TORNADO|FUNNEL CLOUD|WATERSPOUT|DUST DEVIL)(?: ((?:[BE](?:\\d{4}|\\d\\d))+))?(?: (${PLACES}))?${MOVEMENT}`), (m, station) => {
    const details = [m[2] && describeEvents(m[2], station), m[3] && describePlaces(m[3]), m[4] && describeMovement(m[4])].filter(Boolean);
    const weather = text(m[1].replace(" ", ""));
    return details.length ? text("weather", { weather, details: details.join(", ") }) : weather;
  }],
  // Some stations write a zero instead of the letter O; "AO2A" is augmented by an observer.
  [/^A[O0]([12])(A?)/, (m) => text(`station${m[1]}`) + (m[2] ? `, ${text("augmented")}` : "")],
  [/^PK WND (\d{3})(\d{2,3})\/(\d{4}|\d\d)/, (m, station) =>
    text("peakWind", {
      wind: windText({ degrees: Number(m[1]), speed: Number(m[2]), gusts: null, from: null, to: null }),
      time: describeTime(m[3], station),
    })],
  [/^WSHFT (\d{4}|\d\d)( FROPA)?/, (m, station) => text(m[2] ? "windShiftFront" : "windShift", { time: describeTime(m[1], station) })],
  [new RegExp(`^(TWR|SFC) VIS (${MILES})`), (m) => text(`visibility${m[1]}`, { visibility: describeMiles(m[2]) })],
  [new RegExp(`^VIS (${MILES})V(${MILES})`), (m) => text("visibilityVariable", { from: describeMiles(m[1]), to: describeMiles(m[2]) })],
  [new RegExp(`^VIS (${DIRECTION}(?:-${DIRECTION})*) (${MILES})`), (m) =>
    text("visibilityAt", { place: describeDirection(m[1]), visibility: describeMiles(m[2]) })],
  [new RegExp(`^VIS (${MILES}) (${RUNWAY})`), (m) => text("visibilityAt", { place: describeSite(m[2]), visibility: describeMiles(m[1]) })],
  [new RegExp(`^(?:(OCNL|FRQ|CONS) )?LTG((?:CG|IC|CC|CA)*)(?: (${PLACES}))?${MOVEMENT}`), (m) => {
    const details = [m[1] && text(`lightning.${m[1]}`), ...(m[2].match(/../g) || []).map((type) => text(`lightning.${type}`)),
      m[3] && describePlaces(m[3]), m[4] && describeMovement(m[4])].filter(Boolean);
    return details.length ? text("weather", { weather: text("lightning"), details: details.join(", ") }) : text("lightning");
  }],
  [/^\S+/, (m, station) => describeBeginEnd(m[0], station)],
  [new RegExp(`^(TS|CB|TCU|CBMAM|ACSL|SCSL|CCSL|VIRGA|(?:VC)?(?:SH|TS|FG|PO|BL..|SS|DS))(?: (${PLACES}))?${MOVEMENT}`), (m) => {
    const isCloud = hasText(`remark.cloud.${m[1]}`);
    const weather = isCloud ? text(`cloud.${m[1]}`) : describeCondition(m[1], false);
    const details = [m[2] && describePlaces(m[2]), m[3] && describeMovement(m[3])].filter(Boolean);
    if (!weather || (!details.length && m[1] !== "VIRGA")) return null;
    return details.length ? text("weather", { weather, details: details.join(", ") }) : weather;
  }],
  [new RegExp(`^GR (LESS THAN )?(${MILES})(?: IN)?`), (m) =>
    text(m[1] ? "hailSmaller" : "hail", { size: `${m[2]} in (${(parseFraction(m[2]) * 2.54).toFixed(1)} cm)` })],
  [/^CIG (\d{3})V(\d{3})/, (m) => text("ceilingVariable", { from: Number(m[1]) * 100, to: Number(m[2]) * 100 })],
  [new RegExp(`^CIG (\\d{3}) (${RUNWAY}|${PLACES})`), (m) => text("ceilingAt", { place: describeSite(m[2]), height: Number(m[1]) * 100 })],
  [new RegExp(`^([A-Z]{2}|[A-Z]{4}) (${COVER})(\\d{3})`), (m) => {
    const weather = describeCondition(m[1], false);
    if (!weather) return null;
    const height = Number(m[3]) * 100;
    return text(height ? "obscurationAloft" : "obscuration", { weather, eighths: EIGHTHS[m[2]], height });
  }],
  [new RegExp(`^(${COVER})(\\d{3})? V (${COVER})(?:\\d{3})?`), (m) => {
    const clouds = { from: describeCover(m[1]), to: describeCover(m[3]) };
    return m[2] ? text("skyVariableAt", { ...clouds, height: Number(m[2]) * 100 }) : text("skyVariable", clouds);
  }],
  [/^PRESRR/, simple("pressureRising")],
  [/^PRESFR/, simple("pressureFalling")],
  [/^SLP(\d{3})/, (m, station) => describeSeaLevelPressure(m[1], station)],
  [/^SLP(?:NO|\/\/\/)/, simple("seaLevelPressureMissing")],
  [/^ACFT MSHP/, simple("mishap")],
  [/^NOSPECI/, simple("noSpeci")],
  [/^SNINCR (\d+)\/(\d+)/, (m) => text("snowIncreasing", { increase: describeInches(Number(m[1])), depth: describeInches(Number(m[2])) })],
  [/^T([01])(\d{3})(?:([01])(\d{3})|\/{4})?/, (m) =>
    m[4]
      ? text("temperatureDew", { temperature: describeTemperature(m[1], m[2]), dew: describeTemperature(m[3], m[4]) })
      : text("temperature", { temperature: describeTemperature(m[1], m[2]) })],
  [/^(RVRNO|PWINO|PNO|FZRANO|TSNO)/, (m) => text(`sensor.${m[1]}`)],
  [new RegExp(`^(VISNO|CHINO)(?: (${RUNWAY}|${PLACES}))?`), (m) => text(`sensor.${m[1]}`) + (m[2] ? ` (${describeSite(m[2])})` : "")],
  [/^\$/, simple("maintenance")],
];

/** Pressure tendency and cloud types: groups that North American stations have in common. */
const NORTH_AMERICAN_RULES: Rule[] = [
  [/^5([0-8])(\d{3})/, (m) => {
    if (m[2] === "999") return null;
    const change = Number(m[2]) / 10;
    return text("pressureChange", { change: `${change && m[1] !== "4" ? (Number(m[1]) < 4 ? "+" : "-") : ""}${change.toFixed(1)}` });
  }],
  [/^8\/([\d/])([\d/])([\d/])/, (m) => text("cloudTypes", { low: m[1], middle: m[2], high: m[3] })],
];

/** Additive data in inches and degrees, as only US stations report them. */
const US_RULES: Rule[] = [
  [/^P(\d{4}|\/{4})/, (m) => text("precipitationHour", { amount: describeAmount(m[1]) })],
  [/^6(\d{4}|\/{4})/, (m, { hour, minute }) => {
    // Six hours at 00, 06, 12 and 18 UTC, else three. The report is made some minutes before the hour.
    const reportHour = Number(hour) + (minute >= 40 ? 1 : 0);
    return text("precipitation", { hours: reportHour % 6 === 0 ? 6 : 3, amount: describeAmount(m[1]) });
  }],
  [/^7(\d{4}|\/{4})/, (m) => text("precipitation", { hours: 24, amount: describeAmount(m[1]) })],
  [/^I([136])(\d{3}|\/{3})/, (m) => text("ice", { hours: m[1], amount: describeAmount(m[2]) })],
  [/^4\/(\d{3})/, (m) => text("snowDepth", { depth: describeInches(Number(m[1])) })],
  [/^933(\d{3})/, (m) => text("snowWater", { amount: `${(Number(m[1]) / 10).toFixed(1)} in (${Math.round(Number(m[1]) * 2.54)} mm)` })],
  [/^98(\d{3})/, (m) => text("sunshine", { minutes: Number(m[1]) })],
  [/^4([01])(\d{3})([01])(\d{3})/, (m) =>
    text("temperatureDay", { max: describeTemperature(m[1], m[2]), min: describeTemperature(m[3], m[4]) })],
  [/^1([01])(\d{3})/, (m) => text("temperatureMax", { temperature: describeTemperature(m[1], m[2]) })],
  [/^2([01])(\d{3})/, (m) => text("temperatureMin", { temperature: describeTemperature(m[1], m[2]) })],
];

/** Pairs of code and meaning, in the order of the report. Unknown remarks have the code "RMK" and their own text. */
export function describeRemarks(raw: string): [string, string][] {
  const [report, ...remarks] = raw.trim().split(/\s+RMK(?:\s+|$)/);
  let rest = remarks.join(" ").replace(/[;=]+(?=\s|$)/g, "").replace(/\s+/g, " ").trim();
  const { icao, time, qnhHpa } = parseMetar(report);
  const station: Station = { hour: time ? time.slice(0, 2) : "--", minute: time ? Number(time.slice(3, 5)) : 0, qnhHpa };
  const rules = [
    ...RULES,
    ...(/^[KPTCM]/.test(icao) ? NORTH_AMERICAN_RULES : []),
    ...(/^(?:K|P|T[IJ])/.test(icao) ? US_RULES : []),
  ];

  const rows: Row[] = [];
  let unknown: string[] = [];
  const endUnknown = (): void => {
    if (unknown.length) rows.push(["RMK", unknown.join(" ")]);
    unknown = [];
  };
  const describeNext = (): { length: number; rows: Row[] } | null => {
    for (const [pattern, describe] of rules) {
      const match = rest.match(pattern);
      if (!match || !/^(?: |$)/.test(rest.slice(match[0].length))) continue;
      const result = describe(match, station);
      if (result) return { length: match[0].length, rows: typeof result === "string" ? [[match[0], result]] : result };
    }
    return null;
  };
  while (rest) {
    const found = describeNext();
    if (found) {
      endUnknown();
      found.rows.forEach(([code, meaning]) => rows.push([code, capitalize(meaning)]));
      rest = rest.slice(found.length).trim();
    } else {
      const [word] = rest.split(" ");
      unknown.push(word);
      rest = rest.slice(word.length).trim();
    }
  }
  endUnknown();
  return rows;
}
