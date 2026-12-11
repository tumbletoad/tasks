// The CLI's help: the list of commands, and the help of each one. Every command of
// the table below and every generated verb of `cli-spec.json` has its own help, which says what it
// does in one line, its forms and its flags. `ttasks help <command>` and `ttasks <command> --help`
// print the same text. A test walks both tables (help.test.ts).
//
// The table also says which words a command takes first (`subcommands`). A hint that names a
// command is checked against it (hints.test.ts), so no message sends a person to a command that
// does not exist.
import { CLI_NAME, PRODUCT_NAME } from "@ttasks/brand";
import { CLI_SPEC, takesFolder, verbFaces, type VerbSpec } from "./args.ts";
import { SERVICE_HELP } from "./service.ts";
import { SETUP_HELP } from "./setup.ts";
import { SKILLS_HELP } from "./skills.ts";
import { SPACE_HELP } from "./space.ts";
import { RUN_HELP } from "./runs.ts";
import { VIEW_HELP } from "./view.ts";

export interface LocalCommand {
  readonly name: string;
  /** One line for the list of commands. */
  readonly summary: string;
  /** Its own help: the forms, the flags, what it does. */
  readonly help: string;
  /** The words it takes first, when it takes one: `ttasks service start`. */
  readonly subcommands?: readonly string[];
  /** It reads `--input`. Every other command is refused it, before it does anything. */
  readonly input?: true;
}

const OPEN_HELP = `Usage: ${CLI_NAME} open [<space>] [--task <ref>] [--browser]
                   [--no-sandbox | --sandbox]
       ${CLI_NAME} open [<space>] [--task <ref>] --print-url

Opens ${PRODUCT_NAME} signed in: in its window where the install has one, else in
the browser. Starts the service first when it is not running. When the window
does not start, the browser opens instead and the page says why.

  <space>        The space to show: an ID, a name or a folder. Without one:
                 --space, TTASKS_SPACE, else the default space. A name two
                 spaces share, or one no space has, opens nothing and lists the
                 spaces
  --task <ref>   The task to show (M-14)
  --browser      Open a browser tab, not the window
  --no-sandbox   Run the window without Chromium's sandbox, from now on: for a
                 computer that refuses the sandbox. A fault in the page's
                 renderer could then reach your files
  --sandbox      Run the window with the sandbox again
  --print-url    Print the link instead of opening it. It holds a one-time
                 sign-in code.
`;

const DOCTOR_HELP = `Usage: ${CLI_NAME} doctor [--live] [--self-test] [--json]

Checks the install, the service, its spaces and the agent apps, and names the
command that fixes what it finds. It works without a running service: that is
one of the things it reports.

  --live       Also try each agent app's connection now
  --self-test  Also run the checks an update runs on a new version (from an
               installed version)
  --json       Print the checks as JSON
`;

const INSTALL_HELP = `Usage: ${CLI_NAME} install --finish [--created <path>]... [--sample]

Finishes an install. The install scripts run it through the new version's own
launcher: it checks the version and switches to it. A person does not run it.
--sample, which the scripts pass on, also makes two spaces to try a test or
rehearsal build on: a test sample and a demo.
`;

const UNINSTALL_HELP = `Usage: ${CLI_NAME} uninstall [--yes] [--delete-settings | --delete-data]

Removes what the installer placed for this account: ${PRODUCT_NAME}'s entries in your
agent apps, the window, the service, the launcher entry (on Windows the Start
menu entry, the Path entry and the entry in Settings > Apps; on macOS ${PRODUCT_NAME}
in ~/Applications and the line it added to ~/.zprofile), the command and the
program. It names each first and asks once; --yes does not ask. Your data and
the backups of your spaces stay.

--delete-settings also deletes ${PRODUCT_NAME}'s settings and what it keeps about this
computer, and keeps your spaces, their backups and your skills; --delete-data
deletes all of your data too.
`;

