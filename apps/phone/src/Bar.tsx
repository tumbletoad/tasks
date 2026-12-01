// The bar at the foot, where a thumb rests: the places a person goes to most, each an icon with its
// word, the current one in moss. The plus floats above it at the right. Both sit above the
// system's own bar, on the ground the page's side menu has.
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Colors } from "./ui.tsx";
import { WORDS } from "./words.ts";

export type Tab = keyof typeof WORDS.tab;
export const TABS: readonly Tab[] = ["today", "inbox", "search", "browse"];

/** The bar's height above the system's own bar. */
const BAR = 60;
/** The plus's size: a thumb finds it without looking. */
const PLUS = 56;

/** How far the foot of a list keeps clear of the plus, so its last row scrolls into reach. */
export const CLEAR_OF_PLUS = PLUS + 24;

export function Bar(props: {
  /** Under a sheet: its controls go, its space stays, so a list at its end does not move. */
  hidden: boolean;
  tab: Tab;
  /** Today's day of the month, on Today's icon. */
  day: number;
  colors: Colors;
  onTab: (tab: Tab) => void;
  onPlus: () => void;
}) {
  const { hidden, tab, day, colors, onTab, onPlus } = props;
  const insets = useSafeAreaInsets();
  return (
    <>
      {hidden ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={WORDS.newTask}
          onPress={onPlus}
          style={({ pressed }) => [
            styles.plus,
            { bottom: BAR + insets.bottom + 16, backgroundColor: colors.accent },
            pressed ? styles.pressed : null,
          ]}
        >
          <View style={[styles.plusBar, { backgroundColor: colors.onAccent }]} />
          <View style={[styles.plusBar, styles.upright, { backgroundColor: colors.onAccent }]} />
        </Pressable>
      )}
      <View
        accessibilityRole="tablist"
        pointerEvents={hidden ? "none" : "auto"}
        importantForAccessibility={hidden ? "no-hide-descendants" : "auto"}
        style={[
          hidden ? styles.gone : null,
          styles.bar,
          {
            paddingBottom: insets.bottom,
            backgroundColor: colors.sunken,
            borderColor: colors.line,
          },
        ]}
      >
        {TABS.map((each) => {
          const on = each === tab;
          const color = on ? colors.accent : colors.muted;
          return (
            <Pressable
              key={each}
              accessibilityRole="tab"
              // Its word alone: Today's icon carries the day's number.
              accessibilityLabel={WORDS.tab[each]}
              accessibilityState={{ selected: on }}
              onPress={() => {
                onTab(each);
              }}
              style={styles.tab}
            >
              <Icon tab={each} day={day} color={color} fill={on ? colors.accentSoft : undefined} />
              <Text style={[styles.word, { color }, on ? styles.on : null]}>{WORDS.tab[each]}</Text>
            </Pressable>
          );
        })}
      </View>
    </>
  );
}

/** Each place's icon, drawn: a calendar page with the day on it, a tray, a magnifier, four tiles. */
function Icon(props: { tab: Tab; day: number; color: string; fill: string | undefined }) {
  const { tab, day, color, fill } = props;
  const line = { borderColor: color, backgroundColor: fill };
  if (tab === "today") {
    return (
      <View style={[styles.icon, styles.page, line]}>
        <Text style={[styles.day, { color }]}>{day}</Text>
      </View>
    );
  }
  if (tab === "inbox") {
    return (
      <View style={[styles.icon, styles.tray, line]}>
        <View style={[styles.trayLip, { backgroundColor: color }]} />
      </View>
    );
  }
  if (tab === "search") {
    return (
      <View style={styles.icon}>
        <View style={[styles.lens, line]} />
        <View style={[styles.handle, { backgroundColor: color }]} />
      </View>
    );
  }
  return (
    <View style={[styles.icon, styles.tiles]}>
      {[0, 1, 2, 3].map((n) => (
        <View key={n} style={[styles.tile, line]} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: "row", borderTopWidth: 1 },
  tab: { flex: 1, height: BAR, alignItems: "center", justifyContent: "center", gap: 4 },
  word: { fontSize: 12 },
  on: { fontWeight: "700" },
  icon: { width: 22, height: 22 },
  page: { borderWidth: 1.7, borderRadius: 5, alignItems: "center", justifyContent: "center" },
  day: { fontSize: 10, fontWeight: "700", lineHeight: 12 },
  tray: { borderWidth: 1.7, borderRadius: 5, justifyContent: "flex-end", padding: 3 },
  trayLip: { height: 1.7, borderRadius: 1 },
  lens: { width: 16, height: 16, borderWidth: 1.7, borderRadius: 8 },
  handle: {
    position: "absolute",
    left: 13,
    top: 16,
    width: 8,
    height: 1.7,
    borderRadius: 1,
    transform: [{ rotate: "45deg" }],
  },
  tiles: { flexDirection: "row", flexWrap: "wrap", gap: 3 },
  tile: { width: 9.5, height: 9.5, borderWidth: 1.7, borderRadius: 3 },
  plus: {
    position: "absolute",
    right: 16,
    width: PLUS,
    height: PLUS,
    borderRadius: PLUS / 2,
    alignItems: "center",
    justifyContent: "center",
    elevation: 4,
  },
  plusBar: { position: "absolute", width: 22, height: 2.5, borderRadius: 1.25 },
  upright: { transform: [{ rotate: "90deg" }] },
  pressed: { opacity: 0.7 },
  gone: { opacity: 0 },
});
