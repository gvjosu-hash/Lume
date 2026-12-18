/**
 * Traduce el prompt (español / inglés) a un plan de cámara y efectos.
 * Es intencionadamente simple y determinista; un motor generativo real
 * reemplazaría esta capa por condicionamiento de texto.
 */
import type { CameraState, SceneEffects } from './parallaxRenderer';

export interface MotionPlan {
  zoom: [number, number];
  dolly: [number, number];
  shiftFrom: [number, number];
  shiftTo: [number, number];
  orbit: number; // radio de órbita circular (paralaje)
  wind: number;
  breathe: number;
  warmth: number;
  /** Descripción corta para la interfaz. */
  summary: string[];
}

/**
 * Coincidencia por inicio de palabra ("acerca" ⇒ "acercamiento", pero "vela"
 * no ⇒ "revelando"). Las claves con espacios se buscan como frase.
 */
function has(text: string, keys: string[]): boolean {
  const words = text.split(/[^a-z0-9]+/);
  return keys.some((k) => (k.includes(' ') ? text.includes(k) : words.some((w) => w.startsWith(k))));
}

export function planMotion(prompt: string): MotionPlan {
  const p = prompt
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const plan: MotionPlan = {
    zoom: [1.04, 1.1],
    dolly: [0, 0.18],
    shiftFrom: [-0.02, 0],
    shiftTo: [0.02, -0.01],
    orbit: 0,
    wind: 0,
    breathe: 0,
    warmth: 0.1,
    summary: [],
  };

  const slow = has(p, ['lent', 'suave', 'slow', 'sutil']);

  if (has(p, ['aleja', 'zoom out', 'retrocede', 'abre el plano', 'pull back'])) {
    plan.zoom = [1.18, 1.04];
    plan.dolly = [0.28, 0];
    plan.summary.push('alejamiento');
  } else if (has(p, ['acerca', 'zoom', 'acercamiento', 'push in', 'avanza', 'close'])) {
    plan.zoom = [1.03, slow ? 1.12 : 1.18];
    plan.dolly = [0, slow ? 0.22 : 0.3];
    plan.summary.push('acercamiento 3D');
  }

  let sx = 0;
  let sy = 0;
  if (has(p, ['izquierda', 'left'])) sx = 1;
  if (has(p, ['derecha', 'right'])) sx = -1;
  if (has(p, ['arriba', 'sube', 'up'])) sy = 1;
  if (has(p, ['abajo', 'baja', 'down'])) sy = -1;
  if (sx || sy) {
    const a = slow ? 0.035 : 0.05;
    plan.shiftFrom = [-sx * a, -sy * a * 0.7];
    plan.shiftTo = [sx * a, sy * a * 0.7];
    plan.summary.push('travelling');
  } else if (has(p, ['paneo', 'pan', 'travelling', 'recorre', 'lateral'])) {
    plan.shiftFrom = [-0.05, 0];
    plan.shiftTo = [0.05, 0];
    plan.summary.push('travelling');
  }

  if (has(p, ['orbita', 'gira', 'rodea', 'alrededor', 'orbit', '3d', 'parallax', 'paralaje'])) {
    plan.orbit = 0.04;
    plan.summary.push('órbita');
  }

  if (has(p, ['viento', 'brisa', 'cabello', 'pelo', 'hojas', 'wind', 'hair', 'ondea', 'agua'])) {
    plan.wind = 0.0022;
    plan.summary.push('viento');
  }
  if (has(p, ['sonri', 'respira', 'parpade', 'smile', 'vivo', 'breath'])) {
    plan.breathe = 0.012;
    plan.summary.push('respiración');
  }
  if (has(p, ['atardecer', 'calido', 'dorad', 'sunset', 'golden', 'vela', 'fuego'])) {
    plan.warmth = 0.45;
    plan.summary.push('luz cálida');
  }

  if (plan.summary.length === 0) plan.summary.push('movimiento de cámara 3D');
  return plan;
}

export const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Estado de cámara y efectos en el instante t ∈ [0, 1]. */
export function sampleMotion(plan: MotionPlan, t: number, durationSec: number, focus: number) {
  const e = easeInOut(t);
  const ang = t * Math.PI * 2;
  const tx = lerp(plan.shiftFrom[0], plan.shiftTo[0], e) + plan.orbit * Math.sin(ang);
  const ty = lerp(plan.shiftFrom[1], plan.shiftTo[1], e) + plan.orbit * 0.5 * (1 - Math.cos(ang));
  // Margen de zoom suficiente para que el desplazamiento nunca muestre bordes.
  const margin = 1 + Math.max(Math.abs(tx), Math.abs(ty)) * 1.2;
  const cam: CameraState = {
    zoom: Math.max(lerp(plan.zoom[0], plan.zoom[1], e), margin),
    dolly: lerp(plan.dolly[0], plan.dolly[1], e),
    tx,
    ty,
  };
  const fx: SceneEffects = {
    focus,
    wind: plan.wind,
    breathe: plan.breathe * Math.sin(ang * 1.5),
    warmth: plan.warmth * (0.6 + 0.4 * e),
    time: t * durationSec,
  };
  return { cam, fx };
}
