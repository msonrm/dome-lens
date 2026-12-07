// ティーポット（ユタ・ティーポット。Martin Newell、パブリックドメイン。npm の teapot パッケージの三角形分割）
//
// 三角形の集まりを、外接球の半径 1・中心が原点・z が上・注ぎ口が +x の向きにそろえ、
// 光線との交差を GPU で解くための BVH（境界の箱の木）と三角形をテクスチャに詰める。
// 頂点の法線は、同じ位置の頂点をまとめて面の法線を平均したもの（なめらかに見せる）。
// ワイヤーフレームで四角形の対角線を描かないよう、三角形ごとに「見せる辺」を持つ。

import teapotData from "teapot";

export const TEA_TEX_W = 1024;

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const crs = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

export interface TeapotTex { nodes: Float32Array; nodeRows: number; nNode: number; tris: Float32Array; triRows: number; nTri: number }

export function buildTeapot(): TeapotTex {
  const P0 = teapotData.positions as V3[], C = teapotData.cells as V3[];
  // 向き：データは y が上 → 球の座標（x 右、y 奥、z 上）へ。中心と大きさをそろえる
  let mn: V3 = [1e9, 1e9, 1e9], mx: V3 = [-1e9, -1e9, -1e9];
  const P = P0.map(p => [p[0], -p[2], p[1]] as V3);
  for (const p of P) for (let i = 0; i < 3; i++) { mn[i] = Math.min(mn[i], p[i]); mx[i] = Math.max(mx[i], p[i]); }
  const c: V3 = [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2];
  let r = 0;
  for (const p of P) r = Math.max(r, Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]));
  for (const p of P) for (let i = 0; i < 3; i++) p[i] = (p[i] - c[i]) / r;
  // 同じ位置の頂点をまとめて法線を平均（面積の重み）
  const key = (p: V3) => p.map(v => v.toFixed(5)).join(",");
  const id = new Map<string, number>(), vid = P.map(p => { const k = key(p); if (!id.has(k)) id.set(k, id.size); return id.get(k)!; });
  const acc = Array.from({ length: id.size }, () => [0, 0, 0] as V3);
  for (const t of C) {
    const n = crs(sub(P[t[1]], P[t[0]]), sub(P[t[2]], P[t[0]]));
    for (const i of t) for (let k = 0; k < 3; k++) acc[vid[i]][k] += n[k];
  }
  const N0 = P.map((_, i) => { const a = acc[vid[i]], l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l] as V3; });
  // 見せる辺：並んだ 2 枚が辺を共有していれば四角形の対角線なので隠す。ビット k は頂点 k の向かいの辺
  const mask0 = C.map(() => 7);
  for (let k = 0; k + 1 < C.length; k += 2) {
    const a = C[k], b = C[k + 1];
    const sa = a.map(v => vid[v]), sb = b.map(v => vid[v]);
    const shared = sa.filter(v => sb.includes(v));
    if (shared.length !== 2) continue;
    mask0[k] &= ~(1 << sa.findIndex(v => !shared.includes(v)));
    mask0[k + 1] &= ~(1 << sb.findIndex(v => !shared.includes(v)));
  }
  // 1 枚を 4 枚に分け、辺の中点を両端の接平面へ寄せて丸める（Phong tessellation）。輪郭のかどを減らす。
  // 同じ辺の中点は両側の三角形で同じ位置になる（位置と法線が同じ頂点から計算する）
  const Pn: V3[] = P.map(p => [...p] as V3), Nn: V3[] = N0.map(n => [...n] as V3);
  const mid = new Map<string, number>();
  const proj = (m: V3, a: V3, n: V3): V3 => { const k = (m[0] - a[0]) * n[0] + (m[1] - a[1]) * n[1] + (m[2] - a[2]) * n[2]; return [m[0] - n[0] * k, m[1] - n[1] * k, m[2] - n[2] * k]; };
  const midOf = (i: number, j: number) => {
    const k = vid[i] < vid[j] ? `${vid[i]}-${vid[j]}` : `${vid[j]}-${vid[i]}`;
    const got = mid.get(k); if (got !== undefined) return got;
    const a = P[i], b = P[j], m: V3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    const pa = proj(m, a, N0[i]), pb = proj(m, b, N0[j]), al = 0.75;
    Pn.push([0, 1, 2].map(c => m[c] * (1 - al) + al * 0.5 * (pa[c] + pb[c])) as V3);
    const n = [0, 1, 2].map(c => N0[i][c] + N0[j][c]) as V3, l = Math.hypot(n[0], n[1], n[2]) || 1;
    Nn.push([n[0] / l, n[1] / l, n[2] / l]);
    mid.set(k, Pn.length - 1); return Pn.length - 1;
  };
  const C2: V3[] = [], mask: number[] = [];
  C.forEach((t, ti) => {
    const [a, b, c] = t, ab = midOf(a, b), bc = midOf(b, c), ca = midOf(c, a), m = mask0[ti];
    // 親の辺：ビット 0 は bc、1 は ca、2 は ab。子の三角形のうち親の辺に乗る辺だけ見せる
    const E_bc = (m & 1) !== 0, E_ca = (m & 2) !== 0, E_ab = (m & 4) !== 0;
    C2.push([a, ab, ca]); mask.push((E_ca ? 2 : 0) | (E_ab ? 4 : 0));
    C2.push([ab, b, bc]); mask.push((E_bc ? 1 : 0) | (E_ab ? 4 : 0));
    C2.push([ca, bc, c]); mask.push((E_bc ? 1 : 0) | (E_ca ? 2 : 0));
    C2.push([ab, bc, ca]); mask.push(0);
  });

  // 丸めで少しふくらんだ分、外接球の半径を 1 に戻す
  const r2 = Math.max(...Pn.map(p => Math.hypot(p[0], p[1], p[2])));
  for (const p of Pn) for (let i = 0; i < 3; i++) p[i] /= r2;

  // BVH：重心の範囲の長い軸で半分に分ける（葉は 4 枚まで）
  const nT = C2.length;
  const order = Array.from({ length: nT }, (_, i) => i);
  const cen = C2.map(t => [0, 1, 2].map(k => (Pn[t[0]][k] + Pn[t[1]][k] + Pn[t[2]][k]) / 3) as V3);
  const nodes: number[] = [];
  const build = (lo: number, hi: number): number => {
    const me = nodes.length / 8; nodes.push(0, 0, 0, 0, 0, 0, 0, 0);
    const bmn: V3 = [1e9, 1e9, 1e9], bmx: V3 = [-1e9, -1e9, -1e9], cmn: V3 = [1e9, 1e9, 1e9], cmx: V3 = [-1e9, -1e9, -1e9];
    for (let i = lo; i < hi; i++) {
      const t = C2[order[i]];
      for (const v of t) for (let k = 0; k < 3; k++) { bmn[k] = Math.min(bmn[k], Pn[v][k]); bmx[k] = Math.max(bmx[k], Pn[v][k]); }
      for (let k = 0; k < 3; k++) { cmn[k] = Math.min(cmn[k], cen[order[i]][k]); cmx[k] = Math.max(cmx[k], cen[order[i]][k]); }
    }
    const e = 1e-3;
    nodes.splice(me * 8, 8, bmn[0] - e, bmn[1] - e, bmn[2] - e, 0, bmx[0] + e, bmx[1] + e, bmx[2] + e, 0);
    if (hi - lo <= 4) { nodes[me * 8 + 3] = lo; nodes[me * 8 + 7] = hi - lo; return me; }
    const ax = [0, 1, 2].reduce((b, k) => (cmx[k] - cmn[k] > cmx[b] - cmn[b] ? k : b), 0);
    const part = order.slice(lo, hi).sort((a, b) => cen[a][ax] - cen[b][ax]);
    for (let i = lo; i < hi; i++) order[i] = part[i - lo];
    const mid = (lo + hi) >> 1;
    build(lo, mid);                 // 左の子はすぐ次の番号、右の子はその部分木の後
    build(mid, hi);
    // 箱に当たらなかったときに次に調べる番号（この部分木の後）。葉では常に次の番号
    nodes[me * 8 + 3] = nodes.length / 8; nodes[me * 8 + 7] = 0;
    return me;
  };
  build(0, nT);
  const nN = nodes.length / 8;
  const nodeRows = Math.ceil(nN * 2 / TEA_TEX_W), triRows = Math.ceil(nT * 6 / TEA_TEX_W);
  const nb = new Float32Array(nodeRows * TEA_TEX_W * 4); nb.set(nodes);
  // 三角形：6 テクセル（頂点 3 つ（w は 1 つ目だけ見せる辺）、法線 3 つ）を BVH の並び順で
  const tb = new Float32Array(triRows * TEA_TEX_W * 4);
  order.forEach((ti, j) => {
    const t = C2[ti], o = j * 24;
    for (let k = 0; k < 3; k++) {
      tb.set([...Pn[t[k]], k === 0 ? mask[ti] : 0], o + k * 4);
      tb.set([...Nn[t[k]], 0], o + 12 + k * 4);
    }
  });
  return { nodes: nb, nodeRows, nNode: nN, tris: tb, triRows, nTri: nT };
}

