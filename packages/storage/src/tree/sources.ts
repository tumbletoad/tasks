// The tree's commands for sources and links. A source is something from outside (a mail, a ticket,
// a document) on one node; a link points from a node to a page or a source. A source's key is its
// own column, and one live source holds it: a source added again with a key the space holds is
// linked where it was asked for, never made twice.
//
// A node holds a source through a link a capture or an added source made (`links.origin`), the
// node the source is on too. A capture of a source's key finds the tasks that hold it
// (commands.ts, `tasks.add`); a link made by hand (`link.add`) is only a link and never matches.
// Detached, a node's link is removed and captures stop finding it; put back, it holds again.
import type { Row } from "../driver.ts";
import { isId, type Id } from "../ids.ts";
import { alreadyThere } from "../write/pages.ts";
import { positionBetween } from "../write/positions.ts";
import { sourceDiffers } from "../write/dedupe.ts";
import { sourceFields, type Fields } from "../write/request.ts";
import {
  BRIEF,
  findNode,
  findPage,
  KEY,
  NOTE,
  otherHolders,
  problem,
  read,
  refText,
  required,
  str,
  taskByKey,
  type Check,
  type Input,
} from "./commands.ts";
import type { Command, Tx } from "./tx.ts";

type Run = Command["run"];

const SQL = {
  /** A source, with whether what holds it lives: one under a task in the Trash is hidden. */
  source:
    "SELECT s.*, o.deleted_at IS NULL AS shown FROM sources s JOIN nodes o ON o.id = s.owner_id " +
    "WHERE s.id = $id OR s.ref = $ref",
  liveKey: "SELECT * FROM sources WHERE source_key = $key AND deleted_at IS NULL",
  node: "SELECT deleted_at FROM nodes WHERE id = $id",
  link: "SELECT * FROM links WHERE owner_id = $owner AND target_id = $target",
  byId: "SELECT * FROM sources WHERE id = $id",
  lifecycle: "SELECT lifecycle FROM tasks WHERE id = $id",
  lastLink: "SELECT max(position) AS p FROM links WHERE owner_id = $owner",
  kind: "SELECT kind FROM nodes WHERE id = $id",
  /** The other nodes that hold or link to a source: a task by its key, a project by a link. */
  holders:
    "SELECT count(DISTINCT owner_id) AS n FROM links WHERE target_id = $id AND removed_at IS NULL " +
    "AND owner_id <> $home",
} as const;

/** A source by its reference or ID while what holds it lives, or undefined. */
export function findSource(tx: Tx, key: unknown): Row | undefined {
  if (typeof key !== "string") return undefined;
  const match = /^([A-Z]{1,6})-([1-9][0-9]{0,9})$/u.exec(key);
  const ref = match !== null && match[1] === tx.space.refPrefix ? Number(match[2]) : -1;
  const row = tx.get(SQL.source, { id: key, ref });
  return row?.["shown"] === 1 ? row : undefined;
}

function liveNode(tx: Tx, key: unknown, field: string): Row {
  const found = findNode(tx, key);
  if (found === undefined) return problem("NOT_FOUND", "The space has nothing of that name", field);
  if (found["deleted_at"] !== null) problem("DELETED", "That task is in the Trash", field);
  return found;
}

const sourceAnswer = (tx: Tx, source: Row, status?: string) => ({
  ...(status === undefined ? {} : { status }),
  source: { id: source["id"], ref: refText(tx, source["ref"]) },
});

/**
 * The other open tasks that hold a keyed source with open task `owner`, by reference: a capture
 * of the key asks between them.
 */
function sharedWith(tx: Tx, owner: string, source: Row): { shared_with?: string[] } {
  if (source["source_key"] === null) return {};
  if (tx.get(SQL.lifecycle, { id: owner })?.["lifecycle"] !== "active") return {};
  const refs = otherHolders(tx, String(source["id"]), owner).map((holder) =>
    refText(tx, holder["ref"]),
  );
  return refs.length === 0 ? {} : { shared_with: refs };
}

/**
 * A source on a node, which holds it from then on. One whose key the space holds already is held
 * there too, not made twice: its link made, or brought back. A task takes it back at `version`, the
 * link's as read; a project or the space files it as a link is made, against no base, and becomes
 * its home while its home is a task in the Trash, so it shows where it was filed. That task keeps
 * its link, and its Restore finds the source.
 */
