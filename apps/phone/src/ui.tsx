// The app's few building blocks: its colours, light and dark, and its buttons. The colours are the
// palette the page and the mark share (Sumi in the dark, Washi in the light), so one hue means the
// same thing everywhere.
import { useRef } from "react";
import { Pressable, StyleSheet, Text, useColorScheme, View } from "react-native";
import { SUMI, WASHI, type Tokens } from "@ttasks/brand/palette";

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

const colorsOf = (t: Tokens): Colors => ({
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
  slots: [
    t["slot-1"],
    t["slot-2"],
    t["slot-3"],
    t["slot-4"],
    t["slot-5"],
    t["slot-6"],
    t["slot-7"],
    t["slot-8"],
  ],
});
const DARK = colorsOf(SUMI.tokens);
const LIGHT = colorsOf(WASHI.tokens);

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

/** A task's priority, 1 to 3, or none: the space stores none as 4. */
export const levelOf = (priority: number | undefined): 1 | 2 | 3 | undefined =>
  priority === 1 || priority === 2 || priority === 3 ? priority : undefined;

/** The check's ring by priority, 1 to 3: the higher, the heavier. */
const RING = [3, 2, 1.6];

/**
 * A task's check: a thumb's target of its own, apart from what opens the task. Its priority shows
 * on the ring, its colour and its weight, and nowhere else.
 */
export function Check(props: {
  priority: number | undefined;
  done: boolean;
  /** What it is read as: the task's title. */
  label: string;
  colors: Colors;
  onPress: () => void;
}) {
  const { priority, done, label, colors, onPress } = props;
  const index = (levelOf(priority) ?? 4) - 1;
  const [ring, fill] = colors.priority[index] ?? [colors.muted, undefined];
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: done }}
      accessibilityLabel={label}
      onPress={onPress}
      style={styles.check}
    >
      <View
        style={[
          styles.box,
          { borderColor: ring, borderWidth: RING[index] ?? 1.5, backgroundColor: fill },
          done ? { backgroundColor: colors.accent, borderColor: colors.accent } : null,
        ]}
      />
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
  check: { width: 48, minHeight: 48, alignItems: "center", paddingTop: 13 },
  box: { width: 22, height: 22, borderRadius: 11 },
});

/**
 * The words a field just sent, watched for once. A keyboard that still held an unfinished word
 * finishes it after the send, and the field reports the sent words as a change: that change is the
 * keyboard's, and the field stays empty (React Native sets it back to the empty value). Any other
 * first change is the person typing on, and ends the watch.
 */
export function useSentWords() {
  const sent = useRef<string | undefined>(undefined);
  return {
    sent: (words: string) => {
      sent.current = words;
    },
    /** Whether `next`, the field's first change since, is only the words just sent. */
    echo: (next: string) => {
      const words = sent.current;
      sent.current = undefined;
      return words !== undefined && next === words;
    },
  };
}
