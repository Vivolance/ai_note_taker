import { API_PRESETS, type ApiPreset, OPENAI_COMPATIBLE } from '@/config/constants';
import type { AppSettings } from '@/domain/types';
import { parseServerUrl } from '@/services/server/url';

/*
 * Pure helpers for choosing and describing the model provider, so Settings,
 * the home screen and the request code agree on what "configured" means.
 */

/** The preset whose base URL matches, or null for a custom API. */
export function findApiPreset(baseUrl: string): ApiPreset | null {
  const normalized = baseUrl.trim().replace(/\/+$/, '').toLowerCase();
  return API_PRESETS.find((preset) => preset.baseUrl.toLowerCase() === normalized) ?? null;
}

/** Name used in messages: the preset's name, or the host of a custom API. */
export function apiLabel(baseUrl: string): string {
  const preset = findApiPreset(baseUrl);
  if (preset) return preset.label;
  const parsed = parseServerUrl(baseUrl);
  return parsed.ok ? parsed.value.host : 'The AI service';
}

/** OpenAI-compatible API base for a self-hosted server: "http://pc:8038" → "http://pc:8038/v1". */
export function selfHostedApiBase(serverUrl: string): string {
  const base = serverUrl.trim().replace(/\/+$/, '');
  return /\/v\d+$/i.test(base) ? base : `${base}${OPENAI_COMPATIBLE.selfHostedVersionPath}`;
}

/** Whether the chosen provider has what it needs to write minutes. Custom APIs may not need a key. */
export function isLlmConfigured(settings: AppSettings, keys: { anthropic: boolean; llm: boolean }): boolean {
  switch (settings.llmProvider) {
    case 'claude':
      return keys.anthropic;
    case 'api':
      return (
        Boolean(settings.apiBaseUrl.trim() && settings.apiModel.trim()) &&
        (keys.llm || findApiPreset(settings.apiBaseUrl) === null)
      );
    case 'server':
      return Boolean(settings.serverUrl);
  }
}
