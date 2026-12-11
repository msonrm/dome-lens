// 設定の保存
//
// 3 つの範囲に分けて端末に保存する。
// - アプリ全体：光、見る距離、センサーの向き、パネルの位置
// - ドームごと：寸法と素材、画面上の位置、タッチ領域（金属線）の登録
// - 小球の種類ごと（球体内部）：大きさ・向き・触れたときの動き・内壁の模様と、種類ごとの見た目（スノードームの雪など）
//   （鏡面球はインカメラの位置・画角・左右の向きも）
// 値を変えるたびに丸ごと保存する。以前の保存値（domeLens.v1 / domeLens.sphere.v1）は最初の 1 回だけ引き継ぐ。

import type { OpticsParams } from "./optics";
import type { Pad } from "./wires";

export interface AppSettings {
  panelPos: "bottom" | "top";
  lightAz: number;        // センサーなし：画面上で光が来る向き（度）
  lightElev: number;      // 光の高さ（度）
  lightBearing: number;   // センサー使用中：光の方位（北から時計回り、度）
  D: number;              // 見る距離（mm）
  sensorRot: string;      // センサーの向きの補正（"auto" か、自動に足す角度）
  domeId: string;         // 選んでいるドーム
  ball: BallType;         // 選んでいる小球の種類
  tab: "dome" | "ball" | "all";
  tilt: boolean;          // 傾きセンサーを使う（次に開いたときも続ける）
  vidSize: string;        // 動画の書き出しの大きさ（"view" 見えている通り、"480" 480×480）
  vidSec: number;         // ループにできない動きの動画の長さ（秒）
}

export interface DomeProfile extends OpticsParams {
  id: string; name: string;
  cal: { cx: number; cy: number; diam: number } | null;   // 画面上のドームの位置（CSS px）
  pads: Pad[];            // 金属線につながるパッドの位置
  wireInvert: boolean;    // なぞった向きと回る向きを反転
  wireGain: number;       // 回す強さ
}

export type BallType = "pattern" | "rd" | "mirror" | "sky" | "poly" | "snow" | "compass" | "teapot" | "cube" | "tesseract";
/** 触れたときの動き：揺れて戻る／回ったまま／回って方位に戻る（天球・球形コンパス）／雪が舞う（スノードーム）／なし */
export type TouchMode = "wobble" | "spin" | "sky" | "stir" | "none";

export interface BallCommon {
  ratio: number;          // 小球の大きさ（外殻の半径に対する比）
  lat: number;            // 上に来る緯度（度）
  spd: number;            // 自転の速さ（度/秒）
  followTau: number;      // 端末を水平に回したとき、小球が追いつくまでの時間（秒）
  touch: TouchMode;
  wallPat: number;        // 内壁の模様
  starLines: boolean;     // 星空の内壁に星座線を描く
}
export interface PatternBall extends BallCommon { pat: number }   // 0 経緯線、1 チェッカー、2 無地
export interface RdBall extends BallCommon {
  rdRes: number; rdSteps: number;
  rdFA: number; rdKA: number; rdFB: number; rdKB: number;
  rdVary: number; rdAxisTilt: number; rdBlend: number;
}
/** インカメラの設定（鏡面球とティーポットで別々に持つ） */
export interface CamSettings {
  camX: number; camY: number;   // ドームの中心から見たインカメラの位置（mm、x 右・y 上）
  fxRatio: number;              // インカメラの焦点距離 ÷ 映像の長辺
  flipX: boolean;               // インカメラの映像の左右の向き
}
export interface MirrorBall extends BallCommon, CamSettings { spread: number; camSat: number }
export interface SkyBall extends BallCommon { skyMode: "now" | "set"; skyTime: string; belowDark: number }
export interface PolyBall extends BallCommon { polyKind: number; polyColor: number; polyAlpha: number }
/** スノードーム：雪の粒の数、落ちる速さ（小球の半径/秒）、ひとりでに撹拌する間隔（秒、0 でしない） */
export interface SnowBall extends BallCommon { snowN: number; snowFall: number; snowEvery: number }
/** 球形コンパス：揺れの減衰（減衰比。小さいほど行き過ぎて長く揺れる） */
export interface CompassBall extends BallCommon { compDamp: number }
/** ティーポット：素材（0 陶器・プラスチック、1 金属、2 ガラス、3 ワイヤーフレーム（透ける）、4 トゥーン、5 法線、6 ワイヤーフレーム（隠線消去））、色、照明（0 1 灯、1 3 灯）、インカメラを映す */
export interface TeapotBall extends BallCommon, CamSettings { teaMat: number; teaColor: number; teaLights: number; teaCam: boolean }
/**
 * 立方体（看板）：回転軸の傾き（度、正で軸の上側が手前へ）、光の公転の速さ（度/秒）、
 * 光の軌道の半径（外殻の半径に対する比）、光の強さ、環境光、光の尾の長さ（秒。光がその時間に進む分だけ尾を引く。0 で尾なし）。大きさ（ratio）は外接球の半径の比、自転は spd
 */
