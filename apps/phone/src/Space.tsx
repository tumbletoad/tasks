// The paired space, made for a thumb: a place at a time (Today, the Inbox, Browse and the lists it
// opens), the bar at the foot to move between them and the plus to capture. Today is Focus, This
// week and Next, as the page shows them (`todayOf`); every list is live from the computer's feed. A
// task's check finishes it, with Undo for a moment while the row stays checked at its place; the
// plus opens a field that captures a task where the page's capture puts it. Without the computer
// the last rows stay, with how old they are, and what the person does waits to be sent. One session
// holds the link: it opens at launch and when the app comes back to the front, again on another
// network, retries while it is down, and holds nothing in the background.
import { useEffect, useMemo, useRef, useState, type ComponentRef, type RefObject } from "react";
import {
  AppState,
  BackHandler,
  Keyboard,
  Pressable,
  ScrollView,
  SectionList,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { PRODUCT_NAME } from "@ttasks/brand";
import { phoneCapture, type CaptureDraft } from "@ttasks/client/capture";
import {
  foundShown,
  keepDraft,
  answerFor,
  computerPageOf,
  keptDraft,
  spaceSession,
  type FoundAll,
  type PageLink,
  type SearchAnswer,
  type Saved,
  type SpaceSession,
  type SpaceView,
} from "@ttasks/client/link";
import {
  aboveTitle,
  questionsWaiting,
  stepsOf,
  trail,
  type NodeRow,
  type PageRow,
  type TaskRow,
} from "@ttasks/client/store";
import {
  agentPages,
  CHANGES_DAYS,
  CHANGES_LIMIT,
  formatDay,
  formatWhen,
  holds,
  searchOf,
  subtreeGroups,
  todayOf,
  underFilter,
  VIEW_LIST,
  type Clock,
  type Group,
  type TaskChange,
  type TreeEntry,
} from "@ttasks/client/today";
import { localDate } from "@ttasks/contracts/day";
import { TrueSheet } from "@lodev09/react-native-true-sheet";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Bar, CLEAR_OF_PLUS, type Tab } from "./Bar.tsx";
import { Browse, Entry, type BrowseView } from "./Browse.tsx";
import { Card, PageView, type Scroll } from "./Card.tsx";
import { NewTask } from "./NewTask.tsx";
import { NoteField, Refusal } from "./NoteField.tsx";
import { Steps } from "./Steps.tsx";
import { connectSocket, keep, native } from "./link/socket.ts";
import { Button, Check, shared, type Colors } from "./ui.tsx";
import { ago } from "./time.ts";
import { WORDS } from "./words.ts";

/** How long a checked-off row stays at its place, with Undo. */
const HOLD_MS = 5_000;
/** How long typing pauses before Search asks the computer. */
const SEARCH_PAUSE_MS = 400;

/** Now, today and the phone's own zone and language: read again every minute. */
function useClock(): Clock {
  const make = (): Clock => {
    const now = Date.now();
    const { timeZone, locale } = Intl.DateTimeFormat().resolvedOptions();
    return { now, today: localDate(now, timeZone), timeZone, locale };
  };
  const [clock, setClock] = useState(make);
  useEffect(() => {
    const timer = setInterval(() => {
      setClock(make());
    }, 60_000);
    return () => {
      clearInterval(timer);
    };
  }, []);
  return clock;
}

/** Where a capture went, as the page names it: its project, Blocked, or the Inbox. */
function whereOf(draft: CaptureDraft, nodes: ReadonlyMap<string, NodeRow>): string {
  const title = draft.under === undefined ? undefined : nodes.get(draft.under)?.title;
  if (title !== undefined) return title;
  return draft.status === "blocked" ? WORDS.blockedList : WORDS.inbox;
}

interface Held {
  readonly task: TaskRow;
  readonly request: string;
}

/** A group's heading by its key. */
const GROUP_LABEL: Readonly<Record<NonNullable<Group["label"]>, string>> = {
  "group.nobody": WORDS.nobody,
  "nav.new": WORDS.new,
  "nav.review": WORDS.view.review,
};

/** A place of the bar other than Search, or a list Browse opened. */
type Base =
  | { readonly kind: "today" }
  | { readonly kind: "inbox" }
  | { readonly kind: "browse" }
  | { readonly kind: "view"; readonly view: BrowseView }
  | { readonly kind: "project"; readonly id: string };

/** Where the person is: a place, or Search over the place it was opened from. */
type Place = Base | { readonly kind: "search"; readonly from: Base };

const TODAY: Place = { kind: "today" };
const BROWSE: Place = { kind: "browse" };

/** Where Back goes: up the project tree, then Browse, then Today. From Today it leaves the app. */
function backOf(place: Place, nodes: ReadonlyMap<string, NodeRow>): Place | undefined {
  if (place.kind === "project") {
    const above = trail(nodes, place.id).at(-2);
    return above === undefined ? BROWSE : { kind: "project", id: above.id };
  }
  if (place.kind === "view") return BROWSE;
  if (place.kind === "search") return place.from;
  return place.kind === "today" ? undefined : TODAY;
}

