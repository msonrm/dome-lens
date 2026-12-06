// 球形コンパス（船の球形コンパスのように、液体に浮かぶ黒い球に方位の目盛り）
//
// 球の座標（x 東、y 北、z 上）で、方位は北から時計回り（上から見て）。
// 模様は 2 枚の画像にして球に貼る：
// - 赤道の帯（緯度 ±BAND°）：5° ごとの目盛り、30° ごとの数字、N E S W と NE などの文字。横から見て読める
// - 上の面（緯度 CAP° より上）：コンパスローズ。上から見て北が上になる平面の図を、真上から投影して貼る

export const COMPASS_BAND = 32;   // 帯の緯度の範囲（±度）
export const COMPASS_CAP = 38;    // 上の面の図を貼る緯度の下限（度）

const RED = "#e0402e", WHITE = "#f2efe6", DIM = "#8b877d", GROUND = "#121214";

/** 赤道の帯：横 4096 が方位 360°（左端が方位 0° で、右へ行くほど方位が減る＝外から見て左から右へ読める）、縦が緯度 +BAND〜−BAND */
function drawBand(): HTMLCanvasElement {
  const W = 4096, H = Math.round(W * (2 * COMPASS_BAND) / 360);
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const g = c.getContext("2d")!;
  g.fillStyle = GROUND; g.fillRect(0, 0, W, H);
  const pxDeg = W / 360, mid = H / 2;
  const xOf = (hdg: number) => ((360 - hdg) % 360) * pxDeg;
  // 帯の上下の細い線
  g.fillStyle = DIM;
  g.fillRect(0, mid - 0.62 * H / 2, W, 3); g.fillRect(0, mid + 0.62 * H / 2, W, 3);
  // 目盛り：1° 短、5° 中、10° 長（上下の線から内側へ）
  for (let d = 0; d < 360; d++) {
    const len = d % 10 === 0 ? 0.2 : d % 5 === 0 ? 0.13 : 0.07;
    const w = d % 10 === 0 ? 5 : 3;
    g.fillStyle = d === 0 ? RED : WHITE;
    for (const x of [xOf(d), xOf(d) + W]) {
      g.fillRect(x - w / 2, mid - 0.62 * H / 2, w, len * H);
      g.fillRect(x - w / 2, mid + 0.62 * H / 2 - len * H, w, len * H);
    }
  }
  // 文字：N E S W は大きく、NE などは小さく、それ以外の 30° ごとは数字
  g.textAlign = "center"; g.textBaseline = "middle";
  const label = (txt: string, hdg: number, size: number, col: string) => {
    g.font = `bold ${size}px system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif`;
    g.fillStyle = col;
    const x = xOf(hdg);
    g.fillText(txt, x, mid); if (x < size * 2) g.fillText(txt, x + W, mid);
    if (x > W - size * 2) g.fillText(txt, x - W, mid);
  };
  const big = H * 0.3, small = H * 0.15, num = H * 0.11;
  label("N", 0, big, RED); label("E", 90, big, WHITE); label("S", 180, big, WHITE); label("W", 270, big, WHITE);
  for (const [t, h] of [["NE", 45], ["SE", 135], ["SW", 225], ["NW", 315]] as [string, number][]) label(t, h, small, WHITE);
  for (let d = 30; d < 360; d += 30) if (d % 90) label(String(d), d, num, DIM);
  return c;
}

