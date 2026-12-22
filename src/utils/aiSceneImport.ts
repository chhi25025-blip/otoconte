import {
  ForegroundFramingStyle,
  PlannedShot,
  ScenePropId,
  ScenePropPlacement,
  StagePathStyle,
  TimeOfDay,
} from '../types';
import { SCENE_PROP_CATALOG } from './scenePropsCatalog';
import {
  LOCATION_BACKDROP_LABELS,
  LocationBackdropType,
} from './studio3dScene';

export interface ParsedPhotoSceneConfig {
  backdrop?: LocationBackdropType;
  pathStyle?: StagePathStyle;
  foregroundFraming?: ForegroundFramingStyle;
  timeOfDay?: TimeOfDay;
  shortTitle?: string;
  text?: string;
  sceneProps: ScenePropPlacement[];
}

const VALID_BACKDROPS = new Set<string>(Object.keys(LOCATION_BACKDROP_LABELS));
const VALID_PATH_STYLES = new Set<StagePathStyle>([
  'straight',
  'curve',
  'stairs',
  'plaza',
]);
const VALID_FRAMING_STYLES = new Set<ForegroundFramingStyle>([
  'none',
  'gate',
  'leaves',
]);
const VALID_PROP_IDS = new Set<string>(SCENE_PROP_CATALOG.map((p) => p.id));

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Number(n.toFixed(2))));
}

export function buildPhotoToScenePrompt(
  shot: Pick<PlannedShot, 'shortTitle' | 'text' | 'spotName'>,
  locationTags?: string[]
): string {
  const spotLabel = shot.spotName || locationTags?.join('・') || '撮影スポット';
  return `あなたは映像撮影の3D美術スタッフです。添付した写真（${spotLabel}）の雰囲気・道や階段の形・周囲のオブジェクト配置を読み取り、以下のJSON形式のみを出力してください。

【現在のカット】
- タイトル: ${shot.shortTitle}
- メモ: ${shot.text || 'なし'}

【選べる値】
- backdrop: "temple" | "shrine" | "town" | "city" | "night-city" | "mountain" | "sea" | "station" | "cafe-entrance" | "cafe-interior"
- pathStyle: "straight"（直線） | "curve"（カーブ） | "stairs"（階段） | "plaza"（広場）
- foregroundFraming: "none" | "gate"（門・柱の額縁） | "leaves"（手前の葉・前ボケ）
- propId: "sakura-tree" | "green-tree" | "pine-tree" | "park-bench" | "street-lamp" | "torii" | "desk" | "cafe-table" | "chair" | "car" | "bicycle" | "camera-tripod"
- 座標系: 人物が(x=0, z=0)、カメラは(+Z側)から奥(-Z側)を向いています。左右がx(-5〜5)、手前(+2.5)〜奥(-6.5)がzです。

【出力形式（JSONのみ・最大8個まで）】
\`\`\`json
{
  "backdrop": "temple",
  "pathStyle": "stairs",
  "foregroundFraming": "leaves",
  "shortTitle": "写真の特徴を活かした短いタイトル",
  "text": "写真に合わせた具体的な撮り方メモ",
  "sceneProps": [
    { "propId": "pine-tree", "x": -2.4, "y": 0, "z": -2.2, "rotationYDeg": 15, "scale": 1.1 }
  ]
}
\`\`\``;
}

