// dome-lens：ガラス球
import "./style.css";
import { eyeFromAngles, geometry, type Vec3 } from "./optics";
import { Renderer } from "./renderer";
import { SPHERE_FS } from "./sphereScene";
import { TiltSensor } from "./level";
import { loadStore, saveStore, newDomeId, type Store, type DomeProfile, type BallType, type BallCommon, type TouchMode } from "./store";
import { ReactionDiffusion, RD_PRESETS } from "./rd";
import { computeSky, signText, ASPECTS, type Sky } from "./sky";
import { polyhedra, MAX_FACES, MAX_EDGES, MAX_OUTLINE } from "./polyhedra";
import { makeStarCube, eqAxesInDevice } from "./stars";
import { makeCompassTextures } from "./compass";
import { buildTeapot, TEA_TEX_W } from "./teapot";
import { CubeFaces, CUBE_FACES, TRAIL_N, squareImage, saveFace, loadFaces } from "./cube";
import { sunState, sunText, type SunState } from "./sundial";
import { SnowGlobe, SNOW_BINS, SNOW_FBINS, SNOW_LIST_W, SNOW_LIST_H, type V3 } from "./snow";
import { WireInput, rotateAbout, rotateByVec } from "./wires";
import type { Mp4Writer } from "./videoExport";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const hint = $("hint");

// 設定：アプリ全体・ドームごと・小球の種類ごと（自動で保存）
const ST: Store = loadStore();
const A = ST.app;
let dome: DomeProfile = ST.domes.find(d => d.id === A.domeId)!;
const ball = (): BallCommon => ST.balls[A.ball];
/** シェーダの模様の番号：0〜2 模様の球、3 チューリングパターン、4 鏡面球、5 天球、6 多面体、7 スノードーム、8 球形コンパス、9 ティーポット、10 立方体（看板）、11 日時計 */
const ballPat = () => ({ pattern: ST.balls.pattern.pat, rd: 3, mirror: 4, sky: 5, poly: 6, snow: 7, compass: 8, teapot: 9, cube: 10, sundial: 11 })[A.ball];
let saveTimer = 0;
const saveAll = () => { clearTimeout(saveTimer); saveTimer = window.setTimeout(() => saveStore(ST), 200); };

// ---------- 描画 ----------
const canvas = $<HTMLCanvasElement>("gl");
let renderer: Renderer;
try { renderer = new Renderer(canvas, SPHERE_FS, ["uInnerR", "uBx", "uBy", "uBz", "uBallPat", "uWallPat", "uField", "uFieldN",
    "uCam", "uCamOn", "uCamPos", "uCamF", "uCamSize", "uCamFlip", "uFaceZ", "uSpread", "uCamSat",
    "uBodyDir", "uBodyCol", "uBodySize", "uAspA", "uAspB", "uAspC", "uAspN", "uEc0", "uEc90", "uEcN", "uNcp", "uShadowK", "uBelowDark", "uWireN",
    "uPoly", "uPolyN", "uPolyAlpha", "uPolyColor", "uPolyGen",
    "uStars", "uEqX", "uEqY", "uEqZ", "uStarLines", "uSnowP", "uSnowCell", "uSnowE1", "uSnowE2", "uSnowEV", "uSnowS", "uSnowSCell", "uTime", "uCompBand", "uCompCap", "uTeaNode", "uTeaTri", "uTeaNodeN", "uTeaMat", "uTeaCol", "uTeaLights",
    "uCubeX", "uCubeY", "uCubeZ", "uCubeH", "uCubeTex", "uPL", "uPLPow", "uPLAmb", "uPLRef", "uTrailP", "uTrailB", "uTrailOn",
    "uSun", "uSunK", "uDialAmb"]); }
catch (e) { hint.textContent = "WebGL2 が使えないため表示できません。"; throw e; }

let W = 0, H = 0;
function resize() {
  W = window.innerWidth; H = window.innerHeight;
  // ティーポットは光線を三角形の集まりに当てるので重い。縦横 0.75 倍の解像度で描いて拡大する（画素数は約半分）
  // 日時計も視線と影を形の距離場でたどるので重く、同じく 0.75 倍にする
  renderer.resize(W, H, (window.devicePixelRatio || 1) * (A.ball === "teapot" || A.ball === "sundial" ? 0.75 : 1));
  ensureCal();
  placeRing();
}
/** 位置合わせをしていないドームは、画面の上寄りに置いておく */
function ensureCal() { if (!dome.cal) dome.cal = { cx: W / 2, cy: H * 0.3, diam: 6.3 * dome.d }; }
window.addEventListener("resize", resize);
const pxPerMm = () => dome.cal!.diam / dome.d;

// ---------- 位置合わせ ----------
const ring = $("ring");
let calMode = false;
function placeRing() {
  const c = dome.cal; if (!c) return;
  ring.style.width = ring.style.height = c.diam + "px";
  ring.style.left = (c.cx - c.diam / 2) + "px"; ring.style.top = (c.cy - c.diam / 2) + "px";
  ring.style.display = calMode ? "block" : "none";
}
const pts = new Map<number, { x: number; y: number }>();
let last: { x: number; y: number; dist: number } | null = null;
function snap() {
  const a = [...pts.values()];
  if (a.length === 1) return { x: a[0].x, y: a[0].y, dist: 0 };
  const [p, q] = a;
  return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, dist: Math.hypot(p.x - q.x, p.y - q.y) };
}
canvas.addEventListener("pointerdown", e => {
  if (!calMode) { onWireTouch(e); return; }
  canvas.setPointerCapture(e.pointerId);
  pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); last = snap();
});
canvas.addEventListener("pointermove", e => {
  if (!calMode || !pts.has(e.pointerId)) return;
  pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const now = snap();
  if (last && pts.size <= 2 && dome.cal) {
    dome.cal.cx += now.x - last.x; dome.cal.cy += now.y - last.y;
    if (pts.size === 2 && last.dist > 0) dome.cal.diam = Math.max(20, dome.cal.diam * now.dist / last.dist);
    placeRing();
  }
  last = now;
});
const up = (e: PointerEvent) => { pts.delete(e.pointerId); last = pts.size ? snap() : null; saveAll(); };
canvas.addEventListener("pointerup", up);
canvas.addEventListener("pointercancel", up);

// ---------- 金属線（なぞって回す） ----------
const wires = new WireInput();
wires.pads = dome.pads.map(p => ({ ...p }));
let touchDiag = false;
const touchLayer = $("touchLayer");
const padEls: HTMLElement[] = [];
function drawPads() {
  padEls.forEach(el => el.remove()); padEls.length = 0;
  if (!touchDiag && !wires.registering) return;
  wires.pads.forEach((p, i) => {
    const el = document.createElement("div");
    el.className = "pmark"; el.textContent = String(i + 1);
    el.style.left = p.x + "px"; el.style.top = p.y + "px";
    touchLayer.appendChild(el); padEls.push(el);
  });
}
function flashTouch(x: number, y: number) {
  const el = document.createElement("div");
  el.className = "tmark"; el.style.left = x + "px"; el.style.top = y + "px";
  touchLayer.appendChild(el);
  setTimeout(() => { el.style.opacity = "0"; }, 250);
  setTimeout(() => el.remove(), 900);
}
function wireStatus(msg?: string) {
  const reg = wires.registering ? `登録中：${wires.pads.length} 本登録済み。次の線に触れてください（順番は自由）。` : "";
  $("wireInfo").textContent = msg ?? (reg || (wires.pads.length ? `登録済み：${wires.pads.length} 本` : "未登録"));
}
wires.onPad = k => {
  const el = padEls[k]; if (!el) return;
  el.classList.add("hit"); setTimeout(() => el.classList.remove("hit"), 300);
};
// 回転の状態。回転は「画面の面内の軸×角度」のベクトルで表す。
// 向き d へ頂上が転がる回転の軸は z×d ＝ (−d.y, d.x)
const rollA = { x: 0, y: 0 }, rollAv = { x: 0, y: 0 };   // 揺れて戻る（経緯線・チェッカー・無地・多面体）
const rollBv = { x: 0, y: 0 };                            // 回ったまま（チューリングパターン）
let rollB = { x: { x: 1, y: 0, z: 0 }, y: { x: 0, y: 1, z: 0 }, z: { x: 0, y: 0, z: 1 } };
let skyPsi = 0, skyPsiV = 0;                              // 天球：天頂軸まわり
// 球形コンパス：球の x 軸の方位（度、北から時計回り）と、その速さ（度/秒）。センサーなしでは端末の x 軸を方位 90° とみなす
let compH = 90, compV = 0;
let devPrev: number | null = null, devRate = 0;          // 端末の方位（度）と、その変わる速さ（度/秒、ならしたもの）
wires.onImpulse = (d, omega) => {
  const w = omega * dome.wireGain * (dome.wireInvert ? -1 : 1);
  const ax = -d.y * w, ay = d.x * w;
  const mode = (ball() as BallCommon).touch;
  // スノードーム：触れた強さに応じて雪が舞う（揺れて雪が舞う／雪が舞う）
  if (A.ball === "snow" && mode !== "none") snowStir(Math.min(1, Math.max(0.3, Math.abs(w) / 4)));
  if (mode === "spin") { rollBv.x += ax; rollBv.y += ay; }
  else if (mode === "sky" && A.ball === "compass") compV -= d.x * w * 180 / Math.PI;   // 天球と同じ向きに回す（方位は時計回りが正）
  else if (mode === "sky") skyPsiV += d.x * w;           // 天球：手前側がタップの左右へ動く向きに回す
  else if (mode === "wobble") { rollAv.x += ax; rollAv.y += ay; }
};
function onWireTouch(e: PointerEvent) {
  const r = wires.touch(e.clientX, e.clientY, e.timeStamp || performance.now());
  if (touchDiag || wires.registering) flashTouch(e.clientX, e.clientY);
  if (r.kind === "register") { drawPads(); wireStatus(); }
}
$("bTouchDiag").onclick = () => { touchDiag = !touchDiag; drawPads(); sync(); };
$("bWireReg").onclick = () => {
  if (wires.registering) {
    wires.registering = false;
    dome.pads = wires.pads.map(p => ({ ...p })); saveAll();
    drawPads(); sync(); wireStatus();
    return;
  }
  wires.pads = []; wires.registering = true;
  drawPads(); sync(); wireStatus();
};
$("bWireClear").onclick = () => { wires.pads = []; wires.registering = false; dome.pads = []; saveAll(); drawPads(); sync(); wireStatus(); };
$("bWireInv").onclick = () => { dome.wireInvert = !dome.wireInvert; sync(); saveAll(); };

