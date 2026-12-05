// dome-lens：ガラス球
import "./style.css";
import { eyeFromAngles, type Vec3 } from "./optics";
import { Renderer } from "./renderer";
import { SPHERE_FS } from "./sphereScene";
import { TiltSensor } from "./level";
import { load, save, type Settings } from "./settings";
import { ReactionDiffusion, RD_PRESETS } from "./rd";
import { computeSky, signText, ASPECTS, type Sky } from "./sky";
import { polyhedra, MAX_FACES, MAX_EDGES } from "./polyhedra";
import { WireInput, rotateAbout, rotateByVec, type Pad } from "./wires";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const hint = $("hint");

// ドームの寸法・素材・画面上の位置は表面モードと共通の設定を使う
const S: Settings = load();

interface PageSettings {
  ratio: number; ballPat: number; wallPat: number;
  lat: number; spd: number; lightAz: number; lightElev: number; D: number;
  lightBearing: number;   // 方位が取れるときの光の方位（北から時計回り、度）
  followTau: number;      // 端末を水平に回したとき、小球が追いつくまでの時間（秒）
  // チューリングパターン
  rdRes: number; rdSteps: number;
  rdFA: number; rdKA: number; rdFB: number; rdKB: number;
  rdVary: number; rdAxisTilt: number; rdBlend: number;
  spread: number;         // 鏡面球の映り込みの広がり
  camSat: number;         // 映り込む映像の彩度
  skyMode: "now" | "set"; // 天球：現在時刻か指定日時か
  skyTime: string;        // 指定日時（日本時間、datetime-local の書式）
  belowDark: number;      // 地平線より下を暗くする度合い
  pads: Pad[];            // 金属線につながるパッドの位置（左の線から順）
  wireInvert: boolean;    // なぞった向きと回る向きを反転
  wireGain: number;       // 回す強さ
  sensorRot: string;      // センサーの向きの補正（"auto" か、自動に足す角度）
  polyKind: number;       // 多面体の種類（polyhedra() の番号）
  polyColor: number;      // 0 面の形で塗り分け、1 単色
  polyAlpha: number;      // 面の不透明度
}
const PDEF: PageSettings = {
  ratio: 0.6, ballPat: 0, wallPat: 1, lat: 35, spd: 6, lightAz: 135, lightElev: 55, D: 300, lightBearing: 315, followTau: 3,
  rdRes: 192, rdSteps: 12, rdFA: 0.029, rdKA: 0.057, rdFB: 0.035, rdKB: 0.065, rdVary: 1, rdAxisTilt: 90, rdBlend: 0.25,
  spread: 2.0, camSat: 1.0,
  skyMode: "now", skyTime: "", belowDark: 0.75,
  pads: [], wireInvert: false, wireGain: 1, sensorRot: "auto",
  polyKind: 15, polyColor: 0, polyAlpha: 1,
};
const PKEY = "domeLens.sphere.v1";
const P: PageSettings = { ...PDEF };
try { Object.assign(P, JSON.parse(localStorage.getItem(PKEY) ?? "{}")); } catch { /* 既定値で動く */ }
if (P.sensorRot === "0") P.sensorRot = "auto";   // 以前の「補正なし」は自動に戻す
const saveAll = () => { save(S); try { localStorage.setItem(PKEY, JSON.stringify(P)); } catch { /* 無視 */ } };

// ---------- 描画 ----------
const canvas = $<HTMLCanvasElement>("gl");
let renderer: Renderer;
try { renderer = new Renderer(canvas, SPHERE_FS, ["uInnerR", "uBx", "uBy", "uBz", "uBallPat", "uWallPat", "uField", "uFieldN",
    "uCam", "uCamOn", "uCamPos", "uCamF", "uCamSize", "uCamFlip", "uFaceZ", "uSpread", "uCamSat",
    "uBodyDir", "uBodyCol", "uBodySize", "uAspA", "uAspB", "uAspC", "uAspN", "uEc0", "uEc90", "uEcN", "uNcp", "uShadowK", "uBelowDark", "uWireN",
    "uPoly", "uPolyN", "uPolyAlpha", "uPolyColor", "uPolyGen"]); }
