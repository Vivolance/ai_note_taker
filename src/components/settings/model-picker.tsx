import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { OptionList } from '@/components/ui/option-list';
import { TextField } from '@/components/ui/text-field';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { toUserMessage } from '@/lib/errors';

const MAX_LISTED = 12;

/** Model id field, plus a "Load models" button that lists what the provider offers (filtered by what is typed). */
export function ModelPicker({
  value,
  onSave,
  loadModels,
  placeholder,
  helper,
}: {
  value: string;
  onSave: (model: string) => void;
  loadModels: () => Promise<string[]>;
  placeholder: string;
  helper: string;
}) {
  const theme = useTheme();
  const [draft, setDraft] = useState<string | null>(null);
  const [models, setModels] = useState<string[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = (model: string) => {
    const trimmed = model.trim();
    if (trimmed !== value) onSave(trimmed);
    setDraft(null);
  };

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setModels(await loadModels());
    } catch (loadError) {
      setModels(null);
      setError(toUserMessage(loadError));
    } finally {
      setLoading(false);
    }
  };

  const query = draft?.trim().toLowerCase() ?? '';
  const matches = (models ?? []).filter((id) => id.toLowerCase().includes(query));
  const shown = matches.slice(0, MAX_LISTED);

  return (
    <View style={styles.container}>
      <TextField
        label="Model"
        value={draft ?? value}
        onChangeText={setDraft}
        onEndEditing={() => save(draft ?? value)}
        placeholder={placeholder}
        autoCapitalize="none"
        autoCorrect={false}
        helper={helper}
      />
      <View style={styles.row}>
        <Button compact variant="secondary" icon="search" label="Load models" loading={loading} onPress={() => void load()} />
      </View>
      {error ? (
        <ThemedText type="caption" style={{ color: theme.danger }}>
          {error}
        </ThemedText>
      ) : null}
      {models && matches.length === 0 ? (
        <ThemedText type="caption" themeColor="textSecondary">
          {models.length === 0 ? 'No chat models listed. Type the model name instead.' : 'No listed model matches.'}
        </ThemedText>
      ) : null}
      {shown.length > 0 ? (
        <OptionList<string> options={shown.map((id) => ({ value: id, label: id }))} value={value} onChange={save} />
      ) : null}
      {matches.length > shown.length ? (
        <ThemedText type="caption" themeColor="textSecondary">
          {matches.length - shown.length} more. Type part of a name to filter.
        </ThemedText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: Spacing.two },
  row: { flexDirection: 'row' },
});
