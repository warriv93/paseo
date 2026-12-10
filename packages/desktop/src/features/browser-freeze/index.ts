import type { WebContents } from "electron";
import log from "electron-log/main";
import { createBrowserFreezer, type BrowserFreezer } from "./freezer.js";

export { FREEZE_DELAY_MS, type BrowserFreezer } from "./freezer.js";

export function createElectronBrowserFreezer(): BrowserFreezer<WebContents> {
  return createBrowserFreezer<WebContents>({
    schedule: (callback, delayMs) => {
      const timer = setTimeout(callback, delayMs);
      return () => clearTimeout(timer);
    },
    sendCommand: async (contents, method, params) => {
      if (!contents.debugger.isAttached()) {
        contents.debugger.attach("1.3");
      }
      return contents.debugger.sendCommand(method, params);
    },
    isAudible: (contents) => contents.isCurrentlyAudible(),
    warn: (message, details) => log.warn(message, details),
  });
}
