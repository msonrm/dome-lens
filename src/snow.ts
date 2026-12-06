// スノードーム：小球（透明なガラス球、中は水）の中に小さな家があり、雪の粒が舞って積もる
//
// 座標は小球に固定した座標（小球の半径を 1、z が小球の「上」）。家と地面は小球に固定し、
// 雪は本当の重力の向きへ落ちる（小球が揺れると、小球の中では斜めに流れる）。
// 雪の粒は CPU で動かし、舞っている粒の位置をテクスチャでシェーダに渡す。
// 積もった粒は、着地した面（地面・屋根・煙突の上）の上に、どれも同じ大きさの円として描く。
// 円は面に沿った距離で描くので、傾いた屋根の上でも真円になる。すでに積もった粒と重なる所に落ちたら、
// 同じ面の上の隣の空いた所に置く。撹拌するとそこから舞い上がる。

export type V3 = [number, number, number];

/** 地面と家の寸法（小球の半径 1） */
export const SNOW = {
  G: -0.42,                                  // 地面の高さ
  bx: 0.26, by: 0.20, bTop: -0.12,           // 家の壁（|x|<bx, |y|<by, G<z<bTop）
  rx: 0.31, ry: 0.27, rBot: -0.145,          // 屋根（切妻、棟は x 方向）
  ridge: 0.10, slope: 0.88,                  // 棟の高さと屋根の傾き（z = ridge − slope·|y|）
  cx0: 0.10, cx1: 0.18, cy0: 0.05, cy1: 0.13, cBot: -0.05, cTop: 0.17,   // 煙突
};
const S = SNOW;
/** 積もった粒の円の半径（小球の半径 1） */
export const SNOW_SR = 0.017;
export const SNOW_MAX = 1100;              // 粒の数の上限
// 描画の高速化：視線はすべて目の位置から出るので、舞っている粒を「目から見た向き」の 32×32 の升目に振り分け、
// 画素ごとには自分の視線が通る升目の粒だけを調べる。粒の光る半径の分だけ、升目の外側にも入れる
export const SNOW_FBINS = 32;
export const SNOW_BINS = 16;
export const SNOW_LIST_W = 1024, SNOW_LIST_H = 16;   // 升目ごとに並べた粒（重複を含む）のテクスチャ
const FLAKE_REACH = 0.055;   // 舞っている粒が光って見える半径の上限（シェーダの r·√6 より少し大きく）
// 積もった粒も、上から見た x, y の 16×16 の升目に振り分けて渡す（面の上の点では、その升目の粒だけを調べる）

const inRoof = (x: number, y: number, z: number) =>
  Math.abs(x) < S.rx && Math.abs(y) < S.ry && z > S.rBot && z < S.ridge - S.slope * Math.abs(y);
const inBody = (x: number, y: number, z: number) => Math.abs(x) < S.bx && Math.abs(y) < S.by && z < S.bTop;
const inChim = (x: number, y: number, z: number) => x > S.cx0 && x < S.cx1 && y > S.cy0 && y < S.cy1 && z > S.cBot && z < S.cTop;
/** 上から見た (x, y) で一番上にある面：0 地面、1・2 屋根の +y 側・−y 側、3 煙突の上 */
function surfaceId(x: number, y: number): number {
  if (x > S.cx0 && x < S.cx1 && y > S.cy0 && y < S.cy1) return 3;
  if (Math.abs(x) < S.rx && Math.abs(y) < S.ry) return y >= 0 ? 1 : 2;
  return 0;
}
/** 上から見た (x, y) での一番上の面の高さ */
function topZ(x: number, y: number): number {
  let z = S.G;
  if (Math.abs(x) < S.rx && Math.abs(y) < S.ry) z = Math.max(z, S.ridge - S.slope * Math.abs(y));
  if (x > S.cx0 && x < S.cx1 && y > S.cy0 && y < S.cy1) z = Math.max(z, S.cTop);
  return z;
}

