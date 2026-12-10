export interface BrowserParkedState {
  browserId: string;
  parked: boolean;
}

export interface BrowserParkedStateReporter {
  report(browserId: string, parked: boolean): void;
  resend(browserId: string): void;
  forget(browserId: string): void;
  clear(): void;
}

export function createBrowserParkedStateReporter(
  send: (state: BrowserParkedState) => void,
): BrowserParkedStateReporter {
  const lastSentByBrowserId = new Map<string, boolean>();
  return {
    report(browserId, parked) {
      if (lastSentByBrowserId.get(browserId) === parked) {
        return;
      }
      lastSentByBrowserId.set(browserId, parked);
      send({ browserId, parked });
    },
    resend(browserId) {
      const parked = lastSentByBrowserId.get(browserId);
      if (parked !== undefined) {
        send({ browserId, parked });
      }
    },
    forget(browserId) {
      lastSentByBrowserId.delete(browserId);
    },
    clear() {
      lastSentByBrowserId.clear();
    },
  };
}