catch (e) { hint.textContent = "WebGL2 が使えないため表示できません。"; throw e; }

let W = 0, H = 0;
function resize() {
  W = window.innerWidth; H = window.innerHeight;
  renderer.resize(W, H, window.devicePixelRatio || 1);
  if (!S.cal) S.cal = { cx: W / 2, cy: H * 0.3, diam: 6.3 * S.d };
  placeRing();
}
window.addEventListener("resize", resize);
const pxPerMm = () => S.cal!.diam / S.d;

// ---------- 位置合わせ ----------
const ring = $("ring");
let calMode = false;
function placeRing() {
  const c = S.cal; if (!c) return;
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
  if (last && pts.size <= 2 && S.cal) {
    S.cal.cx += now.x - last.x; S.cal.cy += now.y - last.y;
    if (pts.size === 2 && last.dist > 0) S.cal.diam = Math.max(20, S.cal.diam * now.dist / last.dist);
    placeRing();
  }
  last = now;
});
const up = (e: PointerEvent) => { pts.delete(e.pointerId); last = pts.size ? snap() : null; saveAll(); };
canvas.addEventListener("pointerup", up);
canvas.addEventListener("pointercancel", up);

// ---------- 金属線（なぞって回す） ----------
const wires = new WireInput();
wires.pads = P.pads.map(p => ({ ...p }));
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
wires.onImpulse = (d, omega) => {
  const w = omega * P.wireGain * (P.wireInvert ? -1 : 1);
  const ax = -d.y * w, ay = d.x * w;
  if (P.ballPat === 3) { rollBv.x += ax; rollBv.y += ay; }
  else if (P.ballPat === 5) skyPsiV += d.x * w;           // 天球：手前側がタップの左右へ動く向きに回す
  else if (P.ballPat !== 4) { rollAv.x += ax; rollAv.y += ay; }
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
    P.pads = wires.pads.map(p => ({ ...p })); saveAll();
    drawPads(); sync(); wireStatus();
    return;
  }
  wires.pads = []; wires.registering = true;
  drawPads(); sync(); wireStatus();
};
$("bWireClear").onclick = () => { wires.pads = []; wires.registering = false; P.pads = []; saveAll(); drawPads(); sync(); wireStatus(); };
$("bWireInv").onclick = () => { P.wireInvert = !P.wireInvert; sync(); saveAll(); };

// ---------- 傾きセンサー ----------
const tilt = new TiltSensor();
tilt.rotation = P.sensorRot === "auto" ? "auto" : parseFloat(P.sensorRot);
let tiltOn = false;
// 小球の「上」：ゆっくり水平に戻る（重力の向きに遅れて追従）
let ballUp: Vec3 = { x: 0, y: 0, z: 1 };

// ---------- UI ----------
type SKey = "d" | "h" | "n" | "gap" | "glass" | "camX" | "camY";
type PKey = "ratio" | "lat" | "spd" | "lightAz" | "lightElev" | "D" | "lightBearing" | "followTau"
  | "rdSteps" | "rdFA" | "rdKA" | "rdFB" | "rdKB" | "rdAxisTilt" | "rdBlend" | "spread" | "camSat" | "belowDark" | "wireGain" | "polyAlpha";
const units: Record<string, string> = {
  d: "mm", h: "mm", n: "", gap: "mm", glass: "mm", camX: "mm", camY: "mm",
  ratio: "×", lat: "°", spd: "°/s", lightAz: "°", lightElev: "°", D: "mm", lightBearing: "°", followTau: "秒",
  rdSteps: "/フレーム", rdFA: "", rdKA: "", rdFB: "", rdKB: "", rdAxisTilt: "°", rdBlend: "", spread: "×", camSat: "", belowDark: "", wireGain: "×", polyAlpha: "",
};
const sKeys: SKey[] = ["d", "h", "n", "gap", "glass", "camX", "camY"];
// カメラの画角（長辺、度）⇔ 焦点距離の比（焦点距離 ÷ 映像の長辺）
const fovToRatio = (deg: number) => 0.5 / Math.tan(deg * Math.PI / 360);
const ratioToFov = (r: number) => Math.round(360 / Math.PI * Math.atan(0.5 / r));
const pKeys: PKey[] = ["ratio", "lat", "spd", "lightAz", "lightElev", "D", "lightBearing", "followTau",
  "rdSteps", "rdFA", "rdKA", "rdFB", "rdKB", "rdAxisTilt", "rdBlend", "spread", "camSat", "belowDark", "wireGain", "polyAlpha"];
