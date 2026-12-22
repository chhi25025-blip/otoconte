import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Compass,
  Grid3x3,
  Loader2,
  MapPin,
  Search,
  Sun,
  X,
} from 'lucide-react';
import { FocalLengthOption } from '../types';
import {
  GoogleMapInstance,
  GoogleMapsEventListener,
  GoogleMarkerInstance,
  GoogleStreetViewPanoramaInstance,
  GoogleStreetViewServiceInstance,
  focalLengthToStreetViewZoom,
  geocodeSpotHybrid,
  getGoogleMapsApiKey,
  loadGoogleMapsJsApi,
} from '../utils/googleMapsHybrid';
import {
  azimuthDegToCardinal,
  buildSolarShootingHint,
  normalizeAzimuthDeg,
} from '../utils/solarCompass';

export interface LocationScoutApplyResult {
  lat: number;
  lng: number;
  headingDeg: number;
  areaLabel: string;
  loadOsmBuildings: boolean;
}

const QUICK_SCOUT_SPOTS = [
  '渋谷スクランブル交差点',
  '東京駅',
  '鎌倉 小町通り',
  '軽井沢高原教会',
] as const;

interface LocationScoutModalProps {
  isOpen: boolean;
  initialQuery: string;
  initialLat: number;
  initialLng: number;
  initialHeadingDeg: number;
  focalLength?: FocalLengthOption;
  customFocalMm?: number;
  dateStr: string;
  timeStr: string;
  lightingNote?: string;
  shotTitle: string;
  onClose: () => void;
  onApply: (result: LocationScoutApplyResult) => void;
}