// ---------- シェーダ（sphereScene.ts に埋め込む） ----------
export const TEAPOT_GLSL = `
uniform highp sampler2D uTeaNode, uTeaTri;
uniform int uTeaNodeN;       // BVH の節の数
uniform int uTeaMat;        // 0 陶器・プラスチック、1 金属、2 ガラス、3 ワイヤーフレーム（透ける）、4 トゥーン、5 法線、6 ワイヤーフレーム（隠線消去）
uniform vec3 uTeaCol;       // 色（金属では映り込みの色合い、ワイヤーフレームでは線の色）
uniform int uTeaLights;     // 0 1 灯（部屋の光）、1 3 灯（見る人に固定：正面・補助・輪郭）
// 横 1024 のテクスチャの i 番目。引数の sampler2D にも highp を付ける（付けないと精度が lowp 扱いになり、
// それを守るスマホの GPU では読んだ値が 16 ビットの浮動小数に丸められ、2048 を超える番号がずれる）
vec4 teaTex(highp sampler2D s, int i){ return texelFetch(s, ivec2(i & ${TEA_TEX_W - 1}, i >> ${Math.log2(TEA_TEX_W)}), 0); }
// 三角形 tri と光線の交差（Möller–Trumbore）。tMin より先で tBest より手前に当たれば更新する。
// ループの中で continue / break を使わない（一部のスマホの GPU のドライバで、入れ子のループの continue が誤る）
void teaTri(vec3 q, vec3 d, float tMin, int tri, inout float tBest, inout int triBest, inout vec2 bcBest){
  vec3 v0 = teaTex(uTeaTri, tri * 6).xyz, v1 = teaTex(uTeaTri, tri * 6 + 1).xyz, v2 = teaTex(uTeaTri, tri * 6 + 2).xyz;
  vec3 e1 = v1 - v0, e2 = v2 - v0, p = cross(d, e2);
  float det = dot(e1, p);
  if (abs(det) < 1e-12) return;
  float inv = 1.0 / det;
  vec3 s = q - v0;
  float u = dot(s, p) * inv;
  vec3 qq = cross(s, e1);
  float v = dot(d, qq) * inv;
  float t = dot(e2, qq) * inv;
  bool ok = u >= -1e-5 && v >= -1e-5 && u + v <= 1.00001 && t > tMin && t < tBest;
  if (ok) { tBest = t; triBest = tri; bcBest = vec2(u, v); }
}
// 光線 q + t d（ティーポットの座標）と三角形の交差。一番近いもの（t が tMin より先、tMax より手前）。
// 配列のスタックを使わず、節を前から順にたどる（箱に当たらなければ部分木の後へ飛ぶ）
bool teaHit(vec3 q, vec3 d, float tMin, float tMax, out float tH, out int triH, out vec2 bcH){
  // 0 で割らないよう、向きの成分はごく小さな値で下支えする
  vec3 sg = vec3(greaterThanEqual(d, vec3(0.0))) * 2.0 - 1.0;
  vec3 id = sg / max(abs(d), vec3(1e-7));
  tH = tMax; triH = -1; bcH = vec2(0.0);
  // 三角形を調べる所は 1 か所だけにする（葉の三角形を並べて呼ぶと、一部のスマホの GPU で一部が抜ける）
  // 1 回のくり返しで「葉に残った三角形を 1 枚調べる」か「箱を 1 つ調べる」のどちらかをする
  int ni = 0, tc = 0, te = 0;
  for (int it = 0; it < 16384; it++) {
    if (tc < te) {
      teaTri(q, d, tMin, tc, tH, triH, bcH);
      tc++;
    } else {
      if (ni >= uTeaNodeN) break;
      vec4 a = teaTex(uTeaNode, ni * 2), b = teaTex(uTeaNode, ni * 2 + 1);
      vec3 t0 = (a.xyz - q) * id, t1 = (b.xyz - q) * id;
      vec3 tn = min(t0, t1), tf = max(t0, t1);
      float n0 = max(max(tn.x, tn.y), max(tn.z, tMin)), f0 = min(min(tf.x, tf.y), min(tf.z, tH));
      int cnt = int(b.w + 0.5), aw = int(a.w + 0.5);
      bool hit = n0 <= f0 + 1e-5;
      if (hit && cnt > 0) { tc = aw; te = aw + cnt; }   // 葉：次から三角形を順に調べる
      ni = (hit || cnt > 0) ? ni + 1 : aw;              // 当たりか葉なら次の番号、外れた節は部分木を飛ばす
    }
  }
  return triH >= 0;
}
// 交点のなめらかな法線（ティーポットの座標）
vec3 teaNormal(int tri, vec2 bc){
  vec3 n0 = teaTex(uTeaTri, tri * 6 + 3).xyz, n1 = teaTex(uTeaTri, tri * 6 + 4).xyz, n2 = teaTex(uTeaTri, tri * 6 + 5).xyz;
  return normalize(n0 * (1.0 - bc.x - bc.y) + n1 * bc.x + n2 * bc.y);
}
// 見せる辺までの近さ（重心座標の最小値。対角線の辺は除く）
float teaEdge(int tri, vec2 bc){
  int m = int(teaTex(uTeaTri, tri * 6).w + 0.5);
  vec3 w = vec3(1.0 - bc.x - bc.y, bc.x, bc.y);
  float e = 1e9;
  if ((m & 1) != 0) e = min(e, w.x);
  if ((m & 2) != 0) e = min(e, w.y);
  if ((m & 4) != 0) e = min(e, w.z);
  return e;
}
`;

