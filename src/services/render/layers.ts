/**
 * Separación en capas (2.5D): sujeto y fondo.
 *
 * En lugar de deformar la foto píxel a píxel (lo que produce ondas), se
 * divide en dos capas RÍGIDAS:
 *   - primer plano (el sujeto): recorte de persona (MODNet) o, si no hay
 *     persona, la región cercana principal según la profundidad;
 *   - fondo: la foto con el hueco del sujeto rellenado (push-pull) para que,
 *     al mover la cámara, detrás del sujeto no aparezca un agujero.
 * Cada capa solo se escala y desplaza como un todo: nada se estira ni ondula.
 */
import type { FloatMap, SceneAnalysis } from '../ai/sceneClient';

export interface SceneLayers {
  /** Máscara del primer plano (0..1) a la resolución del mapa de profundidad. */
  mask: Float32Array;
  maskWidth: number;
  maskHeight: number;
  /** Fondo con el sujeto borrado, a la resolución de la foto. */
  background: HTMLCanvasElement;
  /** Centro de masa del sujeto en coordenadas UV (0..1). */
  center: [number, number];
  /** Fracción de la imagen ocupada por el sujeto. */
  coverage: number;
}

/* ------------------------------- utilidades ------------------------------- */

function percentiles(data: Float32Array, qs: number[]): number[] {
  const step = Math.max(1, Math.floor(data.length / 20000));
  const sample: number[] = [];
  for (let i = 0; i < data.length; i += step) sample.push(data[i]);
  sample.sort((a, b) => a - b);
  return qs.map((q) => sample[Math.min(sample.length - 1, Math.floor(q * sample.length))]);
}

/** Desenfoque de caja separable O(n). */
function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  if (r < 1) return src;
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const norm = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let acc = 0;
    for (let k = -r; k <= r; k++) acc += src[row + Math.min(w - 1, Math.max(0, k))];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = acc * norm;
      acc += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let k = -r; k <= r; k++) acc += tmp[Math.min(h - 1, Math.max(0, k)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc * norm;
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

/** Umbral de Otsu sobre valores 0..1: separa "cerca" de "lejos". */
function otsu(data: Float32Array): number {
  const bins = 128;
  const hist = new Float64Array(bins);
  for (let i = 0; i < data.length; i++) hist[Math.min(bins - 1, Math.floor(data[i] * bins))]++;
  const total = data.length;
  let sum = 0;
  for (let i = 0; i < bins; i++) sum += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let threshold = bins / 2;
  for (let i = 0; i < bins; i++) {
    wB += hist[i];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += i * hist[i];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) {
      best = between;
      threshold = i;
    }
  }
  return (threshold + 0.5) / bins;
}

/**
 * Elige la región conectada que mejor parece "el sujeto": grande, cerca del
 * centro y sin pegarse a varios bordes (descarta marcos, paredes, suelo).
 */
function pickSubject(bin: Uint8Array, w: number, h: number): Uint8Array {
  const label = new Int32Array(w * h).fill(-1);
  const stack: number[] = [];
  let bestId = -1;
  let bestScore = 0;
  let id = 0;
  for (let i = 0; i < bin.length; i++) {
    if (!bin[i] || label[i] !== -1) continue;
    let size = 0;
    let sx = 0;
    let sy = 0;
    let edges = 0; // bits: izq, der, arriba, abajo
    stack.push(i);
    label[i] = id;
    while (stack.length) {
      const p = stack.pop()!;
      const x = p % w;
      const y = (p / w) | 0;
      size++;
      sx += x;
      sy += y;
      if (x === 0) edges |= 1;
      if (x === w - 1) edges |= 2;
      if (y === 0) edges |= 4;
      if (y === h - 1) edges |= 8;
      const n = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1];
      for (const q of n) {
        if (q >= 0 && bin[q] && label[q] === -1) {
          label[q] = id;
          stack.push(q);
        }
      }
    }
    const area = size / bin.length;
    const dx = sx / size / w - 0.5;
    const dy = sy / size / h - 0.5;
    const centrality = Math.exp(-6 * (dx * dx + dy * dy));
    let sides = 0;
    for (let k = 0; k < 4; k++) if (edges & (1 << k)) sides++;
    // Tocar el borde inferior es normal (cuerpo); tocar laterales/arriba no.
    const lateral = sides - (edges & 8 ? 1 : 0);
    const edgePenalty = lateral >= 2 ? 0.05 : lateral === 1 ? 0.5 : 1;
    const score = Math.sqrt(area) * centrality * edgePenalty * (area > 0.85 ? 0 : 1);
    if (score > bestScore) {
      bestScore = score;
      bestId = id;
    }
    id++;
  }
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < out.length; i++) out[i] = label[i] === bestId ? 1 : 0;
  return out;
}

