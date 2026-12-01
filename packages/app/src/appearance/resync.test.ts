import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lightTheme } from "@/styles/theme";
import { followsSystemColorScheme, startThemeResync, type ThemeResyncEnvironment } from "./resync";

const { media, unistyles } = vi.hoisted(() => {
  const mediaState = { dark: false };
  const changeListeners = new Set<(dependencies: number[]) => void>();
  return {
    media: mediaState,
    unistyles: {
      changeListeners,
      runtime: {
        get themeName() {
          return mediaState.dark ? "dark" : "light";
        },
        updateTheme: vi.fn(),
      },
    },
  };
});

vi.mock("react-native-unistyles", async (importOriginal) => {
  const original = await importOriginal<typeof import("react-native-unistyles")>();
  return {
    ...original,
    UnistyleDependency: { Theme: 0, ThemeName: 1, AdaptiveThemes: 2, ColorScheme: 3 },
    UnistylesRuntime: unistyles.runtime,
    StyleSheet: {
      ...original.StyleSheet,
      addChangeListener: (listener: (dependencies: number[]) => void) => {
        unistyles.changeListeners.add(listener);
        return () => unistyles.changeListeners.delete(listener);
      },
    },
  };
});

type Listener = () => void;

function createFakeTarget() {
  const listeners = new Map<string, Set<Listener>>();
  return {
    listeners,
    addEventListener: (type: string, listener: Listener) => {
      const set = listeners.get(type) ?? new Set<Listener>();
      set.add(listener);
      listeners.set(type, set);
    },
    removeEventListener: (type: string, listener: Listener) => {
      listeners.get(type)?.delete(listener);
    },
    dispatch: (type: string) => {
      for (const listener of listeners.get(type) ?? []) listener();
    },
    listenerCount: () => Array.from(listeners.values()).reduce((sum, set) => sum + set.size, 0),
  };
}

function createEnvironment(overrides: Partial<ThemeResyncEnvironment> = {}) {
  const window = createFakeTarget();
  const document = Object.assign(createFakeTarget(), {
    visibilityState: "visible" as DocumentVisibilityState,
  });
  const systemAppearance = {
    handler: null as ((payload: unknown) => void) | null,
    unlisten: vi.fn(),
  };
  const environment: ThemeResyncEnvironment = {
    platform: "web",
    window: Object.assign(window, {
      matchMedia: (query: string) =>
        ({ matches: query === "(prefers-color-scheme: dark)" && media.dark }) as MediaQueryList,
    }),
    document,
    listenToSystemAppearance: async (handler) => {
      systemAppearance.handler = handler;
      return systemAppearance.unlisten;
    },
    ...overrides,
  };
  return { environment, window, document, systemAppearance };
}

function emitUnistylesChange(dependencies: number[]): void {
  for (const listener of unistyles.changeListeners) listener(dependencies);
}

describe("followsSystemColorScheme", () => {
  const contributedTheme = { id: "acme", theme: lightTheme } as never;

  it("follows the system for the auto preference", () => {
    expect(followsSystemColorScheme({ preference: "auto", contributedTheme: null })).toBe(true);
  });

  it("does not follow the system for an explicit theme", () => {
    expect(followsSystemColorScheme({ preference: "dark", contributedTheme: null })).toBe(false);
    expect(followsSystemColorScheme({ preference: "light", contributedTheme: null })).toBe(false);
  });

  it("does not follow the system while a plugin theme is applied", () => {
    expect(followsSystemColorScheme({ preference: "plugin", contributedTheme })).toBe(false);
  });

  it("follows the system when the selected plugin theme is missing, like the default preference", () => {
    expect(followsSystemColorScheme({ preference: "plugin", contributedTheme: null })).toBe(true);
  });
});

