// ガラス球モードのフラグメントシェーダ
//
// 見立て：薄いガラスの殻の球（半径 R）の中が空気で、中心を共有する不透明な小球（半径 uInnerR）が浮かび、
// その奥に殻の下半分の内壁が見える。画面はちょうど球の中心の高さ（ドームの底面）にあり、
// 下半分は画面の向こうにあるとみなす。
//
// 頂点シェーダが求めた「ドーム表面の点 vS」から、目からの視線をまっすぐ進め（画面の面は素通り）、
// 小球か内壁に当てて色を決める。
// 座標はすべて端末の座標系（mm、x 右・y 上・z 手前）。

import { CUBE_GLSL } from "./rd";
import { SNOW_GLSL } from "./snow";
import { COMPASS_GLSL } from "./compass";
import { TEAPOT_GLSL, TEAPOT_RENDER_GLSL, TEAPOT_SHADOW_GLSL } from "./teapot";
import { MAX_EDGES, MAX_OUTLINE } from "./polyhedra";
import { SIGN_GLSL, SIGN_RENDER_GLSL } from "./cube";
import { SUNDIAL_GLSL, SUNDIAL_RENDER_GLSL } from "./sundial";

export const SPHERE_FS = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
${CUBE_GLSL}
uniform sampler2D uField; uniform float uFieldN;   // 反応拡散の場（キューブスフィア）
in vec3 vDir; in vec3 vS; in vec3 vT;
uniform float uR, uCz, uZb;
uniform float uInnerR;
uniform vec3 uBx, uBy, uBz;          // 小球の座標軸（端末座標）。uBz が重力と逆の「上」
uniform float uLat, uLon;            // 模様の向き：上に来る緯度、経度（自転）
uniform int uBallPat;                // 0 経緯線、1 チェッカー、2 無地（陶器）、3 チューリングパターン、4 鏡面球、5 天球、6 多面体、7 スノードーム、8 球形コンパス、9 ティーポット、10 立方体（看板）、11 日時計
// 多面体：面の平面（外接球の半径 1 の多面体の座標。1 行目 (法線, 距離)、2 行目 (辺の数, 0, 0, 0)）
uniform highp sampler2D uPoly; uniform int uPolyN;
uniform float uPolyAlpha;            // 面の不透明度（0 で辺だけ、1 で不透明）
uniform int uPolyColor;              // 0 塗り分け（凸は面の形、星型は向かい合う面の組、複合は成分）、1 単色
uniform bool uPolyGen;               // 凸でない多面体（面の多角形を1枚ずつ交差させ、手前から重ねる）。
                                     // 2 行目 (辺の数, 内側に必要な辺の数, 色番号, 0)、3 行目から (辺の内向き法線, 距離)
// 天球モード（方向はすべて地平座標 ENU：x 東、y 北、z 天頂。uBx/uBy/uBz がその各軸の端末座標）
uniform vec3 uBodyDir[7]; uniform vec3 uBodyCol[7]; uniform float uBodySize[7];
uniform vec3 uAspA[21]; uniform vec3 uAspB[21]; uniform vec4 uAspC[21]; uniform int uAspN;
uniform vec3 uEc0, uEc90, uEcN, uNcp;
uniform float uShadowK;              // 小球が内壁に落とす影の濃さ
uniform float uBelowDark;
uniform int uWireN;                  // 内壁の金属線の本数            // 天球の地平線より下を暗くする度合い（0〜1、1 で不透明に近い）
uniform int uWallPat;                // 0 無地、1 方眼、2 経線（上下端が極）、3 縦横の格子（上下端・左右端が極の経線）、4・5 金属線、6 星空
// 星空：赤道座標のキューブマップ（RGB 星、A 星座線）と、赤経 0°・赤経 90°・天の北極の向き（端末座標）
uniform samplerCube uStars; uniform vec3 uEqX, uEqY, uEqZ; uniform bool uStarLines;
uniform vec3 uLight;                 // 光の来る向き（端末座標、単位ベクトル）
uniform vec3 uEye;                   // 視点（頂点シェーダと共通）
// 鏡面球に映すインカメラの映像
uniform sampler2D uCam; uniform bool uCamOn;
uniform vec3 uCamPos;                // カメラの位置（端末座標、mm）
uniform float uCamF;                 // 焦点距離（ピクセル）
uniform vec2 uCamSize;               // 映像の大きさ（ピクセル）
uniform float uCamFlip;              // 映像の左右の向き（表面モードの「左右反転」と同じ）
uniform float uFaceZ;                // 見る人の顔がある高さ（mm）
uniform float uSpread;               // 映り込みの広がり（1 で物理どおり。大きいほどカメラ映像が球の縁まで広がる）
uniform float uCamSat;               // 映り込む映像の彩度（0 で白黒、1 でそのまま）
out vec4 o;
const float PI = 3.14159265;

float lineMask(float dist, float w){ return 1.0 - smoothstep(w * 0.6, w * 1.6, dist); }

// 球との交差：|o + t d − c| = r の解（近い方 / 遠い方）
vec2 hitSphere(vec3 ro, vec3 rd, vec3 c, float r){
  vec3 oc = ro - c;
  float b = dot(oc, rd), q = dot(oc, oc) - r * r;
  float disc = b * b - q;
  if (disc < 0.0) return vec2(-1.0);
  float s = sqrt(disc);
  return vec2(-b - s, -b + s);
}

