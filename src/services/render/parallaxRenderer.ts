/**
 * Renderizador de paralaje 3D (WebGL2).
 *
 * A partir de la foto y su mapa de profundidad, simula una cámara que se mueve
 * en 3D: los planos cercanos se desplazan y crecen más que el fondo, con
 * oclusión correcta mediante raymarching sobre el mapa de profundidad.
 */
import type { DepthMap } from '../ai/depthClient';

export interface CameraState {
  /** Zoom global (≥ 1 para no mostrar bordes). */
  zoom: number;
  /** Dolly: cuánto crecen los planos cercanos respecto al fondo. */
  dolly: number;
  /** Traslación de cámara (fracción de la imagen) — paralaje lateral. */
  tx: number;
  ty: number;
}

export interface SceneEffects {
  focus: number; // profundidad que permanece fija (0 lejos … 1 cerca)
  wind: number; // amplitud de ondulación en bordes (cabello, hojas)
  breathe: number; // micro-escala del primer plano
  warmth: number; // 0..1 grado cálido
  time: number; // segundos
}

const VERT = /* glsl */ `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  vUv.y = 1.0 - vUv.y;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const FRAG = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;

uniform sampler2D uImage;
uniform sampler2D uDepth;
uniform vec2 uDepthTexel;
uniform float uZoom;
uniform float uDolly;
uniform vec2 uShift;
uniform float uFocus;
uniform float uWind;
uniform float uBreathe;
uniform float uWarmth;
uniform float uTime;

const int STEPS = 48;
const vec2 C = vec2(0.5);

float depthAt(vec2 uv) { return texture(uDepth, uv).r; }

// Escala que sufre un punto a profundidad d (planos cercanos crecen más).
float scaleFor(float d) {
  float near = smoothstep(uFocus, 1.0, d);
  return uZoom * (1.0 + uDolly * (d - uFocus)) * (1.0 + uBreathe * near);
}

// Proyección inversa: dado un píxel de pantalla y una profundidad supuesta,
// ¿de qué punto de la foto proviene?
vec2 sourceFor(vec2 screen, float d) {
  return C + (screen - C - uShift * (d - uFocus)) / scaleFor(d);
}

vec2 windOffset(vec2 uv) {
  if (uWind <= 0.0) return vec2(0.0);
  float dx = depthAt(uv + vec2(uDepthTexel.x * 3.0, 0.0)) - depthAt(uv - vec2(uDepthTexel.x * 3.0, 0.0));
  float dy = depthAt(uv + vec2(0.0, uDepthTexel.y * 3.0)) - depthAt(uv - vec2(0.0, uDepthTexel.y * 3.0));
  float edge = clamp(length(vec2(dx, dy)) * 6.0, 0.0, 1.0);
  float d = depthAt(uv);
  float wave = sin(uv.y * 38.0 + uTime * 3.1) * 0.6 + sin(uv.y * 71.0 - uTime * 4.7 + uv.x * 9.0) * 0.4;
  float gust = 0.6 + 0.4 * sin(uTime * 1.3);
  // Más movimiento en siluetas y algo en el fondo lejano (follaje, cielo).
  float mask = edge + (1.0 - d) * 0.25;
  return vec2(wave * gust * uWind * mask, wave * 0.25 * uWind * mask);
}

void main() {
  vec2 screen = vUv;

  // Raymarching del plano más cercano al más lejano: el primer punto cuya
  // profundidad real alcanza la profundidad del rayo es la superficie visible.
  float prevD = 1.0;
  vec2 hit = sourceFor(screen, uFocus);
  bool found = false;
  for (int i = 0; i <= STEPS; i++) {
    float d = 1.0 - float(i) / float(STEPS);
    vec2 src = sourceFor(screen, d);
    if (depthAt(src) >= d) {
      // Refinamiento binario entre el paso anterior y este.
      float lo = d, hi = prevD;
      for (int j = 0; j < 5; j++) {
        float mid = 0.5 * (lo + hi);
        if (depthAt(sourceFor(screen, mid)) >= mid) lo = mid; else hi = mid;
      }
      hit = sourceFor(screen, lo);
      found = true;
      break;
    }
    prevD = d;
  }
  if (!found) hit = sourceFor(screen, 0.0);

  hit += windOffset(hit);
  hit = clamp(hit, vec2(0.001), vec2(0.999));
  vec3 col = texture(uImage, hit).rgb;

  // Grado cálido mate (soft-light aproximado) y viñeta suave.
  vec3 warm = vec3(0.898, 0.663, 0.231);
  vec3 soft = mix(2.0 * col * warm + col * col * (1.0 - 2.0 * warm),
                  sqrt(col) * (2.0 * warm - 1.0) + 2.0 * col * (1.0 - warm),
                  step(0.5, warm));
  col = mix(col, soft, uWarmth);
  float v = smoothstep(0.85, 0.25, length(vUv - C));
  col *= mix(0.78, 1.0, v);

  outColor = vec4(col, 1.0);
}`;

/* ---------------------- preprocesado del mapa de profundidad ---------------------- */

/** Máximo (dilatación) separable con ventana deslizante simple. */
function maxFilter(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let m = -Infinity;
      for (let k = Math.max(0, x - r), e = Math.min(w - 1, x + r); k <= e; k++) m = Math.max(m, src[row + k]);
      tmp[row + x] = m;
    }
  }
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      let m = -Infinity;
      for (let k = Math.max(0, y - r), e = Math.min(h - 1, y + r); k <= e; k++) m = Math.max(m, tmp[k * w + x]);
      out[y * w + x] = m;
    }
  }
  return out;
}

