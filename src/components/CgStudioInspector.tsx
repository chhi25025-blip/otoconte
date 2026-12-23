import React, { useEffect, useState } from 'react';
import {
  Boxes,
  ChevronDown,
  ChevronUp,
  Copy,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
} from 'lucide-react';
import {
  ActorPose,
  ActorPosePreset,
  AvenueTreeStyle,
  PersonPropTone,
  ScenePropCategory,
  ScenePropId,
  ScenePropPlacement,
  StageEnvDecor,
} from '../types';
import {
  ParsedPhotoSceneConfig,
  buildPhotoToScenePrompt,
  parsePhotoSceneJson,
} from '../utils/aiSceneImport';
import {
  ACTOR_POSE_PRESETS,
  PERSON_PROP_IDS,
  SCENE_PROP_CATALOG,
  SCENE_PROP_CATEGORIES,
  getScenePropLabel,
  isBuildingPropId,
  isPersonPropId,
  registerCustomGlbFile,
} from '../utils/scenePropsCatalog';

interface CgStudioInspectorProps {
  shotId: string;
  shotShortTitle?: string;
  shotText?: string;
  shotSpotName?: string;
  locationTags?: string[];
  actorPose?: ActorPose;
  sceneProps?: ScenePropPlacement[];
  autoSceneProps?: ScenePropPlacement[];
  isUsingAutoSceneProps?: boolean;
  envDecor?: StageEnvDecor;
  envDecorCount?: number;
  isEnvDeleteMode?: boolean;
  onToggleEnvDeleteMode?: () => void;
  onUpdateEnvDecor?: (next: StageEnvDecor | undefined) => void;
  isOsmActive?: boolean;
  showGroundMapGuide?: boolean;
  groundGuideLoading?: boolean;
  groundGuideSource?: 'google-static' | 'gsi-pale' | null;
  onToggleGroundMapGuide?: () => void;
  selectedPropId?: string | null;
  onSelectPropId?: (id: string | null) => void;
  showPerson: boolean;
  onUpdateActorPose: (shotId: string, pose: ActorPose | undefined) => void;
  onUpdateSceneProps: (
    shotId: string,
    props: ScenePropPlacement[] | undefined
  ) => void;
  onApplyAiScene?: (shotId: string, config: ParsedPhotoSceneConfig) => void;
}

type InspectorTab = 'props' | 'pose';

