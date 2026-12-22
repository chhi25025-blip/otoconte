import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Bookmark,
  Bot,
  Camera,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Cloud,
  CloudOff,
  Compass,
  Copy,
  Download,
  Film,
  FolderPlus,
  Home,
  LayoutGrid,
  Link2,
  LogIn,
  LogOut,
  MapPin,
  Menu,
  Moon,
  MoreHorizontal,
  Music,
  PanelLeft,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
  Sun,
  Trash2,
  Upload,
  User,
  Wand2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { AudioRangeTrimmer } from './components/AudioRangeTrimmer';
import {
  CameraWorkStudio3D,
  evaluateCameraWorkPose,
} from './components/CameraWorkStudio3D';
import { PracticeStudio } from './components/PracticeStudio';
import { AnimatedList } from './components/ui/AnimatedList';
import { ChapterRail } from './components/ui/ChapterRail';
import { GlidePillNav } from './components/ui/GlidePillNav';
import { GradualBlur } from './components/ui/GradualBlur';
import { TopographyBackground } from './components/ui/TopographyBackground';
import {
  ANGLE_LABELS,
  CAMERA_WORKS,
  EMOTION_KEYWORDS,
  FOCAL_LENGTH_OPTIONS,
  LENS_PRESETS,
  LOCATION_TAGS,
  ORIENTATION_LABELS,
  SUBJECT_OPTIONS,
  formatEffectiveShotFocal,
  formatFocalLengthBadge,
  getCameraWorkById,
  getDefaultFocalForShotSize,
  getDefaultFocalMm,
  hasZoomCapability,
  isFocalMmCoveredByLenses,
} from './data/knowledgeBase';
import {
  ActorPose,
  AspectRatio,
  CameraAdjustment,
  CameraLensSpec,
  EmotionCurveType,
  FocalLengthOption,
  ForegroundFramingStyle,
  MotionIntensity,
  PatternKey,
  PersonCountMode,
  PlannedShot,
  Project,
  ScenePropId,
  ScenePropPlacement,
  ScopeMode,
  SectionRole,
  ShotSize,
  ShotTemplate,
  SpotPlanItem,
  SpotWeight,
  StageEnvDecor,
  StagePathStyle,
  TimeOfDay,
  ToneType,
} from './types';
import { ParsedPhotoSceneConfig } from './utils/aiSceneImport';
import {
  addCustomShotTemplates,
  buildMvExtractionPrompt,
  createCustomTemplateFromShot,
  deleteCustomShotTemplate,
  loadCustomShotTemplates,
  parseMvShotPatternsFromText,
  sanitizeCameraAdjust,
} from './utils/customTemplates';
import {
  deleteProjectAudioBlob,
  loadProjectAudioBlob,
  saveProjectAudioBlob,
} from './utils/audioStorage';
import {
  deleteProjectStoryboards,
  loadProjectStoryboards,
  saveProjectStoryboards,
} from './utils/storyboardStorage';
import {
  CloudSyncStatus,
  CloudUser,
  ENV_LOCAL_TEMPLATE,
  FIRESTORE_RULES_SNIPPET,
  deleteCloudProject,
  fetchCloudProjects,
  fetchCloudStoryboards,
  isFirebaseConfigured,
  mergeProjects,
  signInWithGoogle,
  signOutCloud,
  subscribeCloudAuth,
  uploadCloudStoryboards,
  upsertCloudProject,
} from './utils/cloudSync';
import {
  TIME_OF_DAY_OPTIONS,
  bakeProjectStoryboards,
} from './utils/studio3dScene';
import {
  extractWaveformFromFile,
  generateSyntheticWaveform,
  sliceWaveformForTrimRange,
} from './utils/audioWaveform';
import {
  GenerationInput,
  applyMotionIntensityToShots,
  buildAiConsultationPrompt,
  createInitialSampleProjects,
  generateAllPatterns,
  getNextSwapShot,
  parseAiResponseToShots,
  regenerateProjectForTrimRange,
  regenerateProjectFromAudio,
} from './utils/generator';
import {
  SAMPLE_TABITOMO_SHARE_URL,
  parseTabitomoShareInput,
} from './utils/tabitomo';
import {
  buildTrimmedAudioFileName,
  exportTrimmedAudioWavBlob,
  triggerBlobDownload,
} from './utils/aiVideoExport';
import {
  BoardTab,
  WebMcpHandlers,
  WebMcpToolDefinition,
  registerOtoConteWebMcpTools,
} from './utils/webMcp';
import { LocationPreviewMiniMap } from './components/LocationPreviewMiniMap';

const STORAGE_KEY = 'otoconte_projects_v2_4';

type ScreenMode = 'home' | 'create' | 'select-pattern' | 'board';

const SECTION_META: Record<
  SectionRole,
  { label: string; barColor: string; dotColor: string }
> = {
  intro: {
    label: '導入',
    barColor: 'bg-sky-500',
    dotColor: 'bg-sky-500',
  },
  build: {
    label: 'ビルド',
    barColor: 'bg-emerald-500',
    dotColor: 'bg-emerald-500',
  },
  peak: {
    label: 'ピーク',
    barColor: 'bg-amber-500',
    dotColor: 'bg-amber-500',
  },
  outro: {
    label: '余韻',
    barColor: 'bg-zinc-500',
    dotColor: 'bg-zinc-500',
  },
};

function formatTimeMMSS(sec: number): string {
  const safe = Math.max(0, sec);
  const m = Math.floor(safe / 60);
  const s = (safe % 60).toFixed(1).padStart(4, '0');
  return `${m}:${s}`;
}

