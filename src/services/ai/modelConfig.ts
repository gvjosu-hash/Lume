/**
 * Configuración del modelo de IA local.
 *
 * Depth Anything V2 (Small) — estimación de profundidad monocular, licencia
 * Apache-2.0. Se descarga una única vez desde Hugging Face y queda guardado en
 * la Cache Storage del navegador; las fotos nunca se envían a ningún servidor.
 */
export const DEPTH_MODEL_ID = 'onnx-community/depth-anything-v2-small';
export const DEPTH_MODEL_LABEL = 'Depth Anything V2';
export const MODEL_CACHE_NAME = 'transformers-cache';

export type AiDevice = 'webgpu' | 'wasm';

export const DEPTH_VARIANTS: Record<AiDevice, { dtype: 'fp16' | 'q8'; file: string; sizeMB: number }> = {
  webgpu: { dtype: 'fp16', file: 'onnx/model_fp16.onnx', sizeMB: 50 },
  wasm: { dtype: 'q8', file: 'onnx/model_quantized.onnx', sizeMB: 27 },
};

export function modelFileUrl(file: string): string {
  return `https://huggingface.co/${DEPTH_MODEL_ID}/resolve/main/${file}`;
}
