import { useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/text-field';
import { Spacing } from '@/constants/theme';
import { type SecretName, setSecret } from '@/data/secrets';
import { useSecretStatus } from '@/hooks/use-settings';
import { useTheme } from '@/hooks/use-theme';

/** Write-only field for a secret: once saved, the value is never shown again. */
export function ApiKeyField({ name, label, helper }: { name: SecretName; label: string; helper: string }) {
  const theme = useTheme();
  const status = useSecretStatus();
  const saved = status?.[name] ?? false;
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');

  const save = async () => {
    await setSecret(name, value);
    setValue('');
    setEditing(false);
  };

  const remove = () =>
    Alert.alert(`Remove ${label}?`, 'You can add it again at any time.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => void setSecret(name, '') },
    ]);

  if (saved && !editing) {
    return (
      <View style={styles.saved}>
        <View style={styles.flex}>
          <ThemedText type="smallBold">{label}</ThemedText>
          <ThemedText type="caption" style={{ color: theme.success }}>
            Saved securely on this device
          </ThemedText>
        </View>
        <Button compact variant="secondary" label="Replace" onPress={() => setEditing(true)} />
        <Button compact variant="danger" label="Remove" onPress={remove} />
      </View>
    );
  }

  return (
    <View style={styles.editor}>
      <TextField
        label={label}
        value={value}
        onChangeText={setValue}
        placeholder="Paste here"
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        textContentType="password"
        helper={helper}
      />
      <View style={styles.row}>
        <Button compact label="Save" disabled={!value.trim()} onPress={() => void save()} />
        {editing ? <Button compact variant="ghost" label="Cancel" onPress={() => setEditing(false)} /> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, gap: Spacing.half },
  row: { flexDirection: 'row', gap: Spacing.two },
  saved: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  editor: { gap: Spacing.two },
});
