import {
  CAMERA_WORKS,
  EMOTION_KEYWORDS,
  LOCATION_TAGS,
  SUBJECT_OPTIONS,
  getDefaultFocalForShotSize,
  isShotWithPerson,
} from '../data/knowledgeBase';
import {
  CameraAdjustment,
  CameraAngleType,
  FocalLengthOption,
  PlannedShot,
  SectionRole,
  ShotSize,
  ShotTemplate,
  StageSceneType,
  SubjectOrientation,
} from '../types';

const CUSTOM_TEMPLATES_STORAGE_KEY = 'otoconte_custom_shot_templates_v1';

const VALID_ROLES: SectionRole[] = ['intro', 'build', 'peak', 'outro'];
const VALID_SHOT_SIZES: ShotSize[] = ['超引き', '引き', 'ミドル', '寄り', '超寄り'];
const VALID_FOCALS: FocalLengthOption[] = ['16mm', '24mm', '35mm', '50mm', '85mm'];
const VALID_ORIENTATIONS: SubjectOrientation[] = [
  'landscape-only',
  'architecture-space',
  'nature-detail',
  'foreground-reveal',
  'from-behind',
  'side-profile',
  'look-back',
  'front-view',
  'over-shoulder',
  'low-feet',
  'hands-detail',
];
const VALID_ANGLES: CameraAngleType[] = [
  'eye-level',
  'low-angle',
  'ground-level',
  'high-angle',
  'top-down',
  'dutch-angle',
];
const VALID_STAGE_TYPES: StageSceneType[] = ['person', 'landscape', 'street', 'table'];
const VALID_CATEGORIES: ShotTemplate['category'][] = [
  '全景',
  '人物',
  '手元',
  '移動',
  '空・光',
  'ディテール',
];

function clampNumber(val: unknown, min: number, max: number): number | undefined {
  if (typeof val !== 'number' || !Number.isFinite(val)) return undefined;
  return Math.max(min, Math.min(max, val));
}

export function sanitizeCameraAdjust(raw: unknown): CameraAdjustment | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const distanceScale = clampNumber(obj.distanceScale, 0.5, 1.8);
  const heightOffset = clampNumber(obj.heightOffset, -0.9, 1.5);
  const azimuthOffsetDeg = clampNumber(obj.azimuthOffsetDeg, -180, 180);
  const tiltOffset = clampNumber(obj.tiltOffset, -1.2, 1.5);
  const focalLengthMm = clampNumber(obj.focalLengthMm, 14, 105);
  const rollOffsetDeg = clampNumber(obj.rollOffsetDeg, -25, 25);

  const cleaned: CameraAdjustment = {};
  if (distanceScale !== undefined && Math.abs(distanceScale - 1.0) > 0.005) {
    cleaned.distanceScale = Number(distanceScale.toFixed(2));
  }
  if (heightOffset !== undefined && Math.abs(heightOffset) > 0.005) {
    cleaned.heightOffset = Number(heightOffset.toFixed(2));
  }
  if (azimuthOffsetDeg !== undefined && Math.abs(azimuthOffsetDeg) >= 1) {
    cleaned.azimuthOffsetDeg = Math.round(azimuthOffsetDeg);
  }
  if (tiltOffset !== undefined && Math.abs(tiltOffset) > 0.005) {
    cleaned.tiltOffset = Number(tiltOffset.toFixed(2));
  }
  if (focalLengthMm !== undefined) {
    cleaned.focalLengthMm = Math.round(focalLengthMm);
  }
  if (rollOffsetDeg !== undefined && Math.abs(rollOffsetDeg) >= 0.5) {
    cleaned.rollOffsetDeg = Number(rollOffsetDeg.toFixed(1));
  }

  return Object.keys(cleaned).length > 0 ? cleaned : undefined;
}

export function loadCustomShotTemplates(): ShotTemplate[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(CUSTOM_TEMPLATES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ShotTemplate =>
        Boolean(item && typeof item.id === 'string' && typeof item.shortTitle === 'string')
    );
  } catch {
    return [];
  }
}

export function saveCustomShotTemplates(templates: ShotTemplate[]): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(CUSTOM_TEMPLATES_STORAGE_KEY, JSON.stringify(templates));
  } catch {
    // localStorage 容量超過やプライベートモード時は無視
  }
}

