// TAF parsing. The groups have the same form as in a METAR, so parseMetar() reads them.
// The simulator also delivers parsed values, but without showers and wind shear, so only its text is used.
import { Badge, CloudLayer, flightCategory, MetarData, parseMetar, Visibility, Wind } from "./metar";

/** What a part of the forecast says. In changes, null means "not mentioned". */
export interface Conditions {
  wind: Wind | null;
  visibility: Visibility | null;
  /** Weather groups such as "-SHRA", or "NSW" for the end of significant weather. */
  weather: string[] | null;
  clouds: CloudLayer[] | null;
  /** Code for the absence of clouds, e.g. "NSC" or "SKC". */
  noClouds: string | null;
  shear: { height: number; wind: Wind } | null;
}

export interface TafPeriod {
  /** Prevailing conditions follow one another without a gap. All others only deviate from them for a time. */
  prevailing: boolean;
  from: Date;
  to: Date;
  /** End of a gradual change (BECMG), which begins at `from`. */
  changeUntil: Date | null;
  /** Percent. */
  probability: number | null;
  temporary: boolean;
  /** Complete for prevailing conditions, else only what deviates. */
  conditions: Conditions;
  /** Null if a deviation concerns neither visibility nor clouds. */
  category: Badge | null;
}

export interface Taf {
  raw: string;
  icao: string;
  issued: Date;
  from: Date;
  to: Date;
  /** Sorted by time. */
  periods: TafPeriod[];
  maxima: { tempC: number; time: Date }[];
  minima: { tempC: number; time: Date }[];
}

const CHANGE = /^(FM\d{6}|BECMG|TEMPO|INTER|PROB\d\d)$/;
const NO_CLOUDS = /^(NSC|SKC|CLR|NCD)$/;

/** Groups of a TAF only name the day of the month: the date closest to `now` is meant. The hour can be 24. */
function resolveTime(now: Date, day: number, hour: number, minute = 0): Date {
  const candidates = [-1, 0, 1]
    .map((offset) => ({ year: now.getUTCFullYear(), month: now.getUTCMonth() + offset }))
    // Not every month has a day 31
    .filter(({ year, month }) => day <= new Date(Date.UTC(year, month + 1, 0)).getUTCDate())
    .map(({ year, month }) => Date.UTC(year, month, day, hour, minute));
  const distance = (time: number): number => Math.abs(time - now.getTime());
  return new Date(candidates.reduce((best, time) => (distance(time) < distance(best) ? time : best)));
}

function parseConditions(tokens: string[]): Conditions {
  const metar = parseMetar(`XXXX ${tokens.join(" ")}`);
  const cavok = tokens.indexOf("CAVOK") >= 0;
  const noClouds = tokens.filter((token) => NO_CLOUDS.test(token))[0] || null;
  let shear: Conditions["shear"] = null;
  for (const token of tokens) {
    const m = token.match(/^WS(\d{3})\/(\d{5,6}(?:G\d+)?(?:KT|MPS))$/);
    const wind = m && parseMetar(`XXXX ${m[2]}`).wind;
    if (m && wind) shear = { height: Number(m[1]) * 100, wind };
  }
  const weather = tokens.indexOf("NSW") >= 0 ? ["NSW", ...metar.conditions] : metar.conditions;
  return {
    wind: metar.wind,
    visibility: metar.visibility,
    weather: weather.length || cavok ? weather : null,
    clouds: metar.clouds.length || noClouds || cavok ? metar.clouds : null,
    noClouds,
    shear,
  };
}

/** `base` with everything that `change` mentions. */
function merge(base: Conditions, change: Conditions): Conditions {
  return {
    wind: change.wind || base.wind,
    visibility: change.visibility || base.visibility,
    weather: change.weather || base.weather,
    clouds: change.clouds || base.clouds,
    noClouds: change.clouds ? change.noClouds : base.noClouds,
    shear: change.shear || base.shear,
  };
}

const categoryOf = ({ visibility, clouds }: Conditions): Badge =>
  flightCategory({ visibility, clouds: clouds || [] } as MetarData);

const SEVERITY = ["VFR", "MVFR", "IFR", "LIFR"];

