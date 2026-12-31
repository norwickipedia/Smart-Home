import { existsSync, statSync, writeFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { dedup, meshopt, prune, simplify, weld } from "@gltf-transform/functions";
import { MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";
import { JsonStore } from "../store.js";
import { EMPTY_PLAN, type HousePlan, validatePlan } from "./plan.js";

export type Vec3 = [number, number, number];

export interface Marker {
  entity_id: string;
  position: Vec3;
}

export interface HouseConfig {
  markers: Marker[];
  camera: { position: Vec3; target: Vec3 } | null;
  /** Hide geometry above this height (meters, model space) for the dollhouse cut-away. null = auto. */
  cutaway: number | null;
  /** Rotate the scan so rooms line up with the screen (degrees around Y). */
  rotationY: number;
}

export const EMPTY_HOUSE: HouseConfig = { markers: [], camera: null, cutaway: null, rotationY: 0 };
export const MAX_MODEL_BYTES = 50 * 1024 * 1024;

const isVec3 = (v: unknown): v is Vec3 =>
  Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === "number" && Number.isFinite(n) && Math.abs(n) < 10_000);

export class HouseConfigError extends Error {}

/** Validate an untrusted house.json from the phone. */
export function validateHouseConfig(input: unknown): HouseConfig {
  if (!input || typeof input !== "object") throw new HouseConfigError("expected an object");
  const o = input as Record<string, unknown>;
  const markersIn = o.markers ?? [];
  if (!Array.isArray(markersIn) || markersIn.length > 500) throw new HouseConfigError("markers must be a list (max 500)");
  const seen = new Set<string>();
  const markers: Marker[] = [];
  for (const m of markersIn) {
    const mm = m as Record<string, unknown>;
    if (typeof mm?.entity_id !== "string" || !/^[a-z_]+\.[a-z0-9_]+$/.test(mm.entity_id)) throw new HouseConfigError("bad entity_id");
    if (!isVec3(mm.position)) throw new HouseConfigError(`bad position for ${mm.entity_id}`);
    if (seen.has(mm.entity_id)) continue;
    seen.add(mm.entity_id);
    markers.push({ entity_id: mm.entity_id, position: mm.position });
  }
  let camera: HouseConfig["camera"] = null;
  if (o.camera != null) {
    const c = o.camera as Record<string, unknown>;
    if (!isVec3(c.position) || !isVec3(c.target)) throw new HouseConfigError("bad camera");
    camera = { position: c.position, target: c.target };
  }
  const cutaway = o.cutaway == null ? null : Number(o.cutaway);
  if (cutaway !== null && !Number.isFinite(cutaway)) throw new HouseConfigError("bad cutaway");
  const rotationY = Number(o.rotationY ?? 0);
  if (!Number.isFinite(rotationY)) throw new HouseConfigError("bad rotationY");
  return { markers, camera, cutaway, rotationY: ((rotationY % 360) + 360) % 360 };
}

export function isGlb(buf: Buffer): boolean {
  return buf.length > 12 && buf.toString("ascii", 0, 4) === "glTF";
}

/**
 * Shrink a LiDAR scan so it stays smooth in iPhone Safari: merge duplicate data,
 * simplify dense meshes, and apply meshopt compression (decoded by three.js on the phone).
 */
export async function optimizeGlb(input: Buffer): Promise<Buffer> {
  await MeshoptEncoder.ready;
  await MeshoptSimplifier.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.encoder": MeshoptEncoder });
  const doc = await io.readBinary(new Uint8Array(input));
  await doc.transform(
    dedup(),
    prune(),
    weld(),
    simplify({ simplifier: MeshoptSimplifier, ratio: 0.5, error: 0.002 }),
    meshopt({ encoder: MeshoptEncoder, level: "medium" }),
  );
  return Buffer.from(await io.writeBinary(doc));
}

export class House {
  private store: JsonStore<HouseConfig>;
  private planStore: JsonStore<HousePlan>;
  readonly modelPath: string;

  constructor(private dataDir: string) {
    this.store = new JsonStore<HouseConfig>(dataDir, "house.json", EMPTY_HOUSE);
    this.planStore = new JsonStore<HousePlan>(dataDir, "house-plan.json", EMPTY_PLAN);
    this.modelPath = join(dataDir, "house.glb");
  }

  /** The house drawn in the home designer (empty until someone designs one). */
  plan(): HousePlan {
    // Older saved designs (rectangle rooms) are upgraded on read.
    try {
      return validatePlan(this.planStore.get());
    } catch {
      return EMPTY_PLAN;
    }
  }

  setPlan(input: unknown): HousePlan {
    const p = validatePlan(input);
    this.planStore.set(p);
    return p;
  }

  clearPlan() {
    this.planStore.set(EMPTY_PLAN);
  }

  config(): HouseConfig {
    return { ...EMPTY_HOUSE, ...this.store.get() };
  }

  setConfig(input: unknown): HouseConfig {
    const c = validateHouseConfig(input);
    this.store.set(c);
    return c;
  }

  modelInfo(): { present: boolean; bytes: number; updatedAt: string | null } {
    if (!existsSync(this.modelPath)) return { present: false, bytes: 0, updatedAt: null };
    const st = statSync(this.modelPath);
    return { present: true, bytes: st.size, updatedAt: st.mtime.toISOString() };
  }

  async saveModel(buf: Buffer): Promise<{ bytes: number; optimized: boolean; originalBytes: number }> {
    if (!isGlb(buf)) throw new HouseConfigError("That isn't a .glb file. Export your scan as GLB (see the setup guide).");
    let out = buf;
    let optimized = false;
    try {
      out = await optimizeGlb(buf);
      optimized = true;
    } catch (err) {
      console.warn("[house] optimization failed, storing the original:", (err as Error).message);
    }
    const tmp = `${this.modelPath}.tmp`;
    writeFileSync(tmp, out);
    renameSync(tmp, this.modelPath);
    return { bytes: out.length, optimized, originalBytes: buf.length };
  }

  deleteModel() {
    rmSync(this.modelPath, { force: true });
  }
}
