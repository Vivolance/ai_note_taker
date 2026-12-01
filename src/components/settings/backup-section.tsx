import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Section } from '@/components/ui/section';
import { TextField } from '@/components/ui/text-field';
import { Spacing } from '@/constants/theme';
import { getBackupKeyRecord } from '@/data/secrets';
import { useDbQuery } from '@/data/use-db-query';
import { useSettings } from '@/hooks/use-settings';
import { useTheme } from '@/hooks/use-theme';
import { toUserMessage } from '@/lib/errors';
import { formatMeetingDate } from '@/lib/time';
import {
  createBackup,
  pickBackupFile,
  restoreBackup,
  setBackupPassphrase,
  shareBackup,
  type UnlockedBackup,
  unlockWithPassphrase,
  unlockWithSavedKey,
} from '@/services/backup/backup';
import { type ParsedBackup, passphraseProblem } from '@/services/backup/format';
import { formatBytes } from '@/services/audio/storage';

type Status = { tone: 'progress' | 'info' | 'error'; message: string } | null;

const percent = (fraction: number) => `${Math.round(fraction * 100)}%`;

/** Encrypted backup to a file the user saves, and restore from one. */
export function BackupSection() {
  const db = useSQLiteContext();
  const settings = useSettings();
  const hasKey = useDbQuery('backup-key', async () => Boolean(await getBackupKeyRecord()), ['secrets']);
  const [changing, setChanging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(null);
  const [pendingRestore, setPendingRestore] = useState<ParsedBackup | null>(null);

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    try {
      await task();
    } catch (error) {
      setStatus({ tone: 'error', message: toUserMessage(error) });
    } finally {
      setBusy(false);
    }
  };

  const backUp = () =>
    run(async () => {
      setStatus({ tone: 'progress', message: 'Encrypting your meetings…' });
      const backup = await createBackup(db);
      setStatus(null);
      await shareBackup(db, backup);
      setStatus({
        tone: 'info',
        message: `Backup ready: ${backup.meetings} meetings, ${formatBytes(backup.sizeBytes)}. If you closed the share sheet without saving, back up again.`,
      });
    });

  const confirmRestore = (unlocked: UnlockedBackup) => {
    const { createdAt, meetings } = unlocked.header;
    Alert.alert(
      'Replace everything on this phone?',
      `The backup from ${formatMeetingDate(createdAt)} has ${meetings} meetings. It replaces all meetings, follow-ups, people, plans and settings on this phone, including anything recorded since then. API keys stay as they are.`,
      [
        { text: 'Cancel', style: 'cancel', onPress: () => setStatus(null) },
        {
          text: 'Replace',
          style: 'destructive',
          onPress: () =>
            void run(async () => {
              setStatus({ tone: 'progress', message: 'Restoring…' });
              await restoreBackup(db, unlocked);
              setPendingRestore(null);
              setStatus({ tone: 'info', message: `Restored ${meetings} meetings from ${formatMeetingDate(createdAt)}.` });
            }),
        },
      ],
    );
  };

  const startRestore = () =>
    run(async () => {
      setStatus(null);
      setPendingRestore(null);
      const backup = await pickBackupFile();
      if (!backup) return;
      // A backup made with this phone's passphrase opens without asking for it.
      const unlocked = await unlockWithSavedKey(backup);
      if (unlocked) confirmRestore(unlocked);
      else setPendingRestore(backup);
    });

  return (
    <Section title="Backup">
      <ThemedText type="small" themeColor="textSecondary">
        Everything Mething keeps (meetings, transcripts, minutes, follow-ups, people and plans) goes into one file,
        encrypted on this phone with your passphrase. Save it to Google Drive, Files or email. API keys and audio
        aren’t included.
      </ThemedText>

      {hasKey.data === false || changing ? (
        <PassphraseForm
          changing={changing}
          onDone={() => {
            setChanging(false);
            setStatus({ tone: 'info', message: 'Passphrase saved. Back up now to save a copy of your meetings.' });
          }}
          onCancel={changing ? () => setChanging(false) : undefined}
        />
      ) : null}

      {hasKey.data && !changing ? (
        <Card style={styles.gap}>
          <ThemedText type="small" themeColor="textSecondary">
            {settings.lastBackupAt ? `Last backup: ${formatMeetingDate(settings.lastBackupAt)}` : 'No backup yet.'}
          </ThemedText>
          <View style={styles.row}>
            <Button label="Back up now" icon="lock" loading={busy} onPress={() => void backUp()} />
            <Button variant="ghost" compact label="Change passphrase" disabled={busy} onPress={() => setChanging(true)} />
          </View>
        </Card>
      ) : null}

      <View style={styles.row}>
        <Button
          variant="secondary"
          compact
          icon="restore"
          label="Restore from a backup"
          disabled={busy}
          onPress={() => void startRestore()}
        />
      </View>

      {pendingRestore ? (
        <UnlockForm
          backup={pendingRestore}
          onUnlocked={confirmRestore}
          onCancel={() => setPendingRestore(null)}
        />
      ) : null}

      {status ? <Banner tone={status.tone} message={status.message} /> : null}
    </Section>
  );
}

