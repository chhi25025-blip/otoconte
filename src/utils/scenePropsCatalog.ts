import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  ActorPose,
  ActorPosePreset,
  PersonPropTone,
  PlannedShot,
  ScenePropCategory,
  ScenePropId,
  ScenePropPlacement,
} from '../types';

export interface ActorPosePresetMeta {
  id: ActorPosePreset;
  label: string;
  description: string;
}

export const ACTOR_POSE_PRESETS: ActorPosePresetMeta[] = [
  { id: 'auto', label: '自動', description: 'カメラワークに合わせて自動で動く' },
  { id: 'standing', label: '立つ', description: '落ち着いた基本の立ち姿' },
  { id: 'looking-up', label: '見上げる', description: '空や桜を見上げる姿勢' },
  { id: 'walking', label: '歩く', description: '自然に腕と脚を振って歩く' },
  { id: 'sitting', label: '座る', description: 'ベンチや椅子に腰掛ける' },
  { id: 'pointing', label: '指さす', description: '右腕を前に伸ばして指さす' },
  { id: 'waving', label: '手を振る', description: '片手を上げてカメラに手を振る' },
];

export interface ResolvedActorPoseAngles {
  isCustomPose: boolean;
  isWalkingPose: boolean;
  bodyYawRad: number;
  headPitchRad: number;
  headYawRad: number;
  hasCustomHeadYaw: boolean;
  leftArmPitchRad: number;
  leftArmRollRad: number;
  rightArmPitchRad: number;
  rightArmRollRad: number;
  leftLegPitchRad: number;
  rightLegPitchRad: number;
  leftKneePitchRad: number;
  rightKneePitchRad: number;
  hipOffsetY: number;
}

const clampDeg = (val: number | undefined, min: number, max: number): number => {
  if (val === undefined || !Number.isFinite(val)) return 0;
  return THREE.MathUtils.clamp(val, min, max);
};

export function resolveActorPoseAngles(
  pose?: ActorPose
): ResolvedActorPoseAngles {
  const preset: ActorPosePreset = pose?.preset || 'auto';
  const hasNumericOverride = Boolean(
    pose &&
      (pose.bodyYawDeg !== undefined ||
        pose.headPitchDeg !== undefined ||
        pose.headYawDeg !== undefined ||
        pose.leftArmPitchDeg !== undefined ||
        pose.leftArmRollDeg !== undefined ||
        pose.rightArmPitchDeg !== undefined ||
        pose.rightArmRollDeg !== undefined)
  );

  if (!pose || (preset === 'auto' && !hasNumericOverride)) {
    return {
      isCustomPose: false,
      isWalkingPose: false,
      bodyYawRad: 0,
      headPitchRad: 0,
      headYawRad: 0,
      hasCustomHeadYaw: false,
      leftArmPitchRad: 0,
      leftArmRollRad: 0,
      rightArmPitchRad: 0,
      rightArmRollRad: 0,
      leftLegPitchRad: 0,
      rightLegPitchRad: 0,
      leftKneePitchRad: 0,
      rightKneePitchRad: 0,
      hipOffsetY: 0,
    };
  }

  let baseHeadPitchDeg = 0;
  let baseHeadYawDeg = 0;
  let baseLeftArmPitchDeg = 0;
  let baseLeftArmRollDeg = 4;
  let baseRightArmPitchDeg = 0;
  let baseRightArmRollDeg = -4;
  let baseLeftLegPitchDeg = 0;
  let baseRightLegPitchDeg = 0;
  let baseLeftKneePitchDeg = 0;
  let baseRightKneePitchDeg = 0;
  let hipOffsetY = 0;

  switch (preset) {
    case 'looking-up':
      baseHeadPitchDeg = -28;
      baseLeftArmPitchDeg = 8;
      baseRightArmPitchDeg = 8;
      break;
    case 'sitting':
      hipOffsetY = -0.36;
      baseLeftLegPitchDeg = -88;
      baseRightLegPitchDeg = -88;
      baseLeftKneePitchDeg = 88;
      baseRightKneePitchDeg = 88;
      baseLeftArmPitchDeg = -34;
      baseRightArmPitchDeg = -34;
      break;
    case 'pointing':
      baseHeadPitchDeg = -8;
      baseRightArmPitchDeg = -78;
      baseRightArmRollDeg = -8;
      break;
    case 'waving':
      baseRightArmPitchDeg = -142;
      baseRightArmRollDeg = -22;
      baseHeadPitchDeg = -4;
      break;
    case 'standing':
    case 'walking':
    case 'auto':
    default:
      break;
  }

  const bodyYawDeg = clampDeg(pose.bodyYawDeg, -180, 180);
  const headPitchDeg =
    pose.headPitchDeg !== undefined
      ? clampDeg(pose.headPitchDeg, -45, 45)
      : baseHeadPitchDeg;
  const headYawDeg =
    pose.headYawDeg !== undefined
      ? clampDeg(pose.headYawDeg, -70, 70)
      : baseHeadYawDeg;
  const leftArmPitchDeg =
    pose.leftArmPitchDeg !== undefined
      ? clampDeg(pose.leftArmPitchDeg, -160, 60)
      : baseLeftArmPitchDeg;
  const leftArmRollDeg =
    pose.leftArmRollDeg !== undefined
      ? clampDeg(pose.leftArmRollDeg, 0, 80)
      : baseLeftArmRollDeg;
  const rightArmPitchDeg =
    pose.rightArmPitchDeg !== undefined
      ? clampDeg(pose.rightArmPitchDeg, -160, 60)
      : baseRightArmPitchDeg;
  const rightArmRollDeg =
    pose.rightArmRollDeg !== undefined
      ? clampDeg(pose.rightArmRollDeg, -80, 0)
      : baseRightArmRollDeg;

  return {
    isCustomPose: true,
    isWalkingPose: preset === 'walking',
    bodyYawRad: THREE.MathUtils.degToRad(bodyYawDeg),
    headPitchRad: THREE.MathUtils.degToRad(headPitchDeg),
    headYawRad: THREE.MathUtils.degToRad(headYawDeg),
    hasCustomHeadYaw: pose.headYawDeg !== undefined,
    leftArmPitchRad: THREE.MathUtils.degToRad(leftArmPitchDeg),
    leftArmRollRad: THREE.MathUtils.degToRad(leftArmRollDeg),
    rightArmPitchRad: THREE.MathUtils.degToRad(rightArmPitchDeg),
    rightArmRollRad: THREE.MathUtils.degToRad(rightArmRollDeg),
    leftLegPitchRad: THREE.MathUtils.degToRad(baseLeftLegPitchDeg),
    rightLegPitchRad: THREE.MathUtils.degToRad(baseRightLegPitchDeg),
    leftKneePitchRad: THREE.MathUtils.degToRad(baseLeftKneePitchDeg),
    rightKneePitchRad: THREE.MathUtils.degToRad(baseRightKneePitchDeg),
    hipOffsetY,
  };
}

