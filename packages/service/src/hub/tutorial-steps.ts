// What the tutorial space holds: one project per chapter, one task per step, a last step at the top
// of the space, the space's text for agents, and one page on how agents work with TTasks. A step
// says what to do and what to notice, names what the page shows by the names the page uses, and
// links to the page of the docs that says more. An agent's step also says, under "For the agent",
// what the agent that takes it up does: small, harmless, and only through TTasks's tools.
import { PRODUCT_NAME, WEBSITE } from "@ttasks/brand";

export interface TutorialStep {
  readonly title: string;
  readonly brief: string;
  readonly description: string;
}

export interface TutorialChapter {
  readonly name: string;
  readonly brief: string;
  readonly steps: readonly TutorialStep[];
}

/** A page of the docs (`docs/user/<page>.md`), at a heading when `at` names one. */
export const docLink = (title: string, page: string, at?: string): string =>
  `[${title}](https://${WEBSITE}/docs/${page}.html${at === undefined ? "" : `#${at}`})`;

/** The words a step says to the agent: a heading of their own, so neither reader mixes them up. */
const forTheAgent = (words: string): string => `**For the agent:** ${words}`;

export const TUTORIAL_NAME = "Tutorial";

export const TUTORIAL_BRIEF = `Learn ${PRODUCT_NAME} by doing it: each task is a step to do, then check off.`;

export const TUTORIAL_FOR_AGENTS = [
  `This space is the ${PRODUCT_NAME} tutorial. A task here is a step that a person follows to learn ${PRODUCT_NAME}.`,
  'When a task has a part "For the agent", do what it says and nothing more. Work only through the tools of ' +
    `${PRODUCT_NAME}: read, write and run nothing else on this computer.`,
].join(" ");

