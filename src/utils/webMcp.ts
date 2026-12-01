import {
  CameraAdjustment,
  CameraAngleType,
  FocalLengthOption,
  MotionIntensity,
  PatternKey,
  Project,
  ShotSize,
  SubjectOrientation,
} from '../types';

export type BoardTab = 'audio' | 'compose' | 'shoot';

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

export interface WebMcpHandlers {
  getActiveProject: () => Project | null;
  getSelectedShotId: () => string | null;
  getBoardTab: () => BoardTab;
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
 * オトコンテの全8操作ツールを構築し、対応ブラウザの WebMCP に登録する
 */
export function registerOtoConteWebMcpTools(
  handlers: WebMcpHandlers
): WebMcpRegistrationResult {
  const tools: WebMcpToolDefinition[] = [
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
              'whip-pan',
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
        'ボード画面のタブを切り替えます（audio: 曲・区間 / compose: 構成・3D / shoot: 現場で撮る）。',
      inputSchema: {
        type: 'object',
        properties: {
          tab: { type: 'string', enum: ['audio', 'compose', 'shoot'] },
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