export interface ScenePropCatalogItem {
  id: Exclude<ScenePropId, 'custom-glb'>;
  label: string;
  category: ScenePropCategory;
  defaultY?: number;
}

export const SCENE_PROP_CATEGORIES: ScenePropCategory[] = [
  '人物',
  '自然',
  '街・公園',
  '建物',
  '室内・カフェ',
  '乗り物・小物',
];

export const PERSON_PROP_IDS: readonly Exclude<ScenePropId, 'custom-glb'>[] = [
  'person-standing',
  'person-walking',
  'person-sitting',
  'person-waving',
  'person-pointing',
];

export function isPersonPropId(propId: ScenePropId): boolean {
  return (
    propId === 'person-standing' ||
    propId === 'person-walking' ||
    propId === 'person-sitting' ||
    propId === 'person-waving' ||
    propId === 'person-pointing'
  );
}

export const SCENE_PROP_CATALOG: ScenePropCatalogItem[] = [
  { id: 'person-standing', label: '立つ人', category: '人物' },
  { id: 'person-walking', label: '歩く人', category: '人物' },
  { id: 'person-sitting', label: '座る人', category: '人物' },
  { id: 'person-waving', label: '手を振る人', category: '人物' },
  { id: 'person-pointing', label: '指さす人', category: '人物' },
  { id: 'sakura-tree', label: '桜の木', category: '自然' },
  { id: 'green-tree', label: '広葉樹', category: '自然' },
  { id: 'pine-tree', label: '針葉樹', category: '自然' },
  { id: 'park-bench', label: 'ベンチ', category: '街・公園' },
  { id: 'street-lamp', label: '街灯', category: '街・公園' },
  { id: 'torii', label: '鳥居', category: '街・公園' },
  { id: 'chapel-building', label: '三角屋根チャペル', category: '建物' },
  { id: 'japanese-hall', label: '和風本堂・社殿', category: '建物' },
  { id: 'building-box', label: '汎用ビル・店舗', category: '建物' },
  { id: 'desk', label: 'デスク', category: '室内・カフェ' },
  { id: 'cafe-table', label: 'カフェ丸卓', category: '室内・カフェ' },
  { id: 'chair', label: 'チェア', category: '室内・カフェ' },
  { id: 'car', label: '車', category: '乗り物・小物' },
  { id: 'bicycle', label: '自転車', category: '乗り物・小物' },
  { id: 'camera-tripod', label: '三脚カメラ', category: '乗り物・小物' },
];

export function isBuildingPropId(propId: ScenePropId): boolean {
  return (
    propId === 'chapel-building' ||
    propId === 'japanese-hall' ||
    propId === 'building-box'
  );
}

export function getScenePropLabel(propId: ScenePropId, customLabel?: string): string {
  if (customLabel) return customLabel;
  if (propId === 'custom-glb') return 'カスタム3D';
  return SCENE_PROP_CATALOG.find((item) => item.id === propId)?.label || propId;
}

const customGlbRegistry = new Map<string, THREE.Group>();

