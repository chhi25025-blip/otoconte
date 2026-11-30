import { SpotPlanItem, SpotWeight } from '../types';

export interface ParsedTabitomoTrip {
  title: string;
  startDate: string;
  endDate?: string;
  style?: string;
  memo?: string;
  members: string[];
  spots: SpotPlanItem[];
  inferredLocationTags: string[];
  inferredSubject: string;
}

export interface SolarLightingAnalysis {
  altitudeDeg: number;
  azimuthDeg: number;
  sunsetTime: string;
  goldenHourStart: string;
  magicHourEnd: string;
  phaseLabel: string;
  lightingAdvice: string;
  recommendedPeakWindow: string;
}

/**
 * 日付・時刻・緯度・経度から太陽高度・日没時刻・ゴールデンアワーを計算する（完全オフライン数式）
 */
export function analyzeSolarLighting(
  dateStr: string,
  timeStr: string,
  lat = 36.3575,
  lng = 138.6358
): SolarLightingAnalysis {
  // 日付から通日 (Day of Year: 1〜365) を算出
  const parts = dateStr.split('-').map(Number);
  const year = parts[0] || 2026;
  const month = parts[1] || 11;
  const day = parts[2] || 30;
  const dateObj = new Date(year, month - 1, day);
  const startOfYear = new Date(year, 0, 0);
  const dayOfYear = Math.floor((dateObj.getTime() - startOfYear.getTime()) / (1000 * 60 * 60 * 24));

  const [hh, mm] = (timeStr || '14:00').split(':').map((n) => parseInt(n, 10) || 0);
  const decimalHours = hh + mm / 60;

  // 太陽赤緯 delta (rad)
  const rad = Math.PI / 180;
  const deg = 180 / Math.PI;
  const gamma = ((2 * Math.PI) / 365) * (dayOfYear - 1 + (decimalHours - 12) / 24);
  const eqTime =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(gamma) -
      0.032077 * Math.sin(gamma) -
      0.014615 * Math.cos(2 * gamma) -
      0.040849 * Math.sin(2 * gamma));
  const decl =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma);

  // 日本標準時 (UTC+9, 基準経度135度) での太陽時角
  const timeOffsetMin = eqTime + 4 * (lng - 135);
  const trueSolarTimeMin = decimalHours * 60 + timeOffsetMin;
  const hourAngleRad = ((trueSolarTimeMin / 4) - 180) * rad;

  const latRad = lat * rad;
  const sinAlt =
    Math.sin(latRad) * Math.sin(decl) +
    Math.cos(latRad) * Math.cos(decl) * Math.cos(hourAngleRad);
  const altitudeDeg = Math.asin(Math.max(-1, Math.min(1, sinAlt))) * deg;

  // 方位角（概算：北=0, 東=90, 南=180, 西=270）
  const cosAz =
    (Math.sin(decl) - Math.sin(latRad) * sinAlt) /
    (Math.cos(latRad) * Math.cos(Math.asin(Math.max(-1, Math.min(1, sinAlt)))) + 1e-6);
  let azimuthDeg = Math.acos(Math.max(-1, Math.min(1, cosAz))) * deg;
  if (hourAngleRad > 0) {
    azimuthDeg = 360 - azimuthDeg;
  }

  // 日没時刻の算出（太陽高度 -0.833度）
  const cosSunsetHA =
    (Math.sin(-0.833 * rad) - Math.sin(latRad) * Math.sin(decl)) /
    (Math.cos(latRad) * Math.cos(decl));
  const clampedCos = Math.max(-0.99, Math.min(0.99, cosSunsetHA));
  const sunsetHAMin = Math.acos(clampedCos) * deg * 4;
  const sunsetLocalMin = 720 + sunsetHAMin - timeOffsetMin;

  const formatMin = (m: number) => {
    const total = Math.max(0, Math.min(23 * 60 + 59, Math.round(m)));
    const h = Math.floor(total / 60);
    const min = total % 60;
    return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
  };

  const sunsetTime = formatMin(sunsetLocalMin);
  const goldenHourStart = formatMin(sunsetLocalMin - 55);
  const magicHourEnd = formatMin(sunsetLocalMin + 25);
  const recommendedPeakWindow = `${goldenHourStart}〜${sunsetTime}`;

  let phaseLabel = '日中の順光・トップライト';
  let lightingAdvice = '光が上から当たる時間帯。木漏れ日や建物の影のコントラスト、または日陰側から明るい奥を撮ると立体的になります。';

  if (decimalHours < 9.5 && altitudeDeg > 0) {
    phaseLabel = '朝の斜光（クリアな空気）';
    lightingAdvice = '東側からの柔らかい斜光。空気の澄んだ全景パンや、朝の光が差し込む導入カットに最適です。';
  } else if (altitudeDeg <= 18 && altitudeDeg > 2) {
    phaseLabel = 'ゴールデンアワー（西日・斜光）';
    lightingAdvice = `西側からドラマチックな光が入る時間帯（日没 ${sunsetTime} 頃）。半逆光〜逆光で髪の輪郭を光らせるピークカットが最高に映えます。`;
  } else if (altitudeDeg <= 2 && altitudeDeg >= -6) {
    phaseLabel = 'マジックアワー（夕暮れ・薄明）';
    lightingAdvice = '空のグラデーションとシルエットが最も美しく出る時間帯。ピークの逆光シルエットや余韻（アウトロ）の引き画に最適です。';
  } else if (altitudeDeg < -6) {
    phaseLabel = 'ブルーアワー・夜間';
    lightingAdvice = '街灯や室内光・車のライトを活かした玉ボケ（開放F値）や、情緒的な夜カットに向いています。';
  }

  return {
    altitudeDeg: Math.round(altitudeDeg * 10) / 10,
    azimuthDeg: Math.round(azimuthDeg),
    sunsetTime,
    goldenHourStart,
    magicHourEnd,
    phaseLabel,
    lightingAdvice,
    recommendedPeakWindow,
  };
}

