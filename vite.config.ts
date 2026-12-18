import { defaultClientConditions, defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Aislamiento cross-origin: habilita SharedArrayBuffer para que ONNX Runtime
// use varios hilos de CPU en el backend WASM. `credentialless` permite seguir
// descargando los pesos del modelo desde Hugging Face (una sola vez).
const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
};

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { headers: isolationHeaders },
  preview: { headers: isolationHeaders },
  worker: { format: 'es' },
  // Usa la build de ONNX Runtime que carga el .wasm como archivo externo
  // (servido por la app) en lugar de incrustarlo en el bundle.
  resolve: { conditions: [...defaultClientConditions, 'onnxruntime-web-use-extern-wasm'] },
  optimizeDeps: { exclude: ['@huggingface/transformers'] },
});