// ---------- 傾きセンサー ----------
const tilt = new TiltSensor();
tilt.rotation = A.sensorRot === "auto" ? "auto" : parseFloat(A.sensorRot);
let tiltOn = false;
// 小球の「上」：ゆっくり水平に戻る（重力の向きに遅れて追従）
let ballUp: Vec3 = { x: 0, y: 0, z: 1 };

// ---------- UI：入力と設定の対応 ----------
type Scope = "app" | "dome" | "ball";
const target = (sc: Scope) => (sc === "app" ? A : sc === "dome" ? dome : ball()) as unknown as Record<string, unknown>;
// スライダー：id（＝設定のキー）、範囲、表示の桁数（−1 はそのまま）、単位
const RANGES: [string, Scope, number, string][] = [
  ["d", "dome", -1, "mm"], ["h", "dome", -1, "mm"], ["n", "dome", 2, ""], ["gap", "dome", -1, "mm"], ["glass", "dome", -1, "mm"],
  ["wireGain", "dome", 2, "×"], ["camX", "ball", -1, "mm"], ["camY", "ball", -1, "mm"],
  ["ratio", "ball", 2, "×"], ["lat", "ball", -1, "°"], ["spd", "ball", -1, "°/s"], ["followTau", "ball", -1, "秒"],
  ["polyAlpha", "ball", 2, ""], ["spread", "ball", 2, "×"], ["camSat", "ball", 2, ""], ["belowDark", "ball", 2, ""],
  ["rdSteps", "ball", -1, "/フレーム"], ["rdFA", "ball", 4, ""], ["rdKA", "ball", 4, ""], ["rdFB", "ball", 4, ""], ["rdKB", "ball", 4, ""],
  ["rdAxisTilt", "ball", -1, "°"], ["rdBlend", "ball", 2, ""], ["snowFall", "ball", 2, ""], ["snowEvery", "ball", -1, "秒"], ["compDamp", "ball", 2, ""],
  ["cubeTilt", "ball", -1, "°"], ["plSpd", "ball", -1, "°/s"], ["plRad", "ball", 2, "×"], ["plPow", "ball", 2, "×"], ["plAmb", "ball", 2, ""], ["trailSec", "ball", 1, "秒"],
  ["vidSec", "app", -1, "秒"], ["lightElev", "app", -1, "°"], ["lightAz", "app", -1, "°"], ["lightBearing", "app", -1, "°"], ["D", "app", -1, "mm"],
];
// 選択：id（＝設定のキー）、範囲、数値か
const SELECTS: [string, Scope, boolean][] = [
  ["n2", "dome", true], ["pat", "ball", true], ["wallPat", "ball", true], ["polyKind", "ball", true], ["polyColor", "ball", true],
  ["rdRes", "ball", true], ["rdVary", "ball", true], ["skyMode", "ball", false], ["touch", "ball", false], ["sensorRot", "app", false], ["vidSize", "app", false], ["snowN", "ball", true],
  ["teaMat", "ball", true], ["teaColor", "ball", true], ["teaLights", "ball", true],
];
const TOUCH_OPTS: Record<BallType, [TouchMode, string][]> = {
  pattern: [["wobble", "揺れて戻る"], ["spin", "回ったまま"], ["none", "動かない"]],
  rd: [["wobble", "揺れて戻る"], ["spin", "回ったまま"], ["none", "動かない"]],
  poly: [["wobble", "揺れて戻る"], ["spin", "回ったまま"], ["none", "動かない"]],
  sky: [["sky", "回って正しい方位に戻る"], ["none", "動かない"]],
  mirror: [["none", "動かない"]],
  snow: [["wobble", "揺れて雪が舞う"], ["stir", "雪が舞う"], ["none", "動かない"]],
  compass: [["sky", "回って北に戻る"], ["none", "動かない"]],
  teapot: [["wobble", "揺れて戻る"], ["spin", "回ったまま"], ["none", "動かない"]],
  cube: [["wobble", "揺れて戻る"], ["spin", "回ったまま"], ["none", "動かない"]],
  sundial: [["wobble", "揺れて戻る"], ["spin", "回ったまま"], ["none", "動かない"]],
};
// カメラの画角（長辺、度）⇔ 焦点距離の比（焦点距離 ÷ 映像の長辺）
const fovToRatio = (deg: number) => 0.5 / Math.tan(deg * Math.PI / 360);
const ratioToFov = (r: number) => Math.round(360 / Math.PI * Math.atan(0.5 / r));

// ---------- 鏡面球に映すインカメラの映像 ----------
const camVideo = document.createElement("video");
camVideo.muted = true; camVideo.playsInline = true;
let camStream: MediaStream | null = null;
let camTex: WebGLTexture | null = null;
async function startCamera() {
  if (camStream) return;
  try {
    camStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } }, audio: false,
    });
    camVideo.srcObject = camStream;
    await camVideo.play();
  } catch (e) {
    camStream = null;
    hint.textContent = "カメラを起動できませんでした：" + (e instanceof Error ? e.message : String(e));
  }
}
/** インカメラが要る種類（鏡面球、インカメラを映す金属・ガラスのティーポット）なら起動し、そうでなければ止める */
function updateCamera() {
  const tp = ST.balls.teapot;
  if (A.ball === "mirror" || (A.ball === "teapot" && tp.teaCam && (tp.teaMat === 1 || tp.teaMat === 2))) void startCamera();
  else stopCamera();
}
/** 今の種類のインカメラの設定（ティーポットは鏡面球とは別に持つ） */
const camCfg = () => (A.ball === "teapot" ? ST.balls.teapot : ST.balls.mirror);
function stopCamera() {
  camStream?.getTracks().forEach(t => t.stop());
  camStream = null; camVideo.srcObject = null;
}
/** 最新の映像フレームをテクスチャに送る。映像がなければ false */
function updateCamTexture(gl: WebGL2RenderingContext): boolean {
  if (!camStream || camVideo.readyState < 2) return false;
  if (!camTex) {
    camTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, camTex);
    // 画角の外は鏡映しで繰り返し、ミップマップでぼかして読む
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT);
  }
  gl.activeTexture(gl.TEXTURE2);
  gl.bindTexture(gl.TEXTURE_2D, camTex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, camVideo);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.activeTexture(gl.TEXTURE0);
  return true;
}

// ---------- 天球 ----------
let sky: Sky | null = null;
let skyAt = 0;
let skyDirty = true;
/** 日本時間の "YYYY-MM-DDTHH:MM" ⇔ Date */
const jstToDate = (v: string) => new Date(v + ":00+09:00");
function dateToJst(d: Date) {
  const j = new Date(d.getTime() + 9 * 3600 * 1000);
  return j.toISOString().slice(0, 16);
}
function skyDate(): Date {
  if (ST.balls.sky.skyMode === "set" && ST.balls.sky.skyTime) { const d = jstToDate(ST.balls.sky.skyTime); if (!isNaN(d.getTime())) return d; }
  return new Date();
}
function updateSkyInfo(d: Date) {
  if (!sky) return;
  const when = `${dateToJst(d).replace("T", " ")}（日本時間）${ST.balls.sky.skyMode === "now" ? " 現在" : ""}`;
  const bodies = sky.bodies.map(b => `${b.name.padEnd(2, "　")} ${signText(b.lon)}　高度 ${b.alt >= 0 ? " " : ""}${b.alt.toFixed(0)}°`).join("\n");
  const asp = [...sky.aspects].sort((a, b) => a.diff - b.diff)
    .map(a => `${sky!.bodies[a.a].name}–${sky!.bodies[a.b].name} ${a.kind}（ずれ ${a.diff.toFixed(1)}°）`).join("\n");
  $("skyInfo").textContent = `${when}\n\n${bodies}\n\nアスペクト\n${asp || "なし"}`;
}
$("bSkyNow").onclick = () => { ST.balls.sky.skyMode = "now"; skyDirty = true; sync(); saveAll(); };

// ---------- 日時計 ----------
// 東京の太陽の位置。描くたびに計算すると重いので、1 秒ごとに計算し直す
let sunAt = -1, sunNow: SunState | null = null;
function sunFor(ms: number): SunState {
  const sec = Math.floor(ms / 1000);
  if (!sunNow || sec !== sunAt) {
    sunNow = sunState(new Date(sec * 1000)); sunAt = sec;
    if (A.ball === "sundial") $("dialInfo").textContent = sunText(new Date(sec * 1000), sunNow);
  }
  return sunNow;
}

