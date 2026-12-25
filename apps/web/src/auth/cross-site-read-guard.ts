import type { Context, Next } from "hono";

/**
 * Refuses a read of the staff API that another page started. The write routes check `Origin`
 * (`createCrossSitePostGuard`), but a GET carries none and the session cookie is `SameSite=Lax`, so a link or a
 * redirect on another site reaches a GET route with the staff member's cookie, and one of them starts a job (the
 * attendee export). The browser's Fetch Metadata tells the cases apart and a page cannot set it: `same-origin` is
 * the admin app itself, `none` is an address opened by hand, anything else is another page. A client that sends no
 * `Sec-Fetch-Site` (a script, a browser from before 2023) is let through, as the write routes' own checks do not
 * depend on it either.
 */
export async function rejectCrossSiteRead(c: Context, next: Next): Promise<Response | void> {
  return guardRead(c, next, ["same-origin", "none"]);
}

/**
 * The same check for a GET that starts work, which only the admin app's own `fetch` calls: an address opened by hand
 * (`none`, such as a link in a mail or chat app) is refused too.
 */
export async function requireSameOriginRead(c: Context, next: Next): Promise<Response | void> {
  return guardRead(c, next, ["same-origin"]);
}

async function guardRead(c: Context, next: Next, allowed: readonly string[]): Promise<Response | void> {
  if (c.req.method === "GET" || c.req.method === "HEAD") {
    const site = c.req.header("sec-fetch-site")?.toLowerCase();
    if (site !== undefined && !allowed.includes(site)) {
      return c.json({ error: "forbidden" }, 403);
    }
  }
  await next();
}