/** 上の面：上から見た平面の図（中心が真上、半径 1 が緯度 COMPASS_CAP の円。上が北、右が東） */
function drawCap(): HTMLCanvasElement {
  const S = 1024, c = document.createElement("canvas"); c.width = c.height = S;
  const g = c.getContext("2d")!;
  g.fillStyle = GROUND; g.fillRect(0, 0, S, S);
  const r = S / 2;
  g.translate(r, r);
  // 縁の目盛り（10° ごと、30° ごとに長く）
  for (let d = 0; d < 360; d += 10) {
    const a = d * Math.PI / 180, l = d % 30 === 0 ? 0.1 : 0.05;
    g.strokeStyle = d === 0 ? RED : DIM; g.lineWidth = d % 30 === 0 ? 6 : 3;
    g.beginPath(); g.moveTo(Math.sin(a) * r * 0.97, -Math.cos(a) * r * 0.97);
    g.lineTo(Math.sin(a) * r * (0.97 - l), -Math.cos(a) * r * (0.97 - l)); g.stroke();
  }
  g.strokeStyle = DIM; g.lineWidth = 3;
  g.beginPath(); g.arc(0, 0, r * 0.97, 0, Math.PI * 2); g.stroke();
  // 星形（8 方位。主な 4 方位は長く、北だけ赤）
  const point = (deg: number, len: number, wid: number, col: string, colDark: string) => {
    const a = deg * Math.PI / 180, ux = Math.sin(a), uy = -Math.cos(a), px = -uy, py = ux;
    const tip = [ux * len * r, uy * len * r], side = (s: number) => [px * wid * r * s, py * wid * r * s];
    // 左右で明暗を分けて立体的に
    g.fillStyle = col; g.beginPath(); g.moveTo(0, 0); g.lineTo(tip[0], tip[1]); g.lineTo(...side(1) as [number, number]); g.closePath(); g.fill();
    g.fillStyle = colDark; g.beginPath(); g.moveTo(0, 0); g.lineTo(tip[0], tip[1]); g.lineTo(...side(-1) as [number, number]); g.closePath(); g.fill();
  };
  for (const d of [45, 135, 225, 315]) point(d, 0.5, 0.08, "#6f6b63", "#47443f");
  for (const d of [90, 180, 270]) point(d, 0.72, 0.11, WHITE, "#a9a59b");
  point(0, 0.72, 0.11, RED, "#9b2a1e");
  g.fillStyle = GROUND; g.beginPath(); g.arc(0, 0, r * 0.035, 0, Math.PI * 2); g.fill();
  // 文字（上から見て読める向き）
  g.textAlign = "center"; g.textBaseline = "middle";
  g.font = `bold ${r * 0.15}px system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif`;
  for (const [t, d] of [["N", 0], ["E", 90], ["S", 180], ["W", 270]] as [string, number][]) {
    const a = d * Math.PI / 180;
    g.save(); g.translate(Math.sin(a) * r * 0.82, -Math.cos(a) * r * 0.82); g.rotate(a);
    g.fillStyle = d === 0 ? RED : WHITE; g.fillText(t, 0, 0); g.restore();
  }
  return c;
}

function upload(gl: WebGL2RenderingContext, unit: number, img: HTMLCanvasElement, wrapS: number): WebGLTexture {
  const t = gl.createTexture()!;
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapS);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.activeTexture(gl.TEXTURE0);
  return t;
}

/** 帯と上の面の画像を作って、テクスチャのユニット bandUnit・capUnit に置く */
export function makeCompassTextures(gl: WebGL2RenderingContext, bandUnit: number, capUnit: number) {
  return { band: upload(gl, bandUnit, drawBand(), gl.REPEAT), cap: upload(gl, capUnit, drawCap(), gl.CLAMP_TO_EDGE) };
}

// シェーダ（sphereScene.ts の ballColor から呼ぶ）。nb は球の座標の法線
const f = (v: number) => v.toFixed(5);
export const COMPASS_GLSL = `
uniform sampler2D uCompBand, uCompCap;
vec3 compassColor(vec3 nb){
  vec3 ground = vec3(0.07, 0.07, 0.08);
  float lat = degrees(asin(clamp(nb.z, -1.0, 1.0)));
  // 上の面：真上から見た平面の図
  float capR = ${f(Math.cos(COMPASS_CAP * Math.PI / 180))};
  vec3 col = ground;
  float wCap = smoothstep(${f(COMPASS_CAP)} - 1.0, ${f(COMPASS_CAP)} + 1.0, lat);
  if (wCap > 0.0) {
    vec2 uv = vec2(nb.x, -nb.y) / capR * 0.5 + 0.5;
    col = mix(col, texture(uCompCap, uv).rgb, wCap);
  }
  // 赤道の帯：方位（北から時計回り）と緯度。継ぎ目で mip が乱れないよう微分を自分で出す
  if (abs(lat) < ${f(COMPASS_BAND)}) {
    float h = atan(nb.x, nb.y) / ${f(2 * Math.PI)};          // −0.5〜0.5（北が 0、時計回りに増える）
    float u = fract(-h);
    float v = (${f(COMPASS_BAND)} - lat) / ${f(2 * COMPASS_BAND)};
    vec2 dx = vec2(dFdx(-h), dFdx(v)), dy = vec2(dFdy(-h), dFdy(v));
    dx.x -= floor(dx.x + 0.5); dy.x -= floor(dy.x + 0.5);
    col = textureGrad(uCompBand, vec2(u, v), dx, dy).rgb;
  }
  return col;
}
`;
