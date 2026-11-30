import { AudioQuality, IOSOutputFormat, type RecordingOptions } from 'expo-audio';

/**
 * Speech-optimized recording: 16 kHz mono AAC at 32 kbps is ~14 MB per hour,
 * about a quarter of the default "high quality" preset, and speech-to-text
 * models resample to 16 kHz anyway, so accuracy is unaffected.
 */
export const SPEECH_RECORDING_OPTIONS: RecordingOptions = {
  extension: '.m4a',
  sampleRate: 16000,
  numberOfChannels: 1,
  bitRate: 32000,
  isMeteringEnabled: true,
  // The cache directory can be purged by the OS; meetings must survive that.
  directory: 'document',
  android: {
    outputFormat: 'mpeg4',
    audioEncoder: 'aac',
  },
  ios: {
    outputFormat: IOSOutputFormat.MPEG4AAC,
    audioQuality: AudioQuality.MEDIUM,
  },
  web: {
    mimeType: 'audio/webm',
    bitsPerSecond: 32000,
  },
};
