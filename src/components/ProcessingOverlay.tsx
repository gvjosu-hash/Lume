interface ProcessingOverlayProps {
  progress: number; // 0..1
  status: string;
  onCancel: () => void;
}

export function ProcessingOverlay({ progress, status, onCancel }: ProcessingOverlayProps) {
  const pct = Math.round(progress * 100);

  return (
    <div className="absolute inset-0 flex animate-fade-in items-center justify-center bg-canvas/75 px-6 backdrop-blur-[2px]">
      <div className="w-full max-w-sm space-y-4" role="status" aria-live="polite">
        <div className="flex items-baseline justify-between gap-4">
          <p key={status} className="animate-fade-in truncate text-sm text-ink">
            {status}
          </p>
          <span className="font-display text-sm text-amber tabular-nums">{pct}%</span>
        </div>
        <div
          className="h-[3px] w-full overflow-hidden rounded-full bg-line"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
        >
          <div
            className="h-full rounded-full bg-amber transition-[width] duration-150 ease-out"
            style={{ width: `${pct}%` }}
          />
        </div>
        <div className="flex items-center justify-between text-xs text-muted">
          <span>Procesando en este equipo</span>
          <button type="button" onClick={onCancel} className="transition-colors hover:text-ink">
            Cancelar
          </button>
        </div>
      </div>
    </div>
  );
}
