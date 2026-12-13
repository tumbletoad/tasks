// A task in its sheet, in the order of its window on the page: where it sits, its check and title,
// a question an agent left, its properties as rows and its Brief (from its live row), its agent's
// run, its Description, its Steps, its Knowledge, and its thread of notes and log entries newest
// first with who wrote each (from the computer, read again when the row moves and when a note sent
// from it lands). A page opens from the Knowledge to read in the same sheet. Without the computer
// the sheet shows the phone's last read with its age, or says it has not been loaded. Both drag the
// sheet by their one scroll view (`scroll`).
import { replaceReferences } from "@ttasks/contracts/file-references";
import {
  useEffect,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
  type RefObject,
} from "react";
import {
  AppState,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from "react-native";
import {
  runGoes,
  runLine,
  type CardDetail,
  type PageLink,
  type PageText,
  type PhoneRun,
  type Read,
  type SpaceSession,
} from "@ttasks/client/link";
import { trail, type NodeRow, type TaskRow } from "@ttasks/client/store";
import { dueWhen, formatDay, formatWhen, type Clock } from "@ttasks/client/today";
import { ago } from "./time.ts";
import { Button, Check, Facts, levelOf, shared, type Colors } from "./ui.tsx";
import { WORDS } from "./words.ts";

/** A text as the phone shows it: each file it names by its label, as the page names it. */
const byLabel = (text: string): string =>
  replaceReferences(text, ({ opening }) => {
    const label = opening.replace(/^!?\[/u, "");
    if (label !== "") return label;
    return opening.startsWith("!") ? WORDS.picture : WORDS.file;
  });

const DAY = { weekday: "short", day: "numeric", month: "short" } as const;

/** How often an open card reads a run that goes on again: its row says only queued or working. */
const RUN_TICK_MS = 15_000;

/** A read from the session, read again whenever `again` changes. */
export function useRead<T>(read: () => Promise<Read<T>>, again: string): Read<T> | undefined {
  const [value, setValue] = useState<Read<T> | undefined>(undefined);
  const reader = useRef(read);
  reader.current = read;
  useEffect(() => {
    let current = true;
    void reader.current().then((next) => {
      // A read that found nothing never hides one already shown.
      if (current)
        setValue((shown) => (next.kind === "none" && shown !== undefined ? shown : next));
    });
    return () => {
      current = false;
    };
  }, [again]);
  return value;
}

/** How fresh a read is, in a line: nothing while live. */
function Age(props: { read: Read<unknown> | undefined; clock: Clock; colors: Colors }) {
  const { read, clock, colors } = props;
  const words =
    read === undefined
      ? WORDS.loading
      : read.kind === "none"
        ? WORDS.notLoaded
        : read.kind === "gone"
          ? WORDS.pageGone
          : read.live
            ? undefined
            : WORDS.updated(ago(read.at, clock.now));
  return words === undefined ? null : (
    <Text style={[shared.small, { color: colors.muted }]}>{words}</Text>
  );
}

/** The one scroll view the sheet drags by. */
export type Scroll = RefObject<ComponentRef<typeof ScrollView> | null>;

export function Card(props: {
  task: TaskRow;
  /** Checked off on this phone, in its moment for Undo. */
  done: boolean;
  onUndo?: () => void;
  /** The task it is a subtask of, when the phone holds it: its name in the path opens it. */
  above: TaskRow | undefined;
  onAbove: (task: TaskRow) => void;
  nodes: ReadonlyMap<string, NodeRow>;
  clock: Clock;
  colors: Colors;
  session: SpaceSession;
  /** The link is up: a read now can be the computer's. */
  live: boolean;
  /** This task's notes that wait for the computer, by request: as each lands, the card reads again. */
  sending: readonly string[];
  /** Its steps, as `Steps` shows them: they open in this sheet. */
  steps: ReactNode;
  /** Why a step opened over it closed by itself, for its few seconds. */
  notice: string | undefined;
  /** Where the thread starts in the card's scroll, for Send to bring it into sight. */
  threadAt: RefObject<number | undefined>;
  /** The card laid out anew: its content's size or the thread's place changed. */
  onSettled: () => void;
  /** The person drags the card's scroll. */
  onDragged: () => void;
  onClose: () => void;
  onCheck: (task: TaskRow) => void;
  onPage: (page: PageLink) => void;
  scroll: Scroll;
}) {
  const {
    task,
    done,
    onUndo,
    above,
    nodes,
    clock,
    colors,
    session,
    live,
    onClose,
    onCheck,
    onPage,
  } = props;
  const read = useRead<CardDetail>(
    () => session.card(task.id),
    `${task.id} ${String(task.version)} ${String(task.touched)} ${String(live)} ${props.sending.join(",")}`,
  );
  const projects = trail(nodes, task.parent).map((node) => `${node.title} › `);
  const level = levelOf(task.priority);
  const properties = [
    [WORDS.fact.status, statusOf(task, done)],
    [WORDS.fact.due, dueWhen(task, clock)],
    [
      WORDS.fact.planned,
      task.planned_for === undefined ? undefined : formatDay(task.planned_for, clock.locale, DAY),
    ],
    [WORDS.fact.priority, level === undefined ? undefined : WORDS.level(level)],
    [WORDS.fact.effort, task.effort],
    // Who it waits on, only while it waits: the name stays stored when the status moves on.
    [WORDS.fact.blockedOn, task.status === "blocked" ? task.blocked_on : undefined],
    // A finished task found by a search carries no creation time (0): it is left out.
    [WORDS.fact.created, task.created_at === 0 ? undefined : formatWhen(task.created_at, clock)],
  ].filter((row): row is [string, string] => row[1] !== undefined && row[1] !== "");
  const detail = read?.kind === "read" ? read.value : undefined;
  // The task's newest run, read again when its row says the run moved. While it goes on, it is
  // also read again when the task changes and on a slow tick: its row says working whatever the
  // run does, and its agent's last words change no row.
  const [goes, setGoes] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!goes || !live) return undefined;
    const timer = setInterval(() => {
      setTick((n) => n + 1);
    }, RUN_TICK_MS);
    return () => {
      clearInterval(timer);
    };
  }, [goes, live]);
  const runs = useRead<readonly PhoneRun[]>(
    () => session.runs(task.id),
    `${task.id} ${String(task.run?.id)} ${String(task.run?.state)} ${String(live)}` +
      (goes ? ` ${String(task.version)} ${String(task.touched)} ${String(tick)}` : ""),
  );
  const newest = runs?.kind === "read" ? runs.value[0] : undefined;
  const run = newest === undefined ? undefined : runLine(newest);
  const going = run !== undefined && runGoes(run.tone);
  useEffect(() => {
    setGoes(going);
  }, [going]);

  return (
    <View style={shared.fill}>
      <View style={[styles.bar, { borderColor: colors.line }]}>
        <Button label={WORDS.close} onPress={onClose} colors={colors} quiet />
      </View>
      <ScrollView
        ref={props.scroll}
        // Named for the tests: the list under the sheet shows the same titles.
        testID="card"
        contentContainerStyle={styles.body}
        // A tap on a button in the card, such as a subtask's Add, does not put the keyboard away.
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={props.onSettled}
        onScrollBeginDrag={props.onDragged}
      >
        {props.notice === undefined ? null : (
          <Text style={[shared.small, { color: colors.text }]}>{props.notice}</Text>
        )}
        {/* Where it is, as the window's header says it: its projects, its task, its reference. */}
        <View style={styles.path}>
          <Text style={[shared.small, styles.shrink, { color: colors.muted }]}>
            {projects.join("")}
          </Text>
          {above === undefined ? null : (
            <Pressable
              accessibilityRole="link"
              hitSlop={14}
              style={styles.shrink}
              onPress={() => {
                props.onAbove(above);
              }}
            >
              <Text style={[shared.small, { color: colors.accent }]}>{above.title}</Text>
            </Pressable>
          )}
          <Text style={[shared.small, { color: colors.muted }]}>
            {above === undefined ? task.ref : ` › ${task.ref}`}
          </Text>
        </View>
        <View style={styles.title}>
          <Check
            priority={task.priority}
            done={done}
            label={WORDS.finish(task.title)}
            colors={colors}
            onPress={() => {
              if (!done) onCheck(task);
            }}
          />
          <Text
            style={[
              shared.title,
              styles.grow,
              { color: done ? colors.muted : colors.text },
              done ? styles.struck : null,
            ]}
          >
            {task.title}
          </Text>
        </View>
        {onUndo === undefined ? null : (
          <Button label={WORDS.undo} onPress={onUndo} colors={colors} quiet />
        )}
        {(task.questions ?? []).map((q) => (
          <View key={q.ref} style={[styles.question, { borderColor: colors.accent }]}>
            <Text style={[shared.small, { color: colors.accent }]}>
              {WORDS.question(WORDS.who(q.by))}
            </Text>
            <Text style={[shared.body, { color: colors.text }]}>{q.text}</Text>
          </View>
        ))}
        <View style={[styles.properties, { borderColor: colors.line }]}>
          {properties.map(([label, value]) => (
            <View key={label} style={[styles.property, { borderColor: colors.line }]}>
              <Text style={[shared.small, styles.key, { color: colors.muted }]}>{label}</Text>
              <Text style={[shared.body, styles.grow, { color: colors.text }]}>{value}</Text>
            </View>
          ))}
        </View>
        {task.brief === undefined || task.brief === "" ? null : (
          <Section label={WORDS.brief} colors={colors}>
            <Text style={[shared.body, { color: colors.text }]}>{task.brief}</Text>
          </Section>
        )}
        {run === undefined ? null : (
          <Section label={WORDS.runSection} colors={colors}>
            <Text
              style={[
                shared.body,
                { color: run.tone === "needs_you" ? colors.accent : colors.text },
              ]}
            >
              {WORDS.run[run.tone]}
            </Text>
            <Age read={runs} clock={clock} colors={colors} />
            {run.said === undefined ? null : (
              <View style={styles.entry}>
                <Text style={[shared.small, { color: colors.muted }]}>
                  {WORDS.said[run.said.kind]}
                </Text>
                <Text style={[shared.body, { color: colors.text }]}>{run.said.text}</Text>
                {run.said.cut ? (
                  <Text style={[shared.small, { color: colors.muted }]}>{WORDS.cut}</Text>
                ) : null}
              </View>
            )}
          </Section>
        )}
        <Age read={read} clock={clock} colors={colors} />
        {detail?.partial === true ? (
          <Text style={[shared.small, { color: colors.muted }]}>{WORDS.partial}</Text>
        ) : null}
        {detail === undefined || detail.description === "" ? null : (
          <Section label={WORDS.description} colors={colors}>
            <Text style={[shared.body, { color: colors.text }]}>{byLabel(detail.description)}</Text>
          </Section>
        )}
        {props.steps}
        {detail === undefined || (detail.pages.length === 0 && detail.above.length === 0) ? null : (
          <Section label={WORDS.knowledge} colors={colors}>
            {detail.pages.map((page) => (
              <PageRow key={page.ref} page={page} colors={colors} onPage={onPage} />
            ))}
            {detail.above.length === 0 ? null : (
              <Text style={[shared.small, styles.above, { color: colors.muted }]}>
                {WORDS.fromAbove}
              </Text>
            )}
            {detail.above.map((level) => (
              <View key={`${level.kind}${level.title}`} style={styles.level}>
                <Text style={[shared.small, { color: colors.muted }]}>{level.title}</Text>
                {level.pages.map((page) => (
                  <PageRow key={page.ref} page={page} colors={colors} onPage={onPage} />
                ))}
              </View>
            ))}
          </Section>
        )}
        {(task.sources ?? []).length === 0 ? null : (
          <Section label={WORDS.sources} colors={colors}>
            {(task.sources ?? []).map((source) => (
              <Facts
                key={source.id}
                facts={[[source.ref, source.title].filter(Boolean).join(" "), source.who ?? ""]}
                style={[shared.body, { color: colors.text }]}
                colors={colors}
              />
            ))}
            {(task.sources_more ?? 0) === 0 ? null : (
              <Text style={[shared.small, { color: colors.muted }]}>
                {WORDS.moreSources(task.sources_more ?? 0)}
              </Text>
            )}
          </Section>
        )}
        {detail === undefined ? null : (
          <Section
            label={WORDS.thread}
            colors={colors}
            onLayout={(e) => {
              props.threadAt.current = e.nativeEvent.layout.y;
              props.onSettled();
            }}
          >
            {detail.entries.length === 0 && !detail.partial ? (
              <Text style={[shared.small, { color: colors.muted }]}>{WORDS.nothingYet}</Text>
            ) : (
              detail.entries.map((entry) => (
                <View key={`${entry.kind}${entry.ref}`} style={styles.entry}>
                  <Text style={[shared.body, { color: colors.text }]}>{byLabel(entry.text)}</Text>
                  <Facts
                    facts={[WORDS.who(entry.by), formatWhen(Date.parse(entry.at), clock)]}
                    style={[shared.small, { color: colors.muted }]}
                    colors={colors}
                  />
                </View>
              ))
            )}
          </Section>
        )}
      </ScrollView>
    </View>
  );
}

