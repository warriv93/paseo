import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createBrowserFreezer,
  FREEZE_DELAY_MS,
  REFREEZE_INTERVAL_MS,
  type FreezableContents,
} from "./freezer.js";

class FakeContents implements FreezableContents {
  public audible = false;
  public destroyed = false;
  public failingCommands = false;
  public readonly lifecycleStates: string[] = [];
  private readonly destroyedListeners: Array<() => void> = [];

  public constructor(public readonly id: number) {}

  public isDestroyed(): boolean {
    return this.destroyed;
  }

  public once(_event: "destroyed", listener: () => void): void {
    this.destroyedListeners.push(listener);
  }

  public destroy(): void {
    this.destroyed = true;
    for (const listener of this.destroyedListeners.splice(0)) {
      listener();
    }
  }
}

function createHarness() {
  const warnings: Array<{ message: string; details: Record<string, unknown> }> = [];
  const freezer = createBrowserFreezer<FakeContents>({
    schedule: (callback, delayMs) => {
      const timer = setTimeout(callback, delayMs);
      return () => clearTimeout(timer);
    },
    sendCommand: async (contents, method, params) => {
      if (contents.failingCommands) {
        throw new Error("Debugger is not attached");
      }
      if (method === "Page.setWebLifecycleState") {
        contents.lifecycleStates.push(String(params.state));
      }
      return {};
    },
    isAudible: (contents) => contents.audible,
    warn: (message, details) => warnings.push({ message, details }),
  });
  return { freezer, warnings };
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("parked tabs", () => {
  it("freezes a parked tab once the delay has passed", async () => {
    const { freezer } = createHarness();
    const tab = new FakeContents(1);

    freezer.park("browser-a", tab);
    await vi.advanceTimersByTimeAsync(FREEZE_DELAY_MS - 1);
    expect(tab.lifecycleStates).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);
    expect(tab.lifecycleStates).toEqual(["frozen"]);
  });

  it("does not freeze a tab presented before the delay", async () => {
    const { freezer } = createHarness();
    const tab = new FakeContents(1);

    freezer.park("browser-a", tab);
    await vi.advanceTimersByTimeAsync(FREEZE_DELAY_MS / 2);
    freezer.present("browser-a");
    await vi.advanceTimersByTimeAsync(FREEZE_DELAY_MS * 2);

    expect(tab.lifecycleStates).toEqual([]);
  });

  it("makes a frozen tab active again when it is presented", async () => {
    const { freezer } = createHarness();
    const tab = new FakeContents(1);

    freezer.park("browser-a", tab);
    await vi.advanceTimersByTimeAsync(FREEZE_DELAY_MS);
    freezer.present("browser-a");
    await vi.advanceTimersByTimeAsync(0);

    expect(tab.lifecycleStates).toEqual(["frozen", "active"]);
  });

  it("leaves an unfrozen tab alone when it is presented", async () => {
    const { freezer } = createHarness();
    const tab = new FakeContents(1);

    freezer.present("browser-a");
    freezer.park("browser-a", tab);
    freezer.present("browser-a");
    await vi.advanceTimersByTimeAsync(FREEZE_DELAY_MS);

    expect(tab.lifecycleStates).toEqual([]);
  });

  it("keeps an audible tab running and freezes it once it falls silent", async () => {
    const { freezer } = createHarness();
    const tab = new FakeContents(1);
    tab.audible = true;

    freezer.park("browser-a", tab);
    await vi.advanceTimersByTimeAsync(FREEZE_DELAY_MS * 3);
    expect(tab.lifecycleStates).toEqual([]);

    tab.audible = false;
    await vi.advanceTimersByTimeAsync(FREEZE_DELAY_MS);
    expect(tab.lifecycleStates).toEqual(["frozen"]);
  });

  it("reasserts the freeze while the tab stays parked, since Chromium resumes it when the window is shown again", async () => {
    const { freezer } = createHarness();
    const tab = new FakeContents(1);

    freezer.park("browser-a", tab);
    await vi.advanceTimersByTimeAsync(FREEZE_DELAY_MS + REFREEZE_INTERVAL_MS * 2);

    expect(tab.lifecycleStates).toEqual(["frozen", "frozen", "frozen"]);
  });

  it("stops reasserting the freeze once the tab is presented", async () => {
    const { freezer } = createHarness();
    const tab = new FakeContents(1);

    freezer.park("browser-a", tab);
    await vi.advanceTimersByTimeAsync(FREEZE_DELAY_MS);
    freezer.present("browser-a");
    await vi.advanceTimersByTimeAsync(REFREEZE_INTERVAL_MS * 3);

    expect(tab.lifecycleStates).toEqual(["frozen", "active"]);
  });

  it("refreezes a frozen tab at once when it is parked again", async () => {
    const { freezer } = createHarness();
    const tab = new FakeContents(1);

    freezer.park("browser-a", tab);
    await vi.advanceTimersByTimeAsync(FREEZE_DELAY_MS);
    freezer.park("browser-a", tab);
    await vi.advanceTimersByTimeAsync(0);

    expect(tab.lifecycleStates).toEqual(["frozen", "frozen"]);
  });

  it("keeps a tab that resumed with audio running until it falls silent", async () => {
    const { freezer } = createHarness();
    const tab = new FakeContents(1);

    freezer.park("browser-a", tab);
    await vi.advanceTimersByTimeAsync(FREEZE_DELAY_MS);
    tab.audible = true;
    await vi.advanceTimersByTimeAsync(REFREEZE_INTERVAL_MS + FREEZE_DELAY_MS * 2);
    expect(tab.lifecycleStates).toEqual(["frozen"]);

    tab.audible = false;
    await vi.advanceTimersByTimeAsync(FREEZE_DELAY_MS);
    expect(tab.lifecycleStates).toEqual(["frozen", "frozen"]);
  });

  it("freezes each parked tab on its own schedule", async () => {
    const { freezer } = createHarness();
    const first = new FakeContents(1);
    const second = new FakeContents(2);

    freezer.park("browser-a", first);
    await vi.advanceTimersByTimeAsync(FREEZE_DELAY_MS / 2);
    freezer.park("browser-b", second);
    await vi.advanceTimersByTimeAsync(FREEZE_DELAY_MS / 2);

    expect(first.lifecycleStates).toEqual(["frozen"]);
    expect(second.lifecycleStates).toEqual([]);
  });

  it("wakes the previous guest when a parked tab reports a new guest", async () => {
    const { freezer } = createHarness();
    const previous = new FakeContents(1);
    const replacement = new FakeContents(2);

    freezer.park("browser-a", previous);
    await vi.advanceTimersByTimeAsync(FREEZE_DELAY_MS);
    freezer.park("browser-a", replacement);
    await vi.advanceTimersByTimeAsync(FREEZE_DELAY_MS);

    expect(previous.lifecycleStates).toEqual(["frozen", "active"]);
    expect(replacement.lifecycleStates).toEqual(["frozen"]);
  });
});

