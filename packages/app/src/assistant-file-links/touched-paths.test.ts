import { describe, expect, it } from "vitest";
import type { ToolCallDetail } from "@getpaseo/protocol/agent-types";
import type { AgentToolCallStatus, StreamItem } from "@/types/stream";
import {
  collectTouchedPaths,
  deriveSiblingSearchRoots,
  findTouchedFile,
  type TouchedPath,
} from "./touched-paths";

const CWD = "/Users/test/gitrepos/monitoring-service";

let nextId = 0;

function toolCall(detail: ToolCallDetail, status: AgentToolCallStatus = "completed"): StreamItem {
  nextId += 1;
  const id = `tool-${nextId}`;
  return {
    kind: "tool_call",
    id,
    timestamp: new Date(nextId * 1000),
    payload: {
      source: "agent",
      data: { provider: "claude", callId: id, name: detail.type, status, error: null, detail },
    },
  };
}

function file(path: string): TouchedPath {
  return { path, kind: "file" };
}

function directory(path: string): TouchedPath {
  return { path, kind: "directory" };
}

describe("collectTouchedPaths", () => {
  it("lists read, edit and write file paths, most recently touched first", () => {
    const items: StreamItem[] = [
      toolCall({ type: "read", filePath: "/Users/test/gitrepos/dev-support/form/Code.js" }),
      { kind: "assistant_message", id: "a1", text: "done", timestamp: new Date(0) },
      toolCall({ type: "edit", filePath: "/Users/test/gitrepos/dev-support/form/Edit.js" }),
      toolCall({ type: "write", filePath: "/tmp/notes.md" }),
    ];

    expect(collectTouchedPaths({ items, cwd: CWD })).toEqual([
      file("/tmp/notes.md"),
      file("/Users/test/gitrepos/dev-support/form/Edit.js"),
      file("/Users/test/gitrepos/dev-support/form/Code.js"),
    ]);
  });

  it("resolves relative paths against the agent cwd", () => {
    const items = [
      toolCall({ type: "edit", filePath: "src/index.ts" }),
      toolCall({ type: "read", filePath: "../dev-support/./form/Code.js" }),
    ];

    expect(collectTouchedPaths({ items, cwd: `${CWD}/` })).toEqual([
      file("/Users/test/gitrepos/dev-support/form/Code.js"),
      file(`${CWD}/src/index.ts`),
    ]);
  });

  it("keeps tilde and Windows paths as written", () => {
    const items = [
      toolCall({ type: "read", filePath: "~/notes/todo.md" }),
      toolCall({ type: "read", filePath: "C:\\repo\\src\\app.ts" }),
    ];

    expect(collectTouchedPaths({ items, cwd: CWD })).toEqual([
      file("C:/repo/src/app.ts"),
      file("~/notes/todo.md"),
    ]);
  });

  it("includes search result file paths and shell working directories", () => {
    const items = [
      toolCall({
        type: "search",
        query: "Code",
        filePaths: ["/Users/test/gitrepos/dev-support/form/Code.js", "lib/util.ts"],
      }),
      toolCall({ type: "shell", command: "ls", cwd: "/Users/test/gitrepos/dev-support" }),
    ];

    expect(collectTouchedPaths({ items, cwd: CWD })).toEqual([
      directory("/Users/test/gitrepos/dev-support"),
      file("/Users/test/gitrepos/dev-support/form/Code.js"),
      file(`${CWD}/lib/util.ts`),
    ]);
  });

  it("ignores tools without paths, failed calls and orchestrator calls", () => {
    const items: StreamItem[] = [
      toolCall({ type: "shell", command: "cat /etc/hosts" }),
      toolCall({ type: "fetch", url: "https://example.com" }),
      toolCall({ type: "unknown", input: null, output: null }),
      toolCall({ type: "read", filePath: "" }),
      toolCall({ type: "read", filePath: "/missing.ts" }, "failed"),
      {
        kind: "tool_call",
        id: "orchestrator-1",
        timestamp: new Date(0),
        payload: {
          source: "orchestrator",
          data: {
            toolCallId: "orchestrator-1",
            toolName: "read",
            arguments: {},
            status: "completed",
          },
        },
      },
    ];

    expect(collectTouchedPaths({ items, cwd: CWD })).toEqual([]);
  });

  it("lists a path touched twice once, at its most recent position", () => {
    const items = [
      toolCall({ type: "read", filePath: "/repo/a.ts" }),
      toolCall({ type: "read", filePath: "/repo/b.ts" }),
      toolCall({ type: "edit", filePath: "a.ts" }),
    ];

    expect(collectTouchedPaths({ items, cwd: "/repo" })).toEqual([
      file("/repo/a.ts"),
      file("/repo/b.ts"),
    ]);
  });
});

