// ESLint flat config: typescript-eslint with type information, plus the repository's own rules,
// through built-in rules where they can express them and local rules in scripts/eslint/ where
// they cannot. In the page (packages/web), eslint-plugin-formatjs refuses a literal UI string in JSX:
// every word the page shows comes from its message catalogue.
import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import formatjs from "eslint-plugin-formatjs";
import tseslint from "typescript-eslint";
import knownSpreadKeys from "./scripts/eslint/known-spread-keys.js";
import noShellExec from "./scripts/eslint/no-shell-exec.js";

// Local rules that no-restricted-syntax cannot express, because they follow bindings.
const ttasks = { rules: { "known-spread-keys": knownSpreadKeys, "no-shell-exec": noShellExec } };

const TEST_FILES = ["**/*.test.{ts,tsx,js,jsx,mjs}", "**/test/**", "tests/**"];
const OPENS_NOTHING = "The page opens no window: a link a person clicks is the only way out.";

const SPAWNERS = "/^(spawn|spawnSync|execFile|execFileSync|fork)$/";

// No shell: true and no .cmd spawn. Applies everywhere, tests included.
const noShell = [
  {
    selector: "Property:matches([key.name='shell'], [key.value='shell']):not([value.value=false])",
    message: "Do not spawn through a shell. Pass the executable and an argument array.",
  },
  {
    selector:
      "AssignmentExpression:matches([left.property.name='shell'], [left.property.value='shell']):not([right.value=false])",
    message: "Do not spawn through a shell. Pass the executable and an argument array.",
  },
  {
    selector: `CallExpression[callee.name=${SPAWNERS}] > Literal[value=/\\.(cmd|bat)$/i]`,
    message: "Do not spawn .cmd or .bat files. Run the real executable or node <script>.",
  },
  {
    selector: `CallExpression[callee.property.name=${SPAWNERS}] > Literal[value=/\\.(cmd|bat)$/i]`,
    message: "Do not spawn .cmd or .bat files. Run the real executable or node <script>.",
  },
];

// No os.tmpdir() outside tests.
const noTmpdir = [
  {
    selector: "MemberExpression[property.name='tmpdir']",
    message: "Do not use os.tmpdir() outside tests. Use <state>/tmp/.",
  },
];

// No AppData paths in product code: MSIX virtualises new files there, so
// nothing another TTasks process must see may live in %APPDATA% or %LOCALAPPDATA%. Machine-local
// files live under %USERPROFILE%\.ttasks and the program under %USERPROFILE%\.local.
const APPDATA_MESSAGE =
  "Do not use AppData paths. Data lives under %USERPROFILE%\\.ttasks, the program under %USERPROFILE%\\.local.";
const noAppData = [
  { selector: "Literal[value=/appdata/i]", message: APPDATA_MESSAGE },
  { selector: "TemplateElement[value.raw=/appdata/i]", message: APPDATA_MESSAGE },
  { selector: "MemberExpression[property.name=/appdata/i]", message: APPDATA_MESSAGE },
];

// A person's computer has one name in what TTasks says: "this computer", never "this machine".
// machine.toml and other names in code keep theirs: the rule reads only words before "machine".
const MACHINE = "/\\b(this|that|another|other|the|a|each|every|one|any) machine(?![._-])/i";
const MACHINE_MESSAGE = 'Say "computer", as the page and the docs do, not "machine".';
const noMachineWord = [
  { selector: `Literal[value=${MACHINE}]`, message: MACHINE_MESSAGE },
  { selector: `TemplateElement[value.raw=${MACHINE}]`, message: MACHINE_MESSAGE },
];

// The umask is never read or set through process.umask(): without an argument it
// reads the mask by setting it to 0 and back, and a file another thread creates in between gets
// every bit of its mode; with one it changes the mask the service's agents inherit. hub/umask.ts
// reads it from /proc or a child. Product code only: a test may pin a mask in a child of its own.
const UMASK_MESSAGE =
  "Do not call process.umask(): it sets the mask of every thread. Use readUmask() of hub/umask.ts.";
