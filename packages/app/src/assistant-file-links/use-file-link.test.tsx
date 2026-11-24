/**
 * @vitest-environment jsdom
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import React, { useCallback, useMemo, useState, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ToastApi } from "@/components/toast-host";
import type { InlinePathTarget } from "./parse";
import { AssistantFileLinkResolverProvider } from "./provider";
import type { DirectorySuggestionResult } from "./resolver";
import type { TouchedPath } from "./touched-paths";
import { useAssistantFileLinkActions, useFileLink } from "./use-file-link";
import type { OpenFileDisposition } from "@/workspace/file-open";

vi.mock("@/utils/open-external-url", () => ({
  openExternalUrl: vi.fn(async () => {}),
}));

const SOURCE = {
  href: "http://dumm.md",
  text: "dumm.md",
  markup: "linkify",
};

function resolvedSuggestions(
  entries: DirectorySuggestionResult["entries"],
): DirectorySuggestionResult {
  return { entries, error: null };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });

  return { promise, resolve, reject };
}

/**
 * Resolves a pending lookup and waits until React Query has delivered the result. It delivers on a
 * timer, which would otherwise fire after the test, when jsdom is gone.
 */
async function resolveLookupAndDeliver(
  lookup: ReturnType<typeof createDeferred<DirectorySuggestionResult>>,
  result: DirectorySuggestionResult,
): Promise<void> {
  await act(async () => {
    lookup.resolve(result);
    await lookup.promise;
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

interface OpenedFile {
  target: InlinePathTarget;
  disposition: OpenFileDisposition;
}

function openedPaths(openedFiles: OpenedFile[]): string[] {
  return openedFiles.map((opened) => opened.target.path);
}

interface TestClient {
  getDirectorySuggestions: (input: {
    query: string;
    cwd: string;
    includeFiles: true;
    includeDirectories: false;
    matchMode: "suffix";
    limit: number;
  }) => Promise<DirectorySuggestionResult>;
  listDirectory?: (root: string, path: string) => Promise<unknown>;
}

function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

function createToast(): ToastApi {
  return {
    show: vi.fn<ToastApi["show"]>(),
    copied: vi.fn<ToastApi["copied"]>(),
    error: vi.fn<ToastApi["error"]>(),
  };
}

function createWrapper(input: {
  client: TestClient;
  openedFiles: OpenedFile[];
  onOpenExternalUrl?: (url: string) => void;
  toast?: ToastApi;
  touchedPaths?: TouchedPath[];
}) {
  const queryClient = createQueryClient();
  return function Wrapper({ children }: { children: ReactNode }) {
    const openWorkspaceFile = useCallback(
      (target: InlinePathTarget, disposition: OpenFileDisposition) => {
        input.openedFiles.push({ target, disposition });
      },
      [],
    );

    return (
      <QueryClientProvider client={queryClient}>
        <AssistantFileLinkResolverProvider
          client={input.client}
          serverId="server-1"
          workspaceRoot="/Users/test/project"
          touchedPaths={input.touchedPaths}
          onOpenWorkspaceFile={openWorkspaceFile}
          onOpenExternalUrl={input.onOpenExternalUrl}
          toast={input.toast}
        >
          {children}
        </AssistantFileLinkResolverProvider>
      </QueryClientProvider>
    );
  };
}

describe("useFileLink", () => {
  // Lookups resolve after a test's last assertion; an unmounted hook cannot re-render
  // once jsdom is torn down.
  afterEach(() => {
    cleanup();
  });

  it("delegates external links to the workspace opener", async () => {
    const onOpenExternalUrl = vi.fn();
    const { result } = renderHook(
      () =>
        useFileLink({
          href: "https://example.com/docs",
          text: "Paseo docs",
          markup: "link",
        }),
      {
        wrapper: createWrapper({
          client: { getDirectorySuggestions: vi.fn() },
          openedFiles: [],
          onOpenExternalUrl,
        }),
      },
    );

    act(() => {
      result.current.onPress();
    });

    await waitFor(() => {
      expect(onOpenExternalUrl).toHaveBeenCalledWith("https://example.com/docs");
    });
  });

  it("returns the same object across no-op parent rerenders", () => {
    const getDirectorySuggestions = vi.fn(async () => resolvedSuggestions([]));
    const queryClient = createQueryClient();
    const Provider = AssistantFileLinkResolverProvider as React.ComponentType<
      Omit<React.ComponentProps<typeof AssistantFileLinkResolverProvider>, "children"> & {
        children?: ReactNode;
      }
    >;

    function ChurningProviderWrapper({ children }: { children: ReactNode }) {
      return React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(
          Provider,
          {
            client: { getDirectorySuggestions },
            serverId: "server-1",
            workspaceRoot: "/Users/test/project",
            onOpenWorkspaceFile: () => {},
            toast: createToast(),
          },
          children,
        ),
      );
    }

    const { result, rerender } = renderHook(() => useFileLink({ ...SOURCE }), {
      wrapper: ChurningProviderWrapper,
    });
    const first = result.current;

    rerender();

    expect(result.current).toBe(first);
    expect(result.current.onHoverIn).toBe(first.onHoverIn);
    expect(result.current.onPress).toBe(first.onPress);
    expect(result.current.open).toBe(first.open);
  });

  it("does not cache unresolved lookups forever", async () => {
    const getDirectorySuggestions = vi
      .fn()
      .mockResolvedValueOnce(resolvedSuggestions([]))
      .mockResolvedValueOnce(resolvedSuggestions([{ path: "docs/dumm.md", kind: "file" }]));
    const openedFiles: OpenedFile[] = [];
    const toast = createToast();
    const { result } = renderHook(() => useFileLink(SOURCE), {
      wrapper: createWrapper({
        client: { getDirectorySuggestions },
        openedFiles,
        toast,
      }),
    });

    act(() => {
      result.current.onPress();
    });
    await waitFor(() => {
      expect(toast.show).toHaveBeenCalledWith("No file found for dumm.md", {
        variant: "error",
        testID: "assistant-file-link-not-found-toast",
      });
    });

    act(() => {
      result.current.onPress();
    });
    await waitFor(() => {
      expect(openedFiles).toEqual([
        {
          target: {
            raw: "dumm.md",
            path: "/Users/test/project/docs/dumm.md",
            lineStart: undefined,
            lineEnd: undefined,
          },
          disposition: "preferred",
        },
      ]);
    });
    expect(getDirectorySuggestions).toHaveBeenCalledTimes(2);
  });

  it("click retries after hover prefetch fails", async () => {
    const getDirectorySuggestions = vi
      .fn()
      .mockRejectedValueOnce(new Error("daemon unavailable"))
      .mockResolvedValueOnce(resolvedSuggestions([{ path: "docs/dumm.md", kind: "file" }]));
    const openedFiles: OpenedFile[] = [];
    const { result } = renderHook(() => useFileLink(SOURCE), {
      wrapper: createWrapper({
        client: { getDirectorySuggestions },
        openedFiles,
      }),
    });

    act(() => {
      result.current.onHoverIn();
    });
    await waitFor(() => {
      expect(getDirectorySuggestions).toHaveBeenCalledTimes(1);
    });

    act(() => {
      result.current.onPress();
    });
    await waitFor(() => {
      expect(openedFiles).toHaveLength(1);
    });
    expect(getDirectorySuggestions).toHaveBeenCalledTimes(2);
  });

  it("dedupes two links pointing at the same source", async () => {
    const deferred = createDeferred<DirectorySuggestionResult>();
    const getDirectorySuggestions = vi.fn(() => deferred.promise);
    const openedFiles: OpenedFile[] = [];
    const { result } = renderHook(
      () => ({
        first: useFileLink(SOURCE),
        second: useFileLink(SOURCE),
      }),
      {
        wrapper: createWrapper({
          client: { getDirectorySuggestions },
          openedFiles,
        }),
      },
    );

    act(() => {
      result.current.first.onHoverIn();
      result.current.second.onHoverIn();
    });
    await waitFor(() => {
      expect(getDirectorySuggestions).toHaveBeenCalledTimes(1);
    });
    deferred.resolve(resolvedSuggestions([{ path: "docs/dumm.md", kind: "file" }]));
    await waitFor(() => {
      expect(result.current.first.target?.path).toBe("/Users/test/project/docs/dumm.md");
      expect(result.current.second.target?.path).toBe("/Users/test/project/docs/dumm.md");
    });
  });

  it("hover then click uses the prefetched result", async () => {
    const getDirectorySuggestions = vi.fn(async () =>
      resolvedSuggestions([{ path: "docs/dumm.md", kind: "file" }]),
    );
    const openedFiles: OpenedFile[] = [];
    const { result } = renderHook(() => useFileLink(SOURCE), {
      wrapper: createWrapper({
        client: { getDirectorySuggestions },
        openedFiles,
      }),
    });

    act(() => {
      result.current.onHoverIn();
    });
    await waitFor(() => {
      expect(result.current.target?.path).toBe("/Users/test/project/docs/dumm.md");
    });

    act(() => {
      result.current.onPress();
    });
    await waitFor(() => {
      expect(openedFiles).toHaveLength(1);
    });
    expect(getDirectorySuggestions).toHaveBeenCalledTimes(1);
  });

  it("does not open a stale result after the workspace changes", async () => {
    const deferred = createDeferred<DirectorySuggestionResult>();
    const getDirectorySuggestions = vi.fn(() => deferred.promise);
    const openedFiles: OpenedFile[] = [];
    const queryClient = createQueryClient();

    function Wrapper({ children }: { children: ReactNode }) {
      const [workspaceRoot, setWorkspaceRoot] = useState("/Users/test/project");
      const client = useMemo(() => ({ getDirectorySuggestions }), []);
      const openWorkspaceFile = useCallback(
        (target: InlinePathTarget, disposition: OpenFileDisposition) => {
          openedFiles.push({ target, disposition });
        },
        [],
      );
      return (
        <QueryClientProvider client={queryClient}>
          <AssistantFileLinkResolverProvider
            client={client}
            serverId="server-1"
            workspaceRoot={workspaceRoot}
            onOpenWorkspaceFile={openWorkspaceFile}
          >
            <WorkspaceSwitchContext.Provider value={setWorkspaceRoot}>
              {children}
            </WorkspaceSwitchContext.Provider>
          </AssistantFileLinkResolverProvider>
        </QueryClientProvider>
      );
    }

    const { result } = renderHook(
      () => ({
        link: useFileLink(SOURCE),
        setWorkspaceRoot: React.useContext(WorkspaceSwitchContext),
      }),
      { wrapper: Wrapper },
    );

    act(() => {
      result.current.link.onPress();
    });
    act(() => {
      result.current.setWorkspaceRoot("/Users/test/other");
    });
    await resolveLookupAndDeliver(
      deferred,
      resolvedSuggestions([{ path: "docs/dumm.md", kind: "file" }]),
    );

    expect(getDirectorySuggestions).toHaveBeenCalledTimes(1);
    expect(openedFiles).toEqual([]);
  });
});

describe("inspecting a link before acting on it", () => {
  afterEach(() => {
    cleanup();
  });

  /** A workspace holding `docs/notes.md` and the folder `src/utils`. */
  function inspectLinks(toast?: ToastApi) {
    const client: TestClient = {
      getDirectorySuggestions: async ({ query }) =>
        resolvedSuggestions(query === "notes.md" ? [{ path: "docs/notes.md", kind: "file" }] : []),
      listDirectory: async (_root, path) => {
        if (path !== "src/utils") throw new Error("not a directory");
        return {};
      },
    };
    return renderHook(() => useAssistantFileLinkActions(), {
      wrapper: createWrapper({ client, openedFiles: [], toast }),
    }).result.current;
  }

  function pathInspection(inspection: ReturnType<ReturnType<typeof inspectLinks>["inspect"]>) {
    if (inspection?.kind !== "path") throw new Error("Expected a path link");
    return inspection;
  }

  it("reports a web link by its URL", () => {
    const links = inspectLinks();

    expect(links.inspect({ href: "https://example.test/doc" })).toEqual({
      kind: "url",
      url: "https://example.test/doc",
    });
  });

  it("finds the file a bare name refers to without opening it", async () => {
    const links = inspectLinks();
    const report = pathInspection(
      links.inspect({ href: "notes.md", text: "notes.md", markup: "linkify" }),
    );

    expect(report.written.kind).toBe("file");
    await expect(report.lookup()).resolves.toEqual({ path: "docs/notes.md", kind: "file" });
  });

  it("tells a folder from a file by asking the host", async () => {
    const links = inspectLinks();

    await expect(pathInspection(links.inspect({ href: "src/utils" })).lookup()).resolves.toEqual({
      path: "src/utils",
      kind: "directory",
    });
  });

  it("knows a trailing slash names a folder before asking", () => {
    const links = inspectLinks();

    expect(pathInspection(links.inspect({ href: "src/utils/" })).written.kind).toBe("directory");
  });

  it("says a name was not found only when asked to", async () => {
    const toast = createToast();
    const missing = pathInspection(
      inspectLinks(toast).inspect({ href: "gone.md", text: "gone.md", markup: "linkify" }),
    );

    await expect(missing.lookup()).resolves.toBeNull();
    expect(toast.show).not.toHaveBeenCalled();

    missing.reportNotFound();
    expect(toast.show).toHaveBeenCalledWith(expect.stringContaining("gone.md"), {
      variant: "error",
      testID: "assistant-file-link-not-found-toast",
    });
  });
});

describe("useFileLink outside the workspace", () => {
  const INLINE_SOURCE = {
    href: "form/Code.js:12",
    text: "form/Code.js:12",
    sourceType: "inline-code" as const,
  };
  const DEV_SUPPORT_CODE = "/Users/test/dev-support/form/Code.js";

  afterEach(() => {
    cleanup();
  });

  it("opens a file the chat touched when the workspace has no match", async () => {
    const getDirectorySuggestions = vi.fn(async () => resolvedSuggestions([]));
    const openedFiles: OpenedFile[] = [];
    const { result } = renderHook(() => useFileLink(INLINE_SOURCE), {
      wrapper: createWrapper({
        client: { getDirectorySuggestions },
        openedFiles,
        touchedPaths: [
          { path: "/Users/test/dev-support/xform/Code.js", kind: "file" },
          { path: DEV_SUPPORT_CODE, kind: "file" },
        ],
      }),
    });

    act(() => {
      result.current.onPress();
    });
    await waitFor(() => {
      expect(openedFiles).toEqual([
        {
          target: {
            raw: "form/Code.js:12",
            path: DEV_SUPPORT_CODE,
            lineStart: 12,
            lineEnd: undefined,
          },
          disposition: "preferred",
        },
      ]);
    });
    expect(getDirectorySuggestions).toHaveBeenCalledTimes(1);
  });

  it("searches the sibling repo of a touched path when no touched file matches", async () => {
    const getDirectorySuggestions = vi.fn(async (input: { cwd: string }) =>
      input.cwd === "/Users/test/dev-support"
        ? resolvedSuggestions([{ path: "form/Code.js", kind: "file" }])
        : resolvedSuggestions([]),
    );
    const openedFiles: OpenedFile[] = [];
    const { result } = renderHook(() => useFileLink(INLINE_SOURCE), {
      wrapper: createWrapper({
        client: { getDirectorySuggestions },
        openedFiles,
        touchedPaths: [{ path: "/Users/test/dev-support/README.md", kind: "file" }],
      }),
    });

    act(() => {
      result.current.onPress();
    });
    await waitFor(() => {
      expect(openedPaths(openedFiles)).toEqual([DEV_SUPPORT_CODE]);
    });
    expect(getDirectorySuggestions.mock.calls.map(([input]) => input.cwd)).toEqual([
      "/Users/test/project",
      "/Users/test/dev-support",
    ]);
  });

  it("shows the not-found toast when neither the workspace nor touched paths match", async () => {
    const getDirectorySuggestions = vi.fn(async () => resolvedSuggestions([]));
    const openedFiles: OpenedFile[] = [];
    const toast = createToast();
    const { result } = renderHook(() => useFileLink(INLINE_SOURCE), {
      wrapper: createWrapper({
        client: { getDirectorySuggestions },
        openedFiles,
        toast,
        touchedPaths: [{ path: "/Users/test/dev-support/README.md", kind: "file" }],
      }),
    });

    act(() => {
      result.current.onPress();
    });
    await waitFor(() => {
      expect(toast.show).toHaveBeenCalledWith("No file found for form/Code.js:12", {
        variant: "error",
        testID: "assistant-file-link-not-found-toast",
      });
    });
    expect(openedFiles).toEqual([]);
  });

  it("does not reuse a cached result after the chat touches a newer match", async () => {
    const getDirectorySuggestions = vi.fn(async () => resolvedSuggestions([]));
    const openedFiles: OpenedFile[] = [];
    const queryClient = createQueryClient();
    const archiveCode = "/Users/test/archive/form/Code.js";

    function Wrapper({ children }: { children: ReactNode }) {
      const [touchedPaths, setTouchedPaths] = useState<TouchedPath[]>([
        { path: archiveCode, kind: "file" },
      ]);
      const client = useMemo(() => ({ getDirectorySuggestions }), []);
      const openWorkspaceFile = useCallback(
        (target: InlinePathTarget, disposition: OpenFileDisposition) => {
          openedFiles.push({ target, disposition });
        },
        [],
      );
      return (
        <QueryClientProvider client={queryClient}>
          <AssistantFileLinkResolverProvider
            client={client}
            serverId="server-1"
            workspaceRoot="/Users/test/project"
            touchedPaths={touchedPaths}
            onOpenWorkspaceFile={openWorkspaceFile}
          >
            <TouchedPathsContext.Provider value={setTouchedPaths}>
              {children}
            </TouchedPathsContext.Provider>
          </AssistantFileLinkResolverProvider>
        </QueryClientProvider>
      );
    }

    const { result } = renderHook(
      () => ({
        link: useFileLink(INLINE_SOURCE),
        setTouchedPaths: React.useContext(TouchedPathsContext),
      }),
      { wrapper: Wrapper },
    );

    act(() => {
      result.current.link.onPress();
    });
    await waitFor(() => {
      expect(openedPaths(openedFiles)).toEqual([archiveCode]);
    });

    act(() => {
      result.current.setTouchedPaths([
        { path: DEV_SUPPORT_CODE, kind: "file" },
        { path: archiveCode, kind: "file" },
      ]);
    });
    act(() => {
      result.current.link.onPress();
    });
    await waitFor(() => {
      expect(openedPaths(openedFiles)).toEqual([archiveCode, DEV_SUPPORT_CODE]);
    });
  });
});

const WorkspaceSwitchContext = React.createContext<(workspaceRoot: string) => void>(() => {});
const TouchedPathsContext = React.createContext<(touchedPaths: TouchedPath[]) => void>(() => {});
