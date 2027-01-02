/**
 * Everything the home designer can place: its default size (meters), how it looks
 * on the floor plan, and how to build it in 3D out of simple boxes and cylinders.
 * Local 3D coordinates: the item's center is at x=0, z=0, the floor at y=0, its front faces +z.
 */

/** How a part's surface looks: wood grain, woven fabric, shiny metal/gloss/paint, tinted glass, a glowing light. */
export type Finish = "matte" | "wood" | "fabric" | "metal" | "gloss" | "paint" | "glass" | "light" | "siding" | "shingle";

export type Part =
  /** tilt: turn about the left-right axis, in radians (positive lowers the front end). round: edge radius. */
  | { kind: "box"; size: [number, number, number]; at: [number, number, number]; color: string; tilt?: number; round?: number; finish?: Finish }
  /** axis: which way the cylinder lies (default standing up). */
  | { kind: "cyl"; r: number; r2?: number; h: number; at: [number, number, number]; color: string; seg?: number; axis?: "x" | "z"; finish?: Finish }
  /** A gable end: triangle d wide and rise tall, stretched w along x. */
  | { kind: "prism"; w: number; d: number; rise: number; at: [number, number, number]; color: string; finish?: Finish };

/**
 * Colours that follow the house's outside colours (set in the designer): "@siding", "@trim" and "@roof".
 */
export const OUTSIDE = { siding: "@siding", trim: "@trim", roof: "@roof" } as const;
/**
 * A handrail on posts beside a flight of steps at x: the flight climbs toward the back (-z) over depth d in
 * `steps` steps of height `rise`, starting `base` above the floor.
 */
function stairRail(x: number, d: number, steps: number, rise: number, base: number): Part[] {
  const run = d / steps;
  const slope = rise / run;
  const stepTop = (z: number) => base + rise * (steps / 2 + 0.5) - z * slope; // the line along the step edges
  const railUp = 0.9;
  const zBottom = d / 2 - run / 2;
  const zTop = -d / 2 + run / 2;
  const len = (zBottom - zTop) * Math.sqrt(1 + slope * slope);
  const parts: Part[] = [{ kind: "box", size: [0.06, 0.05, len], at: [x, stepTop(0) + railUp, 0], color: C.wood, tilt: Math.atan(slope), finish: "wood" }];
  for (let i = 0; i < steps; i++) {
    const z = d / 2 - run * (i + 0.5);
    const y0 = base + rise * (i + 1);
    const y1 = stepTop(z) + railUp;
    const end = i === 0 || i === steps - 1;
    parts.push(end ? box([0.08, y1 - y0 + 0.05, 0.08], [x, y0 + (y1 - y0 + 0.05) / 2, z], C.white) : cyl(0.013, y1 - y0, [x, y0 + (y1 - y0) / 2, z], C.white, undefined, 8));
  }
  return parts;
}

/** Steps in a half flight (to or from a landing halfway up). */
const HALF_STEPS = 8;
/** A high landing: 13 of the 16 steps up, about 55 cm below the next floor, then 3 more steps. */
export const HIGH_LANDING = { risers: 13, of: 16, thick: 0.3 };
/** Height of the top of a High landing above its floor. */
export const highLandingTop = (h: number) => ((h + 0.2) * HIGH_LANDING.risers) / HIGH_LANDING.of;

/** A straight railing along x, w long, standing at height y. */
function railingParts(w: number, y = 0, z = 0, x0 = 0, top: string = C.wood): Part[] {
  const parts: Part[] = [box([w, 0.05, 0.07], [x0, y + 0.93, z], top), box([w, 0.04, 0.04], [x0, y + 0.08, z], C.white)];
  for (const x of [-w / 2 + 0.03, w / 2 - 0.03]) parts.push(box([0.07, 0.95, 0.07], [x0 + x, y + 0.475, z], C.white));
  const n = Math.min(80, Math.max(1, Math.round(w / 0.12)));
  for (let i = 1; i < n; i++) parts.push(cyl(0.012, 0.82, [x0 - w / 2 + (w * i) / n, y + 0.49, z], C.white, undefined, 8));
  return parts;
}

/** The same railing running front to back (along z), d long, at x. */
function railingAlongZ(d: number, y: number, x: number, z0 = 0): Part[] {
  const parts: Part[] = [box([0.07, 0.05, d], [x, y + 0.93, z0], C.white), box([0.04, 0.04, d], [x, y + 0.08, z0], C.white)];
  const n = Math.min(80, Math.max(1, Math.round(d / 0.12)));
  for (let i = 1; i < n; i++) parts.push(cyl(0.012, 0.82, [x, y + 0.49, z0 - d / 2 + (d * i) / n], C.white, undefined, 8));
  return parts;
}

/** Where roof pieces start: just above a floor's ceiling slab. */
const ROOF_BASE = 0.185;

export interface CatalogItem {
  type: string;
  label: string;
  group: "Bedroom" | "Living" | "Dining & office" | "Kitchen" | "Bathroom" | "Lights & devices" | "Other";
  w: number;
  d: number;
  /** Icon on the plan and in the picker (from components/Icon). */
  icon: string;
  /** Lamps and ceiling lights: suggest light/switch devices first and show as round on the plan. */
  light?: boolean;
  /** Height of the tappable device marker when this item is linked to a device. */
  markerY: (wallHeight: number) => number;
  /** `flush`: ends of a pitched roof that butt against a taller part of the house (no overhang there). */
  parts: (w: number, d: number, wallHeight: number, opts?: PartOpts) => Part[];
}