/** A list's section: under a group's heading (an area, a person, a project below) or none. */
interface ListSection {
  readonly key: string;
  readonly group?: string | undefined;
  /** The project the group's heading opens. */
  readonly node?: string | undefined;
  readonly title?: string | undefined;
  readonly data: (TaskRow | TreeEntry)[];
}

export function Space(props: {
  saved: Saved;
  colors: Colors;
  onScan: () => void;
  onRemoved: () => void;
}) {
  const { saved, colors, onScan, onRemoved } = props;
  const clock = useClock();
  const insets = useSafeAreaInsets();
  const [chosen, setPlace] = useState<Place>(TODAY);
  /** Search's words: kept while Search is open, gone once it is left. */
  const [query, setQuery] = useState("");
  /** Unsent words, kept from the first key so they outlast Android closing the app. */
  const [text, setText] = useState(() => keptDraft(keep, saved));
  const write = (next: string) => {
    setText(next);
    keepDraft(keep, saved, next);
  };
  // The new task's sheet is up. Words that were kept show at once, in the field they were typed in.
  const [adding, setAdding] = useState(text !== "");
  const [view, setView] = useState<SpaceView | undefined>(undefined);
  const [space, setSpace] = useState(saved.space.name);
  const [held, setHeld] = useState<ReadonlyMap<string, Held>>(new Map());
  const [mine, setMine] = useState<string | undefined>(undefined);
  const [note, setNote] = useState<string | undefined>(undefined);
  const session = useRef<SpaceSession | undefined>(undefined);
  /** The card open over Today, and the page open over the card. Today stays where it was. */
  const [open, setOpen] = useState<TaskRow | undefined>(undefined);
  /** Why a card closed by itself: its task was finished or trashed on the computer. */
  const [closed, setClosed] = useState<string | undefined>(undefined);
  /** The tasks this phone checked off: their card closes without a word. */
  const checkedHere = useRef(new Set<string>());
  const [reading, setReading] = useState<PageLink | undefined>(undefined);
  /** A step opened from the card: it stands over its task's card, which Back returns to. */
  const [step, setStep] = useState<TaskRow | undefined>(undefined);
  /** How much of the screen's foot the keyboard covers, where the window does not shrink for it. */
  const [cover, setCover] = useState(0);
  /** The keyboard is up: the bar and the plus make room for it. */
  const [keyboard, setKeyboard] = useState(false);
  const root = useRef<ComponentRef<typeof View>>(null);
  useEffect(() => {
    const shown = Keyboard.addListener("keyboardDidShow", (event) => {
      setKeyboard(true);
      root.current?.measureInWindow((_x, y, _width, height) => {
        setCover(Math.max(0, y + height - event.endCoordinates.screenY));
      });
    });
    const hidden = Keyboard.addListener("keyboardDidHide", () => {
      setCover(0);
      setKeyboard(false);
    });
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  const removed = useRef(onRemoved);
  removed.current = onRemoved;

  useEffect(() => {
    let named = JSON.stringify(saved);
    const live = spaceSession({
      connect: connectSocket,
      saved,
      keep,
      newId: () => native.newId(),
      report: (next, pairing) => {
        setView(next);
        setSpace(pairing.space.name);
        const json = JSON.stringify(pairing);
        if (next.link.kind === "connected" && json !== named) {
          named = json;
          native.savePairing(json);
        }
        if (next.link.kind === "removed") removed.current();
      },
    });
    session.current = live;
    // A pairing that ended after the app went to the background waits for the front.
    if (AppState.currentState !== "background") live.start();
    const app = AppState.addEventListener("change", (now) => {
      if (now === "active") live.start();
      else if (now === "background") live.stop();
    });
    const network = native.addListener("network", () => {
      live.now();
    });
    return () => {
      live.stop();
      app.remove();
      network.remove();
    };
  }, [saved]);

  const nodes = view?.nodes;
  // A project removed on the computer while its list is open leaves Browse in its place.
  const place =
    chosen.kind === "project" && view?.loaded === true && !view.nodes.has(chosen.id)
      ? BROWSE
      : chosen;
  useEffect(() => {
    // Added again whenever what it reads changes: after a page opened over the card it comes before
    // the sheet's own listener, so Back returns to the card instead of closing the sheet.
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      // The keyboard goes first, wherever a field has it: what was typed stays where it is.
      if (Keyboard.isVisible()) Keyboard.dismiss();
      else if (reading !== undefined && open !== undefined) setReading(undefined);
      else if (step !== undefined) setStep(undefined);
      else if (reading !== undefined || open !== undefined) close();
      else if (adding) setAdding(false);
      else {
        const to = backOf(place, nodes ?? new Map());
        if (to === undefined) return false;
        setPlace(to);
      }
      return true;
    });
    return () => {
      back.remove();
    };
  }, [open, reading, step, adding, place, nodes]);

  /** The open tasks, and those checked off here while they keep their place with Undo. */
  const shown = useMemo(() => {
    const tasks = new Map(view?.tasks ?? []);
    for (const [id, hold] of held) tasks.set(id, hold.task);
    return tasks;
  }, [view, held]);
  /** The place's sections: Today's, or a list's, grouped as the page groups the same list. */
  const under: Base = place.kind === "search" ? place.from : place;
  const listed = useMemo((): ListSection[] => {
    const place = under;
    if (place.kind === "today") {
      const today = todayOf(shown.values(), clock, { changes: view?.changes ?? [] });
      return today.sections.map((section) => ({
        key: section.key,
        title: WORDS.section[section.key],
        data: [...section.tasks],
      }));
    }
    if (place.kind === "browse") return [];
    const tree = nodes ?? new Map<string, NodeRow>();
    const counted = place.kind === "view" ? place.view : "inbox";
    const [filter, group] =
      place.kind === "project"
        ? [underFilter(tree, place.id), subtreeGroups(place.id)]
        : [(task: TaskRow) => holds(counted, task), VIEW_LIST[counted].group];
    return group([...shown.values()].filter(filter), tree).flatMap((each) => {
      const heading =
        each.label !== undefined
          ? GROUP_LABEL[each.label]
          : each.kind === "new"
            ? WORDS.new
            : each.kind === "loose"
              ? WORDS.noProject
              : each.title;
      const parts = each.sections.length === 0 ? [{ key: each.key, tasks: [] }] : each.sections;
      return parts.map((part, index) => ({
        key: part.key,
        group: index === 0 ? heading : undefined,
        // Browse leaves archived projects out, so their tasks stay here with no way in.
        node:
          index === 0 && each.node !== undefined && tree.get(each.node)?.state !== "archived"
            ? each.node
            : undefined,
        title: "title" in part ? part.title : undefined,
        data: [...part.tasks],
      }));
    });
  }, [under, shown, nodes, view, clock]);
  /**
   * The computer's answer for the words typed, asked once typing pauses. An answer for earlier
   * words is never shown under later ones, and none outlasts the link: back again, it asks again.
   */
  const [remote, setRemote] = useState<{ q: string; answer: SearchAnswer } | undefined>(undefined);
  const online = view?.link.kind === "connected";
  useEffect(() => {
    if (!online) setRemote(undefined);
  }, [online]);
  useEffect(() => {
    const q = query.trim();
    if (place.kind !== "search" || q === "" || !online) return undefined;
    let current = true;
    const timer = setTimeout(() => {
      void session.current?.searchAll(q).then((answer) => {
        if (current && answer !== undefined) setRemote({ q, answer });
      });
    }, SEARCH_PAUSE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [place.kind, query, online]);
  const answered = answerFor(remote, query, online);
  /** Search's results: the tasks found, the projects, then what only the computer found. */
  const found = useMemo((): ListSection[] => {
    if (place.kind !== "search") return [];
    const { tasks, projects } = searchOf(query, shown.values(), nodes ?? new Map());
    const theirs =
      answered?.kind !== "found"
        ? []
        : foundShown(
            answered.found,
            shown,
            new Set(tasks.map((t) => t.id)),
            view?.left ?? new Map(),
            nodes ?? new Map(),
          );
    return [
      { key: "tasks", title: WORDS.tasks, data: [...tasks] },
      { key: "projects", title: WORDS.projects, data: [...projects] },
      { key: "computer", title: WORDS.onComputer, data: theirs.map((f) => f.row) },
    ].filter((section) => section.data.length > 0);
  }, [place.kind, query, shown, nodes, answered, view?.left]);
  /** Where each task the computer found matched. */
  const snippets = useMemo(
    () =>
      new Map(
        (answered?.kind === "found" ? answered.found.tasks : []).map(
          (f): [string, string | undefined] => [f.id, f.snippet],
        ),
      ),
    [answered],
  );

  const changeOf = useMemo(
    () =>
      new Map((view?.changes ?? []).map((change): [string, TaskChange] => [change.task, change])),
    [view],
  );
  const changedPages: readonly PageRow[] = useMemo(
    () => agentPages(view?.pages.values() ?? [], clock.now, CHANGES_DAYS, CHANGES_LIMIT),
    [view, clock.now],
  );
  // A finished task a question waits on counts as an open one does, as on the page.
  const needing = useMemo(
    () =>
      [...new Map([...(view?.asking ?? []), ...(view?.tasks ?? [])]).values()].filter(needsYou)
        .length,
    [view],
  );

  const check = (task: TaskRow) => {
    const live = session.current;
    // A finished task found on the computer is shown as it is: its check changes nothing.
    if (live === undefined || held.has(task.id) || task.lifecycle !== "active") return;
    const request = live.finish(task);
    checkedHere.current.add(task.id);
    setHeld((now) => new Map(now).set(task.id, { task, request }));
    setTimeout(() => {
      setHeld((now) => {
        if (now.get(task.id)?.request !== request) return now;
        const next = new Map(now);
        next.delete(task.id);
        return next;
      });
    }, HOLD_MS);
  };
  const undo = (hold: Held) => {
    session.current?.undo(hold.request);
    checkedHere.current.delete(hold.task.id);
    setHeld((now) => {
      const next = new Map(now);
      next.delete(hold.task.id);
      return next;
    });
    setUndone((now) => new Map(now).set(hold.task.id, hold.task));
  };
  /**
   * Tasks whose check-off was taken back here, as they were: a check-off the computer had already
   * taken leaves the task out of the feed until the reopening lands, and its card stays meanwhile.
   */
  const [undone, setUndone] = useState<ReadonlyMap<string, TaskRow>>(new Map());
  useEffect(() => {
    setUndone((now) => {
      const still = [...now].filter(([id]) => view?.tasks.has(id) !== true);
      return still.length === now.size ? now : new Map(still);
    });
  }, [view]);

  /** What the typed words say, read again as they change: the sheet shows it before Add. */
  const capture = useMemo(
    () => phoneCapture(text, clock.today, nodes ?? new Map()),
    [text, clock.today, nodes],
  );
  const add = () => {
    const live = session.current;
    if (live === undefined || text.trim() === "") return;
    if (capture.draft === undefined) {
      setNote(WORDS.noTitle);
      return;
    }
    setMine(live.add(capture.draft, text));
    setNote(undefined);
    write("");
  };

  const link = view?.link ?? { kind: "connecting" as const };
  const state =
    link.kind === "connected"
      ? WORDS.connected
      : link.kind === "offline"
        ? link.why === "update-phone"
          ? WORDS.updatePhone
          : link.why === "update-computer"
            ? WORDS.updateComputer
            : link.why === "refused"
              ? WORDS.refused
              : WORDS.away
        : WORDS.connecting;
  const lastHold = [...held.values()].at(-1);
  const captured =
    mine === undefined
      ? undefined
      : view?.added?.request === mine
        ? WORDS.addedTo(whereOf(view.added.draft, view.nodes))
        : view?.waiting.some((w) => w.request === mine) === true && !view.live
          ? WORDS.addedLater
          : undefined;

  const live = view?.link.kind === "connected";
  const openHeld = open === undefined ? undefined : held.get(open.id);
  const shownCard =
    open === undefined
      ? undefined
      : (view?.tasks.get(open.id) ?? openHeld?.task ?? undone.get(open.id));
  const shownStep =
    step === undefined
      ? undefined
      : (view?.tasks.get(step.id) ?? held.get(step.id)?.task ?? undone.get(step.id));
  const sheet = useRef<TrueSheet>(null);
  /** The card's and the page's scroll views: the sheet drags by the one in front. */
  const cardScroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const stepScroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const pageScroll = useRef<ComponentRef<typeof ScrollView>>(null);
  /** Where each card's thread starts in its scroll: the card's, and a step's over it. */
  const threadAt = useRef<number | undefined>(undefined);
  const stepThreadAt = useRef<number | undefined>(undefined);
  // The sheet stays mounted and rises when a card or a page opens. What it shows stays until it has
  // gone (`onDidDismiss`), so nothing empties while it slides down. A drag, a tap above it and Back
  // close it from the sheet's side; everything else closes it through `close`.
  const sheetShown = open !== undefined || reading !== undefined;
  const presenting = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    if (!sheetShown) return;
    presenting.current = (sheet.current?.present() ?? Promise.resolve()).catch(() => {
      // Nothing came up, so nothing stays open: the bar returns and the next task can open.
      setOpen(undefined);
      setReading(undefined);
    });
  }, [sheetShown]);
  /**
   * Dismisses the sheet once it is up: a dismiss while it still comes up would cancel it without
   * the dismissal that clears what is open. One already gone has nothing to dismiss.
   */
  const close = () => {
    void presenting.current.then(() => sheet.current?.dismiss()).catch(() => undefined);
  };
  /** The card a closing sheet still shows: its task is gone from the feed, the row as opened. */
  const cardShown = shownCard ?? open;
  const leaving = useRef<string | undefined>(undefined);
  // A card whose task is no longer open closes to its list, saying what happened on the computer.
  useEffect(() => {
    // A finished task opened from Search is not in the feed and stays open as it was found.
    if (open === undefined || shownCard !== undefined || view?.loaded !== true) return undefined;
    if (open.lifecycle !== "active") return undefined;
    if (leaving.current === open.id) return undefined;
    leaving.current = open.id;
    const why = view.left.get(open.id);
    close();
    if (checkedHere.current.has(open.id)) return undefined;
    setClosed(
      why === "trash" ? WORDS.movedToTrash : why === "done" ? WORDS.doneThere : WORDS.noLongerOpen,
    );
    return undefined;
  }, [open, shownCard, view]);
  // A step no longer open closes back to its task, with a page it opened, saying what happened.
  useEffect(() => {
    if (step === undefined || shownStep !== undefined || view?.loaded !== true) return;
    setStep(undefined);
    setReading(undefined);
    if (checkedHere.current.has(step.id)) return;
    const why = view.left.get(step.id);
    setClosed(
      why === "trash" ? WORDS.movedToTrash : why === "done" ? WORDS.doneThere : WORDS.noLongerOpen,
    );
  }, [step, shownStep, view]);
  // What happened on the computer stays for its own few seconds, whatever closes meanwhile.
  useEffect(() => {
    if (closed === undefined) return undefined;
    const timer = setTimeout(() => {
      setClosed(undefined);
    }, 6_000);
    return () => {
      clearTimeout(timer);
    };
  }, [closed]);

  const tab: Tab = place.kind === "view" || place.kind === "project" ? "browse" : place.kind;
  const title =
    place.kind === "search"
      ? ""
      : place.kind === "view"
        ? WORDS.view[place.view]
        : place.kind === "project"
          ? (nodes?.get(place.id)?.title ?? "")
          : WORDS.tab[place.kind];
  const path =
    place.kind === "project"
      ? trail(nodes ?? new Map(), place.id)
          .slice(0, -1)
          .map((node) => node.title)
          .join(" › ")
      : "";
  /** A place's list: its sections, the line it shows when it holds none, and Today's pages. */
  const listOf = (at: Exclude<Place, { kind: "browse" }>, sections: ListSection[]) => (
    <SectionList
      key={at.kind === "project" ? at.id : at.kind === "view" ? at.view : at.kind}
      style={shared.fill}
      sections={sections}
      keyExtractor={(item) => ("node" in item ? item.node.id : item.id)}
      // A result opens on the first tap while the keyboard is up.
      keyboardShouldPersistTaps="handled"
      stickySectionHeadersEnabled={false}
      renderSectionHeader={({ section }) => (
        <View>
          {section.group === undefined ? null : section.node === undefined ? (
            <Text style={[styles.group, { color: colors.text }]}>{section.group}</Text>
          ) : (
            <Pressable
              accessibilityRole="link"
              onPress={() => {
                if (section.node !== undefined) go({ kind: "project", id: section.node });
              }}
              style={styles.groupLink}
            >
              <Text style={[styles.group, { color: colors.accent }]}>{section.group}</Text>
            </Pressable>
          )}
          {section.title === undefined ? null : (
            <Text style={[styles.section, { color: colors.muted }]}>{section.title}</Text>
          )}
        </View>
      )}
      renderItem={({ item, section }) =>
        "node" in item ? (
          <Entry
            label={item.node.title}
            count={undefined}
            dot={colors.slots[(item.slot - 1) % colors.slots.length]}
            colors={colors}
            onPress={() => {
              Keyboard.dismiss();
              go({ kind: "project", id: item.node.id });
            }}
          />
        ) : (
          <Row
            change={section.key === "changes" ? changeOf.get(item.id) : undefined}
            above={aboveTitle(item, shown)}
            snippet={section.key === "computer" ? snippets.get(item.id) : undefined}
            task={item}
            done={held.has(item.id) || item.lifecycle !== "active"}
            colors={colors}
            clock={clock}
            onCheck={check}
            onOpen={openTask}
          />
        )
      }
      ListEmptyComponent={
        <Text style={[shared.body, styles.empty, { color: colors.muted }]}>
          {view?.loaded !== true
            ? WORDS.loading
            : at.kind === "search"
              ? query.trim() === ""
                ? online
                  ? WORDS.searchAll
                  : WORDS.searchScope
                : !online || answered?.kind === "failed"
                  ? WORDS.nothingFound
                  : answered === undefined
                    ? WORDS.searching
                    : WORDS.nothingAnywhere
              : WORDS.empty[
                  at.kind === "view" ? at.view : at.kind === "project" ? "open" : at.kind
                ]}
        </Text>
      }
      ListFooterComponent={
        <View style={[styles.footer, styles.pages]}>
          {at.kind !== "search" || query.trim() === "" ? null : !online ? (
            <Text style={[shared.small, { color: colors.muted }]}>{WORDS.searchAway}</Text>
          ) : answered?.kind === "failed" ? (
            <Text style={[shared.small, { color: colors.muted }]}>
              {WORDS.searchFailed(answered.why)}
            </Text>
          ) : answered === undefined ? null : (
            <ComputerPage found={answered.found} colors={colors} />
          )}
          {at.kind !== "today" || changedPages.length === 0 ? null : (
            <Text style={[styles.sectionLabel, { color: colors.muted }]}>{WORDS.pagesChanged}</Text>
          )}
          {(at.kind === "today" ? changedPages : []).map((page) => (
            <Pressable
              key={page.id}
              accessibilityRole="link"
              onPress={() => {
                setReading({ ref: page.ref, title: page.title, brief: page.brief });
              }}
            >
              <Text style={[shared.body, { color: colors.accent }]}>{page.title}</Text>
              <Text style={[shared.small, { color: colors.muted }]}>
                {`${WORDS.who(page.by)} · ${formatWhen(page.at, clock)}`}
              </Text>
            </Pressable>
          ))}
        </View>
      }
    />
  );
  const go = (next: Place) => {
    setPlace(next);
    setQuery("");
  };
  const openTask = (task: TaskRow) => {
    Keyboard.dismiss();
    threadWanted.current = false;
    setStep(undefined);
    setOpen(task);
  };
  /**
   * After Send, the thread's head at the top of what shows, so the note is seen as it lands. The
   * card lays out again after it (the field empties, the note waits, then lands, a question it
   * answers goes), and a scroll made before a layout can be cut short by it: each layout while the
   * wish stands scrolls again. It ends when the person drags, goes into a field of the card, or the
   * card changes.
   */
  const threadWanted = useRef(false);
  const bringThread = () => {
    const at = (shownStep === undefined ? threadAt : stepThreadAt).current;
    const scroll = shownStep === undefined ? cardScroll : stepScroll;
    if (at !== undefined) scroll.current?.scrollTo({ y: at });
  };
  /**
   * A step opens over the card the sheet opened with, which stays where it was for Back. A step
   * opened from a step takes its place: Back goes one level, to the card the sheet opened with.
   */
  const openStep = (next: TaskRow) => {
    Keyboard.dismiss();
    threadWanted.current = false;
    setStep(next);
  };
  /**
   * A task's card, with its steps. Checked off there, it stays, done with its Undo for the moment;
   * then the task leaves the feed and the card closes, or a step's goes back to its task.
   */
  const cardFor = (
    task: TaskRow,
    scroll: Scroll,
    thread: RefObject<number | undefined>,
    linked: SpaceSession,
  ) => {
    const hold = held.get(task.id);
    return (
      <Card
        task={task}
        done={hold !== undefined || task.lifecycle !== "active"}
        {...(hold === undefined
          ? {}
          : {
              onUndo: () => {
                undo(hold);
              },
            })}
        nodes={view?.nodes ?? new Map()}
        clock={clock}
        colors={colors}
        session={linked}
        live={live}
        sending={(view?.waiting ?? [])
          .filter((e) => e.kind === "note" && e.task === task.id)
          .map((e) => e.request)}
        scroll={scroll}
        notice={closed}
        threadAt={thread}
        onSettled={() => {
          // Only the card in front: the one under a step lays out unseen.
          if (threadWanted.current && (shownStep ?? cardShown)?.id === task.id) bringThread();
        }}
        onDragged={() => {
          threadWanted.current = false;
        }}
        steps={
          <Steps
            task={task}
            rows={stepsOf(
              new Map([
                ...(view?.tasks ?? []),
                ...[...held.values()].map((h) => [h.task.id, h.task] as const),
              ]).values(),
              task.id,
            )}
            checked={new Set(held.keys())}
            waiting={view?.waiting ?? []}
            landing={view?.landing ?? []}
            refused={view?.refused ?? []}
            session={linked}
            live={live}
            colors={colors}
            onCheck={check}
            onUndo={(row) => {
              const stepHold = held.get(row.id);
              if (stepHold !== undefined) undo(stepHold);
            }}
            onOpen={openStep}
            onField={() => {
              threadWanted.current = false;
            }}
          />
        }
        onClose={close}
        onCheck={check}
        onPage={setReading}
      />
    );
  };
  /** The card in front: a step opened from the card, or the card itself. */
  const front = shownStep ?? cardShown;

  return (
    <View ref={root} style={[shared.fill, { paddingBottom: cover }]}>
      <View style={shared.fill}>
        <View style={[styles.head, { paddingTop: insets.top + 16 }]}>
          {path === "" ? null : (
            <Text style={[shared.small, { color: colors.muted }]} numberOfLines={1}>
              {path}
            </Text>
          )}
          {place.kind === "search" ? (
            <TextInput
              autoFocus
              style={[shared.input, { color: colors.text, borderColor: colors.accent }]}
              value={query}
              onChangeText={setQuery}
              returnKeyType="search"
              placeholder={WORDS.searchFor}
              placeholderTextColor={colors.muted}
            />
          ) : (
            <Text style={[styles.title, { color: colors.text }]} numberOfLines={2}>
              {title}
            </Text>
          )}
          <View style={styles.line}>
            <Text style={[shared.small, { color: colors.muted }]}>
              {space === "" ? PRODUCT_NAME : space}
            </Text>
            <Text style={[shared.small, { color: colors.muted }]}> · </Text>
            <Text style={[shared.small, styles.grow, { color: colors.muted }]}>
              {state}
              {view?.live !== true && view?.asOf !== undefined && view.loaded
                ? ` ${WORDS.updated(ago(view.asOf, clock.now))}`
                : ""}
            </Text>
          </View>
          {place.kind === "today" && needing > 0 ? (
            <Text style={[styles.needs, { color: colors.accent }]}>{WORDS.needing(needing)}</Text>
          ) : null}
          {closed === undefined ? null : (
            <Text style={[shared.small, { color: colors.text }]}>{closed}</Text>
          )}
          {link.kind === "offline" && link.why === "pin" ? (
            <Text style={[shared.small, { color: colors.muted }]}>{WORDS.otherKey}</Text>
          ) : null}
          {link.kind === "offline" ? (
            <Button
              label={WORDS.tryNow}
              onPress={() => session.current?.now()}
              colors={colors}
              quiet
            />
          ) : null}
          {view !== undefined && view.waiting.length > 0 ? (
            <Text style={[shared.small, { color: colors.muted }]}>
              {WORDS.waiting(view.waiting.length)}
            </Text>
          ) : null}
          {view?.refused.map((refusal) => (
            <Refusal
              key={refusal.request}
              refusal={refusal}
              colors={colors}
              onDismiss={() => session.current?.dismiss(refusal.request)}
            />
          ))}
        </View>
        {/* The place Search opened over stays mounted under it, scrolled where it was. */}
        <View style={[shared.fill, place.kind === "search" ? styles.hidden : null]}>
          {under.kind === "browse" ? (
            <Browse
              tasks={view?.tasks ?? new Map()}
              nodes={nodes ?? new Map()}
              loaded={view?.loaded === true}
              space={space}
              colors={colors}
              onView={(next) => {
                go({ kind: "view", view: next });
              }}
              onProject={(id) => {
                go({ kind: "project", id });
              }}
              onScan={onScan}
            />
          ) : (
            listOf(under, listed)
          )}
        </View>
        {place.kind === "search" ? listOf(place, found) : null}
        {lastHold === undefined ? null : (
          <View style={[styles.toast, { backgroundColor: colors.text }, styles.besidePlus]}>
            <Text
              style={[shared.small, styles.grow, { color: colors.background }]}
              numberOfLines={1}
            >
              {WORDS.doneToast(lastHold.task.title)}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                undo(lastHold);
              }}
              hitSlop={12}
            >
              <Text style={[styles.undo, { color: colors.background }]}>{WORDS.undo}</Text>
            </Pressable>
          </View>
        )}
        {keyboard ? null : (
          <Bar
            hidden={sheetShown || adding}
            tab={tab}
            day={Number(clock.today.slice(8, 10))}
            colors={colors}
            onTab={(next) => {
              if (next !== "search") go({ kind: next });
              else if (place.kind !== "search") go({ kind: "search", from: place });
            }}
            onPlus={() => {
              setAdding(true);
              setMine(undefined);
            }}
          />
        )}
      </View>
      <NewTask
        shown={adding}
        text={text}
        capture={capture}
        where={capture.draft === undefined ? undefined : whereOf(capture.draft, nodes ?? new Map())}
        note={note ?? captured}
        clock={clock}
        colors={colors}
        onText={(next) => {
          write(next);
          setNote(undefined);
        }}
        onAdd={add}
        onClosed={() => {
          setAdding(false);
        }}
      />
      {/* A task's card, or a page, in a sheet from the foot: the list stays where it was under it. */}
      <TrueSheet
        ref={sheet}
        detents={[0.66, 1]}
        grabber
        backgroundColor={colors.raised}
        // The sheet's content takes only the size given here: it fills the sheet at each height, so
        // the card's scroll view does too.
        style={shared.fill}
        scrollableRef={
          reading !== undefined ? pageScroll : shownStep !== undefined ? stepScroll : cardScroll
        }
        // A note on the task at the foot while its card is in front: it floats over the card and
        // rises with the keyboard, which brings the sheet to its full height.
        {...(reading === undefined &&
        front !== undefined &&
        front.lifecycle === "active" &&
        session.current !== undefined
          ? {
              footer: (
                <NoteField
                  key={front.id}
                  task={front}
                  session={session.current}
                  waiting={view?.waiting ?? []}
                  refused={view?.refused ?? []}
                  colors={colors}
                  onSent={() => {
                    threadWanted.current = true;
                    bringThread();
                  }}
                />
              ),
            }
          : {})}
        footerOptions={{ position: "absolute" }}
        onDidDismiss={() => {
          leaving.current = undefined;
          threadWanted.current = false;
          setOpen(undefined);
          setStep(undefined);
          setReading(undefined);
          setUndone(new Map());
        }}
      >
        {session.current === undefined ? null : (
          <>
            {cardShown === undefined ? null : (
              // Under a page or a step it opened, so Back finds it scrolled where it was.
              <View
                style={[
                  shared.fill,
                  reading === undefined && shownStep === undefined ? null : styles.hidden,
                ]}
              >
                {cardFor(cardShown, cardScroll, threadAt, session.current)}
              </View>
            )}
            {shownStep === undefined ? null : (
              <View
                key={shownStep.id}
                style={[shared.fill, reading === undefined ? null : styles.hidden]}
              >
                {cardFor(shownStep, stepScroll, stepThreadAt, session.current)}
              </View>
            )}
            {reading === undefined ? null : (
              <PageView
                page={reading}
                clock={clock}
                colors={colors}
                session={session.current}
                live={live}
                scroll={pageScroll}
                onBack={() => {
                  if (open === undefined) close();
                  else setReading(undefined);
                }}
              />
            )}
          </>
        )}
      </TrueSheet>
    </View>
  );
}

