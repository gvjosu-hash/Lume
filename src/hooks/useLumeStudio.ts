import { useCallback, useEffect, useRef, useState } from 'react';
import { extensionForMime, generateLocalVideo, type EngineInfo } from '../services/localVideoEngine';
import { baseName, downloadUrl, isAcceptedImage } from '../lib/files';

export type Phase = 'empty' | 'ready' | 'processing' | 'result';

interface ResultVideo {
  url: string;
  format: 'mp4' | 'webm';
  engine: EngineInfo | null;
}

/** Estado del workspace: foto → prompt → progreso → resultado. Todo en memoria local. */
export function useLumeStudio() {
  const [file, setFile] = useState<File | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [video, setVideo] = useState<ResultVideo | null>(null);
  const [prompt, setPrompt] = useState('');
  const [phase, setPhase] = useState<Phase>('empty');
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState('');
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Liberar blobs locales cuando se reemplazan o al desmontar.
  useEffect(() => () => void (imageUrl && URL.revokeObjectURL(imageUrl)), [imageUrl]);
  useEffect(() => () => void (video && URL.revokeObjectURL(video.url)), [video]);
  useEffect(() => () => abortRef.current?.abort(), []);

  const loadFile = useCallback((next: File) => {
    if (!isAcceptedImage(next)) {
      setError('Formato no compatible. Usa JPG, PNG o WEBP.');
      return;
    }
    abortRef.current?.abort();
    setError(null);
    setFile(next);
    setImageUrl(URL.createObjectURL(next));
    setVideo(null);
    setPhase('ready');
  }, []);

  const removeFile = useCallback(() => {
    abortRef.current?.abort();
    setFile(null);
    setImageUrl(null);
    setVideo(null);
    setError(null);
    setPhase('empty');
  }, []);

  const generate = useCallback(async () => {
    if (!file || !prompt.trim()) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setError(null);
    setProgress(0);
    setStatus('Iniciando motor local…');
    setPhase('processing');

    let engine: EngineInfo | null = null;
    try {
      const url = await generateLocalVideo(
        file,
        prompt.trim(),
        (p, s) => {
          if (controller.signal.aborted) return;
          setProgress(p);
          setStatus(s);
        },
        { signal: controller.signal, onEngine: (info) => (engine = info) },
      );
      if (controller.signal.aborted) {
        URL.revokeObjectURL(url);
        return;
      }
      const type = (await fetch(url).then((r) => r.blob())).type;
      setVideo({ url, format: extensionForMime(type), engine });
      setPhase('result');
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : 'No se pudo generar el video.');
      setPhase('ready');
    }
  }, [file, prompt]);

  const cancel = useCallback(() => {
    abortRef.current?.abort();
    setPhase(file ? 'ready' : 'empty');
  }, [file]);

  const backToPhoto = useCallback(() => setPhase(file ? 'ready' : 'empty'), [file]);

  const download = useCallback(() => {
    if (!video || !file) return;
    downloadUrl(video.url, `lume-${baseName(file)}.${video.format}`);
  }, [video, file]);

  return {
    phase,
    file,
    imageUrl,
    video,
    prompt,
    setPrompt,
    progress,
    status,
    error,
    dismissError: () => setError(null),
    loadFile,
    removeFile,
    generate,
    cancel,
    backToPhoto,
    download,
  };
}
