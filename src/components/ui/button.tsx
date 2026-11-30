import { ActivityIndicator, Pressable, StyleSheet, Text } from 'react-native';

import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

import { Icon, type IconName } from './icon';

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost';

interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: Variant;
  icon?: IconName;
  loading?: boolean;
  disabled?: boolean;
  compact?: boolean;
  accessibilityHint?: string;
}

export function Button({
  label,
  onPress,
  variant = 'primary',
  icon,
  loading = false,
  disabled = false,
  compact = false,
  accessibilityHint,
}: ButtonProps) {
  const theme = useTheme();
  const palette = {
    primary: { background: theme.tint, foreground: theme.onTint },
    secondary: { background: theme.backgroundSelected, foreground: theme.text },
    danger: { background: 'transparent', foreground: theme.danger },
    ghost: { background: 'transparent', foreground: theme.tint },
  }[variant];
  const inactive = disabled || loading;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: inactive, busy: loading }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        compact ? styles.compact : styles.regular,
        { backgroundColor: palette.background, opacity: inactive ? 0.5 : pressed ? 0.75 : 1 },
      ]}>
      {loading ? (
        <ActivityIndicator size="small" color={palette.foreground} />
      ) : icon ? (
        <Icon name={icon} size={compact ? 14 : 17} color={palette.foreground} />
      ) : null}
      <Text style={[styles.label, compact && styles.compactLabel, { color: palette.foreground }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
    borderRadius: Radius.medium,
  },
  regular: { minHeight: 48, paddingHorizontal: Spacing.three },
  compact: { minHeight: 34, paddingHorizontal: Spacing.two + Spacing.one },
  label: { fontSize: 16, fontWeight: '600' },
  compactLabel: { fontSize: 14 },
});
