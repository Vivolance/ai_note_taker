import { DEFAULT_SETTINGS } from '@/config/constants';
import type { AppSettings } from '@/domain/types';

import { apiLabel, findApiPreset, isLlmConfigured, selfHostedApiBase } from '../providers';

const settings = (patch: Partial<AppSettings>): AppSettings => ({ ...DEFAULT_SETTINGS, ...patch });

describe('findApiPreset / apiLabel', () => {
  it('recognizes known services regardless of a trailing slash or case', () => {
    expect(findApiPreset('https://api.openai.com/v1/')?.id).toBe('openai');
    expect(findApiPreset('HTTPS://openrouter.ai/api/v1')?.id).toBe('openrouter');
    expect(findApiPreset('https://api.together.xyz/v1')).toBeNull();
  });

  it('names custom services by host', () => {
    expect(apiLabel('https://generativelanguage.googleapis.com/v1beta/openai')).toBe('Google Gemini');
    expect(apiLabel('https://api.together.xyz/v1')).toBe('api.together.xyz');
    expect(apiLabel('not a url')).toBe('The AI service');
  });
});

describe('selfHostedApiBase', () => {
  it('adds /v1 unless the address already has a version', () => {
    expect(selfHostedApiBase('http://192.168.0.60:8038')).toBe('http://192.168.0.60:8038/v1');
    expect(selfHostedApiBase('http://192.168.0.60:8038/')).toBe('http://192.168.0.60:8038/v1');
    expect(selfHostedApiBase('https://box.ts.net/llm/v1')).toBe('https://box.ts.net/llm/v1');
  });
});

describe('isLlmConfigured', () => {
  const noKeys = { anthropic: false, llm: false };

  it('needs the Anthropic key for Claude', () => {
    expect(isLlmConfigured(settings({ llmProvider: 'claude' }), noKeys)).toBe(false);
    expect(isLlmConfigured(settings({ llmProvider: 'claude' }), { ...noKeys, anthropic: true })).toBe(true);
  });

  it('needs a model, and a key for known services', () => {
    const openai = settings({ llmProvider: 'api', apiBaseUrl: 'https://api.openai.com/v1', apiModel: 'gpt-test' });
    expect(isLlmConfigured(openai, noKeys)).toBe(false);
    expect(isLlmConfigured(openai, { ...noKeys, llm: true })).toBe(true);
    expect(isLlmConfigured({ ...openai, apiModel: ' ' }, { ...noKeys, llm: true })).toBe(false);
    // A custom gateway may not need a key.
    expect(isLlmConfigured({ ...openai, apiBaseUrl: 'https://llm.example.com/v1' }, noKeys)).toBe(true);
  });

  it('needs the server address for a self-hosted model', () => {
    expect(isLlmConfigured(settings({ llmProvider: 'server' }), noKeys)).toBe(false);
    expect(isLlmConfigured(settings({ llmProvider: 'server', serverUrl: 'http://192.168.0.60:8038' }), noKeys)).toBe(true);
  });
});
