// A parked browser tab stays paintable so automation and screenshots keep working, which means
// Chromium never treats it as hidden: its timers, animations and sockets run at full rate and
// every frame is recomposited. Freezing it through CDP stops that until the tab is needed again.
// Chromium resumes frozen pages on its own whenever the host window is hidden and shown again
// (minimise, screen lock, sleep), so a parked tab gets its freeze reasserted on an interval.
export const FREEZE_DELAY_MS = 5_000;
export const REFREEZE_INTERVAL_MS = 10_000;

type WebLifecycleState = "frozen" | "active";

export interface FreezableContents {
  readonly id: number;
  isDestroyed(): boolean;
  once(event: "destroyed", listener: () => void): void;
}

export interface BrowserFreezerDeps<Contents extends FreezableContents> {
  schedule(callback: () => void, delayMs: number): () => void;
  sendCommand(
    contents: Contents,
    method: string,
    params: Record<string, unknown>,
  ): Promise<unknown>;
  isAudible(contents: Contents): boolean;
  warn(message: string, details: Record<string, unknown>): void;
}

export interface BrowserFreezer<Contents extends FreezableContents> {
  park(browserId: string, contents: Contents): void;
  present(browserId: string): void;
  forget(browserId: string): void;
  runAwake<T>(browserId: string, task: () => Promise<T>): Promise<T>;
}

interface TabState<Contents> {
  contents: Contents;
  parked: boolean;
  frozen: boolean;
  cancelPendingFreeze: (() => void) | null;
}

export function createBrowserFreezer<Contents extends FreezableContents>(
  deps: BrowserFreezerDeps<Contents>,
): BrowserFreezer<Contents> {
  const tabs = new Map<string, TabState<Contents>>();
  const automationHolds = new Map<string, number>();

  function isHeldByAutomation(browserId: string): boolean {
    return (automationHolds.get(browserId) ?? 0) > 0;
  }

  async function setLifecycleState(
    browserId: string,
    tab: TabState<Contents>,
    state: WebLifecycleState,
  ): Promise<boolean> {
    try {
      await deps.sendCommand(tab.contents, "Page.setWebLifecycleState", { state });
      return true;
    } catch (error) {
      deps.warn("[browser-freeze] failed to set lifecycle state", {
        browserId,
        webContentsId: tab.contents.id,
        state,
        error,
      });
      return false;
    }
  }

  function cancelPendingFreeze(tab: TabState<Contents>): void {
    tab.cancelPendingFreeze?.();
    tab.cancelPendingFreeze = null;
  }

  async function wake(browserId: string, tab: TabState<Contents>): Promise<void> {
    cancelPendingFreeze(tab);
    const wasFrozen = tab.frozen;
    tab.frozen = false;
    if (wasFrozen && !tab.contents.isDestroyed()) {
      await setLifecycleState(browserId, tab, "active");
    }
  }

  function scheduleFreeze(browserId: string, tab: TabState<Contents>, delayMs: number): void {
    cancelPendingFreeze(tab);
    tab.cancelPendingFreeze = deps.schedule(() => {
      tab.cancelPendingFreeze = null;
      void freeze(browserId, tab);
    }, delayMs);
  }

  function armFreeze(browserId: string, tab: TabState<Contents>): void {
    scheduleFreeze(browserId, tab, FREEZE_DELAY_MS);
  }

  async function freeze(browserId: string, tab: TabState<Contents>): Promise<void> {
    if (tabs.get(browserId) !== tab || !tab.parked) {
      return;
    }
    if (isHeldByAutomation(browserId) || tab.contents.isDestroyed()) {
      return;
    }
    if (deps.isAudible(tab.contents)) {
      tab.frozen = false;
      armFreeze(browserId, tab);
      return;
    }
    tab.frozen = true;
    if (!(await setLifecycleState(browserId, tab, "frozen"))) {
      tab.frozen = false;
      return;
    }
    if (tab.frozen && tab.parked && !tab.cancelPendingFreeze) {
      scheduleFreeze(browserId, tab, REFREEZE_INTERVAL_MS);
    }
  }

  function track(browserId: string, contents: Contents): TabState<Contents> {
    const existing = tabs.get(browserId);
    if (existing?.contents === contents) {
      return existing;
    }
    if (existing) {
      void wake(browserId, existing);
    }
    const tab: TabState<Contents> = {
      contents,
      parked: false,
      frozen: false,
      cancelPendingFreeze: null,
    };
    tabs.set(browserId, tab);
    contents.once("destroyed", () => {
      if (tabs.get(browserId) === tab) {
        cancelPendingFreeze(tab);
        tabs.delete(browserId);
      }
    });
    return tab;
  }

  return {
    park(browserId, contents) {
      const tab = track(browserId, contents);
      tab.parked = true;
      if (isHeldByAutomation(browserId)) {
        return;
      }
      if (tab.frozen) {
        void freeze(browserId, tab);
      } else {
        armFreeze(browserId, tab);
      }
    },

    present(browserId) {
      const tab = tabs.get(browserId);
      if (!tab) {
        return;
      }
      tab.parked = false;
      void wake(browserId, tab);
    },

    forget(browserId) {
      const tab = tabs.get(browserId);
      if (!tab) {
        return;
      }
      tabs.delete(browserId);
      void wake(browserId, tab);
    },

    async runAwake(browserId, task) {
      automationHolds.set(browserId, (automationHolds.get(browserId) ?? 0) + 1);
      try {
        const tab = tabs.get(browserId);
        if (tab) {
          await wake(browserId, tab);
        }
        return await task();
      } finally {
        const remaining = (automationHolds.get(browserId) ?? 1) - 1;
        if (remaining > 0) {
          automationHolds.set(browserId, remaining);
        } else {
          automationHolds.delete(browserId);
          const tab = tabs.get(browserId);
          if (tab?.parked && !tab.frozen) {
            armFreeze(browserId, tab);
          }
        }
      }
    },
  };
}