function PassphraseForm({
  changing,
  onDone,
  onCancel,
}: {
  changing: boolean;
  onDone: () => void;
  onCancel?: () => void;
}) {
  const theme = useTheme();
  const [passphrase, setPassphrase] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);

  const save = async () => {
    const problem = passphraseProblem(passphrase, confirmation);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setProgress(0);
    try {
      await setBackupPassphrase(passphrase, setProgress);
      onDone();
    } catch (saveError) {
      setError(toUserMessage(saveError));
    } finally {
      setProgress(null);
    }
  };

  return (
    <Card style={styles.gap}>
      <ThemedText type="defaultBold">{changing ? 'New backup passphrase' : 'Choose a backup passphrase'}</ThemedText>
      <TextField
        label="Passphrase"
        value={passphrase}
        onChangeText={setPassphrase}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        textContentType="newPassword"
        autoComplete="new-password"
      />
      <TextField
        label="Type it again"
        value={confirmation}
        onChangeText={setConfirmation}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        textContentType="newPassword"
        autoComplete="new-password"
        onSubmitEditing={() => void save()}
        returnKeyType="done"
      />
      <ThemedText type="caption" themeColor="textSecondary">
        You need this passphrase to restore a backup on a new phone. Nobody can recover or reset it, so keep it in a
        password manager.{changing ? ' Backups you already made still open with their old passphrase.' : ''}
      </ThemedText>
      {error ? (
        <ThemedText type="caption" style={{ color: theme.danger }}>
          {error}
        </ThemedText>
      ) : null}
      <View style={styles.row}>
        <Button
          label={progress === null ? 'Save passphrase' : `Securing… ${percent(progress)}`}
          icon="lock"
          loading={progress !== null}
          onPress={() => void save()}
        />
        {onCancel ? <Button variant="ghost" compact label="Cancel" disabled={progress !== null} onPress={onCancel} /> : null}
      </View>
    </Card>
  );
}

function UnlockForm({
  backup,
  onUnlocked,
  onCancel,
}: {
  backup: ParsedBackup;
  onUnlocked: (unlocked: UnlockedBackup) => void;
  onCancel: () => void;
}) {
  const theme = useTheme();
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);

  const unlock = async () => {
    if (!passphrase) return;
    setError(null);
    setProgress(0);
    try {
      onUnlocked(await unlockWithPassphrase(backup, passphrase, setProgress));
    } catch (unlockError) {
      setError(toUserMessage(unlockError));
    } finally {
      setProgress(null);
    }
  };

  return (
    <Card style={styles.gap}>
      <ThemedText type="defaultBold">
        Backup from {formatMeetingDate(backup.header.createdAt)} · {backup.header.meetings} meetings
      </ThemedText>
      <TextField
        label="Passphrase for this backup"
        value={passphrase}
        onChangeText={setPassphrase}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        textContentType="password"
        autoComplete="current-password"
        onSubmitEditing={() => void unlock()}
        returnKeyType="done"
      />
      {error ? (
        <ThemedText type="caption" style={{ color: theme.danger }}>
          {error}
        </ThemedText>
      ) : null}
      <View style={styles.row}>
        <Button
          label={progress === null ? 'Unlock' : `Unlocking… ${percent(progress)}`}
          icon="lock"
          loading={progress !== null}
          disabled={!passphrase}
          onPress={() => void unlock()}
        />
        <Button variant="ghost" compact label="Cancel" disabled={progress !== null} onPress={onCancel} />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.three },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, flexWrap: 'wrap' },
});