export async function registerCustomGlbFile(
  file: File
): Promise<{ customGlbId: string; name: string }> {
  const loader = new GLTFLoader();
  const buffer = await file.arrayBuffer();

  const gltfScene = await new Promise<THREE.Group>((resolve, reject) => {
    loader.parse(
      buffer,
      '',
      (gltf) => {
        resolve(gltf.scene);
      },
      (err) => {
        reject(err instanceof Error ? err : new Error('GLB解析に失敗しました'));
      }
    );
  });

  // モデルのスケールとピボット(底面y=0)を自動正規化
  const wrapper = new THREE.Group();
  const rawBox = new THREE.Box3().setFromObject(gltfScene);
  const rawSize = new THREE.Vector3();
  rawBox.getSize(rawSize);
  const maxDim = Math.max(rawSize.x, rawSize.y, rawSize.z);
  if (maxDim > 1e-4) {
    const normScale = 1.4 / maxDim;
    gltfScene.scale.multiplyScalar(normScale);
  }
  const normalizedBox = new THREE.Box3().setFromObject(gltfScene);
  const center = new THREE.Vector3();
  normalizedBox.getCenter(center);
  gltfScene.position.set(-center.x, -normalizedBox.min.y, -center.z);

  gltfScene.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });
  wrapper.add(gltfScene);

  const customGlbId = `glb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  customGlbRegistry.set(customGlbId, wrapper);
  const cleanName = file.name.replace(/\.(glb|gltf)$/i, '') || 'カスタム3D';
  return { customGlbId, name: cleanName };
}

function makeMat(
  color: number,
  options: {
    roughness?: number;
    metalness?: number;
    emissive?: number;
    emissiveIntensity?: number;
    flatShading?: boolean;
  } = {}
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: options.roughness ?? 0.68,
    metalness: options.metalness ?? 0.06,
    emissive: options.emissive ?? 0x000000,
    emissiveIntensity: options.emissiveIntensity ?? 0,
    flatShading: options.flatShading ?? true,
  });
}

function addShadowMesh(
  parent: THREE.Group,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  pos: [number, number, number],
  rot?: [number, number, number]
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(pos[0], pos[1], pos[2]);
  if (rot) m.rotation.set(rot[0], rot[1], rot[2]);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

interface PersonWalkAnimData {
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  leftKnee: THREE.Group;
  rightKnee: THREE.Group;
  baseX: number;
  baseY: number;
  baseZ: number;
  yawRad: number;
  scale: number;
}

interface PersonWaveAnimData {
  rightArm: THREE.Group;
}

function buildPersonProp(
  propId:
    | 'person-standing'
    | 'person-walking'
    | 'person-sitting'
    | 'person-waving'
    | 'person-pointing',
  tone: PersonPropTone = 'bright'
): THREE.Group {
  const root = new THREE.Group();
  const isExtra = tone === 'extra';

  const bodyMat = new THREE.MeshStandardMaterial({
    color: isExtra ? 0x8e98a6 : 0xf4f6f9,
    roughness: isExtra ? 0.72 : 0.46,
    metalness: 0.05,
  });
  const jointMat = new THREE.MeshStandardMaterial({
    color: isExtra ? 0x5b6472 : 0x334155,
    roughness: isExtra ? 0.68 : 0.52,
    metalness: isExtra ? 0.08 : 0.16,
  });
  const visorMat = new THREE.MeshStandardMaterial({
    color: isExtra ? 0x6b7482 : 0xf59e0b,
    emissive: isExtra ? 0x000000 : 0xd97706,
    emissiveIntensity: isExtra ? 0 : 0.25,
    roughness: isExtra ? 0.65 : 0.25,
    metalness: isExtra ? 0.05 : 0.35,
  });
  const edgeMat = new THREE.LineBasicMaterial({
    color: isExtra ? 0x475569 : 0x1e293b,
    transparent: true,
    opacity: isExtra ? 0.38 : 0.72,
  });

  // 足元の接地影（座るポーズでも床に残す）
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.26, 18),
    new THREE.MeshBasicMaterial({
      color: 0x0f172a,
      transparent: true,
      opacity: isExtra ? 0.12 : 0.2,
      depthWrite: false,
    })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.004;
  root.add(shadow);

  const bodyRoot = new THREE.Group();
  root.add(bodyRoot);

  const addPart = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    pos: [number, number, number],
    target: THREE.Group = bodyRoot,
    scaleVec?: [number, number, number],
    rot?: [number, number, number],
    withEdge = false
  ) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    if (scaleVec) mesh.scale.set(scaleVec[0], scaleVec[1], scaleVec[2]);
    if (rot) mesh.rotation.set(rot[0], rot[1], rot[2]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    if (withEdge) {
      mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 28), edgeMat));
    }
    target.add(mesh);
    return mesh;
  };

  // 頭＋バイザー
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.5, 0);
  addPart(new THREE.SphereGeometry(0.115, 16, 12), bodyMat, [0, 0.12, 0], headGroup, [0.92, 1.12, 0.98]);
  addPart(new THREE.CylinderGeometry(0.108, 0.108, 0.048, 14), jointMat, [0, 0.13, 0], headGroup, [0.94, 1, 1.0]);
  addPart(new THREE.BoxGeometry(0.145, 0.048, 0.062), visorMat, [0, 0.13, 0.088], headGroup);
  bodyRoot.add(headGroup);

  // 首・胴・腰
  addPart(new THREE.CylinderGeometry(0.045, 0.05, 0.09, 10), jointMat, [0, 1.49, 0]);
  addPart(new THREE.CylinderGeometry(0.17, 0.13, 0.34, 12), bodyMat, [0, 1.28, 0], bodyRoot, [1.15, 1, 0.72], undefined, true);
  addPart(new THREE.BoxGeometry(0.18, 0.14, 0.03), jointMat, [0, 1.31, 0.11]);
  addPart(new THREE.CylinderGeometry(0.12, 0.13, 0.18, 10), jointMat, [0, 1.04, 0], bodyRoot, [1.05, 1, 0.68]);
  addPart(new THREE.CylinderGeometry(0.135, 0.12, 0.16, 12), bodyMat, [0, 0.89, 0], bodyRoot, [1.1, 1, 0.75], undefined, true);

  // 両腕・両脚・膝関節
  const leftArm = new THREE.Group();
  leftArm.position.set(-0.23, 1.41, 0);
  const rightArm = new THREE.Group();
  rightArm.position.set(0.23, 1.41, 0);
  const leftLeg = new THREE.Group();
  leftLeg.position.set(-0.1, 0.81, 0);
  const rightLeg = new THREE.Group();
  rightLeg.position.set(0.1, 0.81, 0);
  const leftKnee = new THREE.Group();
  leftKnee.position.set(0, -0.4, 0.01);
  const rightKnee = new THREE.Group();
  rightKnee.position.set(0, -0.4, 0.01);
  leftLeg.add(leftKnee);
  rightLeg.add(rightKnee);
  bodyRoot.add(leftArm, rightArm, leftLeg, rightLeg);

  for (const side of [-1, 1] as const) {
    const armGroup = side === -1 ? leftArm : rightArm;
    const legGroup = side === -1 ? leftLeg : rightLeg;
    const kneeGroup = side === -1 ? leftKnee : rightKnee;

    addPart(new THREE.SphereGeometry(0.058, 10, 10), jointMat, [0, 0, 0], armGroup);
    addPart(new THREE.CylinderGeometry(0.046, 0.038, 0.27, 8), bodyMat, [side * 0.02, -0.16, -0.01], armGroup, undefined, [0, 0, side * -0.08], true);
    addPart(new THREE.SphereGeometry(0.042, 10, 10), jointMat, [side * 0.03, -0.31, -0.01], armGroup);
    addPart(new THREE.CylinderGeometry(0.036, 0.03, 0.25, 8), bodyMat, [side * 0.03, -0.46, 0.02], armGroup, undefined, [0.12, 0, 0], true);

    addPart(new THREE.SphereGeometry(0.055, 10, 10), jointMat, [0, 0, 0], legGroup);
    addPart(new THREE.CylinderGeometry(0.068, 0.052, 0.38, 10), bodyMat, [0, -0.2, 0], legGroup, undefined, undefined, true);
    addPart(new THREE.SphereGeometry(0.05, 10, 10), jointMat, [0, 0, 0], kneeGroup);
    addPart(new THREE.CylinderGeometry(0.048, 0.036, 0.37, 10), bodyMat, [0, -0.2, -0.01], kneeGroup, undefined, undefined, true);
    addPart(new THREE.BoxGeometry(0.08, 0.05, 0.18), jointMat, [0, -0.385, 0.03], kneeGroup);
  }

  if (propId === 'person-sitting') {
    bodyRoot.position.y = -0.36;
    leftLeg.rotation.x = THREE.MathUtils.degToRad(-88);
    rightLeg.rotation.x = THREE.MathUtils.degToRad(-88);
    leftKnee.rotation.x = THREE.MathUtils.degToRad(88);
    rightKnee.rotation.x = THREE.MathUtils.degToRad(88);
    leftArm.rotation.x = THREE.MathUtils.degToRad(-34);
    rightArm.rotation.x = THREE.MathUtils.degToRad(-34);
  } else if (propId === 'person-waving') {
    rightArm.rotation.x = THREE.MathUtils.degToRad(-142);
    rightArm.rotation.z = THREE.MathUtils.degToRad(-22);
    headGroup.rotation.x = THREE.MathUtils.degToRad(-4);
    root.userData.personWaveAnim = { rightArm } satisfies PersonWaveAnimData;
  } else if (propId === 'person-pointing') {
    rightArm.rotation.x = THREE.MathUtils.degToRad(-78);
    rightArm.rotation.z = THREE.MathUtils.degToRad(-8);
    headGroup.rotation.x = THREE.MathUtils.degToRad(-8);
  } else if (propId === 'person-walking') {
    // 静止表示でも歩いて見えるよう初期ステップ姿勢を付与
    leftLeg.rotation.x = 0.28;
    rightLeg.rotation.x = -0.28;
    leftKnee.rotation.x = 0.12;
    rightKnee.rotation.x = 0.04;
    leftArm.rotation.x = -0.22;
    rightArm.rotation.x = 0.22;
    root.userData.personWalkAnim = {
      leftArm,
      rightArm,
      leftLeg,
      rightLeg,
      leftKnee,
      rightKnee,
      baseX: 0,
      baseY: 0,
      baseZ: 0,
      yawRad: 0,
      scale: 1,
    } satisfies PersonWalkAnimData;
  }

  return root;
}

export function animateSceneProps(
  customPropsGroup: THREE.Group,
  progress: number,
  durationSec: number,
  getGroundY?: (x: number, z: number) => number
): void {
  const safeP = Math.max(0, Math.min(1, progress));
  const safeDur = Math.max(1.2, durationSec || 3);

  for (const child of customPropsGroup.children) {
    const walkAnim = child.userData.personWalkAnim as
      | PersonWalkAnimData
      | undefined;
    if (walkAnim) {
      const travel = safeP * Math.min(3.2, safeDur * 0.95) * walkAnim.scale;
      const nx = walkAnim.baseX + Math.sin(walkAnim.yawRad) * travel;
      const nz = walkAnim.baseZ + Math.cos(walkAnim.yawRad) * travel;
      const groundY = getGroundY ? getGroundY(nx, nz) : 0;
      child.position.set(nx, walkAnim.baseY + groundY, nz);

      const phase = safeP * Math.PI * 2 * Math.max(1.1, safeDur * 0.45);
      const swing = Math.sin(phase + 0.65) * 0.44;
      walkAnim.leftLeg.rotation.x = swing;
      walkAnim.rightLeg.rotation.x = -swing;
      walkAnim.leftKnee.rotation.x = Math.max(0, -swing * 0.45);
      walkAnim.rightKnee.rotation.x = Math.max(0, swing * 0.45);
      walkAnim.leftArm.rotation.x = -swing * 0.72;
      walkAnim.rightArm.rotation.x = swing * 0.72;
    }

    const waveAnim = child.userData.personWaveAnim as
      | PersonWaveAnimData
      | undefined;
    if (waveAnim) {
      waveAnim.rightArm.rotation.z =
        THREE.MathUtils.degToRad(-22) + Math.sin(safeP * Math.PI * 4) * 0.22;
    }
  }
}

function buildSakuraTree(): THREE.Group {
  const g = new THREE.Group();
  const barkMat = makeMat(0x5b3a29, { roughness: 0.85 });
  addShadowMesh(g, new THREE.CylinderGeometry(0.11, 0.18, 1.55, 8), barkMat, [0, 0.775, 0]);
  addShadowMesh(g, new THREE.CylinderGeometry(0.06, 0.09, 0.85, 7), barkMat, [-0.28, 1.65, 0.08], [0.1, 0, 0.55]);
  addShadowMesh(g, new THREE.CylinderGeometry(0.06, 0.09, 0.9, 7), barkMat, [0.3, 1.72, -0.06], [-0.12, 0, -0.52]);

  const bloomLight = makeMat(0xfbcfe8, { roughness: 0.75 });
  const bloomMid = makeMat(0xf9a8d4, { roughness: 0.75 });
  const bloomDeep = makeMat(0xf472b6, { roughness: 0.75 });
  const clusters: [number, number, number, number, THREE.Material][] = [
    [0, 2.38, 0, 0.72, bloomMid],
    [-0.58, 2.12, 0.25, 0.54, bloomLight],
    [0.56, 2.18, -0.2, 0.56, bloomMid],
    [0.12, 2.15, 0.52, 0.48, bloomLight],
    [-0.18, 2.2, -0.48, 0.5, bloomDeep],
    [0.25, 2.58, 0.14, 0.42, bloomLight],
  ];
  clusters.forEach(([x, y, z, r, mat]) => {
    addShadowMesh(g, new THREE.IcosahedronGeometry(r, 1), mat, [x, y, z]);
  });
  return g;
}

function buildGreenTree(): THREE.Group {
  const g = new THREE.Group();
  const barkMat = makeMat(0x6b4423, { roughness: 0.85 });
  addShadowMesh(g, new THREE.CylinderGeometry(0.11, 0.17, 1.45, 8), barkMat, [0, 0.725, 0]);
  addShadowMesh(g, new THREE.CylinderGeometry(0.05, 0.08, 0.65, 6), barkMat, [0.22, 1.5, 0.1], [0, 0, -0.48]);

  const leafA = makeMat(0x22c55e, { roughness: 0.78 });
  const leafB = makeMat(0x16a34a, { roughness: 0.78 });
  const leafC = makeMat(0x4ade80, { roughness: 0.78 });
  addShadowMesh(g, new THREE.IcosahedronGeometry(0.68, 1), leafA, [0, 2.18, 0]);
  addShadowMesh(g, new THREE.IcosahedronGeometry(0.48, 1), leafB, [-0.46, 1.95, 0.2]);
  addShadowMesh(g, new THREE.IcosahedronGeometry(0.5, 1), leafC, [0.44, 2.02, -0.15]);
  addShadowMesh(g, new THREE.IcosahedronGeometry(0.4, 1), leafB, [0.05, 2.55, 0.12]);
  return g;
}

function buildPineTree(): THREE.Group {
  const g = new THREE.Group();
  const barkMat = makeMat(0x5c3a21, { roughness: 0.88 });
  addShadowMesh(g, new THREE.CylinderGeometry(0.09, 0.14, 0.9, 7), barkMat, [0, 0.45, 0]);
  const pineA = makeMat(0x166534, { roughness: 0.78 });
  const pineB = makeMat(0x15803d, { roughness: 0.78 });
  addShadowMesh(g, new THREE.ConeGeometry(0.82, 1.15, 7), pineA, [0, 1.32, 0]);
  addShadowMesh(g, new THREE.ConeGeometry(0.66, 1.0, 7), pineB, [0, 1.96, 0]);
  addShadowMesh(g, new THREE.ConeGeometry(0.46, 0.82, 7), pineA, [0, 2.52, 0]);
  return g;
}

function buildParkBench(): THREE.Group {
  const g = new THREE.Group();
  const wood = makeMat(0x9a5b25, { roughness: 0.65 });
  const iron = makeMat(0x334155, { roughness: 0.42, metalness: 0.55 });
  for (const sx of [-0.62, 0.62]) {
    addShadowMesh(g, new THREE.BoxGeometry(0.06, 0.42, 0.46), iron, [sx, 0.21, 0]);
    addShadowMesh(g, new THREE.BoxGeometry(0.05, 0.48, 0.05), iron, [sx, 0.64, -0.2], [-0.14, 0, 0]);
    addShadowMesh(g, new THREE.BoxGeometry(0.05, 0.05, 0.44), iron, [sx, 0.54, 0.01]);
  }
  for (const sz of [-0.14, 0, 0.14]) {
    addShadowMesh(g, new THREE.BoxGeometry(1.42, 0.04, 0.1), wood, [0, 0.44, sz]);
  }
  for (const sy of [0.6, 0.75]) {
    addShadowMesh(g, new THREE.BoxGeometry(1.42, 0.1, 0.04), wood, [0, sy, -0.21], [-0.14, 0, 0]);
  }
  return g;
}

function buildStreetLamp(): THREE.Group {
  const g = new THREE.Group();
  const poleMat = makeMat(0x1e293b, { roughness: 0.4, metalness: 0.65 });
  const glassMat = makeMat(0xfef08a, {
    roughness: 0.2,
    emissive: 0xfde047,
    emissiveIntensity: 0.85,
  });
  addShadowMesh(g, new THREE.CylinderGeometry(0.11, 0.16, 0.32, 8), poleMat, [0, 0.16, 0]);
  addShadowMesh(g, new THREE.CylinderGeometry(0.045, 0.07, 2.75, 8), poleMat, [0, 1.52, 0]);
  addShadowMesh(g, new THREE.BoxGeometry(0.38, 0.05, 0.05), poleMat, [0.18, 2.86, 0]);
  addShadowMesh(g, new THREE.CylinderGeometry(0.14, 0.08, 0.06, 6), poleMat, [0.35, 2.82, 0]);
  addShadowMesh(g, new THREE.CylinderGeometry(0.11, 0.09, 0.2, 6), glassMat, [0.35, 2.69, 0]);
  return g;
}

function buildTorii(): THREE.Group {
  const g = new THREE.Group();
  const vermilion = makeMat(0xdc2626, { roughness: 0.55 });
  const stone = makeMat(0x1f2937, { roughness: 0.72 });
  for (const sx of [-0.95, 0.95]) {
    addShadowMesh(g, new THREE.CylinderGeometry(0.13, 0.16, 0.28, 10), stone, [sx, 0.14, 0]);
    addShadowMesh(g, new THREE.CylinderGeometry(0.1, 0.115, 2.35, 10), vermilion, [sx, 1.38, 0]);
  }
  addShadowMesh(g, new THREE.BoxGeometry(2.45, 0.12, 0.14), vermilion, [0, 2.12, 0]);
  addShadowMesh(g, new THREE.BoxGeometry(2.85, 0.14, 0.22), vermilion, [0, 2.55, 0]);
  addShadowMesh(g, new THREE.BoxGeometry(2.96, 0.07, 0.25), stone, [0, 2.65, 0]);
  addShadowMesh(g, new THREE.BoxGeometry(0.22, 0.34, 0.16), stone, [0, 2.33, 0]);
  return g;
}

function buildDesk(): THREE.Group {
  const g = new THREE.Group();
  const woodMain = makeMat(0x8c6d46, { roughness: 0.58 });
  const woodDrawer = makeMat(0x735737, { roughness: 0.62 });
  const brass = makeMat(0xd4b483, { roughness: 0.35, metalness: 0.6 });
  // 天板とコーナーアクセント
  addShadowMesh(g, new THREE.BoxGeometry(1.52, 0.06, 0.74), woodMain, [0, 0.74, 0]);
  addShadowMesh(g, new THREE.BoxGeometry(0.56, 0.07, 0.62), woodMain, [0, 0.68, -0.02]);
  // 左右の引き出し袖
  for (const sx of [-0.52, 0.52]) {
    addShadowMesh(g, new THREE.BoxGeometry(0.42, 0.3, 0.64), woodMain, [sx, 0.56, 0]);
    for (const dy of [0.62, 0.48]) {
      addShadowMesh(g, new THREE.BoxGeometry(0.36, 0.11, 0.03), woodDrawer, [sx, dy, 0.32]);
      addShadowMesh(g, new THREE.SphereGeometry(0.016, 8, 8), brass, [sx, dy, 0.345]);
    }
  }
  // 4本のテーパード脚
  for (const sx of [-0.69, 0.69]) {
    for (const sz of [-0.28, 0.28]) {
      addShadowMesh(g, new THREE.CylinderGeometry(0.032, 0.016, 0.72, 6), woodMain, [sx, 0.36, sz]);
    }
  }
  return g;
}

function buildCafeTable(): THREE.Group {
  const g = new THREE.Group();
  const wood = makeMat(0xa16207, { roughness: 0.52 });
  const metal = makeMat(0x1f2937, { roughness: 0.35, metalness: 0.65 });
  const cupMat = makeMat(0xf8fafc, { roughness: 0.28 });
  addShadowMesh(g, new THREE.CylinderGeometry(0.44, 0.44, 0.045, 16), wood, [0, 0.73, 0]);
  addShadowMesh(g, new THREE.CylinderGeometry(0.04, 0.045, 0.7, 10), metal, [0, 0.36, 0]);
  addShadowMesh(g, new THREE.CylinderGeometry(0.24, 0.26, 0.035, 14), metal, [0, 0.018, 0]);
  // カップ＆ソーサー
  addShadowMesh(g, new THREE.CylinderGeometry(0.07, 0.05, 0.014, 12), cupMat, [0.1, 0.76, 0.08]);
  addShadowMesh(g, new THREE.CylinderGeometry(0.045, 0.036, 0.075, 12), cupMat, [0.1, 0.805, 0.08]);
  return g;
}

function buildChair(): THREE.Group {
  const g = new THREE.Group();
  const wood = makeMat(0x78350f, { roughness: 0.58 });
  const cushion = makeMat(0xd6d3d1, { roughness: 0.78 });
  addShadowMesh(g, new THREE.BoxGeometry(0.46, 0.06, 0.46), cushion, [0, 0.44, 0]);
  for (const sx of [-0.19, 0.19]) {
    for (const sz of [-0.19, 0.19]) {
      addShadowMesh(g, new THREE.CylinderGeometry(0.022, 0.016, 0.43, 6), wood, [sx, 0.215, sz]);
    }
    addShadowMesh(g, new THREE.CylinderGeometry(0.02, 0.02, 0.46, 6), wood, [sx, 0.67, -0.2]);
  }
  addShadowMesh(g, new THREE.BoxGeometry(0.44, 0.18, 0.04), wood, [0, 0.78, -0.21]);
  return g;
}

function buildCar(): THREE.Group {
  const g = new THREE.Group();
  const body = makeMat(0xdc2626, { roughness: 0.34, metalness: 0.25 });
  const glass = makeMat(0xcbd5e1, { roughness: 0.15, metalness: 0.35 });
  const tire = makeMat(0x18181b, { roughness: 0.85 });
  const rim = makeMat(0xd4d4d8, { roughness: 0.35, metalness: 0.7 });
  const light = makeMat(0xfef9c3, { roughness: 0.2, emissive: 0xfef08a, emissiveIntensity: 0.5 });

  addShadowMesh(g, new THREE.BoxGeometry(1.42, 0.46, 2.85), body, [0, 0.44, 0]);
  addShadowMesh(g, new THREE.BoxGeometry(1.26, 0.4, 1.48), body, [0, 0.85, -0.12]);
  addShadowMesh(g, new THREE.BoxGeometry(1.28, 0.32, 1.32), glass, [0, 0.85, -0.12]);

  for (const sx of [-0.46, 0.46]) {
    addShadowMesh(g, new THREE.BoxGeometry(0.22, 0.1, 0.04), light, [sx, 0.48, 1.43]);
  }
  for (const sx of [-0.68, 0.68]) {
    for (const sz of [-0.88, 0.88]) {
      addShadowMesh(g, new THREE.CylinderGeometry(0.26, 0.26, 0.18, 14), tire, [sx, 0.26, sz], [0, 0, Math.PI / 2]);
      addShadowMesh(g, new THREE.CylinderGeometry(0.14, 0.14, 0.19, 10), rim, [sx, 0.26, sz], [0, 0, Math.PI / 2]);
    }
  }
  return g;
}

function buildBicycle(): THREE.Group {
  const g = new THREE.Group();
  const frame = makeMat(0x0284c7, { roughness: 0.35, metalness: 0.45 });
  const tire = makeMat(0x18181b, { roughness: 0.82 });
  const seat = makeMat(0x78350f, { roughness: 0.68 });
  for (const sz of [-0.52, 0.52]) {
    addShadowMesh(g, new THREE.TorusGeometry(0.32, 0.035, 8, 18), tire, [0, 0.355, sz], [0, Math.PI / 2, 0]);
  }
  addShadowMesh(g, new THREE.CylinderGeometry(0.022, 0.022, 0.62, 6), frame, [0, 0.62, 0], [Math.PI / 2 - 0.15, 0, 0]);
  addShadowMesh(g, new THREE.CylinderGeometry(0.022, 0.022, 0.52, 6), frame, [0, 0.56, -0.15], [-0.25, 0, 0]);
  addShadowMesh(g, new THREE.CylinderGeometry(0.022, 0.022, 0.62, 6), frame, [0, 0.62, 0.4], [-0.32, 0, 0]);
  addShadowMesh(g, new THREE.BoxGeometry(0.46, 0.03, 0.03), frame, [0, 0.9, 0.32]);
  addShadowMesh(g, new THREE.BoxGeometry(0.14, 0.05, 0.24), seat, [0, 0.82, -0.22]);
  return g;
}

function buildCameraTripod(): THREE.Group {
  const g = new THREE.Group();
  const metal = makeMat(0x27272a, { roughness: 0.38, metalness: 0.7 });
  const silver = makeMat(0x94a3b8, { roughness: 0.3, metalness: 0.8 });
  const camBody = makeMat(0x18181b, { roughness: 0.45, metalness: 0.3 });

  for (let i = 0; i < 3; i++) {
    const angle = (i * Math.PI * 2) / 3;
    const leg = new THREE.Group();
    leg.rotation.y = angle;
    addShadowMesh(leg, new THREE.CylinderGeometry(0.018, 0.012, 1.24, 6), metal, [0, 0.58, 0.18], [-0.24, 0, 0]);
    g.add(leg);
  }
  addShadowMesh(g, new THREE.CylinderGeometry(0.04, 0.04, 0.22, 8), silver, [0, 1.18, 0]);
  addShadowMesh(g, new THREE.BoxGeometry(0.18, 0.12, 0.11), camBody, [0, 1.33, 0]);
  addShadowMesh(g, new THREE.CylinderGeometry(0.045, 0.048, 0.11, 12), metal, [0, 1.33, 0.09], [Math.PI / 2, 0, 0]);
  return g;
}

function buildChapelBuilding(): THREE.Group {
  // 軽井沢高原教会風の急勾配Aフレーム三角屋根チャペル（幅約9m × 奥行約12m × 高さ約8.5m）
  const g = new THREE.Group();
  const baseMat = makeMat(0x64748b, { roughness: 0.9 });
  const timberMat = makeMat(0x7c5132, { roughness: 0.85 });
  const darkWoodMat = makeMat(0x3f2a1d, { roughness: 0.88 });
  const roofMat = makeMat(0x334155, { roughness: 0.82 });
  const glowMat = makeMat(0xfde68a, {
    roughness: 0.3,
    emissive: 0xf59e0b,
    emissiveIntensity: 0.55,
  });

  // 石の基礎
  addShadowMesh(g, new THREE.BoxGeometry(9.4, 0.45, 12.4), baseMat, [0, 0.225, 0]);

  // 三角断面（ExtrudeGeometry）で急勾配屋根と内部壁を作成
  const shape = new THREE.Shape();
  shape.moveTo(-4.4, 0);
  shape.lineTo(4.4, 0);
  shape.lineTo(0, 8.2);
  shape.closePath();

  const bodyGeo = new THREE.ExtrudeGeometry(shape, {
    depth: 11.4,
    bevelEnabled: false,
  });
  bodyGeo.translate(0, 0.4, -5.7);
  const bodyMesh = new THREE.Mesh(bodyGeo, timberMat);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  g.add(bodyMesh);

  // 左右の急勾配スレート屋根スラブ
  const slopeLen = Math.hypot(4.9, 8.6);
  const slopeAngle = Math.atan2(4.9, 8.6);
  const leftRoof = addShadowMesh(
    g,
    new THREE.BoxGeometry(0.32, slopeLen, 12.6),
    roofMat,
    [-2.48, 4.45, 0],
    [0, 0, -slopeAngle]
  );
  const rightRoof = addShadowMesh(
    g,
    new THREE.BoxGeometry(0.32, slopeLen, 12.6),
    roofMat,
    [2.48, 4.45, 0],
    [0, 0, slopeAngle]
  );
  void leftRoof;
  void rightRoof;

  // 正面(+Z)の格子ファサードと温かい発光窓・入口ドア
  addShadowMesh(g, new THREE.BoxGeometry(3.2, 5.2, 0.14), glowMat, [0, 3.05, 5.72]);
  for (const xOff of [-1.6, -0.8, 0, 0.8, 1.6]) {
    addShadowMesh(g, new THREE.BoxGeometry(0.14, 5.4, 0.22), darkWoodMat, [xOff, 3.05, 5.78]);
  }
  for (const yOff of [1.9, 3.2, 4.5]) {
    addShadowMesh(g, new THREE.BoxGeometry(3.4, 0.14, 0.22), darkWoodMat, [0, yOff, 5.78]);
  }
  // ダブルドア
  addShadowMesh(g, new THREE.BoxGeometry(1.75, 2.3, 0.16), darkWoodMat, [0, 1.55, 5.8]);
  addShadowMesh(g, new THREE.BoxGeometry(1.2, 1.9, 0.1), glowMat, [0, 1.4, 5.86]);

  // 頂部の小さな十字
  addShadowMesh(g, new THREE.BoxGeometry(0.12, 1.0, 0.12), darkWoodMat, [0, 9.0, 5.85]);
  addShadowMesh(g, new THREE.BoxGeometry(0.55, 0.12, 0.12), darkWoodMat, [0, 9.15, 5.85]);

  return g;
}

function buildJapaneseHall(): THREE.Group {
  // 和風本堂・社殿（幅約11m × 奥行約8m × 高さ約7.5m）
  const g = new THREE.Group();
  const stoneMat = makeMat(0x78716c, { roughness: 0.9 });
  const wallMat = makeMat(0xe5e0d5, { roughness: 0.85 });
  const woodMat = makeMat(0x6b4423, { roughness: 0.86 });
  const tileRoofMat = makeMat(0x2f3640, { roughness: 0.78 });
  const goldMat = makeMat(0xc59b27, { roughness: 0.45, metalness: 0.35 });

  // 基壇と階段
  addShadowMesh(g, new THREE.BoxGeometry(11.4, 0.75, 8.4), stoneMat, [0, 0.375, 0]);
  addShadowMesh(g, new THREE.BoxGeometry(3.2, 0.4, 1.2), stoneMat, [0, 0.2, 4.7]);

  // 本堂壁面・縁側
  addShadowMesh(g, new THREE.BoxGeometry(10.0, 3.6, 6.4), wallMat, [0, 2.55, -0.2]);
  addShadowMesh(g, new THREE.BoxGeometry(10.6, 0.22, 7.6), woodMat, [0, 0.86, 0.1]);

  // 正面の柱と格子扉
  for (const xPos of [-4.6, -2.3, 0, 2.3, 4.6]) {
    addShadowMesh(g, new THREE.CylinderGeometry(0.18, 0.2, 3.6, 8), woodMat, [xPos, 2.55, 3.25]);
  }
  addShadowMesh(g, new THREE.BoxGeometry(4.2, 2.4, 0.14), woodMat, [0, 2.0, 3.05]);
  addShadowMesh(g, new THREE.BoxGeometry(2.6, 0.55, 0.14), goldMat, [0, 3.7, 3.3]);

  // 深い瓦屋根（入母屋風の2段）
  const lowerRoofGeo = new THREE.BoxGeometry(12.8, 0.45, 9.6);
  addShadowMesh(g, lowerRoofGeo, tileRoofMat, [0, 4.45, 0]);
  const upperRoofShape = new THREE.Shape();
  upperRoofShape.moveTo(-6.2, 0);
  upperRoofShape.lineTo(6.2, 0);
  upperRoofShape.lineTo(3.6, 2.9);
  upperRoofShape.lineTo(-3.6, 2.9);
  upperRoofShape.closePath();
  const upperRoofGeo = new THREE.ExtrudeGeometry(upperRoofShape, {
    depth: 8.6,
    bevelEnabled: false,
  });
  upperRoofGeo.translate(0, 4.65, -4.3);
  const upperRoof = new THREE.Mesh(upperRoofGeo, tileRoofMat);
  upperRoof.castShadow = true;
  upperRoof.receiveShadow = true;
  g.add(upperRoof);

  // 大棟
  addShadowMesh(g, new THREE.BoxGeometry(7.6, 0.45, 0.55), goldMat, [0, 7.65, 0]);

  return g;
}

function buildBuildingBox(): THREE.Group {
  // 汎用ビル・店舗（幅約10m × 奥行約8m × 高さ約11m）
  const g = new THREE.Group();
  const wallMat = makeMat(0x7b8794, { roughness: 0.86, metalness: 0.04 });
  const trimMat = makeMat(0x52606d, { roughness: 0.82 });
  const windowMat = makeMat(0x7fa2bf, { roughness: 0.35, metalness: 0.15 });

  addShadowMesh(g, new THREE.BoxGeometry(10.0, 11.0, 8.0), wallMat, [0, 5.5, 0]);
  // 屋上パラペット
  addShadowMesh(g, new THREE.BoxGeometry(10.3, 0.45, 8.3), trimMat, [0, 11.1, 0]);
  // 1階軒庇
  addShadowMesh(g, new THREE.BoxGeometry(10.2, 0.25, 1.0), trimMat, [0, 3.1, 4.4]);

  // 正面(+Z)・背面(-Z)の窓グリッド
  for (const floorY of [4.8, 7.1, 9.4]) {
    for (const xPos of [-3.2, -1.1, 1.1, 3.2]) {
      addShadowMesh(g, new THREE.BoxGeometry(1.4, 1.4, 0.08), windowMat, [xPos, floorY, 4.02]);
      addShadowMesh(g, new THREE.BoxGeometry(1.4, 1.4, 0.08), windowMat, [xPos, floorY, -4.02]);
    }
  }
  // 1階ガラスエントランス
  addShadowMesh(g, new THREE.BoxGeometry(3.2, 2.5, 0.1), windowMat, [0, 1.25, 4.03]);

  return g;
}

/**
 * ScenePropPlacement からスタイル統一された3Dグループを生成する。
 */
export function createScenePropObject(placement: ScenePropPlacement): THREE.Group {
  let group: THREE.Group;

  switch (placement.propId) {
    case 'person-standing':
    case 'person-walking':
    case 'person-sitting':
    case 'person-waving':
    case 'person-pointing':
      group = buildPersonProp(placement.propId, placement.personTone ?? 'bright');
      break;
    case 'sakura-tree':
      group = buildSakuraTree();
      break;
    case 'green-tree':
      group = buildGreenTree();
      break;
    case 'pine-tree':
      group = buildPineTree();
      break;
    case 'park-bench':
      group = buildParkBench();
      break;
    case 'street-lamp':
      group = buildStreetLamp();
      break;
    case 'torii':
      group = buildTorii();
      break;
    case 'chapel-building':
      group = buildChapelBuilding();
      break;
    case 'japanese-hall':
      group = buildJapaneseHall();
      break;
    case 'building-box':
      group = buildBuildingBox();
      break;
    case 'desk':
      group = buildDesk();
      break;
    case 'cafe-table':
      group = buildCafeTable();
      break;
    case 'chair':
      group = buildChair();
      break;
    case 'car':
      group = buildCar();
      break;
    case 'bicycle':
      group = buildBicycle();
      break;
    case 'camera-tripod':
      group = buildCameraTripod();
      break;
    case 'custom-glb': {
      const cached = placement.customGlbId
        ? customGlbRegistry.get(placement.customGlbId)
        : undefined;
      if (cached) {
        group = cached.clone(true);
      } else {
        group = new THREE.Group();
        const placeholderMat = makeMat(0x94a3b8, { roughness: 0.7 });
        addShadowMesh(group, new THREE.BoxGeometry(0.7, 0.7, 0.7), placeholderMat, [0, 0.35, 0]);
      }
      break;
    }
  }

  const safeScale = THREE.MathUtils.clamp(
    Number.isFinite(placement.scale) ? placement.scale : 1.0,
    0.2,
    5.0
  );
  group.position.set(
    THREE.MathUtils.clamp(Number.isFinite(placement.x) ? placement.x : 0, -80, 80),
    THREE.MathUtils.clamp(Number.isFinite(placement.y) ? placement.y : 0, 0, 5),
    THREE.MathUtils.clamp(Number.isFinite(placement.z) ? placement.z : 0, -80, 80)
  );
  group.rotation.y = THREE.MathUtils.degToRad(
    Number.isFinite(placement.rotationYDeg) ? placement.rotationYDeg : 0
  );
  group.scale.setScalar(safeScale);
  const walkAnim = group.userData.personWalkAnim as
    | PersonWalkAnimData
    | undefined;
  if (walkAnim) {
    walkAnim.baseX = group.position.x;
    walkAnim.baseY = group.position.y;
    walkAnim.baseZ = group.position.z;
    walkAnim.yawRad = group.rotation.y;
    walkAnim.scale = safeScale;
  }
  group.name = placement.id;
  group.userData.scenePropId = placement.id;
  group.traverse((child) => {
    child.userData.scenePropId = placement.id;
  });
  return group;
}

/**
 * スポット名・カット内容・背景種別から、単調さを解消し前景/背景の参考になる小道具セットを自動生成する。
 * 駅ホームや鳥居・カフェ店内など既存ステージの大型造形とは重ならない配置に限定する。
 */
export function buildAutoScenePropsForShot(
  shot: Pick<
    PlannedShot,
    'id' | 'shortTitle' | 'text' | 'orientation' | 'stageType' | 'spotName' | 'section'
  > &
    Partial<Pick<PlannedShot, 'cameraWorkId'>>,
  backdrop: string
): ScenePropPlacement[] {
  const cue = `${shot.spotName || ''} ${shot.shortTitle || ''} ${shot.text || ''}`;
  let hash = 0;
  for (let i = 0; i < shot.id.length; i++) {
    hash = (hash * 31 + shot.id.charCodeAt(i)) | 0;
  }
  const sideFlip = Math.abs(hash) % 2 === 0 ? 1 : -1;
  const fgSide = shot.orientation === 'foreground-reveal' ? 1.45 : 2.15;

  const makeProp = (
    idx: number,
    propId: Exclude<ScenePropId, 'custom-glb'>,
    x: number,
    z: number,
    rotationYDeg = 0,
    scale = 1.0,
    y = 0
  ): ScenePropPlacement => ({
    id: `auto-${shot.id}-${idx}`,
    propId,
    x: Number(x.toFixed(2)),
    y: Number(y.toFixed(2)),
    z: Number(z.toFixed(2)),
    rotationYDeg,
    scale,
  });

  // 駅ホームは既存ステージに線路・車両・屋根・ベンチがあるため干渉物を増やさない
  if (backdrop === 'station') {
    return [];
  }

  // カフェ店内(table)および対面テーブル越しは既存ステージにテーブルセットがあるため重複配置を避ける
  if (
    (backdrop === 'cafe-interior' && shot.stageType === 'table') ||
    shot.cameraWorkId === 'table-across'
  ) {
    return [];
  }

  if (
    backdrop === 'shrine' ||
    backdrop === 'temple' ||
    /神社|寺|院|観音|大仏|鳥居|参道|稲荷|大社|神宮|八幡宮/.test(cue)
  ) {
    // 参道(x=-1.1..1.1)と既存鳥居・本堂を避け、左右外側に松または桜を添える
    const treeId = /桜|さくら|花見/.test(cue) ? 'sakura-tree' : 'pine-tree';
    return [
      makeProp(0, treeId, -2.75 * sideFlip, -2.4, 20, 1.1),
      makeProp(1, treeId, 2.75 * sideFlip, 0.85, -15, 0.95),
    ];
  }

  if (/桜|さくら|花見/.test(cue)) {
    return [
      makeProp(0, 'sakura-tree', -2.35 * sideFlip, -2.2, 15, 1.15),
      makeProp(1, 'sakura-tree', fgSide * sideFlip, 1.05, -25, 0.95),
      makeProp(2, 'park-bench', 2.0 * sideFlip, -1.2, -25 * sideFlip, 1.0),
    ];
  }

  if (/部屋|ホテル|デスク|作業|パソコン/.test(cue)) {
    return [
      makeProp(0, 'desk', 0, -0.9, 0, 1.0),
      makeProp(1, 'chair', 0, -0.2, 180, 1.0),
    ];
  }

  if (
    backdrop === 'cafe-interior' ||
    backdrop === 'cafe-entrance' ||
    /カフェ|コーヒー|珈琲|喫茶|ラテ|ベーカリー|テラス/.test(cue)
  ) {
    const props = [
      makeProp(0, 'cafe-table', 1.3 * sideFlip, -1.1, 0, 1.0),
      makeProp(1, 'chair', 0.72 * sideFlip, -1.05, 85 * sideFlip, 1.0),
      makeProp(2, 'chair', 1.88 * sideFlip, -1.15, -90 * sideFlip, 1.0),
    ];
    if (backdrop === 'cafe-entrance') {
      props.push(makeProp(3, 'street-lamp', -2.15 * sideFlip, -1.8, 0, 0.95));
      props.push(makeProp(4, 'green-tree', fgSide * sideFlip, 0.95, 10, 0.9));
    }
    return props;
  }

  if (backdrop === 'sea' || /海|浜|ビーチ|港|海岸|岬|桟橋/.test(cue)) {
    // 海面(z < -1.8)を避け、砂浜エリア(z >= 0.6)の左右へ配置する
    return [
      makeProp(0, 'park-bench', -2.1 * sideFlip, 0.75, 25 * sideFlip, 1.0),
      makeProp(1, 'pine-tree', 2.35 * sideFlip, 1.15, -20, 0.95),
    ];
  }

  if (backdrop === 'town') {
    // 鎌倉・商店街：歩道脇の街灯（＋桜スポットなら桜）を石畳中央を避けて配置
    const props = [
      makeProp(0, 'street-lamp', -2.15 * sideFlip, -1.5, 0, 0.95),
      makeProp(1, 'street-lamp', 2.15 * sideFlip, -3.6, 180, 0.95),
    ];
    if (/自転車|サイクリング/.test(cue)) {
      props.push(makeProp(2, 'bicycle', 1.95 * sideFlip, -0.8, -75 * sideFlip, 1.0));
    }
    return props;
  }

  if (backdrop === 'city' || backdrop === 'night-city') {
    // 都心街並み：歩道段差(y=0.1, |x|>=2.2)の上に街灯と街路樹を配置し横断歩道と干渉させない
    return [
      makeProp(0, 'street-lamp', -2.25 * sideFlip, -1.6, 0, 1.0, 0.1),
      makeProp(1, 'green-tree', 2.4 * sideFlip, 0.85, 20, 0.9, 0.1),
    ];
  }

  if (/撮影|三脚|ロケ|公園|広場/.test(cue)) {
    return [
      makeProp(0, 'park-bench', -1.9 * sideFlip, -1.3, 18 * sideFlip, 1.0),
      makeProp(1, 'green-tree', fgSide * sideFlip, 1.0, 0, 1.0),
      makeProp(2, 'camera-tripod', 1.65 * sideFlip, -0.6, -150 * sideFlip, 1.0),
    ];
  }

  // デフォルト（mountain / 自然・一般スポット）：奥行き＋前景の参考になる木とベンチ
  return [
    makeProp(0, 'pine-tree', -2.4 * sideFlip, -2.5, 10, 1.15),
    makeProp(1, 'green-tree', fgSide * sideFlip, 1.05, -25, 0.92),
    makeProp(2, 'park-bench', 1.9 * sideFlip, -1.4, -22 * sideFlip, 1.0),
  ];
}