export const LocationScoutModal: React.FC<LocationScoutModalProps> = ({
  isOpen,
  initialQuery,
  initialLat,
  initialLng,
  initialHeadingDeg,
  focalLength,
  customFocalMm,
  dateStr,
  timeStr,
  lightingNote,
  shotTitle,
  onClose,
  onApply,
}) => {
  const streetViewZoom = focalLengthToStreetViewZoom(
    focalLength,
    customFocalMm
  );
  const lensBadgeLabel =
    typeof customFocalMm === 'number'
      ? `${Math.round(customFocalMm)}mm相当`
      : `${focalLength || '35mm'}相当`;
  const apiKey = getGoogleMapsApiKey();
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const panoContainerRef = useRef<HTMLDivElement | null>(null);

  const mapRef = useRef<GoogleMapInstance | null>(null);
  const markerRef = useRef<GoogleMarkerInstance | null>(null);
  const panoRef = useRef<GoogleStreetViewPanoramaInstance | null>(null);
  const svServiceRef = useRef<GoogleStreetViewServiceInstance | null>(null);
  const listenersRef = useRef<GoogleMapsEventListener[]>([]);
  const ignoreNextPanoPosRef = useRef(false);

  const [query, setQuery] = useState(initialQuery);
  const [areaLabel, setAreaLabel] = useState(initialQuery || '選択地点');
  const [lat, setLat] = useState(initialLat);
  const [lng, setLng] = useState(initialLng);
  const [headingDeg, setHeadingDeg] = useState(() =>
    Math.round(normalizeAzimuthDeg(initialHeadingDeg))
  );
  const [mapType, setMapType] = useState<'roadmap' | 'hybrid'>('hybrid');
  const [showGrid, setShowGrid] = useState(true);
  const [loadOsmBuildings, setLoadOsmBuildings] = useState(true);

  const [loadingMaps, setLoadingMaps] = useState(false);
  const [searching, setSearching] = useState(false);
  const [mapsError, setMapsError] = useState<string | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [hasPanorama, setHasPanorama] = useState(true);

  useEffect(() => {
    if (!isOpen) return;
    setQuery(initialQuery);
    setAreaLabel(initialQuery || '選択地点');
    setLat(initialLat);
    setLng(initialLng);
    setHeadingDeg(Math.round(normalizeAzimuthDeg(initialHeadingDeg)));
    setSearchError(null);
    setMapsError(null);
    setHasPanorama(true);
  }, [isOpen, initialQuery, initialLat, initialLng, initialHeadingDeg]);

  const movePanoramaToLocation = (
    targetLat: number,
    targetLng: number,
    keepHeading?: number
  ) => {
    const svService = svServiceRef.current;
    const pano = panoRef.current;
    if (!svService || !pano) return;

    svService.getPanorama(
      {
        location: { lat: targetLat, lng: targetLng },
        radius: 120,
        preference: 'nearest',
      },
      (data, status) => {
        const foundLoc = data?.location?.latLng;
        if (status === 'OK' && foundLoc) {
          setHasPanorama(true);
          ignoreNextPanoPosRef.current = true;
          pano.setPosition({ lat: foundLoc.lat(), lng: foundLoc.lng() });
          if (typeof keepHeading === 'number') {
            pano.setPov({ heading: keepHeading, pitch: 4 });
          }
          pano.setVisible(true);
        } else {
          setHasPanorama(false);
          pano.setVisible(false);
        }
      }
    );
  };

  useEffect(() => {
    if (!isOpen) return;
    if (!apiKey) {
      setMapsError(
        'VITE_GOOGLE_MAPS_API_KEY が未設定です。.env.local に設定してサーバーを再起動してください。'
      );
      return;
    }

    let cancelled = false;
    setLoadingMaps(true);
    setMapsError(null);

    void loadGoogleMapsJsApi(apiKey).then((g) => {
      if (cancelled) return;
      setLoadingMaps(false);

      const mapEl = mapContainerRef.current;
      const panoEl = panoContainerRef.current;
      const MapCtor = g?.maps?.Map;
      const MarkerCtor = g?.maps?.Marker;
      const PanoCtor = g?.maps?.StreetViewPanorama;
      const SvServiceCtor = g?.maps?.StreetViewService;

      if (!mapEl || !panoEl || !MapCtor || !MarkerCtor || !PanoCtor || !SvServiceCtor) {
        setMapsError(
          'Googleマップの読み込みに失敗しました。APIキーの有効化設定（Maps JavaScript API）とウェブサイト制限をご確認ください。'
        );
        return;
      }

      const startPos = { lat: initialLat, lng: initialLng };
      const map = new MapCtor(mapEl, {
        center: startPos,
        zoom: 17,
        mapTypeId: mapType,
        streetViewControl: true,
        mapTypeControl: false,
        fullscreenControl: false,
      });
      const marker = new MarkerCtor({
        map,
        position: startPos,
        draggable: true,
        title: '立ち位置（ドラッグまたはマップクリックで移動）',
      });
      const pano = new PanoCtor(panoEl, {
        position: startPos,
        pov: { heading: normalizeAzimuthDeg(initialHeadingDeg), pitch: 4 },
        zoom: streetViewZoom,
        addressControl: false,
        fullscreenControl: false,
      });
      const svService = new SvServiceCtor();

      map.setStreetView(pano);
      mapRef.current = map;
      markerRef.current = marker;
      panoRef.current = pano;
      svServiceRef.current = svService;

      const listeners: GoogleMapsEventListener[] = [];

      listeners.push(
        map.addListener('click', (ev) => {
          const clicked = ev?.latLng;
          if (!clicked) return;
          const nextLat = clicked.lat();
          const nextLng = clicked.lng();
          marker.setPosition({ lat: nextLat, lng: nextLng });
          setLat(nextLat);
          setLng(nextLng);
          movePanoramaToLocation(nextLat, nextLng);
        })
      );

      listeners.push(
        marker.addListener('dragend', () => {
          const pos = marker.getPosition();
          if (!pos) return;
          const nextLat = pos.lat();
          const nextLng = pos.lng();
          setLat(nextLat);
          setLng(nextLng);
          movePanoramaToLocation(nextLat, nextLng);
        })
      );

      listeners.push(
        pano.addListener('pov_changed', () => {
          const pov = pano.getPov();
          if (pov && Number.isFinite(pov.heading)) {
            setHeadingDeg(Math.round(normalizeAzimuthDeg(pov.heading)));
          }
        })
      );

      listeners.push(
        pano.addListener('position_changed', () => {
          if (ignoreNextPanoPosRef.current) {
            ignoreNextPanoPosRef.current = false;
            return;
          }
          const pos = pano.getPosition();
          if (!pos) return;
          const nextLat = pos.lat();
          const nextLng = pos.lng();
          setHasPanorama(true);
          setLat(nextLat);
          setLng(nextLng);
          marker.setPosition({ lat: nextLat, lng: nextLng });
          map.setCenter({ lat: nextLat, lng: nextLng });
        })
      );

      listenersRef.current = listeners;
      movePanoramaToLocation(
        initialLat,
        initialLng,
        normalizeAzimuthDeg(initialHeadingDeg)
      );
    });

    return () => {
      cancelled = true;
      for (const l of listenersRef.current) {
        try {
          l.remove();
        } catch {
          // 既に破棄済みなら無視
        }
      }
      listenersRef.current = [];
      mapRef.current?.setStreetView(null);
      mapRef.current = null;
      markerRef.current = null;
      panoRef.current = null;
      svServiceRef.current = null;
    };
  }, [isOpen, apiKey]);

  useEffect(() => {
    mapRef.current?.setMapTypeId(mapType);
  }, [mapType]);

  useEffect(() => {
    panoRef.current?.setZoom(streetViewZoom);
  }, [streetViewZoom]);

  const handleSearch = async (overrideQuery?: string) => {
    const trimmed = (overrideQuery ?? query).trim();
    if (!trimmed) {
      setSearchError('スポット名・住所を入力してください。');
      return;
    }
    setQuery(trimmed);
    setSearching(true);
    setSearchError(null);
    const res = await geocodeSpotHybrid(trimmed);
    setSearching(false);
    if (!res.coords) {
      setSearchError(res.error || '場所が見つかりませんでした。');
      return;
    }
    const nextLat = res.coords.lat;
    const nextLng = res.coords.lng;
    setLat(nextLat);
    setLng(nextLng);
    setAreaLabel(res.coords.displayName || trimmed);
    mapRef.current?.setCenter({ lat: nextLat, lng: nextLng });
    markerRef.current?.setPosition({ lat: nextLat, lng: nextLng });
    movePanoramaToLocation(nextLat, nextLng);
  };

  const solarHint = useMemo(
    () =>
      buildSolarShootingHint({
        dateStr,
        timeStr,
        lat,
        lng,
        areaLabel,
        facingAzimuthDeg: headingDeg,
        lightingNote,
      }),
    [dateStr, timeStr, lat, lng, areaLabel, headingDeg, lightingNote]
  );

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const modalContent = (
    <div
      className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="ロケハンマップ"
    >
      <div className="bg-white dark:bg-[#181a20] border border-zinc-200 dark:border-zinc-800 rounded-2xl shadow-2xl w-full max-w-6xl h-[92vh] max-h-[820px] flex flex-col overflow-hidden">
        {/* ヘッダー */}
        <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex flex-col gap-2.5 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <MapPin className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                ロケハンマップ：立ち位置と方角を決める
              </h2>
              <span className="hidden sm:inline text-xs text-zinc-500 dark:text-zinc-400 truncate">
                · {shotTitle}
              </span>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition shrink-0"
              aria-label="閉じる"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 flex-1 min-w-[200px]">
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleSearch();
                  }
                }}
                placeholder="場所を検索（例: ハルニレテラス / 軽井沢高原教会）"
                className="flex-1 min-w-0 px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-emerald-500"
              />
              <button
                type="button"
                disabled={searching}
                onClick={() => void handleSearch()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 dark:bg-zinc-100 hover:bg-zinc-700 dark:hover:bg-zinc-200 disabled:opacity-50 text-white dark:text-zinc-900 text-xs font-medium transition shrink-0"
              >
                {searching ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Search className="w-3.5 h-3.5" />
                )}
                検索して移動
              </button>
            </div>

            <div className="inline-flex items-center bg-zinc-100 dark:bg-zinc-800 p-0.5 rounded-lg border border-zinc-200 dark:border-zinc-700 shrink-0">
              <button
                type="button"
                onClick={() => setMapType('roadmap')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition ${
                  mapType === 'roadmap'
                    ? 'bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 shadow-xs'
                    : 'text-zinc-500 dark:text-zinc-400'
                }`}
              >
                地図
              </button>
              <button
                type="button"
                onClick={() => setMapType('hybrid')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition ${
                  mapType === 'hybrid'
                    ? 'bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 shadow-xs'
                    : 'text-zinc-500 dark:text-zinc-400'
                }`}
              >
                航空写真
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowGrid((v) => !v)}
              aria-pressed={showGrid}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition shrink-0 ${
                showGrid
                  ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900'
                  : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200'
              }`}
            >
              <Grid3x3 className="w-3.5 h-3.5" />
              三分割線
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] text-zinc-400">クイック移動:</span>
            {QUICK_SCOUT_SPOTS.map((spot) => (
              <button
                key={spot}
                type="button"
                onClick={() => void handleSearch(spot)}
                className="px-2 py-0.5 rounded-full bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-[10px] font-medium text-zinc-600 dark:text-zinc-300 transition"
              >
                {spot}
              </button>
            ))}
          </div>

          {searchError && (
            <p className="text-[11px] text-rose-600 dark:text-rose-400">
              {searchError}
            </p>
          )}
        </div>

        {/* メイン2ペイン */}
        <div className="flex-1 min-h-0 relative grid grid-cols-1 lg:grid-cols-2 bg-zinc-100 dark:bg-zinc-900">
          {(loadingMaps || mapsError) && (
            <div className="absolute inset-0 z-20 flex items-center justify-center bg-white/90 dark:bg-zinc-950/90 p-6 text-center">
              {loadingMaps ? (
                <div className="inline-flex items-center gap-2 text-sm text-zinc-600 dark:text-zinc-300">
                  <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
                  Googleマップを読み込み中...
                </div>
              ) : (
                <p className="text-sm text-rose-600 dark:text-rose-400 max-w-md leading-relaxed">
                  {mapsError}
                </p>
              )}
            </div>
          )}

          {/* 左：Google マップ */}
          <div className="relative min-h-[240px] border-b lg:border-b-0 lg:border-r border-zinc-200 dark:border-zinc-800">
            <div ref={mapContainerRef} className="w-full h-full" />
            <div className="absolute top-2.5 left-2.5 z-10 pointer-events-none">
              <span className="px-2 py-0.5 rounded bg-white/90 dark:bg-zinc-900/85 text-[11px] font-medium text-zinc-700 dark:text-zinc-200 border border-zinc-200 dark:border-zinc-700 shadow-xs">
                地図をクリック／ピン移動で立ち位置を指定
              </span>
            </div>
          </div>

          {/* 右：360° ストリートビュー */}
          <div className="relative min-h-[260px] bg-zinc-900">
            <div ref={panoContainerRef} className="w-full h-full" />

            {showGrid && hasPanorama && (
              <div className="absolute inset-0 z-10 pointer-events-none">
                <div className="absolute inset-y-0 left-1/3 w-px bg-white/45" />
                <div className="absolute inset-y-0 left-2/3 w-px bg-white/45" />
                <div className="absolute inset-x-0 top-1/3 h-px bg-white/45" />
                <div className="absolute inset-x-0 top-2/3 h-px bg-white/45" />
              </div>
            )}

            <div className="absolute top-2.5 left-2.5 z-10 pointer-events-none">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-950/75 text-white text-[11px] font-medium backdrop-blur-xs tabular-nums">
                <Compass className="w-3 h-3 text-amber-400" />
                {azimuthDegToCardinal(headingDeg)}向き ({headingDeg}°) · {lensBadgeLabel}
              </span>
            </div>

            {!hasPanorama && (
              <div className="absolute inset-0 z-10 flex items-center justify-center bg-zinc-900/90 p-5 text-center">
                <div className="space-y-1.5 max-w-xs">
                  <p className="text-xs font-medium text-zinc-100">
                    この地点の周囲（120m以内）にストリートビューがありませんでした
                  </p>
                  <p className="text-[11px] text-zinc-400 leading-relaxed">
                    地図上で近くの道路（青い線が出る場所）をクリックするか、このままピンの座標と方角だけ決定することもできます。
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* フッター：リアルタイム太陽判定＋反映ボタン */}
        <div
          className={`px-4 py-3 border-t flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5 shrink-0 ${
            solarHint.isMismatch
              ? 'bg-amber-50/90 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/60'
              : 'bg-zinc-50 dark:bg-zinc-900/70 border-zinc-200 dark:border-zinc-800'
          }`}
        >
          <div className="flex items-start gap-2 min-w-0 text-[11px] leading-relaxed">
            <Sun
              className={`w-4 h-4 mt-0.5 shrink-0 ${
                solarHint.isMismatch ? 'text-amber-600' : 'text-amber-500'
              }`}
            />
            <div className="min-w-0 space-y-0.5">
              <div className="font-semibold text-zinc-800 dark:text-zinc-100 tabular-nums">
                {solarHint.summary} ｜ {solarHint.relation.label}
              </div>
              <div className="text-zinc-600 dark:text-zinc-300">
                {solarHint.advice}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0 justify-end">
            <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-600 dark:text-zinc-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={loadOsmBuildings}
                onChange={(e) => setLoadOsmBuildings(e.target.checked)}
                className="accent-emerald-600 rounded"
              />
              この位置の建物3D（OSM）も読み込む
            </label>
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-700 transition"
            >
              キャンセル
            </button>
            <button
              type="button"
              onClick={() =>
                onApply({
                  lat,
                  lng,
                  headingDeg,
                  areaLabel,
                  loadOsmBuildings,
                })
              }
              className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition shadow-xs"
            >
              この位置・方角を反映
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined'
    ? createPortal(modalContent, document.body)
    : modalContent;
};