// ---------- 多面体 ----------
// 面の平面をテクスチャで渡す（1 行目 (法線, 距離)、2 行目 (辺の数, 内側に必要な辺の数, 色番号, 0)、
// 3 行目から凸でない多面体の多角形の辺 (内向きの法線, 距離)）
const POLYS = polyhedra();
$<HTMLSelectElement>("polyKind").innerHTML = POLYS.map((p, i) =>
  (i === 0 || POLYS[i - 1].group !== p.group ? `${i ? "</optgroup>" : ""}<optgroup label="${p.group}">` : "") +
  `<option value="${i}">${p.name}</option>`).join("") + "</optgroup>";
let polyTex: WebGLTexture | null = null;
let starTex: WebGLTexture | null = null;
let polyTexKind = -1;
const POLY_ROWS = 2 + MAX_EDGES + MAX_OUTLINE;   // 行：0 面の平面、1 辺の数など、2〜 辺、その後に輪郭の頂点
function updatePolyTexture(gl: WebGL2RenderingContext): number {
  const k = Math.max(0, Math.min(POLYS.length - 1, ST.balls.poly.polyKind));
  const faces = POLYS[k].faces;
  if (!polyTex) {
    polyTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, polyTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  }
  gl.activeTexture(gl.TEXTURE3);
  gl.bindTexture(gl.TEXTURE_2D, polyTex);
  if (polyTexKind !== k) {
    const a = new Float32Array(MAX_FACES * POLY_ROWS * 4);
    const at = (row: number, i: number) => (row * MAX_FACES + i) * 4;
    faces.forEach((f, i) => {
      a.set([f.n[0], f.n[1], f.n[2], f.d], at(0, i));
      a.set([f.sides, f.need ?? f.sides, f.color ?? 0, f.outline?.length ?? 0], at(1, i));
      (f.edges ?? []).forEach((e, k) => a.set([e.e[0], e.e[1], e.e[2], e.c], at(2 + k, i)));
      (f.outline ?? []).forEach((v, k) => a.set([v[0], v[1], v[2], 0], at(2 + MAX_EDGES + k, i)));
    });
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, MAX_FACES, POLY_ROWS, 0, gl.RGBA, gl.FLOAT, a);
    polyTexKind = k;
  }
  gl.activeTexture(gl.TEXTURE0);
  return faces.length;
}

// ---------- スノードーム ----------
let compTex: ReturnType<typeof makeCompassTextures> | null = null;
let teaTex: { node: WebGLTexture; tri: WebGLTexture; nNode: number } | null = null;
// ティーポットの色：白、赤、青、黄、緑、金、銀、銅
const TEA_COLORS: [number, number, number][] = [
  [0.92, 0.90, 0.86], [0.78, 0.13, 0.10], [0.16, 0.34, 0.72], [0.92, 0.74, 0.16],
  [0.22, 0.56, 0.32], [1.0, 0.78, 0.36], [0.95, 0.95, 0.97], [0.96, 0.62, 0.46],
  [0.55, 0.95, 0.85],   // 青緑（ワイヤーフレームの線に映える色）
];
/** 浮動小数のデータテクスチャを作って中身を入れる（最近傍で読む） */
function dataTexInit(gl: WebGL2RenderingContext, unit: number, w: number, h: number, data: Float32Array): WebGLTexture {
  const t = gl.createTexture()!;
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, w, h, 0, gl.RGBA, gl.FLOAT, data);
  gl.activeTexture(gl.TEXTURE0);
  return t;
}
let snow: SnowGlobe | null = null;
let snowUp: V3 = [0, 0, 1];               // 小球の座標での本当の上
let snowPosTex: WebGLTexture | null = null, snowCellTex: WebGLTexture | null = null;
let snowSTex: WebGLTexture | null = null, snowSCellTex: WebGLTexture | null = null;
function snowStir(s: number) { snow?.stir(s, snowUp); }
$("bSnowStir").onclick = () => snowStir(1);
/** RGBA32F のデータテクスチャを作る（texelFetch で読むので補間なし） */
function dataTex(gl: WebGL2RenderingContext, unit: number, w: number, h: number): WebGLTexture {
  const t = gl.createTexture()!;
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, w, h, 0, gl.RGBA, gl.FLOAT, null);
  return t;
}
/** 雪のテクスチャを送る：舞っている粒（5 番）とその升目（7 番）、積もった粒（6 番）とその升目（8 番） */
function updateSnowTextures(gl: WebGL2RenderingContext, sg: SnowGlobe) {
  if (!snowPosTex) {
    snowPosTex = dataTex(gl, 5, SNOW_LIST_W, SNOW_LIST_H);
    snowCellTex = dataTex(gl, 7, SNOW_FBINS, SNOW_FBINS);
    snowSTex = dataTex(gl, 6, SNOW_LIST_W, SNOW_LIST_H);
    snowSCellTex = dataTex(gl, 8, SNOW_BINS, SNOW_BINS);
    sg.sDirty = true;
  }
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  const send = (unit: number, tex: WebGLTexture | null, data: Float32Array, len: number) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    const rows = Math.ceil(len / SNOW_LIST_W);
    if (rows > 0) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, SNOW_LIST_W, rows, gl.RGBA, gl.FLOAT, data, 0);
  };
  const cells = (unit: number, tex: WebGLTexture | null, data: Float32Array, n: number) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, n, n, gl.RGBA, gl.FLOAT, data, 0);
  };
  send(5, snowPosTex, sg.packed, sg.listLen);
  cells(7, snowCellTex, sg.cells, SNOW_FBINS);
  if (sg.sDirty) {
    sg.binSettled();
    send(6, snowSTex, sg.sPacked, sg.sLen);
    cells(8, snowSCellTex, sg.sCells, SNOW_BINS);
  } else {
    // 積もった粒が変わらなければ送り直さない（テクスチャの束縛だけ）
    gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, snowSTex);
    gl.activeTexture(gl.TEXTURE8); gl.bindTexture(gl.TEXTURE_2D, snowSCellTex);
  }
  gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, snowPosTex);
  gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, snowCellTex);
  gl.activeTexture(gl.TEXTURE0);
}

// ---------- 立方体（看板）の面の画像 ----------
const cubeFaces = new CubeFaces();
let cubeFaceAt = 0;   // 画像を選んでいる面
const cubeFile = $<HTMLInputElement>("cubeFile");
function drawFaceBtns() {
  const box = $("cubeFaceBtns");
  box.innerHTML = "";
  CUBE_FACES.forEach((name, i) => {
    const w = document.createElement("div"); w.className = "face";
    const b = document.createElement("button");
    b.textContent = name; b.classList.toggle("set", cubeFaces.custom[i]);
    b.onclick = () => { cubeFaceAt = i; cubeFile.value = ""; cubeFile.click(); };
    const x = document.createElement("button");
    x.textContent = "×"; x.disabled = !cubeFaces.custom[i];
    x.onclick = () => {
      cubeFaces.set(i, null); drawFaceBtns();
      saveFace(i, null).catch(e => { hint.textContent = "画像を消せませんでした：" + String(e); });
    };
    w.append(b, x); box.appendChild(w);
  });
}
cubeFile.addEventListener("change", async () => {
  const f = cubeFile.files?.[0]; if (!f) return;
  const i = cubeFaceAt;
  try {
    const img = await squareImage(f);
    cubeFaces.set(i, img); drawFaceBtns();
    await saveFace(i, img);
  } catch (e) { hint.textContent = "画像を読み込めませんでした：" + (e instanceof Error ? e.message : String(e)); }
});
drawFaceBtns();
loadFaces().then(imgs => { imgs.forEach((im, i) => { if (im) cubeFaces.set(i, im); }); drawFaceBtns(); })
  .catch(() => { /* 保存領域が使えない環境では仮の絵のまま */ });

