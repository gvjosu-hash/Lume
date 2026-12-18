import { useEffect, useSyncExternalStore } from 'react';
import { modelStatusStore, refreshModelStatus } from '../services/ai/depthClient';

export function useModelStatus() {
  const status = useSyncExternalStore(modelStatusStore.subscribe, modelStatusStore.getSnapshot);
  useEffect(() => {
    void refreshModelStatus();
  }, []);
  return status;
}