${COMPASS_GLSL}
${TEAPOT_GLSL}
vec3 ballColor(vec3 n){
  // 端末座標の法線 → 小球の座標（重力で水平を保つ）→ 地球儀の座標
  vec3 nb = vec3(dot(n, uBx), dot(n, uBy), dot(n, uBz));
  if (uBallPat == 8) return compassColor(nb);
  if (uBallPat == 3) {
    // 反応拡散：小球に固定した座標（自転ぶん回す）で場を読む。V が濃い所を黒に
    float c = cos(-uLon), s = sin(-uLon);
    vec3 q = vec3(c * nb.x - s * nb.y, s * nb.x + c * nb.y, nb.z);
    float v = texture(uField, dirToAtlas(q, uFieldN)).g;
    float w = fwidth(v);
    return mix(vec3(0.93, 0.91, 0.87), vec3(0.05), smoothstep(0.22 - w, 0.22 + w, v));
  }
  float la = uLat, lo = uLon;
  vec3 U  = vec3(cos(la) * cos(lo), cos(la) * sin(lo), sin(la));
  vec3 Ea = vec3(-sin(lo), cos(lo), 0.0);
  vec3 No = vec3(-sin(la) * cos(lo), -sin(la) * sin(lo), cos(la));
  vec3 g = normalize(nb.x * Ea + nb.y * No + nb.z * U);
  float lat = asin(clamp(g.z, -1.0, 1.0));
  float lon = atan(g.y, g.x);
  float latd = degrees(lat), lond = degrees(lon);
  float lon2 = degrees(atan(-g.y, -g.x));
  float wLat = fwidth(latd);
  float wLon = min(fwidth(lond), fwidth(lon2));
  float cl = max(cos(lat), 1e-3);
  if (uBallPat == 0) {
    vec3 col = vec3(0.92, 0.90, 0.84);
    float dLat = abs(fract(latd / 15.0 + 0.5) - 0.5) * 15.0;
    float dLon = abs(fract(lond / 15.0 + 0.5) - 0.5) * 15.0 * cl;
    col = mix(col, vec3(0.20, 0.30, 0.45), max(lineMask(dLat, wLat), lineMask(dLon, wLon * cl)) * 0.8);
    col = mix(col, vec3(0.80, 0.15, 0.12), lineMask(abs(latd), wLat * 1.8));
    col = mix(col, vec3(0.85, 0.60, 0.05), lineMask(abs(lond) * cl, wLon * cl * 1.8));
    return col;
  } else if (uBallPat == 1) {
    float c = mod(floor(latd / 15.0) + floor(lond / 15.0), 2.0);
    return mix(vec3(0.08), vec3(0.92), c);
  }
  return vec3(0.93, 0.91, 0.87);
}


// ---------- 多面体 ----------
// 多面体の座標は経緯線の模様と同じ向き（上に来る緯度と自転）に固定する
mat3 toPolyM(){
  float la = uLat, lo = uLon;
  vec3 U  = vec3(cos(la) * cos(lo), cos(la) * sin(lo), sin(la));
  vec3 Ea = vec3(-sin(lo), cos(lo), 0.0);
  vec3 No = vec3(-sin(la) * cos(lo), -sin(la) * sin(lo), cos(la));
  return mat3(Ea, No, U) * transpose(mat3(uBx, uBy, uBz));   // 端末座標 → 多面体の座標
}
vec4 polyFace(int i){ return texelFetch(uPoly, ivec2(i, 0), 0); }

// 凸多面体と光線 q + t d（多面体の座標、外接球の半径 1）：入る面と出る面。外れれば t.x > t.y
void polyHit(vec3 q, vec3 d, out vec2 t, out ivec2 f){
  t = vec2(-1e9, 1e9); f = ivec2(0);
  for (int i = 0; i < uPolyN; i++) {
    vec4 p = polyFace(i);
    float dn = dot(p.xyz, d), dist = p.w - dot(p.xyz, q);   // dist > 0 なら内側
    if (abs(dn) < 1e-7) { if (dist < 0.0) t = vec2(1e9, -1e9); continue; }
    float s = dist / dn;
    if (dn < 0.0) { if (s > t.x) { t.x = s; f.x = i; } }
    else if (s < t.y) { t.y = s; f.y = i; }
  }
}

// 面 fi の上の点 p から、いちばん近い辺までの距離（多面体の座標）
float polyEdgeDist(vec3 p, int fi){
  vec3 ni = polyFace(fi).xyz;
  float m = 1e9;
  for (int j = 0; j < uPolyN; j++) {
    if (j == fi) continue;
    vec4 q = polyFace(j);
    float c = dot(ni, q.xyz), s2 = 1.0 - c * c;
    if (s2 < 1e-6) continue;
    m = min(m, (q.w - dot(q.xyz, p)) / sqrt(s2));
  }
  return m;
}

vec3 polyColor(int fi){
  if (uPolyColor == 1) return vec3(0.93, 0.91, 0.87);
  vec4 info = texelFetch(uPoly, ivec2(fi, 1), 0);
  if (uPolyGen) {
    int c = int(info.z + 0.5);
    if (c == 0) return vec3(0.86, 0.36, 0.30);
    if (c == 1) return vec3(0.30, 0.50, 0.82);
    if (c == 2) return vec3(0.95, 0.78, 0.30);
    if (c == 3) return vec3(0.40, 0.72, 0.46);
    if (c == 4) return vec3(0.62, 0.46, 0.78);
    if (c == 5) return vec3(0.30, 0.72, 0.76);
    if (c == 6) return vec3(0.95, 0.55, 0.25);
    if (c == 7) return vec3(0.90, 0.55, 0.70);
    if (c == 8) return vec3(0.65, 0.80, 0.35);
    return vec3(0.55, 0.60, 0.68);
  }
  float n = info.x;
  if (n < 3.5) return vec3(0.86, 0.36, 0.30);   // 三角形
  if (n < 4.5) return vec3(0.30, 0.50, 0.82);   // 四角形
  if (n < 5.5) return vec3(0.95, 0.78, 0.30);   // 五角形
  if (n < 6.5) return vec3(0.40, 0.72, 0.46);   // 六角形
  if (n < 8.5) return vec3(0.62, 0.46, 0.78);   // 八角形
  return vec3(0.30, 0.72, 0.76);                // 十角形
}