/**
 * Relleno push-pull: promedia hacia abajo los píxeles conocidos en una
 * pirámide y rellena los huecos desde los niveles gruesos. Rápido y suave.
 */
function pushPullFill(rgb: Float32Array, known: Float32Array, w: number, h: number): Float32Array {
  type Level = { c: Float32Array; a: Float32Array; w: number; h: number };
  const levels: Level[] = [{ c: rgb.slice(), a: known.slice(), w, h }];
  while (levels[levels.length - 1].w > 2 && levels[levels.length - 1].h > 2) {
    const prev = levels[levels.length - 1];
    const nw = Math.ceil(prev.w / 2);
    const nh = Math.ceil(prev.h / 2);
    const c = new Float32Array(nw * nh * 3);
    const a = new Float32Array(nw * nh);
    for (let y = 0; y < nh; y++) {
      for (let x = 0; x < nw; x++) {
        let sa = 0;
        let sr = 0;
        let sg = 0;
        let sb = 0;
        for (let dy = 0; dy < 2; dy++) {
          for (let dx = 0; dx < 2; dx++) {
            const px = Math.min(prev.w - 1, x * 2 + dx);
            const py = Math.min(prev.h - 1, y * 2 + dy);
            const i = py * prev.w + px;
            const wa = prev.a[i];
            sa += wa;
            sr += prev.c[i * 3] * wa;
            sg += prev.c[i * 3 + 1] * wa;
            sb += prev.c[i * 3 + 2] * wa;
          }
        }
        const j = y * nw + x;
        if (sa > 0) {
          c[j * 3] = sr / sa;
          c[j * 3 + 1] = sg / sa;
          c[j * 3 + 2] = sb / sa;
        }
        a[j] = Math.min(1, sa);
      }
    }
    levels.push({ c, a, w: nw, h: nh });
  }
  for (let l = levels.length - 2; l >= 0; l--) {
    const fine = levels[l];
    const coarse = levels[l + 1];
    for (let y = 0; y < fine.h; y++) {
      for (let x = 0; x < fine.w; x++) {
        const i = y * fine.w + x;
        const a = fine.a[i];
        if (a >= 1) continue;
        // muestreo bilineal del nivel grueso
        const fx = Math.min(coarse.w - 1, Math.max(0, (x + 0.5) / 2 - 0.5));
        const fy = Math.min(coarse.h - 1, Math.max(0, (y + 0.5) / 2 - 0.5));
        const x0 = Math.floor(fx);
        const y0 = Math.floor(fy);
        const x1 = Math.min(coarse.w - 1, x0 + 1);
        const y1 = Math.min(coarse.h - 1, y0 + 1);
        const tx = fx - x0;
        const ty = fy - y0;
        for (let k = 0; k < 3; k++) {
          const v =
            (coarse.c[(y0 * coarse.w + x0) * 3 + k] * (1 - tx) + coarse.c[(y0 * coarse.w + x1) * 3 + k] * tx) * (1 - ty) +
            (coarse.c[(y1 * coarse.w + x0) * 3 + k] * (1 - tx) + coarse.c[(y1 * coarse.w + x1) * 3 + k] * tx) * ty;
          fine.c[i * 3 + k] = fine.c[i * 3 + k] * a + v * (1 - a);
        }
        fine.a[i] = 1;
      }
    }
  }
  return levels[0].c;
}

/* --------------------------------- API ----------------------------------- */

/** Máscara del sujeto a partir de la profundidad (cuando no hay persona). */
function maskFromDepth(depth: FloatMap): { soft: Float32Array; bin: Uint8Array } {
  const { width: dw, height: dh } = depth;
  const [lo, hi] = percentiles(depth.data, [0.02, 0.98]);
  const range = Math.max(1e-6, hi - lo);
  let d: Float32Array = new Float32Array(depth.data.length);
  for (let i = 0; i < d.length; i++) d[i] = Math.min(1, Math.max(0, (depth.data[i] - lo) / range));
  d = boxBlur(d, dw, dh, 1);
  const t = otsu(d);
  let bin: Uint8Array = new Uint8Array(d.length);
  for (let i = 0; i < d.length; i++) bin[i] = d[i] > t ? 1 : 0;
  bin = fillHoles(pickSubject(bin, dw, dh), dw, dh);
  const feather = Math.max(1, Math.round(Math.max(dw, dh) / 260));
  const soft = boxBlur(boxBlur(Float32Array.from(bin), dw, dh, feather), dw, dh, feather);
  return { soft, bin };
}