export function parsePhotoSceneJson(
  rawText: string
): { config: ParsedPhotoSceneConfig | null; error?: string } {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { config: null, error: 'AIが出力したJSONを貼り付けてください。' };
  }

  const codeMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = codeMatch ? codeMatch[1].trim() : trimmed;
  const objStart = candidate.indexOf('{');
  const objEnd = candidate.lastIndexOf('}');
  if (objStart === -1 || objEnd === -1 || objEnd <= objStart) {
    return {
      config: null,
      error: 'JSON形式（{ ... }）が見つかりませんでした。',
    };
  }

  try {
    const parsed = JSON.parse(candidate.slice(objStart, objEnd + 1)) as Record<
      string,
      unknown
    >;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { config: null, error: 'JSONオブジェクト形式で入力してください。' };
    }

    const backdrop =
      typeof parsed.backdrop === 'string' && VALID_BACKDROPS.has(parsed.backdrop)
        ? (parsed.backdrop as LocationBackdropType)
        : undefined;
    const pathStyle =
      typeof parsed.pathStyle === 'string' &&
      VALID_PATH_STYLES.has(parsed.pathStyle as StagePathStyle)
        ? (parsed.pathStyle as StagePathStyle)
        : undefined;
    const foregroundFraming =
      typeof parsed.foregroundFraming === 'string' &&
      VALID_FRAMING_STYLES.has(
        parsed.foregroundFraming as ForegroundFramingStyle
      )
        ? (parsed.foregroundFraming as ForegroundFramingStyle)
        : undefined;

    const rawProps = Array.isArray(parsed.sceneProps) ? parsed.sceneProps : [];
    const sceneProps: ScenePropPlacement[] = [];
    rawProps.slice(0, 12).forEach((item, idx) => {
      if (!item || typeof item !== 'object') return;
      const obj = item as Record<string, unknown>;
      const rawId = typeof obj.propId === 'string' ? obj.propId : '';
      if (!VALID_PROP_IDS.has(rawId)) return;
      sceneProps.push({
        id: `ai-prop-${Date.now()}-${idx}`,
        propId: rawId as Exclude<ScenePropId, 'custom-glb'>,
        x: clampNum(obj.x, -6, 6, 0),
        y: clampNum(obj.y, 0, 2, 0),
        z: clampNum(obj.z, -7, 3, -2),
        rotationYDeg: clampNum(obj.rotationYDeg, -180, 180, 0),
        scale: clampNum(obj.scale, 0.4, 2.5, 1),
      });
    });

    if (
      !backdrop &&
      !pathStyle &&
      !foregroundFraming &&
      sceneProps.length === 0
    ) {
      const freeform = parseFreeformPhotoSceneJson(parsed);
      if (!freeform) {
        return {
          config: null,
          error:
            '有効な背景・環境情報（scene_type / environment / backdrop 等）が見つかりませんでした。',
        };
      }
      return { config: freeform };
    }

    return {
      config: {
        backdrop,
        pathStyle,
        foregroundFraming,
        shortTitle:
          typeof parsed.shortTitle === 'string' && parsed.shortTitle.trim()
            ? parsed.shortTitle.trim().slice(0, 60)
            : undefined,
        text:
          typeof parsed.text === 'string' && parsed.text.trim()
            ? parsed.text.trim().slice(0, 180)
            : undefined,
        sceneProps,
      },
    };
  } catch {
    return {
      config: null,
      error: 'JSONの解析に失敗しました。記号の欠けがないか確認してください。',
    };
  }
}

function collectTextValues(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectTextValues(item, out);
  } else if (value && typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) {
      collectTextValues(v, out);
    }
  }
  return out;
}

