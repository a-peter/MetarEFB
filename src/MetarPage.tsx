import { TabSelector, TextBox, TTButton } from "@efb/efb-api";
import {
  AirportFacility,
  AirportRunway,
  ComponentProps,
  DisplayComponent,
  EventBus,
  FacilityFrequencyType,
  FSComponent,
  Subject,
  VNode,
} from "@microsoft/msfs-sdk";
import { capitalize, cloudLine, cloudText, describeMetar, weatherText, windText } from "./describe";
import { drawDiagram } from "./diagram";
import { version } from "../package.json";
import { bearing, compassPoint, distanceNm } from "./geo";
import { setLanguage, t, TextKey, translationName } from "./i18n";
import {
  Badge,
  celsiusToFahrenheit,
  colourState,
  densityAltitude,
  flightCategory,
  MetarData,
  metersToFeet,
  parseMetar,
  relativeHumidity,
} from "./metar";
import { NearbyMap, runwaySurface } from "./NearbyMap";
import { describeRemarks } from "./remarks";
import { loadSettings, saveSettings, Settings } from "./settings";
import { airportIdent, airportName, Position, Sim } from "./sim";
import { fetchFlightPlan, FlightPlan, isOutdated, plannedRunways, SimBriefError } from "./simbrief";
import { isCurrent, isExpired, Taf, TafPeriod } from "./taf";
import { WeatherPresetWatcher } from "./weather";

interface MetarPageProps extends ComponentProps {
  bus: EventBus;
}

interface Report {
  raw: string;
  metar: MetarData;
  airport: AirportFacility | null;
  nearPosition: boolean;
}

type Tab = Settings["tab"];

/** The airports of a flight plan, each with a button that shows its weather. */
const FLIGHT_ROLES = ["origin", "destination", "alternate"] as const;
type FlightRole = (typeof FLIGHT_ROLES)[number];

/** Language of the simulator, which the EFB keeps in its page. navigator.language is always English. */
const simLanguage = (): string => document.documentElement.lang;

const RUNWAY_FILTERS_FT = [0, 1000, 2000, 3000, 5000];
const SURFACE_FILTERS: [Settings["runwaySurface"], TextKey][] = [
  ["all", "button.allSurfaces"],
  ["hard", "button.paved"],
  ["soft", "button.unpaved"],
];
const MAX_NEARBY = 10;
const DAY_MS = 24 * 60 * 60 * 1000;
/** After this time, the flight categories next to the flight plan are determined anew. */
const FLIGHT_WEATHER_MS = 5 * 60 * 1000;
/** More than a scroll bar, so that its appearing and disappearing cannot cause endless redrawing. */
const DIAGRAM_TOLERANCE_PX = 20;

const FREQUENCY_GROUPS: [TextKey, FacilityFrequencyType][] = [
  ["label.atis", FacilityFrequencyType.ATIS],
  ["label.awos", FacilityFrequencyType.AWOS],
  ["label.asos", FacilityFrequencyType.ASOS],
  ["label.preTaxi", FacilityFrequencyType.CPT],
  ["label.clearance", FacilityFrequencyType.Clearance],
  ["label.remoteClearance", FacilityFrequencyType.GCO],
  ["label.ground", FacilityFrequencyType.Ground],
  ["label.tower", FacilityFrequencyType.Tower],
  ["label.ctaf", FacilityFrequencyType.CTAF],
  ["label.unicom", FacilityFrequencyType.Unicom],
  ["label.multicom", FacilityFrequencyType.Multicom],
  ["label.approach", FacilityFrequencyType.Approach],
  ["label.departure", FacilityFrequencyType.Departure],
  ["label.center", FacilityFrequencyType.Center],
  ["label.fss", FacilityFrequencyType.FSS],
];

/** EFB buttons are upper case by default, which would turn hPa into HPA. */
const asWritten = (text: string): string => text;

function element(tag: string, className: string, text = ""): HTMLElement {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
}

const pad = (n: number): string => (n < 10 ? `0${n}` : String(n));

/** For example "2026-12-28 09:15Z". A flight plan can be of any age, so this has the full date. */
const dateText = (date: Date): string => `${date.toISOString().slice(0, 10)} ${clock(date)}Z`;

