// A note on a task, written at the foot of its sheet. The words are kept from the first key and go
// out with Send, which moves them into what waits for the computer in one write; until the
// computer has them they stand above the field, the newest first as in the thread. A refusal stands
// there too, with its reason, and in the space's refusals when the sheet is closed. Send starts no
// agent, then or later.
import { useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import type { Entry, Refused, SpaceSession } from "@ttasks/client/link";
import type { TaskRow } from "@ttasks/client/store";
import { Button, shared, useFreshField, type Colors } from "./ui.tsx";
import { WORDS } from "./words.ts";

export function NoteField(props: {
  task: TaskRow;
  session: SpaceSession;
  waiting: readonly Entry[];
  refused: readonly Refused[];
  colors: Colors;
  /** After Send: the card brings its thread into sight above the field. */
  onSent: () => void;
}) {
  const { task, session, waiting, refused, colors, onSent } = props;
  const [text, setText] = useState(() => session.draft("note", task.id));
  const field = useFreshField();
  const made = field.key;
  const send = () => {
    if (session.send("note", task) === undefined) return;
    setText("");
    field.renew();
    onSent();
  };
  const mine = waiting
    .filter(isNote)
    .filter((e) => e.task === task.id)
    .reverse();
  const turnedDown = refused.filter((r) => r.kind === "note" && r.task === task.id);
  return (
    <View style={[styles.foot, { backgroundColor: colors.raised, borderColor: colors.line }]}>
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
      <View style={styles.row}>
        <TextInput
          key={made}
          // After a send the new field takes the keyboard, so the next note is typed at once.
          autoFocus={made > 0}
          style={[
            shared.input,
            styles.grow,
            { color: colors.text, borderColor: colors.muted, backgroundColor: colors.background },
          ]}
          value={text}
          onChangeText={(next) => {
            if (!field.current(made)) return;
            setText(next);
            session.keepDraft("note", task.id, next);
          }}
          onSubmitEditing={send}
          submitBehavior="submit"
          returnKeyType="send"
          placeholder={WORDS.writeNote}
          placeholderTextColor={colors.muted}
          accessibilityLabel={WORDS.writeNote}
        />
        <View style={styles.send}>
          <Button
            label={WORDS.send}
            onPress={send}
            colors={colors}
            primary
            disabled={text.trim() === ""}
          />
        </View>
      </View>
    </View>
  );
}

type Note = Extract<Entry, { kind: "note" }>;
const isNote = (entry: Entry): entry is Note => entry.kind === "note";

/** Words the computer refused, with its reason; a note's with the title of the task it was for. */
export function Refusal(props: { refusal: Refused; colors: Colors; onDismiss: () => void }) {
  const { refusal, colors, onDismiss } = props;
  return (
    <View style={styles.refused}>
      <View style={styles.grow}>
        {refusal.title === undefined ? null : (
          <Text style={[shared.small, { color: colors.muted }]} numberOfLines={1}>
            {refusal.title}
          </Text>
        )}
        <Text style={[shared.small, { color: colors.text }]}>
          {WORDS.notSaved(refusal.words, refusal.why)}
        </Text>
      </View>
      <Button label={WORDS.dismiss} onPress={onDismiss} colors={colors} quiet />
    </View>
  );
}

const styles = StyleSheet.create({
  foot: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 12, gap: 6, borderTopWidth: 1 },
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  grow: { flex: 1 },
  send: { minWidth: 84 },
  refused: { flexDirection: "row", alignItems: "center", gap: 8 },
});
