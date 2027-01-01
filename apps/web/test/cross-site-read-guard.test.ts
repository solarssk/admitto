import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { rejectCrossSiteRead, requireSameOriginRead } from "../src/auth/cross-site-read-guard.js";

function makeApp() {
  const app = new Hono();
  app.use("/api/admin/*", rejectCrossSiteRead);
  app.get("/api/admin/ping", (c) => c.text("read"));
  app.post("/api/admin/ping", (c) => c.text("write"));
  app.get("/api/other/ping", (c) => c.text("read"));
  app.get("/api/admin/starts-work", requireSameOriginRead, (c) => c.text("started"));
  return app;
}

describe("rejectCrossSiteRead", () => {
  it.each([
    { name: "a client that sends no Fetch Metadata", site: undefined, expectedStatus: 200 },
    { name: "the admin app itself", site: "same-origin", expectedStatus: 200 },
    { name: "an address opened by hand", site: "none", expectedStatus: 200 },
    { name: "the same value in other letter case", site: "Same-Origin", expectedStatus: 200 },
    { name: "another site", site: "cross-site", expectedStatus: 403 },
    { name: "a sibling subdomain", site: "same-site", expectedStatus: 403 },
    { name: "a value it does not know", site: "elsewhere", expectedStatus: 403 },
  ])("answers a GET from $name with $expectedStatus", async ({ site, expectedStatus }) => {
    const res = await makeApp().request("/api/admin/ping", { headers: site ? { "Sec-Fetch-Site": site } : {} });

    expect(res.status).toBe(expectedStatus);
    if (expectedStatus === 403) expect(await res.json()).toEqual({ error: "forbidden" });
  });

  it("refuses a HEAD from another site as it does a GET", async () => {
    const res = await makeApp().request("/api/admin/ping", { method: "HEAD", headers: { "Sec-Fetch-Site": "cross-site" } });

    expect(res.status).toBe(403);
  });

  it("leaves a write to the write guard and a path outside the staff API alone", async () => {
    const app = makeApp();

    const write = await app.request("/api/admin/ping", { method: "POST", headers: { "Sec-Fetch-Site": "cross-site" } });
    const other = await app.request("/api/other/ping", { headers: { "Sec-Fetch-Site": "cross-site" } });

    expect(write.status).toBe(200);
    expect(other.status).toBe(200);
  });

  it.each([
    { name: "the admin app itself", site: "same-origin", expectedStatus: 200 },
    { name: "a client that sends no Fetch Metadata", site: undefined, expectedStatus: 200 },
    { name: "an address opened by hand", site: "none", expectedStatus: 403 },
    { name: "another site", site: "cross-site", expectedStatus: 403 },
    { name: "a sibling subdomain", site: "same-site", expectedStatus: 403 },
  ])("answers a GET that starts work from $name with $expectedStatus", async ({ site, expectedStatus }) => {
    const res = await makeApp().request("/api/admin/starts-work", { headers: site ? { "Sec-Fetch-Site": site } : {} });

    expect(res.status).toBe(expectedStatus);
  });
});