const noUmask = [
  {
    selector:
      "MemberExpression[object.name='process']:matches([property.name='umask'], [property.value='umask'])",
    message: UMASK_MESSAGE,
  },
  {
    selector: "MemberExpression[object.property.name='process'][property.name='umask']",
    message: UMASK_MESSAGE,
  },
  {
    selector:
      "VariableDeclarator[init.name='process'] > ObjectPattern > Property[key.name='umask']",
    message: UMASK_MESSAGE,
  },
];
// No diagnostic report in product code: on Windows, Node 26 takes one while any worker thread runs
// only at the cost of a corrupt heap (exit 0xC0000374), and every open space has workers. Tests may
// take one in a process of their own.
const REPORT_MESSAGE =
  "Do not take Node's diagnostic report in product code: one taken while a worker thread runs corrupts the heap and ends the process.";
const REPORT_NAME = "/^(getReport|writeReport)$/";
const noReport = [
  {
    selector: `MemberExpression:matches([property.name=${REPORT_NAME}], [property.value=${REPORT_NAME}])`,
    message: REPORT_MESSAGE,
  },
  {
    selector: `ObjectPattern > Property:matches([key.name=${REPORT_NAME}], [key.value=${REPORT_NAME}])`,
    message: REPORT_MESSAGE,
  },
];
// On Windows a process started `detached` has no console, so each console program it starts
// without windowsHide opens a window on the person's screen, a launched agent included. A test's
// process stays attached there, or its disable comment says why nothing it starts can show one.
const noConsoleless = [
  {
    selector: `CallExpression:matches([callee.name=${SPAWNERS}], [callee.property.name=${SPAWNERS}]) > ObjectExpression > Property[key.name='detached']:not([value.value=false]):not([value.operator='!=='][value.right.value='win32'])`,
    message:
      'A test\'s process started detached has no console on Windows, and each console program it starts opens a window. Use detached: process.platform !== "win32", or say in a disable comment why it starts none.',
  },
];
// A test's child gets its clean environment from testEnv() of the test kit, the one place that also
// names an Agent Monitor that does not exist: a launcher that removes TTasks's variables by hand
// would let its service run the machine's `ttam`.
const ENV_MESSAGE =
  "Build a child's environment with testEnv() of the test kit: it removes every TTasks variable and names no real Agent Monitor.";
// A browser test presses the command key of the page's system: Cmd on a Mac, where Control and a
// letter edit text. A caret key such as Control+End stays the test's own.
const noControlChord = [
  {
    selector:
      "CallExpression[callee.property.name=/^(press|down|up)$/] > Literal[value=/^Control(\\+(Shift\\+)?([A-Za-z]|Enter))?$/]",
    message: "Press ControlOrMeta: on a Mac page the command key is Cmd, and Control edits text.",
  },
];

const noHandEnv = [
  {
    selector: "CallExpression[callee.property.name='startsWith'] > Literal[value=/^TTASKS_$/i]",
    message: ENV_MESSAGE,
  },
  {
    selector: "CallExpression[callee.property.name='startsWith'] > Identifier[name='ENV_PREFIX']",
    message: ENV_MESSAGE,
  },
  {
    selector: "CallExpression[callee.property.name='test'][callee.object.regex.pattern=/TTASKS_/]",
    message: ENV_MESSAGE,
  },
];
const HOME_MESSAGE =
  "A test names the scratch home: testEnv() for a process it starts, realHome() from the test kit to check output never names the person's.";
const noHomeRead = [
  { selector: "CallExpression[callee.name='homedir']", message: HOME_MESSAGE },
  { selector: "CallExpression[callee.property.name='homedir']", message: HOME_MESSAGE },
  {
    selector: "MemberExpression[object.callee.name='userInfo'][property.name='homedir']",
    message: HOME_MESSAGE,
  },
  {
    selector:
      "VariableDeclarator[init.callee.name='userInfo'] > ObjectPattern > Property[key.name='homedir']",
    message: HOME_MESSAGE,
  },
  ...["name", "value"].map((key) => ({
    selector: `MemberExpression[object.object.name='process'][object.property.name='env'][property.${key}=/^(HOME|USERPROFILE)$/]`,
    message: HOME_MESSAGE,
  })),
];
const umaskImports = ["process", "node:process"].map((name) => ({
  name,
  importNames: ["umask"],
  message: UMASK_MESSAGE,
}));

const tmpdirImports = ["os", "node:os"].map((name) => ({
  name,
  importNames: ["tmpdir"],
  message: "Do not use os.tmpdir() outside tests. Use <state>/tmp/.",
}));

