// What Settings > About says of the parts of TTasks that run, apart from how it shows them: each
// part's version as a fact, which part runs another build than the service, and the details Copy
// details puts on the clipboard. The details are the versions as the page shows them, nothing
// more: no path, no name of a space, a project or a person, and no token.
import type { AboutBuild, AboutView } from "@ttasks/contracts/about";
import type { MonitorBuild } from "@ttasks/contracts/monitor";
import type { Translate } from "../i18n/intl.tsx";

/** The window's build; "browser" when the page is in a browser tab, null when the window did not say. */
export type WindowBuild = AboutBuild | "browser" | null;

/** One line of About: a name and its value. `machine` marks a fact about this computer. */
export interface Fact {
  readonly name: string;
  readonly value: string;
  readonly machine?: boolean;
}

/** What About knows of the service: its answer, that it did not answer, or that it runs a newer build. */
export type ServiceSaid = AboutView | "unreachable" | "newer";

/** Whether the window runs another build than the service: then it should be started again. */
export const windowDiffers = (window: WindowBuild, service: AboutBuild): window is AboutBuild =>
  window !== null &&
  window !== "browser" &&
  (window.version !== service.version || window.build !== service.build);

const buildText = (t: Translate, build: AboutBuild | MonitorBuild): string =>
  build.build === null
    ? build.version
    : t("about.build", { version: build.version, build: build.build });

function monitorText(t: Translate, monitor: AboutView["monitor"]): string {
  if (monitor.fits) return buildText(t, monitor.build);
  const problem = monitor.problem;
  const why = t("about.monitorWhy", {
    why:
      problem.kind === "not_installed"
        ? problem.reason
        : problem.kind === "does_not_fit"
          ? problem.monitor
          : "failed",
  });
  const found = problem.kind === "does_not_fit" ? problem.found : null;
  return found === null ? why : `${buildText(t, found)} · ${why}`;
}

/** Each part's version, then the platform, as About lists them. */
export function versionFacts(
  t: Translate,
  parts: {
    readonly service: ServiceSaid;
    readonly page: AboutBuild | null;
    readonly window: WindowBuild;
  },
): readonly Fact[] {
  const { service, page, window } = parts;
  const facts: Fact[] = [
    {
      name: t("about.service"),
      value:
        service === "newer"
          ? t("about.newer")
          : service === "unreachable"
            ? t("about.unreachable")
            : buildText(t, service.service),
    },
    { name: t("about.page"), value: page === null ? t("about.unknown") : buildText(t, page) },
    {
      name: t("about.window"),
      value:
        window === "browser"
          ? t("about.browser")
          : window === null
            ? t("about.unknown")
            : buildText(t, window),
    },
  ];
  if (typeof service === "object") {
    facts.push(
      { name: t("about.monitor"), value: monitorText(t, service.monitor) },
      { name: t("about.system"), value: service.platform, machine: true },
    );
  }
  return facts;
}

/** The details a person pastes into a report: one fact a line. */
export const detailsText = (facts: readonly Fact[]): string =>
  `${facts.map((fact) => `${fact.name}: ${fact.value}`).join("\n")}\n`;
