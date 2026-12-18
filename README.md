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
  App.tsx                          Workspace de una sola pantalla
  hooks/useLumeStudio.ts           Máquina de estados: empty → ready → processing → result
  hooks/useModelStatus.ts          Estado de los modelos (descarga, caché, dispositivo)
  services/localVideoEngine.ts     Orquestador: IA → capas → render → codificación
  services/ai/scene.worker.ts      Inferencia en un Web Worker (transformers.js + ONNX Runtime Web)
  services/ai/sceneClient.ts       Cliente del worker, caché y fallback WebGPU → CPU
  services/ai/modelConfig.ts       Modelos, variantes y tamaños
  services/render/layers.ts        Máscara del sujeto + fondo rellenado (push-pull)
  services/render/parallaxRenderer.ts  Composición WebGL2 de capas rígidas
  services/render/motionPlan.ts    Prompt → trayectoria de cámara, efectos y acciones no soportadas
  services/render/flatRenderer.ts  Respaldo 2D (sin WebGL2 o sin modelos)
  components/                      Header, ModelStatusChip, PrivacyBadge, Dropzone, ImageStage,
                                   ProcessingOverlay, VideoResult, PromptBar
```

## Motor local con IA

1. **Sujeto con IA** — [MODNet](https://huggingface.co/Xenova/modnet) (Apache-2.0, 13 MB) recorta a la
   persona. Si no hay persona, [Depth Anything V2 Small](https://huggingface.co/onnx-community/depth-anything-v2-small)
   (Apache-2.0) estima la profundidad y se elige la región cercana principal, descartando marcos y paredes
   pegados al borde. Corre en un Web Worker con WebGPU o CPU/WASM multihilo.
2. **Capas 2.5D rígidas** — el sujeto y el fondo (con el hueco del sujeto rellenado) se escalan y desplazan
   como bloques a distinta velocidad. La foto nunca se deforma: sin ondas ni arrugas.
3. **Codificación** — `MediaRecorder` graba el lienzo a WebM (MP4 en Safari).

### Qué puede y qué no puede hacer

Lume da vida a la foto moviendo una cámara virtual en 3D (acercar, alejar, órbita, travelling) y con
efectos sutiles (brisa en el fondo, respiración, luz cálida). **No es un modelo de video generativo**:
no puede hacer que una persona realice acciones ("guardar el teléfono", "caminar", "saludar"). La barra
de prompt muestra en vivo qué se aplicará y avisa cuando se pide una acción.

Los modelos que sí generan acciones (Wan 2.2, LTX-Video, HunyuanVideo) necesitan varios GB y una GPU
dedicada; hoy no pueden ejecutarse en un navegador ni en un teléfono.

### Privacidad y descarga única

- Los pesos de los modelos (~40 MB en CPU, ~63 MB con WebGPU) se descargan **una sola vez** desde Hugging Face y se guardan en la Cache Storage
  del navegador (`transformers-cache`); se pide almacenamiento persistente para que no se borren.
- El runtime WASM de ONNX se sirve desde la propia app (no desde jsDelivr ni otro CDN).
- Las fotos nunca salen del equipo: solo se leen en memoria y se procesan en el worker/GPU local.
- Si el modelo no puede cargarse (sin conexión la primera vez, sin WebGL2…), se usa el modo básico 2D.

### Despliegue

Para usar varios hilos de CPU, el servidor debe enviar las cabeceras de aislamiento (ya configuradas en
`vite dev` / `vite preview`):

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: credentialless
```

Sin ellas todo funciona igual, pero la inferencia en CPU usa un solo hilo.

### Reemplazar el motor

`generateLocalVideo(imageFile, prompt, onProgress, options?) => Promise<string>` devuelve una URL `blob:`.
Para conectar un modelo generativo image-to-video basta con reemplazar el cuerpo manteniendo la firma.
