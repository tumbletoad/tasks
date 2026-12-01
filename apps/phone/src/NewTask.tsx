// A new task, in a sheet from the foot that is as tall as what it holds: the title first, with the
// keyboard under it, then what the typed words became (a date, a priority, a project, who it waits
// on, a star, an effort), where the task will be filed, and Add. It stays up for the next one and
// says where the last went. What is typed is the shell's, kept from the first key.
import { useEffect, useRef, type ComponentRef } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { TrueSheet } from "@lodev09/react-native-true-sheet";
import type { Capture, Chip } from "@ttasks/client/capture";
import { formatDay, type Clock } from "@ttasks/client/today";
import { Button, levelOf, shared, type Colors } from "./ui.tsx";
import { WORDS } from "./words.ts";

const DAY = { weekday: "short", day: "numeric", month: "short" } as const;

/** What a chip says: none for one the phone does not file (a schedule, no priority). */
function chipWords(chip: Chip, clock: Clock): string | undefined {
  switch (chip.kind) {
    case "due":
      return formatDay(chip.date, clock.locale, DAY);
    case "priority": {
      const level = levelOf(chip.level);
      return level === undefined ? undefined : WORDS.level(level);
    }
    case "area":
      return chip.project?.title ?? chip.area.title;
    case "waiting":
      return `${WORDS.fact.waitingOn} ${chip.who}`;
    case "star":
      return WORDS.section.focus;
    case "effort":
      return `${WORDS.fact.effort} ${chip.effort}`;
    case "repeat":
      return undefined;
  }
}

export function NewTask(props: {
  shown: boolean;
  text: string;
  capture: Capture;
  /** Where the task will be filed, once it has a title. */
  where: string | undefined;
  /** Where the last one went, or why it was not added. */
  note: string | undefined;
  clock: Clock;
  colors: Colors;
  onText: (text: string) => void;
  onAdd: () => void;
  /** The sheet has gone: by a drag, a tap above it, Back, or `shown` turning false. */
  onClosed: () => void;
}) {
  const { shown, text, capture, where, note, clock, colors, onText, onAdd, onClosed } = props;
  const sheet = useRef<TrueSheet>(null);
  const field = useRef<ComponentRef<typeof TextInput>>(null);
  // A dismiss while the sheet still comes up would cancel it without the dismissal that says it
  // closed: it waits for the presentation, as the task's sheet does.
  const presenting = useRef<Promise<void>>(Promise.resolve());
  const closed = useRef(onClosed);
  closed.current = onClosed;
  useEffect(() => {
    if (shown) {
      presenting.current = (sheet.current?.present() ?? Promise.resolve()).catch(() => {
        closed.current();
      });
    } else {
      void presenting.current.then(() => sheet.current?.dismiss()).catch(() => undefined);
    }
  }, [shown]);
  const chips = capture.chips
    .map((chip) => [chip.key, chipWords(chip, clock)] as const)
    .filter((chip): chip is readonly [string, string] => chip[1] !== undefined);
  return (
    <TrueSheet
      ref={sheet}
      detents={["auto"]}
      grabber
      backgroundColor={colors.raised}
      onDidPresent={() => {
        field.current?.focus();
      }}
      onDidDismiss={onClosed}
    >
      <View style={styles.body}>
        {note === undefined ? null : (
          <Text style={[shared.small, { color: colors.muted }]}>{note}</Text>
        )}
        <TextInput
          ref={field}
          style={[styles.title, { color: colors.text }]}
          value={text}
          onChangeText={onText}
          // A long thought wraps where it can be read whole; Enter still adds it.
          multiline
          onSubmitEditing={onAdd}
          submitBehavior="submit"
          returnKeyType="done"
          placeholder={WORDS.addTask}
          placeholderTextColor={colors.muted}
        />
        <View style={styles.chips}>
          {chips.length === 0 ? (
            <Text style={[shared.small, { color: colors.muted }]}>{WORDS.shortcuts}</Text>
          ) : (
            chips.map(([key, words]) => (
              <Text
                key={key}
                style={[
                  shared.small,
                  styles.chip,
                  { color: colors.accent, backgroundColor: colors.accentSoft },
                ]}
              >
                {words}
              </Text>
            ))
          )}
        </View>
        <View style={[styles.foot, { borderColor: colors.line }]}>
          <Text style={[shared.small, styles.grow, { color: colors.muted }]} numberOfLines={1}>
            {where === undefined ? "" : WORDS.goesTo(where)}
          </Text>
          <View style={styles.add}>
            <Button
              label={WORDS.add}
              onPress={onAdd}
              colors={colors}
              primary
              disabled={capture.draft === undefined}
            />
          </View>
        </View>
      </View>
    </TrueSheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 20, paddingTop: 20, paddingBottom: 16, gap: 12 },
  title: { fontSize: 20, paddingVertical: 8, maxHeight: 132 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12, overflow: "hidden" },
  foot: { flexDirection: "row", alignItems: "center", gap: 12, paddingTop: 12, borderTopWidth: 1 },
  grow: { flex: 1 },
  add: { minWidth: 96 },
});