/** The status as the page's window names it, and Checked off at once for a check-off made here. */
function statusOf(task: TaskRow, done: boolean): string {
  if (task.lifecycle === "archived") return WORDS.droppedStatus;
  if (done) return WORDS.checkedOff;
  if (task.inbox) return WORDS.new;
  const status = task.status;
  return status === "open" || status === "blocked" || status === "review" || status === "backlog"
    ? WORDS.view[status]
    : status;
}

export function Section(props: {
  label: string;
  colors: Colors;
  children: ReactNode;
  onLayout?: (e: LayoutChangeEvent) => void;
  testID?: string;
}) {
  return (
    <View
      style={styles.section}
      {...(props.onLayout === undefined ? {} : { onLayout: props.onLayout })}
      // Named, it stays a view of its own: the renderer folds away a view that only lays out.
      {...(props.testID === undefined ? {} : { testID: props.testID, collapsable: false })}
    >
      <Text style={[styles.label, { color: props.colors.muted }]}>{props.label}</Text>
      {props.children}
    </View>
  );
}

function PageRow(props: { page: PageLink; colors: Colors; onPage: (page: PageLink) => void }) {
  const { page, colors, onPage } = props;
  return (
    <Pressable
      accessibilityRole="link"
      onPress={() => {
        onPage(page);
      }}
      style={styles.page}
    >
      <Text style={[shared.body, { color: colors.accent }]}>{page.title}</Text>
      {page.brief === "" ? null : (
        <Text style={[shared.small, { color: colors.muted }]}>{page.brief}</Text>
      )}
    </Pressable>
  );
}

