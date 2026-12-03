import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Icon } from '@/components/ui/icon';
import { Spacing } from '@/constants/theme';
import { setActionItemStatus } from '@/data/action-items-repo';
import type { ActionItem, ActionItemWithMeeting } from '@/domain/types';
import { useTheme } from '@/hooks/use-theme';
import { ownerText } from '@/lib/speakers';
import { formatDueDate, isOverdue } from '@/lib/time';

interface ActionItemRowProps {
  item: ActionItem | ActionItemWithMeeting;
  /** Show which meeting the item came from (used on the Follow-ups tab). */
  showMeeting?: boolean;
}

export function ActionItemRow({ item, showMeeting = false }: ActionItemRowProps) {
  const db = useSQLiteContext();
  const theme = useTheme();
  const done = item.status === 'done';
  const overdue = !done && item.dueDate !== null && isOverdue(item.dueDate);

  const toggle = () => {
    void Haptics.selectionAsync();
    void setActionItemStatus(db, item.id, done ? 'open' : 'done');
  };

  const meta = [
    ownerText(item),
    item.dueDate ? `${overdue ? 'Overdue · ' : 'Due '}${formatDueDate(item.dueDate)}` : null,
    item.priority === 'high' ? 'High priority' : null,
  ].filter(Boolean);

  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: done }}
        accessibilityLabel={item.text}
        hitSlop={12}
        onPress={toggle}
        style={styles.checkbox}>
        <Icon name={done ? 'checked' : 'unchecked'} size={22} color={done ? theme.success : theme.textSecondary} />
      </Pressable>
      <View style={styles.body}>
        <ThemedText
          type="default"
          themeColor={done ? 'textSecondary' : 'text'}
          style={done ? styles.doneText : undefined}>
          {item.text}
        </ThemedText>
        {meta.length > 0 ? (
          <ThemedText type="caption" style={{ color: overdue ? theme.danger : theme.textSecondary }}>
            {meta.join(' · ')}
          </ThemedText>
        ) : null}
        {showMeeting && 'meetingTitle' in item ? (
          <Pressable
            accessibilityRole="link"
            onPress={() => router.push({ pathname: '/meeting/[id]', params: { id: item.meetingId } })}>
            <ThemedText type="caption" style={{ color: theme.tint }} numberOfLines={1}>
              From: {item.meetingTitle}
            </ThemedText>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.two, paddingVertical: Spacing.one },
  checkbox: { paddingTop: 1 },
  body: { flex: 1, gap: Spacing.half },
  doneText: { textDecorationLine: 'line-through' },
});
