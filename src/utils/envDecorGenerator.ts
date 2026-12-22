import * as THREE from 'three';
import { StageEnvDecor } from '../types';
import { OsmMapSnapshot, pointInPolygon } from './osmMapScene';
import { StudioPalette } from './studio3dScene';

export interface EnvDecorInstance {
  id: string;
  kind: 'tree-green' | 'tree-ginkgo' | 'tree-sakura' | 'street-lamp';
  x: number; // Three.js local X (= eastM in OSM mode)
  z: number; // Three.js local Z (= -northM in OSM mode)
  scale: number;
  rotationY: number;
}

function deterministicHash01(seedStr: string): number {
  let h = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

function pointToSegmentDist(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

function isInsideOrNearAnyBuilding(
  eastM: number,
  northM: number,
  buildings: OsmMapSnapshot['buildings'],
  marginM: number
): boolean {
  for (const b of buildings) {
    if (b.points.length < 3) continue;
    if (pointInPolygon(eastM, northM, b.points)) return true;
    if (marginM > 0) {
      for (let i = 0; i < b.points.length; i++) {
        const p1 = b.points[i];
        const p2 = b.points[(i + 1) % b.points.length];
        if (pointToSegmentDist(eastM, northM, p1[0], p1[1], p2[0], p2[1]) < marginM) {
          return true;
        }
      }
    }
  }
  return false;
}

function isOnOrNearAnyRoad(
  eastM: number,
  northM: number,
  roads: OsmMapSnapshot['roads'],
  marginM: number
): boolean {
  for (const r of roads) {
    const halfW = r.widthM / 2 + marginM;
    for (let i = 0; i < r.points.length - 1; i++) {
      const [x1, y1] = r.points[i];
      const [x2, y2] = r.points[i + 1];
      if (pointToSegmentDist(eastM, northM, x1, y1, x2, y2) < halfW) {
        return true;
      }
    }
  }
  return false;
}

function isInsideAnyWater(
  eastM: number,
  northM: number,
  waters: OsmMapSnapshot['waters']
): boolean {
  for (const w of waters) {
    if (w.points.length >= 3 && pointInPolygon(eastM, northM, w.points)) {
      return true;
    }
    if (w.points.length >= 2) {
      for (let i = 0; i < w.points.length - 1; i++) {
        const [x1, y1] = w.points[i];
        const [x2, y2] = w.points[i + 1];
        if (pointToSegmentDist(eastM, northM, x1, y1, x2, y2) < 2.2) {
          return true;
        }
      }
    }
  }
  return false;
}

export function generateEnvDecorForOsm(
  snapshot: OsmMapSnapshot,
  decor?: StageEnvDecor
): EnvDecorInstance[] {
  if (!decor || (!decor.avenueTrees && !decor.avenueLamps && !decor.forestFill)) {
    return [];
  }

  const removedSet = new Set(decor.removedItemIds || []);
  const results: EnvDecorInstance[] = [];
  const placedAvenueTrees: Array<{ e: number; n: number }> = [];

  // 1. 道の両脇に並木（緑 / イチョウ / 桜）
  if (decor.avenueTrees) {
    const treeKind: EnvDecorInstance['kind'] =
      decor.avenueTrees === 'ginkgo'
        ? 'tree-ginkgo'
        : decor.avenueTrees === 'sakura'
          ? 'tree-sakura'
          : 'tree-green';

    const candidates: Array<{
      id: string;
      e: number;
      n: number;
      distOrigin: number;
      rotY: number;
      scale: number;
    }> = [];

    for (const r of snapshot.roads) {
      if (r.isSteps || r.widthM < 2.2) continue;
      const sideOffset = r.widthM / 2 + 1.35;
      const spacing = 9.5;
      const endTrim = 2.5;

      for (let segIdx = 0; segIdx < r.points.length - 1; segIdx++) {
        const [e1, n1] = r.points[segIdx];
        const [e2, n2] = r.points[segIdx + 1];
        const de = e2 - e1;
        const dn = n2 - n1;
        const len = Math.hypot(de, dn);
        if (len < endTrim * 2 + 1.0) continue;

        const dirE = de / len;
        const dirN = dn / len;
        const rightE = dirN;
        const rightN = -dirE;

        let stepIdx = 0;
        for (let s = endTrim; s <= len - endTrim; s += spacing) {
          for (const side of [-1, 1] as const) {
            const e = e1 + dirE * s + rightE * sideOffset * side;
            const n = n1 + dirN * s + rightN * sideOffset * side;
            const distOrigin = Math.hypot(e, n);
            if (distOrigin < 2.6 || distOrigin > 85) continue;
            const id = `av-tree-${r.id}-${segIdx}-${side < 0 ? 'L' : 'R'}-${stepIdx}`;
            const rnd = deterministicHash01(id);
            candidates.push({
              id,
              e,
              n,
              distOrigin,
              rotY: rnd * Math.PI * 2,
              scale: Number((1.25 + rnd * 0.4).toFixed(2)),
            });
          }
          stepIdx++;
        }
      }
    }

    candidates.sort((a, b) => a.distOrigin - b.distOrigin);

    for (const c of candidates) {
      if (placedAvenueTrees.length >= 64) break;
      if (isInsideOrNearAnyBuilding(c.e, c.n, snapshot.buildings, 0.6)) continue;
      if (isOnOrNearAnyRoad(c.e, c.n, snapshot.roads, 0.45)) continue;
      if (isInsideAnyWater(c.e, c.n, snapshot.waters)) continue;
      if (placedAvenueTrees.some((p) => Math.hypot(p.e - c.e, p.n - c.n) < 5.5)) {
        continue;
      }
      placedAvenueTrees.push({ e: c.e, n: c.n });
      if (!removedSet.has(c.id)) {
        results.push({
          id: c.id,
          kind: treeKind,
          x: Number(c.e.toFixed(2)),
          z: Number((-c.n).toFixed(2)),
          scale: c.scale,
          rotationY: c.rotY,
        });
      }
    }
  }

  // 2. 道の両脇に街灯
  if (decor.avenueLamps) {
    const placedLamps: Array<{ e: number; n: number }> = [];
    const candidates: Array<{
      id: string;
      e: number;
      n: number;
      distOrigin: number;
      rotY: number;
    }> = [];

    for (const r of snapshot.roads) {
      if (r.isSteps || r.widthM < 2.2) continue;
      const sideOffset = r.widthM / 2 + 0.9;
      const spacing = 14.0;
      const startOffset = 4.5;
      const endTrim = 2.5;

      for (let segIdx = 0; segIdx < r.points.length - 1; segIdx++) {
        const [e1, n1] = r.points[segIdx];
        const [e2, n2] = r.points[segIdx + 1];
        const de = e2 - e1;
        const dn = n2 - n1;
        const len = Math.hypot(de, dn);
        if (len < startOffset + endTrim) continue;

        const dirE = de / len;
        const dirN = dn / len;
        const rightE = dirN;
        const rightN = -dirE;

        let stepIdx = 0;
        for (let s = startOffset; s <= len - endTrim; s += spacing) {
          for (const side of [-1, 1] as const) {
            const e = e1 + dirE * s + rightE * sideOffset * side;
            const n = n1 + dirN * s + rightN * sideOffset * side;
            const distOrigin = Math.hypot(e, n);
            if (distOrigin < 2.4 || distOrigin > 85) continue;
            const id = `av-lamp-${r.id}-${segIdx}-${side < 0 ? 'L' : 'R'}-${stepIdx}`;
            // 道路中心側へ向く角度 (Three.js: x=e, z=-n)
            const inwardX = -rightE * side;
            const inwardZ = rightN * side;
            candidates.push({
              id,
              e,
              n,
              distOrigin,
              rotY: Math.atan2(inwardX, inwardZ),
            });
          }
          stepIdx++;
        }
      }
    }

    candidates.sort((a, b) => a.distOrigin - b.distOrigin);

    for (const c of candidates) {
      if (placedLamps.length >= 36) break;
      if (isInsideOrNearAnyBuilding(c.e, c.n, snapshot.buildings, 0.5)) continue;
      if (isOnOrNearAnyRoad(c.e, c.n, snapshot.roads, 0.3)) continue;
      if (isInsideAnyWater(c.e, c.n, snapshot.waters)) continue;
      if (placedLamps.some((p) => Math.hypot(p.e - c.e, p.n - c.n) < 7.0)) {
        continue;
      }
      placedLamps.push({ e: c.e, n: c.n });
      if (!removedSet.has(c.id)) {
        results.push({
          id: c.id,
          kind: 'street-lamp',
          x: Number(c.e.toFixed(2)),
          z: Number((-c.n).toFixed(2)),
          scale: 1.0,
          rotationY: c.rotY,
        });
      }
    }
  }

  // 3. 道路でも建物でもない空き地に森の木を敷き詰める
  if (decor.forestFill) {
    const step = 8.5;
    const maxRange = 75;
    const candidates: Array<{
      id: string;
      e: number;
      n: number;
      distOrigin: number;
      scale: number;
      rotY: number;
    }> = [];

    for (let ge = -maxRange; ge <= maxRange; ge += step) {
      for (let gn = -maxRange; gn <= maxRange; gn += step) {
        const gx = Math.round(ge);
        const gz = Math.round(gn);
        const id = `forest-${gx}_${gz}`;
        const jE = (deterministicHash01(`${id}:e`) - 0.5) * 5.6;
        const jN = (deterministicHash01(`${id}:n`) - 0.5) * 5.6;
        const e = ge + jE;
        const n = gn + jN;
        const distOrigin = Math.hypot(e, n);
        if (distOrigin < 3.2 || distOrigin > maxRange) continue;
        const rndScale = deterministicHash01(`${id}:s`);
        const rndRot = deterministicHash01(`${id}:r`);
        candidates.push({
          id,
          e,
          n,
          distOrigin,
          scale: Number((1.15 + rndScale * 0.7).toFixed(2)),
          rotY: rndRot * Math.PI * 2,
        });
      }
    }

    candidates.sort((a, b) => a.distOrigin - b.distOrigin);

    let forestCount = 0;
    for (const c of candidates) {
      if (forestCount >= 72) break;
      if (isInsideOrNearAnyBuilding(c.e, c.n, snapshot.buildings, 1.2)) continue;
      if (isOnOrNearAnyRoad(c.e, c.n, snapshot.roads, 1.5)) continue;
      if (isInsideAnyWater(c.e, c.n, snapshot.waters)) continue;
      if (placedAvenueTrees.some((p) => Math.hypot(p.e - c.e, p.n - c.n) < 3.5)) {
        continue;
      }
      forestCount++;
      if (!removedSet.has(c.id)) {
        results.push({
          id: c.id,
          kind: 'tree-green',
          x: Number(c.e.toFixed(2)),
          z: Number((-c.n).toFixed(2)),
          scale: c.scale,
          rotationY: c.rotY,
        });
      }
    }
  }

  return results;
}

export function generateEnvDecorForGenericStage(
  decor?: StageEnvDecor
): EnvDecorInstance[] {
  if (!decor || (!decor.avenueTrees && !decor.avenueLamps && !decor.forestFill)) {
    return [];
  }

  const removedSet = new Set(decor.removedItemIds || []);
  const results: EnvDecorInstance[] = [];

  if (decor.avenueTrees) {
    const treeKind: EnvDecorInstance['kind'] =
      decor.avenueTrees === 'ginkgo'
        ? 'tree-ginkgo'
        : decor.avenueTrees === 'sakura'
          ? 'tree-sakura'
          : 'tree-green';

    let idx = 0;
    for (let z = 3; z >= -24; z -= 4.8) {
      for (const side of [-1, 1] as const) {
        const id = `gen-av-tree-${side < 0 ? 'L' : 'R'}-${idx}`;
        if (!removedSet.has(id)) {
          const rnd = deterministicHash01(id);
          results.push({
            id,
            kind: treeKind,
            x: side * 3.2,
            z: Number(z.toFixed(2)),
            scale: Number((1.15 + rnd * 0.35).toFixed(2)),
            rotationY: rnd * Math.PI * 2,
          });
        }
      }
      idx++;
    }
  }

  if (decor.avenueLamps) {
    let idx = 0;
    for (let z = 1; z >= -22; z -= 6.5) {
      for (const side of [-1, 1] as const) {
        const id = `gen-av-lamp-${side < 0 ? 'L' : 'R'}-${idx}`;
        if (!removedSet.has(id)) {
          results.push({
            id,
            kind: 'street-lamp',
            x: side * 2.65,
            z: Number(z.toFixed(2)),
            scale: 1.0,
            rotationY: side < 0 ? Math.PI / 2 : -Math.PI / 2,
          });
        }
      }
      idx++;
    }
  }

  if (decor.forestFill) {
    let count = 0;
    for (let gx = -24; gx <= 24; gx += 6) {
      for (let gz = -26; gz <= 10; gz += 6) {
        if (Math.abs(gx) < 3.2) continue;
        if (count >= 36) break;
        const id = `gen-forest-${gx}_${gz}`;
        const jx = (deterministicHash01(`${id}:x`) - 0.5) * 3.2;
        const jz = (deterministicHash01(`${id}:z`) - 0.5) * 3.2;
        const x = gx + jx;
        if (Math.abs(x) < 3.2) continue;
        const z = gz + jz;
        if (Math.hypot(x, z) < 3.5) continue;
        const rndS = deterministicHash01(`${id}:s`);
        const rndR = deterministicHash01(`${id}:r`);
        count++;
        if (!removedSet.has(id)) {
          results.push({
            id,
            kind: 'tree-green',
            x: Number(x.toFixed(2)),
            z: Number(z.toFixed(2)),
            scale: Number((1.05 + rndS * 0.6).toFixed(2)),
            rotationY: rndR * Math.PI * 2,
          });
        }
      }
    }
  }

  return results;
}

function tagEnvDecorId(obj: THREE.Object3D, id: string): void {
  obj.userData.envDecorId = id;
  obj.traverse((child) => {
    child.userData.envDecorId = id;
  });
}

export function buildEnvDecorGroup(
  items: EnvDecorInstance[],
  palette: StudioPalette,
  isNight: boolean,
  sampleHeightFn?: (eastM: number, northM: number) => number
): THREE.Group {
  const group = new THREE.Group();
  if (items.length === 0) return group;

  // 共有ジオメトリ・マテリアルで軽量描画
  const trunkGeo = new THREE.CylinderGeometry(0.11, 0.17, 1.55, 6);
  const greenCrownGeo = new THREE.IcosahedronGeometry(0.95, 1);
  const ginkgoCrownLowerGeo = new THREE.ConeGeometry(0.95, 1.7, 7);
  const ginkgoCrownUpperGeo = new THREE.ConeGeometry(0.68, 1.35, 7);
  const sakuraCrownGeo = new THREE.IcosahedronGeometry(1.0, 1);

  const lampPoleGeo = new THREE.CylinderGeometry(0.045, 0.068, 3.3, 8);
  const lampArmGeo = new THREE.BoxGeometry(0.05, 0.05, 0.65);
  const lampHeadGeo = new THREE.BoxGeometry(0.18, 0.09, 0.28);

  const trunkMat = new THREE.MeshStandardMaterial({
    color: palette.trunk,
    roughness: 0.9,
    flatShading: true,
  });
  const greenMat = new THREE.MeshStandardMaterial({
    color: palette.foliage,
    roughness: 0.8,
    flatShading: true,
  });
  const ginkgoLowerMat = new THREE.MeshStandardMaterial({
    color: 0xeab308,
    roughness: 0.78,
    flatShading: true,
  });
  const ginkgoUpperMat = new THREE.MeshStandardMaterial({
    color: 0xfacc15,
    roughness: 0.74,
    flatShading: true,
  });
  const sakuraMat = new THREE.MeshStandardMaterial({
    color: 0xf9a8d4,
    roughness: 0.78,
    flatShading: true,
  });
  const lampPoleMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.55,
    metalness: 0.35,
  });
  const lampBulbMat = new THREE.MeshStandardMaterial({
    color: isNight ? 0xfef08a : 0xf1f5f9,
    emissive: isNight ? 0xfbbf24 : 0x000000,
    emissiveIntensity: isNight ? 1.15 : 0,
    roughness: 0.25,
  });

  for (const item of items) {
    const obj = new THREE.Group();
    const y = sampleHeightFn ? sampleHeightFn(item.x, -item.z) : 0;
    obj.position.set(item.x, y, item.z);
    obj.rotation.y = item.rotationY;
    obj.scale.setScalar(item.scale);

    if (item.kind === 'street-lamp') {
      const pole = new THREE.Mesh(lampPoleGeo, lampPoleMat);
      pole.position.y = 1.65;
      pole.castShadow = true;
      obj.add(pole);

      const arm = new THREE.Mesh(lampArmGeo, lampPoleMat);
      arm.position.set(0, 3.25, 0.28);
      obj.add(arm);

      const head = new THREE.Mesh(lampHeadGeo, lampBulbMat);
      head.position.set(0, 3.19, 0.55);
      obj.add(head);
    } else {
      const trunk = new THREE.Mesh(trunkGeo, trunkMat);
      trunk.position.y = 0.78;
      trunk.castShadow = true;
      obj.add(trunk);

      if (item.kind === 'tree-ginkgo') {
        const lower = new THREE.Mesh(ginkgoCrownLowerGeo, ginkgoLowerMat);
        lower.position.y = 2.1;
        lower.castShadow = true;
        obj.add(lower);

        const upper = new THREE.Mesh(ginkgoCrownUpperGeo, ginkgoUpperMat);
        upper.position.y = 2.95;
        upper.castShadow = true;
        obj.add(upper);
      } else if (item.kind === 'tree-sakura') {
        const crown = new THREE.Mesh(sakuraCrownGeo, sakuraMat);
        crown.position.y = 2.1;
        crown.scale.set(1.15, 0.82, 1.05);
        crown.castShadow = true;
        obj.add(crown);
      } else {
        const crown = new THREE.Mesh(greenCrownGeo, greenMat);
        crown.position.y = 2.15;
        crown.scale.set(1.0, 1.08, 1.0);
        crown.castShadow = true;
        obj.add(crown);
      }
    }

    tagEnvDecorId(obj, item.id);
    group.add(obj);
  }

  return group;
}
