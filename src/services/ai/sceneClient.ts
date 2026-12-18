/**
 * Cliente de los modelos de IA (hilo principal).
 * Gestiona el worker, el estado de descarga/caché y una caché en memoria del
 * análisis de cada foto (para que "Regenerar" sea instantáneo).
 */
import { MODEL_CACHE_NAME, modelFileUrls, totalSizeMB, type AiDevice } from './modelConfig';
import type { FloatMap, WorkerRequest, WorkerResponse } from './protocol';

export type { FloatMap };

/** Resultado del análisis: recorte de persona o, si no la hay, profundidad. */
export interface SceneAnalysis {
  matte: FloatMap | null;
  depth: FloatMap | null;
}

export type ModelPhase = 'checking' | 'idle' | 'downloading' | 'loading' | 'ready' | 'error';

export interface ModelStatus {
  phase: ModelPhase;
  device: AiDevice | null;
  /** Los pesos ya están en la caché del navegador (no se volverán a descargar). */
  cached: boolean;
  sizeMB: number;
  loaded: number;
  total: number;
  error?: string;
}

// Los modelos trabajan a ~512 px; reducir antes acelera el preprocesado en móviles.
const ANALYSIS_MAX_SIDE = 640;

/* ---------------------------- store de estado ---------------------------- */

let status: ModelStatus = { phase: 'checking', device: null, cached: false, sizeMB: 0, loaded: 0, total: 0 };
const listeners = new Set<() => void>();

function setStatus(patch: Partial<ModelStatus>) {
  status = { ...status, ...patch };
  listeners.forEach((l) => l());
}

export const modelStatusStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  getSnapshot: () => status,
};

/* ------------------------------ dispositivo ------------------------------ */

let devicePromise: Promise<AiDevice> | null = null;

export function detectDevice(): Promise<AiDevice> {
  devicePromise ??= (async () => {
    try {
      const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
      if (gpu && (await gpu.requestAdapter())) return 'webgpu';
    } catch {
      /* sin WebGPU */
    }
    return 'wasm';
  })();
  return devicePromise;
}

async function isCached(device: AiDevice): Promise<boolean> {
  if (typeof caches === 'undefined') return false;
  try {
    const cache = await caches.open(MODEL_CACHE_NAME);
    const hits = await Promise.all(modelFileUrls(device).map((u) => cache.match(u)));
    return hits.every(Boolean);
  } catch {
    return false;
  }
}

/** Consulta inicial: ¿qué dispositivo usaremos y están los modelos en caché? */
export async function refreshModelStatus() {
  const device = await detectDevice();
  const cached = await isCached(device);
  setStatus({ ...(status.phase === 'checking' ? { phase: 'idle' as const } : {}), device, cached, sizeMB: totalSizeMB(device) });
}

/* -------------------------------- worker --------------------------------- */

type StageListener = (stage: 'matte' | 'depth') => void;

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, { resolve: (s: SceneAnalysis) => void; reject: (e: Error) => void; onStage?: StageListener }>();
let readyWaiters: Array<{ resolve: () => void; reject: (e: Error) => void }> = [];
let downloadListener: ((loaded: number, total: number) => void) | null = null;

function failAll(error: Error) {
  pending.forEach((p) => p.reject(error));
  pending.clear();
  readyWaiters.forEach((w) => w.reject(error));
  readyWaiters = [];
  setStatus({ phase: 'error', error: error.message });
}

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./scene.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
    const msg = ev.data;
    switch (msg.type) {
      case 'download':
        // Se mantiene "downloading" hasta que el modelo esté listo (evita parpadeos).
        setStatus({ phase: status.cached ? 'loading' : 'downloading', loaded: msg.loaded, total: msg.total });
        downloadListener?.(msg.loaded, msg.total);
        break;
      case 'ready':
        setStatus({ phase: 'ready', device: msg.device, cached: true, error: undefined });
        readyWaiters.forEach((w) => w.resolve());
        readyWaiters = [];
        break;
      case 'stage':
        pending.get(msg.id)?.onStage?.(msg.stage);
        break;
      case 'scene':
        pending.get(msg.id)?.resolve({ matte: msg.matte, depth: msg.depth });
        pending.delete(msg.id);
        break;
      case 'error': {
        const error = new Error(msg.message);
        if (msg.id !== undefined) {
          pending.get(msg.id)?.reject(error);
          pending.delete(msg.id);
        } else {
          failAll(error);
        }
        break;
      }
    }
  };
  worker.onerror = (ev) => {
    failAll(new Error(ev.message || 'Error en el worker de IA'));
    worker?.terminate();
    worker = null;
  };
  return worker;
}

function send(msg: WorkerRequest) {
  getWorker().postMessage(msg);
}

/** Pide al navegador que no borre la caché de los modelos bajo presión de espacio. */
function requestPersistentStorage() {
  navigator.storage?.persist?.().catch(() => undefined);
}

/**
 * Descarga (solo la primera vez) y carga los modelos. Si WebGPU falla al
 * inicializar, reintenta automáticamente con WASM.
 */
export async function loadModels(onDownload?: (loaded: number, total: number) => void): Promise<AiDevice> {
  const device = await detectDevice();
  if (status.phase === 'ready' && status.device) return status.device;

  downloadListener = onDownload ?? null;
  requestPersistentStorage();
  setStatus({ phase: status.cached ? 'loading' : 'downloading', device, sizeMB: totalSizeMB(device), error: undefined });

  const attempt = (d: AiDevice) =>
    new Promise<void>((resolve, reject) => {
      readyWaiters.push({ resolve, reject });
      send({ type: 'load', device: d });
    });

  try {
    await attempt(device);
    return device;
  } catch (err) {
    if (device !== 'webgpu') throw err;
    devicePromise = Promise.resolve('wasm');
    const cached = await isCached('wasm');
    setStatus({ phase: cached ? 'loading' : 'downloading', device: 'wasm', cached, sizeMB: totalSizeMB('wasm') });
    await attempt('wasm');
    return 'wasm';
  } finally {
    downloadListener = null;
  }
}

const analysisCache = new WeakMap<File, SceneAnalysis>();

/** Analiza la foto (persona o profundidad), 100 % en local. */
export async function analyzeScene(file: File, onStage?: StageListener): Promise<SceneAnalysis> {
  const hit = analysisCache.get(file);
  if (hit) return hit;
  const device = await loadModels();
  const id = nextId++;
  const scene = await new Promise<SceneAnalysis>((resolve, reject) => {
    pending.set(id, { resolve, reject, onStage });
    send({ type: 'analyze', id, device, image: file, maxSide: ANALYSIS_MAX_SIDE });
  });
  analysisCache.set(file, scene);
  return scene;
}

export function hasCachedAnalysis(file: File): boolean {
  return analysisCache.has(file);
}
