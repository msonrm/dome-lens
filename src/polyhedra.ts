// 正多面体と半正多面体（アルキメデスの立体）
//
// 頂点の座標（符号と並べ替えの組み合わせ）から、外接球の半径を 1 にそろえ、
// 凸包の面（外向きの単位法線 n と原点からの距離 d、面の辺の数）を求める。
// シェーダでは面の平面の集まりとして光線との交差を解く（凸なので、入る面と出る面の2枚）。

type V = [number, number, number];

export interface Face {
  n: V; d: number;        // 外向きの単位法線と原点からの距離
  sides: number;          // 辺の数（色分けに使う）
  // 凸でない多面体（星型・複合）だけ：面の多角形の辺（面内の内向きの単位法線 e と e·p ≥ c が内側）。
  // 点が面の内側なのは、辺の内側になる数が need 以上のとき（凸多角形は全部、五芒星は 5 本中 4 本）
  edges?: { e: V; c: number }[]; need?: number;
  // 凸でない多面体だけ：面の多角形の輪郭の頂点（順に結んだ折れ線。五芒星は先端と内側のかどの 10 点）。
  // 影の縁をぼかすとき、輪郭までの本当の距離を測るのに使う
  outline?: V[];
  color?: number;         // 塗り分けの番号（複合は成分、星型は向かい合う面の組）
}
export type PolyGroup = "正多面体" | "半正多面体" | "星型正多面体" | "複合多面体";
export interface Polyhedron {
  name: string; group: PolyGroup; faces: Face[];
  general: boolean;       // 凸でない（面の多角形を1枚ずつ光線と交差させて描く）
}

const phi = (1 + Math.sqrt(5)) / 2;

/** (x, y, z) の符号の組み合わせ（0 の成分は符号を変えない） */
function signs(v: V): V[] {
  let out: V[] = [[v[0], v[1], v[2]]];
  for (let i = 0; i < 3; i++) {
    if (v[i] === 0) continue;
    out = out.flatMap(p => { const q: V = [p[0], p[1], p[2]]; q[i] = -q[i]; return [p, q]; });
  }
  return out;
}
const evenPerms = (v: V): V[] => [[v[0], v[1], v[2]], [v[1], v[2], v[0]], [v[2], v[0], v[1]]];
const oddPerms = (v: V): V[] => [[v[1], v[0], v[2]], [v[0], v[2], v[1]], [v[2], v[1], v[0]]];
const allPerms = (v: V): V[] => [...evenPerms(v), ...oddPerms(v)];
const plusCount = (v: V) => v.filter(x => x > 0).length;

/** 重複を除く */
function uniq(vs: V[]): V[] {
  const out: V[] = [];
  for (const v of vs) if (!out.some(u => Math.hypot(u[0] - v[0], u[1] - v[1], u[2] - v[2]) < 1e-6)) out.push(v);
  return out;
}
const ev = (...bases: V[]) => uniq(bases.flatMap(b => evenPerms(b).flatMap(signs)));
const al = (...bases: V[]) => uniq(bases.flatMap(b => allPerms(b).flatMap(signs)));

// 変形立方体：トリボナッチ定数
const tri = (1 + Math.cbrt(19 + 3 * Math.sqrt(33)) + Math.cbrt(19 - 3 * Math.sqrt(33))) / 3;
function snubCube(): V[] {
  const b: V = [1, 1 / tri, tri];
  const e = evenPerms(b).flatMap(signs).filter(v => plusCount(v) % 2 === 1);
  const o = oddPerms(b).flatMap(signs).filter(v => plusCount(v) % 2 === 0);
  return uniq([...e, ...o]);
}
// 変形十二面体：頂点の1つ (2α, 2, 2β) を、正二十面体の回転群（60 個の回転）で移した 60 点
type M = number[];   // 3×3 行列（行優先）
const mul = (A: M, B: M): M => [0, 1, 2].flatMap(i => [0, 1, 2].map(j => A[i * 3] * B[j] + A[i * 3 + 1] * B[3 + j] + A[i * 3 + 2] * B[6 + j]));
function icoRotations(): M[] {
  // 生成元：座標の巡回、2軸の符号反転、(0, 1, φ) まわりの 72° 回転
  const k = Math.hypot(1, phi), u = [0, 1 / k, phi / k], c = Math.cos(2 * Math.PI / 5), s = Math.sin(2 * Math.PI / 5);
  const rot: M = [0, 1, 2].flatMap(i => [0, 1, 2].map(j =>
    (i === j ? c : 0) + (1 - c) * u[i] * u[j] + s * ([0, -u[2], u[1], u[2], 0, -u[0], -u[1], u[0], 0][i * 3 + j])));
  const gens: M[] = [[0, 1, 0, 0, 0, 1, 1, 0, 0], [1, 0, 0, 0, -1, 0, 0, 0, -1], rot];
  const group: M[] = [[1, 0, 0, 0, 1, 0, 0, 0, 1]];
  for (let i = 0; i < group.length && group.length < 60; i++) {
    for (const g of gens) {
      const m = mul(g, group[i]);
      if (!group.some(h => h.every((x, j) => Math.abs(x - m[j]) < 1e-9))) group.push(m);
    }
  }
  return group;
}
function snubDodeca(): V[] {
  // ξ³ − 2ξ = φ の実数解（ニュートン法）
  let x = 1.7;
  for (let i = 0; i < 50; i++) x -= (x ** 3 - 2 * x - phi) / (3 * x * x - 2);
  const a = x - 1 / x, b = x * phi + phi * phi + phi / x;
  const v: V = [2, 2 * a, 2 * b];   // 回転群の向き（掌性）に合わせて x と y を入れ替えたもの
  return uniq(icoRotations().map(m => [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]] as V));
}