// ---- 凸でない多面体（星型・複合） ----
// 面 fi の平面上の点 p が多角形のどれだけ内側か（多角形の座標、正なら内側）。edgeD には辺までの距離
float faceInside(vec3 p, int fi, out float edgeD){
  vec4 info = texelFetch(uPoly, ivec2(fi, 1), 0);
  int k = int(info.x + 0.5), need = int(info.y + 0.5);
  float v[5];
  edgeD = 1e9;
  for (int e = 0; e < 5; e++) {
    if (e >= k) { v[e] = -1e9; continue; }
    vec4 E = texelFetch(uPoly, ivec2(fi, 2 + e), 0);
    v[e] = dot(E.xyz, p) - E.w;
    edgeD = min(edgeD, abs(v[e]));
  }
  // need 番目に大きい値（need 本の辺の内側にあれば正）
  for (int i = 0; i < 5; i++) for (int j = 0; j < 4; j++) {
    if (v[j] < v[j + 1]) { float t = v[j]; v[j] = v[j + 1]; v[j + 1] = t; }
  }
  return v[need - 1];
}
// 光線 q + t d が tMin より先で最初に当たる面（なければ −1）
int polyNext(vec3 q, vec3 d, float tMin, out float tHit, out float edgeD){
  tHit = 1e9; int best = -1; edgeD = 1e9;
  for (int i = 0; i < uPolyN; i++) {
    vec4 p = polyFace(i);
    float dn = dot(p.xyz, d);
    if (abs(dn) < 1e-7) continue;
    float t = (p.w - dot(p.xyz, q)) / dn;
    if (t <= tMin || t >= tHit) continue;
    float ed;
    if (faceInside(q + d * t, i, ed) < 0.0) continue;
    tHit = t; best = i; edgeD = ed;
  }
  return best;
}
// 面 fi の上の点 p から、ほかの面と交わる線までの距離（面どうしが貫き合う所の線）
float polyCrease(vec3 p, int fi){
  vec3 ni = polyFace(fi).xyz;
  float m = 1e9;
  for (int j = 0; j < uPolyN; j++) {
    if (j == fi) continue;
    vec4 q = polyFace(j);
    float c = dot(ni, q.xyz), s2 = 1.0 - c * c;
    if (s2 < 1e-6) continue;
    float dist = q.w - dot(q.xyz, p);
    float dd = abs(dist) / sqrt(s2);
    if (dd >= m) continue;
    // 交線の上の最寄りの点（p から面 fi の中を交線へ向かった点）が面 j の多角形の中にあるときだけ
    vec3 toward = normalize(q.xyz - ni * c) * sign(dist);
    float ed;
    if (faceInside(p + toward * dd, j, ed) < -1e-4) continue;
    m = dd;
  }
  return m;
}

// 面 fi の平面上の点 p から、面の多角形の輪郭までの距離（多面体の座標）
float polyOutlineDist(vec3 p, int fi){
  int n = int(texelFetch(uPoly, ivec2(fi, 1), 0).w + 0.5);
  float m = 1e9;
  vec3 a = texelFetch(uPoly, ivec2(fi, ${2 + MAX_EDGES} + n - 1), 0).xyz;
  for (int j = 0; j < ${MAX_OUTLINE}; j++) {
    if (j >= n) break;
    vec3 b = texelFetch(uPoly, ivec2(fi, ${2 + MAX_EDGES} + j), 0).xyz;
    vec3 ab = b - a;
    float h = clamp(dot(p - a, ab) / dot(ab, ab), 0.0, 1.0);
    m = min(m, length(p - a - ab * h));
    a = b;
  }
  return m;
}
// 内壁の点 W に多面体が落とす影の濃さ（0〜1）。光線が多面体を外れた幅で縁をぼかす
float polyShadow(vec3 W, vec3 L){
  vec3 C = vec3(0.0, 0.0, uCz);
  mat3 M = toPolyM();
  vec3 q = M * (W - C) / uInnerR, d = M * L;
  if (uPolyGen) {
    // 光までの間にある面ごとに光を弱める（多角形の縁はぼかす）
    float tr = 1.0, k = mix(0.1, 1.0, uPolyAlpha);
    for (int i = 0; i < uPolyN; i++) {
      vec4 p = polyFace(i);
      float dn = dot(p.xyz, d);
      if (abs(dn) < 1e-7) continue;
      float t = (p.w - dot(p.xyz, q)) / dn;
      if (t <= 0.0) continue;
      float ed, soft = (0.25 + 0.07 * t * uInnerR) / uInnerR;
      vec3 x = q + d * t;
      float sd = faceInside(x, i, ed);
      // 辺の直線のどれかがぼかしの幅より近いときだけ、輪郭（線分の折れ線）までの本当の距離を測る。
      // 辺の直線までの距離そのままだと、星の先端の外へ辺の延長線に沿って筋が伸びる
      if (ed < soft) sd = sign(sd) * polyOutlineDist(x, i);
      tr *= 1.0 - k * smoothstep(-soft, soft, sd);
    }
    return 1.0 - tr;
  }
  vec2 t; ivec2 f;
  polyHit(q, d, t, f);
  if (t.y <= 0.0 || t.y > 1e8) return 0.0;
  float gap = (t.x - t.y) * uInnerR;            // 外れた幅（mm、負なら光線が多面体を通る）
  float soft = 0.25 + 0.07 * max(t.x, 0.0) * uInnerR;
  return (1.0 - smoothstep(-soft, soft, gap)) * mix(0.2, 1.0, uPolyAlpha);
}

