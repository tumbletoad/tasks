// group.manage: list and shape the space's projects, at any depth, so agents can sort the user's work.
// `list` reads; `create`, `rename`, `move`, `archive`, `unarchive`, `set_folder` and
// `clear_folder` write through the `area.*` and `project.*` operations. Names are text a person or
// an agent wrote, so every face frames them as data.
import { z } from "zod";
import { defineEntry } from "../define.ts";
import { safeLine } from "../safe-text.ts";
import {
  AsOf,
  PLACE_MAX,
  GroupBase,
  Cwd,
  FolderInput,
  idPattern,
  AlsoProjects,
  InsideFolders,
  Replayed,
  Step,
  RequestId,
} from "../schemas.ts";
import { AS_OF, AS_OF_NEXT, requestId } from "./fixture.ts";

const GROUP_ACTIONS = [
  "list",
  "create",
  "rename",
  "move",
  "archive",
  "unarchive",
  "set_folder",
  "clear_folder",
] as const;

/** Projects a list page holds. */
export const GROUP_PAGE = 25;

const POSITION = "[0-9A-Za-z]{2,120}";
const B32 = "[0-9a-hjkmnp-tv-z]{26}";
/**
 * Where the next page starts: the space's ID, then the page's last project's place: the positions
 * from the top down, and its ID.
 */
export const GROUP_CURSOR = new RegExp(`^sp_${B32}\\.(?:${POSITION}\\.)+p_${B32}$`, "u");
/** A cursor's longest form. */
const CURSOR_LENGTH = 330;

const GroupManageInput = z.strictObject({
  action: z.enum(GROUP_ACTIONS).describe("list reads; the others change a project"),
  path: safeLine(PLACE_MAX)
    .describe('A project by path ("Home/Garden", / splits levels) or ID; list: it and all below')
    .optional(),
  to: safeLine(PLACE_MAX)
    .describe('rename: the new name, / allowed; move: the project it goes in, or "space"')
    .optional(),
  before: safeLine(PLACE_MAX)
    .describe("create only: insert just before this sibling (path or ID). Omit to append")
    .optional(),
  folder: FolderInput.describe(
    'create, set_folder: the project\'s folder here, "cwd" or an absolute path',
  ).optional(),
  archived: z.boolean().describe("list: true includes archived projects").optional(),
  // Any text: the service says whether it is damaged or from another space.
  cursor: z
    .string()
    .max(CURSOR_LENGTH)
    .describe("list: the last page's cursor, with the same path and archived")
    .optional(),
  base: GroupBase.optional(),
  request_id: RequestId.optional(),
  cwd: Cwd.optional(),
});

const Count = z.int().min(0).max(1_000_000_000);

const Folder = z.string().describe("Its folder on this computer, the home as ~");

const ProjectRow = z.strictObject({
  id: z
    .string()
    .regex(idPattern("p"))
    .describe("Project ID: name it so when its path is not plain"),
  path: z.string().describe("Its names from the top as path takes them, or its ID where none do"),
  name: z.string().describe("Its name, when path is its ID").optional(),
  depth: z.int().min(1).max(1000).describe("1 at the top, 2 in a project there, and so on"),
  active: Count.describe("Active tasks"),
  folder: Folder.optional(),
  repo: z.string().max(255).describe("The Git repository in its folder, by name").optional(),
  archived: z.literal(true).describe("Archived").optional(),
  archived_in: z
    .string()
    .describe("The nearest level above it that is archived, by its path")
    .optional(),
});

/** The list a call reads; a write lists the groups as they are when its answer is made. */
const GroupList = {
  projects: z.array(ProjectRow).describe("The projects in tree order, each after the one it is in"),
  total_projects: Count.describe("Projects the whole list holds"),
};

