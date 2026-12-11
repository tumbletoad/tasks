// The product's names, in one place. Every name that people, agents or the operating system see
// derives from these constants, so a rename touches this file. Package names (`@ttasks/*`) live
// in package.json files.

/**
 * The product's name, inside the app and out: the page, messages of the CLI and the service, the
 * Run value and service entries, `ttasks version`, briefs and the MCP server's instructions.
 */
export const PRODUCT_NAME = "TTasks";

/** The publisher, shown as "by TumbleToad" beside the product's name. */
export const PUBLISHER = "TumbleToad";

/**
 * The lowercase identifier: the CLI command, the environment prefix, the install and data folder
 * names, the service unit, label and pipe names.
 */
export const PRODUCT_ID = "ttasks";

/** The CLI command. */
export const CLI_NAME = PRODUCT_ID;

/**
 * The phone app's ID on Android. An installed app keeps it: a build with another ID is another app,
 * which pairs again.
 */
export const ANDROID_APP_ID = `com.tumbletoad.${PRODUCT_ID}`;

/**
 * The desktop app's ID: its Linux desktop entry (`<id>.desktop`), Wayland app ID and X11 window
 * class, which must agree for the dock to match the window to its icon.
 */
export const DESKTOP_APP_ID = `com.tumbletoad.${PRODUCT_ID}`;

/**
 * The public repository, `owner/name` on GitHub: where the source and the releases live. Links to
 * the source and the licence are made from it. An installed copy never names it: it asks
 * TTasks's own addresses on the website, which lead here (service version/release.ts).
 */
export const RELEASE_REPOSITORY = "tumbletoad/tasks";

/**
 * The product's website, by its host: Settings > About links to it, and its addresses lead to the
 * updates and the downloads.
 */
export const WEBSITE = "ttasks.app";

/** The MCP server key in every agent configuration. Clients namespace tools with it. */
export const MCP_SERVER_KEY = "ttasks";

/**
 * The folder in the user's home that holds the person's data and configuration: `~/.ttasks/`
 * (`%USERPROFILE%\.ttasks\`), with `config/`, `state/`, `cache/` and `spaces/`.
 */
export const DATA_FOLDER = `.${PRODUCT_ID}`;

/**
 * The marker TTasks leaves in a project's or a task's folder, naming whose folder it is:
 * `.ttasks-marker/`. Not the data folder's name, which a project whose folder is the home would meet.
 */
export const FOLDER_MARKER = `.${PRODUCT_ID}-marker`;

/** The folder of the data folder (or of TTASKS_HOME) that holds spaces by default: `spaces/<slug>/`. */
export const SPACES_FOLDER = "spaces";

/** The space a person starts to learn the product in. */
export const TUTORIAL_SPACE = "Tutorial";

/**
 * The folders in `spaces/` of the spaces that come with the app: the test sample, the demo, the
 * tutorial.
 * None of them is a space of the person's own.
 */
export const SAMPLE_FOLDER = "sample";
export const DEMO_FOLDER = "maren";
export const TUTORIAL_FOLDER = "tutorial";
export const SHIPPED_FOLDERS: readonly string[] = [SAMPLE_FOLDER, DEMO_FOLDER, TUTORIAL_FOLDER];

/**
 * The Agent Monitor, the core of TTAM that every install carries and the Agents page reads: its
 * name in text, and its program's name in a version folder's `runtime/` (with `.exe` on Windows).
 */
export const MONITOR_NAME = "TTAM Core";
export const MONITOR_PROGRAM = "ttam-core";

/**
 * The folder of the data folder (or of TTASKS_HOME) that holds the person's skills,
 * `skills/<name>/SKILL.md`: the layout of the repository's own `skills/`.
 */
export const SKILLS_FOLDER = "skills";

/** The prefix of every environment variable the product reads or sets. */
export const ENV_PREFIX = "TTASKS_";

/** The name of one of the product's environment variables, for example `envVar("HOME")`. */
export function envVar<const N extends string>(name: N): `${typeof ENV_PREFIX}${N}` {
  if (!/^[A-Z][A-Z0-9_]*$/.test(name)) throw new Error(`invalid environment variable suffix`);
  return `${ENV_PREFIX}${name}`;
}

/**
 * The name of one of the product's HTTP headers, for example `httpHeader("build")`: `ttasks-build`.
 * Header names derive from the identifier, never from the display name, which may hold a space
 * or a capital: fetch refuses a header name with a space.
 */
export function httpHeader<const N extends string>(name: N): `${typeof PRODUCT_ID}-${N}` {
  if (!/^[a-z][a-z0-9-]*$/.test(name)) throw new Error(`invalid header name suffix`);
  return `${PRODUCT_ID}-${name}`;
}
