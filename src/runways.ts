// Map of the runways of an airport: true positions, directions and lengths, scaled to fit into a square with north up.
import { AirportRunway } from "@microsoft/msfs-sdk";

export type RunwayData = Pick<
  AirportRunway,
  | "latitude"
  | "longitude"
  | "direction"
  | "length"
  | "width"
  | "designation"
  | "designatorCharPrimary"
  | "designatorCharSecondary"
  | "surface"
>;

export interface Point {
  x: number;
  y: number;
}

export interface RunwayLabel extends Point {
  text: string;
}

export interface RunwayStrip {
  /** End where a landing in primary direction begins. */
  start: Point;
  end: Point;
  width: number;
  surface: number;
  /** Designations at the start and at the end. */
  labels: [RunwayLabel, RunwayLabel];
}

export const RUNWAY_LABEL_SIZE = 13;

const METERS_PER_DEGREE = 111195;
/** Space around the runways for the labels beyond their ends. */
const MARGIN = 30;
/** True widths would hardly be visible at large airports. */
const MIN_WIDTH = 6;
const MAX_WIDTH = 12;
/** Close parallel runways are drawn narrower, so that a gap remains between them. */
const MIN_PARALLEL_WIDTH = 3;
const MAX_SHARE_OF_SPACING = 0.6;
/** Worse than some overlap. */
const MISLEADING_COST = 150;
const DESIGNATORS = ["", "L", "R", "C", "W", "A", "B"];

/** Designations of both ends, e.g. "06L" and "24R". */
function designations(runway: RunwayData): [string, string] {
  const [first = "", second = ""] = runway.designation
    .split("-")
    .map((n) => n.replace(/[LRCWAB]$/, "").replace(/^\d$/, "0$&"));
  return [
    first + (DESIGNATORS[runway.designatorCharPrimary] || ""),
    second + (DESIGNATORS[runway.designatorCharSecondary] || ""),
  ];
}

/** Half the size of a label's box, with a small gap around the text. */
const halfWidth = (label: string): number => label.length * RUNWAY_LABEL_SIZE * 0.31 + 1;
const HALF_HEIGHT = RUNWAY_LABEL_SIZE / 2;

/** Center and half the size. */
interface Box extends Point {
  w: number;
  h: number;
}

const labelBox = ({ text, x, y }: RunwayLabel): Box => ({ x, y, w: halfWidth(text), h: HALF_HEIGHT });

function boxOverlap(a: Box, b: Box): number {
  const x = a.w + b.w - Math.abs(a.x - b.x);
  const y = a.h + b.h - Math.abs(a.y - b.y);
  return x > 0 && y > 0 ? x * y : 0;
}

/** Approximate area of a runway inside a box: its center line is cut off at the edges of the box. */
function stripOverlap(box: Box, { start, end, width }: RunwayStrip): number {
  let from = 0;
  let to = 1;
  for (const [position, delta, half] of [
    [start.x - box.x, end.x - start.x, box.w + width / 2],
    [start.y - box.y, end.y - start.y, box.h + width / 2],
  ]) {
    if (Math.abs(delta) < 1e-9) {
      if (Math.abs(position) > half) return 0;
      continue;
    }
    const a = (-half - position) / delta;
    const b = (half - position) / delta;
    from = Math.max(from, Math.min(a, b));
    to = Math.min(to, Math.max(a, b));
  }
  return to > from ? (to - from) * Math.hypot(end.x - start.x, end.y - start.y) * width : 0;
}

/** Moves each label to the best place near its end of the runway: straight beyond it if possible, else beside it. */
function placeLabels(strips: RunwayStrip[], size: number): void {
  const all = strips.reduce<RunwayLabel[]>((list, s) => list.concat(s.labels), []);
  const ends = strips.reduce<Point[]>((list, s) => list.concat(s.start, s.end), []);
  // A label closer to the end of another runway would be mistaken for that one's, e.g. 28L and 28R.
  const isMisleading = (label: Point, own: Point): boolean => {
    const distance = Math.hypot(label.x - own.x, label.y - own.y);
    return ends.some((end) => end !== own && Math.hypot(label.x - end.x, label.y - end.y) < distance + 1);
  };
  const place = (label: RunwayLabel, from: Point, to: Point, overlapCost: number): void => {
    const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    const dx = (to.x - from.x) / length;
    const dy = (to.y - from.y) / length;
    // Distance at which the box of the label just touches the end of the runway.
    const reach = Math.min(halfWidth(label.text) / (Math.abs(dx) || 1e-6), HALF_HEIGHT / (Math.abs(dy) || 1e-6)) + 3;
    let best = { x: label.x, y: label.y };
    let bestCost = Infinity;
    for (const along of [0, 4, 8, 12, -10, -20, -30]) {
      for (const side of [0, 3.5, -3.5, 7, -7, 10.5, -10.5, 14, -14, 17.5, -17.5, 21, -21]) {
        const x = to.x + dx * (reach + along) - dy * side;
        const y = to.y + dy * (reach + along) + dx * side;
        const candidate = labelBox({ text: label.text, x, y });
        if (x < halfWidth(label.text) || x > size - halfWidth(label.text) || y < HALF_HEIGHT + 1 || y > size - HALF_HEIGHT - 1) continue;
        const cost =
          (along * along + side * side) / 10 + // squared, so that two neighbours rather share a shift
          (isMisleading(candidate, to) ? MISLEADING_COST : 0) +
          all.reduce((sum, other) => sum + (other === label ? 0 : boxOverlap(candidate, labelBox(other)) * overlapCost), 0) +
          strips.reduce((sum, strip) => sum + stripOverlap(candidate, strip), 0);
        if (cost < bestCost) {
          bestCost = cost;
          best = { x, y };
        }
      }
    }
    label.x = best.x;
    label.y = best.y;
  };
  // Overlaps are cheap at first and become expensive, so that crowded labels move apart step by step.
  for (const overlapCost of [0, 0.05, 0.1, 0.2, 0.4, 1, 3, 3]) {
    for (const { start, end, labels } of strips) {
      place(labels[0], end, start, overlapCost);
      place(labels[1], start, end, overlapCost);
    }
  }
}

