/**
 * Lume · Local Video Engine
 * ---------------------------------------------------------------------------
 * Motor de generación 100 % local. La foto nunca sale del equipo y el
 * resultado es un Blob servido con `URL.createObjectURL`.
 *
 * Pipeline:
 *   1. IA local — Depth Anything V2 (ONNX, WebGPU o WASM en un Web Worker)
 *      estima la profundidad de la foto. El modelo se descarga una sola vez
 *      desde Hugging Face y queda en la caché del navegador.
 *   2. Render 3D — un shader WebGL2 mueve una cámara virtual sobre la foto
 *      con paralaje y oclusión reales según el prompt (acercar, órbita,
 *      travelling, viento…).
 *   3. Codificación — `MediaRecorder` graba el lienzo a WebM / MP4.
 *
 * Si WebGL2 o el modelo no están disponibles, se usa un render 2D de respaldo.
 * Para conectar un modelo generativo (p. ej. image-to-video) basta con
 * reemplazar el cuerpo de `generateLocalVideo` respetando su firma.
 */
import { estimateDepth, hasCachedDepth, loadDepthModel, modelStatusStore, type DepthMap } from './ai/depthClient';
import { DEPTH_MODEL_LABEL, type AiDevice } from './ai/modelConfig';
import { FlatRenderer } from './render/flatRenderer';
import { planMotion, sampleMotion } from './render/motionPlan';
import { ParallaxRenderer, prepareDepth } from './render/parallaxRenderer';

export type ProgressCallback = (progress: number, status: string) => void;

export interface EngineInfo {
  mode: 'ai-depth' | 'basic';
  device?: AiDevice;
  label: string;
  effects: string[];
}

export interface GenerateOptions {
  /** Permite cancelar la generación en curso. */
  signal?: AbortSignal;
  /** Duración del clip en milisegundos. */
  durationMs?: number;
  /** Fotogramas por segundo del clip. */
  fps?: number;
  /** Desactiva la IA y fuerza el modo básico 2D. */
  disableAi?: boolean;
  /** Informa qué motor se usó finalmente. */
  onEngine?: (info: EngineInfo) => void;
}

const DEFAULT_DURATION_MS = 4000;
const DEFAULT_FPS = 30;
const MAX_LONG_SIDE = 1280;

const STATUS = {
  read: 'Leyendo la foto en memoria local…',
  depth: 'Analizando profundidad con IA local…',
  prepare: 'Preparando fotogramas localmente…',
  motion: 'Aplicando movimiento 3D…',
  light: 'Ajustando luz y detalle…',
  encode: 'Codificando video en tu navegador…',
  done: 'Listo',
} as const;

/* ------------------------------------------------------------------------ */
/* Utilidades                                                                */
/* ------------------------------------------------------------------------ */

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const mb = (bytes: number) => (bytes / 1_048_576).toFixed(0);

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('Generación cancelada', 'AbortError');
}

const isAbort = (err: unknown) => err instanceof DOMException && err.name === 'AbortError';

async function loadImage(file: File, maxSide: number): Promise<ImageBitmap> {
  const probe = await createImageBitmap(file);
  const ratio = Math.min(1, maxSide / Math.max(probe.width, probe.height));
  if (ratio === 1) return probe;
  const w = Math.round(probe.width * ratio);
  const h = Math.round(probe.height * ratio);
  probe.close();
  return createImageBitmap(file, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' });
}

const MIME_CANDIDATES = [
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
  'video/mp4;codecs=avc1',
  'video/mp4',
];

export function pickRecorderMime(): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  return MIME_CANDIDATES.find((m) => MediaRecorder.isTypeSupported(m)) ?? null;
}

/** Extensión de archivo recomendada para un tipo MIME de video. */
export function extensionForMime(mime: string): 'mp4' | 'webm' {
  return mime.includes('mp4') ? 'mp4' : 'webm';
}

/** Percentil de un mapa de profundidad de 8 bits, normalizado 0..1. */
function depthPercentile(depth: DepthMap, q: number): number {
  const hist = new Uint32Array(256);
  for (let i = 0; i < depth.data.length; i++) hist[depth.data[i]]++;
  const target = depth.data.length * q;
  let acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= target) return v / 255;
  }
  return 0.5;
}

/** Progreso "asintótico" mientras se espera una tarea sin progreso real. */
function creep(from: number, to: number, onTick: (p: number) => void, expectedMs: number) {
  const start = performance.now();
  const id = setInterval(() => {
    const k = 1 - Math.exp(-(performance.now() - start) / expectedMs);
    onTick(from + (to - from) * k * 0.95);
  }, 80);
  return () => clearInterval(id);
}

/* ------------------------------------------------------------------------ */
/* IA: profundidad                                                           */
/* ------------------------------------------------------------------------ */