const sourceAdd: Run = (tx, input) => {
  const owner = String(liveNode(tx, input["on"], "on")["id"]);
  const given = input["source"] as Input;
  const key = str(given, "key");
  const held = key === undefined ? undefined : tx.get(SQL.liveKey, { key });
  if (held !== undefined) {
    // Also a source whose task is in the Trash: the key is its, and a new capture links to it.
    const id = String(held["id"]);
    const task = isId(owner, "t");
    const version = input["version"];
    const based = !task ? false : typeof version === "number" ? { version } : true;
    const home = tx.get(SQL.node, { id: String(held["owner_id"]) });
    if (!task && home !== undefined && home["deleted_at"] !== null) {
      tx.set("sources", id, owner, { owner }, false);
    }
    const differs = sourceDiffers({ ...held, ref: held["outside_ref"] }, given);
    name(tx, "source", id, "existing");
    return {
      ...sourceAnswer(tx, held, "exists"),
      ...linkTo(tx, owner, id, true, based),
      ...(differs.length === 0 ? {} : { differs }),
      ...sharedWith(tx, owner, held),
    };
  }
  const id = tx.newId("s");
  const ref = tx.ref();
  tx.create(
    "sources",
    {
      id,
      ref,
      owner_id: owner,
      kind: str(given, "kind") ?? "other",
      title: str(given, "title") ?? "",
      brief: str(input, "brief") ?? "",
      body: str(input, "body") ?? "",
      url: str(given, "url") ?? null,
      who: str(given, "who") ?? null,
      outside_ref: str(given, "ref") ?? null,
      at: typeof given["at"] === "number" ? given["at"] : null,
      source_key: key ?? null,
      created_at: tx.at,
      created_by: tx.author,
    },
    owner,
  );
  name(tx, "source", id, "created");
  return {
    status: "created",
    source: { id, ref: refText(tx, ref) },
    ...linkTo(tx, owner, id, true),
  };
};

/**
 * A node lets go of a source it holds, or takes it back, against a base or the link's `version`
 * as today's link is; one already so changes nothing. An open task takes a source back only while
 * no other open task holds it: a key has one open holder, and captures of it go there.
 */
const sourceHeld =
  (hold: boolean): Run =>
  (tx, input) => {
    const owner = String(liveNode(tx, input["on"], "on")["id"]);
    const source = tx.get(SQL.byId, { id: String(input["source"]) });
    const link =
      source === undefined || source["deleted_at"] !== null
        ? undefined
        : tx.get(SQL.link, { owner, target: String(source["id"]) });
    if (source === undefined || link === undefined || link["origin"] !== 1) {
      return problem("NOT_FOUND", "The task has no link to this source", "source");
    }
    if (alreadyThere(link["removed_at"] !== null, hold)) return sourceAnswer(tx, source);
    const target = String(source["id"]);
    const open = tx.get(SQL.lifecycle, { id: owner })?.["lifecycle"] === "active";
    if (hold && source["source_key"] !== null && open) {
      const holders = otherHolders(tx, target, owner);
      for (const holder of holders) {
        if (holder["created_seq"] === tx.seq) {
          problem(
            "INVALID_TRANSITION",
            "Another task of the request holds the source's key",
            "source",
          );
        }
        tx.clash("links", String(holder["id"]), String(holder["owner_id"]), "removed");
      }
      if (holders.length > 0) return sourceAnswer(tx, source);
    }
    const version = input["version"];
    tx.set(
      "links",
      String(link["id"]),
      owner,
      { removed: hold ? null : tx.at },
      typeof version === "number" ? { version } : true,
    );
    return sourceAnswer(tx, source);
  };

/** A source that is shown; a removed one too when `removed`. */
function liveSource(tx: Tx, key: unknown, removed = false): Row {
  const source =
    findSource(tx, key) ?? problem("NOT_FOUND", "The space has no source there", "source");
  if (source["deleted_at"] !== null && !removed) {
    problem("DELETED", "The source was removed", "source");
  }
  return source;
}

/**
 * A source moves to another node; its change rows belong to where it goes. Like a page's move, it
 * says where the source goes, whatever else changed: held to no base. A task it goes to holds it,
 * so a capture of its key finds that task. A project or the space it was filed on lets go of it; a
 * task keeps holding it, so a capture of its key still finds the task.
 */
