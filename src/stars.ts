// 星空の内壁：実在の星（6 等星まで）と星座線
//
// 星のデータは d3-celestial（Olaf Frohn、BSD-3-Clause、src/data/LICENSE-d3-celestial）の
// stars.6.json と constellations.lines.json から、赤経・赤緯・等級・色指数だけを取り出したもの。
//
// 星は赤道座標（x が赤経 0°、z が天の北極）のキューブマップに描いておき、シェーダでは
// 内壁の点の向きを赤道座標に直して読む。RGB が星、A が星座線の濃さ（星座線の表示は切り替えられる）。
// キューブマップの各面は心射図法なので、星座線（大円）は面の上で直線になる。

import { SiderealTime } from "astronomy-engine";
import data from "./data/stars.json";
import { TOKYO } from "./sky";
import type { Vec3 } from "./optics";

type V = [number, number, number];
const RAD = Math.PI / 180;
const eq = (raDeg: number, decDeg: number): V => {
  const a = raDeg * RAD, d = decDeg * RAD;
  return [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)];
};

/** 色指数 B−V から星の色（おおよそ） */
function bvColor(bv: number): [number, number, number] {
  const t = Math.max(-0.4, Math.min(2.0, bv));
  if (t < 0.0) return [0.70, 0.80, 1.0];
  if (t < 0.4) return [0.85 + t * 0.3, 0.90 + t * 0.15, 1.0];
  if (t < 0.8) return [1.0, 0.96, 0.88 - (t - 0.4) * 0.4];
  if (t < 1.4) return [1.0, 0.88 - (t - 0.8) * 0.25, 0.70 - (t - 0.8) * 0.5];
  return [1.0, 0.72, 0.42];
}

