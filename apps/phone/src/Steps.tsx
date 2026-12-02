// A task's steps in its card, as on the page: each open one with its check, which checks it off as
// a row's does, with Undo for a moment; the finished ones quiet below, checked when done and named
// "Dropped: …" when dropped; then "+ Step", which adds one under the task. A step's title opens it
// in the same sheet. The open steps are the feed's rows; the finished ones come from the task's
// read. A step added while the computer is away waits here until the computer has it; refused, it
// stands here with the reason, as in the space's refusals.
import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { Entry, Refused, SpaceSession, StepsRead } from "@ttasks/client/link";
import type { TaskRow } from "@ttasks/client/store";
import { Section, useRead } from "./Card.tsx";
import { Refusal } from "./NoteField.tsx";
import { Button, Check, shared, type Colors } from "./ui.tsx";
import { WORDS } from "./words.ts";

type Step = Extract<Entry, { kind: "step" }>;
const isStep = (entry: Entry): entry is Step => entry.kind === "step";

export function Steps(props: {
  task: TaskRow;
  /** The feed's rows of its steps, in their order, with the ones checked off here. */
  rows: readonly TaskRow[];
  /** Checked off here, in their moment for Undo. */
  checked: ReadonlySet<string>;
  waiting: readonly Entry[];
  refused: readonly Refused[];
  session: SpaceSession;
  live: boolean;
  colors: Colors;
  onCheck: (step: TaskRow) => void;
  onUndo: (step: TaskRow) => void;
  onOpen: (step: TaskRow) => void;
}) {
  const { task, rows, checked, waiting, refused, session, live, colors } = props;
  const read = useRead<StepsRead>(
    () => session.steps(task.id),
    `${task.id} ${String(live)} ${rows.map((r) => `${r.id}:${r.lifecycle}`).join(",")}`,
  );
  const listed = read?.kind === "read" ? read.value : undefined;
  const open = rows.filter((r) => r.lifecycle === "active" || checked.has(r.id));
  // A step open now is not finished, whatever an older read said.
  const openRefs = new Set(open.map((r) => r.ref));
  const finished = new Map<string, { title: string; dropped: boolean; row?: TaskRow }>();
  for (const s of [...(listed?.steps ?? []), ...rows]) {
    if (s.lifecycle === "active" || openRefs.has(s.ref)) continue;
    const row = rows.find((r) => r.ref === s.ref);
    finished.set(s.ref, {
      title: s.title,
      dropped: s.lifecycle === "archived",
      ...(row === undefined ? {} : { row }),
    });
  }
  const mine = waiting.filter(isStep).filter((e) => e.task === task.id);
  const turnedDown = refused.filter((r) => r.kind === "step" && r.task === task.id);
  const canAdd = task.lifecycle === "active" && task.deleted_at === undefined;
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const add = () => {
    const words = title.trim();
    if (words === "") return;
    session.addStep(task, words);
    setTitle("");
  };
  const empty =
    open.length === 0 &&
    finished.size === 0 &&
    mine.length === 0 &&
    turnedDown.length === 0 &&
    (listed?.more ?? 0) === 0;
  if (empty && !canAdd) return null;
  return (
    <Section label={WORDS.steps} colors={colors}>
      {open.map((step) => {
        const done = checked.has(step.id);
        return (
          <View key={step.id} style={styles.step}>
            <Check
              priority={step.priority}
              done={done}
              label={step.title}
              colors={colors}
              onPress={() => {
                if (done) props.onUndo(step);
                else props.onCheck(step);
              }}
            />
            <Pressable
              style={styles.grow}
              accessibilityRole="button"
              onPress={() => {
                props.onOpen(step);
              }}
            >
              <Text style={[shared.body, { color: done ? colors.muted : colors.text }]}>
                {step.title}
              </Text>
            </Pressable>
            {done ? (
              <Button
                label={WORDS.undo}
                onPress={() => {
                  props.onUndo(step);
                }}
                colors={colors}
                quiet
              />
            ) : null}
          </View>
        );
      })}
      {mine.map((e) => (
        <Text key={e.request} style={[shared.small, { color: colors.muted }]} numberOfLines={2}>
          {WORDS.waits(e.text)}
        </Text>
      ))}
      {turnedDown.map((r) => (
        <Refusal
          key={r.request}
          refusal={r}
          colors={colors}
          onDismiss={() => {
            session.dismiss(r.request);
          }}
        />
      ))}
      {[...finished].map(([ref, step]) => {
        const words = step.dropped ? WORDS.dropped(step.title) : step.title;
        const row = step.row;
        return (
          <View key={ref} style={styles.step}>
            <View style={[styles.quiet, { borderColor: colors.muted }]}>
              {step.dropped ? null : (
                <View style={[styles.mark, { backgroundColor: colors.muted }]} />
              )}
            </View>
            {row === undefined ? (
              <Text style={[shared.body, styles.grow, { color: colors.muted }]}>{words}</Text>
            ) : (
              <Pressable
                style={styles.grow}
                accessibilityRole="button"
                onPress={() => {
                  props.onOpen(row);
                }}
              >
                <Text style={[shared.body, { color: colors.muted }]}>{words}</Text>
              </Pressable>
            )}
          </View>
        );
      })}
      {(listed?.more ?? 0) === 0 ? null : (
        <Text style={[shared.small, { color: colors.muted }]}>
          {WORDS.moreSteps(listed?.more ?? 0)}
        </Text>
      )}
      {!canAdd ? null : adding ? (
        <TextInput
          style={[
            shared.input,
            { color: colors.text, borderColor: colors.muted, backgroundColor: colors.background },
          ]}
          value={title}
          onChangeText={setTitle}
          onSubmitEditing={add}
          submitBehavior="submit"
          returnKeyType="done"
          onBlur={() => {
            if (title.trim() === "") setAdding(false);
          }}
          autoFocus
          placeholder={WORDS.stepTitle}
          placeholderTextColor={colors.muted}
          accessibilityLabel={WORDS.stepTitle}
        />
      ) : (
        <View style={styles.add}>
          <Button
            label={WORDS.addStep}
            onPress={() => {
              setAdding(true);
            }}
            colors={colors}
            quiet
          />
        </View>
      )}
    </Section>
  );
}

const styles = StyleSheet.create({
  step: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48 },
  grow: { flex: 1 },
  add: { alignSelf: "flex-start" },
  // A finished step's circle: quiet, filled when done, empty when dropped.
  quiet: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    marginHorizontal: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  mark: { width: 12, height: 12, borderRadius: 6 },
});
