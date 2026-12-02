// A home's access through the service's agent-home rows (hub/agent-homes.ts): the command line
// asks for them over its connection, the page in the service itself, with the same two verbs.
import { AppError } from "@ttasks/contracts";
import { GrantRefused, samePath, type Access } from "./agents.ts";

/** One of the service's `setup/*` verbs. It throws an AppError when the service refuses. */
export type RowCall = (
  method: "setup/home_grant" | "setup/home_revoke" | "setup/homes",
  params: Record<string, unknown>,
) => Promise<Record<string, unknown>>;

/**
 * A home's access as the service's rows: given with `setup/home_grant`, taken back with
 * `setup/home_revoke`, read with `setup/homes`.
 */
export function rowAccess(call: RowCall): Access {
  return {
    async grant(home, space) {
      let granted: Record<string, unknown>;
      try {
        granted = await call("setup/home_grant", {
          app: home.app,
          home: home.home,
          instance: home.instance,
          account: home.account,
          hosts: home.hosts,
          space,
        });
      } catch (error) {
        const taken = error instanceof AppError && error.data["reason"] === "instance_taken";
        throw new GrantRefused(taken ? "instance_taken" : "grant_failed");
      }
      const grant = (granted["grant"] as { grant?: unknown } | undefined)?.grant;
      if (typeof grant !== "string") throw new GrantRefused("grant_failed");
      return grant;
    },
    async revoke(home) {
      await call("setup/home_revoke", { app: home.app, home: home.home });
    },
    async read(home) {
      const listed = (await call("setup/homes", {}))["homes"];
      const rows = Array.isArray(listed) ? (listed as Record<string, unknown>[]) : [];
      const row = rows.find(
        (r) =>
          r["app"] === home.app &&
          typeof r["home"] === "string" &&
          samePath(process.platform, r["home"], home.home),
      );
      return typeof row?.["grant"] === "string" ? { grant: row["grant"] } : null;
    },
  };
}

/**
 * The uninstall's access: a revoke with no service to answer counts as done, so the entry still
 * goes. Its row stays, and gives nothing while no service runs; the next setup keeps or renews it.
 * A service that answers and refuses still stops the home.
 */
export function revokeWithoutService(access: Access): Access {
  return {
    ...access,
    async revoke(home) {
      try {
        await access.revoke(home);
      } catch (error) {
        if (!(error instanceof AppError && error.code === "service_unavailable")) throw error;
      }
    },
  };
}
