// Plain text for the coded groups of a METAR, e.g. "-DZRA" -> "Light drizzle and rain".
// The words are in src/locales. They follow the table "Present or forecast weather" of the DWD brochure METAR / TREND / TAF.
import { hasText, t, TextKey } from "./i18n";
import { CloudLayer, parseMetar, Wind } from "./metar";

export const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

function joinWords(words: string[]): string {
  return words.length < 2
    ? words.join("")
    : t("list.and", { list: words.slice(0, -1).join(", "), last: words[words.length - 1] });
}

/** Weather group such as "-DZRA", or null if it contains an unknown code. */
function describeCondition(group: string): string | null {
  const [, prefix = "", codes] = group.match(/^(\+|-|VC|RE)?((?:[A-Z]{2})+)$/) || [];
  if (!codes) return null;

  // Phenomena, where necessary with their descriptor, e.g. "RA" or "FZRA".
  const phenomena: string[] = [];
  let descriptor = "";
  let showers = false;
  let thunderstorm = false;
  for (const code of codes.match(/../g) || []) {
    if (code === "SH") showers = true;
    else if (code === "TS") thunderstorm = true;
    else if (/^(MI|PR|BC|DR|BL|FZ)$/.test(code)) descriptor = code;
    else if (hasText(`weather.${descriptor}${code}`)) {
      phenomena.push(descriptor + code);
      descriptor = "";
    } else return null;
  }
  if (descriptor) return null;

  // Without a sign, precipitation is moderate; fog, for example, has no intensity.
  const isModerate = !prefix && phenomena.some((code) => hasText(`weather.moderate.${code}`));
  const level = prefix === "-" ? "light" : prefix === "+" ? "heavy" : isModerate ? "moderate" : null;
  const name = (code: string): string => t(`weather.${code}` as TextKey);
  // Many languages inflect the intensity, so most combinations are texts of their own.
  const withIntensity = (code: string): string => {
    const key = `weather.${level}.${code}`;
    if (hasText(key)) return t(key);
    return level === "light" || level === "heavy" ? t(`weather.${level}` as TextKey, { weather: name(code) }) : name(code);
  };

  let text = "";
  const showersKey = `weather.${level}.SH${phenomena.join("")}`;
  if (showers && phenomena.length) {
    text = hasText(showersKey)
      ? t(showersKey)
      : t("weather.showersOf", { showers: withIntensity("SH"), weather: joinWords(phenomena.map(name)) });
  } else if (showers) {
    text = withIntensity("SH");
  } else if (phenomena.length) {
    text = joinWords([withIntensity(phenomena[0]), ...phenomena.slice(1).map(name)]);
  }
  // The intensity belongs to the precipitation, not to the thunderstorm.
  if (thunderstorm) text = text ? t("weather.thunderstormWith", { weather: text }) : withIntensity("TS");
  if (prefix === "VC") text = t("weather.vicinity", { weather: text });
  if (prefix === "RE") text = t("weather.recent", { weather: text });
  return text;
}

function describeClouds({ code, type, height }: CloudLayer): string {
  if (code === "VV") return t("cloud.VV", { height: height || 0 });
  const clouds = t(code === "///" ? "cloud.unknownAmount" : (`cloud.${code}` as TextKey));
  const text = height === null ? t("cloud.atUnknown", { clouds }) : t("cloud.at", { clouds, height });
  return type ? `${text}, ${t(`cloud.${type}` as TextKey)}` : text;
}

/** Short text such as "SCT CB 3000 ft". */
export function cloudText({ code, type, height }: CloudLayer): string {
  return [code === "///" ? "" : code, type, height === null ? t("cloud.heightUnknown") : `${height} ft`]
    .filter(Boolean)
    .join(" ");
}

/** For example "240° / 15 kt, gusts 25 kt (210°-270°)". */
export function windText({ degrees, speed, gusts, from, to }: Wind): string {
  if (speed === 0 && !gusts) return t("wind.calm");
  let text = `${degrees === null ? t("wind.variable") : `${degrees}°`} / ${speed} kt`;
  if (gusts) text += `, ${t("wind.gusts", { speed: gusts })}`;
  if (from !== null && to !== null) text += ` (${from}°-${to}°)`;
  return text;
}

/** Weather, clouds and fixed codes, or null for all other groups. */
function describeWeather(token: string): string | null {
  const fixed = `fixed.${token}`;
  if (hasText(fixed)) return t(fixed);
  const { clouds } = parseMetar(`XXXX ${token}`);
  return clouds.length ? describeClouds(clouds[0]) : describeCondition(token);
}

/** A group of a trend forecast; unknown ones are shown as they are. */
function describeTrendGroup(token: string): string {
  const time = token.match(/^(FM|TL|AT)(\d\d)(\d\d)$/);
  if (time) return t(`trend.${time[1]}` as TextKey, { time: `${time[2]}:${time[3]}Z` });
  const weather = describeWeather(token);
  if (weather) return weather;
  const { wind, visibility } = parseMetar(`XXXX ${token}`);
  if (wind) return t("trend.wind", { wind: windText(wind) });
  return visibility ? t("trend.visibility", { visibility: visibility.text }) : token;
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
    const groups = trend.groups.map(describeTrendGroup).join("; ");
    supplementary.push([trend.code, t(`trend.${trend.code}` as TextKey, { groups })]);
    trend = null;
  };

  const [report, ...remarks] = raw.trim().split(/\s+RMK\s+/);
  for (const token of report.replace(/^(METAR|SPECI)\s+/, "").replace(/^COR\s+/, "").split(/\s+/).slice(1)) {
    if (token === "TEMPO" || token === "BECMG") {
      endTrend();
      trend = { code: token, groups: [] };
    } else if (token === "NOSIG") {
      endTrend();
      supplementary.push([token, t("trend.NOSIG")]);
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