export interface PartOpts {
  /** Pitched roof: the ridge ends (-w/2 side, +w/2 side) that meet a wall of the floor above. */
  flush?: { start: boolean; end: boolean };
}

const C = {
  wood: "#a87b52",
  darkWood: "#5e4330",
  lightWood: "#d2b48c",
  fabric: "#5f7fae",
  grey: "#8b909a",
  cream: "#efe9df",
  white: "#f3f2ee",
  metal: "#a3a8b0",
  black: "#2b2d33",
  green: "#4f8a52",
  shade: "#ffe3a6",
  terracotta: "#b9643f",
  blanket: "#c9725f",
  water: "#a8d4ea",
};

/** The usual finish for each of the shared colours, so most furniture gets wood grain or fabric for free. */
const FINISH_OF: Record<string, Finish> = {
  [C.wood]: "wood",
  [C.darkWood]: "wood",
  [C.lightWood]: "wood",
  [C.fabric]: "fabric",
  [C.grey]: "fabric",
  [C.blanket]: "fabric",
  [C.cream]: "fabric",
  [C.metal]: "metal",
  [C.black]: "gloss",
  "#1a1c22": "gloss",
  "#b6a48e": "fabric",
};
const box = (size: [number, number, number], at: [number, number, number], color: string, finish?: Finish): Part => ({ kind: "box", size, at, color, finish: finish ?? FINISH_OF[color] });
/** A box with rounded edges (cushions, mattresses, car bodies). */
const rbox = (size: [number, number, number], at: [number, number, number], color: string, round: number, finish?: Finish): Part => ({ kind: "box", size, at, color, round, finish: finish ?? FINISH_OF[color] });
const cyl = (r: number, h: number, at: [number, number, number], color: string, r2?: number, seg?: number, finish?: Finish): Part => ({ kind: "cyl", r, h, at, color, r2, seg, finish: finish ?? FINISH_OF[color] });

/** Four legs inset from the corners. */
function legs(w: number, d: number, h: number, color: string, r = 0.025): Part[] {
  const ix = w / 2 - 0.06;
  const iz = d / 2 - 0.06;
  return [
    [-ix, -iz],
    [ix, -iz],
    [-ix, iz],
    [ix, iz],
  ].map(([x, z]) => cyl(r, h, [x!, h / 2, z!], color));
}

function table(h: number, top: string, leg: string) {
  return (w: number, d: number): Part[] => [box([w, 0.04, d], [0, h - 0.02, 0], top), ...legs(w, d, h - 0.04, leg)];
}

function cabinet(h: number, color: string, topColor?: string) {
  return (w: number, d: number): Part[] => [
    box([w, h, d], [0, h / 2, 0], color),
    ...(topColor ? [box([w + 0.02, 0.04, d + 0.02], [0, h + 0.02, 0], topColor)] : []),
  ];
}

function bed(w: number, d: number): Part[] {
  const pillowW = w > 1.2 ? w / 2 - 0.12 : w - 0.2;
  const pillows = w > 1.2 ? [-w / 4, w / 4] : [0];
  return [
    box([w, 0.28, d], [0, 0.14, 0], C.darkWood),
    rbox([w - 0.06, 0.2, d - 0.1], [0, 0.38, 0.03], C.white, 0.06, "fabric"),
    rbox([w - 0.02, 0.07, d * 0.62], [0, 0.5, d * 0.17], C.blanket, 0.03),
    ...pillows.map((x) => rbox([pillowW, 0.12, 0.34], [x, 0.53, -d / 2 + 0.28], C.cream, 0.05)),
    box([w, 1.0, 0.08], [0, 0.5, -d / 2 + 0.04], C.darkWood),
  ];
}

/** One rounded seat cushion per ~0.7 m of seat. */
function seatCushions(w: number, d: number, color: string): (Part & { kind: "box" })[] {
  const n = Math.max(1, Math.round(w / 0.7));
  const cw = w / n;
  return Array.from({ length: n }, (_, i) => rbox([cw - 0.02, 0.13, d], [-w / 2 + cw * (i + 0.5), 0, 0], color, 0.05) as Part & { kind: "box" });
}

function sofa(color: string) {
  return (w: number, d: number): Part[] => {
    const arm = Math.min(0.2, w * 0.12);
    return [
      rbox([w, 0.38, d], [0, 0.23, 0], color, 0.05),
      rbox([w, 0.5, 0.22], [0, 0.6, -d / 2 + 0.11], color, 0.08),
      rbox([arm, 0.3, d], [-w / 2 + arm / 2, 0.55, 0], color, 0.07),
      rbox([arm, 0.3, d], [w / 2 - arm / 2, 0.55, 0], color, 0.07),
      ...seatCushions(w - arm * 2 - 0.02, d - 0.26, color).map((c) => ({ ...c, at: [c.at[0], 0.47, 0.1] as [number, number, number] })),
      ...legs(w, d, 0.05, C.darkWood, 0.02),
    ];
  };
}

function chair(w: number, d: number): Part[] {
  return [box([w, 0.05, d], [0, 0.45, 0], C.wood), ...legs(w, d, 0.43, C.darkWood, 0.018), box([w, 0.45, 0.05], [0, 0.7, -d / 2 + 0.025], C.wood)];
}

