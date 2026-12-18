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
  App.tsx                         Workspace de una sola pantalla
  hooks/useLumeStudio.ts          Máquina de estados: empty → ready → processing → result
  hooks/useModelStatus.ts         Estado del modelo de IA (descarga, caché, dispositivo)
  services/localVideoEngine.ts    Orquestador: IA → render 3D → codificación
  services/ai/depth.worker.ts     Inferencia en un Web Worker (transformers.js + ONNX Runtime Web)
  services/ai/depthClient.ts      Cliente del worker, caché y fallback WebGPU → CPU
  services/ai/modelConfig.ts      Modelo, variantes y tamaños
  services/render/parallaxRenderer.ts  Shader WebGL2 de paralaje 3D con oclusión
  services/render/motionPlan.ts   Prompt → trayectoria de cámara y efectos
  services/render/flatRenderer.ts Respaldo 2D (sin WebGL2 o sin modelo)
  components/                     Header, ModelStatusChip, PrivacyBadge, Dropzone, ImageStage,
                                  ProcessingOverlay, VideoResult, PromptBar
```

## Motor local con IA

1. **Profundidad con IA** — [Depth Anything V2 Small](https://huggingface.co/onnx-community/depth-anything-v2-small)
   (Apache-2.0) estima qué está cerca y qué lejos. Corre en un Web Worker con WebGPU (fp16, ~50 MB)
   o CPU/WASM multihilo (q8, ~27 MB).
2. **Cámara 3D** — un shader WebGL2 hace raymarching sobre el mapa de profundidad: acercamiento con
   volumen, órbita, travelling, ondulación por viento en siluetas, respiración del primer plano y grado de luz.
3. **Codificación** — `MediaRecorder` graba el lienzo a WebM (MP4 en Safari).

### Qué puede y qué no puede hacer

Lume da vida a la foto moviendo una cámara virtual en 3D (acercar, alejar, órbita, travelling) y con
efectos sutiles (viento en siluetas, respiración, luz cálida). **No es un modelo de video generativo**:
no puede hacer que una persona realice acciones ("guardar el teléfono", "caminar", "saludar"). La barra
de prompt muestra en vivo qué se aplicará y avisa cuando se pide una acción.

Los modelos que sí generan acciones (Wan 2.2, LTX-Video, HunyuanVideo) necesitan varios GB y una GPU
dedicada; hoy no pueden ejecutarse en un navegador ni en un teléfono.

### Privacidad y descarga única

- Los pesos del modelo se descargan **una sola vez** desde Hugging Face y se guardan en la Cache Storage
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
