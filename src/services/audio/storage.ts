import { Directory, File, Paths } from 'expo-file-system';

function recordingsDirectory(): Directory {
  const directory = new Directory(Paths.document, 'recordings');
  if (!directory.exists) directory.create({ intermediates: true, idempotent: true });
  return directory;
}

/** Moves a finished recording into the app's recordings folder, named after the meeting. */
export async function persistRecording(tempUri: string, meetingId: string): Promise<string> {
  const source = new File(tempUri);
  const target = new File(recordingsDirectory(), `${meetingId}.m4a`);
  await source.move(target);
  return target.uri;
}

export function deleteRecording(uri: string | null | undefined): void {
  if (!uri) return;
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch (error) {
    // A missing or locked file must never block deleting the meeting itself.
    if (__DEV__) console.warn('Failed to delete recording', error);
  }
}

export function recordingExists(uri: string | null | undefined): boolean {
  if (!uri) return false;
  try {
    return new File(uri).exists;
  } catch {
    return false;
  }
}

export function recordingsSizeBytes(): number {
  let total = 0;
  for (const entry of recordingsDirectory().list()) {
    if (entry instanceof File) total += entry.size;
  }
  return total;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
