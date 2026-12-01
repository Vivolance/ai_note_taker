import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { Alert, StyleSheet, Switch, View } from 'react-native';

import { ApiKeyField } from '@/components/settings/api-key-field';
import { BackupSection } from '@/components/settings/backup-section';
import { ModelProviderSection } from '@/components/settings/model-provider';
import { ServerConnectionSection } from '@/components/settings/server-connection';
import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { OptionList } from '@/components/ui/option-list';
import { Screen } from '@/components/ui/screen';
import { Section } from '@/components/ui/section';
import { TextField } from '@/components/ui/text-field';
import { TRANSCRIPTION_PROVIDERS } from '@/config/constants';
import { Spacing } from '@/constants/theme';
import { getStorageStats, listDeletableAudio, setMeetingAudio } from '@/data/meetings-repo';
import { updateSettings } from '@/data/settings-repo';
import { useDbQuery } from '@/data/use-db-query';
import type { TranscriptionProviderId } from '@/domain/types';
import { useSettings } from '@/hooks/use-settings';
import { deleteRecording, formatBytes, recordingsSizeBytes } from '@/services/audio/storage';
import { apiLabel } from '@/services/llm/providers';

export default function SettingsScreen() {
  const db = useSQLiteContext();
  const settings = useSettings();
  const [language, setLanguage] = useState<string | null>(null);
  const [ownerName, setOwnerName] = useState<string | null>(null);
  const storage = useDbQuery(
    'storage',
    async (database) => ({ ...(await getStorageStats(database)), audioBytes: recordingsSizeBytes() }),
    ['meetings'],
  );
  const provider = TRANSCRIPTION_PROVIDERS.find((entry) => entry.id === settings.transcriptionProvider);
  const minutesRecipient = {
    claude: 'Anthropic',
    api: settings.apiBaseUrl ? apiLabel(settings.apiBaseUrl) : 'your AI service',
    server: 'your server',
  }[settings.llmProvider];

  const saveLanguage = () => {
    const value = (language ?? settings.language).trim().toLowerCase();
    if (value && value !== settings.language) void updateSettings(db, { language: value });
    setLanguage(null);
  };

  const saveOwnerName = () => {
    const value = (ownerName ?? settings.ownerName).trim().slice(0, 80);
    if (value !== settings.ownerName) void updateSettings(db, { ownerName: value });
    setOwnerName(null);
  };

  const deleteAllAudio = () =>
    Alert.alert(
      'Delete stored audio?',
      'Audio of meetings that are already transcribed will be deleted. Minutes and transcripts are kept.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete audio',
          style: 'destructive',
          onPress: async () => {
            for (const entry of await listDeletableAudio(db)) {
              deleteRecording(entry.audioUri);
              await setMeetingAudio(db, entry.id, null);
            }
          },
        },
      ],
    );

  return (
    <Screen title="Settings">
      <Section title="About you">
        <TextField
          label="Your name"
          value={ownerName ?? settings.ownerName}
          onChangeText={setOwnerName}
          onEndEditing={saveOwnerName}
          placeholder="e.g. Elson Chan"
          autoCorrect={false}
          textContentType="name"
          returnKeyType="done"
          helper="Helps the AI tell which plans and follow-ups are yours, so clashes in your schedule are caught. Stored only on this phone."
        />
      </Section>

      <ServerConnectionSection />

      <Section title="Speech to text">
        <OptionList<TranscriptionProviderId>
          options={TRANSCRIPTION_PROVIDERS.map((entry) => ({
            value: entry.id,
            label: entry.label,
            description: entry.description,
          }))}
          value={settings.transcriptionProvider}
          onChange={(value) => void updateSettings(db, { transcriptionProvider: value })}
        />
        <Card>
          <ApiKeyField
            key={settings.transcriptionProvider}
            name={settings.transcriptionProvider}
            label={provider?.keyLabel ?? 'Speech-to-text API key'}
            helper={
              settings.transcriptionProvider === 'deepgram'
                ? 'Create one at console.deepgram.com.'
                : 'Create one at platform.openai.com.'
            }
          />
        </Card>
        <TextField
          label="Meeting language"
          value={language ?? settings.language}
          onChangeText={setLanguage}
          onEndEditing={saveLanguage}
          autoCapitalize="none"
          autoCorrect={false}
          helper={
            settings.transcriptionProvider === 'deepgram'
              ? 'Language code such as en, zh, ja, es; "multi" for mixed-language meetings; "auto" to detect.'
              : 'Language code such as en, zh, ja, es, or "auto" to detect.'
          }
        />
      </Section>

      <ModelProviderSection />

      <Section title="Storage">
        <Card style={styles.gap}>
          <View style={styles.switchRow}>
            <View style={styles.flex}>
              <ThemedText type="defaultBold">Keep audio after processing</ThemedText>
              <ThemedText type="caption" themeColor="textSecondary">
                Off saves ~14 MB per hour of meetings. Minutes and transcripts are always kept.
              </ThemedText>
            </View>
            <Switch
              accessibilityLabel="Keep audio after processing"
              value={settings.keepAudio}
              onValueChange={(value) => void updateSettings(db, { keepAudio: value })}
            />
          </View>
          {storage.data ? (
            <ThemedText type="small" themeColor="textSecondary">
              {storage.data.meetingCount} meetings · audio {formatBytes(storage.data.audioBytes)} · transcripts{' '}
              {formatBytes(storage.data.transcriptBytes)}
            </ThemedText>
          ) : null}
          <Button variant="danger" compact label="Delete stored audio" onPress={deleteAllAudio} />
        </Card>
      </Section>

      <BackupSection />

      <Section title="Privacy">
        <ThemedText type="small" themeColor="textSecondary">
          Meetings are stored only on this device, and in backups you save yourself, encrypted with your passphrase.
          Audio is sent to your speech-to-text provider for transcription, and transcripts are sent to{' '}
          {minutesRecipient} to write the minutes. API keys are kept in the iOS Keychain or Android Keystore. Make sure
          everyone in a meeting agrees to it being recorded.
        </ThemedText>
      </Section>
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.three },
  flex: { flex: 1, gap: Spacing.half },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three },
});