/** Distance to the closest parallel runway beside this one, or Infinity. */
function parallelSpacing(strip: RunwayStrip, strips: RunwayStrip[]): number {
  const length = Math.hypot(strip.end.x - strip.start.x, strip.end.y - strip.start.y) || 1;
  const dx = (strip.end.x - strip.start.x) / length;
  const dy = (strip.end.y - strip.start.y) / length;
  return strips.reduce((min, other) => {
    if (other === strip) return min;
    // Both ends of the other runway, along and across this one.
    const [a, b] = [other.start, other.end].map((p) => ({
      along: (p.x - strip.start.x) * dx + (p.y - strip.start.y) * dy,
      across: (p.y - strip.start.y) * dx - (p.x - strip.start.x) * dy,
    }));
    const isParallel = Math.abs(a.across - b.across) < 0.1 * Math.abs(a.along - b.along);
    const isBeside = Math.max(a.along, b.along) > 0 && Math.min(a.along, b.along) < length;
    return isParallel && isBeside ? Math.min(min, Math.abs(a.across + b.across) / 2) : min;
  }, Infinity);
}

/** Center of the emptiest place for a box along the edge of the square, if possible in the upper right corner. */
export function findFreePlace(strips: RunwayStrip[], size: number, width: number, height: number): Point {
  const w = width / 2;
  const h = height / 2;
  const right = size - w;
  const bottom = size - h;
  const middle = size / 2;
  let best: Point = { x: right, y: h };
  let bestCost = Infinity;
  for (const [x, y] of [[right, h], [w, h], [right, bottom], [w, bottom], [right, middle], [w, middle], [middle, h], [middle, bottom]]) {
    const box = { x, y, w, h };
    const cost = strips.reduce(
      (sum, strip) =>
        sum + stripOverlap(box, strip) + strip.labels.reduce((s, label) => s + boxOverlap(box, labelBox(label)) * 2, 0),
      0,
    );
    if (cost < bestCost) {
      bestCost = cost;
      best = { x, y };
    }
  }
  return best;
}

/** Coordinates are 0 to `size`, from the upper left corner of the square. */
export function layoutRunways(runways: readonly RunwayData[], size: number): RunwayStrip[] {
  if (!runways.length) return [];

  // Metres east and south of the first runway; an airport is small enough to ignore the curvature of the earth.
  const origin = runways[0];
  const perLongitude = METERS_PER_DEGREE * Math.cos((origin.latitude * Math.PI) / 180);
  const ends = runways.map((runway) => {
    const x = (((runway.longitude - origin.longitude + 540) % 360) - 180) * perLongitude;
    const y = (origin.latitude - runway.latitude) * METERS_PER_DEGREE;
    const direction = (runway.direction * Math.PI) / 180;
    const dx = (Math.sin(direction) * runway.length) / 2;
    const dy = (-Math.cos(direction) * runway.length) / 2;
    return { start: { x: x - dx, y: y - dy }, end: { x: x + dx, y: y + dy } };
  });

  const points = ends.reduce<Point[]>((list, e) => list.concat(e.start, e.end), []);
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const left = Math.min(...xs);
  const right = Math.max(...xs);
  const top = Math.min(...ys);
  const bottom = Math.max(...ys);
  const scale = (size - 2 * MARGIN) / Math.max(right - left, bottom - top, 1);
  const toSquare = (p: Point): Point => ({
    x: size / 2 + (p.x - (left + right) / 2) * scale,
    y: size / 2 + (p.y - (top + bottom) / 2) * scale,
  });

  const strips = runways.map((runway, i): RunwayStrip => {
    const start = toSquare(ends[i].start);
    const end = toSquare(ends[i].end);
    const [first, second] = designations(runway);
    return {
      start,
      end,
      width: Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, runway.width * scale)),
      surface: runway.surface,
      labels: [
        { text: first, ...start },
        { text: second, ...end },
      ],
    };
  });
  for (const strip of strips) {
    const limit = Math.max(MIN_PARALLEL_WIDTH, parallelSpacing(strip, strips) * MAX_SHARE_OF_SPACING);
    strip.width = Math.min(strip.width, limit);
  }
  placeLabels(strips, size);
  return strips;
}