export class SnowGlobe {
  n = 0;
  pos = new Float32Array(SNOW_MAX * 4);     // x, y, z, 粒ごとの乱数
  vel = new Float32Array(SNOW_MAX * 3);
  settled = new Uint8Array(SNOW_MAX);
  // 撹拌で舞い上がる途中の粒：積もっていた所から目標の位置へ、上下の軸まわりに回り込みながら進む。
  // 小球の z 軸まわりの円柱座標で (半径, 角度, 高さ) を出発点から目標へ移す
  launching = new Uint8Array(SNOW_MAX);
  private l0 = new Float32Array(SNOW_MAX * 4);   // 出発点の半径・角度・高さ、目標の半径
  private l1 = new Float32Array(SNOW_MAX * 4);   // 角度の変化、目標の高さ、かかる時間、0
  private lt = new Float32Array(SNOW_MAX);       // 出発してからの時間（負の間は出発待ち）
  /** 升目ごとに並べた積もった粒と、升目の (先頭, 数)（積もった粒が変わったときだけ作り直す） */
  sPacked = new Float32Array(SNOW_LIST_W * SNOW_LIST_H * 4);
  sCells = new Float32Array(SNOW_BINS * SNOW_BINS * 4);
  sLen = 0;
  sDirty = true;
  omega: V3 = [0, 0, 0];                     // 水の渦（角速度、rad/s）
  turb = 0;                                  // 水の乱れの強さ
  time = 0;
  sinceStir = 0;
  /** 升目ごとに並べた舞っている粒と、升目の (先頭, 数) */
  packed = new Float32Array(SNOW_LIST_W * SNOW_LIST_H * 4);
  cells = new Float32Array(SNOW_FBINS * SNOW_FBINS * 4);
  listLen = 0;
  flying = 0;
  // 升目の決め方（小球の座標）：視線の向き d に対し (d·e1, d·e2) / (d·ev) を升目の座標（−1〜1）にする
  e1: V3 = [1, 0, 0]; e2: V3 = [0, 1, 0]; ev: V3 = [0, 0, -1];
  private binOf = new Int32Array(SNOW_MAX * 4);   // 粒ごとの升目の範囲 x0, x1, y0, y1
  private fill = new Int32Array(SNOW_FBINS * SNOW_FBINS);

  constructor(n: number) { this.setCount(n); this.stir(1, [0, 0, 1], true); }

  setCount(n: number) {
    n = Math.max(0, Math.min(SNOW_MAX, Math.round(n)));
    for (let i = this.n; i < n; i++) {
      // 新しい粒は地面に積もった状態で足す
      const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * 0.85;
      const x = r * Math.cos(a), y = r * Math.sin(a);
      this.pos.set([x, y, topZ(x, y), Math.random()], i * 4);
      this.vel.set([0, 0, 0], i * 3);
      this.settle(i);
    }
    for (let i = n; i < this.n; i++) { if (this.settled[i]) this.unsettle(i); this.launching[i] = 0; }
    this.n = n;
  }

  /** (x, y, z) に置いた円が、積もっている粒（i 以外）と重なるなら、その粒の番号（なければ −1） */
  private overlap(x: number, y: number, z: number, i: number): number {
    const d2 = (2 * SNOW_SR * 0.98) ** 2;
    for (let j = 0; j < this.n; j++) {
      if (j === i || !this.settled[j]) continue;
      const q = j * 4, dx = this.pos[q] - x, dy = this.pos[q + 1] - y, dz = this.pos[q + 2] - z;
      if (dx * dx + dy * dy + dz * dz < d2) return j;
    }
    return -1;
  }
  /** 着地：今の位置（面の上）に置く。積もった粒と重なるなら、同じ面の上で隣の空いた所に移す */
  private settle(i: number) {
    const p = i * 4;
    let x = this.pos[p], y = this.pos[p + 1];
    const sid = surfaceId(x, y);
    let z = topZ(x, y);
    let hit = this.overlap(x, y, z, i);
    // 重なった粒の隣（中心どうしが円 2 つ分離れた所）を、向きを変えながら探す。だめなら一回り外へ
    for (let ring = 1; hit >= 0 && ring <= 3; ring++) {
      const q = hit * 4, cx = this.pos[q], cy = this.pos[q + 1];
      const a0 = Math.random() * Math.PI * 2;
      let found = false;
      for (let k = 0; k < 12; k++) {
        const a = a0 + k * Math.PI / 6, rr = 2 * SNOW_SR * ring;
        const nx = cx + rr * Math.cos(a), ny = cy + rr * Math.sin(a), nz = topZ(nx, ny);
        if (surfaceId(nx, ny) !== sid) continue;                       // 屋根から地面へ落とすなどはしない
        if (nx * nx + ny * ny + nz * nz > 0.95 * 0.95) continue;       // ガラスの外
        if (this.overlap(nx, ny, nz, i) >= 0) continue;
        x = nx; y = ny; z = nz; found = true; break;
      }
      if (found) hit = -1;
    }
    this.pos[p] = x; this.pos[p + 1] = y; this.pos[p + 2] = z;
    this.settled[i] = 1; this.sDirty = true;
  }
  private unsettle(i: number) { this.settled[i] = 0; this.sDirty = true; }

