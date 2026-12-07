// 立方体（看板）：6 面に画像を貼った立方体が回り、2 つの点光源がまわりを回る
//
// - 立方体の座標軸（右・上・正面）は端末に固定する（画面から出る向きが正面、画面の上方向が回転軸）。
//   回転軸は前後に傾けられる（スマホをスタンドに斜めに立てかけたとき、立方体をまっすぐ立てるため）。
// - 点光源の軌道は、正面と真後ろの点を通る 2 本の大円。正面から見るとそれぞれ 45° 傾いた「/」と「\」。
//   2 つの光は 180° ずらして回るので、片方が手前の半分にいるとき、もう片方は奥の半分にいる。
// - 光は姿を描かず、照らすだけ。距離で弱まる。内壁にも当たり、立方体の影を光ごとに落とす。
// - 面の画像は IndexedDB に保存する（localStorage には入りきらない）。

/** 1 面のテクスチャの一辺（画素） */
export const CUBE_TEX = 512;
/** 面の並び：前・右・後・左・上・下 */
export const CUBE_FACES = ["前", "右", "後", "左", "上", "下"];

export const SIGN_GLSL = `
// ---------- 立方体（看板） ----------
uniform vec3 uCubeX, uCubeY, uCubeZ;   // 立方体の右・上・正面の向き（端末座標、自転を含む）
uniform float uCubeH;                  // 立方体の辺の半分（mm）
uniform mediump sampler2DArray uCubeTex;   // 面の画像（層 0〜5：前・右・後・左・上・下）
uniform vec3 uPL[2];                   // 点光源の位置（端末座標、mm）
uniform float uPLPow;                  // 光の強さ
uniform float uPLRef;                  // 光がいちばん近づいたときの、光から正面の面までの距離（mm）。ここで強さ 1 になるようにそろえる

vec3 cubeLocal(vec3 v){ return vec3(dot(v, uCubeX), dot(v, uCubeY), dot(v, uCubeZ)); }

// 立方体（中心が原点の座標、mm）と光線 q + t d：入る所と出る所。外れれば t.x > t.y
vec2 cubeSlab(vec3 q, vec3 d){
  vec3 dd = vec3(abs(d.x) < 1e-8 ? 1e-8 : d.x, abs(d.y) < 1e-8 ? 1e-8 : d.y, abs(d.z) < 1e-8 ? 1e-8 : d.z);
  vec3 t0 = (-uCubeH - q) / dd, t1 = (uCubeH - q) / dd;
  vec3 tn = min(t0, t1), tf = max(t0, t1);
  return vec2(max(max(tn.x, tn.y), tn.z), min(min(tf.x, tf.y), tf.z));
}

// 距離による光の弱まり。近いほど強いが、近づきすぎても飛ばないように、なだらかに
float plAtten(float dist){
  float d0 = 0.7 * uR;
  return uPLPow * (1.0 + (uPLRef / d0) * (uPLRef / d0)) / (1.0 + (dist / d0) * (dist / d0));
}

// 内壁の点 W に、点光源 P から立方体が落とす影の濃さ（0〜1）。
// 光線が立方体を外れた幅でぼかす。ぼかしの幅は、立方体から壁までの距離と、光から立方体までの距離の比で広げる（大きさのある光源の半影）
float cubeShadow(vec3 W, vec3 P){
  vec3 C = vec3(0.0, 0.0, uCz);
  vec3 D = P - W;
  float dl = length(D);
  D /= dl;
  vec2 t = cubeSlab(cubeLocal(W - C), cubeLocal(D));
  if (t.y <= 0.0 || t.x >= dl) return 0.0;
  float tw = max(t.x, 0.0);
  float soft = 0.2 + 1.5 * tw / max(dl - tw, 1.0);
  return 1.0 - smoothstep(-soft, soft, t.x - t.y);
}

// 内壁の点 W（内向きの法線 n）に 2 つの点光源が当たる強さ。Lw にはいちばん強く当たる光の向き（金属線の照りに使う）
float cubeWallLight(vec3 W, vec3 n, out vec3 Lw){
  float e = 0.0, best = -1.0;
  Lw = n;
  for (int i = 0; i < 2; i++) {
    vec3 D = uPL[i] - W;
    float dl = length(D);
    vec3 Ld = D / dl;
    float c = max(dot(n, Ld), 0.0) * plAtten(dl) * (1.0 - cubeShadow(W, uPL[i]) * uShadowK);
    e += c;
    if (c > best) { best = c; Lw = Ld; }
  }
  return e;
}
`;

