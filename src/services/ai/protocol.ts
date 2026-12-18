import type { AiDevice } from './modelConfig';

export interface FloatMap {
  data: Float32Array;
  width: number;
  height: number;
}

export type WorkerRequest =
  | { type: 'load'; device: AiDevice }
  | { type: 'analyze'; id: number; device: AiDevice; image: Blob; maxSide: number };

export type WorkerResponse =
  | { type: 'download'; loaded: number; total: number }
  | { type: 'ready'; device: AiDevice }
  | { type: 'stage'; id: number; stage: 'matte' | 'depth' }
  | { type: 'scene'; id: number; matte: FloatMap | null; depth: FloatMap | null }
  | { type: 'error'; id?: number; message: string };