// No stdout writes in the bridge: its stdout carries MCP frames and nothing
// else, and the forwarder is the one writer, through the stream it is given.
// packages/bridge/src/mcp/io.ts hands it process.stdout and is the one file that may name it. No
// console either: the bridge's diagnostics go to stderr through one content-free function.
const STDOUT_MESSAGE =
  "The bridge writes stdout only through the forwarder: stdout carries MCP frames only.";
const noStdout = [
  {
    selector: "MemberExpression[object.name='process'][property.name='stdout']",
    message: STDOUT_MESSAGE,
  },
  {
    selector: "MemberExpression[object.name='console']",
    message: "No console in the bridge. Diagnostics go to stderr through its warn().",
  },
  {
    selector: "CallExpression[callee.property.name=/^write(Sync)?$/][arguments.0.value=1]",
    message: STDOUT_MESSAGE,
  },
];
// The bridge loads only what a static walk sees, so it can never start a process: no dynamic import, require or native binding. packages/bridge/src/mcp/imports.test.ts
// walks the static graph, and dependency-cruiser's bridge-few-builtins rule checks its built-ins.
const LOAD_MESSAGE =
  "The bridge loads modules only through static imports, so a walk of them is all it can load.";
const noDynamicLoad = [
  { selector: "ImportExpression", message: LOAD_MESSAGE },
  { selector: "CallExpression[callee.name='require']", message: LOAD_MESSAGE },
  { selector: "Identifier[name='createRequire']", message: LOAD_MESSAGE },
  {
    selector:
      "MemberExpression[object.name='process'][property.name=/^(dlopen|binding|_linkedBinding)$/]",
    message: LOAD_MESSAGE,
  },
];
// The page's words come from its catalogue. Prose is two words with a space between, in
// a string or in one stretch of a template string. Errors for developers, class names and React
// Aria's `placement` are not the page's words.
const PROSE = "/[A-Za-z]{2,} +[A-Za-z]{2,}/";
const PROSE_MESSAGE = "Words the page shows come from its message catalogue (src/i18n/en.json).";
const NOT_WORDS =
  ":matches(NewExpression[callee.name='Error'], JSXAttribute[name.name=/^(className|placement)$/])";
const noUiProse = [
  { selector: `Literal[value=${PROSE}]:not(${NOT_WORDS} Literal)`, message: PROSE_MESSAGE },
  {
    selector: `TemplateElement[value.raw=${PROSE}]:not(${NOT_WORDS} TemplateElement)`,
    message: PROSE_MESSAGE,
  },
];
// A button in the page does something: a click, or a submit in its form. One without is a control a
// person presses in vain. A spread may carry the handler, so it passes.
const noDeadButton = [
  {
    selector:
      "JSXOpeningElement[name.name='button']:not(:has(JSXAttribute[name.name=/^on(Click|PointerDown|MouseDown)$/])):not(:has(JSXAttribute[name.name='type'][value.value='submit'])):not(:has(JSXSpreadAttribute))",
    message: 'A button needs an action: onClick, or type="submit" in a form.',
  },
];
// The page has one clock (row/useClock.ts), so everything that depends on the day moves to the next
// one together; a reading of today or of the time zone anywhere else would stay on yesterday. The
// rule sees the usual ways to read them; it cannot see `Date.now()` compared with a due date.
const DAY_MESSAGE = "Read the day from useClock (row/useClock.ts), the page's one clock.";
const noOwnDay = [
  { selector: "NewExpression[callee.name='Date'][arguments.length=0]", message: DAY_MESSAGE },
  { selector: "CallExpression[callee.property.name='toDateString']", message: DAY_MESSAGE },
  { selector: "MemberExpression[property.name='resolvedOptions']", message: DAY_MESSAGE },
  {
    selector:
      "CallExpression[callee.name='localDate'] > CallExpression.arguments[callee.object.name='Date'][callee.property.name='now']",
    message: DAY_MESSAGE,
  },
  {
    selector:
      "CallExpression[callee.property.name=/^(toLocaleDateString|toLocaleTimeString|getDate|getDay|getMonth|getFullYear|getHours|getMinutes|setDate|setHours)$/]",
    message:
      "A date in the browser's default zone: read it with the clock's zone (client's dates.ts).",
  },
];
// Formatting in the default zone shows another day than the clock: dates.ts formats with its zone.
const FORMAT_MESSAGE =
  "Format a date with the clock's zone: formatInstant or formatDay (client's dates.ts).";