export function App() {
  const [projects, setProjects] = useState<Project[]>(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      }
    } catch {
      // ignore
    }
    const samples = createInitialSampleProjects();
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(samples));
    } catch {
      // ignore
    }
    return samples;
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(projects));
    } catch {
      // ignore
    }
  }, [projects]);

  const [screen, setScreen] = useState<ScreenMode>('home');
  const [boardTab, setBoardTab] = useState<BoardTab>('compose');
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = window.localStorage.getItem('otoconte_theme');
      if (saved === 'dark' || saved === 'light') return saved;
    } catch {
      // ignore
    }
    return 'light';
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      window.localStorage.setItem('otoconte_theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  // テーマ＆等高線設定（ライトは標準背景固定＋線色選択／ダークは7テーマ切替）
  type UiPaletteId =
    | 'ocean'
    | 'warm'
    | 'mint'
    | 'aurora'
    | 'forest'
    | 'sunset'
    | 'mono';

  type LightLineId =
    | 'slate'
    | 'ocean'
    | 'emerald'
    | 'sky'
    | 'indigo'
    | 'forest'
    | 'rose'
    | 'ink';

  const LIGHT_STANDARD_BG =
    'linear-gradient(135deg, #D9E4F2 0%, #E2E7F0 52%, #DADFF0 100%)';
  const LIGHT_STANDARD_BASE = '#D9E4F2';

  const LIGHT_LINE_PRESETS: readonly {
    id: LightLineId;
    label: string;
    line: string;
    peak: string;
    gradient: string;
  }[] = [
    {
      id: 'slate',
      label: 'スレート',
      line: '#334155',
      peak: '#0F172A',
      gradient: 'linear-gradient(135deg, #64748B 0%, #1E293B 100%)',
    },
    {
      id: 'ocean',
      label: 'オーシャン',
      line: '#0A6E6B',
      peak: '#062A4A',
      gradient: 'linear-gradient(135deg, #36D9C6 0%, #062A4A 100%)',
    },
    {
      id: 'emerald',
      label: 'エメラルド',
      line: '#059669',
      peak: '#064E3B',
      gradient: 'linear-gradient(135deg, #34D399 0%, #065F46 100%)',
    },
    {
      id: 'sky',
      label: 'スカイ',
      line: '#0284C7',
      peak: '#0C4A6E',
      gradient: 'linear-gradient(135deg, #38BDF8 0%, #0369A1 100%)',
    },
    {
      id: 'indigo',
      label: 'インディゴ',
      line: '#4F46E5',
      peak: '#1E1B4B',
      gradient: 'linear-gradient(135deg, #818CF8 0%, #312E81 100%)',
    },
    {
      id: 'forest',
      label: 'フォレスト',
      line: '#475626',
      peak: '#2C3616',
      gradient: 'linear-gradient(135deg, #9BAF88 0%, #3E4A22 100%)',
    },
    {
      id: 'rose',
      label: 'ローズ',
      line: '#BE185D',
      peak: '#4B2145',
      gradient: 'linear-gradient(135deg, #F472B6 0%, #831843 100%)',
    },
    {
      id: 'ink',
      label: '墨',
      line: '#18181B',
      peak: '#09090B',
      gradient: 'linear-gradient(135deg, #52525B 0%, #09090B 100%)',
    },
  ];

  const UI_PALETTES: readonly {
    id: UiPaletteId;
    label: string;
    orbGradient: string;
    darkBg: string;
    bgBase: string;
    headerTint: string;
    headerRgba: string;
    darkLine: string;
    darkPeak: string;
  }[] = [
    {
      id: 'ocean',
      label: 'オーシャン',
      orbGradient: 'linear-gradient(135deg, #36D9C6 0%, #0D7F7B 50%, #062A4A 100%)',
      darkBg: 'linear-gradient(135deg, #04182B 0%, #062A4A 52%, #072238 100%)',
      bgBase: '#04182B',
      headerTint: '#031220',
      headerRgba: 'rgba(3, 18, 32, 0.80)',
      darkLine: '#36D9C6',
      darkPeak: '#D7F9EE',
    },
    {
      id: 'warm',
      label: '紙と墨',
      orbGradient: 'linear-gradient(135deg, #E6D8C8 0%, #A89A8C 50%, #3A3732 100%)',
      darkBg: 'linear-gradient(135deg, #1B1916 0%, #26231F 55%, #1E1C19 100%)',
      bgBase: '#1B1916',
      headerTint: '#141311',
      headerRgba: 'rgba(20, 19, 17, 0.80)',
      darkLine: '#A89A8C',
      darkPeak: '#FAF6EC',
    },
    {
      id: 'mint',
      label: 'ミント',
      orbGradient: 'linear-gradient(135deg, #B8F2D6 0%, #3ED3A4 50%, #0E8F6E 100%)',
      darkBg: 'linear-gradient(135deg, #071D18 0%, #0A2C24 55%, #071917 100%)',
      bgBase: '#071D18',
      headerTint: '#051612',
      headerRgba: 'rgba(5, 22, 18, 0.80)',
      darkLine: '#3ED3A4',
      darkPeak: '#E8FFF1',
    },
    {
      id: 'aurora',
      label: 'オーロラ',
      orbGradient: 'linear-gradient(135deg, #D8F8E7 0%, #D8C5FF 50%, #B9D8FF 100%)',
      darkBg: 'linear-gradient(135deg, #0F1326 0%, #19152E 52%, #101D24 100%)',
      bgBase: '#0F1326',
      headerTint: '#0B0E1D',
      headerRgba: 'rgba(11, 14, 29, 0.80)',
      darkLine: '#B9D8FF',
      darkPeak: '#D8F8E7',
    },
    {
      id: 'forest',
      label: 'フォレスト',
      orbGradient: 'linear-gradient(135deg, #9BAF88 0%, #8B5E3C 52%, #3E4A22 100%)',
      darkBg: 'linear-gradient(135deg, #14190C 0%, #202714 55%, #1D1A12 100%)',
      bgBase: '#14190C',
      headerTint: '#0F1309',
      headerRgba: 'rgba(15, 19, 9, 0.80)',
      darkLine: '#9BAF88',
      darkPeak: '#E8D9C1',
    },
    {
      id: 'sunset',
      label: 'トワイライト',
      orbGradient: 'linear-gradient(135deg, #FFD8B4 0%, #E76A3C 48%, #4B2145 100%)',
      darkBg: 'linear-gradient(135deg, #1F0D1D 0%, #331630 55%, #2A1421 100%)',
      bgBase: '#1F0D1D',
      headerTint: '#170A16',
      headerRgba: 'rgba(23, 10, 22, 0.80)',
      darkLine: '#E76A3C',
      darkPeak: '#FFD8B4',
    },
    {
      id: 'mono',
      label: '標準',
      orbGradient: 'linear-gradient(135deg, #CBD5E1 0%, #64748B 50%, #18181B 100%)',
      darkBg: 'linear-gradient(135deg, #0D1118 0%, #121620 52%, #0C0F16 100%)',
      bgBase: '#0D1118',
      headerTint: '#0A0D12',
      headerRgba: 'rgba(10, 13, 18, 0.80)',
      darkLine: '#60A5FA',
      darkPeak: '#E0F2FE',
    },
  ];

  const [uiPaletteId, setUiPaletteId] = useState<UiPaletteId>(() => {
    try {
      const saved = window.localStorage.getItem('otoconte-ui-palette');
      if (
        saved === 'ocean' ||
        saved === 'warm' ||
        saved === 'mint' ||
        saved === 'aurora' ||
        saved === 'forest' ||
        saved === 'sunset' ||
        saved === 'mono'
      ) {
        return saved;
      }
    } catch {
      // ignore
    }
    return 'ocean';
  });

  const [lightLineId, setLightLineId] = useState<LightLineId>(() => {
    try {
      const saved = window.localStorage.getItem('otoconte-light-line-id');
      if (
        saved === 'slate' ||
        saved === 'ocean' ||
        saved === 'emerald' ||
        saved === 'sky' ||
        saved === 'indigo' ||
        saved === 'forest' ||
        saved === 'rose' ||
        saved === 'ink'
      ) {
        return saved;
      }
    } catch {
      // ignore
    }
    return 'slate';
  });

  const [topographyOpacity, setTopographyOpacity] = useState<number>(() => {
    try {
      const saved = Number(
        window.localStorage.getItem('otoconte-topography-opacity')
      );
      if (saved === 0.45 || saved === 0.85 || saved === 1.0) return saved;
    } catch {
      // ignore
    }
    return 0.85;
  });

  const [showThemePopover, setShowThemePopover] = useState(false);
  const themePopoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!showThemePopover) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (
        themePopoverRef.current &&
        !themePopoverRef.current.contains(e.target as Node)
      ) {
        setShowThemePopover(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowThemePopover(false);
    };
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [showThemePopover]);

  useEffect(() => {
    try {
      window.localStorage.setItem('otoconte-ui-palette', uiPaletteId);
    } catch {
      // ignore
    }
  }, [uiPaletteId]);

  useEffect(() => {
    try {
      window.localStorage.setItem('otoconte-light-line-id', lightLineId);
    } catch {
      // ignore
    }
  }, [lightLineId]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        'otoconte-topography-opacity',
        String(topographyOpacity)
      );
    } catch {
      // ignore
    }
  }, [topographyOpacity]);

  const activeDarkPalette =
    UI_PALETTES.find((p) => p.id === uiPaletteId) ?? UI_PALETTES[0];
  const activeLightLine =
    LIGHT_LINE_PRESETS.find((p) => p.id === lightLineId) ??
    LIGHT_LINE_PRESETS[0];

  // iOS Safari のノッチ／下部URLバー背面の色をテーマのベース背景色に同期
  useEffect(() => {
    const activeBgBase =
      theme === 'light' ? LIGHT_STANDARD_BASE : activeDarkPalette.bgBase;

    document.documentElement.style.backgroundColor = activeBgBase;
    document.body.style.backgroundColor = activeBgBase;

    let meta = document.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]'
    );
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'theme-color';
      document.head.appendChild(meta);
    }
    meta.content = activeBgBase;
  }, [theme, activeDarkPalette.bgBase]);
  const resolvedTopographyColor =
    theme === 'light' ? activeLightLine.line : activeDarkPalette.darkLine;
  const resolvedTopographyPeak =
    theme === 'light' ? activeLightLine.peak : activeDarkPalette.darkPeak;
  const activeThemeOrbGradient =
    theme === 'light'
      ? activeLightLine.gradient
      : activeDarkPalette.orbGradient;

  // PC左サイドバーのスクロール端ぼかし（GradualBlur）判定
  const sidebarScrollRef = useRef<HTMLDivElement | null>(null);
  const [sidebarCanScrollTop, setSidebarCanScrollTop] = useState(false);
  const [sidebarCanScrollBottom, setSidebarCanScrollBottom] = useState(false);

  // モバイル専用：格納式サイドバードロワーと独立テーマポップオーバー
  // （iOS 26 Safari が opacity:0 の fixed 黒背景を拾わないよう閉時はアンマウントする）
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState<boolean>(false);
  const [isMobileSidebarRendered, setIsMobileSidebarRendered] =
    useState<boolean>(false);
  const [isMobileSidebarVisible, setIsMobileSidebarVisible] =
    useState<boolean>(false);
  const [showMobileThemePopover, setShowMobileThemePopover] =
    useState<boolean>(false);
  const mobileThemePopoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (isMobileSidebarOpen) {
      setIsMobileSidebarRendered(true);
      let raf1 = 0;
      let raf2 = 0;
      raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          setIsMobileSidebarVisible(true);
        });
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }
    setIsMobileSidebarVisible(false);
    const timer = window.setTimeout(() => {
      setIsMobileSidebarRendered(false);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [isMobileSidebarOpen]);

  useEffect(() => {
    if (!isMobileSidebarOpen) {
      setShowMobileThemePopover(false);
      return;
    }
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showMobileThemePopover) {
          setShowMobileThemePopover(false);
        } else {
          setIsMobileSidebarOpen(false);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isMobileSidebarOpen, showMobileThemePopover]);

  useEffect(() => {
    if (!showMobileThemePopover) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (
        mobileThemePopoverRef.current &&
        !mobileThemePopoverRef.current.contains(e.target as Node)
      ) {
        setShowMobileThemePopover(false);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('touchstart', handleOutside);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('touchstart', handleOutside);
    };
  }, [showMobileThemePopover]);

  const [activeProjectId, setActiveProjectId] = useState<string | null>(
    projects[0]?.id || null
  );
  const [selectedShotId, setSelectedShotId] = useState<string | null>(null);
  const [show3DStudio, setShow3DStudio] = useState<boolean>(true);
  const [showShotDetails, setShowShotDetails] = useState<boolean>(false);
  const [showMoreMenu, setShowMoreMenu] = useState<boolean>(false);
  const [copiedNotice, setCopiedNotice] = useState<string | null>(null);

  // モーダルステート
  const [showAiModal, setShowAiModal] = useState<boolean>(false);
  const [aiUserRequest, setAiUserRequest] = useState<string>(
    '隣り合うカットの構図・向き・サイズのメリハリをさらに強め、サビ頭で印象的な振り返りクローズアップになるように調整してほしい'
  );
  const [aiPasteInput, setAiPasteInput] = useState<string>('');
  const [aiParseError, setAiParseError] = useState<string | null>(null);

  const [showWebMcpModal, setShowWebMcpModal] = useState<boolean>(false);
  const [webMcpSupported, setWebMcpSupported] = useState<boolean>(false);
  const [webMcpTools, setWebMcpTools] = useState<WebMcpToolDefinition[]>([]);

  // マイ構図・MV学習ライブラリ用ステート
  const [customTemplates, setCustomTemplates] = useState<ShotTemplate[]>(() =>
    loadCustomShotTemplates()
  );
  const [showMvLibraryModal, setShowMvLibraryModal] = useState<boolean>(false);
  const [mvMemoInput, setMvMemoInput] = useState<string>('');
  const [mvJsonInput, setMvJsonInput] = useState<string>('');
  const [mvImportError, setMvImportError] = useState<string | null>(null);

  // ボード「曲・区間」タブでの保留中トリム範囲（ドラッグで試聴 → 明示ボタンでカット再生成）
  const [pendingTrimStartSec, setPendingTrimStartSec] = useState<number>(0);
  const [pendingClipDurationSec, setPendingClipDurationSec] =
    useState<number>(30);
  const [pendingClimaxSec, setPendingClimaxSec] = useState<number>(13.5);
  const [hasPendingRangeChange, setHasPendingRangeChange] =
    useState<boolean>(false);
  const hasManualPendingClimaxRef = useRef<boolean>(false);
  const hasManualFormClimaxRef = useRef<boolean>(false);

  // タイムライン再生＆シームレス・スクラブ用ステート
  const [audioUrlMap, setAudioUrlMap] = useState<Record<string, string>>({});
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [isTimelinePlaying, setIsTimelinePlaying] = useState<boolean>(false);
  const [playheadSec, setPlayheadSec] = useState<number>(0);
  const playheadSecRef = useRef<number>(0);
  const [isScrubbingPlayhead, setIsScrubbingPlayhead] = useState<boolean>(false);
  const timelineBarRef = useRef<HTMLDivElement | null>(null);
  const timelineScrollRef = useRef<HTMLDivElement | null>(null);
  const isScrubbingPlayheadRef = useRef<boolean>(false);
  const [timelineZoom, setTimelineZoom] = useState<number>(1);
  const timelineZoomRef = useRef<number>(1);
  const [timelineViewRange, setTimelineViewRange] = useState<{
    start: number;
    end: number;
  }>({ start: 0, end: 1 });
  const touchPinchRef = useRef<{
    startDist: number;
    startZoom: number;
    midX: number;
  } | null>(null);

  useEffect(() => {
    playheadSecRef.current = playheadSec;
  }, [playheadSec]);

  useEffect(() => {
    timelineZoomRef.current = timelineZoom;
  }, [timelineZoom]);

  // プロジェクト切替時にタイムラインの拡大率を全体表示へ戻す
  useEffect(() => {
    setTimelineZoom(1);
    setTimelineViewRange({ start: 0, end: 1 });
    if (timelineScrollRef.current) {
      timelineScrollRef.current.scrollLeft = 0;
    }
  }, [activeProjectId]);

  const updateTimelineViewRange = () => {
    const el = timelineScrollRef.current;
    if (!el || el.scrollWidth <= 0) {
      setTimelineViewRange({ start: 0, end: 1 });
      return;
    }
    const start = Math.max(0, Math.min(1, el.scrollLeft / el.scrollWidth));
    const end = Math.max(
      start,
      Math.min(1, (el.scrollLeft + el.clientWidth) / el.scrollWidth)
    );
    setTimelineViewRange({ start, end });
  };

  const applyTimelineZoom = (nextZoomRaw: number, anchorClientX?: number) => {
    const clamped =
      nextZoomRaw < 1.04 ? 1 : Math.min(6, Number(nextZoomRaw.toFixed(2)));
    const el = timelineScrollRef.current;
    const prevZoom = timelineZoomRef.current;

    let anchorRatio = 0;
    let anchorOffsetPx = 0;
    if (el && el.clientWidth > 0) {
      const rect = el.getBoundingClientRect();
      if (typeof anchorClientX === 'number') {
        anchorOffsetPx = Math.max(
          0,
          Math.min(el.clientWidth, anchorClientX - rect.left)
        );
      } else {
        const dur = Math.max(1, activeProject?.durationSec || 1);
        const playheadX =
          (playheadSecRef.current / dur) * el.scrollWidth - el.scrollLeft;
        anchorOffsetPx =
          playheadX >= 0 && playheadX <= el.clientWidth
            ? playheadX
            : el.clientWidth * 0.5;
      }
      anchorRatio =
        (el.scrollLeft + anchorOffsetPx) / Math.max(1, el.scrollWidth);
    }

    if (clamped !== prevZoom) {
      timelineZoomRef.current = clamped;
      setTimelineZoom(clamped);
    }

    requestAnimationFrame(() => {
      const scroller = timelineScrollRef.current;
      if (!scroller) return;
      if (clamped <= 1.01) {
        scroller.scrollLeft = 0;
      } else {
        const maxScroll = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
        const nextScroll = anchorRatio * scroller.scrollWidth - anchorOffsetPx;
        scroller.scrollLeft = Math.max(0, Math.min(maxScroll, nextScroll));
      }
      updateTimelineViewRange();
    });
  };

  const scrollTimelineToSec = (sec: number) => {
    const el = timelineScrollRef.current;
    if (!el || timelineZoomRef.current <= 1.02 || !activeProject) return;
    const dur = Math.max(1, activeProject.durationSec);
    const targetX = (sec / dur) * el.scrollWidth;
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    el.scrollLeft = Math.max(
      0,
      Math.min(maxScroll, targetX - el.clientWidth * 0.5)
    );
    updateTimelineViewRange();
  };

  // トラックパッドのピンチ（Ctrl+ホイール）およびスマホ2本指ピンチ（非passive）とスクロール範囲監視
  useEffect(() => {
    if (screen !== 'board' || boardTab !== 'compose') return;
    const el = timelineScrollRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const factor = Math.exp(-e.deltaY * 0.008);
        applyTimelineZoom(timelineZoomRef.current * factor, e.clientX);
      }
    };

    const getTouchDist = (touches: TouchList) => {
      const dx = touches[0].clientX - touches[1].clientX;
      const dy = touches[0].clientY - touches[1].clientY;
      return Math.hypot(dx, dy);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        touchPinchRef.current = {
          startDist: Math.max(10, getTouchDist(e.touches)),
          startZoom: timelineZoomRef.current,
          midX: (e.touches[0].clientX + e.touches[1].clientX) / 2,
        };
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      const pinch = touchPinchRef.current;
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      const dist = Math.max(10, getTouchDist(e.touches));
      const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
      applyTimelineZoom((pinch.startZoom * dist) / pinch.startDist, midX);
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        touchPinchRef.current = null;
      }
    };

    const onScroll = () => updateTimelineViewRange();
    const ro = new ResizeObserver(() => updateTimelineViewRange());
    ro.observe(el);
    updateTimelineViewRange();

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });
    el.addEventListener('scroll', onScroll, { passive: true });

    return () => {
      ro.disconnect();
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
      el.removeEventListener('scroll', onScroll);
    };
  }, [screen, boardTab, activeProjectId, timelineZoom]);

  const boundaryDragRef = useRef<{
    leftShotIndex: number;
    startX: number;
    initialLeftSec: number;
    initialRightSec: number;
  } | null>(null);

  // ========= 新規作成フォーム用ステート =========
  const [formTitle, setFormTitle] = useState('夕暮れの海辺 Vlog');
  const [formScopeMode, setFormScopeMode] = useState<ScopeMode>('single-spot');
  const [formAspectRatio, setFormAspectRatio] = useState<AspectRatio>('16:9');
  const [formLocations, setFormLocations] = useState<string[]>(['海']);
  const [formSubject, setFormSubject] = useState<string>('恋人・パートナー');
  const [formPersonCount, setFormPersonCount] = useState<PersonCountMode>(2);
  const [formCameraLenses, setFormCameraLenses] = useState<CameraLensSpec[]>([]);
  const [formTimeOfDay, setFormTimeOfDay] = useState<TimeOfDay | undefined>(
    undefined
  );
  const [lensMinInput, setLensMinInput] = useState<string>('24');
  const [lensMaxInput, setLensMaxInput] = useState<string>('70');
  const [formSongTitle, setFormSongTitle] = useState<string>('');
  const [formDurationSec, setFormDurationSec] = useState<number>(30);
  const [formTrimStartSec, setFormTrimStartSec] = useState<number>(0);
  const [formFullDurationSec, setFormFullDurationSec] = useState<number>(180);
  const [formFullPeaks, setFormFullPeaks] = useState<number[] | undefined>(
    undefined
  );
  const [formBpm, setFormBpm] = useState<number | undefined>(96);
  const [formClimaxSec, setFormClimaxSec] = useState<number>(13.5);
  const [formEmotions, setFormEmotions] = useState<string[]>([
    '切ない',
    'きらきら',
    'シネマティック',
  ]);
  const [formTone, setFormTone] = useState<ToneType>('neutral');
  const [formCurve, setFormCurve] = useState<EmotionCurveType>('deepen');
  const [formMotionIntensity, setFormMotionIntensity] =
    useState<MotionIntensity>('medium');

  const [showTabitomoBox, setShowTabitomoBox] = useState<boolean>(false);
  const [tabitomoUrlInput, setTabitomoUrlInput] = useState<string>('');
  const [importedSpots, setImportedSpots] = useState<SpotPlanItem[]>([]);
  const [importedTripDate, setImportedTripDate] = useState<string>('2026-11-30');
  const [tabitomoImportMsg, setTabitomoImportMsg] = useState<string | null>(
    null
  );

  const [formWaveformPeaks, setFormWaveformPeaks] = useState<
    number[] | undefined
  >(undefined);
  const [formAudioFileName, setFormAudioFileName] = useState<
    string | undefined
  >(undefined);
  const [formPendingAudioUrl, setFormPendingAudioUrl] = useState<string | null>(
    null
  );
  const formPendingAudioFileRef = useRef<File | null>(null);
  const [audioLoading, setAudioLoading] = useState<boolean>(false);
  const [bakedStoryboards, setBakedStoryboards] = useState<
    Record<string, [string, string, string]>
  >({});
  const [isBakingStoryboards, setIsBakingStoryboards] =
    useState<boolean>(false);
  const [isExportingAudioWav, setIsExportingAudioWav] =
    useState<boolean>(false);
  const [isRenamingProject, setIsRenamingProject] = useState<boolean>(false);
  const [renameTitleInput, setRenameTitleInput] = useState<string>('');

  // ========= クラウド同期 (Googleログイン / Firestore) =========
  const firebaseReady = useMemo(() => isFirebaseConfigured(), []);
  const [cloudUser, setCloudUser] = useState<CloudUser | null>(null);
  const [cloudSyncStatus, setCloudSyncStatus] =
    useState<CloudSyncStatus>('idle');
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);
  const [lastCloudSyncAt, setLastCloudSyncAt] = useState<string | null>(null);
  const [showCloudModal, setShowCloudModal] = useState<boolean>(false);

  const hasCompletedInitialSyncRef = useRef<string | null>(null);
  const lastCloudSyncedStampRef = useRef<Record<string, string>>({});
  const projectsRef = useRef<Project[]>(projects);
  projectsRef.current = projects;

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) || null,
    [projects, activeProjectId]
  );

  // 再生中にタイムラインが拡大されている場合は再生ヘッドが画面外に出ないよう自動追従
  useEffect(() => {
    if (!isTimelinePlaying || timelineZoom <= 1.02 || !activeProject) return;
    const el = timelineScrollRef.current;
    if (!el || el.scrollWidth <= el.clientWidth) return;
    const dur = Math.max(1, activeProject.durationSec);
    const x = (playheadSec / dur) * el.scrollWidth;
    if (
      x < el.scrollLeft + el.clientWidth * 0.08 ||
      x > el.scrollLeft + el.clientWidth * 0.9
    ) {
      const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
      el.scrollLeft = Math.max(0, Math.min(maxScroll, x - el.clientWidth * 0.2));
      updateTimelineViewRange();
    }
  }, [isTimelinePlaying, playheadSec, timelineZoom, activeProject]);

  const formatSyncTimeHHMM = () => {
    const now = new Date();
    return `${String(now.getHours()).padStart(2, '0')}:${String(
      now.getMinutes()
    ).padStart(2, '0')}`;
  };

  const syncProjectsWithCloud = async (
    uid: string,
    options?: { silent?: boolean; syncActiveStoryboard?: boolean }
  ) => {
    setCloudSyncStatus('syncing');
    setCloudSyncError(null);
    try {
      const remoteProjects = await fetchCloudProjects(uid);
      const { merged, toPush } = mergeProjects(
        projectsRef.current,
        remoteProjects
      );

      for (const proj of merged) {
        lastCloudSyncedStampRef.current[proj.id] =
          proj.updatedAt || proj.createdAt;
      }

      setProjects(merged);
      setActiveProjectId((prevId) => {
        if (prevId && merged.some((p) => p.id === prevId)) return prevId;
        return merged[0]?.id || null;
      });

      for (const proj of toPush) {
        await upsertCloudProject(uid, proj);
      }

      if (options?.syncActiveStoryboard && activeProjectId) {
        const remoteSb = await fetchCloudStoryboards(uid, activeProjectId);
        if (remoteSb) {
          setBakedStoryboards(remoteSb);
          await saveProjectStoryboards(activeProjectId, remoteSb);
        } else {
          const localSb = await loadProjectStoryboards(activeProjectId);
          if (localSb) {
            await uploadCloudStoryboards(uid, activeProjectId, localSb);
          }
        }
      }

      hasCompletedInitialSyncRef.current = uid;
      setCloudSyncStatus('synced');
      setLastCloudSyncAt(formatSyncTimeHHMM());
      if (!options?.silent) {
        triggerNotice('クラウド同期が完了しました');
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'クラウド同期中にエラーが発生しました';
      setCloudSyncStatus('error');
      setCloudSyncError(msg);
      if (!options?.silent) {
        triggerNotice('クラウド同期に失敗しました');
      }
    }
  };

  useEffect(() => {
    const unsubscribe = subscribeCloudAuth((user) => {
      setCloudUser(user);
      if (!user) {
        hasCompletedInitialSyncRef.current = null;
        lastCloudSyncedStampRef.current = {};
        setCloudSyncStatus('idle');
        setCloudSyncError(null);
      }
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!cloudUser) return;
    if (hasCompletedInitialSyncRef.current === cloudUser.uid) return;
    void syncProjectsWithCloud(cloudUser.uid, { silent: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cloudUser]);

  // プラン編集後のデバウンス自動アップロード
  useEffect(() => {
    if (!cloudUser) return;
    if (hasCompletedInitialSyncRef.current !== cloudUser.uid) return;

    const dirtyProjects = projects.filter((p) => {
      const stamp = p.updatedAt || p.createdAt;
      return lastCloudSyncedStampRef.current[p.id] !== stamp;
    });
    if (dirtyProjects.length === 0) return;

    const uid = cloudUser.uid;
    const timer = window.setTimeout(() => {
      void (async () => {
        setCloudSyncStatus('syncing');
        try {
          for (const proj of dirtyProjects) {
            await upsertCloudProject(uid, proj);
            lastCloudSyncedStampRef.current[proj.id] =
              proj.updatedAt || proj.createdAt;
          }
          setCloudSyncStatus('synced');
          setCloudSyncError(null);
          setLastCloudSyncAt(formatSyncTimeHHMM());
        } catch (err) {
          setCloudSyncStatus('error');
          setCloudSyncError(
            err instanceof Error
              ? err.message
              : 'クラウドへの保存に失敗しました'
          );
        }
      })();
    }, 1200);

    return () => window.clearTimeout(timer);
  }, [projects, cloudUser]);

  const handleGoogleSignIn = async () => {
    if (!firebaseReady) {
      setShowCloudModal(true);
      return;
    }
    setCloudSyncError(null);
    try {
      const user = await signInWithGoogle();
      if (user) {
        triggerNotice(
          `${user.displayName || user.email || 'Google'} でログインしました`
        );
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Googleログインに失敗しました';
      setCloudSyncError(msg);
      setShowCloudModal(true);
    }
  };

  const handleGoogleSignOut = async () => {
    try {
      await signOutCloud();
      setShowCloudModal(false);
      triggerNotice('ログアウトしました（ローカルデータは端末に残ります）');
    } catch {
      triggerNotice('ログアウトに失敗しました');
    }
  };

  // アクティブプロジェクト切替時に保留中トリム状態・保存済み3コマ絵コンテを同期
  useEffect(() => {
    if (activeProject) {
      setPendingTrimStartSec(activeProject.audioTrimStartSec ?? 0);
      setPendingClipDurationSec(activeProject.durationSec);
      setPendingClimaxSec(
        activeProject.climaxDropSec ??
          Math.round(activeProject.durationSec * 0.45 * 2) / 2
      );
      setHasPendingRangeChange(false);
      hasManualPendingClimaxRef.current = false;
    }
    if (!activeProjectId) {
      setBakedStoryboards({});
      return;
    }
    let cancelled = false;
    setBakedStoryboards({});
    void (async () => {
      const localFrames = await loadProjectStoryboards(activeProjectId);
      if (!cancelled && localFrames) {
        setBakedStoryboards(localFrames);
      }
      if (!cloudUser) return;
      try {
        const remoteFrames = await fetchCloudStoryboards(
          cloudUser.uid,
          activeProjectId
        );
        if (cancelled) return;
        if (remoteFrames) {
          setBakedStoryboards(remoteFrames);
          await saveProjectStoryboards(activeProjectId, remoteFrames);
        } else if (localFrames) {
          await uploadCloudStoryboards(
            cloudUser.uid,
            activeProjectId,
            localFrames
          );
        }
      } catch {
        // クラウド絵コンテ取得失敗時はローカルIndexedDBをそのまま使用
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeProjectId, cloudUser]);

  const handleBakeStoryboards = async () => {
    if (!activeProject || isBakingStoryboards) return;
    setIsBakingStoryboards(true);
    try {
      const frames = await bakeProjectStoryboards(activeProject.shots, {
        aspectRatio: activeProject.aspectRatio,
        subject: activeProject.subject,
        projectPersonCount: activeProject.personCount,
        locationTags: activeProject.locationTags,
        projectTitle: activeProject.title,
        timeOfDay: activeProject.timeOfDay,
        theme,
        evaluatePose: evaluateCameraWorkPose,
      });
      setBakedStoryboards(frames);
      await saveProjectStoryboards(activeProject.id, frames);
      if (cloudUser) {
        try {
          await uploadCloudStoryboards(
            cloudUser.uid,
            activeProject.id,
            frames
          );
          triggerNotice('現場用の3コマ絵コンテを書き出し、クラウドにも同期しました');
        } catch {
          triggerNotice(
            '3コマ絵コンテを端末に保存しました（クラウド同期に失敗しました）'
          );
        }
      } else {
        triggerNotice('現場用の3コマ絵コンテを書き出しました（軽量表示）');
      }
    } catch {
      triggerNotice('3コマ絵コンテの生成に失敗しました');
    } finally {
      setIsBakingStoryboards(false);
    }
  };

  const shotTimings = useMemo(() => {
    if (!activeProject) return [];
    let acc = 0;
    return activeProject.shots.map((shot, index) => {
      const startSec = Number(acc.toFixed(2));
      acc += shot.durationSec;
      const endSec = Number(acc.toFixed(2));
      return { shot, index, startSec, endSec };
    });
  }, [activeProject]);

  const playheadActiveInfo = useMemo(() => {
    if (shotTimings.length === 0) return null;
    const found =
      shotTimings.find(
        (t) => playheadSec >= t.startSec && playheadSec <= t.endSec + 0.02
      ) || shotTimings[shotTimings.length - 1];
    const localProgress = Math.max(
      0,
      Math.min(
        1,
        (playheadSec - found.startSec) / Math.max(0.2, found.shot.durationSec)
      )
    );
    return {
      shot: found.shot,
      index: found.index,
      localProgress,
    };
  }, [shotTimings, playheadSec]);

  useEffect(() => {
    if (isTimelinePlaying && playheadActiveInfo) {
      if (selectedShotId !== playheadActiveInfo.shot.id) {
        setSelectedShotId(playheadActiveInfo.shot.id);
      }
    }
  }, [isTimelinePlaying, playheadActiveInfo, selectedShotId]);

  useEffect(() => {
    if (activeProject && activeProject.shots.length > 0) {
      if (
        !selectedShotId ||
        !activeProject.shots.some((s) => s.id === selectedShotId)
      ) {
        setSelectedShotId(activeProject.shots[0].id);
      }
    }
  }, [activeProject, selectedShotId]);

  const selectedShot = useMemo(() => {
    if (!activeProject) return null;
    if (isTimelinePlaying && playheadActiveInfo) {
      return playheadActiveInfo.shot;
    }
    return (
      activeProject.shots.find((s) => s.id === selectedShotId) ||
      activeProject.shots[0] ||
      null
    );
  }, [activeProject, selectedShotId, isTimelinePlaying, playheadActiveInfo]);

  const activeAudioUrl = activeProject
    ? audioUrlMap[activeProject.id]
    : undefined;

  // IndexedDB から保存済み音源 Blob を自動復元（HMR・リロード・再起動対策）
  useEffect(() => {
    if (!activeProjectId || audioUrlMap[activeProjectId]) return;
    let cancelled = false;
    void loadProjectAudioBlob(activeProjectId).then((blob) => {
      if (cancelled || !blob) return;
      const objectUrl = URL.createObjectURL(blob);
      setAudioUrlMap((prev) => {
        if (prev[activeProjectId]) {
          URL.revokeObjectURL(objectUrl);
          return prev;
        }
        return { ...prev, [activeProjectId]: objectUrl };
      });
    });
    return () => {
      cancelled = true;
    };
  }, [activeProjectId, audioUrlMap]);

  useEffect(() => {
    if (!isTimelinePlaying || !activeProject) return;

    const trimStart = activeProject.audioTrimStartSec || 0;
    const clipDur = activeProject.durationSec;
    const audioEl = audioRef.current;

    if (activeAudioUrl && audioEl) {
      const targetAudioTime = trimStart + playheadSec;
      if (Math.abs(audioEl.currentTime - targetAudioTime) > 0.25) {
        audioEl.currentTime = targetAudioTime;
      }
      if (audioEl.paused) {
        audioEl.play().catch(() => {});
      }
    }

    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;

      if (!isScrubbingPlayheadRef.current) {
        if (activeAudioUrl && audioEl && !audioEl.paused) {
          const relSec = audioEl.currentTime - trimStart;
          if (relSec >= clipDur || audioEl.ended) {
            audioEl.pause();
            playheadSecRef.current = clipDur;
            setPlayheadSec(clipDur);
            setIsTimelinePlaying(false);
            return;
          } else {
            const clampedRel = Math.max(0, Number(relSec.toFixed(2)));
            playheadSecRef.current = clampedRel;
            setPlayheadSec(clampedRel);
          }
        } else {
          const next = playheadSecRef.current + dt;
          if (next >= clipDur) {
            playheadSecRef.current = clipDur;
            setPlayheadSec(clipDur);
            setIsTimelinePlaying(false);
            return;
          }
          playheadSecRef.current = next;
          setPlayheadSec(Number(next.toFixed(2)));
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      if (audioEl && !audioEl.paused) {
        audioEl.pause();
      }
    };
  }, [isTimelinePlaying, activeProject, activeAudioUrl]);

  const seekToSecond = (targetSec: number) => {
    if (!activeProject) return;
    const clamped = Math.max(
      0,
      Math.min(activeProject.durationSec, Number(targetSec.toFixed(2)))
    );
    playheadSecRef.current = clamped;
    setPlayheadSec(clamped);

    const trimStart = activeProject.audioTrimStartSec || 0;
    if (audioRef.current && activeAudioUrl) {
      audioRef.current.currentTime = trimStart + clamped;
    }

    const targetTiming = shotTimings.find(
      (t) => clamped >= t.startSec && clamped <= t.endSec + 0.05
    );
    if (targetTiming && selectedShotId !== targetTiming.shot.id) {
      setSelectedShotId(targetTiming.shot.id);
    }
  };

  const handleToggleTimelinePlay = () => {
    if (!activeProject) return;
    if (isTimelinePlaying) {
      setIsTimelinePlaying(false);
      return;
    }
    if (playheadSec >= activeProject.durationSec - 0.05) {
      seekToSecond(0);
    }
    setIsTimelinePlaying(true);
  };

  const updatePlayheadFromClientX = (clientX: number) => {
    const barEl = timelineBarRef.current;
    if (!barEl || !activeProject) return;
    const rect = barEl.getBoundingClientRect();
    const ratio = Math.max(
      0,
      Math.min(1, (clientX - rect.left) / Math.max(1, rect.width))
    );
    seekToSecond(ratio * activeProject.durationSec);
  };

  const handlePlayheadPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    e.stopPropagation();
    isScrubbingPlayheadRef.current = true;
    setIsScrubbingPlayhead(true);
    e.currentTarget.setPointerCapture(e.pointerId);
    updatePlayheadFromClientX(e.clientX);
  };

  const handlePlayheadPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (!isScrubbingPlayheadRef.current) return;
    updatePlayheadFromClientX(e.clientX);
  };

  const handlePlayheadPointerUp = () => {
    isScrubbingPlayheadRef.current = false;
    setIsScrubbingPlayhead(false);
  };

  const triggerNotice = (msg: string) => {
    setCopiedNotice(msg);
    setTimeout(() => {
      setCopiedNotice((prev) => (prev === msg ? null : prev));
    }, 3000);
  };

  const updateActiveProject = (updater: (proj: Project) => Project) => {
    if (!activeProjectId) return;
    const nowIso = new Date().toISOString();
    setProjects((prev) =>
      prev.map((p) =>
        p.id === activeProjectId ? { ...updater(p), updatedAt: nowIso } : p
      )
    );
  };

  // ========= WebMCP ハンドラのリアルタイム連携 =========
  const webMcpHandlersRef = useRef<WebMcpHandlers | null>(null);
  webMcpHandlersRef.current = {
    getActiveProject: () => activeProject,
    getSelectedShotId: () => selectedShotId,
    getBoardTab: () => boardTab,
    createProject: (input) => {
      const safeDuration = Math.max(
        6,
        Math.min(180, Number(input.durationSec) || 30)
      );
      const rawClimax =
        input.climaxDropSec !== undefined
          ? Number(input.climaxDropSec)
          : Math.round(safeDuration * 0.45 * 2) / 2;
      const effectiveClimax = Math.min(
        safeDuration - 2.5,
        Math.max(2.0, Number.isFinite(rawClimax) ? rawClimax : 13.5)
      );
      const curve = input.emotionCurve || 'deepen';
      const tone = input.tone || 'neutral';
      const subject = input.subject || '恋人・パートナー';
      const locationTags =
        input.locationTags && input.locationTags.length > 0
          ? input.locationTags
          : ['海'];
      const emotions =
        input.emotions && input.emotions.length > 0
          ? input.emotions
          : ['シネマティック'];
      const peaks = generateSyntheticWaveform(
        safeDuration,
        effectiveClimax,
        curve
      );

      const genInput: GenerationInput = {
        title: input.title.trim() || '新規撮影プラン',
        memo: input.memo,
        scopeMode: 'single-spot',
        aspectRatio: input.aspectRatio || '16:9',
        locationTags,
        subject,
        personCount:
          subject === '風景のみ' || subject === 'モノ・商品'
            ? undefined
            : input.personCount ?? (subject === '自分（Vlog）' ? 1 : 2),
        cameraLenses:
          input.cameraLenses && input.cameraLenses.length > 0
            ? input.cameraLenses
            : undefined,
        timeOfDay: input.timeOfDay,
        songTitle: input.songTitle,
        durationSec: safeDuration,
        audioTrimStartSec: 0,
        audioFullDurationSec: 180,
        bpm: input.bpm || 96,
        climaxDropSec: effectiveClimax,
        emotions,
        tone,
        emotionCurve: curve,
        motionIntensity: input.motionIntensity || 'medium',
        waveformPeaks: peaks,
        isAudioDriven: false,
      };

      const generated = generateAllPatterns(genInput);
      const chosenKey: PatternKey = input.selectedPattern || 'A';
      let finalShots = generated[chosenKey].shots;
      if (input.shots && input.shots.length > 0) {
        const parsed = parseAiResponseToShots(
          JSON.stringify(input.shots),
          finalShots
        );
        if (parsed && parsed.length > 0) {
          finalShots = parsed;
        }
      }

      const newId = `proj-${Date.now()}`;
      const nowIso = new Date().toISOString();
      const newProject: Project = {
        id: newId,
        ...genInput,
        selectedPattern: chosenKey,
        patterns: {
          A: chosenKey === 'A' ? finalShots : generated.A.shots,
          B: chosenKey === 'B' ? finalShots : generated.B.shots,
          C: chosenKey === 'C' ? finalShots : generated.C.shots,
        },
        shots: finalShots,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      setProjects((prev) => [newProject, ...prev]);
      setActiveProjectId(newId);
      setSelectedShotId(newProject.shots[0]?.id || null);
      setPlayheadSec(0);
      setIsTimelinePlaying(false);
      setBoardTab('compose');
      setScreen('board');
      triggerNotice(`WebMCP から「${newProject.title}」を作成しました`);

      return {
        ok: true,
        message: `新規プラン「${newProject.title}」（${safeDuration}s / 全${finalShots.length}カット）を作成しました`,
        projectId: newId,
        shotCount: finalShots.length,
      };
    },
    updateShotByIndex: (shotIndex1Based, patch) => {
      if (!activeProject) return { ok: false, message: 'プロジェクトが開かれていません' };
      const idx = shotIndex1Based - 1;
      if (idx < 0 || idx >= activeProject.shots.length) {
        return { ok: false, message: `カット番号 #${shotIndex1Based} は範囲外です` };
      }
      updateActiveProject((proj) => {
        const nextShots = proj.shots.map((s, i) => {
          if (i !== idx) return s;
          const cw = patch.cameraWorkId
            ? getCameraWorkById(patch.cameraWorkId)
            : null;
          const nextSize = patch.shotSize || s.shotSize;
          const nextFocal =
            patch.focalLength ||
            (patch.shotSize ? getDefaultFocalForShotSize(patch.shotSize) : s.focalLength);
          return {
            ...s,
            ...patch,
            shotSize: nextSize,
            focalLength: nextFocal,
            cameraAdjust:
              patch.cameraAdjust !== undefined
                ? sanitizeCameraAdjust(patch.cameraAdjust)
                : s.cameraAdjust,
            durationSec:
              patch.durationSec !== undefined
                ? Math.max(1.0, Number(Number(patch.durationSec).toFixed(1)))
                : s.durationSec,
            cameraWorkId: cw ? cw.id : s.cameraWorkId,
            cameraWorkName: cw ? cw.name : s.cameraWorkName,
          };
        });
        return {
          ...proj,
          shots: nextShots,
          patterns: { ...proj.patterns, [proj.selectedPattern]: nextShots },
        };
      });
      setSelectedShotId(activeProject.shots[idx].id);
      return { ok: true, message: `カット #${shotIndex1Based} を更新しました` };
    },
    swapShotByIndex: (shotIndex1Based) => {
      if (!activeProject) return { ok: false, message: 'プロジェクトが開かれていません' };
      const idx = shotIndex1Based - 1;
      const target = activeProject.shots[idx];
      if (!target) {
        return { ok: false, message: `カット番号 #${shotIndex1Based} が見つかりません` };
      }
      const replacement = getNextSwapShot(
        target,
        activeProject.shots,
        activeProject
      );
      updateActiveProject((proj) => {
        const nextShots = proj.shots.map((s, i) =>
          i === idx ? replacement : s
        );
        return {
          ...proj,
          shots: nextShots,
          patterns: { ...proj.patterns, [proj.selectedPattern]: nextShots },
        };
      });
      setSelectedShotId(replacement.id);
      return {
        ok: true,
        message: `カット #${shotIndex1Based} を「${replacement.shortTitle}」に入れ替えました`,
      };
    },
    regenerateStoryboard: (options) => {
      if (!activeProject) return { ok: false, message: 'プロジェクトが開かれていません' };
      const trimStart = options.trimStartSec ?? activeProject.audioTrimStartSec ?? 0;
      const dur = options.durationSec ?? activeProject.durationSec;
      const patternKey = options.patternKey ?? activeProject.selectedPattern;
      const motionIntensity =
        options.motionIntensity ?? activeProject.motionIntensity ?? 'medium';

      let updated = regenerateProjectForTrimRange(
        {
          ...activeProject,
          selectedPattern: patternKey,
          motionIntensity,
        },
        trimStart,
        dur
      );

      if (options.climaxDropSec !== undefined) {
        const clampedClimax = Math.max(
          2.0,
          Math.min(dur - 2.5, options.climaxDropSec)
        );
        const newPatterns = generateAllPatterns({
          ...updated,
          climaxDropSec: clampedClimax,
        });
        updated = {
          ...updated,
          climaxDropSec: clampedClimax,
          patterns: {
            A: newPatterns.A.shots,
            B: newPatterns.B.shots,
            C: newPatterns.C.shots,
          },
          shots: newPatterns[patternKey].shots,
        };
      }

      updateActiveProject(() => updated);
      setPendingTrimStartSec(updated.audioTrimStartSec ?? 0);
      setPendingClipDurationSec(updated.durationSec);
      setPendingClimaxSec(updated.climaxDropSec ?? 13.5);
      setHasPendingRangeChange(false);
      setPlayheadSec(0);
      setSelectedShotId(updated.shots[0]?.id || null);

      return {
        ok: true,
        message: `再生成しました（区間 ${formatTimeMMSS(trimStart)}〜 / ${dur}秒 / 全${updated.shots.length}カット）`,
      };
    },
    setPlayhead: (sec, play) => {
      if (!activeProject) return { ok: false, message: 'プロジェクトが開かれていません' };
      seekToSecond(sec);
      if (typeof play === 'boolean') {
        setIsTimelinePlaying(play);
      }
      return { ok: true, message: `再生位置を ${sec.toFixed(1)}s へ移動しました` };
    },
    splitShotAt: (sec) => {
      if (!activeProject) return { ok: false, message: 'プロジェクトが開かれていません' };
      const timing = shotTimings.find(
        (t) => sec >= t.startSec && sec <= t.endSec + 0.02
      );
      if (!timing) {
        return { ok: false, message: `${sec}s に該当するカットが見つかりません` };
      }
      const firstHalf = Number((sec - timing.startSec).toFixed(1));
      const secondHalf = Number((timing.shot.durationSec - firstHalf).toFixed(1));
      if (firstHalf < 1.0 || secondHalf < 1.0) {
        return {
          ok: false,
          message: '前後に1.0秒以上の長さがある位置を指定してください',
        };
      }
      const secondShot = getNextSwapShot(
        { ...timing.shot, id: `split-${Date.now()}`, durationSec: secondHalf, done: false },
        activeProject.shots,
        activeProject
      );
      updateActiveProject((proj) => {
        const nextShots = [...proj.shots];
        nextShots.splice(
          timing.index,
          1,
          { ...timing.shot, durationSec: firstHalf },
          secondShot
        );
        return {
          ...proj,
          shots: nextShots,
          patterns: { ...proj.patterns, [proj.selectedPattern]: nextShots },
        };
      });
      setSelectedShotId(secondShot.id);
      return { ok: true, message: `${sec.toFixed(1)}s でカットを分割しました` };
    },
    switchBoardTab: (tab) => {
      setScreen('board');
      setBoardTab(tab);
      return { ok: true, message: `タブを「${tab}」へ切り替えました` };
    },
    replaceAllShots: (rawShots) => {
      if (!activeProject) return { ok: false, message: 'プロジェクトが開かれていません' };
      const parsed = parseAiResponseToShots(
        JSON.stringify(rawShots),
        activeProject.shots
      );
      if (!parsed) return { ok: false, message: 'カット配列の解析に失敗しました' };
      updateActiveProject((proj) => ({
        ...proj,
        shots: parsed,
        patterns: { ...proj.patterns, [proj.selectedPattern]: parsed },
      }));
      setSelectedShotId(parsed[0]?.id || null);
      return { ok: true, message: `${parsed.length}カットへ一括更新しました` };
    },
    setActorPose: (shotIndex1Based, pose) => {
      if (!activeProject) return { ok: false, message: 'プロジェクトが開かれていません' };
      const idx = Math.floor(shotIndex1Based) - 1;
      const target = activeProject.shots[idx];
      if (!target) return { ok: false, message: `カット #${shotIndex1Based} が見つかりません` };
      handleUpdateShotActorPose(target.id, pose);
      setSelectedShotId(target.id);
      return {
        ok: true,
        message: pose
          ? `カット #${shotIndex1Based} の人物ポーズを更新しました`
          : `カット #${shotIndex1Based} の人物ポーズを自動へ戻しました`,
      };
    },
    setSceneProps: (shotIndex1Based, rawProps) => {
      if (!activeProject) return { ok: false, message: 'プロジェクトが開かれていません' };
      const idx = Math.floor(shotIndex1Based) - 1;
      const target = activeProject.shots[idx];
      if (!target) return { ok: false, message: `カット #${shotIndex1Based} が見つかりません` };
      const placements: ScenePropPlacement[] = rawProps.map((item, i) => ({
        id: `mcp-prop-${Date.now()}-${i}`,
        propId: item.propId as ScenePropId,
        label: item.label,
        x: Number.isFinite(item.x) ? Number(item.x) : 0,
        y: Number.isFinite(item.y) ? Number(item.y) : 0,
        z: Number.isFinite(item.z) ? Number(item.z) : -1.5,
        rotationYDeg: Number.isFinite(item.rotationYDeg)
          ? Number(item.rotationYDeg)
          : 0,
        scale: Number.isFinite(item.scale) ? Number(item.scale) : 1.0,
      }));
      handleUpdateShotSceneProps(
        target.id,
        placements.length > 0 ? placements : undefined
      );
      setSelectedShotId(target.id);
      return {
        ok: true,
        message: `カット #${shotIndex1Based} に小道具を${placements.length}件配置しました`,
      };
    },
  };

  useEffect(() => {
    const proxyHandlers: WebMcpHandlers = {
      getActiveProject: () => webMcpHandlersRef.current!.getActiveProject(),
      getSelectedShotId: () => webMcpHandlersRef.current!.getSelectedShotId(),
      getBoardTab: () => webMcpHandlersRef.current!.getBoardTab(),
      createProject: (input) => webMcpHandlersRef.current!.createProject(input),
      updateShotByIndex: (idx, patch) =>
        webMcpHandlersRef.current!.updateShotByIndex(idx, patch),
      swapShotByIndex: (idx) =>
        webMcpHandlersRef.current!.swapShotByIndex(idx),
      regenerateStoryboard: (opts) =>
        webMcpHandlersRef.current!.regenerateStoryboard(opts),
      setPlayhead: (sec, play) =>
        webMcpHandlersRef.current!.setPlayhead(sec, play),
      splitShotAt: (sec) => webMcpHandlersRef.current!.splitShotAt(sec),
      switchBoardTab: (tab) =>
        webMcpHandlersRef.current!.switchBoardTab(tab),
      replaceAllShots: (raw) =>
        webMcpHandlersRef.current!.replaceAllShots(raw),
      setActorPose: (idx, pose) =>
        webMcpHandlersRef.current!.setActorPose(idx, pose),
      setSceneProps: (idx, props) =>
        webMcpHandlersRef.current!.setSceneProps(idx, props),
    };
    const res = registerOtoConteWebMcpTools(proxyHandlers);
    setWebMcpSupported(res.supported);
    setWebMcpTools(res.tools);
    return () => res.cleanup();
  }, []);

  // ========= フォーム＆アクションハンドラ =========
  const handleImportTabitomoUrl = (rawUrl: string) => {
    const parsed = parseTabitomoShareInput(rawUrl);
    if (!parsed) {
      setTabitomoImportMsg('URLの解析に失敗しました。');
      return;
    }
    setFormTitle(`${parsed.title} Vlog`);
    setFormScopeMode('multi-spot');
    setFormLocations(parsed.inferredLocationTags);
    setFormSubject(parsed.inferredSubject);
    if (parsed.inferredSubject === '自分') setFormPersonCount(1);
    else if (parsed.inferredSubject === '恋人・パートナー') setFormPersonCount(2);
    setImportedSpots(parsed.spots);
    setImportedTripDate(parsed.startDate);
    setFormTimeOfDay(undefined);
    setShowTabitomoBox(true);
    setTabitomoImportMsg(
      `「${parsed.title}」（${parsed.spots.length}スポット）を読み込みました`
    );
  };

  const handleAudioFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAudioLoading(true);
    try {
      const result = await extractWaveformFromFile(file, formDurationSec);
      setFormAudioFileName(result.fileName);
      setFormSongTitle(result.fileName.replace(/\.[^.]+$/, ''));
      setFormFullDurationSec(result.fullDurationSec);
      setFormFullPeaks(result.fullPeaks);
      setFormTrimStartSec(result.trimStartSec);
      setFormDurationSec(result.durationSec);
      setFormClimaxSec(result.suggestedClimaxSec);
      hasManualFormClimaxRef.current = false;
      setFormBpm(result.estimatedBpm);
      setFormWaveformPeaks(result.peaks);
      setFormPendingAudioUrl(result.objectUrl);
      formPendingAudioFileRef.current = file;
      triggerNotice('音源を読み込みました。黄色い枠を動かして試聴できます');
    } catch {
      triggerNotice('音声トラックの解析に失敗しました。');
    } finally {
      setAudioLoading(false);
    }
  };

  const handleFormTrimChange = (newStartSec: number, newClipSec: number) => {
    const fullDur = formFullDurationSec || 180;
    const peaks =
      formFullPeaks ||
      generateSyntheticWaveform(fullDur, fullDur * 0.45, formCurve, 240);
    const sliced = sliceWaveformForTrimRange(
      peaks,
      fullDur,
      newStartSec,
      newClipSec
    );
    setFormTrimStartSec(sliced.trimStartSec);
    setFormDurationSec(sliced.durationSec);
    setFormWaveformPeaks(sliced.peaks);
    if (!hasManualFormClimaxRef.current) {
      setFormClimaxSec(sliced.suggestedClimaxSec);
    } else {
      setFormClimaxSec((prev) =>
        Math.max(2.0, Math.min(Math.max(4, sliced.durationSec - 2.5), prev))
      );
    }
    setFormBpm(sliced.estimatedBpm);
  };

  const handleCreateProject = (e: React.FormEvent) => {
    e.preventDefault();
    const safeDuration = Math.max(
      6,
      Math.min(180, Number(formDurationSec) || 30)
    );
    const effectiveClimax = Math.min(
      safeDuration - 2.5,
      Math.max(2.0, formClimaxSec)
    );

    const peaks =
      formWaveformPeaks ||
      generateSyntheticWaveform(safeDuration, effectiveClimax, formCurve);

    const input: GenerationInput = {
      title: formTitle.trim() || '無題の撮影プラン',
      scopeMode: formScopeMode,
      aspectRatio: formAspectRatio,
      locationTags: formLocations.length > 0 ? formLocations : ['海'],
      subject: formSubject,
      personCount:
        formSubject === '風景のみ' || formSubject === 'モノ・商品'
          ? undefined
          : formPersonCount,
      cameraLenses:
        formCameraLenses.length > 0 ? formCameraLenses : undefined,
      timeOfDay: formTimeOfDay,
      songTitle: formSongTitle.trim() || undefined,
      durationSec: safeDuration,
      audioTrimStartSec: formTrimStartSec,
      audioFullDurationSec: formFullDurationSec,
      fullWaveformPeaks: formFullPeaks,
      bpm: formBpm,
      climaxDropSec: effectiveClimax,
      emotions: formEmotions.length > 0 ? formEmotions : ['シネマティック'],
      tone: formTone,
      emotionCurve: formCurve,
      motionIntensity: formMotionIntensity,
      spots: formScopeMode === 'multi-spot' ? importedSpots : undefined,
      tripDate: formScopeMode === 'multi-spot' ? importedTripDate : undefined,
      waveformPeaks: peaks,
      audioFileName: formAudioFileName,
      isAudioDriven: Boolean(formWaveformPeaks),
    };

    const generated = generateAllPatterns(input);
    const newId = `proj-${Date.now()}`;
    const nowIso = new Date().toISOString();

    const newProject: Project = {
      id: newId,
      ...input,
      selectedPattern: 'A',
      patterns: {
        A: generated.A.shots,
        B: generated.B.shots,
        C: generated.C.shots,
      },
      shots: generated.A.shots,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    if (formPendingAudioUrl) {
      setAudioUrlMap((prev) => ({ ...prev, [newId]: formPendingAudioUrl }));
    }
    if (formPendingAudioFileRef.current) {
      void saveProjectAudioBlob(newId, formPendingAudioFileRef.current);
      formPendingAudioFileRef.current = null;
    }

    setProjects((prev) => [newProject, ...prev]);
    setActiveProjectId(newId);
    setSelectedShotId(newProject.shots[0]?.id || null);
    setPlayheadSec(0);
    setBoardTab('compose');
    setScreen('select-pattern');
  };

  const handleSelectPattern = (key: PatternKey, goToBoard = false) => {
    updateActiveProject((proj) => {
      const targetShots = proj.patterns[key] || proj.shots;
      return {
        ...proj,
        selectedPattern: key,
        shots: targetShots,
      };
    });
    if (goToBoard) {
      setPlayheadSec(0);
      setBoardTab('compose');
      setScreen('board');
    }
  };

  const handleChangeMotionIntensity = (intensity: MotionIntensity) => {
    updateActiveProject((proj) => {
      const updatedShots = applyMotionIntensityToShots(
        proj.shots,
        intensity,
        proj.subject,
        proj.cameraLenses
      );
      return {
        ...proj,
        motionIntensity: intensity,
        shots: updatedShots,
        patterns: {
          ...proj.patterns,
          [proj.selectedPattern]: updatedShots,
        },
      };
    });
    triggerNotice('カメラワークのバランスを更新しました');
  };

  const handleBoardAudioUpload = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file || !activeProject) return;
    setAudioLoading(true);
    try {
      const res = await extractWaveformFromFile(file, activeProject.durationSec);
      setAudioUrlMap((prev) => {
        const oldUrl = prev[activeProject.id];
        if (oldUrl && oldUrl.startsWith('blob:') && oldUrl !== res.objectUrl) {
          URL.revokeObjectURL(oldUrl);
        }
        return {
          ...prev,
          [activeProject.id]: res.objectUrl,
        };
      });
      void saveProjectAudioBlob(activeProject.id, file);
      const regenerated = regenerateProjectFromAudio(activeProject, res);
      updateActiveProject(() => regenerated);
      setPendingTrimStartSec(regenerated.audioTrimStartSec ?? 0);
      setPendingClipDurationSec(regenerated.durationSec);
      setPendingClimaxSec(regenerated.climaxDropSec ?? 13.5);
      setHasPendingRangeChange(false);
      hasManualPendingClimaxRef.current = false;
      setSelectedShotId(regenerated.shots[0]?.id || null);
      setPlayheadSec(0);
      triggerNotice(
        `「${res.fileName}」を読み込み、カット割りを逆算しました`
      );
    } catch {
      triggerNotice('音声ファイルの読み込みに失敗しました');
    } finally {
      setAudioLoading(false);
    }
  };

  const handleAttachAudioOnly = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeProject) return;

    const objectUrl = URL.createObjectURL(file);
    setAudioUrlMap((prev) => {
      const oldUrl = prev[activeProject.id];
      if (oldUrl && oldUrl.startsWith('blob:') && oldUrl !== objectUrl) {
        URL.revokeObjectURL(oldUrl);
      }
      return {
        ...prev,
        [activeProject.id]: objectUrl,
      };
    });
    void saveProjectAudioBlob(activeProject.id, file);
    triggerNotice(
      `「${file.name}」を再生用に紐付けました（カット割りはそのまま）`
    );
  };

  // ★明示的「この区間でカットを再生成」ボタンのハンドラ
  const handleExplicitRegenerateFromTrim = () => {
    if (!activeProject) return;
    let updated = regenerateProjectForTrimRange(
      activeProject,
      pendingTrimStartSec,
      pendingClipDurationSec
    );
    const clampedClimax = Math.max(
      2.0,
      Math.min(pendingClipDurationSec - 2.5, pendingClimaxSec)
    );
    const newPatterns = generateAllPatterns({
      ...updated,
      climaxDropSec: clampedClimax,
    });
    updated = {
      ...updated,
      climaxDropSec: clampedClimax,
      patterns: {
        A: newPatterns.A.shots,
        B: newPatterns.B.shots,
        C: newPatterns.C.shots,
      },
      shots: newPatterns[updated.selectedPattern].shots,
    };

    updateActiveProject(() => updated);
    setHasPendingRangeChange(false);
    hasManualPendingClimaxRef.current = false;
    setPlayheadSec(0);
    setSelectedShotId(updated.shots[0]?.id || null);
    setBoardTab('compose');
    triggerNotice(
      `${formatTimeMMSS(pendingTrimStartSec)}〜 (${pendingClipDurationSec}秒) でカット割りを再生成しました`
    );
  };

  const handleToggleProjectLocationTag = (tag: string) => {
    updateActiveProject((proj) => {
      const exists = proj.locationTags.includes(tag);
      if (exists && proj.locationTags.length <= 1) return proj;
      const nextTags = exists
        ? proj.locationTags.filter((t) => t !== tag)
        : [...proj.locationTags, tag];
      return {
        ...proj,
        locationTags: nextTags,
      };
    });
  };

  const handleChangeProjectSpotWeight = (
    spotId: string,
    weight: SpotWeight
  ) => {
    updateActiveProject((proj) => ({
      ...proj,
      spots: (proj.spots || []).map((sp) =>
        sp.id === spotId ? { ...sp, weight } : sp
      ),
    }));
  };

  const handleRegenerateForLocationSettings = () => {
    if (!activeProject) return;
    const newPatterns = generateAllPatterns({
      ...activeProject,
      customTemplates,
    });
    const nextShots = newPatterns[activeProject.selectedPattern].shots;
    updateActiveProject((proj) => ({
      ...proj,
      patterns: {
        A: newPatterns.A.shots,
        B: newPatterns.B.shots,
        C: newPatterns.C.shots,
      },
      shots: nextShots,
    }));
    setPlayheadSec(0);
    setSelectedShotId(nextShots[0]?.id || null);
    triggerNotice('場所・スポット設定を反映してカットを再生成しました');
  };

  const handleExportTrimmedAudioWav = async (usePendingRange = false) => {
    if (!activeProject || isExportingAudioWav) return;
    setIsExportingAudioWav(true);
    try {
      const sourceBlob = await loadProjectAudioBlob(activeProject.id);
      if (!sourceBlob) {
        triggerNotice('先にこの端末へ音源ファイルを読み込んでください');
        return;
      }
      const startSec = usePendingRange
        ? pendingTrimStartSec
        : activeProject.audioTrimStartSec ?? 0;
      const durationSec = usePendingRange
        ? pendingClipDurationSec
        : activeProject.durationSec;

      const wavBlob = await exportTrimmedAudioWavBlob(
        sourceBlob,
        startSec,
        durationSec
      );
      const fileName = buildTrimmedAudioFileName(
        activeProject.title,
        startSec,
        durationSec
      );
      triggerBlobDownload(wavBlob, fileName);
      triggerNotice('切り取り区間の音源（WAV）を保存しました');
    } catch {
      triggerNotice('音源の切り出し書き出しに失敗しました');
    } finally {
      setIsExportingAudioWav(false);
    }
  };

  // カット境界ドラッグ伸縮
  const handleStartBoundaryDrag = (
    e: React.PointerEvent<HTMLDivElement>,
    leftShotIndex: number
  ) => {
    e.stopPropagation();
    if (!activeProject) return;
    const leftShot = activeProject.shots[leftShotIndex];
    const rightShot = activeProject.shots[leftShotIndex + 1];
    if (!leftShot || !rightShot) return;

    boundaryDragRef.current = {
      leftShotIndex,
      startX: e.clientX,
      initialLeftSec: leftShot.durationSec,
      initialRightSec: rightShot.durationSec,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleMoveBoundaryDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = boundaryDragRef.current;
    const barEl = timelineBarRef.current;
    if (!drag || !barEl || !activeProject) return;

    const barWidth = barEl.clientWidth || 600;
    const dx = e.clientX - drag.startX;
    // ピンチ拡大時・通常時ともに 0.1秒単位で細かい音ハメ調整が可能
    const deltaSec =
      Math.round(((dx / barWidth) * activeProject.durationSec) * 10) / 10;

    const combined = drag.initialLeftSec + drag.initialRightSec;
    const newLeft = Math.max(
      0.5,
      Math.min(
        combined - 0.5,
        Number((drag.initialLeftSec + deltaSec).toFixed(1))
      )
    );
    const newRight = Number((combined - newLeft).toFixed(1));

    updateActiveProject((proj) => {
      const nextShots = [...proj.shots];
      nextShots[drag.leftShotIndex] = {
        ...nextShots[drag.leftShotIndex],
        durationSec: newLeft,
      };
      nextShots[drag.leftShotIndex + 1] = {
        ...nextShots[drag.leftShotIndex + 1],
        durationSec: newRight,
      };
      return {
        ...proj,
        shots: nextShots,
        patterns: { ...proj.patterns, [proj.selectedPattern]: nextShots },
      };
    });
  };

  const handleEndBoundaryDrag = () => {
    boundaryDragRef.current = null;
  };

  const handleSplitShotAtPlayhead = () => {
    if (!activeProject || !playheadActiveInfo) return;
    const { shot, index } = playheadActiveInfo;
    const timing = shotTimings[index];
    if (!timing) return;

    const firstHalfSec = Number((playheadSec - timing.startSec).toFixed(1));
    const secondHalfSec = Number((shot.durationSec - firstHalfSec).toFixed(1));

    if (firstHalfSec < 1.0 || secondHalfSec < 1.0) {
      triggerNotice('カットの前後1.0秒以上の余裕がある位置で分割してください');
      return;
    }

    const secondShot = getNextSwapShot(
      { ...shot, id: `split-${Date.now()}`, durationSec: secondHalfSec, done: false },
      activeProject.shots,
      activeProject
    );

    updateActiveProject((proj) => {
      const nextShots = [...proj.shots];
      nextShots.splice(
        index,
        1,
        { ...shot, durationSec: firstHalfSec },
        secondShot
      );
      return {
        ...proj,
        shots: nextShots,
        patterns: { ...proj.patterns, [proj.selectedPattern]: nextShots },
      };
    });

    setSelectedShotId(secondShot.id);
    triggerNotice(`${playheadSec.toFixed(1)}s でカットを分割しました`);
  };

  const handleSwapShot = (shotId: string) => {
    if (!activeProject) return;
    const target = activeProject.shots.find((s) => s.id === shotId);
    if (!target) return;

    const replacement = getNextSwapShot(
      target,
      activeProject.shots,
      activeProject
    );
    updateActiveProject((proj) => {
      const nextShots = proj.shots.map((s) =>
        s.id === shotId ? replacement : s
      );
      return {
        ...proj,
        shots: nextShots,
        patterns: { ...proj.patterns, [proj.selectedPattern]: nextShots },
      };
    });
    setSelectedShotId(replacement.id);
  };

  const handleChangeShotOptics = (
    shotId: string,
    newSize: ShotSize,
    newFocal: FocalLengthOption
  ) => {
    updateActiveProject((proj) => {
      const nextShots = proj.shots.map((s) => {
        if (s.id !== shotId) return s;
        let nextAdjust = s.cameraAdjust;
        if (nextAdjust && nextAdjust.focalLengthMm !== undefined) {
          const rest = { ...nextAdjust };
          delete rest.focalLengthMm;
          nextAdjust = Object.keys(rest).length > 0 ? rest : undefined;
        }
        return {
          ...s,
          shotSize: newSize,
          focalLength: newFocal,
          cameraAdjust: nextAdjust,
        };
      });
      return {
        ...proj,
        shots: nextShots,
        patterns: { ...proj.patterns, [proj.selectedPattern]: nextShots },
      };
    });
  };

  const handleAdjustShotDuration = (shotId: string, delta: number) => {
    updateActiveProject((proj) => {
      const nextShots = proj.shots.map((s) =>
        s.id === shotId
          ? {
              ...s,
              durationSec: Math.max(
                1.0,
                Number((s.durationSec + delta).toFixed(1))
              ),
            }
          : s
      );
      return {
        ...proj,
        shots: nextShots,
        patterns: { ...proj.patterns, [proj.selectedPattern]: nextShots },
      };
    });
  };

  const handleNormalizeTotalDuration = () => {
    updateActiveProject((proj) => {
      const sum = proj.shots.reduce((acc, s) => acc + s.durationSec, 0);
      const diff = Number((proj.durationSec - sum).toFixed(1));
      if (Math.abs(diff) < 0.05 || proj.shots.length === 0) return proj;
      const nextShots = [...proj.shots];
      const lastIdx = nextShots.length - 1;
      nextShots[lastIdx] = {
        ...nextShots[lastIdx],
        durationSec: Math.max(
          1.0,
          Number((nextShots[lastIdx].durationSec + diff).toFixed(1))
        ),
      };
      return {
        ...proj,
        shots: nextShots,
        patterns: { ...proj.patterns, [proj.selectedPattern]: nextShots },
      };
    });
    triggerNotice('合計尺を曲の長さに合わせました');
  };

  const handleToggleShotDone = (shotId: string) => {
    updateActiveProject((proj) => {
      const nextShots = proj.shots.map((s) =>
        s.id === shotId ? { ...s, done: !s.done } : s
      );
      return {
        ...proj,
        shots: nextShots,
        patterns: { ...proj.patterns, [proj.selectedPattern]: nextShots },
      };
    });
  };

  const handleChangeShotCameraWork = (shotId: string, newCwId: string) => {
    const cw = getCameraWorkById(newCwId);
    updateActiveProject((proj) => {
      const nextShots = proj.shots.map((s) =>
        s.id === shotId
          ? {
              ...s,
              cameraWorkId: cw.id,
              cameraWorkName: cw.name,
              cameraWorkReason: `${SECTION_META[s.section].label} → ${cw.name}`,
            }
          : s
      );
      return {
        ...proj,
        shots: nextShots,
        patterns: { ...proj.patterns, [proj.selectedPattern]: nextShots },
      };
    });
  };

  const handleUpdateShotCameraAdjust = (
    shotId: string,
    adjust: CameraAdjustment | undefined
  ) => {
    updateActiveProject((proj) => {
      const nextShots = proj.shots.map((s) =>
        s.id === shotId ? { ...s, cameraAdjust: adjust } : s
      );
      return {
        ...proj,
        shots: nextShots,
        patterns: { ...proj.patterns, [proj.selectedPattern]: nextShots },
      };
    });
  };

  const handleUpdateShotActorPose = (
    shotId: string,
    pose: ActorPose | undefined
  ) => {
    updateActiveProject((proj) => {
      const nextShots = proj.shots.map((s) =>
        s.id === shotId ? { ...s, actorPose: pose } : s
      );
      return {
        ...proj,
        shots: nextShots,
        patterns: { ...proj.patterns, [proj.selectedPattern]: nextShots },
      };
    });
  };

  const handleUpdateShotSceneProps = (
    shotId: string,
    props: ScenePropPlacement[] | undefined
  ) => {
    updateActiveProject((proj) => {
      const nextShots = proj.shots.map((s) =>
        s.id === shotId ? { ...s, sceneProps: props } : s
      );
      return {
        ...proj,
        shots: nextShots,
        patterns: { ...proj.patterns, [proj.selectedPattern]: nextShots },
      };
    });
  };

  const handleUpdateShotFacingAzimuth = (
    shotId: string,
    azimuthDeg: number | undefined
  ) => {
    updateActiveProject((proj) => {
      const nextShots = proj.shots.map((s) =>
        s.id === shotId ? { ...s, facingAzimuthDeg: azimuthDeg } : s
      );
      return {
        ...proj,
        shots: nextShots,
        patterns: { ...proj.patterns, [proj.selectedPattern]: nextShots },
      };
    });
  };

  const handleUpdateShotStageStyle = (
    shotId: string,
    patch: {
      stagePathStyle?: StagePathStyle;
      foregroundFraming?: ForegroundFramingStyle;
      envDecor?: StageEnvDecor;
      backdropOverride?: string;
      spotName?: string;
      spotLat?: number;
      spotLng?: number;
      facingAzimuthDeg?: number;
    }
  ) => {
    updateActiveProject((proj) => {
      const nextShots = proj.shots.map((s) => {
        if (s.id !== shotId) return s;
        return {
          ...s,
          ...('stagePathStyle' in patch
            ? { stagePathStyle: patch.stagePathStyle }
            : {}),
          ...('foregroundFraming' in patch
            ? { foregroundFraming: patch.foregroundFraming }
            : {}),
          ...('envDecor' in patch ? { envDecor: patch.envDecor } : {}),
          ...('backdropOverride' in patch
            ? { backdropOverride: patch.backdropOverride }
            : {}),
          ...('spotName' in patch ? { spotName: patch.spotName } : {}),
          ...('spotLat' in patch ? { spotLat: patch.spotLat } : {}),
          ...('spotLng' in patch ? { spotLng: patch.spotLng } : {}),
          ...('facingAzimuthDeg' in patch
            ? { facingAzimuthDeg: patch.facingAzimuthDeg }
            : {}),
        };
      });
      return {
        ...proj,
        shots: nextShots,
        patterns: { ...proj.patterns, [proj.selectedPattern]: nextShots },
      };
    });
  };

  const handleApplyAiPhotoScene = (
    shotId: string,
    config: ParsedPhotoSceneConfig
  ) => {
    updateActiveProject((proj) => {
      const nextShots = proj.shots.map((s) => {
        if (s.id !== shotId) return s;
        return {
          ...s,
          backdropOverride: config.backdrop ?? s.backdropOverride,
          stagePathStyle: config.pathStyle ?? s.stagePathStyle,
          foregroundFraming: config.foregroundFraming ?? s.foregroundFraming,
          sceneProps:
            config.sceneProps.length > 0 ? config.sceneProps : s.sceneProps,
          shortTitle: config.shortTitle || s.shortTitle,
          text: config.text || s.text,
        };
      });
      return {
        ...proj,
        timeOfDay: config.timeOfDay ?? proj.timeOfDay,
        shots: nextShots,
        patterns: { ...proj.patterns, [proj.selectedPattern]: nextShots },
      };
    });
    triggerNotice('写真AIのJSONから3D配置を反映しました');
  };

  const handleSaveShotAsCustomTemplate = (
    shot: PlannedShot,
    title: string,
    sourceNote: string
  ) => {
    const tmpl = createCustomTemplateFromShot(shot, {
      title,
      sourceNote,
      subject: activeProject?.subject,
      locations: activeProject?.locationTags,
      emotions: activeProject?.emotions,
    });
    const nextList = addCustomShotTemplates([tmpl]);
    setCustomTemplates(nextList);
    triggerNotice(`「${tmpl.shortTitle}」をマイ構図に保存しました`);
  };

  const handleImportMvTemplates = () => {
    const res = parseMvShotPatternsFromText(mvJsonInput);
    if (res.error || res.templates.length === 0) {
      setMvImportError(res.error || '取り込めるショットが見つかりませんでした');
      return;
    }
    const nextList = addCustomShotTemplates(res.templates);
    setCustomTemplates(nextList);
    setMvImportError(null);
    setMvJsonInput('');
    triggerNotice(
      `参考MVから ${res.templates.length} 個の構図をライブラリに登録しました`
    );
  };

  const handleDeleteCustomTemplate = (id: string) => {
    const nextList = deleteCustomShotTemplate(id);
    setCustomTemplates(nextList);
    triggerNotice('マイ構図を削除しました');
  };

  const handleMoveShot = (index: number, direction: -1 | 1) => {
    updateActiveProject((proj) => {
      const targetIndex = index + direction;
      if (targetIndex < 0 || targetIndex >= proj.shots.length) return proj;
      const nextShots = [...proj.shots];
      const [moved] = nextShots.splice(index, 1);
      nextShots.splice(targetIndex, 0, moved);
      return {
        ...proj,
        shots: nextShots,
        patterns: { ...proj.patterns, [proj.selectedPattern]: nextShots },
      };
    });
  };

  const handleDeleteShot = (shotId: string) => {
    updateActiveProject((proj) => {
      if (proj.shots.length <= 1) return proj;
      const nextShots = proj.shots.filter((s) => s.id !== shotId);
      return {
        ...proj,
        shots: nextShots,
        patterns: { ...proj.patterns, [proj.selectedPattern]: nextShots },
      };
    });
  };

  const handleAddShot = (section: SectionRole = 'build') => {
    if (!activeProject) return;
    const lastShot = activeProject.shots[activeProject.shots.length - 1];
    const dummyBase: PlannedShot = {
      id: `added-${Date.now()}`,
      templateId: lastShot?.templateId || 'intro-extwide-horizon',
      section,
      durationSec: 3.0,
      shortTitle: '追加カット',
      text: '',
      shotSize: lastShot?.shotSize || 'ミドル',
      focalLength: '35mm',
      orientation: lastShot?.orientation || 'front-view',
      angle: lastShot?.angle || 'eye-level',
      compositionRule: '三分割構図',
      cameraWorkId: 'fix',
      cameraWorkName: 'FIX（完全固定）',
      cameraWorkReason: '',
      ambientNote: '環境音を残す',
      lightingNote: '自然光',
      transitionNote: '前のカットから繋ぐ',
      stageType: 'person',
      isEssential: false,
      done: false,
    };
    const newShot = getNextSwapShot(
      dummyBase,
      activeProject.shots,
      activeProject
    );
    updateActiveProject((proj) => {
      const nextShots = [...proj.shots, newShot];
      return {
        ...proj,
        shots: nextShots,
        patterns: { ...proj.patterns, [proj.selectedPattern]: nextShots },
      };
    });
    setSelectedShotId(newShot.id);
  };

  const handleExportText = async () => {
    if (!activeProject) return;
    const trimStart = activeProject.audioTrimStartSec || 0;
    const lines: string[] = [
      `【オトコンテ】${activeProject.title}（${activeProject.aspectRatio} / ${activeProject.durationSec}秒）`,
      `曲: ${activeProject.songTitle || '未定'}（区間 ${formatTimeMMSS(trimStart)}〜${formatTimeMMSS(trimStart + activeProject.durationSec)}）`,
      `----------------------------------------`,
    ];

    let accSec = 0;
    activeProject.shots.forEach((s, idx) => {
      const start = accSec.toFixed(1);
      accSec += s.durationSec;
      const end = accSec.toFixed(1);
      const focalDisplay =
        typeof s.cameraAdjust?.focalLengthMm === 'number'
          ? formatEffectiveShotFocal(s)
          : formatFocalLengthBadge(s.focalLength);
      lines.push(
        `[${s.done ? '✓' : ' '}] #${idx + 1} (${start}-${end}s) ${s.shotSize} ${focalDisplay} / ${s.cameraWorkName} — ${s.shortTitle}`
      );
    });

    await navigator.clipboard.writeText(lines.join('\n'));
    triggerNotice('撮影リストをコピーしました');
  };

  const selectedShotIndex = selectedShot
    ? activeProject?.shots.findIndex((s) => s.id === selectedShot.id) ?? 0
    : 0;

  // サイドバーとモバイル一覧で共有するプラン削除ハンドラ
  const handleDeleteProject = (projectId: string) => {
    if (projects.length <= 1) return;
    const remaining = projects.filter((item) => item.id !== projectId);
    setProjects(remaining);
    if (activeProjectId === projectId) {
      const nextProj = remaining[0] ?? null;
      setActiveProjectId(nextProj?.id ?? null);
      setSelectedShotId(nextProj?.shots[0]?.id ?? null);
      if (screen === 'board' || screen === 'select-pattern') {
        setScreen('home');
      }
    }
    setAudioUrlMap((prev) => {
      const oldUrl = prev[projectId];
      if (oldUrl && oldUrl.startsWith('blob:')) {
        URL.revokeObjectURL(oldUrl);
      }
      const next = { ...prev };
      delete next[projectId];
      return next;
    });
    void deleteProjectAudioBlob(projectId);
    void deleteProjectStoryboards(projectId);
    delete lastCloudSyncedStampRef.current[projectId];
    if (cloudUser) {
      void deleteCloudProject(cloudUser.uid, projectId);
    }
  };

  // PC左サイドバーのスクロール可能状態を監視（GradualBlur用）
  useEffect(() => {
    const el = sidebarScrollRef.current;
    if (!el) return;
    const update = () => {
      setSidebarCanScrollTop(el.scrollTop > 4);
      setSidebarCanScrollBottom(
        el.scrollHeight - el.scrollTop - el.clientHeight > 4
      );
    };
    update();
    el.addEventListener('scroll', update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener('scroll', update);
      ro.disconnect();
    };
  }, [projects.length, screen]);

  const boardNavItems: { id: BoardTab; label: string; shortLabel: string }[] = [
    { id: 'audio', label: '1. 曲・区間', shortLabel: '1. 曲' },
    { id: 'compose', label: '2. 構成・3D', shortLabel: '2. 構成' },
    { id: 'practice', label: '3. 練習', shortLabel: '3. 練習' },
    { id: 'shoot', label: '4. 現場で撮る', shortLabel: '4. 現場' },
  ];

  return (
    <div
      className={`relative ${
        screen === 'home' ? 'min-h-[100lvh] lg:min-h-[100dvh]' : 'min-h-[100dvh]'
      } text-zinc-900 dark:text-zinc-100 flex flex-col transition-[background-image] duration-300`}
      style={{
        backgroundImage:
          theme === 'light' ? LIGHT_STANDARD_BG : activeDarkPalette.darkBg,
      }}
    >
      {/* ホーム専用（PC・モバイル共通）：モバイルはabsoluteでiOS Safariの上下エッジ干渉を回避 */}
      {screen === 'home' && (
        <div className="absolute inset-0 lg:fixed lg:inset-0 z-0 pointer-events-none">
          <TopographyBackground
            color={resolvedTopographyColor}
            peakColor={resolvedTopographyPeak}
            lightMode={theme === 'light'}
            opacity={topographyOpacity}
            trackWindowPointer
          />
        </div>
      )}
      {/* スマホ・iPad専用：ヘッダー廃止＆1段フローティング操作バー（サイドバー / 4タブピル / テーマ切替） */}
      <div className="lg:hidden sticky top-0 z-30 pt-[calc(8px+env(safe-area-inset-top))] pb-1.5 px-2.5 sm:px-4 pointer-events-none">
        <div className="w-full max-w-5xl mx-auto flex items-center justify-between gap-1.5 sm:gap-3">
          <button
            type="button"
            onClick={() => setIsMobileSidebarOpen(true)}
            aria-label="サイドバーを開く"
            aria-expanded={isMobileSidebarOpen}
            className="pointer-events-auto w-9 h-9 rounded-full inline-flex items-center justify-center bg-white/65 dark:bg-white/[0.10] backdrop-blur-xl border border-slate-900/[0.14] dark:border-white/[0.16] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.18] shadow-md shadow-slate-900/10 dark:shadow-black/30 ring-1 ring-inset ring-white/75 dark:ring-0 transition shrink-0"
          >
            <Menu className="w-4 h-4" />
          </button>

          {screen === 'board' && activeProject ? (
            <div className="pointer-events-auto min-w-0 flex justify-center">
              <GlidePillNav
                items={boardNavItems}
                activeId={boardTab}
                onSelect={setBoardTab}
                theme={theme}
                ariaLabel="ボードのタブ切替"
              />
            </div>
          ) : (
            <div className="flex-1" />
          )}

          <button
            type="button"
            onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
            aria-label="ライト / ダーク切替"
            title="ライト / ダーク切替"
            className="pointer-events-auto w-9 h-9 rounded-full inline-flex items-center justify-center bg-white/65 dark:bg-white/[0.10] backdrop-blur-xl border border-slate-900/[0.14] dark:border-white/[0.16] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.18] shadow-md shadow-slate-900/10 dark:shadow-black/30 ring-1 ring-inset ring-white/75 dark:ring-0 transition shrink-0"
          >
            {theme === 'light' ? (
              <Sun className="w-4 h-4 text-amber-500" />
            ) : (
              <Moon className="w-4 h-4 text-zinc-200" />
            )}
          </button>
        </div>
      </div>

      {/* モバイル専用：格納式・すりガラス左サイドバードロワー（閉時はアンマウントしてSafariエッジサンプリング干渉を防止） */}
      {isMobileSidebarRendered && (
      <div
        className={`lg:hidden fixed inset-0 z-50 transition-opacity duration-300 ${
          isMobileSidebarVisible
            ? 'opacity-100 pointer-events-auto'
            : 'opacity-0 pointer-events-none'
        }`}
        aria-hidden={!isMobileSidebarVisible}
      >
        <div
          onClick={() => setIsMobileSidebarOpen(false)}
          className="absolute inset-0 bg-black/35 dark:bg-black/55 backdrop-blur-sm"
        />
        <aside
          role="dialog"
          aria-modal={isMobileSidebarVisible}
          aria-label="ナビゲーションメニュー"
          className={`absolute top-[calc(12px+env(safe-area-inset-top))] bottom-[calc(12px+env(safe-area-inset-bottom))] left-3 w-[min(280px,calc(100vw-24px))] rounded-2xl overflow-hidden flex flex-col transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            isMobileSidebarVisible
              ? 'translate-x-0'
              : '-translate-x-[calc(100%+24px)]'
          } ${
            screen === 'home'
              ? 'bg-white/70 dark:bg-black/45 backdrop-blur-2xl border border-slate-900/[0.12] dark:border-white/15 ring-1 ring-inset ring-white/75 dark:ring-0 shadow-2xl shadow-slate-900/20 dark:shadow-black/60'
              : 'bg-white/80 dark:bg-[#14171f]/85 backdrop-blur-2xl border border-slate-900/[0.12] dark:border-white/[0.14] ring-1 ring-inset ring-white/75 dark:ring-0 shadow-2xl shadow-slate-900/20 dark:shadow-black/60'
          }`}
        >
          <div className="p-3.5 space-y-3 border-b border-slate-900/[0.09] dark:border-white/[0.10]">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setIsTimelinePlaying(false);
                  setScreen('home');
                  setIsMobileSidebarOpen(false);
                }}
                className="flex items-center gap-2.5 min-w-0 text-left"
              >
                <div className="w-8 h-8 rounded-xl bg-zinc-900 dark:bg-zinc-100 flex items-center justify-center text-white dark:text-zinc-900 shrink-0 shadow-xs">
                  <Film className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="font-bold text-sm tracking-tight text-zinc-900 dark:text-white leading-tight">
                    OtoConte
                  </div>
                  <div className="text-[10px] text-zinc-500 dark:text-zinc-400">
                    音から逆算する絵コンテ
                  </div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => setIsMobileSidebarOpen(false)}
                aria-label="サイドバーを閉じる"
                className="w-8 h-8 rounded-xl inline-flex items-center justify-center bg-white/60 dark:bg-white/[0.08] border border-slate-900/[0.12] dark:border-white/[0.14] text-zinc-700 dark:text-zinc-200 hover:bg-white/90 dark:hover:bg-white/[0.16] transition shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                setIsTimelinePlaying(false);
                setShowTabitomoBox(false);
                setScreen('create');
                setIsMobileSidebarOpen(false);
              }}
              className={`w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold transition shadow-xs ${
                screen === 'create'
                  ? 'bg-amber-500 text-zinc-950'
                  : 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90'
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
              新規作成
            </button>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto px-2.5 py-2.5 space-y-3 text-xs">
            <button
              type="button"
              onClick={() => {
                setIsTimelinePlaying(false);
                setScreen('home');
                setIsMobileSidebarOpen(false);
              }}
              className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-xl transition font-medium ${
                screen === 'home'
                  ? 'bg-white/80 dark:bg-white/[0.13] text-zinc-900 dark:text-white shadow-xs ring-1 ring-slate-900/[0.12] dark:ring-white/[0.16]'
                  : 'text-zinc-700 dark:text-zinc-300 hover:bg-white/55 dark:hover:bg-white/[0.08]'
              }`}
            >
              <Home className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
              <span>ホーム</span>
            </button>

            <div className="space-y-1">
              <div className="px-2.5 text-[10px] font-semibold text-zinc-500 dark:text-zinc-500 uppercase tracking-wider">
                保存済みプラン ({projects.length})
              </div>
              {projects.length === 0 ? (
                <p className="px-2.5 py-2 text-[11px] text-zinc-400">
                  まだプランがありません
                </p>
              ) : (
                <AnimatedList
                  items={projects}
                  getKey={(p) => p.id}
                  ariaLabel="保存済みプラン一覧"
                  activeKey={
                    screen === 'board' || screen === 'select-pattern'
                      ? activeProject?.id ?? null
                      : null
                  }
                  onSelect={(p) => {
                    setIsTimelinePlaying(false);
                    setActiveProjectId(p.id);
                    setSelectedShotId(p.shots[0]?.id || null);
                    setPlayheadSec(0);
                    setBoardTab('compose');
                    setScreen('board');
                    setIsMobileSidebarOpen(false);
                  }}
                  renderItem={(p, { isActive, isHighlighted }) => (
                    <div
                      className={`group flex items-start justify-between gap-1.5 px-2.5 py-2 rounded-xl transition-colors ${
                        isActive
                          ? 'text-zinc-900 dark:text-white'
                          : isHighlighted
                            ? 'text-zinc-900 dark:text-zinc-100'
                            : 'text-zinc-700 dark:text-zinc-300'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-medium truncate">
                          {p.title}
                        </div>
                        <div className="text-[10px] font-mono text-zinc-500 dark:text-zinc-400 mt-0.5 tabular-nums">
                          {p.aspectRatio} · {p.durationSec}s · {p.shots.length}カット
                        </div>
                      </div>
                      {projects.length > 1 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteProject(p.id);
                          }}
                          className="p-1 rounded-lg text-zinc-400 hover:text-red-500 hover:bg-black/5 dark:hover:bg-white/15 opacity-70 active:opacity-100 transition shrink-0"
                          title="プランを削除"
                          aria-label={`${p.title}を削除`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                />
              )}
            </div>
          </div>

          <div className="p-2.5 border-t border-slate-900/[0.09] dark:border-white/[0.10] space-y-1.5 text-xs">
            {cloudUser ? (
              <button
                type="button"
                onClick={() => {
                  setIsMobileSidebarOpen(false);
                  setShowCloudModal(true);
                }}
                className="w-full inline-flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-white/60 dark:bg-white/[0.08] backdrop-blur-md border border-slate-900/[0.14] dark:border-white/[0.14] text-zinc-800 dark:text-zinc-100 hover:bg-white/90 dark:hover:bg-white/[0.15] hover:border-slate-900/[0.24] transition shadow-xs"
                title={
                  cloudSyncError
                    ? `クラウド同期エラー: ${cloudSyncError}`
                    : `Google同期 (${cloudUser.email || cloudUser.displayName || 'ログイン中'})`
                }
              >
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      cloudSyncStatus === 'error'
                        ? 'bg-red-500'
                        : cloudSyncStatus === 'syncing'
                          ? 'bg-amber-500 animate-pulse'
                          : 'bg-emerald-500'
                    }`}
                  />
                  <Cloud className="w-3.5 h-3.5 shrink-0 text-zinc-500 dark:text-zinc-300" />
                  <span className="truncate font-medium">
                    {cloudSyncStatus === 'syncing'
                      ? '同期中...'
                      : cloudUser.displayName?.split(' ')[0] || '同期済み'}
                  </span>
                </span>
              </button>
            ) : firebaseReady ? (
              <button
                type="button"
                onClick={() => {
                  setIsMobileSidebarOpen(false);
                  void handleGoogleSignIn();
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/60 dark:bg-white/[0.08] backdrop-blur-md border border-slate-900/[0.14] dark:border-white/[0.14] text-zinc-800 dark:text-zinc-100 hover:bg-white/90 dark:hover:bg-white/[0.15] hover:border-slate-900/[0.24] transition font-medium shadow-xs"
                title="GoogleログインしてPCとスマホでプランを同期"
              >
                <LogIn className="w-3.5 h-3.5 text-amber-500" />
                <span>Googleログイン</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setIsMobileSidebarOpen(false);
                  setShowCloudModal(true);
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/60 dark:bg-white/[0.08] backdrop-blur-md border border-slate-900/[0.14] dark:border-white/[0.14] text-zinc-700 dark:text-zinc-200 hover:bg-white/90 dark:hover:bg-white/[0.15] hover:border-slate-900/[0.24] transition font-medium shadow-xs"
                title="PC⇔スマホ クラウド同期（Firebase無料枠設定）"
              >
                <CloudOff className="w-3.5 h-3.5 text-zinc-400" />
                <span>クラウド同期</span>
              </button>
            )}

            <div
              ref={mobileThemePopoverRef}
              className="relative flex items-center gap-1.5"
            >
              {showMobileThemePopover && (
                <div
                  role="dialog"
                  aria-label={theme === 'dark' ? 'テーマ選択' : '等高線の色選択'}
                  className="absolute bottom-full left-0 right-0 mb-2 z-40 rounded-2xl p-3 bg-white/95 dark:bg-zinc-900/90 backdrop-blur-2xl border border-slate-900/[0.14] dark:border-white/15 shadow-xl space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold text-zinc-500 dark:text-zinc-400">
                      {theme === 'dark' ? 'テーマカラー' : '等高線の色'}
                    </span>
                    <span className="text-[11px] font-semibold text-zinc-800 dark:text-zinc-100 truncate">
                      {theme === 'dark'
                        ? activeDarkPalette.label
                        : activeLightLine.label}
                    </span>
                  </div>

                  <div className="grid grid-cols-4 gap-2 place-items-center py-0.5">
                    {theme === 'dark'
                      ? UI_PALETTES.map((pal) => {
                          const isSelected = uiPaletteId === pal.id;
                          return (
                            <button
                              key={pal.id}
                              type="button"
                              onClick={() => setUiPaletteId(pal.id)}
                              title={pal.label}
                              aria-label={`${pal.label}テーマに変更`}
                              aria-pressed={isSelected}
                              className={`w-7 h-7 rounded-full border border-white/25 transition-transform hover:scale-110 ${
                                isSelected
                                  ? 'ring-2 ring-offset-2 ring-white ring-offset-zinc-900 scale-105'
                                  : ''
                              }`}
                              style={{ backgroundImage: pal.orbGradient }}
                            />
                          );
                        })
                      : LIGHT_LINE_PRESETS.map((preset) => {
                          const isSelected = lightLineId === preset.id;
                          return (
                            <button
                              key={preset.id}
                              type="button"
                              onClick={() => setLightLineId(preset.id)}
                              title={preset.label}
                              aria-label={`等高線の色を${preset.label}に変更`}
                              aria-pressed={isSelected}
                              className={`w-7 h-7 rounded-full border border-black/15 transition-transform hover:scale-110 ${
                                isSelected
                                  ? 'ring-2 ring-offset-2 ring-zinc-900 ring-offset-white scale-105'
                                  : ''
                              }`}
                              style={{ backgroundImage: preset.gradient }}
                            />
                          );
                        })}
                  </div>

                  <div className="pt-2 border-t border-slate-900/[0.08] dark:border-white/10 flex items-center justify-between gap-2">
                    <span className="text-[10px] font-medium text-zinc-500 dark:text-zinc-400">
                      線の濃さ
                    </span>
                    <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-900/[0.06] dark:bg-white/10">
                      {(
                        [
                          { label: '薄', value: 0.45 },
                          { label: '標準', value: 0.85 },
                          { label: '濃', value: 1.0 },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.label}
                          type="button"
                          onClick={() => setTopographyOpacity(opt.value)}
                          className={`px-1.5 py-0.5 rounded-md text-[10px] font-medium transition ${
                            topographyOpacity === opt.value
                              ? 'bg-white dark:bg-zinc-950 text-zinc-900 dark:text-white shadow-xs'
                              : 'text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  setIsMobileSidebarOpen(false);
                  setShowWebMcpModal(true);
                }}
                className="flex-1 min-w-0 inline-flex items-center justify-center gap-1.5 px-2 py-1.5 h-[34px] rounded-xl bg-white/60 dark:bg-white/[0.08] backdrop-blur-md border border-slate-900/[0.14] dark:border-white/[0.14] text-zinc-800 dark:text-zinc-100 hover:bg-white/90 dark:hover:bg-white/[0.15] hover:border-slate-900/[0.24] transition font-medium shadow-xs"
                title="WebMCP ブラウザAI連携ステータスと使い方"
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    webMcpSupported ? 'bg-emerald-500' : 'bg-amber-500'
                  }`}
                />
                <span className="truncate">WebMCP</span>
              </button>

              <button
                type="button"
                onClick={() => setShowMobileThemePopover((v) => !v)}
                aria-expanded={showMobileThemePopover}
                aria-haspopup="dialog"
                className="w-[34px] h-[34px] shrink-0 inline-flex items-center justify-center rounded-xl bg-white/60 dark:bg-white/[0.08] backdrop-blur-md border border-slate-900/[0.14] dark:border-white/[0.14] hover:bg-white/90 dark:hover:bg-white/[0.15] hover:border-slate-900/[0.24] transition shadow-xs"
                title={
                  theme === 'dark'
                    ? `テーマ切替（現在: ${activeDarkPalette.label}）`
                    : `等高線の色（現在: ${activeLightLine.label}）`
                }
              >
                <span
                  className="w-4 h-4 rounded-full ring-1 ring-black/15 dark:ring-white/30 shadow-inner"
                  style={{ backgroundImage: activeThemeOrbGradient }}
                />
              </button>

              <button
                type="button"
                onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
                className="w-[34px] h-[34px] shrink-0 inline-flex items-center justify-center rounded-xl bg-white/60 dark:bg-white/[0.08] backdrop-blur-md border border-slate-900/[0.14] dark:border-white/[0.14] text-zinc-800 dark:text-zinc-100 hover:bg-white/90 dark:hover:bg-white/[0.15] hover:border-slate-900/[0.24] transition shadow-xs"
                title="ライト / ダーク切替"
              >
                {theme === 'light' ? (
                  <Sun className="w-3.5 h-3.5 text-amber-500" />
                ) : (
                  <Moon className="w-3.5 h-3.5 text-zinc-200" />
                )}
              </button>
            </div>
          </div>
        </aside>
      </div>
      )}

      {copiedNotice && (
        <div className="fixed bottom-5 right-5 z-50 bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 font-medium text-xs px-4 py-2.5 rounded-xl shadow-lg flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-amber-400 dark:text-amber-600 shrink-0" />
          <span>{copiedNotice}</span>
        </div>
      )}

      <div className="relative z-10 flex-1 w-full max-w-[1440px] mx-auto flex gap-4 lg:px-4 lg:py-3">
        {/* PC専用：半透明すりガラス左サイドバー（ホームでは背面の3D地形が透ける） */}
        <aside
          className={`hidden lg:flex w-[240px] shrink-0 sticky top-3 h-[calc(100vh-24px)] flex-col rounded-2xl overflow-hidden transition-colors duration-300 ${
            screen === 'home'
              ? 'bg-white/45 dark:bg-black/20 backdrop-blur-2xl border border-slate-900/[0.12] dark:border-white/15 ring-1 ring-inset ring-white/75 dark:ring-0 shadow-xl shadow-slate-900/10 dark:shadow-black/40'
              : 'bg-white/50 dark:bg-white/[0.06] backdrop-blur-xl border border-slate-900/[0.12] dark:border-white/[0.12] ring-1 ring-inset ring-white/75 dark:ring-0 shadow-lg shadow-slate-900/8 dark:shadow-black/30'
          }`}
        >
          <div className="p-3.5 space-y-3 border-b border-slate-900/[0.09] dark:border-white/[0.10]">
            <button
              type="button"
              onClick={() => {
                setIsTimelinePlaying(false);
                setScreen('home');
              }}
              className="flex items-center gap-2.5 w-full text-left group"
            >
              <div className="w-8 h-8 rounded-xl bg-zinc-900 dark:bg-zinc-100 flex items-center justify-center text-white dark:text-zinc-900 shrink-0 shadow-xs">
                <Film className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="font-bold text-sm tracking-tight text-zinc-900 dark:text-white leading-tight">
                  OtoConte
                </div>
                <div className="text-[10px] text-zinc-500 dark:text-zinc-400">
                  音から逆算する絵コンテ
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setIsTimelinePlaying(false);
                setShowTabitomoBox(false);
                setScreen('create');
              }}
              className={`w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold transition shadow-xs ${
                screen === 'create'
                  ? 'bg-amber-500 text-zinc-950'
                  : 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90'
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
              新規作成
            </button>
          </div>

          <div className="relative flex-1 min-h-0">
            <GradualBlur position="top" visible={sidebarCanScrollTop} height={24} />
            <div
              ref={sidebarScrollRef}
              className="h-full overflow-y-auto px-2.5 py-2.5 space-y-3 text-xs"
            >
              <button
                type="button"
                onClick={() => {
                  setIsTimelinePlaying(false);
                  setScreen('home');
                }}
                className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-xl transition font-medium ${
                  screen === 'home'
                    ? 'bg-white/80 dark:bg-white/[0.13] text-zinc-900 dark:text-white shadow-xs ring-1 ring-slate-900/[0.12] dark:ring-white/[0.16]'
                    : 'text-zinc-700 dark:text-zinc-300 hover:bg-white/55 dark:hover:bg-white/[0.08]'
                }`}
              >
                <Home className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                <span>ホーム</span>
              </button>

              <div className="space-y-1">
                <div className="px-2.5 text-[10px] font-semibold text-zinc-500 dark:text-zinc-500 uppercase tracking-wider">
                  保存済みプラン ({projects.length})
                </div>
                {projects.length === 0 ? (
                  <p className="px-2.5 py-2 text-[11px] text-zinc-400">
                    まだプランがありません
                  </p>
                ) : (
                  <AnimatedList
                    items={projects}
                    getKey={(p) => p.id}
                    ariaLabel="保存済みプラン一覧"
                    activeKey={
                      screen === 'board' || screen === 'select-pattern'
                        ? activeProject?.id ?? null
                        : null
                    }
                    onSelect={(p) => {
                      setIsTimelinePlaying(false);
                      setActiveProjectId(p.id);
                      setSelectedShotId(p.shots[0]?.id || null);
                      setPlayheadSec(0);
                      setBoardTab('compose');
                      setScreen('board');
                    }}
                    renderItem={(p, { isActive, isHighlighted }) => (
                      <div
                        className={`group flex items-start justify-between gap-1.5 px-2.5 py-2 rounded-xl transition-colors ${
                          isActive
                            ? 'text-zinc-900 dark:text-white'
                            : isHighlighted
                              ? 'text-zinc-900 dark:text-zinc-100'
                              : 'text-zinc-700 dark:text-zinc-300'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-medium truncate">
                            {p.title}
                          </div>
                          <div className="text-[10px] font-mono text-zinc-500 dark:text-zinc-400 mt-0.5 tabular-nums">
                            {p.aspectRatio} · {p.durationSec}s · {p.shots.length}カット
                          </div>
                        </div>
                        {projects.length > 1 && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteProject(p.id);
                            }}
                            className="p-1 rounded-lg text-zinc-400 hover:text-red-500 hover:bg-black/5 dark:hover:bg-white/15 opacity-0 group-hover:opacity-100 focus:opacity-100 transition shrink-0"
                            title="プランを削除"
                            aria-label={`${p.title}を削除`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  />
                )}
              </div>
            </div>
            <GradualBlur
              position="bottom"
              visible={sidebarCanScrollBottom}
              height={28}
            />
          </div>

          <div className="p-2.5 border-t border-slate-900/[0.09] dark:border-white/[0.10] space-y-1.5 text-xs">
            {cloudUser ? (
              <button
                type="button"
                onClick={() => setShowCloudModal(true)}
                className="w-full inline-flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-white/60 dark:bg-white/[0.08] backdrop-blur-md border border-slate-900/[0.14] dark:border-white/[0.14] text-zinc-800 dark:text-zinc-100 hover:bg-white/90 dark:hover:bg-white/[0.15] hover:border-slate-900/[0.24] transition shadow-xs"
                title={
                  cloudSyncError
                    ? `クラウド同期エラー: ${cloudSyncError}`
                    : `Google同期 (${cloudUser.email || cloudUser.displayName || 'ログイン中'})`
                }
              >
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      cloudSyncStatus === 'error'
                        ? 'bg-red-500'
                        : cloudSyncStatus === 'syncing'
                          ? 'bg-amber-500 animate-pulse'
                          : 'bg-emerald-500'
                    }`}
                  />
                  <Cloud className="w-3.5 h-3.5 shrink-0 text-zinc-500 dark:text-zinc-300" />
                  <span className="truncate font-medium">
                    {cloudSyncStatus === 'syncing'
                      ? '同期中...'
                      : cloudUser.displayName?.split(' ')[0] || '同期済み'}
                  </span>
                </span>
              </button>
            ) : firebaseReady ? (
              <button
                type="button"
                onClick={() => void handleGoogleSignIn()}
                className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/60 dark:bg-white/[0.08] backdrop-blur-md border border-slate-900/[0.14] dark:border-white/[0.14] text-zinc-800 dark:text-zinc-100 hover:bg-white/90 dark:hover:bg-white/[0.15] hover:border-slate-900/[0.24] transition font-medium shadow-xs"
                title="GoogleログインしてPCとスマホでプランを同期"
              >
                <LogIn className="w-3.5 h-3.5 text-amber-500" />
                <span>Googleログイン</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowCloudModal(true)}
                className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/60 dark:bg-white/[0.08] backdrop-blur-md border border-slate-900/[0.14] dark:border-white/[0.14] text-zinc-700 dark:text-zinc-200 hover:bg-white/90 dark:hover:bg-white/[0.15] hover:border-slate-900/[0.24] transition font-medium shadow-xs"
                title="PC⇔スマホ クラウド同期（Firebase無料枠設定）"
              >
                <CloudOff className="w-3.5 h-3.5 text-zinc-400" />
                <span>クラウド同期</span>
              </button>
            )}

            <div ref={themePopoverRef} className="relative flex items-center gap-1.5">
              {showThemePopover && (
                <div
                  role="dialog"
                  aria-label={theme === 'dark' ? 'テーマ選択' : '等高線の色選択'}
                  className="absolute bottom-full left-0 right-0 mb-2 z-40 rounded-2xl p-3 bg-white/95 dark:bg-zinc-900/90 backdrop-blur-2xl border border-slate-900/[0.14] dark:border-white/15 shadow-xl space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold text-zinc-500 dark:text-zinc-400">
                      {theme === 'dark' ? 'テーマカラー' : '等高線の色'}
                    </span>
                    <span className="text-[11px] font-semibold text-zinc-800 dark:text-zinc-100 truncate">
                      {theme === 'dark'
                        ? activeDarkPalette.label
                        : activeLightLine.label}
                    </span>
                  </div>

                  <div className="grid grid-cols-4 gap-2 place-items-center py-0.5">
                    {theme === 'dark'
                      ? UI_PALETTES.map((pal) => {
                          const isSelected = uiPaletteId === pal.id;
                          return (
                            <button
                              key={pal.id}
                              type="button"
                              onClick={() => setUiPaletteId(pal.id)}
                              title={pal.label}
                              aria-label={`${pal.label}テーマに変更`}
                              aria-pressed={isSelected}
                              className={`w-7 h-7 rounded-full border border-white/25 transition-transform hover:scale-110 ${
                                isSelected
                                  ? 'ring-2 ring-offset-2 ring-white ring-offset-zinc-900 scale-105'
                                  : ''
                              }`}
                              style={{ backgroundImage: pal.orbGradient }}
                            />
                          );
                        })
                      : LIGHT_LINE_PRESETS.map((preset) => {
                          const isSelected = lightLineId === preset.id;
                          return (
                            <button
                              key={preset.id}
                              type="button"
                              onClick={() => setLightLineId(preset.id)}
                              title={preset.label}
                              aria-label={`等高線の色を${preset.label}に変更`}
                              aria-pressed={isSelected}
                              className={`w-7 h-7 rounded-full border border-black/15 transition-transform hover:scale-110 ${
                                isSelected
                                  ? 'ring-2 ring-offset-2 ring-zinc-900 ring-offset-white scale-105'
                                  : ''
                              }`}
                              style={{ backgroundImage: preset.gradient }}
                            />
                          );
                        })}
                  </div>

                  <div className="pt-2 border-t border-slate-900/[0.08] dark:border-white/10 flex items-center justify-between gap-2">
                    <span className="text-[10px] font-medium text-zinc-500 dark:text-zinc-400">
                      線の濃さ
                    </span>
                    <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-900/[0.06] dark:bg-white/10">
                      {(
                        [
                          { label: '薄', value: 0.45 },
                          { label: '標準', value: 0.85 },
                          { label: '濃', value: 1.0 },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.label}
                          type="button"
                          onClick={() => setTopographyOpacity(opt.value)}
                          className={`px-1.5 py-0.5 rounded-md text-[10px] font-medium transition ${
                            topographyOpacity === opt.value
                              ? 'bg-white dark:bg-zinc-950 text-zinc-900 dark:text-white shadow-xs'
                              : 'text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={() => setShowWebMcpModal(true)}
                className="flex-1 min-w-0 inline-flex items-center justify-center gap-1.5 px-2 py-1.5 h-[34px] rounded-xl bg-white/60 dark:bg-white/[0.08] backdrop-blur-md border border-slate-900/[0.14] dark:border-white/[0.14] text-zinc-800 dark:text-zinc-100 hover:bg-white/90 dark:hover:bg-white/[0.15] hover:border-slate-900/[0.24] transition font-medium shadow-xs"
                title="WebMCP ブラウザAI連携ステータスと使い方"
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    webMcpSupported ? 'bg-emerald-500' : 'bg-amber-500'
                  }`}
                />
                <span className="truncate">WebMCP</span>
              </button>

              <button
                type="button"
                onClick={() => setShowThemePopover((v) => !v)}
                aria-expanded={showThemePopover}
                aria-haspopup="dialog"
                className="w-[34px] h-[34px] shrink-0 inline-flex items-center justify-center rounded-xl bg-white/60 dark:bg-white/[0.08] backdrop-blur-md border border-slate-900/[0.14] dark:border-white/[0.14] hover:bg-white/90 dark:hover:bg-white/[0.15] hover:border-slate-900/[0.24] transition shadow-xs"
                title={
                  theme === 'dark'
                    ? `テーマ切替（現在: ${activeDarkPalette.label}）`
                    : `等高線の色（現在: ${activeLightLine.label}）`
                }
              >
                <span
                  className="w-4 h-4 rounded-full ring-1 ring-black/15 dark:ring-white/30 shadow-inner"
                  style={{ backgroundImage: activeThemeOrbGradient }}
                />
              </button>

              <button
                type="button"
                onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
                className="w-[34px] h-[34px] shrink-0 inline-flex items-center justify-center rounded-xl bg-white/60 dark:bg-white/[0.08] backdrop-blur-md border border-slate-900/[0.14] dark:border-white/[0.14] text-zinc-800 dark:text-zinc-100 hover:bg-white/90 dark:hover:bg-white/[0.15] hover:border-slate-900/[0.24] transition shadow-xs"
                title="ライト / ダーク切替"
              >
                {theme === 'light' ? (
                  <Sun className="w-3.5 h-3.5 text-amber-500" />
                ) : (
                  <Moon className="w-3.5 h-3.5 text-zinc-200" />
                )}
              </button>
            </div>
          </div>
        </aside>

        <main className="flex-1 min-w-0 max-w-6xl w-full mx-auto px-3 sm:px-4 lg:px-0 pt-1.5 pb-[calc(28px+env(safe-area-inset-bottom))] lg:py-1">
        {/* ================= 画面1: ホーム（PCはTopographyヒーロー / モバイルは一覧カード） ================= */}
        {screen === 'home' && (
          <>
            {/* PC専用：全面 Topography の上に浮かぶ透明ヒーロー */}
            <div className="hidden lg:flex relative min-h-[calc(100vh-24px)] flex-col items-center justify-center">
              {/* 中央タイトルの可読性を保つ控えめな放射グラデーション */}
              <div
                aria-hidden="true"
                className="pointer-events-none fixed inset-0 -z-10"
                style={{
                  background:
                    theme === 'light'
                      ? 'radial-gradient(circle at 57% 46%, rgba(255,255,255,0.48) 0%, rgba(255,255,255,0.16) 28%, rgba(255,255,255,0) 56%)'
                      : 'radial-gradient(circle at 57% 46%, rgba(4,16,30,0.62) 0%, rgba(4,16,30,0.22) 30%, rgba(4,16,30,0) 58%)',
                }}
              />

              {/* 中央ヒーロータイトル＆主要アクション */}
              <div className="relative z-10 pointer-events-none flex flex-col items-center justify-center text-center px-8 py-12">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold tracking-[0.18em] uppercase bg-white/60 dark:bg-zinc-950/50 backdrop-blur-md border border-slate-900/[0.14] dark:border-white/15 text-zinc-800 dark:text-zinc-200 shadow-xs">
                  <span
                    className="w-1.5 h-1.5 rounded-full"
                    style={{ backgroundColor: resolvedTopographyColor }}
                  />
                  3D Terrain &amp; Storyboard
                </span>

                <h1 className="mt-5 text-6xl xl:text-7xl font-bold tracking-tight text-zinc-900 dark:text-white leading-none drop-shadow-sm">
                  OtoConte
                </h1>

                <p className="mt-4 max-w-md text-sm text-zinc-700 dark:text-zinc-200 leading-relaxed">
                  音から逆算する絵コンテと、実地形3Dカメラワーク
                </p>

                <div className="mt-8 pointer-events-auto flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setShowTabitomoBox(false);
                      setScreen('create');
                    }}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full font-semibold text-sm bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90 transition shadow-md shadow-zinc-900/15 dark:shadow-black/30"
                  >
                    <FolderPlus className="w-4 h-4" />
                    新規作成
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTabitomoUrlInput(SAMPLE_TABITOMO_SHARE_URL);
                      handleImportTabitomoUrl(SAMPLE_TABITOMO_SHARE_URL);
                      setScreen('create');
                    }}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full font-medium text-sm bg-white/70 dark:bg-zinc-950/55 backdrop-blur-md text-zinc-900 dark:text-zinc-100 border border-slate-900/[0.16] dark:border-white/20 hover:bg-white/95 dark:hover:bg-zinc-900/80 transition shadow-sm"
                  >
                    <Compass className="w-4 h-4 text-zinc-500 dark:text-zinc-300" />
                    タビトモ連携
                  </button>
                </div>

                <p className="mt-5 text-[11px] text-zinc-600 dark:text-zinc-300/90">
                  左のサイドバーから保存済みプランを開けます
                </p>
              </div>
            </div>

            {/* モバイル専用：縦長 Topography 3D地形の上に浮かぶ透明ヒーロー */}
            <div className="lg:hidden relative min-h-[calc(100dvh-72px-env(safe-area-inset-top)-env(safe-area-inset-bottom))] flex flex-col items-center justify-center text-center px-4 py-8">
              {/* 中央タイトルの可読性を保つ控えめな放射グラデーション */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 -z-10"
                style={{
                  background:
                    theme === 'light'
                      ? 'radial-gradient(circle at 50% 46%, rgba(255,255,255,0.52) 0%, rgba(255,255,255,0.18) 32%, rgba(255,255,255,0) 64%)'
                      : 'radial-gradient(circle at 50% 46%, rgba(4,16,30,0.66) 0%, rgba(4,16,30,0.26) 34%, rgba(4,16,30,0) 64%)',
                }}
              />

              <div className="relative z-10 flex flex-col items-center justify-center w-full max-w-sm">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold tracking-[0.16em] uppercase bg-white/60 dark:bg-zinc-950/50 backdrop-blur-md border border-slate-900/[0.14] dark:border-white/15 text-zinc-800 dark:text-zinc-200 shadow-xs">
                  <span
                    className="w-1.5 h-1.5 rounded-full"
                    style={{ backgroundColor: resolvedTopographyColor }}
                  />
                  3D Terrain &amp; Storyboard
                </span>

                <h1 className="mt-5 text-5xl sm:text-6xl font-bold tracking-tight text-zinc-900 dark:text-white leading-none drop-shadow-sm">
                  OtoConte
                </h1>

                <p className="mt-4 max-w-xs text-sm text-zinc-700 dark:text-zinc-200 leading-relaxed">
                  音から逆算する絵コンテと、実地形3Dカメラワーク
                </p>

                <div className="mt-8 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setShowTabitomoBox(false);
                      setScreen('create');
                    }}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full font-semibold text-sm bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90 transition shadow-md shadow-zinc-900/15 dark:shadow-black/30"
                  >
                    <FolderPlus className="w-4 h-4" />
                    新規作成
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTabitomoUrlInput(SAMPLE_TABITOMO_SHARE_URL);
                      handleImportTabitomoUrl(SAMPLE_TABITOMO_SHARE_URL);
                      setScreen('create');
                    }}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full font-medium text-sm bg-white/70 dark:bg-zinc-950/55 backdrop-blur-md text-zinc-900 dark:text-zinc-100 border border-slate-900/[0.16] dark:border-white/20 hover:bg-white/95 dark:hover:bg-zinc-900/80 transition shadow-sm"
                  >
                    <Compass className="w-4 h-4 text-zinc-500 dark:text-zinc-300" />
                    タビトモ連携
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setIsMobileSidebarOpen(true)}
                  className="mt-5 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium bg-white/55 dark:bg-white/[0.08] backdrop-blur-md border border-slate-900/[0.14] dark:border-white/[0.15] text-zinc-700 dark:text-zinc-200 hover:bg-white/85 dark:hover:bg-white/[0.15] shadow-xs transition"
                >
                  <PanelLeft className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-300" />
                  <span>保存済みプランを開く ({projects.length})</span>
                </button>
              </div>
            </div>
          </>
        )}

        {/* ================= 画面2: 新規作成（3カードのみ） ================= */}
        {screen === 'create' && (
          <form
            onSubmit={handleCreateProject}
            className="max-w-3xl mx-auto space-y-5"
          >
            <div className="flex items-center justify-between">
              <h1 className="text-lg font-bold text-zinc-900 dark:text-white">
                新規プラン作成
              </h1>
              <button
                type="button"
                onClick={() => setScreen('home')}
                className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-lg bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs transition"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                戻る
              </button>
            </div>

            {/* Card 1: 曲の読み込みとトリム */}
            <div className="bg-white/55 dark:bg-white/[0.06] backdrop-blur-xl border border-slate-900/[0.11] dark:border-white/[0.12] ring-1 ring-inset ring-white/70 dark:ring-0 rounded-2xl p-5 space-y-4 shadow-sm">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-zinc-900 dark:text-white flex items-center gap-2">
                  <Music className="w-4 h-4 text-amber-500" />
                  1. 曲の使う位置と長さ
                </h2>
                <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90 transition">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{audioLoading ? '解析中...' : '音源 / 動画を選択'}</span>
                  <input
                    type="file"
                    accept="audio/*,video/mp4,video/quicktime,.mp3,.wav,.m4a,.mp4,.mov"
                    onChange={handleAudioFileChange}
                    className="hidden"
                  />
                </label>
              </div>

              {formAudioFileName && (
                <p className="text-xs text-zinc-600 dark:text-zinc-300 font-medium">
                  読込済: {formAudioFileName}（全体 {formatTimeMMSS(formFullDurationSec)}）
                </p>
              )}

              <AudioRangeTrimmer
                fullPeaks={
                  formFullPeaks ||
                  generateSyntheticWaveform(
                    formFullDurationSec,
                    formFullDurationSec * 0.45,
                    formCurve,
                    160
                  )
                }
                fullDurationSec={formFullDurationSec}
                trimStartSec={formTrimStartSec}
                clipDurationSec={formDurationSec}
                climaxSec={formClimaxSec}
                audioUrl={formPendingAudioUrl}
                onChangeRange={handleFormTrimChange}
                onChangeClimaxSec={(newClimax) => {
                  hasManualFormClimaxRef.current = true;
                  setFormClimaxSec(newClimax);
                }}
              />
            </div>

            {/* Card 2: タイトル・場所・被写体 */}
            <div className="bg-white/55 dark:bg-white/[0.06] backdrop-blur-xl border border-slate-900/[0.11] dark:border-white/[0.12] ring-1 ring-inset ring-white/70 dark:ring-0 rounded-2xl p-5 space-y-4 shadow-sm">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-zinc-900 dark:text-white">
                  2. 場所・被写体・サイズ
                </h2>
                <button
                  type="button"
                  onClick={() => setShowTabitomoBox((v) => !v)}
                  className="text-xs text-zinc-500 hover:text-zinc-900 dark:hover:text-white flex items-center gap-1"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  {showTabitomoBox ? 'タビトモ連携を閉じる' : 'タビトモURL読込'}
                </button>
              </div>

              {showTabitomoBox && (
                <div className="bg-white/60 dark:bg-white/[0.07] border border-slate-900/[0.12] dark:border-white/[0.14] rounded-xl p-3 space-y-2">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={tabitomoUrlInput}
                      onChange={(e) => setTabitomoUrlInput(e.target.value)}
                      placeholder="https://tabinotomo.vercel.app/?tripShare=..."
                      className="flex-1 bg-white/60 dark:bg-white/[0.07] border border-slate-900/[0.12] dark:border-white/[0.14] rounded-lg px-2.5 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => handleImportTabitomoUrl(tabitomoUrlInput)}
                      className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900"
                    >
                      読込
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTabitomoUrlInput(SAMPLE_TABITOMO_SHARE_URL);
                        handleImportTabitomoUrl(SAMPLE_TABITOMO_SHARE_URL);
                      }}
                      className="px-2.5 py-1.5 rounded-lg text-xs bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs transition"
                    >
                      サンプル
                    </button>
                  </div>
                  {tabitomoImportMsg && (
                    <p className="text-xs text-zinc-600 dark:text-zinc-300">
                      {tabitomoImportMsg}
                    </p>
                  )}
                  {importedSpots.length > 0 && (
                    <div className="space-y-1 max-h-36 overflow-y-auto pt-1">
                      {importedSpots.map((spot) => (
                        <div
                          key={spot.id}
                          className="flex items-center justify-between text-xs bg-white/60 dark:bg-white/[0.07] px-2.5 py-1.5 rounded-lg border border-slate-900/[0.12] dark:border-white/[0.14]"
                        >
                          <span className="truncate">
                            <span className="font-mono text-zinc-400 mr-2">
                              {spot.arrivalTime}
                            </span>
                            {spot.name}
                          </span>
                          <div className="flex gap-1">
                            {(
                              [
                                { w: 'main', label: 'メイン' },
                                { w: 'bridge', label: 'つなぎ' },
                                { w: 'skip', label: '除外' },
                              ] as { w: SpotWeight; label: string }[]
                            ).map((opt) => (
                              <button
                                key={opt.w}
                                type="button"
                                onClick={() =>
                                  setImportedSpots((prev) =>
                                    prev.map((s) =>
                                      s.id === spot.id
                                        ? { ...s, weight: opt.w }
                                        : s
                                    )
                                  )
                                }
                                className={`px-2 py-0.5 rounded text-[11px] ${
                                  spot.weight === opt.w
                                    ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 font-semibold'
                                    : 'text-zinc-400'
                                }`}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs text-zinc-500 mb-1">
                    タイトル
                  </label>
                  <input
                    type="text"
                    required
                    value={formTitle}
                    onChange={(e) => setFormTitle(e.target.value)}
                    className="w-full bg-white/60 dark:bg-white/[0.07] border border-slate-900/[0.12] dark:border-white/[0.14] rounded-lg px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-zinc-500 mb-1">
                    画面比率
                  </label>
                  <div className="grid grid-cols-2 gap-1 bg-slate-900/[0.06] dark:bg-white/[0.08] border border-slate-900/[0.12] dark:border-white/[0.14] p-1 rounded-lg">
                    {(['16:9', '9:16'] as AspectRatio[]).map((ratio) => (
                      <button
                        key={ratio}
                        type="button"
                        onClick={() => setFormAspectRatio(ratio)}
                        className={`py-1.5 rounded-md text-xs font-semibold transition ${
                          formAspectRatio === ratio
                            ? 'bg-white/95 dark:bg-white/[0.18] text-zinc-900 dark:text-white shadow-xs ring-1 ring-slate-900/[0.10] dark:ring-0'
                            : 'text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white'
                        }`}
                      >
                        {ratio}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs text-zinc-500 mb-1.5">
                  場所
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {LOCATION_TAGS.map((tag) => {
                    const active = formLocations.includes(tag);
                    return (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => {
                          if (!active && tag === '夜景' && formTimeOfDay === 'day') {
                            setFormTimeOfDay('night');
                          }
                          setFormLocations((prev) =>
                            prev.includes(tag)
                              ? prev.length > 1
                                ? prev.filter((t) => t !== tag)
                                : prev
                              : [...prev, tag]
                          );
                        }}
                        className={`px-2.5 py-1 rounded-lg text-xs border transition ${
                          active
                            ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 border-zinc-900 dark:border-zinc-100 font-medium'
                            : 'bg-white/65 dark:bg-white/[0.09] border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs'
                        }`}
                      >
                        {tag}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs text-zinc-500 mb-1.5">
                  時間帯
                </label>
                <div className="grid grid-cols-5 gap-1 bg-slate-900/[0.06] dark:bg-white/[0.08] border border-slate-900/[0.12] dark:border-white/[0.14] p-1 rounded-lg max-w-sm">
                  <button
                    type="button"
                    onClick={() => setFormTimeOfDay(undefined)}
                    className={`py-1 rounded-md text-xs font-medium transition ${
                      formTimeOfDay === undefined
                        ? 'bg-white/95 dark:bg-white/[0.18] text-zinc-900 dark:text-amber-300 shadow-xs ring-1 ring-slate-900/[0.10] dark:ring-0'
                        : 'text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white'
                    }`}
                  >
                    指定なし
                  </button>
                  {TIME_OF_DAY_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setFormTimeOfDay(opt.value)}
                      className={`py-1 rounded-md text-xs font-medium transition ${
                        formTimeOfDay === opt.value
                          ? 'bg-white/95 dark:bg-white/[0.18] text-zinc-900 dark:text-white shadow-xs ring-1 ring-slate-900/[0.10] dark:ring-0'
                          : 'text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                {formTimeOfDay === undefined && (
                  <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                    {importedSpots.length > 0
                      ? 'タビトモのスポット時刻から太陽位置・時間帯を自動判定します'
                      : 'スポット時刻や場所タグに合わせて自動で時間帯を判定します'}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs text-zinc-500 mb-1.5">
                  被写体
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {SUBJECT_OPTIONS.map((sub) => (
                    <button
                      key={sub}
                      type="button"
                      onClick={() => {
                        setFormSubject(sub);
                        if (sub === '自分') setFormPersonCount(1);
                        else if (sub === '恋人・パートナー') setFormPersonCount(2);
                      }}
                      className={`px-3 py-1 rounded-lg text-xs border transition ${
                        formSubject === sub
                          ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 border-zinc-900 dark:border-zinc-100 font-medium'
                          : 'bg-white/65 dark:bg-white/[0.09] border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs'
                      }`}
                    >
                      {sub}
                    </button>
                  ))}
                </div>
              </div>

              {formSubject !== '風景のみ' && formSubject !== 'モノ・商品' && (
                <div>
                  <label className="block text-xs text-zinc-500 mb-1.5">
                    画面に映る人数
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        { count: 1 as PersonCountMode, label: '1人（相手を撮る）' },
                        { count: 2 as PersonCountMode, label: '2人（ペアで映る）' },
                      ]
                    ).map((item) => (
                      <button
                        key={item.count}
                        type="button"
                        onClick={() => setFormPersonCount(item.count)}
                        className={`px-3 py-1 rounded-lg text-xs border transition ${
                          formPersonCount === item.count
                            ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 border-zinc-900 dark:border-zinc-100 font-medium'
                            : 'bg-white/65 dark:bg-white/[0.09] border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs'
                        }`}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* 持っていくレンズ・画角（任意・複数追加可） */}
              <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs text-zinc-500">
                    持っていくレンズ（任意・フルサイズ換算）
                  </label>
                  <span className="text-[11px] text-zinc-400">
                    ※APS-Cは約1.5倍換算
                  </span>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setFormCameraLenses([])}
                    className={`px-2.5 py-1 rounded-lg text-[11px] border transition ${
                      formCameraLenses.length === 0
                        ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 border-zinc-900 dark:border-zinc-100 font-medium'
                        : 'bg-white/65 dark:bg-white/[0.09] border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs'
                    }`}
                  >
                    指定なし
                  </button>
                  {LENS_PRESETS.map((preset) => {
                    const isMatch =
                      formCameraLenses.length === preset.lenses.length &&
                      preset.lenses.every(
                        (pl, idx) =>
                          formCameraLenses[idx]?.minMm === pl.minMm &&
                          formCameraLenses[idx]?.maxMm === pl.maxMm
                      );
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() =>
                          setFormCameraLenses(
                            preset.lenses.map((l, idx) => ({
                              id: `preset-${Date.now()}-${idx}`,
                              ...l,
                            }))
                          )
                        }
                        className={`px-2.5 py-1 rounded-lg text-[11px] border transition ${
                          isMatch
                            ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 border-zinc-900 dark:border-zinc-100 font-medium'
                            : 'bg-white/65 dark:bg-white/[0.09] border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>

                {formCameraLenses.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {formCameraLenses.map((lens) => (
                      <span
                        key={lens.id}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30 font-medium"
                      >
                        {lens.minMm === lens.maxMm
                          ? `${lens.minMm}mm 単焦点`
                          : `${lens.minMm}-${lens.maxMm}mm`}
                        <button
                          type="button"
                          onClick={() =>
                            setFormCameraLenses((prev) =>
                              prev.filter((item) => item.id !== lens.id)
                            )
                          }
                          className="text-amber-700/70 dark:text-amber-300/70 hover:text-amber-900 dark:hover:text-white"
                          title="このレンズを削除"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    type="number"
                    min={10}
                    max={200}
                    value={lensMinInput}
                    onChange={(e) => setLensMinInput(e.target.value)}
                    placeholder="24"
                    className="w-16 bg-white/60 dark:bg-white/[0.07] border border-slate-900/[0.12] dark:border-white/[0.14] rounded-lg px-2 py-1 text-xs"
                  />
                  <span className="text-xs text-zinc-400">mm 〜</span>
                  <input
                    type="number"
                    min={10}
                    max={200}
                    value={lensMaxInput}
                    onChange={(e) => setLensMaxInput(e.target.value)}
                    placeholder="単焦点は空欄"
                    className="w-28 bg-white/60 dark:bg-white/[0.07] border border-slate-900/[0.12] dark:border-white/[0.14] rounded-lg px-2 py-1 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const rawMin = Number.parseInt(lensMinInput, 10);
                      if (!Number.isFinite(rawMin)) return;
                      const minMm = Math.max(10, Math.min(200, rawMin));
                      const rawMax = lensMaxInput.trim()
                        ? Number.parseInt(lensMaxInput, 10)
                        : minMm;
                      const maxMm = Number.isFinite(rawMax)
                        ? Math.max(minMm, Math.min(200, rawMax))
                        : minMm;
                      setFormCameraLenses((prev) => [
                        ...prev,
                        {
                          id: `lens-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                          minMm,
                          maxMm,
                        },
                      ]);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs transition"
                  >
                    <Plus className="w-3 h-3" />
                    レンズ追加
                  </button>
                </div>

                {formCameraLenses.length > 0 && (
                  <p className="text-[11px] text-zinc-500">
                    {hasZoomCapability(formCameraLenses)
                      ? 'ズームレンズあり：対応焦点距離に合わせ、ズームワークも自動候補に含めます。'
                      : '単焦点のみ：範囲外の画角を所持レンズに合わせ、ズーム系ワークを自動で除外します。'}
                  </p>
                )}
              </div>
            </div>

            {/* Card 3: 情緒・ワーク量 */}
            <div className="bg-white/55 dark:bg-white/[0.06] backdrop-blur-xl border border-slate-900/[0.11] dark:border-white/[0.12] ring-1 ring-inset ring-white/70 dark:ring-0 rounded-2xl p-5 space-y-4 shadow-sm">
              <h2 className="text-sm font-bold text-zinc-900 dark:text-white">
                3. 情緒・動きのバランス
              </h2>

              <div className="flex flex-wrap gap-1.5">
                {EMOTION_KEYWORDS.map((emo) => {
                  const selected = formEmotions.includes(emo);
                  return (
                    <button
                      key={emo}
                      type="button"
                      onClick={() => {
                        if (selected && formEmotions.length > 1) {
                          setFormEmotions((prev) =>
                            prev.filter((item) => item !== emo)
                          );
                        } else if (!selected && formEmotions.length < 3) {
                          setFormEmotions((prev) => [...prev, emo]);
                        }
                      }}
                      className={`px-2.5 py-1 rounded-lg text-xs border transition ${
                        selected
                          ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/50 font-semibold'
                          : 'bg-white/65 dark:bg-white/[0.09] border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs'
                      }`}
                    >
                      {emo}
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                <div>
                  <label className="block text-xs text-zinc-500 mb-1">
                    曲トーン
                  </label>
                  <div className="grid grid-cols-3 gap-1 bg-slate-900/[0.06] dark:bg-white/[0.08] border border-slate-900/[0.12] dark:border-white/[0.14] p-1 rounded-lg">
                    {(
                      [
                        { id: 'bright', label: '明' },
                        { id: 'neutral', label: '中' },
                        { id: 'dark', label: '暗' },
                      ] as { id: ToneType; label: string }[]
                    ).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setFormTone(t.id)}
                        className={`py-1 rounded text-xs font-medium transition ${
                          formTone === t.id
                            ? 'bg-white/95 dark:bg-white/[0.18] text-zinc-900 dark:text-white shadow-xs ring-1 ring-slate-900/[0.10] dark:ring-0'
                            : 'text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs text-zinc-500 mb-1">
                    感情カーブ
                  </label>
                  <select
                    value={formCurve}
                    onChange={(e) =>
                      setFormCurve(e.target.value as EmotionCurveType)
                    }
                    className="w-full bg-white/60 dark:bg-white/[0.07] border border-slate-900/[0.12] dark:border-white/[0.14] rounded-lg px-2.5 py-1.5 text-xs text-zinc-800 dark:text-zinc-100 dark:[&>option]:bg-zinc-900 dark:[&>option]:text-zinc-100"
                  >
                    <option value="deepen">後半ほど深く寄る</option>
                    <option value="wave">サビ前に静の谷</option>
                    <option value="flat">一定トーン</option>
                    <option value="light-ending">最後に光が差す</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs text-zinc-500 mb-1">
                    カメラワーク量
                  </label>
                  <div className="grid grid-cols-3 gap-1 bg-slate-900/[0.06] dark:bg-white/[0.08] border border-slate-900/[0.12] dark:border-white/[0.14] p-1 rounded-lg">
                    {(
                      [
                        { id: 'low', label: '控えめ' },
                        { id: 'medium', label: '標準' },
                        { id: 'high', label: '多め' },
                      ] as { id: MotionIntensity; label: string }[]
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setFormMotionIntensity(m.id)}
                        className={`py-1 rounded text-xs font-medium transition ${
                          formMotionIntensity === m.id
                            ? 'bg-white/95 dark:bg-white/[0.18] text-zinc-900 dark:text-white shadow-xs ring-1 ring-slate-900/[0.10] dark:ring-0'
                            : 'text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                className="w-full sm:w-auto px-8 py-3 rounded-xl font-bold text-sm bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90 transition"
              >
                3つの構成案を生成する →
              </button>
            </div>
          </form>
        )}

        {/* ================= 画面3: 3パターン比較（無彩色ミニマルカード） ================= */}
        {screen === 'select-pattern' && activeProject && (
          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <h1 className="text-lg font-bold text-zinc-900 dark:text-white">
                  3つの構成を比較
                </h1>
                <p className="text-xs text-zinc-500">
                  同じ楽曲区間から性格の異なる3案を組みました（後からいつでも切替できます）
                </p>
              </div>
              <button
                type="button"
                onClick={() => setScreen('create')}
                className="text-xs px-3 py-1.5 rounded-lg bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs transition"
              >
                条件へ戻る
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {(
                [
                  {
                    key: 'A' as PatternKey,
                    title: 'A 王道シネマ',
                    desc: 'サビ前の溜めからサビ頭85mm振り返りへ繋ぐ王道構成',
                  },
                  {
                    key: 'B' as PatternKey,
                    title: 'B 余韻・長回し',
                    desc: 'カット数を抑え、1カットを長く見せる落ち着いた構成',
                  },
                  {
                    key: 'C' as PatternKey,
                    title: 'C リズム・ディテール',
                    desc: '手元や足元など寄り・引きを小気味よく刻む構成',
                  },
                ]
              ).map((meta) => {
                const shots = activeProject.patterns[meta.key] || [];
                const isSelected = activeProject.selectedPattern === meta.key;

                return (
                  <div
                    key={meta.key}
                    className={`rounded-2xl border p-5 flex flex-col justify-between gap-4 bg-white/65 dark:bg-white/[0.06] backdrop-blur-xl transition shadow-sm ${
                      isSelected
                        ? 'border-zinc-900 dark:border-zinc-100 ring-1 ring-zinc-900 dark:ring-zinc-100'
                        : 'border-white/80 dark:border-white/[0.12]'
                    }`}
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-zinc-900 dark:text-white">
                          {meta.title}
                        </span>
                        <span className="text-xs font-mono text-zinc-500">
                          {shots.length} cuts
                        </span>
                      </div>
                      <p className="text-xs text-zinc-500 dark:text-zinc-400">
                        {meta.desc}
                      </p>

                      <div className="space-y-1.5 pt-2 border-t border-zinc-100 dark:border-zinc-800 max-h-60 overflow-y-auto">
                        {shots.map((s, idx) => (
                          <div
                            key={s.id}
                            className="flex items-center justify-between gap-2 py-1 text-xs"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="font-mono text-zinc-400 w-5">
                                #{idx + 1}
                              </span>
                              <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-900/[0.07] dark:bg-white/[0.10] text-zinc-700 dark:text-zinc-200 border border-slate-900/[0.09] dark:border-white/[0.12] shrink-0">
                                {s.shotSize}
                              </span>
                              <span className="truncate text-zinc-800 dark:text-zinc-200">
                                {s.shortTitle}
                              </span>
                            </div>
                            <span className="text-[11px] font-mono text-zinc-400 shrink-0">
                              {s.durationSec}s
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleSelectPattern(meta.key, true)}
                      className="w-full py-2.5 rounded-xl font-semibold text-xs bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90 transition"
                    >
                      この構成を開く →
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ================= 画面4: ボード（1画面1目的の4タブ構成） ================= */}
        {screen === 'board' && activeProject && (
          <div className="space-y-3.5">
            {/* PC専用：中央固定のフローティングピルナビ（モバイル・iPadは上部1段バーへ統合済み） */}
            <div className="hidden lg:flex sticky lg:top-3 z-30 justify-center pointer-events-none">
              <div className="pointer-events-auto">
                <GlidePillNav
                  items={boardNavItems}
                  activeId={boardTab}
                  onSelect={setBoardTab}
                  theme={theme}
                  ariaLabel="ボードのタブ切替"
                />
              </div>
            </div>

            {/* プロジェクトタイトル＆「⋯」メニュー（CGの上に配置し、スクロールで流れる） */}
            <div className="flex items-center justify-between gap-3 px-1 pt-0.5">
              <div className="flex items-center gap-2.5 min-w-0">
                {isRenamingProject ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const trimmed = renameTitleInput.trim();
                      if (trimmed) {
                        updateActiveProject((proj) => ({
                          ...proj,
                          title: trimmed,
                        }));
                        triggerNotice('プロジェクト名を変更しました');
                      }
                      setIsRenamingProject(false);
                    }}
                    className="flex items-center gap-1.5 min-w-0"
                  >
                    <input
                      type="text"
                      value={renameTitleInput}
                      onChange={(e) => setRenameTitleInput(e.target.value)}
                      autoFocus
                      aria-label="プロジェクト名"
                      className="px-2.5 py-1 rounded-lg text-sm font-semibold bg-white dark:bg-zinc-900 border border-amber-500 text-zinc-900 dark:text-white min-w-[180px] max-w-[280px] focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-zinc-900 dark:bg-amber-500 text-white dark:text-zinc-950"
                    >
                      保存
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsRenamingProject(false)}
                      className="px-2 py-1 rounded-lg text-xs text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
                    >
                      取消
                    </button>
                  </form>
                ) : (
                  <>
                    <h1 className="text-base sm:text-lg font-bold text-zinc-900 dark:text-white truncate">
                      {activeProject.title}
                    </h1>
                    <span className="text-xs font-mono text-zinc-500 shrink-0 tabular-nums">
                      {activeProject.aspectRatio} · {activeProject.durationSec}s
                    </span>
                  </>
                )}
              </div>

              {/* ⋯ その他メニュー（AI相談・コピー・WebMCP等を普段は隠す） */}
              <div className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => setShowMoreMenu((v) => !v)}
                  className="p-2 rounded-xl bg-white/60 dark:bg-white/[0.09] backdrop-blur-md border border-slate-900/[0.14] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/90 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.24] transition shadow-xs"
                  title="メニュー"
                >
                  <MoreHorizontal className="w-4 h-4" />
                </button>

                {showMoreMenu && (
                  <div
                    onMouseLeave={() => setShowMoreMenu(false)}
                    className="absolute right-0 mt-1.5 w-52 z-40 bg-white/90 dark:bg-zinc-900/90 backdrop-blur-2xl border border-slate-900/[0.14] dark:border-white/15 rounded-xl shadow-xl py-1.5 text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setShowMoreMenu(false);
                        setRenameTitleInput(activeProject.title);
                        setIsRenamingProject(true);
                      }}
                      className="w-full px-3.5 py-2 text-left flex items-center gap-2 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    >
                      <Pencil className="w-3.5 h-3.5 text-zinc-500" />
                      プロジェクト名を変更
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowMoreMenu(false);
                        handleExportText();
                      }}
                      className="w-full px-3.5 py-2 text-left flex items-center gap-2 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    >
                      <Copy className="w-3.5 h-3.5 text-zinc-500" />
                      撮影リストをコピー
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowMoreMenu(false);
                        setShowAiModal(true);
                      }}
                      className="w-full px-3.5 py-2 text-left flex items-center gap-2 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    >
                      <Wand2 className="w-3.5 h-3.5 text-zinc-500" />
                      外部AIと相談（プロンプト）
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowMoreMenu(false);
                        setShowMvLibraryModal(true);
                      }}
                      className="w-full px-3.5 py-2 text-left flex items-center justify-between gap-2 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Bookmark className="w-3.5 h-3.5 text-zinc-500" />
                        マイ構図・MV学習
                      </span>
                      {customTemplates.length > 0 && (
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-900/[0.07] dark:bg-white/[0.10] text-zinc-700 dark:text-zinc-200 border border-slate-900/[0.09] dark:border-white/[0.12]">
                          {customTemplates.length}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowMoreMenu(false);
                        setShowWebMcpModal(true);
                      }}
                      className="w-full px-3.5 py-2 text-left flex items-center gap-2 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    >
                      <Bot className="w-3.5 h-3.5 text-zinc-500" />
                      WebMCP 連携ガイド
                    </button>
                    <div className="my-1 border-t border-zinc-100 dark:border-zinc-800" />
                    <button
                      type="button"
                      onClick={() => {
                        setShowMoreMenu(false);
                        setScreen('select-pattern');
                      }}
                      className="w-full px-3.5 py-2 text-left flex items-center gap-2 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-400"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      3案比較画面へ戻る
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* ボード共通：全タブ共有の曲再生要素（2.構成と3.練習の両方で再生同期可能） */}
            {activeAudioUrl && (
              <audio
                ref={audioRef}
                src={activeAudioUrl}
                preload="auto"
                onEnded={() => setIsTimelinePlaying(false)}
                className="hidden"
              />
            )}

            {/* ---------------- TAB 1: 曲・区間 ---------------- */}
            {boardTab === 'audio' && (
              <div className="space-y-4">
                <div className="bg-white/55 dark:bg-white/[0.06] backdrop-blur-xl border border-slate-900/[0.11] dark:border-white/[0.12] ring-1 ring-inset ring-white/70 dark:ring-0 rounded-2xl p-5 space-y-4 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-bold text-zinc-900 dark:text-white">
                        音源の使う範囲（In〜Out）を決めてカットを再生成
                      </h2>
                      <p className="text-xs text-zinc-500 mt-0.5">
                        黄色い範囲をドラッグして耳で確認したあと、「この区間でカットを再生成」を押すと割り振りをやり直せます。
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={!activeAudioUrl || isExportingAudioWav}
                        onClick={() => void handleExportTrimmedAudioWav(true)}
                        title={
                          activeAudioUrl
                            ? '黄色く選択した使用区間そのままのWAV音源をダウンロードします'
                            : '音源ファイルを読み込むと使用区間WAVを保存できます'
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs disabled:opacity-45 disabled:cursor-not-allowed transition"
                      >
                        <Download className="w-3.5 h-3.5 text-amber-500" />
                        <span>
                          {isExportingAudioWav
                            ? '書き出し中...'
                            : '切り取り音源を保存 (.wav)'}
                        </span>
                      </button>

                      <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs transition">
                        <Music className="w-3.5 h-3.5 text-amber-500" />
                        <span>音源だけ紐付け（カット維持）</span>
                        <input
                          type="file"
                          accept="audio/*,video/mp4,video/quicktime,.mp3,.wav,.m4a,.mp4,.mov"
                          onChange={handleAttachAudioOnly}
                          className="hidden"
                        />
                      </label>

                      <label className="cursor-pointer inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90 transition">
                        <Upload className="w-3.5 h-3.5" />
                        <span>
                          {audioLoading
                            ? '解析中...'
                            : activeProject.audioFileName
                            ? `音源を変更 (${activeProject.audioFileName})`
                            : '音源 / 動画を入れる'}
                        </span>
                        <input
                          type="file"
                          accept="audio/*,video/mp4,video/quicktime,.mp3,.wav,.m4a,.mp4,.mov"
                          onChange={handleBoardAudioUpload}
                          className="hidden"
                        />
                      </label>
                    </div>
                  </div>

                  <AudioRangeTrimmer
                    fullPeaks={
                      activeProject.fullWaveformPeaks ||
                      generateSyntheticWaveform(
                        activeProject.audioFullDurationSec || 180,
                        (activeProject.audioFullDurationSec || 180) * 0.45,
                        activeProject.emotionCurve,
                        160
                      )
                    }
                    fullDurationSec={activeProject.audioFullDurationSec || 180}
                    trimStartSec={pendingTrimStartSec}
                    clipDurationSec={pendingClipDurationSec}
                    climaxSec={pendingClimaxSec}
                    audioUrl={activeAudioUrl}
                    hasPendingRangeChange={hasPendingRangeChange}
                    onChangeRange={(newStart, newDur) => {
                      setPendingTrimStartSec(newStart);
                      setPendingClipDurationSec(newDur);
                      setHasPendingRangeChange(true);
                      if (!hasManualPendingClimaxRef.current) {
                        const fullDur = activeProject.audioFullDurationSec || 180;
                        const fullPeaks =
                          activeProject.fullWaveformPeaks ||
                          generateSyntheticWaveform(
                            fullDur,
                            fullDur * 0.45,
                            activeProject.emotionCurve,
                            160
                          );
                        const sliced = sliceWaveformForTrimRange(
                          fullPeaks,
                          fullDur,
                          newStart,
                          newDur
                        );
                        setPendingClimaxSec(sliced.suggestedClimaxSec);
                      } else {
                        setPendingClimaxSec((prev) =>
                          Math.max(2.0, Math.min(Math.max(4, newDur - 2.5), prev))
                        );
                      }
                    }}
                    onChangeClimaxSec={(newClimax) => {
                      hasManualPendingClimaxRef.current = true;
                      setPendingClimaxSec(newClimax);
                      setHasPendingRangeChange(true);
                    }}
                    onRegenerateCuts={handleExplicitRegenerateFromTrim}
                  />
                </div>

                {/* 全体の構成方針（パターン・ワーク量） */}
                <div className="bg-white/55 dark:bg-white/[0.06] backdrop-blur-xl border border-slate-900/[0.11] dark:border-white/[0.12] ring-1 ring-inset ring-white/70 dark:ring-0 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-zinc-500">
                      構成パターン
                    </span>
                    <div className="flex items-center gap-1.5">
                      {(
                        [
                          { k: 'A', label: 'A 王道シネマ' },
                          { k: 'B', label: 'B 余韻・長回し' },
                          { k: 'C', label: 'C リズム' },
                        ] as { k: PatternKey; label: string }[]
                      ).map((p) => (
                        <button
                          key={p.k}
                          type="button"
                          onClick={() => handleSelectPattern(p.k, false)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition ${
                            activeProject.selectedPattern === p.k
                              ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 border-zinc-900 dark:border-zinc-100'
                              : 'bg-white/65 dark:bg-white/[0.09] border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-zinc-500">
                      カメラワークの量
                    </span>
                    <div className="flex items-center gap-1.5">
                      {(
                        [
                          { id: 'low', label: '控えめ' },
                          { id: 'medium', label: '標準(55%)' },
                          { id: 'high', label: '多め(80%)' },
                        ] as { id: MotionIntensity; label: string }[]
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => handleChangeMotionIntensity(m.id)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition ${
                            (activeProject.motionIntensity || 'medium') === m.id
                              ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 border-zinc-900 dark:border-zinc-100'
                              : 'bg-white/65 dark:bg-white/[0.09] border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* 場所タグ・時間帯・タビトモスポットの事後編集 */}
                <div className="bg-white/55 dark:bg-white/[0.06] backdrop-blur-xl border border-slate-900/[0.11] dark:border-white/[0.12] ring-1 ring-inset ring-white/70 dark:ring-0 rounded-2xl p-5 space-y-4 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <MapPin className="w-4 h-4 text-amber-500 shrink-0" />
                      <h3 className="text-sm font-bold text-zinc-900 dark:text-white">
                        場所・スポット設定
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={handleRegenerateForLocationSettings}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-zinc-900 dark:bg-amber-500 text-white dark:text-zinc-950 hover:opacity-90 transition"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      この設定でカットを再生成
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-zinc-500 block">
                      場所タグ（背景や前景の基準）
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {LOCATION_TAGS.map((tag) => {
                        const active = activeProject.locationTags.includes(tag);
                        return (
                          <button
                            key={tag}
                            type="button"
                            onClick={() => handleToggleProjectLocationTag(tag)}
                            className={`px-2.5 py-1 rounded-full text-xs font-medium border transition ${
                              active
                                ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 border-zinc-900 dark:border-zinc-100'
                                : 'bg-white/65 dark:bg-white/[0.09] border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs'
                            }`}
                          >
                            {tag}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-zinc-500 block">
                      時間帯（太陽位置・ライティング）
                    </span>
                    <div className="grid grid-cols-5 gap-1 bg-slate-900/[0.06] dark:bg-white/[0.08] border border-slate-900/[0.12] dark:border-white/[0.14] p-1 rounded-lg max-w-sm">
                      <button
                        type="button"
                        onClick={() =>
                          updateActiveProject((proj) => ({
                            ...proj,
                            timeOfDay: undefined,
                          }))
                        }
                        className={`py-1 rounded-md text-xs font-medium transition ${
                          activeProject.timeOfDay === undefined
                            ? 'bg-white/95 dark:bg-white/[0.18] text-zinc-900 dark:text-amber-300 shadow-xs ring-1 ring-slate-900/[0.10] dark:ring-0'
                            : 'text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white'
                        }`}
                      >
                        指定なし
                      </button>
                      {TIME_OF_DAY_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() =>
                            updateActiveProject((proj) => ({
                              ...proj,
                              timeOfDay: opt.value,
                            }))
                          }
                          className={`py-1 rounded-md text-xs font-medium transition ${
                            activeProject.timeOfDay === opt.value
                              ? 'bg-white/95 dark:bg-white/[0.18] text-zinc-900 dark:text-white shadow-xs ring-1 ring-slate-900/[0.10] dark:ring-0'
                              : 'text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {activeProject.spots && activeProject.spots.length > 0 && (
                    <div className="space-y-2 pt-2 border-t border-slate-900/[0.09] dark:border-white/[0.10]">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-zinc-500">
                          タビトモ連携スポット（メイン / つなぎ / 除外）
                        </span>
                        <span className="text-[11px] text-zinc-400">
                          繰り返し立ち寄る駅は「除外」か1件のみ「つなぎ」推奨
                        </span>
                      </div>
                      <div className="space-y-1.5">
                        {activeProject.spots.map((sp) => (
                          <div
                            key={sp.id}
                            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white/60 dark:bg-white/[0.07] border border-slate-900/[0.12] dark:border-white/[0.14] text-xs"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="font-mono text-[11px] text-zinc-500 shrink-0">
                                {sp.arrivalTime || '--:--'}
                              </span>
                              <span
                                className={`font-medium truncate ${
                                  sp.weight === 'skip'
                                    ? 'line-through text-zinc-400'
                                    : 'text-zinc-900 dark:text-zinc-100'
                                }`}
                              >
                                {sp.name}
                              </span>
                            </div>
                            <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-900/[0.06] dark:bg-white/[0.08] border border-slate-900/[0.12] dark:border-white/[0.14] text-[11px] shrink-0">
                              {(
                                [
                                  { value: 'main', label: 'メイン' },
                                  { value: 'bridge', label: 'つなぎ' },
                                  { value: 'skip', label: '除外' },
                                ] as { value: SpotWeight; label: string }[]
                              ).map((w) => (
                                <button
                                  key={w.value}
                                  type="button"
                                  onClick={() =>
                                    handleChangeProjectSpotWeight(sp.id, w.value)
                                  }
                                  className={`px-2.5 py-0.5 rounded-md font-medium transition ${
                                    sp.weight === w.value
                                      ? w.value === 'main'
                                        ? 'bg-white/95 dark:bg-amber-500 text-zinc-900 dark:text-zinc-950 shadow-xs ring-1 ring-slate-900/[0.10] dark:ring-0 font-semibold'
                                        : w.value === 'bridge'
                                          ? 'bg-white/95 dark:bg-white/[0.18] text-zinc-900 dark:text-white shadow-xs ring-1 ring-slate-900/[0.10] dark:ring-0'
                                          : 'bg-white/95 dark:bg-white/[0.18] text-rose-600 dark:text-rose-300 shadow-xs ring-1 ring-slate-900/[0.10] dark:ring-0'
                                      : 'text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white'
                                  }`}
                                >
                                  {w.label}
                                </button>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* ---------------- TAB 2: 構成・3D（メインワークスペース） ---------------- */}
            {boardTab === 'compose' && (
              <div className="space-y-4">
                {/* ① 3Dスタジオ */}
                {show3DStudio && selectedShot && (
                  <CameraWorkStudio3D
                    shot={selectedShot}
                    shotIndex={
                      Math.max(
                        0,
                        activeProject.shots.findIndex(
                          (s) => s.id === selectedShot.id
                        )
                      ) + 1
                    }
                    aspectRatio={activeProject.aspectRatio}
                    subject={activeProject.subject}
                    projectPersonCount={activeProject.personCount}
                    locationTags={activeProject.locationTags}
                    projectTitle={activeProject.title}
                    tripDate={activeProject.tripDate}
                    spots={activeProject.spots}
                    timeOfDay={activeProject.timeOfDay}
                    onChangeTimeOfDay={(t) =>
                      updateActiveProject((proj) => ({
                        ...proj,
                        timeOfDay: t,
                      }))
                    }
                    theme={theme}
                    externalProgress={
                      isTimelinePlaying || isScrubbingPlayhead
                        ? (playheadActiveInfo?.localProgress ?? null)
                        : null
                    }
                    isExternalPlaying={isTimelinePlaying}
                    onUpdateCameraAdjust={handleUpdateShotCameraAdjust}
                    onUpdateActorPose={handleUpdateShotActorPose}
                    onUpdateSceneProps={handleUpdateShotSceneProps}
                    onUpdateFacingAzimuth={handleUpdateShotFacingAzimuth}
                    onUpdateStageStyle={handleUpdateShotStageStyle}
                    onApplyAiScene={handleApplyAiPhotoScene}
                    hasAudio={Boolean(activeAudioUrl)}
                    isExportingAudioWav={isExportingAudioWav}
                    onExportTrimmedAudioWav={() =>
                      void handleExportTrimmedAudioWav(false)
                    }
                    onSaveAsCustomTemplate={handleSaveShotAsCustomTemplate}
                    onClose={() => setShow3DStudio(false)}
                  />
                )}

                {/* テスト用：現在地・カメラ向きミニマップ（CGとタイムラインの間） */}
                {selectedShot && (
                  <LocationPreviewMiniMap
                    shot={selectedShot}
                    projectTitle={activeProject.title}
                    locationTags={activeProject.locationTags}
                    tripDate={activeProject.tripDate}
                    timeOfDay={activeProject.timeOfDay}
                    spots={activeProject.spots}
                    onUpdateLocation={handleUpdateShotStageStyle}
                  />
                )}

                {/* ② クリーン・タイムライン */}
                {(() => {
                  const totalPlannedSec = Number(
                    activeProject.shots
                      .reduce((acc, s) => acc + s.durationSec, 0)
                      .toFixed(1)
                  );
                  const isDurationMatch =
                    Math.abs(totalPlannedSec - activeProject.durationSec) < 0.1;
                  const peaks =
                    activeProject.waveformPeaks ||
                    generateSyntheticWaveform(
                      activeProject.durationSec,
                      activeProject.climaxDropSec,
                      activeProject.emotionCurve
                    );
                  const playheadPct = Math.min(
                    99.8,
                    Math.max(
                      0,
                      (playheadSec / Math.max(1, activeProject.durationSec)) *
                        100
                    )
                  );
                  const railChapters = shotTimings.map(({ shot, index, startSec }) => ({
                    id: shot.id,
                    index,
                    title: `${shot.shotSize} · ${shot.shortTitle}`,
                    subLabel: getCameraWorkById(shot.cameraWorkId).shortName,
                    startSec,
                    durationSec: shot.durationSec,
                    barColorClass: SECTION_META[shot.section].barColor,
                  }));

                  // ズーム倍率に応じた動的タイムルーラー目盛り
                  const visibleSec = activeProject.durationSec / Math.max(1, timelineZoom);
                  const tickCandidates = [0.5, 1, 2, 5, 10, 15, 30];
                  const rulerStep =
                    tickCandidates.find((s) => s >= visibleSec / 8) ?? 10;
                  const rulerMarks: number[] = [];
                  for (let t = 0; t <= activeProject.durationSec + 0.001; t += rulerStep) {
                    rulerMarks.push(Number(t.toFixed(1)));
                  }

                  // 高精細SVG波形（最大240本の細いバー）
                  const timelineSvgBars = 240;
                  const timelineBars = Array.from(
                    { length: timelineSvgBars },
                    (_, i) => {
                      const ratio = i / Math.max(1, timelineSvgBars - 1);
                      const idx = ratio * Math.max(0, peaks.length - 1);
                      const i0 = Math.floor(idx);
                      const i1 = Math.min(peaks.length - 1, Math.ceil(idx));
                      const frac = idx - i0;
                      const raw =
                        (peaks[i0] ?? 0.2) * (1 - frac) +
                        (peaks[i1] ?? 0.2) * frac;
                      return Math.max(0.08, Math.min(1, raw));
                    }
                  );

                  return (
                    <div className="bg-white/55 dark:bg-white/[0.06] backdrop-blur-xl border border-slate-900/[0.11] dark:border-white/[0.12] ring-1 ring-inset ring-white/70 dark:ring-0 rounded-2xl p-4 space-y-3 shadow-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={handleToggleTimelinePlay}
                            className={`inline-flex items-center justify-center min-w-[96px] gap-1.5 px-3.5 py-1.5 rounded-lg font-semibold transition ${
                              isTimelinePlaying
                                ? 'bg-red-500 text-white'
                                : 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90'
                            }`}
                          >
                            {isTimelinePlaying ? (
                              <>
                                <Pause className="w-3.5 h-3.5" /> 停止
                              </>
                            ) : (
                              <>
                                <Play className="w-3.5 h-3.5" /> 通し再生
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => seekToSecond(0)}
                            className="p-1.5 rounded-lg bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs transition"
                            title="先頭へ戻す"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={() => seekToSecond(playheadSec - 3)}
                            className="px-2 py-1.5 rounded-lg bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs font-mono text-[11px] transition"
                          >
                            -3s
                          </button>

                          <span className="font-mono tabular-nums text-xs px-2.5 py-1 rounded-lg bg-slate-900/[0.06] dark:bg-white/[0.08] border border-slate-900/[0.12] dark:border-white/[0.12] text-zinc-900 dark:text-zinc-100 min-w-[98px] text-center">
                            {playheadSec.toFixed(1)}s / {activeProject.durationSec}s
                          </span>

                          <button
                            type="button"
                            onClick={handleSplitShotAtPlayhead}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs font-medium transition"
                            title="現在の赤いヘッド位置でカットを分割"
                          >
                            <Scissors className="w-3.5 h-3.5" />
                            分割
                          </button>

                          {!activeAudioUrl && (
                            <label
                              className="cursor-pointer inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs font-medium transition"
                              title="カット割りを変えずに、この端末の曲ファイルを再生用に紐付けます"
                            >
                              <Music className="w-3.5 h-3.5 text-amber-500" />
                              <span>音源を紐付け</span>
                              <input
                                type="file"
                                accept="audio/*,video/mp4,video/quicktime,.mp3,.wav,.m4a,.mp4,.mov"
                                onChange={handleAttachAudioOnly}
                                className="hidden"
                              />
                            </label>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {!isDurationMatch && (
                            <button
                              type="button"
                              onClick={handleNormalizeTotalDuration}
                              className="text-[11px] px-2.5 py-1 rounded-lg bg-amber-500 text-zinc-950 font-semibold"
                            >
                              尺を曲に合わせる ({totalPlannedSec}s →{' '}
                              {activeProject.durationSec}s)
                            </button>
                          )}

                          {/* タイムライン拡大・縮小（ピンチ／Ctrl+スクロール対応） */}
                          <div
                            className="inline-flex items-center p-0.5 rounded-lg bg-slate-900/[0.06] dark:bg-white/[0.08] border border-slate-900/[0.12] dark:border-white/[0.12]"
                            title="ピンチイン/アウトまたはCtrl+スクロールでタイムライン拡大"
                          >
                            <button
                              type="button"
                              onClick={() => applyTimelineZoom(timelineZoom / 1.4)}
                              disabled={timelineZoom <= 1.02}
                              aria-label="タイムラインを縮小"
                              className="p-1 rounded-md text-zinc-700 dark:text-zinc-200 hover:bg-white/80 dark:hover:bg-white/15 disabled:opacity-35 transition"
                            >
                              <ZoomOut className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => applyTimelineZoom(1)}
                              title="クリックで全体表示（1.0x）に戻す"
                              className="px-1.5 py-0.5 font-mono tabular-nums text-[10px] font-semibold text-zinc-800 dark:text-zinc-100 hover:bg-white/80 dark:hover:bg-white/15 rounded-md transition min-w-[38px]"
                            >
                              {timelineZoom.toFixed(1)}x
                            </button>
                            <button
                              type="button"
                              onClick={() => applyTimelineZoom(timelineZoom * 1.4)}
                              disabled={timelineZoom >= 5.95}
                              aria-label="タイムラインを拡大"
                              className="p-1 rounded-md text-zinc-700 dark:text-zinc-200 hover:bg-white/80 dark:hover:bg-white/15 disabled:opacity-35 transition"
                            >
                              <ZoomIn className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          {!show3DStudio && (
                            <button
                              type="button"
                              onClick={() => setShow3DStudio(true)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] transition"
                            >
                              <Camera className="w-3.5 h-3.5" />
                              3Dを表示
                            </button>
                          )}
                        </div>
                      </div>

                      {/* 全体チャプターレイル（タイムライン直上に常時表示・拡大時は表示範囲枠を連動） */}
                      <div className="px-2.5 py-2 rounded-xl bg-white/45 dark:bg-black/25 border border-slate-900/[0.08] dark:border-white/[0.10]">
                        <ChapterRail
                          chapters={railChapters}
                          totalDurationSec={activeProject.durationSec}
                          currentSec={playheadSec}
                          climaxSec={activeProject.climaxDropSec}
                          viewStartRatio={timelineViewRange.start}
                          viewEndRatio={timelineViewRange.end}
                          isZoomed={timelineZoom > 1.02}
                          onSeek={(sec) => {
                            seekToSecond(sec);
                            scrollTimelineToSec(sec);
                          }}
                          onSelectChapter={(id) => setSelectedShotId(id)}
                        />
                      </div>

                      {/* タイムライン本体（横スクロール＋ピンチ拡大対応） */}
                      <div
                        ref={timelineScrollRef}
                        className="overflow-x-auto pb-1 rounded-lg"
                      >
                        <div
                          className="relative pt-4 select-none min-w-full"
                          style={{ width: `${timelineZoom * 100}%` }}
                        >
                          <div
                            onPointerDown={handlePlayheadPointerDown}
                            onPointerMove={handlePlayheadPointerMove}
                            onPointerUp={handlePlayheadPointerUp}
                            style={{ left: `${playheadPct}%` }}
                            className="absolute top-0 bottom-0 z-40 -ml-3 w-6 cursor-ew-resize flex flex-col items-center group"
                            title="ドラッグで再生位置を移動"
                          >
                            <div className="px-1.5 py-0.5 rounded bg-red-500 group-hover:bg-red-400 text-white text-[9px] font-mono font-bold shadow min-w-[28px] text-center">
                              {playheadSec.toFixed(1)}s
                            </div>
                            <div className="w-0 h-0 border-l-[4px] border-l-transparent border-r-[4px] border-r-transparent border-t-[5px] border-t-red-500" />
                            <div className="w-0.5 flex-1 bg-red-500" />
                          </div>

                          <div
                            onPointerDown={handlePlayheadPointerDown}
                            onPointerMove={handlePlayheadPointerMove}
                            onPointerUp={handlePlayheadPointerUp}
                            className="relative h-5 bg-white/60 dark:bg-black/30 rounded-t-lg border-x border-t border-slate-900/[0.12] dark:border-white/[0.12] cursor-ew-resize text-[9px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400 overflow-hidden"
                          >
                            {rulerMarks.map((mark) => {
                              const pct =
                                (mark / Math.max(1, activeProject.durationSec)) *
                                100;
                              const align =
                                pct < 2
                                  ? 'translate-x-1'
                                  : pct > 98
                                    ? '-translate-x-full pr-1'
                                    : '-translate-x-1/2';
                              return (
                                <span
                                  key={mark}
                                  style={{ left: `${pct}%` }}
                                  className={`absolute bottom-0.5 whitespace-nowrap ${align}`}
                                >
                                  {mark.toFixed(rulerStep < 1 ? 1 : 0)}s
                                </span>
                              );
                            })}
                          </div>

                          <div
                            ref={timelineBarRef}
                            className="relative h-14 bg-white/75 dark:bg-[#111216]/90 rounded-b-lg border border-slate-900/[0.12] dark:border-white/[0.12] overflow-hidden"
                          >
                            {/* 高精細 SVG 波形（ズームしてもシャープ） */}
                            <svg
                              viewBox={`0 0 ${timelineSvgBars} 56`}
                              preserveAspectRatio="none"
                              aria-hidden="true"
                              className="pointer-events-none absolute inset-0 w-full h-full text-slate-400/45 dark:text-white/[0.18]"
                            >
                              {timelineBars.map((amp, i) => {
                                const h = Math.max(3, Math.round(amp * 460) / 10);
                                return (
                                  <rect
                                    key={i}
                                    x={i + 0.22}
                                    y={(56 - h) / 2}
                                    width={0.56}
                                    height={h}
                                    rx={0.28}
                                    fill="currentColor"
                                  />
                                );
                              })}
                            </svg>

                            {activeProject.climaxDropSec && (
                              <div
                                className="absolute top-0 bottom-0 z-20 border-l-2 border-amber-500 pointer-events-none"
                                style={{
                                  left: `${Math.min(
                                    96,
                                    Math.max(
                                      4,
                                      (activeProject.climaxDropSec /
                                        activeProject.durationSec) *
                                        100
                                    )
                                  )}%`,
                                }}
                              >
                                <span className="bg-amber-500 text-zinc-950 text-[9px] font-bold px-1 rounded-br">
                                  サビ
                                </span>
                              </div>
                            )}

                            <div className="relative z-10 h-full flex items-stretch">
                              {shotTimings.map(({ shot, index, startSec }) => {
                                const widthPct =
                                  (shot.durationSec /
                                    Math.max(1, totalPlannedSec)) *
                                  100;
                                const isSelected = selectedShot?.id === shot.id;
                                const secMeta = SECTION_META[shot.section];
                                const isLast = index === shotTimings.length - 1;

                                return (
                                  <div
                                    key={shot.id}
                                    style={{ width: `${widthPct}%` }}
                                    onClick={(e) => {
                                      const rect =
                                        e.currentTarget.getBoundingClientRect();
                                      const clickRatio = Math.max(
                                        0,
                                        Math.min(
                                          1,
                                          (e.clientX - rect.left) /
                                            Math.max(1, rect.width)
                                        )
                                      );
                                      seekToSecond(
                                        startSec + clickRatio * shot.durationSec
                                      );
                                      setSelectedShotId(shot.id);
                                    }}
                                    className={`relative h-full border-r border-slate-900/[0.12] dark:border-white/[0.12] flex flex-col justify-between p-1.5 text-left transition overflow-hidden cursor-pointer ${
                                      isSelected
                                        ? 'bg-white/80 dark:bg-white/15 ring-2 ring-inset ring-zinc-900 dark:ring-amber-400'
                                        : 'hover:bg-white/40 dark:hover:bg-white/5'
                                    }`}
                                  >
                                    <div
                                      className={`w-full h-[3px] rounded-full ${secMeta.barColor}`}
                                    />
                                    <div className="truncate text-[10px] font-semibold text-zinc-900 dark:text-zinc-100">
                                      #{index + 1} {shot.shotSize}
                                    </div>
                                    <div className="text-[9px] font-mono tabular-nums text-zinc-600 dark:text-zinc-300 truncate">
                                      {Number(shot.durationSec.toFixed(1))}s
                                    </div>

                                    {!isLast && (
                                      <div
                                        onPointerDown={(e) =>
                                          handleStartBoundaryDrag(e, index)
                                        }
                                        onPointerMove={handleMoveBoundaryDrag}
                                        onPointerUp={handleEndBoundaryDrag}
                                        onClick={(e) => e.stopPropagation()}
                                        className="absolute top-0 right-0 bottom-0 w-3 cursor-ew-resize hover:bg-amber-500/50 z-30"
                                        title="左右ドラッグで0.1秒単位に尺を調整"
                                      />
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {/* ③ 選択中の1カットだけを編集できるクリーンカード */}
                {selectedShot && (
                  <div className="bg-white/55 dark:bg-white/[0.06] backdrop-blur-xl border border-slate-900/[0.11] dark:border-white/[0.12] ring-1 ring-inset ring-white/70 dark:ring-0 rounded-2xl p-5 space-y-4 shadow-sm">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-xs text-zinc-500">
                          <span className="font-mono tabular-nums font-bold text-zinc-900 dark:text-white">
                            #{selectedShotIndex + 1}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${SECTION_META[selectedShot.section].dotColor}`}
                            />
                            {SECTION_META[selectedShot.section].label}
                          </span>
                          <span>·</span>
                          <span className="truncate">
                            {ORIENTATION_LABELS[selectedShot.orientation].split(' ')[0]} /{' '}
                            {ANGLE_LABELS[selectedShot.angle]}
                          </span>
                        </div>
                        <h2
                          className="text-base sm:text-lg font-bold text-zinc-900 dark:text-white truncate"
                          title={selectedShot.shortTitle}
                        >
                          {selectedShot.shortTitle}
                        </h2>
                        <p
                          className="text-xs text-zinc-600 dark:text-zinc-400 line-clamp-2 min-h-[2.25rem]"
                          title={selectedShot.text}
                        >
                          {selectedShot.text}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleSwapShot(selectedShot.id)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90 transition"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          別案に変える
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMoveShot(selectedShotIndex, -1)}
                          disabled={selectedShotIndex === 0}
                          className="p-1.5 rounded-lg bg-white/65 dark:bg-white/[0.08] border border-slate-900/[0.15] dark:border-white/[0.14] text-zinc-700 dark:text-zinc-200 hover:bg-white/95 dark:hover:bg-white/[0.15] hover:border-slate-900/[0.26] shadow-xs hover:text-zinc-900 dark:hover:text-white disabled:opacity-30 transition"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMoveShot(selectedShotIndex, 1)}
                          disabled={
                            selectedShotIndex === activeProject.shots.length - 1
                          }
                          className="p-1.5 rounded-lg bg-white/65 dark:bg-white/[0.08] border border-slate-900/[0.15] dark:border-white/[0.14] text-zinc-700 dark:text-zinc-200 hover:bg-white/95 dark:hover:bg-white/[0.15] hover:border-slate-900/[0.26] shadow-xs hover:text-zinc-900 dark:hover:text-white disabled:opacity-30 transition"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteShot(selectedShot.id)}
                          className="p-1.5 rounded-lg bg-white/65 dark:bg-white/[0.08] border border-slate-900/[0.15] dark:border-white/[0.14] text-zinc-600 dark:text-zinc-300 hover:bg-white/95 dark:hover:bg-white/[0.15] hover:border-slate-900/[0.26] shadow-xs hover:text-red-500 transition"
                          title="削除"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* 画角・ミリ数ピル ＆ カメラワーク ＆ 秒数 */}
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-zinc-100 dark:border-zinc-800">
                      <div className="flex flex-wrap items-center gap-1">
                        {FOCAL_LENGTH_OPTIONS.map((opt) => {
                          const covered = isFocalMmCoveredByLenses(
                            getDefaultFocalMm(opt.value),
                            activeProject.cameraLenses
                          );
                          const active =
                            selectedShot.shotSize === opt.recommendedSize &&
                            selectedShot.focalLength === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              disabled={!covered}
                              title={
                                covered ? undefined : '持っていくレンズの範囲外'
                              }
                              onClick={() =>
                                handleChangeShotOptics(
                                  selectedShot.id,
                                  opt.recommendedSize,
                                  opt.value
                                )
                              }
                              className={`px-2.5 py-1 rounded-lg text-xs font-medium transition ${
                                !covered
                                  ? 'bg-slate-900/[0.04] dark:bg-white/[0.04] border border-slate-900/[0.08] dark:border-white/[0.08] text-zinc-400 dark:text-zinc-600 opacity-45 cursor-not-allowed'
                                  : active
                                    ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900'
                                    : 'bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs'
                              }`}
                            >
                              {opt.recommendedSize} {opt.value}
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex items-center gap-2">
                        <select
                          value={selectedShot.cameraWorkId}
                          onChange={(e) =>
                            handleChangeShotCameraWork(
                              selectedShot.id,
                              e.target.value
                            )
                          }
                          className="bg-white/60 dark:bg-white/[0.07] border border-slate-900/[0.12] dark:border-white/[0.14] rounded-lg px-2.5 py-1 text-xs font-medium text-zinc-800 dark:text-zinc-100 dark:[&>option]:bg-zinc-900 dark:[&>option]:text-zinc-100"
                        >
                          {CAMERA_WORKS.map((w) => (
                            <option key={w.id} value={w.id}>
                              {w.shortName}
                            </option>
                          ))}
                        </select>

                        <div className="flex items-center gap-1 bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.14] dark:border-white/[0.14] rounded-lg px-2 py-1 text-xs">
                          <button
                            type="button"
                            onClick={() =>
                              handleAdjustShotDuration(selectedShot.id, -0.5)
                            }
                            className="px-1 text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
                          >
                            -
                          </button>
                          <span className="font-mono font-semibold w-9 text-center">
                            {selectedShot.durationSec.toFixed(1)}s
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              handleAdjustShotDuration(selectedShot.id, 0.5)
                            }
                            className="px-1 text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
                          >
                            +
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* 詳細メモトグル */}
                    <div>
                      <button
                        type="button"
                        onClick={() => setShowShotDetails((v) => !v)}
                        className="text-[11px] text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
                      >
                        {showShotDetails
                          ? '− 音・光・構図メモを隠す'
                          : '+ 音・光・構図メモを見る'}
                      </button>

                      {showShotDetails && (
                        <div className="mt-2 bg-white/60 dark:bg-white/[0.07] border border-slate-900/[0.12] dark:border-white/[0.14] rounded-xl p-3 grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs text-zinc-600 dark:text-zinc-300">
                          <div>
                            <span className="font-semibold text-zinc-800 dark:text-zinc-200 block">
                              環境音・間
                            </span>
                            {selectedShot.ambientNote}
                          </div>
                          <div>
                            <span className="font-semibold text-zinc-800 dark:text-zinc-200 block">
                              光・露出
                            </span>
                            {selectedShot.lightingNote}
                          </div>
                          <div>
                            <span className="font-semibold text-zinc-800 dark:text-zinc-200 block">
                              構図・つなぎ
                            </span>
                            {selectedShot.compositionRule} —{' '}
                            {selectedShot.transitionNote}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* ④ 全カット簡易インデックス（プルダウン・カラフルバッジ無しの超スリム1行リスト） */}
                <div className="bg-white/55 dark:bg-white/[0.06] backdrop-blur-xl border border-slate-900/[0.11] dark:border-white/[0.12] ring-1 ring-inset ring-white/70 dark:ring-0 rounded-2xl overflow-hidden shadow-sm">
                  <div className="px-4 py-2.5 border-b border-zinc-100 dark:border-zinc-800 flex items-center justify-between text-xs text-zinc-500">
                    <span>全カット一覧（クリックで選択）</span>
                    <button
                      type="button"
                      onClick={() => handleAddShot('build')}
                      className="inline-flex items-center gap-1 text-zinc-700 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white font-medium"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      カット追加
                    </button>
                  </div>

                  <div className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                    {shotTimings.map(({ shot, index, startSec, endSec }) => {
                      const isSelected = selectedShot?.id === shot.id;
                      const cw = getCameraWorkById(shot.cameraWorkId);
                      return (
                        <button
                          key={shot.id}
                          type="button"
                          onClick={() => {
                            seekToSecond(startSec);
                            setSelectedShotId(shot.id);
                          }}
                          className={`w-full px-4 py-2.5 flex items-center justify-between gap-3 text-left text-xs transition ${
                            isSelected
                              ? 'bg-zinc-100/90 dark:bg-zinc-800/80 font-semibold'
                              : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/40'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <span
                              className={`w-1.5 h-1.5 rounded-full shrink-0 ${SECTION_META[shot.section].dotColor}`}
                            />
                            <span className="font-mono text-zinc-400 w-5 shrink-0">
                              #{index + 1}
                            </span>
                            <span className="font-mono text-zinc-500 w-20 shrink-0 hidden sm:inline">
                              {startSec.toFixed(1)}-{endSec.toFixed(1)}s
                            </span>
                            <span className="text-zinc-700 dark:text-zinc-300 w-20 shrink-0">
                              {shot.shotSize} {formatEffectiveShotFocal(shot)}
                            </span>
                            <span className="text-zinc-900 dark:text-zinc-100 truncate">
                              {shot.shortTitle}
                            </span>
                          </div>

                          <div className="flex items-center gap-3 shrink-0 text-zinc-500">
                            <span
                              className={
                                !cw.isStatic
                                  ? 'text-amber-600 dark:text-amber-400 font-medium'
                                  : ''
                              }
                            >
                              {cw.shortName}
                            </span>
                            <span className="font-mono w-9 text-right">
                              {shot.durationSec.toFixed(1)}s
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* ---------------- TAB 3: 練習（CGスタジオ + 実カメラ リハーサル） ---------------- */}
            {boardTab === 'practice' && selectedShot && (
              <PracticeStudio
                shots={activeProject.shots}
                selectedShot={selectedShot}
                onSelectShot={setSelectedShotId}
                aspectRatio={activeProject.aspectRatio}
                subject={activeProject.subject}
                projectPersonCount={activeProject.personCount}
                locationTags={activeProject.locationTags}
                projectTitle={activeProject.title}
                timeOfDay={activeProject.timeOfDay}
                onChangeTimeOfDay={(t) =>
                  updateActiveProject((proj) => ({
                    ...proj,
                    timeOfDay: t,
                  }))
                }
                theme={theme}
                externalProgress={
                  isTimelinePlaying || isScrubbingPlayhead
                    ? (playheadActiveInfo?.localProgress ?? null)
                    : null
                }
                isTimelinePlaying={isTimelinePlaying}
                hasAudio={Boolean(activeAudioUrl)}
                onToggleTimelinePlay={handleToggleTimelinePlay}
              />
            )}

            {/* ---------------- TAB 4: 現場で撮る（チェックリスト＋軽量3コマ絵コンテ） ---------------- */}
            {boardTab === 'shoot' && (
              <div className="space-y-4">
                {(() => {
                  const doneCount = activeProject.shots.filter(
                    (s) => s.done
                  ).length;
                  const total = activeProject.shots.length;
                  const pct = total > 0 ? Math.round((doneCount / total) * 100) : 0;
                  const hasBakedCount = activeProject.shots.filter((s) =>
                    Boolean(bakedStoryboards[s.id])
                  ).length;

                  return (
                    <div className="bg-white/55 dark:bg-white/[0.06] backdrop-blur-xl border border-slate-900/[0.11] dark:border-white/[0.12] ring-1 ring-inset ring-white/70 dark:ring-0 rounded-2xl p-4 space-y-2.5 shadow-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
                        <span className="inline-flex items-center gap-1.5 text-zinc-700 dark:text-zinc-200">
                          <ClipboardCheck className="w-4 h-4 text-amber-500" />
                          撮影進捗 {doneCount} / {total} カット
                        </span>
                        <div className="flex items-center gap-2.5">
                          <button
                            type="button"
                            onClick={handleBakeStoryboards}
                            disabled={isBakingStoryboards}
                            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90 disabled:opacity-50 transition"
                          >
                            <Film className="w-3.5 h-3.5" />
                            {isBakingStoryboards
                              ? '生成中...'
                              : hasBakedCount > 0
                                ? '絵コンテ更新'
                                : '3コマ絵コンテ生成'}
                          </button>
                          <span className="font-mono text-zinc-900 dark:text-white">
                            {pct}%
                          </span>
                        </div>
                      </div>
                      <div className="w-full h-2 bg-slate-900/[0.08] dark:bg-white/[0.10] rounded-full overflow-hidden">
                        <div
                          className="h-full bg-amber-500 transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })()}

                <div className="space-y-2.5">
                  {shotTimings.map(({ shot, index }) => {
                    const cw = getCameraWorkById(shot.cameraWorkId);
                    const frames = bakedStoryboards[shot.id];
                    return (
                      <div
                        key={shot.id}
                        className={`bg-white/55 dark:bg-white/[0.06] backdrop-blur-xl border rounded-2xl p-4 space-y-3 transition shadow-sm ${
                          shot.done
                            ? 'border-slate-900/[0.09] dark:border-white/[0.10] opacity-55'
                            : 'border-slate-900/[0.11] dark:border-white/[0.12]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-start gap-3.5 min-w-0">
                            <button
                              type="button"
                              onClick={() => handleToggleShotDone(shot.id)}
                              className={`mt-0.5 w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 transition ${
                                shot.done
                                  ? 'bg-zinc-900 dark:bg-zinc-100 border-zinc-900 dark:border-zinc-100 text-white dark:text-zinc-900'
                                  : 'bg-white/60 dark:bg-white/[0.07] border-slate-900/[0.22] dark:border-white/[0.22]'
                              }`}
                            >
                              {shot.done && <Check className="w-4 h-4 stroke-[3]" />}
                            </button>

                            <div className="space-y-1 min-w-0">
                              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
                                <span className="font-mono font-bold text-zinc-900 dark:text-white">
                                  #{index + 1}
                                </span>
                                <span>
                                  {shot.shotSize} {formatEffectiveShotFocal(shot)}
                                </span>
                                <span>·</span>
                                <span className="font-medium text-zinc-700 dark:text-zinc-300">
                                  {cw.shortName}
                                </span>
                                <span>·</span>
                                <span className="font-mono">
                                  編集 {shot.durationSec}s (現場{' '}
                                  {(shot.durationSec + 2).toFixed(0)}s〜)
                                </span>
                              </div>

                              <h3
                                className={`text-sm sm:text-base font-bold ${
                                  shot.done
                                    ? 'line-through text-zinc-400'
                                    : 'text-zinc-900 dark:text-white'
                                }`}
                              >
                                {shot.shortTitle}
                              </h3>

                              <p className="text-xs text-zinc-600 dark:text-zinc-400">
                                撮り方: {cw.companionTip}
                              </p>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              setSelectedShotId(shot.id);
                              setShow3DStudio(true);
                              setBoardTab('compose');
                            }}
                            className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs transition"
                          >
                            <Camera className="w-3.5 h-3.5" />
                            3D
                          </button>
                        </div>

                        {frames && (
                          <div className="grid grid-cols-3 gap-2 pt-1 pl-10">
                            {(['開始', '途中', '終了'] as const).map((label, fIdx) => (
                              <div key={label} className="space-y-1">
                                <div className="rounded-lg overflow-hidden border border-zinc-200 dark:border-zinc-700 bg-slate-100 dark:bg-slate-900">
                                  <img
                                    src={frames[fIdx]}
                                    alt={`${shot.shortTitle} (${label})`}
                                    loading="lazy"
                                    className="w-full h-auto block"
                                  />
                                </div>
                                <div className="text-[10px] text-center text-zinc-400 font-medium">
                                  {label}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </main>
      </div>

      {/* WebMCP ステータス ＆ Chrome 有効化ガイドモーダル */}
      {showWebMcpModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white/90 dark:bg-[#14171f]/90 backdrop-blur-2xl border border-white/80 dark:border-white/15 rounded-2xl max-w-xl w-full p-5 sm:p-6 space-y-4 shadow-2xl my-8">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-1">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      webMcpSupported ? 'bg-emerald-500' : 'bg-amber-500'
                    }`}
                  />
                  <span>
                    {webMcpSupported
                      ? 'WebMCP 有効（ブラウザと接続中）'
                      : 'WebMCP 準備完了（Chrome側のフラグ未有効）'}
                  </span>
                </div>
                <h2 className="text-base sm:text-lg font-bold text-zinc-900 dark:text-white">
                  WebMCP（ブラウザAIエージェント連携）
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowWebMcpModal(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-white/60 dark:bg-white/[0.07] border border-slate-900/[0.12] dark:border-white/[0.14] rounded-xl p-4 space-y-2 text-xs text-zinc-600 dark:text-zinc-300">
              <p className="font-semibold text-zinc-900 dark:text-white">
                Chrome で使う手順（3ステップ）
              </p>
              <ol className="list-decimal list-inside space-y-1.5">
                <li>
                  Chrome（v146以降）で{' '}
                  <code className="px-1.5 py-0.5 rounded bg-slate-900/[0.07] dark:bg-white/[0.10] text-zinc-700 dark:text-zinc-200 border border-slate-900/[0.09] dark:border-white/[0.12] font-mono text-[11px]">
                    chrome://flags/#enable-webmcp-testing
                  </code>{' '}
                  を開き、<strong>Enabled</strong> にして再起動する
                </li>
                <li>
                  Chrome Web Store で{' '}
                  <strong>WebMCP - Model Context Tool Inspector</strong>{' '}
                  拡張機能を追加する
                </li>
                <li>
                  オトコンテを開いた状態で拡張機能パネルを開き、手動実行または自分のGemini
                  APIキーで自然言語指示を出す
                </li>
              </ol>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold text-zinc-900 dark:text-white">
                オトコンテが公開している操作ツール（{webMcpTools.length}個）
              </p>
              <div className="max-h-56 overflow-y-auto divide-y divide-zinc-100 dark:divide-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-xl">
                {webMcpTools.map((tool) => (
                  <div key={tool.name} className="p-2.5 text-xs space-y-0.5">
                    <div className="font-mono font-semibold text-zinc-900 dark:text-amber-300">
                      {tool.name}
                    </div>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      {tool.description}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 外部AI壁打ちモーダル（非対応環境向けフォールバック） */}
      {showAiModal && activeProject && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white/90 dark:bg-[#14171f]/90 backdrop-blur-2xl border border-white/80 dark:border-white/15 rounded-2xl max-w-xl w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-zinc-900 dark:text-white">
                外部AI（ChatGPT / Gemini）と相談して調整
              </h2>
              <button
                type="button"
                onClick={() => setShowAiModal(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                1. 要望を入力してプロンプトをコピー
              </label>
              <textarea
                rows={2}
                value={aiUserRequest}
                onChange={(e) => setAiUserRequest(e.target.value)}
                className="w-full bg-white/60 dark:bg-white/[0.07] border border-slate-900/[0.12] dark:border-white/[0.14] rounded-lg p-2.5 text-xs"
              />
              <button
                type="button"
                onClick={async () => {
                  const prompt = buildAiConsultationPrompt(
                    activeProject,
                    aiUserRequest
                  );
                  await navigator.clipboard.writeText(prompt);
                  triggerNotice('プロンプトをコピーしました');
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900"
              >
                <Copy className="w-3.5 h-3.5" />
                プロンプトをコピー
              </button>
            </div>

            <div className="space-y-2 pt-2 border-t border-zinc-100 dark:border-zinc-800">
              <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                2. AIの回答（JSON含む）を貼り付けて反映
              </label>
              <textarea
                rows={4}
                value={aiPasteInput}
                onChange={(e) => setAiPasteInput(e.target.value)}
                placeholder="AIの回答をそのままペースト..."
                className="w-full bg-white/60 dark:bg-white/[0.07] border border-slate-900/[0.12] dark:border-white/[0.14] rounded-lg p-2.5 text-xs font-mono"
              />
              {aiParseError && (
                <p className="text-xs text-red-500">{aiParseError}</p>
              )}
              <button
                type="button"
                onClick={() => {
                  const parsedShots = parseAiResponseToShots(
                    aiPasteInput,
                    activeProject.shots
                  );
                  if (!parsedShots) {
                    setAiParseError('JSON配列が見つかりませんでした。');
                    return;
                  }
                  updateActiveProject((proj) => ({
                    ...proj,
                    shots: parsedShots,
                    patterns: {
                      ...proj.patterns,
                      [proj.selectedPattern]: parsedShots,
                    },
                  }));
                  setShowAiModal(false);
                  setAiPasteInput('');
                  triggerNotice('AIの調整案を反映しました');
                }}
                className="w-full py-2.5 rounded-xl text-xs font-semibold bg-amber-500 text-zinc-950"
              >
                ボードに反映する
              </button>
            </div>
          </div>
        </div>
      )}

      {/* マイ構図・MV抽出学習ライブラリモーダル */}
      {showMvLibraryModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white/90 dark:bg-[#14171f]/90 backdrop-blur-2xl border border-white/80 dark:border-white/15 rounded-2xl max-w-2xl w-full p-5 sm:p-6 space-y-5 shadow-2xl my-8">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-1">
                <h2 className="text-base sm:text-lg font-bold text-zinc-900 dark:text-white flex items-center gap-2">
                  <Bookmark className="w-4 h-4 text-amber-500" />
                  マイ構図・MV学習ライブラリ
                </h2>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  3Dで微調整して保存したマイ構図や、参考MVから抽出したショットを登録すると、次回の構成生成や「別案に変える」で優先提案されます。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowMvLibraryModal(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 保存済み一覧 */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                  登録済みの構図（{customTemplates.length}件）
                </span>
              </div>

              {customTemplates.length === 0 ? (
                <div className="rounded-xl border border-dashed border-zinc-200 dark:border-zinc-700 p-4 text-center text-xs text-zinc-500">
                  まだ保存された構図はありません。3Dスタジオの「カメラ調整 → マイ構図として保存」か、下のMV取り込みから追加できます。
                </div>
              ) : (
                <div className="max-h-48 overflow-y-auto divide-y divide-zinc-100 dark:divide-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-xl">
                  {customTemplates.map((tmpl) => (
                    <div
                      key={tmpl.id}
                      className="p-3 flex items-start justify-between gap-3 text-xs"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                            {tmpl.shortTitle}
                          </span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-900/[0.07] dark:bg-white/[0.10] text-zinc-700 dark:text-zinc-200 border border-slate-900/[0.09] dark:border-white/[0.12]">
                            {SECTION_META[tmpl.role].label} · {tmpl.shotSize} ·{' '}
                            {getCameraWorkById(tmpl.cameraWorkId).shortName}
                          </span>
                        </div>
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400 line-clamp-1">
                          {tmpl.text}
                        </p>
                        {tmpl.sourceNote && (
                          <p className="text-[10px] text-amber-600 dark:text-amber-400">
                            出典: {tmpl.sourceNote}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteCustomTemplate(tmpl.id)}
                        className="p-1.5 rounded-lg text-zinc-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 shrink-0"
                        title="削除"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* MVから構図を取り込む */}
            <div className="space-y-3 pt-3 border-t border-zinc-100 dark:border-zinc-800">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                  1. 参考MVやスクショから構図を抽出する（ChatGPT / Gemini等）
                </label>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={mvMemoInput}
                    onChange={(e) => setMvMemoInput(e.target.value)}
                    placeholder="参考MVの曲名・URL・使いたい場面メモ（任意）"
                    className="flex-1 min-w-[200px] bg-white/60 dark:bg-white/[0.07] border border-slate-900/[0.12] dark:border-white/[0.14] rounded-lg px-3 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(
                        buildMvExtractionPrompt(mvMemoInput)
                      );
                      triggerNotice('MV構図抽出プロンプトをコピーしました');
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 shrink-0"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    抽出プロンプトをコピー
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                  2. 抽出されたJSONを貼り付けて登録
                </label>
                <textarea
                  rows={4}
                  value={mvJsonInput}
                  onChange={(e) => setMvJsonInput(e.target.value)}
                  placeholder="AIが出力した ```json ... ``` をそのまま貼り付け..."
                  className="w-full bg-white/60 dark:bg-white/[0.07] border border-slate-900/[0.12] dark:border-white/[0.14] rounded-lg p-2.5 text-xs font-mono"
                />
                {mvImportError && (
                  <p className="text-xs text-red-500">{mvImportError}</p>
                )}
                <button
                  type="button"
                  onClick={handleImportMvTemplates}
                  className="w-full py-2.5 rounded-xl text-xs font-semibold bg-amber-500 text-zinc-950 hover:bg-amber-400 transition"
                >
                  ライブラリに登録する
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* クラウド同期・Googleログインモーダル */}
      {showCloudModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white/90 dark:bg-[#14171f]/90 backdrop-blur-2xl border border-white/80 dark:border-white/15 rounded-2xl max-w-lg w-full p-5 sm:p-6 space-y-4 shadow-2xl my-8">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-1">
                <h2 className="text-base sm:text-lg font-bold text-zinc-900 dark:text-white flex items-center gap-2">
                  <Cloud className="w-4 h-4 text-amber-500" />
                  PC⇔スマホ クラウド同期
                </h2>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Googleログインで撮影プランと3コマ絵コンテ画像を自動同期します（クレカ不要・無料枠）。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCloudModal(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!firebaseReady ? (
              <div className="space-y-3 text-xs">
                <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 p-3 text-amber-900 dark:text-amber-200 leading-relaxed">
                  現在 Firebase の環境変数が未設定のため、ローカル保存（端末内のみ）で動作しています。以下の4ステップで無料同期を有効にできます。
                </div>

                <ol className="space-y-1.5 list-decimal list-inside text-zinc-700 dark:text-zinc-300 leading-relaxed">
                  <li>Firebase Console で新規プロジェクトを作成（Spark 無料プラン / クレカ不要）</li>
                  <li>Authentication → Sign-in method で「Google」を有効化</li>
                  <li>Firestore Database を作成し、下のセキュリティルールを適用</li>
                  <li>プロジェクトの <code className="px-1 py-0.5 rounded bg-slate-900/[0.07] dark:bg-white/[0.10] text-zinc-700 dark:text-zinc-200 border border-slate-900/[0.09] dark:border-white/[0.12]">.env.local</code>（本番は Vercel 等）にキーを設定して再起動</li>
                </ol>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-zinc-700 dark:text-zinc-300">
                      .env.local テンプレート
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        await navigator.clipboard.writeText(ENV_LOCAL_TEMPLATE);
                        triggerNotice('.env.local テンプレートをコピーしました');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 font-medium"
                    >
                      <Copy className="w-3 h-3" />
                      コピー
                    </button>
                  </div>
                  <pre className="p-2.5 rounded-xl bg-white/60 dark:bg-white/[0.07] border border-slate-900/[0.12] dark:border-white/[0.14] text-[11px] font-mono overflow-x-auto text-zinc-700 dark:text-zinc-300">
                    {ENV_LOCAL_TEMPLATE}
                  </pre>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-zinc-700 dark:text-zinc-300">
                      Firestore セキュリティルール (firestore.rules)
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        await navigator.clipboard.writeText(
                          FIRESTORE_RULES_SNIPPET
                        );
                        triggerNotice('Firestore ルールをコピーしました');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 font-medium"
                    >
                      <Copy className="w-3 h-3" />
                      コピー
                    </button>
                  </div>
                  <pre className="p-2.5 rounded-xl bg-white/60 dark:bg-white/[0.07] border border-slate-900/[0.12] dark:border-white/[0.14] text-[11px] font-mono overflow-x-auto text-zinc-700 dark:text-zinc-300">
                    {FIRESTORE_RULES_SNIPPET}
                  </pre>
                </div>
              </div>
            ) : !cloudUser ? (
              <div className="space-y-4 text-xs">
                <div className="rounded-xl bg-white/60 dark:bg-white/[0.07] border border-slate-900/[0.12] dark:border-white/[0.14] p-3.5 space-y-1.5 text-zinc-600 dark:text-zinc-300">
                  <p>
                    <strong className="text-zinc-900 dark:text-zinc-100">
                      同期されるデータ：
                    </strong>
                    カット割り・波形ピーク・レンズ/時間帯設定・撮影チェック状態・3コマ絵コンテ画像
                  </p>
                  <p>
                    <strong className="text-zinc-900 dark:text-zinc-100">
                      端末内のみ：
                    </strong>
                    音源ファイル本体（MP3/M4A 等）は容量と権利保護のためブラウザ内（IndexedDB）のみに保持します。
                  </p>
                </div>

                {cloudSyncError && (
                  <p className="text-xs text-red-500">{cloudSyncError}</p>
                )}

                <button
                  type="button"
                  onClick={() => void handleGoogleSignIn()}
                  className="w-full py-2.5 rounded-xl text-xs font-semibold bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90 transition inline-flex items-center justify-center gap-2"
                >
                  <LogIn className="w-4 h-4" />
                  Googleアカウントでログインして同期
                </button>
              </div>
            ) : (
              <div className="space-y-4 text-xs">
                <div className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-white/60 dark:bg-white/[0.07] border border-slate-900/[0.12] dark:border-white/[0.14]">
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-semibold text-zinc-900 dark:text-white truncate">
                      {cloudUser.displayName || 'Googleユーザー'}
                    </div>
                    {cloudUser.email && (
                      <div className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                        {cloudUser.email}
                      </div>
                    )}
                  </div>
                  <div className="text-right shrink-0">
                    <span
                      className={`inline-flex items-center gap-1.5 font-medium ${
                        cloudSyncStatus === 'error'
                          ? 'text-red-500'
                          : cloudSyncStatus === 'syncing'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full ${
                          cloudSyncStatus === 'error'
                            ? 'bg-red-500'
                            : cloudSyncStatus === 'syncing'
                              ? 'bg-amber-500 animate-pulse'
                              : 'bg-emerald-500'
                        }`}
                      />
                      {cloudSyncStatus === 'syncing'
                        ? '同期中...'
                        : cloudSyncStatus === 'error'
                          ? 'エラー'
                          : '同期済み'}
                    </span>
                    {lastCloudSyncAt && (
                      <div className="text-[10px] text-zinc-400 mt-0.5">
                        最終同期 {lastCloudSyncAt}
                      </div>
                    )}
                  </div>
                </div>

                {cloudSyncError && (
                  <p className="text-xs text-red-500 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 rounded-xl p-2.5">
                    {cloudSyncError}
                  </p>
                )}

                <div className="rounded-xl bg-white/60 dark:bg-white/[0.07] border border-slate-900/[0.12] dark:border-white/[0.14] p-3 text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed">
                  プラン・チェック・3コマ絵コンテ画像は自動同期されます（音源ファイル本体は端末内のみに保持）。
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={cloudSyncStatus === 'syncing'}
                    onClick={() =>
                      void syncProjectsWithCloud(cloudUser.uid, {
                        syncActiveStoryboard: true,
                      })
                    }
                    className="flex-1 py-2.5 rounded-xl text-xs font-semibold bg-amber-500 text-zinc-950 hover:bg-amber-400 disabled:opacity-50 transition inline-flex items-center justify-center gap-1.5"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${
                        cloudSyncStatus === 'syncing' ? 'animate-spin' : ''
                      }`}
                    />
                    今すぐ同期
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleGoogleSignOut()}
                    className="px-4 py-2.5 rounded-xl text-xs font-semibold border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition inline-flex items-center gap-1.5"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    ログアウト
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
export default App;
