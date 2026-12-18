import type { AiDevice } from './modelConfig';

export type WorkerRequest =
  | { type: 'load'; device: AiDevice }
  | { type: 'estimate'; id: number; device: AiDevice; image: Blob; maxSide: number };

export type WorkerResponse =
  | { type: 'download'; loaded: number; total: number }
  | { type: 'ready'; device: AiDevice }
  | { type: 'depth'; id: number; data: Float32Array; width: number; height: number }
  | { type: 'error'; id?: number; message: string };
