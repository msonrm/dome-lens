// 超立方体（四次元の立方体）を三次元へ透視投影し、白い棒の骨組みで描く
//
// - 頂点は (±1, ±1, ±1, ±1) の 16 個、辺は 1 つの座標だけが違う頂点どうしの 32 本。
// - 4 次元の回転（x–w の面）を CPU でかけ、w 軸の上 w = TES_EYE_W に置いた目から透視投影する。
//   w が目に近い頂点ほど大きく外へ広がるので、内側の立方体が外へ広がり、外側の立方体が内へ縮んで、裏返るように見える。
// - 投影した 3 次元の形は、多面体と同じ向き（上に来る緯度と自転）で 3 次元にも回す。
// - 投影した形は、どの角度でも外接球（半径 1）に収まるように縮める。
// - 辺は太さの一定な棒（カプセル）、頂点は少し太い球。光線とは解析的に交差させる。

export const TES_EYE_W = 3;          // 4 次元の目の位置（w 座標）
export const TES_TUBE = 0.028;       // 辺の棒の半径（外接球の半径 1 に対して）
export const TES_BALL = 0.05;        // 頂点の球の半径

/** 辺：1 つの座標だけが違う頂点の組（頂点の番号のビットが x, y, z, w の符号） */
export const TES_EDGES: [number, number][] = [];
for (let i = 0; i < 16; i++) for (let b = 0; b < 4; b++) { const j = i ^ (1 << b); if (i < j) TES_EDGES.push([i, j]); }

function project(theta: number): number[][] {
  const c = Math.cos(theta), s = Math.sin(theta);
  const out: number[][] = [];
  for (let i = 0; i < 16; i++) {
    const x = i & 1 ? 1 : -1, y = i & 2 ? 1 : -1, z = i & 4 ? 1 : -1, w = i & 8 ? 1 : -1;
    const xr = c * x - s * w, wr = s * x + c * w;     // x–w の面で回す
    const k = TES_EYE_W / (TES_EYE_W - wr);           // 透視：目に近いほど大きく
    out.push([xr * k, y * k, z * k]);
  }
  return out;
}

/** どの回転角でも外接球に収まるように縮める倍率（棒と球の太さの分を残す） */
const SCALE = (() => {
  let m = 0;
  for (let a = 0; a < 360; a += 0.5) for (const p of project(a * Math.PI / 180)) m = Math.max(m, Math.hypot(p[0], p[1], p[2]));
  return (1 - TES_BALL) / m;
})();

/** 4 次元の回転角 theta（ラジアン）での、投影した 16 頂点（外接球の半径 1 の座標）を並べたもの */
export function tesseractVerts(theta: number): Float32Array {
  return new Float32Array(project(theta).flatMap(p => [p[0] * SCALE, p[1] * SCALE, p[2] * SCALE]));
}

const ED = TES_EDGES.map(([a, b]) => `ivec2(${a}, ${b})`).join(", ");

