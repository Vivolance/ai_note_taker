import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

import { Icon } from './icon';

export interface Option<T extends string> {
  value: T;
  label: string;
  description?: string;
}

/** Single-choice list (radio group). */
export function OptionList<T extends string>({
  options,
  value,
  onChange,
}: {
  options: readonly Option<T>[];
  value: T;
  onChange: (value: T) => void;
}) {
  const theme = useTheme();
  return (
    <View accessibilityRole="radiogroup" style={[styles.list, { borderColor: theme.border }]}>
      {options.map((option, index) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            onPress={() => onChange(option.value)}
            style={({ pressed }) => [
              styles.row,
              index > 0 && { borderTopColor: theme.border, borderTopWidth: StyleSheet.hairlineWidth },
              pressed && { backgroundColor: theme.backgroundSelected },
            ]}>
            <View style={styles.text}>
              <ThemedText type="defaultBold">{option.label}</ThemedText>
              {option.description ? (
                <ThemedText type="caption" themeColor="textSecondary">
                  {option.description}
                </ThemedText>
              ) : null}
            </View>
            <Icon name={selected ? 'checked' : 'unchecked'} color={selected ? theme.tint : theme.textSecondary} />
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { borderWidth: StyleSheet.hairlineWidth, borderRadius: Radius.medium, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', padding: Spacing.three, gap: Spacing.three },
  text: { flex: 1, gap: Spacing.half },
});
