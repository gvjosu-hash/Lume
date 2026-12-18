import { useEffect, useRef, type FormEvent, type KeyboardEvent } from 'react';
import { Sparkles } from 'lucide-react';

const SUGGESTIONS = [
  { label: 'Zoom lento', prompt: 'La cámara se acerca lentamente hacia el sujeto, con un movimiento suave y cinematográfico' },
  { label: 'Movimiento de viento', prompt: 'Una brisa suave mueve el cabello y la ropa mientras la cámara permanece casi quieta' },
  { label: 'Órbita 3D', prompt: 'La cámara orbita suavemente alrededor del sujeto, revelando la profundidad de la escena' },
  { label: 'Sonrisa sutil', prompt: 'El sujeto esboza una sonrisa sutil y respira con calma, luz cálida de atardecer' },
];

const MAX_ROWS_HEIGHT = 120;

interface PromptBarProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  canSubmit: boolean;
  busy: boolean;
  hasImage: boolean;
}

export function PromptBar({ value, onChange, onSubmit, canSubmit, busy, hasImage }: PromptBarProps) {
  const ref = useRef<HTMLTextAreaElement>(null);

  // Auto-crecimiento: una línea por defecto, crece hasta un máximo discreto.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      el.style.height = 'auto';
      el.style.height = `${Math.min(el.scrollHeight, MAX_ROWS_HEIGHT)}px`;
    };
    fit();
    // Recalcular también cuando cambia el ancho (resize, botón "Generando").
    let lastWidth = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth !== lastWidth) {
        lastWidth = el.clientWidth;
        fit();
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [value]);

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (canSubmit) onSubmit();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  const hint = !hasImage ? 'Carga una foto para empezar' : !value.trim() ? 'Describe la escena para generar' : undefined;

  return (
    <form
      onSubmit={submit}
      className="w-full rounded-2xl border border-line bg-surface p-2.5 shadow-2xl shadow-black/40 transition-colors focus-within:border-[#3a3a42] sm:p-3"
    >
      <div className="flex items-end gap-2 sm:gap-3">
        <label htmlFor="prompt" className="sr-only">
          Prompt
        </label>
        <textarea
          id="prompt"
          ref={ref}
          rows={1}
          value={value}
          disabled={busy}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Describe qué pasa en la escena... (ej. la cámara se acerca lentamente mientras el viento mueve el cabello)"
          className="max-h-[120px] min-h-[44px] flex-1 resize-none bg-transparent px-2 py-2.5 text-[15px] leading-6 text-ink placeholder:text-muted focus:outline-none focus-visible:outline-none disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={!canSubmit}
          title={hint}
          className="flex h-11 shrink-0 items-center justify-center gap-2 sm:min-w-[128px] rounded-xl bg-amber px-4 text-sm font-medium text-canvas transition-all duration-200 hover:bg-amber-hover active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-line disabled:text-muted disabled:active:scale-100 sm:px-5"
        >
          <Sparkles className={['h-4 w-4', busy ? 'motion-safe:animate-pulse' : ''].join(' ')} strokeWidth={2} />
          <span className="hidden sm:inline">{busy ? 'Generando' : 'Generar'}</span>
          <span className="sr-only sm:hidden">Generar</span>
        </button>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5 px-1">
        {SUGGESTIONS.map((s) => (
          <button
            key={s.label}
            type="button"
            disabled={busy}
            onClick={() => {
              onChange(s.prompt);
              ref.current?.focus();
            }}
            className="rounded-full border border-line px-2.5 py-1 text-xs text-muted transition-colors duration-200 hover:border-amber/50 hover:text-ink disabled:pointer-events-none disabled:opacity-50"
          >
            {s.label}
          </button>
        ))}
        {hint && <span className="ml-auto hidden text-xs text-muted/70 md:inline">{hint}</span>}
      </div>
    </form>
  );
}