// ---------- チューリングパターン ----------
let rd: ReactionDiffusion | null = null;
function ensureRD(): ReactionDiffusion | null {
  if (rd) return rd;
  try { rd = new ReactionDiffusion(renderer.context, ST.balls.rd.rdRes); }
  catch (e) { hint.textContent = "チューリングパターンを計算できません：" + (e instanceof Error ? e.message : String(e)); }
  return rd;
}
for (const id of ["rdPresetA", "rdPresetB"]) {
  const sel = $<HTMLSelectElement>(id);
  sel.innerHTML = `<option value="-1">カスタム</option>` + RD_PRESETS.map((p, i) => `<option value="${i}">${p.name}</option>`).join("");
  sel.addEventListener("change", () => {
    const i = parseInt(sel.value, 10); if (i < 0) return;
    const pr = RD_PRESETS[i];
    if (id === "rdPresetA") { ST.balls.rd.rdFA = pr.f; ST.balls.rd.rdKA = pr.k; } else { ST.balls.rd.rdFB = pr.f; ST.balls.rd.rdKB = pr.k; }
    sync(); saveAll();
  });
}
/** 今の供給率・除去率に一致するプリセットの番号（なければ -1 ＝カスタム） */
function presetIndex(f: number, k: number) {
  return RD_PRESETS.findIndex(p => Math.abs(p.f - f) < 1e-6 && Math.abs(p.k - k) < 1e-6);
}
// 模様が消えていたら種を足して立て直す（パラメータによっては模様が全滅するため）
let probeAt = 0;
function toggle(id: string, on: boolean, onText: string, offText: string) {
  const b = $(id); b.classList.toggle("on", on); b.textContent = on ? onText : offText;
}
const show = (el: HTMLElement, on: boolean) => { el.style.display = on ? "" : "none"; };
function sync() {
  // ドームの一覧と名前
  const ds = $<HTMLSelectElement>("domeSel");
  ds.innerHTML = ST.domes.map(d => `<option value="${d.id}"></option>`).join("");
  ST.domes.forEach((d, i) => { ds.options[i].textContent = d.name; });
  ds.value = dome.id;
  const dn = $<HTMLInputElement>("domeName");
  if (document.activeElement !== dn) dn.value = dome.name;
  // 小球の種類と、触れたときの動きの選択肢
  $<HTMLSelectElement>("ballType").value = A.ball;
  $<HTMLSelectElement>("touch").innerHTML = TOUCH_OPTS[A.ball].map(([v, t]) => `<option value="${v}">${t}</option>`).join("");
  for (const [id, sc, digits, unit] of RANGES) {
    const v = target(sc)[id];
    if (typeof v !== "number") continue;
    const el = $<HTMLInputElement>(id);
    el.value = String(v);
    el.parentElement!.querySelector("output")!.textContent = (digits < 0 ? String(v) : v.toFixed(digits)) + unit;
  }
  for (const [id, sc] of SELECTS) {
    const v = target(sc)[id];
    if (v !== undefined) $<HTMLSelectElement>(id).value = String(v);
  }
  const sk = ST.balls.sky;
  $<HTMLInputElement>("skyTime").value = sk.skyMode === "set" ? sk.skyTime : dateToJst(new Date());
  const r = ST.balls.rd;
  $<HTMLSelectElement>("rdPresetA").value = String(presetIndex(r.rdFA, r.rdKA));
  $<HTMLSelectElement>("rdPresetB").value = String(presetIndex(r.rdFB, r.rdKB));
  toggle("bTilt", tiltOn, "傾きセンサー オン", "傾きセンサー オフ");
  toggle("bTeaCam", ST.balls.teapot.teaCam, "インカメラを映す オン", "インカメラを映す オフ");
  toggle("bFlip", camCfg().flipX, "左右反転 ON", "左右反転 OFF");
  toggle("bTouchDiag", touchDiag, "タッチ確認 ON", "タッチ確認 OFF");
  toggle("bWireReg", wires.registering, "登録を終える", "線を登録");
  toggle("bWireInv", dome.wireInvert, "向きを反転 ON", "向きを反転 OFF");
  toggle("bStarLines", ball().starLines, "星座線 ON", "星座線 OFF");
  show($("starRow"), ball().wallPat === 6);
  show($("starHint"), ball().wallPat === 6);
  toggle("bCal", calMode, "位置合わせ中（押して終える）", "位置合わせ");
  $<HTMLInputElement>("camFov").value = String(ratioToFov(camCfg().fxRatio));
  $("camFov").parentElement!.querySelector("output")!.textContent = ratioToFov(camCfg().fxRatio) + "°";
  // タブ、選んでいる小球の種類に関係のある項目、パネルの位置
  document.querySelectorAll<HTMLElement>(".tabs button").forEach(b => b.classList.toggle("on", b.dataset.tab === A.tab));
  document.querySelectorAll<HTMLElement>("section[data-tab]").forEach(s => show(s, s.dataset.tab === A.tab));
  document.querySelectorAll<HTMLElement>("[data-ball]").forEach(el => show(el, el.dataset.ball!.split(" ").includes(A.ball)));
  show($("teaColor").parentElement!, ST.balls.teapot.teaMat !== 5);   // 法線は面の向きで色が決まるので「色」は使わない
  show($("lightNoSensor"), !tiltOn);
  show($("lightSensor"), tiltOn);
  $("ui").classList.toggle("top", A.panelPos === "top");
  $("calDone").style.display = calMode && $("ui").classList.contains("hidden") ? "block" : "none";
  updateVidInfo();
}
for (const [id, sc] of RANGES) $<HTMLInputElement>(id).addEventListener("input", e => {
  target(sc)[id] = parseFloat((e.target as HTMLInputElement).value);
  if (dome.h > dome.d / 2) dome.h = dome.d / 2;
  if (id === "d") placeRing();
  sync(); saveAll();
});
for (const [id, sc, num] of SELECTS) $<HTMLSelectElement>(id).addEventListener("change", e => {
  const v = (e.target as HTMLSelectElement).value;
  target(sc)[id] = num ? parseFloat(v) : v;
  if (id === "rdRes") rd?.resize(ST.balls.rd.rdRes);
  if (id === "teaMat") updateCamera();
  if (id === "sensorRot") tilt.rotation = A.sensorRot === "auto" ? "auto" : parseFloat(A.sensorRot);
  if (id === "skyMode") {
    if (ST.balls.sky.skyMode === "set" && !ST.balls.sky.skyTime) ST.balls.sky.skyTime = dateToJst(new Date());
    skyDirty = true;
  }
  sync(); saveAll();
});
$<HTMLInputElement>("skyTime").addEventListener("input", e => {
  ST.balls.sky.skyTime = (e.target as HTMLInputElement).value; ST.balls.sky.skyMode = "set"; skyDirty = true; sync(); saveAll();
});
// タブとパネルの位置
document.querySelectorAll<HTMLElement>(".tabs button").forEach(b => b.addEventListener("click", () => {
  A.tab = b.dataset.tab as typeof A.tab; sync(); saveAll();
}));
$("bPanelPos").onclick = () => { A.panelPos = A.panelPos === "top" ? "bottom" : "top"; sync(); saveAll(); };
// 小球の種類
$<HTMLSelectElement>("ballType").addEventListener("change", e => {
  A.ball = (e.target as HTMLSelectElement).value as BallType;
  // 触れて回した向きは種類ごとに持ち越さない
  rollA.x = rollA.y = rollAv.x = rollAv.y = rollBv.x = rollBv.y = 0; skyPsi = skyPsiV = 0; compV = 0;
  rollB = { x: { x: 1, y: 0, z: 0 }, y: { x: 0, y: 1, z: 0 }, z: { x: 0, y: 0, z: 1 } };
  if (A.ball === "sky") skyDirty = true;
  updateCamera(); resize();
  sync(); saveAll();
});
$("bStarLines").onclick = () => { ball().starLines = !ball().starLines; sync(); saveAll(); };
$("bRdReset").onclick = () => { ensureRD()?.seed(); };
// ドームの切り替え・追加・削除・名前
function useDome(id: string) {
  dome = ST.domes.find(d => d.id === id) ?? ST.domes[0];
  A.domeId = dome.id;
  wires.registering = false;
  wires.pads = dome.pads.map(p => ({ ...p }));
  ensureCal(); placeRing(); drawPads(); wireStatus();
  sync(); saveAll();
}
$<HTMLSelectElement>("domeSel").addEventListener("change", e => useDome((e.target as HTMLSelectElement).value));
$("bDomeAdd").onclick = () => {
  const copy: DomeProfile = { ...JSON.parse(JSON.stringify(dome)) as DomeProfile, id: newDomeId(ST), name: dome.name + " のコピー" };
  ST.domes.push(copy);
  useDome(copy.id);
  hint.textContent = `「${copy.name}」を追加しました。名前と寸法を変えてください。`;
};
$("bDomeDel").onclick = () => {
  if (ST.domes.length <= 1) { hint.textContent = "最後のドームは削除できません。"; return; }
  if (!confirm(`「${dome.name}」の設定を削除しますか？`)) return;
  ST.domes = ST.domes.filter(d => d !== dome);
  useDome(ST.domes[0].id);
};
$<HTMLInputElement>("domeName").addEventListener("input", e => {
  dome.name = (e.target as HTMLInputElement).value || "（名前なし）"; sync(); saveAll();
});
$<HTMLInputElement>("camFov").addEventListener("input", e => {
  camCfg().fxRatio = fovToRatio(parseFloat((e.target as HTMLInputElement).value)); sync(); saveAll();
});
$("bTeaCam").onclick = () => { ST.balls.teapot.teaCam = !ST.balls.teapot.teaCam; updateCamera(); sync(); saveAll(); };
$("bFlip").onclick = () => { camCfg().flipX = !camCfg().flipX; sync(); saveAll(); };
// 位置合わせ：パネルを隠しても続ける（隠している間は「位置合わせを終える」を出す）
function setCal(on: boolean) { calMode = on; placeRing(); sync(); if (!on) saveAll(); }
$("bCal").onclick = () => setCal(!calMode);
$("calDone").onclick = () => setCal(false);
async function startTilt() {
  try { await tilt.start(); tiltOn = true; A.tilt = true; }
  catch (e) { tiltOn = false; A.tilt = false; hint.textContent = e instanceof Error ? e.message : String(e); }
  sync(); saveAll();
}
$("bTilt").onclick = async () => {
  if (tiltOn) { tilt.stop(); tiltOn = false; A.tilt = false; sync(); saveAll(); return; }
  await startTilt();
};
// 前回センサーを使っていたら、開いたときに続ける。iOS / iPadOS は許可を求めるのに画面へのタッチが要るので、
// 最初に触れたときに始める
function resumeTilt() {
  if (!A.tilt) return;
  const DOE = DeviceOrientationEvent as unknown as { requestPermission?: unknown };
  if (typeof DOE.requestPermission !== "function") { void startTilt(); return; }
  hint.textContent = "画面のどこかに触れると傾きセンサーが始まります。";
  const go = () => {
    window.removeEventListener("touchend", go, true); window.removeEventListener("click", go, true);
    if (!tiltOn) { hint.textContent = ""; void startTilt(); }
  };
  window.addEventListener("touchend", go, true); window.addEventListener("click", go, true);
}
$("bLightHere").onclick = () => {
  if (!tiltOn || !tilt.active) { hint.textContent = "先に傾きセンサーを有効にしてください。"; return; }
  // スマホの上端が向いている方位を光の方位にする
  A.lightBearing = Math.round(bearingOf({ x: 0, y: 1, z: 0 }));
  sync(); saveAll();
  hint.textContent = `光の方位を ${A.lightBearing}° にしました。`;
};
$("bHide").onclick = () => {
  $("ui").classList.add("hidden"); $("show").style.display = "block"; sync();
};
$("show").onclick = () => { $("ui").classList.remove("hidden"); $("show").style.display = "none"; sync(); };
$("bFull").onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen({ navigationUI: "hide" });
  } catch { hint.textContent = "全画面にできませんでした。"; }
};
async function keepAwake() {
  try { if ("wakeLock" in navigator) await navigator.wakeLock.request("screen"); } catch { /* 無視 */ }
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void keepAwake(); });
void keepAwake();

