import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { MaxContentWidth, Spacing } from '@/constants/theme';

interface ScreenProps {
  title?: string;
  headerRight?: ReactNode;
  children: ReactNode;
  /** Set false for screens pushed under a native header. */
  insetTop?: boolean;
}

/** Standard scrollable page with safe-area padding and an optional large title. */
export function Screen({ title, headerRight, children, insetTop = true }: ScreenProps) {
  const insets = useSafeAreaInsets();

  return (
    <ThemedView style={styles.root}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: (insetTop ? insets.top : 0) + Spacing.three,
            paddingBottom: insets.bottom + Spacing.six + Spacing.four,
          },
        ]}>
        {title ? (
          <View style={styles.header}>
            <ThemedText type="title" accessibilityRole="header" style={styles.title}>
              {title}
            </ThemedText>
            {headerRight}
          </View>
        ) : null}
        {children}
      </ScrollView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: {
    paddingHorizontal: Spacing.three,
    gap: Spacing.three,
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
  },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two },
  title: { flexShrink: 1 },
});
