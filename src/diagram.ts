// Canvas drawing: map of the runways with the wind on the left, cloud layers on the right.
import { AirportClass, AirportFacility } from "@microsoft/msfs-sdk";
import { t } from "./i18n";
import { CloudLayer, MetarData, Wind } from "./metar";
import { findFreePlace, layoutRunways, RUNWAY_LABEL_SIZE, RunwayLabel, RunwayStrip, SURFACE_COLORS } from "./runways";

/** Logical drawing size, scaled to the available width. */
const DIAGRAM_WIDTH = 500;
/** In landscape, the additional width goes to the clouds. The whole diagram still fits on the screen. */
const DIAGRAM_WIDTH_LANDSCAPE = 640;
const DIAGRAM_HEIGHT = 260;
/** Edge length of the runway map. */
const MAP_SIZE = 240;
const WIND_WIDTH = 78;
const WIND_HEIGHT = 72;

/** Fonts of the EFB. The generic "sans-serif" has no umlauts there; the last ones are for Asian languages. */
const FONT = "Roboto-Bold, Meiryobui, NotoSansSC, Malgun, Arial";
/** The Japanese font (Meiryobui) has only some of the Chinese characters, so for Chinese its own font comes first. */
const FONT_CHINESE = "Roboto-Bold, NotoSansSC, Meiryobui, Malgun, Arial";
const MAX_CLOUD_FT = 5000;
/** Where clouds without a reported height are drawn, marked with "?". */
const UNKNOWN_BASE_FT = 2000;

type Ctx = CanvasRenderingContext2D;

/** Compass degrees to canvas angle. */
const rad = (deg: number): number => ((deg - 90) * Math.PI) / 180;

