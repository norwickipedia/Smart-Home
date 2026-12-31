import { Mesh, Vector3 } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { planFromScan, type ScanImportResult, type ScanMesh } from "./scanImport";

/** Read a .glb room scan in the browser and convert it into a design. */
export async function readScanFile(file: File): Promise<ScanImportResult> {
  if (file.size > 80 * 1024 * 1024) throw new Error("That scan is too big (over 80 MB)");
  const buf = await file.arrayBuffer();
  const gltf = await new Promise<{ scene: import("three").Group }>((resolve, reject) =>
    new GLTFLoader().parse(buf, "", (g) => resolve(g as never), (err) => reject(new Error(`Couldn't read that file as a 3D scan: ${(err as { message?: string })?.message ?? String(err)}`))),
  );
  gltf.scene.updateMatrixWorld(true);
  const meshes: ScanMesh[] = [];
  const v = new Vector3();
  gltf.scene.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    const pos = o.geometry.getAttribute("position");
    if (!pos) return;
    const out = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      out[i * 3] = v.x;
      out[i * 3 + 1] = v.y;
      out[i * 3 + 2] = v.z;
    }
    // Multi-part objects become a group of meshes: use the group's (node's) name.
    const name = o.name && !/^mesh/i.test(o.name) ? o.name : o.parent?.name || o.name;
    meshes.push({ name, positions: out, indices: o.geometry.index?.array ?? null });
  });
  return planFromScan(meshes);
}
