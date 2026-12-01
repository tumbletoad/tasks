// What a person reads when machine.toml stops the service: on stderr when it refuses to start, and
// in `ttasks doctor`. The log gets codes only (service.ts).
import { PRODUCT_NAME } from "@ttasks/brand";
import type { ConfigProblem } from "@ttasks/launch";
import { unsafeMessage, type Person } from "../hub/permissions.ts";
import {
  fatalProblems,
  MACHINE_TOML,
  type LoadedMachineConfig,
  type UnsafeConfig,
} from "./machine-toml.ts";

/**
 * Whether machine.toml stops the service from starting, and the words a person reads: the
 * service's own check at its start, and an update's trial before the switch.
 */
export function configStop(
  loaded: LoadedMachineConfig,
):
  | { readonly reason: "unsafe_permissions" | "invalid_config"; readonly message: string }
  | undefined {
  if (loaded.unsafe !== undefined) {
    return { reason: "unsafe_permissions", message: unsafeConfigMessage(loaded.unsafe) };
  }
  const fatal = fatalProblems(loaded.problems);
  return fatal.length > 0 ? { reason: "invalid_config", message: configRefusal(fatal) } : undefined;
}

/**
 * The line a person reads when machine.toml stops the start: each fatal problem's key and code (a
 * syntax error's line and column), never a value. At most five are named.
 */
export function configRefusal(problems: readonly ConfigProblem[]): string {
  const named = problems.slice(0, 5).map((p) => {
    if (p.key === "" && p.line !== undefined) {
      return `${p.code} at line ${String(p.line)}, column ${String(p.column ?? 0)}`;
    }
    return p.key === "" ? p.code : `${p.key} (${p.code})`;
  });
  const more =
    problems.length > named.length ? `, and ${String(problems.length - named.length)} more` : "";
  return `${PRODUCT_NAME}'s ${MACHINE_TOML} has a problem the service cannot start with: ${named.join(", ")}${more}.`;
}

/**
 * The line a person reads when machine.toml or its folder fails the rule (another user could change
 * it, it is a link, or its owner lacks access): which one, what is wrong, why that matters, and the
 * one command that fixes both (A2 3.2.2 rule 5, permissions.ts). It names paths, so it goes to
 * stderr and doctor only, never to the log. `person`: whose rule judged it, this process's by default.
 */
export function unsafeConfigMessage(found: UnsafeConfig, user?: string, person?: Person): string {
  const file = `${PRODUCT_NAME}'s ${MACHINE_TOML}`;
  return unsafeMessage(
    found.map((part) => ({
      name: part.what === "folder" ? `${PRODUCT_NAME}'s configuration folder` : file,
      facts: part.facts,
      problem: part.problem,
      ...(part.hides === true ? { hides: file } : {}),
    })),
    `${PRODUCT_NAME} uses ${MACHINE_TOML} only when no one else can change it, because it names commands ${PRODUCT_NAME} runs as you, so the service does not start`,
    user,
    person,
  );
}