// ---------- 描画ループ ----------
const norm = (v: Vec3): Vec3 => { const l = Math.hypot(v.x, v.y, v.z) || 1; return { x: v.x / l, y: v.y / l, z: v.z / l }; };
const cross = (a: Vec3, b: Vec3): Vec3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;

/** 端末座標のベクトルが地球上でどの方位を向いているか（北から時計回り、度） */
function bearingOf(v: Vec3): number {
  const e = tilt.toDevice({ x: 1, y: 0, z: 0 }), n = tilt.toDevice({ x: 0, y: 1, z: 0 });
  return (Math.atan2(dot(v, e), dot(v, n)) * 180 / Math.PI + 360) % 360;
}
/** v から axis 方向の成分を除いて正規化（直交化） */
function orthoTo(v: Vec3, axis: Vec3): Vec3 {
  const k = dot(v, axis);
  return norm({ x: v.x - axis.x * k, y: v.y - axis.y * k, z: v.z - axis.z * k });
}

const wrap180 = (d: number) => ((d % 360) + 540) % 360 - 180;
/**
 * 球形コンパスを dt 秒進める。磁石が球を北へ戻す力（ばね）と、液体の抵抗（端末と一緒に回る液体との速さの差に比例）。
 * housingRate は端末（液体の入れ物）の方位の変わる速さ（度/秒）
 */
function stepCompass(dt: number, housingRate: number) {
  const w0 = 2 * Math.PI * 0.35, zeta = Math.max(0.02, ST.balls.compass.compDamp);
  const n = Math.max(1, Math.ceil(dt / (1 / 240))), h = dt / n;
  for (let i = 0; i < n; i++) {
    compV += (-w0 * w0 * wrap180(compH - 90) - 2 * zeta * w0 * (compV - housingRate)) * h;
    compH = (compH + compV * h + 360) % 360;
  }
}

// 小球の水平方向の向き（x 軸の方位、度）。端末を回すと、その場に留まってからゆっくり追いつく
let ballHeading: number | null = null;
// 光の向き（端末座標）。方位センサーの細かい揺れを抑えるために平滑化する
let lightSm: Vec3 | null = null;
const hud = $("hud");
// ---------- 動画の書き出し ----------
// 録画を始めたときの物体の向きと光を固定し、1 コマずつ時間を進めて描いて MP4 にする。
// 自転する物体（模様の球・多面体・ティーポット）は 1 周をちょうど整数コマにして、ループしても継ぎ目が出ないようにする
const VID_FPS = 30;
let exporting = false, exportCancel = false;
let vidUrl: string | null = null;
const vidStatus = $("vidStatus"), vidInfo = $("vidInfo");
const bVid = $<HTMLButtonElement>("bVid"), bVidCancel = $<HTMLButtonElement>("bVidCancel");
const vidLink = $<HTMLAnchorElement>("vidLink");
/** 書き出す動画の一辺（画素、偶数） */
function vidSide(): number {
  if (A.vidSize === "480") return 480;
  const n = Math.round(dome.cal!.diam * (window.devicePixelRatio || 1));
  return Math.max(16, n - (n % 2));
}
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
/**
 * ループにできるなら、そのコマ数と、その間に物体が回る回数・光が回る回数（向きつき）。できなければ null。
 * 自転する物体は速さが 0 でなければ 1 周。立方体は自転と光の公転の周期の最小公倍数（60 秒以内のとき。速さは整数 度/秒）
 */
function vidLoop(): { frames: number; turns: number; plTurns: number } | null {
  if (A.ball === "cube") {
    const a = Math.round(ST.balls.cube.spd), b = Math.round(ST.balls.cube.plSpd);
    if (a === 0 && b === 0) return null;
    const g = gcd(Math.abs(a), Math.abs(b)), T = 360 / g;
    if (T > 60) return null;
    return { frames: Math.max(1, Math.round(T * VID_FPS)), turns: a / g, plTurns: b / g };
  }
  if ((A.ball === "pattern" || A.ball === "poly" || A.ball === "teapot") && ball().spd !== 0)
    return { frames: Math.max(1, Math.round(360 / Math.abs(ball().spd) * VID_FPS)), turns: Math.sign(ball().spd), plTurns: 0 };
  return null;
}
/** コマ数 */
const vidFrames = () => vidLoop()?.frames ?? Math.max(1, Math.round(A.vidSec * VID_FPS));
function updateVidInfo() {
  const n = vidSide(), lp = vidLoop(), f = vidFrames(), sec = (f / VID_FPS).toFixed(1);
  const what = A.ball === "cube" && lp ? `立方体 ${Math.abs(lp.turns)} 回転・光 ${Math.abs(lp.plTurns)} 周の` : "1 周";
  vidInfo.textContent = lp
    ? `${n}×${n}・${VID_FPS}fps・${what} ${sec} 秒（${f} コマ）。最後のコマの次が最初のコマにつながるので、ループ再生しても継ぎ目は出ません。`
    : A.ball === "cube"
      ? `${n}×${n}・${VID_FPS}fps・${sec} 秒（${f} コマ）。自転と光の公転の周期がそろうまで 60 秒を超えるので、長さを指定して書き出します（速さを 6 や 12 の倍数などにするとループになります）。`
      : `${n}×${n}・${VID_FPS}fps・${sec} 秒（${f} コマ）。この物体はループにならないので、長さを指定して書き出します。`;
  show($("vidSecRow"), !lp);
}
async function exportVideo() {
  if (exporting || !lastPose) return;
  const n = vidSide(), frames = vidFrames(), lp = vidLoop();
  bVid.disabled = true;
  // 書き出しの部品（MP4 にまとめるライブラリを含む）は、使うときに読み込む
  let mod: typeof import("./videoExport");
  try { mod = await import("./videoExport"); }
  catch (e) { vidStatus.textContent = "書き出しの部品を読み込めませんでした：" + String(e); bVid.disabled = false; return; }
  const { FrameTarget, Mp4Writer, mp4Unsupported } = mod;
  const why = await mp4Unsupported(n);
  if (why) { vidStatus.textContent = why; bVid.disabled = false; return; }
  // 録画を始めたときの向き・光・星空の向きを固定（部屋 → 端末の変換も、そのときの値で固定する）
  const p0 = lastPose;
  const X = p0.toDev({ x: 1, y: 0, z: 0 }), Y = p0.toDev({ x: 0, y: 1, z: 0 }), Z = p0.toDev({ x: 0, y: 0, z: 1 });
  const pose: ScenePose = { ...p0, toDev: v => ({ x: v.x * X.x + v.y * Y.x + v.z * Z.x, y: v.x * X.y + v.y * Y.y + v.z * Z.y, z: v.x * X.z + v.y * Y.z + v.z * Z.z }), clock: Date.now() };
  const lon0 = lon, pl0 = plLon;
  const dLon = lp ? lp.turns * 2 * Math.PI / frames : ball().spd * Math.PI / 180 / VID_FPS;
  const dPl = lp ? lp.plTurns * 2 * Math.PI / frames : ST.balls.cube.plSpd * Math.PI / 180 / VID_FPS;
  // チューリングパターンは画面で見ている速さに近づける（画面は 1 描画ごとに rdSteps 回計算している）
  const rdMul = Math.max(1, (fps || 60) / VID_FPS);
  exporting = true; exportCancel = false;
  bVidCancel.hidden = false; vidLink.hidden = true;
  if (vidUrl) { URL.revokeObjectURL(vidUrl); vidUrl = null; }
  const gl = renderer.context;
  const ft = new FrameTarget(gl, n, n);
  const D = dome.cal!.diam;
  const view = { target: ft, centerPx: [D / 2, D / 2] as [number, number], sizePx: [D, D] as [number, number] };
  let writer: Mp4Writer | null = null;
  const t0 = performance.now();
  try {
    writer = await Mp4Writer.create(n, VID_FPS);
    let clock = t0;
    for (let i = 0; i < frames; i++) {
      if (exportCancel) break;
      lon = lon0 + dLon * i;
      plLon = pl0 + dPl * i;
      drawScene(pose, clock, view);
      await writer.add(ft.read(), i);
      advanceScene(pose, 1 / VID_FPS, clock, rdMul, false);
      clock += 1000 / VID_FPS;
      if (i % 5 === 0 || i === frames - 1) {
        vidStatus.textContent = `書き出し中… ${i + 1} / ${frames} コマ（${Math.round((i + 1) / frames * 100)}%）`;
        await new Promise(r => setTimeout(r, 0));   // 画面の表示を更新させる
      }
    }
    if (exportCancel) {
      await writer.cancel();
      vidStatus.textContent = "書き出しを中止しました。";
    } else {
      const blob = await writer.finish();
      vidUrl = URL.createObjectURL(blob);
      const d = new Date(), z = (x: number) => String(x).padStart(2, "0");
      vidLink.href = vidUrl;
      vidLink.download = `dome-lens-${A.ball}-${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}.mp4`;
      vidLink.hidden = false;
      vidStatus.textContent = `書き出しました（${(blob.size / 1048576).toFixed(1)} MB、${((performance.now() - t0) / 1000).toFixed(0)} 秒かかりました）。`;
    }
  } catch (e) {
    try { await writer?.cancel(); } catch { /* なし */ }
    vidStatus.textContent = "書き出しに失敗しました：" + (e instanceof Error ? e.message : String(e));
  } finally {
    ft.dispose();
    lon = lon0; plLon = pl0;
    exporting = false;
    bVid.disabled = false; bVidCancel.hidden = true;
  }
}
bVid.onclick = () => { void exportVideo(); };
bVidCancel.onclick = () => { exportCancel = true; };