export interface CubeBall extends BallCommon { cubeTilt: number; plSpd: number; plRad: number; plPow: number; plAmb: number; trailSec: number }
/** 超立方体：4 次元の回転（x–w の面）の速さ（度/秒）、面の不透明度。3 次元の回転は自転（spd）と上に来る緯度（lat） */
export interface TesseractBall extends BallCommon { w4Spd: number; tesAlpha: number }
export interface Balls { pattern: PatternBall; rd: RdBall; mirror: MirrorBall; sky: SkyBall; poly: PolyBall; snow: SnowBall; compass: CompassBall; teapot: TeapotBall; cube: CubeBall; tesseract: TesseractBall }

export interface Store { app: AppSettings; domes: DomeProfile[]; balls: Balls }

const common = (o: Partial<BallCommon> = {}): BallCommon =>
  ({ ratio: 0.6, lat: 35, spd: 6, followTau: 3, touch: "wobble", wallPat: 1, starLines: true, ...o });

export const DEFAULT_DOME: Omit<DomeProfile, "id" | "name"> = {
  d: 28, h: 14, n: 1.53, n2: 1.33, gap: 0, glass: 0.7,
  cal: null, pads: [], wireInvert: false, wireGain: 1,
};

function defaults(): Store {
  return {
    app: {
      panelPos: "bottom", lightAz: 135, lightElev: 55, lightBearing: 315, D: 300, sensorRot: "auto",
      domeId: "d1", ball: "pattern", tab: "ball", tilt: false,
      vidSize: "view", vidSec: 10,
    },
    domes: [{ id: "d1", name: "ドーム 1", ...DEFAULT_DOME }],
    balls: {
      pattern: { ...common(), pat: 0 },
      rd: { ...common({ touch: "spin" }), rdRes: 192, rdSteps: 12, rdFA: 0.029, rdKA: 0.057, rdFB: 0.035, rdKB: 0.065, rdVary: 1, rdAxisTilt: 90, rdBlend: 0.25 },
      mirror: { ...common({ touch: "none" }), spread: 2.0, camSat: 1.0, camX: 0, camY: 50, fxRatio: 0.57, flipX: false },
      sky: { ...common({ touch: "sky" }), skyMode: "now", skyTime: "", belowDark: 0.75 },
      poly: { ...common(), polyKind: 15, polyColor: 0, polyAlpha: 1 },
      snow: { ...common({ ratio: 0.8, spd: 3, wallPat: 6 }), snowN: 600, snowFall: 0.08, snowEvery: 40 },
      compass: { ...common({ ratio: 0.75, spd: 0, touch: "sky", wallPat: 0 }), compDamp: 0.25 },
      teapot: { ...common({ ratio: 0.85, lat: 50, spd: 8, wallPat: 1 }), teaMat: 0, teaColor: 0, teaLights: 1, teaCam: false, camX: 0, camY: 50, fxRatio: 0.57, flipX: false },
      cube: { ...common({ ratio: 0.7, spd: 12, wallPat: 0 }), cubeTilt: 0, plSpd: 36, plRad: 0.9, plPow: 1, plAmb: 0.18, trailSec: 1 },
      tesseract: { ...common({ ratio: 0.85, lat: 60, spd: 6, wallPat: 6 }), w4Spd: 18, tesAlpha: 0.12 },
    },
  };
}

const KEY = "domeLens.v2";