/** 立方体を描く本体（wallShade と hitSphere のあとに置く） */
export const SIGN_RENDER_GLSL = `
vec3 cubeRender(vec3 ro, vec3 rd, vec3 V){
  vec3 C = vec3(0.0, 0.0, uCz);
  vec2 hs = hitSphere(ro, rd, C, uR);
  vec3 W = ro + rd * max(hs.y, 0.0);
  vec3 bg = W.z > uZb + 0.01 ? vec3(0.01, 0.012, 0.02) : wallShade(W, vec3(0.0, 0.0, 1.0));
  vec3 q = cubeLocal(ro - C), d = cubeLocal(rd);
  vec2 t = cubeSlab(q, d);
  if (t.x >= t.y || t.y <= 0.0) return bg;
  vec3 p = q + d * t.x;
  vec3 a = abs(p);
  // 当たった面（法線の軸と向き）、面の上の座標（u 右、v 上、−1〜1）、層
  vec3 nl; vec2 uv; float layer;
  float h = uCubeH;
  if (a.z >= a.x && a.z >= a.y) {
    if (p.z > 0.0) { nl = vec3(0.0, 0.0, 1.0); uv = vec2(p.x, p.y); layer = 0.0; }    // 前
    else           { nl = vec3(0.0, 0.0, -1.0); uv = vec2(-p.x, p.y); layer = 2.0; }  // 後
  } else if (a.x >= a.y) {
    if (p.x > 0.0) { nl = vec3(1.0, 0.0, 0.0); uv = vec2(-p.z, p.y); layer = 1.0; }   // 右
    else           { nl = vec3(-1.0, 0.0, 0.0); uv = vec2(p.z, p.y); layer = 3.0; }   // 左
  } else {
    if (p.y > 0.0) { nl = vec3(0.0, 1.0, 0.0); uv = vec2(p.x, -p.z); layer = 4.0; }   // 上（正面を手前にして上から見る）
    else           { nl = vec3(0.0, -1.0, 0.0); uv = vec2(p.x, p.z); layer = 5.0; }   // 下（正面を上にして下から見る）
  }
  uv /= h;
  vec4 tx = texture(uCubeTex, vec3(uv.x * 0.5 + 0.5, 0.5 - uv.y * 0.5, layer));
  vec3 base = mix(vec3(0.95, 0.94, 0.92), tx.rgb, tx.a);   // 透明な所は白い地
  vec3 N = nl.x * uCubeX + nl.y * uCubeY + nl.z * uCubeZ;
  vec3 X = ro + rd * t.x;
  vec3 dif = vec3(0.05), spc = vec3(0.0);
  for (int i = 0; i < 2; i++) {
    vec3 D = uPL[i] - X;
    float dl = length(D);
    vec3 Ld = D / dl;
    float at = plAtten(dl);
    float lam = max(dot(N, Ld), 0.0);
    dif += lam * at;
    spc += vec3(pow(max(dot(N, normalize(Ld + V)), 0.0), 60.0) * 0.25 * at * step(0.0, dot(N, Ld)));
  }
  vec3 col = base * dif + spc;
  // 辺：細く暗くして、面の境目を締める（テクスチャの境目のちらつきも隠す）
  float e = (1.0 - max(abs(uv.x), abs(uv.y))) * h;    // 辺までの距離（mm）
  float aa = fwidth(e);
  col *= mix(0.45, 1.0, smoothstep(0.08, 0.22 + aa, e));
  return col;
}
`;

// ---------- 面の画像 ----------