const noOwnFormat = [
  {
    selector: "NewExpression[callee.object.name='Intl'][callee.property.name='DateTimeFormat']",
    message: FORMAT_MESSAGE,
  },
  {
    selector: "CallExpression[callee.property.name=/^format(Date|Time)(ToParts)?$/]",
    message: FORMAT_MESSAGE,
  },
];
const stdoutImports = ["process", "node:process"].map((name) => ({
  name,
  importNames: ["stdout"],
  message: STDOUT_MESSAGE,
}));

export default defineConfig([
  globalIgnores([
    "local/",
    ".claude/",
    "**/dist/",
    "packages/contracts/generated/",
    "tests/e2e/results/",
    "tests/e2e/report/",
    "apps/phone/android/",
    "apps/phone/.expo/",
  ]),
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
        // In CI and from ESLint's command, typescript-eslint would otherwise build a Program of its
        // own for each tsconfig, which holds about a quarter more memory than the project service.
        disallowAutomaticSingleRunInference: true,
      },
    },
    linterOptions: { reportUnusedDisableDirectives: "error" },
    plugins: { ttasks },
    rules: {
      "no-restricted-syntax": ["error", ...noShell, ...noTmpdir, ...noUmask, ...noReport],
      "no-restricted-imports": ["error", { paths: [...tmpdirImports, ...umaskImports] }],
      // exec and execSync always run a shell. Applies everywhere, tests included.
      "ttasks/no-shell-exec": "error",
      // A key spread into a typed literal is a key of its type: TypeScript does not check it.
      "ttasks/known-spread-keys": "error",
    },
  },
  {
    files: ["packages/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...noShell,
        ...noTmpdir,
        ...noAppData,
        ...noMachineWord,
        ...noUmask,
        ...noReport,
      ],
    },
  },
  {
    files: ["packages/bridge/src/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...noShell,
        ...noTmpdir,
        ...noAppData,
        ...noMachineWord,
        ...noUmask,
        ...noStdout,
        ...noDynamicLoad,
        ...noReport,
      ],
      "no-restricted-imports": [
        "error",
        { paths: [...tmpdirImports, ...umaskImports, ...stdoutImports] },
      ],
    },
  },
  {
    // io.ts hands the forwarder process.stdout: the one file that may name it.
    files: ["packages/bridge/src/mcp/io.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...noShell,
        ...noTmpdir,
        ...noAppData,
        ...noMachineWord,
        ...noUmask,
        ...noDynamicLoad,
        ...noReport,
      ],
      "no-restricted-imports": ["error", { paths: [...tmpdirImports, ...umaskImports] }],
    },
  },
  {
    files: ["packages/testkit/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...noShell,
        ...noTmpdir,
        ...noAppData,
        ...noMachineWord,
        ...noUmask,
        ...noReport,
        ...noConsoleless,
        ...noHomeRead,
      ],
    },
  },
  {
    // The places of the test kit that read the person's home: realHome, to check that output never
    // names it, and the fake agent, which reports the home it was given.
    files: ["packages/testkit/src/real-home.ts", "packages/testkit/src/fakes/agent.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...noShell,
        ...noTmpdir,
        ...noAppData,
        ...noMachineWord,
        ...noUmask,
        ...noReport,
        ...noConsoleless,
      ],
    },
  },
  {
    // The tests' scratch home: in the OS temporary folder, with the Windows folders that name a
    // home (APPDATA, LOCALAPPDATA) inside it, so no process a test starts finds the person's.
    files: ["packages/testkit/src/scratch-home.ts"],
    rules: {
      "no-restricted-syntax": ["error", ...noShell, ...noUmask, ...noReport, ...noConsoleless],
      "no-restricted-imports": ["error", { paths: umaskImports }],
    },
  },
  {
    // The test-ID check loads every test file, so it collects them in a temporary folder of its own.
    files: ["scripts/test-ids.ts"],
    rules: { "no-restricted-imports": ["error", { paths: umaskImports }] },
  },
  {
    files: TEST_FILES,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...noShell,
        ...noConsoleless,
        ...noHandEnv,
        ...noControlChord,
        ...noHomeRead,
      ],
      "no-restricted-imports": "off",
    },
  },
  {
    // The tests that install into a home on purpose: the installer's fixture on Windows, which keeps
    // its test installs under the profile (scripts/install/test/kit.ts says why), and the macOS
    // install smoke, which runs only on a CI runner whose account is thrown away with it.
    files: ["scripts/install/test/kit.ts", "tests/desktop/smoke-mac-install.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...noShell,
        ...noConsoleless,
        ...noHandEnv,
        ...noControlChord,
      ],
    },
  },
  {
    // The browser tests' pictures go to public pull requests: only `picture` hides this machine.
    // A test's own request to the service is sent again when a closed connection reset it.
    files: ["tests/e2e/**"],
    ignores: ["tests/e2e/page.ts"],
    rules: {
      "no-restricted-properties": [
        "error",
        {
          property: "screenshot",
          message: "Take a picture with picture() from page.ts: it hides this machine's folders.",
        },
        {
          property: "fetch",
          message:
            "Read the service's answer with answerOf(route) from page.ts: it sends again what a closed connection reset.",
        },
      ],
    },
  },
  {
    // The page's words come from its catalogue: no literal text, aria-label, title,
    // placeholder or alt in JSX. Tests are exempt.
    files: ["packages/web/src/**/*.{tsx,jsx}"],
    ignores: TEST_FILES,
    plugins: { formatjs },
    rules: { "formatjs/no-literal-string-in-jsx": "error" },
  },
  {
    // Words kept in a variable or built in a .ts module reach the page past the JSX rule: prose
    // anywhere in the page's code, or in the client code it shares with the phone app, is refused
    // (noUiProse). The theme modules run only in the build and its tests (build.ts writes their
    // CSS), so their checks' words never reach the page. The AppArmor commands (apparmor.ts) are
    // shell code an administrator copies, not words to translate.
    files: ["packages/web/src/**/*.{ts,tsx,js,jsx}", "packages/client/src/**/*.ts"],
    ignores: [
      ...TEST_FILES,
      "packages/web/src/theme/tokens.ts",
      "packages/web/src/theme/themes.ts",
      "packages/web/src/apparmor.ts",
    ],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...noShell,
        ...noTmpdir,
        ...noAppData,
        ...noMachineWord,
        ...noUiProse,
        ...noDeadButton,
        ...noOwnDay,
        ...noOwnFormat,
      ],
    },
  },
  {
    // TTasks's window hands the system only a link a person clicks (apps/desktop main.ts): the
    // page itself opens no window.
    files: ["packages/web/src/**/*.{ts,tsx,js,jsx}"],
    ignores: TEST_FILES,
    rules: {
      "no-restricted-globals": ["error", { name: "open", message: OPENS_NOTHING }],
      "no-restricted-properties": [
        "error",
        { object: "window", property: "open", message: OPENS_NOTHING },
        { object: "globalThis", property: "open", message: OPENS_NOTHING },
      ],
    },
  },
  {
    // The formatters, each with the clock's zone.
    files: ["packages/client/src/today/dates.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...noShell,
        ...noTmpdir,
        ...noAppData,
        ...noMachineWord,
        ...noUiProse,
        ...noDeadButton,
        ...noOwnDay,
      ],
    },
  },
  {
    // The day rules the page shares with the service take their clock from the caller.
    files: ["packages/contracts/src/day.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...noShell,
        ...noTmpdir,
        ...noAppData,
        ...noMachineWord,
        ...noUmask,
        ...noReport,
        ...noOwnDay,
      ],
    },
  },
  {
    // The clock itself reads the day.
    files: ["packages/web/src/row/useClock.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...noShell,
        ...noTmpdir,
        ...noAppData,
        ...noMachineWord,
        ...noUiProse,
        ...noDeadButton,
        ...noOwnFormat,
      ],
    },
  },
  {
    files: ["**/*.js", "**/*.jsx", "**/*.cjs", "**/*.mjs"],
    extends: [tseslint.configs.disableTypeChecked],
  },
  {
    files: ["**/*.cjs"],
    languageOptions: {
      sourceType: "commonjs",
      globals: { module: "writable", require: "readonly", __dirname: "readonly" },
    },
  },
]);
