import type { NativeTheme } from "electron";

export const SYSTEM_APPEARANCE_EVENT = "paseo:event:system-appearance";

export interface SystemAppearancePayload {
  dark: boolean;
}

interface AppearanceWindow {
  isDestroyed(): boolean;
  webContents: { send(channel: string, payload: SystemAppearancePayload): void };
}

export function forwardSystemAppearance(input: {
  nativeTheme: Pick<NativeTheme, "on" | "shouldUseDarkColors">;
  getWindows: () => AppearanceWindow[];
}): void {
  input.nativeTheme.on("updated", () => {
    const payload: SystemAppearancePayload = { dark: input.nativeTheme.shouldUseDarkColors };
    for (const win of input.getWindows()) {
      if (win.isDestroyed()) continue;
      win.webContents.send(SYSTEM_APPEARANCE_EVENT, payload);
    }
  });
}