const UPDATE_HELP = `Usage: ${CLI_NAME} update [--yes] [--stop-runs]
       ${CLI_NAME} update --check
       ${CLI_NAME} update --from <archive> [--yes] [--stop-runs]
       ${CLI_NAME} update --rollback [--yes] [--stop-runs]
       ${CLI_NAME} update --repair [--yes] [--stop-runs]

Updates this install to the newest stable release, or from a signed release
archive, goes back to the version before the last update, or finishes an update
that was cut off. Without an archive it asks GitHub for the newest release
(nothing about you or your spaces is sent), downloads it and checks its
signature with this install's keys before anything of it runs. It restarts the
service, and asks once in a terminal before anything is stopped, also about a
service that started while it ran. A repair that is not agreed leaves the
service running: the new version takes effect at its next start. The restart
ends background runs, so new runs wait meanwhile and the update waits up to 15
minutes for the running ones; then it asks whether to stop them or give the
update up.

At the end it waits up to 2 minutes for the spaces to open, and exits 8 when it
cannot say that each one is usable (one is not, is still opening, or the
service stopped answering), naming each in the service's words and the way
back. With the service not running, it says the spaces were not checked and
what to run once it runs.

  --check           Say whether a newer release is out, and change nothing
  --from <archive>  The release archive to update from, for a computer without
                    a network
  --rollback        Go back to the version before the last update
  --repair          Finish an update that was cut off
  --yes             Restart the service without asking (for a script)
  --stop-runs       Stop runs still running after the wait without asking (for
                    a script)
`;

const SERVE_HELP = `Usage: ${CLI_NAME} serve

Runs the service in this process. The OS's service manager runs it: to start
the service yourself, run ${CLI_NAME} service start.
`;

const VERSION_HELP = `Usage: ${CLI_NAME} version

Prints this command's version and build. ${CLI_NAME} --version does the same.
`;

const MCP_HELP = `Usage: ${CLI_NAME} mcp [--instance <id>] [--app <name>]

Connects an agent app to the service over stdio: the MCP server entry that
${CLI_NAME} setup agents writes runs it. A person does not run it. An agent that
Open or a run started works in the space of its task; any other works in the
default space.

  --instance <id>  The agent instance the entry belongs to
  --app <name>     The agent app
`;

const RECOVER_HELP = `Usage: ${CLI_NAME} recover [<space>]

Plays back a space's rollback journal: the same command as
${CLI_NAME} space recover. <space> is an ID, a name or a folder; without one,
--space, else the one space the service serves. Only the user can run this, in
an interactive terminal.
`;

const HELP_HELP = `Usage: ${CLI_NAME} help [<command>]

Shows the commands, or the help of one command. ${CLI_NAME} <command> --help
shows the same.
`;