const LON0 = 139.7 * Math.PI / 180;
let lon = LON0, prev = performance.now(), hudAt = 0;
let plLon = 0;   // 立方体（看板）の点光源の公転の角度

// ---------- 場面を進めて描く（画面の表示と動画の書き出しで共用） ----------
/** 1 コマの物体の向きと光。書き出しでは録画を始めたときの値に固定する */
interface ScenePose {
  bx: Vec3; by: Vec3; bz: Vec3;        // 物体の座標軸（端末座標）
  zb: Vec3;                             // 重力の上
  light: Vec3;                          // 光の向き
  toDev: (v: Vec3) => Vec3;             // 部屋の座標 → 端末座標（星空の内壁の向き）
  clock?: number;                       // 星空の内壁に使う時刻（書き出しでは固定）
  /** 立方体（看板）：端末に固定した右・上（回転軸）・正面。cube は触れた動きを含み、light は含まない（光の軌道は動かさない） */
  cube?: { cube: [Vec3, Vec3, Vec3]; light: [Vec3, Vec3, Vec3] };
}
let lastPose: ScenePose | null = null;
/** 物体の座標軸（スノードームは家ごと自転の角度 lon だけ回す） */
function sceneAxes(p: ScenePose) {
  if (A.ball !== "snow") return { xb: p.bx, yb: p.by, zb: p.bz };
  return { xb: rotateAbout(p.bx, p.bz, lon), yb: rotateAbout(p.by, p.bz, lon), zb: p.bz };
}
/** 時間で動くもの（雪、チューリングパターン、天球）を dt 秒進める。rdMul はチューリングパターンの 1 コマの計算回数の倍率 */
function advanceScene(p: ScenePose, dt: number, now: number, rdMul: number, liveSky: boolean) {
  if (A.ball === "snow") {
    // スノードーム：家ごとゆっくり回す（自転の速さ）。雪は小球の座標で動かす
    const { xb: bx, yb: by, zb: bz } = sceneAxes(p), zb = p.zb;
    snowUp = [dot(zb, bx), dot(zb, by), dot(zb, bz)];
    const sb = ST.balls.snow;
    if (!snow) snow = new SnowGlobe(sb.snowN);
    if (snow.n !== sb.snowN) snow.setCount(sb.snowN);
    if (sb.snowEvery > 0 && snow.sinceStir > sb.snowEvery) snow.stir(1, snowUp);
    // 目の位置を小球の座標で（中心を原点、小球の半径を 1）
    const eye = eyeFromAngles(dome, A.D, 0, 0), g = geometry(dome), rIn = g.R * ball().ratio;
    const ex = eye.x, ey = eye.y, ez = eye.z - g.cz;
    snow.step(dt, snowUp, sb.snowFall, [(ex * bx.x + ey * bx.y + ez * bx.z) / rIn, (ex * by.x + ey * by.y + ez * by.z) / rIn, (ex * bz.x + ey * bz.y + ez * bz.z) / rIn]);
  }
  // チューリングパターンを進める（小球に固定した座標で計算）
  if (ballPat() === 3) {
    const field = ensureRD();
    if (field && ST.balls.rd.rdSteps > 0) {
      const t = ST.balls.rd.rdAxisTilt * Math.PI / 180;
      field.step(Math.max(1, Math.round(ST.balls.rd.rdSteps * rdMul)), {
        a: [ST.balls.rd.rdFA, ST.balls.rd.rdKA], b: [ST.balls.rd.rdFB, ST.balls.rd.rdKB],
        axis: [Math.sin(t), 0, Math.cos(t)],
        blend: ST.balls.rd.rdVary ? ST.balls.rd.rdBlend : 0,
      });
      if (now - probeAt > 1500) {
        probeAt = now;
        if (field.maxV() < 0.04) field.sprinkle();
      }
    }
  }
  // 天球：現在時刻なら1秒ごと、指定日時なら変更時に計算し直す（書き出し中は止める）
  if (liveSky && ballPat() === 5 && (skyDirty || (ST.balls.sky.skyMode === "now" && now - skyAt > 1000))) {
    const d = skyDate();
    try { sky = computeSky(d); updateSkyInfo(d); } catch (e) { hint.textContent = "天体の計算に失敗しました：" + String(e); }
    skyAt = now; skyDirty = false;
  }
}
/** 1 コマ描く。view を渡すとその描画先へ（動画の書き出し）、なければ画面へ */
function drawScene(p: ScenePose, now: number, view?: { target: { fbo: WebGLFramebuffer; w: number; h: number }; centerPx: [number, number]; sizePx: [number, number] }) {
  const { xb, yb, zb: zbR } = sceneAxes(p);
  const field = ballPat() === 3 ? ensureRD() : null;
  const E = eyeFromAngles(dome, A.D, 0, 0);   // 画面に正対した固定の視点
  const R = (dome.d * dome.d / 4 + Math.min(dome.h, dome.d / 2) ** 2) / (2 * Math.min(dome.h, dome.d / 2));
  renderer.draw({
    optics: dome, eye: E, corrected: true,
    centerPx: view?.centerPx ?? [dome.cal!.cx, dome.cal!.cy], pxPerMm: pxPerMm(), sizePx: view?.sizePx ?? [W, H],
    lat: ball().lat * Math.PI / 180, lon,
    light: p.light,
  }, (gl, u) => {
    gl.uniform1f(u.uInnerR, R * ball().ratio);
    gl.uniform3f(u.uBx, xb.x, xb.y, xb.z);
    gl.uniform3f(u.uBy, yb.x, yb.y, yb.z);
    gl.uniform3f(u.uBz, zbR.x, zbR.y, zbR.z);
    gl.uniform1i(u.uBallPat, ballPat());
    gl.uniform1i(u.uWallPat, ball().wallPat);
    gl.uniform1i(u.uWireN, wires.pads.length || 5);   // 登録した線の本数（未登録なら 5 本）
    gl.uniform1f(u.uShadowK, ballPat() === 5 ? 0.3 : ballPat() === 7 ? 0.45 : ballPat() === 9 ? (ST.balls.teapot.teaMat === 2 ? 0.25 : 0.5) : 1.0);   // 天球とスノードームは透けるので影は薄く
    if (ballPat() === 5 && sky) {
      const flat = (vs: number[][]) => new Float32Array(vs.flat());
      gl.uniform3fv(u.uBodyDir, flat(sky.bodies.map(b => b.dir)));
      gl.uniform3fv(u.uBodyCol, flat(sky.bodies.map(b => b.color)));
      gl.uniform1fv(u.uBodySize, new Float32Array(sky.bodies.map(b => b.size)));
      const asp = sky.aspects.slice(0, 21);
      const pad = (a: number[][], n: number) => { while (a.length < n) a.push([0, 0, 0]); return a; };
      gl.uniform3fv(u.uAspA, flat(pad(asp.map(a => sky!.bodies[a.a].dir), 21)));
      gl.uniform3fv(u.uAspB, flat(pad(asp.map(a => sky!.bodies[a.b].dir), 21)));
      const cols = asp.map(a => { const c = ASPECTS.find(x => x.kind === a.kind)!.color; return [c[0], c[1], c[2], a.exactness]; });
      while (cols.length < 21) cols.push([0, 0, 0, 0]);
      gl.uniform4fv(u.uAspC, new Float32Array(cols.flat()));
      gl.uniform1i(u.uAspN, asp.length);
      gl.uniform1f(u.uBelowDark, ST.balls.sky.belowDark);
      gl.uniform3fv(u.uEc0, sky.ec0); gl.uniform3fv(u.uEc90, sky.ec90);
      gl.uniform3fv(u.uEcN, sky.ecN); gl.uniform3fv(u.uNcp, sky.ncp);
    }
    // 鏡面球：カメラ位置・画角・左右の向きは表面モードの設定を使う
    const camOn = (ballPat() === 4 || ballPat() === 9) && updateCamTexture(gl);
    gl.uniform1i(u.uCamOn, camOn ? 1 : 0);
    gl.uniform1i(u.uCam, 2);
    if (camOn) {
      const w = camVideo.videoWidth, h = camVideo.videoHeight;
      const cc = camCfg();
      gl.uniform3f(u.uCamPos, cc.camX, cc.camY, dome.glass);
      gl.uniform1f(u.uCamF, cc.fxRatio * Math.max(w, h));
      gl.uniform2f(u.uCamSize, w, h);
      gl.uniform1f(u.uCamFlip, cc.flipX ? 1 : -1);
      gl.uniform1f(u.uFaceZ, E.z);
      gl.uniform1f(u.uSpread, ST.balls.mirror.spread);
      gl.uniform1f(u.uCamSat, ballPat() === 4 ? ST.balls.mirror.camSat : 1);
    }
    // 星空の内壁：初めて使うときに星のキューブマップを作る
    gl.uniform1i(u.uStars, 4);
    if (ball().wallPat === 6) {
      if (!starTex) {
        try { starTex = makeStarCube(gl); } catch (e) { hint.textContent = "星空を作れませんでした：" + String(e); }
      }
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_CUBE_MAP, starTex);
      gl.activeTexture(gl.TEXTURE0);
      const [ex, ey, ez] = eqAxesInDevice(A.ball === "sky" ? skyDate() : new Date(p.clock ?? Date.now()), p.toDev);
      gl.uniform3f(u.uEqX, ex.x, ex.y, ex.z); gl.uniform3f(u.uEqY, ey.x, ey.y, ey.z); gl.uniform3f(u.uEqZ, ez.x, ez.y, ez.z);
      gl.uniform1i(u.uStarLines, ball().starLines ? 1 : 0);
    }
    if (ballPat() === 6) {
      gl.uniform1i(u.uPolyN, updatePolyTexture(gl));
      gl.uniform1i(u.uPoly, 3);
      gl.uniform1f(u.uPolyAlpha, ST.balls.poly.polyAlpha);
      gl.uniform1i(u.uPolyColor, ST.balls.poly.polyColor);
      gl.uniform1i(u.uPolyGen, POLYS[Math.max(0, Math.min(POLYS.length - 1, ST.balls.poly.polyKind))].general ? 1 : 0);
    }
    if (ballPat() === 7 && snow) {
      updateSnowTextures(gl, snow);
      gl.uniform1i(u.uSnowP, 5); gl.uniform1i(u.uSnowS, 6); gl.uniform1i(u.uSnowCell, 7); gl.uniform1i(u.uSnowSCell, 8);
      gl.uniform3f(u.uSnowE1, ...snow.e1); gl.uniform3f(u.uSnowE2, ...snow.e2); gl.uniform3f(u.uSnowEV, ...snow.ev);
      gl.uniform1f(u.uTime, (now / 1000) % 1000);
    }
    if (ballPat() === 9) {
      if (!teaTex) {
        const t = buildTeapot();
        teaTex = { node: dataTexInit(gl, 11, TEA_TEX_W, t.nodeRows, t.nodes), tri: dataTexInit(gl, 12, TEA_TEX_W, t.triRows, t.tris), nNode: t.nNode };
      }
      gl.activeTexture(gl.TEXTURE11); gl.bindTexture(gl.TEXTURE_2D, teaTex.node);
      gl.activeTexture(gl.TEXTURE12); gl.bindTexture(gl.TEXTURE_2D, teaTex.tri);
      gl.activeTexture(gl.TEXTURE0);
      const tp = ST.balls.teapot;
      gl.uniform1i(u.uTeaNode, 11); gl.uniform1i(u.uTeaTri, 12); gl.uniform1i(u.uTeaNodeN, teaTex.nNode);
      gl.uniform1i(u.uTeaMat, tp.teaMat); gl.uniform1i(u.uTeaLights, tp.teaLights);
      gl.uniform3f(u.uTeaCol, ...TEA_COLORS[tp.teaColor] ?? TEA_COLORS[0]);
    }
    gl.uniform1i(u.uCubeTex, 13);   // 型の違う sampler が同じユニットを指さないように、常に専用のユニットを指す
    if (ballPat() === 10 && p.cube) {
      cubeFaces.bind(gl, 13);
      const cb = ST.balls.cube;
      // 自転の角度は、始めたとき（lon の初期値）に正面の面が手前を向くように数える（自転の速さ 0 でも正面が見える）
      const [r, a, f] = p.cube.cube, c = Math.cos(lon - LON0), s = Math.sin(lon - LON0);
      // 自転：正の速さで正面の面が左へ動き、右の面が正面に来る
      const X = { x: r.x * c + f.x * s, y: r.y * c + f.y * s, z: r.z * c + f.z * s };
      const Z = { x: f.x * c - r.x * s, y: f.y * c - r.y * s, z: f.z * c - r.z * s };
      gl.uniform3f(u.uCubeX, X.x, X.y, X.z); gl.uniform3f(u.uCubeY, a.x, a.y, a.z); gl.uniform3f(u.uCubeZ, Z.x, Z.y, Z.z);
      const h = R * ball().ratio / Math.sqrt(3);
      gl.uniform1f(u.uCubeH, h);
      // 光の軌道：正面と真後ろを通る 2 本の大円（正面から見て「/」と「\」）。立方体の角に当たらないよう、辺の半分の 2 倍より外に置く
      const rho = Math.min(0.97 * R, Math.max(cb.plRad * R, 2.05 * h));
      const [r0, a0, f0] = p.cube.light, k = Math.SQRT1_2;
      const cz = geometry(dome).cz, cp = Math.cos(plLon), sp = Math.sin(plLon);
      const s1 = { x: (r0.x + a0.x) * k, y: (r0.y + a0.y) * k, z: (r0.z + a0.z) * k };
      const s2 = { x: (a0.x - r0.x) * k, y: (a0.y - r0.y) * k, z: (a0.z - r0.z) * k };
      // 2 つ目の光は 180° ずらす（片方が手前の半分にいるとき、もう片方は奥の半分）
      const P1 = [rho * (f0.x * cp + s1.x * sp), rho * (f0.y * cp + s1.y * sp), cz + rho * (f0.z * cp + s1.z * sp)];
      const P2 = [-rho * (f0.x * cp + s2.x * sp), -rho * (f0.y * cp + s2.y * sp), cz - rho * (f0.z * cp + s2.z * sp)];
      gl.uniform3fv(u.uPL, new Float32Array([...P1, ...P2]));
      gl.uniform1f(u.uPLPow, cb.plPow);
      gl.uniform1f(u.uPLAmb, cb.plAmb);
      gl.uniform1f(u.uPLRef, rho - h);
      // 光の尾：今の角度から、進む向きと逆へ「公転の速さ × 尾の長さ（秒）」だけ（半周まで）の弧を TRAIL_N 本の線分に分ける
      const tr0 = cb.plSpd * Math.PI / 180 * cb.trailSec, tr = Math.sign(tr0) * Math.min(Math.abs(tr0), Math.PI);
      gl.uniform1i(u.uTrailOn, Math.abs(tr) > 1e-4 ? 1 : 0);
      if (Math.abs(tr) > 1e-4) {
        const pts = new Float32Array(2 * (TRAIL_N + 1) * 3), bs = new Float32Array(8);
        [s1, s2].forEach((sv, i) => {
          const at = (a: number) => [rho * (f0.x * Math.cos(a) + sv.x * Math.sin(a)), rho * (f0.y * Math.cos(a) + sv.y * Math.sin(a)), cz + rho * (f0.z * Math.cos(a) + sv.z * Math.sin(a))];
          const a0 = plLon + i * Math.PI;   // 2 つ目の光は 180° ずらした角度（上の P2 と同じ）
          for (let k = 0; k <= TRAIL_N; k++) pts.set(at(a0 - tr * k / TRAIL_N), (i * (TRAIL_N + 1) + k) * 3);
          bs.set([...at(a0 - tr / 2), rho * Math.abs(tr) / 2], i * 4);   // 囲む球：弧の中ほどを中心に、弧の長さの半分
        });
        gl.uniform3fv(u.uTrailP, pts);
        gl.uniform4fv(u.uTrailB, bs);
      }
    }
    if (ballPat() === 11) {
      // 日時計：太陽は地平座標のまま渡す（物体の座標軸 uBx/uBy/uBz が東・北・天頂。触れて回すと太陽も一緒に回り、影は正しいまま）
      const s = sunFor(p.clock ?? Date.now()), z = s.enu[2];
      gl.uniform3f(u.uSun, s.enu[0], s.enu[1], s.enu[2]);
      const sm = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
      gl.uniform1f(u.uSunK, sm(-0.005, 0.03, z));
      gl.uniform1f(u.uDialAmb, 0.12 + 0.18 * sm(-0.1, 0.1, z));   // 薄明から昼にかけて空が明るくなる
    }
    if (ballPat() === 8) {
      if (!compTex) compTex = makeCompassTextures(gl, 9, 10);
      gl.activeTexture(gl.TEXTURE9); gl.bindTexture(gl.TEXTURE_2D, compTex.band);
      gl.activeTexture(gl.TEXTURE10); gl.bindTexture(gl.TEXTURE_2D, compTex.cap);
      gl.activeTexture(gl.TEXTURE0);
      gl.uniform1i(u.uCompBand, 9); gl.uniform1i(u.uCompCap, 10);
    }
    if (field) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, field.texture);
      gl.uniform1i(u.uField, 1);
      gl.uniform1f(u.uFieldN, field.n);
      gl.activeTexture(gl.TEXTURE0);
    }
  }, view?.target);
}

