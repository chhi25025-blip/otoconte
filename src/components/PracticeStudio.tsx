import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Box,
  Camera,
  Grid3x3,
  Maximize2,
  Minimize2,
  Music,
  Pause,
  Play,
  RefreshCw,
  Video,
  VideoOff,
} from 'lucide-react';
import { getCameraWorkById } from '../data/knowledgeBase';
import {
  AspectRatio,
  PersonCountMode,
  PlannedShot,
  TimeOfDay,
} from '../types';
import { CameraWorkStudio3D } from './CameraWorkStudio3D';

type PracticeMode = 'cg' | 'camera';
type FacingMode = 'environment' | 'user';

interface PracticeStudioProps {
  shots: PlannedShot[];
  selectedShot: PlannedShot;
  onSelectShot: (shotId: string) => void;
  aspectRatio: AspectRatio;
  subject?: string;
  projectPersonCount?: PersonCountMode;
  locationTags?: string[];
  projectTitle?: string;
  timeOfDay?: TimeOfDay;
  onChangeTimeOfDay?: (t: TimeOfDay | undefined) => void;
  theme: 'light' | 'dark';
  externalProgress?: number | null;
  isTimelinePlaying: boolean;
  hasAudio: boolean;
  onToggleTimelinePlay: () => void;
}