/** A car facing forward (+z): rounded painted body, tinted cabin, wheels with hubcaps, head and tail lights. */
function car(paint: string) {
  return (w: number, d: number): Part[] => {
    const wheelR = 0.33;
    const wheelW = 0.22;
    const axleZ = d / 2 - Math.min(0.9, d * 0.2);
    const parts: Part[] = [
      // lower body and a slightly narrower shoulder line
      // the body sits between the wheels, which stick out a little at the sides
      rbox([w * 0.88, 0.5, d * 0.98], [0, 0.66, 0], paint, 0.16, "paint"),
      rbox([w * 0.84, 0.12, d * 0.86], [0, 0.95, -d * 0.01], paint, 0.06, "paint"),
      // cabin: tinted glass with a painted roof
      rbox([w * 0.76, 0.44, d * 0.46], [0, 1.2, -d * 0.06], "#1f2833", 0.1, "glass"),
      rbox([w * 0.74, 0.06, d * 0.4], [0, 1.43, -d * 0.07], paint, 0.03, "paint"),
      // bumpers
      rbox([w * 0.9, 0.16, 0.14], [0, 0.48, d / 2 - 0.06], "#2b2d33", 0.05, "matte"),
      rbox([w * 0.9, 0.16, 0.14], [0, 0.48, -d / 2 + 0.06], "#2b2d33", 0.05, "matte"),
      // lights
      rbox([0.3, 0.1, 0.04], [-w * 0.3, 0.76, d * 0.49], "#fff6d8", 0.02, "light"),
      rbox([0.3, 0.1, 0.04], [w * 0.3, 0.76, d * 0.49], "#fff6d8", 0.02, "light"),
      rbox([0.28, 0.09, 0.04], [-w * 0.3, 0.78, -d * 0.49], "#d8342c", 0.02, "light"),
      rbox([0.28, 0.09, 0.04], [w * 0.3, 0.78, -d * 0.49], "#d8342c", 0.02, "light"),
    ];
    for (const z of [axleZ, -axleZ])
      for (const side of [-1, 1]) {
        const x = side * (w / 2 - wheelW / 2);
        parts.push({ kind: "cyl", r: wheelR, h: wheelW, at: [x, wheelR, z], color: "#1c1d20", seg: 24, axis: "x", finish: "matte" });
        parts.push({ kind: "cyl", r: wheelR * 0.55, h: 0.02, at: [x + side * (wheelW / 2 + 0.005), wheelR, z], color: "#c7cbd1", seg: 20, axis: "x", finish: "metal" });
      }
    return parts;
  };
}