const s2 = Math.SQRT2;
const DEFS: { name: string; verts: () => V[] }[] = [
  // 正多面体
  { name: "正四面体", verts: () => [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]] },
  { name: "立方体", verts: () => al([1, 1, 1]) },
  { name: "正八面体", verts: () => al([1, 0, 0]) },
  { name: "正十二面体", verts: () => uniq([...al([1, 1, 1]), ...ev([0, 1 / phi, phi])]) },
  { name: "正二十面体", verts: () => ev([0, 1, phi]) },
  // 半正多面体
  { name: "切頂四面体", verts: () => uniq(allPerms([3, 1, 1]).flatMap(signs).filter(v => (3 - plusCount(v)) % 2 === 0)) },
  { name: "立方八面体", verts: () => al([1, 1, 0]) },
  { name: "切頂六面体", verts: () => al([s2 - 1, 1, 1]) },
  { name: "切頂八面体", verts: () => al([0, 1, 2]) },
  { name: "斜方立方八面体", verts: () => al([1, 1, 1 + s2]) },
  { name: "斜方切頂立方八面体", verts: () => al([1, 1 + s2, 1 + 2 * s2]) },
  { name: "変形立方体", verts: snubCube },
  { name: "二十・十二面体", verts: () => uniq([...al([0, 0, phi]), ...ev([0.5, phi / 2, phi * phi / 2])]) },
  { name: "切頂十二面体", verts: () => ev([0, 1 / phi, 2 + phi], [1 / phi, phi, 2 * phi], [phi, 2, phi + 1]) },
  { name: "切頂二十面体", verts: () => ev([0, 1, 3 * phi], [1, 2 + phi, 2 * phi], [phi, 2, phi ** 3]) },
  { name: "斜方二十・十二面体", verts: () => ev([1, 1, phi ** 3], [phi * phi, phi, 2 * phi], [2 + phi, 0, phi * phi]) },
  { name: "斜方切頂二十・十二面体", verts: () => ev([1 / phi, 1 / phi, 3 + phi], [2 / phi, phi, 1 + 2 * phi], [1 / phi, phi * phi, -1 + 3 * phi], [2 * phi - 1, 2, 2 + phi], [phi, 3, 2 * phi]) },
  { name: "変形十二面体", verts: snubDodeca },
];

const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dotV = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const crossV = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const lenV = (a: V) => Math.hypot(a[0], a[1], a[2]);

/** 頂点（どれも中心から等距離）から凸包の面を求める。隣り合う2辺が張る平面のうち、全頂点が片側にあるもの。
 *  verts には面の頂点（順不同）を入れる */
function hullFaces(raw: V[], unit = true): (Face & { verts: V[] })[] {
  const r = unit ? lenV(raw[0]) : 1;
  const vs = raw.map(v => [v[0] / r, v[1] / r, v[2] / r] as V);
  let e = Infinity;
  for (let i = 0; i < vs.length; i++) for (let j = i + 1; j < vs.length; j++) e = Math.min(e, lenV(sub(vs[i], vs[j])));
  const nb = vs.map(a => vs.map((b, j) => j).filter(j => { const l = lenV(sub(vs[j], a)); return l > 1e-9 && l < e * 1.001; }));
  const faces: (Face & { verts: V[] })[] = [];
  const eps = 1e-6 * lenV(vs[0]);
  vs.forEach((a, i) => {
    const ns = nb[i];
    for (let p = 0; p < ns.length; p++) for (let q = p + 1; q < ns.length; q++) {
      let n = crossV(sub(vs[ns[p]], a), sub(vs[ns[q]], a));
      const l = lenV(n); if (l < 1e-12) continue;
      n = [n[0] / l, n[1] / l, n[2] / l];
      let d = dotV(n, a);
      if (d < 0) { n = [-n[0], -n[1], -n[2]]; d = -d; }
      if (vs.some(v => dotV(n, v) > d + eps)) continue;
      if (faces.some(f => dotV(f.n, n) > 1 - 1e-6)) continue;
      const verts = vs.filter(v => Math.abs(dotV(n, v) - d) < eps);
      faces.push({ n, d, sides: verts.length, verts });
    }
  });
  return faces;
}