/** 交差と影（wallShade より前、toPolyM と hitSphere のあとに置く） */
export const TESSERACT_GLSL = `
// ---------- 超立方体 ----------
uniform vec3 uTesV[16];                // 投影した頂点（多面体の座標、外接球の半径 1）
const ivec2 TES_E[32] = ivec2[32](${ED});
const float TES_R = ${TES_TUBE.toFixed(4)}, TES_RB = ${TES_BALL.toFixed(4)};

// 光線 ro + t rd（rd は単位ベクトル）と中心 c・半径 r の球：手前で当たる t（外れれば -1）
float tesSph(vec3 ro, vec3 rd, vec3 c, float r){
  vec3 oc = ro - c;
  float b = dot(oc, rd), q = dot(oc, oc) - r * r, h = b * b - q;
  if (h < 0.0) return -1.0;
  return -b - sqrt(h);
}
// 光線と、端が a・b で半径 r の円柱の側面：当たる t（外れれば -1）。端は頂点の球が覆う
float tesCyl(vec3 ro, vec3 rd, vec3 a, vec3 b, float r){
  vec3 ba = b - a, oa = ro - a;
  float baba = dot(ba, ba), bard = dot(ba, rd), baoa = dot(ba, oa), rdoa = dot(rd, oa), oaoa = dot(oa, oa);
  float A = baba - bard * bard, B = baba * rdoa - baoa * bard, C = baba * oaoa - baoa * baoa - r * r * baba;
  float h = B * B - A * C;
  if (h < 0.0 || A < 1e-9) return -1.0;
  float t = (-B - sqrt(h)) / A;
  float y = baoa + t * bard;
  return y > 0.0 && y < baba ? t : -1.0;
}

// 最初に当たる所：t と、法線（多面体の座標）。当たらなければ t = 1e9
float tesHit(vec3 q, vec3 d, out vec3 n){
  float best = 1e9; n = vec3(0.0, 0.0, 1.0);
  for (int i = 0; i < 32; i++) {
    vec3 a = uTesV[TES_E[i].x], b = uTesV[TES_E[i].y];
    float t = tesCyl(q, d, a, b, TES_R);
    if (t > 0.0 && t < best) {
      best = t;
      vec3 p = q + d * t, ba = normalize(b - a);
      n = normalize(p - a - ba * dot(p - a, ba));
    }
  }
  for (int i = 0; i < 16; i++) {
    float t = tesSph(q, d, uTesV[i], TES_RB);
    if (t > 0.0 && t < best) { best = t; n = normalize(q + d * t - uTesV[i]); }
  }
  return best;
}

// 線分 p0 + s d0（0 ≤ s、d0 は単位ベクトル）と線分 A–B のいちばん近い距離と、そこまでの s
vec2 tesRaySeg(vec3 p0, vec3 d0, vec3 A, vec3 B){
  vec3 d1 = B - A; float l1 = max(length(d1), 1e-6); d1 /= l1;
  vec3 r = p0 - A;
  float b = dot(d0, d1), c = dot(d0, r), f = dot(d1, r);
  float den = 1.0 - b * b;
  float s = den > 1e-6 ? max((b * f - c) / den, 0.0) : 0.0;
  float t = clamp(b * s + f, 0.0, l1);
  s = max(b * t - c, 0.0);
  return vec2(length(p0 + d0 * s - A - d1 * t), s);
}

// 点 q（多面体の座標）から光の向き L へ進む線が、骨組みに遮られる度合い（0〜1）。遠いほどぼかす
float tesOcclude(vec3 q, vec3 L, float soft0, float softK){
  float sh = 0.0;
  for (int i = 0; i < 32; i++) {
    vec2 r = tesRaySeg(q, L, uTesV[TES_E[i].x], uTesV[TES_E[i].y]);
    if (r.y <= 1e-4) continue;
    float soft = soft0 + softK * r.y;
    sh = max(sh, 1.0 - smoothstep(TES_R - soft, TES_R + soft, r.x));
  }
  return sh;
}

// 内壁の点 W（端末座標）に骨組みが落とす影の濃さ
float tesShadow(vec3 W, vec3 L){
  mat3 M = toPolyM();
  vec3 q = M * (W - vec3(0.0, 0.0, uCz)) / uInnerR;
  return tesOcclude(q, M * L, 0.004, 0.012);
}
`;

/** 描く本体（wallShade のあとに置く） */
export const TESSERACT_RENDER_GLSL = `
vec3 tesRender(vec3 ro, vec3 rd, vec3 L, vec3 V){
  vec3 C = vec3(0.0, 0.0, uCz);
  vec2 hs = hitSphere(ro, rd, C, uR);
  vec3 W = ro + rd * max(hs.y, 0.0);
  vec3 bg = W.z > uZb + 0.01 ? vec3(0.01, 0.012, 0.02) : wallShade(W, L);
  mat3 M = toPolyM(), Mi = transpose(M);
  vec3 q = M * (ro - C) / uInnerR, d = M * rd;
  vec2 hb = hitSphere(q, d, vec3(0.0), 1.0);
  if (hb.y <= 0.0) return bg;
  vec3 nl;
  float t = tesHit(q, d, nl);
  if (t > 1e8) return bg;
  // 白い棒：拡散と鋭い照り、縁のわずかな照り返し。ほかの辺が落とす影も付ける
  vec3 n = Mi * nl;
  vec3 p = q + d * t;
  float lam = max(dot(n, L), 0.0);
  float sh = lam > 0.0 ? tesOcclude(p + nl * 0.002, M * L, 0.002, 0.02) : 0.0;
  float dif = lam * (1.0 - 0.7 * sh);
  float spec = pow(max(dot(n, normalize(L + V)), 0.0), 60.0) * 0.6 * (1.0 - sh);
  float rim = pow(1.0 - max(dot(n, V), 0.0), 3.0) * 0.15;
  return vec3(0.95, 0.95, 0.94) * (0.22 + 0.78 * dif) + vec3(spec + rim);
}
`;