export function addCustomShotTemplates(newTemplates: ShotTemplate[]): ShotTemplate[] {
  const existing = loadCustomShotTemplates();
  const incomingIds = new Set(newTemplates.map((t) => t.id));
  const merged = [
    ...newTemplates,
    ...existing.filter((item) => !incomingIds.has(item.id)),
  ];
  saveCustomShotTemplates(merged);
  return merged;
}

export function deleteCustomShotTemplate(id: string): ShotTemplate[] {
  const next = loadCustomShotTemplates().filter((item) => item.id !== id);
  saveCustomShotTemplates(next);
  return next;
}

export function createCustomTemplateFromShot(
  shot: PlannedShot,
  options?: {
    title?: string;
    sourceNote?: string;
    subject?: string;
    locations?: string[];
    emotions?: string[];
  }
): ShotTemplate {
  const hasPerson = isShotWithPerson(shot, options?.subject);
  const cleanedAdjust = sanitizeCameraAdjust(shot.cameraAdjust);
  const title = (options?.title || shot.shortTitle || 'マイ構図').trim();

  const subjects = hasPerson
    ? ['恋人・パートナー', '友達', '自分']
    : [...SUBJECT_OPTIONS];

  const category: ShotTemplate['category'] = hasPerson
    ? '人物'
    : shot.orientation === 'hands-detail'
      ? '手元'
      : shot.orientation === 'nature-detail'
        ? 'ディテール'
        : '全景';

  return {
    id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    role: shot.section || 'build',
    category,
    shortTitle: title,
    text: shot.text || '3Dスタジオで調整したマイ構図',
    shotSize: shot.shotSize || 'ミドル',
    defaultFocalLength: shot.focalLength || getDefaultFocalForShotSize(shot.shotSize),
    orientation: shot.orientation || (hasPerson ? 'front-view' : 'landscape-only'),
    angle: shot.angle || 'eye-level',
    compositionRule: shot.compositionRule || 'カスタム構図',
    cameraWorkId: shot.cameraWorkId || 'fix',
    locations:
      options?.locations && options.locations.length > 0
        ? Array.from(new Set([...options.locations, '汎用']))
        : ['汎用', ...LOCATION_TAGS.slice(0, 4)],
    subjects,
    emotions:
      options?.emotions && options.emotions.length > 0
        ? options.emotions
        : ['シネマティック', 'ノスタルジック'],
    ambientNote: shot.ambientNote || '環境音を自然に残す',
    lightingNote: shot.lightingNote || '光の向きを確認して撮る',
    transitionNote: shot.transitionNote || '前後の画角サイズ差をつけて繋ぐ',
    stageType: shot.stageType || (hasPerson ? 'person' : 'landscape'),
    includesPerson: hasPerson,
    defaultCameraAdjust: cleanedAdjust,
    sourceNote: options?.sourceNote?.trim() || 'マイ調整から保存',
    isCustom: true,
  };
}

function closestFocalOption(mm?: number): FocalLengthOption | null {
  if (typeof mm !== 'number' || !Number.isFinite(mm)) return null;
  const nums: { opt: FocalLengthOption; val: number }[] = [
    { opt: '16mm', val: 16 },
    { opt: '24mm', val: 24 },
    { opt: '35mm', val: 35 },
    { opt: '50mm', val: 50 },
    { opt: '85mm', val: 85 },
  ];
  let best = nums[2];
  let bestDiff = Infinity;
  for (const n of nums) {
    const diff = Math.abs(n.val - mm);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = n;
    }
  }
  return best.opt;
}

