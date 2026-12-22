import React, { useEffect, useRef } from 'react';

export interface TopographyBackgroundProps {
  /** Base hex color for contour lines (e.g. "#36D9C6"). */
  color: string;
  /** Optional highlight hex color for high peaks and cursor glow (e.g. "#D7F9EE"). */
  peakColor?: string;
  /** True draws crisp ink lines for light backgrounds; false draws luminous glowing lines for dark backgrounds. */
  lightMode: boolean;
  /** Contour opacity in [0, 1]. Default: 0.85. */
  opacity?: number;
  /** Number of contour elevation levels. Default: 22. */
  lineCount?: number;
  /** Listen on window for pointer hover/click so full-bleed backgrounds behind overlays stay interactive. */
  trackWindowPointer?: boolean;
  className?: string;
}

function parseHexColor(hex: string): [number, number, number] {
  const cleaned = hex.trim().replace('#', '');
  if (cleaned.length === 3) {
    const r = parseInt(cleaned[0] + cleaned[0], 16);
    const g = parseInt(cleaned[1] + cleaned[1], 16);
    const b = parseInt(cleaned[2] + cleaned[2], 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return [r / 255, g / 255, b / 255];
    }
  } else if (cleaned.length === 6) {
    const r = parseInt(cleaned.slice(0, 2), 16);
    const g = parseInt(cleaned.slice(2, 4), 16);
    const b = parseInt(cleaned.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return [r / 255, g / 255, b / 255];
    }
  }
  return [0.21, 0.85, 0.78];
}

function createPerspective(
  fovRad: number,
  aspect: number,
  near: number,
  far: number
): Float32Array<ArrayBuffer> {
  const f = 1.0 / Math.tan(fovRad / 2);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}

