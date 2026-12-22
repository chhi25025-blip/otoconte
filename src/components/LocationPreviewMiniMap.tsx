import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Compass,
  MapPin,
  Sun,
} from 'lucide-react';
import { PlannedShot, SpotPlanItem, TimeOfDay } from '../types';
import {
  GoogleMapInstance,
  GoogleMapsEventListener,
  GoogleMarkerInstance,
  GooglePolylineInstance,
  getGoogleMapsApiKey,
  loadGoogleMapsJsApi,
  offsetLatLngByBearing,
} from '../utils/googleMapsHybrid';
import {
  azimuthDegToCardinal,
  buildSolarShootingHint,
  inferSpotCoordinates,
  resolveEffectiveSolarTime,
} from '../utils/solarCompass';
import { resolveTimeOfDay } from '../utils/studio3dScene';

interface LocationPreviewMiniMapProps {
  shot: PlannedShot;
  projectTitle: string;
  locationTags?: string[];
  tripDate?: string;
  timeOfDay?: TimeOfDay;
  spots?: SpotPlanItem[];
  onUpdateLocation: (
    shotId: string,
    patch: {
      spotName?: string;
      spotLat?: number;
      spotLng?: number;
      facingAzimuthDeg?: number;
    }
  ) => void;
}

export const LocationPreviewMiniMap: React.FC<LocationPreviewMiniMapProps> = ({
  shot,
  projectTitle,
  locationTags,
  tripDate,
  timeOfDay,
  spots,
  onUpdateLocation,
}) => {
  const apiKey = getGoogleMapsApiKey();
  const mapElRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<GoogleMapInstance | null>(null);
  const markerRef = useRef<GoogleMarkerInstance | null>(null);
  const camLineRef = useRef<GooglePolylineInstance | null>(null);
  const camLeftRef = useRef<GooglePolylineInstance | null>(null);
  const camRightRef = useRef<GooglePolylineInstance | null>(null);
  const sunLineRef = useRef<GooglePolylineInstance | null>(null);
  const listenersRef = useRef<GoogleMapsEventListener[]>([]);

  const [isExpanded, setIsExpanded] = useState(false);
  const [mapType, setMapType] = useState<'roadmap' | 'hybrid'>('hybrid');
  const [mapsError, setMapsError] = useState<string | null>(null);
  const [fallbackDateStr] = useState(() => new Date().toISOString().slice(0, 10));

  const inferred = useMemo(
    () => inferSpotCoordinates(shot.spotName, projectTitle, spots),
    [shot.spotName, projectTitle, spots]
  );

  const activeLat =
    typeof shot.spotLat === 'number' ? shot.spotLat : inferred.lat;
  const activeLng =
    typeof shot.spotLng === 'number' ? shot.spotLng : inferred.lng;
  const areaLabel = shot.spotName || inferred.areaLabel;

  const effectiveTimeOfDay = resolveTimeOfDay(
    timeOfDay,
    locationTags,
    shot.spotTime
  );
  const effectiveTimeStr = resolveEffectiveSolarTime(
    shot.spotTime,
    effectiveTimeOfDay
  );
  const effectiveDateStr = tripDate || fallbackDateStr;

  const solarHint = useMemo(
    () =>
      buildSolarShootingHint({
        dateStr: effectiveDateStr,
        timeStr: effectiveTimeStr,
        lat: activeLat,
        lng: activeLng,
        areaLabel,
        facingAzimuthDeg: shot.facingAzimuthDeg,
        lightingNote: shot.lightingNote,
      }),
    [
      effectiveDateStr,
      effectiveTimeStr,
      activeLat,
      activeLng,
      areaLabel,
      shot.facingAzimuthDeg,
      shot.lightingNote,
    ]
  );

  const cameraHeadingDeg =
    typeof shot.facingAzimuthDeg === 'number'
      ? shot.facingAzimuthDeg
      : Math.round(solarHint.solar.azimuthDeg);

  useEffect(() => {
    if (!isExpanded || !apiKey) return;
    let cancelled = false;

    void loadGoogleMapsJsApi(apiKey).then((g) => {
      if (cancelled) return;
      const el = mapElRef.current;
      const MapCtor = g?.maps?.Map;
      const MarkerCtor = g?.maps?.Marker;
      const PolyCtor = g?.maps?.Polyline;
      if (!el || !MapCtor || !MarkerCtor || !PolyCtor) {
        setMapsError(
          'ミニマップを読み込めませんでした（Maps JavaScript API設定をご確認ください）。'
        );
        return;
      }
      setMapsError(null);

      const center = { lat: activeLat, lng: activeLng };
      const map = new MapCtor(el, {
        center,
        zoom: 17,
        mapTypeId: mapType,
        streetViewControl: false,
        mapTypeControl: false,
        fullscreenControl: false,
      });
      const marker = new MarkerCtor({
        map,
        position: center,
        draggable: true,
        title: '立ち位置（クリックまたはドラッグで移動）',
      });
      const camLine = new PolyCtor({
        map,
        path: [center, offsetLatLngByBearing(activeLat, activeLng, cameraHeadingDeg, 45)],
        strokeColor: '#2563eb',
        strokeOpacity: 0.95,
        strokeWeight: 4,
        clickable: false,
      });
      const camLeft = new PolyCtor({
        map,
        path: [center, offsetLatLngByBearing(activeLat, activeLng, cameraHeadingDeg - 25, 38)],
        strokeColor: '#3b82f6',
        strokeOpacity: 0.45,
        strokeWeight: 2,
        clickable: false,
      });
      const camRight = new PolyCtor({
        map,
        path: [center, offsetLatLngByBearing(activeLat, activeLng, cameraHeadingDeg + 25, 38)],
        strokeColor: '#3b82f6',
        strokeOpacity: 0.45,
        strokeWeight: 2,
        clickable: false,
      });
      const sunLine = new PolyCtor({
        map,
        path:
          solarHint.solar.altitudeDeg > 0
            ? [
                center,
                offsetLatLngByBearing(
                  activeLat,
                  activeLng,
                  solarHint.solar.azimuthDeg,
                  55
                ),
              ]
            : [],
        strokeColor: '#f59e0b',
        strokeOpacity: 0.9,
        strokeWeight: 3,
        clickable: false,
      });

      mapRef.current = map;
      markerRef.current = marker;
      camLineRef.current = camLine;
      camLeftRef.current = camLeft;
      camRightRef.current = camRight;
      sunLineRef.current = sunLine;

      const listeners: GoogleMapsEventListener[] = [];
      listeners.push(
        map.addListener('click', (ev) => {
          const clicked = ev?.latLng;
          if (!clicked) return;
          onUpdateLocation(shot.id, {
            spotLat: clicked.lat(),
            spotLng: clicked.lng(),
          });
        })
      );
      listeners.push(
        marker.addListener('dragend', () => {
          const pos = marker.getPosition();
          if (!pos) return;
          onUpdateLocation(shot.id, {
            spotLat: pos.lat(),
            spotLng: pos.lng(),
          });
        })
      );
      listenersRef.current = listeners;
    });

    return () => {
      cancelled = true;
      for (const l of listenersRef.current) {
        try {
          l.remove();
        } catch {
          // 既に解除済みなら無視
        }
      }
      listenersRef.current = [];
      camLineRef.current?.setMap(null);
      camLeftRef.current?.setMap(null);
      camRightRef.current?.setMap(null);
      sunLineRef.current?.setMap(null);
      mapRef.current = null;
      markerRef.current = null;
      camLineRef.current = null;
      camLeftRef.current = null;
      camRightRef.current = null;
      sunLineRef.current = null;
    };
  }, [isExpanded, apiKey, shot.id]);

  // 座標・方角・太陽・マップ種別の更新を既存マップに反映
  useEffect(() => {
    mapRef.current?.setMapTypeId(mapType);
  }, [mapType]);

  useEffect(() => {
    const center = { lat: activeLat, lng: activeLng };
    mapRef.current?.setCenter(center);
    markerRef.current?.setPosition(center);
    camLineRef.current?.setPath([
      center,
      offsetLatLngByBearing(activeLat, activeLng, cameraHeadingDeg, 45),
    ]);
    camLeftRef.current?.setPath([
      center,
      offsetLatLngByBearing(activeLat, activeLng, cameraHeadingDeg - 25, 38),
    ]);
    camRightRef.current?.setPath([
      center,
      offsetLatLngByBearing(activeLat, activeLng, cameraHeadingDeg + 25, 38),
    ]);
    sunLineRef.current?.setPath(
      solarHint.solar.altitudeDeg > 0
        ? [
            center,
            offsetLatLngByBearing(
              activeLat,
              activeLng,
              solarHint.solar.azimuthDeg,
              55
            ),
          ]
        : []
    );
  }, [
    activeLat,
    activeLng,
    cameraHeadingDeg,
    solarHint.solar.altitudeDeg,
    solarHint.solar.azimuthDeg,
  ]);

  return (
    <div className="bg-white/55 dark:bg-white/[0.06] backdrop-blur-xl border border-slate-900/[0.11] dark:border-white/[0.12] ring-1 ring-inset ring-white/75 dark:ring-0 rounded-2xl overflow-hidden shadow-sm">
      <div
        role="button"
        tabIndex={0}
        onClick={() => setIsExpanded((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setIsExpanded((v) => !v);
          }
        }}
        className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 cursor-pointer hover:bg-white/60 dark:hover:bg-zinc-800/40 transition select-none"
      >
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <MapPin className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 shrink-0">
            現在地・方角マップ
          </span>
          <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-900/[0.07] dark:bg-white/[0.10] text-zinc-700 dark:text-zinc-200 border border-slate-900/[0.09] dark:border-white/[0.12] truncate tabular-nums">
            {areaLabel} · カメラ {azimuthDegToCardinal(cameraHeadingDeg)} ({Math.round(cameraHeadingDeg)}°) ·{' '}
            {solarHint.solar.altitudeDeg > 0
              ? `太陽 ${solarHint.sunCardinal}`
              : '日没後'}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {isExpanded && (
            <div
              className="inline-flex items-center bg-slate-900/[0.06] dark:bg-white/[0.08] p-0.5 rounded-lg border border-slate-900/[0.12] dark:border-white/[0.14]"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => setMapType('roadmap')}
                className={`px-2 py-0.5 rounded-md text-[10px] font-medium transition ${
                  mapType === 'roadmap'
                    ? 'bg-white/95 dark:bg-white/[0.18] text-zinc-900 dark:text-white shadow-xs ring-1 ring-slate-900/[0.10] dark:ring-0'
                    : 'text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white'
                }`}
              >
                地図
              </button>
              <button
                type="button"
                onClick={() => setMapType('hybrid')}
                className={`px-2 py-0.5 rounded-md text-[10px] font-medium transition ${
                  mapType === 'hybrid'
                    ? 'bg-white/95 dark:bg-white/[0.18] text-zinc-900 dark:text-white shadow-xs ring-1 ring-slate-900/[0.10] dark:ring-0'
                    : 'text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white'
                }`}
              >
                航空写真
              </button>
            </div>
          )}
          <span
            className="p-1 rounded-md text-zinc-500"
            aria-label={isExpanded ? 'マップを折りたたむ' : 'マップを展開'}
          >
            {isExpanded ? (
              <ChevronUp className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )}
          </span>
        </div>
      </div>

      {isExpanded && (
        <div className="border-t border-zinc-200/70 dark:border-zinc-800/80">
          <div className="relative h-[200px] bg-zinc-100 dark:bg-zinc-900">
            {!apiKey ? (
              <div className="absolute inset-0 flex items-center justify-center p-4 text-center text-xs text-zinc-500 dark:text-zinc-400">
                VITE_GOOGLE_MAPS_API_KEY を設定すると現在地・方角ミニマップが表示されます。
              </div>
            ) : mapsError ? (
              <div className="absolute inset-0 flex items-center justify-center p-4 text-center text-xs text-rose-600 dark:text-rose-400">
                {mapsError}
              </div>
            ) : (
              <div ref={mapElRef} className="w-full h-full" />
            )}
          </div>

          <div className="px-3.5 py-1.5 bg-white/45 dark:bg-white/[0.04] border-t border-slate-900/[0.09] dark:border-white/[0.10] flex flex-wrap items-center justify-between gap-2 text-[10px] text-zinc-600 dark:text-zinc-300">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1">
                <span className="w-3 h-0.5 bg-blue-600 inline-block rounded" />
                <Compass className="w-3 h-3 text-blue-600" />
                カメラ向き（クリックでピン移動）
              </span>
              {solarHint.solar.altitudeDeg > 0 && (
                <span className="inline-flex items-center gap-1">
                  <span className="w-3 h-0.5 bg-amber-500 inline-block rounded" />
                  <Sun className="w-3 h-3 text-amber-500" />
                  太陽の方向（{solarHint.sunCardinal}）
                </span>
              )}
            </div>
            <span className="font-mono tabular-nums text-zinc-400">
              {activeLat.toFixed(5)}, {activeLng.toFixed(5)}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
