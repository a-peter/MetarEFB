// Canvas drawing: compass rose with runways and wind on the left, cloud layers on the right.
import { AirportClass, AirportFacility, AirportRunway } from "@microsoft/msfs-sdk";
import { CloudLayer, MetarData, Wind } from "./metar";

/** Logical drawing size, scaled to the available width. */
const DIAGRAM_WIDTH = 500;
const DIAGRAM_HEIGHT = 260;

const FONT = "sans-serif";
const MAX_CLOUD_FT = 5000;

type Ctx = CanvasRenderingContext2D;

/** Compass degrees to canvas angle. */
const rad = (deg: number): number => ((deg - 90) * Math.PI) / 180;

function text(ctx: Ctx, value: string, x: number, y: number, size: number, color = "#fff", align: CanvasTextAlign = "center"): void {
  ctx.font = `bold ${size}px ${FONT}`;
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

function drawCompassRose(ctx: Ctx, cx: number, cy: number, r: number): void {
  for (let deg = 0; deg < 360; deg += 10) {
    const major = deg % 30 === 0;
    const cos = Math.cos(rad(deg));
    const sin = Math.sin(rad(deg));
    const inner = r - (major ? 10 : 5);
    line(ctx, cx + cos * r, cy + sin * r, cx + cos * inner, cy + sin * inner, "#fff", major ? 2 : 1);
    if (deg % 90 === 0) {
      text(ctx, "NESW"[deg / 90], cx + cos * (r - 18), cy + sin * (r - 18), 12);
    }
  }
}

const SURFACE_COLORS: Record<number, string> = {
  0: "#9e9e9e", // concrete
  1: "#4f7f4f", // grass
  3: "#4f7f4f",
  4: "#4a4a4a", // asphalt
  5: "#4f7f4f",
  6: "#4f7f4f",
  7: "#4f7f4f",
  12: "#8b6b4f", // dirt
  14: "#b5a27a", // gravel
  17: "#5f6f7f", // bituminous
  23: "#4a4a4a", // tarmac
  26: "#2f6f9f", // water
  27: "#2f6f9f",
  28: "#2f6f9f",
  29: "#2f6f9f",
  30: "#2f6f9f",
};

const DESIGNATORS = ["", "L", "R", "C", "W", "A", "B"];

function drawRunway(ctx: Ctx, cx: number, cy: number, r: number, runway: AirportRunway): void {
  const primary = DESIGNATORS[runway.designatorCharPrimary] || "";
  const secondary = DESIGNATORS[runway.designatorCharSecondary] || "";
  const dx = Math.cos(rad(runway.direction));
  const dy = Math.sin(rad(runway.direction));

  // Parallel runways: shift "L" to the left and "R" to the right of the landing direction.
  const offset = primary === "L" ? -25 : primary === "R" ? 25 : 0;
  const ox = cx - dy * offset;
  const oy = cy + dx * offset;

  line(ctx, ox - dx * r, oy - dy * r, ox + dx * r, oy + dy * r, SURFACE_COLORS[runway.surface] || "#777", 10);

  // The primary number is painted at the end where a landing in primary direction begins.
  const [first, second] = runway.designation.split("-").map((n) => n.replace(/[LRCWAB]$/, ""));
  const pad = (n: string): string => (/^\d$/.test(n) ? `0${n}` : n);
  const d = r * 0.83;
  text(ctx, pad(first || "") + primary, ox - dx * d, oy - dy * d, 14);
  text(ctx, pad(second || "") + secondary, ox + dx * d, oy + dy * d, 14);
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
  if (speed <= 10) return ["#00ff00", "rgba(90,255,90,0.15)"];
  if (speed <= 20) return ["#ffff00", "rgba(255,255,90,0.25)"];
  if (speed <= 30) return ["#ff8c00", "rgba(255,165,0,0.25)"];
  return ["#ff0000", "rgba(255,90,90,0.25)"];
}

function drawWind(ctx: Ctx, cx: number, cy: number, wind: Wind): void {
  const length = 50;
  const [color, fill] = windColors(Math.max(wind.speed, wind.gusts || 0));
  const label = `${wind.speed}${wind.gusts ? `G${wind.gusts}` : ""}kt`;

  if (wind.speed === 0) {
    text(ctx, "No Wind", cx, cy, 18, color);
    return;
  }
  if (wind.from !== null && wind.to !== null) {
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, length + 5, rad(wind.from + 180), rad(wind.to + 180));
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (wind.degrees === null) {
    text(ctx, "VRB", cx, cy, 18, color);
    text(ctx, label, cx, cy - 20, 13, color);
    return;
  }

  // Arrow pointing where the wind blows to.
  const half = length / 2;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rad(wind.degrees + 180));
  line(ctx, -half, 0, half, 0, color, 2);
  line(ctx, half, 0, half - 10, 6, color, 2);
  line(ctx, half, 0, half - 10, -6, color, 2);
  ctx.restore();

  const a = rad(wind.degrees + 180);
  text(ctx, label, cx + Math.cos(a) * (length - 5), cy + Math.sin(a) * (length - 5), 13, color);
}

