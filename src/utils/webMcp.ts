import {
  ActorPose,
  ActorPosePreset,
  AspectRatio,
  CameraAdjustment,
  CameraAngleType,
  CameraLensSpec,
  EmotionCurveType,
  FocalLengthOption,
  MotionIntensity,
  PatternKey,
  PersonCountMode,
  Project,
  ScenePropId,
  ShotSize,
  SubjectOrientation,
  TimeOfDay,
  ToneType,
} from '../types';

export type BoardTab = 'audio' | 'compose' | 'practice' | 'shoot';

export interface WebMcpToolResponse {
  content: Array<{ type: 'text'; text: string }>;
}

export interface WebMcpToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
  execute: (args: Record<string, unknown>) => Promise<WebMcpToolResponse>;
}

export interface BrowserModelContext {
  registerTool: (tool: WebMcpToolDefinition) => void | Promise<void>;
  unregisterTool?: (name: string) => void | Promise<void>;
}

export interface WebMcpRegistrationResult {
  supported: boolean;
  toolNames: string[];
  tools: WebMcpToolDefinition[];
  cleanup: () => void;
}

export interface WebMcpCreateProjectInput {
  title: string;
  memo?: string;
  aspectRatio?: AspectRatio;
  locationTags?: string[];
  subject?: string;
  personCount?: PersonCountMode;
  cameraLenses?: CameraLensSpec[];
  timeOfDay?: TimeOfDay;
  songTitle?: string;
  durationSec?: number;
  climaxDropSec?: number;
  bpm?: number;
  emotions?: string[];
  tone?: ToneType;
  emotionCurve?: EmotionCurveType;
  motionIntensity?: MotionIntensity;
  selectedPattern?: PatternKey;
  shots?: unknown[];
}

export interface WebMcpHandlers {
  getActiveProject: () => Project | null;
  getSelectedShotId: () => string | null;
  getBoardTab: () => BoardTab;
  createProject: (input: WebMcpCreateProjectInput) => {
    ok: boolean;
    message: string;
    projectId?: string;
    shotCount?: number;
  };
  updateShotByIndex: (
    shotIndex1Based: number,
    patch: Partial<{
      shortTitle: string;
      text: string;
      durationSec: number;
      shotSize: ShotSize;
      focalLength: FocalLengthOption;
      orientation: SubjectOrientation;
      angle: CameraAngleType;
      cameraWorkId: string;
      cameraAdjust: CameraAdjustment;
      done: boolean;
    }>
  ) => { ok: boolean; message: string };
  swapShotByIndex: (shotIndex1Based: number) => { ok: boolean; message: string };
  regenerateStoryboard: (options: {
    trimStartSec?: number;
    durationSec?: number;
    climaxDropSec?: number;
    patternKey?: PatternKey;
    motionIntensity?: MotionIntensity;
  }) => { ok: boolean; message: string };
  setPlayhead: (sec: number, play?: boolean) => { ok: boolean; message: string };
  splitShotAt: (sec: number) => { ok: boolean; message: string };
  switchBoardTab: (tab: BoardTab) => { ok: boolean; message: string };
  replaceAllShots: (rawShots: unknown[]) => { ok: boolean; message: string };
  setActorPose: (
    shotIndex1Based: number,
    pose: ActorPose | undefined
  ) => { ok: boolean; message: string };
  setSceneProps: (
    shotIndex1Based: number,
    props: Array<{
      propId: ScenePropId;
      label?: string;
      x?: number;
      y?: number;
      z?: number;
      rotationYDeg?: number;
      scale?: number;
    }>
  ) => { ok: boolean; message: string };
}

/**
 * Chrome 146+ / W3C WebMCP の modelContext API を安全に取得する
 */
export function getModelContext(): BrowserModelContext | null {
  if (typeof document !== 'undefined') {
    const docCtx = (document as unknown as { modelContext?: BrowserModelContext })
      .modelContext;
    if (docCtx && typeof docCtx.registerTool === 'function') {
      return docCtx;
    }
  }
  if (typeof navigator !== 'undefined') {
    const navCtx = (navigator as unknown as { modelContext?: BrowserModelContext })
      .modelContext;
    if (navCtx && typeof navCtx.registerTool === 'function') {
      return navCtx;
    }
  }
  return null;
}

function textResult(data: unknown): WebMcpToolResponse {
  return {
    content: [
      {
        type: 'text',
        text: typeof data === 'string' ? data : JSON.stringify(data, null, 2),
      },
    ],
  };
}