// 描画（sphereScene.ts の mirrorEnv・wallShade・toPolyM の後に置く）
export const TEAPOT_RENDER_GLSL = `
// 光 k の向き（端末座標）と色。3 灯は見る人に固定（画面の手前が +z）
int teaLightN(){ return uTeaLights == 1 ? 3 : 1; }
void teaLight(int k, vec3 L, out vec3 dir, out vec3 lc){
  if (uTeaLights == 0) { dir = L; lc = vec3(1.0); return; }
  if (k == 0) { dir = normalize(vec3(-0.55, 0.55, 0.65)); lc = vec3(1.0, 0.95, 0.88); }        // 正面（左上手前）
  else if (k == 1) { dir = normalize(vec3(0.8, -0.3, 0.5)); lc = vec3(0.30, 0.34, 0.42); }      // 補助（右下、弱く青み）
  else { dir = normalize(vec3(0.25, 0.8, -0.55)); lc = vec3(0.95); }                           // 輪郭（奥から）
}
// 点 p から見せる辺までの距離（ティーポットの座標）。配列を使わずに書く（スマホの GPU 向け）
float segDistT(vec3 p, vec3 a, vec3 b){
  vec3 ab = b - a;
  float h = clamp(dot(p - a, ab) / dot(ab, ab), 0.0, 1.0);
  return length(p - a - ab * h);
}
float teaWireDist(int tri, vec3 p){
  vec4 t0 = teaTex(uTeaTri, tri * 6);
  vec3 v0 = t0.xyz, v1 = teaTex(uTeaTri, tri * 6 + 1).xyz, v2 = teaTex(uTeaTri, tri * 6 + 2).xyz;
  int m = int(t0.w + 0.5);
  float best = 1e9;
  if ((m & 1) != 0) best = min(best, segDistT(p, v1, v2));
  if ((m & 2) != 0) best = min(best, segDistT(p, v2, v0));
  if ((m & 4) != 0) best = min(best, segDistT(p, v0, v1));
  return best;
}
// 映り込む景色：内壁に当たればその模様、上（ガラスの外）へ抜けるなら、インカメラの映像か、
// なければ撮影スタジオのような柔らかい明るさ（上ほど明るく、光の向きに大きな光の面）
vec3 teaEnv(vec3 X, vec3 r, vec3 L){
  vec3 C = vec3(0.0, 0.0, uCz);
  vec2 hs = hitSphere(X, r, C, uR);
  vec3 W = X + r * max(hs.y, 0.0);
  if (W.z <= uZb + 0.01 || uCamOn) return mirrorEnv(X, r, L);
  vec3 e = mix(vec3(0.16, 0.17, 0.19), vec3(0.50, 0.52, 0.56), smoothstep(0.0, 0.9, r.z));
  for (int k = 0; k < 3; k++) {
    if (k >= teaLightN()) break;
    vec3 ld, lc; teaLight(k, L, ld, lc);
    e += lc * smoothstep(0.80, 0.93, dot(r, ld)) * 1.4;
  }
  return e;
}
vec3 teapotRender(vec3 ro, vec3 rd, vec3 L, vec3 V){
  vec3 C = vec3(0.0, 0.0, uCz);
  vec2 hs = hitSphere(ro, rd, C, uR);
  vec3 W = ro + rd * max(hs.y, 0.0);
  vec3 bg = W.z > uZb + 0.01 ? vec3(0.01, 0.012, 0.02) : wallShade(W, L);
  mat3 M = toPolyM(), Mi = transpose(M);
  float S = uInnerR;
  vec3 q = M * (ro - C) / S, d = M * rd;
  vec2 hb = hitSphere(q, d, vec3(0.0), 1.0);
  if (hb.y <= 0.0) return bg;
  float tMin = max(hb.x, 0.0), tMax = hb.y + 1e-3;
  float t; int tri; vec2 bc;
  if (uTeaMat == 3 || uTeaMat == 6) {
    // ワイヤーフレーム：3 は視線が通るすべての面の辺を、手前から重ねる（裏の辺は少し暗く）。
    // 6 は隠線消去：いちばん手前の面の辺だけ描き、面は暗い色で塗って奥を隠す
    bool hidden = uTeaMat == 6;
    float px = 0.7 * length(fwidth(q));          // 1 画素の大きさ（ティーポットの座標）
    vec3 acc = vec3(0.0); float tr = 1.0;
    float tm = tMin;
    for (int i = 0; i < 12; i++) {
      if (!teaHit(q, d, tm, tMax, t, tri, bc)) break;
      if (hidden && i > 0) break;
      vec3 p = q + d * t;
      vec3 nl = teaNormal(tri, bc);
      bool front = dot(nl, d) < 0.0;
      float w = max(0.006, px);
      float a = 1.0 - smoothstep(w - px, w + px, teaWireDist(tri, p));
      vec3 lc = front ? uTeaCol : uTeaCol * 0.62;   // 線は「色」の色。裏の線は暗く
      a *= front ? 1.0 : 0.9;
      acc += tr * a * lc; tr *= 1.0 - a;
      if (hidden) { acc += tr * (vec3(0.025) + uTeaCol * 0.04); tr = 0.0; break; }
      tm = t + 1e-4;
      if (tr < 0.03) break;
    }
    return acc + tr * bg * 0.85;
  }
  if (!teaHit(q, d, tMin, tMax, t, tri, bc)) return bg;
  vec3 p = q + d * t;
  vec3 nl = teaNormal(tri, bc);
  if (dot(nl, d) > 0.0) nl = -nl;                // ふたのすき間などから内側の面が見えるとき
  vec3 n = Mi * nl;
  vec3 X = C + Mi * p * S;
  if (uTeaMat == 5) return n * 0.5 + 0.5;
  // 光ごとの当たり具合（正面の光だけ、ティーポット自身の影を調べる）
  vec3 dif = vec3(0.0), spc = vec3(0.0);
  float shin = uTeaMat == 1 ? 220.0 : uTeaMat == 2 ? 300.0 : 70.0;
  vec3 keyDir; vec3 keyCol; teaLight(0, L, keyDir, keyCol);
  float tS; int triS; vec2 bcS;
  // 粗い三角形の影が、光と平行に近い所で縞にならないよう、光に背を向けかけた所では影を薄める
  float sh = teaHit(p + nl * 8e-3, M * keyDir, 1e-3, 3.0, tS, triS, bcS) ? 0.25 : 1.0;
  sh = mix(1.0, sh, smoothstep(0.05, 0.3, dot(n, keyDir)));
  for (int k = 0; k < 3; k++) {
    if (k >= teaLightN()) break;
    vec3 ld, lc; teaLight(k, L, ld, lc);
    float s = k == 0 ? sh : 1.0;
    dif += lc * max(dot(n, ld), 0.0) * s;
    spc += lc * pow(max(dot(n, normalize(ld + V)), 0.0), shin) * s;
  }
  float nv = max(dot(n, V), 0.0);
  if (uTeaMat == 4) {
    // トゥーン：明るさを 3 段に、照りは白い点、輪郭は濃い線
    float lam = max(dot(n, keyDir), 0.0) * sh;
    float lv = lam < 0.12 ? 0.35 : lam < 0.55 ? 0.68 : 1.0;
    vec3 c = uTeaCol * lv;
    if (pow(max(dot(n, normalize(keyDir + V)), 0.0), 60.0) * sh > 0.5) c = vec3(1.0);
    float ol = 1.0 - smoothstep(0.3, 0.4, nv);
    return mix(c, vec3(0.05, 0.04, 0.06), ol);
  }
  vec3 r = reflect(rd, n);
  // 映り込み：反射した先が自分自身なら暗く、そうでなければ内壁（とインカメラの映像）
  vec3 env;
  if (uTeaMat != 0 && teaHit(p + nl * 2e-3, M * r, 1e-3, 3.0, tS, triS, bcS)) env = uTeaCol * 0.12 + bg * 0.05;
  else env = teaEnv(X, r, L);
  float fr = pow(1.0 - nv, 5.0);
  if (uTeaMat == 1) {
    // 金属：映り込みを色合いで染め、縁ほど白っぽく
    vec3 F = mix(uTeaCol, vec3(1.0), fr);
    return env * F * 0.95 + spc * mix(uTeaCol, vec3(1.0), 0.5) * 1.2 + uTeaCol * dif * 0.08;
  }
  if (uTeaMat == 2) {
    // ガラス：反射と屈折。中を通る光線を、面に当たるたびに屈折（全反射なら反射）させて追う
    float F = 0.04 + 0.96 * fr;
    vec3 dir = refract(d, nl, 1.0 / 1.5), pos = p;
    bool inside = true;
    float travel = 0.0;
    for (int i = 0; i < 6; i++) {
      if (!teaHit(pos, dir, 1e-3, 3.0, tS, triS, bcS)) break;
      vec3 pn = pos + dir * tS;
      if (inside) travel += tS;
      vec3 nn = teaNormal(triS, bcS);
      if (dot(nn, dir) > 0.0) nn = -nn;        // 光線に向かう向きの法線
      vec3 nd = refract(dir, nn, inside ? 1.5 : 1.0 / 1.5);
      if (dot(nd, nd) < 1e-6) nd = reflect(dir, nn); else inside = !inside;
      dir = nd; pos = pn + dir * 1e-3;
    }
    vec3 Xo = C + Mi * pos * S;
    // データのティーポットには底がないので、中から何にも当たらず抜けた光線もそのまま外の景色を見る
    vec3 trans = teaEnv(Xo, Mi * dir, L);
    trans *= mix(vec3(1.0), uTeaCol, 0.25) * exp(-travel * 0.2);
    return mix(trans, env, F) + spc * 1.3;
  }
  // 陶器・プラスチック：拡散と照り、ほんの少しの映り込み
  vec3 amb = uTeaCol * (uTeaLights == 1 ? 0.10 : 0.14);
  return amb + uTeaCol * dif * 0.85 + spc * 0.5 + env * (0.04 + 0.25 * fr);
}
`;

