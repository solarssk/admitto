import { describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import type { PrismaClient } from "@admitto/db";
import type { AuthContext } from "../src/auth-middleware.js";
import {
  actorContextFromRequest,
  countAttendeesByEvent,
  isValidCalendarDate,
  parseEventDateInput,
  positiveIntQuery,
  resolveActorEmailForLog,
  resolveClientTimezone,
  resolveUserDisplayMap,
} from "../src/admin/admin-helpers.js";

function appWithRequest(headers: Record<string, string> = {}) {
  const app = new Hono();
  app.get("/tz", (c) => c.json({ timezone: resolveClientTimezone(c) }));
  return app.request("/tz", { headers });
}

describe("resolveClientTimezone (Codecov review — previously untested)", () => {
  it("returns null when the header is missing", async () => {
    const res = await appWithRequest();
    expect(await res.json()).toEqual({ timezone: null });
  });

  it("returns null for a value that isn't a real IANA timezone", async () => {
    const res = await appWithRequest({ "X-Client-Timezone": "not/a-real-zone" });
    expect(await res.json()).toEqual({ timezone: null });
  });

  it("returns the header value when it's a valid IANA timezone", async () => {
    const res = await appWithRequest({ "X-Client-Timezone": "Europe/Warsaw" });
    expect(await res.json()).toEqual({ timezone: "Europe/Warsaw" });
  });

  it("normalizes a legacy timezone header", async () => {
    const res = await appWithRequest({ "X-Client-Timezone": "Asia/Calcutta" });
    expect(await res.json()).toEqual({ timezone: "Asia/Kolkata" });
  });
});

describe("actorContextFromRequest", () => {
  function appWithAuth(auth: AuthContext) {
    const app = new Hono();
    app.use("*", async (c, next) => {
      c.set("auth", auth);
      await next();
    });
    app.get("/ctx", (c) => c.json(actorContextFromRequest(c)));
    return app.request("/ctx");
  }

  it("says which session the change came from and how the request was let in", async () => {
    const res = await appWithAuth({ userId: "user-1", sessionId: "session-1", authSource: "session" });

    expect(await res.json()).toMatchObject({ sessionId: "session-1", source: "session" });
  });

  it("has no session for a request that came with none, such as one let in by Cloudflare Access", async () => {
    const res = await appWithAuth({ userId: "user-1", authSource: "cloudflare-access" });

    expect(await res.json()).toMatchObject({ sessionId: null, source: "cloudflare-access" });
  });
});

describe("isValidCalendarDate", () => {
  it("rejects a string with the wrong number of dash-separated parts", () => {
    // parseDateBound's own regex (\d{4}-\d{2}-\d{2}) already guarantees exactly 3 parts before
    // ever calling this - exercised here directly since it's exported and a caller with a
    // looser gate could still reach this branch.
    expect(isValidCalendarDate("2026-02")).toBe(false);
    expect(isValidCalendarDate("2026-02-30-99")).toBe(false);
  });

  it("rejects an impossible day-for-month", () => {
    expect(isValidCalendarDate("2026-02-30")).toBe(false);
  });

  it("accepts a real calendar date", () => {
    expect(isValidCalendarDate("2026-02-28")).toBe(true);
  });
});

describe("parseEventDateInput", () => {
  it("maps date-only values to UTC noon", () => {
    const parsed = parseEventDateInput("2026-08-03");
    expect(parsed.toISOString()).toBe("2026-08-03T12:00:00.000Z");
    expect(parsed.getTime()).toBe(Date.UTC(2026, 7, 3, 12, 0, 0));
  });

  it("preserves the instant for offset timestamps", () => {
    const input = "2026-08-03T15:30:00.000+02:00";
    const parsed = parseEventDateInput(input);
    expect(parsed.getTime()).toBe(new Date(input).getTime());
    expect(parsed.toISOString()).toBe("2026-08-03T13:30:00.000Z");
  });
});

describe("resolveActorEmailForLog", () => {
  function dbReturning(user: { email: string } | null) {
    return { user: { findUnique: vi.fn().mockResolvedValue(user) } } as unknown as PrismaClient;
  }

  it("returns the user's full email", async () => {
    const email = await resolveActorEmailForLog(dbReturning({ email: "alice@example.com" }), "user-1");
    expect(email).toBe("alice@example.com");
  });

  it("returns null when the user row is gone", async () => {
    const email = await resolveActorEmailForLog(dbReturning(null), "user-1");
    expect(email).toBeNull();
  });

  it("returns null instead of throwing when the DB lookup itself fails", async () => {
    const db = { user: { findUnique: vi.fn().mockRejectedValue(new Error("connection lost")) } } as unknown as PrismaClient;
    await expect(resolveActorEmailForLog(db, "user-1")).resolves.toBeNull();
  });
});

describe("countAttendeesByEvent", () => {
  function dbReturning(rows: Array<{ event_id: string; _count: { _all: number } }>) {
    return { attendee: { groupBy: vi.fn().mockResolvedValue(rows) } } as unknown as PrismaClient;
  }

  it("maps each event id to its grouped attendee count", async () => {
    const db = dbReturning([
      { event_id: "evt-1", _count: { _all: 3 } },
      { event_id: "evt-2", _count: { _all: 0 } },
    ]);
    const result = await countAttendeesByEvent(db, ["evt-1", "evt-2"]);
    expect(result.get("evt-1")).toBe(3);
    expect(result.get("evt-2")).toBe(0);
  });

  it("has no entry for an event id groupBy didn't return a row for", async () => {
    const db = dbReturning([]);
    const result = await countAttendeesByEvent(db, ["evt-empty"]);
    expect(result.has("evt-empty")).toBe(false);
  });
});

describe("resolveUserDisplayMap", () => {
  it("returns an empty map without querying when given no ids", async () => {
    const findMany = vi.fn();
    const db = { user: { findMany } } as unknown as PrismaClient;
    await expect(resolveUserDisplayMap(db, [])).resolves.toEqual({});
    expect(findMany).not.toHaveBeenCalled();
  });

  it("dedupes ids and maps found users", async () => {
    const findMany = vi.fn().mockResolvedValue([
      { id: "u1", email: "a@example.com", display_name: "A" },
    ]);
    const db = { user: { findMany } } as unknown as PrismaClient;
    const map = await resolveUserDisplayMap(db, ["u1", "u1", "missing"]);
    expect(findMany).toHaveBeenCalledWith({
      where: { id: { in: ["u1", "missing"] } },
      select: { id: true, email: true, display_name: true },
    });
    expect(map.u1).toEqual({ id: "u1", email: "a@example.com", display_name: "A" });
    expect(map.missing).toBeUndefined();
  });
});

describe("positiveIntQuery", () => {
  it("falls back for invalid or non-positive values", () => {
    expect(positiveIntQuery(undefined, 10)).toBe(10);
    expect(positiveIntQuery("0", 10)).toBe(10);
    expect(positiveIntQuery("-3", 10)).toBe(10);
    expect(positiveIntQuery("nope", 10)).toBe(10);
  });

  it("returns the parsed value and optionally caps at max", () => {
    expect(positiveIntQuery("7", 10)).toBe(7);
    expect(positiveIntQuery("99", 10, 50)).toBe(50);
  });
});
