// The messages between the page and the window's main process: the page asks for a new sign-in
// (after a reload, a sign-out or the service's port moved) or for the window to start again (after
// an update), the window hands the page a route a second start asked for, the page sets the scale,
// and the window tells the page the scale its keys or Ctrl and the wheel set. The preload tells the
// window the page's theme, which the title bar takes. The app menu's Settings… asks the page to open
// Settings. The window tells the page a link the system refused to open, and why. The window's own build reaches the page as an argument of its
// renderer, which Settings > About names.
export const SIGN_IN = "ttasks:sign-in";
export const RESTART = "ttasks:restart";
export const OPEN = "ttasks:open";
export const SCALE = "ttasks:scale";
export const SCALED = "ttasks:scaled";
export const THEME = "ttasks:theme";
export const SETTINGS = "ttasks:settings";
export const NOT_OPENED = "ttasks:not-opened";
const BUILD_ARGUMENT = "--ttasks-build=";

/** The argument that carries `build`: its version and its build label, apart by a space. */
export const buildArgument = (build: { readonly version: string; readonly build: string }) =>
  `${BUILD_ARGUMENT}${build.version} ${build.build}`;

/** The build `argv` carries, or null. */
export function buildOf(argv: readonly string[]): { version: string; build: string } | null {
  const [version, build, ...rest] =
    argv
      .find((arg) => arg.startsWith(BUILD_ARGUMENT))
      ?.slice(BUILD_ARGUMENT.length)
      .split(" ") ?? [];
  return version === undefined || build === undefined || rest.length > 0
    ? null
    : { version, build };
}
