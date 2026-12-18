/**
 * Cliente del modelo de profundidad (hilo principal).
 * Gestiona el worker, el estado de descarga/caché y una caché en memoria de
 * mapas de profundidad por foto (para que "Regenerar" sea instantáneo).
 */
import { DEPTH_VARIANTS, MODEL_CACHE_NAME, modelFileUrl, type AiDevice } from './modelConfig';
import type { WorkerRequest, WorkerResponse } from './protocol';

export interface DepthMap {
  /** Profundidad relativa en coma flotante: mayor = más cerca. */
  data: Float32Array;
  width: number;
  height: number;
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

// El modelo trabaja a ~518 px; reducir antes acelera el preprocesado en móviles.
const DEPTH_INPUT_MAX_SIDE = 640;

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
    return !!(await cache.match(modelFileUrl(DEPTH_VARIANTS[device].file)));
  } catch {
    return false;
  }
}

/** Consulta inicial: ¿qué dispositivo usaremos y está el modelo ya en caché? */
export async function refreshModelStatus() {
  const device = await detectDevice();
  const cached = await isCached(device);
  if (status.phase === 'checking') {
    setStatus({ phase: 'idle', device, cached, sizeMB: DEPTH_VARIANTS[device].sizeMB });
  } else {
    setStatus({ device, cached, sizeMB: DEPTH_VARIANTS[device].sizeMB });
  }
}

/* -------------------------------- worker --------------------------------- */

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, { resolve: (d: DepthMap) => void; reject: (e: Error) => void }>();
let readyWaiters: Array<{ resolve: () => void; reject: (e: Error) => void }> = [];
let downloadListener: ((loaded: number, total: number) => void) | null = null;

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./depth.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
    const msg = ev.data;
    switch (msg.type) {
      case 'download': {
        // Se mantiene "downloading" hasta que el modelo esté listo (evita parpadeos).
        setStatus({ phase: status.cached ? 'loading' : 'downloading', loaded: msg.loaded, total: msg.total });
        downloadListener?.(msg.loaded, msg.total);
        break;
      }
      case 'ready':
        setStatus({ phase: 'ready', device: msg.device, cached: true, error: undefined });
        readyWaiters.forEach((w) => w.resolve());
        readyWaiters = [];
        break;
      case 'depth':
        pending.get(msg.id)?.resolve({ data: msg.data, width: msg.width, height: msg.height });
        pending.delete(msg.id);
        break;
      case 'error': {
        const error = new Error(msg.message);
        if (msg.id !== undefined) {
          pending.get(msg.id)?.reject(error);
          pending.delete(msg.id);
        }
        readyWaiters.forEach((w) => w.reject(error));
        readyWaiters = [];
        setStatus({ phase: 'error', error: msg.message });
        break;
      }
    }
  };
  worker.onerror = (ev) => {
    const error = new Error(ev.message || 'Error en el worker de IA');
    pending.forEach((p) => p.reject(error));
    pending.clear();
    readyWaiters.forEach((w) => w.reject(error));
    readyWaiters = [];
    setStatus({ phase: 'error', error: error.message });
    worker?.terminate();
    worker = null;
  };
  return worker;
}

function send(msg: WorkerRequest) {
  getWorker().postMessage(msg);
}

/** Pide al navegador que no borre la caché del modelo bajo presión de espacio. */
function requestPersistentStorage() {
  navigator.storage?.persist?.().catch(() => undefined);
}

/**
 * Descarga (solo la primera vez) y carga el modelo. Si WebGPU falla al
 * inicializar, reintenta automáticamente con WASM.
 */
export async function loadDepthModel(onDownload?: (loaded: number, total: number) => void): Promise<AiDevice> {
  const device = await detectDevice();
  if (status.phase === 'ready' && status.device) return status.device;

  downloadListener = onDownload ?? null;
  requestPersistentStorage();
  setStatus({ phase: status.cached ? 'loading' : 'downloading', device, sizeMB: DEPTH_VARIANTS[device].sizeMB, error: undefined });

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
    // Fallback a CPU (WASM)
    devicePromise = Promise.resolve('wasm');
    const cached = await isCached('wasm');
    setStatus({ phase: cached ? 'loading' : 'downloading', device: 'wasm', cached, sizeMB: DEPTH_VARIANTS.wasm.sizeMB });
    await attempt('wasm');
    return 'wasm';
  } finally {
    downloadListener = null;
  }
}

const depthCache = new WeakMap<File, DepthMap>();

/** Estima el mapa de profundidad de la foto, 100 % en local. */
export async function estimateDepth(file: File): Promise<DepthMap> {
  const hit = depthCache.get(file);
  if (hit) return hit;
  const device = await loadDepthModel();
  const id = nextId++;
  const depth = await new Promise<DepthMap>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    send({ type: 'estimate', id, device, image: file, maxSide: DEPTH_INPUT_MAX_SIDE });
  });
  depthCache.set(file, depth);
  return depth;
}

export function hasCachedDepth(file: File): boolean {
  return depthCache.has(file);
}
