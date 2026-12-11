// The agent homes TTasks knows, given to TTAM Core with `--home`, so each account stands on the
// Agents page with its plan usage under the name Settings gives its home. TTAM's labels take only
// ASCII letters, digits, dots, underscores and hyphens, so each home gets a label of TTasks's own
// and the name comes back by it (lines.ts).
import type { MonitorProvider } from "@ttasks/contracts/monitor";

/** A home of Claude Code or Codex as Settings > Agent apps lists it. */
export interface KnownHome {
  readonly app: "claude-code" | "codex";
  readonly path: string;
  readonly name: string;
}

/** The agent apps whose homes TTAM reads, by its provider ID. */
const PROVIDER: Readonly<Record<KnownHome["app"], MonitorProvider>> = {
  "claude-code": "claude",
  codex: "codex",
};

/** TTAM collects at most this many homes of one provider. */
const HOMES_MAX = 32;

export interface GivenHomes {
  readonly args: readonly string[];
  /** The name of each home given, by `<provider>:<label>`. */
  readonly names: ReadonlyMap<string, string>;
}

/** The `--home` arguments for `homes`, at most HOMES_MAX of each provider, and their names. */
export function givenHomes(homes: readonly KnownHome[]): GivenHomes {
  const args: string[] = [];
  const names = new Map<string, string>();
  const counts = new Map<MonitorProvider, number>();
  for (const home of homes) {
    const provider = PROVIDER[home.app];
    if (home.path === "") continue;
    const count = (counts.get(provider) ?? 0) + 1;
    if (count > HOMES_MAX) continue;
    counts.set(provider, count);
    const label = `ttasks-${String(count)}`;
    args.push(`--home=${provider}:${label}=${home.path}`);
    names.set(`${provider}:${label}`, home.name);
  }
  return { args, names };
}
