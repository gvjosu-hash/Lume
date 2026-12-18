export function PrivacyBadge() {
  return (
    <div className="group relative">
      <button
        type="button"
        aria-describedby="privacy-tooltip"
        className="flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-medium text-muted transition-colors duration-200 hover:border-sage/50 hover:text-ink focus-visible:text-ink"
      >
        <span className="relative flex h-2 w-2">
          <span className="absolute inset-0 rounded-full bg-sage opacity-40 motion-safe:animate-ping [animation-duration:2.4s]" />
          <span className="relative h-2 w-2 rounded-full bg-sage" />
        </span>
        <span className="hidden min-[400px]:inline">Local • Offline</span>
        <span className="min-[400px]:hidden">Local</span>
      </button>
      <div
        id="privacy-tooltip"
        role="tooltip"
        className="pointer-events-none absolute top-full right-0 z-30 mt-2 w-64 translate-y-1 rounded-lg border border-line bg-surface px-3.5 py-2.5 text-xs leading-relaxed text-ink opacity-0 shadow-xl shadow-black/40 transition-all duration-200 group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:translate-y-0 group-focus-within:opacity-100"
      >
        El procesamiento ocurre en tu navegador. Ninguna foto sale de este equipo.
      </div>
    </div>
  );
}