const fmt = (k: string, v: number) =>
  (k === "n" || k === "ratio" || k === "rdBlend" || k === "spread" || k === "camSat" || k === "belowDark" || k === "wireGain" || k === "polyAlpha" ? v.toFixed(2) : k.startsWith("rdF") || k.startsWith("rdK") ? v.toFixed(4) : String(v)) + units[k];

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
  if (P.skyMode === "set" && P.skyTime) { const d = jstToDate(P.skyTime); if (!isNaN(d.getTime())) return d; }
  return new Date();
}
function updateSkyInfo(d: Date) {
  if (!sky) return;
  const when = `${dateToJst(d).replace("T", " ")}（日本時間）${P.skyMode === "now" ? " 現在" : ""}`;
  const bodies = sky.bodies.map(b => `${b.name.padEnd(2, "　")} ${signText(b.lon)}　高度 ${b.alt >= 0 ? " " : ""}${b.alt.toFixed(0)}°`).join("\n");
  const asp = [...sky.aspects].sort((a, b) => a.diff - b.diff)
    .map(a => `${sky!.bodies[a.a].name}–${sky!.bodies[a.b].name} ${a.kind}（ずれ ${a.diff.toFixed(1)}°）`).join("\n");
  $("skyInfo").textContent = `${when}\n\n${bodies}\n\nアスペクト\n${asp || "なし"}`;
}
$<HTMLSelectElement>("skyMode").addEventListener("change", e => {
  P.skyMode = (e.target as HTMLSelectElement).value as "now" | "set";
  if (P.skyMode === "set" && !P.skyTime) P.skyTime = dateToJst(new Date());
  skyDirty = true; sync(); saveAll();
});
$<HTMLInputElement>("skyTime").addEventListener("input", e => {
  P.skyTime = (e.target as HTMLInputElement).value; P.skyMode = "set"; skyDirty = true; sync(); saveAll();
});
$("bSkyNow").onclick = () => { P.skyMode = "now"; skyDirty = true; sync(); saveAll(); };

// ---------- 多面体 ----------
// 面の平面をテクスチャで渡す（1 行目 (法線, 距離)、2 行目 (辺の数, 内側に必要な辺の数, 色番号, 0)、
// 3 行目から凸でない多面体の多角形の辺 (内向きの法線, 距離)）
const POLYS = polyhedra();
$<HTMLSelectElement>("polyKind").innerHTML = POLYS.map((p, i) =>
  (i === 0 || POLYS[i - 1].group !== p.group ? `${i ? "</optgroup>" : ""}<optgroup label="${p.group}">` : "") +
  `<option value="${i}">${p.name}</option>`).join("") + "</optgroup>";
let polyTex: WebGLTexture | null = null;
let polyTexKind = -1;
const POLY_ROWS = 2 + MAX_EDGES;
function updatePolyTexture(gl: WebGL2RenderingContext): number {
  const k = Math.max(0, Math.min(POLYS.length - 1, P.polyKind));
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
      a.set([f.sides, f.need ?? f.sides, f.color ?? 0, 0], at(1, i));
      (f.edges ?? []).forEach((e, k) => a.set([e.e[0], e.e[1], e.e[2], e.c], at(2 + k, i)));
    });
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, MAX_FACES, POLY_ROWS, 0, gl.RGBA, gl.FLOAT, a);
    polyTexKind = k;
  }
  gl.activeTexture(gl.TEXTURE0);
  return faces.length;
}
$<HTMLSelectElement>("polyKind").addEventListener("change", e => { P.polyKind = parseInt((e.target as HTMLSelectElement).value, 10); saveAll(); });
$<HTMLSelectElement>("polyColor").addEventListener("change", e => { P.polyColor = parseInt((e.target as HTMLSelectElement).value, 10); saveAll(); });