// ---------- 凸でない多面体：面を多角形として組み立てる ----------

const scaleV = (a: V, k: number): V => [a[0] * k, a[1] * k, a[2] * k];
const normV = (a: V): V => scaleV(a, 1 / lenV(a));

/** 平面 (n, d) 上の頂点を n のまわりの角度順に並べ、step 個おきにたどった多角形の面にする（step 2 で五芒星） */
function polygonFace(n: V, d: number, verts: V[], step: number, color: number): Face {
  const c0 = scaleV(n, d);
  const u = normV(sub(verts[0], c0)), w = crossV(n, u);
  const ring = [...verts].sort((a, b) =>
    Math.atan2(dotV(sub(a, c0), w), dotV(sub(a, c0), u)) - Math.atan2(dotV(sub(b, c0), w), dotV(sub(b, c0), u)));
  const k = ring.length;
  const edges: { e: V; c: number }[] = [];
  for (let i = 0; i < k; i++) {
    const a = ring[(i * step) % k], b = ring[((i + 1) * step) % k];
    let e = normV(crossV(n, sub(b, a)));
    if (dotV(e, sub(c0, a)) < 0) e = scaleV(e, -1);   // 面の中心の側を内側に
    edges.push({ e, c: dotV(e, a) });
  }
  // 輪郭：凸ならそのまま。五芒星は隣り合う先端 A・B の間に、A から出る弦と B から出る弦の交点を入れる
  let outline: V[] = ring;
  if (step !== 1) {
    const at = (i: number) => ring[((i % k) + k) % k];
    const uv = (p: V) => [dotV(sub(p, c0), u), dotV(sub(p, c0), w)];
    const back = (x: number, y: number): V => [c0[0] + u[0] * x + w[0] * y, c0[1] + u[1] * x + w[1] * y, c0[2] + u[2] * x + w[2] * y];
    outline = [];
    for (let j = 0; j < k; j++) {
      const [ax, ay] = uv(at(j)), [a2x, a2y] = uv(at(j + step));
      const [bx, by] = uv(at(j + 1)), [b2x, b2y] = uv(at(j + 1 - step));
      const dax = a2x - ax, day = a2y - ay, dbx = b2x - bx, dby = b2y - by;
      const s = ((bx - ax) * dby - (by - ay) * dbx) / (dax * dby - day * dbx);
      outline.push(at(j), back(ax + dax * s, ay + day * s));
    }
  }
  return { n, d, sides: k, edges, need: step === 1 ? k : k - 1, outline, color };
}

/** 複合多面体：凸な成分（頂点の組）の面を合わせ、外接球の半径を 1 にそろえる */
function compound(parts: V[][]): Face[] {
  const R = Math.max(...parts.flat().map(lenV));
  return parts.flatMap((vs, ci) => hullFaces(vs.map(v => scaleV(v, 1 / R)), false)
    .map(f => polygonFace(f.n, f.d, f.verts, 1, ci)));
}

/** 正多面体の双対（稜の中点で辺どうしが直交して交わる大きさ） */
function dualVerts(vs: V[]): V[] {
  const faces = hullFaces(vs, false);
  let e = Infinity, m: V = vs[0];
  for (const v of vs.slice(1)) { const l = lenV(sub(v, vs[0])); if (l < e) { e = l; m = v; } }
  const rho2 = dotV(scaleV([vs[0][0] + m[0], vs[0][1] + m[1], vs[0][2] + m[2]], 0.5), scaleV([vs[0][0] + m[0], vs[0][1] + m[1], vs[0][2] + m[2]], 0.5));
  return faces.map(f => scaleV(f.n, rho2 / f.d));
}

/** 頂点の組を回転群で移した像（重なるものは除く） */
function images(vs: V[], group: number[][]): V[][] {
  const out: V[][] = [];
  for (const m of group) {
    const w = vs.map(v => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]] as V);
    if (!out.some(o => w.every(a => o.some(b => lenV(sub(a, b)) < 1e-6)))) out.push(w);
  }
  return out;
}
/** 軸 ax（0 x、1 y、2 z）まわりに 45° 回す */
function rot45(vs: V[], ax: number): V[] {
  const c = Math.SQRT1_2, i = (ax + 1) % 3, j = (ax + 2) % 3;
  return vs.map(v => { const w: V = [v[0], v[1], v[2]]; w[i] = c * v[i] - c * v[j]; w[j] = c * v[i] + c * v[j]; return w; });
}