export const TUTORIAL_CHAPTERS: readonly TutorialChapter[] = [
  {
    name: "Your tasks",
    brief: "Add tasks, work in a task's window, sort the Inbox and check tasks off.",
    steps: [
      {
        title: "Start here: check off this step",
        brief: "Each task in this space is a step: do what it says, then check it off.",
        description: [
          `This space is a tutorial. Each task in it is a step of a minute or two: open it, do what it says, and check it off. Nothing here is at stake, so try anything.`,
          `Check off this step now: click the circle in front of its title. It leaves the list, and a message at the foot of the page offers **Undo**. Press Undo to bring the step back, then check it off again.`,
          `Finished steps wait in **Completed**, under **More** in the side menu. ${docLink("Work on a task", "tasks", "check-it-off")} says more.`,
        ].join("\n\n"),
      },
      {
        title: "Add a task",
        brief: "Press n and write a task: words in its title set its date and priority.",
        description: [
          "Press `n`, or **New task** at the top of the page, and type `Buy tomato seeds tomorrow p2`.",
          "Notice how the window marks *tomorrow* and *p2* as you type: they set the due date and the priority, and the title keeps only *Buy tomato seeds*. Press Enter to add it. A message at the foot of the page says where it went: to the Inbox, where new tasks wait to be sorted.",
          `${docLink("Add a task", "add-tasks", "shortcuts")} lists every word the title reads.`,
        ].join("\n\n"),
      },
      {
        title: "Catch a thought in the quick add",
        brief: "The field at the top takes a task in one line, without a window.",
        description: [
          "Click the magnifier at the start of the field at the top of the page: the search becomes the quick add. Type `Call the dentist friday` and press Enter. The field stays ready for the next one, and Esc turns it back into a search.",
          "Notice the chip under the field: it reads *friday* back before you press Enter. The quick add is for a thought that comes up while you are busy with something else: write it down, and sort it out later.",
          docLink("The quick add", "add-tasks", "the-quick-add"),
        ].join("\n\n"),
      },
      {
        title: "Work in a task's window",
        brief: "Give this task a brief, a subtask and a note, and find each under Updates.",
        description: [
          "You are reading this in the task's window. Try what it holds:",
          [
            "1. Click **Add a brief** under the title and write one line, such as `Trying the window`. A brief says what a task is, so you and an agent can tell at a glance whether to read on.",
            "2. Press **Subtask** and add `A smaller step`. A subtask is checked off by itself.",
            "3. Type `My first note` in **Add a note or ask an agent** at the foot of the window and press Enter. Agents that work on a task read your notes.",
          ].join("\n"),
          `Notice **Updates**: each change has its line there, saying who made it and when. ${docLink("Work on a task", "tasks", "what-a-task-holds")}`,
        ].join("\n\n"),
      },
      {
        title: "Sort the Inbox",
        brief: "New tasks wait in the Inbox until you sort them.",
        description: [
          "Go to the **Inbox** in the side menu. The two tasks you added wait there as New.",
          [
            "1. Press **Move to Open** on *Buy tomato seeds*: it is sorted, and moves to Open.",
            "2. Click *Call the dentist* once, so its row is marked, and press Delete: it moves to the Trash.",
            "3. Open the **Trash**, under **More** in the side menu, and press **Restore**: the task is back.",
          ].join("\n"),
          docLink("Today and the other views", "views", "where-a-task-belongs"),
        ].join("\n\n"),
      },
    ],
  },
  {
    name: "Find your way",
    brief: "Today, search and the keys.",
    steps: [
      {
        title: "Star a task for Today",
        brief: "Today shows the work you chose, the coming week and what agents changed.",
        description: [
          "Right-click *Buy tomato seeds* in a list and choose **Star**. Then go to **Today**, at the top of the side menu.",
          "Notice the task under **Focus**, with what is late or due today. TTasks opens on Today: the work you chose to focus on, not the whole list.",
          docLink("Today", "views", "today"),
        ].join("\n\n"),
      },
      {
        title: "Search",
        brief: "One field finds any task, page or note in the space.",
        description: [
          "Press `/` and type `tomato`: the results show as you type. Then try a filter: `is:new` finds what waits to be sorted, and `p:2` the tasks of priority 2. Esc takes you back to where you were.",
          `${docLink("Search", "search")} lists every filter.`,
        ].join("\n\n"),
      },
      {
        title: "Move around with the keys",
        brief: "The keyboard reaches everything the pointer does.",
        description: [
          "Close this window with Esc, then press `?` to see every key. Try a few:",
          [
            "- `g` then `o` goes to Open, and `j` and `k` move through its tasks.",
            "- Enter opens the marked task, and Esc closes it again.",
            "- `n` adds a task from anywhere.",
          ].join("\n"),
          docLink("Keys", "keys"),
        ].join("\n\n"),
      },
    ],
  },
  {
    name: "Organise your work",
    brief: "Projects, pages, routines and effort levels.",
    steps: [
      {
        title: "Make a project",
        brief: "A project groups the work of one goal, and can sit inside another.",
        description: [
          "Point at **Projects** in the side menu and press its **+**. Name the project `Garden` and press **Add project**.",
          "Then open *Buy tomato seeds*. Click its reference at the end of the path at the top of its window, such as T-2, and choose Garden: the task moves into the project.",
          docLink("Projects", "projects"),
        ].join("\n\n"),
      },
      {
        title: "Write a page",
        brief: "A page keeps what was learned, where the next task finds it.",
        description: [
          "Click Garden in the side menu and choose its **Library** tab. Press **New page**, call it `When to sow`, and write a line, such as `Tomatoes go out after the last frost.` The page is saved when you leave the field, and **Preview** shows how it reads.",
          "Notice that an agent on any task in Garden is handed this page's title, and reads the page when it matters for its work.",
          docLink("The Library", "library"),
        ].join("\n\n"),
      },
      {
        title: "Make a routine",
        brief: "A routine is a task that comes back on a schedule.",
        description: [
          "In the quick add, type `Water the plants every saturday #garden` and press Enter. The chips under the field read back the schedule and the project first.",
          "Go to **Routines** in the side menu: the routine is there with its next time. Each Saturday it shows on Today until you check it off.",
          docLink("Routines", "routines"),
        ].join("\n\n"),
      },
      {
        title: "Name your effort levels",
        brief: "Effort levels size your tasks, in your own words.",
        description: [
          "Open **Settings** at the foot of the side menu and choose **Effort levels**. Rename the smallest level, XS, to `Quick`. You and your agents size tasks with these levels.",
          "Then give a task that size: in the quick add, type `Reply to the plumber effort:quick` and press Enter. A search for `sort:effort` puts quick work first.",
          docLink("Add a task", "add-tasks", "shortcuts"),
        ].join("\n\n"),
      },
    ],
  },
  {
    name: "Let agents work",
    brief: "Hand tasks to an agent, answer its question, and see what it did.",
    steps: [
      {
        title: "Connect an agent app",
        brief: `Give Claude Code or Codex the ${PRODUCT_NAME} tools, so an agent can work here.`,
        description: [
          `If you turned on an agent app when ${PRODUCT_NAME} first opened, check off this step.`,
          `Otherwise open **Settings** and choose **Agent apps**. Turn on Claude Code or Codex, look at **What changes**, and press **Apply**. Nothing is written into an app before you press it.`,
          `Without an agent app, you can still read what the next steps do. The page *How agents work with ${PRODUCT_NAME}*, in the **Library** of this space, explains it. ${docLink("Connect your agent apps", "agents")}`,
        ].join("\n\n"),
      },
      {
        title: "Hand this task to an agent",
        brief: "Open starts your agent app on this task, and the agent adds three subtasks.",
        description: [
          "**What you do:** press **Open** at the top of this window: it names your agent app. The app starts with a short prompt that names this task: send it.",
          `**What you notice:** the agent reads this task through ${PRODUCT_NAME}. As it works, its subtasks appear under **Subtasks** here, and **Updates** shows its session and the progress it logged. When it is done, check off this step yourself.`,
          forTheAgent(
            "add three subtasks under this task for a picnic for four people: what food to bring, where to go, and what to play. Then log one progress entry that names them. Do not finish this task.",
          ),
          docLink("Hand a task to an agent", "open-in-an-agent"),
        ].join("\n\n"),
      },
      {
        title: "Let an agent work in the background",
        brief: "Run hands this task to an agent that works alone and finishes it.",
        description: [
          `**What you do:** click the chip beside **Run** at the foot of this window and choose **Read only**: the agent then changes no file on this computer, and still works in ${PRODUCT_NAME} through its tools. Leave the field empty and press **Run**.`,
          "**What you notice:** the agent works while you do something else. Close this window and look at **Agents** in the side menu. When it is done, its answer is under **Updates** here, the page *Picnic checklist* is in the **Library** of this project, and this step has left the list: the agent finished it with its outcome, and **Completed** holds it.",
          forTheAgent(
            'write a page titled "Picnic checklist" in the Library of this task\'s project, Let agents work, with what four people need for a picnic. Then finish this task with a one-line outcome that names the page.',
          ),
          docLink("Let an agent work in the background", "background-runs"),
        ].join("\n\n"),
      },
      {
        title: "Answer an agent's question",
        brief: "An agent that needs your decision asks for it, and works on with your answer.",
        description: [
          "**What you do:** leave the field empty and press **Run**. The agent asks you something and stops. Type your answer under its question and press **Reply**.",
          "**What you notice:** while the question waits, this step shows under **Needs you** on Today and in Agents. After your reply the agent works on with your answer: it gives this step a due date and finishes it.",
          forTheAgent(
            "ask the person which Saturday suits the picnic: log it as a question, and end without finishing this task. When the person has answered, set this task's due date to that day, log the decision, and finish this task.",
          ),
          docLink("When it ends", "background-runs", "when-it-ends"),
        ].join("\n\n"),
      },
      {
        title: "See what the agents did",
        brief: "Every change an agent makes shows, with who made it and when.",
        description: [
          "Go to **Activity** in the side menu: one line for each change an agent made here, newest first, each naming the agent. Then open a step an agent finished, from **Completed**, and read its **Updates**: the run, what the agent logged, and its outcome.",
          "Notice what you did not have to do: approve anything before the agent wrote it. You see every change instead, and can take one back: Undo, or a page's **Versions**.",
          docLink("See what agents do", "agents-at-work"),
        ].join("\n\n"),
      },
    ],
  },
];