${TEAPOT_SHADOW_GLSL}
${SIGN_GLSL}
${SUNDIAL_GLSL}
// 内壁の色（点 W、光 L）。視線が直接当たるときと、鏡面球に映るときの両方で使う
// 金属線1組（経度 lon が一定の線を N 本）を内壁の色 col に重ねる。
// side は経度が増える向きの接線。線の断面を円柱とみなして照りと暗い縁を付け、光と反対側に細い影を落とす
vec3 wireLayer(vec3 col, float lon, vec3 side, vec3 q, vec3 n, vec3 L, vec3 W){
  float sp = PI / float(uWireN + 1);                    // 線の間隔
  float k = clamp(floor(lon / sp + float(uWireN - 1) * 0.5 + 0.5), 0.0, float(uWireN - 1));
  float wireLon = (k - float(uWireN - 1) * 0.5) * sp;   // 本数が偶数でも中央対称
  float r = 0.22 / uR;                                  // 線の太さ（半径 0.22mm）を角度に
  float d = (lon - wireLon) / r;                        // 線の中心からの距離（半径単位）
  float shift = -dot(L, side) * 1.8;
  col *= 1.0 - exp(-pow((d - shift) / 1.6, 2.0)) * 0.55 * max(dot(n, L), 0.0);
  if (abs(d) < 1.0) {
    vec3 nw = normalize(n * sqrt(1.0 - d * d) - side * d);   // 円柱の表面の法線
    vec3 V = normalize(uEye - W);
    vec3 H = normalize(L + V);
    float dif = max(dot(nw, L), 0.0);
    float spc = pow(max(dot(nw, H), 0.0), 60.0);
    vec3 wc = vec3(0.62, 0.63, 0.66) * (0.12 + 0.55 * dif) + vec3(1.0) * spc * 1.1;
    col = mix(wc, col, smoothstep(0.75, 1.0, abs(d)));
  }
  return col;
}

vec3 wallShade(vec3 W, vec3 L){
  vec3 C = vec3(0.0, 0.0, uCz);
  if (uWallPat == 6) {
    // 星空：内壁の点の向き（球の中心から）にある実際の星を光らせる（窓のように、その向きの空が見える）。
    // 星は自ら光るので、照明や影は付けない
    vec3 q = normalize(W - C);
    vec4 st = texture(uStars, vec3(dot(q, uEqX), dot(q, uEqY), dot(q, uEqZ)));
    vec3 col = vec3(0.010, 0.013, 0.030);
    // 星座線：縮小表示で薄まるので持ち上げる。星はその上に重ねる
    if (uStarLines) col = mix(col, vec3(0.30, 0.48, 0.95), min(1.0, st.a * 2.2) * 0.38);
    return col + st.rgb * 1.6;
  }
  vec3 n = normalize(C - W);            // 内側向きの法線
  vec3 wall = vec3(0.80, 0.78, 0.74);
  if (uWallPat == 1) {
    // 方眼：画面に投影したときにます目に見えるよう、x・y の座標で線を引く
    float w = max(fwidth(W.x), fwidth(W.y));
    // 斜めに見える所では 1mm の線が細かすぎてちらつくので薄くする
    float g1 = max(lineMask(abs(fract(W.x + 0.5) - 0.5), w), lineMask(abs(fract(W.y + 0.5) - 0.5), w)) * 0.25 * (1.0 - smoothstep(0.12, 0.35, w));
    float g5 = max(lineMask(abs(fract(W.x / 5.0 + 0.5) - 0.5) * 5.0, w * 1.5), lineMask(abs(fract(W.y / 5.0 + 0.5) - 0.5) * 5.0, w * 1.5)) * 0.6 * (1.0 - smoothstep(1.0, 2.5, w));
    wall = mix(vec3(0.90, 0.90, 0.86), vec3(0.30, 0.55, 0.52), max(g1, g5));
  } else if (uWallPat == 2 || uWallPat == 3) {
    // 外殻の球の経線。底面の円の上端・下端（画面の y 方向の両端）を極とし、
    // 地球儀を真横から見たように縦の線を引く：y 軸を含む面との交線＝ y 軸まわりの角度が一定の線。
    // 格子では、左右端（x 方向の両端）を極とする経線も重ねる。角度は底の極（真下）を 0° とする
    vec3 q = normalize(W - C);
    float latY = degrees(atan(q.x, -q.z));   // 上下端が極の経度（変数名は既存の線描画と共用）
    float latX = degrees(atan(q.y, -q.z));   // 左右端が極の経度
    float wy = fwidth(latY), wx = fwidth(latX);
    // 光学的な折り返し（コースティック）の付近では像の変化が急で fwidth が跳ね上がり、
    // 偽の太線が出るので、変化が急な所では線を消す
    float fl = 3.0;
    float fy = 1.0 - smoothstep(fl, fl * 2.5, wy), fx = 1.0 - smoothstep(fl, fl * 2.5, wx);
    // 空気なので内壁全体が見える。10° ごとの細線と 30° ごとの太線
    float mi = 10.0, ma = 30.0;
    float ly = max(max(lineMask(abs(fract(latY / mi + 0.5) - 0.5) * mi, wy) * 0.35,
                       lineMask(abs(fract(latY / ma + 0.5) - 0.5) * ma, wy * 1.4) * 0.75),
                   lineMask(abs(latY), wy * 2.0)) * fy;
    float lx = 0.0;
    if (uWallPat == 3) lx = max(max(lineMask(abs(fract(latX / mi + 0.5) - 0.5) * mi, wx) * 0.35,
                                    lineMask(abs(fract(latX / ma + 0.5) - 0.5) * ma, wx * 1.4) * 0.75),
                                lineMask(abs(latX), wx * 2.0)) * fx;
    wall = mix(vec3(0.90, 0.90, 0.86), vec3(0.30, 0.55, 0.52), max(ly, lx));
  }
  // 深い所ほど暗く（光が届きにくい）
  float depth = clamp((uZb - W.z) / uR, 0.0, 1.0);
  vec3 col;
  if (uBallPat == 10) {
    // 立方体（看板）：2 つの点光源で照らし、影も光ごとに落とす。部屋の光は使わない
    col = wall * (uPLAmb + cubeWallLight(W, n, L)) * mix(1.0, 0.7, depth);
  } else if (uBallPat == 11) {
    // 日時計：太陽（L）と空の明るさで照らし、日時計の影を落とす。夜は空の明るさだけ
    float lam = max(dot(n, L), 0.0);
    float lit = lam > 0.0 && uSunK > 0.0 ? dialWallLit(W) : 0.0;
    col = wall * (vec3(uDialAmb * 0.8) + sunColor() * uSunK * lam * lit * 0.9) * mix(1.0, 0.7, depth);
  } else {
  float lam = max(dot(n, L), 0.0);
  // 小球の影：内壁の点から光の方へ伸ばした線が小球をかすめる度合い（遠いほどぼかす）
  float t = dot(C - W, L);
  float sh = 0.0;
  if (uBallPat == 6) sh = polyShadow(W, L) * uShadowK;
  else if (uBallPat == 9) sh = teaShadow(W, L) * uShadowK;
  else if (t > 0.0) {
    float d = length(W + L * t - C);
    float soft = 0.25 + 0.07 * t;
    sh = (1.0 - smoothstep(uInnerR - soft, uInnerR + soft, d)) * uShadowK;
  }
  col = wall * (0.14 + 0.86 * lam * (1.0 - 0.75 * sh)) * mix(1.0, 0.7, depth);
  }
  if (uWallPat == 4 || uWallPat == 5) {
    // 金属線：実物と同じく経線に沿って N 本の細い金属線を張る。
    // 縦は上下端（y 軸）を極、縦横では左右端（x 軸）を極とする線も重ねる
    vec3 q = normalize(W - C);
    col = wireLayer(col, atan(q.x, -q.z), normalize(cross(vec3(0.0, 1.0, 0.0), q)), q, n, L, W);
    if (uWallPat == 5) col = wireLayer(col, atan(q.y, -q.z), normalize(cross(vec3(-1.0, 0.0, 0.0), q)), q, n, L, W);
  }
  return col;
}

