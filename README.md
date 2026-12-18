# Lume

Genera videos a partir de una foto y un prompt, **100 % en tu navegador**. Sin cuentas, sin filas, sin subir tus fotos.

## Stack

React 19 · Vite · TypeScript · Tailwind CSS v4 · lucide-react · Inter / Space Grotesk (fuentes empaquetadas localmente con Fontsource, sin CDN).

## Uso

```bash
npm install
npm run dev      # servidor de desarrollo
npm run build    # typecheck + build de producción en dist/
npm run preview  # sirve el build
```

## Estructura

```
src/
  App.tsx                       Workspace de una sola pantalla
  hooks/useLumeStudio.ts        Máquina de estados: empty → ready → processing → result
  services/localVideoEngine.ts  Motor local (punto de reemplazo para WebGPU / ONNX / WASM)
  components/                   Header, Logo, PrivacyBadge, Dropzone, ImageStage,
                                ProcessingOverlay, VideoResult, PromptBar
  lib/files.ts                  Validación de imágenes y descarga de blobs
```

## Motor local

`generateLocalVideo(imageFile, prompt, onProgress, options?) => Promise<string>` devuelve una URL `blob:`.

La implementación actual es un mock funcional: interpreta palabras clave del prompt (acercar/alejar, izquierda/derecha, viento, sonrisa, atardecer…), anima la foto en un `<canvas>` y lo graba con `MediaRecorder`, produciendo un WebM (o MP4 en Safari) real de ~3 s. Para conectar un modelo real, reemplaza el cuerpo de la función manteniendo la firma; acepta un `AbortSignal` opcional para cancelar.
