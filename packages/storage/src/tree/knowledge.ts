// The tree's commands for what is known on a node beside its notes: pages, and a node's brief,
// description and text for agents. A page sits on one node; one whose task went to the Trash is not
// found, and comes back with it without being written. A page's earlier versions are its change
// rows.
//
// An edit replaces old words with new words, by step 1's rule (write/pages.ts): it applies while
// the old words stand once in the page, overlapping matches counted, whatever else changed since,
// so two agents editing different passages both stand: it is checked against no base. Old words
// that are gone, or stand more than once, write nothing, and the answer says how often they stand
// with the page's start as it is now. An edit or an append finishes the body as a body sent whole
// is stored, within the same size. Which input is refused, which write is held to a base and what
// changes nothing is decided by write/request.ts and write/pages.ts.
import type { Row } from "../driver.ts";
import {
  appended,
  excerptOf,
  finishedBody,
  nodeTexts,
  occurrences,
  alreadyThere,
  pageSetTexts,
  textWrite,
} from "../write/pages.ts";
import {
  nodeInstructFields,
  nodeSetFields,
  pageAppendFields,
  pageCreateFields,
  pageEditFields,
  pageSetFields,
  type Fields,
} from "../write/request.ts";
import {
  findNode,
  findPage,
  problem,
  read,
  refText,
  required,
  str,
  taskByKey,
  type Check,
} from "./commands.ts";
import {
  linkFiles,
  mintFiles,
  placedFiles,
  recordFiles,
  textUploads,
  type Upload,
} from "./attachments.ts";
import type { Command, Tx } from "./tx.ts";

type Run = Command["run"];

const SQL = {
  /** The body a change left on a page: its create's, or the one its set wrote. */
  bodyAt:
    "SELECT CASE action WHEN 'create' THEN json_extract(after, '$.body') " +
    "ELSE json_extract(after, '$') END AS body FROM changes " +
    "WHERE entity = 'pages' AND entity_id = $id AND seq = $seq AND (action = 'create' OR field = 'body')",
} as const;

/** A live node to hold a page, or whose texts change: a project, a task or the space. */
function liveNode(tx: Tx, key: unknown, field: string): Row {
  const found = findNode(tx, key);
  if (found === undefined) return problem("NOT_FOUND", "The space has nothing of that name", field);
  if (found["deleted_at"] !== null) problem("DELETED", "That task is in the Trash", field);
  return found;
}

/** A page that is shown; one in the Trash only when `restoring`. */
function livePage(tx: Tx, key: unknown, restoring = false): Row {
  const page = findPage(tx, key) ?? problem("NOT_FOUND", "The space has no page there", "page");
  if (page["deleted_at"] !== null && !restoring) {
    problem("DELETED", "The page is in the Trash", "page");
  }
  return page;
}

/** Whether any of a node's texts was written since it was made: then each is held to a base. */
const textsWritten = (node: Row): boolean => {
  const fv = JSON.parse(String(node["fv"])) as Record<string, unknown>;
  return ["brief", "description", "for_agents"].some((field) => field in fv);
};

/** What holds a page as its result names it: the space, a task or a project. */
function holderOf(tx: Tx, id: string): { kind: "space" | "task" | "project"; id: string } {
  const node = findNode(tx, id);
  if (node?.["kind"] === "space") return { kind: "space", id };
  if (node?.["kind"] === "task") return { kind: "task", id };
  return { kind: "project", id };
}

/**
 * A page's slot: the page and what holds it now (`owner`); of an edit that wrote nothing, how often
 * its old words stand (`found`) and the page's start.
 */
function pageSlot(tx: Tx, page: Row, owner: string, found?: number, excerpt?: string): void {
  const id = String(page["id"]);
  tx.say({
    id,
    ref: refText(tx, page["ref"]),
    ...(found === undefined ? { owner: holderOf(tx, owner) } : { found }),
    ...(found !== undefined && excerpt !== undefined ? { excerpt } : {}),
    row: { entity: "page", id },
  });
}

const pageAnswer = (tx: Tx, page: Row, extra: Record<string, unknown> = {}) => {
  const found =
    typeof extra["found"] === "number" && extra["found"] !== 1 ? extra["found"] : undefined;
  const owner = typeof extra["on"] === "string" ? extra["on"] : String(page["owner_id"]);
  const excerpt = typeof extra["excerpt"] === "string" ? extra["excerpt"] : undefined;
  pageSlot(tx, page, owner, found, excerpt);
  return { page: { id: page["id"], ref: refText(tx, page["ref"]) }, ...extra };
};

/** Where a page goes: a task by its key, refused as the operation named its owner, or a node. */
const holder = (tx: Tx, input: Record<string, unknown>): string =>
  String(
    input["task"] === undefined
      ? liveNode(tx, input["on"] ?? input["owner"], "on")["id"]
      : taskByKey(tx, input["task"], "owner.id")["id"],
  );