  /** 積もった粒を、上から見た x, y の升目に振り分ける（円の半径の分、升目の外側にも入れる） */
  binSettled() {
    const B = SNOW_BINS, cap = SNOW_LIST_W * SNOW_LIST_H, M = SNOW_SR * 1.2;
    const cnt = this.fill; cnt.fill(0);
    const toCell = (u: number) => Math.floor((u * 0.5 + 0.5) * B);
    for (let i = 0; i < this.n; i++) {
      if (!this.settled[i]) continue;
      const x = this.pos[i * 4], y = this.pos[i * 4 + 1];
      const x0 = Math.max(0, toCell(x - M)), x1 = Math.min(B - 1, toCell(x + M));
      const y0 = Math.max(0, toCell(y - M)), y1 = Math.min(B - 1, toCell(y + M));
      this.binOf.set([x0, x1, y0, y1], i * 4);
      for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) cnt[cy * B + cx]++;
    }
    let start = 0;
    for (let c = 0; c < B * B; c++) {
      const k = Math.min(cnt[c], cap - start);
      this.sCells[c * 4] = start; this.sCells[c * 4 + 1] = k;
      cnt[c] = start; start += k;
    }
    this.sLen = start;
    for (let i = 0; i < this.n; i++) {
      if (!this.settled[i]) continue;
      const [x0, x1, y0, y1] = this.binOf.subarray(i * 4, i * 4 + 4);
      for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
        const c = cy * B + cx, j = cnt[c];
        if (j >= this.sCells[c * 4] + this.sCells[c * 4 + 1]) continue;
        this.sPacked.set(this.pos.subarray(i * 4, i * 4 + 4), j * 4); cnt[c] = j + 1;
      }
    }
    this.sDirty = false;
  }

  /** 水の中（地面・屋根より上、ガラスの内側、高さ zMax まで）に均一にばらけた点 */
  private randTarget(zMax: number): V3 {
    for (let k = 0; k < 200; k++) {
      const x = (Math.random() * 2 - 1) * 0.92, y = (Math.random() * 2 - 1) * 0.92;
      const z = S.G + Math.random() * (zMax - S.G);
      if (x * x + y * y + z * z > 0.92 * 0.92) continue;
      if (z < topZ(x, y) + 0.04) continue;
      return [x, y, z];
    }
    return [0.5, 0, S.G + 0.1];
  }

  /**
   * 撹拌：強さ s（0〜1）の割合の粒を舞い上げる。舞い上がる高さの上限も s に応じる（軽く触れると地面近くで舞う）。
   * 粒ごとに水の中の目標の位置を選び、少しずつ時間をずらして、回り込みながらふわっと向かう。着いたら降り始める
   */
  stir(s: number, up: V3, all = false) {
    s = Math.max(0, Math.min(1, s));
    const zMax = S.G + (0.92 - S.G) * (0.25 + 0.75 * s);
    const dir = Math.random() < 0.5 ? -1 : 1;     // 渦の向き（1 回の撹拌ではそろえる）
    for (let k = 0; k < 3; k++) this.omega[k] += up[k] * 0.5 * s * dir;
    this.turb = Math.min(0.6, this.turb + 0.2 * s);
    for (let i = 0; i < this.n; i++) {
      if (!all && Math.random() > s) continue;
      if (this.settled[i]) this.unsettle(i);
      const p = i * 4;
      const x = this.pos[p], y = this.pos[p + 1], z = this.pos[p + 2];
      const [tx, ty, tz] = this.randTarget(zMax);
      const rs = Math.hypot(x, y), as = Math.atan2(y, x), rt = Math.hypot(tx, ty), at = Math.atan2(ty, tx);
      let da = at - as; da -= Math.round(da / (2 * Math.PI)) * 2 * Math.PI;
      da += dir * (0.4 + 0.9 * Math.random()) * s;   // 渦に巻かれて回り込む分
      const dist = Math.hypot(tx - x, ty - y, tz - z);
      this.l0.set([rs, as, z, rt], p);
      this.l1.set([da, tz, 0.9 + 0.8 * dist + 0.4 * Math.random(), 0], p);
      this.lt[i] = -Math.random() * 0.4;
      this.launching[i] = 1;
    }
    this.sinceStir = 0;
  }

  /** dt 秒進める。up は小球の座標での本当の上、fall は落ちる速さ（半径/秒）、eye は目の位置（小球の座標、中心からの距離は 1 より大） */
  step(dt: number, up: V3, fall: number, eye: V3 = [0, 0, 20]) {
    this.time += dt; this.sinceStir += dt;
    const t = this.time, om = this.omega, K = this.turb * 0.45;
    const relax = 1 - Math.exp(-dt / 0.25);
    for (let i = 0; i < this.n; i++) {
      if (this.settled[i]) continue;
      const p = i * 4, v = i * 3;
      if (this.launching[i]) {
        // 舞い上がる途中：出だしは速く、目標に近づくほどゆっくり（高さは少し早めに上がる）
        this.lt[i] += dt;
        if (this.lt[i] < 0) continue;
        const tau = Math.min(1, this.lt[i] / this.l1[p + 2]);
        const e = 1 - (1 - tau) ** 3, eh = 1 - (1 - tau) ** 4;
        const r = this.l0[p] + (this.l0[p + 3] - this.l0[p]) * e;
        const a = this.l0[p + 1] + this.l1[p] * e;
        const nx = r * Math.cos(a), ny = r * Math.sin(a), nz = this.l0[p + 2] + (this.l1[p + 1] - this.l0[p + 2]) * eh;
        // 速さも残しておく（着いたときに、降る動きへなめらかにつなぐ）
        const k = 1 / Math.max(dt, 1e-4);
        this.vel[v] = (nx - this.pos[p]) * k; this.vel[v + 1] = (ny - this.pos[p + 1]) * k; this.vel[v + 2] = (nz - this.pos[p + 2]) * k;
        this.pos[p] = nx; this.pos[p + 1] = ny; this.pos[p + 2] = nz;
        if (tau >= 1) this.launching[i] = 0;
        continue;
      }
      let x = this.pos[p], y = this.pos[p + 1], z = this.pos[p + 2];
      const seed = this.pos[p + 3];
      // 水の流れ：渦（ω × r）と乱れ。粒ごとに落ちる速さを少し変え、ゆらゆら揺らす
      const vt = fall * (0.65 + 0.7 * seed);
      const wob = 0.25 * fall;
      const ux = om[1] * z - om[2] * y + K * (Math.sin(2.7 * y + 1.3 * t) + Math.sin(3.1 * z - 0.7 * t + 1.0)) + wob * Math.sin(t * (1.5 + seed) + seed * 40);
      const uy = om[2] * x - om[0] * z + K * (Math.sin(2.9 * z + 1.1 * t + 2.0) + Math.sin(3.3 * x + 0.9 * t)) + wob * Math.cos(t * (1.3 + seed) + seed * 70);
      const uz = om[0] * y - om[1] * x + K * (Math.sin(2.5 * x - 1.2 * t + 4.0) + Math.sin(3.7 * y + 0.8 * t + 3.0));
      this.vel[v] += (ux - up[0] * vt - this.vel[v]) * relax;
      this.vel[v + 1] += (uy - up[1] * vt - this.vel[v + 1]) * relax;
      this.vel[v + 2] += (uz - up[2] * vt - this.vel[v + 2]) * relax;
      x += this.vel[v] * dt; y += this.vel[v + 1] * dt; z += this.vel[v + 2] * dt;
      // ガラスの内側に留める
      const r = Math.hypot(x, y, z), rm = 0.965;
      if (r > rm) {
        const nx = x / r, ny = y / r, nz = z / r;
        x = nx * rm; y = ny * rm; z = nz * rm;
        const vn = this.vel[v] * nx + this.vel[v + 1] * ny + this.vel[v + 2] * nz;
        if (vn > 0) { this.vel[v] -= vn * nx; this.vel[v + 1] -= vn * ny; this.vel[v + 2] -= vn * nz; }
      }
      // 地面・屋根・煙突の上に止まる。家の横にぶつかったら外へ押し出す
      const calm = this.turb < 0.3 || Math.random() < 0.15;
      if (z < S.G) {
        if (calm) { this.pos.set([x, y, S.G], p); this.settle(i); continue; }
        z = S.G + 0.005; this.vel[v + 2] = Math.abs(this.vel[v + 2]) * 0.3;
      } else if (inBody(x, y, z) || inRoof(x, y, z) || inChim(x, y, z)) {
        const top = topZ(x, y);
        if (top - z < 0.05 && calm) { this.pos.set([x, y, top], p); this.settle(i); continue; }
        // 近い側面へ押し出す
        const hx = inChim(x, y, z) ? (x > (S.cx0 + S.cx1) / 2 ? S.cx1 - x : x - S.cx0) : (inBody(x, y, z) ? S.bx : S.rx) - Math.abs(x);
        const hy = (inBody(x, y, z) ? S.by : S.ry) - Math.abs(y);
        if (hx < hy) { x += Math.sign(x || 1) * (hx + 0.005); this.vel[v] *= -0.2; }
        else { y += Math.sign(y || 1) * (hy + 0.005); this.vel[v + 1] *= -0.2; }
      }
      this.pos[p] = x; this.pos[p + 1] = y; this.pos[p + 2] = z;
    }
    // 渦と乱れは時間とともに静まる
    const dw = Math.exp(-dt / 3.0);
    om[0] *= dw; om[1] *= dw; om[2] *= dw;
    this.turb *= Math.exp(-dt / 2.5);
    this.binFlying(eye);
  }

  /** 舞っている粒を、目から見た向きの升目に振り分ける（数えてから並べる） */
  private binFlying(eye: V3) {
    const B = SNOW_FBINS, cap = SNOW_LIST_W * SNOW_LIST_H;
    const el = Math.max(1.05, Math.hypot(eye[0], eye[1], eye[2]));
    const v: V3 = [-eye[0] / el, -eye[1] / el, -eye[2] / el];   // 目から球の中心へ
    const a: V3 = Math.abs(v[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    let e1: V3 = [v[1] * a[2] - v[2] * a[1], v[2] * a[0] - v[0] * a[2], v[0] * a[1] - v[1] * a[0]];
    const l1 = Math.hypot(e1[0], e1[1], e1[2]); e1 = [e1[0] / l1, e1[1] / l1, e1[2] / l1];
    const e2: V3 = [v[1] * e1[2] - v[2] * e1[1], v[2] * e1[0] - v[0] * e1[2], v[0] * e1[1] - v[1] * e1[0]];
    // 球が見える向きの範囲（中心からの傾きの正接）で −1〜1 にそろえる
    const tmax = 1.02 / Math.sqrt(el * el - 1);
    this.e1 = [e1[0] / tmax, e1[1] / tmax, e1[2] / tmax]; this.e2 = [e2[0] / tmax, e2[1] / tmax, e2[2] / tmax]; this.ev = v;
    const cnt = this.fill; cnt.fill(0);
    const toCell = (u: number) => Math.floor((u * 0.5 + 0.5) * B);
    let m = 0;
    for (let i = 0; i < this.n; i++) {
      if (this.settled[i]) continue;
      // 目から粒へ
      const p = i * 4, x = this.pos[p] - eye[0], y = this.pos[p + 1] - eye[1], z = this.pos[p + 2] - eye[2];
      const dep = Math.max(1e-3, x * v[0] + y * v[1] + z * v[2]);
      const k = 1 / (dep * tmax);
      const u = (x * e1[0] + y * e1[1] + z * e1[2]) * k, w = (x * e2[0] + y * e2[1] + z * e2[2]) * k;
      // 視線から粒までの距離が FLAKE_REACH 以内になる向きの範囲（少し広めに、目からの距離で補う）
      const mg = FLAKE_REACH * k * Math.hypot(x, y, z) / dep;
      const x0 = Math.max(0, toCell(u - mg)), x1 = Math.min(B - 1, toCell(u + mg));
      const y0 = Math.max(0, toCell(w - mg)), y1 = Math.min(B - 1, toCell(w + mg));
      this.binOf.set([x0, x1, y0, y1], i * 4);
      for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) cnt[cy * B + cx]++;
      m++;
    }
    this.flying = m;
    // 先頭の位置（入りきらない分は捨てる）
    let start = 0;
    for (let c = 0; c < B * B; c++) {
      const k = Math.min(cnt[c], cap - start);
      this.cells[c * 4] = start; this.cells[c * 4 + 1] = k;
      cnt[c] = start; start += k;
    }
    this.listLen = start;
    for (let i = 0; i < this.n; i++) {
      if (this.settled[i]) continue;
      const [x0, x1, y0, y1] = this.binOf.subarray(i * 4, i * 4 + 4);
      for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
        const c = cy * B + cx, j = cnt[c];
        if (j >= this.cells[c * 4] + this.cells[c * 4 + 1]) continue;
        this.packed.set(this.pos.subarray(i * 4, i * 4 + 4), j * 4); cnt[c] = j + 1;
      }
    }
  }

}