/**
 * オトコンテの全9操作ツールを構築し、対応ブラウザの WebMCP に登録する
 */
export function registerOtoConteWebMcpTools(
  handlers: WebMcpHandlers
): WebMcpRegistrationResult {
  const tools: WebMcpToolDefinition[] = [
    {
      name: 'create_project',
      description:
        'プロジェクトが0の状態やホーム画面からでも、タイトル・場所・時間帯・被写体・人数・所持レンズ・情緒・尺などの希望を指定して新規撮影プランを自動生成し、ボード画面を開きます。',
      inputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '撮影プランのタイトル' },
          memo: { type: 'string', description: '企画メモや補足（任意）' },
          aspectRatio: { type: 'string', enum: ['16:9', '9:16'] },
          locationTags: {
            type: 'array',
            items: { type: 'string' },
            description:
              '撮影場所タグ例: ["山・高原", "街", "海", "夜景", "神社・お寺", "駅・電車", "カフェ・室内"]',
          },
          subject: {
            type: 'string',
            description:
              '主な被写体例: "恋人・パートナー", "友達", "自分（Vlog）", "風景のみ", "モノ・商品"',
          },
          personCount: {
            type: 'number',
            enum: [1, 2],
            description: '人物カットの基本人数（1 または 2）',
          },
          cameraLenses: {
            type: 'array',
            description: '持っていくレンズの焦点距離範囲一覧（任意）',
            items: {
              type: 'object',
              properties: {
                minMm: { type: 'number' },
                maxMm: { type: 'number' },
                label: { type: 'string' },
              },
              required: ['minMm', 'maxMm'],
            },
          },
          timeOfDay: {
            type: 'string',
            enum: ['morning', 'day', 'sunset', 'night'],
            description: '撮影する時間帯（朝 / 昼 / 夕方 / 夜）',
          },
          songTitle: { type: 'string', description: '使用予定の曲名・メモ（任意）' },
          durationSec: {
            type: 'number',
            description: '使う長さ（秒、6〜180、既定30）',
          },
          climaxDropSec: {
            type: 'number',
            description: 'サビ頭・盛り上がり開始位置（秒、任意）',
          },
          bpm: { type: 'number', description: '曲のBPM（任意）' },
          emotions: {
            type: 'array',
            items: { type: 'string' },
            description: '情緒キーワード例: ["切ない", "爽快", "シネマティック"]',
          },
          tone: {
            type: 'string',
            enum: ['bright', 'neutral', 'dark'],
          },
          emotionCurve: {
            type: 'string',
            enum: ['flat', 'deepen', 'wave', 'light-ending'],
          },
          motionIntensity: {
            type: 'string',
            enum: ['low', 'medium', 'high'],
          },
          selectedPattern: {
            type: 'string',
            enum: ['A', 'B', 'C'],
          },
          shots: {
            type: 'array',
            description:
              '生成後にこの構成へ差し替えたい場合のカスタムカット配列（任意）',
          },
        },
        required: ['title'],
      },
      execute: async (args) => {
        const title =
          typeof args.title === 'string' && args.title.trim()
            ? args.title.trim()
            : '新規撮影プラン';

        const locationTags = Array.isArray(args.locationTags)
          ? args.locationTags.filter((t): t is string => typeof t === 'string')
          : undefined;

        const emotions = Array.isArray(args.emotions)
          ? args.emotions.filter((e): e is string => typeof e === 'string')
          : undefined;

        let cameraLenses: CameraLensSpec[] | undefined;
        if (Array.isArray(args.cameraLenses)) {
          const cleaned: CameraLensSpec[] = [];
          for (const raw of args.cameraLenses) {
            if (!raw || typeof raw !== 'object') continue;
            const rec = raw as {
              id?: unknown;
              minMm?: unknown;
              maxMm?: unknown;
              label?: unknown;
            };
            const a = Number(rec.minMm);
            const b = Number(rec.maxMm);
            if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) {
              continue;
            }
            const minMm = Math.round(Math.min(a, b));
            const maxMm = Math.round(Math.max(a, b));
            const id =
              typeof rec.id === 'string' && rec.id.trim()
                ? rec.id.trim()
                : `lens-${minMm}-${maxMm}-${cleaned.length}`;
            const label =
              typeof rec.label === 'string' && rec.label.trim()
                ? rec.label.trim()
                : minMm === maxMm
                  ? `${minMm}mm`
                  : `${minMm}-${maxMm}mm`;
            cleaned.push({ id, minMm, maxMm, label });
          }
          if (cleaned.length > 0) cameraLenses = cleaned;
        }

        const personCount =
          args.personCount === 1 || args.personCount === 2
            ? (args.personCount as PersonCountMode)
            : undefined;

        const res = handlers.createProject({
          title,
          memo: typeof args.memo === 'string' ? args.memo : undefined,
          aspectRatio:
            args.aspectRatio === '16:9' || args.aspectRatio === '9:16'
              ? args.aspectRatio
              : undefined,
          locationTags,
          subject: typeof args.subject === 'string' ? args.subject : undefined,
          personCount,
          cameraLenses,
          timeOfDay:
            args.timeOfDay === 'morning' ||
            args.timeOfDay === 'day' ||
            args.timeOfDay === 'sunset' ||
            args.timeOfDay === 'night'
              ? args.timeOfDay
              : undefined,
          songTitle:
            typeof args.songTitle === 'string' ? args.songTitle : undefined,
          durationSec:
            args.durationSec !== undefined ? Number(args.durationSec) : undefined,
          climaxDropSec:
            args.climaxDropSec !== undefined
              ? Number(args.climaxDropSec)
              : undefined,
          bpm: args.bpm !== undefined ? Number(args.bpm) : undefined,
          emotions,
          tone:
            args.tone === 'bright' ||
            args.tone === 'neutral' ||
            args.tone === 'dark'
              ? args.tone
              : undefined,
          emotionCurve:
            args.emotionCurve === 'flat' ||
            args.emotionCurve === 'deepen' ||
            args.emotionCurve === 'wave' ||
            args.emotionCurve === 'light-ending'
              ? args.emotionCurve
              : undefined,
          motionIntensity:
            args.motionIntensity === 'low' ||
            args.motionIntensity === 'medium' ||
            args.motionIntensity === 'high'
              ? args.motionIntensity
              : undefined,
          selectedPattern:
            args.selectedPattern === 'A' ||
            args.selectedPattern === 'B' ||
            args.selectedPattern === 'C'
              ? args.selectedPattern
              : undefined,
          shots: Array.isArray(args.shots) ? args.shots : undefined,
        });
        return textResult(res);
      },
    },
    {
      name: 'get_storyboard',
      description:
        '現在開いているオトコンテのプロジェクト情報（タイトル、曲尺、使用区間、サビ頭、カメラワーク量、現在のタブ、選択中カット番号）と全カット一覧を取得します。',
      inputSchema: {
        type: 'object',
        properties: {},
      },
      execute: async () => {
        const proj = handlers.getActiveProject();
        if (!proj) {
          return textResult({ ok: false, error: '開かれているプロジェクトがありません' });
        }
        const selectedId = handlers.getSelectedShotId();
        const selectedIndex = proj.shots.findIndex((s) => s.id === selectedId);
        let acc = 0;
        const shots = proj.shots.map((s, idx) => {
          const startSec = Number(acc.toFixed(1));
          acc += s.durationSec;
          return {
            shotIndex: idx + 1,
            startSec,
            endSec: Number(acc.toFixed(1)),
            durationSec: s.durationSec,
            section: s.section,
            shortTitle: s.shortTitle,
            text: s.text,
            shotSize: s.shotSize,
            focalLength: s.focalLength,
            orientation: s.orientation,
            angle: s.angle,
            cameraWorkId: s.cameraWorkId,
            cameraWorkName: s.cameraWorkName,
            actorPose: s.actorPose ?? null,
            sceneProps: s.sceneProps ?? [],
            done: s.done,
          };
        });

        return textResult({
          ok: true,
          boardTab: handlers.getBoardTab(),
          project: {
            id: proj.id,
            title: proj.title,
            aspectRatio: proj.aspectRatio,
            locationTags: proj.locationTags,
            subject: proj.subject,
            personCount: proj.personCount ?? null,
            cameraLenses: proj.cameraLenses ?? [],
            timeOfDay: proj.timeOfDay ?? 'day',
            durationSec: proj.durationSec,
            audioTrimStartSec: proj.audioTrimStartSec ?? 0,
            climaxDropSec: proj.climaxDropSec ?? null,
            selectedPattern: proj.selectedPattern,
            motionIntensity: proj.motionIntensity || 'medium',
            selectedShotIndex: selectedIndex >= 0 ? selectedIndex + 1 : 1,
          },
          shots,
        });
      },
    },
    {
      name: 'update_shot',
      description:
        '指定した番号（1始まり）のカットの内容、秒数、画角サイズ、ミリ数、向き、アングル、カメラワークID、撮影済みチェックを更新します。',
      inputSchema: {
        type: 'object',
        properties: {
          shotIndex: { type: 'number', description: '変更対象のカット番号（1始まり）' },
          shortTitle: { type: 'string', description: '短い見出し（15文字前後）' },
          text: { type: 'string', description: '撮影内容の補足説明' },
          durationSec: { type: 'number', description: 'カット秒数（1.0以上）' },
          shotSize: {
            type: 'string',
            enum: ['超引き', '引き', 'ミドル', '寄り', '超寄り'],
          },
          focalLength: {
            type: 'string',
            enum: ['16mm', '24mm', '35mm', '50mm', '85mm'],
          },
          orientation: {
            type: 'string',
            enum: [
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
            ],
          },
          angle: {
            type: 'string',
            enum: [
              'eye-level',
              'low-angle',
              'ground-level',
              'high-angle',
              'top-down',
              'dutch-angle',
            ],
          },
          cameraWorkId: {
            type: 'string',
            enum: [
              'fix',
              'rack-focus',
              'frame-in-out',
              'dolly-in',
              'dolly-back',
              'tracking-side',
              'tracking-behind',
              'pan-slow',
              'tilt-up',
              'tilt-down',
              'crane-rise',
              'arc-circle',
              'truck-slide',
              'dolly-tilt-up',
              'zoom-in',
              'zoom-out',
              'pedestal-down',
              'handheld',
              'dolly-zoom',
            ],
          },
          cameraAdjust: {
            type: 'object',
            description: '3Dカメラ位置・画角の微調整パラメータ',
            properties: {
              distanceScale: { type: 'number', description: '距離倍率 (0.5〜1.8)' },
              heightOffset: { type: 'number', description: 'カメラ高さ補正 (m, -0.9〜1.5)' },
              azimuthOffsetDeg: { type: 'number', description: '回り込み角度 (度, -180〜180)' },
              tiltOffset: { type: 'number', description: '上下の向き補正 (m, -1.2〜1.5)' },
              focalLengthMm: { type: 'number', description: '焦点距離 (mm, 14〜105)' },
              rollOffsetDeg: { type: 'number', description: '傾き/ダッチ補正 (度, -25〜25)' },
            },
          },
          done: { type: 'boolean', description: '撮影済みチェック状態' },
        },
        required: ['shotIndex'],
      },
      execute: async (args) => {
        const shotIndex = Number(args.shotIndex);
        if (!Number.isFinite(shotIndex) || shotIndex < 1) {
          return textResult({ ok: false, error: 'shotIndex は1以上の数値を指定してください' });
        }
        const patch: Record<string, unknown> = {};
        for (const key of [
          'shortTitle',
          'text',
          'durationSec',
          'shotSize',
          'focalLength',
          'orientation',
          'angle',
          'cameraWorkId',
          'cameraAdjust',
          'done',
        ]) {
          if (args[key] !== undefined) patch[key] = args[key];
        }
        const res = handlers.updateShotByIndex(shotIndex, patch);
        return textResult(res);
      },
    },
    {
      name: 'swap_shot',
      description:
        '指定した番号（1始まり）のカットを、前後のカットと向きやサイズが被らない別の候補へ入れ替えます。',
      inputSchema: {
        type: 'object',
        properties: {
          shotIndex: { type: 'number', description: '入れ替えるカット番号（1始まり）' },
        },
        required: ['shotIndex'],
      },
      execute: async (args) => {
        const res = handlers.swapShotByIndex(Number(args.shotIndex));
        return textResult(res);
      },
    },
    {
      name: 'regenerate_storyboard',
      description:
        '曲の使う位置（trimStartSec）、使う長さ（durationSec）、サビ頭（climaxDropSec）、構成パターン（A/B/C）、カメラワーク量（low/medium/high）を指定してカット割りを再逆算します。',
      inputSchema: {
        type: 'object',
        properties: {
          trimStartSec: { type: 'number', description: '元音源の開始秒数（In点）' },
          durationSec: { type: 'number', description: '使用する尺（秒）' },
          climaxDropSec: { type: 'number', description: '区間内のサビ頭秒数' },
          patternKey: { type: 'string', enum: ['A', 'B', 'C'] },
          motionIntensity: { type: 'string', enum: ['low', 'medium', 'high'] },
        },
      },
      execute: async (args) => {
        const res = handlers.regenerateStoryboard({
          trimStartSec:
            args.trimStartSec !== undefined ? Number(args.trimStartSec) : undefined,
          durationSec:
            args.durationSec !== undefined ? Number(args.durationSec) : undefined,
          climaxDropSec:
            args.climaxDropSec !== undefined ? Number(args.climaxDropSec) : undefined,
          patternKey: args.patternKey as PatternKey | undefined,
          motionIntensity: args.motionIntensity as MotionIntensity | undefined,
        });
        return textResult(res);
      },
    },
    {
      name: 'set_playhead',
      description:
        'タイムラインの再生ヘッドを指定秒数へ移動し、該当カットを選択して3Dスタジオに表示します。play=true で通し再生も開始できます。',
      inputSchema: {
        type: 'object',
        properties: {
          sec: { type: 'number', description: '移動先の秒数' },
          play: { type: 'boolean', description: '再生を開始するか停止するか（任意）' },
        },
        required: ['sec'],
      },
      execute: async (args) => {
        const sec = Number(args.sec) || 0;
        const play = typeof args.play === 'boolean' ? args.play : undefined;
        return textResult(handlers.setPlayhead(sec, play));
      },
    },
    {
      name: 'split_shot_at',
      description:
        '指定した秒数位置で該当カットを2つに分割し、後半へ別の構図を自動で割り当てます。',
      inputSchema: {
        type: 'object',
        properties: {
          sec: { type: 'number', description: '分割するタイムライン上の秒数' },
        },
        required: ['sec'],
      },
      execute: async (args) => {
        return textResult(handlers.splitShotAt(Number(args.sec)));
      },
    },
    {
      name: 'switch_board_tab',
      description:
        'ボード画面のタブを切り替えます（audio: 曲・区間 / compose: 構成・3D / practice: 練習 / shoot: 現場で撮る）。',
      inputSchema: {
        type: 'object',
        properties: {
          tab: { type: 'string', enum: ['audio', 'compose', 'practice', 'shoot'] },
        },
        required: ['tab'],
      },
      execute: async (args) => {
        return textResult(handlers.switchBoardTab(args.tab as BoardTab));
      },
    },
    {
      name: 'replace_all_shots',
      description:
        '新しいカット配列（JSONオブジェクト配列）で現在の絵コンテ全体を一括置換します。',
      inputSchema: {
        type: 'object',
        properties: {
          shots: {
            type: 'array',
            description: '置換後のカットオブジェクト配列',
          },
        },
        required: ['shots'],
      },
      execute: async (args) => {
        const raw = Array.isArray(args.shots) ? args.shots : [];
        return textResult(handlers.replaceAllShots(raw));
      },
    },
    {
      name: 'set_actor_pose',
      description:
        '指定した番号（1始まり）のカットの3D人物マネキンのポーズ（「桜を見上げる」等）を設定・調整します。',
      inputSchema: {
        type: 'object',
        properties: {
          shotIndex: { type: 'number', description: '対象のカット番号（1始まり）' },
          preset: {
            type: 'string',
            enum: [
              'auto',
              'standing',
              'looking-up',
              'walking',
              'sitting',
              'pointing',
              'waving',
            ],
            description: '基本ポーズ（looking-up=見上げる、sitting=座る、pointing=指さす等）',
          },
          bodyYawDeg: { type: 'number', description: '体の向き角度 (-180〜180)' },
          headPitchDeg: {
            type: 'number',
            description: '頭の上下角度 (-45〜45、負の値で見上げる)',
          },
          headYawDeg: { type: 'number', description: '頭の左右角度 (-70〜70)' },
          leftArmPitchDeg: { type: 'number', description: '左腕の前後 (-160〜60)' },
          leftArmRollDeg: { type: 'number', description: '左腕の開き (0〜80)' },
          rightArmPitchDeg: { type: 'number', description: '右腕の前後 (-160〜60)' },
          rightArmRollDeg: { type: 'number', description: '右腕の開き (-80〜0)' },
        },
        required: ['shotIndex'],
      },
      execute: async (args) => {
        const idx = Number(args.shotIndex);
        const pose: ActorPose = {};
        if (typeof args.preset === 'string') {
          pose.preset = args.preset as ActorPosePreset;
        }
        if (args.bodyYawDeg !== undefined) pose.bodyYawDeg = Number(args.bodyYawDeg);
        if (args.headPitchDeg !== undefined) pose.headPitchDeg = Number(args.headPitchDeg);
        if (args.headYawDeg !== undefined) pose.headYawDeg = Number(args.headYawDeg);
        if (args.leftArmPitchDeg !== undefined) {
          pose.leftArmPitchDeg = Number(args.leftArmPitchDeg);
        }
        if (args.leftArmRollDeg !== undefined) {
          pose.leftArmRollDeg = Number(args.leftArmRollDeg);
        }
        if (args.rightArmPitchDeg !== undefined) {
          pose.rightArmPitchDeg = Number(args.rightArmPitchDeg);
        }
        if (args.rightArmRollDeg !== undefined) {
          pose.rightArmRollDeg = Number(args.rightArmRollDeg);
        }
        const hasOverrides = Object.keys(pose).some((k) => k !== 'preset');
        const effectivePose =
          pose.preset === 'auto' && !hasOverrides ? undefined : pose;
        return textResult(handlers.setActorPose(idx, effectivePose));
      },
    },
    {
      name: 'set_scene_props',
      description:
        '指定した番号（1始まり）のカットの3D空間に桜の木・ベンチ・街灯・デスク等のオブジェクトを配置します。',
      inputSchema: {
        type: 'object',
        properties: {
          shotIndex: { type: 'number', description: '対象のカット番号（1始まり）' },
          props: {
            type: 'array',
            description: '配置するオブジェクト配列（空配列で全削除）',
            items: {
              type: 'object',
              properties: {
                propId: {
                  type: 'string',
                  enum: [
                    'sakura-tree',
                    'green-tree',
                    'pine-tree',
                    'park-bench',
                    'street-lamp',
                    'torii',
                    'chapel-building',
                    'japanese-hall',
                    'building-box',
                    'desk',
                    'cafe-table',
                    'chair',
                    'car',
                    'bicycle',
                    'camera-tripod',
                  ],
                },
                label: { type: 'string' },
                x: { type: 'number', description: '左右位置 (-6〜6m)' },
                y: { type: 'number', description: '高さ (0〜3m)' },
                z: { type: 'number', description: '前後位置 (-6〜6m、負が被写体の奥)' },
                rotationYDeg: { type: 'number', description: '水平回転 (-180〜180°)' },
                scale: { type: 'number', description: '大きさ倍率 (0.3〜2.5)' },
              },
              required: ['propId'],
            },
          },
        },
        required: ['shotIndex', 'props'],
      },
      execute: async (args) => {
        const idx = Number(args.shotIndex);
        const rawProps = Array.isArray(args.props) ? args.props : [];
        const normalized = rawProps
          .filter((item): item is Record<string, unknown> =>
            Boolean(item && typeof item === 'object' && typeof (item as Record<string, unknown>).propId === 'string')
          )
          .map((item) => ({
            propId: item.propId as ScenePropId,
            label: typeof item.label === 'string' ? item.label : undefined,
            x: item.x !== undefined ? Number(item.x) : 0,
            y: item.y !== undefined ? Number(item.y) : 0,
            z: item.z !== undefined ? Number(item.z) : -1.5,
            rotationYDeg:
              item.rotationYDeg !== undefined ? Number(item.rotationYDeg) : 0,
            scale: item.scale !== undefined ? Number(item.scale) : 1.0,
          }));
        return textResult(handlers.setSceneProps(idx, normalized));
      },
    },
  ];

  const modelContext = getModelContext();
  const registeredNames: string[] = [];

  if (modelContext) {
    for (const tool of tools) {
      try {
        Promise.resolve(modelContext.registerTool(tool)).catch(() => {});
        registeredNames.push(tool.name);
      } catch {
        // 個別の登録エラーは無視して他ツール・通常UIを止めない
      }
    }
  }

  // 開発中やInspector確認用に window にもメタ情報を参照可能にしておく
  if (typeof window !== 'undefined') {
    (window as unknown as Record<string, unknown>).__otoconteWebMcp = {
      supported: Boolean(modelContext),
      tools: tools.map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
      })),
    };
  }

  const cleanup = () => {
    if (modelContext && typeof modelContext.unregisterTool === 'function') {
      for (const name of registeredNames) {
        try {
          Promise.resolve(modelContext.unregisterTool(name)).catch(() => {});
        } catch {
          // ignore
        }
      }
    }
  };

  return {
    supported: Boolean(modelContext),
    toolNames: tools.map((t) => t.name),
    tools,
    cleanup,
  };
}
