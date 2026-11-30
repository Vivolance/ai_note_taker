import {
  requestNotificationPermissionsAsync,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useRef, useState } from 'react';
import { Alert, Linking, Platform, StyleSheet, View } from 'react-native';

import { LevelMeter } from '@/components/meeting/level-meter';
import { ThemedText } from '@/components/themed-text';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Screen } from '@/components/ui/screen';
import { TextField } from '@/components/ui/text-field';
import { MIN_RECORDING_MS } from '@/config/constants';
import { Spacing } from '@/constants/theme';
import { createMeeting } from '@/data/meetings-repo';
import { AppError, toUserMessage } from '@/lib/errors';
import { newId } from '@/lib/id';
import { formatClock, formatMeetingDate } from '@/lib/time';
import { SPEECH_RECORDING_OPTIONS } from '@/services/audio/recording-options';
import { deleteRecording, persistRecording } from '@/services/audio/storage';
import { startProcessing } from '@/services/pipeline/process-meeting';

type Phase = 'idle' | 'starting' | 'recording' | 'paused' | 'saving';

/**
 * Background recording needs the native config from app.json (iOS background
 * audio mode, Android foreground service). Expo Go doesn't apply it, and on
 * Android expo-audio throws if background recording is requested without the
 * service, so recording there is foreground-only.
 */
const IS_EXPO_GO = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
const BACKGROUND_RECORDING = !IS_EXPO_GO;

async function setRecordingMode(enabled: boolean) {
  await setAudioModeAsync({
    allowsRecording: enabled,
    allowsBackgroundRecording: enabled && BACKGROUND_RECORDING,
    playsInSilentMode: true,
    // Take audio focus so calls/other apps interrupt us cleanly instead of mixing.
    interruptionMode: 'doNotMix',
  });
}

export default function RecordScreen() {
  const db = useSQLiteContext();
  const recorder = useAudioRecorder(SPEECH_RECORDING_OPTIONS);
  const recorderState = useAudioRecorderState(recorder, 250);
  const [phase, setPhase] = useState<Phase>('idle');
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  const startedAt = useRef(0);

  const active = phase === 'recording' || phase === 'paused';
  const interrupted = phase === 'recording' && !recorderState.isRecording && recorderState.durationMillis > 0;

  const start = async () => {
    setError(null);
    setPhase('starting');
    try {
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) {
        throw new AppError('permission_denied', 'Microphone access is turned off. Enable it in Settings to record.');
      }
      if (Platform.OS === 'android' && BACKGROUND_RECORDING) {
        // Lets Android show the "recording" notification while the app is in the background.
        await requestNotificationPermissionsAsync().catch(() => undefined);
      }
      await setRecordingMode(true);
      await recorder.prepareToRecordAsync();
      recorder.record();
      startedAt.current = Date.now();
      setPhase('recording');
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    } catch (startError) {
      setPhase('idle');
      setError(toUserMessage(startError));
    }
  };

  const pause = () => {
    recorder.pause();
    setPhase('paused');
  };

  const resume = () => {
    recorder.record();
    setPhase('recording');
  };

  const stop = async () => {
    setPhase('saving');
    try {
      const durationMs = Math.max(recorderState.durationMillis, Math.round(recorder.currentTime * 1000));
      await recorder.stop();
      await setRecordingMode(false);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);

      const tempUri = recorder.uri;
      if (!tempUri) throw new AppError('audio_missing', 'The recording could not be saved.');
      if (durationMs < MIN_RECORDING_MS) {
        deleteRecording(tempUri);
        setError('That recording was too short and was discarded.');
        return;
      }

      const id = newId();
      const audioUri = await persistRecording(tempUri, id);
      const customTitle = title.trim();
      await createMeeting(db, {
        id,
        title: customTitle || `Meeting · ${formatMeetingDate(startedAt.current)}`,
        titleLocked: customTitle.length > 0,
        createdAt: startedAt.current,
        durationMs,
        audioUri,
      });
      setTitle('');
      startProcessing(db, id);
      router.push({ pathname: '/meeting/[id]', params: { id } });
    } catch (stopError) {
      setError(toUserMessage(stopError));
    } finally {
      setPhase('idle');
    }
  };

  const discard = () => {
    Alert.alert('Discard recording?', 'The audio will be deleted and not processed.', [
      { text: 'Keep recording', style: 'cancel' },
      {
        text: 'Discard',
        style: 'destructive',
        onPress: async () => {
          await recorder.stop().catch(() => undefined);
          deleteRecording(recorder.uri);
          await setRecordingMode(false).catch(() => undefined);
          setPhase('idle');
        },
      },
    ]);
  };

  return (
    <Screen title="Record">
      <TextField
        label="Meeting title (optional)"
        value={title}
        onChangeText={setTitle}
        placeholder="Leave blank to name it automatically"
        editable={phase !== 'saving'}
        returnKeyType="done"
      />

      <Card style={styles.recorder}>
        <ThemedText
          accessibilityRole="timer"
          accessibilityLabel={`Recorded ${formatClock(recorderState.durationMillis / 1000)}`}
          style={styles.timer}>
          {formatClock(active ? recorderState.durationMillis / 1000 : 0)}
        </ThemedText>
        <LevelMeter metering={recorderState.metering} active={phase === 'recording'} />
        <ThemedText type="small" themeColor="textSecondary" style={styles.center}>
          {phase === 'recording'
            ? BACKGROUND_RECORDING
              ? 'Recording. You can lock the phone; recording continues.'
              : 'Recording. Keep the app open and the screen on (Expo Go can’t record in the background).'
            : phase === 'paused'
              ? 'Paused.'
              : phase === 'saving'
                ? 'Saving…'
                : 'Place the phone where everyone can be heard.'}
        </ThemedText>

        {phase === 'idle' || phase === 'starting' ? (
          <Button label="Start recording" icon="record" loading={phase === 'starting'} onPress={() => void start()} />
        ) : (
          <View style={styles.controls}>
            {phase === 'paused' || interrupted ? (
              <Button label="Resume" icon="record" variant="secondary" onPress={resume} />
            ) : (
              <Button label="Pause" icon="pause" variant="secondary" onPress={pause} disabled={phase === 'saving'} />
            )}
            <Button label="Stop & process" icon="stop" onPress={() => void stop()} loading={phase === 'saving'} />
          </View>
        )}
        {active ? <Button label="Discard" variant="danger" compact onPress={discard} /> : null}
      </Card>

      {interrupted ? <Banner tone="warning" message="Recording was interrupted (e.g. by a call). Tap Resume to continue." /> : null}

      {error ? (
        <Banner
          tone="error"
          message={error}
          action={
            error.startsWith('Microphone') ? (
              <Button compact variant="secondary" label="Open system settings" onPress={() => void Linking.openSettings()} />
            ) : undefined
          }
        />
      ) : null}

      <ThemedText type="caption" themeColor="textSecondary">
        After you stop, the audio is sent to your speech-to-text provider and the transcript to the model that writes
        the minutes. Minutes, highlights and follow-ups appear automatically.
      </ThemedText>
    </Screen>
  );
}

const styles = StyleSheet.create({
  recorder: { alignItems: 'stretch', gap: Spacing.three, paddingVertical: Spacing.four },
  timer: { fontSize: 56, lineHeight: 64, fontWeight: '200', textAlign: 'center', fontVariant: ['tabular-nums'] },
  center: { textAlign: 'center' },
  controls: { flexDirection: 'row', gap: Spacing.two, justifyContent: 'center' },
});