// 鏡面球に映る景色：点 X から方向 r へ進む反射光線の先
vec3 mirrorEnv(vec3 X, vec3 r, vec3 L){
  vec3 C = vec3(0.0, 0.0, uCz);
  // 殻の内壁に当たるなら内壁を映す
  vec2 hs = hitSphere(X, r, C, uR);
  vec3 W = X + r * max(hs.y, 0.0);
  if (W.z <= uZb + 0.01) return wallShade(W, L);
  // 上半分（ガラス）から外へ抜ける：インカメラの映像を映す。
  // 周囲の景色は、球の中心から「見る距離」だけ離れた大きな球面上にあるとみなす（顔もその上）。
  // 反射光線がその球面に当たる点を、カメラから見た方向に直して映像のどこを読むかを決める。
  // カメラの画角を超える方向は、角度をなめらかに外へ伸ばした先を鏡映しの繰り返しで読み、
  // 遠いほどぼかして暗くする（縁の1列を引き伸ばすと放射状の筋になるため）
  vec3 env = vec3(0.04, 0.045, 0.05);
  if (uCamOn) {
    float Renv = max(uFaceZ - C.z, 60.0);
    vec2 he = hitSphere(X, r, C, Renv);
    vec3 Q = X + r * max(he.y, 0.0);
    float Xc = (Q.x - uCamPos.x) * uCamFlip;
    float Yc = uCamPos.y - Q.y;
    float Zc = Q.z - uCamPos.z;
    float th = atan(length(vec2(Xc, Yc)), Zc);          // カメラの正面からの角度
    vec2 dir = normalize(vec2(Xc, Yc) + 1e-6);
    float rho = uCamF * tan(min(th, radians(84.0)));    // ピンホールでの像の位置（画素）
    vec2 uv = 0.5 + dir * rho / uCamSize;
    // 映像の枠をはみ出した分（縦横それぞれ）だけ急速にぼかし、鏡映しの繰り返しが
    // 「もう一つの顔」のようにくっきり出ないようにする
    vec2 over = max(abs(uv - 0.5) - 0.5, 0.0);
    float ov = length(over);
    float lod = clamp(ov * 40.0, 0.0, 7.0);
    vec3 cam = textureLod(uCam, uv, lod).rgb;
    cam = mix(vec3(dot(cam, vec3(0.299, 0.587, 0.114))), cam, uCamSat);
    env = cam * mix(1.0, 0.55, smoothstep(0.0, 1.5, ov));
  }
  return env;
}


