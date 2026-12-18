import { AlertTriangle, Check, Cpu, Download, Loader2 } from 'lucide-react';
import { loadDepthModel } from '../services/ai/depthClient';
import { DEPTH_MODEL_LABEL } from '../services/ai/modelConfig';
import { useModelStatus } from '../hooks/useModelStatus';

const deviceName = (d: string | null) => (d === 'webgpu' ? 'WebGPU' : 'CPU');

/** Estado del modelo de IA local: descarga única, caché y dispositivo. */
export function ModelStatusChip() {
  const s = useModelStatus();
  if (s.phase === 'checking') return null;

  const pct = s.total > 0 ? Math.round((s.loaded / s.total) * 100) : 0;
  const busy = s.phase === 'downloading' || s.phase === 'loading';
  const canClick = s.phase === 'idle' || s.phase === 'error';

  let icon = <Cpu className="h-3.5 w-3.5" strokeWidth={1.75} />;
  let text: string;
  let short: string;
  let tip: string;
  let tone = 'text-muted';

  switch (s.phase) {
    case 'idle':
      if (s.cached) {
        text = 'IA en caché';
        short = 'IA';
        tip = `${DEPTH_MODEL_LABEL} ya está guardado en este navegador. No se volverá a descargar.`;
      } else {
        icon = <Download className="h-3.5 w-3.5" strokeWidth={1.75} />;
        text = `Descargar IA · ${s.sizeMB} MB`;
        short = `${s.sizeMB} MB`;
        tip = `Descarga ${DEPTH_MODEL_LABEL} (${s.sizeMB} MB) una sola vez. Queda guardado en este navegador y se ejecuta en tu equipo. Tus fotos nunca se suben.`;
      }
      break;
    case 'downloading':
      icon = <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} />;
      text = `Descargando IA · ${pct}%`;
      short = `${pct}%`;
      tip = 'Descarga única del modelo. Después funcionará sin conexión.';
      tone = 'text-amber';
      break;
    case 'loading':
      icon = <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} />;
      text = 'Cargando IA…';
      short = 'IA';
      tip = 'Inicializando el modelo desde la caché local.';
      break;
    case 'ready':
      icon = <Check className="h-3.5 w-3.5" strokeWidth={2} />;
      text = `IA lista · ${deviceName(s.device)}`;
      short = 'IA';
      tip = `${DEPTH_MODEL_LABEL} cargado en ${deviceName(s.device)}. Todo se procesa en este equipo.`;
      tone = 'text-ink';
      break;
    default:
      icon = <AlertTriangle className="h-3.5 w-3.5" strokeWidth={1.75} />;
      text = 'IA no disponible';
      short = 'IA';
      tip = `No se pudo cargar el modelo (${s.error ?? 'error desconocido'}). Se usará el modo básico. Haz clic para reintentar.`;
      tone = 'text-amber';
  }

  return (
    <div className="group relative">
      <button
        type="button"
        disabled={!canClick}
        onClick={() => void loadDepthModel().catch(() => undefined)}
        aria-label={text}
        className={[
          'relative flex items-center gap-1.5 overflow-hidden rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-medium transition-colors duration-200',
          tone,
          canClick ? 'cursor-pointer hover:border-amber/50 hover:text-ink' : 'cursor-default',
        ].join(' ')}
      >
        {icon}
        <span className="hidden sm:inline">{text}</span>
        <span className="sm:hidden">{short}</span>
        {busy && s.total > 0 && (
          <span className="absolute bottom-0 left-0 h-[2px] bg-amber transition-[width] duration-200" style={{ width: `${pct}%` }} />
        )}
      </button>
      <div
        role="tooltip"
        className="pointer-events-none absolute top-full right-0 z-30 mt-2 w-64 translate-y-1 rounded-lg border border-line bg-surface px-3.5 py-2.5 text-xs leading-relaxed text-ink opacity-0 shadow-xl shadow-black/40 transition-all duration-200 group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:translate-y-0 group-focus-within:opacity-100"
      >
        {tip}
      </div>
    </div>
  );
}
