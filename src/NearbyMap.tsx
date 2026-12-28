// Map of the nearby airports. The simulator draws the terrain, everything on it are elements of this page.
import {
  AirportFacility,
  AirportRunway,
  ArraySubject,
  BingComponent,
  FSComponent,
  RunwaySurfaceCategory,
  RunwayUtils,
  Subject,
  Vec2Math,
  Vec2Subject,
} from "@microsoft/msfs-sdk";
import { distanceNm } from "./geo";
import { t } from "./i18n";
import { fitView, labelHeight, LatLon, layoutMap, MapView, markerSize, panView, project, zoomView } from "./mapLayout";
import { Badge } from "./metar";
import { Settings } from "./settings";
import { airportIdent } from "./sim";

interface MapCallbacks {
  onSelect: (ident: string) => void;
  /** The flight category of an airport, or null if it has no METAR of its own. */
  loadCategory: (ident: string) => Promise<Badge | null>;
  /** The airports around a place, nearest first. */
  loadAirports: (place: LatLon) => Promise<AirportFacility[]>;
  /** The runways of an airport that match the filter. The airports are chosen so that there is at least one. */
  runwaysOf: (airport: AirportFacility) => AirportRunway[];
  onStyleChange: (style: MapStyle) => void;
}

export type MapStyle = Settings["mapStyle"];
const STYLES: MapStyle[] = ["terrain", "satellite", "plain"];

const AIRCRAFT_ICON =
  '<svg viewBox="0 0 24 24"><path d="M12 1c1 0 1.6 1.6 1.6 3.4V9l8.4 5v2.2l-8.4-2.6v5l2.6 2V22L12 20.8 7.8 22v-1.4l2.6-2v-5L2 16.2V14l8.4-5V4.4C10.4 2.6 11 1 12 1z" fill="#ffe14d" stroke="#000" stroke-width="1.2"/></svg>';
const CENTER_ICON =
  '<svg viewBox="0 0 24 24"><path d="M12 2v5M12 17v5M2 12h5M17 12h5" stroke="#fff" stroke-width="2"/><circle cx="12" cy="12" r="6" fill="none" stroke="#fff" stroke-width="2"/><circle cx="12" cy="12" r="2" fill="#fff"/></svg>';
const LAYERS_ICON =
  '<svg viewBox="0 0 24 24"><path d="M12 3l9 5-9 5-9-5z" fill="#fff"/><path d="M3 12l9 5 9-5M3 16l9 5 9-5" fill="none" stroke="#fff" stroke-width="2"/></svg>';

const METERS_PER_NM = 1852;
/** The map follows the aircraft when it has moved by this part of the visible radius. */
const MOVE_TOLERANCE = 0.02;
/** So many airports are shown without zooming, as in the list. */
const FITTED_AIRPORTS = 10;
/** After zooming out, airports closer to a larger one than this are only shown when zooming in. */
const MIN_SPACING_EM = 2.2;
const CLOSE_NM = 10;
const MAX_VISIBLE = 40;
/** Airports are searched again when the map has been moved by this part of the area they come from. */
const SEARCH_TOLERANCE = 0.2;
const ZOOM_FACTOR = 1.25;
/** Less movement than this is a click. */
const DRAG_TOLERANCE_PX = 5;
const MAX_ELEVATION_FT = 15000;
/** Water is clearly darker than land, so the two can also be told apart without seeing colours. */
const EARTH_COLORS = BingComponent.createEarthColorsArray(
  "#14304d",
  [
    { elev: 0, color: "#56684a" },
    { elev: 2000, color: "#7a7a50" },
    { elev: 6000, color: "#927a58" },
    { elev: 12000, color: "#b5aa9c" },
  ],
  0,
  MAX_ELEVATION_FT,
);