/** 向かい合う面の組ごとに番号をふる */
function pairColors(faces: Face[]): Face[] {
  const axes: V[] = [];
  return faces.map(f => {
    let k = axes.findIndex(a => Math.abs(dotV(a, f.n)) > 1 - 1e-6);
    if (k < 0) { axes.push(f.n); k = axes.length - 1; }
    return { ...f, color: k };
  });
}

// ケプラー・ポアンソの星型正多面体。頂点は正二十面体か正十二面体の頂点と同じ並び
const ICO = ev([0, 1, phi]).map(normV);
let dodCache: V[] | null = null;
const dod = () => (dodCache ??= dualVerts(ICO).map(normV));   // ICO と向きのそろった正十二面体
/** 法線 u（正二十面体の頂点の向き）の平面のうち、pts の頂点が u·v = h で5つ並ぶもの */
function ringFaces(pts: V[], h: number, step: number): Face[] {
  return pairColors(ICO.map(u => polygonFace(u, h, pts.filter(v => Math.abs(dotV(u, v) - h) < 1e-6), step, 0)));
}
function greatIcosahedron(): Face[] {
  // 正二十面体の頂点で、互いに2つ隣（u·v = −1/√5）どうしの3点が作る三角形
  const h = -1 / Math.sqrt(5), faces: Face[] = [];
  for (let a = 0; a < 12; a++) for (let b = a + 1; b < 12; b++) for (let c = b + 1; c < 12; c++) {
    const [A, B, C] = [ICO[a], ICO[b], ICO[c]];
    if ([dotV(A, B), dotV(B, C), dotV(A, C)].some(x => Math.abs(x - h) > 1e-6)) continue;
    let n = normV(crossV(sub(B, A), sub(C, A)));
    let d = dotV(n, A);
    if (d < 0) { n = scaleV(n, -1); d = -d; }
    faces.push(polygonFace(n, d, [A, B, C], 1, 0));
  }
  return pairColors(faces);
}
const dodRing2 = () => Math.min(...dod().map(v => dotV(v, ICO[0])).filter(x => x > 1e-6));   // 正十二面体の頂点の、面の法線方向の2段目の高さ

const TET: V[] = [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]];
const CUBE = al([1, 1, 1]), OCTA = al([1, 0, 0]);
const DOD_RAW = uniq([...al([1, 1, 1]), ...ev([0, 1 / phi, phi])]), ICO_RAW = ev([0, 1, phi]);

const GENERAL: { name: string; group: PolyGroup; faces: () => Face[] }[] = [
  { name: "小星型十二面体", group: "星型正多面体", faces: () => ringFaces(ICO, 1 / Math.sqrt(5), 2) },
  { name: "大十二面体", group: "星型正多面体", faces: () => ringFaces(ICO, 1 / Math.sqrt(5), 1) },
  { name: "大星型十二面体", group: "星型正多面体", faces: () => ringFaces(dod(), dodRing2(), 2) },
  { name: "大二十面体", group: "星型正多面体", faces: greatIcosahedron },
  { name: "星型八面体", group: "複合多面体", faces: () => compound([TET, TET.map(v => scaleV(v, -1))]) },
  { name: "立方体と正八面体", group: "複合多面体", faces: () => compound([CUBE, dualVerts(CUBE)]) },
  { name: "正十二面体と正二十面体", group: "複合多面体", faces: () => compound([DOD_RAW, dualVerts(DOD_RAW)]) },
  { name: "5つの正四面体", group: "複合多面体", faces: () => compound(images(TET, icoRotations())) },
  { name: "5つの立方体", group: "複合多面体", faces: () => compound(images(CUBE, icoRotations())) },
  { name: "3つの立方体", group: "複合多面体", faces: () => compound([0, 1, 2].map(a => rot45(CUBE, a))) },
  { name: "3つの正八面体", group: "複合多面体", faces: () => compound([0, 1, 2].map(a => rot45(OCTA, a))) },
];

let cache: Polyhedron[] | null = null;
export function polyhedra(): Polyhedron[] {
  if (!cache) cache = [
    ...DEFS.map((def, i) => ({ name: def.name, group: (i < 5 ? "正多面体" : "半正多面体") as PolyGroup, faces: hullFaces(def.verts()), general: false })),
    ...GENERAL.map(g => ({ name: g.name, group: g.group, faces: g.faces(), general: true })),
  ];
  return cache;
}
/** 面の数が最も多いもの（変形十二面体の 92 面）。シェーダのループの上限 */
export const MAX_FACES = 92;
/** 凸でない多面体の面の多角形の辺の数の上限 */
export const MAX_EDGES = 5;
/** 凸でない多面体の面の輪郭の頂点の数の上限（五芒星の 10 点） */
export const MAX_OUTLINE = 10;
