import { describe, expect, it } from "vitest";
import { toPlainChromeUserAgent } from "./index.js";

const MAC_BASE =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko)";
const PLAIN_MAC = `${MAC_BASE} Chrome/150.0.7000.0 Safari/537.36`;

describe("toPlainChromeUserAgent", () => {
  it("removes the app and Electron tokens from a typical mac user agent", () => {
    const ua = `${MAC_BASE} Paseo/0.13.0-beta.1 Chrome/150.0.7000.0 Electron/44.2.0 Safari/537.36`;

    expect(toPlainChromeUserAgent(ua, "Paseo")).toBe(PLAIN_MAC);
  });

  it("removes an app token whose name contained spaces", () => {
    const ua = `${MAC_BASE} PaseoDev/0.13.0 Chrome/150.0.7000.0 Electron/44.2.0 Safari/537.36`;

    expect(toPlainChromeUserAgent(ua, "Paseo Dev")).toBe(PLAIN_MAC);
  });

  it("removes only the Electron token when the app token is absent", () => {
    const ua = `${MAC_BASE} Chrome/150.0.7000.0 Electron/44.2.0 Safari/537.36`;

    expect(toPlainChromeUserAgent(ua, "Paseo")).toBe(PLAIN_MAC);
  });

  it("leaves the user agent unchanged when no tokens are present", () => {
    expect(toPlainChromeUserAgent(PLAIN_MAC, "Paseo")).toBe(PLAIN_MAC);
  });

  it("removes tokens with prerelease version formats", () => {
    const ua = `${MAC_BASE} Paseo/0.13.0-beta.1+build.5 Chrome/150.0.7000.0 Electron/44.2.0-nightly.20260101 Safari/537.36`;

    expect(toPlainChromeUserAgent(ua, "Paseo")).toBe(PLAIN_MAC);
  });

  it("keeps tokens that merely contain the app name", () => {
    const ua = `${MAC_BASE} PaseoExtra/1.0 Chrome/150.0.7000.0 Safari/537.36`;

    expect(toPlainChromeUserAgent(ua, "Paseo")).toBe(ua);
  });
});
