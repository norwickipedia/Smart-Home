import { Html, OrbitControls, useGLTF } from "@react-three/drei";
import { useThree, type ThreeEvent } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { Box3, DoubleSide, Group, Mesh, MeshStandardMaterial, PerspectiveCamera, Plane, Vector3, type Material } from "three";
import type { HouseConfig, HousePlan, Vec3 } from "../../api";
import { buildPlanScene } from "./planScene";

export interface ModelBounds {
  min: Vec3;
  max: Vec3;
  height: number;
  radius: number;
}

/**
 * Loads the scanned house and turns it into a "dollhouse": the model is centered on the floor,
 * everything above the cut-away height is clipped off (walls are cut, ceilings disappear), and
 * the camera orbits at a tilted, Sims-like angle.
 *
 * Marker positions are stored in the model's own coordinates, so rotating the model later
 * doesn't break them.
 */
interface DollhouseProps {
  config: HouseConfig;
  cutaway: number;
  onBounds: (b: ModelBounds) => void;
  onSurfaceTap?: (localPoint: Vec3) => void;
  children?: ReactNode;
}

/** A LiDAR scan (or any .glb) uploaded to the Pi. */
export function HouseModel({ url, ...rest }: DollhouseProps & { url: string }) {
  const gltf = useGLTF(url);
  return <DollhouseModel source={gltf.scene} {...rest} />;
}

/** A house drawn in the home designer. */
export function PlanHouseModel({ plan, ...rest }: DollhouseProps & { plan: HousePlan }) {
  const source = useMemo(() => buildPlanScene(plan), [plan]);
  return <DollhouseModel source={source} {...rest} />;
}

function DollhouseModel({ source, config, cutaway, onBounds, onSurfaceTap, children }: DollhouseProps & { source: Group }) {
  const invalidate = useThree((s) => s.invalidate);
  const inner = useRef<Group>(null);
  const plane = useMemo(() => new Plane(new Vector3(0, -1, 0), 100), []);

  const scene = useMemo(() => {
    const s = source.clone(true);
    s.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh) return;
      const toStd = (m: Material) => {
        const c = m.clone() as MeshStandardMaterial;
        c.side = DoubleSide; // scans are often single-sided; cut walls should still look solid
        c.clippingPlanes = [plane];
        c.clipShadows = true;
        // RoomPlan-style exports are often stark white; tone them down slightly so glow reads.
        if ((c as any).color && c.color.getHSL({ h: 0, s: 0, l: 0 }).l > 0.92) c.color.multiplyScalar(0.9);
        return c;
      };
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(toStd) : toStd(mesh.material);
      mesh.castShadow = false;
      mesh.receiveShadow = true;
    });
    return s;
  }, [source, plane]);

  const box = useMemo(() => new Box3().setFromObject(scene), [scene]);
  const center = useMemo(() => box.getCenter(new Vector3()), [box]);

  useLayoutEffect(() => {
    const size = box.getSize(new Vector3());
    onBounds({
      min: box.min.toArray() as Vec3,
      max: box.max.toArray() as Vec3,
      height: size.y,
      radius: Math.max(size.x, size.z) / 2,
    });
  }, [box, onBounds]);

  useEffect(() => {
    plane.constant = cutaway; // keep y < cutaway (world space, floor at 0)
    invalidate();
  }, [cutaway, plane, invalidate]);

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    if (!onSurfaceTap || !inner.current || e.delta > 6) return; // ignore drags (orbiting)
    // Ignore hits on clipped-away geometry.
    const hit = e.intersections.find((i) => i.point.y <= cutaway + 0.01);
    if (!hit) return;
    e.stopPropagation();
    const p = hit.point.clone();
    // Lift the marker slightly off the surface it was placed on.
    if (hit.face) p.add(hit.face.normal.clone().transformDirection(hit.object.matrixWorld).multiplyScalar(0.12));
    const local = inner.current.worldToLocal(p);
    onSurfaceTap(local.toArray().map((n) => Math.round(n * 1000) / 1000) as Vec3);
  };

  return (
    <group rotation-y={(config.rotationY * Math.PI) / 180}>
      <group ref={inner} position={[-center.x, -box.min.y, -center.z]}>
        <primitive object={scene} onClick={handleClick} />
        {children}
      </group>
    </group>
  );
}

/** Camera rig limited to a tilted dollhouse orbit. */
export function DollhouseControls({ bounds, saved, controlsRef }: { bounds: ModelBounds | null; saved: HouseConfig["camera"]; controlsRef: React.MutableRefObject<any> }) {
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const size = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);
  const r = Math.max(bounds?.radius ?? 5, 2);
  // Distance that fits the whole house in the narrower screen dimension (phones are portrait).
  const vfov = (camera.fov * Math.PI) / 180;
  const hfov = 2 * Math.atan(Math.tan(vfov / 2) * (size.width / size.height));
  const fit = (r * 1.3) / Math.tan(Math.min(vfov, hfov) / 2);

  useEffect(() => {
    if (!bounds) return;
    if (saved) {
      camera.position.set(...saved.position);
      controlsRef.current?.target.set(...saved.target);
    } else {
      // Tilted ~55° down, looking from the front-right corner: the classic dollhouse angle.
      const dir = new Vector3(0.45, 1.25, 0.9).normalize();
      camera.position.copy(dir.multiplyScalar(fit));
      controlsRef.current?.target.set(0, bounds.height * 0.15, 0);
    }
    camera.near = 0.05;
    camera.far = r * 20;
    camera.updateProjectionMatrix();
    controlsRef.current?.update();
    invalidate();
  }, [bounds, saved, camera, fit, controlsRef, invalidate]);

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enableDamping={false}
      minPolarAngle={0.15}
      maxPolarAngle={1.2}
      minDistance={r * 0.4}
      maxDistance={Math.max(fit * 1.8, r * 4)}
      screenSpacePanning={false}
    />
  );
}

export function Lighting() {
  return (
    <>
      <hemisphereLight args={["#ffffff", "#9aa4b5", 1.4]} />
      <directionalLight position={[6, 12, 4]} intensity={1.3} />
      <directionalLight position={[-8, 6, -6]} intensity={0.35} />
    </>
  );
}

/** A floating DOM marker anchored to a point in the model. */
export function MarkerAnchor({ position, children }: { position: Vec3; children: ReactNode }) {
  return (
    <Html position={position} center zIndexRange={[20, 0]} style={{ pointerEvents: "auto" }}>
      {children}
    </Html>
  );
}
