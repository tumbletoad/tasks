// Browse: every place the bar has no room for. First the views the phone holds the tasks of, then
// the space's projects as the page's side menu nests them, then this phone's pairing. A view or a
// project opens its list.
import { useMemo } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { NodeRow, TaskRow } from "@ttasks/client/store";
import { groupCounts, sidebarTree, viewCounts, type TreeEntry } from "@ttasks/client/today";
import { DEFAULT_STATUSES } from "@ttasks/contracts/preferences";
import { CLEAR_OF_PLUS } from "./Bar.tsx";
import { Button, shared, type Colors } from "./ui.tsx";
import { WORDS } from "./words.ts";

/** The views Browse lists: the status views, whose tasks are all in the phone's feed. */
export type BrowseView = keyof typeof WORDS.view;
const BROWSE_VIEWS: readonly BrowseView[] = DEFAULT_STATUSES;

export function Browse(props: {
  tasks: ReadonlyMap<string, TaskRow>;
  nodes: ReadonlyMap<string, NodeRow>;
  /** Whether the rows are known, so a count means what it says. */
  loaded: boolean;
  space: string;
  colors: Colors;
  onView: (view: BrowseView) => void;
  onProject: (id: string) => void;
  onScan: () => void;
}) {
  const { tasks, nodes, loaded, space, colors, onView, onProject, onScan } = props;
  const counts = useMemo(() => viewCounts(tasks.values()), [tasks]);
  const under = useMemo(() => groupCounts(tasks.values(), nodes), [tasks, nodes]);
  const tree = useMemo(() => sidebarTree(nodes).live.flatMap(flat), [nodes]);
  return (
    <ScrollView style={shared.fill} contentContainerStyle={styles.foot}>
      {BROWSE_VIEWS.map((view) => (
        <Entry
          key={view}
          label={WORDS.view[view]}
          count={loaded ? counts[view] : undefined}
          colors={colors}
          onPress={() => {
            onView(view);
          }}
        />
      ))}
      <Text style={[styles.heading, { color: colors.muted }]}>{WORDS.projects}</Text>
      {tree.length === 0 ? (
        <Text style={[shared.body, styles.quiet, { color: colors.muted }]}>
          {loaded ? WORDS.noProjects : WORDS.loading}
        </Text>
      ) : (
        tree.map((entry) => (
          <Entry
            key={entry.node.id}
            label={entry.node.title}
            count={under.get(entry.node.id) ?? 0}
            depth={entry.depth}
            dot={colors.slots[(entry.slot - 1) % colors.slots.length]}
            colors={colors}
            onPress={() => {
              onProject(entry.node.id);
            }}
          />
        ))
      )}
      <Text style={[styles.heading, { color: colors.muted }]}>{WORDS.thisPhone}</Text>
      <View style={styles.phone}>
        <Text style={[shared.body, { color: colors.text }]}>{WORDS.pairedWith(space)}</Text>
        <Button label={WORDS.scanNew} onPress={onScan} colors={colors} quiet />
      </View>
    </ScrollView>
  );
}

const flat = (entry: TreeEntry): TreeEntry[] => [entry, ...entry.children.flatMap(flat)];

/** A view's or a project's line: a thumb's target that opens it. */
export function Entry(props: {
  label: string;
  count: number | undefined;
  /** A project's depth in the tree, 1 at the top. */
  depth?: number;
  /** A project's colour, its top-level project's. */
  dot?: string | undefined;
  colors: Colors;
  onPress: () => void;
}) {
  const { label, count, depth = 1, dot, colors, onPress } = props;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.entry,
        { paddingLeft: 20 + (depth - 1) * 20 },
        pressed ? { backgroundColor: colors.raised } : null,
      ]}
    >
      {dot === undefined ? null : <View style={[styles.dot, { backgroundColor: dot }]} />}
      <Text style={[shared.body, styles.grow, { color: colors.text }]} numberOfLines={1}>
        {label}
      </Text>
      {count === undefined || count === 0 ? null : (
        <Text style={[shared.small, { color: colors.muted }]}>{count}</Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  foot: { paddingBottom: CLEAR_OF_PLUS },
  heading: {
    paddingHorizontal: 20,
    paddingTop: 24,
    paddingBottom: 6,
    fontSize: 13,
    fontWeight: "600",
  },
  entry: { minHeight: 48, flexDirection: "row", alignItems: "center", gap: 12, paddingRight: 20 },
  dot: { width: 9, height: 9, borderRadius: 4.5 },
  grow: { flex: 1 },
  quiet: { paddingHorizontal: 20 },
  phone: { paddingHorizontal: 20, gap: 8 },
});
