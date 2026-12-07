// 日時計（ジャンタル・マンタルのナリヴァラヤ・ヤントラ、二重の赤道日時計）を東京に置く
//
// - 円筒の軸を天の北極に向ける（東京の緯度 35.69° だけ北へ起こす）。両端の丸い面は赤道面と平行で、
//   北の面は空の北寄りを、南の面は地面の南寄りを向く。軸に沿った鉄の棒（指針）の影で時刻を読む。
//   太陽が赤道より北にいる半年（春分〜秋分）は北の面が、南にいる半年（秋分〜春分）は南の面が照らされる。
// - 円筒は下の台（円筒と同じ 2 つの面で切った、南へ傾いた石積み）に乗り、平らな台座の上に立つ。
// - 照らすのは東京の今の太陽だけ。夜は空の明るさ（環境光）だけで、影はできない。
// - 座標は地平座標（ENU：x 東、y 北、z 天頂）で、物体の大きさ（外接球の半径）を 1 とする。
//   形は距離関数で表し、視線と太陽の方向へ球を進めるように（スフィアトレーシング）たどる。
import { Body, Equator, HourAngle, Horizon } from "astronomy-engine";
import { TOKYO } from "./sky";

const RAD = Math.PI / 180;
const LAT = TOKYO.latitude * RAD;
const f = (x: number) => x.toFixed(6);

export const SUNDIAL_GLSL = `
// ---------- 日時計（ナリヴァラヤ・ヤントラ） ----------
uniform vec3 uSun;        // 太陽の向き（地平座標 ENU、単位ベクトル）
uniform float uSunK;      // 太陽の光の強さ（地平線の下で 0）
uniform float uDialAmb;   // 空の明るさ（環境光。昼は明るく、夜は暗く）

const vec3 DA = vec3(0.0, ${f(Math.cos(LAT))}, ${f(Math.sin(LAT))});    // 円筒の軸（天の北極の向き）
const vec3 DMU = vec3(0.0, ${f(-Math.sin(LAT))}, ${f(Math.cos(LAT))});  // 文字盤の面の中の「上」（南寄りの上、正午の太陽の側）
const vec3 DC0 = vec3(0.0, 0.0, 0.12);   // 円筒の中心
const float DR = 0.42;                   // 円筒の半径
const float DH = 0.14;                   // 円筒の厚さの半分
const float DROD = 0.2;                  // 指針が面から出る長さ
const float DRODR = 0.012;               // 指針の半径

vec3 dialENU(vec3 v){ return vec3(dot(v, uBx), dot(v, uBy), dot(v, uBz)); }
vec3 dialDev(vec3 e){ return e.x * uBx + e.y * uBy + e.z * uBz; }

float dBox(vec3 p, vec3 b){ vec3 q = abs(p) - b; return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0); }

// 距離と部品（1 台座、2 円筒と下の台、3 指針）
vec2 dialMap(vec3 p){
  vec3 r = p - DC0;
  float a = dot(r, DA);
  float slab = abs(a) - DH;                                   // 2 つの面に挟まれた板
  float cyl = length(r - DA * a) - DR;
  float blk = dBox(p - vec3(0.0, 0.4, -0.18), vec3(0.30, 0.6, 0.30));   // 円筒の下の台（地面から円筒の中心の高さまで）
  vec2 m = vec2(max(slab, min(cyl, blk)), 2.0);
  float plat = dBox(p - vec3(0.0, 0.15, -0.52), vec3(0.55, 0.55, 0.034)) - 0.006;
  if (plat < m.x) m = vec2(plat, 1.0);
  float rod = length(r - DA * clamp(a, -DH - DROD, DH + DROD)) - DRODR;
  if (rod < m.x) m = vec2(rod, 3.0);
  return m;
}

// 点 p から向き L へ進んで、日時計に遮られない度合い（0〜1）。k が大きいほど縁がくっきり
float dialSoft(vec3 p, vec3 L, float tmax, float k){
  float res = 1.0, t = 0.004;
  for (int i = 0; i < 56; i++) {
    float h = dialMap(p + L * t).x;
    res = min(res, k * h / t);
    t += clamp(h, 0.003, 0.08);
    if (res < 0.002 || t > tmax) break;
  }
  return clamp(res, 0.0, 1.0);
}

// 内壁の点 W（端末座標）に太陽の光が届く度合い（日時計の影）
float dialWallLit(vec3 W){
  vec3 q = dialENU(W - vec3(0.0, 0.0, uCz)) / uInnerR;
  vec2 h = hitSphere(q, uSun, vec3(0.0), 1.12);
  if (h.y <= 0.0) return 1.0;
  float t0 = max(h.x, 0.0);
  return dialSoft(q + uSun * t0, uSun, h.y - t0, 10.0);
}

// 太陽の光の色（低いほど赤みがかる）
vec3 sunColor(){ return mix(vec3(1.0, 0.62, 0.38), vec3(1.0, 0.97, 0.92), smoothstep(0.0, 0.35, uSun.z)); }
`;

