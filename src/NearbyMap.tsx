// Map of the nearby airports. The simulator draws the terrain, everything on it are elements of this page.
import {
  AirportFacility,
  ArraySubject,
  BingComponent,
  FSComponent,
  RunwaySurfaceCategory,
  RunwayUtils,
  Subject,
  Vec2Math,
  Vec2Subject,
} from "@microsoft/msfs-sdk";
import { t } from "./i18n";
import { labelHeight, LatLon, layoutMap, markerSize, project } from "./mapLayout";
import { Badge } from "./metar";
import { airportIdent } from "./sim";

const METERS_PER_NM = 1852;
/** The map follows the aircraft when it has moved by this part of the visible radius. */
const MOVE_TOLERANCE = 0.02;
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

type Surface = "hard" | "soft" | "water";
const SURFACES: Surface[] = ["hard", "soft", "water"];

/** The best kind of runway of an airport. */
function surfaceOf(airport: AirportFacility): Surface {
  const categories = airport.runways.map((runway) => RunwayUtils.getSurfaceCategory(runway));
  if (categories.indexOf(RunwaySurfaceCategory.Hard) >= 0) return "hard";
  return categories.every((category) => category === RunwaySurfaceCategory.Water) ? "water" : "soft";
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

export class NearbyMap {
  private airports: AirportFacility[] = [];
  private categories: Record<string, Badge> = {};
  private terrain: BingComponent | null = null;
  private readonly overlay = document.createElement("div");
  private readonly aircraft = document.createElement("div");
  private center: LatLon | null = null;
  private radiusNm = 0;
  private width = 0;
  private height = 0;

  constructor(
    private readonly container: HTMLElement,
    private readonly legend: HTMLElement,
    private readonly onSelect: (ident: string) => void,
  ) {
    this.overlay.className = "map-overlay";
    this.aircraft.className = "map-aircraft";
    this.aircraft.innerHTML =
      '<svg viewBox="0 0 24 24"><path d="M12 1c1 0 1.6 1.6 1.6 3.4V9l8.4 5v2.2l-8.4-2.6v5l2.6 2V22L12 20.8 7.8 22v-1.4l2.6-2v-5L2 16.2V14l8.4-5V4.4C10.4 2.6 11 1 12 1z" fill="#ffe14d" stroke="#000" stroke-width="1.2"/></svg>';
    container.appendChild(this.overlay);
    container.appendChild(this.aircraft);
  }

  public setAirports(airports: AirportFacility[]): void {
    this.airports = airports;
    this.categories = {};
    this.center = null; // draws it anew
    this.legend.innerHTML = "";
    const surfaces = airports.map(surfaceOf);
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

  public setCategories(categories: Record<string, Badge>): void {
    this.categories = categories;
    this.center = null;
  }

  /** To be called regularly while the map is shown. */
  public update(position: LatLon, heading: number): void {
    const { clientWidth: width, clientHeight: height } = this.container;
    if (width === 0 || height === 0) {
      this.hide(); // the tablet shows another app
      return;
    }
    this.aircraft.style.transform = `rotate(${Math.round(heading)}deg)`;
    const isResized = width !== this.width || height !== this.height;
    if (!isResized && this.center && this.terrain) {
      const { x, y } = project(this.center, position);
      if (Math.sqrt(x * x + y * y) < this.radiusNm * MOVE_TOLERANCE) return;
    }
    if (isResized) this.hide(); // the size of the terrain is fixed
    this.width = width;
    this.height = height;
    this.center = position;
    this.draw(position);
  }

  /** The simulator only draws the terrain while the map is shown. */
  public hide(): void {
    if (this.terrain) this.terrain.destroy();
    this.terrain = null;
    this.center = null;
  }

  private draw(center: LatLon): void {
    const { width, height, overlay } = this;
    const fontSize = parseFloat(getComputedStyle(this.container).fontSize || "") || 16;
    const airports = this.airports.map((airport) => {
      const ident = airportIdent(airport);
      const category = this.categories[ident];
      return { ident, lat: airport.lat, lon: airport.lon, category: category && category.label };
    });
    const { radiusNm, markers, scaleBar } = layoutMap(center, airports, width, height, fontSize);
    this.radiusNm = radiusNm;
    if (!this.terrain) this.terrain = this.createTerrain();
    this.terrain.setPositionRadius(new LatLong(center.lat, center.lon), radiusNm * METERS_PER_NM);

    overlay.innerHTML = "";
    const size = markerSize(fontSize);
    markers.forEach(({ x, y, label }, i) => {
      const { ident } = airports[i];
      const group = document.createElement("div");
      group.className = "map-airport";
      group.appendChild(box(`map-marker ${surfaceOf(this.airports[i])}`, x - size / 2, y - size / 2, size, size));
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
      group.addEventListener("click", () => this.onSelect(ident));
      overlay.appendChild(group);
    });
    const bar = document.createElement("div");
    bar.className = "map-scale";
    bar.style.width = `${scaleBar.width}px`;
    bar.textContent = `${scaleBar.nm} NM`;
    overlay.appendChild(bar);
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
        earthColors={ArraySubject.create(EARTH_COLORS)}
        earthColorsElevationRange={Vec2Subject.create(Vec2Math.create(0, MAX_ELEVATION_FT))}
        reference={Subject.create(EBingReference.SEA)}
      />,
      square,
    );
    return ref.instance;
  }
}