// ---------- 天球 ----------
vec3 toENU(vec3 v){ return vec3(dot(v, uBx), dot(v, uBy), dot(v, uBz)); }
vec3 fromENU(vec3 e){ return e.x * uBx + e.y * uBy + e.z * uBz; }

// 2本の線分 p0+s·d0 (0≤s≤l0) と p1+t·d1 (0≤t≤l1) の最短距離²（d0, d1 は単位ベクトル）
float segDist2(vec3 p0, vec3 d0, float l0, vec3 p1, vec3 d1, float l1){
  vec3 r = p0 - p1;
  float b = dot(d0, d1), c = dot(d0, r), f = dot(d1, r);
  float den = 1.0 - b * b;
  float s = den > 1e-6 ? clamp((b * f - c) / den, 0.0, l0) : 0.0;
  float t = clamp(b * s + f, 0.0, l1);
  s = clamp(b * t - c, 0.0, l0);
  vec3 q = p0 + d0 * s - (p1 + d1 * t);
  return dot(q, q);
}

// 天球の表面に描く線（地平線と東西南北、黄道の帯と十二宮の区切り、天の赤道と天の北極）。rgb と不透明度
vec4 skyMarks(vec3 e){
  vec4 m = vec4(0.0);
  // 地平線の東西南北の目盛り（円周の線は描かない）
  float az = atan(e.x, e.y);                            // 北から東回り
  float wa = fwidth(az) + 1e-4;
  float card = 0.0, north = 0.0;
  for (int k = 0; k < 4; k++) {
    float a = float(k) * PI * 0.5;
    float d = abs(atan(sin(az - a), cos(az - a)));
    float tick = lineMask(d, wa * 1.5) * (1.0 - smoothstep(0.0, 0.12, abs(e.z)));
    if (k == 0) north = tick; else card = max(card, tick);
  }
  m = mix(m, vec4(0.75, 0.95, 0.80, 0.85), card);
  m = mix(m, vec4(1.0, 0.25, 0.2, 1.0), north);
  // 黄道の帯（黄緯 ±8°）と中心線、30° ごとの区切り（春分点は強め）
  float beta = asin(clamp(dot(e, uEcN), -1.0, 1.0));
  float lam = atan(dot(e, uEc90), dot(e, uEc0));
  float wb = fwidth(beta);
  float band = 1.0 - smoothstep(radians(8.0) - wb, radians(8.0) + wb, abs(beta));
  m = mix(m, vec4(1.0, 0.85, 0.45, 0.22), band * 0.9);
  m = mix(m, vec4(1.0, 0.85, 0.45, 0.9), lineMask(abs(beta), wb * 1.2));
  float wl = fwidth(lam) + 1e-4;
  float dl = abs(fract(lam / radians(30.0) + 0.5) - 0.5) * radians(30.0);
  float d0 = abs(atan(sin(lam), cos(lam)));
  m = mix(m, vec4(1.0, 0.85, 0.45, 0.85), lineMask(dl, wl * 1.2) * band);
  m = mix(m, vec4(1.0, 0.95, 0.75, 1.0), lineMask(d0, wl * 2.2) * band);
  // 天の赤道と天の北極
  float dq = asin(clamp(dot(e, uNcp), -1.0, 1.0));
  m = mix(m, vec4(0.45, 0.65, 1.0, 0.6), lineMask(abs(dq), fwidth(dq) * 1.1));
  return m;
}