/** 日時計を描く本体（wallShade のあとに置く） */
export const SUNDIAL_RENDER_GLSL = `
float dLine(float d, float w, float aa){ return 1.0 - smoothstep(w - aa, w + aa, d); }

// 文字盤の目盛り（uv は面の上の座標、円筒の半径で割ったもの。y が正午の太陽の側）。線の濃さ 0〜1
float dialMarks(vec2 uv){
  float r = length(uv), ang = atan(uv.x, uv.y);
  float aa = max(fwidth(r) * DR, 1e-4);       // 1 画素の幅（物体の座標）
  float w = 0.0032;
  float m = 0.0;
  // 円：縁、目盛りの帯、中心
  m = max(m, dLine(abs(r - 0.93) * DR, w * 1.3, aa));
  m = max(m, dLine(abs(r - 0.83) * DR, w, aa));
  m = max(m, dLine(abs(r - 0.73) * DR, w, aa));
  m = max(m, dLine(abs(r - 0.07) * DR, w, aa));
  // 1 時間ごと（15°）の線。子午線（正午と真夜中）は太く
  float st = radians(15.0);
  float dh = abs(fract(ang / st + 0.5) - 0.5) * st * r * DR;
  float k = floor(ang / st + 0.5);
  float noon = abs(mod(k, 12.0)) < 0.5 ? 1.8 : 1.0;
  if (r > 0.07 && r < 0.93) m = max(m, dLine(dh, w * noon, aa));
  // 外の帯：1° ごとの細かい目盛りと、6°（1 ガティ＝24 分）ごとの目盛り
  if (r > 0.83 && r < 0.93) {
    float s1 = radians(1.0), s6 = radians(6.0);
    float d1 = abs(fract(ang / s1 + 0.5) - 0.5) * s1 * r * DR;
    float d6 = abs(fract(ang / s6 + 0.5) - 0.5) * s6 * r * DR;
    if (r > 0.88) m = max(m, dLine(d1, w * 0.6, aa) * 0.8);
    m = max(m, dLine(d6, w * 0.9, aa));
  }
  // 内の帯：15 分（3.75°）ごと
  if (r > 0.73 && r < 0.83) {
    float s = radians(3.75);
    float d = abs(fract(ang / s + 0.5) - 0.5) * s * r * DR;
    m = max(m, dLine(d, w * 0.8, aa));
  }
  return m;
}

vec3 dialRender(vec3 ro, vec3 rd, vec3 V){
  vec3 C = vec3(0.0, 0.0, uCz);
  vec3 Ld = normalize(dialDev(uSun));           // 太陽の向き（端末座標）
  vec2 hs = hitSphere(ro, rd, C, uR);
  vec3 W = ro + rd * max(hs.y, 0.0);
  vec3 bg = W.z > uZb + 0.01 ? vec3(0.01, 0.012, 0.02) : wallShade(W, Ld);
  // 物体の座標（地平座標、大きさ 1）で視線をたどる
  vec3 q = dialENU(ro - C) / uInnerR, d = dialENU(rd);
  vec2 hb = hitSphere(q, d, vec3(0.0), 1.1);
  if (hb.y <= 0.0) return bg;
  float t = max(hb.x, 0.0), tEnd = min(hb.y, max(hs.y, 0.0) / uInnerR);
  bool hit = false;
  vec2 m;
  for (int i = 0; i < 120; i++) {
    m = dialMap(q + d * t);
    if (m.x < 0.0006 * (1.0 + t)) { hit = true; break; }
    t += m.x;
    if (t > tEnd) break;
  }
  if (!hit) return bg;
  vec3 p = q + d * t;
  const vec2 e = vec2(0.0012, -0.0012);
  vec3 n = normalize(e.xyy * dialMap(p + e.xyy).x + e.yyx * dialMap(p + e.yyx).x + e.yxy * dialMap(p + e.yxy).x + e.xxx * dialMap(p + e.xxx).x);
  // 色：台座は桃色がかった砂岩、円筒と台は黄色い漆喰、文字盤は白い大理石に黒い目盛り、指針は鉄
  vec3 base; float ks = 0.08, shin = 20.0;
  if (m.y < 1.5) {
    base = vec3(0.72, 0.60, 0.50);
    // 敷石の目地
    vec2 g = abs(fract(p.xy / 0.11 + 0.5) - 0.5) * 0.11;
    float aa = fwidth(p.x) + fwidth(p.y);
    if (n.z > 0.9) base *= 1.0 - 0.25 * dLine(min(g.x, g.y), 0.0025, aa);
  } else if (m.y < 2.5) {
    base = vec3(0.88, 0.75, 0.50);
    vec3 r = p - DC0;
    float a = dot(r, DA);
    vec3 rad = r - DA * a;
    float rl = length(rad);
    if (abs(abs(a) - DH) < 0.004 && rl < DR * 0.95) {
      // 文字盤（北の面と南の面）。目盛りは子午線に対して左右対称なので、東西の向きは区別しない
      vec2 uv = vec2(rad.x, dot(rad, DMU)) / DR;
      if (rl < DR * 0.93) {
        base = mix(vec3(0.93, 0.92, 0.88), vec3(0.14, 0.12, 0.11), dialMarks(uv));
        ks = 0.25; shin = 50.0;
      } else base = vec3(0.80, 0.66, 0.42);   // 文字盤の縁取り
    }
  } else {
    base = vec3(0.17, 0.16, 0.15); ks = 0.45; shin = 40.0;
  }
  vec3 L = uSun;
  float lam = max(dot(n, L), 0.0);
  float sh = lam > 0.0 && uSunK > 0.0 ? dialSoft(p + n * 0.003, L, 2.5, 32.0) : 0.0;
  vec3 Vl = -d;
  float spec = pow(max(dot(n, normalize(L + Vl)), 0.0), shin) * ks;
  float sky = uDialAmb * (0.65 + 0.35 * n.z);   // 上を向いた面ほど空の光を受ける
  return base * (vec3(sky) + sunColor() * uSunK * lam * sh) + sunColor() * spec * uSunK * sh;
}
`;

