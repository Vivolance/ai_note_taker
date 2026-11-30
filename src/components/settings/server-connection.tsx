import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Section } from '@/components/ui/section';
import { TextField } from '@/components/ui/text-field';
import { Spacing } from '@/constants/theme';
import { getSecret } from '@/data/secrets';
import { updateSettings } from '@/data/settings-repo';
import { useSettings } from '@/hooks/use-settings';
import { useTheme } from '@/hooks/use-theme';
import { type ConnectionTestResult, testServerConnection } from '@/services/server/client';
import { connectionWarnings, parseServerUrl } from '@/services/server/url';

import { ApiKeyField } from './api-key-field';

export function ServerConnectionSection() {
  const db = useSQLiteContext();
  const theme = useTheme();
  const settings = useSettings();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<ConnectionTestResult | null>(null);

  const value = draft ?? settings.serverUrl;
  const parsed = value.trim() ? parseServerUrl(value) : null;
  const warnings = parsed?.ok ? connectionWarnings(parsed.value) : [];

  /** Validates, normalizes and stores the address. Returns the saved URL, or null. */
  const save = async (): Promise<string | null> => {
    if (!value.trim()) {
      if (settings.serverUrl) await updateSettings(db, { serverUrl: '' });
      setDraft(null);
      setError(null);
      return null;
    }
    const parsedValue = parseServerUrl(value);
    if (!parsedValue.ok) {
      setError(parsedValue.error);
      return null;
    }
    setError(null);
    if (parsedValue.value.url !== settings.serverUrl) await updateSettings(db, { serverUrl: parsedValue.value.url });
    setDraft(null);
    return parsedValue.value.url;
  };

  const test = async () => {
    setTesting(true);
    setResult(null);
    try {
      const url = await save();
      if (url) setResult(await testServerConnection({ baseUrl: url, token: await getSecret('server') }));
    } finally {
      setTesting(false);
    }
  };

  const disconnect = async () => {
    await updateSettings(db, { serverUrl: '' });
    setDraft(null);
    setResult(null);
    setError(null);
  };

  return (
    <Section title="Server connection">
      <Card style={styles.card}>
        <TextField
          label="Server address"
          value={value}
          onChangeText={(text) => {
            setDraft(text);
            setError(null);
            setResult(null);
          }}
          onEndEditing={() => void save()}
          placeholder="http://192.168.1.20:8038"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          returnKeyType="done"
          helper="Your computer’s network address and port, with the phone on the same Wi-Fi. Use https:// for servers outside your network."
        />
        {error ? (
          <ThemedText type="caption" style={{ color: theme.danger }}>
            {error}
          </ThemedText>
        ) : null}
        {warnings.map((warning) => (
          <Banner key={warning} tone="warning" message={warning} />
        ))}

        <ApiKeyField
          name="server"
          label="Access token (optional)"
          helper="Sent as “Authorization: Bearer …”. Leave empty if your server doesn’t need one."
        />

        <View style={styles.row}>
          <Button
            compact
            icon="link"
            label="Test connection"
            loading={testing}
            disabled={!value.trim()}
            onPress={() => void test()}
          />
          {settings.serverUrl ? (
            <Button compact variant="danger" label="Disconnect" onPress={() => void disconnect()} />
          ) : null}
        </View>
        {result ? (
          <ThemedText
            type="small"
            accessibilityLiveRegion="polite"
            style={{ color: result.ok ? theme.success : theme.danger }}>
            {result.message}
          </ThemedText>
        ) : null}
      </Card>
    </Section>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.three },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
});