/** A page opened from a card, to read: its title, brief and text. */
export function PageView(props: {
  page: PageLink;
  clock: Clock;
  colors: Colors;
  session: SpaceSession;
  live: boolean;
  onBack: () => void;
  scroll: Scroll;
}) {
  const { page, clock, colors, session, live, onBack } = props;
  const [front, setFront] = useState(0);
  useEffect(() => {
    const app = AppState.addEventListener("change", (now) => {
      if (now === "active") setFront((n) => n + 1);
    });
    return () => {
      app.remove();
    };
  }, []);
  const read = useRead<PageText>(
    () => session.page(page.ref),
    `${page.ref} ${String(live)} ${String(front)}`,
  );
  const text = read?.kind === "read" ? read.value : undefined;
  return (
    <View style={shared.fill}>
      <View style={[styles.bar, { borderColor: colors.line }]}>
        <Button label={WORDS.back} onPress={onBack} colors={colors} quiet />
      </View>
      <ScrollView ref={props.scroll} contentContainerStyle={styles.body}>
        <Text style={[shared.title, { color: colors.text }]}>{text?.title ?? page.title}</Text>
        {(text?.brief ?? page.brief) === "" ? null : (
          <Text style={[shared.small, { color: colors.muted }]}>{text?.brief ?? page.brief}</Text>
        )}
        <Age read={read} clock={clock} colors={colors} />
        {text?.partial === true ? (
          <Text style={[shared.small, { color: colors.muted }]}>{WORDS.partial}</Text>
        ) : null}
        {text === undefined ? null : (
          <Text style={[shared.body, { color: colors.text }]}>{byLabel(text.body)}</Text>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 8, borderBottomWidth: 1 },
  body: { padding: 20, gap: 12 },
  title: { flexDirection: "row", alignItems: "flex-start", gap: 6, marginLeft: -12 },
  properties: { borderTopWidth: 1 },
  property: { flexDirection: "row", gap: 12, paddingVertical: 10, borderBottomWidth: 1 },
  key: { width: 88, paddingTop: 2 },
  grow: { flex: 1 },
  path: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline" },
  shrink: { flexShrink: 1 },
  struck: { textDecorationLine: "line-through" },
  question: { borderLeftWidth: 3, paddingLeft: 12, gap: 4 },
  section: { gap: 8, paddingTop: 8 },
  label: { fontSize: 13, fontWeight: "600" },
  entry: { gap: 2 },
  above: { paddingTop: 8 },
  level: { gap: 6 },
  page: { gap: 2, paddingVertical: 4 },
});