let frames = 0, fps = 0, fpsAt = performance.now();

function frame(now: number) {
  // 動画の書き出し中は画面を描かない（GPU を書き出しに回す）
  if (exporting) { prev = now; requestAnimationFrame(frame); return; }
  const dt = Math.min(0.1, (now - prev) / 1000); prev = now;
  lon += ball().spd * Math.PI / 180 * dt;
  if (A.ball === "cube") plLon += ST.balls.cube.plSpd * Math.PI / 180 * dt;
  frames++;
  if (now - fpsAt > 1000) { fps = frames * 1000 / (now - fpsAt); frames = 0; fpsAt = now; }

  // 重力の「上」（センサーがなければ画面に垂直）。小球は約 0.3 秒の遅れで追従
  const target = tiltOn && tilt.active ? norm(tilt.up) : { x: 0, y: 0, z: 1 };
  const a = 1 - Math.exp(-dt / 0.3);
  ballUp = norm({ x: ballUp.x + (target.x - ballUp.x) * a, y: ballUp.y + (target.y - ballUp.y) * a, z: ballUp.z + (target.z - ballUp.z) * a });
  const sensing = tiltOn && tilt.active;
  const zb = ballUp;
  let xb: Vec3;
  let lightTarget: Vec3;
  const le = A.lightElev * Math.PI / 180;
  if (sensing) {
    // 小球の向き：端末の x 軸の方位に、時定数 followTau で遅れて追いつく
    const devHeading = bearingOf(orthoTo({ x: 1, y: 0, z: 0 }, target));
    // 端末の方位の変わる速さ（球形コンパスの液体が球を引きずる）。センサーの細かい揺れはならす
    if (devPrev !== null && dt > 0) devRate += (wrap180(devHeading - devPrev) / dt - devRate) * (1 - Math.exp(-dt / 0.08));
    devPrev = devHeading;
    if (ballHeading === null) ballHeading = devHeading;
    if (A.ball === "compass") {
      // 球形コンパス：x 軸を東（方位 90°）へ、ばねと液体の抵抗で揺れながら戻す
      stepCompass(dt, devRate);
      ballHeading = compH;
    } else {
      // 天球と日時計では小球の x 軸を東に固定する（地平座標にそろえる）。それ以外は端末の向きに遅れて追いつく
      const goal = ballPat() === 5 || ballPat() === 11 ? 90 : devHeading;
      const diff = wrap180(goal - ballHeading);
      ballHeading = (ballHeading + diff * (1 - Math.exp(-dt / Math.max(0.05, ball().followTau))) + 360) % 360;
    }
    const hb = ballHeading * Math.PI / 180;
    xb = orthoTo(tilt.toDevice({ x: Math.sin(hb), y: Math.cos(hb), z: 0 }), zb);
    // 光：部屋に固定（方位 lightBearing、高さ lightElev）
    const B = A.lightBearing * Math.PI / 180;
    lightTarget = norm(tilt.toDevice({ x: Math.sin(B) * Math.cos(le), y: Math.cos(B) * Math.cos(le), z: Math.sin(le) }));
  } else {
    // センサーなし：端末を水平に置いた前提。光は画面上の方向（初期値は左上）から
    ballHeading = null; devPrev = null; devRate = 0;
    xb = orthoTo({ x: 1, y: 0, z: 0 }, zb);
    if (A.ball === "compass") {
      // 北を画面の上（端末の x 軸を方位 90°）とみなして、同じように揺れながら戻す
      stepCompass(dt, 0);
      xb = rotateAbout(xb, zb, -(compH - 90) * Math.PI / 180);
    }
    const la = A.lightAz * Math.PI / 180;
    lightTarget = { x: Math.cos(le) * Math.cos(la), y: Math.cos(le) * Math.sin(la), z: Math.sin(le) };
  }
  let yb = cross(zb, xb);
  // 金属線で弾いた・なぞった回転を加える
  wires.center = { x: dome.cal!.cx, y: dome.cal!.cy };
  {
    // 揺れて戻る：重い側が下の球が転がされ、重さで元に戻る（減衰振動、面内の2成分それぞれ）
    const w0 = 2 * Math.PI * 0.8, zeta = 0.12;
    const n = Math.max(1, Math.ceil(dt / (1 / 240))), h = dt / n;
    for (let i = 0; i < n; i++) {
      rollAv.x += (-w0 * w0 * rollA.x - 2 * zeta * w0 * rollAv.x) * h; rollA.x += rollAv.x * h;
      rollAv.y += (-w0 * w0 * rollA.y - 2 * zeta * w0 * rollAv.y) * h; rollA.y += rollAv.y * h;
    }
    // 回ったまま：摩擦でゆっくり止まる。回転は端末に固定した座標で積み重ねる
    const rx = rollBv.x * dt, ry = rollBv.y * dt;
    const fr = Math.exp(-dt / 1.5); rollBv.x *= fr; rollBv.y *= fr;
    if (Math.hypot(rx, ry) > 1e-7) rollB = { x: norm(rotateByVec(rollB.x, rx, ry)), y: norm(rotateByVec(rollB.y, rx, ry)), z: norm(rotateByVec(rollB.z, rx, ry)) };
    // 天球：天頂軸まわりに回したあと、ばねで正しい方位（0）へゆっくり戻る。
    // 何周しても近い方の向きから戻るよう、角度は ±180° に収める
    {
      const w0 = 2 * Math.PI * 0.12, zeta = 0.75;
      const n = Math.max(1, Math.ceil(dt / (1 / 240))), h = dt / n;
      for (let i = 0; i < n; i++) {
        skyPsiV += (-w0 * w0 * skyPsi - 2 * zeta * w0 * skyPsiV) * h; skyPsi += skyPsiV * h;
      }
      skyPsi = Math.atan2(Math.sin(skyPsi), Math.cos(skyPsi));
    }
  }
  let bx = xb, by = yb, bz = zb;
  if (A.ball === "sky") {
    bx = rotateAbout(xb, zb, skyPsi); by = rotateAbout(yb, zb, skyPsi);
  } else {
    // 揺れて戻る回転と、回ったままの回転（触れたときの動きで、どちらか一方が動く）
    const M = rollB, ap = (v: Vec3) => ({ x: M.x.x * v.x + M.y.x * v.y + M.z.x * v.z, y: M.x.y * v.x + M.y.y * v.y + M.z.y * v.z, z: M.x.z * v.x + M.y.z * v.y + M.z.z * v.z });
    const wob = (v: Vec3) => ap(rotateByVec(v, rollA.x, rollA.y));
    bx = wob(xb); by = wob(yb); bz = wob(zb);
  }
  if (!lightSm) lightSm = lightTarget;
  const al = 1 - Math.exp(-dt / 0.15);
  lightSm = norm({ x: lightSm.x + (lightTarget.x - lightSm.x) * al, y: lightSm.y + (lightTarget.y - lightSm.y) * al, z: lightSm.z + (lightTarget.z - lightSm.z) * al });
  lastPose = { bx, by, bz, zb, light: lightSm, toDev: sensing ? (v: Vec3) => tilt.toDevice(v) : (v: Vec3) => v };
  if (A.ball === "cube") {
    // 立方体（看板）：重力ではなく端末に固定。回転軸は画面の上方向を、軸の上側が手前へ来る向きに傾ける
    const t = ST.balls.cube.cubeTilt * Math.PI / 180;
    const r0: Vec3 = { x: 1, y: 0, z: 0 }, a0: Vec3 = { x: 0, y: Math.cos(t), z: Math.sin(t) }, f0: Vec3 = { x: 0, y: -Math.sin(t), z: Math.cos(t) };
    const M = rollB, ap = (v: Vec3) => ({ x: M.x.x * v.x + M.y.x * v.y + M.z.x * v.z, y: M.x.y * v.x + M.y.y * v.y + M.z.y * v.z, z: M.x.z * v.x + M.y.z * v.y + M.z.z * v.z });
    const wob = (v: Vec3) => ap(rotateByVec(v, rollA.x, rollA.y));
    lastPose.cube = { cube: [wob(r0), wob(a0), wob(f0)], light: [r0, a0, f0] };
  }
  advanceScene(lastPose, dt, now, 1, true);
  drawScene(lastPose, now);

  if (now - hudAt > 250) {
    hudAt = now;
    const tiltDeg = Math.acos(Math.max(-1, Math.min(1, target.z))) * 180 / Math.PI;
    const src = !tiltOn ? "（センサー未使用）" : tilt.compass ? " ／ 方位：地磁気" : " ／ 方位：ジャイロ（相対）";
    hud.textContent = `描画${fps.toFixed(0)}fps ／ 端末の傾き ${tiltDeg.toFixed(1)}°${src}`;
  }
  requestAnimationFrame(frame);
}

resize(); sync(); wireStatus(); drawPads(); resumeTilt();
saveAll();   // 以前の保存値から引き継いだ分もすぐ新しい形で保存する
updateCamera();
requestAnimationFrame(frame);