describe("automation", () => {
  it("wakes a frozen tab before the command runs and refreezes it after the delay", async () => {
    const { freezer } = createHarness();
    const tab = new FakeContents(1);
    freezer.park("browser-a", tab);
    await vi.advanceTimersByTimeAsync(FREEZE_DELAY_MS);

    const statesSeenByCommand = await freezer.runAwake("browser-a", async () => [
      ...tab.lifecycleStates,
    ]);

    expect(statesSeenByCommand).toEqual(["frozen", "active"]);
    await vi.advanceTimersByTimeAsync(FREEZE_DELAY_MS - 1);
    expect(tab.lifecycleStates).toEqual(["frozen", "active"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(tab.lifecycleStates).toEqual(["frozen", "active", "frozen"]);
  });

  it("holds off freezing while a command runs", async () => {
    const { freezer } = createHarness();
    const tab = new FakeContents(1);
    const command = deferred();
    freezer.park("browser-a", tab);

    const running = freezer.runAwake("browser-a", () => command.promise);
    await vi.advanceTimersByTimeAsync(FREEZE_DELAY_MS * 3);
    expect(tab.lifecycleStates).toEqual([]);

    command.resolve();
    await running;
    await vi.advanceTimersByTimeAsync(FREEZE_DELAY_MS);
    expect(tab.lifecycleStates).toEqual(["frozen"]);
  });

  it("re-arms the freeze only after the last overlapping command finishes", async () => {
    const { freezer } = createHarness();
    const tab = new FakeContents(1);
    const first = deferred();
    const second = deferred();
    freezer.park("browser-a", tab);

    const firstRun = freezer.runAwake("browser-a", () => first.promise);
    const secondRun = freezer.runAwake("browser-a", () => second.promise);
    first.resolve();
    await firstRun;
    await vi.advanceTimersByTimeAsync(FREEZE_DELAY_MS * 2);
    expect(tab.lifecycleStates).toEqual([]);

    second.resolve();
    await secondRun;
    await vi.advanceTimersByTimeAsync(FREEZE_DELAY_MS);
    expect(tab.lifecycleStates).toEqual(["frozen"]);
  });

  it("re-arms the freeze after a failed command and passes its error through", async () => {
    const { freezer } = createHarness();
    const tab = new FakeContents(1);
    freezer.park("browser-a", tab);

    await expect(
      freezer.runAwake("browser-a", async () => {
        throw new Error("click failed");
      }),
    ).rejects.toThrow("click failed");
    await vi.advanceTimersByTimeAsync(FREEZE_DELAY_MS);

    expect(tab.lifecycleStates).toEqual(["frozen"]);
  });

  it("does not freeze a tab presented while a command ran", async () => {
    const { freezer } = createHarness();
    const tab = new FakeContents(1);
    freezer.park("browser-a", tab);

    await freezer.runAwake("browser-a", async () => {
      freezer.present("browser-a");
    });
    await vi.advanceTimersByTimeAsync(FREEZE_DELAY_MS * 2);

    expect(tab.lifecycleStates).toEqual([]);
  });

  it("does not freeze a tab parked while a command runs until the command finishes", async () => {
    const { freezer } = createHarness();
    const tab = new FakeContents(1);
    const command = deferred();

    const running = freezer.runAwake("browser-a", () => command.promise);
    freezer.park("browser-a", tab);
    await vi.advanceTimersByTimeAsync(FREEZE_DELAY_MS * 2);
    expect(tab.lifecycleStates).toEqual([]);

    command.resolve();
    await running;
    await vi.advanceTimersByTimeAsync(FREEZE_DELAY_MS);
    expect(tab.lifecycleStates).toEqual(["frozen"]);
  });

  it("runs commands for tabs it has never seen", async () => {
    const { freezer } = createHarness();

    await expect(freezer.runAwake("browser-unknown", async () => "done")).resolves.toBe("done");
  });
});

describe("forgetting tabs", () => {
  it("forgets a tab whose guest is destroyed", async () => {
    const { freezer, warnings } = createHarness();
    const tab = new FakeContents(1);
    freezer.park("browser-a", tab);

    tab.destroy();
    await vi.advanceTimersByTimeAsync(FREEZE_DELAY_MS);
    freezer.present("browser-a");
    await vi.advanceTimersByTimeAsync(0);

    expect(tab.lifecycleStates).toEqual([]);
    expect(warnings).toEqual([]);
  });

  it("wakes and forgets an unregistered tab", async () => {
    const { freezer } = createHarness();
    const tab = new FakeContents(1);
    freezer.park("browser-a", tab);
    await vi.advanceTimersByTimeAsync(FREEZE_DELAY_MS);

    freezer.forget("browser-a");
    await vi.advanceTimersByTimeAsync(0);
    freezer.present("browser-a");
    await vi.advanceTimersByTimeAsync(0);

    expect(tab.lifecycleStates).toEqual(["frozen", "active"]);
  });

  it("cancels the pending freeze of an unregistered tab", async () => {
    const { freezer } = createHarness();
    const tab = new FakeContents(1);
    freezer.park("browser-a", tab);

    freezer.forget("browser-a");
    await vi.advanceTimersByTimeAsync(FREEZE_DELAY_MS * 2);

    expect(tab.lifecycleStates).toEqual([]);
  });
});

describe("CDP failures", () => {
  it("logs and swallows a failed freeze", async () => {
    const { freezer, warnings } = createHarness();
    const tab = new FakeContents(1);
    tab.failingCommands = true;

    freezer.park("browser-a", tab);
    await vi.advanceTimersByTimeAsync(FREEZE_DELAY_MS);
    freezer.present("browser-a");
    await vi.advanceTimersByTimeAsync(0);

    expect(warnings.map((warning) => warning.details.state)).toEqual(["frozen"]);
  });

  it("runs the command even when waking the tab fails", async () => {
    const { freezer, warnings } = createHarness();
    const tab = new FakeContents(1);
    freezer.park("browser-a", tab);
    await vi.advanceTimersByTimeAsync(FREEZE_DELAY_MS);
    tab.failingCommands = true;

    await expect(freezer.runAwake("browser-a", async () => "done")).resolves.toBe("done");
    expect(warnings.map((warning) => warning.details.state)).toEqual(["active"]);
  });
});
