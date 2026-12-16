// The machine's default space: Make default over the
// UI's HTTP route and `space/use` over the socket write `[service] default_space` to machine.toml,
// and the default decides only what a new tab (a feed subscription that names no space) and an
// unbound call of the person use. A tab that names its space, and an agent's CLI, never get it.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { post } from "./http-client.ts";
import { httpWorld, openFeed, signIn, type HttpWorld } from "./http-world.ts";
import { configOf } from "./harness.ts";
import { bridgeContext, openMcp, RawMcp, textOf } from "./mcp-helpers.ts";
import { classSession, errorOf } from "./ops-helpers.ts";

const SLOW = { timeout: 240_000 };
const worlds: HttpWorld[] = [];
afterEach(async () => {
  for (const w of worlds.splice(0)) await w.close();
});

/** machine.toml's text, or "" while the file does not exist. */
function machineToml(world: HttpWorld): string {
  const file = join(configOf(world.home), "machine.toml");
  return existsSync(file) ? readFileSync(file, "utf8") : "";
}

interface Listed {
  readonly spaces: { id: string; name: string; state: string }[];
  readonly default: string | null;
}

describe("[A2.3.1.default-space] Make default and the machine's default space", () => {
  test(
    "Make default writes machine.toml; a new tab and an unbound call of the person use it, nothing else does",
    SLOW,
    async () => {
      const world = await httpWorld("default-space");
      worlds.push(world);
      const user = await world.user();
      const created = (await user.call(
        "space/create",
        { name: "Studio", path: join(world.root, "s", "studio"), ref_prefix: "S" },
        { timeoutMs: 120_000 },
      )) as { space: { id: string } };
      const studio = created.space.id;
      const { token } = await signIn(world);
      const port = world.port();
      const list = async (): Promise<Listed> => {
        const reply = await post(port, "/api/v1/space/list", {}, { token });
        expect(reply.status).toBe(200);
        return (JSON.parse(reply.body) as { result: Listed }).result;
      };

      const before = await list();
      expect(before.spaces.map((s) => s.name).sort()).toEqual(["Mira", "Studio"]);
      const mira = before.spaces.find((s) => s.name === "Mira")?.id ?? "";
      // The second space kept the person's first one the default.
      expect(before.default).toBe(mira);
      const addUnbound = (session: typeof user, n: number) =>
        session.call(
          "op/call",
          {
            op: "task.add",
            input: {
              tasks: [{ title: `Unbound ${String(n)}` }],
              request_id: `default-space-unbound-${String(n).padStart(2, "0")}`,
            },
          },
          { timeoutMs: 60_000 },
        );
      const first = (await addUnbound(user, 1)) as { tasks: { ref: string }[] };
      expect(first.tasks[0]?.ref).toMatch(/^M-\d+$/);

      // A page without a token, a body that is not a space ID, a space this machine lacks.
      expect((await post(port, "/api/v1/space/default", { space: studio })).status).toBe(401);
      const bad = await post(port, "/api/v1/space/default", { space: "Studio" }, { token });
      expect(bad.status).toBe(400);
      const unknown = await post(
        port,
        "/api/v1/space/default",
        { space: "sp_0123456789abcdefghjkmnpqrs" },
        { token },
      );
      expect(unknown.status).toBe(404);
      expect(machineToml(world)).toContain(`default_space = "${mira}"`);

      // Make default: written to machine.toml, named by the list.
      const made = await post(port, "/api/v1/space/default", { space: studio }, { token });
      expect(made.status).toBe(200);
      expect(JSON.parse(made.body)).toEqual({ result: { default: studio } });
      expect(machineToml(world)).toMatch(
        new RegExp(`\\[service\\]\\s*\\ndefault_space = "${studio}"`),
      );
      expect((await list()).default).toBe(studio);
      const listed = (await user.call("space/list", {}, { timeoutMs: 60_000 })) as {
        default: string;
      };
      expect(listed.default).toBe(studio);

      // An unbound call of the person now lands in the default space; an agent's never does.
      const added = (await addUnbound(user, 2)) as { tasks: { ref: string }[] };
      expect(added.tasks[0]?.ref).toMatch(/^S-\d+$/);
      const agent = await classSession(world.home, world.service.endpoint.path, "cli-agent", {
        CLAUDECODE: "1",
      });
      try {
        // With two open it names neither by default, and says how to name each.
        const unnamed = errorOf(await addUnbound(agent, 3).catch((e: unknown) => e));
        expect(unnamed.code).toBe("invalid_input");
        expect(unnamed.hint).toBe("Pass one of: --space Mira, --space Studio.");
        // Only the user changes the default.
        const refused = await agent.call("space/use", { space: mira }).catch((e: unknown) => e);
        expect(errorOf(refused).code).toBe("forbidden");
      } finally {
        agent.close();
      }

      // A new tab (no space named) gets the default; a tab that names its space keeps it.
      const fresh = await openFeed(port, token);
      fresh.send({ type: "subscribe" });
      const opened = await fresh.next((m) => m["type"] === "snapshot");
      expect((opened["space"] as { id: string }).id).toBe(studio);
      const named = await openFeed(port, token);
      named.send({ type: "subscribe", space: mira });
      const kept = await named.next((m) => m["type"] === "snapshot");
      expect((kept["space"] as { id: string }).id).toBe(mira);
      fresh.ws.close();
      named.ws.close();

      // `ttasks space use` sets it back, the same way.
      expect(await user.call("space/use", { space: mira }, { timeoutMs: 60_000 })).toEqual({
        default: mira,
      });
      expect((await list()).default).toBe(mira);

      // After a restart the default is read from machine.toml, and both spaces, which
      // `space/create` recorded in [[spaces]], open again: an unbound call lands in the default.
      expect(await user.call("space/use", { space: studio }, { timeoutMs: 60_000 })).toEqual({
        default: studio,
      });
      await world.restart();
      await world.service.spacesSettled;
      const again = await world.user();
      const { token: token2 } = await signIn(world);
      const relisted = (
        JSON.parse(
          (await post(world.port(), "/api/v1/space/list", {}, { token: token2 })).body,
        ) as {
          result: Listed;
        }
      ).result;
      expect(relisted.default).toBe(studio);
      expect(relisted.spaces.map((s) => s.name).sort()).toEqual(["Mira", "Studio"]);
      const landed = (await addUnbound(again, 4)) as { tasks: { ref: string }[] };
      expect(landed.tasks[0]?.ref).toMatch(/^S-\d+$/);

      // A default that is set but not served (closed now) is space_unavailable for an unbound
      // call and a new tab, never another space.
      await again.call(
        "space/close",
        { space: join(world.root, "s", "studio") },
        { timeoutMs: 60_000 },
      );
      expect(errorOf(await addUnbound(again, 5).catch((e: unknown) => e)).code).toBe(
        "space_unavailable",
      );
      const orphan = await openFeed(world.port(), token2);
      orphan.send({ type: "subscribe" });
      expect(await orphan.next((m) => m["type"] === "error")).toEqual({
        type: "error",
        code: "space_unavailable",
      });
      orphan.ws.close();
    },
  );

  test(
    "the person's first own space becomes the default when a second space comes, beside the tutorial too; a space that comes with the app never does by itself",
    SLOW,
    async () => {
      const world = await httpWorld("first-own", {}, { space: false });
      worlds.push(world);
      const { token } = await signIn(world);
      const page = async (path: string, body: unknown): Promise<unknown> => {
        const reply = await post(world.port(), path, body, { token });
        expect(reply.status, path).toBe(200);
        return (JSON.parse(reply.body) as { result: unknown }).result;
      };
      const listed = async () => (await page("/api/v1/space/list", {})) as Listed;
      // The tutorial alone: no default.
      await page("/api/v1/space/tutorial", {});
      expect((await listed()).default).toBeNull();
      // The person's first own space beside it: that one.
      const user = await world.user();
      const create = async (name: string, prefix: string) =>
        (
          (await user.call(
            "space/create",
            { name, path: join(world.root, "s", name.toLowerCase()), ref_prefix: prefix },
            { timeoutMs: 120_000 },
          )) as { space: { id: string } }
        ).space.id;
      const work = await create("Work", "W");
      expect((await listed()).default).toBe(work);
      // A second own space leaves the person's choice as it is.
      await create("Home", "H");
      expect((await listed()).default).toBe(work);
    },
  );

  test(
    "several spaces and no default: the service's start makes the first own one it finds the default before an agent connects, and forgetting the default moves it to the next",
    SLOW,
    async () => {
      const world = await httpWorld("start-own", {}, { space: false });
      worlds.push(world);
      const { token } = await signIn(world);
      const user = await world.user();
      await post(world.port(), "/api/v1/space/tutorial", {}, { token });
      const folder = (name: string) => join(world.root, "s", name.toLowerCase());
      const create = async (name: string, prefix: string) =>
        (
          (await user.call(
            "space/create",
            { name, path: folder(name), ref_prefix: prefix },
            { timeoutMs: 120_000 },
          )) as { space: { id: string } }
        ).space.id;
      await create("Gone", "G");
      const work = await create("Work", "W");
      const home = await create("Home", "H");
      // A computer whose spaces are older than the rule: no default. The first space's folder was
      // moved away.
      await world.stop();
      const file = join(configOf(world.home), "machine.toml");
      const chosen = /^default_space = .*\n/mu;
      expect(machineToml(world)).toMatch(chosen);
      writeFileSync(file, machineToml(world).replace(chosen, ""), { mode: 0o600 });
      rmSync(folder("Gone"), { recursive: true });
      await world.restart();

      const agent = await openMcp(
        world.home,
        world.service.endpoint.path,
        bridgeContext({ instance: null, app: null }),
      );
      try {
        expect(agent.bound.binding).toEqual({ space: work, state: "unbound" });
        expect(machineToml(world)).toContain(`default_space = "${work}"`);
        await world.service.spacesSettled;
        const mcp = new RawMcp(agent);
        await mcp.initialize();
        const reply = await mcp.request("tools/call", { name: "status", arguments: {} });
        expect(textOf(reply.message["result"])).not.toMatch(/^error /u);
      } finally {
        agent.close();
      }

      const again = await world.user();
      await again.call("space/close", { space: work }, { timeoutMs: 60_000 });
      const named = async () =>
        ((await again.call("space/list", {}, { timeoutMs: 60_000 })) as Listed).default;
      expect(await named()).toBe(work);
      await again.call("space/forget", { space: work }, { timeoutMs: 60_000 });
      expect(await named()).toBe(home);
    },
  );
});
