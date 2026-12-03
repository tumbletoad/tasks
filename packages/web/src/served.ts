// The build of the service that served this page, as the service stamped it in the page's meta
// tags (`__TTASKS_BUILD__` and `__TTASKS_VERSION__`). A dev build serves the placeholders: then
// there is none.

const stamp = (name: string): string => {
  const value = document.querySelector(`meta[name="${name}"]`)?.getAttribute("content") ?? "";
  return /^[A-Za-z0-9._-]{1,64}$/.test(value) && !value.startsWith("__") ? value : "";
};

/** The build label, sent back as the build header; "" from a dev build. */
export const servedBuild = (): string => stamp("app-build");

/** The page's version and build, or null from a dev build. */
export function pageBuild(): { readonly version: string; readonly build: string } | null {
  const build = servedBuild();
  const version = stamp("app-version");
  return build === "" || version === "" ? null : { version, build };
}