// ---------- シェーダ（sphereScene.ts に埋め込む） ----------
const f = (v: number) => v.toFixed(4);
export const SNOW_GLSL = `
uniform highp sampler2D uSnowP;                       // 升目ごとに並べた舞っている雪の粒（x, y, z, 乱数）
uniform highp sampler2D uSnowCell;                    // 升目の (先頭, 数)
uniform vec3 uSnowE1, uSnowE2, uSnowEV;               // 目から見た向きの升目を決める軸（小球の座標）
uniform highp sampler2D uSnowS, uSnowSCell;            // 上から見た升目ごとに並べた積もった粒（x, y, z, 乱数）と、升目の (先頭, 数)
uniform float uTime;
const float SG = ${f(S.G)};
// 凸な立体（平面 dot(n, p) ≤ c の積）を 1 枚ずつ切る
void clipP(vec3 q, vec3 d, vec3 n, float c, inout float tn, inout float tf, inout vec3 nn){
  float dn = dot(n, d), dist = c - dot(n, q);
  if (abs(dn) < 1e-7) { if (dist < 0.0) tn = 1e9; return; }
  float s = dist / dn;
  if (dn < 0.0) { if (s > tn) { tn = s; nn = n; } } else tf = min(tf, s);
}
void boxClip(vec3 q, vec3 d, vec3 lo, vec3 hi, inout float tn, inout float tf, inout vec3 nn){
  clipP(q, d, vec3(1, 0, 0), hi.x, tn, tf, nn); clipP(q, d, vec3(-1, 0, 0), -lo.x, tn, tf, nn);
  clipP(q, d, vec3(0, 1, 0), hi.y, tn, tf, nn); clipP(q, d, vec3(0, -1, 0), -lo.y, tn, tf, nn);
  clipP(q, d, vec3(0, 0, 1), hi.z, tn, tf, nn); clipP(q, d, vec3(0, 0, -1), -lo.z, tn, tf, nn);
}
// 家との交差：一番近い t、法線、部位（1 壁、2 屋根、3 煙突）
int houseHit(vec3 q, vec3 d, out float tBest, out vec3 nBest){
  tBest = 1e9; int id = 0;
  float tn = -1e9, tf = 1e9; vec3 nn = vec3(0.0);
  boxClip(q, d, vec3(${f(-S.bx)}, ${f(-S.by)}, SG - 0.01), vec3(${f(S.bx)}, ${f(S.by)}, ${f(S.bTop)}), tn, tf, nn);
  if (tn < tf && tn > 0.0 && tn < tBest) { tBest = tn; nBest = nn; id = 1; }
  tn = -1e9; tf = 1e9;
  boxClip(q, d, vec3(${f(-S.rx)}, ${f(-S.ry)}, ${f(S.rBot)}), vec3(${f(S.rx)}, ${f(S.ry)}, 1.0), tn, tf, nn);
  float k = inversesqrt(1.0 + ${f(S.slope * S.slope)});
  clipP(q, d, vec3(0.0, ${f(S.slope)}, 1.0) * k, ${f(S.ridge)} * k, tn, tf, nn);
  clipP(q, d, vec3(0.0, ${f(-S.slope)}, 1.0) * k, ${f(S.ridge)} * k, tn, tf, nn);
  if (tn < tf && tn > 0.0 && tn < tBest) { tBest = tn; nBest = nn; id = 2; }
  tn = -1e9; tf = 1e9;
  boxClip(q, d, vec3(${f(S.cx0)}, ${f(S.cy0)}, ${f(S.cBot)}), vec3(${f(S.cx1)}, ${f(S.cy1)}, ${f(S.cTop)}), tn, tf, nn);
  if (tn < tf && tn > 0.0 && tn < tBest) { tBest = tn; nBest = nn; id = 3; }
  return id;
}
// 面の上の点 p に積もった粒の円がかかる度合い（0〜1）と、その粒の乱数。aa は 1 画素の大きさ（縁のぼかし）
float settledAt(vec3 p, float aa, out float sd){
  ivec2 cc = clamp(ivec2(floor((p.xy * 0.5 + 0.5) * ${SNOW_BINS}.0)), ivec2(0), ivec2(${SNOW_BINS - 1}));
  vec4 cell = texelFetch(uSnowSCell, cc, 0);
  int i0 = int(cell.x + 0.5), nC = int(cell.y + 0.5);
  float best = 0.0; sd = 0.0;
  for (int k = 0; k < ${SNOW_MAX}; k++) {
    if (k >= nC) break;
    int i = i0 + k;
    vec4 P = texelFetch(uSnowS, ivec2(i % ${SNOW_LIST_W}, i / ${SNOW_LIST_W}), 0);
    float c = 1.0 - smoothstep(${f(SNOW_SR)} - aa, ${f(SNOW_SR)} + aa, length(P.xyz - p));
    if (c > best) { best = c; sd = P.w; }
  }
  return best;
}
// 積もった雪の色：着地した粒ごとに、舞っているときと同じ周期で（少し強めに）瞬く
// lam は影を含めた光の当たり具合、spc は照り。影の中では瞬きも弱める
vec3 snowCol(float sd, float lam, float spc, float lit){
  float tw = pow(0.5 + 0.5 * sin(uTime * (2.0 + 3.0 * sd) + sd * 80.0), 12.0);
  vec3 c = sd > 0.88 ? vec3(1.0, 0.86, 0.55) : vec3(0.93, 0.95, 1.0);
  return c * (0.3 + 0.75 * lam) + vec3(spc) + c * tw * 1.8 * (0.35 + 0.65 * lit);
}
// 点 p（法線 n）に家と煙突が落とす影の濃さ（0〜1）。光の向きを少しずつずらした 5 本の線で調べて縁をぼかし、
// 水の中で散った光が回り込むので、影の中も真っ暗にはしない
float houseShadow(vec3 p, vec3 n, vec3 L){
  if (dot(n, L) <= 0.0) return 0.0;      // 光に背を向けた面は、影ではなく陰
  vec3 u = normalize(cross(L, abs(L.z) < 0.9 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0)));
  vec3 v = cross(L, u);
  float hits = 0.0, t; vec3 nn;
  vec3 o = p + n * 0.003;
  for (int k = 0; k < 5; k++) {
    vec2 j = k == 0 ? vec2(0.0) : vec2(k == 1 ? 1.0 : k == 2 ? -1.0 : 0.0, k == 3 ? 1.0 : k == 4 ? -1.0 : 0.0);
    if (houseHit(o, normalize(L + (u * j.x + v * j.y) * 0.09), t, nn) > 0) hits += 1.0;
  }
  return hits / 5.0 * 0.72;
}
// 回り込む光（水の中で散った光と、雪の地面からの照り返し）：上を向いた面ほど明るい
float ambientAt(vec3 n){ return 0.26 + 0.06 * n.z + 0.05 * (1.0 - abs(n.z)); }
// 光の巻き込み：光に対して横を向いた面も、なだらかに少し照らす
float wrapLam(vec3 n, vec3 L){ return max((dot(n, L) + 0.25) / 1.25, 0.0); }
// 家の壁の模様：窓（暖かい色で光る）と扉。p は壁の上の点、n は壁の法線
vec3 wallCol(vec3 p, vec3 n, out float glow){
  glow = 0.0;
  vec3 c = vec3(0.60, 0.20, 0.15);
  float zz = p.z - SG;
  if (abs(n.y) > 0.5) {
    // 長い面：窓 2 つ、手前（−y）は真ん中に扉
    float ax = abs(p.x);
    if (abs(ax - 0.15) < 0.045 && abs(zz - 0.18) < 0.045) glow = 1.0;
    if (n.y < 0.0 && ax < 0.045 && zz < 0.17) c = vec3(0.28, 0.16, 0.10);
  } else if (abs(n.x) > 0.5) {
    if (abs(p.y) < 0.05 && abs(zz - 0.16) < 0.05) glow = 1.0;
  }
  // 窓枠
  if (glow > 0.0) {
    vec2 w = abs(n.y) > 0.5 ? vec2(abs(abs(p.x) - 0.15), abs(zz - 0.18)) : vec2(abs(p.y), abs(zz - 0.16));
    if (min(w.x, w.y) < 0.006) { glow = 0.0; c = vec3(0.9, 0.88, 0.8); }
  }
  return c;
}
vec3 snowRender(vec3 ro, vec3 rd, vec3 L, vec3 V){
  vec3 C = vec3(0.0, 0.0, uCz);
  vec2 hs = hitSphere(ro, rd, C, uR);
  vec3 Wp = ro + rd * max(hs.y, 0.0);
  vec3 col = Wp.z > uZb + 0.01 ? vec3(0.01, 0.012, 0.02) : wallShade(Wp, L);
  float R = uInnerR;
  // 粒の大きさの下限（画面の 1 画素ぶん）
  vec3 qr = vec3(dot(ro - C, uBx), dot(ro - C, uBy), dot(ro - C, uBz)) / R;
  float pix = length(fwidth(qr)) * 0.9;
  vec2 hb = hitSphere(ro, rd, C, R);
  if (hb.x <= 0.0) return col;
  // 小球の座標
  vec3 q = vec3(dot(ro - C, uBx), dot(ro - C, uBy), dot(ro - C, uBz)) / R;
  vec3 d = vec3(dot(rd, uBx), dot(rd, uBy), dot(rd, uBz));
  vec3 Ll = vec3(dot(L, uBx), dot(L, uBy), dot(L, uBz));
  vec3 Vl = -d;
  float s0 = hb.x / R, s1 = hb.y / R;
  vec3 pIn = q + d * s0;
  vec3 inner = col * vec3(0.86, 0.92, 1.0);   // 水を通して見える奥
  float sEnd = s1;
  if (pIn.z < SG) {
    // 底の土台（地面より下）はガラス越しに見える土の塊
    vec3 nb = normalize(pIn);
    inner = vec3(0.17, 0.20, 0.17) * (0.3 + 0.7 * max(dot(nb, Ll), 0.0));
    sEnd = s0;
  } else {
    float th; vec3 nh;
    int id = houseHit(q, d, th, nh);
    float tg = d.z < 0.0 ? (SG - q.z) / d.z : 1e9;
    if (id > 0 && th < s1 && th < tg) {
      vec3 p = q + d * th;
      // 光の当たり具合：向き（陰）と、ほかの部分が落とす影（軒が壁に、煙突が屋根に）
      float lit = 1.0 - houseShadow(p, nh, Ll);
      float lam = wrapLam(nh, Ll) * lit;
      vec3 c; float glow = 0.0;
      if (id == 1) c = wallCol(p, nh, glow);
      else if (id == 2) c = abs(nh.x) > 0.5 ? vec3(0.52, 0.18, 0.13) : vec3(0.22, 0.20, 0.23);
      else c = vec3(0.55, 0.30, 0.22);
      vec3 sh = c * (ambientAt(nh) + 0.8 * lam);
      if (nh.z > 0.3) {
        float sd; float cv = settledAt(p, pix * 0.7, sd);
        float spc = pow(max(dot(nh, normalize(Ll + Vl)), 0.0), 40.0) * 0.35 * lit;
        sh = mix(sh, snowCol(sd, lam, spc, lit), cv);
      }
      inner = sh + vec3(1.0, 0.72, 0.35) * glow * 1.1;
      sEnd = th;
    } else if (tg < s1) {
      vec3 p = q + d * tg;
      // 地面：家の影に入る所は暗く。光の来る側ほど明るく（部屋の照明に近い側）、視線と光の向きで照りを付ける
      vec3 nG = vec3(0.0, 0.0, 1.0);
      float lit = 1.0 - houseShadow(p, nG, Ll);
      float side = 1.0 + 0.35 * dot(p.xy, Ll.xy);
      float lam = max(Ll.z, 0.0) * lit * side;
      // 家の灯りが地面を照らす
      float near = exp(-pow(max(length(max(abs(p.xy) - vec2(${f(S.bx)}, ${f(S.by)}), 0.0)), 0.0) / 0.12, 2.0));
      float hl = max(dot(nG, normalize(Ll + Vl)), 0.0);
      vec3 g = vec3(0.20, 0.26, 0.21) * (ambientAt(nG) + 0.8 * lam) + vec3(0.05, 0.06, 0.05) * pow(hl, 12.0) * lit;
      float sd; float cv = settledAt(p, pix * 0.7, sd);
      g = mix(g, snowCol(sd, lam, pow(hl, 40.0) * 0.35 * lit, lit), cv);
      inner = g + vec3(1.0, 0.7, 0.35) * near * 0.12;
      sEnd = tg;
    }
  }
  col = inner;
  // 舞っている雪：視線のそばを通る粒を、手前にあるものだけ光らせる
  vec3 acc = vec3(0.0);
  // 視線（目から出る）の向きで升目を決める
  vec2 key = vec2(dot(d, uSnowE1), dot(d, uSnowE2)) / max(dot(d, uSnowEV), 1e-4);
  ivec2 cc = clamp(ivec2(floor((key * 0.5 + 0.5) * ${SNOW_FBINS}.0)), ivec2(0), ivec2(${SNOW_FBINS - 1}));
  vec4 cell = texelFetch(uSnowCell, cc, 0);
  int i0 = int(cell.x + 0.5), nC = int(cell.y + 0.5);
  for (int k = 0; k < ${SNOW_MAX}; k++) {
    if (k >= nC) break;
    int i = i0 + k;
    vec4 P = texelFetch(uSnowP, ivec2(i % ${SNOW_LIST_W}, i / ${SNOW_LIST_W}), 0);
    vec3 w = P.xyz - q;
    float t = dot(w, d);
    if (t < s0 || t > sEnd) continue;
    float d2 = dot(w, w) - t * t;
    float r = max(0.012 + 0.008 * P.w, pix);
    if (d2 > r * r * 6.0) continue;
    float a = exp(-d2 / (r * r)) * min(1.0, (0.012 + 0.008 * P.w) / r * 1.6);
    float tw = pow(0.5 + 0.5 * sin(uTime * (2.0 + 3.0 * P.w) + P.w * 80.0), 12.0);
    vec3 c = P.w > 0.88 ? vec3(1.0, 0.86, 0.55) : vec3(0.92, 0.95, 1.0);
    acc += c * a * (0.6 + 2.2 * tw);
  }
  col += acc;
  // 手前のガラス：照りと縁
  vec3 nF = normalize(ro + rd * hb.x - C);
  col += pow(max(dot(nF, normalize(L + V)), 0.0), 140.0) * 0.7;
  col += pow(1.0 - max(dot(nF, V), 0.0), 4.0) * 0.15;
  return col;
}
`;
