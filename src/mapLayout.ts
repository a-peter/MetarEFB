// Places nearby airports, their labels and a scale bar on a map around the aircraft. North is up.
export interface LatLon {
  lat: number;
  lon: number;
}

export interface MapAirport extends LatLon {
  ident: string;
  /** Flight category shown behind the ident, if known. */
  category?: string;
}

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface MapMarker {
  x: number;
  y: number;
  /** Null if there is no space for it. */
  label: Box | null;
}

/** The part of the world the map shows. */
export interface MapView {
  center: LatLon;
  /** Distance from the centre to the edge of a square with the longer side of the map. */
  radiusNm: number;
}

export interface MapLayout {
  /** In the order of the airports. */
  markers: MapMarker[];
  scaleBar: { nm: number; width: number };
}

/** The map is not enlarged any further, for example if the only airport is the one the aircraft stands on. */
const MIN_RADIUS_NM = 2;
/** How far the user can zoom. The simulator only finds airports within 108 NM. */
const ZOOM_RANGE_NM = [0.5, 100];
/** The scale bar always has the same width, only its text changes. */
const SCALE_BAR_EM = 7;

/** The part of a label that may be covered. */
const MAX_LABEL_OVERLAP = 0.12;

const toRad = (deg: number): number => (deg * Math.PI) / 180;
const mercator = (lat: number): number => Math.log(Math.tan(Math.PI / 4 + toRad(Math.max(-85, Math.min(85, lat))) / 2));

/** Position relative to the centre, in nautical miles to the right and down. The simulator's map is a Mercator map, too. */
export function project(center: LatLon, { lat, lon }: LatLon): { x: number; y: number } {
  const dLon = ((((lon - center.lon + 180) % 360) + 360) % 360) - 180; // also across the 180th meridian
  const scale = 3440.065 * Math.cos(toRad(center.lat));
  return { x: toRad(dLon) * scale, y: (mercator(center.lat) - mercator(lat)) * scale };
}

/** The place at a distance from the centre in nautical miles to the right and down, the reverse of project(). */
export function unproject(center: LatLon, x: number, y: number): LatLon {
  const scale = 3440.065 * Math.cos(toRad(center.lat));
  const lat = ((2 * Math.atan(Math.exp(mercator(center.lat) - y / scale)) - Math.PI / 2) * 180) / Math.PI;
  const lon = center.lon + ((x / scale) * 180) / Math.PI;
  return { lat: Math.max(-85, Math.min(85, lat)), lon: ((((lon + 180) % 360) + 360) % 360) - 180 };
}

/** Moves what the map shows by pixels, like dragging it. */
export function panView({ center, radiusNm }: MapView, dx: number, dy: number, side: number): MapView {
  const nmPerPixel = radiusNm / (side / 2);
  return { center: unproject(center, -dx * nmPerPixel, -dy * nmPerPixel), radiusNm };
}

/** Enlarges the visible part by a factor. The place at x, y, in pixels from the middle of the map, stays where it is. */
export function zoomView(view: MapView, factor: number, x: number, y: number, side: number): MapView {
  const max = Math.max(ZOOM_RANGE_NM[1], view.radiusNm); // airports can be further away, for example at sea
  const radiusNm = Math.max(ZOOM_RANGE_NM[0], Math.min(max, view.radiusNm * factor));
  const shift = (view.radiusNm - radiusNm) / (side / 2);
  return { center: unproject(view.center, x * shift, y * shift), radiusNm };
}

/** Shows all airports, with the given place in the middle. */
export function fitView(center: LatLon, airports: LatLon[], width: number, height: number, fontSize: number): MapView {
  const side = Math.max(width, height);
  const margin = 1.3 * fontSize;
  const pixelsPerNm = airports
    .map((airport) => project(center, airport))
    .reduce(
      (scale, { x, y }) => Math.min(scale, (width / 2 - margin) / Math.abs(x || 1e-9), (height / 2 - margin) / Math.abs(y || 1e-9)),
      side / 2 / MIN_RADIUS_NM,
    );
  return { center, radiusNm: side / 2 / pixelsPerNm };
}

/** Width of a text in capital letters and digits. */
const textWidth = (text: string, fontSize: number): number => (text.length * 0.62 + 0.6) * fontSize;

export const labelHeight = (fontSize: number): number => 1.45 * fontSize;
export const markerSize = (fontSize: number): number => 1.05 * fontSize;

function overlap(a: Box, b: Box): number {
  const width = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
  const height = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
  return width > 0 && height > 0 ? width * height : 0;
}

const square = (x: number, y: number, size: number): Box => ({ left: x - size / 2, top: y - size / 2, width: size, height: size });

/** `aircraft` is the position the labels keep clear of. */
export function layoutMap(
  view: MapView,
  aircraft: LatLon,
  airports: MapAirport[],
  width: number,
  height: number,
  fontSize: number,
): MapLayout {
  const pixelsPerNm = Math.max(width, height) / 2 / view.radiusNm;
  const toPixels = (place: LatLon): { x: number; y: number } => {
    const { x, y } = project(view.center, place);
    return { x: width / 2 + x * pixelsPerNm, y: height / 2 + y * pixelsPerNm };
  };
  const points = airports.map(toPixels);
  const plane = toPixels(aircraft);

  const scaleBar = { nm: (SCALE_BAR_EM * fontSize) / pixelsPerNm, width: SCALE_BAR_EM * fontSize };

  // Labels keep clear of the aircraft, the buttons, the scale bar, the airports and each other as far as possible
  const occupied: Box[] = [
    square(plane.x, plane.y, 1.8 * fontSize),
    { left: width - 3 * fontSize, top: 0, width: 3 * fontSize, height: 5.4 * fontSize }, // the buttons
    { left: 0, top: height - 2.4 * fontSize, width: scaleBar.width + fontSize, height: 2.4 * fontSize },
  ].concat(points.map(({ x, y }) => square(x, y, markerSize(fontSize))));

  const markers = points.map(({ x, y }, i): MapMarker => {
    const { ident, category } = airports[i];
    const w = textWidth(ident, fontSize) + (category ? textWidth(category, fontSize) : 0);
    const h = labelHeight(fontSize);
    const gap = markerSize(fontSize) / 2 + 0.15 * fontSize;
    const right = x + gap;
    const left = x - gap - w;
    const above = y - gap - h;
    const below = y + gap;
    const candidates = [
      [right, y - h / 2],
      [left, y - h / 2],
      [x - w / 2, below],
      [x - w / 2, above],
      [right, below],
      [right, above],
      [left, below],
      [left, above],
    ];
    let best: Box | null = null;
    let bestCost = Infinity;
    for (const [candidateLeft, top] of candidates) {
      const box = { left: candidateLeft, top, width: w, height: h };
      const outside = w * h - overlap(box, { left: 0, top: 0, width, height });
      const cost = occupied.reduce((sum, other) => sum + overlap(box, other), 3 * outside);
      if (cost < bestCost - 0.5) {
        best = box;
        bestCost = cost;
      }
    }
    // Rather no label than one that cannot be read. Zooming in makes space for it.
    const label = bestCost < MAX_LABEL_OVERLAP * w * h ? best : null;
    if (label) occupied.push(label);
    return { x, y, label };
  });
  return { markers, scaleBar };
}
