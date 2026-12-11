// 超立方体（四次元の立方体）を三次元へ透視投影し、太さのない白い線と半透明の面で描く
//
// - 頂点は (±1, ±1, ±1, ±1) の 16 個、辺は 1 つの座標だけが違う頂点どうしの 32 本、
//   面は 2 つの座標を固定した正方形 24 枚。
// - 4 次元の回転（x–w の面）を CPU でかけ、w 軸の上 w = TES_EYE_W に置いた目から透視投影する。
//   w が目に近い頂点ほど大きく外へ広がるので、内側の立方体が外へ広がり、外側の立方体が内へ縮んで、裏返るように見える。
//   透視投影でも平面は平面に写るので、面は平らな四角形のまま。
// - 投影した 3 次元の形は、多面体と同じ向き（上に来る緯度と自転）で 3 次元にも回す。
// - 投影図として描く：辺は画面上で一定の細さの線、面は一様な半透明で、照明は付けない。
//   内壁にだけ、線と面の影を落とす（線は細い影、面は不透明度に応じて光を弱める）。

export const TES_EYE_W = 3;          // 4 次元の目の位置（w 座標）

/** 辺：1 つの座標だけが違う頂点の組（頂点の番号のビットが x, y, z, w の符号） */
export const TES_EDGES: [number, number][] = [];
for (let i = 0; i < 16; i++) for (let b = 0; b < 4; b++) { const j = i ^ (1 << b); if (i < j) TES_EDGES.push([i, j]); }

/** 面：2 つの軸 i, j を動かし、残りの 2 つの軸を固定した正方形（頂点を周に沿った順で） */
export const TES_FACES: [number, number, number, number][] = [];
for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) {
  const rest = [0, 1, 2, 3].filter(k => k !== i && k !== j);
  for (let m = 0; m < 4; m++) {
    const base = (m & 1 ? 1 << rest[0] : 0) | (m & 2 ? 1 << rest[1] : 0);
    TES_FACES.push([base, base | 1 << i, base | 1 << i | 1 << j, base | 1 << j]);
  }
}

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

/** どの回転角でも外接球（半径 1）に少し余裕を持って収まるように縮める倍率 */
const SCALE = (() => {
  let m = 0;
  for (let a = 0; a < 360; a += 0.5) for (const p of project(a * Math.PI / 180)) m = Math.max(m, Math.hypot(p[0], p[1], p[2]));
  return 0.98 / m;
})();

/** 4 次元の回転角 theta（ラジアン）での、投影した 16 頂点（外接球の半径 1 の座標）を並べたもの */
export function tesseractVerts(theta: number): Float32Array {
  return new Float32Array(project(theta).flatMap(p => [p[0] * SCALE, p[1] * SCALE, p[2] * SCALE]));
}

const ED = TES_EDGES.map(([a, b]) => `ivec2(${a}, ${b})`).join(", ");
const FA = TES_FACES.map(f => `ivec4(${f.join(", ")})`).join(", ");

