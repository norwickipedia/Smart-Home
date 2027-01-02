import { BufferGeometry, CanvasTexture, CylinderGeometry, BoxGeometry, ExtrudeGeometry, MeshStandardMaterial, RepeatWrapping, Shape, SRGBColorSpace } from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type { Finish, Part } from "./catalog";

/*
 * Surface finishes for furniture: wood grain and woven fabric are small grayscale pictures drawn once
 * and tinted by each part's colour; metal, gloss and paint are shiny; glass is see-through and dark.
 */

const textures = new Map<string, CanvasTexture | null>();

/** A seeded random number generator, so the textures look the same every time. */
function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function makeTexture(name: string, draw: (ctx: CanvasRenderingContext2D, px: number) => void): CanvasTexture | null {
  if (textures.has(name)) return textures.get(name)!;
  if (typeof document === "undefined") return null;
  const px = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = px;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    textures.set(name, null);
    return null;
  }
  draw(ctx, px);
  const tex = new CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;
  textures.set(name, tex);
  return tex;
}

/** Long, slightly wavy grain lines running left to right, with the odd darker streak. */
function woodTexture() {
  return makeTexture("wood", (ctx, px) => {
    const r = rng(7);
    ctx.fillStyle = "#f2f2f2";
    ctx.fillRect(0, 0, px, px);
    for (let i = 0; i < 70; i++) {
      const y = r() * px;
      const shade = Math.floor(185 + r() * 55);
      ctx.strokeStyle = `rgb(${shade},${shade},${shade})`;
      ctx.globalAlpha = 0.35 + r() * 0.5;
      ctx.lineWidth = 0.6 + r() * 2.4;
      const amp = 1 + r() * 3;
      const freq = 1 + Math.floor(r() * 3);
      const phase = r() * Math.PI * 2;
      ctx.beginPath();
      for (let x = 0; x <= px; x += 4) {
        const yy = y + Math.sin((x / px) * Math.PI * 2 * freq + phase) * amp;
        if (x === 0) ctx.moveTo(x, yy);
        else ctx.lineTo(x, yy);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  });
}

/** A fine over-under weave with a little speckle. */
function fabricTexture() {
  return makeTexture("fabric", (ctx, px) => {
    const r = rng(11);
    ctx.fillStyle = "#ececec";
    ctx.fillRect(0, 0, px, px);
    const step = 4;
    for (let y = 0; y < px; y += step) {
      for (let x = 0; x < px; x += step) {
        const over = ((x + y) / step) % 2 === 0;
        const v = Math.floor((over ? 236 : 212) + r() * 14);
        ctx.fillStyle = `rgb(${v},${v},${v})`;
        ctx.fillRect(x, y, step, step);
      }
    }
    for (let i = 0; i < 900; i++) {
      const v = Math.floor(190 + r() * 60);
      ctx.fillStyle = `rgba(${v},${v},${v},0.5)`;
      ctx.fillRect(r() * px, r() * px, 1, 1);
    }
  });
}

/** Horizontal lap siding: 8 boards, each with a shadow line along its bottom edge. */
function sidingTexture() {
  return makeTexture("siding", (ctx, px) => {
    const r = rng(5);
    ctx.fillStyle = "#f4f4f4";
    ctx.fillRect(0, 0, px, px);
    const board = px / 8;
    for (let i = 0; i < 8; i++) {
      const y = i * board;
      const g = ctx.createLinearGradient(0, y, 0, y + board);
      g.addColorStop(0, "#fbfbfb");
      g.addColorStop(0.85, "#e9e9e9");
      g.addColorStop(1, "#bdbdbd");
      ctx.fillStyle = g;
      ctx.fillRect(0, y, px, board);
      for (let k = 0; k < 40; k++) {
        const v = Math.floor(225 + r() * 25);
        ctx.fillStyle = `rgba(${v},${v},${v},0.35)`;
        ctx.fillRect(r() * px, y + r() * board, 6 + r() * 20, 1);
      }
    }
  });
}

/** Asphalt shingles: rows of tabs, each row shifted by half a tab, with grainy colour variation. */
function shingleTexture() {
  return makeTexture("shingle", (ctx, px) => {
    const r = rng(3);
    ctx.fillStyle = "#d8d8d8";
    ctx.fillRect(0, 0, px, px);
    const rows = 8;
    const rowH = px / rows;
    const tab = px / 6;
    for (let i = 0; i < rows; i++) {
      const y = i * rowH;
      const shift = i % 2 ? tab / 2 : 0;
      for (let x = -tab; x < px + tab; x += tab) {
        const v = Math.floor(190 + r() * 50);
        ctx.fillStyle = `rgb(${v},${v},${v})`;
        ctx.fillRect(x + shift + 1, y, tab - 2, rowH - 2);
      }
      ctx.fillStyle = "rgba(60,60,60,0.55)";
      ctx.fillRect(0, y + rowH - 2, px, 2);
    }
    for (let k = 0; k < 4000; k++) {
      const v = Math.floor(120 + r() * 135);
      ctx.fillStyle = `rgba(${v},${v},${v},0.35)`;
      ctx.fillRect(r() * px, r() * px, 1, 1);
    }
  });
}

/** How big one copy of each texture is, in meters. */
const TEXTURE_SIZE: Partial<Record<Finish, number>> = { wood: 0.6, fabric: 0.25, siding: 1.2, shingle: 1.6 };

const materials = new Map<string, MeshStandardMaterial>();

export function partMaterial(color: string, finish: Finish = "matte"): MeshStandardMaterial {
  const key = `${color}|${finish}`;
  const cached = materials.get(key);
  if (cached) return cached;
  let m: MeshStandardMaterial;
  switch (finish) {
    case "wood":
      m = new MeshStandardMaterial({ color, roughness: 0.6, metalness: 0, map: woodTexture() });
      break;
    case "fabric":
      m = new MeshStandardMaterial({ color, roughness: 0.95, metalness: 0, map: fabricTexture() });
      break;
    case "metal":
      m = new MeshStandardMaterial({ color, roughness: 0.3, metalness: 0.75 });
      break;
    case "gloss":
      m = new MeshStandardMaterial({ color, roughness: 0.2, metalness: 0.1 });
      break;
    case "paint":
      m = new MeshStandardMaterial({ color, roughness: 0.28, metalness: 0.45 });
      break;
    case "glass":
      m = new MeshStandardMaterial({ color, roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.82 });
      break;
    case "siding":
      m = new MeshStandardMaterial({ color, roughness: 0.7, metalness: 0, map: sidingTexture() });
      break;
    case "shingle":
      m = new MeshStandardMaterial({ color, roughness: 0.95, metalness: 0, map: shingleTexture() });
      break;
    case "light":
      m = new MeshStandardMaterial({ color, roughness: 0.4, emissive: color, emissiveIntensity: 0.6 });
      break;
    default:
      m = new MeshStandardMaterial({ color, roughness: 0.75, metalness: 0 });
  }
  materials.set(key, m);
  return m;
}

/**
 * Texture coordinates in meters, projected from whichever side each face points to, so grain and weave
 * keep the same size on big and small pieces and never stretch.
 */
export function metricUVs(geo: BufferGeometry, size: number) {
  geo.computeVertexNormals();
  const pos = geo.getAttribute("position");
  const nor = geo.getAttribute("normal");
  const uv = geo.getAttribute("uv");
  if (!pos || !nor || !uv) return;
  for (let i = 0; i < pos.count; i++) {
    const ax = Math.abs(nor.getX(i));
    const ay = Math.abs(nor.getY(i));
    const az = Math.abs(nor.getZ(i));
    let u: number;
    let v: number;
    if (ay >= ax && ay >= az) (u = pos.getX(i)), (v = pos.getZ(i));
    else if (ax >= az) (u = pos.getZ(i)), (v = pos.getY(i));
    else (u = pos.getX(i)), (v = pos.getY(i));
    uv.setXY(i, u / size, v / size);
  }
  uv.needsUpdate = true;
}

export function partGeometry(p: Part): BufferGeometry {
  let geo: BufferGeometry;
  if (p.kind === "box") {
    const [w, h, d] = p.size;
    const r = p.round ? Math.min(p.round, Math.min(w, h, d) / 2 - 0.001) : 0;
    geo = r > 0.002 ? new RoundedBoxGeometry(w, h, d, 3, r) : new BoxGeometry(w, h, d);
  } else if (p.kind === "prism") {
    // A triangle (the gable end) across the depth, rising to a ridge along the width.
    const shape = new Shape();
    shape.moveTo(-p.d / 2, 0);
    shape.lineTo(p.d / 2, 0);
    shape.lineTo(0, p.rise);
    shape.closePath();
    geo = new ExtrudeGeometry(shape, { depth: p.w, bevelEnabled: false });
    geo.translate(0, 0, -p.w / 2);
    geo.rotateY(Math.PI / 2); // extrusion along x; the triangle's width runs along z
  } else {
    geo = new CylinderGeometry(p.r, p.r2 ?? p.r, p.h, p.seg ?? 14);
    if (p.axis === "x") geo.rotateZ(Math.PI / 2);
    else if (p.axis === "z") geo.rotateX(Math.PI / 2);
  }
  const size = p.finish ? TEXTURE_SIZE[p.finish] : undefined;
  if (size) metricUVs(geo, size);
  return geo;
}