/** The commands besides the generated verbs, in the order the list shows them. */
export const LOCAL_COMMANDS: readonly LocalCommand[] = [
  {
    name: "open",
    summary: `Open ${PRODUCT_NAME} in its window or the browser (--space, --task, --browser, --print-url)`,
    help: OPEN_HELP,
  },
  {
    name: "service",
    summary:
      "Install, uninstall, start, stop, restart or show the service, or move the page's port",
    help: SERVICE_HELP,
    subcommands: ["install", "uninstall", "start", "stop", "restart", "status", "port"],
  },
  {
    name: "space",
    summary: "List, create, open, close, forget, back up, restore, claim and recover spaces",
    help: SPACE_HELP,
    subcommands: [
      "list",
      "create",
      "open",
      "close",
      "forget",
      "backup",
      "backups",
      "export",
      "restore",
      "rescue",
      "claim",
      "recover",
      "use",
    ],
  },
  {
    name: "recover",
    summary: `Play back a space's rollback journal: the same as ${CLI_NAME} space recover`,
    help: RECOVER_HELP,
  },
  {
    name: "run",
    summary:
      "Start a background run of a task with an agent, list runs, show a run's answer, stop a run",
    help: RUN_HELP,
    subcommands: ["list", "show", "stop"],
    input: true,
  },
  {
    name: "view",
    summary: "Refresh a space's readable files in view/ (view rebuild)",
    help: VIEW_HELP,
    subcommands: ["rebuild"],
  },
  {
    name: "setup",
    summary:
      "Connect this computer's agent apps: Open's instances (setup instances), their MCP entries (setup agents), T3 Code (setup t3)",
    help: SETUP_HELP,
    subcommands: ["agents", "instances", "t3"],
  },
  {
    name: "skills",
    summary:
      "List your agents' skills, print one, copy a default to edit, or see what changed in it",
    help: SKILLS_HELP,
    subcommands: ["show", "copy", "diff"],
  },
  {
    name: "mcp",
    summary: "Connect an agent app to the service over stdio (its MCP server entry runs this)",
    help: MCP_HELP,
  },
  {
    name: "doctor",
    summary: "Check the install, the service and the agent apps (--self-test, --live, --json)",
    help: DOCTOR_HELP,
  },
  {
    name: "install",
    summary: `Finish an install: the install scripts run ${CLI_NAME} install --finish`,
    help: INSTALL_HELP,
  },
  {
    name: "update",
    summary: "Update to the newest release, or --check, --rollback or --repair",
    help: UPDATE_HELP,
  },
  {
    name: "uninstall",
    summary: "Remove what the installer placed; --delete-data deletes your data too",
    help: UNINSTALL_HELP,
  },
  { name: "serve", summary: "Run the service (for service managers)", help: SERVE_HELP },
  { name: "version", summary: "Print this CLI's version", help: VERSION_HELP },
  { name: "help", summary: "Show help, or help for one command", help: HELP_HELP },
];

export const localCommand = (name: string): LocalCommand | undefined =>
  LOCAL_COMMANDS.find((c) => c.name === name);

/** Whether `name` is a command, so that `ttasks help <name>` has its help. */
export const isCommand = (name: string): boolean =>
  localCommand(name) !== undefined || verbFaces(name).length > 0;

/** The refusal of a word that is no command: the word, when it is shaped as one. */
export const noCommand = (name: string): string =>
  `${CLI_NAME} has no command ${/^[a-z][a-z0-9-]{0,30}$/.test(name) ? name : "like that"}`;

/** The list of every command, one line each. */
export function shortHelp(): string {
  const width = Math.max(
    ...CLI_SPEC.verbs.map((v) => v.verb.length),
    ...LOCAL_COMMANDS.map((c) => c.name.length),
  );
  const lines = [
    `Usage: ${CLI_NAME} <command> [arguments] [--json] [--space <id or name>] [--request-id <id>]`,
    "",
  ];
  // A verb that faces share through `when` is listed once, by its face without it.
  const verbs = CLI_SPEC.verbs.filter((v) => v.when === undefined);
  for (const verb of [...verbs].sort((a, b) => a.verb.localeCompare(b.verb))) {
    lines.push(`  ${verb.verb.padEnd(width)}  ${verb.summary}`);
  }
  lines.push("");
  for (const c of LOCAL_COMMANDS) lines.push(`  ${c.name.padEnd(width)}  ${c.summary}`);
  lines.push(
    "",
    `${CLI_NAME} help <command> shows the help of one command.`,
    `An agent starts with ${CLI_NAME} status (with --space <name> when several spaces are open), then ${CLI_NAME} show <task>, and reads the skills status names with ${CLI_NAME} status --skill <name> before it acts.`,
  );
  return fitted(`${lines.join("\n")}\n`);
}

/** The width help is written for: a terminal's narrowest common width, and a file's. */
const HELP_WIDTH = 80;

/** The column a generated verb's descriptions start in, past the longest label that keeps it. */
const LABEL_WIDTH = 26;

/**
 * Splits text into words for wrapping. A bracketed group (`[--task <ref>]`, `<id or name>`) is one
 * word, so a usage line never breaks inside one.
 */
