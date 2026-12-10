// Every word the phone app shows, in one place: short and plain, the same where the page says the
// same thing.
import { PRODUCT_NAME } from "@ttasks/brand";
import type { CountedView, TodaySection } from "@ttasks/client/today";

export const WORDS = {
  notPaired: "Not paired with a computer.",
  removed: "This phone was removed on the computer.",
  howToPair: "Open Settings > Phones on your computer and scan its code.",
  scan: "Scan the code",
  scanNew: "Scan a new code",
  cancel: "Cancel",

  camera: `${PRODUCT_NAME} needs the camera to scan the code.`,
  allowCamera: "Allow the camera",
  openSettings: "Open Settings",
  notACode: `This is not a ${PRODUCT_NAME} pairing code.`,
  typeCode: "Or type or paste the code",

  pairWith: (space: string) => (space === "" ? "Pair with this space" : `Pair with ${space}`),
  phoneName: "This phone's name",
  pair: "Pair",
  pairing: "Pairing…",
  codeGone: "This code no longer works. Show a new one in Settings > Phones and scan it.",
  codeOtherKey: "The computer at this code's address has another key. Scan a new code.",
  // An expired or used code is refused without a word, so it reads like no answer.
  couldNotPair: "Couldn't pair. Check the network or scan a fresh code from Settings > Phones.",

  connecting: "Connecting…",
  connected: "Connected",
  away: "Can't reach the computer.",
  // The link's two sides on different versions: the side to update, in words a person acts on.
  updatePhone: `${PRODUCT_NAME} on this phone is older than on the computer. Update it on this phone.`,
  updateComputer: `${PRODUCT_NAME} on the computer is older than on this phone. Update it on the computer.`,
  refused: `The computer would not open the link. If ${PRODUCT_NAME} there is older than on this phone, update it there; otherwise pair this phone again.`,
  otherKey: "The computer at its address has another key. Scan a new code if it was set up again.",
  tryNow: "Try now",
  updated: (ago: string) => `Shown as of ${ago}.`,
  justNow: "just now",
  minutes: (n: number) => (n === 1 ? "1 minute ago" : `${String(n)} minutes ago`),
  hours: (n: number) => (n === 1 ? "1 hour ago" : `${String(n)} hours ago`),
  days: (n: number) => (n === 1 ? "1 day ago" : `${String(n)} days ago`),
  waiting: (n: number) =>
    n === 1 ? "1 change waits for the computer." : `${String(n)} changes wait for the computer.`,
  notSaved: (words: string, why: string | undefined) =>
    `Not saved: “${words}”. ${why ?? "The computer refused it."}`,
  dismiss: "Dismiss",
  writeNote: "Write a note",
  send: "Send",
  waits: (words: string) => `Waits for the computer: “${words}”`,

  tab: { today: "Today", inbox: "Inbox", search: "Search", browse: "Browse" },
  searchFor: "Search tasks and projects",
  tasks: "Tasks",
  // Search reads only what the phone holds: say so where a person looks for what it did not find.
  searchScope: "Searches the open tasks and projects on this phone.",
  nothingFound: "Nothing found among the open tasks and projects on this phone.",
  searchAll: "Searches the whole space.",
  searching: "Searching the computer…",
  nothingAnywhere: "Nothing found.",
  onComputer: "On the computer",
  computerPage: (total: number, page: number) =>
    `The computer found ${String(total)}; its first ${String(page)} are here. More words find the rest.`,
  searchFailed: (why: string | undefined) => why ?? "The computer did not answer the search.",
  searchAway:
    "Finished tasks and words inside tasks are searched when the computer can be reached.",
  view: {
    open: "Open",
    review: "Review",
    blocked: "Blocked",
    backlog: "Backlog",
  },
  empty: {
    today: "Nothing planned.",
    inbox: "Inbox is empty.",
    open: "Nothing open.",
    review: "Nothing to review.",
    blocked: "Nothing blocked.",
    backlog: "Backlog is empty.",
  } satisfies Record<Exclude<CountedView, "all" | "new"> | "today", string>,
  // The Inbox's heading over the tasks nobody sorted yet, as the page's New list names them.
  new: "New",
  nobody: "No one named",
  noProject: "No project",
  projects: "Projects",
  noProjects: "No projects yet.",
  thisPhone: "This phone",
  pairedWith: (space: string) => (space === "" ? "Paired with a space" : `Paired with ${space}`),

  section: {
    focus: "Focus",
    week: "This week",
    next: "Next",
    changes: "Changes",
  } satisfies Record<TodaySection, string>,
  loading: "Loading…",
  finish: (title: string) => `Done: ${title}`,
  due: (day: string) => `Due ${day}`,
  doneToast: (title: string) => `Done: ${title}`,
  undo: "Undo",

  open: (title: string) => `Open: ${title}`,
  back: "Back",
  close: "Close",
  brief: "Brief",
  description: "Description",
  /** A file a text names without a label. */
  picture: "picture",
  file: "file",
  thread: "Notes and log",
  knowledge: "Knowledge",
  // A task's steps, in the page's word for them.
  steps: "Subtasks",
  addStep: "+ Subtask",
  stepTitle: "Subtask",
  newStep: (title: string) => `New subtask of ${title}`,
  dropped: (title: string) => `Dropped: ${title}`,
  fromAbove: "From above",
  question: (by: string) => `Question from ${by}`,
  // A task's properties in its sheet, as the page's window names them.
  fact: {
    status: "Status",
    due: "Due",
    planned: "Planned",
    priority: "Priority",
    effort: "Effort",
    blockedOn: "Blocked on",
    created: "Created",
  },
  // A finished task's status, as the page's window names it.
  checkedOff: "Checked off",
  droppedStatus: "Dropped",
  sources: "Sources",
  moreSources: (n: number) =>
    n === 1 ? "1 more on the computer" : `${String(n)} more on the computer`,
  moreSteps: (n: number) =>
    n === 1 ? "1 more subtask on the computer" : `${String(n)} more subtasks on the computer`,
  /** A priority of 1, 2 or 3; none (4) shows nothing. */
  level: (n: number) => `P${String(n)}`,
  who: (by: string) =>
    by === "user" ? "You" : by === "import" ? "Imported" : by === "agent" ? "An agent" : by,
  notLoaded: "Not loaded yet. It loads when the computer can be reached.",
  partial: "More of it is on the computer than this phone read.",
  pageGone: "This page is no longer there: it was moved to the Trash or removed.",
  doneThere: "Done on the computer.",
  movedToTrash: "Moved to the Trash on the computer.",
  noLongerOpen: "That task is no longer open.",
  nothingYet: "Nothing written yet.",

  pagesChanged: "Pages agents changed",
  needsYou: "Needs you",
  needing: (n: number) => (n === 1 ? "1 task needs you." : `${String(n)} tasks need you.`),
  run: {
    waiting: "An agent's run waits to start.",
    working: "An agent is working on it.",
    stopping: "The agent's run is stopping.",
    done: "The agent finished.",
    needs_you: "The agent needs you.",
    failed: "The agent's run failed.",
    stopped: "The agent's run was stopped.",
    unknown: "An agent ran on it.",
  },
  said: { answer: "Answer", question: "Question", last: "Last said" },
  runSection: "Agent's run",
  cut: "It goes on, on the computer.",

  newTask: "New task",
  addTask: "Add a task",
  add: "Add",
  shortcuts: "Type a date (tomorrow, fri), p1 to p3, or #project.",
  goesTo: (where: string) => `Goes to ${where}`,
  addedTo: (where: string) => `Added to ${where}`,
  inbox: "Inbox",
  blockedList: "Blocked",
  addedLater: "Saved. It goes to the computer when it is back.",
  noTitle: "A task needs a title.",
} as const;