const pageCreate: Run = (tx, input) => {
  const owner = holder(tx, input);
  const id = str(input, "id") ?? tx.newId("pg");
  const ref = tx.ref();
  tx.create(
    "pages",
    {
      id,
      ref,
      owner_id: owner,
      title: str(input, "title") ?? "",
      brief: str(input, "brief") ?? "",
      body: str(input, "body") ?? "",
      created_at: tx.at,
      created_by: tx.author,
    },
    owner,
  );
  pageSlot(tx, { id, ref }, owner);
  return { page: { id, ref: refText(tx, ref) } };
};

const pageEdit: Run = (tx, input) => {
  const page = livePage(tx, input["page"]);
  const old = str(input, "old") ?? "";
  const words = String(page["body"]);
  const { count, first } = occurrences(words, old);
  if (count !== 1) return pageAnswer(tx, page, { found: count, excerpt: excerptOf(words) });
  const edited = finishedBody(
    words.slice(0, first) + (str(input, "new") ?? "") + words.slice(first + old.length),
  );
  if (edited === undefined) {
    return problem("TOO_LARGE", "The page would be larger than a page may be", "new");
  }
  tx.set("pages", String(page["id"]), String(page["owner_id"]), { body: edited }, false);
  return pageAnswer(tx, page, { found: 1 });
};

const pageAppend: Run = (tx, input) => {
  const page = livePage(tx, input["page"]);
  const words = finishedBody(appended(String(page["body"]), str(input, "text") ?? ""));
  if (words === undefined) {
    return problem("TOO_LARGE", "The page would be larger than a page may be", "text");
  }
  tx.set("pages", String(page["id"]), String(page["owner_id"]), { body: words }, false);
  return pageAnswer(tx, page);
};

/** A page's title, brief or body, or its body as an earlier version left it: Restore. */
const pageSet: Run = (tx, input) => {
  const page = livePage(tx, input["page"]);
  const id = String(page["id"]);
  const owner = String(page["owner_id"]);
  let version: string | undefined;
  if (input["from_seq"] !== undefined) {
    const found = tx.get(SQL.bodyAt, { id, seq: Number(input["from_seq"]) })?.["body"];
    if (typeof found !== "string") {
      return problem("NOT_FOUND", "The page has no version made by this change", "from_seq");
    }
    version = found;
  }
  const minted = mintFiles(tx, input["uploads"] as Upload[] | undefined);
  const body = str(input, "body");
  const given = { ...input, ...(body === undefined ? {} : { body: linkFiles(body, minted) }) };
  const { held, set } = textWrite(
    pageSetTexts(given, version),
    (field) => String(page[field]),
    true,
  );
  if (tx.held("pages", id, owner, held)) return pageAnswer(tx, page);
  if (Object.keys(set).length > 0) tx.set("pages", id, owner, set, false);
  recordFiles(tx, placedFiles(body ?? "", minted), owner, undefined, owner);
  return pageAnswer(tx, page);
};

/** A page moves to another node; its change rows belong to where it goes. */
const pageMove: Run = (tx, input) => {
  const page = livePage(tx, input["page"]);
  const to = holder(tx, input);
  if (page["owner_id"] !== to) tx.set("pages", String(page["id"]), to, { owner: to }, false);
  return pageAnswer(tx, page, { on: to });
};

const pageTrashed =
  (trash: boolean): Run =>
  (tx, input) => {
    const page = livePage(tx, input["page"], !trash);
    if (alreadyThere(page["deleted_at"] !== null, !trash)) return pageAnswer(tx, page);
    const deleted = { deleted_at: trash ? tx.at : null, deleted_by: trash ? tx.author : null };
    tx.set("pages", String(page["id"]), String(page["owner_id"]), { deleted }, false);
    return pageAnswer(tx, page);
  };

/** Whole texts of a node, held to a base once its texts were written; whether any changed. */
function setTexts(tx: Tx, node: Row, given: ReturnType<typeof nodeTexts>): boolean {
  const id = String(node["id"]);
  const { held, set } = textWrite(given, (field) => String(node[field]), textsWritten(node));
  if (tx.held("nodes", id, id, held)) return false;
  if (Object.keys(set).length === 0) return false;
  tx.set("nodes", id, id, set, false);
  return true;
}