/** The computer's page, when it found more than it holds: say so, or nothing. */
function ComputerPage(props: { found: FoundAll; colors: Colors }) {
  const page = computerPageOf(props.found);
  return page === undefined ? null : (
    <Text style={[shared.small, { color: props.colors.muted }]}>
      {WORDS.computerPage(page.total, page.page)}
    </Text>
  );
}

/** An agent waits for the person on it: a question, or a run that ended needing them. */
const needsYou = (task: TaskRow) => questionsWaiting(task) > 0 || task.run?.state === "needs_you";

function Row(props: {
  /** In Changes: who changed it, and when. */
  change: TaskChange | undefined;
  /** A subtask's task, by its title, in the muted place the page names it. */
  above: string | undefined;
  /** Found by the computer: where it matched. */
  snippet?: string | undefined;
  task: TaskRow;
  done: boolean;
  colors: Colors;
  clock: Clock;
  onCheck: (task: TaskRow) => void;
  onOpen: (task: TaskRow) => void;
}) {
  const { change, task, done, colors, clock, onCheck, onOpen } = props;
  const asks = needsYou(task);
  return (
    <View style={styles.row}>
      <Check
        priority={task.priority}
        done={done}
        label={WORDS.finish(task.title)}
        colors={colors}
        onPress={() => {
          onCheck(task);
        }}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityHint={WORDS.open(task.title)}
        onPress={() => {
          onOpen(task);
        }}
        style={[styles.grow, styles.words]}
      >
        <Text
          style={[
            shared.body,
            { color: done ? colors.muted : colors.text },
            done ? styles.struck : null,
          ]}
        >
          {task.title}
        </Text>
        {props.above === undefined ? null : (
          <Text style={[shared.small, { color: colors.muted }]} numberOfLines={1}>
            {props.above}
          </Text>
        )}
        {asks ? (
          <Text style={[styles.needs, { color: colors.accent }]}>{WORDS.needsYou}</Text>
        ) : null}
        {change === undefined ? null : (
          <Text style={[shared.small, { color: colors.muted }]}>
            {`${WORDS.who(change.actor)} · ${formatWhen(change.at, clock)}`}
          </Text>
        )}
        {props.snippet === undefined || props.snippet === "" ? null : (
          <Text style={[shared.small, { color: colors.muted }]} numberOfLines={2}>
            {props.snippet}
          </Text>
        )}
        {task.due_date === undefined ? null : (
          <Text style={[shared.small, { color: colors.muted }]}>
            {WORDS.due(
              formatDay(task.due_date, clock.locale, {
                weekday: "short",
                day: "numeric",
                month: "short",
              }),
            )}
          </Text>
        )}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  head: { paddingHorizontal: 20, paddingBottom: 12, gap: 4 },
  title: { fontSize: 28, fontWeight: "700" },
  line: { flexDirection: "row" },
  group: { paddingHorizontal: 20, paddingTop: 20, fontSize: 15, fontWeight: "700" },
  groupLink: { minHeight: 48, justifyContent: "flex-end" },
  section: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 4,
    fontSize: 13,
    fontWeight: "600",
  },
  row: { flexDirection: "row", alignItems: "flex-start", paddingLeft: 8, paddingRight: 20 },
  words: { minHeight: 48, paddingVertical: 12 },
  grow: { flex: 1 },
  struck: { textDecorationLine: "line-through" },
  empty: { padding: 20 },
  footer: { padding: 20, paddingBottom: CLEAR_OF_PLUS },
  toast: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginHorizontal: 16,
    marginBottom: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 10,
  },
  // Clear of the plus, which floats at the right above the bar.
  besidePlus: { marginRight: 88 },
  undo: { fontSize: 15, fontWeight: "700" },
  pages: { gap: 8 },
  sectionLabel: { fontSize: 13, fontWeight: "600" },
  needs: { fontSize: 13, fontWeight: "700" },
  // Kept mounted under Search, or a card under its page, so Back finds it where it was.
  hidden: { display: "none" },
});
