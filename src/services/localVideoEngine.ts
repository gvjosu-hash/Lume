/**
 * Lume · Local Video Engine
 * ---------------------------------------------------------------------------
 * Motor de generación 100 % local. Todo ocurre en el navegador: la foto nunca
 * sale del equipo y el resultado es un Blob servido con `URL.createObjectURL`.
 *
 * Implementación actual (mock): interpreta el prompt con palabras clave,
 * anima la foto en un <canvas> (zoom, paneo, balanceo, "respiración") y graba
 * el lienzo con `MediaRecorder` para producir un video real (WebM / MP4).
 *
 * Para conectar un motor real (WebGPU / ONNX Runtime Web / WebAssembly) basta
 * con reemplazar el cuerpo de `generateLocalVideo` respetando su firma:
 * recibe el archivo, el prompt y un callback de progreso, y resuelve con una
 * URL local (blob:) del video generado.
 */

export type ProgressCallback = (progress: number, status: string) => void;

export interface GenerateOptions {
  /** Permite cancelar la generación en curso. */
  signal?: AbortSignal;
  /** Duración del clip en milisegundos. */
  durationMs?: number;
  /** Fotogramas por segundo del clip. */
  fps?: number;
}

const DEFAULT_DURATION_MS = 3200;
const DEFAULT_FPS = 30;
const MAX_LONG_SIDE = 1280;
const PREPARE_SHARE = 0.12; // parte de la barra dedicada a la preparación
const FINALIZE_SHARE = 0.04; // parte de la barra dedicada al empaquetado

const STATUS = {
  read: 'Leyendo la foto en memoria local…',
  analyze: 'Interpretando la escena…',
  prepare: 'Preparando fotogramas localmente…',
  motion: 'Aplicando movimiento…',
  light: 'Ajustando luz y detalle…',
  encode: 'Codificando video en tu navegador…',
  done: 'Listo',
} as const;

/* ------------------------------------------------------------------------ */
/* Interpretación del prompt                                                */
/* ------------------------------------------------------------------------ */

interface MotionPlan {
  zoomFrom: number;
  zoomTo: number;
  panX: number; // desplazamiento horizontal total (fracción del ancho)
  panY: number; // desplazamiento vertical total (fracción del alto)
  sway: number; // amplitud de balanceo (radianes) — viento
  breathe: number; // amplitud de "respiración" (escala) — gesto sutil
  warmth: number; // 0..1 calidez de la luz
}

const has = (text: string, words: string[]) => words.some((w) => text.includes(w));

export function planMotion(prompt: string): MotionPlan {
  const p = prompt
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const plan: MotionPlan = {
    zoomFrom: 1.0,
    zoomTo: 1.08,
    panX: 0,
    panY: 0,
    sway: 0,
    breathe: 0,
    warmth: 0.15,
  };

  if (has(p, ['aleja', 'alejar', 'zoom out', 'retrocede', 'abre el plano'])) {
    plan.zoomFrom = 1.18;
    plan.zoomTo = 1.0;
  } else if (has(p, ['acerca', 'zoom', 'acercamiento', 'push in', 'close'])) {
    plan.zoomFrom = 1.0;
    plan.zoomTo = has(p, ['lent', 'suave', 'slow']) ? 1.14 : 1.22;
  }

  if (has(p, ['izquierda', 'left'])) plan.panX = 0.06;
  if (has(p, ['derecha', 'right'])) plan.panX = -0.06;
  if (has(p, ['arriba', 'sube', 'up'])) plan.panY = 0.05;
  if (has(p, ['abajo', 'baja', 'down'])) plan.panY = -0.05;
  if (has(p, ['paneo', 'pan', 'travelling', 'recorre']) && plan.panX === 0) plan.panX = -0.06;
  if (plan.panX !== 0 || plan.panY !== 0) plan.zoomTo = Math.max(plan.zoomTo, 1.14);

  if (has(p, ['viento', 'brisa', 'cabello', 'pelo', 'hojas', 'wind', 'hair', 'ondea'])) {
    plan.sway = 0.006;
  }
  if (has(p, ['sonri', 'respira', 'parpade', 'sutil', 'smile', 'vivo'])) {
    plan.breathe = 0.008;
  }
  if (has(p, ['atardecer', 'calido', 'dorad', 'sunset', 'golden', 'vela', 'fuego'])) {
    plan.warmth = 0.45;
  }

  return plan;
}

/* ------------------------------------------------------------------------ */
/* Utilidades                                                                */
/* ------------------------------------------------------------------------ */

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('Generación cancelada', 'AbortError');
}

