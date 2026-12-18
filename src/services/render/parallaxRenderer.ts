/**
 * Renderizador de capas 2.5D (WebGL2).
 *
 * Compone dos capas rígidas: el fondo (con el hueco del sujeto rellenado) y
 * el sujeto recortado con su máscara. Cada capa solo se escala y desplaza
 * como un bloque, así que la imagen nunca se deforma ni "ondula": el efecto
 * 3D viene de que el sujeto se mueve distinto que el fondo (paralaje).
 */
import type { SceneLayers } from './layers';

export interface CameraState {
  /** Zoom del fondo (≥ 1 para no mostrar bordes). */
  zoom: number;
  /** Cuánto más crece el sujeto que el fondo (acercamiento 3D). */
  dolly: number;
  /** Traslación de cámara (fracción de la imagen) — paralaje lateral. */
  tx: number;
  ty: number;
}

export interface SceneEffects {
  /** Balanceo lento y rígido del fondo (viento), en fracción de imagen. */
  sway: [number, number];
  /** Micro-escala del sujeto (respiración). */
  breathe: number;
  /** 0..1 grado cálido. */
  warmth: number;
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
uniform sampler2D uBg;
uniform sampler2D uMask;
uniform vec2 uCenter;     // centro del sujeto
uniform float uBgScale;
uniform float uFgScale;
uniform vec2 uBgShift;
uniform vec2 uFgShift;
uniform float uWarmth;

vec2 safe(vec2 uv) { return clamp(uv, vec2(0.0005), vec2(0.9995)); }

void main() {
  // Transformaciones rígidas (escala + traslación) por capa.
  vec2 bgUv = vec2(0.5) + (vUv - vec2(0.5) - uBgShift) / uBgScale;
  vec2 fgUv = uCenter + (vUv - uCenter - uFgShift) / uFgScale;

  vec3 bg = texture(uBg, safe(bgUv)).rgb;
  vec3 fg = texture(uImage, safe(fgUv)).rgb;
  float inside = step(0.0, fgUv.x) * step(fgUv.x, 1.0) * step(0.0, fgUv.y) * step(fgUv.y, 1.0);
  float a = texture(uMask, safe(fgUv)).r * inside;
  vec3 col = mix(bg, fg, a);

  // Grado cálido mate (soft-light aproximado) y viñeta suave.
  vec3 warm = vec3(0.898, 0.663, 0.231);
  vec3 soft = mix(2.0 * col * warm + col * col * (1.0 - 2.0 * warm),
                  sqrt(col) * (2.0 * warm - 1.0) + 2.0 * col * (1.0 - warm),
                  step(0.5, warm));
  col = mix(col, soft, uWarmth);
  float v = smoothstep(0.85, 0.25, length(vUv - vec2(0.5)));
  col *= mix(0.8, 1.0, v);
  outColor = vec4(col, 1.0);
}`;

export class ParallaxRenderer {
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private textures: WebGLTexture[] = [];
  private u: Record<string, WebGLUniformLocation | null> = {};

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
    layers: SceneLayers,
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

    for (const n of ['uImage', 'uBg', 'uMask', 'uCenter', 'uBgScale', 'uFgScale', 'uBgShift', 'uFgShift', 'uWarmth']) {
      this.u[n] = gl.getUniformLocation(this.program, n);
    }

    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.activeTexture(gl.TEXTURE0);
    this.textures.push(this.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.uniform1i(this.u.uImage, 0);

    gl.activeTexture(gl.TEXTURE1);
    this.textures.push(this.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, layers.background);
    gl.uniform1i(this.u.uBg, 1);

    gl.activeTexture(gl.TEXTURE2);
    this.textures.push(this.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, layers.maskWidth, layers.maskHeight, 0, gl.RED, gl.FLOAT, layers.mask);
    gl.uniform1i(this.u.uMask, 2);

    gl.uniform2f(this.u.uCenter, layers.center[0], layers.center[1]);
    gl.viewport(0, 0, canvas.width, canvas.height);
  }

  render(cam: CameraState, fx: SceneEffects) {
    const { gl, u } = this;
    // El fondo se mueve en sentido opuesto y menos que el sujeto: paralaje.
    gl.uniform1f(u.uBgScale, cam.zoom);
    gl.uniform1f(u.uFgScale, cam.zoom * (1 + cam.dolly) * (1 + fx.breathe));
    gl.uniform2f(u.uBgShift, -cam.tx * 0.45 + fx.sway[0], -cam.ty * 0.45 + fx.sway[1]);
    gl.uniform2f(u.uFgShift, cam.tx * 0.55, cam.ty * 0.55);
    gl.uniform1f(u.uWarmth, fx.warmth);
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
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(`Shader: ${gl.getShaderInfoLog(sh)}`);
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
