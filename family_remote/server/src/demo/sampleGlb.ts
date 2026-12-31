import { Document, NodeIO } from "@gltf-transform/core";

/** Where the mock devices sit in the demo house (model coordinates, meters). */
export const DEMO_MARKERS: { entity_id: string; position: [number, number, number] }[] = [
  { entity_id: "light.living_room_lamp", position: [-3.4, 1.2, 1.9] },
  { entity_id: "light.ceiling", position: [-2, 2.2, 0] },
  { entity_id: "light.bedroom", position: [1.5, 2.2, -1.2] },
  { entity_id: "fan.bedroom_fan", position: [1.5, 2.2, 1.2] },
  { entity_id: "light.kitchen", position: [-2.8, 2.2, -1.6] },
  { entity_id: "switch.coffee_maker", position: [-3.7, 0.9, -0.4] },
  { entity_id: "climate.thermostat", position: [-0.15, 1.4, -0.4] },
];

/**
 * A tiny two-room "house" (floor slabs + walls + ceiling) as a GLB, for tests and the dev demo.
 * Units are meters, Y up — the same as a RoomPlan/LiDAR scan export.
 */
export async function makeSampleGlb(): Promise<Buffer> {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene("House");
  const mats = {
    floor: doc.createMaterial("Floor").setBaseColorFactor([0.78, 0.66, 0.5, 1]),
    wall: doc.createMaterial("Wall").setBaseColorFactor([0.93, 0.92, 0.89, 1]),
    ceiling: doc.createMaterial("Ceiling").setBaseColorFactor([0.95, 0.95, 0.95, 1]),
    sofa: doc.createMaterial("Sofa").setBaseColorFactor([0.3, 0.45, 0.7, 1]),
    bed: doc.createMaterial("Bed").setBaseColorFactor([0.85, 0.5, 0.45, 1]),
  };

  const box = (name: string, mat: keyof typeof mats, [cx, cy, cz]: number[], [sx, sy, sz]: number[]) => {
    const [x0, x1, y0, y1, z0, z1] = [cx! - sx! / 2, cx! + sx! / 2, cy! - sy! / 2, cy! + sy! / 2, cz! - sz! / 2, cz! + sz! / 2];
    // 6 faces x 4 verts with flat normals
    const faces: [number[][], number[]][] = [
      [[[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]], [1, 0, 0]],
      [[[x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [x0, y0, z0]], [-1, 0, 0]],
      [[[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]], [0, 1, 0]],
      [[[x0, y0, z1], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1]], [0, -1, 0]],
      [[[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1]],
      [[[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], [0, 0, -1]],
    ];
    const pos: number[] = [];
    const nrm: number[] = [];
    const idx: number[] = [];
    faces.forEach(([verts, n], f) => {
      verts.forEach((v) => { pos.push(...v); nrm.push(...n); });
      const b = f * 4;
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    });
    const prim = doc
      .createPrimitive()
      .setAttribute("POSITION", doc.createAccessor().setType("VEC3").setArray(new Float32Array(pos)).setBuffer(buffer))
      .setAttribute("NORMAL", doc.createAccessor().setType("VEC3").setArray(new Float32Array(nrm)).setBuffer(buffer))
      .setIndices(doc.createAccessor().setType("SCALAR").setArray(new Uint16Array(idx)).setBuffer(buffer))
      .setMaterial(mats[mat]);
    scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim)));
  };

  const H = 2.6; // wall height
  const T = 0.1; // wall thickness
  // Floor: living room (x -4..0) + bedroom (x 0..3), z -2.5..2.5
  box("Floor", "floor", [-0.5, -0.05, 0], [7, 0.1, 5]);
  box("Wall_North", "wall", [-0.5, H / 2, -2.5], [7, H, T]);
  box("Wall_South", "wall", [-0.5, H / 2, 2.5], [7, H, T]);
  box("Wall_West", "wall", [-4, H / 2, 0], [T, H, 5]);
  box("Wall_East", "wall", [3, H / 2, 0], [T, H, 5]);
  box("Wall_Middle_A", "wall", [0, H / 2, -1.6], [T, H, 1.8]);
  box("Wall_Middle_B", "wall", [0, H / 2, 1.6], [T, H, 1.8]);
  box("Ceiling", "ceiling", [-0.5, H + 0.05, 0], [7, 0.1, 5]);
  box("Sofa", "sofa", [-2, 0.4, 1.7], [2.2, 0.8, 0.9]);
  box("Bed", "bed", [1.6, 0.3, 0], [1.6, 0.6, 2.1]);

  return Buffer.from(await new NodeIO().writeBinary(doc));
}