const sourceMove: Run = (tx, input) => {
  const source = liveSource(tx, input["source"]);
  const id = String(source["id"]);
  const from = String(source["owner_id"]);
  const to = String(liveNode(tx, input["on"], "on")["id"]);
  if (from !== to) {
    tx.set("sources", id, to, { owner: to }, false);
    const held = isId(from, "t") ? undefined : tx.get(SQL.link, { owner: from, target: id });
    if (held !== undefined && held["removed_at"] === null) {
      tx.set("links", String(held["id"]), from, { removed: tx.at }, false);
    }
    if (isId(to, "t")) linkTo(tx, to, id, true, false);
  }
  name(tx, "source", String(source["id"]));
  return sourceAnswer(tx, source);
};

/**
 * A source removed, or put back, against a base as today's link is (`source.unlink`); one already
 * there changes nothing. Removed from `on`, where the person saw it, only while it still lies
 * there, on a project or the space, and no other node holds it, a task by its key or a project by a
 * link: one removal never takes it from somewhere else, nor from a task, which lets go of it
 * itself. Put back only while no other live source holds its key.
 */
const sourceGone =
  (gone: boolean): Run =>
  (tx, input) => {
    const source = liveSource(tx, input["source"], true);
    name(tx, "source", String(source["id"]));
    if (alreadyThere(source["deleted_at"] !== null, !gone)) return sourceAnswer(tx, source);
    if (gone) {
      const home = String(source["owner_id"]);
      if (String(liveNode(tx, input["on"], "on")["id"]) !== home) {
        problem("INVALID_TRANSITION", "The source moved: it no longer lies here", "on");
      }
      const kind = tx.get(SQL.kind, { id: home })?.["kind"];
      if (kind === "task" || kind === "routine") {
        problem(
          "INVALID_TRANSITION",
          "A source on a task is taken off on its card, or with update_task remove_sources",
          "source",
        );
      }
      const held = Number(
        tx.get(SQL.holders, { id: String(source["id"]), home: String(source["owner_id"]) })?.[
          "n"
        ] ?? 0,
      );
      if (held > 0) {
        const places = held === 1 ? "1 other place holds" : `${String(held)} other places hold`;
        problem("INVALID_TRANSITION", `${places} this source: take it off there first`, "source");
      }
    }
    const key = source["source_key"];
    if (!gone && typeof key === "string" && tx.get(SQL.liveKey, { key }) !== undefined) {
      problem("INVALID_TRANSITION", "Another source holds its key now", "source");
    }
    const id = String(source["id"]);
    tx.set("sources", id, String(source["owner_id"]), { deleted: gone ? tx.at : null });
    return sourceAnswer(tx, source);
  };

/** A page or a source a link may point at; a new link, only at one that is shown. */
function target(tx: Tx, key: unknown, adding: boolean): Row {
  const found =
    findPage(tx, key) ??
    findSource(tx, key) ??
    problem("NOT_FOUND", "A link points at a page or a source of the space", "target");
  if (adding && found["deleted_at"] !== null) problem("DELETED", "It is in the Trash", "target");
  return found;
}

/** A link from a node to a page or a source; one removed before comes back, held to no base. */
const linkAdd: Run = (tx, input) => {
  const made = linkTo(
    tx,
    String(liveNode(tx, input["on"], "on")["id"]),
    String(target(tx, input["target"], true)["id"]),
    false,
    false,
  );
  name(tx, "link", String(made.link.id));
  return made;
};

/** Names a row in the result of the request's own command; a command another calls names none. */
function name(tx: Tx, entity: "source" | "link", id: string, status?: "created" | "existing") {
  if (!tx.nested) tx.named.push({ entity, id, ...(status === undefined ? {} : { status }) });
}

/**
 * The link from `owner` to `to`, made or brought back. `origin`: the node holds the source, as a
 * capture or an added source says; a link there already keeps what it is.
 */
function linkTo(
  tx: Tx,
  owner: string,
  to: string,
  origin: boolean,
  based: boolean | { readonly version: number } = true,
) {
  const link = tx.get(SQL.link, { owner, target: to });
  if (link === undefined) {
    const last = tx.get(SQL.lastLink, { owner })?.["p"];
    const id = tx.newId("lk");
    tx.create(
      "links",
      {
        id,
        owner_id: owner,
        target_id: to,
        position: positionBetween(typeof last === "string" ? last : undefined, undefined),
        added_by: tx.author,
        origin: origin ? 1 : 0,
      },
      owner,
    );
    return { link: { id } };
  }
  if (link["removed_at"] !== null) {
    tx.set("links", String(link["id"]), owner, { removed: null }, based);
  }
  return { link: { id: link["id"] } };
}