/**
 * URLまたはBase64文字列からタビトモの旅行データをデコードする
 */
export function parseTabitomoShareInput(input: string): ParsedTabitomoTrip | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  let b64 = trimmed;
  const match = trimmed.match(/[?&]tripShare=([^&#\s]+)/);
  if (match && match[1]) {
    b64 = decodeURIComponent(match[1]);
  }

  // URL-safe base64 to standard base64
  let normalized = b64.replace(/-/g, '+').replace(/_/g, '/');
  while (normalized.length % 4 !== 0) {
    normalized += '=';
  }

  try {
    const binaryStr = atob(normalized);
    const bytes = new Uint8Array(binaryStr.length);
    for (let i = 0; i < binaryStr.length; i++) {
      bytes[i] = binaryStr.charCodeAt(i);
    }
    const jsonStr = new TextDecoder('utf-8').decode(bytes);
    const raw = JSON.parse(jsonStr);

    if (!raw || typeof raw !== 'object') return null;

    const title = raw.t || 'タビトモ連携プロジェクト';
    const startDate = raw.d || '2026-11-30';
    const endDate = raw.ed || startDate;
    const style = raw.s || 'drive';
    const memo = raw.m || '';
    const members: string[] = Array.isArray(raw.wm) ? raw.wm : [];
    const items: any[] = Array.isArray(raw.it) ? raw.it : [];

    // スポットごとの重み付け初期値（食事系はskip/bridge、自然・景色・夕方はmain）
    const spots: SpotPlanItem[] = items.map((item, idx) => {
      const name = String(item.n || `スポット${idx + 1}`);
      const category = String(item.c || '観光名所');
      const arrivalTime = String(item.t || '12:00');
      const stayMinutes = Number(item.sm) || 45;
      const day = Number(item.d) || 1;
      const transport = item.tm || 'car';
      const lat = typeof item.lat === 'number' ? item.lat : 36.3575;
      const lng = typeof item.lng === 'number' ? item.lng : 138.6358;
      const itemMemo = String(item.m || '');

      const solar = analyzeSolarLighting(startDate, arrivalTime, lat, lng);

      // 食事や買い物メインのスポットは自動で「つなぎ」または「スキップ」推奨にして撮影疲れを防ぐ
      let weight: SpotWeight = 'main';
      if (/蕎麦|ランチ|亭|レストラン|グルメ|カフェ/.test(name + itemMemo)) {
        weight = 'bridge';
      } else if (/アウトレット|ショッピング|モール/.test(name + itemMemo)) {
        weight = 'skip';
      }

      return {
        id: `spot-${idx + 1}`,
        name,
        category,
        arrivalTime,
        stayMinutes,
        day,
        transport,
        lat,
        lng,
        memo: itemMemo,
        weight,
        lightingSummary: `${solar.phaseLabel}（太陽高度 ${solar.altitudeDeg}°）`,
        recommendedPeakWindow: solar.recommendedPeakWindow,
      };
    });

    // 場所タグの自動推論
    const tagSet = new Set<string>();
    const combinedText = `${title} ${memo} ${spots.map((s) => `${s.name} ${s.category} ${s.memo}`).join(' ')}`;

    if (style === 'drive' || spots.some((s) => s.transport === 'car')) tagSet.add('ドライブ');
    if (/滝|渓谷|白糸|清流|川/.test(combinedText)) tagSet.add('滝・渓谷');
    if (/軽井沢|白馬|立山|高原|山|森|自然/.test(combinedText)) tagSet.add('山・高原');
    if (/海|浜|ビーチ|海岸|島/.test(combinedText)) tagSet.add('海');
    if (/教会|神社|寺|大社|参道/.test(combinedText)) tagSet.add('神社・お寺');
    if (/珈琲|カフェ|テラス|パン/.test(combinedText)) tagSet.add('カフェ・室内');
    if (/銀座|通り|街|商店街|散策/.test(combinedText)) tagSet.add('街');
    if (tagSet.size === 0) tagSet.add('山・高原');

    // メンバー数から被写体を推論
    let inferredSubject = '恋人・パートナー';
    if (members.length >= 3) {
      inferredSubject = '友達';
    } else if (members.length === 1) {
      inferredSubject = '自分';
    }

    return {
      title,
      startDate,
      endDate,
      style,
      memo,
      members,
      spots,
      inferredLocationTags: Array.from(tagSet),
      inferredSubject,
    };
  } catch {
    return null;
  }
}

/**
 * デモ用：先ほど共有された「軽井沢ドライブ旅行」のタビトモURL
 */
export const SAMPLE_TABITOMO_SHARE_URL =
  'https://tabinotomo.vercel.app/?tripShare=eyJ0Ijoi6Lu95LqV5rKi44OJ44Op44Kk44OW5peF6KGMIiwiZCI6IjIwMjYtMTEtMzAiLCJlZCI6IjIwMjYtMTItMDEiLCJzZCI6MiwicyI6ImRyaXZlIiwibSI6IuebrueahOWcsOOCkuaknOe0ouOBl-OBpuOCueODneODg-ODiOOCkui_veWKoOOBl-OBvuOBl-OCh-OBhiDwn4y_Iiwic3AiOnsibiI6IuiHquWuheODu-WHuueZuuWcsCIsInQiOiIwODozMCIsIm0iOiLpm4blkIjjg7vlh7rnmboiLCJsYXQiOjM1LjY4MTIsImxuZyI6MTM5Ljc2NzF9LCJpdCI6W3sibiI6IuODj-ODq-ODi-ODrOODhuODqeOCuSIsImMiOiLoprPlhYnlkI3miYAiLCJpYyI6IvCfk40iLCJsYXQiOjM2LjM1NzUsImxuZyI6MTM4LjYzNTgsInQiOiIxMDowMCIsInNtIjo0NSwibSI6Iua4hea1geayv-OBhOOBruOCpuODg-ODieODh-ODg-OCreOCkuaVo-etluOBl-OAgeS4uOWxseePiOeQsuOBp-a4qeOBi-OBhOOCs-ODvOODkuODvOOCkuODhuOCpOOCr-OCouOCpuODiCIsImQiOjEsInRtIjoiY2FyIiwidG1pbiI6MjAsImd1cmwiOm51bGx9LHsibiI6Iui7veS6leayoumrmOWOn-aVmeS8miIsImMiOiLoh6rnhLYiLCJpYyI6IvCfjLIiLCJsYXQiOjM2LjM1NzUsImxuZyI6MTM4LjYzNTgsInQiOiIxMTozMCIsInNtIjo0NSwibSI6IuajruOBruS4reOBq-S9h-OCgOattOWPsuOBguOCi-acqOmAoOaVmeS8muOCkuimi-WtpuOAgemdmeWvguOBqumbsOWbsuawl-OCkuWRs-OCj-OBhiIsImQiOjEsInRtIjoiY2FyIiwidG1pbiI6NSwiZ3VybCI6bnVsbH0seyJuIjoi5bed5LiK5bq1IOi7veS6leayouacrOW6lyIsImMiOiLoh6rnhLYiLCJpYyI6IvCfjLIiLCJsYXQiOjM2LjM1NzUsImxuZyI6MTM4LjYzNTgsInQiOiIxMjozMCIsInNtIjo0NSwibSI6IuihjOWIl-OBrue1tuOBiOOBquOBhOWQjeW6l-OBp-OAgeOBk-OBoOOCj-OCiuOBruOBj-OCi-OBv-OBoOOCjOOBm-OBhOOCjeiVjum6puOCkuWgquiDvSIsImQiOjEsInRtIjoiY2FyIiwidG1pbiI6MjAsImd1cmwiOm51bGx9LHsibiI6IuaXp-i7veS6leayoumKgOW6p-mAmuOCiiIsImMiOiLmlaPnrZYiLCJpYyI6IvCfmrYiLCJsYXQiOjM1LjY3MTksImxuZyI6MTM5Ljc2NDgsInQiOiIxNDozMCIsInNtIjo0NSwibSI6IuattOWPsuOBguOCi-WVhuW6l-ihl-OCkuaVo-etluOBl-OAgeODluODqeODs-OCuOOCp-a1hemHjuWxi-OBruODkeODs-OChOODn-OCq-ODieePiOeQsuOBruODouOCq-OCveODleODiOOCkualveOBl-OCgCIsImQiOjEsInRtIjoid2FsayIsInRtaW4iOjEwLCJndXJsIjpudWxsfSx7Im4iOiLnmb3ns7jjga7mu50iLCJjIjoi6Ieq54S2IiwiaWMiOiLwn4yyIiwibGF0IjozNi40MTcyLCJsbmciOjEzOC42MDE1LCJ0IjoiMDk6MzAiLCJzbSI6NDUsIm0iOiLmub7mm7LjgZfjgZ_lsqnlo4HjgYvjgonmuafjgY3msLTjgYznmb3ns7jjga7jgojjgYbjgavmtYHjgozokL3jgaHjgovnpZ7np5jnmoTjgarntbbmma_jgpLpkZHos54iLCJkIjoyLCJ0bSI6ImNhciIsInRtaW4iOjIwLCJndXJsIjpudWxsfSx7Im4iOiLmmI7msrvkuq0g6Lu95LqV5rKi5bqXIiwiYyI6Iuims-WFieWQjeaJgCIsImljIjoi8J-TjSIsImxhdCI6MzYuMzU3NSwibG5nIjoxMzguNjM1OCwidCI6IjEyOjAwIiwic20iOjQ1LCJtIjoi6Lu95LqV5rKi44O744OX44Oq44Oz44K544K344On44OD44OU44Oz44Kw44OX44Op44K25YaF44Gu44Os44K544OI44Op44Oz44Gn5ZCN54mp44K944O844K544GL44Gk5Li844KS5aCq6IO9IiwiZCI6MiwidG0iOiJjYXIiLCJ0bWluIjoyNSwiZ3VybCI6bnVsbH0seyJuIjoi6Lu95LqV5rKi44O744OX44Oq44Oz44K544K344On44OD44OU44Oz44Kw44OX44Op44K2IiwiYyI6Iuims-WFieWQjeaJgCIsImljIjoi8J-TjSIsImxhdCI6MzYuMzU3NSwibG5nIjoxMzguNjM1OCwidCI6IjEzOjMwIiwic20iOjQ1LCJtIjoi5Zu95YaF5pyA5aSn57Sa44Gu44Ki44Km44OI44Os44OD44OI44Oi44O844Or44Gn44K344On44OD44OU44Oz44Kw44KS5rqA5ZarIiwiZCI6MiwidG0iOiJ3YWxrIiwidG1pbiI6NSwiZ3VybCI6bnVsbH1dLCJjcCI6W3sibiI6IuWGrOeUqOOCouOCpuOCv-ODvOODu-mYsuWvkuedgCIsImMiOiJ3ZWFyIn0seyJuIjoi5L-d5rm_44Kv44Oq44O844Og44O744Oq44OD44OX44Kv44Oq44O844OgIiwiYyI6Imh5Z2llbmUifSx7Im4iOiLmiYvooovjg7vjg57jg5Xjg6njg7wiLCJjIjoiZGFpbHkifV0sInd0Ijoi566x5qC544OJ44Op44Kk44OW44Gu57K-566XIiwid20iOlsi44Gy44KNIiwi44GV44GNIiwi44GR44KT44GfIiwi44KG44GEIl0sIndlIjpbeyJ0Ijoi6auY6YCf5LujIiwiYSI6NTAwMCwicCI6MCwicHMiOlsyLDMsMV0sImQiOiIyMDI2LTExLTE2In0seyJ0Ijoi44Os44Oz44K_44Kr44O85Luj77yI44Ks44K944Oq44Oz44O76auY6YCf6L6877yJIiwiYSI6MTQwMDAsInAiOjAsInBzIjpbMCwxLDIsM10sImQiOiIyMDI2LTEwLTE4In0seyJ0Ijoi44Kr44OV44Kn44Op44Oz44OB5Luj77yINOS6uuWIhu-8iSIsImEiOjcyMDAsInAiOjEsInBzIjpbMCwxLDIsM10sImQiOiIyMDI2LTEwLTE4In0seyJ0Ijoi5aSn5raM6LC344O75ZCN54mp6buS44Gf44G-44GU77yG44GK5Zyf55SjIiwiYSI6MjQwMCwicCI6MiwicHMiOlswLDEsMiwzXSwiZCI6IjIwMjYtMTAtMTgifV19';