export const PracticeStudio: React.FC<PracticeStudioProps> = ({
  shots,
  selectedShot,
  onSelectShot,
  aspectRatio,
  subject,
  projectPersonCount,
  locationTags,
  projectTitle,
  timeOfDay,
  onChangeTimeOfDay,
  theme,
  externalProgress = null,
  isTimelinePlaying,
  hasAudio,
  onToggleTimelinePlay,
}) => {
  const [practiceMode, setPracticeMode] = useState<PracticeMode>('cg');

  // 実カメラ練習モード用ステート
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [isCameraRunning, setIsCameraRunning] = useState(false);
  const [isCameraStarting, setIsCameraStarting] = useState(false);
  const [facingMode, setFacingMode] = useState<FacingMode>('environment');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [showGrid, setShowGrid] = useState(true);
  const [isCameraFullscreen, setIsCameraFullscreen] = useState(false);
  const [isTimerPlaying, setIsTimerPlaying] = useState(false);
  const [timerProgress, setTimerProgress] = useState(0);

  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsCameraRunning(false);
    setIsCameraStarting(false);
  }, []);

  const startCameraStream = useCallback(
    async (targetFacing: FacingMode) => {
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        setCameraError(
          'このブラウザまたは接続環境（HTTPS以外）ではカメラを起動できません。CG練習をご利用ください。'
        );
        return;
      }

      stopCameraStream();
      setIsCameraStarting(true);
      setCameraError(null);

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: targetFacing } },
          audio: false,
        });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
        setIsCameraRunning(true);
      } catch (err) {
        const name = err instanceof DOMException ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setCameraError(
            'カメラのアクセスが許可されていません。ブラウザの設定でカメラを許可するか、CG練習をお使いください。'
          );
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setCameraError(
            '利用できるカメラが見つかりませんでした。CG練習に切り替えてリハーサルできます。'
          );
        } else {
          setCameraError(
            'カメラの起動に失敗しました。他のアプリがカメラを使用中か、HTTPS接続でない可能性があります。'
          );
        }
        setIsCameraRunning(false);
      } finally {
        setIsCameraStarting(false);
      }
    },
    [stopCameraStream]
  );

  // モード切替・アンマウント時にカメラトラックを必ず停止
  useEffect(() => {
    if (practiceMode !== 'camera') {
      stopCameraStream();
      setIsCameraFullscreen(false);
    }
  }, [practiceMode, stopCameraStream]);

  useEffect(() => {
    return () => {
      stopCameraStream();
    };
  }, [stopCameraStream]);

  // ビデオ要素マウント時に既存ストリームを紐付け
  useEffect(() => {
    if (isCameraRunning && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      void videoRef.current.play().catch(() => {});
    }
  }, [isCameraRunning, isCameraFullscreen]);

  // カット切替時にタイマー進行度を先頭へ戻す
  useEffect(() => {
    setTimerProgress(0);
  }, [selectedShot.id]);

  // 実カメラモード内の尺タイマーループ（タイムライン再生中はexternalProgressを優先）
  useEffect(() => {
    if (practiceMode !== 'camera' || !isTimerPlaying || isTimelinePlaying) {
      return;
    }
    let rafId = 0;
    let prevTs: number | null = null;
    const durationSec = Math.max(1.0, selectedShot.durationSec || 3.0);

    const tick = (ts: number) => {
      if (prevTs !== null) {
        const dtSec = Math.min(0.1, (ts - prevTs) / 1000);
        setTimerProgress((p) => (p + dtSec / durationSec) % 1);
      }
      prevTs = ts;
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [
    practiceMode,
    isTimerPlaying,
    isTimelinePlaying,
    selectedShot.id,
    selectedShot.durationSec,
  ]);

  const handleToggleFacing = () => {
    const nextFacing: FacingMode =
      facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(nextFacing);
    if (isCameraRunning) {
      void startCameraStream(nextFacing);
    }
  };

  const cw = getCameraWorkById(selectedShot.cameraWorkId);
  const shotIndex = Math.max(
    0,
    shots.findIndex((s) => s.id === selectedShot.id)
  );
  const activeProgress =
    isTimelinePlaying && typeof externalProgress === 'number'
      ? Math.max(0, Math.min(1, externalProgress))
      : timerProgress;
  const remainingSec = Math.max(
    0,
    selectedShot.durationSec * (1 - activeProgress)
  );

  return (
    <div className="space-y-3">
      {/* 上部リハーサルバー：CG/実カメラ切替・曲同期再生・カット選択 */}
      <div className="bg-white/55 dark:bg-white/[0.06] backdrop-blur-xl border border-slate-900/[0.11] dark:border-white/[0.12] ring-1 ring-inset ring-white/75 dark:ring-0 rounded-2xl p-3 space-y-2.5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            className="inline-flex items-center p-1 rounded-xl bg-slate-900/[0.06] dark:bg-white/[0.08] border border-slate-900/[0.12] dark:border-white/[0.14] text-xs"
            role="group"
            aria-label="練習モード"
          >
            <button
              type="button"
              onClick={() => setPracticeMode('cg')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition ${
                practiceMode === 'cg'
                  ? 'bg-white/95 dark:bg-white/[0.18] text-zinc-900 dark:text-white shadow-xs ring-1 ring-slate-900/[0.10] dark:ring-0 font-semibold'
                  : 'text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white'
              }`}
            >
              <Box className="w-3.5 h-3.5 text-amber-500" />
              CGで練習
            </button>
            <button
              type="button"
              onClick={() => setPracticeMode('camera')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition ${
                practiceMode === 'camera'
                  ? 'bg-white/95 dark:bg-white/[0.18] text-zinc-900 dark:text-white shadow-xs ring-1 ring-slate-900/[0.10] dark:ring-0 font-semibold'
                  : 'text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white'
              }`}
            >
              <Video className="w-3.5 h-3.5 text-amber-500" />
              実カメラで練習
            </button>
          </div>

          <button
            type="button"
            disabled={!hasAudio}
            onClick={onToggleTimelinePlay}
            title={
              hasAudio
                ? '曲の再生に合わせてカット練習できます'
                : 'この端末に音源を紐付けると曲を流しながら練習できます'
            }
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
              isTimelinePlaying
                ? 'bg-amber-500 text-zinc-950 font-semibold'
                : 'bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs disabled:opacity-45 disabled:cursor-not-allowed'
            }`}
          >
            {isTimelinePlaying ? (
              <Pause className="w-3.5 h-3.5" />
            ) : (
              <Music className="w-3.5 h-3.5" />
            )}
            {isTimelinePlaying ? '曲を停止' : '曲を流しながら練習'}
          </button>
        </div>

        {/* 横スクロール式カットピル */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {shots.map((shot, idx) => {
            const isSelected = shot.id === selectedShot.id;
            return (
              <button
                key={shot.id}
                type="button"
                onClick={() => onSelectShot(shot.id)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs whitespace-nowrap transition shrink-0 ${
                  isSelected
                    ? 'bg-zinc-900 dark:bg-amber-500 text-white dark:text-zinc-950 font-semibold shadow-sm'
                    : 'bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs'
                }`}
              >
                <span className="font-mono text-[10px] opacity-75">
                  #{idx + 1}
                </span>
                <span className="max-w-[120px] truncate">{shot.shortTitle}</span>
                <span className="font-mono text-[10px] opacity-80 tabular-nums">
                  {shot.durationSec.toFixed(1)}s
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* CGで練習：大型ファインダー専念モードの3Dスタジオ */}
      {practiceMode === 'cg' && (
        <CameraWorkStudio3D
          mode="practice"
          shot={selectedShot}
          aspectRatio={aspectRatio}
          subject={subject}
          projectPersonCount={projectPersonCount}
          locationTags={locationTags}
          projectTitle={projectTitle}
          timeOfDay={timeOfDay}
          onChangeTimeOfDay={onChangeTimeOfDay}
          theme={theme}
          externalProgress={externalProgress}
          isExternalPlaying={isTimelinePlaying}
        />
      )}

      {/* 実カメラで練習：ブラウザカメラ + 構図ガイド + 尺タイマー */}
      {practiceMode === 'camera' && (
        <div
          className={
            isCameraFullscreen
              ? 'fixed inset-0 z-50 bg-white/95 dark:bg-[#121316]/95 backdrop-blur-xl flex flex-col p-3 sm:p-5 overflow-y-auto'
              : 'bg-white/55 dark:bg-white/[0.06] backdrop-blur-xl border border-slate-900/[0.11] dark:border-white/[0.12] ring-1 ring-inset ring-white/75 dark:ring-0 rounded-2xl overflow-hidden shadow-sm'
          }
        >
          {/* 操作ヘッダー */}
          <div className="px-4 py-2.5 border-b border-slate-900/[0.09] dark:border-white/[0.10] flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <Camera className="w-4 h-4 text-amber-500 shrink-0" />
              <span className="text-xs sm:text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                #{shotIndex + 1} {selectedShot.shortTitle}
              </span>
              <span className="text-[11px] px-2 py-0.5 rounded-md bg-slate-900/[0.07] dark:bg-white/[0.10] text-zinc-700 dark:text-zinc-200 border border-slate-900/[0.09] dark:border-white/[0.12] font-medium shrink-0">
                {cw.shortName}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {!isCameraRunning ? (
                <button
                  type="button"
                  disabled={isCameraStarting}
                  onClick={() => void startCameraStream(facingMode)}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold bg-amber-500 text-zinc-950 hover:bg-amber-400 disabled:opacity-50 transition"
                >
                  <Video className="w-3.5 h-3.5" />
                  {isCameraStarting ? '起動中...' : '実カメラを起動'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopCameraStream}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30 hover:bg-rose-500/25 transition"
                >
                  <VideoOff className="w-3.5 h-3.5" />
                  停止
                </button>
              )}

              <button
                type="button"
                onClick={handleToggleFacing}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs transition"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                {facingMode === 'environment' ? '外カメラ' : '内カメラ'}
              </button>

              <button
                type="button"
                onClick={() => setShowGrid((v) => !v)}
                aria-pressed={showGrid}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium transition ${
                  showGrid
                    ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900'
                    : 'bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs'
                }`}
              >
                <Grid3x3 className="w-3.5 h-3.5" />
                三分割
              </button>

              <button
                type="button"
                onClick={() => setIsCameraFullscreen((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs transition"
              >
                {isCameraFullscreen ? (
                  <>
                    <Minimize2 className="w-3.5 h-3.5" /> 戻る
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3.5 h-3.5" /> 全画面
                  </>
                )}
              </button>
            </div>
          </div>

          {/* ライブカメラビューポート */}
          <div
            className={`p-3 bg-slate-900/[0.06] dark:bg-black/35 flex flex-col items-center justify-center ${
              isCameraFullscreen ? 'flex-1' : ''
            }`}
          >
            <div
              className={
                aspectRatio === '16:9'
                  ? `${
                      isCameraFullscreen ? 'max-w-[960px]' : 'max-w-[780px]'
                    } w-full aspect-video relative rounded-xl overflow-hidden bg-zinc-950 border border-zinc-300 dark:border-zinc-700 shadow-inner`
                  : `${
                      isCameraFullscreen
                        ? 'h-[68vh] min-h-[400px] max-h-[680px]'
                        : 'h-[56vh] min-h-[380px] max-h-[620px]'
                    } aspect-[9/16] relative rounded-xl overflow-hidden bg-zinc-950 border border-zinc-300 dark:border-zinc-700 shadow-inner`
              }
            >
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className={`w-full h-full object-cover ${
                  facingMode === 'user' ? '-scale-x-100' : ''
                }`}
              />

              {/* 未起動 / エラー時の案内オーバーレイ */}
              {!isCameraRunning && (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-5 text-center bg-zinc-900/85 text-zinc-100 space-y-3">
                  <Video className="w-8 h-8 text-amber-400" />
                  {cameraError ? (
                    <>
                      <p className="text-xs sm:text-sm text-rose-200 max-w-sm leading-relaxed">
                        {cameraError}
                      </p>
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => void startCameraStream(facingMode)}
                          className="px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-800 hover:bg-zinc-700 text-zinc-100 transition"
                        >
                          再試行
                        </button>
                        <button
                          type="button"
                          onClick={() => setPracticeMode('cg')}
                          className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-500 text-zinc-950 hover:bg-amber-400 transition"
                        >
                          CGで練習に切り替える
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <p className="text-xs sm:text-sm text-zinc-200 max-w-sm leading-relaxed">
                        スマホのカメラ映像に三分割グリッドと「{cw.shortName}」の撮り方ガイドを重ねて、実際の景色を見ながら動きを練習できます。
                      </p>
                      <button
                        type="button"
                        disabled={isCameraStarting}
                        onClick={() => void startCameraStream(facingMode)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-amber-500 text-zinc-950 hover:bg-amber-400 disabled:opacity-50 transition"
                      >
                        <Video className="w-4 h-4" />
                        {isCameraStarting ? 'カメラ起動中...' : '実カメラを起動する'}
                      </button>
                    </>
                  )}
                </div>
              )}

              {/* 三分割グリッド */}
              {showGrid && (
                <div className="absolute inset-0 pointer-events-none z-10">
                  <div className="absolute inset-y-0 left-1/3 w-px bg-white/40" />
                  <div className="absolute inset-y-0 left-2/3 w-px bg-white/40" />
                  <div className="absolute inset-x-0 top-1/3 h-px bg-white/40" />
                  <div className="absolute inset-x-0 top-2/3 h-px bg-white/40" />
                </div>
              )}

              {/* 上部HUD：カット名・焦点距離・尺タイマーバー */}
              <div className="absolute top-2.5 inset-x-2.5 pointer-events-none z-20 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-black/60 backdrop-blur-sm text-white truncate">
                    {selectedShot.focalLength} / {selectedShot.shotSize}
                  </span>
                  <span className="px-2 py-0.5 rounded-md text-[11px] font-mono tabular-nums bg-black/60 backdrop-blur-sm text-amber-300 shrink-0">
                    残り {remainingSec.toFixed(1)}s / {selectedShot.durationSec.toFixed(1)}s
                  </span>
                </div>
                <div className="w-full h-1 bg-white/25 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-amber-400 transition-[width] duration-75"
                    style={{ width: `${Math.round(activeProgress * 100)}%` }}
                  />
                </div>
              </div>

              {/* 下部HUD：平易な撮り方ガイド */}
              <div className="absolute bottom-2.5 inset-x-2.5 pointer-events-none z-20">
                <div className="px-2.5 py-1.5 rounded-lg bg-black/65 backdrop-blur-sm text-[11px] sm:text-xs text-white leading-snug">
                  <span className="font-semibold text-amber-300 mr-1.5">
                    撮り方:
                  </span>
                  {cw.companionTip}
                </div>
              </div>
            </div>
          </div>

          {/* 下部タイマー操作バー */}
          <div className="px-4 py-2.5 border-t border-slate-900/[0.09] dark:border-white/[0.10] flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isTimelinePlaying}
                onClick={() => setIsTimerPlaying((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg font-medium bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90 disabled:opacity-45 disabled:cursor-not-allowed transition"
              >
                {isTimerPlaying && !isTimelinePlaying ? (
                  <Pause className="w-3.5 h-3.5" />
                ) : (
                  <Play className="w-3.5 h-3.5" />
                )}
                {isTimerPlaying && !isTimelinePlaying
                  ? '尺タイマー停止'
                  : '尺タイマー再生'}
              </button>
              <button
                type="button"
                onClick={() => setTimerProgress(0)}
                className="px-2.5 py-1 rounded-lg bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs transition"
              >
                0秒へ戻す
              </button>
            </div>
            <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
              映像はブラウザ内のみで表示され、サーバーへ送信されません
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
