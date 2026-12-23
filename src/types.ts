export type SectionRole = 'intro' | 'build' | 'peak' | 'outro';
export type ShotSize = '超引き' | '引き' | 'ミドル' | '寄り' | '超寄り';
export type FocalLengthOption = '16mm' | '24mm' | '35mm' | '50mm' | '85mm';
export type ToneType = 'bright' | 'neutral' | 'dark';
export type EmotionCurveType = 'flat' | 'deepen' | 'wave' | 'light-ending';
export type MotionIntensity = 'low' | 'medium' | 'high'; // カメラワーク（動き）の多さ
export type PatternKey = 'A' | 'B' | 'C';
export type AspectRatio = '16:9' | '9:16';
export type ScopeMode = 'single-spot' | 'multi-spot';
export type StageSceneType = 'person' | 'landscape' | 'street' | 'table';
export type SpotWeight = 'main' | 'bridge' | 'skip';
export type FocusTarget = 'subject' | 'background' | 'foreground';
export type PersonCountMode = 1 | 2;
export type TimeOfDay = 'morning' | 'day' | 'sunset' | 'night';
export type StagePathStyle = 'straight' | 'curve' | 'stairs' | 'plaza';
export type ForegroundFramingStyle = 'none' | 'gate' | 'leaves';
export type AvenueTreeStyle = 'green' | 'ginkgo' | 'sakura';

export interface StageEnvDecor {
  avenueTrees?: AvenueTreeStyle | null;
  avenueLamps?: boolean;
  forestFill?: boolean;
  removedItemIds?: string[];
}

export type SubjectOrientation =
  | 'landscape-only'
  | 'architecture-space'
  | 'nature-detail'
  | 'foreground-reveal'
  | 'from-behind'
  | 'side-profile'
  | 'look-back'
  | 'front-view'
  | 'over-shoulder'
  | 'low-feet'
  | 'hands-detail';

export type CameraAngleType =
  | 'eye-level'
  | 'low-angle'
  | 'ground-level'
  | 'high-angle'
  | 'top-down'
  | 'dutch-angle';

export interface CameraWork {
  id: string;
  name: string;
  shortName: string;
  isStatic: boolean;
  speed: '静止' | 'ゆっくり' | '普通' | '速い';
  equipment: string;
  goodForEmotions: string[];
  goodForRoles: SectionRole[];
  effect: string;
  companionTip: string;
  caution?: string;
  synonyms?: string[];
  easing?: string;
  difficulty?: '低' | '中' | '高';
  maxPerPlan?: number | null;
  specialOnly?: boolean;
}

export interface CameraLensSpec {
  id: string;
  label?: string;
  minMm: number;
  maxMm: number;
}

export interface CameraAdjustment {
  distanceScale?: number;
  heightOffset?: number;
  azimuthOffsetDeg?: number;
  tiltOffset?: number;
  focalLengthMm?: number;
  rollOffsetDeg?: number;
}

export interface ShotTemplate {
  id: string;
  role: SectionRole;
  category: '全景' | '人物' | '手元' | '移動' | '空・光' | 'ディテール';
  shortTitle: string;
  text: string;
  shotSize: ShotSize;
  defaultFocalLength: FocalLengthOption;
  orientation: SubjectOrientation;
  angle: CameraAngleType;
  compositionRule: string;
  cameraWorkId: string;
  locations: string[];
  subjects: string[];
  emotions: string[];
  ambientNote: string;
  lightingNote: string;
  transitionNote: string;
  stageType: StageSceneType;
  includesPerson?: boolean;
  personCount?: 0 | 1 | 2;
  focusTarget?: FocusTarget;
  hasLandmarkBackdrop?: boolean;
  defaultCameraAdjust?: CameraAdjustment;
  sourceNote?: string;
  isCustom?: boolean;
}

export interface SpotPlanItem {
  id: string;
  name: string;
  category: string;
  arrivalTime: string;
  stayMinutes: number;
  day: number;
  transport?: 'car' | 'walk' | string;
  lat?: number;
  lng?: number;
  memo?: string;
  weight: SpotWeight;
  lightingSummary?: string;
  recommendedPeakWindow?: string;
}