export function parseMvShotPatternsFromText(rawText: string): {
  templates: ShotTemplate[];
  error?: string;
} {
  if (!rawText || !rawText.trim()) {
    return { templates: [], error: 'テキストが空です。JSON配列を貼り付けてください。' };
  }

  try {
    const codeBlockMatch = rawText.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidateStr = codeBlockMatch ? codeBlockMatch[1].trim() : rawText.trim();

    let parsed: unknown;
    const arrayStart = candidateStr.indexOf('[');
    const arrayEnd = candidateStr.lastIndexOf(']');
    const objStart = candidateStr.indexOf('{');
    const objEnd = candidateStr.lastIndexOf('}');

    if (arrayStart !== -1 && arrayEnd > arrayStart && (objStart === -1 || arrayStart < objStart)) {
      parsed = JSON.parse(candidateStr.slice(arrayStart, arrayEnd + 1));
    } else if (objStart !== -1 && objEnd > objStart) {
      const obj = JSON.parse(candidateStr.slice(objStart, objEnd + 1)) as Record<string, unknown>;
      parsed = Array.isArray(obj.shots)
        ? obj.shots
        : Array.isArray(obj.templates)
          ? obj.templates
          : [obj];
    } else {
      return {
        templates: [],
        error: 'JSON形式のデータが見つかりませんでした。抽出プロンプトの結果をそのまま貼り付けてください。',
      };
    }

    if (!Array.isArray(parsed) || parsed.length === 0) {
      return {
        templates: [],
        error: '有効なショット配列が見つかりませんでした。',
      };
    }

    const templates: ShotTemplate[] = [];
    parsed.forEach((rawItem, idx) => {
      if (!rawItem || typeof rawItem !== 'object') return;
      const item = rawItem as Record<string, unknown>;
      const shortTitle =
        typeof item.shortTitle === 'string' && item.shortTitle.trim()
          ? item.shortTitle.trim()
          : typeof item.title === 'string' && item.title.trim()
            ? item.title.trim()
            : '';
      const text =
        typeof item.text === 'string' && item.text.trim()
          ? item.text.trim()
          : typeof item.description === 'string' && item.description.trim()
            ? item.description.trim()
            : shortTitle;

      if (!shortTitle && !text) return;

      const role: SectionRole = VALID_ROLES.includes(item.role as SectionRole)
        ? (item.role as SectionRole)
        : VALID_ROLES.includes(item.section as SectionRole)
          ? (item.section as SectionRole)
          : 'build';

      const shotSize: ShotSize = VALID_SHOT_SIZES.includes(item.shotSize as ShotSize)
        ? (item.shotSize as ShotSize)
        : 'ミドル';

      const defaultCameraAdjust = sanitizeCameraAdjust(
        item.defaultCameraAdjust || item.cameraAdjust
      );

      const rawFocal = item.defaultFocalLength || item.focalLength;
      const defaultFocalLength: FocalLengthOption = VALID_FOCALS.includes(
        rawFocal as FocalLengthOption
      )
        ? (rawFocal as FocalLengthOption)
        : closestFocalOption(defaultCameraAdjust?.focalLengthMm) ||
          getDefaultFocalForShotSize(shotSize);

      const orientation: SubjectOrientation = VALID_ORIENTATIONS.includes(
        item.orientation as SubjectOrientation
      )
        ? (item.orientation as SubjectOrientation)
        : 'landscape-only';

      const angle: CameraAngleType = VALID_ANGLES.includes(item.angle as CameraAngleType)
        ? (item.angle as CameraAngleType)
        : 'eye-level';

      const validCameraIds = new Set(CAMERA_WORKS.map((c) => c.id));
      const cameraWorkId =
        typeof item.cameraWorkId === 'string' && validCameraIds.has(item.cameraWorkId)
          ? item.cameraWorkId
          : 'fix';

      const includesPerson =
        typeof item.includesPerson === 'boolean'
          ? item.includesPerson
          : isShotWithPerson({ orientation, stageType: 'landscape' });

      const stageType: StageSceneType = VALID_STAGE_TYPES.includes(
        item.stageType as StageSceneType
      )
        ? (item.stageType as StageSceneType)
        : includesPerson
          ? 'person'
          : 'landscape';

      const category: ShotTemplate['category'] = VALID_CATEGORIES.includes(
        item.category as ShotTemplate['category']
      )
        ? (item.category as ShotTemplate['category'])
        : includesPerson
          ? '人物'
          : '全景';

      const locations = Array.isArray(item.locations)
        ? item.locations.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        : ['汎用'];
      if (!locations.includes('汎用')) locations.push('汎用');

      const subjects =
        Array.isArray(item.subjects) && item.subjects.length > 0
          ? item.subjects.filter((v): v is string => typeof v === 'string')
          : includesPerson
            ? ['恋人・パートナー', '友達', '自分']
            : [...SUBJECT_OPTIONS];

      const emotions =
        Array.isArray(item.emotions) && item.emotions.length > 0
          ? item.emotions.filter((v): v is string => typeof v === 'string')
          : EMOTION_KEYWORDS.slice(0, 3);

      templates.push({
        id:
          typeof item.id === 'string' && item.id.trim()
            ? item.id.trim()
            : `mv-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
        role,
        category,
        shortTitle: shortTitle || text.slice(0, 22),
        text: text || shortTitle,
        shotSize,
        defaultFocalLength,
        orientation,
        angle,
        compositionRule:
          typeof item.compositionRule === 'string' && item.compositionRule.trim()
            ? item.compositionRule.trim()
            : 'MV抽出パターン',
        cameraWorkId,
        locations,
        subjects,
        emotions,
        ambientNote:
          typeof item.ambientNote === 'string' && item.ambientNote.trim()
            ? item.ambientNote.trim()
            : '現場の環境音を活かす',
        lightingNote:
          typeof item.lightingNote === 'string' && item.lightingNote.trim()
            ? item.lightingNote.trim()
            : '自然光・逆光を意識して撮る',
        transitionNote:
          typeof item.transitionNote === 'string' && item.transitionNote.trim()
            ? item.transitionNote.trim()
            : '前後の画角サイズ差をつけて繋ぐ',
        stageType,
        includesPerson,
        defaultCameraAdjust,
        sourceNote:
          typeof item.sourceNote === 'string' && item.sourceNote.trim()
            ? item.sourceNote.trim()
            : 'MV参考から取り込み',
        isCustom: true,
      });
    });

    if (templates.length === 0) {
      return {
        templates: [],
        error: '有効なショット項目（shortTitle または text）が含まれていませんでした。',
      };
    }

    return { templates };
  } catch {
    return {
      templates: [],
      error: 'JSONの解析に失敗しました。括弧やカンマの欠けがないか確認してください。',
    };
  }
}

export function buildMvExtractionPrompt(mvMemo?: string): string {
  const workIds = CAMERA_WORKS.map((c) => `${c.id}(${c.shortName})`).join(', ');
  return `あなたは映像演出の分析アシスタントです。私が参考にしたいMVやショート動画から「一眼カメラやスマホで旅行Vlogに再現できる良いカメラワーク・構図」だけを抽出し、オトコンテに取り込めるJSON配列を作成してください。

【対象映像・メモ】
${mvMemo?.trim() ? mvMemo.trim() : '（ここにMVのURL、曲名、またはスクショ画像・タイムスタンプの印象を添えてAIに渡してください）'}

【抽出ルール】
- 特撮やドローン専用の不可能な動きは除き、手持ち・すり足・ズーム・ジンバル等で撮れる表現だけを3〜6個選ぶこと
- 人物が映らない風景・空間・小物ショットも含めること（その場合は includesPerson を false にする）
- role: "intro" | "build" | "peak" | "outro"
- shotSize: "超引き" | "引き" | "ミドル" | "寄り" | "超寄り"
- defaultFocalLength: "16mm" | "24mm" | "35mm" | "50mm" | "85mm"
- orientation: "landscape-only" | "architecture-space" | "nature-detail" | "foreground-reveal" | "from-behind" | "side-profile" | "look-back" | "front-view" | "over-shoulder" | "low-feet" | "hands-detail"
- angle: "eye-level" | "low-angle" | "ground-level" | "high-angle" | "top-down" | "dutch-angle"
- cameraWorkId: 次のいずれかを使用 → ${workIds}
- stageType: "landscape" | "street" | "table" | "person"

【出力形式】最後に必ず \`\`\`json ... \`\`\` のコードブロックでJSON配列のみを出力してください。
\`\`\`json
[
  {
    "role": "build",
    "shortTitle": "木立を前ボケに抜ける横スライド",
    "text": "手前の木の幹をぼかしながらカニ歩きで横へ動き、奥の建物と光を立体的に見せる",
    "shotSize": "ミドル",
    "defaultFocalLength": "35mm",
    "orientation": "foreground-reveal",
    "angle": "eye-level",
    "compositionRule": "前ボケ二層パララックス",
    "cameraWorkId": "truck-slide",
    "stageType": "landscape",
    "includesPerson": false,
    "locations": ["山・高原", "街", "汎用"],
    "emotions": ["シネマティック", "ノスタルジック"],
    "lightingNote": "斜光で木漏れ日が入るタイミング",
    "sourceNote": "参考MV 0:42〜"
  }
]
\`\`\``;
}
