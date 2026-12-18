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
  wind: number; // balanceo lento y rígido del fondo (fracción de imagen)
  breathe: number;
  warmth: number;
  /** Descripción corta para la interfaz. */
  summary: string[];
  /** Acciones pedidas que este motor no puede generar (p. ej. "guardar"). */
  unsupported: string[];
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
    zoom: [1.03, 1.08],
    dolly: [0, 0.07],
    shiftFrom: [-0.012, 0],
    shiftTo: [0.012, -0.006],
    orbit: 0,
    wind: 0,
    breathe: 0,
    warmth: 0.1,
    summary: [],
    unsupported: findActions(p),
  };

  const slow = has(p, ['lent', 'suave', 'slow', 'sutil']);

  if (has(p, ['aleja', 'zoom out', 'retrocede', 'abre el plano', 'pull back'])) {
    plan.zoom = [1.14, 1.03];
    plan.dolly = [0.12, 0];
    plan.summary.push('alejamiento');
  } else if (has(p, ['acerca', 'zoom', 'acercamiento', 'push in', 'avanza', 'close'])) {
    plan.zoom = [1.03, slow ? 1.1 : 1.15];
    plan.dolly = [0, slow ? 0.1 : 0.15];
    plan.summary.push('acercamiento 3D');
  }

  let sx = 0;
  let sy = 0;
  if (has(p, ['izquierda', 'left'])) sx = 1;
  if (has(p, ['derecha', 'right'])) sx = -1;
  if (has(p, ['arriba', 'sube', 'up'])) sy = 1;
  if (has(p, ['abajo', 'baja', 'down'])) sy = -1;
  if (sx || sy) {
    const a = slow ? 0.016 : 0.022;
    plan.shiftFrom = [-sx * a, -sy * a * 0.7];
    plan.shiftTo = [sx * a, sy * a * 0.7];
    plan.summary.push('travelling');
  } else if (has(p, ['paneo', 'pan', 'travelling', 'recorre', 'lateral'])) {
    plan.shiftFrom = [-0.022, 0];
    plan.shiftTo = [0.022, 0];
    plan.summary.push('travelling');
  }

  if (has(p, ['orbita', 'gira', 'rodea', 'alrededor', 'orbit', '3d', 'parallax', 'paralaje'])) {
    plan.orbit = 0.018;
    plan.summary.push('órbita');
  }

  if (has(p, ['viento', 'brisa', 'cabello', 'pelo', 'hojas', 'wind', 'hair', 'ondea', 'agua'])) {
    plan.wind = 0.006;
    plan.summary.push('brisa suave');
  }
  if (has(p, ['sonri', 'respira', 'parpade', 'smile', 'vivo', 'breath'])) {
    plan.breathe = 0.006;
    plan.summary.push('respiración');
  }
  if (has(p, ['atardecer', 'calido', 'dorad', 'sunset', 'golden', 'vela', 'fuego'])) {
    plan.warmth = 0.45;
    plan.summary.push('luz cálida');
  }

  if (plan.summary.length === 0) plan.summary.push('movimiento de cámara 3D');
  return plan;
}

/**
 * Verbos de acción de personas u objetos. Este motor anima la cámara y la
 * escena, pero no puede hacer que alguien actúe: se avisa en la interfaz.
 */
const ACTION_STEMS: Array<[string, string]> = [
  ['guard', 'guardar'], ['saca', 'sacar'], ['agarr', 'agarrar'], ['levant', 'levantar'], ['tome', 'tomar'],
  ['toma el', 'tomar'], ['toma la', 'tomar'], ['sostien', 'sostener'], ['camin', 'caminar'], ['corre', 'correr'],
  ['bail', 'bailar'], ['salt', 'saltar'], ['salud', 'saludar'], ['abraz', 'abrazar'], ['besa', 'besar'],
  ['comer$', 'comer'], ['come$', 'comer'], ['comiendo', 'comer'], ['beb', 'beber'], ['escrib', 'escribir'],
  ['lanz', 'lanzar'], ['tira', 'tirar'], ['mete', 'meter'], ['quita', 'quitar'], ['pone', 'poner'],
  ['habl', 'hablar'], ['canta', 'cantar'], ['llor', 'llorar'], ['aplaud', 'aplaudir'], ['senal', 'señalar'],
  ['apunt', 'apuntar'], ['transform', 'transformar'], ['convier', 'convertir'], ['aparec', 'aparecer'],
  ['desaparec', 'desaparecer'], ['voltea', 'voltear'], ['se sienta', 'sentarse'], ['se levanta', 'levantarse'],
  ['mueve la mano', 'mover la mano'], ['mueve el brazo', 'mover el brazo'], ['gira la cabeza', 'girar la cabeza'],
  ['abre los ojos', 'abrir los ojos'], ['cierra los ojos', 'cerrar los ojos'], ['cambia de', 'cambiar'],
  ['walk', 'walk'], ['run', 'run'], ['danc', 'dance'], ['wave', 'wave'], ['pick', 'pick up'],
  ['take', 'take'], ['jump', 'jump'], ['put', 'put'], ['hold', 'hold'], ['eat', 'eat'], ['drink', 'drink'],
];

function findActions(p: string): string[] {
  const words = p.split(/[^a-z0-9]+/);
  const found = new Set<string>();
  for (const [stem, label] of ACTION_STEMS) {
    const hit = stem.includes(' ')
      ? p.includes(stem)
      : stem.endsWith('$')
        ? words.includes(stem.slice(0, -1))
        : words.some((w) => w.startsWith(stem));
    if (hit) found.add(label);
  }
  return [...found];
}

export const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Estado de cámara y efectos en el instante t ∈ [0, 1]. */
export function sampleMotion(plan: MotionPlan, t: number) {
  const e = easeInOut(t);
  const ang = t * Math.PI * 2;
  const tx = lerp(plan.shiftFrom[0], plan.shiftTo[0], e) + plan.orbit * Math.sin(ang);
  const ty = lerp(plan.shiftFrom[1], plan.shiftTo[1], e) + plan.orbit * 0.5 * (1 - Math.cos(ang));
  const sway: [number, number] = [plan.wind * Math.sin(ang * 1.5), plan.wind * 0.3 * Math.sin(ang * 3)];
  // Margen de zoom suficiente para que el desplazamiento nunca muestre bordes.
  const margin = 1 + (Math.max(Math.abs(tx), Math.abs(ty)) * 0.45 + plan.wind) * 2.2;
  const cam: CameraState = {
    zoom: Math.max(lerp(plan.zoom[0], plan.zoom[1], e), margin),
    dolly: lerp(plan.dolly[0], plan.dolly[1], e),
    tx,
    ty,
  };
  const fx: SceneEffects = {
    sway,
    breathe: plan.breathe * Math.sin(ang * 1.5),
    warmth: plan.warmth * (0.6 + 0.4 * e),
  };
  return { cam, fx };
}