vec3 skyRender(vec3 ro, vec3 rd, vec3 L, vec3 V){
  vec3 C = vec3(0.0, 0.0, uCz);
  // 背景：殻の内壁か、上へ抜ける
  vec2 hs = hitSphere(ro, rd, C, uR);
  vec3 W = ro + rd * max(hs.y, 0.0);
  vec3 col = W.z > uZb + 0.01 ? vec3(0.01, 0.012, 0.02) : wallShade(W, L);
  float rc = uInnerR;
  vec2 hb = hitSphere(ro, rd, C, rc);
  // 天体（天球の表面に乗った小さな球）
  float tBody = 1e9; vec3 bodyCol = vec3(0.0);
  for (int i = 0; i < 7; i++) {
    vec3 P = C + rc * fromENU(uBodyDir[i]);
    float br = rc * 0.055 * uBodySize[i];
    vec2 h = hitSphere(ro, rd, P, br);
    if (h.x > 0.0 && h.x < tBody) {
      tBody = h.x;
      vec3 nn = normalize(ro + rd * h.x - P);
      float lam = max(dot(nn, L), 0.0);
      // 地平線より下の天体は少し暗く
      float below = uBodyDir[i].z < 0.0 ? mix(0.75, 0.4, uBelowDark) : 1.0;
      vec3 c = uBodyCol[i] * (0.35 + 0.75 * lam) * below;
      if (i == 0) c = uBodyCol[i] * 1.25;                 // 太陽は自ら光る
      bodyCol = c + pow(max(dot(nn, normalize(L + V)), 0.0), 60.0) * 0.4;
    }
  }
  if (hb.x <= 0.0) return tBody < 1e8 ? bodyCol : col;
  float tMid = 0.5 * (hb.x + hb.y);
  // 奥の面：ガラス越しに薄く
  vec3 eB = toENU(normalize(ro + rd * hb.y - C));
  vec4 mb = skyMarks(eB);
  col = col * 0.78 + vec3(0.015, 0.025, 0.05);
  // 地平線より下の面は暗く（不透明寄りに）して、地面の下であることを示す
  float below = smoothstep(0.02, -0.02, eB.z);
  col = mix(col, vec3(0.025, 0.03, 0.035), below * uBelowDark);
  col = mix(col, mb.rgb, mb.a * 0.45 * (1.0 - 0.6 * below * uBelowDark));
  // 奥側の天体
  if (tBody < 1e8 && tBody > tMid) col = bodyCol;
  // 内部：地平面、地軸、観測者、アスペクトの線（加算で光らせる）
  vec3 up = uBz;
  float dn = dot(rd, up);
  if (abs(dn) > 1e-4) {
    float th = dot(C - ro, up) / dn;
    vec3 Ph = ro + rd * th;
    if (th > hb.x && th < hb.y && length(Ph - C) < rc) col = mix(col, vec3(0.55, 0.85, 0.65), 0.10);
  }
  float seg = hb.y - hb.x;
  vec3 ncpD = fromENU(uNcp);
  float da = segDist2(ro + rd * hb.x, rd, seg, C - ncpD * rc, ncpD, 2.0 * rc);
  col += vec3(0.45, 0.65, 1.0) * exp(-da / (2.0 * 0.07 * 0.07)) * 0.5;
  float dc = segDist2(ro + rd * hb.x, rd, seg, C, vec3(0.0, 0.0, 1.0), 0.0);
  col += vec3(1.0) * (exp(-dc / (2.0 * 0.12 * 0.12)) * 1.2 + exp(-dc / (2.0 * 0.5 * 0.5)) * 0.15);
  for (int i = 0; i < 21; i++) {
    if (i >= uAspN) break;
    vec3 A = C + rc * fromENU(uAspA[i]);
    vec3 B = C + rc * fromENU(uAspB[i]);
    vec3 dAB = B - A; float lAB = length(dAB);
    float d2 = segDist2(ro + rd * hb.x, rd, seg, A, dAB / max(lAB, 1e-4), lAB);
    float k = uAspC[i].a;                                  // 正確さ 0〜1
    float wcore = 0.05 + 0.12 * k;
    col += uAspC[i].rgb * (exp(-d2 / (2.0 * wcore * wcore)) * (0.35 + 1.1 * k) + exp(-d2 / (2.0 * 0.45 * 0.45)) * 0.18 * k);
  }
  // 手前側の天体
  if (tBody < 1e8 && tBody <= tMid) col = bodyCol;
  // 手前の面：線と、ガラスの照り
  vec3 nF = normalize(ro + rd * hb.x - C);
  vec4 mf = skyMarks(toENU(nF));
  col = col * 0.92 + vec3(0.01, 0.015, 0.03);
  col = mix(col, mf.rgb, mf.a * 0.85);
  col += pow(max(dot(nF, normalize(L + V)), 0.0), 120.0) * 0.5;
  col += pow(1.0 - max(dot(nF, V), 0.0), 4.0) * 0.12;
  return col;
}

// 凸でない多面体：光線に当たる面を手前から順にたどり、面の不透明度で重ねる。
// 多角形の辺は太い線、ほかの面と貫き合う線は細い線で描く
vec3 polyRenderGen(vec3 q, vec3 d, mat3 Mi, vec3 bg, vec3 L, vec3 V){
  const vec3 EDGE = vec3(0.09, 0.09, 0.11);
  const float EW = 0.16;
  vec3 acc = vec3(0.0);
  float tr = 1.0, tMin = 0.0;
  for (int layer = 0; layer < 16; layer++) {
    float t, ed;
    int fi = polyNext(q, d, tMin, t, ed);
    if (fi < 0) break;
    vec3 p = q + d * t;
    float dE = ed * uInnerR, dC = polyCrease(p, fi) * uInnerR;
    float aE = fwidth(dE), aC = fwidth(dC);
    float wE = max(EW, aE), wC = max(EW * 0.55, aC * 0.7);
    float e = max(1.0 - smoothstep(wE - aE, wE + aE, dE), (1.0 - smoothstep(wC - aC, wC + aC, dC)) * 0.8);
    // 凸でない立体では、外から見える面が平面の「裏」側のこともあるので、見る人の側を向けて照らす
    vec3 n = Mi * polyFace(fi).xyz;
    if (dot(n, V) < 0.0) n = -n;
    vec3 c = polyColor(fi) * (0.16 + 0.84 * max(dot(n, L), 0.0));
    float spec = pow(max(dot(n, normalize(L + V)), 0.0), 60.0) * 0.45 * (1.0 - e) * (0.3 + 0.7 * uPolyAlpha);
    float a = max(uPolyAlpha, e);
    acc += tr * (a * mix(c, EDGE, e) + vec3(spec));
    tr *= 1.0 - a;
    if (tr < 0.02) break;
    tMin = t + 1e-4;
  }
  return acc + tr * bg;
}