const CLOUD_COUNTS: Record<CloudLayer["code"], number> = { FEW: 2, SCT: 4, BKN: 7, OVC: 10, VV: 0 };

function drawClouds(ctx: Ctx, x: number, bottom: number, width: number, height: number, metar: MetarData): void {
  for (let ft = 0; ft <= MAX_CLOUD_FT; ft += 1000) {
    const y = bottom - (ft / MAX_CLOUD_FT) * height;
    line(ctx, x, y, x + width, y, "#667", 1);
    text(ctx, String(ft), x - 6, y, 11, "#aab", "right");
  }

  const visible = metar.clouds.filter((c) => c.height <= MAX_CLOUD_FT);
  if (visible.length === 0) {
    const label = metar.clouds.length === 0 ? "CAVOK / NSC" : `Clouds above ${MAX_CLOUD_FT} ft`;
    text(ctx, label, x + width / 2, bottom - height / 2, 14);
    return;
  }

  const radius = 10;
  for (const layer of visible) {
    const base = bottom - (layer.height / MAX_CLOUD_FT) * height;
    if (layer.code === "VV") {
      ctx.save();
      ctx.setLineDash([5, 3]);
      line(ctx, x, base, x + width, base, "#ff4040", 2);
      ctx.restore();
    }
    const count = CLOUD_COUNTS[layer.code];
    ctx.fillStyle = "rgba(255,255,255,0.6)";
    for (let i = 0; i < count; i++) {
      ctx.beginPath();
      ctx.arc(x + (width / count) * (i + 0.5), base - radius, radius, 0, 2 * Math.PI);
      ctx.fill();
    }
    text(ctx, layer.code, x + width + 6, base - (layer.code === "VV" ? 0 : radius), 12, "#fff", "left");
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

export function drawDiagram(canvas: HTMLCanvasElement, metar: MetarData | null, airport: AirportFacility | null): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  // Coherent GT ignores a CSS size when it paints a canvas, so the bitmap needs exactly the displayed size.
  // Setting the size also clears the canvas. The parent has no width while it is hidden.
  const scale = ((canvas.parentElement && canvas.parentElement.clientWidth) || DIAGRAM_WIDTH) / DIAGRAM_WIDTH;
  canvas.width = Math.floor(DIAGRAM_WIDTH * scale);
  canvas.height = Math.floor(DIAGRAM_HEIGHT * scale);
  ctx.setTransform(scale, 0, 0, scale, 0, 0);

  const r = 120;
  const cx = r + 5;
  const cy = DIAGRAM_HEIGHT / 2;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, 2 * Math.PI);
  ctx.fillStyle = "#004000";
  ctx.fill();

  if (metar) {
    if (airport) {
      airport.runways.forEach((runway) => drawRunway(ctx, cx, cy, r - 30, runway));
      if (airport.airportClass === AirportClass.HeliportOnly) drawHelipad(ctx, cx, cy + 62);
    }
    if (metar.wind) drawWind(ctx, cx, cy, metar.wind);
    drawClouds(ctx, 300, 240, 160, 215, metar);
  }
  drawCompassRose(ctx, cx, cy, r);
  forceRepaint(canvas);
}
