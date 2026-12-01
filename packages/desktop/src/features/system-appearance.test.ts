import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";

import { forwardSystemAppearance, SYSTEM_APPEARANCE_EVENT } from "./system-appearance";

class FakeNativeTheme extends EventEmitter {
  shouldUseDarkColors = false;
}

function createFakeWindow(input: { destroyed?: boolean } = {}) {
  const sent: Array<{ channel: string; payload: unknown }> = [];
  return {
    sent,
    isDestroyed: () => input.destroyed ?? false,
    webContents: {
      send: (channel: string, payload: unknown) => {
        sent.push({ channel, payload });
      },
    },
  };
}

describe("forwardSystemAppearance", () => {
  it("tells every open window whether the system appearance is now dark", () => {
    const nativeTheme = new FakeNativeTheme();
    const first = createFakeWindow();
    const second = createFakeWindow();
    forwardSystemAppearance({ nativeTheme, getWindows: () => [first, second] });

    nativeTheme.shouldUseDarkColors = true;
    nativeTheme.emit("updated");

    const expected = [{ channel: SYSTEM_APPEARANCE_EVENT, payload: { dark: true } }];
    expect(first.sent).toEqual(expected);
    expect(second.sent).toEqual(expected);
  });

  it("reads the appearance at the time of each update", () => {
    const nativeTheme = new FakeNativeTheme();
    const win = createFakeWindow();
    forwardSystemAppearance({ nativeTheme, getWindows: () => [win] });

    nativeTheme.shouldUseDarkColors = true;
    nativeTheme.emit("updated");
    nativeTheme.shouldUseDarkColors = false;
    nativeTheme.emit("updated");

    expect(win.sent.map((message) => message.payload)).toEqual([{ dark: true }, { dark: false }]);
  });

  it("skips windows that are being destroyed", () => {
    const nativeTheme = new FakeNativeTheme();
    const destroyed = createFakeWindow({ destroyed: true });
    forwardSystemAppearance({ nativeTheme, getWindows: () => [destroyed] });

    nativeTheme.emit("updated");

    expect(destroyed.sent).toEqual([]);
  });

  it("uses the renderer event channel the preload bridge listens on", () => {
    expect(SYSTEM_APPEARANCE_EVENT).toBe("paseo:event:system-appearance");
  });
});
