import { useEffect } from "react";
import { Platform } from "react-native";
import { StyleSheet, UnistyleDependency, UnistylesRuntime } from "react-native-unistyles";
import { getDesktopHost } from "@/desktop/host";
import { listenToDesktopEvent } from "@/desktop/electron/events";
import { DEFAULT_THEME_PREFERENCE } from "@/hooks/use-settings";
import type { PluginThemeOption } from "@/plugins/themes";
import { PLUGIN_THEME_PREFERENCE, type ThemePreference } from "@/styles/theme";

type ColorScheme = "light" | "dark";

const DARK_SCHEME_QUERY = "(prefers-color-scheme: dark)";
const MEDIA_QUERY_CATCH_UP_MS = 500;

export interface ThemeResyncEnvironment {
  platform: string;
  window:
    | (Pick<Window, "matchMedia"> & {
        addEventListener(type: "focus", listener: () => void): void;
        removeEventListener(type: "focus", listener: () => void): void;
      })
    | undefined;
  document:
    | (Pick<Document, "visibilityState"> & {
        addEventListener(type: "visibilitychange", listener: () => void): void;
        removeEventListener(type: "visibilitychange", listener: () => void): void;
      })
    | undefined;
  listenToSystemAppearance: ((handler: (payload: unknown) => void) => Promise<() => void>) | null;
}

export function resolveBuiltInThemePreference(
  preference: ThemePreference,
): Exclude<ThemePreference, typeof PLUGIN_THEME_PREFERENCE> {
  return preference === PLUGIN_THEME_PREFERENCE ? DEFAULT_THEME_PREFERENCE : preference;
}

export function followsSystemColorScheme(input: {
  preference: ThemePreference;
  contributedTheme: PluginThemeOption | null;
}): boolean {
  if (input.contributedTheme) return false;
  return resolveBuiltInThemePreference(input.preference) === "auto";
}

function readSystemAppearancePayload(payload: unknown): ColorScheme | null {
  if (typeof payload !== "object" || payload === null || !("dark" in payload)) return null;
  if (typeof payload.dark !== "boolean") return null;
  return payload.dark ? "dark" : "light";
}

// OS appearance switches (notably across sleep in Electron) can update CSS media queries
// without firing matchMedia change events, which is all Unistyles web listens to.
export function startThemeResync(environment: ThemeResyncEnvironment): () => void {
  const { window, document } = environment;
  if (environment.platform !== "web" || !window || !document) return () => {};

  const readMediaScheme = (): ColorScheme =>
    window.matchMedia(DARK_SCHEME_QUERY).matches ? "dark" : "light";

  let deliveredScheme = readMediaScheme();
  let catchUpTimer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  let unlistenSystemAppearance: (() => void) | null = null;

  const resync = (systemScheme: ColorScheme): void => {
    const mediaScheme = readMediaScheme();
    if (systemScheme === deliveredScheme || mediaScheme !== systemScheme) return;
    const themeName = UnistylesRuntime.themeName;
    if (!themeName) return;
    UnistylesRuntime.updateTheme(themeName, (theme) => theme);
    deliveredScheme = mediaScheme;
  };

  const stopTrackingDelivered = StyleSheet.addChangeListener((dependencies) => {
    if (dependencies.includes(UnistyleDependency.Theme)) deliveredScheme = readMediaScheme();
  });

  const onFocus = () => resync(readMediaScheme());
  const onVisibilityChange = () => {
    if (document.visibilityState === "visible") resync(readMediaScheme());
  };
  const onSystemAppearance = (payload: unknown) => {
    const systemScheme = readSystemAppearancePayload(payload);
    if (!systemScheme) return;
    resync(systemScheme);
    if (catchUpTimer) clearTimeout(catchUpTimer);
    catchUpTimer = setTimeout(() => {
      catchUpTimer = null;
      resync(readMediaScheme());
    }, MEDIA_QUERY_CATCH_UP_MS);
  };

  const listenToSystemAppearance = async () => {
    if (!environment.listenToSystemAppearance) return;
    try {
      const unlisten = await environment.listenToSystemAppearance(onSystemAppearance);
      if (stopped) unlisten();
      else unlistenSystemAppearance = unlisten;
    } catch {
      // Without the desktop bridge, focus and visibility still resync.
    }
  };

  window.addEventListener("focus", onFocus);
  document.addEventListener("visibilitychange", onVisibilityChange);
  void listenToSystemAppearance();

  return () => {
    stopped = true;
    if (catchUpTimer) clearTimeout(catchUpTimer);
    unlistenSystemAppearance?.();
    stopTrackingDelivered();
    window.removeEventListener("focus", onFocus);
    document.removeEventListener("visibilitychange", onVisibilityChange);
  };
}

export function useThemeResync(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    return startThemeResync({
      platform: Platform.OS,
      window: typeof window === "undefined" ? undefined : window,
      document: typeof document === "undefined" ? undefined : document,
      listenToSystemAppearance:
        typeof getDesktopHost()?.events?.on === "function"
          ? (handler) => listenToDesktopEvent("system-appearance", handler)
          : null,
    });
  }, [enabled]);
}
