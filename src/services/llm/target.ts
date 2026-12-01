import type { SQLiteDatabase } from 'expo-sqlite';

import { LLM } from '@/config/constants';
import { getSecret } from '@/data/secrets';
import type { AppSettings, ClaudeModelId } from '@/domain/types';
import { AppError } from '@/lib/errors';
import { getServerConnection, type ServerConnection } from '@/services/server/client';
import { parseServerUrl } from '@/services/server/url';

import { apiLabel, findApiPreset, selfHostedApiBase } from './providers';

export interface ClaudeTarget {
  provider: 'claude';
  apiKey: string;
  model: ClaudeModelId;
}

/** An OpenAI-compatible API: a cloud AI service or a self-hosted server. */
export interface CompatibleEndpoint {
  /** `baseUrl` is the API base including the version, e.g. "https://api.openai.com/v1". */
  connection: ServerConnection;
  /** Names the provider in messages, e.g. "OpenAI" or "Your server". */
  label: string;
}

export interface CompatibleTarget extends CompatibleEndpoint {
  provider: 'openai-compatible';
  /** Empty means the first chat model the endpoint lists. */
  model: string;
  /**
   * The model's context window in tokens, when it's small enough to matter
   * (self-hosted). Long transcripts are condensed in parts to fit it.
   */
  contextTokens?: number;
  /** Per-request time limit; self-hosted models can be slow. */
  timeoutMs?: number;
}

/** Where minutes and answers are generated, with everything needed to call it. */
export type LlmTarget = ClaudeTarget | CompatibleTarget;

/** The OpenAI-compatible endpoint for the "api" or "server" provider, with its key or token. */
export async function resolveCompatibleEndpoint(
  db: SQLiteDatabase,
  settings: AppSettings,
  provider: 'api' | 'server',
): Promise<CompatibleEndpoint> {
  if (provider === 'server') {
    const connection = await getServerConnection(db);
    if (!connection) {
      throw new AppError('not_configured', 'Add your server address under Server connection in Settings.');
    }
    return { connection: { ...connection, baseUrl: selfHostedApiBase(connection.baseUrl) }, label: 'Your server' };
  }

  const parsed = parseServerUrl(settings.apiBaseUrl);
  if (!parsed.ok) throw new AppError('not_configured', 'Enter the AI service’s API address in Settings.');
  const label = apiLabel(parsed.value.url);
  const key = await getSecret('llm');
  // Custom endpoints (e.g. a private gateway) may not need a key; the known services always do.
  if (!key && findApiPreset(parsed.value.url)) {
    throw new AppError('missing_api_key', `Add your ${label} API key in Settings.`);
  }
  return { connection: { baseUrl: parsed.value.url, token: key }, label };
}

export async function resolveLlmTarget(db: SQLiteDatabase, settings: AppSettings): Promise<LlmTarget> {
  switch (settings.llmProvider) {
    case 'claude': {
      const apiKey = await getSecret('anthropic');
      if (!apiKey) throw new AppError('missing_api_key', 'Add your Anthropic API key in Settings.');
      return { provider: 'claude', apiKey, model: settings.model };
    }
    case 'api': {
      const endpoint = await resolveCompatibleEndpoint(db, settings, 'api');
      const model = settings.apiModel.trim();
      if (!model) throw new AppError('not_configured', `Choose which ${endpoint.label} model to use in Settings.`);
      return { provider: 'openai-compatible', ...endpoint, model };
    }
    case 'server': {
      const endpoint = await resolveCompatibleEndpoint(db, settings, 'server');
      return {
        provider: 'openai-compatible',
        ...endpoint,
        model: settings.serverModel,
        contextTokens: settings.serverContextTokens,
        timeoutMs: LLM.selfHostedTimeoutMs,
      };
    }
  }
}
