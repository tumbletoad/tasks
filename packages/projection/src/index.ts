// @ttasks/projection: a space's readable files, `view/`, for people and file-only agents. Never a
// source of truth, never imported. They read the space through a reader connection and write
// nothing to it; what they placed is in their record in the product's machine state, never in the
// tree. The service runs them in a worker thread of their own per open space.
export { mdLine, yamlValue } from "./text.ts";
export {
  codeOf,
  isTempPath,
  isTreePath,
  ProjectionError,
  ROOT_FILES,
  sha256,
  STEM,
  Tree,
  type Act,
  type Hook,
  type Look,
} from "./tree.ts";
// The readable files of a tree space: its snapshot, the one calculation of a path, and the files.
export { layoutOf, nodePath, type Layout, type Level, type Place } from "./files/layout.ts";
export { renderTree } from "./files/render.ts";
export { readSnapshot, type Snapshot } from "./files/snapshot.ts";
export {
  FilesProjector,
  type FilesOptions,
  type PassReport,
  type StartReport as FilesStartReport,
} from "./files/pass.ts";
export { runFiles, type FilesLoopOptions, type Rebuilt } from "./files/loop.ts";
