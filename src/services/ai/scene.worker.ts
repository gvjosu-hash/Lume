/// <reference lib="webworker" />
/**
 * Worker de IA: carga MODNet (recorte de personas) y Depth Anything V2
 * (profundidad) con transformers.js / ONNX Runtime Web y analiza la foto
 * fuera del hilo principal para que la interfaz siga fluida.
 */
import {
  AutoModel,
  AutoProcessor,
  env,
  pipeline,
  RawImage,
  type DepthEstimationPipeline,
  type PreTrainedModel,
  type Processor,
} from '@huggingface/transformers';
import { MODELS, type AiDevice } from './modelConfig';
import type { FloatMap, WorkerRequest, WorkerResponse } from './protocol';
// Runtime de ONNX empaquetado por Vite y servido desde la propia app.
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';
import ortFactoryUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url';

declare const self: DedicatedWorkerGlobalScope;

// Solo modelos remotos (Hugging Face) + caché persistente del navegador.
env.allowLocalModels = false;
env.useBrowserCache = true;

// Runtime WASM servido por la propia app, nunca desde un CDN (transformers.js
// apunta por defecto a jsDelivr). Con la fábrica .mjs como archivo propio,
// los hilos de ONNX (pthreads) pueden arrancar correctamente.
const onnxEnv = env.backends.onnx as { wasm?: { wasmPaths?: unknown; numThreads?: number } };
if (onnxEnv.wasm) {
  onnxEnv.wasm.wasmPaths = {
    mjs: new URL(ortFactoryUrl, self.location.href).href,
    wasm: new URL(ortWasmUrl, self.location.href).href,
  };
  if (self.crossOriginIsolated) {
    onnxEnv.wasm.numThreads = Math.min(4, navigator.hardwareConcurrency || 2);
  }
}

const post = (msg: WorkerResponse, transfer: Transferable[] = []) => self.postMessage(msg, transfer);

interface Loaded {
  depth: DepthEstimationPipeline;
  matteModel: PreTrainedModel;
  matteProcessor: Processor;
}

let loading: Promise<Loaded> | null = null;
let loadedDevice: AiDevice | null = null;

function load(device: AiDevice): Promise<Loaded> {
  if (loading && loadedDevice === device) return loading;
  loadedDevice = device;

  // Progreso agregado de todos los archivos de ambos modelos.
  const files = new Map<string, { loaded: number; total: number }>();
  const progress_callback = (info: { status: string; name?: string; file?: string; loaded?: number; total?: number }) => {
    if (info.status !== 'progress' || !info.file) return;
    files.set(`${info.name}/${info.file}`, { loaded: info.loaded ?? 0, total: info.total ?? 0 });
    let loaded = 0;
    let total = 0;
    for (const f of files.values()) {
      loaded += f.loaded;
      total += f.total;
    }
    post({ type: 'download', loaded, total });
  };

  loading = Promise.all([
    pipeline('depth-estimation', MODELS.depth.id, {
      device,
      dtype: MODELS.depth.variants[device].dtype,
      progress_callback,
    }) as Promise<DepthEstimationPipeline>,
    AutoModel.from_pretrained(MODELS.matte.id, {
      device,
      dtype: MODELS.matte.variants[device].dtype,
      progress_callback,
    }),
    AutoProcessor.from_pretrained(MODELS.matte.id, { progress_callback }),
  ]).then(([depth, matteModel, matteProcessor]) => ({ depth, matteModel, matteProcessor }));

  loading.then(
    () => post({ type: 'ready', device }),
    () => {
      loading = null;
      loadedDevice = null;
    },
  );
  return loading;
}

function toFloatMap(data: ArrayLike<number>, width: number, height: number): FloatMap {
  return { data: Float32Array.from(data), width, height };
}

/** Recorte de persona: alfa 0..1 a la resolución del procesador. */
async function runMatte(m: Loaded, image: RawImage): Promise<FloatMap> {
  const { pixel_values } = await m.matteProcessor(image);
  const { output } = await m.matteModel({ input: pixel_values });
  const [h, w] = output.dims.slice(-2);
  return toFloatMap(output.data as Float32Array, w, h);
}

/** Profundidad relativa en coma flotante (mayor = más cerca). */
async function runDepth(m: Loaded, image: RawImage): Promise<FloatMap> {
  const out = await m.depth(image);
  const prediction = (Array.isArray(out) ? out[0] : out).predicted_depth;
  const [h, w] = prediction.dims.slice(-2);
  return toFloatMap(prediction.data as Float32Array, w, h);
}

function personCoverage(matte: FloatMap): number {
  let n = 0;
  for (let i = 0; i < matte.data.length; i++) if (matte.data[i] > 0.5) n++;
  return n / matte.data.length;
}

async function analyze(id: number, device: AiDevice, blob: Blob, maxSide: number) {
  const m = await load(device);
  let image = await RawImage.fromBlob(blob);
  const scale = maxSide / Math.max(image.width, image.height);
  if (scale < 1) image = await image.resize(Math.round(image.width * scale), Math.round(image.height * scale));

  post({ type: 'stage', id, stage: 'matte' });
  const matte = await runMatte(m, image);
  const coverage = personCoverage(matte);
  // ¿Hay una persona de tamaño razonable? Entonces no hace falta profundidad.
  if (coverage > 0.03 && coverage < 0.92) {
    post({ type: 'scene', id, matte, depth: null }, [matte.data.buffer]);
    return;
  }
  post({ type: 'stage', id, stage: 'depth' });
  const depth = await runDepth(m, image);
  post({ type: 'scene', id, matte: null, depth }, [depth.data.buffer]);
}

self.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  try {
    if (msg.type === 'load') await load(msg.device);
    else await analyze(msg.id, msg.device, msg.image, msg.maxSide);
  } catch (err) {
    post({
      type: 'error',
      id: msg.type === 'analyze' ? msg.id : undefined,
      message: err instanceof Error ? err.message : String(err),
    });
  }
};
