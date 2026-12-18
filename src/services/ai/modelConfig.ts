/**
 * Modelos de IA locales (gratuitos, Apache-2.0). Se descargan una única vez
 * desde Hugging Face y quedan en la Cache Storage del navegador; las fotos
 * nunca se envían a ningún servidor.
 *
 * - MODNet: recorte de personas (matting) — separa al sujeto del fondo.
 * - Depth Anything V2 Small: profundidad — respaldo cuando no hay persona.
 */
export const MODEL_CACHE_NAME = 'transformers-cache';
export const MODELS_LABEL = 'MODNet + Depth Anything V2';

export type AiDevice = 'webgpu' | 'wasm';
export type ModelKey = 'matte' | 'depth';

interface Variant {
  dtype: 'fp16' | 'q8';
  file: string;
  sizeMB: number;
}

export const MODELS: Record<ModelKey, { id: string; label: string; variants: Record<AiDevice, Variant> }> = {
  matte: {
    id: 'Xenova/modnet',
    label: 'MODNet',
    variants: {
      webgpu: { dtype: 'fp16', file: 'onnx/model_fp16.onnx', sizeMB: 13 },
      // fp16 también en CPU: la versión q8 deja huecos en ropa oscura y brazos.
      wasm: { dtype: 'fp16', file: 'onnx/model_fp16.onnx', sizeMB: 13 },
    },
  },
  depth: {
    id: 'onnx-community/depth-anything-v2-small',
    label: 'Depth Anything V2',
    variants: {
      webgpu: { dtype: 'fp16', file: 'onnx/model_fp16.onnx', sizeMB: 50 },
      wasm: { dtype: 'q8', file: 'onnx/model_quantized.onnx', sizeMB: 27 },
    },
  },
};

export function totalSizeMB(device: AiDevice): number {
  return MODELS.matte.variants[device].sizeMB + MODELS.depth.variants[device].sizeMB;
}

export function modelFileUrls(device: AiDevice): string[] {
  return (Object.keys(MODELS) as ModelKey[]).map(
    (k) => `https://huggingface.co/${MODELS[k].id}/resolve/main/${MODELS[k].variants[device].file}`,
  );
}
