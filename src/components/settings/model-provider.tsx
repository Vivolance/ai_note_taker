import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { OptionList } from '@/components/ui/option-list';
import { Section } from '@/components/ui/section';
import { TextField } from '@/components/ui/text-field';
import { API_PRESETS, CLAUDE_MODELS, LLM_PROVIDERS } from '@/config/constants';
import { Spacing } from '@/constants/theme';
import { updateSettings } from '@/data/settings-repo';
import type { ClaudeModelId, LlmProviderId } from '@/domain/types';
import { useSettings } from '@/hooks/use-settings';
import { useTheme } from '@/hooks/use-theme';
import { toUserMessage } from '@/lib/errors';
import { findModelCard } from '@/services/llm/chat-completions';
import { listModelCards, listModels } from '@/services/llm/openai-compatible';
import { apiLabel, findApiPreset } from '@/services/llm/providers';
import { resolveCompatibleEndpoint } from '@/services/llm/target';
import { parseServerUrl } from '@/services/server/url';

import { ApiKeyField } from './api-key-field';
import { ModelPicker } from './model-picker';

const CUSTOM = 'custom';

/** Chooses who writes the minutes and answers questions: Claude, another AI service, or a self-hosted model. */
export function ModelProviderSection() {
  const db = useSQLiteContext();
  const settings = useSettings();
  const provider = settings.llmProvider;

  return (
    <Section title="Minutes & Ask model">
      <ThemedText type="small" themeColor="textSecondary">
        Writes the minutes (title, summary, key points, decisions, follow-ups) and answers questions on the Ask tab.
      </ThemedText>
      <OptionList<LlmProviderId>
        options={LLM_PROVIDERS.map((entry) => ({ value: entry.id, label: entry.label, description: entry.description }))}
        value={provider}
        onChange={(value) => void updateSettings(db, { llmProvider: value })}
      />
      {provider === 'claude' ? <ClaudeSettings /> : null}
      {provider === 'api' ? <ApiServiceSettings /> : null}
      {provider === 'server' ? (
        <>
          {!settings.serverUrl ? (
            <Banner tone="warning" message="Enter your server address under Server connection first." />
          ) : null}
          <ModelPicker
            value={settings.serverModel}
            onSave={(model) => void updateSettings(db, { serverModel: model })}
            loadModels={async () => listModels(await resolveCompatibleEndpoint(db, settings, 'server'))}
            placeholder="Auto-detect"
            helper="Leave blank to use the first model your server lists."
          />
          <ContextSizeField />
        </>
      ) : null}
    </Section>
  );
}

const MIN_CONTEXT = 2_048;
const MAX_CONTEXT = 2_000_000;

/**
 * The self-hosted model's context window, so long meetings are condensed in
 * parts instead of being cut off. Servers that report it (vLLM) override it.
 */
function ContextSizeField() {
  const db = useSQLiteContext();
  const theme = useTheme();
  const settings = useSettings();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const save = () => {
    if (draft === null) return;
    const value = Number.parseInt(draft.replace(/[^\d]/g, ''), 10);
    if (!Number.isFinite(value) || value < MIN_CONTEXT || value > MAX_CONTEXT) {
      setError('Enter a number of tokens between 2,048 and 2,000,000, e.g. 32768.');
      return;
    }
    setError(null);
    setDraft(null);
    if (value !== settings.serverContextTokens) void updateSettings(db, { serverContextTokens: value });
  };

  const checkServer = async () => {
    setChecking(true);
    setError(null);
    setNote(null);
    try {
      const endpoint = await resolveCompatibleEndpoint(db, settings, 'server');
      const card = findModelCard(await listModelCards(endpoint), settings.serverModel);
      if (!card) {
        setNote(
          settings.serverModel
            ? `Your server doesn’t list “${settings.serverModel}”. Check the model name above.`
            : 'Your server lists no chat models.',
        );
      } else if (!card.contextTokens) {
        setNote(`Your server doesn’t report the context size of ${card.id}. Enter it here.`);
      } else {
        const value = Math.min(Math.max(card.contextTokens, MIN_CONTEXT), MAX_CONTEXT);
        setDraft(null);
        if (value !== settings.serverContextTokens) await updateSettings(db, { serverContextTokens: value });
        setNote(
          `Your server reports ${card.contextTokens.toLocaleString()} tokens for ${card.id}. Mething checks this before each meeting, so it stays right if you change it on the server.`,
        );
      }
    } catch (checkError) {
      setError(toUserMessage(checkError));
    } finally {
      setChecking(false);
    }
  };

  return (
    <View style={styles.field}>
      <TextField
        label="Context size (tokens)"
        value={draft ?? String(settings.serverContextTokens)}
        onChangeText={(text) => {
          setDraft(text);
          setError(null);
          setNote(null);
        }}
        onEndEditing={save}
        keyboardType="number-pad"
        returnKeyType="done"
        helper="vLLM reports this itself (--max-model-len) and Mething uses that. For other servers, enter the context length (Ollama: num_ctx; llama.cpp: -c). Longer meetings are condensed in parts to fit."
      />
      <View style={styles.row}>
        <Button
          compact
          variant="secondary"
          icon="search"
          label="Check server"
          loading={checking}
          disabled={!settings.serverUrl}
          onPress={() => void checkServer()}
        />
      </View>
      {note ? (
        <ThemedText type="caption" themeColor="textSecondary">
          {note}
        </ThemedText>
      ) : null}
      {error ? (
        <ThemedText type="caption" style={{ color: theme.danger }}>
          {error}
        </ThemedText>
      ) : null}
    </View>
  );
}

