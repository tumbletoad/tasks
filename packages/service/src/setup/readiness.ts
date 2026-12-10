import {
  envValue,
  instanceHome,
  instanceReadiness,
  type Instance,
  type Readiness,
} from "@ttasks/launch";
import { samePath, type HomeView, type SetupInput } from "./agents.ts";

const TARGET = { "claude-code": "claude-cli", codex: "codex-cli" } as const;

/**
 * Whether a home was found by its folder's name alone (`.codex-backup`): no settings file of the
 * app is in it, the person's environment does not select it, and nothing else says an app uses it.
 */
export function foundByName(input: SetupInput, view: HomeView): boolean {
  const { platform, detection } = input;
  const { home } = view;
  const selected = envValue(input.env, home.variable, platform);
  return (
    home.proposed === true &&
    (selected === undefined || !samePath(platform, selected, home.home)) &&
    view.state === "not_registered" &&
    view.sha256 === null &&
    home.hosts.length === 0 &&
    detection.homes.some(
      (h) => h.source === "home" && h.suffix !== "" && samePath(platform, h.path, home.home),
    ) &&
    !detection.proposals.some(
      (p) =>
        p.source === "wrapper" &&
        p.configHome !== undefined &&
        samePath(platform, p.configHome, home.home),
    )
  );
}

/**
 * Each home's readiness (instanceReadiness), in order: the program machine.toml's instance for
 * the home runs, else the one detection found for it. Undefined for no home, an app without a
 * sign-in to ask about, or a home found by its name alone that no instance names: the app writes
 * into the home it starts in (Codex its `tmp` folder, even for `--version`), and nobody chose that
 * one. The status commands run side by side.
 */
export function homesReadiness(
  input: SetupInput,
  views: readonly (HomeView | undefined)[],
): Promise<(Readiness | undefined)[]> {
  const { platform, userHome } = input;
  return Promise.all(
    views.map(async (view) => {
      if (view === undefined) return undefined;
      const { home } = view;
      if (home.app !== "claude-code" && home.app !== "codex") return undefined;
      const target = TARGET[home.app];
      const owner = input.instances.find(
        (i) =>
          i.enabled &&
          i.target === target &&
          samePath(platform, instanceHome(i, userHome, platform)?.path ?? "", home.home),
      );
      if (owner === undefined && foundByName(input, view)) return undefined;
      const found = input.detection.proposals.find(
        (p) =>
          p.target === target &&
          p.configHome !== undefined &&
          samePath(platform, p.configHome, home.home),
      );
      const program: Pick<Instance, "target" | "exec" | "argsPrefix" | "env" | "configHome"> =
        owner ?? {
          target,
          exec: found?.exec,
          argsPrefix: found?.argsPrefix ?? [],
          env: found?.env ?? {},
          configHome: home.home,
        };
      return instanceReadiness(program, {
        platform,
        base: input.env,
        baseKind: input.envKind ?? "user",
        home: userHome,
        ...(input.readinessMs === undefined ? {} : { timeoutMs: input.readinessMs }),
      });
    }),
  );
}