export type ActorPosePreset =
  | 'auto'
  | 'standing'
  | 'looking-up'
  | 'walking'
  | 'sitting'
  | 'pointing'
  | 'waving';

export interface ActorPose {
  preset?: ActorPosePreset;
  bodyYawDeg?: number;
  headPitchDeg?: number;
  headYawDeg?: number;
  leftArmPitchDeg?: number;
  leftArmRollDeg?: number;
  rightArmPitchDeg?: number;
  rightArmRollDeg?: number;
}

export type PersonPropTone = 'bright' | 'extra';

export type ScenePropCategory =
  | '人物'
  | '自然'
  | '街・公園'
  | '建物'
  | '室内・カフェ'
  | '乗り物・小物';

export type ScenePropId =
  | 'person-standing'
  | 'person-walking'
  | 'person-sitting'
  | 'person-waving'
  | 'person-pointing'
  | 'sakura-tree'
  | 'green-tree'
  | 'pine-tree'
  | 'park-bench'
  | 'street-lamp'
  | 'torii'
  | 'chapel-building'
  | 'japanese-hall'
  | 'building-box'
  | 'desk'
  | 'cafe-table'
  | 'chair'
  | 'car'
  | 'bicycle'
  | 'camera-tripod'
  | 'custom-glb';

export interface ScenePropPlacement {
  id: string;
  propId: ScenePropId;
  label?: string;
  x: number;
  y: number;
  z: number;
  rotationYDeg: number;
  scale: number;
  customGlbId?: string;
  personTone?: PersonPropTone;
}

export interface PlannedShot {
  id: string;
  templateId: string;
  section: SectionRole;
  durationSec: number;
  shortTitle: string;
  text: string;
  shotSize: ShotSize;
  focalLength: FocalLengthOption;
  orientation: SubjectOrientation;
  angle: CameraAngleType;
  compositionRule: string;
  cameraWorkId: string;
  cameraWorkName: string;
  cameraWorkReason: string;
  ambientNote: string;
  lightingNote: string;
  transitionNote: string;
  stageType: StageSceneType;
  includesPerson?: boolean;
  personCount?: 0 | 1 | 2;
  focusTarget?: FocusTarget;
  hasLandmarkBackdrop?: boolean;
  cameraAdjust?: CameraAdjustment;
  actorPose?: ActorPose;
  sceneProps?: ScenePropPlacement[];
  facingAzimuthDeg?: number;
  spotLat?: number;
  spotLng?: number;
  stagePathStyle?: StagePathStyle;
  foregroundFraming?: ForegroundFramingStyle;
  envDecor?: StageEnvDecor;
  backdropOverride?: string;
  spotName?: string;
  spotTime?: string;
  energyLevel?: 'low' | 'mid' | 'high';
  isEssential: boolean;
  done: boolean;
}

export interface PatternPlan {
  key: PatternKey;
  name: string;
  subtitle: string;
  description: string;
  avgDurationSec: number;
  shots: PlannedShot[];
}

export interface Project {
  id: string;
  title: string;
  memo?: string;
  scopeMode: ScopeMode;
  aspectRatio: AspectRatio;
  locationTags: string[];
  subject: string;
  personCount?: PersonCountMode;
  cameraLenses?: CameraLensSpec[];
  timeOfDay?: TimeOfDay;
  songTitle?: string;
  durationSec: number;
  audioTrimStartSec?: number;
  audioFullDurationSec?: number;
  fullWaveformPeaks?: number[];
  bpm?: number;
  climaxDropSec?: number;
  emotions: string[];
  tone: ToneType;
  emotionCurve: EmotionCurveType;
  motionIntensity?: MotionIntensity;
  selectedPattern: PatternKey;
  patterns: Record<PatternKey, PlannedShot[]>;
  shots: PlannedShot[];
  spots?: SpotPlanItem[];
  tripDate?: string;
  waveformPeaks?: number[];
  audioFileName?: string;
  isAudioDriven?: boolean;
  createdAt: string;
  updatedAt?: string;
}