async function loadImage(file: File): Promise<ImageBitmap | HTMLImageElement> {
  if ('createImageBitmap' in window) {
    try {
      return await createImageBitmap(file);
    } catch {
      /* fallback abajo */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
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

export function isLocalEngineSupported(): boolean {
  const canvas = document.createElement('canvas');
  return pickRecorderMime() !== null && typeof canvas.captureStream === 'function';
}

/** Extensión de archivo recomendada para un tipo MIME de video. */
export function extensionForMime(mime: string): 'mp4' | 'webm' {
  return mime.includes('mp4') ? 'mp4' : 'webm';
}

/* ------------------------------------------------------------------------ */
/* Render de un fotograma                                                    */
/* ------------------------------------------------------------------------ */

function drawFrame(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  w: number,
  h: number,
  plan: MotionPlan,
  t: number, // 0..1
) {
  const e = easeInOut(t);
  const time = t * Math.PI * 2;

  const breathe = plan.breathe * Math.sin(time * 1.5);
  const scale = plan.zoomFrom + (plan.zoomTo - plan.zoomFrom) * e + breathe;
  const rot = plan.sway * Math.sin(time * 2) + plan.sway * 0.4 * Math.sin(time * 5.3);
  const dx = plan.panX * w * (e - 0.5) + plan.sway * w * 0.6 * Math.sin(time * 2.4);
  const dy = plan.panY * h * (e - 0.5);

  ctx.save();
  ctx.fillStyle = '#0F0F11';
  ctx.fillRect(0, 0, w, h);
  ctx.translate(w / 2 + dx, h / 2 + dy);
  ctx.rotate(rot);
  // margen extra para que el balanceo nunca deje bordes vacíos
  const cover = scale * (1 + plan.sway * 4);
  ctx.scale(cover, cover);
  ctx.drawImage(source, -w / 2, -h / 2, w, h);
  ctx.restore();

  // Grado de luz cálido y viñeta suave (mate, sin brillos).
  if (plan.warmth > 0) {
    ctx.save();
    ctx.globalCompositeOperation = 'soft-light';
    ctx.globalAlpha = plan.warmth * (0.6 + 0.4 * e);
    ctx.fillStyle = '#E5A93B';
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  const vignette = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.max(w, h) * 0.75);
  vignette.addColorStop(0, 'rgba(15,15,17,0)');
  vignette.addColorStop(1, 'rgba(15,15,17,0.35)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, w, h);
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
  const { signal, durationMs = DEFAULT_DURATION_MS, fps = DEFAULT_FPS } = options;
  const mime = pickRecorderMime();

  if (!mime || typeof HTMLCanvasElement.prototype.captureStream !== 'function') {
    throw new Error('Este navegador no permite grabar video localmente (MediaRecorder no disponible).');
  }

  // 1 · Preparación -------------------------------------------------------
  onProgress(0, STATUS.read);
  const source = await loadImage(imageFile);
  throwIfAborted(signal);
  onProgress(PREPARE_SHARE * 0.4, STATUS.analyze);
  const plan = planMotion(prompt);
  await sleep(180);
  throwIfAborted(signal);

  const ratio = Math.min(1, MAX_LONG_SIDE / Math.max(source.width, source.height));
  // Los códecs requieren dimensiones pares.
  const w = Math.max(2, Math.round((source.width * ratio) / 2) * 2);
  const h = Math.max(2, Math.round((source.height * ratio) / 2) * 2);

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('No se pudo crear el contexto de dibujo.');
  ctx.imageSmoothingQuality = 'high';

  drawFrame(ctx, source, w, h, plan, 0);
  onProgress(PREPARE_SHARE, STATUS.prepare);

  // 2 · Render + grabación ------------------------------------------------
  const stream = canvas.captureStream(fps);
  const recorder = new MediaRecorder(stream, {
    mimeType: mime,
    videoBitsPerSecond: 6_000_000,
  });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data.size > 0) chunks.push(ev.data);
  };
  const stopped = new Promise<void>((resolve, reject) => {
    recorder.onstop = () => resolve();
    recorder.onerror = () => reject(new Error('Error al codificar el video.'));
  });

  recorder.start(250);
  const renderShare = 1 - PREPARE_SHARE - FINALIZE_SHARE;
  const start = performance.now();

  try {
    await new Promise<void>((resolve, reject) => {
      const frameInterval = 1000 / fps;
      const tick = () => {
        if (signal?.aborted) {
          reject(new DOMException('Generación cancelada', 'AbortError'));
          return;
        }
        const t = clamp01((performance.now() - start) / durationMs);
        drawFrame(ctx, source, w, h, plan, t);
        const status = t < 0.35 ? STATUS.prepare : t < 0.8 ? STATUS.motion : STATUS.light;
        onProgress(PREPARE_SHARE + renderShare * t, status);
        if (t >= 1) resolve();
        // setTimeout en lugar de rAF: sigue avanzando si la pestaña pierde el foco.
        else setTimeout(tick, frameInterval);
      };
      tick();
    });
  } finally {
    onProgress(1 - FINALIZE_SHARE, STATUS.encode);
    if (recorder.state !== 'inactive') recorder.stop();
    stream.getTracks().forEach((track) => track.stop());
    if ('close' in source) source.close();
  }

  await stopped;
  throwIfAborted(signal);

  const blob = new Blob(chunks, { type: mime.split(';')[0] });
  if (blob.size === 0) throw new Error('El video generado está vacío.');

  onProgress(1, STATUS.done);
  return URL.createObjectURL(blob);
}