function text(ctx: Ctx, value: string, x: number, y: number, size: number, color = "#fff", align: CanvasTextAlign = "center"): void {
  ctx.font = `${size}px ${document.documentElement.lang === "zh-CN" ? FONT_CHINESE : FONT}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.fillText(value, x, y);
}

function line(ctx: Ctx, x1: number, y1: number, x2: number, y2: number, color: string, width: number): void {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

/** `x` and `y` are the upper left corner of the square. Runways in `planned` get a white frame, their designation a white box. */
function drawRunways(ctx: Ctx, x: number, y: number, strips: RunwayStrip[], planned: string[]): void {
  const isPlanned = (label: RunwayLabel): boolean => planned.indexOf(label.text) >= 0;
  ctx.save();
  ctx.translate(x, y);
  // A thin edge sets the dark surfaces off from the background.
  for (const { start, end, width, labels } of strips) {
    const framed = labels.some(isPlanned);
    line(ctx, start.x, start.y, end.x, end.y, framed ? "#ffffff" : "#a5b5a5", width + (framed ? 5 : 1.5));
  }
  for (const { start, end, width, surface } of strips) {
    line(ctx, start.x, start.y, end.x, end.y, SURFACE_COLORS[surface] || "#777", width);
  }
  for (const { labels } of strips) {
    for (const label of labels) {
      if (isPlanned(label)) {
        const width = label.text.length * RUNWAY_LABEL_SIZE * 0.62 + 5;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(label.x - width / 2, label.y - RUNWAY_LABEL_SIZE / 2 - 2, width, RUNWAY_LABEL_SIZE + 3);
      }
      text(ctx, label.text, label.x, label.y, RUNWAY_LABEL_SIZE, isPlanned(label) ? "#000000" : "#ffffff");
    }
  }
  ctx.restore();
}

function drawHelipad(ctx: Ctx, x: number, y: number): void {
  ctx.beginPath();
  ctx.arc(x, y, 18, 0, 2 * Math.PI);
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 2;
  ctx.stroke();
  text(ctx, "H", x, y, 22);
}

function windColors(speed: number): [string, string] {
  if (speed <= 10) return ["#00ff00", "rgba(90,255,90,0.3)"];
  if (speed <= 20) return ["#ffff00", "rgba(255,255,90,0.35)"];
  if (speed <= 30) return ["#ff8c00", "rgba(255,165,0,0.4)"];
  return ["#ff6060", "rgba(255,90,90,0.4)"];
}

/** Arrow with the speed below it, in a box of WIND_WIDTH x WIND_HEIGHT around the given center. */
function drawWind(ctx: Ctx, cx: number, cy: number, wind: Wind): void {
  const [color, fill] = windColors(Math.max(wind.speed, wind.gusts || 0));
  if (wind.speed === 0 && !wind.gusts) {
    text(ctx, t("diagram.noWind"), cx, cy, 13, color);
    return;
  }

  const speed = `${wind.speed}${wind.gusts ? ` G ${wind.gusts}` : ""} kt`;
  text(ctx, speed, cx, cy + WIND_HEIGHT / 2 - 10, 14, color);
  const y = cy - 9;
  if (wind.degrees === null) {
    text(ctx, "VRB", cx, y + 8, 18, color);
    return;
  }

  // Arrow and sector begin where the wind comes from and point to where it blows.
  const arrow = rad(wind.degrees + 180);
  const angles = [arrow];
  if (wind.from !== null && wind.to !== null) {
    const spread = (wind.to - wind.from + 360) % 360;
    for (let i = 0; i <= 20; i++) angles.push(rad(wind.from + 180 + (spread * i) / 20));
  }
  // Fit both into the space above the text, however wide the sector is.
  const xs = [0, ...angles.map(Math.cos)];
  const ys = [0, ...angles.map(Math.sin)];
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const length = Math.min(46, (WIND_WIDTH - 8) / (maxX - minX), 48 / (maxY - minY));

  ctx.save();
  ctx.translate(cx - ((minX + maxX) / 2) * length, y - ((minY + maxY) / 2) * length);
  if (angles.length > 1) {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    angles.slice(1).forEach((angle) => ctx.lineTo(Math.cos(angle) * length, Math.sin(angle) * length));
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    for (const angle of [angles[1], angles[angles.length - 1]]) {
      line(ctx, 0, 0, Math.cos(angle) * length, Math.sin(angle) * length, color, 1);
    }
  }
  ctx.rotate(arrow);
  line(ctx, 0, 0, length, 0, color, 2.5);
  line(ctx, length, 0, length - 10, 6, color, 2.5);
  line(ctx, length, 0, length - 10, -6, color, 2.5);
  ctx.restore();
}

interface CloudStyle {
  /** Start and width as fractions of the diagram width, height in drawing units. */
  clouds: [number, number, number][];
  top: string;
  bottom: string;
}

/** The covered width roughly matches the reported eighths; denser layers are also darker. */
const CLOUD_STYLES: Record<CloudLayer["code"], CloudStyle | null> = {
  FEW: { clouds: [[0.12, 0.16, 14], [0.64, 0.18, 16]], top: "#ffffff", bottom: "#c3ccd9" },
  SCT: { clouds: [[0.02, 0.19, 16], [0.36, 0.24, 19], [0.78, 0.18, 15]], top: "#ffffff", bottom: "#aab5c5" },
  BKN: { clouds: [[0, 0.3, 18], [0.34, 0.36, 21], [0.75, 0.25, 18]], top: "#e8ecf2", bottom: "#8490a2" },
  OVC: { clouds: [[0, 1, 21]], top: "#bcc4d0", bottom: "#566171" },
  VV: null,
  "///": null,
};

/** Relative heights of the lobes, so that a cloud looks irregular but the same on every drawing. */
const LOBE_HEIGHTS = [0.8, 1, 0.86, 0.96, 0.76, 0.92];

function fillCircle(ctx: Ctx, cx: number, cy: number, radius: number): void {
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, 2 * Math.PI);
  ctx.fill();
}

/** A cloud with a flat base and a billowy top. */
function drawCloud(ctx: Ctx, x: number, base: number, width: number, height: number, style: CloudStyle): void {
  const count = Math.max(3, Math.round(width / (height * 0.6)));
  const endRadius = height * 0.3;
  const lobes: [number, number][] = []; // x and radius; every lobe stands on the base
  for (let i = 0; i < count; i++) {
    const isEnd = i === 0 || i === count - 1;
    const radius = isEnd ? endRadius : (height / 2) * LOBE_HEIGHTS[i % LOBE_HEIGHTS.length];
    lobes.push([x + endRadius + ((width - 2 * endRadius) * i) / (count - 1), radius]);
  }

  // Every shape is filled on its own, because Coherent GT leaves holes where shapes of one path overlap.
  // They share one gradient and therefore blend into a single cloud.
  const body = ctx.createLinearGradient(0, base - height, 0, base);
  body.addColorStop(0, style.top);
  body.addColorStop(1, style.bottom);
  ctx.fillStyle = body;
  ctx.fillRect(x + endRadius, base - height * 0.5, width - 2 * endRadius, height * 0.5);
  for (const [cx, radius] of lobes) fillCircle(ctx, cx, base - radius, radius);

  // Light from the upper left makes the lobes stand out.
  for (const [cx, radius] of lobes) {
    const lx = cx - radius * 0.25;
    const ly = base - radius * 1.3;
    const light = ctx.createRadialGradient(lx, ly, 0, lx, ly, radius * 0.7);
    light.addColorStop(0, "rgba(255,255,255,0.6)");
    light.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = light;
    fillCircle(ctx, lx, ly, radius * 0.7);
  }
}

/** Start and width of the towers of cumulonimbus and towering cumulus, as fractions of the diagram width. */
const TOWERS: Record<CloudLayer["code"], [number, number][]> = {
  FEW: [[0.29, 0.42]],
  SCT: [[0.04, 0.38], [0.58, 0.38]],
  BKN: [[0, 0.32], [0.34, 0.32], [0.68, 0.32]],
  OVC: [[0, 0.4], [0.3, 0.4], [0.6, 0.4]],
  VV: [],
  "///": [[0.29, 0.42]],
};

const TYPE_COLORS = { CB: "#ff6b6b", TCU: "#ffa040" };

/** A cloud much higher than wide, built from rows of lobes that get narrower towards the top. */
function drawTower(ctx: Ctx, x: number, base: number, width: number, height: number, top: string, bottom: string): void {
  const body = ctx.createLinearGradient(0, base - height, 0, base);
  body.addColorStop(0, top);
  body.addColorStop(1, bottom);
  const radius = Math.min(width * 0.21, height * 0.3);
  const rows = Math.max(1, Math.round((height - 2 * radius) / (radius * 0.9)) + 1);
  // From top to bottom, so that lower lobes stand in front of the higher ones.
  for (let row = rows - 1; row >= 0; row--) {
    const level = rows === 1 ? 0 : row / (rows - 1);
    const cy = base - radius - level * (height - 2 * radius);
    // Wide base, narrower above, with bulges on alternating sides.
    const reach = (width / 2 - radius) * (1 - 0.5 * Math.sqrt(level));
    const sway = row === 0 ? 0 : Math.sin(row * 2.1) * radius * 0.35;
    const lobes = [-1, 1, -0.35, 0.35].map((side, i) => {
      const size = radius * LOBE_HEIGHTS[(row * 2 + i) % LOBE_HEIGHTS.length];
      return [x + width / 2 + side * reach + sway, row === 0 ? base - size : cy, size];
    });
    for (const [lx, ly, size] of lobes) {
      ctx.fillStyle = body;
      fillCircle(ctx, lx, ly, size);
      const hx = lx - size * 0.25;
      const hy = ly - size * 0.3;
      const light = ctx.createRadialGradient(hx, hy, 0, hx, hy, size * 0.7);
      light.addColorStop(0, "rgba(255,255,255,0.3)");
      light.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = light;
      fillCircle(ctx, hx, hy, size * 0.7);
    }
  }
  ctx.fillStyle = bottom;
  ctx.fillRect(x + radius * 0.8, base - radius * 0.5, width - radius * 1.6, radius * 0.5);
}

/** The flat, spread top of a cumulonimbus. */
function drawAnvil(ctx: Ctx, cx: number, top: number, width: number, height: number): void {
  const half = width / 2;
  const fill = ctx.createLinearGradient(0, top, 0, top + height);
  fill.addColorStop(0, "#f2f5f9");
  fill.addColorStop(1, "#aab4c3");
  ctx.beginPath();
  ctx.moveTo(cx - half, top + height * 0.15);
  ctx.quadraticCurveTo(cx, top - height * 0.15, cx + half, top + height * 0.15);
  ctx.quadraticCurveTo(cx + half * 0.5, top + height * 0.45, cx + half * 0.3, top + height);
  ctx.lineTo(cx - half * 0.3, top + height);
  ctx.quadraticCurveTo(cx - half * 0.5, top + height * 0.45, cx - half, top + height * 0.15);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function drawLightning(ctx: Ctx, cx: number, top: number, bottom: number): void {
  const h = bottom - top;
  ctx.beginPath();
  ctx.moveTo(cx + 3, top);
  ctx.lineTo(cx - 5, top + h * 0.55);
  ctx.lineTo(cx, top + h * 0.55);
  ctx.lineTo(cx - 4, bottom);
  ctx.lineTo(cx + 7, top + h * 0.4);
  ctx.lineTo(cx + 2, top + h * 0.4);
  ctx.lineTo(cx + 9, top);
  ctx.closePath();
  ctx.fillStyle = "#ffe14d";
  ctx.fill();
}

/** The report does not contain the tops: a cumulonimbus always reaches the upper edge, a towering cumulus less. */
function drawTowers(ctx: Ctx, x: number, base: number, width: number, layer: CloudLayer, ground: number, lightning: boolean): void {
  const highest = base - 3;
  for (const [start, w] of TOWERS[layer.code]) {
    const left = x + start * width;
    const towerWidth = w * width;
    const cx = left + towerWidth / 2;
    if (layer.type === "TCU") {
      drawTower(ctx, left, base, towerWidth * 0.8, Math.min(65, highest), "#ffffff", "#8f9bae");
      continue;
    }
    const anvil = Math.min(38, highest * 0.45);
    const room = 2 * Math.min(cx - x, x + width - cx) + 12;
    drawTower(ctx, left, base, towerWidth, highest - anvil * 0.5, "#cdd4df", "#3f4858");
    drawAnvil(ctx, cx, base - highest, Math.min(towerWidth * 1.75, room), anvil);
    if (lightning) drawLightning(ctx, cx, base - 6, Math.min(ground, base + 26));
  }
}

function drawClouds(ctx: Ctx, x: number, bottom: number, width: number, height: number, metar: MetarData): void {
  for (let ft = 0; ft <= MAX_CLOUD_FT; ft += 1000) {
    const y = bottom - (ft / MAX_CLOUD_FT) * height;
    line(ctx, x, y, x + width, y, "#667", 1);
    text(ctx, String(ft), x - 6, y, 11, "#aab", "right");
  }

  const visible = metar.clouds.filter((c) => c.height === null || c.height <= MAX_CLOUD_FT);
  const baseOf = (layer: CloudLayer): number =>
    bottom - ((layer.height === null ? UNKNOWN_BASE_FT : layer.height) / MAX_CLOUD_FT) * height;
  if (visible.length === 0) {
    const label = metar.clouds.length === 0 ? "CAVOK / NSC" : t("diagram.cloudsAbove", { height: MAX_CLOUD_FT });
    text(ctx, label, x + width / 2, bottom - height / 2, 14);
    return;
  }

  // Towers first, so that they do not hide the other layers.
  const lightning = metar.conditions.some((c) => /^[+-]?TS/.test(c));
  for (const type of ["CB", "TCU"]) {
    for (const layer of visible.filter((c) => c.type === type)) {
      drawTowers(ctx, x, baseOf(layer), width, layer, bottom, lightning);
    }
  }

  for (const layer of visible) {
    const base = baseOf(layer);
    if (layer.type) {
      const label = [layer.code === "///" ? "" : layer.code, layer.type, layer.height === null ? "?" : ""];
      text(ctx, label.filter(Boolean).join(" "), x + width + 6, base - 9, 12, TYPE_COLORS[layer.type], "left");
      continue;
    }
    if (layer.code === "VV") {
      ctx.save();
      ctx.setLineDash([5, 3]);
      line(ctx, x, base, x + width, base, "#ff4040", 2);
      ctx.restore();
    }
    const style = CLOUD_STYLES[layer.code];
    if (style) {
      style.clouds.forEach(([start, w, h]) => drawCloud(ctx, x + start * width, base, w * width, h, style));
    }
    text(ctx, layer.code, x + width + 6, base - (layer.code === "VV" ? 0 : 9), 12, "#fff", "left");
  }
}

/**
 * Coherent GT does not always refresh the screen after drawing on a visible canvas and then keeps showing the
 * old picture. An invisible style change makes it paint the canvas again, once the drawing has been processed.
 */
function forceRepaint(canvas: HTMLCanvasElement): void {
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      canvas.style.opacity = canvas.style.opacity === "1" ? "0.99" : "1";
    }),
  );
}

export function drawDiagram(
  canvas: HTMLCanvasElement,
  displayWidth: number,
  metar: MetarData | null,
  airport: AirportFacility | null,
  plannedRunways: string[],
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  // Coherent GT ignores a CSS size when it paints a canvas, so the bitmap needs exactly the displayed size.
  // Setting the size also clears the canvas.
  const width = window.innerWidth > window.innerHeight ? DIAGRAM_WIDTH_LANDSCAPE : DIAGRAM_WIDTH;
  const scale = displayWidth / width;
  canvas.width = Math.floor(displayWidth);
  canvas.height = Math.floor(DIAGRAM_HEIGHT * scale);
  ctx.setTransform(scale, 0, 0, scale, 0, 0);

  const left = 5;
  const top = (DIAGRAM_HEIGHT - MAP_SIZE) / 2;
  const cx = left + MAP_SIZE / 2;
  const cy = DIAGRAM_HEIGHT / 2;
  ctx.fillStyle = "#004000";
  ctx.fillRect(left, top, MAP_SIZE, MAP_SIZE);

  if (metar) {
    const strips = airport ? layoutRunways(airport.runways, MAP_SIZE) : [];
    drawRunways(ctx, left, top, strips, plannedRunways);
    if (airport && airport.airportClass === AirportClass.HeliportOnly) drawHelipad(ctx, cx, cy);
    if (metar.wind) {
      const place = findFreePlace(strips, MAP_SIZE, WIND_WIDTH, WIND_HEIGHT);
      drawWind(ctx, left + place.x, top + place.y, metar.wind);
    }
    drawClouds(ctx, 288, 240, width - 350, 215, metar);
  }
  forceRepaint(canvas);
}
