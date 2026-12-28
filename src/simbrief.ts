// The latest flight plan of a SimBrief user, see https://developers.navigraph.com/docs/simbrief/fetching-ofp-data.
// The answer comes from outside, so nothing in it is taken for granted. All its values are texts, empty ones are {}.

export interface FlightAirport {
  ident: string;
  name: string;
  runway: string;
  /** Planned time of leaving or reaching the stand. */
  time: Date | null;
}

export interface FlightPlan {
  callsign: string;
  /** Type and registration. */
  aircraft: string;
  origin: FlightAirport;
  destination: FlightAirport;
  /** The first one if there are several. */
  alternate: FlightAirport | null;
  distanceNm: number | null;
  durationMinutes: number | null;
  cruiseFt: number | null;
  /** Total fuel at the stand, e.g. "5432 kg". */
  fuel: string;
  route: string;
  created: Date | null;
}

export type SimBriefProblem = "unknownPilotId" | "noFlightPlan" | "noConnection";

export class SimBriefError extends Error {
  // Subclasses of Error lose their type in some environments, so the page looks at this property
  constructor(readonly problem: SimBriefProblem) {
    super(problem);
  }
}

const FETCHER = "https://www.simbrief.com/api/xml.fetcher.php";
const TIMEOUT_MS = 20000;
/** The same limit as on SimBrief's own pages, which then ask whether to reset the departure time. */
const OUTDATED_MS = 2 * 60 * 60 * 1000;

type Json = Record<string, unknown>;

const part = (value: unknown, key: string): unknown =>
  value !== null && typeof value === "object" ? (value as Json)[key] : undefined;

const text = (value: unknown): string =>
  typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";

/** Null for missing values and zero, which SimBrief uses for "unknown". */
const positive = (value: unknown): number | null => (Number(text(value)) > 0 ? Number(text(value)) : null);

/** From seconds since 1970. */
function date(value: unknown): Date | null {
  const seconds = positive(value);
  return seconds === null ? null : new Date(seconds * 1000);
}

function airport(value: unknown, time: Date | null = null): FlightAirport | null {
  const ident = text(part(value, "icao_code")).toUpperCase();
  return ident ? { ident, name: text(part(value, "name")), runway: text(part(value, "plan_rwy")), time } : null;
}

/** Null if the answer has no departure or destination. */
export function parseFlightPlan(json: unknown): FlightPlan | null {
  const general = part(json, "general");
  const times = part(json, "times");
  const params = part(json, "params");
  const alternates = part(json, "alternate");
  const origin = airport(part(json, "origin"), date(part(times, "sched_out")) || date(part(times, "est_out")));
  const destination = airport(part(json, "destination"), date(part(times, "sched_in")) || date(part(times, "est_in")));
  if (!origin || !destination) return null;

  const seconds = positive(part(times, "est_time_enroute"));
  const fuel = positive(part(part(json, "fuel"), "plan_ramp"));
  const aircraft = part(json, "aircraft");
  return {
    callsign:
      text(part(part(json, "atc"), "callsign")) || text(part(general, "icao_airline")) + text(part(general, "flight_number")),
    aircraft: [text(part(aircraft, "icaocode")), text(part(aircraft, "reg"))].filter(Boolean).join(", "),
    origin,
    destination,
    alternate: airport(Array.isArray(alternates) ? alternates[0] : alternates),
    distanceNm: positive(part(general, "route_distance")) || positive(part(general, "air_distance")),
    durationMinutes: seconds === null ? null : Math.round(seconds / 60),
    cruiseFt: positive(part(general, "initial_altitude")),
    fuel: fuel === null ? "" : `${Math.round(fuel)} ${text(part(params, "units")).replace(/s$/, "")}`.trim(),
    route: text(part(general, "route")),
    created: date(part(params, "time_generated")),
  };
}

/** The runways planned at an airport, as on the map, e.g. "05". Departure and destination can be the same airport. */
export function plannedRunways({ origin, destination, alternate }: FlightPlan, ident: string): string[] {
  const runways = [origin, destination, alternate]
    .filter((a): a is FlightAirport => a !== null && a.ident === ident && a.runway !== "")
    .map(({ runway }) => runway.replace(/^\d(?!\d)/, "0$&"));
  return Array.from(new Set(runways));
}

/** Whether runways, weather and alternate may no longer fit. On the way, a plan is not outdated before the arrival. */
export function isOutdated({ origin, destination }: FlightPlan, now: Date, airborne: boolean): boolean {
  const time = (airborne && destination.time) || origin.time;
  return time !== null && now.getTime() - time.getTime() > OUTDATED_MS;
}

/** What an answer without a flight plan means. */
export function problemOf(json: unknown): SimBriefProblem {
  const status = text(part(part(json, "fetch"), "status")); // e.g. "Error: Unknown UserID"
  if (!status) return "noConnection";
  return /unknown user/i.test(status) ? "unknownPilotId" : "noFlightPlan";
}

export async function fetchFlightPlan(pilotId: string): Promise<FlightPlan> {
  const timeout = new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error("timeout")), TIMEOUT_MS));
  let json: unknown;
  try {
    // Errors have a JSON text as well
    const answer = fetch(`${FETCHER}?userid=${encodeURIComponent(pilotId)}&json=1`, { cache: "no-store" });
    json = await Promise.race([answer.then((response) => response.json()), timeout]);
  } catch (e) {
    console.error("METAR: SimBrief", e);
    throw new SimBriefError("noConnection");
  }
  const plan = parseFlightPlan(json);
  if (!plan) throw new SimBriefError(problemOf(json));
  return plan;
}