function ClaudeSettings() {
  const db = useSQLiteContext();
  const settings = useSettings();
  return (
    <>
      <Card>
        <ApiKeyField name="anthropic" label="Anthropic API key" helper="Create one at console.anthropic.com." />
      </Card>
      <OptionList<ClaudeModelId>
        options={CLAUDE_MODELS.map((model) => ({
          value: model.id,
          label: model.label,
          description: `${model.description} · $${model.inputPricePerMTok}/$${model.outputPricePerMTok} per M tokens`,
        }))}
        value={settings.model}
        onChange={(value) => void updateSettings(db, { model: value })}
      />
    </>
  );
}

function ApiServiceSettings() {
  const db = useSQLiteContext();
  const theme = useTheme();
  const settings = useSettings();
  const [urlDraft, setUrlDraft] = useState<string | null>(null);
  const [urlError, setUrlError] = useState<string | null>(null);

  const preset = findApiPreset(settings.apiBaseUrl);
  const selected = preset?.id ?? CUSTOM;
  const label = settings.apiBaseUrl ? apiLabel(settings.apiBaseUrl) : 'AI service';

  const choose = (id: string) => {
    if (id === selected) return;
    // Model ids differ between services, so a new service starts without one.
    const next = API_PRESETS.find((entry) => entry.id === id);
    void updateSettings(db, { apiBaseUrl: next?.baseUrl ?? '', apiModel: '' });
    setUrlDraft(null);
    setUrlError(null);
  };

  const saveUrl = () => {
    const value = (urlDraft ?? settings.apiBaseUrl).trim();
    if (!value) return;
    const parsed = parseServerUrl(value);
    if (!parsed.ok) {
      setUrlError(parsed.error);
      return;
    }
    setUrlError(null);
    setUrlDraft(null);
    if (parsed.value.url !== settings.apiBaseUrl) void updateSettings(db, { apiBaseUrl: parsed.value.url, apiModel: '' });
  };

  return (
    <>
      <OptionList<string>
        options={[
          ...API_PRESETS.map((entry) => ({ value: entry.id, label: entry.label })),
          { value: CUSTOM, label: 'Other', description: 'Any OpenAI-compatible API (Together, Fireworks, xAI, Azure…)' },
        ]}
        value={selected}
        onChange={choose}
      />
      {selected === CUSTOM ? (
        <>
          <TextField
            label="API base URL"
            value={urlDraft ?? settings.apiBaseUrl}
            onChangeText={(text) => {
              setUrlDraft(text);
              setUrlError(null);
            }}
            onEndEditing={saveUrl}
            placeholder="https://api.example.com/v1"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            helper="The address that comes before /chat/completions in the service’s docs."
          />
          {urlError ? (
            <ThemedText type="caption" style={{ color: theme.danger }}>
              {urlError}
            </ThemedText>
          ) : null}
        </>
      ) : null}
      <Card style={styles.gap}>
        <ApiKeyField
          name="llm"
          label={`${label} API key`}
          helper={preset ? `Create one at ${preset.keyUrl}.` : 'Leave empty if the service doesn’t need one.'}
        />
      </Card>
      <ModelPicker
        value={settings.apiModel}
        onSave={(model) => void updateSettings(db, { apiModel: model })}
        loadModels={async () => listModels(await resolveCompatibleEndpoint(db, settings, 'api'))}
        placeholder="Model id"
        helper="Type a model id, or save your API key and tap Load models to pick one."
      />
    </>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.three },
  field: { gap: Spacing.two },
  row: { flexDirection: 'row' },
});
