// Settings > About's answer (contracts/about.ts): the build this service runs, the Agent Monitor's,
// the platform, where the program, the data and the backups are, with the home folder as `~`, and
// the links to the licence and the website.
import { posix, win32 } from "node:path";
import { RELEASE_REPOSITORY, WEBSITE } from "@ttasks/brand";
import type { AboutView } from "@ttasks/contracts/about";

const LINKS: AboutView["links"] = {
  licence: `https://github.com/${RELEASE_REPOSITORY}/blob/main/LICENSE`,
  website: `https://${WEBSITE}`,
};

const OS_NAMES: Partial<Record<NodeJS.Platform, string>> = {
  win32: "Windows",
  darwin: "macOS",
  linux: "Linux",
};

/** `path` with `home` written `~`, in the platform's own separators; another path as it is. */
export function underHome(path: string, home: string | undefined, platform: NodeJS.Platform) {
  if (home === undefined) return path;
  const p = platform === "win32" ? win32 : posix;
  const inside = p.relative(home, path);
  if (inside === "") return "~";
  if (inside.startsWith("..") || p.isAbsolute(inside)) return path;
  return `~${p.sep}${inside}`;
}

/** The operating system by name, its release and the processor: "Linux 6.8.0 x64". */
export const platformText = (platform: NodeJS.Platform, release: string, arch: string): string =>
  `${OS_NAMES[platform] ?? platform} ${release} ${arch}`;

export interface AboutFacts {
  readonly service: AboutView["service"];
  readonly platform: NodeJS.Platform;
  readonly release: string;
  readonly arch: string;
  readonly home: string | undefined;
  readonly places: AboutView["places"];
}

export function aboutView(facts: AboutFacts, monitor: AboutView["monitor"]): AboutView {
  const here = (path: string) => underHome(path, facts.home, facts.platform);
  return {
    service: { version: facts.service.version, build: facts.service.build },
    platform: platformText(facts.platform, facts.release, facts.arch),
    monitor,
    places: {
      program: here(facts.places.program),
      data: here(facts.places.data),
      backups: here(facts.places.backups),
    },
    links: LINKS,
  };
}