const linkRemove: Run = (tx, input) => {
  const owner = String(liveNode(tx, input["on"], "on")["id"]);
  const to = String(target(tx, input["target"], false)["id"]);
  const link = tx.get(SQL.link, { owner, target: to });
  if (link === undefined) return problem("NOT_FOUND", "No such link here", "target");
  if (link["removed_at"] === null) {
    tx.set("links", String(link["id"]), owner, { removed: tx.at }, false);
  }
  name(tx, "link", String(link["id"]));
  return { link: { id: link["id"] } };
};

// The checks. A source's own fields are today's writer's (write/request.ts `sourceFields`): its
// kind, title, who, reference, address, time and key, the key normalised the same way.

/** A source as today's writer reads one, under `key`. */
export const checkSource = (f: Fields, key: string): Input => ({ ...sourceFields(f.sub(key)) });

const checkAdd: Check = (f) => {
  required(f, "on");
  required(f, "source");
  return read(f, {
    on: (k) => f.text(k, KEY),
    source: (k) => checkSource(f, k),
    brief: (k) => f.text(k, BRIEF),
    body: (k) => f.text(k, { ...NOTE, empty: true }),
    version: (k) => f.int(k, 1, Number.MAX_SAFE_INTEGER),
  });
};

const checkHeld: Check = (f) => {
  required(f, "on");
  required(f, "source");
  return read(f, {
    on: (k) => f.text(k, KEY),
    source: (k) => f.text(k, KEY),
    version: (k) => f.int(k, 1, Number.MAX_SAFE_INTEGER),
  });
};

const checkMove: Check = (f) => {
  required(f, "source");
  required(f, "on");
  return read(f, { source: (k) => f.text(k, KEY), on: (k) => f.text(k, KEY) });
};

const checkRemove: Check = (f) => {
  required(f, "source");
  required(f, "on");
  return read(f, { source: (k) => f.text(k, KEY), on: (k) => f.text(k, KEY) });
};
const oneSource: Check = (f) => {
  required(f, "source");
  return read(f, { source: (k) => f.text(k, KEY) });
};

const checkLink: Check = (f) => {
  required(f, "on");
  required(f, "target");
  return read(f, { on: (k) => f.text(k, KEY), target: (k) => f.text(k, KEY) });
};

/** What a command on a task's source says: the source, and the link it made or moved. */
interface Linked {
  readonly source: { readonly id: string };
  readonly link?: { readonly id: string };
  readonly differs?: string[];
  readonly shared_with?: string[];
  readonly held_by?: string;
}

/**
 * A command on a task's source as a tool sends it, standing for today's operation `op`: its slot
 * names the source, with what the input gives otherwise, and the link's version.
 */
function onTaskSource(op: string, run: Run): Pick<Command, "run" | "stands" | "task"> {
  return {
    run: (tx, input) => {
      const said = run(tx, input) as Linked;
      if (!tx.tool) return said;
      const on = taskByKey(tx, input["on"], "on");
      const task = String(on["id"]) as Id<"t">;
      const { id } = said.source;
      tx.say({
        id,
        ...(said.differs === undefined ? {} : { differs: said.differs }),
        ...(said.held_by === undefined ? {} : { held_by: said.held_by }),
        ...(said.shared_with === undefined ? {} : { shared_with: said.shared_with }),
        row:
          said.link === undefined ? { entity: "source", id } : { entity: "link", id: said.link.id },
        task,
        ref: refText(tx, on["ref"]),
      });
      return said;
    },
    stands: () => [op],
    task: (input) => (typeof input["on"] === "string" ? input["on"] : undefined),
  };
}

export const SOURCES: Readonly<Record<string, Command>> = {
  "source.add": { check: checkAdd, run: sourceAdd },
  // A tool's request of today's operations on a task's source, a slot each.
  "source.link": { check: checkAdd, ...onTaskSource("source.add", sourceAdd) },
  "source.unlink": { check: checkHeld, ...onTaskSource("source.unlink", sourceHeld(false)) },
  "source.relink": { check: checkHeld, ...onTaskSource("source.relink", sourceHeld(true)) },
  "source.move": { check: checkMove, run: sourceMove },
  "source.remove": { check: checkRemove, run: sourceGone(true) },
  "source.put_back": { check: oneSource, run: sourceGone(false) },
  "source.detach": { check: checkHeld, run: sourceHeld(false) },
  "source.attach": { check: checkHeld, run: sourceHeld(true) },
  "link.add": { check: checkLink, run: linkAdd },
  "link.remove": { check: checkLink, run: linkRemove },
};