const words = (text: string): string[] => text.match(/(?:\[[^\]\n]*\]|<[^>\n]*>|\S)+/gu) ?? [];

/** `text` after `lead` on the first line and `hang` on the next, in lines of at most `width`. */
function wrapped(lead: string, hang: string, text: string, width: number): string[] {
  const lines: string[] = [];
  let line = lead;
  let empty = true;
  for (const word of words(text)) {
    if (!empty && line.length + 1 + word.length > width) {
      lines.push(line);
      line = hang + word;
    } else {
      line = empty ? line + word : `${line} ${word}`;
    }
    empty = false;
  }
  lines.push(line);
  return lines;
}

/**
 * Generated help made to fit HELP_WIDTH. A paragraph whose lines all fit keeps its breaks. One
 * with a longer line is wrapped again: prose as a paragraph, a `label  text` row with its text in
 * the row's column, and each usage form on lines of its own. A line that ends a sentence ends its
 * line.
 */
function fitted(text: string): string {
  const out: string[] = [];
  for (const block of text.split(/\n{2,}/u)) {
    const lines = block.split("\n");
    if (lines.every((line) => line.length <= HELP_WIDTH)) {
      out.push(block);
      continue;
    }
    const items: { lead: string; hang: string; text: string }[] = [];
    for (const line of lines) {
      const indent = /^ */u.exec(line)?.[0] ?? "";
      const rest = line.slice(indent.length);
      const row = /^( {2,}\S(?:.*?\S)?)( {2,})(\S.*)$/u.exec(line);
      const last = items.at(-1);
      if (rest.startsWith("Usage:") || (indent !== "" && rest.startsWith(`${CLI_NAME} `))) {
        // A usage form stays a line of its own; what does not fit goes under its arguments.
        const under = indent.length + (rest.startsWith("Usage:") ? "Usage: ".length : 0) + 4;
        items.push({ lead: indent, hang: " ".repeat(under), text: rest });
      } else if (row !== null) {
        const lead = `${row[1] ?? ""}${row[2] ?? ""}`;
        items.push({ lead, hang: " ".repeat(lead.length), text: row[3] ?? "" });
      } else if (
        last !== undefined &&
        last.hang.length === indent.length &&
        !/[.:!?]$/u.test(last.text)
      ) {
        // The paragraph or the row's text goes on; a line after a full stop stays its own.
        last.text = `${last.text} ${rest}`;
      } else {
        items.push({ lead: indent, hang: indent, text: rest });
      }
    }
    out.push(
      items.flatMap((item) => wrapped(item.lead, item.hang, item.text, HELP_WIDTH)).join("\n"),
    );
  }
  return out.join("\n\n");
}

/**
 * Rows of a generated verb's help, `label  text`, with every text in one column. A label too long
 * for that column stands on its own line, and its text starts under the column.
 */
function table(rows: readonly (readonly [string, string])[]): string[] {
  const column = Math.max(
    0,
    ...rows.map(([label]) => label.length).filter((length) => length <= LABEL_WIDTH),
  );
  return rows.flatMap(([label, text]) =>
    label.length > column
      ? [`  ${label}`, `  ${" ".repeat(column)}  ${text}`]
      : [`  ${label.padEnd(column)}  ${text}`],
  );
}

/**
 * How a finish names the pages its work updated, or that nothing was reusable: in the input, which
 * the same line gives in PowerShell and in a POSIX shell.
 */
const LIBRARY_LINES = [
  "The pages your work updated, or that nothing was reusable, go in the input:",
  `  echo '{"outcome": "<text>", "library": ["<page-ref>"]}' | ${CLI_NAME} done <task> --input -`,
  `  echo '{"outcome": "<text>", "library": "nothing reusable"}' | ${CLI_NAME} done <task> --input -`,
];