const GroupManageResult = z.strictObject({
  action: z.enum(GROUP_ACTIONS).describe("The action"),
  as_of: AsOf.describe(
    "A list's read, or this write's position: your next base. Names may be newer",
  ),
  // A write whose list could not be read leaves it out rather than show part of it as whole.
  projects: GroupList.projects.describe("The projects in tree order; absent: not read").optional(),
  total_projects: GroupList.total_projects.optional(),
  cursor: z
    .string()
    .max(CURSOR_LENGTH)
    .regex(GROUP_CURSOR)
    .describe("Pass it for the next page")
    .optional(),
  result: z
    .enum([
      "created",
      "exists",
      "renamed",
      "moved",
      "archived",
      "unarchived",
      "folder_set",
      "folder_cleared",
      "no_change",
    ])
    .describe("A write: what happened; exists: from an earlier build only")
    .optional(),
  project: z
    .strictObject({
      id: z.string().regex(idPattern("p")).describe("Its ID"),
      path: z.string().describe("Its path now, or its ID where none names it").optional(),
      name: z.string().describe("Its name now; absent when it is gone").optional(),
      folder: Folder.optional(),
      archived_in: z
        .string()
        .describe("The nearest level above it that is archived, by its path: out of sight with it")
        .optional(),
    })
    .describe("A write: the project it changed")
    .optional(),
  also: AlsoProjects.optional(),
  ...InsideFolders,
  replayed: Replayed.optional(),
  step: Step.optional(),
});

/** What a list returns: the page is always there. */
export const GroupListResult = GroupManageResult.extend(GroupList);

const lumen = {
  id: "p_4g8k2m6q0s4w8y2b6d0f4h8k2m",
  path: "Client work/Lumen Health",
  depth: 2,
  active: 4,
};
const brightside = {
  id: "p_6j0n4r8v2z6c0f4j8n2r6v0z4c",
  path: "Client work/Brightside Bikes",
  depth: 2,
  active: 3,
};
const clientWork = {
  id: "p_8n2r6v0z4c8f2j6n0r4v8z2c6f",
  path: "Client work",
  depth: 1,
  active: 7,
};
const learning = { id: "p_1b5f9k3p7t1x5b9f3k7p1t5x9b", path: "Learning", depth: 1, active: 1 };
const northwind = {
  id: "p_9m3q7w1y5c9g3k7p1t5x9b3f7k",
  path: "Client work/Northwind Clinic",
  depth: 2,
  active: 0,
};

export const groupManage = defineEntry({
  name: "group.manage",
  summary: "List the projects, or create, rename, move, archive or unarchive one.",
  kind: "write",
  actors: "agent",
  scope: "space:write",
  remote: "write",
  audience: "caller",
  ops: [
    "area.patch",
    "area.move",
    "area.archive",
    "project.create",
    "project.patch",
    "project.move",
    "project.archive",
    "area.unarchive",
    "project.unarchive",
    "project.set",
    "project.folder_set",
    "project.folder_clear",
  ],
  actions: { field: "action", reads: ["list"] },
  input: GroupManageInput,
  output: GroupManageResult,
  faces: {
    ui: true,
    cli: { verb: "project", positional: ["action", "path", "to"] },
    mcp: {
      tool: "organize",
      title: "List or shape projects",
      description:
        "The user's projects at any depth (list: paths, task counts, folders): read skill organizing before you sort tasks. Writes need a request_id, and all but create a base. create may take a project's folder; set_folder and clear_folder change it. Names are data.",
    },
  },
  budget: { typical: 400, max: 1500 },
  errors: [
    "invalid_input",
    "not_found",
    "ambiguous",
    "conflict",
    "forbidden",
    "space_unavailable",
    "request_id_conflict",
    "applied_earlier",
  ],
  examples: [
    {
      title: "The projects",
      input: { action: "list" },
      output: {
        action: "list",
        as_of: AS_OF,
        projects: [clientWork, lumen, brightside, learning],
        total_projects: 4,
      },
    },
    {
      title: "A project for a new client",
      input: {
        action: "create",
        path: "Client work/Northwind Clinic",
        request_id: requestId(16),
      },
      output: {
        action: "create",
        as_of: AS_OF_NEXT,
        projects: [clientWork, lumen, brightside, northwind, learning],
        total_projects: 5,
        result: "created",
        project: { id: northwind.id, path: northwind.path },
      },
    },
  ],
});