/** Without elevations, as a calm background for the labels. */
const PLAIN_COLORS = BingComponent.createEarthColorsArray(
  "#14304d",
  [
    { elev: 0, color: "#6b7280" },
    { elev: MAX_ELEVATION_FT, color: "#6b7280" },
  ],
  0,
  MAX_ELEVATION_FT,
);

export type Surface = "hard" | "soft" | "water";
const SURFACES: Surface[] = ["hard", "soft", "water"];

export function runwaySurface(runway: AirportRunway): Surface {
  const category = RunwayUtils.getSurfaceCategory(runway);
  if (category === RunwaySurfaceCategory.Hard) return "hard";
  return category === RunwaySurfaceCategory.Water ? "water" : "soft";
}

function box(className: string, left: number, top: number, width: number, height: number, text = ""): HTMLElement {
  const el = document.createElement("div");
  el.className = className;
  el.textContent = text;
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
  el.style.width = `${width}px`;
  el.style.height = `${height}px`;
  return el;
}

/** A button on the map with its explanation, which appears beside it under the mouse. */
function mapButton(icon: string, onClick: () => void): { button: HTMLElement; hint: HTMLElement } {
  const button = document.createElement("div");
  button.className = "map-button";
  button.innerHTML = icon;
  const hint = document.createElement("div");
  hint.className = "map-hint";
  button.appendChild(hint);
  button.addEventListener("click", onClick);
  return { button, hint };
}

export class NearbyMap {
  /** Nearest first. */
  private airports: AirportFacility[] = [];
  /** Airports around another place, to which the user has moved the map. */
  private distant: { center: LatLon; airports: AirportFacility[] } | null = null;
  private searchCenter: LatLon = { lat: 0, lon: 0 };
  private isSearching = false;
  /** Incremented with each new list of airports, so that late answers for an older one are dropped. */
  private generation = 0;
  /** By ident. Null if there is none, or while it is loading. */
  private categories: Record<string, Badge | null> = {};
  private terrain: BingComponent | null = null;
  private readonly overlay = document.createElement("div");
  private readonly aircraft = document.createElement("div");
  private readonly styleButton = mapButton(LAYERS_ICON, () => this.nextStyle());
  private readonly centerButton = mapButton(CENTER_ICON, () => this.follow());
  private position: LatLon = { lat: 0, lon: 0 };
  private view: MapView | null = null;
  /** After zooming or dragging, the map no longer follows the aircraft. */
  private isManual = false;
  private drag: { x: number; y: number; view: MapView } | null = null;
  /** Also stays set during the click that ends dragging. */
  private isDragging = false;
  private width = 0;
  private height = 0;

  constructor(
    private readonly container: HTMLElement,
    private readonly legend: HTMLElement,
    private style: MapStyle,
    private readonly callbacks: MapCallbacks,
  ) {
    this.overlay.className = "map-overlay";
    this.aircraft.className = "map-aircraft";
    this.aircraft.innerHTML = AIRCRAFT_ICON;
    const buttons = document.createElement("div");
    buttons.className = "map-buttons";
    buttons.appendChild(this.styleButton.button);
    buttons.appendChild(this.centerButton.button);
    [this.overlay, this.aircraft, buttons].forEach((el) => container.appendChild(el));
    container.addEventListener("wheel", this.handleWheel);
    container.addEventListener("mousedown", this.startDrag);
  }

  /** The airports around the given position, nearest first. With another filter, the visible area stays the same. */
  public setAirports(airports: AirportFacility[], position: LatLon, keepView: boolean): void {
    this.generation++;
    this.airports = airports;
    this.searchCenter = position;
    this.distant = null;
    this.showLegend(airports);
    this.stopDrag();
    if (keepView && this.isManual) {
      if (this.terrain) this.draw();
      return;
    }
    this.categories = {};
    this.isManual = false;
    this.view = null; // the next update draws it
  }

  /** The best kind of runway of an airport. */
  private surfaceOf(airport: AirportFacility): Surface {
    const surfaces = this.callbacks.runwaysOf(airport).map(runwaySurface);
    return SURFACES.filter((surface) => surfaces.indexOf(surface) >= 0)[0] || "soft";
  }