/** A flag's placeholder in a usage line: `--reason <reason>`, or the flag alone for a switch. */
const withValue = (flag: VerbSpec["flags"][number]): string =>
  flag.type === "boolean" ? flag.flag : `${flag.flag} <${flag.flag.replace(/^--/, "")}>`;

/**
 * A generated verb's help, from `cli-spec.json` alone: its usage with the required arguments and
 * flags, its summary, and a line per argument. A flag the entry's schema requires is marked
 * `(required)`, so the help and the contract cannot disagree.
 */
export function verbHelp(verb: VerbSpec): string {
  const required = verb.flags.filter((f) => f.required);
  const usage = [
    `${CLI_NAME} ${verb.verb}`,
    ...verb.positionals.map((p) => {
      const name = p.repeat === true ? `<${p.name}>...` : `<${p.name}>`;
      return p.required ? name : `[${name}]`;
    }),
    ...required.map(withValue),
    // The flags that choose this face of a shared verb: one of them is given.
    ...(verb.when === undefined
      ? []
      : [
          verb.when
            .map((flag) => verb.flags.find((f) => f.flag === flag))
            .flatMap((f) => (f === undefined ? [] : [withValue(f)]))
            .join(" | "),
        ]),
    ...(verb.keyValue === undefined ? [] : ["[key=value ...]"]),
    "[options]",
  ].join(" ");
  const rows: [string, string][] = [];
  for (const p of verb.positionals) rows.push([`<${p.name}>`, p.help]);
  for (const k of verb.keyValue?.keys ?? []) rows.push([`${k.key}=`, k.help]);
  for (const f of verb.flags) {
    const values = f.values === undefined ? "" : ` (${f.values.map(String).join(", ")})`;
    rows.push([
      `${f.short === undefined ? "" : `${f.short}, `}${withValue(f)}${f.repeat ? " (repeatable)" : ""}`,
      `${f.help}${values}${f.required ? " (required)" : ""}`,
    ]);
  }
  // `ttasks brief --copy` is the CLI's own: the OS's clipboard tool, else the text printed.
  if (verb.entry === "launch.open") {
    rows.push(["--copy", "Put the text on the clipboard instead of printing it"]);
  }
  // `--here` and `--create` are the CLI's own: the working folder, and making a folder first.
  if (takesFolder(verb)) {
    rows.push(
      ["--here", "The folder you are in, as --folder"],
      ["--create", "Make the folder first when it is not there"],
    );
  }
  // `ttasks prefs --file` and `--move` are the CLI's own.
  if (verb.entry === "prefs.manage") {
    rows.push(
      [
        "--file <file>",
        "The value from a file: what get --json printed, edited, or the value alone",
      ],
      ["--move <size>=<level>", "The effort levels: move the tasks on a size; <size>= for no size"],
    );
  }
  // `ttasks undo --yes` is the CLI's own: no question when a script's change is newer than yours.
  if (verb.entry === "history.undo") {
    rows.push([
      "-y, --yes",
      "Undo your newest change also when a script changed something after it, without asking",
    ]);
  }
  rows.push(
    ["--input <file or ->", "The whole input as JSON"],
    ["--json", "Print the result as JSON"],
  );
  const lines = [`Usage: ${usage}`, "", verb.summary, "", ...table(rows)];
  if (verb.actors === "user") lines.push("", "Only the user can run this, from a terminal.");
  // The pages a finish updated have no flag of their own: they go in the input. Its lines are
  // commands to paste, which a break would spoil.
  const library = verb.entry === "task.finish" ? `\n${LIBRARY_LINES.join("\n")}\n` : "";
  return `${fitted(`${lines.join("\n")}\n`)}${library}`;
}

/**
 * The help of one command (isCommand), or the list when the topic is none. A command's own help is
 * written to fit HELP_WIDTH; a generated verb's is made to fit.
 */
export function helpText(topic: string | undefined): string {
  if (topic === undefined) return shortHelp();
  return localCommand(topic)?.help ?? verbFaces(topic).map(verbHelp).join("\n");
}