export const CgStudioInspector: React.FC<CgStudioInspectorProps> = ({
  shotId,
  shotShortTitle = '',
  shotText = '',
  shotSpotName,
  locationTags,
  actorPose,
  sceneProps = [],
  autoSceneProps = [],
  isUsingAutoSceneProps = false,
  envDecor,
  envDecorCount = 0,
  isEnvDeleteMode = false,
  onToggleEnvDeleteMode,
  onUpdateEnvDecor,
  isOsmActive = false,
  showGroundMapGuide = false,
  groundGuideLoading = false,
  groundGuideSource = null,
  onToggleGroundMapGuide,
  selectedPropId: controlledSelectedPropId,
  onSelectPropId,
  showPerson,
  onUpdateActorPose,
  onUpdateSceneProps,
  onApplyAiScene,
}) => {
  const activeProps = isUsingAutoSceneProps ? autoSceneProps : sceneProps;
  const [activeTab, setActiveTab] = useState<InspectorTab>('props');
  const [selectedCategory, setSelectedCategory] = useState<
    ScenePropCategory | 'すべて'
  >('すべて');
  const [newPersonTone, setNewPersonTone] = useState<PersonPropTone>('bright');
  const [internalSelectedPropId, setInternalSelectedPropId] = useState<
    string | null
  >(activeProps[0]?.id ?? null);
  const selectedPropInstanceId =
    controlledSelectedPropId !== undefined
      ? controlledSelectedPropId
      : internalSelectedPropId;
  const setSelectedPropInstanceId = (
    next: string | null | ((prev: string | null) => string | null)
  ) => {
    const resolved =
      typeof next === 'function' ? next(selectedPropInstanceId) : next;
    setInternalSelectedPropId(resolved);
    onSelectPropId?.(resolved);
  };
  const [glbError, setGlbError] = useState<string | null>(null);
  const [isLoadingGlb, setIsLoadingGlb] = useState(false);
  const [showAiPhotoImport, setShowAiPhotoImport] = useState(false);
  const [aiJsonInput, setAiJsonInput] = useState('');
  const [aiPromptCopied, setAiPromptCopied] = useState(false);
  const [aiImportStatus, setAiImportStatus] = useState<{
    type: 'ok' | 'err';
    msg: string;
  } | null>(null);

  useEffect(() => {
    setGlbError(null);
    setAiImportStatus(null);
    if (controlledSelectedPropId !== undefined) return;
    setInternalSelectedPropId((prev) =>
      prev && activeProps.some((p) => p.id === prev)
        ? prev
        : activeProps[0]?.id ?? null
    );
  }, [shotId, activeProps, controlledSelectedPropId]);

  const selectedPlacement =
    activeProps.find((p) => p.id === selectedPropInstanceId) ?? null;

  const filteredCatalog =
    selectedCategory === 'すべて'
      ? SCENE_PROP_CATALOG
      : SCENE_PROP_CATALOG.filter((item) => item.category === selectedCategory);

  const handleAddCatalogProp = (propId: Exclude<ScenePropId, 'custom-glb'>) => {
    const isBldg = isBuildingPropId(propId);
    const isPerson = isPersonPropId(propId);
    const offsetIdx = activeProps.length % 5;
    const xOffsets = [0, 1.3, -1.3, 2.2, -2.2];
    const zOffsets = [-1.6, -1.2, -1.4, -2.0, -2.0];
    const newItem: ScenePropPlacement = {
      id: `prop-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      propId,
      x: isBldg ? 0 : xOffsets[offsetIdx],
      y: 0,
      z: isBldg ? -18 : zOffsets[offsetIdx],
      rotationYDeg: 0,
      scale: 1.0,
      ...(isPerson ? { personTone: newPersonTone } : {}),
    };
    const next = [...activeProps, newItem];
    onUpdateSceneProps(shotId, next);
    setSelectedPropInstanceId(newItem.id);
  };

  const handleUploadGlb = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setGlbError(null);
    setIsLoadingGlb(true);
    try {
      const { customGlbId, name } = await registerCustomGlbFile(file);
      const newItem: ScenePropPlacement = {
        id: `prop-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        propId: 'custom-glb',
        label: name,
        customGlbId,
        x: 0,
        y: 0,
        z: -1.5,
        rotationYDeg: 0,
        scale: 1.0,
      };
      const next = [...activeProps, newItem];
      onUpdateSceneProps(shotId, next);
      setSelectedPropInstanceId(newItem.id);
    } catch {
      setGlbError(
        '.glb / .gltf の読み込みに失敗しました。別の3Dファイルをお試しください。'
      );
    } finally {
      setIsLoadingGlb(false);
    }
  };

  const updateSelectedPlacement = (
    patch: Partial<
      Pick<
        ScenePropPlacement,
        'propId' | 'personTone' | 'x' | 'y' | 'z' | 'rotationYDeg' | 'scale'
      >
    >
  ) => {
    if (!selectedPlacement) return;
    const next = activeProps.map((item) =>
      item.id === selectedPlacement.id ? { ...item, ...patch } : item
    );
    onUpdateSceneProps(shotId, next);
  };

  const handleRemoveProp = (id: string) => {
    const next = activeProps.filter((p) => p.id !== id);
    onUpdateSceneProps(shotId, next);
    if (selectedPropInstanceId === id) {
      setSelectedPropInstanceId(next[0]?.id ?? null);
    }
  };

  const activePreset: ActorPosePreset = actorPose?.preset || 'auto';

  const updatePoseField = <K extends keyof ActorPose>(
    key: K,
    val: ActorPose[K]
  ) => {
    const next: ActorPose = {
      ...(actorPose || {}),
      [key]: val,
    };
    if (!next.preset) next.preset = 'standing';
    onUpdateActorPose(shotId, next);
  };

  const handleSelectPreset = (preset: ActorPosePreset) => {
    if (preset === 'auto') {
      onUpdateActorPose(shotId, undefined);
      return;
    }
    onUpdateActorPose(shotId, { preset });
  };

  return (
    <aside className="w-full lg:w-[340px] shrink-0 bg-white/55 dark:bg-white/[0.06] backdrop-blur-xl border border-slate-900/[0.11] dark:border-white/[0.12] ring-1 ring-inset ring-white/75 dark:ring-0 shadow-sm rounded-xl flex flex-col overflow-hidden">
      {/* タブヘッダー */}
      <div className="p-2.5 border-b border-slate-900/[0.09] dark:border-white/[0.10] flex items-center gap-1.5 bg-white/40 dark:bg-white/[0.04]">
        <button
          type="button"
          onClick={() => setActiveTab('props')}
          className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
            activeTab === 'props'
              ? 'bg-zinc-900 dark:bg-amber-500 text-white dark:text-zinc-950 font-semibold shadow-sm'
              : 'text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200/70 dark:hover:bg-zinc-800'
          }`}
        >
          <Boxes className="w-3.5 h-3.5" />
          小道具 ({activeProps.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('pose')}
          className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
            activeTab === 'pose'
              ? 'bg-zinc-900 dark:bg-amber-500 text-white dark:text-zinc-950 font-semibold shadow-sm'
              : 'text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200/70 dark:hover:bg-zinc-800'
          }`}
        >
          <UserCheck className="w-3.5 h-3.5" />
          人物ポーズ
        </button>
      </div>

      {/* コンテンツ本体 */}
      <div className="p-3.5 space-y-4 overflow-y-auto max-h-[65vh] lg:max-h-[calc(100vh-140px)] text-xs">
        {activeTab === 'props' ? (
          <>
            {/* 環境の一括配置（並木・街灯・森） */}
            {onUpdateEnvDecor && (
              <div className="space-y-2 pb-3 border-b border-zinc-200 dark:border-zinc-800">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                    環境の一括配置
                  </span>
                  {(envDecor?.avenueTrees ||
                    envDecor?.avenueLamps ||
                    envDecor?.forestFill) && (
                    <button
                      type="button"
                      onClick={() => {
                        onUpdateEnvDecor(undefined);
                        if (isEnvDeleteMode) onToggleEnvDeleteMode?.();
                      }}
                      className="text-[11px] text-zinc-500 hover:text-rose-600 dark:hover:text-rose-400 transition"
                    >
                      一括クリア
                    </button>
                  )}
                </div>

                <div className="space-y-1">
                  <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    道の両脇に並木
                  </div>
                  <div className="grid grid-cols-4 gap-1">
                    {(
                      [
                        { value: null, label: 'なし' },
                        { value: 'green', label: '緑' },
                        { value: 'ginkgo', label: 'イチョウ' },
                        { value: 'sakura', label: '桜' },
                      ] as Array<{
                        value: AvenueTreeStyle | null;
                        label: string;
                      }>
                    ).map((opt) => {
                      const active = (envDecor?.avenueTrees ?? null) === opt.value;
                      return (
                        <button
                          key={opt.label}
                          type="button"
                          onClick={() =>
                            onUpdateEnvDecor({
                              ...envDecor,
                              avenueTrees: opt.value,
                            })
                          }
                          className={`px-1.5 py-1 rounded-lg text-[11px] font-medium border transition ${
                            active
                              ? 'bg-emerald-600 text-white border-emerald-600'
                              : 'bg-white/65 dark:bg-white/[0.09] border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-emerald-400/70 shadow-xs'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    aria-pressed={Boolean(envDecor?.avenueLamps)}
                    onClick={() =>
                      onUpdateEnvDecor({
                        ...envDecor,
                        avenueLamps: !envDecor?.avenueLamps,
                      })
                    }
                    className={`px-2 py-1.5 rounded-lg text-[11px] font-medium border transition ${
                      envDecor?.avenueLamps
                        ? 'bg-amber-500 text-zinc-950 border-amber-500 font-semibold'
                        : 'bg-white/65 dark:bg-white/[0.09] border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-amber-400/70 shadow-xs'
                    }`}
                  >
                    街灯を並べる
                  </button>
                  <button
                    type="button"
                    aria-pressed={Boolean(envDecor?.forestFill)}
                    onClick={() =>
                      onUpdateEnvDecor({
                        ...envDecor,
                        forestFill: !envDecor?.forestFill,
                      })
                    }
                    className={`px-2 py-1.5 rounded-lg text-[11px] font-medium border transition ${
                      envDecor?.forestFill
                        ? 'bg-emerald-600 text-white border-emerald-600 font-semibold'
                        : 'bg-white/65 dark:bg-white/[0.09] border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-emerald-400/70 shadow-xs'
                    }`}
                  >
                    森の木を敷き詰める
                  </button>
                </div>

                {(envDecor?.avenueTrees ||
                  envDecor?.avenueLamps ||
                  envDecor?.forestFill) && (
                  <div className="space-y-1.5 pt-1">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="text-zinc-600 dark:text-zinc-300 tabular-nums">
                        配置中 {envDecorCount}本
                      </span>
                      {(envDecor?.removedItemIds?.length || 0) > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateEnvDecor({
                              ...envDecor,
                              removedItemIds: [],
                            })
                          }
                          className="text-amber-600 dark:text-amber-400 hover:underline transition tabular-nums"
                        >
                          削除を戻す ({envDecor?.removedItemIds?.length}件)
                        </button>
                      )}
                    </div>
                    {onToggleEnvDeleteMode && (
                      <button
                        type="button"
                        aria-pressed={isEnvDeleteMode}
                        onClick={onToggleEnvDeleteMode}
                        className={`w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition ${
                          isEnvDeleteMode
                            ? 'bg-rose-600 text-white border-rose-600 shadow-sm'
                            : 'bg-white/65 dark:bg-white/[0.09] border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-rose-400 shadow-xs'
                        }`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        {isEnvDeleteMode
                          ? '削除モード ON（終了する）'
                          : '3Dをタップして1本ずつ削除'}
                      </button>
                    )}
                    {isEnvDeleteMode && (
                      <p className="text-[11px] text-rose-600 dark:text-rose-400 leading-snug">
                        俯瞰またはカメラ画面で邪魔な木・街灯をクリックすると1本ずつ消せます。
                      </p>
                    )}
                  </div>
                )}

                {isOsmActive && onToggleGroundMapGuide && (
                  <div className="pt-1.5 space-y-1">
                    <button
                      type="button"
                      aria-pressed={showGroundMapGuide}
                      onClick={onToggleGroundMapGuide}
                      className={`w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition ${
                        showGroundMapGuide
                          ? 'bg-sky-600 text-white border-sky-600 shadow-sm'
                          : 'bg-white/65 dark:bg-white/[0.09] border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-sky-400/70 shadow-xs'
                      }`}
                    >
                      {groundGuideLoading
                        ? '地図ガイド読込中...'
                        : showGroundMapGuide
                          ? `地面に地図ガイド: ON${groundGuideSource === 'gsi-pale' ? '（国土地理院）' : ''}`
                          : '地面に地図ガイド: OFF'}
                    </button>
                    {showGroundMapGuide && (
                      <p className="text-[10px] text-zinc-500 dark:text-zinc-400 leading-snug">
                        建物の配置目安として地図を地面に敷いています（AI書き出し映像には映りません）。
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* カテゴリフィルタ */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                  オブジェクトを追加
                </span>
                <label className="cursor-pointer inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs transition">
                  <Upload className="w-3 h-3 text-amber-500" />
                  <span>{isLoadingGlb ? '読込中...' : '+ .glb読み込み'}</span>
                  <input
                    type="file"
                    accept=".glb,.gltf"
                    onChange={handleUploadGlb}
                    disabled={isLoadingGlb}
                    className="hidden"
                  />
                </label>
              </div>

              {glbError && (
                <p className="text-[11px] text-rose-600 dark:text-rose-400">
                  {glbError}
                </p>
              )}

              <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
                {(['すべて', ...SCENE_PROP_CATEGORIES] as const).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`px-2 py-0.5 rounded-md text-[11px] whitespace-nowrap transition ${
                      selectedCategory === cat
                        ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 font-medium'
                        : 'bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              {(selectedCategory === 'すべて' || selectedCategory === '人物') && (
                <div className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg bg-white/50 dark:bg-white/[0.05] border border-slate-900/[0.10] dark:border-white/[0.10]">
                  <span className="text-[11px] text-zinc-600 dark:text-zinc-300 shrink-0">
                    人物の色
                  </span>
                  <div className="inline-flex items-center p-0.5 rounded-md bg-slate-900/[0.06] dark:bg-white/[0.08] border border-slate-900/[0.10] dark:border-white/[0.12] text-[10px]">
                    <button
                      type="button"
                      onClick={() => setNewPersonTone('bright')}
                      className={`px-2 py-0.5 rounded font-medium transition ${
                        newPersonTone === 'bright'
                          ? 'bg-white/95 dark:bg-white/[0.18] text-zinc-900 dark:text-white shadow-xs'
                          : 'text-zinc-600 dark:text-zinc-300'
                      }`}
                    >
                      明るい色
                    </button>
                    <button
                      type="button"
                      onClick={() => setNewPersonTone('extra')}
                      className={`px-2 py-0.5 rounded font-medium transition ${
                        newPersonTone === 'extra'
                          ? 'bg-white/95 dark:bg-white/[0.18] text-zinc-900 dark:text-white shadow-xs'
                          : 'text-zinc-600 dark:text-zinc-300'
                      }`}
                    >
                      グレー（エキストラ）
                    </button>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-3 gap-1.5">
                {filteredCatalog.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleAddCatalogProp(item.id)}
                    className="inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg border border-slate-900/[0.15] dark:border-white/[0.15] bg-white/65 dark:bg-white/[0.09] hover:bg-amber-50 dark:hover:bg-amber-950/30 hover:border-amber-400/60 text-zinc-800 dark:text-zinc-100 text-[11px] font-medium shadow-xs transition truncate"
                  >
                    <Plus className="w-3 h-3 text-amber-500 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* 配置済みオブジェクト一覧 */}
            <div className="space-y-2 pt-2 border-t border-zinc-200 dark:border-zinc-800">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                  配置済み ({activeProps.length})
                </span>
                <div className="flex items-center gap-2">
                  {!isUsingAutoSceneProps && (
                    <button
                      type="button"
                      onClick={() => onUpdateSceneProps(shotId, undefined)}
                      className="text-[11px] text-amber-600 dark:text-amber-400 hover:underline transition"
                    >
                      自動に戻す
                    </button>
                  )}
                  {activeProps.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        onUpdateSceneProps(shotId, []);
                        setSelectedPropInstanceId(null);
                      }}
                      className="text-[11px] text-zinc-500 hover:text-rose-600 dark:hover:text-rose-400 transition"
                    >
                      すべて削除
                    </button>
                  )}
                </div>
              </div>

              {isUsingAutoSceneProps && activeProps.length > 0 && (
                <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-500/30 text-[11px] text-amber-800 dark:text-amber-300">
                  <span>場所に合わせて自動配置中</span>
                  <button
                    type="button"
                    onClick={() => onUpdateSceneProps(shotId, activeProps)}
                    className="font-semibold underline shrink-0"
                  >
                    編集用に固定
                  </button>
                </div>
              )}

              {activeProps.length === 0 ? (
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 py-2">
                  上のボタンから木やベンチ、デスクなどを追加できます。
                </p>
              ) : (
                <div className="space-y-1 max-h-36 overflow-y-auto pr-0.5">
                  {activeProps.map((item) => {
                    const isSelected = item.id === selectedPlacement?.id;
                    return (
                      <div
                        key={item.id}
                        className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border transition cursor-pointer ${
                          isSelected
                            ? 'bg-amber-50/80 dark:bg-amber-950/30 border-amber-400 text-zinc-900 dark:text-amber-200'
                            : 'bg-white/60 dark:bg-white/[0.07] border-slate-900/[0.12] dark:border-white/[0.14] text-zinc-700 dark:text-zinc-200'
                        }`}
                        onClick={() => setSelectedPropInstanceId(item.id)}
                      >
                        <span className="inline-flex items-center gap-1.5 min-w-0">
                          <span className="truncate font-medium">
                            {getScenePropLabel(item.propId, item.label)}
                          </span>
                          {isPersonPropId(item.propId) &&
                            item.personTone === 'extra' && (
                              <span className="px-1.5 py-0.5 rounded text-[9px] font-medium bg-slate-900/[0.09] dark:bg-white/[0.12] text-zinc-600 dark:text-zinc-300 shrink-0">
                                グレー
                              </span>
                            )}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRemoveProp(item.id);
                          }}
                          title="削除"
                          className="p-1 rounded text-zinc-400 hover:text-rose-600 dark:hover:text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* 選択中オブジェクトの位置・向き・サイズ調整 */}
            {selectedPlacement && (() => {
              const isSelectedBldg = isBuildingPropId(selectedPlacement.propId);
              const isSelectedPerson = isPersonPropId(selectedPlacement.propId);
              return (
              <div className="space-y-2.5 pt-2 border-t border-slate-900/[0.09] dark:border-white/[0.10]">
                <span className="font-semibold text-zinc-900 dark:text-zinc-100 block">
                  選択中の配置調整
                  {isSelectedBldg ? '（建物）' : isSelectedPerson ? '（人物）' : ''}
                </span>
                <p className="text-[10px] text-zinc-500 dark:text-zinc-400">
                  3Dドラッグで移動 / ←→で回転 / ↑↓でサイズ変更
                </p>

                {isSelectedPerson && (
                  <div className="space-y-2 pb-1">
                    <div className="space-y-1">
                      <span className="text-[11px] text-zinc-600 dark:text-zinc-300 block">
                        人物の色
                      </span>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            updateSelectedPlacement({ personTone: 'bright' })
                          }
                          className={`px-2 py-1 rounded-lg text-[11px] font-medium border transition ${
                            (selectedPlacement.personTone ?? 'bright') === 'bright'
                              ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 border-zinc-900 dark:border-zinc-100'
                              : 'bg-white/65 dark:bg-white/[0.09] border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16]'
                          }`}
                        >
                          明るい色
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateSelectedPlacement({ personTone: 'extra' })
                          }
                          className={`px-2 py-1 rounded-lg text-[11px] font-medium border transition ${
                            selectedPlacement.personTone === 'extra'
                              ? 'bg-slate-600 dark:bg-slate-500 text-white border-slate-600 dark:border-slate-400'
                              : 'bg-white/65 dark:bg-white/[0.09] border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16]'
                          }`}
                        >
                          グレー（エキストラ）
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <span className="text-[11px] text-zinc-600 dark:text-zinc-300 block">
                        ポーズ変更
                      </span>
                      <div className="grid grid-cols-3 gap-1">
                        {PERSON_PROP_IDS.map((pid) => {
                          const label = getScenePropLabel(pid).replace(/人$/, '');
                          const active = selectedPlacement.propId === pid;
                          return (
                            <button
                              key={pid}
                              type="button"
                              onClick={() =>
                                updateSelectedPlacement({ propId: pid })
                              }
                              className={`px-1.5 py-1 rounded-md text-[10px] font-medium border transition ${
                                active
                                  ? 'bg-amber-500 text-zinc-950 border-amber-500 font-semibold'
                                  : 'bg-white/65 dark:bg-white/[0.09] border-slate-900/[0.14] dark:border-white/[0.14] text-zinc-700 dark:text-zinc-200 hover:bg-white/95 dark:hover:bg-white/[0.16]'
                              }`}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

                <label className="space-y-1 block">
                  <div className="flex justify-between text-zinc-600 dark:text-zinc-300">
                    <span>左右 (X)</span>
                    <span className="font-mono tabular-nums">
                      {selectedPlacement.x.toFixed(1)}m
                    </span>
                  </div>
                  <input
                    type="range"
                    min={isSelectedBldg ? -45 : -6}
                    max={isSelectedBldg ? 45 : 6}
                    step={isSelectedBldg ? 0.5 : 0.1}
                    value={selectedPlacement.x}
                    onChange={(e) =>
                      updateSelectedPlacement({ x: Number(e.target.value) })
                    }
                    className="w-full accent-amber-500 h-1.5"
                  />
                </label>

                <label className="space-y-1 block">
                  <div className="flex justify-between text-zinc-600 dark:text-zinc-300">
                    <span>前後 (Z)</span>
                    <span className="font-mono tabular-nums">
                      {selectedPlacement.z.toFixed(1)}m
                    </span>
                  </div>
                  <input
                    type="range"
                    min={isSelectedBldg ? -60 : -6}
                    max={isSelectedBldg ? 20 : 6}
                    step={isSelectedBldg ? 0.5 : 0.1}
                    value={selectedPlacement.z}
                    onChange={(e) =>
                      updateSelectedPlacement({ z: Number(e.target.value) })
                    }
                    className="w-full accent-amber-500 h-1.5"
                  />
                </label>

                <label className="space-y-1 block">
                  <div className="flex justify-between text-zinc-600 dark:text-zinc-300">
                    <span>高さ (Y)</span>
                    <span className="font-mono tabular-nums">
                      {selectedPlacement.y.toFixed(1)}m
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={3}
                    step={0.1}
                    value={selectedPlacement.y}
                    onChange={(e) =>
                      updateSelectedPlacement({ y: Number(e.target.value) })
                    }
                    className="w-full accent-amber-500 h-1.5"
                  />
                </label>

                <label className="space-y-1 block">
                  <div className="flex justify-between text-zinc-600 dark:text-zinc-300">
                    <span>向き</span>
                    <span className="font-mono tabular-nums">
                      {Math.round(selectedPlacement.rotationYDeg)}°
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-180}
                    max={180}
                    step={5}
                    value={selectedPlacement.rotationYDeg}
                    onChange={(e) =>
                      updateSelectedPlacement({
                        rotationYDeg: Number(e.target.value),
                      })
                    }
                    className="w-full accent-amber-500 h-1.5"
                  />
                </label>

                <label className="space-y-1 block">
                  <div className="flex justify-between text-zinc-600 dark:text-zinc-300">
                    <span>サイズ</span>
                    <span className="font-mono tabular-nums">
                      {selectedPlacement.scale.toFixed(2)}x
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.3}
                    max={isSelectedBldg ? 3.5 : 2.5}
                    step={isSelectedBldg ? 0.1 : 0.05}
                    value={selectedPlacement.scale}
                    onChange={(e) =>
                      updateSelectedPlacement({ scale: Number(e.target.value) })
                    }
                    className="w-full accent-amber-500 h-1.5"
                  />
                </label>
              </div>
              );
            })()}

            {onApplyAiScene && (
              <div className="pt-3 border-t border-slate-900/[0.09] dark:border-white/[0.10] space-y-2">
                <button
                  type="button"
                  onClick={() => setShowAiPhotoImport((v) => !v)}
                  className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs text-[11px] font-semibold transition"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                    写真からAIで配置を組む（実験）
                  </span>
                  {showAiPhotoImport ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>

                {showAiPhotoImport && (
                  <div className="p-2.5 rounded-lg bg-white/60 dark:bg-white/[0.07] border border-slate-900/[0.12] dark:border-white/[0.14] space-y-2">
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed">
                      Gemini等に写真を渡して「JSONにして」と出力させた内容（自由形式も可）をそのまま貼り付けて3D配置を組み立てます。
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        const prompt = buildPhotoToScenePrompt(
                          {
                            shortTitle: shotShortTitle,
                            text: shotText,
                            spotName: shotSpotName,
                          },
                          locationTags
                        );
                        void navigator.clipboard.writeText(prompt).then(() => {
                          setAiPromptCopied(true);
                          window.setTimeout(() => setAiPromptCopied(false), 2000);
                        });
                      }}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-900/[0.15] dark:border-white/[0.15] bg-white/65 dark:bg-white/[0.09] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs text-[11px] font-medium transition"
                    >
                      <Copy className="w-3 h-3" />
                      {aiPromptCopied
                        ? 'コピー済み！写真と一緒にAIへ貼ってください'
                        : '1. 写真用プロンプトをコピー'}
                    </button>

                    <textarea
                      rows={4}
                      value={aiJsonInput}
                      onChange={(e) => setAiJsonInput(e.target.value)}
                      placeholder='{"backdrop":"temple","pathStyle":"stairs",...}'
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-900/[0.12] dark:border-white/[0.14] bg-white/60 dark:bg-white/[0.07] text-[11px] font-mono text-zinc-800 dark:text-zinc-200 focus:outline-none focus:ring-1 focus:ring-amber-500"
                    />

                    <button
                      type="button"
                      onClick={() => {
                        const res = parsePhotoSceneJson(aiJsonInput);
                        if (!res.config) {
                          setAiImportStatus({
                            type: 'err',
                            msg: res.error || 'JSONの読み込みに失敗しました。',
                          });
                          return;
                        }
                        onApplyAiScene(shotId, res.config);
                        setAiImportStatus({
                          type: 'ok',
                          msg: `3D配置を反映しました（小道具 ${res.config.sceneProps.length}個）`,
                        });
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-[11px] font-semibold transition"
                    >
                      2. JSONを3Dへ反映
                    </button>

                    {aiImportStatus && (
                      <p
                        className={`text-[11px] ${
                          aiImportStatus.type === 'ok'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {aiImportStatus.msg}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}
          </>
        ) : (
          /* 人物ポーズタブ */
          <div className="space-y-3.5">
            {!showPerson && (
              <p className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-500/30 text-[11px] text-amber-800 dark:text-amber-300">
                このカットは「人物なし」設定のためマネキンは非表示です。人物ありのカットで表示されます。
              </p>
            )}

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                  ポーズプリセット
                </span>
                <button
                  type="button"
                  onClick={() => onUpdateActorPose(shotId, undefined)}
                  className="inline-flex items-center gap-1 text-[11px] text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
                >
                  <RotateCcw className="w-3 h-3" />
                  リセット
                </button>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {ACTOR_POSE_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handleSelectPreset(p.id)}
                    title={p.description}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium border text-left transition ${
                      activePreset === p.id
                        ? 'bg-zinc-900 dark:bg-amber-500 border-zinc-900 dark:border-amber-500 text-white dark:text-zinc-950 font-semibold'
                        : 'bg-white/65 dark:bg-white/[0.09] border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2.5 pt-2 border-t border-zinc-200 dark:border-zinc-800">
              <span className="font-semibold text-zinc-900 dark:text-zinc-100 block">
                関節の微調整
              </span>

              <label className="space-y-1 block">
                <div className="flex justify-between text-zinc-600 dark:text-zinc-300">
                  <span>体の向き</span>
                  <span className="font-mono tabular-nums">
                    {Math.round(actorPose?.bodyYawDeg ?? 0)}°
                  </span>
                </div>
                <input
                  type="range"
                  min={-180}
                  max={180}
                  step={5}
                  value={actorPose?.bodyYawDeg ?? 0}
                  onChange={(e) =>
                    updatePoseField('bodyYawDeg', Number(e.target.value))
                  }
                  className="w-full accent-amber-500 h-1.5"
                />
              </label>

              <label className="space-y-1 block">
                <div className="flex justify-between text-zinc-600 dark:text-zinc-300">
                  <span>頭の上下（−見上げる／＋見下ろす）</span>
                  <span className="font-mono tabular-nums">
                    {Math.round(actorPose?.headPitchDeg ?? 0)}°
                  </span>
                </div>
                <input
                  type="range"
                  min={-45}
                  max={45}
                  step={1}
                  value={actorPose?.headPitchDeg ?? 0}
                  onChange={(e) =>
                    updatePoseField('headPitchDeg', Number(e.target.value))
                  }
                  className="w-full accent-amber-500 h-1.5"
                />
              </label>

              <label className="space-y-1 block">
                <div className="flex justify-between text-zinc-600 dark:text-zinc-300">
                  <span>頭の左右</span>
                  <span className="font-mono tabular-nums">
                    {Math.round(actorPose?.headYawDeg ?? 0)}°
                  </span>
                </div>
                <input
                  type="range"
                  min={-70}
                  max={70}
                  step={1}
                  value={actorPose?.headYawDeg ?? 0}
                  onChange={(e) =>
                    updatePoseField('headYawDeg', Number(e.target.value))
                  }
                  className="w-full accent-amber-500 h-1.5"
                />
              </label>

              <label className="space-y-1 block">
                <div className="flex justify-between text-zinc-600 dark:text-zinc-300">
                  <span>左腕の前後</span>
                  <span className="font-mono tabular-nums">
                    {Math.round(actorPose?.leftArmPitchDeg ?? 0)}°
                  </span>
                </div>
                <input
                  type="range"
                  min={-160}
                  max={60}
                  step={2}
                  value={actorPose?.leftArmPitchDeg ?? 0}
                  onChange={(e) =>
                    updatePoseField('leftArmPitchDeg', Number(e.target.value))
                  }
                  className="w-full accent-amber-500 h-1.5"
                />
              </label>

              <label className="space-y-1 block">
                <div className="flex justify-between text-zinc-600 dark:text-zinc-300">
                  <span>左腕の開き</span>
                  <span className="font-mono tabular-nums">
                    {Math.round(actorPose?.leftArmRollDeg ?? 4)}°
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={80}
                  step={2}
                  value={actorPose?.leftArmRollDeg ?? 4}
                  onChange={(e) =>
                    updatePoseField('leftArmRollDeg', Number(e.target.value))
                  }
                  className="w-full accent-amber-500 h-1.5"
                />
              </label>

              <label className="space-y-1 block">
                <div className="flex justify-between text-zinc-600 dark:text-zinc-300">
                  <span>右腕の前後</span>
                  <span className="font-mono tabular-nums">
                    {Math.round(actorPose?.rightArmPitchDeg ?? 0)}°
                  </span>
                </div>
                <input
                  type="range"
                  min={-160}
                  max={60}
                  step={2}
                  value={actorPose?.rightArmPitchDeg ?? 0}
                  onChange={(e) =>
                    updatePoseField('rightArmPitchDeg', Number(e.target.value))
                  }
                  className="w-full accent-amber-500 h-1.5"
                />
              </label>

              <label className="space-y-1 block">
                <div className="flex justify-between text-zinc-600 dark:text-zinc-300">
                  <span>右腕の開き</span>
                  <span className="font-mono tabular-nums">
                    {Math.round(actorPose?.rightArmRollDeg ?? -4)}°
                  </span>
                </div>
                <input
                  type="range"
                  min={-80}
                  max={0}
                  step={2}
                  value={actorPose?.rightArmRollDeg ?? -4}
                  onChange={(e) =>
                    updatePoseField('rightArmRollDeg', Number(e.target.value))
                  }
                  className="w-full accent-amber-500 h-1.5"
                />
              </label>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