  private longestRunway(airport: AirportFacility): number {
    return Math.max(...this.callbacks.runwaysOf(airport).map(({ length }) => length));
  }

  private showLegend(airports: AirportFacility[]): void {
    this.legend.innerHTML = "";
    const surfaces = airports.map((airport) => this.surfaceOf(airport));
    SURFACES.filter((surface) => surfaces.indexOf(surface) >= 0).forEach((surface) => {
      const entry = document.createElement("div");
      entry.className = "map-legend-entry";
      const symbol = document.createElement("div");
      symbol.className = `map-marker ${surface}`;
      entry.appendChild(symbol);
      entry.appendChild(document.createTextNode(t(`map.${surface}` as const)));
      this.legend.appendChild(entry);
    });
  }

  /** To be called regularly while the map is shown. */
  public update(position: LatLon, heading: number): void {
    const { clientWidth: width, clientHeight: height } = this.container;
    if (width === 0 || height === 0) {
      this.hide(); // the tablet shows another app
      return;
    }
    this.position = position;
    this.aircraft.style.transform = `rotate(${Math.round(heading)}deg)`;
    if (width !== this.width || height !== this.height) this.hide(); // the size of the terrain is fixed
    this.width = width;
    this.height = height;
    if (!this.view || !this.terrain || this.hasLeftCenter()) this.draw();
    else this.placeAircraft();
  }

  /** The simulator only draws the terrain while the map is shown. */
  public hide(): void {
    this.stopDrag();
    if (this.terrain) this.terrain.destroy();
    this.terrain = null;
  }

  private get side(): number {
    return Math.max(this.width, this.height);
  }

  private get fontSize(): number {
    return parseFloat(getComputedStyle(this.container).fontSize || "") || 16;
  }

  private hasLeftCenter(): boolean {
    if (this.isManual || !this.view) return false;
    const { x, y } = project(this.view.center, this.position);
    return Math.sqrt(x * x + y * y) > this.view.radiusNm * MOVE_TOLERANCE;
  }

  private nextStyle(): void {
    this.style = STYLES[(STYLES.indexOf(this.style) + 1) % STYLES.length];
    this.callbacks.onStyleChange(this.style);
    this.hide(); // the new terrain replaces the old one
    this.draw();
  }

  private follow(): void {
    this.isManual = false;
    this.view = null;
    this.distant = null;
    this.showLegend(this.airports);
    this.draw();
  }

  /** Position of the mouse in pixels from the middle of the map. */
  private fromCenter(event: MouseEvent): { x: number; y: number } {
    const { left, top } = this.container.getBoundingClientRect();
    return { x: event.clientX - left - this.width / 2, y: event.clientY - top - this.height / 2 };
  }

  private readonly handleWheel = (event: WheelEvent): void => {
    event.preventDefault(); // the page must not scroll
    if (!this.view || this.drag || !event.deltaY) return;
    const { x, y } = this.fromCenter(event);
    this.view = zoomView(this.view, event.deltaY > 0 ? ZOOM_FACTOR : 1 / ZOOM_FACTOR, x, y, this.side);
    this.isManual = true;
    this.draw();
  };

  private readonly startDrag = (event: MouseEvent): void => {
    this.isDragging = false;
    if (event.button !== 0 || !this.view) return;
    this.drag = { x: event.clientX, y: event.clientY, view: this.view };
    document.addEventListener("mousemove", this.continueDrag);
    document.addEventListener("mouseup", this.endDrag);
  };