function normalize3(v: [number, number, number]): [number, number, number] {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function cross3(
  a: [number, number, number],
  b: [number, number, number]
): [number, number, number] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function dot3(a: [number, number, number], b: [number, number, number]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function createLookAt(
  eye: [number, number, number],
  center: [number, number, number],
  up: [number, number, number]
): Float32Array<ArrayBuffer> {
  const f = normalize3([
    center[0] - eye[0],
    center[1] - eye[1],
    center[2] - eye[2],
  ]);
  const s = normalize3(cross3(f, up));
  const u = cross3(s, f);
  return new Float32Array([
    s[0], u[0], -f[0], 0,
    s[1], u[1], -f[1], 0,
    s[2], u[2], -f[2], 0,
    -dot3(s, eye), -dot3(u, eye), dot3(f, eye), 1,
  ]);
}

function multiplyMat4(
  a: Float32Array,
  b: Float32Array
): Float32Array<ArrayBuffer> {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col += 1) {
    for (let row = 0; row < 4; row += 1) {
      out[col * 4 + row] =
        a[0 * 4 + row] * b[col * 4 + 0] +
        a[1 * 4 + row] * b[col * 4 + 1] +
        a[2 * 4 + row] * b[col * 4 + 2] +
        a[3 * 4 + row] * b[col * 4 + 3];
    }
  }
  return out;
}

function invertMat4(m: Float32Array): Float32Array<ArrayBuffer> | null {
  const inv = new Float32Array(16);
  inv[0] = m[5] * m[10] * m[15] - m[5] * m[11] * m[14] - m[9] * m[6] * m[15] + m[9] * m[7] * m[14] + m[13] * m[6] * m[11] - m[13] * m[7] * m[10];
  inv[4] = -m[4] * m[10] * m[15] + m[4] * m[11] * m[14] + m[8] * m[6] * m[15] - m[8] * m[7] * m[14] - m[12] * m[6] * m[11] + m[12] * m[7] * m[10];
  inv[8] = m[4] * m[9] * m[15] - m[4] * m[11] * m[13] - m[8] * m[5] * m[15] + m[8] * m[7] * m[13] + m[12] * m[5] * m[11] - m[12] * m[7] * m[9];
  inv[12] = -m[4] * m[9] * m[14] + m[4] * m[10] * m[13] + m[8] * m[5] * m[14] - m[8] * m[6] * m[13] - m[12] * m[5] * m[10] + m[12] * m[6] * m[9];
  inv[1] = -m[1] * m[10] * m[15] + m[1] * m[11] * m[14] + m[9] * m[2] * m[15] - m[9] * m[3] * m[14] - m[13] * m[2] * m[11] + m[13] * m[3] * m[10];
  inv[5] = m[0] * m[10] * m[15] - m[0] * m[11] * m[14] - m[8] * m[2] * m[15] + m[8] * m[3] * m[14] + m[12] * m[2] * m[11] - m[12] * m[3] * m[10];
  inv[9] = -m[0] * m[9] * m[15] + m[0] * m[11] * m[13] + m[8] * m[1] * m[15] - m[8] * m[3] * m[13] - m[12] * m[1] * m[11] + m[12] * m[3] * m[9];
  inv[13] = m[0] * m[9] * m[14] - m[0] * m[10] * m[13] - m[8] * m[1] * m[14] + m[8] * m[2] * m[13] + m[12] * m[1] * m[10] - m[12] * m[2] * m[9];
  inv[2] = m[1] * m[6] * m[15] - m[1] * m[7] * m[14] - m[5] * m[2] * m[15] + m[5] * m[3] * m[14] + m[13] * m[2] * m[7] - m[13] * m[3] * m[6];
  inv[6] = -m[0] * m[6] * m[15] + m[0] * m[7] * m[14] + m[4] * m[2] * m[15] - m[4] * m[3] * m[14] - m[12] * m[2] * m[7] + m[12] * m[3] * m[6];
  inv[10] = m[0] * m[5] * m[15] - m[0] * m[7] * m[13] - m[4] * m[1] * m[15] + m[4] * m[3] * m[13] + m[12] * m[1] * m[7] - m[12] * m[3] * m[5];
  inv[14] = -m[0] * m[5] * m[14] + m[0] * m[6] * m[13] + m[4] * m[1] * m[14] - m[4] * m[2] * m[13] - m[12] * m[1] * m[6] + m[12] * m[2] * m[5];
  inv[3] = -m[1] * m[6] * m[11] + m[1] * m[7] * m[10] + m[5] * m[2] * m[11] - m[5] * m[3] * m[10] - m[9] * m[2] * m[7] + m[9] * m[3] * m[6];
  inv[7] = m[0] * m[6] * m[11] - m[0] * m[7] * m[10] - m[4] * m[2] * m[11] + m[4] * m[3] * m[10] + m[8] * m[2] * m[7] - m[8] * m[3] * m[6];
  inv[11] = -m[0] * m[5] * m[11] + m[0] * m[7] * m[9] + m[4] * m[1] * m[11] - m[4] * m[3] * m[9] - m[8] * m[1] * m[7] + m[8] * m[3] * m[5];
  inv[15] = m[0] * m[5] * m[10] - m[0] * m[6] * m[9] - m[4] * m[1] * m[10] + m[4] * m[2] * m[9] + m[8] * m[1] * m[6] - m[8] * m[2] * m[5];
  let det = m[0] * inv[0] + m[1] * inv[4] + m[2] * inv[8] + m[3] * inv[12];
  if (Math.abs(det) < 1e-8) return null;
  det = 1 / det;
  for (let i = 0; i < 16; i += 1) inv[i] *= det;
  return inv;
}

function unprojectPoint(
  invVP: Float32Array,
  nx: number,
  ny: number,
  nz: number
): [number, number, number] {
  const x = invVP[0] * nx + invVP[4] * ny + invVP[8] * nz + invVP[12];
  const y = invVP[1] * nx + invVP[5] * ny + invVP[9] * nz + invVP[13];
  const z = invVP[2] * nx + invVP[6] * ny + invVP[10] * nz + invVP[14];
  const w = invVP[3] * nx + invVP[7] * ny + invVP[11] * nz + invVP[15] || 1;
  return [x / w, y / w, z / w];
}

function buildGrid(segX: number, segZ: number, width: number, depth: number) {
  const cols = segX + 1;
  const rows = segZ + 1;
  const positions = new Float32Array(cols * rows * 2);
  let p = 0;
  for (let iz = 0; iz < rows; iz += 1) {
    const tz = iz / segZ;
    const z = (tz - 0.56) * depth;
    for (let ix = 0; ix < cols; ix += 1) {
      const tx = ix / segX;
      const x = (tx - 0.5) * width;
      positions[p++] = x;
      positions[p++] = z;
    }
  }
  const indices = new Uint32Array(segX * segZ * 6);
  let k = 0;
  for (let iz = 0; iz < segZ; iz += 1) {
    for (let ix = 0; ix < segX; ix += 1) {
      const a = iz * cols + ix;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices[k++] = a;
      indices[k++] = c;
      indices[k++] = b;
      indices[k++] = b;
      indices[k++] = c;
      indices[k++] = d;
    }
  }
  return { positions, indices };
}

function buildGrid16(segX: number, segZ: number, width: number, depth: number) {
  const { positions, indices } = buildGrid(segX, segZ, width, depth);
  return { positions, indices: new Uint16Array(indices) };
}

/**
 * Shared C^2-continuous 2D Simplex noise + sculpted mountain heightfield.
 * Evaluated identically in Vertex (3D mesh displacement) AND Fragment (per-pixel
 * silky-smooth contour extraction with zero polygon faceting).
 */
const TERRAIN_GLSL = `
vec3 mod289v3(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec2 mod289v2(vec2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec3 permute3(vec3 x) { return mod289v3(((x * 34.0) + 1.0) * x); }

float snoise(vec2 v) {
  const vec4 C = vec4(
    0.211324865405187,
    0.366025403784439,
    -0.577350269189626,
    0.024390243902439
  );
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod289v2(i);
  vec3 p = permute3(permute3(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
  m = m * m;
  m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

float organicPeak(vec2 xz, vec2 center, vec2 radii, float height, vec2 warp) {
  vec2 d = (xz + warp - center) / radii;
  float r2 = dot(d, d);
  return exp(-r2) * height;
}

float terrainHeight(vec2 xz) {
  float t = uTime * 0.045;
  vec2 drift = vec2(t, -t * 0.55);

  // Smooth domain warp so mountain peaks form natural ridges, saddles & sweeping loops
  vec2 warp = vec2(
    snoise(xz * 0.11 + drift * 0.7),
    snoise(xz * 0.11 + vec2(4.7, -3.2) - drift * 0.5)
  ) * 1.45;

  // Calm undulating basin floor with gentle wide contour loops
  float basin = snoise(xz * 0.095 + drift * 0.5) * 0.34
              + snoise(xz * 0.21 + warp * 0.18 - drift * 0.3) * 0.13;

  // Broad secondary hill massing from smooth FBM
  float n1 = snoise(xz * 0.115 + warp * 0.25 + drift * 0.45) * 0.5 + 0.5;
  float n2 = snoise(xz * 0.24 + warp * 0.35 - drift * 0.25) * 0.5 + 0.5;
  float ridgeNoise = pow(max(0.0, n1 * 0.74 + n2 * 0.26 - 0.42) / 0.58, 2.05) * 2.4;

  // Dramatic sculpted peaks rising cleanly out of the basin (including behind the left sidebar)
  float pMainL = organicPeak(xz, vec2(-2.2, 2.2), vec2(5.4, 3.8), 3.15, warp * 0.85);
  float pMainR = organicPeak(xz, vec2(6.6, 1.0), vec2(3.6, 3.1), 3.25, warp * 0.72);
  float pMidL  = organicPeak(xz, vec2(-10.8, -1.5), vec2(4.8, 3.8), 3.45, warp * 0.85);
  float pMidC  = organicPeak(xz, vec2(1.8, -5.6), vec2(4.2, 3.3), 2.55, warp * 0.90);
  float pMidR  = organicPeak(xz, vec2(11.4, -4.8), vec2(4.1, 3.4), 2.75, warp * 0.82);
  float pBackL = organicPeak(xz, vec2(-8.4, -10.5), vec2(3.9, 3.3), 3.85, warp * 0.75);
  float pBackC = organicPeak(xz, vec2(-1.6, -11.4), vec2(4.8, 3.4), 2.85, warp * 0.85);
  float pBackR = organicPeak(xz, vec2(7.8, -10.8), vec2(4.5, 3.2), 3.10, warp * 0.80);
  float pTwin  = organicPeak(xz, vec2(-13.8, -7.8), vec2(3.2, 2.8), 3.05, warp * 0.65);

  float peaks = max(max(pMainL, pMainR), max(max(pMidL, pMidC), pMidR));
  peaks = max(peaks, max(max(pBackL, pBackC), max(pBackR, pTwin)));

  float h = max(0.0, basin + 0.35) * 0.72 + ridgeNoise * 0.65 + peaks;

  // Interactive smooth mound lift under cursor
  float pd = length(xz - uPointer);
  h += exp(-pd * pd * 0.085) * 1.45 * uPointerActive;

  // Soft click pulse wave
  if (uRippleAge >= 0.0 && uRippleAge < 3.4) {
    float rd = length(xz - uRipplePos);
    float waveFront = uRippleAge * 6.8;
    float ring = exp(-pow(rd - waveFront, 2.0) * 0.32);
    float decay = exp(-uRippleAge * 1.0);
    h += sin((rd - waveFront) * 1.65) * ring * decay * 0.9;
  }

  return h - 0.35;
}
`;

const VERT_ES3 = `#version 300 es
precision highp float;

in vec2 aPos;

uniform mat4 uViewProj;
uniform float uTime;
uniform vec2 uPointer;
uniform float uPointerActive;
uniform vec2 uRipplePos;
uniform float uRippleAge;

out vec2 vWorldXZ;

${TERRAIN_GLSL}

void main() {
  float h = terrainHeight(aPos);
  vWorldXZ = aPos;
  gl_Position = uViewProj * vec4(aPos.x, h, aPos.y, 1.0);
}
`;

const FRAG_ES3 = `#version 300 es
precision highp float;

in vec2 vWorldXZ;

uniform float uTime;
uniform vec2 uPointer;
uniform float uPointerActive;
uniform vec2 uRipplePos;
uniform float uRippleAge;
uniform vec3 uColor;
uniform vec3 uPeakColor;
uniform float uOpacity;
uniform float uLineCount;
uniform float uLightMode;
uniform float uDepthPass;

out vec4 fragColor;

${TERRAIN_GLSL}

void main() {
  if (uDepthPass > 0.5) {
    fragColor = vec4(0.0);
    return;
  }

  // Per-pixel analytic height evaluation -> zero polygon jaggedness!
  float h = terrainHeight(vWorldXZ);
  float elevNorm = clamp((h + 0.15) / 3.45, 0.0, 1.0);

  float pd = length(vWorldXZ - uPointer);
  float pointerGlow = exp(-pd * pd * 0.05) * uPointerActive;

  float scaled = h * (uLineCount * 0.28);
  float fw = max(fwidth(scaled), 0.0014);
  float distMinor = abs(fract(scaled - 0.5) - 0.5) / fw;

  float scaledMajor = scaled / 5.0;
  float fwMajor = max(fwidth(scaledMajor), 0.0014);
  float distMajor = abs(fract(scaledMajor - 0.5) - 0.5) / fwMajor;

  float minorWidth = mix(0.85, 1.38, elevNorm) + pointerGlow * 0.35;
  float majorWidth = mix(1.25, 2.05, elevNorm) + pointerGlow * 0.45;
  float minorLine = 1.0 - smoothstep(0.0, minorWidth, distMinor);
  float majorLine = 1.0 - smoothstep(0.0, majorWidth, distMajor);
  float crispLine = max(minorLine * mix(0.62, 0.96, elevNorm), majorLine);

  // Subtle luminous ridge halo in dark mode (just like the React Bits glow)
  float halo = 0.0;
  if (uLightMode < 0.5) {
    float hMinor = exp(-distMinor * 0.58) * (0.14 + elevNorm * 0.34 + pointerGlow * 0.42);
    float hMajor = exp(-distMajor * 0.42) * (0.20 + elevNorm * 0.40 + pointerGlow * 0.42);
    halo = max(hMinor * 0.65, hMajor);
  }

  // Soft horizon and outer-edge fade so the landscape flows effortlessly
  float fadeX = 1.0 - smoothstep(16.0, 23.5, abs(vWorldXZ.x));
  float fadeBack = 1.0 - smoothstep(-9.5, -18.5, vWorldXZ.y);
  float fadeFront = 1.0 - smoothstep(7.2, 13.5, vWorldXZ.y);
  float edgeFade = fadeX * fadeBack * fadeFront;

  float baseLevel = uLightMode > 0.5
    ? mix(0.30, 0.95, pow(elevNorm, 0.72))
    : mix(0.28, 1.0, pow(elevNorm, 0.68));
  float boost = 1.0 + pointerGlow * (uLightMode > 0.5 ? 0.35 : 0.65);

  float lineAlpha = crispLine * baseLevel * boost;
  float haloAlpha = halo * (0.45 + 0.55 * elevNorm);
  float alpha = clamp((lineAlpha + haloAlpha) * edgeFade * uOpacity, 0.0, 1.0);
  if (alpha < 0.004) discard;

  float crestMix = smoothstep(0.24, 0.95, elevNorm) * 0.78 + pointerGlow * 0.52;
  vec3 col = mix(uColor, uPeakColor, clamp(crestMix, 0.0, 1.0));
  if (uLightMode < 0.5) {
    col = mix(col, vec3(1.0), smoothstep(0.72, 1.0, elevNorm) * 0.32 + majorLine * elevNorm * 0.16);
  }

  fragColor = vec4(col * alpha, alpha);
}
`;

const VERT_ES1 = `
attribute vec2 aPos;

uniform mat4 uViewProj;
uniform float uTime;
uniform vec2 uPointer;
uniform float uPointerActive;
uniform vec2 uRipplePos;
uniform float uRippleAge;

varying vec2 vWorldXZ;

${TERRAIN_GLSL}

void main() {
  float h = terrainHeight(aPos);
  vWorldXZ = aPos;
  gl_Position = uViewProj * vec4(aPos.x, h, aPos.y, 1.0);
}
`;

const FRAG_ES1 = `
#extension GL_OES_standard_derivatives : enable
precision highp float;

varying vec2 vWorldXZ;

uniform float uTime;
uniform vec2 uPointer;
uniform float uPointerActive;
uniform vec2 uRipplePos;
uniform float uRippleAge;
uniform vec3 uColor;
uniform vec3 uPeakColor;
uniform float uOpacity;
uniform float uLineCount;
uniform float uLightMode;
uniform float uDepthPass;

${TERRAIN_GLSL}

void main() {
  if (uDepthPass > 0.5) {
    gl_FragColor = vec4(0.0);
    return;
  }

  float h = terrainHeight(vWorldXZ);
  float elevNorm = clamp((h + 0.15) / 3.45, 0.0, 1.0);

  float pd = length(vWorldXZ - uPointer);
  float pointerGlow = exp(-pd * pd * 0.05) * uPointerActive;

  float scaled = h * (uLineCount * 0.28);
  float fw = max(fwidth(scaled), 0.0014);
  float distMinor = abs(fract(scaled - 0.5) - 0.5) / fw;

  float scaledMajor = scaled / 5.0;
  float fwMajor = max(fwidth(scaledMajor), 0.0014);
  float distMajor = abs(fract(scaledMajor - 0.5) - 0.5) / fwMajor;

  float minorLine = 1.0 - smoothstep(0.0, mix(0.85, 1.38, elevNorm) + pointerGlow * 0.35, distMinor);
  float majorLine = 1.0 - smoothstep(0.0, mix(1.25, 2.05, elevNorm) + pointerGlow * 0.45, distMajor);
  float crispLine = max(minorLine * mix(0.62, 0.96, elevNorm), majorLine);

  float halo = 0.0;
  if (uLightMode < 0.5) {
    float hMinor = exp(-distMinor * 0.58) * (0.14 + elevNorm * 0.34 + pointerGlow * 0.42);
    float hMajor = exp(-distMajor * 0.42) * (0.20 + elevNorm * 0.40 + pointerGlow * 0.42);
    halo = max(hMinor * 0.65, hMajor);
  }

  float fadeX = 1.0 - smoothstep(16.0, 23.5, abs(vWorldXZ.x));
  float fadeBack = 1.0 - smoothstep(-9.5, -18.5, vWorldXZ.y);
  float fadeFront = 1.0 - smoothstep(7.2, 13.5, vWorldXZ.y);
  float edgeFade = fadeX * fadeBack * fadeFront;

  float baseLevel = uLightMode > 0.5
    ? mix(0.30, 0.95, pow(elevNorm, 0.72))
    : mix(0.28, 1.0, pow(elevNorm, 0.68));
  float boost = 1.0 + pointerGlow * (uLightMode > 0.5 ? 0.35 : 0.65);

  float lineAlpha = crispLine * baseLevel * boost;
  float haloAlpha = halo * (0.45 + 0.55 * elevNorm);
  float alpha = clamp((lineAlpha + haloAlpha) * edgeFade * uOpacity, 0.0, 1.0);
  if (alpha < 0.004) discard;

  float crestMix = smoothstep(0.24, 0.95, elevNorm) * 0.78 + pointerGlow * 0.52;
  vec3 col = mix(uColor, uPeakColor, clamp(crestMix, 0.0, 1.0));
  if (uLightMode < 0.5) {
    col = mix(col, vec3(1.0), smoothstep(0.72, 1.0, elevNorm) * 0.32 + majorLine * elevNorm * 0.16);
  }

  gl_FragColor = vec4(col * alpha, alpha);
}
`;

function compileShader(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
  type: number,
  source: string
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function render2DFallback(
  canvas: HTMLCanvasElement,
  colorRef: React.MutableRefObject<string>,
  opacityRef: React.MutableRefObject<number>,
  lineCountRef: React.MutableRefObject<number>
): () => void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => undefined;

  let rafId = 0;
  let width = 1;
  let height = 1;
  const start = performance.now();

  const resize = () => {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = Math.max(1, rect.width);
    height = Math.max(1, rect.height);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);

  const draw = (now: number) => {
    const t = (now - start) * 0.0004;
    ctx.clearRect(0, 0, width, height);
    const lines = Math.max(12, Math.round(lineCountRef.current * 0.9));
    const baseColor = colorRef.current;
    const baseAlpha = opacityRef.current;

    for (let i = 0; i < lines; i += 1) {
      const ratio = i / Math.max(1, lines - 1);
      const yBase = height * (0.2 + ratio * 0.72);
      const isMajor = i % 5 === 0;
      ctx.beginPath();
      for (let x = 0; x <= width; x += 6) {
        const nx = x / width;
        const p1 = Math.exp(-Math.pow((nx - 0.28) * 5.2, 2)) * 90;
        const p2 = Math.exp(-Math.pow((nx - 0.74) * 4.8, 2)) * 110;
        const wave = Math.sin(nx * 6.0 + t + ratio * 3.0) * 16;
        const y = yBase - (p1 + p2) * Math.sin(ratio * Math.PI) + wave;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = baseColor;
      ctx.globalAlpha = baseAlpha * (isMajor ? 0.85 : 0.42) * (0.35 + ratio * 0.65);
      ctx.lineWidth = isMajor ? 1.5 : 0.9;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    rafId = requestAnimationFrame(draw);
  };

  rafId = requestAnimationFrame(draw);
  return () => {
    cancelAnimationFrame(rafId);
    observer.disconnect();
  };
}

export const TopographyBackground: React.FC<TopographyBackgroundProps> = ({
  color,
  peakColor,
  lightMode,
  opacity = 0.85,
  lineCount = 22,
  trackWindowPointer = true,
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const colorRef = useRef(color);
  const peakColorRef = useRef(peakColor);
  const lightModeRef = useRef(lightMode);
  const opacityRef = useRef(opacity);
  const lineCountRef = useRef(lineCount);
  const trackWindowRef = useRef(trackWindowPointer);

  colorRef.current = color;
  peakColorRef.current = peakColor;
  lightModeRef.current = lightMode;
  opacityRef.current = opacity;
  lineCountRef.current = lineCount;
  trackWindowRef.current = trackWindowPointer;

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let gl: WebGL2RenderingContext | WebGLRenderingContext | null = null;
    let isWebGL2 = false;

    const gl2 = canvas.getContext('webgl2', {
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
      powerPreference: 'default',
    });
    if (gl2) {
      gl = gl2;
      isWebGL2 = true;
    } else {
      const gl1 = canvas.getContext('webgl', {
        alpha: true,
        antialias: true,
        premultipliedAlpha: true,
        powerPreference: 'default',
      });
      if (gl1 && gl1.getExtension('OES_standard_derivatives')) {
        gl = gl1;
        isWebGL2 = false;
      }
    }

    if (!gl) {
      return render2DFallback(canvas, colorRef, opacityRef, lineCountRef);
    }

    const vertSrc = isWebGL2 ? VERT_ES3 : VERT_ES1;
    const fragSrc = isWebGL2 ? FRAG_ES3 : FRAG_ES1;
    const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      return render2DFallback(canvas, colorRef, opacityRef, lineCountRef);
    }

    const program = gl.createProgram();
    if (!program) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      return render2DFallback(canvas, colorRef, opacityRef, lineCountRef);
    }

    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      return render2DFallback(canvas, colorRef, opacityRef, lineCountRef);
    }

    const glCtx = gl;
    const mesh = isWebGL2
      ? buildGrid(210, 160, 44, 34)
      : buildGrid16(140, 110, 44, 34);

    const posBuffer = glCtx.createBuffer();
    glCtx.bindBuffer(glCtx.ARRAY_BUFFER, posBuffer);
    glCtx.bufferData(glCtx.ARRAY_BUFFER, mesh.positions, glCtx.STATIC_DRAW);

    const idxBuffer = glCtx.createBuffer();
    glCtx.bindBuffer(glCtx.ELEMENT_ARRAY_BUFFER, idxBuffer);
    glCtx.bufferData(glCtx.ELEMENT_ARRAY_BUFFER, mesh.indices, glCtx.STATIC_DRAW);

    const aPos = glCtx.getAttribLocation(program, 'aPos');
    const uViewProj = glCtx.getUniformLocation(program, 'uViewProj');
    const uTime = glCtx.getUniformLocation(program, 'uTime');
    const uPointer = glCtx.getUniformLocation(program, 'uPointer');
    const uPointerActive = glCtx.getUniformLocation(program, 'uPointerActive');
    const uRipplePos = glCtx.getUniformLocation(program, 'uRipplePos');
    const uRippleAge = glCtx.getUniformLocation(program, 'uRippleAge');
    const uColor = glCtx.getUniformLocation(program, 'uColor');
    const uPeakColor = glCtx.getUniformLocation(program, 'uPeakColor');
    const uOpacity = glCtx.getUniformLocation(program, 'uOpacity');
    const uLineCount = glCtx.getUniformLocation(program, 'uLineCount');
    const uLightMode = glCtx.getUniformLocation(program, 'uLightMode');
    const uDepthPass = glCtx.getUniformLocation(program, 'uDepthPass');

    let viewProj: Float32Array<ArrayBuffer> = new Float32Array(16);
    let invViewProj: Float32Array<ArrayBuffer> | null = null;

    const resize = () => {
      const rect = container.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(1, Math.round(rect.width * dpr));
      const height = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      glCtx.viewport(0, 0, canvas.width, canvas.height);
      const aspect = Math.max(0.25, rect.width / Math.max(1, rect.height));
      const portraitT = aspect < 1 ? Math.min(1, (1 - aspect) / 0.55) : 0;
      const fovDeg = aspect < 1 ? 40 + portraitT * 16 : 40;
      const eye: [number, number, number] =
        aspect < 1
          ? [0, 8.8 + portraitT * 2.2, 15.8 + portraitT * 3.8]
          : [0, 8.8, 15.8];
      const center: [number, number, number] =
        aspect < 1 ? [0, 0.45, -2.2] : [0, 0.55, -2.8];
      const view = createLookAt(eye, center, [0, 1, 0]);
      const proj = createPerspective((fovDeg * Math.PI) / 180, aspect, 0.5, 95);
      viewProj = multiplyMat4(proj, view);
      invViewProj = invertMat4(viewProj);
    };

    resize();
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(container);

    const targetPointer: [number, number] = [0, 0];
    const smoothPointer: [number, number] = [0, 0];
    let targetActive = 0;
    let smoothActive = 0;
    const ripplePos: [number, number] = [0, 0];
    let rippleStartSec = -99;

    const projectClientToPlane = (
      clientX: number,
      clientY: number
    ): [number, number] | null => {
      if (!invViewProj) return null;
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
      const ny = -(((clientY - rect.top) / rect.height) * 2 - 1);
      const near = unprojectPoint(invViewProj, nx, ny, -1);
      const far = unprojectPoint(invViewProj, nx, ny, 1);
      const dirY = far[1] - near[1];
      if (Math.abs(dirY) < 1e-5) return null;
      const t = -near[1] / dirY;
      if (t <= 0) return null;
      return [
        near[0] + (far[0] - near[0]) * t,
        near[2] + (far[2] - near[2]) * t,
      ];
    };

    const handlePointerMove = (e: PointerEvent) => {
      const hit = projectClientToPlane(e.clientX, e.clientY);
      if (hit) {
        targetPointer[0] = Math.max(-21, Math.min(21, hit[0]));
        targetPointer[1] = Math.max(-18, Math.min(13, hit[1]));
        targetActive = 1;
      }
    };

    const handlePointerLeave = () => {
      targetActive = 0;
    };

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && target.closest('aside, button, input, a, label, select')) return;
      const hit = projectClientToPlane(e.clientX, e.clientY);
      if (hit) {
        ripplePos[0] = hit[0];
        ripplePos[1] = hit[1];
        rippleStartSec = (performance.now() - startMs) * 0.001;
      }
    };

    const eventTarget: Window | HTMLDivElement = trackWindowRef.current
      ? window
      : container;
    eventTarget.addEventListener('pointermove', handlePointerMove as EventListener);
    eventTarget.addEventListener('pointerdown', handlePointerDown as EventListener);
    document.addEventListener('pointerleave', handlePointerLeave);

    let contextLost = false;
    const handleContextLost = (e: Event) => {
      e.preventDefault();
      contextLost = true;
    };
    const handleContextRestored = () => {
      contextLost = false;
    };
    canvas.addEventListener('webglcontextlost', handleContextLost);
    canvas.addEventListener('webglcontextrestored', handleContextRestored);

    const startMs = performance.now();
    let rafId = 0;
    const idxType = isWebGL2 ? glCtx.UNSIGNED_INT : glCtx.UNSIGNED_SHORT;

    const renderFrame = (now: number) => {
      rafId = requestAnimationFrame(renderFrame);
      if (contextLost) return;

      const elapsed = (now - startMs) * 0.001;
      const simTime = prefersReducedMotion ? elapsed * 0.12 : elapsed;

      smoothPointer[0] += (targetPointer[0] - smoothPointer[0]) * 0.09;
      smoothPointer[1] += (targetPointer[1] - smoothPointer[1]) * 0.09;
      smoothActive += (targetActive - smoothActive) * 0.08;

      const rippleAge = rippleStartSec >= 0 ? elapsed - rippleStartSec : -1;
      const [r, g, b] = parseHexColor(colorRef.current);
      const isLight = lightModeRef.current;
      const [pr, pg, pb] = peakColorRef.current
        ? parseHexColor(peakColorRef.current)
        : isLight
          ? [r * 0.55, g * 0.55, b * 0.55]
          : [1, 1, 1];

      glCtx.clearColor(0, 0, 0, 0);
      glCtx.clear(glCtx.COLOR_BUFFER_BIT | glCtx.DEPTH_BUFFER_BIT);
      glCtx.useProgram(program);

      glCtx.bindBuffer(glCtx.ARRAY_BUFFER, posBuffer);
      glCtx.enableVertexAttribArray(aPos);
      glCtx.vertexAttribPointer(aPos, 2, glCtx.FLOAT, false, 0, 0);
      glCtx.bindBuffer(glCtx.ELEMENT_ARRAY_BUFFER, idxBuffer);

      glCtx.uniformMatrix4fv(uViewProj, false, viewProj);
      glCtx.uniform1f(uTime, simTime);
      glCtx.uniform2f(uPointer, smoothPointer[0], smoothPointer[1]);
      glCtx.uniform1f(uPointerActive, smoothActive);
      glCtx.uniform2f(uRipplePos, ripplePos[0], ripplePos[1]);
      glCtx.uniform1f(uRippleAge, rippleAge);
      glCtx.uniform3f(uColor, r, g, b);
      glCtx.uniform3f(uPeakColor, pr, pg, pb);
      glCtx.uniform1f(uOpacity, opacityRef.current);
      glCtx.uniform1f(uLineCount, lineCountRef.current);
      glCtx.uniform1f(uLightMode, isLight ? 1.0 : 0.0);

      // Pass 1: Depth pre-pass so front ridges occlude distant valley lines cleanly
      glCtx.enable(glCtx.DEPTH_TEST);
      glCtx.depthFunc(glCtx.LESS);
      glCtx.depthMask(true);
      glCtx.colorMask(false, false, false, false);
      glCtx.disable(glCtx.BLEND);
      glCtx.enable(glCtx.POLYGON_OFFSET_FILL);
      glCtx.polygonOffset(1.0, 1.0);
      glCtx.uniform1f(uDepthPass, 1.0);
      glCtx.drawElements(glCtx.TRIANGLES, mesh.indices.length, idxType, 0);

      // Pass 2: Per-pixel smooth contour lines & elevation glow
      glCtx.disable(glCtx.POLYGON_OFFSET_FILL);
      glCtx.depthFunc(glCtx.LEQUAL);
      glCtx.depthMask(false);
      glCtx.colorMask(true, true, true, true);
      glCtx.enable(glCtx.BLEND);
      glCtx.blendFunc(glCtx.ONE, glCtx.ONE_MINUS_SRC_ALPHA);
      glCtx.uniform1f(uDepthPass, 0.0);
      glCtx.drawElements(glCtx.TRIANGLES, mesh.indices.length, idxType, 0);

      glCtx.depthMask(true);
    };

    rafId = requestAnimationFrame(renderFrame);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      eventTarget.removeEventListener('pointermove', handlePointerMove as EventListener);
      eventTarget.removeEventListener('pointerdown', handlePointerDown as EventListener);
      document.removeEventListener('pointerleave', handlePointerLeave);
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      canvas.removeEventListener('webglcontextrestored', handleContextRestored);
      glCtx.deleteBuffer(posBuffer);
      glCtx.deleteBuffer(idxBuffer);
      glCtx.deleteProgram(program);
      glCtx.deleteShader(vs);
      glCtx.deleteShader(fs);
    };
  }, []);

  return (
    <div
      ref={containerRef}
      className={`relative w-full h-full overflow-hidden ${className}`}
      aria-hidden="true"
    >
      <canvas ref={canvasRef} className="block w-full h-full" />
    </div>
  );
};
