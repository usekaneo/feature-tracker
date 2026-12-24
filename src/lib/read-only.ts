import type { MiddlewareHandler } from "hono";
import { tryGetContext } from "hono/context-storage";
import { isMaintainer, noStore, type AppEnv } from "../http";

export const ISSUES_URL = "https://github.com/usekaneo/kaneo/issues";

/** True while READ_ONLY is on, for everyone. */
export function isReadOnly(): boolean {
  return !!tryGetContext<AppEnv>()?.var.deps?.config.readOnly;
}

/** True while READ_ONLY is on and the current viewer isn't a maintainer. */
export function isClosed(): boolean {
  return isReadOnly() && !isMaintainer(tryGetContext<AppEnv>()?.var.viewer ?? null);
}

/** Rejects new accounts, requests, votes, comments and edits. Reading, reporting and maintainer work continue. */
export const rejectWhenClosed: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!isClosed()) return next();
  noStore(c);
  return c.text(`Feature Track is read-only. Feature requests are on GitHub: ${ISSUES_URL}`, 403);
};