/** Null if the text is no TAF, or a cancelled or missing one. */
export function parseTaf(raw: string, now: Date): Taf | null {
  const [report] = raw.trim().replace(/=$/, "").split(/\s+RMK(?:\s+|$)/);
  const header = report.match(/^(?:TAF\s+)*(?:(?:AMD|COR)\s+)*(\w{4})\s+(\d\d)(\d\d)(\d\d)Z\s+(\d\d)(\d\d)\/(\d\d)(\d\d)\s+(.+)$/);
  if (!header || /^(CNL|NIL)\b/.test(header[9])) return null;
  const [icao, ...numbers] = header.slice(1, 9);
  const [issuedDay, issuedHour, issuedMinute, fromDay, fromHour, toDay, toHour] = numbers.map(Number);
  const issued = resolveTime(now, issuedDay, issuedHour, issuedMinute);
  // All other times are close to the time of issue, however old the TAF is
  const time = (day: string | number, hour: string | number, minute: string | number = 0): Date =>
    resolveTime(issued, Number(day), Number(hour), Number(minute));
  const taf: Taf = {
    raw,
    icao,
    issued,
    from: time(fromDay, fromHour),
    to: time(toDay, toHour),
    periods: [],
    maxima: [],
    minima: [],
  };

  // Each group begins with its change indicator, "PROB30 TEMPO" being a single one
  const groups: { indicators: string[]; tokens: string[] }[] = [{ indicators: [], tokens: [] }];
  for (const token of header[9].split(/\s+/)) {
    let group = groups[groups.length - 1];
    const temperature = token.match(/^T([XN])(M?\d+)\/(\d\d)(\d\d)Z$/);
    if (temperature) {
      const list = temperature[1] === "X" ? taf.maxima : taf.minima;
      list.push({ tempC: Number(temperature[2].replace("M", "-")), time: time(temperature[3], temperature[4]) });
    } else if (CHANGE.test(token)) {
      const continuesProbability = /^PROB/.test(group.indicators[0] || "") && !group.tokens.length;
      if (!continuesProbability) groups.push((group = { indicators: [], tokens: [] }));
      group.indicators.push(token);
    } else {
      group.tokens.push(token);
    }
  }

  const deviations: TafPeriod[] = [];
  const prevailing: TafPeriod[] = [];
  for (const { indicators, tokens } of groups) {
    const [indicator = ""] = indicators;
    const from = indicator.match(/^FM(\d\d)(\d\d)(\d\d)$/);
    const window = tokens[0] ? tokens[0].match(/^(\d\d)(\d\d)\/(\d\d)(\d\d)$/) : null;
    const period: TafPeriod = {
      prevailing: true,
      from: from ? time(from[1], from[2], from[3]) : window ? time(window[1], window[2]) : taf.from,
      to: taf.to,
      changeUntil: null,
      probability: null,
      temporary: false,
      conditions: parseConditions(tokens),
      category: null,
    };
    if (!indicator || from) {
      prevailing.push(period);
    } else if (!window) {
      continue; // a change without time cannot be shown
    } else if (indicator === "BECMG") {
      period.changeUntil = time(window[3], window[4]);
      period.conditions = merge(prevailing[prevailing.length - 1].conditions, period.conditions);
      prevailing.push(period);
    } else {
      period.prevailing = false;
      period.to = time(window[3], window[4]);
      period.probability = /^PROB/.test(indicator) ? Number(indicator.slice(4)) : null;
      period.temporary = !/^PROB/.test(indicators[indicators.length - 1]);
      deviations.push(period);
    }
  }
  prevailing.forEach((period, i) => {
    if (prevailing[i + 1]) period.to = prevailing[i + 1].from;
    period.category = categoryOf(period.conditions);
  });
  for (const period of deviations) {
    if (!period.conditions.visibility && !period.conditions.clouds) continue;
    // What is not mentioned continues to apply. If that changes meanwhile, the worst case counts.
    const categories = prevailing
      .filter((p) => p.from < period.to && p.to > period.from)
      .map((p) => categoryOf(merge(p.conditions, period.conditions)));
    period.category = categories.reduce<Badge | null>(
      (worst, c) => (worst && SEVERITY.indexOf(worst.label) >= SEVERITY.indexOf(c.label) ? worst : c),
      null,
    );
  }
  // A period without duration would be one that the next change replaces at once
  taf.periods = [...prevailing.filter((p) => p.from < p.to), ...deviations]
    .map((period, i) => ({ period, i }))
    .sort((a, b) => a.period.from.getTime() - b.period.from.getTime() || a.i - b.i)
    .map(({ period }) => period);
  return taf;
}

export const isCurrent = ({ from, to }: { from: Date; to: Date }, now: Date): boolean => from <= now && now < to;
export const isExpired = ({ to }: { to: Date }, now: Date): boolean => to <= now;
