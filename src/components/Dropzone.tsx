import { useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import { ImagePlus } from 'lucide-react';
import { ACCEPTED_IMAGE_TYPES } from '../lib/files';

interface DropzoneProps {
  onFile: (file: File) => void;
  error?: string | null;
}

export function Dropzone({ onFile, error }: DropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);

  const open = () => inputRef.current?.click();

  const onDragEnter = (e: DragEvent) => {
    e.preventDefault();
    depth.current += 1;
    setDragging(true);
  };
  const onDragLeave = (e: DragEvent) => {
    e.preventDefault();
    depth.current = Math.max(0, depth.current - 1);
    if (depth.current === 0) setDragging(false);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    depth.current = 0;
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onFile(file);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      open();
    }
  };

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label="Seleccionar foto"
      onClick={open}
      onKeyDown={onKeyDown}
      onDragEnter={onDragEnter}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className={[
        'group flex h-full w-full animate-fade-in cursor-pointer flex-col items-center justify-center gap-5 rounded-2xl border-2 border-dashed px-6 text-center transition-colors duration-200',
        dragging
          ? 'border-amber bg-amber/[0.06]'
          : 'border-line bg-surface hover:border-[#3a3a42] hover:bg-surface-2/60',
      ].join(' ')}
    >
      <div
        className={[
          'flex h-14 w-14 items-center justify-center rounded-xl border transition-all duration-200',
          dragging
            ? 'scale-105 border-amber/60 text-amber'
            : 'border-line text-muted group-hover:text-ink',
        ].join(' ')}
      >
        <ImagePlus className="h-6 w-6" strokeWidth={1.5} />
      </div>
      <div className="space-y-1.5">
        <p className="text-[15px] font-medium text-ink sm:text-base">
          {dragging ? 'Suelta la foto para cargarla' : 'Arrastra tu foto aquí o haz clic para seleccionarla'}
        </p>
        <p className="text-sm text-muted">Sin cuentas. Sin filas. Sin subir tus fotos.</p>
      </div>
      <p className="text-[11px] tracking-wider text-muted/70 uppercase">JPG · PNG · WEBP</p>
      {error && (
        <p role="alert" className="text-sm text-amber">
          {error}
        </p>
      )}
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPTED_IMAGE_TYPES.join(',')}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onFile(file);
          e.target.value = '';
        }}
      />
    </div>
  );
}