/** 既定値に、保存値のうち既定値にあるキーだけを重ねる（型の違うものは捨てる） */
function merge<T extends object>(base: T, saved: unknown): T {
  if (!saved || typeof saved !== "object") return base;
  const out = { ...base } as Record<string, unknown>;
  for (const k of Object.keys(base)) {
    const v = (saved as Record<string, unknown>)[k];
    const b = (base as Record<string, unknown>)[k];
    if (v === undefined) continue;
    if (b === null || v === null || typeof v === typeof b) out[k] = v;
  }
  return out as T;
}

/** 以前の保存値（ドームの設定と、ガラス球のページの設定）から組み立てる */
function migrate(st: Store): Store {
  let S: Record<string, unknown> = {}, P: Record<string, unknown> = {};
  try { S = JSON.parse(localStorage.getItem("domeLens.v1") ?? "{}") ?? {}; } catch { /* なし */ }
  try { P = JSON.parse(localStorage.getItem("domeLens.sphere.v1") ?? "{}") ?? {}; } catch { /* なし */ }
  st.app = merge(st.app, P);
  if (st.app.sensorRot === "0") st.app.sensorRot = "auto";
  st.domes[0] = merge(st.domes[0], { ...S, pads: P.pads, wireInvert: P.wireInvert, wireGain: P.wireGain, id: "d1", name: "ドーム 1" });
  st.balls.mirror = merge(st.balls.mirror, { camX: S.camX, camY: S.camY, fxRatio: S.fxRatio, flipX: S.flipX });
  const bp = typeof P.ballPat === "number" ? P.ballPat : 0;
  const kinds: BallType[] = ["pattern", "pattern", "pattern", "rd", "mirror", "sky", "poly"];
  st.app.ball = kinds[bp] ?? "pattern";
  for (const k of Object.keys(st.balls) as BallType[]) {
    const b = st.balls[k] as unknown as Record<string, unknown>;
    // 共通の値と種類ごとの値は、以前は全種類で共用だったのでそのまま配る（触れたときの動きは種類ごとの既定のまま）
    const keep = b.touch;
    Object.assign(b, merge(b, P));
    b.touch = keep;
  }
  st.balls.pattern.pat = bp <= 2 ? bp : 0;
  return st;
}

export function loadStore(): Store {
  const st = defaults();
  let raw: string | null = null;
  try { raw = localStorage.getItem(KEY); } catch { /* 保存領域が使えない環境では既定値で動く */ }
  if (raw === null) return migrate(st);
  try {
    const j = JSON.parse(raw) as Partial<Store>;
    st.app = merge(st.app, j.app);
    if (Array.isArray(j.domes) && j.domes.length) {
      st.domes = j.domes.map((d, i) => merge({ id: `d${i + 1}`, name: `ドーム ${i + 1}`, ...DEFAULT_DOME }, d));
    }
    for (const k of Object.keys(st.balls) as BallType[]) {
      (st.balls as unknown as Record<string, object>)[k] = merge(st.balls[k], (j.balls as unknown as Record<string, unknown> | undefined)?.[k]);
    }
    // 以前の v2 ではインカメラの設定がドームとアプリ全体にあった：鏡面球の設定へ移す
    const jm = (j.balls as unknown as Record<string, Record<string, unknown>> | undefined)?.mirror;
    if (!jm || jm.camX === undefined) {
      const jd = (j.domes?.find(d => d.id === st.app.domeId) ?? j.domes?.[0]) as unknown as Record<string, unknown> | undefined;
      const ja = j.app as unknown as Record<string, unknown> | undefined;
      st.balls.mirror = merge(st.balls.mirror, { camX: jd?.camX, camY: jd?.camY, fxRatio: ja?.fxRatio, flipX: ja?.flipX });
    }
  } catch { /* 壊れていれば既定値 */ }
  if (!st.domes.some(d => d.id === st.app.domeId)) st.app.domeId = st.domes[0].id;
  // 雪の量の選択肢を 1.5 倍にした（200/400/700 → 300/600/1050）：以前の保存値を対応する値に
  const oldN: Record<number, number> = { 200: 300, 400: 600, 700: 1050 };
  if (oldN[st.balls.snow.snowN]) st.balls.snow.snowN = oldN[st.balls.snow.snowN];
  return st;
}

export function saveStore(st: Store) {
  try { localStorage.setItem(KEY, JSON.stringify(st)); } catch { /* 無視 */ }
}

export function newDomeId(st: Store): string {
  let i = st.domes.length + 1;
  while (st.domes.some(d => d.id === `d${i}`)) i++;
  return `d${i}`;
}