describe("findTouchedFile", () => {
  const touchedPaths = [
    file("/Users/test/gitrepos/other/xform/Code.js"),
    directory("/Users/test/gitrepos/dir/form/Code.js"),
    file("/Users/test/gitrepos/dev-support/form/Code.js"),
    file("/Users/test/gitrepos/archive/form/Code.js"),
  ];

  it("returns the most recently touched file ending with the path on a segment boundary", () => {
    expect(findTouchedFile({ touchedPaths, relativePath: "form/Code.js" })).toBe(
      "/Users/test/gitrepos/dev-support/form/Code.js",
    );
  });

  it("matches a bare file name", () => {
    expect(findTouchedFile({ touchedPaths, relativePath: "Code.js" })).toBe(
      "/Users/test/gitrepos/other/xform/Code.js",
    );
  });

  it("ignores leading ./ and backslashes in the link path", () => {
    expect(findTouchedFile({ touchedPaths, relativePath: ".\\form\\Code.js" })).toBe(
      "/Users/test/gitrepos/dev-support/form/Code.js",
    );
  });

  it("returns null when no touched file ends with the path", () => {
    expect(findTouchedFile({ touchedPaths, relativePath: "orm/Code.js" })).toBeNull();
    expect(findTouchedFile({ touchedPaths, relativePath: "" })).toBeNull();
    expect(findTouchedFile({ touchedPaths: [], relativePath: "form/Code.js" })).toBeNull();
  });
});

describe("deriveSiblingSearchRoots", () => {
  const workspaceRoot = "/Users/test/gitrepos/monitoring-service";

  it("returns the sibling directory containing each touched path, most recent first", () => {
    const touchedPaths = [
      file("/Users/test/gitrepos/dev-support/form/Code.js"),
      directory("/Users/test/gitrepos/infra"),
      file("/Users/test/gitrepos/dev-support/README.md"),
      file("/Users/test/gitrepos/monitoring-service-old/src/a.ts"),
    ];

    expect(deriveSiblingSearchRoots({ touchedPaths, workspaceRoot: `${workspaceRoot}/` })).toEqual([
      "/Users/test/gitrepos/dev-support",
      "/Users/test/gitrepos/infra",
      "/Users/test/gitrepos/monitoring-service-old",
    ]);
  });

  it("skips paths inside the workspace, outside its parent, and files directly in the parent", () => {
    const touchedPaths = [
      file(`${workspaceRoot}/src/index.ts`),
      directory(workspaceRoot),
      file("/tmp/scratch/notes.md"),
      file("/Users/test/gitrepos/loose.txt"),
      directory("/Users/test/gitrepos"),
    ];

    expect(deriveSiblingSearchRoots({ touchedPaths, workspaceRoot })).toEqual([]);
  });

  it("caps the roots at five", () => {
    const touchedPaths = ["a", "b", "c", "d", "e", "f"].map((name) =>
      file(`/Users/test/gitrepos/${name}/file.ts`),
    );

    expect(deriveSiblingSearchRoots({ touchedPaths, workspaceRoot })).toEqual([
      "/Users/test/gitrepos/a",
      "/Users/test/gitrepos/b",
      "/Users/test/gitrepos/c",
      "/Users/test/gitrepos/d",
      "/Users/test/gitrepos/e",
    ]);
  });

  it("derives nothing when the workspace sits directly under a filesystem root", () => {
    const touchedPaths = [file("/other/src/file.ts"), file("C:/other/src/file.ts")];

    expect(deriveSiblingSearchRoots({ touchedPaths, workspaceRoot: "/repo" })).toEqual([]);
    expect(deriveSiblingSearchRoots({ touchedPaths, workspaceRoot: "C:\\repo" })).toEqual([]);
  });
});
