import { useRef, type ReactNode } from 'react';
import { ImageUp, X } from 'lucide-react';
import { ACCEPTED_IMAGE_TYPES } from '../lib/files';
import { ProcessingOverlay } from './ProcessingOverlay';

interface ImageStageProps {
  src: string;
  alt: string;
  processing: boolean;
  progress: number;
  status: string;
  onReplace: (file: File) => void;
  onRemove: () => void;
  onCancel: () => void;
}

export function ImageStage({ src, alt, processing, progress, status, onReplace, onRemove, onCancel }: ImageStageProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <div className="relative flex h-full w-full animate-fade-in items-center justify-center overflow-hidden rounded-2xl border border-line bg-surface">
      <div className="absolute inset-0 flex items-center justify-center p-2 sm:p-3">
        <img
          src={src}
          alt={alt}
          draggable={false}
          className={[
            'max-h-full max-w-full rounded-xl object-contain transition-[filter,transform] duration-500',
            processing ? 'scale-[0.99] blur-[1px]' : '',
          ].join(' ')}
        />
      </div>

      {!processing && (
        <div className="absolute top-3 right-3 flex gap-1.5">
          <StageButton label="Cambiar foto" onClick={() => inputRef.current?.click()}>
            <ImageUp className="h-4 w-4" strokeWidth={1.75} />
            <span className="hidden sm:inline">Cambiar</span>
          </StageButton>
          <StageButton label="Quitar foto" onClick={onRemove}>
            <X className="h-4 w-4" strokeWidth={1.75} />
          </StageButton>
          <input
            ref={inputRef}
            type="file"
            accept={ACCEPTED_IMAGE_TYPES.join(',')}
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onReplace(file);
              e.target.value = '';
            }}
          />
        </div>
      )}

      {processing && <ProcessingOverlay progress={progress} status={status} onCancel={onCancel} />}
    </div>
  );
}

function StageButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="flex h-8 items-center gap-1.5 rounded-lg border border-line bg-canvas/80 px-2.5 text-xs font-medium text-muted backdrop-blur-sm transition-colors duration-200 hover:border-[#3a3a42] hover:text-ink"
    >
      {children}
    </button>
  );
}
