import { session } from "electron";
import { PASEO_BROWSER_PROFILE_PARTITION } from "../browser-profile.js";

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function removeProductToken(userAgent: string, product: string): string {
  return userAgent.replace(new RegExp(`\\s${escapeRegExp(product)}/\\S+`, "g"), "");
}

export function toPlainChromeUserAgent(userAgent: string, appName: string): string {
  const appProduct = appName.replace(/\s+/g, "");
  const withoutTokens = [appProduct, "Electron"]
    .filter((product) => product.length > 0)
    .reduce(removeProductToken, userAgent);
  return withoutTokens.replace(/\s{2,}/g, " ").trim();
}

// Sites treat the app and Electron tokens as an embedded browser and restrict sign-in.
export function applyPlainChromeUserAgentToBrowserSession(appName: string): void {
  const browserSession = session.fromPartition(PASEO_BROWSER_PROFILE_PARTITION);
  browserSession.setUserAgent(toPlainChromeUserAgent(browserSession.getUserAgent(), appName));
}