  private readonly continueDrag = (event: MouseEvent): void => {
    if (!this.drag) return;
    if (event.buttons === 0) {
      this.endDrag(); // the button was released outside the tablet
      return;
    }
    const dx = event.clientX - this.drag.x;
    const dy = event.clientY - this.drag.y;
    if (!this.isDragging && Math.abs(dx) + Math.abs(dy) < DRAG_TOLERANCE_PX) return;
    this.isDragging = true;
    this.isManual = true;
    this.view = panView(this.drag.view, dx, dy, this.side);
    // Until the button is released, the airports only move along, so the labels stay calm
    this.overlay.style.transform = `translate(${dx}px, ${dy}px)`;
    this.showTerrain();
    this.placeAircraft();
  };

  private readonly endDrag = (): void => {
    this.stopDrag();
    if (this.isDragging) this.draw();
  };

  private stopDrag(): void {
    this.drag = null;
    document.removeEventListener("mousemove", this.continueDrag);
    document.removeEventListener("mouseup", this.endDrag);
  }

  private showTerrain(): void {
    if (!this.view) return;
    if (!this.terrain) this.terrain = this.createTerrain();
    const { center, radiusNm } = this.view;
    this.terrain.setPositionRadius(new LatLong(center.lat, center.lon), radiusNm * METERS_PER_NM);
  }

  private placeAircraft(): void {
    if (!this.view) return;
    const { x, y } = project(this.view.center, this.position);
    const pixelsPerNm = this.side / 2 / this.view.radiusNm;
    this.aircraft.style.left = `${this.width / 2 + x * pixelsPerNm}px`;
    this.aircraft.style.top = `${this.height / 2 + y * pixelsPerNm}px`;
  }

  /** Those of the list. After zooming or dragging, those in the visible area, where large airports come first. */
  private visibleAirports({ center, radiusNm }: MapView): AirportFacility[] {
    if (!this.isManual) return this.airports.slice(0, FITTED_AIRPORTS);
    const nmPerPixel = radiusNm / (this.side / 2);
    // Closely zoomed in, even neighbouring fields are shown
    const spacing = radiusNm < CLOSE_NM ? 0 : MIN_SPACING_EM * this.fontSize * nmPerPixel;
    const chosen: { x: number; y: number }[] = [];
    return (this.distant ? this.distant.airports : this.airports)
      .map((airport) => ({ airport, ...project(center, airport) }))
      .filter(({ x, y }) => Math.abs(x) < (this.width / 2) * nmPerPixel && Math.abs(y) < (this.height / 2) * nmPerPixel)
      .map((entry) => ({ ...entry, length: this.longestRunway(entry.airport) }))
      .sort((a, b) => b.length - a.length)
      .filter(({ x, y }) => {
        const isFree = chosen.every((other) => Math.abs(other.x - x) > spacing || Math.abs(other.y - y) > spacing);
        if (isFree) chosen.push({ x, y });
        return isFree;
      })
      .slice(0, MAX_VISIBLE)
      .map(({ airport }) => airport);
  }

  /** Searches airports where the user has moved the map to, one search after the other. */
  private async searchAround(): Promise<void> {
    if (!this.isManual || !this.view || this.isSearching) return;
    const { center } = this.view;
    const known = this.distant || { center: this.searchCenter, airports: this.airports };
    const farthest = known.airports[known.airports.length - 1];
    const radius = farthest ? distanceNm(known.center.lat, known.center.lon, farthest.lat, farthest.lon) : 0;
    const moved = distanceNm(known.center.lat, known.center.lon, center.lat, center.lon);
    if (moved <= Math.max(radius * SEARCH_TOLERANCE, 1)) return;
    const { generation } = this;
    this.isSearching = true;
    let airports: AirportFacility[] = [];
    try {
      airports = await this.callbacks.loadAirports(center);
    } catch (e) {
      console.error("METAR: airports on the map", e);
    }
    this.isSearching = false;
    if (!this.isManual) return;
    if (generation !== this.generation) {
      this.searchAround(); // with the new filter
      return;
    }
    this.distant = { center, airports };
    if (airports.length) this.showLegend(airports);
    if (this.terrain) this.draw(); // also searches again if the map was moved meanwhile
  }