/** 画像のない面の仮の絵（色の地に面の名前） */
export function defaultFace(i: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = c.height = CUBE_TEX;
  const g = c.getContext("2d")!;
  const bg = ["#c9473b", "#3f6fb8", "#e0a92e", "#3f8f5a", "#8a63b0", "#3d9aa3"][i];
  g.fillStyle = bg; g.fillRect(0, 0, CUBE_TEX, CUBE_TEX);
  g.strokeStyle = "rgba(255,255,255,.85)"; g.lineWidth = CUBE_TEX * 0.03;
  g.strokeRect(CUBE_TEX * 0.08, CUBE_TEX * 0.08, CUBE_TEX * 0.84, CUBE_TEX * 0.84);
  g.fillStyle = "#fff"; g.textAlign = "center"; g.textBaseline = "middle";
  g.font = `bold ${CUBE_TEX * 0.42}px system-ui, "Hiragino Sans", "Noto Sans JP", sans-serif`;
  g.fillText(CUBE_FACES[i], CUBE_TEX / 2, CUBE_TEX * 0.47);
  g.font = `${CUBE_TEX * 0.08}px system-ui, "Hiragino Sans", "Noto Sans JP", sans-serif`;
  g.fillText(String(i + 1), CUBE_TEX / 2, CUBE_TEX * 0.8);
  return c;
}

/** 選んだ画像を、中央で正方形に切り抜いて CUBE_TEX 四方に縮める */
export async function squareImage(file: Blob): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(file);
  const s = Math.min(bmp.width, bmp.height);
  const c = document.createElement("canvas");
  c.width = c.height = CUBE_TEX;
  const g = c.getContext("2d")!;
  g.imageSmoothingQuality = "high";
  g.drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, CUBE_TEX, CUBE_TEX);
  bmp.close();
  return c;
}

/** 立方体の面の画像を 2D 配列テクスチャ（6 層）に送る */
export class CubeFaces {
  /** 各面の絵（画像がなければ仮の絵）と、画像を選んだかどうか */
  imgs: HTMLCanvasElement[] = CUBE_FACES.map((_, i) => defaultFace(i));
  custom: boolean[] = CUBE_FACES.map(() => false);
  private tex: WebGLTexture | null = null;
  private dirty = true;

  set(i: number, img: HTMLCanvasElement | null) {
    this.imgs[i] = img ?? defaultFace(i);
    this.custom[i] = !!img;
    this.dirty = true;
  }

  /** テクスチャを unit 番に束ねる（変わっていれば送り直す） */
  bind(gl: WebGL2RenderingContext, unit: number) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    if (!this.tex) {
      this.tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tex);
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY, Math.log2(CUBE_TEX) + 1, gl.RGBA8, CUBE_TEX, CUBE_TEX, 6);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    } else gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tex);
    if (this.dirty) {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      this.imgs.forEach((im, i) => gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, CUBE_TEX, CUBE_TEX, 1, gl.RGBA, gl.UNSIGNED_BYTE, im));
      gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
      this.dirty = false;
    }
    gl.activeTexture(gl.TEXTURE0);
  }
}

// ---------- 面の画像の保存（IndexedDB） ----------
const DB = "domeLens", STORE = "cubeFaces";
function openDb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function tx<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((res, rej) => {
      const t = db.transaction(STORE, mode);
      const r = f(t.objectStore(STORE));
      t.oncomplete = () => res(r.result);
      t.onerror = () => rej(t.error);
    });
  } finally { db.close(); }
}
/** 面 i の画像を保存する（null なら消す） */
export async function saveFace(i: number, img: HTMLCanvasElement | null) {
  if (!img) { await tx("readwrite", s => s.delete(i)); return; }
  const blob = await new Promise<Blob>((res, rej) => img.toBlob(b => (b ? res(b) : rej(new Error("画像を保存できません"))), "image/png"));
  await tx("readwrite", s => s.put(blob, i));
}
/** 保存してある面の画像を読み込む（ない面は null） */
export async function loadFaces(): Promise<(HTMLCanvasElement | null)[]> {
  const out: (HTMLCanvasElement | null)[] = [];
  for (let i = 0; i < 6; i++) {
    const b = await tx<Blob | undefined>("readonly", s => s.get(i) as IDBRequest<Blob | undefined>);
    out.push(b ? await squareImage(b) : null);
  }
  return out;
}
