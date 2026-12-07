import { app, session, type Session } from "electron";
import { PASEO_BROWSER_PROFILE_PARTITION } from "../browser-partition.js";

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
export function applyPlainChromeUserAgentToBrowserSessions(appName: string): void {
  const applyTo = (browserSession: Session) =>
    browserSession.setUserAgent(toPlainChromeUserAgent(browserSession.getUserAgent(), appName));
  applyTo(session.fromPartition(PASEO_BROWSER_PROFILE_PARTITION));
  app.on("session-created", (created) => {
    if (created !== session.defaultSession) applyTo(created);
  });
}
