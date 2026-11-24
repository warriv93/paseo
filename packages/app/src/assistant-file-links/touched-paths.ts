import type { ToolCallDetail } from "@getpaseo/protocol/agent-types";
import { isAgentToolCallItem, type StreamItem } from "@/types/stream";
import { isAbsolutePath } from "@/utils/path";

export interface TouchedPath {
  path: string;
  kind: "file" | "directory";
}

const MAX_SIBLING_SEARCH_ROOTS = 5;

/** Absolute paths this chat's tool calls touched, most recently touched first. */
export function collectTouchedPaths(input: {
  items: readonly StreamItem[];
  cwd: string;
}): TouchedPath[] {
  const touched: TouchedPath[] = [];
  const seen = new Set<string>();
  for (let index = input.items.length - 1; index >= 0; index -= 1) {
    const item = input.items[index];
    if (!isAgentToolCallItem(item) || item.payload.data.status === "failed") {
      continue;
    }
    for (const candidate of touchedPathsOfDetail(item.payload.data.detail)) {
      const path = toAbsolutePath(candidate.path, input.cwd);
      const key = `${candidate.kind}:${path}`;
      if (!path || seen.has(key)) {
        continue;
      }
      seen.add(key);
      touched.push({ path, kind: candidate.kind });
    }
  }
  return touched;
}

export function findTouchedFile(input: {
  touchedPaths: readonly TouchedPath[];
  relativePath: string;
}): string | null {
  const relativePath = normalizeSeparators(input.relativePath).replace(/^(?:\.\/|\/)+/, "");
  if (!relativePath) {
    return null;
  }
  const suffix = `/${relativePath}`;
  const match = input.touchedPaths.find(
    (touched) => touched.kind === "file" && touched.path.endsWith(suffix),
  );
  return match?.path ?? null;
}

/**
 * Directories next to the workspace that hold touched paths: workspace
 * /a/repo and touched /a/other/x/y give /a/other.
 */
export function deriveSiblingSearchRoots(input: {
  touchedPaths: readonly TouchedPath[];
  workspaceRoot: string;
}): string[] {
  const workspaceRoot = trimTrailingSlashes(normalizeSeparators(input.workspaceRoot.trim()));
  const parent = workspaceRoot.slice(0, workspaceRoot.lastIndexOf("/"));
  if (!parent.includes("/")) {
    return [];
  }
  const roots: string[] = [];
  for (const touched of input.touchedPaths) {
    const root = siblingRootOf({ touched, parent, workspaceRoot });
    if (root && !roots.includes(root)) {
      roots.push(root);
    }
    if (roots.length === MAX_SIBLING_SEARCH_ROOTS) {
      break;
    }
  }
  return roots;
}

function siblingRootOf(input: {
  touched: TouchedPath;
  parent: string;
  workspaceRoot: string;
}): string | null {
  const { path, kind } = input.touched;
  const isInsideWorkspace =
    path === input.workspaceRoot || path.startsWith(`${input.workspaceRoot}/`);
  if (isInsideWorkspace || !path.startsWith(`${input.parent}/`)) {
    return null;
  }
  const rest = path.slice(input.parent.length + 1);
  const slash = rest.indexOf("/");
  if (slash < 0) {
    return kind === "directory" && rest ? `${input.parent}/${rest}` : null;
  }
  return `${input.parent}/${rest.slice(0, slash)}`;
}

function touchedPathsOfDetail(detail: ToolCallDetail): TouchedPath[] {
  switch (detail.type) {
    case "read":
    case "edit":
    case "write":
      return [{ path: detail.filePath, kind: "file" }];
    case "search":
      return (detail.filePaths ?? []).map((path) => ({ path, kind: "file" }));
    case "shell":
      return detail.cwd ? [{ path: detail.cwd, kind: "directory" }] : [];
    default:
      return [];
  }
}

function toAbsolutePath(path: string, cwd: string): string | null {
  const normalized = trimTrailingSlashes(normalizeSeparators(path.trim()));
  if (!normalized) {
    return null;
  }
  if (isAbsolutePath(normalized) || normalized.startsWith("~/")) {
    return collapseDotSegments(normalized);
  }
  const base = trimTrailingSlashes(normalizeSeparators(cwd.trim()));
  return base ? collapseDotSegments(`${base}/${normalized}`) : null;
}

function collapseDotSegments(path: string): string {
  const [head, ...rest] = path.split("/");
  const segments: string[] = [];
  for (const segment of rest) {
    if (segment === ".") {
      continue;
    }
    if (segment === "..") {
      segments.pop();
      continue;
    }
    segments.push(segment);
  }
  return [head, ...segments].join("/");
}

function normalizeSeparators(path: string): string {
  return path.replace(/\\/g, "/");
}

function trimTrailingSlashes(path: string): string {
  return path.replace(/(?<=.)\/+$/, "");
}
