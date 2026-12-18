interface LogoProps {
  className?: string;
}

/** Isotipo: visor de cámara de 4 esquinas finas con un rombo de luz al centro. */
export function LogoMark({ className = 'h-7 w-7' }: LogoProps) {
  return (
    <svg viewBox="0 0 32 32" fill="none" aria-hidden="true" className={className}>
      <g stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 10V4h6" />
        <path d="M22 4h6v6" />
        <path d="M28 22v6h-6" />
        <path d="M10 28H4v-6" />
      </g>
      <path d="M16 10.5 21.5 16 16 21.5 10.5 16Z" fill="#E5A93B" />
    </svg>
  );
}

export function Logo() {
  return (
    <div className="flex items-center gap-3 select-none">
      <LogoMark className="h-7 w-7 text-ink" />
      <span className="font-display text-[15px] font-medium tracking-[0.2em] text-ink">LUME</span>
    </div>
  );
}
