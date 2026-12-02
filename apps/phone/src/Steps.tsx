// A task's subtasks (steps, in the code) in its card, as on the page: each open one with its check,
// which checks it off as a row's does, with Undo for a moment; the finished ones quiet below,
// checked when done and named "Dropped: …" when dropped; then "+ Subtask", which opens a field with
// Add beside it. A step's title opens it in the same sheet. The open steps are the feed's rows; the
// finished ones come from the task's read. A step added while the computer is away waits here
// until the computer has it, then stands with the open ones; refused, it stands here with the
// reason, as in the space's refusals.
import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import {
  cardSteps,
  stepsKey,
  type Entry,
  type Landing,
  type Refused,
  type SpaceSession,
  type StepsRead,
} from "@ttasks/client/link";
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
  landing: readonly Landing[];
  refused: readonly Refused[];
  session: SpaceSession;
  live: boolean;
  colors: Colors;
  onCheck: (step: TaskRow) => void;
  onUndo: (step: TaskRow) => void;
  onOpen: (step: TaskRow) => void;
  /** The person goes into the field for a new subtask. */
  onField: () => void;
}) {
  const { task, rows, checked, waiting, landing, refused, session, live, colors } = props;
  const openRows = rows.filter((r) => r.lifecycle === "active" || checked.has(r.id));
  const read = useRead<StepsRead>(
    () => session.steps(task.id),
    stepsKey(task.id, openRows, waiting, live),
  );
  const listed = read?.kind === "read" ? read.value : undefined;
  const {
    open,
    finished,
    more,
    landing: landed,
  } = cardSteps(task.id, rows, checked, landing, listed);
  const mine = waiting.filter(isStep).filter((e) => e.task === task.id);
  const turnedDown = refused.filter((r) => r.kind === "step" && r.task === task.id);
  const writes = task.lifecycle === "active" && task.deleted_at === undefined;
  // The words typed for a step are kept from the first key: a sheet dragged away keeps them.
  const [title, setTitle] = useState(() => session.draft("step", task.id));
  const [adding, setAdding] = useState(title !== "");
  const add = () => {
    if (session.send("step", task) !== undefined) setTitle("");
  };
  const empty =
    open.length === 0 &&
    landed.length === 0 &&
    finished.length === 0 &&
    mine.length === 0 &&
    turnedDown.length === 0 &&
    more === 0;
  if (empty && !writes) return null;
  return (
    <Section label={WORDS.steps} colors={colors} testID="steps">
      {open.map((step) => {
        const done = checked.has(step.id);
        return (
          <View key={step.id} style={styles.step}>
            {/* A finished task's card is read only: its open subtasks are read, not checked. */}
            {writes ? (
              <Check
                priority={step.priority}
                done={done}
                label={WORDS.finish(step.title)}
                colors={colors}
                onPress={() => {
                  if (done) props.onUndo(step);
                  else props.onCheck(step);
                }}
              />
            ) : (
              <View style={[styles.quiet, { borderColor: colors.muted }]} />
            )}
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
      {landed.map((l) => (
        <View key={l.request} style={styles.step}>
          <View style={[styles.quiet, { borderColor: colors.muted }]} />
          <Text style={[shared.body, styles.grow, { color: colors.text }]}>{l.title}</Text>
        </View>
      ))}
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
      {finished.map((step) => (
        <View key={step.ref} style={styles.step}>
          <View style={[styles.quiet, { borderColor: colors.muted }]}>
            {step.dropped ? null : (
              <View style={[styles.mark, { backgroundColor: colors.muted }]} />
            )}
          </View>
          <Text style={[shared.body, styles.grow, { color: colors.muted }]}>
            {step.dropped ? WORDS.dropped(step.title) : step.title}
          </Text>
        </View>
      ))}
      {more === 0 ? null : (
        <Text style={[shared.small, { color: colors.muted }]}>{WORDS.moreSteps(more)}</Text>
      )}
      {!writes ? null : adding ? (
        <View style={styles.row}>
          <TextInput
            style={[
              shared.input,
              styles.grow,
              { color: colors.text, borderColor: colors.muted, backgroundColor: colors.background },
            ]}
            value={title}
            onChangeText={(next) => {
              setTitle(next);
              session.keepDraft("step", task.id, next);
            }}
            onSubmitEditing={add}
            submitBehavior="submit"
            returnKeyType="done"
            onBlur={() => {
              if (title.trim() === "") setAdding(false);
            }}
            autoFocus
            onFocus={props.onField}
            placeholder={WORDS.stepTitle}
            placeholderTextColor={colors.muted}
            accessibilityLabel={WORDS.newStep(task.title)}
          />
          {/* Beside the field, as the note's Send: the next subtask is typed with the keyboard up. */}
          <View style={styles.send}>
            <Button
              label={WORDS.add}
              onPress={add}
              colors={colors}
              primary
              disabled={title.trim() === ""}
            />
          </View>
        </View>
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
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  send: { minWidth: 84 },
  // A finished step's circle: quiet, filled when done, empty when dropped; empty too for a step
  // the computer added that the feed does not show yet, which takes no check until it does.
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