// 多面体：奥の面（内側）→ 手前の面の順に、面の不透明度で重ねる。辺は常に不透明な線で描く
vec3 polyRender(vec3 ro, vec3 rd, vec3 L, vec3 V){
  vec3 C = vec3(0.0, 0.0, uCz);
  vec2 hs = hitSphere(ro, rd, C, uR);
  vec3 W = ro + rd * max(hs.y, 0.0);
  vec3 col = W.z > uZb + 0.01 ? vec3(0.01, 0.012, 0.02) : wallShade(W, L);
  mat3 M = toPolyM(), Mi = transpose(M);
  vec3 q = M * (ro - C) / uInnerR, d = M * rd;
  if (uPolyGen) return polyRenderGen(q, d, Mi, col, L, V);
  vec2 t; ivec2 f;
  polyHit(q, d, t, f);
  if (t.x >= t.y || t.y <= 0.0) return col;
  const vec3 EDGE = vec3(0.09, 0.09, 0.11);
  const float EW = 0.16;                         // 辺の線の半分の太さ（mm）
  // 奥の面（内側から見る）
  float dB = polyEdgeDist(q + d * t.y, f.y) * uInnerR;
  float aaB = fwidth(dB);
  float wB = max(EW, aaB);                       // 画面上で細くなりすぎないように
  float eB = 1.0 - smoothstep(wB - aaB, wB + aaB, dB);
  vec3 nB = -(Mi * polyFace(f.y).xyz);
  vec3 cB = polyColor(f.y) * (0.14 + 0.5 * max(dot(nB, L), 0.0));
  col = mix(col, mix(cB, EDGE, eB), max(uPolyAlpha, eB));
  // 手前の面
  if (t.x > 0.0) {
    float dF = polyEdgeDist(q + d * t.x, f.x) * uInnerR;
    float aaF = fwidth(dF);
    float wF = max(EW, aaF);
    float eF = 1.0 - smoothstep(wF - aaF, wF + aaF, dF);
    vec3 nF = Mi * polyFace(f.x).xyz;
    float lam = max(dot(nF, L), 0.0);
    vec3 cF = polyColor(f.x) * (0.16 + 0.84 * lam);
    float spec = pow(max(dot(nF, normalize(L + V)), 0.0), 60.0) * 0.45;
    col = mix(col, mix(cF, EDGE, eF), max(uPolyAlpha, eF));
    col += vec3(spec) * (1.0 - eF) * (0.3 + 0.7 * uPolyAlpha);   // 透明でも照りは残す（ガラスの板のように）
  }
  return col;
}

${SNOW_GLSL}
${TEAPOT_RENDER_GLSL}
${SIGN_RENDER_GLSL}
${SUNDIAL_RENDER_GLSL}

void main(){
  // 見立て：薄いガラスの殻の中が空気で満たされている。
  // 実物のドームでの屈折は「どの画素に届くか」にだけ効かせ、色を決める視線は目からまっすぐ進める。
  // こうすると実物のドームのレンズ効果が打ち消される
  vec3 rd = normalize(vS - uEye);
  vec3 ro = vS;
  vec3 C = vec3(0.0, 0.0, uCz);
  vec3 V = -rd;
  vec3 L = normalize(uLight);
  vec3 col;
  if (uBallPat == 5) { o = vec4(skyRender(ro, rd, L, V), 1.0); return; }
  if (uBallPat == 6) { o = vec4(polyRender(ro, rd, L, V), 1.0); return; }
  if (uBallPat == 7) { o = vec4(snowRender(ro, rd, L, V), 1.0); return; }
  if (uBallPat == 9) { o = vec4(teapotRender(ro, rd, L, V), 1.0); return; }
  if (uBallPat == 10) { o = vec4(cubeRender(ro, rd, V), 1.0); return; }
  if (uBallPat == 11) { o = vec4(dialRender(ro, rd, V), 1.0); return; }

  vec2 hb = hitSphere(ro, rd, C, uInnerR);
  if (hb.x > 0.0) {
    vec3 X = ro + rd * hb.x;
    vec3 n = normalize(X - C);
    if (uBallPat == 4) {
      // 鏡面球：反射方向の景色（内壁かインカメラの映像）と、照明の鋭い光点
      vec3 r = reflect(rd, n);
      // 映り込みの広がり：見る人の方向からの角度を uSpread 分の1に縮める。
      // インカメラは正面の狭い範囲しか写さないので、物理どおり（1）だと映像は球の中央だけになる。
      // 縮めると、狭い映像が球の縁まで広がり、エッシャーの自画像のように部屋全体が映っている見え方になる
      vec3 ax = normalize(uEye - C);
      float th = acos(clamp(dot(r, ax), -1.0, 1.0));
      if (uSpread > 1.0 && th > 1e-4) {
        vec3 pr = normalize(r - ax * cos(th));
        float th2 = th / uSpread;
        r = ax * cos(th2) + pr * sin(th2);
      }
      vec3 env = mirrorEnv(X, r, L);
      float fres = 0.82 + 0.18 * pow(1.0 - max(dot(n, V), 0.0), 5.0);
      float sun = pow(max(dot(r, L), 0.0), 1500.0) * 1.2;   // 実際の照明も映像に映るので控えめに
      col = env * fres * vec3(0.96, 0.96, 0.98) + vec3(sun);
    } else {
      // 小球：拡散＋鏡面反射（無地は陶器のように強めの照り）
      vec3 base = ballColor(n);
      float lam = max(dot(n, L), 0.0);
      vec3 H = normalize(L + V);
      bool glaze = uBallPat >= 2;   // 無地と反応拡散は陶器の釉薬のような強い照り
      float shin = glaze ? 80.0 : 40.0, ks = glaze ? 0.55 : 0.25;
      float spec = pow(max(dot(n, H), 0.0), shin) * ks;
      float rim = pow(1.0 - max(dot(n, V), 0.0), 3.0) * 0.12;   // 縁のわずかな照り返し
      col = base * (0.16 + 0.84 * lam) + vec3(spec) + vec3(rim);
    }
  } else {
    // 外殻の内壁（視線が球から出ていく点）
    vec2 hs = hitSphere(ro, rd, C, uR);
    vec3 W = ro + rd * max(hs.y, 0.0);
    if (W.z > uZb + 0.01) col = vec3(0.01, 0.012, 0.02);   // 上半分（透明な側）から外へ抜ける視線
    else col = wallShade(W, L);
  }
  o = vec4(col, 1.0);
}`;