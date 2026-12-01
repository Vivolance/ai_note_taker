/**
 * Minimal change-notification bus. Repositories call `notifyChange` after a
 * write and `useDbQuery` re-runs any query that depends on those channels.
 */
export type DataChannel = 'meetings' | 'action_items' | 'memory' | 'settings' | 'secrets';

type Listener = (changed: ReadonlySet<DataChannel>) => void;

const listeners = new Set<Listener>();

export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function notifyChange(...channels: DataChannel[]): void {
  const changed = new Set(channels);
  for (const listener of [...listeners]) listener(changed);
}
