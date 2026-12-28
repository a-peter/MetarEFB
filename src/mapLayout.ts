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
  label: Box;
}

export interface MapLayout {
  /** Distance from the centre to the edge of a square with the longer side of the map. */
  radiusNm: number;
  /** In the order of the airports. */
  markers: MapMarker[];
  scaleBar: { nm: number; width: number };
}

/** The map is not enlarged any further, for example if the only airport is the one the aircraft stands on. */
const MIN_RADIUS_NM = 2;
const SCALE_BAR_NM = [1, 2, 5, 10, 20, 50, 100, 200];

const toRad = (deg: number): number => (deg * Math.PI) / 180;
const mercator = (lat: number): number => Math.log(Math.tan(Math.PI / 4 + toRad(Math.max(-85, Math.min(85, lat))) / 2));

/** Position relative to the centre, in nautical miles to the right and down. The simulator's map is a Mercator map, too. */
export function project(center: LatLon, { lat, lon }: LatLon): { x: number; y: number } {
  const dLon = ((((lon - center.lon + 180) % 360) + 360) % 360) - 180; // also across the 180th meridian
  const scale = 3440.065 * Math.cos(toRad(center.lat));
  return { x: toRad(dLon) * scale, y: (mercator(center.lat) - mercator(lat)) * scale };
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

/** The scale is chosen so that all airports are visible. */
export function layoutMap(center: LatLon, airports: MapAirport[], width: number, height: number, fontSize: number): MapLayout {
  const side = Math.max(width, height);
  const margin = 1.3 * fontSize;
  const offsets = airports.map((airport) => project(center, airport));
  const pixelsPerNm = offsets.reduce(
    (scale, { x, y }) => Math.min(scale, (width / 2 - margin) / Math.abs(x || 1e-9), (height / 2 - margin) / Math.abs(y || 1e-9)),
    side / 2 / MIN_RADIUS_NM,
  );
  const points = offsets.map(({ x, y }) => ({ x: width / 2 + x * pixelsPerNm, y: height / 2 + y * pixelsPerNm }));

  const fitting = SCALE_BAR_NM.filter((nm) => nm * pixelsPerNm <= width / 3);
  const nm = fitting.length ? fitting[fitting.length - 1] : SCALE_BAR_NM[0];
  const scaleBar = { nm, width: nm * pixelsPerNm };

  // Labels keep clear of the aircraft, the scale bar, the airports and each other as far as possible
  const occupied: Box[] = [
    square(width / 2, height / 2, 1.8 * fontSize),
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
    const label = best as unknown as Box;
    occupied.push(label);
    return { x, y, label };
  });
  return { radiusNm: side / 2 / pixelsPerNm, markers, scaleBar };
}