/** Desenfoque de caja O(n) por ejes; tres pasadas ≈ gaussiano. */
function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const pass = (from: Float32Array, to: Float32Array, len: number, lines: number, idx: (line: number, i: number) => number) => {
    for (let l = 0; l < lines; l++) {
      let acc = 0;
      for (let k = -r; k <= r; k++) acc += from[idx(l, Math.min(len - 1, Math.max(0, k)))];
      for (let i = 0; i < len; i++) {
        to[idx(l, i)] = acc / (2 * r + 1);
        acc += from[idx(l, Math.min(len - 1, i + r + 1))] - from[idx(l, Math.max(0, i - r))];
      }
    }
  };
  pass(src, tmp, w, h, (y, x) => y * w + x);
  pass(tmp, out, h, w, (x, y) => y * w + x);
  return out;
}

function percentiles(data: Float32Array, qs: number[]): number[] {
  const step = Math.max(1, Math.floor(data.length / 20000));
  const sample: number[] = [];
  for (let i = 0; i < data.length; i += step) sample.push(data[i]);
  sample.sort((a, b) => a - b);
  return qs.map((q) => sample[Math.min(sample.length - 1, Math.floor(q * sample.length))]);
}

/**
 * Prepara el mapa para el render:
 *  1. Normaliza con percentiles (ignora valores extremos) a 0..1.
 *  2. Dilata un poco el primer plano: la silueta arrastra un borde de fondo
 *     en lugar de "romperse" contra él.
 *  3. Suaviza fuerte (≈ gaussiano): elimina el ruido de texturas finas
 *     (brillos, pelo) que con la cámara en movimiento se ve como arrugas.
 */
export function prepareDepth(depth: DepthMap): DepthMap {
  const { width: w, height: h } = depth;
  const [lo, hi] = percentiles(depth.data, [0.02, 0.98]);
  const range = Math.max(1e-6, hi - lo);
  let d: Float32Array = new Float32Array(depth.data.length);
  for (let i = 0; i < d.length; i++) d[i] = Math.min(1, Math.max(0, (depth.data[i] - lo) / range));

  const size = Math.max(w, h);
  d = maxFilter(d, w, h, Math.max(1, Math.round(size / 160)));
  const r = Math.max(2, Math.round(size / 90));
  for (let i = 0; i < 3; i++) d = boxBlur(d, w, h, r);
  return { data: d, width: w, height: h };
}

/** Percentil de un mapa ya normalizado (0..1). */
export function depthPercentile(depth: DepthMap, q: number): number {
  return percentiles(depth.data, [q])[0];
}

/* ------------------------------------ renderer ------------------------------------ */

export class ParallaxRenderer {
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private textures: WebGLTexture[] = [];
  private uniforms: Record<string, WebGLUniformLocation | null> = {};

  static isSupported(): boolean {
    try {
      return !!document.createElement('canvas').getContext('webgl2');
    } catch {
      return false;
    }
  }

  constructor(
    readonly canvas: HTMLCanvasElement,
    image: TexImageSource,
    depth: DepthMap,
  ) {
    const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true, alpha: false });
    if (!gl) throw new Error('WebGL2 no disponible');
    this.gl = gl;
    this.program = this.createProgram(VERT, FRAG);
    gl.useProgram(this.program);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(this.program, 'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    for (const name of ['uImage', 'uDepth', 'uDepthTexel', 'uZoom', 'uDolly', 'uShift', 'uFocus', 'uWind', 'uBreathe', 'uWarmth', 'uTime']) {
      this.uniforms[name] = gl.getUniformLocation(this.program, name);
    }

    // Foto
    gl.activeTexture(gl.TEXTURE0);
    this.textures.push(this.createTexture());
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.uniform1i(this.uniforms.uImage, 0);

    // Profundidad
    gl.activeTexture(gl.TEXTURE1);
    this.textures.push(this.createTexture());
    // R16F: profundidad continua (filtrable en WebGL2), sin escalones de 8 bits.
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, depth.width, depth.height, 0, gl.RED, gl.FLOAT, depth.data);
    gl.uniform1i(this.uniforms.uDepth, 1);
    gl.uniform2f(this.uniforms.uDepthTexel, 1 / depth.width, 1 / depth.height);

    gl.viewport(0, 0, canvas.width, canvas.height);
  }

  render(cam: CameraState, fx: SceneEffects) {
    const { gl, uniforms: u } = this;
    gl.uniform1f(u.uZoom, cam.zoom);
    gl.uniform1f(u.uDolly, cam.dolly);
    gl.uniform2f(u.uShift, cam.tx, cam.ty);
    gl.uniform1f(u.uFocus, fx.focus);
    gl.uniform1f(u.uWind, fx.wind);
    gl.uniform1f(u.uBreathe, fx.breathe);
    gl.uniform1f(u.uWarmth, fx.warmth);
    gl.uniform1f(u.uTime, fx.time);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  dispose() {
    const { gl } = this;
    this.textures.forEach((t) => gl.deleteTexture(t));
    gl.deleteProgram(this.program);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }

  private createTexture() {
    const { gl } = this;
    const tex = gl.createTexture();
    if (!tex) throw new Error('No se pudo crear la textura');
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  private createProgram(vs: string, fs: string) {
    const { gl } = this;
    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        throw new Error(`Shader: ${gl.getShaderInfoLog(sh)}`);
      }
      return sh;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, compile(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`Program: ${gl.getProgramInfoLog(p)}`);
    return p;
  }
}
