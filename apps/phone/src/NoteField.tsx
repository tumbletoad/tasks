// A note on a task, written at the foot of its sheet. The words are kept from the first key and go
// out with Send, which moves them into what waits for the computer in one write; until the
// computer has them they stand above the field. A refusal stands there too, with its reason, and
// in the space's refusals when the sheet is closed. Send starts no agent, then or later.
import { useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import type { Entry, Refused, SpaceSession } from "@ttasks/client/link";
import type { TaskRow } from "@ttasks/client/store";
import { Button, shared, type Colors } from "./ui.tsx";
import { WORDS } from "./words.ts";

export function NoteField(props: {
  task: TaskRow;
  session: SpaceSession;
  waiting: readonly Entry[];
  refused: readonly Refused[];
  colors: Colors;
}) {
  const { task, session, waiting, refused, colors } = props;
  const [text, setText] = useState(() => session.noteDraft(task.id));
  const send = () => {
    if (session.sendNote(task) !== undefined) setText("");
  };
  const mine = waiting.filter((e) => e.kind === "note" && e.task === task.id);
  const turnedDown = refused.filter((r) => r.kind === "note" && r.task === task.id);
  return (
    <View style={[styles.foot, { backgroundColor: colors.raised, borderColor: colors.line }]}>
      {mine.map((e) => (
        <Text key={e.request} style={[shared.small, { color: colors.muted }]} numberOfLines={2}>
          {WORDS.noteWaits(e.kind === "note" ? e.text : "")}
        </Text>
      ))}
      {turnedDown.map((r) => (
        <View key={r.request} style={styles.refused}>
          <Text style={[shared.small, styles.grow, { color: colors.text }]}>
            {WORDS.notSaved(r.words, r.why)}
          </Text>
          <Button
            label={WORDS.dismiss}
            onPress={() => {
              session.dismiss(r.request);
            }}
            colors={colors}
            quiet
          />
        </View>
      ))}
      <View style={styles.row}>
        <TextInput
          style={[
            shared.input,
            styles.grow,
            { color: colors.text, borderColor: colors.muted, backgroundColor: colors.background },
          ]}
          value={text}
          onChangeText={(next) => {
            setText(next);
            session.keepNote(task.id, next);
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

const styles = StyleSheet.create({
  foot: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 12, gap: 6, borderTopWidth: 1 },
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  grow: { flex: 1 },
  send: { minWidth: 84 },
  refused: { flexDirection: "row", alignItems: "center", gap: 8 },
});
