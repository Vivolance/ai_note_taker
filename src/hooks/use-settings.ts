import { DEFAULT_SETTINGS } from '@/config/constants';
import { getSecretStatus, type SecretName } from '@/data/secrets';
import { getSettings } from '@/data/settings-repo';
import { useDbQuery } from '@/data/use-db-query';
import type { AppSettings } from '@/domain/types';

export function useSettings(): AppSettings {
  const result = useDbQuery('settings', getSettings, ['settings']);
  return result.data ?? DEFAULT_SETTINGS;
}

/** Which API keys are configured (never the keys themselves). */
export function useSecretStatus(): Record<SecretName, boolean> | undefined {
  return useDbQuery('secrets', () => getSecretStatus(), ['secrets']).data;
}