/** A node's brief and description: the words a person or an agent reads first about it. */
const nodeSet: Run = (tx, input) => {
  const node = liveNode(tx, input["node"], "node");
  const id = String(node["id"]);
  const minted = mintFiles(tx, input["uploads"] as Upload[] | undefined);
  const description = str(input, "description");
  setTexts(
    tx,
    node,
    nodeTexts({
      kind: "node.set",
      ...input,
      ...(description === undefined ? {} : { description: linkFiles(description, minted) }),
    }),
  );
  recordFiles(tx, placedFiles(description ?? "", minted), id, undefined, id);
  // A project's brief is its own field to the service: an area's at the top, a project's below.
  const own = node["kind"] === "project" && input["brief"] !== undefined;
  const op = own
    ? findNode(tx, node["parent_id"])?.["kind"] === "space"
      ? "area.patch"
      : "project.patch"
    : undefined;
  nodeSlot(tx, node, op);
  return { node: { id: node["id"] } };
};

/** A node's slot: the node whose texts it wrote, and the operation, where its input did not say. */
function nodeSlot(tx: Tx, node: Row, op?: string): void {
  const id = String(node["id"]);
  tx.say({ id, row: { entity: "node", id }, ...(op === undefined ? {} : { op }) });
}

/** The text for agents on the space or a project: instructions, so only a person writes it. */
const nodeInstruct: Run = (tx, input) => {
  if (tx.request.actor.actor_kind !== "human") {
    problem("USER_ONLY", "Only a person writes the text for agents", "text");
  }
  const node = liveNode(tx, input["node"], "node");
  if (node["kind"] === "task") {
    problem("VALIDATION_FAILED", "A task's instructions are its notes for agents", "node");
  }
  const changed = setTexts(
    tx,
    node,
    nodeTexts({ kind: "node.instruct", text: str(input, "text") ?? "" }),
  );
  nodeSlot(tx, node);
  return { node: { id: node["id"] }, changed };
};

// The checks: write/request.ts's readers, with the page and the node named by key.

const keyOf =
  (name: string) =>
  (f: Fields): string =>
    f.name(name);

/** Today's reader, then nothing left unread. */
const whole =
  (reader: (f: Fields) => object): Check =>
  (f) => {
    const out = { ...reader(f) } as Record<string, unknown>;
    f.done();
    return out;
  };

/** A page by its ID or reference, read as the service's page operations read it. */
const pageKey = (f: Fields): string => f.reference("page");

const onePage: Check = (f) => {
  required(f, "page");
  return read(f, { page: (k) => f.reference(k) });
};

/** Where a page goes: a node (`on`), or a task by its ID or reference (`task`), as the service names one. */
const holderKey = (f: Fields): { on: string } | { task: string } => {
  if (f.has("task")) return { task: f.reference("task") };
  required(f, "on");
  return { on: f.name("on") };
};

const checkCreate: Check = (f) => {
  const id = f.has("id") ? f.id("id", "pg") : undefined;
  // Its input as checked is what a request's fingerprint covers: a node is still its `owner`.
  const { owner, ...out } = pageCreateFields(f, holderKey);
  f.done();
  const held = "task" in owner ? owner : { owner: owner.on };
  return { ...held, ...out, ...(id === undefined ? {} : { id }) };
};

const checkMove: Check = (f) => {
  required(f, "page");
  const page = pageKey(f);
  const owner = holderKey(f);
  f.done();
  return { page, ...owner };
};

/** A tool's request of one stands for the service's operation of the same name. */
const itself = (op: string): Pick<Command, "stands"> => ({ stands: () => [op] });

export const KNOWLEDGE: Readonly<Record<string, Command>> = {
  "page.create": { check: checkCreate, run: pageCreate, ...itself("page.create") },
  "page.edit": {
    check: whole((f) => pageEditFields(f, pageKey)),
    run: pageEdit,
    ...itself("page.edit"),
  },
  "page.append": {
    check: whole((f) => pageAppendFields(f, pageKey)),
    run: pageAppend,
    ...itself("page.append"),
  },
  "page.set": {
    check: whole((f) => {
      const set = pageSetFields(f, pageKey);
      return { ...set, ...textUploads(f, set.body !== undefined) };
    }),
    run: pageSet,
    ...itself("page.set"),
  },
  "page.move": { check: checkMove, run: pageMove, ...itself("page.move") },
  "page.trash": { check: onePage, run: pageTrashed(true), ...itself("page.trash") },
  "page.restore": { check: onePage, run: pageTrashed(false), ...itself("page.restore") },
  // A tree node holds its brief in one place, whatever its kind.
  "node.set": {
    check: whole((f) => {
      const set = nodeSetFields(f, keyOf("node"), () => true);
      return { ...set, ...textUploads(f, set.description !== undefined) };
    }),
    run: nodeSet,
    ...itself("node.set"),
  },
  "node.instruct": {
    check: whole((f) => nodeInstructFields(f, keyOf("node"))),
    run: nodeInstruct,
    ...itself("node.instruct"),
  },
};
