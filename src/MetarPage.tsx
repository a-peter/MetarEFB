import { TextBox, TTButton } from "@efb/efb-api";
import {
  AirportFacility,
  ComponentProps,
  DisplayComponent,
  EventBus,
  FacilityFrequencyType,
  FSComponent,
  Subject,
  VNode,
} from "@microsoft/msfs-sdk";
import { capitalize, cloudText, describeMetar, windText } from "./describe";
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
import { describeRemarks } from "./remarks";
import { loadSettings, saveSettings } from "./settings";
import { airportIdent, airportName, Position, Sim } from "./sim";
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

/** Language of the simulator, which the EFB keeps in its page. navigator.language is always English. */
const simLanguage = (): string => document.documentElement.lang;

const RUNWAY_FILTERS_FT = [0, 1000, 2000, 3000, 5000];
const MAX_NEARBY = 10;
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

  private readonly tempLabel = Subject.create("");
  private readonly qnhLabel = Subject.create("");
  private readonly daLabel = Subject.create("");
  private readonly runwayLabel = Subject.create("");

  private readonly simLanguageRef = FSComponent.createRef<HTMLDivElement>();
  private readonly englishRef = FSComponent.createRef<HTMLDivElement>();
  private readonly reportRef = FSComponent.createRef<HTMLDivElement>();
  private readonly nearbyRef = FSComponent.createRef<HTMLDivElement>();
  private readonly nearbyListRef = FSComponent.createRef<HTMLDivElement>();
  private readonly badgesRef = FSComponent.createRef<HTMLDivElement>();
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
  private weatherPreset?: WeatherPresetWatcher;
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
    this.weatherPreset = new WeatherPresetWatcher(this.showPresetWarning);
    this.show("report");
    this.drawDiagram();
    // The tablet can be rotated or resized while this app is hidden, when it has no width. A resize event
    // comes too early then, and the EFB has no ResizeObserver.
    this.checkTimer = window.setInterval(this.checkSurroundings, 250);
    this.refresh();
  }

  public destroy(): void {
    this.requestId++;
    window.clearInterval(this.checkTimer);
    if (this.weatherPreset) this.weatherPreset.destroy();
    if (this.rootNode) FSComponent.shallowDestroy(this.rootNode);
    super.destroy();
  }

  private drawDiagram(): void {
    this.diagramWidth = this.diagramRef.instance.clientWidth;
    if (this.diagramWidth === 0) return; // hidden, checkSurroundings() draws it later
    const { metar = null, airport = null } = this.report || {};
    drawDiagram(this.canvasRef.instance, this.diagramWidth, metar, airport);
  }

  private readonly checkSurroundings = (): void => {
    if (simLanguage() !== this.simLanguage) {
      this.rebuild();
      return;
    }
    const width = this.diagramRef.instance.clientWidth;
    if (width > 0 && (width < this.diagramWidth || width > this.diagramWidth + DIAGRAM_TOLERANCE_PX)) {
      this.drawDiagram();
    }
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
  }

  /** Runs a request, showing its progress and errors in the status line. */
  private async run(message: string, action: (isCurrent: () => boolean) => Promise<string>): Promise<void> {
    const id = ++this.requestId;
    const isCurrent = (): boolean => id === this.requestId;
    this.status.set(message);
    try {
      const result = await action(isCurrent);
      if (isCurrent()) this.status.set(result);
    } catch (e) {
      console.error("METAR:", e);
      if (isCurrent()) this.status.set(t("status.error", { message: String(e) }));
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

  private remember(last: NonNullable<Window["__ape42MetarHot"]>["last"]): void {
    if (window.__ape42MetarHot) window.__ape42MetarHot.last = last;
  }

  private readonly search = (): void => {
    const ident = this.query.get().trim().toUpperCase();
    if (ident.length < 3) {
      this.status.set(t("status.enterIcao"));
      return;
    }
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
      }
      const station = parseMetar(raw).icao;
      return station === ident ? "" : t("status.otherStation", { ident, station });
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
      }
      return t("status.positionStation", { station: parseMetar(raw).icao });
    });
  };

  private readonly loadNearby = (): void => {
    this.run(t("status.searchingNearby"), async (isCurrent) => {
      const pos = this.sim.position();
      const minFt = this.settings.minRunwayFt;
      // Search more than are shown, because the runway filter drops some.
      const airports = (await this.sim.nearestAirports(pos, 200))
        .filter((a) => a.runways.some((r) => metersToFeet(r.length) >= minFt))
        .slice(0, MAX_NEARBY);
      if (isCurrent()) {
        this.renderNearby(airports, pos);
        this.show("nearby");
      }
      return airports.length ? "" : t("status.noNearby", { length: minFt });
    });
  };

  private renderNearby(airports: AirportFacility[], pos: Position): void {
    const list = this.nearbyListRef.instance;
    list.innerHTML = "";
    for (const airport of airports) {
      const ident = airportIdent(airport);
      const longest = airport.runways.reduce((max, r) => (r.length > max.length ? r : max));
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
      row.addEventListener("click", () => this.loadAirport(ident));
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
    const { celsius, hpa, showDensityAltitude } = this.settings;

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
    [flightCategory(metar), colourState(metar)].forEach((b: Badge) => {
      const el = element("div", "badge", b.label);
      el.style.backgroundColor = b.background;
      el.style.color = b.color;
      badges.appendChild(el);
    });

    this.drawDiagram();

    const values: [string, string][] = [];
    const frequencies: [string, string][] = [];
    const temp = (c: number): string => (celsius ? `${c}°C` : `${Math.round(celsiusToFahrenheit(c))}°F`);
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

  private updateSettingLabels(): void {
    this.tempLabel.set(this.settings.celsius ? "°C" : "°F");
    this.qnhLabel.set(this.settings.hpa ? "hPa" : "inHg");
    this.daLabel.set(this.settings.showDensityAltitude ? t("button.densityAltitudeOn") : t("button.densityAltitudeOff"));
    const length = this.settings.minRunwayFt;
    this.runwayLabel.set(length ? t("button.minRunway", { length }) : t("button.allRunways"));
  }

  private changeSettings(change: () => void): void {
    change();
    saveSettings(this.settings);
    this.updateSettingLabels();
    this.renderReport();
  }

  private readonly nextRunwayFilter = (): void => {
    const next = (RUNWAY_FILTERS_FT.indexOf(this.settings.minRunwayFt) + 1) % RUNWAY_FILTERS_FT.length;
    this.changeSettings(() => (this.settings.minRunwayFt = RUNWAY_FILTERS_FT[next]));
    this.loadNearby();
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
            <TTButton format={asWritten} key={t("button.position")} type="secondary" callback={this.loadPosition} />
            <TTButton format={asWritten} key={t("button.nearby")} type="secondary" callback={this.loadNearby} />
            <TTButton format={asWritten} key={t("button.refresh")} type="secondary" callback={(): void => this.refresh()} />
          </div>
          <div class="status">{this.status}</div>
        </div>

        <div class="section report" ref={this.reportRef}>
          <div class="report-header">
            <div class="report-title">{this.title}</div>
            <div class="badges" ref={this.badgesRef} />
          </div>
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
          <div class="settings">
            <div class="version">{`v${version}`}</div>
            {this.renderLanguageChoice()}
            <TTButton
              format={asWritten}
              key={this.tempLabel}
              type="secondary"
              callback={(): void => this.changeSettings(() => (this.settings.celsius = !this.settings.celsius))}
            />
            <TTButton
              format={asWritten}
              key={this.qnhLabel}
              type="secondary"
              callback={(): void => this.changeSettings(() => (this.settings.hpa = !this.settings.hpa))}
            />
            <TTButton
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
            <TTButton format={asWritten} key={this.runwayLabel} type="secondary" callback={this.nextRunwayFilter} />
          </div>
          <div class="nearby-list" ref={this.nearbyListRef} />
        </div>
      </div>
    );
  }
}
