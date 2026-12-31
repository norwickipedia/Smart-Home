import { CanvasTexture, RepeatWrapping, SRGBColorSpace } from "three";
import { FLOORS, type FloorFinish } from "./catalog";

/** Simple shapes in a 1×1 tile; the tile is `finish.size` meters across. */
type Shape =
  | { t: "rect"; x: number; y: number; w: number; h: number; fill: string; opacity?: number }
  | { t: "path"; d: string; stroke: string; width: number; opacity?: number };

/** Repeatable "random" numbers so patterns look the same every time. */
function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export function patternShapes(f: FloorFinish): Shape[] {
  const L = f.line;
  switch (f.pattern) {
    case "planks": {
      const out: Shape[] = [];
      const rows = 5;
      for (let i = 0; i < rows; i++) {
        const y = i / rows;
        if (i % 2) out.push({ t: "rect", x: 0, y, w: 1, h: 1 / rows, fill: "#000", opacity: 0.04 });
        out.push({ t: "path", d: `M0 ${y} H1`, stroke: L, width: 0.008 });
        const j = (i * 0.41) % 1;
        out.push({ t: "path", d: `M${j} ${y} V${y + 1 / rows}`, stroke: L, width: 0.008 });
      }
      return out;
    }
    case "herringbone": {
      const out: Shape[] = [];
      for (let k = -1; k < 5; k++) {
        const y = k * 0.25;
        out.push({ t: "path", d: `M0 ${y + 0.5} L0.5 ${y} L1 ${y + 0.5}`, stroke: L, width: 0.012 });
      }
      for (let k = 0; k < 4; k++) {
        const y = k * 0.25;
        out.push({ t: "path", d: `M0.25 ${y + 0.25} l0.125 0.125 M0.75 ${y + 0.25} l-0.125 0.125`, stroke: L, width: 0.01 });
      }
      return out;
    }
    case "tiles":
      return [{ t: "path", d: "M0 0 H1 M0 0 V1", stroke: L, width: 0.025 }];
    case "checker":
      return [
        { t: "rect", x: 0, y: 0, w: 0.5, h: 0.5, fill: L },
        { t: "rect", x: 0.5, y: 0.5, w: 0.5, h: 0.5, fill: L },
      ];
    case "marble":
      return [
        { t: "path", d: "M0 0.2 C0.25 0.1 0.35 0.4 0.6 0.3 S0.9 0.15 1 0.25", stroke: L, width: 0.008 },
        { t: "path", d: "M0 0.7 C0.2 0.75 0.3 0.55 0.55 0.65 S0.85 0.9 1 0.75", stroke: L, width: 0.006 },
        { t: "path", d: "M0.3 0.35 C0.35 0.5 0.25 0.6 0.4 0.8", stroke: L, width: 0.004, opacity: 0.7 },
        { t: "path", d: "M0 0 H1 M0 0 V1", stroke: L, width: 0.006, opacity: 0.5 },
      ];
    case "carpet": {
      const r = seeded(f.id.length * 977 + f.color.charCodeAt(2));
      return Array.from({ length: 60 }, () => ({ t: "rect" as const, x: r(), y: r(), w: 0.03, h: 0.03, fill: L, opacity: 0.5 }));
    }
    case "pavers":
      return [{ t: "path", d: "M0 0 H1 M0 0.5 H1 M0 0 V0.5 M0.5 0.5 V1", stroke: L, width: 0.025 }];
    default:
      return [];
  }
}

/** All floor patterns for the plan's <svg>: fill a room with url(#floor-<id>). */
export function FloorPatternDefs() {
  return (
    <>
      {FLOORS.map((f) => (
        <pattern key={f.id} id={`floor-${f.id}`} patternUnits="userSpaceOnUse" width={f.size} height={f.size} viewBox="0 0 1 1" preserveAspectRatio="none">
          <rect width={1} height={1} fill={f.color} />
          {patternShapes(f).map((s, i) =>
            s.t === "rect" ? (
              <rect key={i} x={s.x} y={s.y} width={s.w} height={s.h} fill={s.fill} opacity={s.opacity} />
            ) : (
              <path key={i} d={s.d} fill="none" stroke={s.stroke} strokeWidth={s.width} opacity={s.opacity} />
            ),
          )}
        </pattern>
      ))}
    </>
  );
}

const textures = new Map<string, CanvasTexture>();

/** A repeating texture for a floor in 3D. UVs are in meters, so one repeat = finish.size meters. */
export function floorTexture(f: FloorFinish): CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const cached = textures.get(f.id);
  if (cached) return cached;
  const px = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = px;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = f.color;
  ctx.fillRect(0, 0, px, px);
  ctx.scale(px, px);
  for (const s of patternShapes(f)) {
    ctx.globalAlpha = s.opacity ?? 1;
    if (s.t === "rect") {
      ctx.fillStyle = s.fill;
      ctx.fillRect(s.x, s.y, s.w, s.h);
    } else {
      ctx.strokeStyle = s.stroke;
      ctx.lineWidth = s.width;
      ctx.stroke(new Path2D(s.d));
    }
  }
  const tex = new CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.repeat.set(1 / f.size, 1 / f.size);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;
  textures.set(f.id, tex);
  return tex;
}