function parseFreeformPhotoSceneJson(
  parsed: Record<string, unknown>
): ParsedPhotoSceneConfig | null {
  const allText = collectTextValues(parsed).join(' ').toLowerCase();
  if (!allText.trim()) return null;

  const hasSceneKeys = Boolean(
    parsed.scene_type ||
      parsed.subject ||
      parsed.environment ||
      parsed.lighting ||
      parsed.camera ||
      parsed.setting ||
      parsed.location
  );
  if (!hasSceneKeys && allText.length < 12) return null;

  let backdrop: LocationBackdropType = 'mountain';
  if (/temple|pagoda|buddhist|禅|寺|仏堂|観音|大仏/.test(allText)) {
    backdrop = 'temple';
  } else if (/shrine|torii|jinja|神社|鳥居|稲荷/.test(allText)) {
    backdrop = 'shrine';
  } else if (/cafe|coffee|bistro|restaurant|bakery|カフェ|喫茶/.test(allText)) {
    backdrop = /exterior|entrance|patio|terrace|street|外観|入口/.test(allText)
      ? 'cafe-entrance'
      : 'cafe-interior';
  } else if (/station|train|platform|railway|駅|電車|ホーム/.test(allText)) {
    backdrop = 'station';
  } else if (/beach|ocean|sea|coast|pier|harbor|海|砂浜|海岸/.test(allText)) {
    backdrop = 'sea';
  } else if (/night|neon|skyline|illuminat|夜景|イルミ/.test(allText) && !/forest|chapel|temple|shrine/.test(allText)) {
    backdrop = 'night-city';
  } else if (/alley|old town|historic|traditional|商店街|古都|町家/.test(allText)) {
    backdrop = 'town';
  } else if (/city|urban|skyscraper|crosswalk|downtown|街並|ビル/.test(allText)) {
    backdrop = 'city';
  }

  let pathStyle: StagePathStyle = 'straight';
  if (/stair|steps|staircase|石段|階段/.test(allText)) {
    pathStyle = 'stairs';
  } else if (/curve|curved|winding|bend|カーブ|曲が/.test(allText)) {
    pathStyle = 'curve';
  } else if (/plaza|square|courtyard|open space|広場/.test(allText)) {
    pathStyle = 'plaza';
  }

  let foregroundFraming: ForegroundFramingStyle = 'none';
  if (/archway|gate|doorframe|pillars|門|額縁/.test(allText)) {
    foregroundFraming = 'gate';
  } else if (/canopy|foliage|branches|leaves|overhanging|葉|枝|前ボケ/.test(allText)) {
    foregroundFraming = 'leaves';
  }

  let timeOfDay: TimeOfDay | undefined;
  if (/dusk|twilight|sunset|golden hour|夕方|夕暮れ|黄昏/.test(allText)) {
    timeOfDay = 'sunset';
  } else if (/night|midnight|darkness|夜間|夜/.test(allText)) {
    timeOfDay = 'night';
  } else if (/dawn|sunrise|morning|朝/.test(allText)) {
    timeOfDay = 'morning';
  } else if (/noon|midday|daylight|sunny|昼/.test(allText)) {
    timeOfDay = 'day';
  }

  const sceneProps: ScenePropPlacement[] = [];
  const pushProp = (
    propId: Exclude<ScenePropId, 'custom-glb'>,
    x: number,
    y: number,
    z: number,
    rotationYDeg = 0,
    scale = 1.0
  ) => {
    if (sceneProps.length >= 10) return;
    sceneProps.push({
      id: `ai-prop-${Date.now()}-${sceneProps.length}`,
      propId,
      x,
      y,
      z,
      rotationYDeg,
      scale,
    });
  };

  if (/pine|evergreen|conifer|forest|針葉樹|杉|松|森/.test(allText)) {
    pushProp('pine-tree', -2.55, 0, -1.6, 15, 1.15);
    pushProp('pine-tree', 2.55, 0, -2.4, -20, 1.2);
  }
  if (/sakura|cherry blossom|桜/.test(allText)) {
    pushProp('sakura-tree', -2.35, 0, -1.2, 10, 1.05);
    pushProp('sakura-tree', 2.35, 0, -2.8, -15, 1.1);
  } else if (/deciduous|tree|foliage|木/.test(allText)) {
    pushProp('green-tree', -2.9, 0, -3.5, 25, 1.0);
    pushProp('green-tree', 2.85, 0, -0.9, -30, 0.95);
  }

  if (/lantern|lamp|candle|light|街灯|灯籠|ランタン/.test(allText)) {
    pushProp('street-lamp', -1.65, 0, -1.1, 0, 0.85);
    pushProp('street-lamp', 1.65, 0, -2.6, 180, 0.85);
  }
  if (/bench|ベンチ/.test(allText)) {
    pushProp('park-bench', -1.9, 0, -0.6, 20, 1.0);
  }
  if (/torii|鳥居/.test(allText) && backdrop !== 'shrine') {
    pushProp('torii', 0, 0, -3.2, 0, 1.0);
  }
  if (/bicycle|bike|自転車/.test(allText)) {
    pushProp('bicycle', 1.85, 0, -0.8, -70, 1.0);
  }
  if (/car|vehicle|車/.test(allText)) {
    pushProp('car', 2.4, 0, -2.8, 0, 1.0);
  }
  if (/table|テーブル/.test(allText)) {
    pushProp('cafe-table', 0, 0, -1.4, 0, 1.0);
  }
  if (/chair|椅子/.test(allText)) {
    pushProp('chair', 0.65, 0, -1.3, -90, 1.0);
  }

  const cameraObj =
    parsed.camera && typeof parsed.camera === 'object'
      ? (parsed.camera as Record<string, unknown>)
      : null;
  const lensText =
    cameraObj && typeof cameraObj.lens === 'string' ? cameraObj.lens : '';
  const angleText =
    cameraObj && typeof cameraObj.angle === 'string' ? cameraObj.angle : '';
  const sceneTypeText =
    typeof parsed.scene_type === 'string' ? parsed.scene_type : '';

  const noteParts = [sceneTypeText, lensText, angleText]
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    backdrop,
    pathStyle,
    foregroundFraming,
    timeOfDay,
    text:
      noteParts.length > 0
        ? `写真JSONより自動変換: ${noteParts.join(' / ')}`.slice(0, 180)
        : undefined,
    sceneProps,
  };
}
