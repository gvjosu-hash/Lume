import { useMemo } from 'react';
import { AlertCircle, X } from 'lucide-react';
import { planMotion } from './services/render/motionPlan';
import { Header } from './components/Header';
import { Dropzone } from './components/Dropzone';
import { ImageStage } from './components/ImageStage';
import { VideoResult } from './components/VideoResult';
import { PromptBar } from './components/PromptBar';
import { useLumeStudio } from './hooks/useLumeStudio';

export default function App() {
  const studio = useLumeStudio();
  const { phase, file, imageUrl, video, error } = studio;
  const busy = phase === 'processing';
  const canSubmit = !!file && studio.prompt.trim().length > 0 && !busy;
  const plan = useMemo(() => (studio.prompt.trim() ? planMotion(studio.prompt) : null), [studio.prompt]);

  return (
    <div className="flex h-svh flex-col">
      <Header />

      <main className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col overflow-y-auto px-4 pt-5 sm:px-6 sm:pt-8">
        <section
          aria-label="Lienzo"
          className="relative flex min-h-[280px] w-full flex-1 sm:min-h-[360px]"
        >
          {phase === 'empty' || !imageUrl ? (
            <Dropzone onFile={studio.loadFile} error={error} />
          ) : phase === 'result' && video ? (
            <VideoResult
              src={video.url}
              format={video.format}
              engine={video.engine}
              onDownload={studio.download}
              onRegenerate={studio.generate}
              onBack={studio.backToPhoto}
            />
          ) : (
            <ImageStage
              src={imageUrl}
              alt={file?.name ?? 'Foto cargada'}
              processing={busy}
              progress={studio.progress}
              status={studio.status}
              onReplace={studio.loadFile}
              onRemove={studio.removeFile}
              onCancel={studio.cancel}
            />
          )}
        </section>

        {error && phase !== 'empty' && (
          <div
            role="alert"
            className="mt-3 flex animate-fade-in items-start gap-2.5 rounded-xl border border-amber/30 bg-amber/[0.06] px-3.5 py-2.5 text-sm text-ink"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber" strokeWidth={1.75} />
            <p className="flex-1">{error}</p>
            <button type="button" aria-label="Cerrar" onClick={studio.dismissError} className="text-muted hover:text-ink">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        <div className="sticky bottom-0 z-10 shrink-0 bg-canvas pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:pt-5 sm:pb-6">
          <PromptBar
            value={studio.prompt}
            onChange={studio.setPrompt}
            onSubmit={studio.generate}
            canSubmit={canSubmit}
            busy={busy}
            hasImage={!!file}
            plan={plan}
          />
        </div>
      </main>
    </div>
  );
}
