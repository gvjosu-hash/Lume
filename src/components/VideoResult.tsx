import { ArrowLeft, Download, RotateCcw } from 'lucide-react';
import type { EngineInfo } from '../services/localVideoEngine';

interface VideoResultProps {
  src: string;
  format: 'mp4' | 'webm';
  engine: EngineInfo | null;
  onDownload: () => void;
  onRegenerate: () => void;
  onBack: () => void;
}

export function VideoResult({ src, format, engine, onDownload, onRegenerate, onBack }: VideoResultProps) {
  return (
    <div className="flex h-full w-full animate-fade-in flex-col overflow-hidden rounded-2xl border border-line bg-surface">
      <div className="relative min-h-0 flex-1">
        <div className="absolute inset-0 flex items-center justify-center p-2 sm:p-3">
        <video
          key={src}
          src={src}
          className="max-h-full max-w-full rounded-xl bg-canvas object-contain"
          autoPlay
          loop
          muted
          playsInline
          controls
        />
        </div>
        {engine && (
          <div className="pointer-events-none absolute top-4 left-4 flex items-center gap-1.5 rounded-md bg-canvas/80 px-2 py-1 text-[11px] text-muted backdrop-blur-sm sm:top-5 sm:left-5">
            <span className={['h-1.5 w-1.5 rounded-full', engine.mode === 'ai-depth' ? 'bg-sage' : 'bg-muted'].join(' ')} />
            {engine.label}
            <span className="hidden text-muted/70 sm:inline">· {engine.effects.join(', ')}</span>
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-3 py-2.5 sm:px-4">
        <button
          type="button"
          onClick={onBack}
          className="flex h-9 items-center gap-2 rounded-lg px-2.5 text-sm text-muted transition-colors hover:bg-surface-2 hover:text-ink"
        >
          <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
          Volver a la foto
        </button>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onRegenerate}
            className="flex h-9 items-center gap-2 rounded-lg border border-line px-3 text-sm text-ink transition-colors hover:border-[#3a3a42] hover:bg-surface-2"
          >
            <RotateCcw className="h-4 w-4" strokeWidth={1.75} />
            Regenerar
          </button>
          <button
            type="button"
            onClick={onDownload}
            className="flex h-9 items-center gap-2 rounded-lg bg-amber px-3.5 text-sm font-medium text-canvas transition-colors hover:bg-amber-hover"
          >
            <Download className="h-4 w-4" strokeWidth={2} />
            Descargar {format.toUpperCase()}
          </button>
        </div>
      </div>
    </div>
  );
}