  private draw(): void {
    if (this.drag && this.isDragging) return; // follows when the button is released
    const { width, height, overlay, fontSize, position } = this;
    if (!this.view || !this.isManual) {
      this.view = fitView(position, this.airports.slice(0, FITTED_AIRPORTS), width, height, fontSize);
    }
    const shown = this.visibleAirports(this.view);
    const airports = shown.map((airport) => {
      const ident = airportIdent(airport);
      const category = this.categories[ident];
      return { ident, lat: airport.lat, lon: airport.lon, category: category ? category.label : undefined };
    });
    const { markers, scaleBar } = layoutMap(this.view, position, airports, width, height, fontSize);
    this.showTerrain();
    this.placeAircraft();
    this.centerButton.button.style.display = this.isManual ? "" : "none";
    this.centerButton.hint.textContent = t("map.recenter");
    this.styleButton.hint.textContent = t(`map.${this.style}` as const);

    overlay.innerHTML = "";
    overlay.style.transform = "";
    const size = markerSize(fontSize);
    markers.forEach(({ x, y, label }, i) => {
      const { ident } = airports[i];
      const group = document.createElement("div");
      group.className = "map-airport";
      group.appendChild(box(`map-marker ${this.surfaceOf(shown[i])}`, x - size / 2, y - size / 2, size, size));
      if (label) {
        const labelElement = box("map-label", label.left, label.top, label.width, labelHeight(fontSize));
        const name = document.createElement("div");
        name.className = "map-ident";
        name.textContent = ident;
        labelElement.appendChild(name);
        const category = this.categories[ident];
        if (category) {
          const badge = document.createElement("div");
          badge.className = "map-category";
          badge.textContent = category.label;
          badge.style.backgroundColor = category.background;
          badge.style.color = category.color;
          labelElement.appendChild(badge);
        }
        group.appendChild(labelElement);
      }
      group.addEventListener("click", () => {
        if (!this.isDragging) this.callbacks.onSelect(ident);
      });
      overlay.appendChild(group);
    });
    const bar = document.createElement("div");
    bar.className = "map-scale";
    bar.style.width = `${scaleBar.width}px`;
    bar.textContent = `${scaleBar.nm.toFixed(1)} NM`;
    overlay.appendChild(bar);
    this.loadCategories(airports.map(({ ident }) => ident));
    this.searchAround();
  }

  /** Asks for each airport once and then draws the map again. */
  private async loadCategories(idents: string[]): Promise<void> {
    const { categories } = this;
    const missing = idents.filter((ident) => !(ident in categories));
    if (!missing.length) return;
    missing.forEach((ident) => (categories[ident] = null));
    const badges = await Promise.all(missing.map((ident) => this.callbacks.loadCategory(ident)));
    missing.forEach((ident, i) => (categories[ident] = badges[i]));
    // Not after another search or while the map is hidden
    if (badges.some((badge) => badge !== null) && categories === this.categories && this.terrain) this.draw();
  }

  /** The terrain is always a square, of which the container shows the middle. */
  private createTerrain(): BingComponent {
    const side = Math.max(this.width, this.height);
    const square = box("map-terrain", (this.width - side) / 2, (this.height - side) / 2, side, side);
    this.container.insertBefore(square, this.container.firstChild);
    const ref = FSComponent.createRef<BingComponent>();
    FSComponent.render(
      <BingComponent
        ref={ref}
        id="ape42-metar-nearby"
        mode={EBingMode.PLANE}
        resolution={Vec2Subject.create(Vec2Math.create(side, side))}
        earthColors={ArraySubject.create(this.style === "plain" ? PLAIN_COLORS : EARTH_COLORS)}
        earthColorsElevationRange={Vec2Subject.create(Vec2Math.create(0, MAX_ELEVATION_FT))}
        reference={Subject.create(this.style === "satellite" ? EBingReference.AERIAL : EBingReference.SEA)}
      />,
      square,
    );
    return ref.instance;
  }
}
