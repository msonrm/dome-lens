// 動画の書き出し
//
// 1 コマずつ画面外の描画先（正方形）に描き、画素を読み出して H.264 に符号化し、MP4 にまとめる。
// 符号化は WebCodecs、MP4 へのまとめは Mediabunny を使う。

import { Output, Mp4OutputFormat, BufferTarget, VideoSampleSource, VideoSample, canEncodeVideo, QUALITY_HIGH } from "mediabunny";

/** この端末で n×n の H.264 を符号化できるか。できなければ理由の文 */
export async function mp4Unsupported(n: number): Promise<string | null> {
  if (typeof VideoEncoder === "undefined") return "このブラウザは動画の符号化（WebCodecs）に対応していません。";
  try {
    if (!(await canEncodeVideo("avc", { width: n, height: n }))) return `この端末では ${n}×${n} の H.264 を符号化できません。`;
  } catch (e) {
    return "動画の符号化を確かめられませんでした：" + (e instanceof Error ? e.message : String(e));
  }
  return null;
}

/** 正方形の描画先。縁がぎざぎざにならないよう多重サンプルで描き、別の描画先へ解決してから読み出す */
export class FrameTarget {
  readonly fbo: WebGLFramebuffer;
  private msRb: WebGLRenderbuffer;
  private outFbo: WebGLFramebuffer;
  private outRb: WebGLRenderbuffer;
  private buf: Uint8Array;
  readonly pixels: Uint8Array;

  constructor(private gl: WebGL2RenderingContext, readonly w: number, readonly h: number) {
    const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES) as number);
    this.msRb = gl.createRenderbuffer()!;
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.msRb);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, w, h);
    this.fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, this.msRb);
    this.outRb = gl.createRenderbuffer()!;
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.outRb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, w, h);
    this.outFbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.outFbo);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, this.outRb);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    this.buf = new Uint8Array(w * h * 4);
    this.pixels = new Uint8Array(w * h * 4);
  }

  /** 描いた画像を読み出す（WebGL は下の行から並ぶので、上下を入れ替えて pixels に入れる） */
  read(): Uint8Array {
    const gl = this.gl, { w, h } = this;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.fbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.outFbo);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.outFbo);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, this.buf);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const row = w * 4;
    for (let y = 0; y < h; y++) this.pixels.set(this.buf.subarray((h - 1 - y) * row, (h - y) * row), y * row);
    return this.pixels;
  }

  dispose() {
    const gl = this.gl;
    gl.deleteFramebuffer(this.fbo); gl.deleteFramebuffer(this.outFbo);
    gl.deleteRenderbuffer(this.msRb); gl.deleteRenderbuffer(this.outRb);
  }
}

/** コマを順に受け取って MP4 にまとめる */
export class Mp4Writer {
  private constructor(private out: Output, private target: BufferTarget, private src: VideoSampleSource,
                      private n: number, private fps: number) {}

  static async create(n: number, fps: number): Promise<Mp4Writer> {
    const target = new BufferTarget();
    // fastStart：目次（moov）を先頭に置く。読み込みながら再生する機器でも扱いやすい
    const out = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target });
    const src = new VideoSampleSource({ codec: "avc", bitrate: QUALITY_HIGH, keyFrameInterval: 2 });
    out.addVideoTrack(src, { frameRate: fps });
    await out.start();
    return new Mp4Writer(out, target, src, n, fps);
  }

  /** i 番目のコマ（RGBA、上の行から） */
  async add(rgba: Uint8Array, i: number) {
    const s = new VideoSample(rgba, {
      format: "RGBA", codedWidth: this.n, codedHeight: this.n, timestamp: i / this.fps, duration: 1 / this.fps,
    });
    try { await this.src.add(s); } finally { s.close(); }
  }

  async finish(): Promise<Blob> {
    await this.out.finalize();
    return new Blob([this.target.buffer!], { type: "video/mp4" });
  }

  async cancel() { await this.out.cancel(); }
}
