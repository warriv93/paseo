import { describe, expect, it, vi } from "vitest";
import { routeHostUrlOpens, type UrlInterceptingOpener } from "./route-host-url-opens";

function fakeOpener() {
  let interceptor: ((url: string) => Promise<boolean>) | null = null;
  const opener: UrlInterceptingOpener = {
    setUrlInterceptor: (fn) => {
      interceptor = fn;
    },
  };
  return { opener, current: () => interceptor };
}

describe("routeHostUrlOpens", () => {
  it("hands web URLs a plugin opens to the chat link handler", async () => {
    // Given
    const { opener, current } = fakeOpener();
    const open = vi.fn(async () => {});
    routeHostUrlOpens(opener, open);

    // When
    const handled = await current()?.("http://127.0.0.1:8771/");

    // Then
    expect(handled).toBe(true);
    expect(open).toHaveBeenCalledWith("http://127.0.0.1:8771/");
  });

  it("leaves other schemes to the system opener", async () => {
    // Given
    const { opener, current } = fakeOpener();
    const open = vi.fn(async () => {});
    routeHostUrlOpens(opener, open);

    // When
    const handled = await current()?.("mailto:person@example.com");

    // Then
    expect(handled).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });

  it("stops routing once released", () => {
    // Given
    const { opener, current } = fakeOpener();
    const release = routeHostUrlOpens(opener, async () => {});

    // When
    release();

    // Then
    expect(current()).toBeNull();
  });

  it("does nothing on a host without an interceptor", () => {
    const release = routeHostUrlOpens({}, vi.fn());

    expect(release).not.toThrow();
  });
});
