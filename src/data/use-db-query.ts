import { type SQLiteDatabase, useSQLiteContext } from 'expo-sqlite';
import { useEffect, useRef, useState } from 'react';

import { toError } from '@/lib/errors';

import { type DataChannel, subscribe } from './events';

export type QueryState<T> =
  | { status: 'loading'; data?: undefined; error?: undefined }
  | { status: 'success'; data: T; error?: undefined }
  | { status: 'error'; data?: undefined; error: Error };

/**
 * Runs an async query against the app database and re-runs it whenever `key`
 * changes or one of `channels` is notified. Previous data stays visible while a
 * refresh is in flight, so lists don't flicker.
 */
export function useDbQuery<T>(
  key: string,
  query: (db: SQLiteDatabase) => Promise<T>,
  channels: readonly DataChannel[],
): QueryState<T> {
  const db = useSQLiteContext();
  const queryRef = useRef(query);
  const [state, setState] = useState<QueryState<T>>({ status: 'loading' });
  const [version, setVersion] = useState(0);
  const channelsKey = channels.join(',');

  useEffect(() => {
    queryRef.current = query;
  });

  useEffect(() => {
    const watched = new Set(channelsKey.split(','));
    return subscribe((changed) => {
      for (const channel of changed) {
        if (watched.has(channel)) {
          setVersion((value) => value + 1);
          return;
        }
      }
    });
  }, [channelsKey]);

  useEffect(() => {
    let cancelled = false;
    queryRef.current(db).then(
      (data) => {
        if (!cancelled) setState({ status: 'success', data });
      },
      (error: unknown) => {
        if (!cancelled) setState({ status: 'error', error: toError(error) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [db, key, version]);

  return state;
}