/** For example "06:00". With `after`, midnight at the end of that day is "24:00". */
function clock(date: Date, after?: Date): string {
  const isMidnight = date.getUTCHours() === 0 && date.getUTCMinutes() === 0;
  if (after && isMidnight && date.getTime() - after.getTime() <= DAY_MS) return "24:00";
  return `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

/** Number of the day since 1970, in UTC. */
const dayNumber = (date: Date): number => Math.floor(date.getTime() / DAY_MS);

function timeSpan(from: Date, to: Date): string {
  const end = clock(to, from);
  const isOtherDay = end !== "24:00" && dayNumber(to) !== dayNumber(from);
  return `${clock(from)} - ${end}${isOtherDay ? ` (${to.getUTCDate()})` : ""}`;
}

const observedText = (date: Date): string => t("value.observed", { time: `${clock(date)}Z`, day: date.getUTCDate() });

function badgeElement({ label, background, color }: Badge): HTMLElement {
  const el = element("div", "badge", label);
  el.style.backgroundColor = background;
  el.style.color = color;
  return el;
}

function fillTable(container: HTMLElement, rows: [string, string][]): void {
  container.innerHTML = "";
  for (const [label, value] of rows) {
    const row = element("div", "value-row");
    row.appendChild(element("div", "value-label", label));
    row.appendChild(element("div", "value-text", value));
    container.appendChild(row);
  }
}

export class MetarPage extends DisplayComponent<MetarPageProps> {
  private readonly sim = new Sim(this.props.bus);
  private readonly settings = loadSettings();
  private readonly simLanguage = simLanguage();

  private readonly query = Subject.create("");
  private readonly status = Subject.create("");
  private readonly rawMetar = Subject.create("");
  private readonly title = Subject.create("");
  private readonly presetWarning = Subject.create("");
  private readonly rawTaf = Subject.create("");
  private readonly tafPresetWarning = Subject.create("");
  private readonly metarTabActive = Subject.create(false);
  private readonly tafTabActive = Subject.create(false);
  private readonly flightTabActive = Subject.create(false);
  private readonly tabHidden = Subject.create(false);

  private readonly flightWarning = Subject.create("");
  private readonly pilotIdInput = Subject.create("");
  private readonly flightIdents: Record<FlightRole, Subject<string>> = {
    origin: Subject.create(""),
    destination: Subject.create(""),
    alternate: Subject.create(""),
  };
  private readonly flightInfos: Record<FlightRole, Subject<string>> = {
    origin: Subject.create(""),
    destination: Subject.create(""),
    alternate: Subject.create(""),
  };

  private readonly tempLabel = Subject.create("");
  private readonly qnhLabel = Subject.create("");
  private readonly daLabel = Subject.create("");
  private readonly runwayLabel = Subject.create("");
  private readonly surfaceLabel = Subject.create("");
  private readonly nearbyViewLabel = Subject.create("");

  private readonly simLanguageRef = FSComponent.createRef<HTMLDivElement>();
  private readonly englishRef = FSComponent.createRef<HTMLDivElement>();
  private readonly reportRef = FSComponent.createRef<HTMLDivElement>();
  private readonly nearbyRef = FSComponent.createRef<HTMLDivElement>();
  private readonly nearbyListRef = FSComponent.createRef<HTMLDivElement>();
  private readonly nearbyMapRef = FSComponent.createRef<HTMLDivElement>();
  private readonly nearbyPresetRef = FSComponent.createRef<HTMLDivElement>();
  private readonly mapRef = FSComponent.createRef<HTMLDivElement>();
  private readonly mapLegendRef = FSComponent.createRef<HTMLDivElement>();
  private readonly badgesRef = FSComponent.createRef<HTMLDivElement>();
  private readonly metarTabRef = FSComponent.createRef<HTMLDivElement>();
  private readonly tafTabRef = FSComponent.createRef<HTMLDivElement>();
  private readonly tafWarningRef = FSComponent.createRef<HTMLDivElement>();
  private readonly tafContentRef = FSComponent.createRef<HTMLDivElement>();
  private readonly tafValuesRef = FSComponent.createRef<HTMLDivElement>();
  private readonly tafPeriodsRef = FSComponent.createRef<HTMLDivElement>();
  private readonly flightTabRef = FSComponent.createRef<HTMLDivElement>();
  private readonly pilotIdRef = FSComponent.createRef<HTMLDivElement>();
  private readonly flightRef = FSComponent.createRef<HTMLDivElement>();
  private readonly flightWarningRef = FSComponent.createRef<HTMLDivElement>();
  private readonly flightContentRef = FSComponent.createRef<HTMLDivElement>();
  private readonly deletePilotIdRef = FSComponent.createRef<HTMLDivElement>();
  private readonly flightPresetRef = FSComponent.createRef<HTMLDivElement>();
  private readonly flightCategoryRefs = {
    origin: FSComponent.createRef<HTMLDivElement>(),
    destination: FSComponent.createRef<HTMLDivElement>(),
    alternate: FSComponent.createRef<HTMLDivElement>(),
  };
  private readonly alternateRef = FSComponent.createRef<HTMLDivElement>();
  private readonly flightValuesRef = FSComponent.createRef<HTMLDivElement>();
  private readonly flightRouteRef = FSComponent.createRef<HTMLDivElement>();
  private readonly metarRef = FSComponent.createRef<HTMLDivElement>();
  private readonly metarHeaderRef = FSComponent.createRef<HTMLDivElement>();
  private readonly detailsRef = FSComponent.createRef<HTMLDivElement>();
  private readonly diagramRef = FSComponent.createRef<HTMLDivElement>();
  private readonly canvasRef = FSComponent.createRef<HTMLCanvasElement>();
  private readonly valuesRef = FSComponent.createRef<HTMLDivElement>();
  private readonly frequenciesRef = FSComponent.createRef<HTMLDivElement>();
  private readonly frequenciesHeaderRef = FSComponent.createRef<HTMLDivElement>();
  private readonly frequencyTableRef = FSComponent.createRef<HTMLDivElement>();

  private report: Report | null = null;
  private taf: Taf | null = null;
  private tafMinute = 0;
  private flight: FlightPlan | null = (window.__ape42MetarHot && window.__ape42MetarHot.flight) || null;
  private flightWeatherId = 0;
  /** When the flight categories were determined, 0 if not yet. */
  private flightWeatherTime = 0;
  private flightMinute = 0;
  private flightRequestId = 0;
  private isLoadingFlight = false;
  private isEnteringPilotId = false;
  /** Where the weather of an airport is shown that was chosen on the tab with the flight plan. */
  private weatherTab: Tab = "metar";
  /** What the status line says about the report of each tab, e.g. which station it comes from. */
  private readonly notices: Record<Tab, string> = { metar: "", taf: "", flight: "" };
  /** Progress or error of a request for the weather. */
  private message = "";
  private weatherPreset?: WeatherPresetWatcher;
  private map?: NearbyMap;
  private isMapShown = false;
  private rootNode?: VNode;
  private checkTimer?: number;
  private diagramWidth = 0;
  /** Incremented per request, so late answers to an older request are dropped. */
  private requestId = 0;

  constructor(props: MetarPageProps) {
    super(props);
    setLanguage(this.settings.english ? "en" : this.simLanguage);
  }

  public onAfterRender(node: VNode): void {
    super.onAfterRender(node);
    this.rootNode = node;
    this.updateSettingLabels();
    this.updateCollapsed();
    this.metarHeaderRef.instance.addEventListener("click", () => this.toggle("showDetails"));
    this.frequenciesHeaderRef.instance.addEventListener("click", () => this.toggle("showFrequencies"));
    if (translationName(this.simLanguage) !== null) {
      this.simLanguageRef.instance.addEventListener("click", () => this.selectLanguage(false));
      this.englishRef.instance.addEventListener("click", () => this.selectLanguage(true));
    }
    if (this.settings.tab !== "flight") this.weatherTab = this.settings.tab;
    this.weatherPreset = new WeatherPresetWatcher(this.showPresetWarning);
    this.map = new NearbyMap(this.mapRef.instance, this.mapLegendRef.instance, this.settings.mapStyle, {
      onSelect: this.openNearbyAirport,
      loadCategory: this.loadCategory,
      loadAirports: this.findNearby,
      runwaysOf: this.matchingRunways,
      onStyleChange: (style) => {
        this.settings.mapStyle = style;
        saveSettings(this.settings);
      },
    });
    this.show("report");
    this.drawDiagram();
    // The tablet can be rotated or resized while this app is hidden, when it has no width. A resize event
    // comes too early then, and the EFB has no ResizeObserver.
    this.checkTimer = window.setInterval(this.checkSurroundings, 250);
    this.refresh();
    if (this.settings.tab === "flight") this.openFlightTab();
  }

  public destroy(): void {
    this.requestId++;
    this.flightRequestId++;
    this.flightWeatherId++;
    window.clearInterval(this.checkTimer);
    if (this.weatherPreset) this.weatherPreset.destroy();
    if (this.map) this.map.hide();
    if (this.rootNode) FSComponent.shallowDestroy(this.rootNode);
    super.destroy();
  }

  private drawDiagram(): void {
    this.diagramWidth = this.diagramRef.instance.clientWidth;
    if (this.diagramWidth === 0) return; // hidden, checkSurroundings() draws it later
    const { metar = null, airport = null } = this.report || {};
    drawDiagram(this.canvasRef.instance, this.diagramWidth, metar, airport, this.plannedRunways(airport));
  }

  private plannedRunways(airport: AirportFacility | null): string[] {
    return this.flight && airport ? plannedRunways(this.flight, airportIdent(airport)) : [];
  }

  private readonly checkSurroundings = (): void => {
    if (simLanguage() !== this.simLanguage) {
      this.rebuild();
      return;
    }
    if (this.taf && Math.floor(Date.now() / 60000) !== this.tafMinute) this.renderTaf(); // marks the current period
    if (this.flight && Math.floor(Date.now() / 60000) !== this.flightMinute) {
      this.updateFlightWarning();
      if (this.settings.tab === "flight") this.updateFlightWeather();
    }
    const width = this.diagramRef.instance.clientWidth;
    if (width > 0 && (width < this.diagramWidth || width > this.diagramWidth + DIAGRAM_TOLERANCE_PX)) {
      this.drawDiagram();
    }
    if (this.isMapShown) this.updateMap();
  };

  /** Replaces this page by a new one, which reads the settings and the language again. */
  private rebuild(): void {
    if (window.__ape42MetarHot) window.__ape42MetarHot.slots.forEach((slot) => slot.refresh());
  }

  private selectLanguage(english: boolean): void {
    if (english === this.settings.english) return;
    this.settings.english = english;
    saveSettings(this.settings);
    this.rebuild();
  }

  private readonly showPresetWarning = (name: string | null): void => {
    this.presetWarning.set(name === null ? "" : t("warning.preset", { name }));
    this.metarRef.instance.classList.toggle("no-live-weather", name !== null);
    this.tafPresetWarning.set(name === null ? "" : t("warning.presetTaf", { name }));
    this.tafWarningRef.instance.style.display = name === null ? "none" : "block";
    this.flightPresetRef.instance.style.display = name === null ? "none" : "block";
    this.nearbyPresetRef.instance.style.display = name === null ? "none" : "block";
  };

  private updateCollapsed(): void {
    this.metarRef.instance.classList.toggle("open", this.settings.showDetails);
    this.frequenciesRef.instance.classList.toggle("open", this.settings.showFrequencies);
  }

  /** Folds or unfolds a section and remembers it. */
  private toggle(setting: "showDetails" | "showFrequencies"): void {
    this.settings[setting] = !this.settings[setting];
    saveSettings(this.settings);
    this.updateCollapsed();
  }

  private show(section: "report" | "nearby"): void {
    this.reportRef.instance.style.display = section === "report" ? "block" : "none";
    this.nearbyRef.instance.style.display = section === "nearby" ? "block" : "none";
    this.isMapShown = section === "nearby" && this.settings.nearbyMap;
    this.nearbyListRef.instance.style.display = this.settings.nearbyMap ? "none" : "";
    this.nearbyMapRef.instance.style.display = this.settings.nearbyMap ? "block" : "none";
    if (this.isMapShown) this.updateMap();
    else if (this.map) this.map.hide();
    const { tab } = this.settings;
    this.metarTabActive.set(section === "report" && tab === "metar");
    this.tafTabActive.set(section === "report" && tab === "taf");
    this.flightTabActive.set(section === "report" && tab === "flight");
    this.metarTabRef.instance.style.display = tab === "metar" ? "block" : "none";
    this.tafTabRef.instance.style.display = tab === "taf" ? "block" : "none";
    this.flightTabRef.instance.style.display = tab === "flight" ? "block" : "none";
    this.reportRef.instance.classList.toggle("shows-taf", tab === "taf"); // hides what only belongs to the METAR
    this.reportRef.instance.classList.toggle("shows-flight", tab === "flight"); // hides what belongs to the weather
  }

  /** Also leads back from the list of nearby airports. */
  private selectTab(tab: Tab): void {
    this.settings.tab = tab;
    saveSettings(this.settings);
    if (tab !== "flight") this.weatherTab = tab;
    this.show("report");
    this.showStatus();
    if (tab === "flight") this.openFlightTab();
  }

  /** Leaves the flight plan, so that the result of a search can be seen. */
  private showWeather(): void {
    if (this.settings.tab === "flight") this.selectTab(this.weatherTab);
  }

  private showStatus(): void {
    const { tab } = this.settings;
    const notice = this.notices[tab];
    this.status.set(tab === "flight" ? notice || this.message : this.message || notice);
  }

  private setMessage(message: string): void {
    this.message = message;
    this.showStatus();
  }

  private setNotice(tab: Tab, notice: string): void {
    this.notices[tab] = notice;
    this.showStatus();
  }

  /** Runs a request, showing its progress, its result and errors in the status line. */
  private async run(message: string, action: (isCurrent: () => boolean) => Promise<string>): Promise<void> {
    const id = ++this.requestId;
    const isCurrent = (): boolean => id === this.requestId;
    this.setMessage(message);
    try {
      const result = await action(isCurrent);
      if (isCurrent()) this.setMessage(result);
    } catch (e) {
      console.error("METAR:", e);
      if (isCurrent()) this.setMessage(t("status.error", { message: String(e) }));
    }
  }

  /** Repeats the last request, or starts with the current position. */
  private refresh(): void {
    const last = window.__ape42MetarHot && window.__ape42MetarHot.last;
    if (last && last.type === "airport") {
      this.loadAirport(last.ident);
    } else {
      this.loadPosition();
    }
  }

  /** Reloads what the current tab shows. */
  private readonly refreshTab = (): void => {
    if (this.settings.tab !== "flight") this.refresh();
    else if (this.flight) this.loadFlightWeather(); // only "Load flight plan" replaces the plan
    else if (this.settings.pilotId && !this.isEnteringPilotId) this.loadFlight();
  };

  private readonly searchPosition = (): void => {
    this.showWeather();
    this.loadPosition();
  };

  private remember(last: NonNullable<Window["__ape42MetarHot"]>["last"]): void {
    if (window.__ape42MetarHot) window.__ape42MetarHot.last = last;
  }

  private readonly search = (): void => {
    const ident = this.query.get().trim().toUpperCase();
    if (ident.length < 3) {
      this.setMessage(t("status.enterIcao"));
      return;
    }
    this.showWeather();
    this.loadAirport(ident);
  };

  /** The text box itself does not react to Enter. The EFB only reports that key as "keypress", without "keydown". */
  private readonly searchOnEnter = (event: KeyboardEvent): void => {
    if (event.keyCode !== 13) return;
    event.preventDefault();
    const input = event.target as HTMLInputElement;
    this.query.set(input.value); // the text box updates it with a delay
    if (!input.value.trim()) return;
    input.select(); // the field stays active, so typing the next code replaces this one
    this.search();
  };

  private loadAirport(ident: string): void {
    this.run(t("status.loading", { ident }), async (isCurrent) => {
      const airport = await this.sim.findAirport(ident);
      if (!airport) return t("status.noAirport", { ident });
      const raw = await this.sim.metar(airport, ident);
      if (!raw) return t("status.noMetar", { ident });
      if (isCurrent()) {
        this.remember({ type: "airport", ident });
        this.setReport(raw, airport, false);
        const station = parseMetar(raw).icao;
        this.setNotice("metar", station === ident ? "" : t("status.otherStation", { ident, station }));
        this.loadTaf(isCurrent, airport, ident);
      }
      return "";
    });
  }

  private readonly loadPosition = (): void => {
    this.run(t("status.loadingPosition"), async (isCurrent) => {
      const pos = this.sim.position();
      const raw = await this.sim.metar(pos);
      if (!raw) return t("status.noMetarPosition");
      const nearest = (await this.sim.nearestAirports(pos, 40))[0] || null;
      if (isCurrent()) {
        this.remember({ type: "position" });
        this.setReport(raw, nearest, true);
        this.setNotice("metar", t("status.positionStation", { station: parseMetar(raw).icao }));
        this.loadTaf(isCurrent, pos);
      }
      return "";
    });
  };

  /** Follows the METAR, which does not have to wait for it. Without `ident`, the TAF is for the position. */
  private async loadTaf(isLatest: () => boolean, pos: Position, ident?: string): Promise<void> {
    this.taf = null;
    this.renderTaf();
    this.setNotice("taf", t("status.loadingTaf"));
    let notice: string;
    try {
      const taf = await this.sim.taf(pos, ident);
      if (!isLatest()) return;
      this.taf = taf;
      if (!taf) notice = t("status.noTaf");
      else if (!ident) notice = t("status.positionTafStation", { station: taf.icao });
      else notice = taf.icao === ident ? "" : t("status.otherTafStation", { ident, station: taf.icao });
      this.renderTaf();
    } catch (e) {
      console.error("METAR: TAF", e);
      if (!isLatest()) return;
      notice = t("status.error", { message: String(e) });
    }
    this.setNotice("taf", notice);
  }

  /** Shows the flight plan, or asks for the Pilot ID if there is none yet. */
  private openFlightTab(): void {
    this.isEnteringPilotId = !this.settings.pilotId;
    this.renderFlight();
    if (this.settings.pilotId && !this.flight && !this.isLoadingFlight) this.loadFlight();
    this.updateFlightWeather();
  }

  private setFlight(flight: FlightPlan | null): void {
    this.flight = flight;
    if (window.__ape42MetarHot) window.__ape42MetarHot.flight = flight || undefined;
    this.flightWeatherId++;
    this.flightWeatherTime = 0;
    for (const role of FLIGHT_ROLES) this.flightCategoryRefs[role].instance.innerHTML = "";
    this.renderReport(); // marks the planned runway
    this.renderTaf(); // marks the arrival
  }

  private updateFlightWeather(): void {
    if (this.flight && Date.now() - this.flightWeatherTime > FLIGHT_WEATHER_MS) this.loadFlightWeather();
  }

  /** Shows the flight category of all airports of the flight plan. */
  private loadFlightWeather(): void {
    const { flight } = this;
    if (!flight) return;
    const id = ++this.flightWeatherId;
    this.flightWeatherTime = Date.now();
    FLIGHT_ROLES.forEach(async (role) => {
      const planned = flight[role];
      if (!planned) return;
      let raw: string | null = null;
      try {
        const airport = await this.sim.findAirport(planned.ident);
        raw = airport && (await this.sim.metar(airport, planned.ident));
      } catch (e) {
        console.error("METAR: flight category", e);
      }
      if (id !== this.flightWeatherId) return;
      const container = this.flightCategoryRefs[role].instance;
      container.innerHTML = "";
      if (!raw) return;
      const metar = parseMetar(raw);
      if (metar.icao !== planned.ident) container.appendChild(element("div", "flight-station", metar.icao));
      container.appendChild(badgeElement(flightCategory(metar)));
    });
  }

  private readonly changePilotId = (): void => {
    this.pilotIdInput.set(this.settings.pilotId);
    this.isEnteringPilotId = true;
    this.setNotice("flight", "");
    this.renderFlight();
  };

  private readonly deletePilotId = (): void => {
    this.flightRequestId++; // drops the answer to a running request
    this.isLoadingFlight = false;
    this.settings.pilotId = "";
    saveSettings(this.settings);
    this.pilotIdInput.set("");
    this.setFlight(null);
    this.setNotice("flight", "");
    this.renderFlight();
  };

  private readonly savePilotId = (): void => {
    const pilotId = this.pilotIdInput.get().trim();
    if (!pilotId && this.settings.pilotId) {
      this.deletePilotId();
      return;
    }
    if (!/^\d+$/.test(pilotId)) {
      this.setNotice("flight", t("status.invalidPilotId"));
      return;
    }
    if (pilotId !== this.settings.pilotId) this.setFlight(null);
    this.settings.pilotId = pilotId;
    saveSettings(this.settings);
    this.isEnteringPilotId = false;
    this.loadFlight();
  };

  private readonly savePilotIdOnEnter = (event: KeyboardEvent): void => {
    if (event.keyCode !== 13) return;
    event.preventDefault();
    this.pilotIdInput.set((event.target as HTMLInputElement).value); // the text box updates it with a delay
    this.savePilotId();
  };

  private readonly loadFlight = async (): Promise<void> => {
    const id = ++this.flightRequestId;
    this.isLoadingFlight = true;
    this.setNotice("flight", t("status.loadingPlan"));
    this.renderFlight();
    let notice = "";
    try {
      const flight = await fetchFlightPlan(this.settings.pilotId);
      if (id !== this.flightRequestId) return;
      this.setFlight(flight);
      this.loadFlightWeather();
    } catch (e) {
      if (id !== this.flightRequestId) return;
      const { problem } = e as SimBriefError;
      notice = problem ? t(`status.${problem}` as TextKey) : t("status.error", { message: String(e) });
      if (problem === "unknownPilotId") {
        this.pilotIdInput.set(this.settings.pilotId);
        this.isEnteringPilotId = true;
      }
    }
    this.isLoadingFlight = false;
    this.setNotice("flight", notice);
    this.renderFlight();
  };

  private renderFlight(): void {
    this.pilotIdRef.instance.style.display = this.isEnteringPilotId ? "block" : "none";
    this.flightRef.instance.style.display = this.isEnteringPilotId ? "none" : "block";
    this.deletePilotIdRef.instance.style.display = this.settings.pilotId ? "" : "none";
    this.flightContentRef.instance.style.display = this.flight ? "block" : "none";
    if (!this.flight) return;
    const { flight } = this;
    for (const role of FLIGHT_ROLES) {
      const airport = flight[role];
      if (!airport) continue;
      this.flightIdents[role].set(airport.ident);
      const info = [airport.name, airport.runway && `RWY ${airport.runway}`, airport.time ? `${clock(airport.time)}Z` : ""];
      this.flightInfos[role].set(info.filter(Boolean).join(", "));
    }
    this.alternateRef.instance.style.display = flight.alternate ? "" : "none";
    this.updateFlightWarning();

    const { durationMinutes: minutes } = flight;
    const values: [TextKey, string][] = [
      ["label.flight", flight.callsign],
      ["label.aircraft", flight.aircraft],
      ["label.distance", flight.distanceNm === null ? "" : `${flight.distanceNm} NM`],
      ["label.flightTime", minutes === null ? "" : `${Math.floor(minutes / 60)}:${pad(minutes % 60)} h`],
      ["label.cruise", flight.cruiseFt === null ? "" : `${flight.cruiseFt} ft`],
      ["label.blockFuel", flight.fuel],
      ["label.created", flight.created ? dateText(flight.created) : ""],
    ];
    const labelled = (rows: [TextKey, string][]): [string, string][] =>
      rows.filter(([, value]) => value).map(([key, value]): [string, string] => [t(key), value]);
    fillTable(this.flightValuesRef.instance, labelled(values));
    fillTable(this.flightRouteRef.instance, labelled([["label.route", flight.route]]));
  }

  private updateFlightWarning(): void {
    const { flight } = this;
    if (!flight) return;
    const now = new Date();
    this.flightMinute = Math.floor(now.getTime() / 60000);
    const { time } = flight.origin;
    const outdated = time !== null && isOutdated(flight, now, this.sim.airborne());
    this.flightWarning.set(time && outdated ? t("warning.oldPlan", { departure: dateText(time) }) : "");
    this.flightWarningRef.instance.style.display = outdated ? "block" : "none";
  }

  /** Shows the weather of an airport of the flight plan. */
  private loadFlightAirport(role: FlightRole): void {
    const airport = this.flight && this.flight[role];
    if (!airport) return;
    this.showWeather();
    this.loadAirport(airport.ident);
  }

  /** More than the list shows, because the map can also show others. */
  private readonly findNearby = async (pos: Position): Promise<AirportFacility[]> => {
    const airports = await this.sim.nearestAirports(pos, 200);
    return airports.filter((airport) => this.matchingRunways(airport).length > 0);
  };

  /** The runways that match both filters. */
  private readonly matchingRunways = ({ runways }: AirportFacility): AirportRunway[] => {
    const { minRunwayFt, runwaySurface: surface } = this.settings;
    return runways.filter(
      (runway) => metersToFeet(runway.length) >= minRunwayFt && (surface === "all" || runwaySurface(runway) === surface),
    );
  };

  private readonly loadNearby = (): void => this.searchNearby(false);

  private searchNearby(keepView: boolean): void {
    this.run(t("status.searchingNearby"), async (isCurrent) => {
      const pos = this.sim.position();
      const minFt = this.settings.minRunwayFt;
      const found = await this.findNearby(pos);
      const airports = found.slice(0, MAX_NEARBY);
      if (isCurrent()) {
        this.renderNearby(airports, pos);
        if (this.map) this.map.setAirports(found, pos, keepView);
        this.show("nearby");
      }
      if (airports.length) return "";
      return this.settings.runwaySurface === "all" ? t("status.noNearby", { length: minFt }) : t("status.noMatch");
    });
  }

  /** Null if the airport has no METAR of its own. */
  private readonly loadCategory = async (ident: string): Promise<Badge | null> => {
    try {
      const raw = await this.sim.ownMetar(ident);
      const metar = raw ? parseMetar(raw) : null;
      return metar && metar.icao === ident ? flightCategory(metar) : null;
    } catch (e) {
      console.error("METAR: flight category", e);
      return null;
    }
  };

  /** The map gets the space that is left below the buttons. */
  private updateMap(): void {
    const page = this.nearbyRef.instance.parentElement as HTMLElement;
    const map = this.mapRef.instance;
    if (page.clientHeight > 0) {
      const top = map.getBoundingClientRect().top - page.getBoundingClientRect().top + page.scrollTop;
      const legend = this.mapLegendRef.instance.offsetHeight;
      const height = Math.max(page.clientHeight - top - legend - 8, page.clientWidth / 3);
      map.style.height = `${Math.floor(height)}px`;
    }
    if (this.map) this.map.update(this.sim.position(), this.sim.heading());
  }

  private readonly switchNearbyView = (): void => {
    this.settings.nearbyMap = !this.settings.nearbyMap;
    saveSettings(this.settings);
    this.updateSettingLabels();
    this.show("nearby");
  };

  private readonly openNearbyAirport = (ident: string): void => {
    this.showWeather();
    this.loadAirport(ident);
  };

  private renderNearby(airports: AirportFacility[], pos: Position): void {
    const list = this.nearbyListRef.instance;
    list.innerHTML = "";
    for (const airport of airports) {
      const ident = airportIdent(airport);
      const longest = this.matchingRunways(airport).reduce((max, r) => (r.length > max.length ? r : max));
      const direction = bearing(pos.lat, pos.lon, airport.lat, airport.lon);
      const distance = distanceNm(pos.lat, pos.lon, airport.lat, airport.lon);

      const row = element("div", "nearby-row");
      row.appendChild(element("div", "nearby-name", `${ident}  ${airportName(airport)}`));
      row.appendChild(
        element(
          "div",
          "nearby-info",
          `${distance.toFixed(1)} NM, ${Math.round(direction)}° ${compassPoint(direction)}, ` +
            `RWY ${longest.designation}: ${Math.round(metersToFeet(longest.length))} ft`,
        ),
      );
      row.addEventListener("click", () => this.openNearbyAirport(ident));
      list.appendChild(row);
    }
  }

  private setReport(raw: string, airport: AirportFacility | null, nearPosition: boolean): void {
    this.report = { raw, metar: parseMetar(raw), airport, nearPosition };
    this.show("report"); // first, because the diagram needs the width of the visible section
    this.renderReport();
  }

  private renderReport(): void {
    if (!this.report) return;
    const { raw, metar, airport, nearPosition } = this.report;
    const { hpa, showDensityAltitude } = this.settings;

    this.rawMetar.set(raw);
    const { observed, supplementary } = describeMetar(raw);
    const details = this.detailsRef.instance;
    details.innerHTML = "";
    for (const [heading, rows] of [
      [t("heading.current"), observed.length ? observed : [["", t("details.none")]]],
      [t("heading.supplementary"), supplementary],
      [t("heading.remarks"), describeRemarks(raw)],
    ] as [string, [string, string][]][]) {
      if (!rows.length) continue;
      details.appendChild(element("div", "details-heading", heading));
      fillTable(details.appendChild(element("div", "")), rows);
    }
    const title = airport ? `${airportIdent(airport)}  ${airportName(airport)}` : metar.icao;
    this.title.set(airport && nearPosition ? t("title.near", { airport: title }) : title);

    const badges = this.badgesRef.instance;
    badges.innerHTML = "";
    [flightCategory(metar), colourState(metar)].forEach((b) => badges.appendChild(badgeElement(b)));

    this.drawDiagram();

    const values: [string, string][] = [];
    const frequencies: [string, string][] = [];
    const temp = this.temperatureText;
    if (metar.time) values.push([t("label.observed"), t("value.observed", { time: metar.time, day: metar.day || "" })]);
    if (metar.wind) values.push([t("label.wind"), capitalize(windText(metar.wind))]);
    if (metar.visibility) values.push([t("label.visibility"), metar.visibility.text]);
    if (metar.conditions.length) values.push([t("label.conditions"), metar.conditions.join(" ")]);
    if (metar.clouds.length) values.push([t("label.clouds"), metar.clouds.map(cloudText).join(", ")]);
    if (metar.tempC !== null) {
      values.push([
        t("label.temperature"),
        metar.dewC === null ? temp(metar.tempC) : `${temp(metar.tempC)} / ${temp(metar.dewC)}`,
      ]);
      if (metar.dewC !== null) values.push([t("label.humidity"), `${relativeHumidity(metar.tempC, metar.dewC)} %`]);
    }
    if (metar.qnhHpa !== null && metar.qnhInhg !== null) {
      values.push([t("label.qnh"), hpa ? `${metar.qnhHpa} hPa` : `${metar.qnhInhg.toFixed(2)} inHg`]);
    }
    if (airport) {
      const elevation = metersToFeet(airport.altitude);
      const planned = this.plannedRunways(airport);
      if (planned.length) values.push([t("label.plannedRunway"), planned.join(", ")]);
      values.push([t("label.elevation"), `${Math.round(elevation)} ft`]);
      if (showDensityAltitude && metar.qnhHpa !== null && metar.tempC !== null) {
        const altitude = densityAltitude(elevation, metar.qnhHpa, metar.tempC);
        values.push([t("label.densityAltitude"), `${Math.round(altitude)} ft`]);
      }
      for (const [label, type] of FREQUENCY_GROUPS) {
        const found = airport.frequencies.filter((f) => f.type === type).map((f) => f.freqMHz.toFixed(3));
        if (found.length) frequencies.push([t(label), Array.from(new Set(found)).join(", ")]);
      }
    }

    fillTable(this.valuesRef.instance, values);
    fillTable(this.frequencyTableRef.instance, frequencies);
    this.frequenciesRef.instance.style.display = frequencies.length ? "block" : "none";
  }

  private readonly temperatureText = (c: number): string =>
    this.settings.celsius ? `${c}°C` : `${Math.round(celsiusToFahrenheit(c))}°F`;

  private renderTaf(): void {
    const now = new Date();
    this.tafMinute = Math.floor(now.getTime() / 60000);
    if (this.taf && isExpired(this.taf, now)) {
      this.taf = null;
      this.setNotice("taf", t("status.noTaf"));
    }
    this.tafContentRef.instance.style.display = this.taf ? "block" : "none";
    // Many TAFs have no temperatures, so there would be nothing to convert
    const hasTemperatures = this.taf !== null && this.taf.maxima.length + this.taf.minima.length > 0;
    this.reportRef.instance.classList.toggle("taf-without-temperatures", !hasTemperatures);
    if (!this.taf) return;
    const { raw, issued, to, maxima, minima, periods } = this.taf;

    const temperatures = (list: Taf["maxima"]): string =>
      list.map(({ tempC, time }) => `${this.temperatureText(tempC)}, ${observedText(time)}`).join("; ");
    const values: [string, string][] = [
      [t("label.issued"), observedText(issued)],
      [t("label.valid"), observedText(to)],
    ];
    if (maxima.length) values.push([t("label.tempMax"), temperatures(maxima)]);
    if (minima.length) values.push([t("label.tempMin"), temperatures(minima)]);
    fillTable(this.tafValuesRef.instance, values);

    const { report, flight } = this;
    const ident = report && report.airport && !report.nearPosition ? airportIdent(report.airport) : "";
    const arrival = flight && flight.destination.ident === ident ? flight.destination.time : null;

    const container = this.tafPeriodsRef.instance;
    container.innerHTML = "";
    let day = -1;
    for (const period of periods) {
      if (dayNumber(period.from) !== day) {
        day = dayNumber(period.from);
        const key = (["taf.today", "taf.tomorrow"] as const)[day - dayNumber(now)] || "taf.day";
        container.appendChild(element("div", "details-heading", t(key, { day: period.from.getUTCDate() })));
      }
      container.appendChild(this.periodElement(period, now, arrival));
    }
    // Each change begins a line, as in printed TAFs
    this.rawTaf.set(raw.trim().replace(/\s+(?=(FM\d{6}|BECMG|INTER|PROB\d\d|TEMPO)\b)/g, "\n").replace(/(PROB\d\d)\n/g, "$1 "));
  }

  private periodElement(period: TafPeriod, now: Date, arrival: Date | null): HTMLElement {
    const { from, to, changeUntil, conditions, category } = period;
    const { wind, visibility, weather, clouds, noClouds, shear } = conditions;
    const current = isCurrent(period, now);
    const row = element("div", `period${period.prevailing ? "" : " deviation"}${current ? " current" : ""}`);

    const header = row.appendChild(element("div", "period-header"));
    header.appendChild(element("div", "period-time", timeSpan(from, to)));
    if (current) header.appendChild(element("div", "period-now", t("taf.now")));
    if (arrival && isCurrent(period, arrival)) {
      header.appendChild(element("div", "period-arrival", t("taf.arrival", { time: `${clock(arrival)}Z` })));
    }
    const kind = [
      period.probability === null ? "" : t("taf.probability", { probability: period.probability }),
      period.temporary ? t("taf.temporary") : "",
      changeUntil && now < changeUntil ? t("taf.changing", { time: clock(changeUntil, from) }) : "",
    ].filter(Boolean);
    // Next to the arrival there is not enough space for a long text, so it gets a line of its own
    const kindText = capitalize(kind.join(", "));
    const hasArrival = header.querySelector(".period-arrival") !== null;
    header.appendChild(element("div", "period-kind", hasArrival ? "" : kindText));
    if (category) header.appendChild(badgeElement(category));
    if (hasArrival && kindText) row.appendChild(element("div", "period-kind own-line", kindText));

    const values: [string, string][] = [];
    if (wind) values.push([t("label.wind"), capitalize(windText(wind))]);
    if (visibility) values.push([t("label.visibility"), visibility.text]);
    fillTable(row.appendChild(element("div", "values")), values);

    // These can be long, so they get the full width
    const lines: [string, string][] = [];
    if (weather && weather.length) lines.push([t("label.conditions"), capitalize(weatherText(weather))]);
    if (shear) lines.push([t("label.windShear"), t("value.windShear", { wind: windText(shear.wind), height: shear.height })]);
    const layers = (clouds || []).map(cloudLine);
    if (!layers.length && noClouds) layers.push(capitalize(t(`fixed.${noClouds}` as TextKey)));
    layers.forEach((text, i) => lines.push([i ? "" : t("label.clouds"), text])); // only the first one has the label
    fillTable(row.appendChild(element("div", "period-lines")), lines);
    return row;
  }

  private updateSettingLabels(): void {
    this.tempLabel.set(this.settings.celsius ? "°C" : "°F");
    this.qnhLabel.set(this.settings.hpa ? "hPa" : "inHg");
    this.daLabel.set(this.settings.showDensityAltitude ? t("button.densityAltitudeOn") : t("button.densityAltitudeOff"));
    const length = this.settings.minRunwayFt;
    this.runwayLabel.set(length ? t("button.minRunway", { length }) : t("button.allRunways"));
    const [, surfaceText] = SURFACE_FILTERS.filter(([surface]) => surface === this.settings.runwaySurface)[0];
    this.surfaceLabel.set(t(surfaceText));
    this.nearbyViewLabel.set(this.settings.nearbyMap ? t("button.showList") : t("button.showMap"));
  }

  private changeSettings(change: () => void): void {
    change();
    saveSettings(this.settings);
    this.updateSettingLabels();
    this.renderReport();
    this.renderTaf();
  }

  private readonly nextRunwayFilter = (): void => {
    const next = (RUNWAY_FILTERS_FT.indexOf(this.settings.minRunwayFt) + 1) % RUNWAY_FILTERS_FT.length;
    this.changeSettings(() => (this.settings.minRunwayFt = RUNWAY_FILTERS_FT[next]));
    this.searchNearby(true);
  };

  private readonly nextSurfaceFilter = (): void => {
    const index = SURFACE_FILTERS.map(([surface]) => surface).indexOf(this.settings.runwaySurface);
    const [next] = SURFACE_FILTERS[(index + 1) % SURFACE_FILTERS.length];
    this.changeSettings(() => (this.settings.runwaySurface = next));
    this.searchNearby(true);
  };

  /** Without a translation for the simulator's language there is nothing to choose. */
  private renderLanguageChoice(): VNode | null {
    const name = translationName(this.simLanguage);
    if (name === null) return null;
    const { english } = this.settings;
    return (
      <div class="languages">
        <div class={english ? "radio" : "radio selected"} ref={this.simLanguageRef}>
          <div class="radio-mark" />
          <div>{`MSFS (${name})`}</div>
        </div>
        <div class={english ? "radio selected" : "radio"} ref={this.englishRef}>
          <div class="radio-mark" />
          <div>English</div>
        </div>
      </div>
    );
  }

  public render(): VNode {
    return (
      <div class="ape42-metar-page">
        <div class="top">
          <div class="toolbar">
            <div class="search-box">
              <TextBox
                model={this.query}
                placeholder="ICAO"
                showDeleteIcon
                focusOnClear
                onValueValidated={this.search}
                onKeyPress={this.searchOnEnter}
              />
            </div>
            <TTButton format={asWritten} key={t("button.search")} type="primary" callback={this.search} />
            <TTButton format={asWritten} key={t("button.position")} type="secondary" callback={this.searchPosition} />
            <TTButton format={asWritten} key={t("button.nearby")} type="secondary" callback={this.loadNearby} />
            <TTButton format={asWritten} key={t("button.refresh")} type="secondary" callback={this.refreshTab} />
          </div>
          <div class="status">{this.status}</div>
        </div>
        <div class="tabs">
          <TabSelector tabName="METAR" active={this.metarTabActive} hidden={this.tabHidden} callback={(): void => this.selectTab("metar")} />
          <TabSelector tabName="TAF" active={this.tafTabActive} hidden={this.tabHidden} callback={(): void => this.selectTab("taf")} />
          <TabSelector tabName="SimBrief" active={this.flightTabActive} hidden={this.tabHidden} callback={(): void => this.selectTab("flight")} />
        </div>

        <div class="section report" ref={this.reportRef}>
          <div class="report-header">
            <div class="report-title">{this.title}</div>
            <div class="badges" ref={this.badgesRef} />
          </div>
          <div class="metar-tab" ref={this.metarTabRef}>
            <div class="metar" ref={this.metarRef}>
              <div class="metar-header" ref={this.metarHeaderRef}>
                <div class="metar-text">
                  <div class="raw">{this.rawMetar}</div>
                  <div class="preset-warning">{this.presetWarning}</div>
                </div>
                <div class="arrow" />
              </div>
              <div class="details" ref={this.detailsRef} />
            </div>
            <div class="diagram" ref={this.diagramRef}>
              <canvas ref={this.canvasRef} />
            </div>
            <div class="values" ref={this.valuesRef} />
            <div class="frequencies" style="display: none" ref={this.frequenciesRef}>
              <div class="frequencies-header" ref={this.frequenciesHeaderRef}>
                <div class="frequencies-title">{t("heading.frequencies")}</div>
                <div class="arrow" />
              </div>
              <div class="frequency-table" ref={this.frequencyTableRef} />
            </div>
          </div>
          <div ref={this.tafTabRef}>
            <div class="taf-warning" style="display: none" ref={this.tafWarningRef}>{this.tafPresetWarning}</div>
            <div style="display: none" ref={this.tafContentRef}>
              <div class="values" ref={this.tafValuesRef} />
              <div ref={this.tafPeriodsRef} />
              <div class="raw taf-raw">{this.rawTaf}</div>
            </div>
          </div>
          <div ref={this.flightTabRef}>
            <div ref={this.pilotIdRef}>
              <div>{t("flight.enterPilotId")}</div>
              <div class="pilot-id-row">
                <div class="pilot-id-box">
                  <TextBox
                    model={this.pilotIdInput}
                    placeholder="Pilot ID"
                    showDeleteIcon
                    focusOnClear
                    onValueValidated={this.savePilotId}
                    onKeyPress={this.savePilotIdOnEnter}
                  />
                </div>
                <TTButton format={asWritten} key={t("button.save")} type="primary" callback={this.savePilotId} />
                <div class="delete-pilot-id" ref={this.deletePilotIdRef}>
                  <TTButton format={asWritten} key={t("button.deletePilotId")} type="secondary" callback={this.deletePilotId} />
                </div>
              </div>
            </div>
            <div ref={this.flightRef}>
              <div style="display: none" ref={this.flightContentRef}>
                <div class="flight-warning" style="display: none" ref={this.flightWarningRef}>{this.flightWarning}</div>
                <div class="flight-warning" style="display: none" ref={this.flightPresetRef}>{this.presetWarning}</div>
                {FLIGHT_ROLES.map((role) => (
                  <div class="flight-airport" ref={role === "alternate" ? this.alternateRef : undefined}>
                    <div class="flight-role">{t(`label.${role}` as TextKey)}</div>
                    <TTButton
                      format={asWritten}
                      key={this.flightIdents[role]}
                      type="primary"
                      callback={(): void => this.loadFlightAirport(role)}
                    />
                    <div class="flight-airport-info">{this.flightInfos[role]}</div>
                    <div class="flight-category" ref={this.flightCategoryRefs[role]} />
                  </div>
                ))}
                <div class="values flight-values" ref={this.flightValuesRef} />
                <div class="flight-route flight-values" ref={this.flightRouteRef} />
                {/* Required by https://navigraph.com/legal/brand-guidelines, close to the content */}
                <div class="flight-attribution">{`Copyright © ${new Date().getFullYear()} SimBrief / Navigraph`}</div>
              </div>
              <div class="flight-actions">
                <TTButton format={asWritten} key={t("button.loadPlan")} type="secondary" callback={this.loadFlight} />
                <TTButton format={asWritten} key={t("button.changePilotId")} type="secondary" callback={this.changePilotId} />
              </div>
            </div>
          </div>
          <div class="settings">
            <div class="version">{`v${version}`}</div>
            {this.renderLanguageChoice()}
            <TTButton
              class="temperature-unit"
              format={asWritten}
              key={this.tempLabel}
              type="secondary"
              callback={(): void => this.changeSettings(() => (this.settings.celsius = !this.settings.celsius))}
            />
            <TTButton
              class="only-metar"
              format={asWritten}
              key={this.qnhLabel}
              type="secondary"
              callback={(): void => this.changeSettings(() => (this.settings.hpa = !this.settings.hpa))}
            />
            <TTButton
              class="only-metar"
              format={asWritten}
              key={this.daLabel}
              type="secondary"
              callback={(): void =>
                this.changeSettings(() => (this.settings.showDensityAltitude = !this.settings.showDensityAltitude))
              }
            />
          </div>
        </div>

        <div class="section" ref={this.nearbyRef}>
          <div class="settings">
            <TTButton format={asWritten} key={this.surfaceLabel} type="secondary" callback={this.nextSurfaceFilter} />
            <TTButton format={asWritten} key={this.runwayLabel} type="secondary" callback={this.nextRunwayFilter} />
            <TTButton format={asWritten} key={this.nearbyViewLabel} type="secondary" callback={this.switchNearbyView} />
          </div>
          <div class="nearby-list" ref={this.nearbyListRef} />
          <div style="display: none" ref={this.nearbyMapRef}>
            <div class="flight-warning" style="display: none" ref={this.nearbyPresetRef}>{this.presetWarning}</div>
            <div class="map" ref={this.mapRef} />
            <div class="map-legend" ref={this.mapLegendRef} />
          </div>
        </div>
      </div>
    );
  }
}
