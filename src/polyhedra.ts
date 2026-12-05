// 正多面体と半正多面体（アルキメデスの立体）
//
// 頂点の座標（符号と並べ替えの組み合わせ）から、外接球の半径を 1 にそろえ、
// 凸包の面（外向きの単位法線 n と原点からの距離 d、面の辺の数）を求める。
// シェーダでは面の平面の集まりとして光線との交差を解く（凸なので、入る面と出る面の2枚）。

type V = [number, number, number];

export interface Face { n: V; d: number; sides: number }
export interface Polyhedron { name: string; faces: Face[] }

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
  { name: "立方体（正六面体）", verts: () => al([1, 1, 1]) },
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
  { name: "変形立方体（ねじれ立方体）", verts: snubCube },
  { name: "二十・十二面体", verts: () => uniq([...al([0, 0, phi]), ...ev([0.5, phi / 2, phi * phi / 2])]) },
  { name: "切頂十二面体", verts: () => ev([0, 1 / phi, 2 + phi], [1 / phi, phi, 2 * phi], [phi, 2, phi + 1]) },
  { name: "切頂二十面体（サッカーボール）", verts: () => ev([0, 1, 3 * phi], [1, 2 + phi, 2 * phi], [phi, 2, phi ** 3]) },
  { name: "斜方二十・十二面体", verts: () => ev([1, 1, phi ** 3], [phi * phi, phi, 2 * phi], [2 + phi, 0, phi * phi]) },
  { name: "斜方切頂二十・十二面体", verts: () => ev([1 / phi, 1 / phi, 3 + phi], [2 / phi, phi, 1 + 2 * phi], [1 / phi, phi * phi, -1 + 3 * phi], [2 * phi - 1, 2, 2 + phi], [phi, 3, 2 * phi]) },
  { name: "変形十二面体（ねじれ十二面体）", verts: snubDodeca },
];

const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dotV = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const crossV = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const lenV = (a: V) => Math.hypot(a[0], a[1], a[2]);

/** 頂点（どれも中心から等距離）から凸包の面を求める。隣り合う2辺が張る平面のうち、全頂点が片側にあるもの */
function hullFaces(raw: V[]): Face[] {
  const r = lenV(raw[0]);
  const vs = raw.map(v => [v[0] / r, v[1] / r, v[2] / r] as V);
  let e = Infinity;
  for (let i = 0; i < vs.length; i++) for (let j = i + 1; j < vs.length; j++) e = Math.min(e, lenV(sub(vs[i], vs[j])));
  const nb = vs.map(a => vs.map((b, j) => j).filter(j => { const l = lenV(sub(vs[j], a)); return l > 1e-9 && l < e * 1.001; }));
  const faces: Face[] = [];
  const eps = 1e-6;
  vs.forEach((a, i) => {
    const ns = nb[i];
    for (let p = 0; p < ns.length; p++) for (let q = p + 1; q < ns.length; q++) {
      let n = crossV(sub(vs[ns[p]], a), sub(vs[ns[q]], a));
      const l = lenV(n); if (l < 1e-9) continue;
      n = [n[0] / l, n[1] / l, n[2] / l];
      let d = dotV(n, a);
      if (d < 0) { n = [-n[0], -n[1], -n[2]]; d = -d; }
      if (vs.some(v => dotV(n, v) > d + eps)) continue;
      if (faces.some(f => dotV(f.n, n) > 1 - 1e-6)) continue;
      faces.push({ n, d, sides: vs.filter(v => Math.abs(dotV(n, v) - d) < eps).length });
    }
  });
  return faces;
}

let cache: Polyhedron[] | null = null;
export function polyhedra(): Polyhedron[] {
  if (!cache) cache = DEFS.map(def => ({ name: def.name, faces: hullFaces(def.verts()) }));
  return cache;
}
/** 面の数が最も多いもの（変形十二面体の 92 面）。シェーダのループの上限 */
export const MAX_FACES = 92;
