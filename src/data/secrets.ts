import * as SecureStore from 'expo-secure-store';

import { notifyChange } from './events';

/**
 * API keys live in the iOS Keychain / Android Keystore, never in SQLite,
 * logs or app state that could be backed up.
 */
export type SecretName = 'anthropic' | 'llm' | 'deepgram' | 'openai' | 'server';

const STORE_KEYS: Record<SecretName, string> = {
  anthropic: 'mething.api_key.anthropic',
  /** Key for the OpenAI-compatible AI service chosen for minutes (llmProvider "api"). */
  llm: 'mething.api_key.llm',
  deepgram: 'mething.api_key.deepgram',
  openai: 'mething.api_key.openai',
  server: 'mething.server_token',
};

const OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export async function getSecret(name: SecretName): Promise<string | null> {
  return SecureStore.getItemAsync(STORE_KEYS[name], OPTIONS);
}

export async function setSecret(name: SecretName, value: string): Promise<void> {
  const trimmed = value.trim();
  if (trimmed) await SecureStore.setItemAsync(STORE_KEYS[name], trimmed, OPTIONS);
  else await SecureStore.deleteItemAsync(STORE_KEYS[name], OPTIONS);
  notifyChange('secrets');
}

export async function getSecretStatus(): Promise<Record<SecretName, boolean>> {
  const names = Object.keys(STORE_KEYS) as SecretName[];
  const values = await Promise.all(names.map(getSecret));
  return Object.fromEntries(names.map((name, index) => [name, Boolean(values[index])])) as Record<SecretName, boolean>;
}

/** "sk-ant-api03-abc…wxyz" style preview that never reveals the full key. */
export function maskSecret(value: string): string {
  if (value.length <= 10) return '••••••';
  return `${value.slice(0, 6)}…${value.slice(-4)}`;
}
