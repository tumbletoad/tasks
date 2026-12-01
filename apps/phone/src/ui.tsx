// The app's few building blocks: its colours, light and dark, and its buttons. The colours are the
// page's own (Sumi in the dark, Washi in the light), so one hue means the same thing in both apps.
import { Pressable, StyleSheet, Text, useColorScheme } from "react-native";
import sumi from "../../../packages/web/src/theme/sumi.json";
import washi from "../../../packages/web/src/theme/washi.json";

export interface Colors {
  readonly background: string;
  /** A surface above the background. */
  readonly raised: string;
  /** The ground of the bar at the foot, as the page's side menu's. */
  readonly sunken: string;
  readonly text: string;
  readonly muted: string;
  readonly line: string;
  /** Moss: where you are, done, the one action. */
  readonly accent: string;
  readonly onAccent: string;
  readonly accentSoft: string;
  /** The check's ring by priority, 1 to 3: seal red, ochre, indigo. */
  readonly priority: readonly (readonly [ring: string, fill: string])[];
  /** A project's colour, by its top-level project's slot (1 to 8, here from 0). */
  readonly slots: readonly string[];
}

const colorsOf = (t: typeof sumi.tokens): Colors => ({
  background: t.bg,
  raised: t.raised,
  sunken: t.sunken,
  text: t.text,
  muted: t.muted,
  line: t.line,
  accent: t.accent,
  onAccent: t["accent-ink"],
  accentSoft: t["accent-soft"],
  priority: [
    [t.late, t["late-soft"]],
    [t.due, t["due-soft"]],
    [t.waiting, t["waiting-soft"]],
  ],
  slots: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => t[`slot-${String(n)}` as keyof typeof t]),
});
const DARK = colorsOf(sumi.tokens);
const LIGHT = colorsOf(washi.tokens);

/** The phone's own light or dark setting. */
export function useColors(): Colors {
  return useColorScheme() === "dark" ? DARK : LIGHT;
}

export function Button(props: {
  label: string;
  onPress: () => void;
  colors: Colors;
  primary?: boolean;
  disabled?: boolean;
  /** A plain word in the text's flow, not a block. */
  quiet?: boolean;
}) {
  const { label, onPress, colors, primary = false, disabled = false, quiet = false } = props;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={quiet ? 12 : 0}
      style={({ pressed }) => [
        quiet ? styles.quiet : styles.button,
        quiet ? null : { borderColor: colors.accent },
        primary ? { backgroundColor: colors.accent } : null,
        pressed || disabled ? styles.pressed : null,
      ]}
    >
      <Text style={[styles.text, { color: primary ? colors.onAccent : colors.accent }]}>
        {label}
      </Text>
    </Pressable>
  );
}

export const shared = StyleSheet.create({
  fill: { flex: 1 },
  middle: { flex: 1, justifyContent: "center", padding: 24, gap: 12 },
  bottom: { padding: 24, gap: 12 },
  title: { fontSize: 28, fontWeight: "600" },
  body: { fontSize: 16, lineHeight: 22 },
  small: { fontSize: 14, lineHeight: 20 },
  input: {
    fontSize: 18,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
});

const styles = StyleSheet.create({
  button: { borderWidth: 1, borderRadius: 8, paddingVertical: 12, alignItems: "center" },
  quiet: { paddingVertical: 4 },
  text: { fontSize: 16, fontWeight: "600" },
  pressed: { opacity: 0.6 },
});
