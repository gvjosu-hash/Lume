import { useEffect, useSyncExternalStore } from 'react';
import { modelStatusStore, refreshModelStatus } from '../services/ai/sceneClient';

export function useModelStatus() {
  const status = useSyncExternalStore(modelStatusStore.subscribe, modelStatusStore.getSnapshot);
  useEffect(() => {
    void refreshModelStatus();
  }, []);
  return status;
}
