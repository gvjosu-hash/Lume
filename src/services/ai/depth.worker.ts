/// <reference lib="webworker" />
/**
 * Worker de IA: carga Depth Anything V2 con transformers.js (ONNX Runtime Web)
 * y estima la profundidad de la foto. Corre fuera del hilo principal para que
 * la interfaz siga fluida durante la inferencia.
 */
import { env, pipeline, RawImage, type DepthEstimationPipeline } from '@huggingface/transformers';
import { DEPTH_MODEL_ID, DEPTH_VARIANTS, type AiDevice } from './modelConfig';
import type { WorkerRequest, WorkerResponse } from './protocol';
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

let estimator: Promise<DepthEstimationPipeline> | null = null;
let loadedDevice: AiDevice | null = null;

function load(device: AiDevice): Promise<DepthEstimationPipeline> {
  if (estimator && loadedDevice === device) return estimator;
  loadedDevice = device;

  const files = new Map<string, { loaded: number; total: number }>();
  estimator = pipeline('depth-estimation', DEPTH_MODEL_ID, {
    device,
    dtype: DEPTH_VARIANTS[device].dtype,
    progress_callback: (info) => {
      if (info.status !== 'progress') return;
      files.set(info.file, { loaded: info.loaded, total: info.total });
      let loaded = 0;
      let total = 0;
      for (const f of files.values()) {
        loaded += f.loaded;
        total += f.total;
      }
      post({ type: 'download', loaded, total });
    },
  }) as Promise<DepthEstimationPipeline>;

  estimator.then(
    () => post({ type: 'ready', device }),
    () => {
      estimator = null;
      loadedDevice = null;
    },
  );
  return estimator;
}

async function estimate(id: number, device: AiDevice, blob: Blob, maxSide: number) {
  const model = await load(device);
  let image = await RawImage.fromBlob(blob);
  const scale = maxSide / Math.max(image.width, image.height);
  if (scale < 1) {
    image = await image.resize(Math.round(image.width * scale), Math.round(image.height * scale));
  }
  const output = await model(image);
  // Profundidad en coma flotante (no los 256 niveles de la imagen de 8 bits):
  // evita escalones que, con la cámara en movimiento, se ven como ondas.
  const prediction = (Array.isArray(output) ? output[0] : output).predicted_depth;
  const [height, width] = prediction.dims.slice(-2);
  const data = Float32Array.from(prediction.data as Float32Array);
  post({ type: 'depth', id, data, width, height }, [data.buffer]);
}

self.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  try {
    if (msg.type === 'load') await load(msg.device);
    else await estimate(msg.id, msg.device, msg.image, msg.maxSide);
  } catch (err) {
    post({
      type: 'error',
      id: msg.type === 'estimate' ? msg.id : undefined,
      message: err instanceof Error ? err.message : String(err),
    });
  }
};
