import { useEffect, useRef, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, TextInput, type TextInputInstance, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Icon } from '@/components/ui/icon';
import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

const MAX_TITLE_LENGTH = 120;

/**
 * The meeting title, editable in place: tap it (or the pencil), type, and
 * tap Done or anywhere else to save. An empty title keeps the old one.
 */
export function EditableTitle({ title, onSave }: { title: string; onSave: (title: string) => Promise<void> }) {
  const theme = useTheme();
  const input = useRef<TextInputInstance>(null);
  /** The text being edited; null when not editing. */
  const [draft, setDraft] = useState<string | null>(null);
  /** The title just saved, shown until the stored title catches up, so it doesn't flicker back. */
  const [saved, setSaved] = useState<string | null>(null);
  const [previousTitle, setPreviousTitle] = useState(title);
  if (title !== previousTitle) {
    setPreviousTitle(title);
    setSaved(null);
  }

  // Hiding the keyboard (e.g. Android's back gesture) ends editing, which saves.
  useEffect(() => {
    const subscription = Keyboard.addListener('keyboardDidHide', () => input.current?.blur());
    return () => subscription.remove();
  }, []);

  const editing = draft !== null;
  const shown = draft ?? saved ?? title;

  const finish = () => {
    if (draft === null) return;
    const next = draft.replace(/\s+/g, ' ').trim();
    setDraft(null);
    if (!next || next === title) return;
    setSaved(next);
    onSave(next).catch(() => setSaved(null));
  };

  return (
    <View style={styles.container}>
      <View style={styles.row}>
        <TextInput
          ref={input}
          value={shown}
          onFocus={() => setDraft(shown)}
          onChangeText={setDraft}
          onBlur={finish}
          multiline
          scrollEnabled={false}
          submitBehavior="blurAndSubmit"
          returnKeyType="done"
          maxLength={MAX_TITLE_LENGTH}
          selectionColor={theme.tint}
          accessibilityLabel="Meeting title"
          accessibilityHint="Edit to rename the meeting"
          style={[styles.input, { color: theme.text }, editing && { backgroundColor: theme.backgroundElement }]}
        />
        {editing ? null : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Rename meeting"
            hitSlop={12}
            onPress={() => input.current?.focus()}
            style={styles.pencil}>
            <Icon name="edit" size={16} color={theme.textSecondary} />
          </Pressable>
        )}
      </View>
      {editing ? (
        <ThemedText type="caption" themeColor="textSecondary">
          Tap Done to save.
        </ThemedText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: Spacing.one },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.one },
  input: {
    flex: 1,
    fontSize: 28,
    lineHeight: 34,
    fontWeight: '700',
    // Padding keeps the text inside the editing background; the negative margin keeps it aligned with the page.
    paddingHorizontal: Spacing.two,
    paddingTop: Spacing.one,
    paddingBottom: Spacing.one,
    marginHorizontal: -Spacing.two,
    borderRadius: Radius.small,
    textAlignVertical: 'top',
  },
  pencil: { paddingTop: Spacing.three, paddingLeft: Spacing.one },
});