/** 交差と影（wallShade より前、toPolyM と hitSphere のあとに置く） */
export const TESSERACT_GLSL = `
// ---------- 超立方体 ----------
uniform vec3 uTesV[16];                // 投影した頂点（多面体の座標、外接球の半径 1）
uniform float uTesAlpha;               // 面の不透明度
const ivec2 TES_E[32] = ivec2[32](${ED});
const ivec4 TES_F[24] = ivec4[24](${FA});
const float TES_SW = 0.008;            // 内壁に落とす線の影の太さ（半分、外接球の半径 1 に対して）

// 線分 p0 + s d0（0 ≤ s、d0 は単位ベクトル）と線分 A–B のいちばん近い所：(距離, s)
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

// 光線 ro + t rd と、平らな凸四角形 a b c d：当たる t（外れれば -1）
float tesQuad(vec3 ro, vec3 rd, vec3 a, vec3 b, vec3 c, vec3 d){
  vec3 n = cross(c - a, d - b);
  float dn = dot(n, rd);
  if (abs(dn) < 1e-9) return -1.0;
  float t = dot(a - ro, n) / dn;
  if (t <= 0.0) return -1.0;
  vec3 p = ro + rd * t;
  float s0 = dot(cross(b - a, p - a), n), s1 = dot(cross(c - b, p - b), n);
  float s2 = dot(cross(d - c, p - c), n), s3 = dot(cross(a - d, p - d), n);
  bool inside = (s0 >= 0.0 && s1 >= 0.0 && s2 >= 0.0 && s3 >= 0.0) || (s0 <= 0.0 && s1 <= 0.0 && s2 <= 0.0 && s3 <= 0.0);
  return inside ? t : -1.0;
}

// 内壁の点 W（端末座標）に超立方体が落とす影の濃さ。線は細い影（遠いほどぼかす）、面は不透明度に応じて光を弱める
float tesShadow(vec3 W, vec3 L){
  mat3 M = toPolyM();
  vec3 q = M * (W - vec3(0.0, 0.0, uCz)) / uInnerR, d = M * L;
  if (hitSphere(q, d, vec3(0.0), 1.0).y <= 0.0) return 0.0;   // 光の方へ伸ばした線が外接球に当たらなければ影はない
  float lineSh = 0.0;
  for (int i = 0; i < 32; i++) {
    vec2 r = tesRaySeg(q, d, uTesV[TES_E[i].x], uTesV[TES_E[i].y]);
    if (r.y <= 1e-4) continue;
    float soft = 0.004 + 0.012 * r.y;
    lineSh = max(lineSh, 1.0 - smoothstep(TES_SW - soft, TES_SW + soft, r.x));
  }
  float tr = 1.0;
  for (int i = 0; i < 24; i++) {
    ivec4 f = TES_F[i];
    if (tesQuad(q, d, uTesV[f.x], uTesV[f.y], uTesV[f.z], uTesV[f.w]) > 0.0) tr *= 1.0 - 0.8 * uTesAlpha;
  }
  return 1.0 - (1.0 - lineSh) * tr;
}
`;

/** 描く本体（wallShade のあとに置く） */
export const TESSERACT_RENDER_GLSL = `
// 投影図として描く：面は一様な半透明、辺は画面上で一定の細さの白い線。照明は付けない
vec3 tesRender(vec3 ro, vec3 rd, vec3 L){
  vec3 C = vec3(0.0, 0.0, uCz);
  mat3 M = toPolyM();
  vec3 q = M * (ro - C) / uInnerR, d = M * rd;
  // 1 画素の幅（物体の座標）を視線上の距離 s の関数として求めるための微分（分岐の前に取る）
  vec3 qx = dFdx(q), qy = dFdy(q), dx = dFdx(d), dy = dFdy(d);
  vec2 hs = hitSphere(ro, rd, C, uR);
  vec3 W = ro + rd * max(hs.y, 0.0);
  vec3 bg = W.z > uZb + 0.01 ? vec3(0.01, 0.012, 0.02) : wallShade(W, L);
  vec2 hb = hitSphere(q, d, vec3(0.0), 1.0);
  if (hb.y <= 0.0) return bg;
  // 線：視線にいちばん近い辺（覆う割合が最大のもの）と、その深さ
  float cov = 0.0, sLine = 1e9;
  for (int i = 0; i < 32; i++) {
    vec2 r = tesRaySeg(q, d, uTesV[TES_E[i].x], uTesV[TES_E[i].y]);
    float px = max(length(qx + dx * r.y), length(qy + dy * r.y));
    float c = clamp(1.6 - r.x / max(px, 1e-6), 0.0, 1.0);   // 幅およそ 1.6 画素の線
    if (c > cov || (c > 0.0 && c == cov && r.y < sLine)) { cov = c; sLine = r.y; }
  }
  // 面：視線が通る面の数と、そのうち線より手前の数。同じ色・同じ不透明度なので重ねる順番によらない
  int n = 0, nf = 0;
  for (int i = 0; i < 24; i++) {
    ivec4 f = TES_F[i];
    float t = tesQuad(q, d, uTesV[f.x], uTesV[f.y], uTesV[f.z], uTesV[f.w]);
    if (t > 0.0) { n++; if (t < sLine) nf++; }
  }
  const vec3 FACE = vec3(0.80, 0.88, 1.0);
  float a = uTesAlpha;
  float kb = pow(1.0 - a, float(n - nf)), kf = pow(1.0 - a, float(nf));
  vec3 col = bg * kb + FACE * (1.0 - kb);              // 線より奥の面
  col = mix(col, vec3(1.0), cov);                       // 線
  return col * kf + FACE * (1.0 - kf);                  // 線より手前の面
}
`;