export const CATALOG: CatalogItem[] = [
  // Bedroom
  { type: "bed_queen", label: "Queen bed", group: "Bedroom", w: 1.6, d: 2.1, icon: "bed", markerY: () => 0.7, parts: bed },
  { type: "bed_king", label: "King bed", group: "Bedroom", w: 2.0, d: 2.1, icon: "bed", markerY: () => 0.7, parts: bed },
  { type: "bed_single", label: "Twin bed", group: "Bedroom", w: 1.0, d: 2.0, icon: "bed", markerY: () => 0.7, parts: bed },
  { type: "nightstand", label: "Nightstand", group: "Bedroom", w: 0.5, d: 0.4, icon: "list", markerY: () => 0.7, parts: cabinet(0.55, C.wood) },
  { type: "dresser", label: "Dresser", group: "Bedroom", w: 1.2, d: 0.5, icon: "list", markerY: () => 1.0, parts: cabinet(0.85, C.wood) },
  { type: "wardrobe", label: "Wardrobe", group: "Bedroom", w: 1.2, d: 0.6, icon: "list", markerY: () => 2.0, parts: cabinet(2.0, C.lightWood) },
  // Living
  { type: "sofa", label: "Sofa", group: "Living", w: 2.1, d: 0.92, icon: "sofa", markerY: () => 0.8, parts: sofa(C.fabric) },
  { type: "sectional", label: "Big sofa", group: "Living", w: 2.8, d: 1.0, icon: "sofa", markerY: () => 0.8, parts: sofa(C.grey) },
  { type: "armchair", label: "Armchair", group: "Living", w: 0.9, d: 0.9, icon: "sofa", markerY: () => 0.8, parts: sofa(C.fabric) },
  { type: "coffee_table", label: "Coffee table", group: "Living", w: 1.1, d: 0.6, icon: "list", markerY: () => 0.5, parts: table(0.42, C.lightWood, C.darkWood) },
  { type: "tv", label: "TV + stand", group: "Living", w: 1.6, d: 0.42, icon: "tv", markerY: () => 1.3, parts: (w, d) => [box([w, 0.5, d], [0, 0.25, 0], C.black), box([w * 0.85, 0.62, 0.05], [0, 0.85, -d / 2 + 0.12], "#1a1c22"), box([0.3, 0.05, 0.2], [0, 0.52, -d / 2 + 0.12], C.black)] },
  { type: "bookshelf", label: "Bookshelf", group: "Living", w: 0.9, d: 0.35, icon: "list", markerY: () => 1.9, parts: (w, d) => [box([w, 1.8, d], [0, 0.9, 0], C.wood), ...[0.4, 0.8, 1.2, 1.6].map((y) => box([w - 0.06, 0.25, 0.02], [0, y - 0.12, d / 2 - 0.01], C.terracotta))] },
  { type: "rug", label: "Rug", group: "Living", w: 2.0, d: 1.4, icon: "menu", markerY: () => 0.1, parts: (w, d) => [box([w, 0.012, d], [0, 0.006, 0], "#b6a48e")] },
  { type: "side_table", label: "Side table", group: "Living", w: 0.5, d: 0.5, icon: "list", markerY: () => 0.7, parts: table(0.55, C.wood, C.darkWood) },
  { type: "tv_wall", label: "Wall TV", group: "Living", w: 1.4, d: 0.1, icon: "tv", markerY: () => 1.6, parts: (w, d) => [box([w, w * 0.57, Math.min(d, 0.06)], [0, 1.2 + w * 0.285, -d / 2 + 0.03], "#1a1c22")] },
  {
    type: "fireplace",
    label: "Fireplace",
    group: "Living",
    w: 1.5,
    d: 0.5,
    icon: "flame",
    markerY: () => 1.3,
    parts: (w, d) => [
      box([w, 1.1, d], [0, 0.55, 0], "#c9c2b6"),
      box([w * 0.5, 0.55, 0.04], [0, 0.42, d / 2 - 0.01], "#2a2321"),
      box([w * 0.4, 0.08, 0.05], [0, 0.2, d / 2 - 0.01], "#e0763a"),
      box([w + 0.1, 0.06, d + 0.08], [0, 1.13, 0.02], C.darkWood),
    ],
  },
  // Dining & office
  { type: "dining_table", label: "Dining table", group: "Dining & office", w: 1.6, d: 0.9, icon: "fork", markerY: () => 0.9, parts: table(0.75, C.wood, C.darkWood) },
  { type: "round_table", label: "Round table", group: "Dining & office", w: 1.0, d: 1.0, icon: "fork", markerY: () => 0.9, parts: (w, d) => [cyl(Math.min(w, d) / 2, 0.04, [0, 0.73, 0], C.wood, undefined, 32), cyl(0.05, 0.71, [0, 0.355, 0], C.darkWood), cyl(0.25, 0.03, [0, 0.015, 0], C.darkWood, undefined, 24)] },
  { type: "chair", label: "Chair", group: "Dining & office", w: 0.45, d: 0.48, icon: "list", markerY: () => 0.9, parts: chair },
  { type: "desk", label: "Desk", group: "Dining & office", w: 1.4, d: 0.7, icon: "desk", markerY: () => 0.9, parts: (w, d) => [...table(0.74, C.cream, C.black)(w, d), box([0.55, 0.32, 0.03], [0, 1.0, -d / 2 + 0.1], "#1a1c22")] },
  { type: "office_chair", label: "Office chair", group: "Dining & office", w: 0.6, d: 0.6, icon: "list", markerY: () => 0.9, parts: (w, d) => [cyl(0.3, 0.04, [0, 0.06, 0], C.black, undefined, 5), cyl(0.03, 0.4, [0, 0.26, 0], C.metal), box([w * 0.8, 0.08, d * 0.8], [0, 0.5, 0], C.black), box([w * 0.8, 0.55, 0.06], [0, 0.82, -d * 0.36], C.black)] },
  // Kitchen
  { type: "counter", label: "Counter", group: "Kitchen", w: 2.0, d: 0.62, icon: "fork", markerY: () => 1.0, parts: cabinet(0.88, C.white, "#3d3f44") },
  { type: "island", label: "Island", group: "Kitchen", w: 1.8, d: 0.9, icon: "fork", markerY: () => 1.0, parts: cabinet(0.88, C.lightWood, "#e6e3dc") },
  { type: "sink", label: "Kitchen sink", group: "Kitchen", w: 0.8, d: 0.62, icon: "drop", markerY: () => 1.0, parts: (w, d) => [...cabinet(0.88, C.white, "#3d3f44")(w, d), box([w * 0.7, 0.02, d * 0.6], [0, 0.89, 0], C.metal), cyl(0.015, 0.25, [0, 1.0, -d / 2 + 0.08], C.metal)] },
  { type: "dishwasher", label: "Dishwasher", group: "Kitchen", w: 0.6, d: 0.62, icon: "drop", markerY: () => 1.0, parts: (w, d) => [box([w, 0.86, d], [0, 0.43, 0], "#cfd2d6"), box([w * 0.8, 0.03, 0.03], [0, 0.78, d / 2 + 0.015], C.metal), box([w, 0.02, d], [0, 0.89, 0], "#3d3f44")] },
  { type: "wall_cabinet", label: "Wall cabinet", group: "Kitchen", w: 0.8, d: 0.35, icon: "list", markerY: () => 1.9, parts: (w, d) => [box([w, 0.72, d], [0, 1.86, 0], C.white), box([0.02, 0.6, 0.01], [0, 1.86, d / 2 + 0.005], "#c9c9c4")] },
  { type: "tall_cabinet", label: "Tall cabinet", group: "Kitchen", w: 0.6, d: 0.6, icon: "list", markerY: () => 2.2, parts: cabinet(2.1, C.white) },
  { type: "fridge", label: "Fridge", group: "Kitchen", w: 0.85, d: 0.72, icon: "fork", markerY: () => 1.9, parts: (w, d) => [box([w, 1.8, d], [0, 0.9, 0], "#d7dadf"), box([0.03, 0.5, 0.03], [w / 2 - 0.08, 1.2, d / 2 + 0.015], C.metal)] },
  { type: "stove", label: "Stove", group: "Kitchen", w: 0.76, d: 0.65, icon: "flame", markerY: () => 1.0, parts: (w, d) => [box([w, 0.9, d], [0, 0.45, 0], "#cfd2d6"), box([w, 0.02, d], [0, 0.91, 0], C.black)] },
  { type: "bar_stool", label: "Bar stool", group: "Kitchen", w: 0.4, d: 0.4, icon: "list", markerY: () => 0.9, parts: () => [cyl(0.19, 0.06, [0, 0.72, 0], C.darkWood, undefined, 20), cyl(0.025, 0.7, [0, 0.35, 0], C.metal), cyl(0.18, 0.02, [0, 0.01, 0], C.metal, undefined, 20)] },
  // Bathroom
  { type: "toilet", label: "Toilet", group: "Bathroom", w: 0.4, d: 0.7, icon: "bath", markerY: () => 0.9, parts: (w, d) => [box([w, 0.4, d * 0.55], [0, 0.2, d * 0.15], C.white), box([w, 0.38, 0.2], [0, 0.6, -d / 2 + 0.1], C.white)] },
  { type: "bathtub", label: "Bathtub", group: "Bathroom", w: 0.8, d: 1.7, icon: "bath", markerY: () => 0.7, parts: (w, d) => [box([w, 0.55, d], [0, 0.275, 0], C.white), box([w - 0.12, 0.02, d - 0.12], [0, 0.56, 0], C.water)] },
  { type: "shower", label: "Shower", group: "Bathroom", w: 0.9, d: 0.9, icon: "drop", markerY: () => 2.0, parts: (w, d) => [box([w, 0.06, d], [0, 0.03, 0], C.white), box([w, 1.9, 0.02], [0, 0.95, d / 2], "#cfe6f2")] },
  { type: "vanity", label: "Sink", group: "Bathroom", w: 0.9, d: 0.5, icon: "drop", markerY: () => 1.0, parts: cabinet(0.85, C.lightWood, C.white) },
  { type: "washer", label: "Washer / dryer", group: "Bathroom", w: 0.65, d: 0.65, icon: "plug", markerY: () => 1.0, parts: (w, d) => [box([w, 0.88, d], [0, 0.44, 0], C.white), cyl(0.18, 0.02, [0, 0.5, d / 2], "#9fb6c8", undefined, 24)] },
  // Lights & devices
  { type: "floor_lamp", label: "Floor lamp", group: "Lights & devices", w: 0.4, d: 0.4, icon: "bulb", light: true, markerY: () => 1.45, parts: () => [cyl(0.16, 0.03, [0, 0.015, 0], C.black, undefined, 20), cyl(0.015, 1.4, [0, 0.72, 0], C.black), cyl(0.12, 0.3, [0, 1.5, 0], C.shade, 0.2, 20)] },
  { type: "table_lamp", label: "Table lamp", group: "Lights & devices", w: 0.4, d: 0.4, icon: "bulb", light: true, markerY: () => 0.95, parts: (w, d) => [...cabinet(0.55, C.wood)(w, d), cyl(0.06, 0.2, [0, 0.65, 0], C.cream, 0.08, 16), cyl(0.09, 0.2, [0, 0.85, 0], C.shade, 0.15, 20)] },
  { type: "ceiling_light", label: "Ceiling light", group: "Lights & devices", w: 0.5, d: 0.5, icon: "bulb", light: true, markerY: (h) => h - 0.15, parts: (w, _d, h) => [cyl(w / 2, 0.08, [0, h - 0.04, 0], C.shade, w / 2 - 0.05, 24)] },
  { type: "ceiling_fan", label: "Ceiling fan", group: "Lights & devices", w: 1.3, d: 1.3, icon: "fan", markerY: (h) => h - 0.3, parts: (w, _d, h) => [cyl(0.12, 0.15, [0, h - 0.3, 0], C.white, undefined, 16), box([w, 0.02, 0.14], [0, h - 0.35, 0], C.wood), box([0.14, 0.02, w], [0, h - 0.35, 0], C.wood)] },
  { type: "plug", label: "Smart plug / device", group: "Lights & devices", w: 0.25, d: 0.25, icon: "plug", markerY: () => 0.4, parts: () => [box([0.12, 0.12, 0.06], [0, 0.35, 0], C.white)] },
  { type: "thermostat", label: "Thermostat", group: "Lights & devices", w: 0.2, d: 0.12, icon: "thermo", markerY: () => 1.45, parts: () => [box([0.12, 0.12, 0.03], [0, 1.45, 0], C.white)] },
  // Other
  {
    type: "steps",
    label: "A few steps",
    group: "Other",
    w: 1.0,
    d: 0.9,
    icon: "up",
    markerY: () => 0.6,
    parts: (w, d) => {
      const steps = 3;
      const run = d / steps;
      return Array.from({ length: steps }, (_, i) => box([w, 0.17 * (i + 1), run], [0, (0.17 * (i + 1)) / 2, d / 2 - run * (i + 0.5)], i % 2 ? C.wood : C.lightWood));
    },
  },
  {
    type: "stairs",
    label: "Stairs (going up)",
    group: "Other",
    w: 1.0,
    d: 3.6,
    icon: "up",
    markerY: (h) => h,
    // Steps climb toward the back (the side away from the front edge) up to the next floor.
    parts: (w, d, h) => {
      const steps = 15;
      const rise = (h + 0.2) / steps;
      const run = d / steps;
      return Array.from({ length: steps }, (_, i) => box([w, rise * (i + 1), run], [0, (rise * (i + 1)) / 2, d / 2 - run * (i + 0.5)], i % 2 ? C.wood : C.lightWood));
    },
  },
  {
    type: "stairs_to_landing",
    label: "Stairs up to a landing",
    group: "Other",
    w: 1.0,
    d: 2.0,
    icon: "up",
    markerY: (h) => h / 2,
    // Half a flight: climbs toward the back to a Landing halfway up, with a handrail on the right-hand side.
    parts: (w, d, h) => {
      const rise = (h + 0.2) / (HALF_STEPS * 2);
      const run = d / HALF_STEPS;
      const steps = Array.from({ length: HALF_STEPS }, (_, i) => box([w, rise * (i + 1), run], [0, (rise * (i + 1)) / 2, d / 2 - run * (i + 0.5)], i % 2 ? C.wood : C.lightWood));
      return [...steps, ...stairRail(w / 2 - 0.04, d, HALF_STEPS, rise, 0)];
    },
  },
  {
    type: "landing",
    label: "Landing",
    group: "Other",
    w: 1.0,
    d: 1.0,
    icon: "grid",
    markerY: (h) => h / 2 + 0.2,
    // A platform halfway up a staircase, with a railing along its front edge.
    parts: (w, d, h) => {
      const top = (h + 0.2) / 2;
      return [box([w, top - 0.04, d], [0, (top - 0.04) / 2, 0], C.white), box([w + 0.02, 0.04, d + 0.02], [0, top - 0.02, 0], C.lightWood), ...railingParts(w, top, d / 2 - 0.04)];
    },
  },
  {
    type: "stairs_from_landing",
    label: "Stairs up from a landing",
    group: "Other",
    w: 1.0,
    d: 2.0,
    icon: "up",
    markerY: (h) => h,
    // The second half: starts at a Landing halfway up and climbs toward the back to the next floor.
    parts: (w, d, h) => {
      const rise = (h + 0.2) / (HALF_STEPS * 2);
      const base = rise * HALF_STEPS;
      const run = d / HALF_STEPS;
      const steps = Array.from({ length: HALF_STEPS }, (_, i) => box([w, base + rise * (i + 1), run], [0, (base + rise * (i + 1)) / 2, d / 2 - run * (i + 0.5)], i % 2 ? C.wood : C.lightWood));
      return [...steps, ...stairRail(w / 2 - 0.04, d, HALF_STEPS, rise, base)];
    },
  },
  {
    type: "stairs_to_high_landing",
    label: "Stairs up to a high landing",
    group: "Other",
    w: 1.0,
    d: 3.25,
    icon: "up",
    markerY: (h) => h / 2,
    // A long straight flight (13 steps) to a High landing just below the next floor; handrail on the right.
    parts: (w, d, h) => {
      const n = HIGH_LANDING.risers;
      const rise = (h + 0.2) / HIGH_LANDING.of;
      const run = d / n;
      const steps = Array.from({ length: n }, (_, i) => box([w, rise * (i + 1), run], [0, (rise * (i + 1)) / 2, d / 2 - run * (i + 0.5)], i % 2 ? C.wood : C.lightWood));
      return [...steps, ...stairRail(w / 2 - 0.04, d, n, rise, 0)];
    },
  },
  {
    type: "landing_high",
    label: "High landing",
    group: "Other",
    w: 1.5,
    d: 1.0,
    icon: "grid",
    markerY: (h) => highLandingTop(h),
    // A platform three steps below the next floor. Walls underneath stop below it.
    parts: (w, d, h) => {
      const top = highLandingTop(h);
      const t = HIGH_LANDING.thick;
      return [box([w, t - 0.04, d], [0, top - t / 2 - 0.02, 0], C.white), box([w + 0.02, 0.04, d + 0.02], [0, top - 0.02, 0], C.lightWood)];
    },
  },
  {
    type: "steps_from_high_landing",
    label: "Steps up from a high landing",
    group: "Other",
    w: 1.5,
    d: 0.6,
    icon: "up",
    markerY: (h) => h,
    // The last three steps from a High landing to the floor: two treads, then the floor itself.
    parts: (w, d, h) => {
      const rise = (h + 0.2) / HIGH_LANDING.of;
      const base = highLandingTop(h);
      const n = HIGH_LANDING.of - HIGH_LANDING.risers - 1;
      const run = d / n;
      const bottom = base - HIGH_LANDING.thick;
      return Array.from({ length: n }, (_, i) => {
        const top = base + rise * (i + 1);
        return box([w, top - bottom, run], [0, (top + bottom) / 2, d / 2 - run * (i + 0.5)], i % 2 ? C.wood : C.lightWood);
      });
    },
  },
  {
    type: "railing",
    label: "Railing",
    group: "Other",
    w: 1.5,
    d: 0.08,
    icon: "menu",
    markerY: () => 0.9,
    // A straight section: posts at the ends, a handrail on top and slim balusters between.
    parts: (w) => railingParts(w),
  },
  {
    type: "stair_railing",
    label: "Stair railing",
    group: "Other",
    w: 0.08,
    d: 3.6,
    icon: "up",
    markerY: (h) => h / 2 + 0.9,
    // Slopes up toward the back exactly like "Stairs (going up)" of the same depth, so it can sit beside them.
    parts: (_w, d, h) => {
      const steps = 15;
      const rise = (h + 0.2) / steps;
      const run = d / steps;
      const slope = rise / run;
      const stepTop = (z: number) => rise * (steps / 2 + 0.5) - z * slope; // height of the step nosing line at z
      const railUp = 0.9;
      const zBottom = d / 2 - run / 2;
      const zTop = -d / 2 + run / 2;
      const len = (zBottom - zTop) * Math.sqrt(1 + slope * slope);
      const parts: Part[] = [{ kind: "box", size: [0.06, 0.05, len], at: [0, stepTop(0) + railUp, 0], color: C.wood, tilt: Math.atan(slope) }];
      for (let i = 0; i < steps; i++) {
        const z = d / 2 - run * (i + 0.5);
        const y0 = rise * (i + 1);
        const y1 = stepTop(z) + railUp;
        const end = i === 0 || i === steps - 1;
        parts.push(end ? box([0.08, y1 - y0 + 0.05, 0.08], [0, y0 + (y1 - y0 + 0.05) / 2, z], C.white) : cyl(0.013, y1 - y0, [0, y0 + (y1 - y0) / 2, z], C.white, undefined, 8));
      }
      return parts;
    },
  },
  {
    type: "roof_gable",
    label: "Pitched roof",
    group: "Other",
    w: 8,
    d: 6,
    icon: "home",
    markerY: (h) => h + 1,
    // Sits on top of the floor it's placed on. The ridge runs along the width; the roof slopes down toward
    // the front and back, overhanging the walls by 30 cm, with gable ends in the siding colour.
    parts: (w, d, h, opts) => {
      const o = 0.3;
      // An end that runs into the floor above stops at the wall's centre line, hidden inside the wall,
      // instead of overhanging into the rooms there.
      const oStart = opts?.flush?.start ? 0 : o;
      const oEnd = opts?.flush?.end ? 0 : o;
      const gStart = opts?.flush?.start ? 0 : 0.06;
      const gEnd = opts?.flush?.end ? 0 : 0.06;
      const deckW = w + oStart + oEnd;
      const deckX = (oEnd - oStart) / 2;
      const rise = Math.min(4.5, (d / 2) * 0.75); // about a 9-in-12 pitch, like most colonials
      const slope = rise / (d / 2);
      const angle = Math.atan(slope);
      const base = h + ROOF_BASE;
      const run = d / 2 + o;
      const len = run / Math.cos(angle) + 0.06;
      const thick = 0.08;
      const midY = base + rise - (run / 2) * slope + thick / 2 / Math.cos(angle);
      return [
        // Gable ends flush with the outside face of the walls below (half a wall's thickness past the line).
        { kind: "prism", w: w + gStart + gEnd, d: d + 0.12, rise: rise + 0.045, at: [(gEnd - gStart) / 2, base, 0], color: OUTSIDE.siding, finish: "siding" },
        { kind: "box", size: [deckW, thick, len], at: [deckX, midY, run / 2 - 0.03], color: OUTSIDE.roof, tilt: angle, finish: "shingle" },
        { kind: "box", size: [deckW, thick, len], at: [deckX, midY, -run / 2 + 0.03], color: OUTSIDE.roof, tilt: -angle, finish: "shingle" },
        box([deckW + (oStart && oEnd ? 0.02 : 0), 0.06, 0.16], [deckX, base + rise + 0.07, 0], OUTSIDE.roof, "shingle"),
      ];
    },
  },
  {
    type: "porch",
    label: "Covered porch",
    group: "Other",
    w: 6,
    d: 1.8,
    icon: "home",
    markerY: () => 1,
    // Put its back edge against an outside wall. A low deck with white railings and posts, steps down in the
    // middle of the front, and a shingled roof sloping away from the house below the upstairs windows.
    parts: (w, d, h) => {
      const deck = 0.15; // low, so the front door is not hidden
      const back = -d / 2;
      const front = d / 2;
      // The front edge lines up with the eaves of a pitched roof on the same floor (so a porch meets a garage
      // roof at the same height); the back rises toward the wall, still below the upstairs windows.
      const roofFront = h - 0.04;
      const roofBack = h + 0.45;
      const gap = Math.min(1.4, w / 3); // opening for the steps
      const sideLen = w / 2 - gap / 2;
      const parts: Part[] = [box([w, deck, d], [0, deck / 2, 0], C.white), box([w + 0.02, 0.04, d + 0.02], [0, deck - 0.02, 0], "#9c9a94", "paint")];
      // Steps down in front of the opening.
      parts.push(box([gap, deck * 0.66, 0.3], [0, (deck * 0.66) / 2, front + 0.15], "#9c9a94", "paint"), box([gap, deck * 0.33, 0.3], [0, (deck * 0.33) / 2, front + 0.45], "#9c9a94", "paint"));
      // Railings: front (both sides of the steps) and the two ends.
      parts.push(...railingParts(sideLen, deck, front - 0.06, -w / 2 + sideLen / 2, C.white), ...railingParts(sideLen, deck, front - 0.06, w / 2 - sideLen / 2, C.white));
      parts.push(...railingAlongZ(d - 0.12, deck, -w / 2 + 0.04), ...railingAlongZ(d - 0.12, deck, w / 2 - 0.04));
      // Posts holding up the roof: at the ends and about every 2.5 m.
      // (None in the opening for the steps: a post goes either side of it instead.)
      const posts = Math.max(2, Math.round(w / 2.5) + 1);
      const xs = [-gap / 2 - 0.07, gap / 2 + 0.07];
      for (let i = 0; i < posts; i++) {
        const x = -w / 2 + 0.08 + ((w - 0.16) * i) / (posts - 1);
        if (Math.abs(x) > gap / 2 + 0.6) xs.push(x);
      }
      for (const x of xs) parts.push(box([0.14, roofFront - deck, 0.14], [x, deck + (roofFront - deck) / 2, front - 0.08], C.white, "paint"));
      // Beam along the front under the roof.
      parts.push(box([w, 0.18, 0.16], [0, roofFront - 0.09, front - 0.08], C.white, "paint"));
      // Shed roof from the wall down to the front, overhanging 25 cm.
      const run = d + 0.25;
      const slope = (roofBack - roofFront) / d;
      const angle = Math.atan(slope);
      const len = run / Math.cos(angle);
      const midZ = back + run / 2;
      // No overhang at the ends, so the roof stops flush against a wall or garage beside it.
      parts.push({ kind: "box", size: [w, 0.08, len], at: [0, roofBack - (run / 2) * slope + 0.05, midZ], color: OUTSIDE.roof, tilt: angle, finish: "shingle" });
      return parts;
    },
  },
  {
    type: "chimney",
    label: "Chimney",
    group: "Other",
    w: 0.7,
    d: 0.6,
    icon: "flame",
    markerY: (h) => h,
    // Tall enough to clear a two-storey roof; place it on the ground floor.
    parts: (w, d, h) => {
      const top = 2 * (h + 0.2) + 2.2;
      return [box([w, top, d], [0, top / 2, 0], OUTSIDE.siding, "siding"), box([w + 0.1, 0.12, d + 0.1], [0, top + 0.06, 0], OUTSIDE.trim, "matte")];
    },
  },
  {
    type: "chimney_low",
    label: "Chimney (one storey)",
    group: "Other",
    w: 1.0,
    d: 0.6,
    icon: "flame",
    markerY: (h) => h,
    // For a fireplace under a one-storey roof: rises about 3 m above the ceiling.
    parts: (w, d, h) => {
      const top = h + 0.2 + 3.0;
      return [box([w, top, d], [0, top / 2, 0], OUTSIDE.siding, "siding"), box([w + 0.1, 0.12, d + 0.1], [0, top + 0.06, 0], OUTSIDE.trim, "matte")];
    },
  },
  { type: "plant", label: "Plant", group: "Other", w: 0.45, d: 0.45, icon: "sun", markerY: () => 1.1, parts: (w) => [cyl(w * 0.35, 0.4, [0, 0.2, 0], C.terracotta, w * 0.28, 18), cyl(w * 0.5, 0.7, [0, 0.75, 0], C.green, w * 0.15, 10)] },
  { type: "car", label: "Car", group: "Other", w: 1.85, d: 4.6, icon: "garage", markerY: () => 1.5, parts: car("#6d7b8f") },
  { type: "box", label: "Box / cabinet", group: "Other", w: 1.0, d: 0.6, icon: "cube", markerY: () => 1.0, parts: cabinet(0.9, C.grey) },
];

