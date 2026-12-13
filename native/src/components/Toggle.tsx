// The December frames' switch ("Enabled control" / "Disabled control"): 48 × 28 track,
// navy #1a237e on, grey off, a 22 white knob. A real switch for screen readers.
import { Pressable, StyleSheet, View } from 'react-native';
import { colors } from '@/theme/tokens';

export function Toggle({ value, onChange, label, disabled }: {
  value: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={() => !disabled && onChange(!value)}
      hitSlop={10}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled: !!disabled }}
      aria-checked={value}
      style={[styles.track, { backgroundColor: value ? colors.navyInk : colors.switchOff }, disabled && { opacity: 0.5 }]}
    >
      <View style={[styles.knob, value ? styles.on : styles.off]} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  track: { width: 48, height: 28, borderRadius: 14, justifyContent: 'center' },
  knob: { position: 'absolute', width: 22, height: 22, borderRadius: 11, backgroundColor: colors.surface },
  on: { right: 3 },
  off: { left: 3 },
});