/** The last step, at the top of the space: it lists after every chapter. */
export const TUTORIAL_LAST: TutorialStep = {
  title: "Back to your own space",
  brief: "The tutorial is done: your own space waits in the space menu.",
  description: [
    "Click *Tutorial*, this space's name at the top of the side menu, and choose your own space.",
    "The tutorial stays on that list, for when you want to try something where nothing is at stake. When you no longer need it, choose **Close** beside it there: its folder stays on this computer, and **Tutorial** in the same menu opens it again.",
  ].join("\n\n"),
};

export const TUTORIAL_PAGE = {
  title: `How agents work with ${PRODUCT_NAME}`,
  brief: `What an agent is handed, how it reports back, what it may do, and where to see it.`,
  body: [
    `Agents work in the agent apps you already use, such as Claude Code and Codex. ${PRODUCT_NAME} gives them its tools: with them an agent reads your tasks, adds and updates them, writes pages, and finishes a task with its outcome. ${docLink("Connect your agent apps", "agents")}`,
    "## Two ways to hand over a task",
    `- **Open** starts your agent app on the task, in its folder, with a prompt that names it. You watch the agent and talk with it in your app. ${docLink("Hand a task to an agent", "open-in-an-agent")}`,
    `- **Run** hands the task to an agent that works in the background, while you do something else. Its answer comes back to the task. ${docLink("Let an agent work in the background", "background-runs")}`,
    "## What the agent is handed",
    `The task, with your notes, and what is known above it: the brief of each project up to the space, the text **For agents** at each level, and the titles of their pages. It reads the pages that matter for its work. Write what every agent below a project should follow in that project's **For agents**: this space has one too.`,
    "## How it reports back",
    `It logs its progress, its decisions and its questions in the task's **Updates**. A question puts the task under **Needs you** on Today and in Agents until you answer. It keeps the Library true, and finishes a task with its outcome.`,
    "## What it may do",
    `An agent you open does what your agent app allows it. A run has full access unless you choose less on the chip beside **Run**: **Edits only** keeps it to the task's folder, and **Read only** changes no file. ${PRODUCT_NAME}'s tools work in each.`,
    "## Seeing what it did",
    `**Agents** shows what agents work on now and what needs you, **Activity** every change they made, and a task's **Updates** its whole story. Nothing waits for your approval: you see each change instead, and take back what was wrong. ${docLink("See what agents do", "agents-at-work")}`,
  ].join("\n\n"),
};