describe("startThemeResync", () => {
  let stop: () => void = () => {};

  beforeEach(() => {
    media.dark = false;
    unistyles.runtime.updateTheme.mockClear();
    unistyles.changeListeners.clear();
  });

  afterEach(() => {
    stop();
    vi.useRealTimers();
  });

  it("re-emits the theme on focus when the system scheme changed without Unistyles noticing", () => {
    const { environment, window } = createEnvironment();
    stop = startThemeResync(environment);

    media.dark = true;
    window.dispatch("focus");

    expect(unistyles.runtime.updateTheme).toHaveBeenCalledTimes(1);
    expect(unistyles.runtime.updateTheme.mock.calls[0]?.[0]).toBe("dark");
  });

  it("re-emits without changing the stored theme", () => {
    const { environment, window } = createEnvironment();
    stop = startThemeResync(environment);

    media.dark = true;
    window.dispatch("focus");

    const updater = unistyles.runtime.updateTheme.mock.calls[0]?.[1] as (theme: object) => object;
    const theme = { colorScheme: "dark" };
    expect(updater(theme)).toBe(theme);
  });

  it("does nothing on focus when the scheme is unchanged", () => {
    const { environment, window } = createEnvironment();
    stop = startThemeResync(environment);

    window.dispatch("focus");

    expect(unistyles.runtime.updateTheme).not.toHaveBeenCalled();
  });

  it("re-emits once per change, not on every later focus", () => {
    const { environment, window } = createEnvironment();
    stop = startThemeResync(environment);

    media.dark = true;
    window.dispatch("focus");
    window.dispatch("focus");

    expect(unistyles.runtime.updateTheme).toHaveBeenCalledTimes(1);
  });

  it("does nothing when Unistyles already delivered the new scheme itself", () => {
    const { environment, window } = createEnvironment();
    stop = startThemeResync(environment);

    media.dark = true;
    emitUnistylesChange([3, 0, 1]);
    window.dispatch("focus");

    expect(unistyles.runtime.updateTheme).not.toHaveBeenCalled();
  });

  it("ignores Unistyles changes that do not deliver a theme", () => {
    const { environment, window } = createEnvironment();
    stop = startThemeResync(environment);

    media.dark = true;
    emitUnistylesChange([2]);
    window.dispatch("focus");

    expect(unistyles.runtime.updateTheme).toHaveBeenCalledTimes(1);
  });

  it("re-emits when the document becomes visible after the scheme changed", () => {
    const { environment, document } = createEnvironment();
    stop = startThemeResync(environment);

    media.dark = true;
    document.visibilityState = "hidden";
    document.dispatch("visibilitychange");
    expect(unistyles.runtime.updateTheme).not.toHaveBeenCalled();

    document.visibilityState = "visible";
    document.dispatch("visibilitychange");
    expect(unistyles.runtime.updateTheme).toHaveBeenCalledTimes(1);
  });

  it("re-emits when the desktop reports a new system appearance", async () => {
    const { environment, systemAppearance } = createEnvironment();
    stop = startThemeResync(environment);
    await Promise.resolve();

    media.dark = true;
    systemAppearance.handler?.({ dark: true });

    expect(unistyles.runtime.updateTheme).toHaveBeenCalledTimes(1);
  });

  it("ignores a desktop report that matches what Unistyles delivered", async () => {
    const { environment, systemAppearance } = createEnvironment();
    stop = startThemeResync(environment);
    await Promise.resolve();

    systemAppearance.handler?.({ dark: false });
    systemAppearance.handler?.({ unexpected: true });

    expect(unistyles.runtime.updateTheme).not.toHaveBeenCalled();
  });

  it("waits for the media query to catch up with a desktop report before re-emitting", async () => {
    vi.useFakeTimers();
    const { environment, systemAppearance } = createEnvironment();
    stop = startThemeResync(environment);
    await Promise.resolve();

    systemAppearance.handler?.({ dark: true });
    expect(unistyles.runtime.updateTheme).not.toHaveBeenCalled();

    media.dark = true;
    vi.runAllTimers();
    expect(unistyles.runtime.updateTheme).toHaveBeenCalledTimes(1);
  });

  it("is a no-op on native platforms", () => {
    const listenToSystemAppearance = vi.fn(async () => () => {});
    const { environment, window, document } = createEnvironment({
      platform: "ios",
      listenToSystemAppearance,
    });
    stop = startThemeResync(environment);

    media.dark = true;
    window.dispatch("focus");

    expect(window.listenerCount() + document.listenerCount()).toBe(0);
    expect(listenToSystemAppearance).not.toHaveBeenCalled();
    expect(unistyles.changeListeners.size).toBe(0);
    expect(unistyles.runtime.updateTheme).not.toHaveBeenCalled();
  });

  it("works without the desktop bridge", () => {
    const { environment, window } = createEnvironment({ listenToSystemAppearance: null });
    stop = startThemeResync(environment);

    media.dark = true;
    window.dispatch("focus");

    expect(unistyles.runtime.updateTheme).toHaveBeenCalledTimes(1);
  });

  it("removes every listener when stopped", async () => {
    vi.useFakeTimers();
    const { environment, window, document, systemAppearance } = createEnvironment();
    const stopResync = startThemeResync(environment);
    await Promise.resolve();
    systemAppearance.handler?.({ dark: true });

    stopResync();
    media.dark = true;
    vi.runAllTimers();

    expect(window.listenerCount() + document.listenerCount()).toBe(0);
    expect(unistyles.changeListeners.size).toBe(0);
    expect(systemAppearance.unlisten).toHaveBeenCalledTimes(1);
    expect(unistyles.runtime.updateTheme).not.toHaveBeenCalled();
  });

  it("releases the desktop listener that resolves after stopping", async () => {
    const { environment, systemAppearance } = createEnvironment();
    const stopResync = startThemeResync(environment);
    stopResync();
    await Promise.resolve();
    await Promise.resolve();

    expect(systemAppearance.unlisten).toHaveBeenCalledTimes(1);
  });
});