/** Rellena huecos internos (zonas de fondo no conectadas con el borde). */
function fillHoles(bin: Uint8Array, w: number, h: number): Uint8Array {
  const outside = new Uint8Array(bin.length);
  const stack: number[] = [];
  const seed = (i: number) => {
    if (!bin[i] && !outside[i]) {
      outside[i] = 1;
      stack.push(i);
    }
  };
  for (let x = 0; x < w; x++) {
    seed(x);
    seed((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    seed(y * w);
    seed(y * w + w - 1);
  }
  while (stack.length) {
    const p = stack.pop()!;
    const x = p % w;
    const y = (p / w) | 0;
    if (x > 0) seed(p - 1);
    if (x < w - 1) seed(p + 1);
    if (y > 0) seed(p - w);
    if (y < h - 1) seed(p + w);
  }
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < out.length; i++) out[i] = outside[i] ? 0 : 1;
  return out;
}

/** Máscara del sujeto a partir del recorte de persona (alfa suave de MODNet). */
function maskFromMatte(matte: FloatMap): { soft: Float32Array; bin: Uint8Array } {
  const soft = new Float32Array(matte.data.length);
  for (let i = 0; i < soft.length; i++) {
    const v = Math.min(1, Math.max(0, (matte.data[i] - 0.06) / 0.84));
    soft[i] = v * v * (3 - 2 * v); // smoothstep: borde limpio, conserva mechones
  }
  // Todas las personas recortadas forman la capa delantera (sin huecos).
  let bin: Uint8Array = new Uint8Array(soft.length);
  for (let i = 0; i < soft.length; i++) bin[i] = matte.data[i] > 0.5 ? 1 : 0;
  bin = fillHoles(bin, matte.width, matte.height);
  for (let i = 0; i < soft.length; i++) if (bin[i]) soft[i] = Math.max(soft[i], 0.98);
  return { soft, bin };
}

export function buildLayers(image: ImageBitmap, scene: SceneAnalysis): SceneLayers {
  const map = (scene.matte ?? scene.depth)!;
  const { width: dw, height: dh } = map;
  const { soft: mask, bin } = scene.matte ? maskFromMatte(scene.matte) : maskFromDepth(map);

  let count = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < bin.length; i++) {
    if (!bin[i]) continue;
    count++;
    cx += i % dw;
    cy += (i / dw) | 0;
  }
  const coverage = count / bin.length;
  const center: [number, number] = count ? [cx / count / dw, cy / count / dh] : [0.5, 0.5];

  // 3 · Fondo: borrar el sujeto (con margen) y rellenar con push-pull.
  const W = image.width;
  const H = image.height;
  const background = document.createElement('canvas');
  background.width = W;
  background.height = H;
  const bctx = background.getContext('2d')!;
  bctx.drawImage(image, 0, 0);

  if (count > 0) {
    const scale = Math.min(1, 384 / Math.max(W, H));
    const sw = Math.max(8, Math.round(W * scale));
    const sh = Math.max(8, Math.round(H * scale));
    const small = document.createElement('canvas');
    small.width = sw;
    small.height = sh;
    const sctx = small.getContext('2d', { willReadFrequently: true })!;
    sctx.drawImage(image, 0, 0, sw, sh);
    const px = sctx.getImageData(0, 0, sw, sh);

    // Hueco = máscara dilatada (vía desenfoque) remuestreada a sw×sh.
    // Margen pequeño: borra el contorno del sujeto (mechones) pero conserva
    // nítido el fondo real alrededor; el relleno solo aparece al moverse.
    const grow = Math.max(2, Math.round(Math.max(dw, dh) / 150));
    const grown = boxBlur(boxBlur(Float32Array.from(bin), dw, dh, grow), dw, dh, grow);
    const hole = new Float32Array(sw * sh);
    for (let y = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++) {
        const mx = Math.min(dw - 1, Math.floor(((x + 0.5) / sw) * dw));
        const my = Math.min(dh - 1, Math.floor(((y + 0.5) / sh) * dh));
        hole[y * sw + x] = Math.min(1, grown[my * dw + mx] * 2.5);
      }
    }
    const rgb = new Float32Array(sw * sh * 3);
    const known = new Float32Array(sw * sh);
    for (let i = 0; i < sw * sh; i++) {
      rgb[i * 3] = px.data[i * 4];
      rgb[i * 3 + 1] = px.data[i * 4 + 1];
      rgb[i * 3 + 2] = px.data[i * 4 + 2];
      known[i] = hole[i] > 0.05 ? 0 : 1;
    }
    const filled = pushPullFill(rgb, known, sw, sh);
    for (let i = 0; i < sw * sh; i++) {
      px.data[i * 4] = filled[i * 3];
      px.data[i * 4 + 1] = filled[i * 3 + 1];
      px.data[i * 4 + 2] = filled[i * 3 + 2];
      px.data[i * 4 + 3] = Math.round(Math.min(1, hole[i] * 1.5) * 255);
    }
    sctx.putImageData(px, 0, 0);
    bctx.imageSmoothingQuality = 'high';
    bctx.drawImage(small, 0, 0, W, H);
  }

  return { mask, maskWidth: dw, maskHeight: dh, background, center, coverage };
}
