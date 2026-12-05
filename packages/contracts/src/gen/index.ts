// The contracts generator that scripts/generated.ts registers for `pnpm gen` and the freshness
// step of `pnpm verify`. It refuses to render a registry that fails the registry check.
import { checkRegistry } from "../check.ts";
import type { AnyEntry } from "../define.ts";
import { registry } from "../registry.ts";
import { renderArtefacts } from "./artefacts.ts";

/** The shape scripts/generated.ts expects. Contracts depend on nothing in the repository. */
export interface ContractsGenerator {
  readonly name: string;
  readonly dir: string;
  render(): Promise<ReadonlyMap<string, string>>;
}

export const CONTRACTS_DIR = "packages/contracts/generated";

/** `mcpServerKey` is the MCP server key, which starts no tool name. */
export function contractsGenerator(
  mcpServerKey: string,
  entries: readonly AnyEntry[] = registry,
): ContractsGenerator {
  return {
    name: "contracts",
    dir: CONTRACTS_DIR,
    // A throw inside the executor becomes a rejection, which `pnpm verify` reports as a failed step.
    render: () =>
      new Promise<ReadonlyMap<string, string>>((resolve) => {
        const problems = checkRegistry(entries, { serverKey: mcpServerKey });
        if (problems.length > 0) {
          throw new Error(`the registry check failed:\n  ${problems.join("\n  ")}`);
        }
        resolve(renderArtefacts(entries));
      }),
  };
}