// 内壁に落とす影（sphereScene.ts の toPolyM の後に置く）。
// 三角形で調べると重いので、胴・ふた・つまみ・注ぎ口・取っ手を単純な形で置き換えた距離場を、
// 内壁の点から光の方へたどる。形からの距離をぼかしの幅で割った値のいちばん小さい所で影の濃さを決める
export const TEAPOT_SHADOW_GLSL = `
// だ円体のおおよその距離（中心 c、半径 r）
float teaSdEll(vec3 p, vec3 c, vec3 r){
  p -= c;
  float k0 = length(p / r), k1 = length(p / (r * r));
  return k0 * (k0 - 1.0) / k1;
}
// なめらかな合併（k の幅でつなぎ目に丸みを付け、付属の部品が胴から離れて見えないようにする）
float teaSmin(float a, float b, float k){ float h = max(k - abs(a - b), 0.0) / k; return min(a, b) - h * h * k * 0.25; }
// 点 p から、a から b へ太さが r1 から r2 へ変わる管までの距離
float teaTube(vec3 p, vec3 a, vec3 b, float r1, float r2){
  vec3 ba = b - a;
  float h = clamp(dot(p - a, ba) / dot(ba, ba), 0.0, 1.0);
  return length(p - a - ba * h) - mix(r1, r2, h);
}
// 置き換えた形までの距離（ティーポットの座標：外接球の半径 1、z が上、注ぎ口が +x）
float teaProxy(vec3 p){
  // 胴：いちばん太い高さ（z = −0.2）より下は低いだ円体にして、底へ向かって絞る。底と口の高さで切る
  vec3 rb = p.z < -0.2 ? vec3(0.6, 0.6, 0.45) : vec3(0.6, 0.6, 0.69);
  float d = max(teaSdEll(p, vec3(0.0, 0.0, -0.2), rb), max(-0.47 - p.z, p.z - 0.29));
  d = min(d, teaSdEll(p, vec3(0.0, 0.0, 0.27), vec3(0.43, 0.43, 0.08)));             // ふた
  d = teaSmin(d, teaSdEll(p, vec3(0.0, 0.0, 0.41), vec3(0.10, 0.10, 0.07)), 0.06);   // つまみ
  // 注ぎ口：胴の中の根元から立ち上がり、先は寝かせる。先へ細くなる
  float sp = min(teaTube(p, vec3(0.50, 0.0, -0.12), vec3(0.76, 0.0, 0.17), 0.10, 0.06),
                 teaTube(p, vec3(0.76, 0.0, 0.17), vec3(0.95, 0.0, 0.26), 0.06, 0.04));
  d = teaSmin(d, sp, 0.08);
  // 取っ手：xz 面のだ円の輪。内側の半分は胴に埋まる
  vec2 e = vec2((p.x + 0.70) / 0.22, (p.z + 0.03) / 0.25);
  float ring = length(vec2((length(e) - 1.0) * 0.23, p.y)) - 0.045;
  d = teaSmin(d, ring, 0.08);
  return d;
}
// 内壁の点 W に落ちる影の濃さ（0〜1）
float teaShadow(vec3 W, vec3 L){
  vec3 C = vec3(0.0, 0.0, uCz);
  mat3 M = toPolyM();
  float S = uInnerR;
  vec3 q = M * (W - C) / S, d = M * L;
  // 外接球（少し大きめ）に光線が入る範囲だけたどる
  float b = dot(q, d), c = dot(q, q) - 1.1 * 1.1, disc = b * b - c;
  if (disc <= 0.0) return 0.0;
  float sq = sqrt(disc), t = max(-b - sq, 0.0), t1 = -b + sq;
  if (t1 <= 0.0) return 0.0;
  float res = 1.0;
  for (int i = 0; i < 40; i++) {
    float h = teaProxy(q + d * t);
    float w = (0.2 + 0.04 * t * S) / S;            // その距離でのぼかしの幅（多面体の影より狭め。取っ手や注ぎ口のつけ根が薄れて離れて見えないよう）
    res = min(res, h / w);
    if (res < -1.0 || t > t1) break;
    t += clamp(abs(h), 0.01, 0.15);
  }
  float a = uTeaMat == 2 ? 0.45 : uTeaMat == 3 ? 0.25 : 1.0;   // ガラスと透けるワイヤーフレームは薄く
  return (1.0 - smoothstep(-1.0, 1.0, res)) * a;
}
`;