async function computeDepth(
  file: File,
  report: (p: number, status: string) => void,
  signal?: AbortSignal,
): Promise<{ depth: DepthMap; device: AiDevice }> {
  const needsLoad = modelStatusStore.getSnapshot().phase !== 'ready';
  const alreadyDepth = hasCachedDepth(file);

  // Reparto de la barra: descarga (si hace falta) + inferencia.
  let device: AiDevice;
  if (needsLoad) {
    const cached = modelStatusStore.getSnapshot().cached;
    report(0, cached ? 'Cargando modelo de IA desde la caché…' : 'Descargando modelo de IA (solo la primera vez)…');
    device = await loadDepthModel((loaded, total) => {
      if (signal?.aborted || total === 0) return;
      const frac = loaded / total;
      const label = modelStatusStore.getSnapshot().cached
        ? 'Cargando modelo de IA desde la caché…'
        : frac >= 1
          ? 'Inicializando modelo de IA…'
          : `Descargando modelo de IA (solo la primera vez)… ${mb(loaded)} / ${mb(total)} MB`;
      report(0.75 * frac, label);
    });
  } else {
    device = modelStatusStore.getSnapshot().device ?? 'wasm';
  }
  throwIfAborted(signal);

  const base = needsLoad ? 0.75 : 0;
  report(base, STATUS.depth);
  const stop = alreadyDepth ? () => undefined : creep(base, 1, (p) => report(p, STATUS.depth), device === 'webgpu' ? 900 : 2500);
  try {
    const depth = await estimateDepth(file);
    throwIfAborted(signal);
    return { depth, device };
  } finally {
    stop();
  }
}

/* ------------------------------------------------------------------------ */
/* API pública                                                               */
/* ------------------------------------------------------------------------ */

/**
 * Genera un video a partir de una foto y un prompt, completamente en local.
 * Resuelve con una URL `blob:` del video. Quien la recibe es responsable de
 * liberarla con `URL.revokeObjectURL` cuando deje de usarla.
 */
export async function generateLocalVideo(
  imageFile: File,
  prompt: string,
  onProgress: ProgressCallback,
  options: GenerateOptions = {},
): Promise<string> {
  const { signal, durationMs = DEFAULT_DURATION_MS, fps = DEFAULT_FPS, disableAi = false, onEngine } = options;
  const mime = pickRecorderMime();
  if (!mime || typeof HTMLCanvasElement.prototype.captureStream !== 'function') {
    throw new Error('Este navegador no permite grabar video localmente (MediaRecorder no disponible).');
  }

  // 1 · Foto --------------------------------------------------------------
  onProgress(0, STATUS.read);
  const image = await loadImage(imageFile, MAX_LONG_SIDE);
  throwIfAborted(signal);
  const plan = planMotion(prompt);

  // Los códecs requieren dimensiones pares.
  const w = Math.max(2, Math.floor(image.width / 2) * 2);
  const h = Math.max(2, Math.floor(image.height / 2) * 2);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;

  // 2 · IA (profundidad) — ocupa el primer tramo de la barra --------------
  const aiShare = 0.4;
  let renderer: ParallaxRenderer | FlatRenderer | null = null;
  let focus = 0.35;
  let info: EngineInfo = { mode: 'basic', label: 'Modo básico 2D', effects: plan.summary };

  if (!disableAi && ParallaxRenderer.isSupported()) {
    try {
      const { depth, device } = await computeDepth(imageFile, (p, s) => onProgress(p * aiShare, s), signal);
      const prepared = prepareDepth(depth);
      focus = depthPercentile(prepared, 0.3);
      renderer = new ParallaxRenderer(canvas, image, prepared);
      info = { mode: 'ai-depth', device, label: `${DEPTH_MODEL_LABEL} · ${device === 'webgpu' ? 'WebGPU' : 'CPU'}`, effects: plan.summary };
    } catch (err) {
      if (isAbort(err) || signal?.aborted) {
        image.close();
        throw err;
      }
      console.warn('[lume] IA no disponible, usando modo básico:', err);
    }
  }
  renderer ??= new FlatRenderer(canvas, image);
  onEngine?.(info);

  const durationSec = durationMs / 1000;
  const first = sampleMotion(plan, 0, durationSec, focus);
  renderer.render(first.cam, first.fx);
  onProgress(aiShare, STATUS.prepare);

  // 3 · Render + grabación ------------------------------------------------
  const stream = canvas.captureStream(fps);
  const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8_000_000 });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data.size > 0) chunks.push(ev.data);
  };
  const stopped = new Promise<void>((resolve, reject) => {
    recorder.onstop = () => resolve();
    recorder.onerror = () => reject(new Error('Error al codificar el video.'));
  });

  recorder.start(250);
  const renderShare = 0.96 - aiShare;
  const start = performance.now();
  const active = renderer;

  try {
    await new Promise<void>((resolve, reject) => {
      const frameInterval = 1000 / fps;
      const tick = () => {
        if (signal?.aborted) {
          reject(new DOMException('Generación cancelada', 'AbortError'));
          return;
        }
        const t = clamp01((performance.now() - start) / durationMs);
        const { cam, fx } = sampleMotion(plan, t, durationSec, focus);
        active.render(cam, fx);
        const status = t < 0.25 ? STATUS.prepare : t < 0.8 ? STATUS.motion : STATUS.light;
        onProgress(aiShare + renderShare * t, status);
        if (t >= 1) resolve();
        // setTimeout en lugar de rAF: sigue avanzando si la pestaña pierde el foco.
        else setTimeout(tick, frameInterval);
      };
      tick();
    });
    onProgress(0.96, STATUS.encode);
    if (recorder.state !== 'inactive') recorder.stop();
    await stopped;
  } finally {
    if (recorder.state !== 'inactive') recorder.stop();
    stream.getTracks().forEach((track) => track.stop());
    active.dispose();
    image.close();
  }
  throwIfAborted(signal);

  const blob = new Blob(chunks, { type: mime.split(';')[0] });
  if (blob.size === 0) throw new Error('El video generado está vacío.');

  onProgress(1, STATUS.done);
  return URL.createObjectURL(blob);
}