// ---------- チューリングパターン ----------
let rd: ReactionDiffusion | null = null;
function ensureRD(): ReactionDiffusion | null {
  if (rd) return rd;
  try { rd = new ReactionDiffusion(renderer.context, P.rdRes); }
  catch (e) { hint.textContent = "チューリングパターンを計算できません：" + (e instanceof Error ? e.message : String(e)); }
  return rd;
}
for (const id of ["rdPresetA", "rdPresetB"]) {
  const sel = $<HTMLSelectElement>(id);
  sel.innerHTML = `<option value="-1">カスタム（スライダーの値）</option>` + RD_PRESETS.map((p, i) => `<option value="${i}">${p.name}（${p.f} / ${p.k}）</option>`).join("");
  sel.addEventListener("change", () => {
    const i = parseInt(sel.value, 10); if (i < 0) return;
    const pr = RD_PRESETS[i];
    if (id === "rdPresetA") { P.rdFA = pr.f; P.rdKA = pr.k; } else { P.rdFB = pr.f; P.rdKB = pr.k; }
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
function sync() {
  for (const k of sKeys) { const el = $<HTMLInputElement>(k); el.value = String(S[k]); el.parentElement!.querySelector("output")!.textContent = fmt(k, S[k]); }
  for (const k of pKeys) { const el = $<HTMLInputElement>(k); el.value = String(P[k]); el.parentElement!.querySelector("output")!.textContent = fmt(k, P[k]); }
  $<HTMLSelectElement>("n2").value = String(S.n2);
  $<HTMLSelectElement>("ballPat").value = String(P.ballPat);
  $<HTMLSelectElement>("wallPat").value = String(P.wallPat);
  $<HTMLSelectElement>("rdRes").value = String(P.rdRes);
  $<HTMLSelectElement>("polyKind").value = String(P.polyKind);
  $<HTMLSelectElement>("polyColor").value = String(P.polyColor);
  $<HTMLSelectElement>("skyMode").value = P.skyMode;
  $<HTMLInputElement>("skyTime").value = P.skyMode === "set" ? P.skyTime : dateToJst(new Date());
  $<HTMLSelectElement>("rdVary").value = String(P.rdVary);
  $<HTMLSelectElement>("rdPresetA").value = String(presetIndex(P.rdFA, P.rdKA));
  $<HTMLSelectElement>("rdPresetB").value = String(presetIndex(P.rdFB, P.rdKB));
  toggle("bTilt", tiltOn, "傾きセンサー 動作中", "傾きセンサーを有効にする");
  toggle("bFlip", S.flipX, "左右反転 ON", "左右反転 OFF");
  $<HTMLSelectElement>("sensorRot").value = P.sensorRot;
  toggle("bTouchDiag", touchDiag, "タッチ確認 ON", "タッチ確認 OFF");
  toggle("bWireReg", wires.registering, "登録を終える", "線を登録");
  toggle("bWireInv", P.wireInvert, "向きを反転 ON", "向きを反転 OFF");
  $<HTMLInputElement>("camFov").value = String(ratioToFov(S.fxRatio));
  $("camFov").parentElement!.querySelector("output")!.textContent = ratioToFov(S.fxRatio) + "°";
  // 選んでいる模様とセンサーの状態に関係のある項目だけ見せる
  const show = (id: string, on: boolean) => { $(id).style.display = on ? "" : "none"; };
  show("orientRows", P.ballPat === 0 || P.ballPat === 1 || P.ballPat === 3 || P.ballPat === 6);
  show("polyPanel", P.ballPat === 6);
  show("mirrorPanel", P.ballPat === 4);
  show("skyPanel", P.ballPat === 5);
  show("rdPanel", P.ballPat === 3);
  show("lightNoSensor", !tiltOn);
  show("lightSensor", tiltOn);
}
for (const k of sKeys) $<HTMLInputElement>(k).addEventListener("input", e => {
  S[k] = parseFloat((e.target as HTMLInputElement).value);
  if (S.h > S.d / 2) S.h = S.d / 2;
  sync(); saveAll();
});
for (const k of pKeys) $<HTMLInputElement>(k).addEventListener("input", e => {
  P[k] = parseFloat((e.target as HTMLInputElement).value); sync(); saveAll();
});
$<HTMLSelectElement>("n2").addEventListener("change", e => { S.n2 = parseFloat((e.target as HTMLSelectElement).value); saveAll(); });
$<HTMLSelectElement>("ballPat").addEventListener("change", e => {
  P.ballPat = parseInt((e.target as HTMLSelectElement).value, 10); saveAll(); sync();
  if (P.ballPat === 3) ($("rdPanel") as HTMLDetailsElement).open = true;
  if (P.ballPat === 5) { ($("skyPanel") as HTMLDetailsElement).open = true; skyDirty = true; }
  if (P.ballPat === 6) ($("polyPanel") as HTMLDetailsElement).open = true;
  if (P.ballPat === 4) { void startCamera(); ($("mirrorPanel") as HTMLDetailsElement).open = true; } else stopCamera();
});
$<HTMLSelectElement>("rdRes").addEventListener("change", e => {
  P.rdRes = parseInt((e.target as HTMLSelectElement).value, 10); saveAll();
  rd?.resize(P.rdRes);
});
$<HTMLSelectElement>("rdVary").addEventListener("change", e => { P.rdVary = parseInt((e.target as HTMLSelectElement).value, 10); saveAll(); });
$("bRdReset").onclick = () => { ensureRD()?.seed(); };
$<HTMLSelectElement>("wallPat").addEventListener("change", e => { P.wallPat = parseInt((e.target as HTMLSelectElement).value, 10); saveAll(); });
$<HTMLInputElement>("camFov").addEventListener("input", e => {
  S.fxRatio = fovToRatio(parseFloat((e.target as HTMLInputElement).value)); sync(); saveAll();
});
$<HTMLSelectElement>("sensorRot").addEventListener("change", e => {
  P.sensorRot = (e.target as HTMLSelectElement).value;
  tilt.rotation = P.sensorRot === "auto" ? "auto" : parseFloat(P.sensorRot);
  saveAll();
});
$("bFlip").onclick = () => { S.flipX = !S.flipX; sync(); saveAll(); };
$("bCal").onclick = () => { calMode = !calMode; $("bCal").classList.toggle("on", calMode); placeRing(); };
$("bTilt").onclick = async () => {
  if (tiltOn) { tilt.stop(); tiltOn = false; sync(); return; }
  try { await tilt.start(); tiltOn = true; } catch (e) { hint.textContent = e instanceof Error ? e.message : String(e); }
  sync();
};
$("bLightHere").onclick = () => {
  if (!tiltOn || !tilt.active) { hint.textContent = "先に傾きセンサーを有効にしてください。"; return; }
  // スマホの上端が向いている方位を光の方位にする
  P.lightBearing = Math.round(bearingOf({ x: 0, y: 1, z: 0 }));
  sync(); saveAll();
  hint.textContent = `光の方位を ${P.lightBearing}° にしました。`;
};
$("bHide").onclick = () => {
  calMode = false; $("bCal").classList.remove("on"); placeRing();
  $("ui").classList.add("hidden"); $("show").style.display = "block";
};
$("show").onclick = () => { $("ui").classList.remove("hidden"); $("show").style.display = "none"; };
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

// 小球の水平方向の向き（x 軸の方位、度）。端末を回すと、その場に留まってからゆっくり追いつく
let ballHeading: number | null = null;
// 光の向き（端末座標）。方位センサーの細かい揺れを抑えるために平滑化する
let lightSm: Vec3 | null = null;
const hud = $("hud");
let lon = 139.7 * Math.PI / 180, prev = performance.now(), hudAt = 0;
let frames = 0, fps = 0, fpsAt = performance.now();

function frame(now: number) {
  const dt = Math.min(0.1, (now - prev) / 1000); prev = now;
  lon += P.spd * Math.PI / 180 * dt;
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
  const le = P.lightElev * Math.PI / 180;
  if (sensing) {
    // 小球の向き：端末の x 軸の方位に、時定数 followTau で遅れて追いつく
    const devHeading = bearingOf(orthoTo({ x: 1, y: 0, z: 0 }, target));
    if (ballHeading === null) ballHeading = devHeading;
    // 天球では小球の x 軸を東に固定する（地平座標にそろえる）。それ以外は端末の向きに遅れて追いつく
    const goal = P.ballPat === 5 ? 90 : devHeading;
    const diff = ((goal - ballHeading + 540) % 360) - 180;
    ballHeading = (ballHeading + diff * (1 - Math.exp(-dt / Math.max(0.05, P.followTau))) + 360) % 360;
    const hb = ballHeading * Math.PI / 180;
    xb = orthoTo(tilt.toDevice({ x: Math.sin(hb), y: Math.cos(hb), z: 0 }), zb);
    // 光：部屋に固定（方位 lightBearing、高さ lightElev）
    const B = P.lightBearing * Math.PI / 180;
    lightTarget = norm(tilt.toDevice({ x: Math.sin(B) * Math.cos(le), y: Math.cos(B) * Math.cos(le), z: Math.sin(le) }));
  } else {
    // センサーなし：端末を水平に置いた前提。光は画面上の方向（初期値は左上）から
    ballHeading = null;
    xb = orthoTo({ x: 1, y: 0, z: 0 }, zb);
    const la = P.lightAz * Math.PI / 180;
    lightTarget = { x: Math.cos(le) * Math.cos(la), y: Math.cos(le) * Math.sin(la), z: Math.sin(le) };
  }
  let yb = cross(zb, xb);
  // 金属線で弾いた・なぞった回転を加える
  wires.center = { x: S.cal!.cx, y: S.cal!.cy };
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
    // 天球：天頂軸まわりに回し、摩擦で止まる
    skyPsi += skyPsiV * dt; skyPsiV *= Math.exp(-dt / 2.0);
  }
  let bx = xb, by = yb, bz = zb;
  if (P.ballPat === 0 || P.ballPat === 1 || P.ballPat === 2 || P.ballPat === 6) {
    bx = rotateByVec(xb, rollA.x, rollA.y); by = rotateByVec(yb, rollA.x, rollA.y); bz = rotateByVec(zb, rollA.x, rollA.y);
  } else if (P.ballPat === 3) {
    const M = rollB, ap = (v: Vec3) => ({ x: M.x.x * v.x + M.y.x * v.y + M.z.x * v.z, y: M.x.y * v.x + M.y.y * v.y + M.z.y * v.z, z: M.x.z * v.x + M.y.z * v.y + M.z.z * v.z });
    bx = ap(xb); by = ap(yb); bz = ap(zb);
  } else if (P.ballPat === 5) {
    bx = rotateAbout(xb, zb, skyPsi); by = rotateAbout(yb, zb, skyPsi);
  }
  xb = bx; yb = by;
  const zbR = bz;
  if (!lightSm) lightSm = lightTarget;
  const al = 1 - Math.exp(-dt / 0.15);
  lightSm = norm({ x: lightSm.x + (lightTarget.x - lightSm.x) * al, y: lightSm.y + (lightTarget.y - lightSm.y) * al, z: lightSm.z + (lightTarget.z - lightSm.z) * al });
  const light = lightSm;

  // チューリングパターンを進める（小球に固定した座標で計算）
  let field: ReactionDiffusion | null = null;
  if (P.ballPat === 3) {
    field = ensureRD();
    if (field && P.rdSteps > 0) {
      const t = P.rdAxisTilt * Math.PI / 180;
      field.step(Math.round(P.rdSteps), {
        a: [P.rdFA, P.rdKA], b: [P.rdFB, P.rdKB],
        axis: [Math.sin(t), 0, Math.cos(t)],
        blend: P.rdVary ? P.rdBlend : 0,
      });
      if (now - probeAt > 1500) {
        probeAt = now;
        if (field.maxV() < 0.04) field.sprinkle();
      }
    }
  }

  // 天球：現在時刻なら1秒ごと、指定日時なら変更時に計算し直す
  if (P.ballPat === 5 && (skyDirty || (P.skyMode === "now" && now - skyAt > 1000))) {
    const d = skyDate();
    try { sky = computeSky(d); updateSkyInfo(d); } catch (e) { hint.textContent = "天体の計算に失敗しました：" + String(e); }
    skyAt = now; skyDirty = false;
  }

  const E = eyeFromAngles(S, P.D, 0, 0);   // 画面に正対した固定の視点
  const R = (S.d * S.d / 4 + Math.min(S.h, S.d / 2) ** 2) / (2 * Math.min(S.h, S.d / 2));
  renderer.draw({
    optics: S, eye: E, corrected: true,
    centerPx: [S.cal!.cx, S.cal!.cy], pxPerMm: pxPerMm(), sizePx: [W, H],
    lat: P.lat * Math.PI / 180, lon,
    light,
  }, (gl, u) => {
    gl.uniform1f(u.uInnerR, R * P.ratio);
    gl.uniform3f(u.uBx, xb.x, xb.y, xb.z);
    gl.uniform3f(u.uBy, yb.x, yb.y, yb.z);
    gl.uniform3f(u.uBz, zbR.x, zbR.y, zbR.z);
    gl.uniform1i(u.uBallPat, P.ballPat);
    gl.uniform1i(u.uWallPat, P.wallPat);
    gl.uniform1i(u.uWireN, wires.pads.length || 5);   // 登録した線の本数（未登録なら 5 本）
    gl.uniform1f(u.uShadowK, P.ballPat === 5 ? 0.3 : 1.0);   // 天球は半透明なので影は薄く
    if (P.ballPat === 5 && sky) {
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
      gl.uniform1f(u.uBelowDark, P.belowDark);
      gl.uniform3fv(u.uEc0, sky.ec0); gl.uniform3fv(u.uEc90, sky.ec90);
      gl.uniform3fv(u.uEcN, sky.ecN); gl.uniform3fv(u.uNcp, sky.ncp);
    }
    // 鏡面球：カメラ位置・画角・左右の向きは表面モードの設定を使う
    const camOn = P.ballPat === 4 && updateCamTexture(gl);
    gl.uniform1i(u.uCamOn, camOn ? 1 : 0);
    gl.uniform1i(u.uCam, 2);
    if (camOn) {
      const w = camVideo.videoWidth, h = camVideo.videoHeight;
      gl.uniform3f(u.uCamPos, S.camX, S.camY, S.glass);
      gl.uniform1f(u.uCamF, S.fxRatio * Math.max(w, h));
      gl.uniform2f(u.uCamSize, w, h);
      gl.uniform1f(u.uCamFlip, S.flipX ? 1 : -1);
      gl.uniform1f(u.uFaceZ, E.z);
      gl.uniform1f(u.uSpread, P.spread);
      gl.uniform1f(u.uCamSat, P.camSat);
    }
    if (P.ballPat === 6) {
      gl.uniform1i(u.uPolyN, updatePolyTexture(gl));
      gl.uniform1i(u.uPoly, 3);
      gl.uniform1f(u.uPolyAlpha, P.polyAlpha);
      gl.uniform1i(u.uPolyColor, P.polyColor);
      gl.uniform1i(u.uPolyGen, POLYS[Math.max(0, Math.min(POLYS.length - 1, P.polyKind))].general ? 1 : 0);
    }
    if (field) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, field.texture);
      gl.uniform1i(u.uField, 1);
      gl.uniform1f(u.uFieldN, field.n);
      gl.activeTexture(gl.TEXTURE0);
    }
  });

  if (now - hudAt > 250) {
    hudAt = now;
    const tiltDeg = Math.acos(Math.max(-1, Math.min(1, target.z))) * 180 / Math.PI;
    const src = !tiltOn ? "（センサー未使用）" : tilt.compass ? " ／ 方位：地磁気" : " ／ 方位：ジャイロ（相対）";
    hud.textContent = `描画${fps.toFixed(0)}fps ／ 端末の傾き ${tiltDeg.toFixed(1)}°${src}`;
  }
  requestAnimationFrame(frame);
}

resize(); sync(); wireStatus();
if (P.ballPat === 4) void startCamera();
requestAnimationFrame(frame);
