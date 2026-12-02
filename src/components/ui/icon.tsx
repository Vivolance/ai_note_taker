import { SymbolView, type SymbolViewProps } from 'expo-symbols';

import { useTheme } from '@/hooks/use-theme';

type PlatformSymbol = Exclude<SymbolViewProps['name'], string>;

/** SF Symbols on iOS, Material Symbols on Android. */
export const Icons = {
  meetings: { ios: 'list.bullet.rectangle', android: 'description' },
  record: { ios: 'mic.fill', android: 'mic' },
  followUps: { ios: 'checklist', android: 'checklist' },
  ask: { ios: 'bubble.left.and.bubble.right', android: 'forum' },
  settings: { ios: 'gearshape', android: 'settings' },
  checked: { ios: 'checkmark.circle.fill', android: 'check_circle' },
  unchecked: { ios: 'circle', android: 'radio_button_unchecked' },
  play: { ios: 'play.fill', android: 'play_arrow' },
  pause: { ios: 'pause.fill', android: 'pause' },
  stop: { ios: 'stop.fill', android: 'stop' },
  trash: { ios: 'trash', android: 'delete' },
  share: { ios: 'square.and.arrow.up', android: 'share' },
  retry: { ios: 'arrow.clockwise', android: 'refresh' },
  link: { ios: 'link', android: 'link' },
  clock: { ios: 'clock', android: 'schedule' },
  chevron: { ios: 'chevron.right', android: 'chevron_right' },
  search: { ios: 'magnifyingglass', android: 'search' },
  warning: { ios: 'exclamationmark.triangle.fill', android: 'error' },
  sparkles: { ios: 'sparkles', android: 'bolt' },
  edit: { ios: 'pencil', android: 'edit' },
  star: { ios: 'star.fill', android: 'star' },
  lock: { ios: 'lock.fill', android: 'lock' },
  restore: { ios: 'clock.arrow.circlepath', android: 'restore' },
  decision: { ios: 'checkmark.seal', android: 'verified' },
  question: { ios: 'questionmark.circle', android: 'help' },
} as const satisfies Record<string, PlatformSymbol>;

export type IconName = keyof typeof Icons;

export function Icon({ name, size = 20, color }: { name: IconName; size?: number; color?: string }) {
  const theme = useTheme();
  return <SymbolView name={Icons[name]} size={size} tintColor={color ?? theme.text} />;
}