// ---------- 太陽 ----------

export interface SunState {
  enu: [number, number, number];   // 太陽の向き（地平座標の単位ベクトル。大気差なし）
  alt: number; az: number;         // 高度・方位（度、方位は北から東回り）
  dec: number;                     // 赤緯（度）
  solarHours: number;              // 東京の視太陽時（時、0〜24）＝日時計が示す時刻
}

export function sunState(date: Date): SunState {
  const eq = Equator(Body.Sun, date, TOKYO, true, true);
  const h = Horizon(date, TOKYO, eq.ra, eq.dec);
  const alt = h.altitude * RAD, az = h.azimuth * RAD;
  const ha = HourAngle(Body.Sun, date, TOKYO);   // 時角（時、西回り 0〜24）
  return {
    enu: [Math.cos(alt) * Math.sin(az), Math.cos(alt) * Math.cos(az), Math.sin(alt)],
    alt: h.altitude, az: h.azimuth, dec: eq.dec,
    solarHours: (ha + 12) % 24,
  };
}

const DIRS = ["北", "北北東", "北東", "東北東", "東", "東南東", "南東", "南南東", "南", "南南西", "南西", "西南西", "西", "西北西", "北西", "北北西"];
const hm = (h: number) => { const m = Math.round(((h % 24) + 24) % 24 * 60) % 1440; return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`; };

/** 情報欄の文 */
export function sunText(date: Date, s: SunState): string {
  const j = new Date(date.getTime() + 9 * 3600 * 1000);
  const jst = j.getUTCHours() + j.getUTCMinutes() / 60 + j.getUTCSeconds() / 3600;
  const dir = DIRS[Math.round(s.az / 22.5) % 16];
  const lines = [
    `日本時間 ${hm(jst)} 現在`,
    `太陽　高度 ${s.alt.toFixed(1)}°　方位 ${s.az.toFixed(0)}°（${dir}）　赤緯 ${s.dec >= 0 ? "+" : "−"}${Math.abs(s.dec).toFixed(1)}°`,
  ];
  if (s.alt <= 0) {
    lines.push("太陽は地平線の下にあり、影はできません。");
  } else {
    let diff = Math.round((s.solarHours - jst) * 60);
    if (diff > 720) diff -= 1440; else if (diff < -720) diff += 1440;
    lines.push(`照らされている文字盤：${s.dec >= 0 ? "北の面（上を向いた面）" : "南の面（下を向いた面）"}`);
    lines.push(`日時計が示す時刻（東京の視太陽時）${hm(s.solarHours)}（日本時間より ${Math.abs(diff)} 分${diff >= 0 ? "進んでいる" : "遅れている"}）`);
  }
  return lines.join("\n");
}