export const CATALOG_BY_TYPE: Record<string, CatalogItem> = Object.fromEntries(CATALOG.map((c) => [c.type, c]));

export const CATALOG_GROUPS = ["Living", "Bedroom", "Dining & office", "Kitchen", "Bathroom", "Lights & devices", "Other"] as const;

/** How a floor finish is drawn: on the plan as an SVG pattern, in 3D as a generated texture. */
export type FloorPattern = "planks" | "herringbone" | "tiles" | "checker" | "marble" | "carpet" | "pavers" | "plain";

export interface FloorFinish {
  id: string;
  label: string;
  group: "Wood" | "Tile & stone" | "Carpet" | "Other";
  color: string;
  /** Second colour: plank seams, grout, checker squares, marble veins. */
  line: string;
  pattern: FloorPattern;
  /** Size of one repeat of the pattern, in meters. */
  size: number;
}

/** Floor finishes for rooms. The ids must match the server's FLOORS list. */
export const FLOORS: FloorFinish[] = [
  { id: "oak", label: "Oak", group: "Wood", color: "#c49a6c", line: "#a87f55", pattern: "planks", size: 1.2 },
  { id: "maple", label: "Maple", group: "Wood", color: "#e0c393", line: "#c7a979", pattern: "planks", size: 1.2 },
  { id: "walnut", label: "Walnut", group: "Wood", color: "#6f4e37", line: "#583d2a", pattern: "planks", size: 1.2 },
  { id: "gray_wood", label: "Gray wood", group: "Wood", color: "#a39d94", line: "#8a847b", pattern: "planks", size: 1.2 },
  { id: "whitewash", label: "Whitewashed", group: "Wood", color: "#e6e0d6", line: "#cdc5b8", pattern: "planks", size: 1.2 },
  { id: "herringbone", label: "Herringbone", group: "Wood", color: "#b88a5c", line: "#94693f", pattern: "herringbone", size: 0.6 },
  { id: "tile", label: "Light tile", group: "Tile & stone", color: "#dedad2", line: "#bdb8ae", pattern: "tiles", size: 0.6 },
  { id: "slate", label: "Dark tile", group: "Tile & stone", color: "#5d6470", line: "#474d57", pattern: "tiles", size: 0.6 },
  { id: "checker", label: "Checkered", group: "Tile & stone", color: "#eeeeea", line: "#2f3237", pattern: "checker", size: 0.6 },
  { id: "terracotta", label: "Terracotta", group: "Tile & stone", color: "#b8673f", line: "#93502f", pattern: "tiles", size: 0.4 },
  { id: "marble", label: "Marble", group: "Tile & stone", color: "#eceae6", line: "#b9b7b3", pattern: "marble", size: 1.2 },
  { id: "carpet", label: "Beige carpet", group: "Carpet", color: "#bdb3a5", line: "#aaa092", pattern: "carpet", size: 0.4 },
  { id: "carpet_blue", label: "Blue carpet", group: "Carpet", color: "#7286a8", line: "#62759a", pattern: "carpet", size: 0.4 },
  { id: "carpet_gray", label: "Gray carpet", group: "Carpet", color: "#8d9096", line: "#7c7f85", pattern: "carpet", size: 0.4 },
  { id: "concrete", label: "Concrete", group: "Other", color: "#a7a9ac", line: "#96989b", pattern: "plain", size: 1 },
  { id: "deck", label: "Deck", group: "Other", color: "#9b7653", line: "#6e5139", pattern: "planks", size: 0.8 },
  { id: "pavers", label: "Patio pavers", group: "Other", color: "#b9ab98", line: "#8f8372", pattern: "pavers", size: 0.6 },
  { id: "grass", label: "Grass", group: "Other", color: "#6e9b4f", line: "#5e8a42", pattern: "carpet", size: 0.5 },
];
export const FLOOR_BY_ID: Record<string, FloorFinish> = Object.fromEntries(FLOORS.map((f) => [f.id, f]));