// WebGL のキューブマップの面の向き：面の軸 ma と、面の上の (s, t) の向き sc, tc
const FACES: { target: number; axis: V; sc: V; tc: V }[] = [
  { target: 0x8515, axis: [1, 0, 0], sc: [0, 0, -1], tc: [0, -1, 0] },   // +X
  { target: 0x8516, axis: [-1, 0, 0], sc: [0, 0, 1], tc: [0, -1, 0] },   // −X
  { target: 0x8517, axis: [0, 1, 0], sc: [1, 0, 0], tc: [0, 0, 1] },     // +Y
  { target: 0x8518, axis: [0, -1, 0], sc: [1, 0, 0], tc: [0, 0, -1] },   // −Y
  { target: 0x8519, axis: [0, 0, 1], sc: [1, 0, 0], tc: [0, -1, 0] },    // +Z
  { target: 0x851a, axis: [0, 0, -1], sc: [-1, 0, 0], tc: [0, -1, 0] },  // −Z
];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** 星と星座線を描いたキューブマップを作る */
export function makeStarCube(gl: WebGL2RenderingContext, N = 512): WebGLTexture {
  const stars = (data as { stars: number[] }).stars;
  const lines = (data as { lines: number[][] }).lines;
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_CUBE_MAP, tex);
  // 星は黒地に加算で描き（RGB）、星座線は別のキャンバスに描いて A に入れる
  const mk = () => { const c = document.createElement("canvas"); c.width = c.height = N; return c.getContext("2d", { willReadFrequently: true })!; };
  const gs = mk(), gl2 = mk();
  const buf = new Uint8Array(N * N * 4);
  for (const f of FACES) {
    const proj = (p: V): [number, number] | null => {
      const ma = dot(p, f.axis);
      if (ma < 0.05) return null;
      return [(dot(p, f.sc) / ma + 1) / 2 * N, (dot(p, f.tc) / ma + 1) / 2 * N];
    };
    // 星座線：線分を細かく分けて、面の後ろ側にかかる部分を除く
    gl2.clearRect(0, 0, N, N);
    gl2.strokeStyle = "#fff";
    gl2.lineWidth = 1.7;
    gl2.beginPath();
    for (const pl of lines) {
      for (let i = 0; i + 3 < pl.length; i += 2) {
        const a = eq(pl[i], pl[i + 1]), b = eq(pl[i + 2], pl[i + 3]);
        const lerp = (t: number): V => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
        const n = 8;
        for (let k = 0; k < n; k++) {
          const p = proj(lerp(k / n)), q = proj(lerp((k + 1) / n));
          if (!p || !q) continue;
          gl2.moveTo(p[0], p[1]); gl2.lineTo(q[0], q[1]);
        }
      }
    }
    gl2.stroke();
    // 星：明るさは等級から（1 等級で約 2.5 倍）、明るい星ほど大きく光芒を付ける
    gs.globalCompositeOperation = "source-over";
    gs.fillStyle = "#000"; gs.fillRect(0, 0, N, N);
    gs.globalCompositeOperation = "lighter";
    for (let i = 0; i < stars.length; i += 4) {
      const p = proj(eq(stars[i], stars[i + 1]));
      if (!p || p[0] < -8 || p[1] < -8 || p[0] > N + 8 || p[1] > N + 8) continue;
      const m = stars[i + 2], [r, gg, b] = bvColor(stars[i + 3]);
      // 画面の 1 画素は空の 0.3〜0.6° ほどなので、星は面の 1〜数画素（1 画素 ≈ 0.18°）の大きさで描く
      const lum = Math.min(1, Math.pow(2.512, (4.0 - m) / 1.3));   // 4 等星より暗い星はしだいに暗く
      const rad = 0.9 + Math.max(0, 4.0 - m) * 0.55;
      const grd = gs.createRadialGradient(p[0], p[1], 0, p[0], p[1], rad * 2.2);
      const c = (k: number) => `rgba(${Math.round(r * 255)},${Math.round(gg * 255)},${Math.round(b * 255)},${k})`;
      grd.addColorStop(0, c(Math.min(1, lum * 1.2)));
      grd.addColorStop(0.35, c(lum * 0.6));
      grd.addColorStop(1, c(0));
      gs.fillStyle = grd;
      gs.fillRect(p[0] - rad * 2.2, p[1] - rad * 2.2, rad * 4.4, rad * 4.4);
    }
    const sd = gs.getImageData(0, 0, N, N).data, ld = gl2.getImageData(0, 0, N, N).data;
    for (let i = 0; i < N * N; i++) {
      buf[i * 4] = sd[i * 4]; buf[i * 4 + 1] = sd[i * 4 + 1]; buf[i * 4 + 2] = sd[i * 4 + 2];
      buf[i * 4 + 3] = ld[i * 4 + 3];
    }
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(f.target, 0, gl.RGBA8, N, N, 0, gl.RGBA, gl.UNSIGNED_BYTE, buf);
  }
  gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.generateMipmap(gl.TEXTURE_CUBE_MAP);
  return tex;
}

/**
 * 端末座標 → 赤道座標の 3 軸（赤経 0°、赤経 90°、天の北極の向きを端末座標で表したもの）。
 * toDevice は地平座標（x 東、y 北、z 天頂）のベクトルを端末座標に直す関数。場所は東京
 */
export function eqAxesInDevice(date: Date, toDevice: (v: Vec3) => Vec3): [Vec3, Vec3, Vec3] {
  const lst = (SiderealTime(date) * 15 + TOKYO.longitude) * RAD;   // 地方恒星時
  const phi = TOKYO.latitude * RAD;
  // 地平座標での子午線（南の天の赤道上の点）、東、天の北極
  const M: V = [0, -Math.sin(phi), Math.cos(phi)], E: V = [1, 0, 0], P: V = [0, Math.cos(phi), Math.sin(phi)];
  const comb = (a: number, b: number): V => [a * M[0] + b * E[0], a * M[1] + b * E[1], a * M[2] + b * E[2]];
  // 赤経 α の赤道上の点 ＝ cos(H) M − sin(H) E（時角 H ＝ 恒星時 − α）
  const ex = comb(Math.cos(lst), -Math.sin(lst));
  const ey = comb(Math.sin(lst), Math.cos(lst));
  const d = (v: V) => toDevice({ x: v[0], y: v[1], z: v[2] });
  return [d(ex), d(ey), d(P)];
}
