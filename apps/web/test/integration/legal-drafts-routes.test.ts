import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@admitto/db";
import { createTestPrismaClient } from "@admitto/db/testing";
import { hashPassword } from "@admitto/auth";
import { LEGAL_DRAFT_MAX_IDLE_DAYS, MAX_CONSENT_DOCUMENTS_PER_EVENT } from "../../src/legal/legal-documents.js";
import { buildTestApp } from "../helpers/build-test-app.js";
import { enrollConfirmedTotp } from "../helpers/enroll-confirmed-totp.js";
import { sessionCookieFor } from "../helpers/session-cookie.js";

const adminDistRoot = join(dirname(fileURLToPath(import.meta.url)), "../fixtures/admin-dist");

const ORG_A = "org-legal-draft-a";
const ORG_B = "org-legal-draft-b";
const EVENT = "evt-legal-draft";
const EVENT_OTHER = "evt-legal-draft-other";
const EVENT_ARCHIVED = "evt-legal-draft-archived";
const EVENT_IDS = [EVENT, EVENT_OTHER, EVENT_ARCHIVED];
const PASSWORD = "legal-draft-pass-123";
const WHO = ["first", "second", "stranger", "operator"] as const;
type Who = (typeof WHO)[number];
const email = (who: Who) => `legal-draft-${who}@example.com`;

let prisma: PrismaClient;
let app: ReturnType<typeof buildTestApp>;
const cookie = {} as Record<Who, string>;
const userId = {} as Record<Who, string>;

async function seed(client: PrismaClient): Promise<void> {
  await client.adminAuditLog.deleteMany({ where: { organization_id: { in: [ORG_A, ORG_B] } } });
  await client.legalDocumentDraft.deleteMany({ where: { event_id: { in: EVENT_IDS } } });
  await client.legalDocument.deleteMany({ where: { event_id: { in: EVENT_IDS } } });
  await client.eventRegistrationSettings.deleteMany({ where: { event_id: { in: EVENT_IDS } } });
  await client.roleAssignment.deleteMany({ where: { scope_id: { in: [ORG_A, ORG_B, ...EVENT_IDS] } } });
  for (const who of WHO) {
    await client.session.deleteMany({ where: { user: { email: email(who) } } });
    await client.userMfaMethod.deleteMany({ where: { user: { email: email(who) } } });
    await client.user.deleteMany({ where: { email: email(who) } });
  }
  await client.event.deleteMany({ where: { id: { in: EVENT_IDS } } });
  await client.organization.deleteMany({ where: { id: { in: [ORG_A, ORG_B] } } });

  await client.organization.createMany({
    data: [
      { id: ORG_A, name: "Legal Draft Org A", slug: "legal-draft-org-a" },
      { id: ORG_B, name: "Legal Draft Org B", slug: "legal-draft-org-b" },
    ],
  });
  const event = (id: string, slug: string, extra: object = {}) => ({
    id,
    title: slug,
    slug,
    date: new Date("2026-10-01"),
    organization_id: ORG_A,
    ...extra,
  });
  await client.event.createMany({
    data: [
      event(EVENT, "legal-draft"),
      event(EVENT_OTHER, "legal-draft-other"),
      event(EVENT_ARCHIVED, "legal-draft-archived", { archived_at: new Date() }),
    ],
  });
  const password_hash = await hashPassword(PASSWORD);
  for (const who of WHO) userId[who] = (await client.user.create({ data: { email: email(who), password_hash } })).id;
  await client.roleAssignment.createMany({
    data: [
      { user_id: userId.first, role: "admin", scope_type: "organization", scope_id: ORG_A },
      { user_id: userId.second, role: "admin", scope_type: "organization", scope_id: ORG_A },
      { user_id: userId.stranger, role: "admin", scope_type: "organization", scope_id: ORG_B },
      { user_id: userId.operator, role: "operator", scope_type: "event", scope_id: EVENT },
    ],
  });
  for (const who of ["first", "second", "stranger"] as const) await enrollConfirmedTotp(client, userId[who]);
}

beforeAll(async () => {
  prisma = createTestPrismaClient();
  await seed(prisma);
  app = buildTestApp({ prisma, checkinToken: "legal-draft-checkin-token-32-chars!", adminDistRoot });
  for (const who of WHO) cookie[who] = await sessionCookieFor(prisma, userId[who]);
});

beforeEach(async () => {
  await prisma.legalDocumentDraft.deleteMany({ where: { event_id: { in: EVENT_IDS } } });
  await prisma.legalDocument.deleteMany({ where: { event_id: { in: EVENT_IDS } } });
  await prisma.adminAuditLog.deleteMany({ where: { organization_id: { in: [ORG_A, ORG_B] } } });
});

afterAll(async () => {
  await prisma?.$disconnect();
});

const path = (eventId: string, ref: string, tail = "draft") => `/api/admin/events/${eventId}/legal-documents/${ref}/${tail}`.replace(/\/$/, "");

function call(url: string, method: string, who: Who | "nobody" = "first", body?: unknown) {
  return app.request(url, {
    method,
    headers: {
      ...(who === "nobody" ? {} : { Cookie: cookie[who] }),
      ...(method === "GET" ? {} : { Origin: "http://localhost", "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

const DRAFT = { title: "Privacy notice", content_html: "<p>Half a sentence</p>", base_content_at: null, base_revision: null, base_draft_id: null };
/** The `draft_id` of the copy a write is built on, as the editor would hold it. */
async function copyId(ref: string, eventId: string): Promise<string | null> {
  const consent = ref.startsWith("consent-");
  const kind = consent ? "consent" : ref.replaceAll("-", "_");
  const row = await prisma.legalDocumentDraft.findFirst({ where: { event_id: eventId, kind, key: consent ? ref.slice(8) : "" } });
  return row?.id ?? null;
}

// A write that names a revision is built on the copy that is there now, unless the test names another one.
const put = async (ref: string, body: unknown = DRAFT, who: Who = "first", eventId = EVENT) => {
  const sent = body as { base_revision?: number | null; base_draft_id?: string | null };
  const withId = sent.base_revision != null && sent.base_draft_id === null ? { ...sent, base_draft_id: await copyId(ref, eventId) } : body;
  return call(path(eventId, ref), "PUT", who, withId);
};

describe("who may use the draft routes", () => {
  const routes: [string, string][] = [["GET", ""], ["PUT", ""], ["DELETE", ""]];

  it.each(routes)("%s: no session gets 401, an operator and the admin of another organisation 403", async (method) => {
    const body = method === "PUT" ? DRAFT : undefined;
    expect((await call(path(EVENT, "privacy-notice"), method, "nobody", body)).status).toBe(401);
    expect((await call(path(EVENT, "privacy-notice"), method, "operator", body)).status).toBe(403);
    expect((await call(path(EVENT, "privacy-notice"), method, "stranger", body)).status).toBe(403);
  });

  it("leaves the draft of the event alone when the admin of another organisation tries to change or delete it", async () => {
    await put("privacy-notice");
    await put("privacy-notice", { ...DRAFT, title: "Hijacked" }, "stranger");
    await call(path(EVENT, "privacy-notice"), "DELETE", "stranger");
    const row = await prisma.legalDocumentDraft.findFirstOrThrow({ where: { event_id: EVENT } });
    expect(row.title).toBe("Privacy notice");
  });

  it("answers 404 for a ref that names no text", async () => {
    expect((await put("not-a-ref")).status).toBe(404);
    expect((await call(path(EVENT, "consent-Bad Key"), "GET")).status).toBe(404);
  });

  it("keeps every draft write out of an archived event", async () => {
    for (const res of [await put("privacy-notice", DRAFT, "first", EVENT_ARCHIVED), await call(path(EVENT_ARCHIVED, "privacy-notice"), "DELETE")]) {
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ code: "event_archived" });
    }
    expect(await prisma.legalDocumentDraft.count({ where: { event_id: EVENT_ARCHIVED } })).toBe(0);
  });
});

describe("saving and reading a draft", () => {
  it("answers 404 before there is a draft, then returns what was saved, cleaned, for a text that is not saved yet", async () => {
    expect((await call(path(EVENT, "privacy-notice"), "GET")).status).toBe(404);

    const res = await put("privacy-notice", { ...DRAFT, content_html: '<p onclick="x()">Half</p><script>1</script>' });
    expect(res.status).toBe(200);
    const saved = await res.json();
    expect(saved).toMatchObject({ ref: "privacy-notice", title: "Privacy notice", content_html: "<p>Half</p>", base_content_at: null, by_me: true });

    const read = await (await call(path(EVENT, "privacy-notice"), "GET")).json();
    expect(read).toEqual(saved);
  });

  it("allows a blank title and a blank body: a draft is not yet a text", async () => {
    const res = await put("event-terms", { title: "  ", content_html: "", base_content_at: null, base_revision: null, base_draft_id: null });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ title: "", content_html: "" });
  });

  it("replaces the draft in place and keeps one row per text", async () => {
    await put("privacy-notice");
    await put("privacy-notice", { ...DRAFT, title: "Privacy notice v2", base_content_at: "2026-12-01T10:00:00.000Z", base_revision: 1 });
    const rows = await prisma.legalDocumentDraft.findMany({ where: { event_id: EVENT } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ title: "Privacy notice v2", updated_by: userId.first });
    expect(rows[0]!.base_content_at?.toISOString()).toBe("2026-12-01T10:00:00.000Z");
  });

  it("is shared by the staff of the event, and says whether the last change was the caller's", async () => {
    await put("privacy-notice");
    const read = await (await call(path(EVENT, "privacy-notice"), "GET", "second")).json();
    expect(read).toMatchObject({ title: "Privacy notice", by_me: false });
    await put("privacy-notice", { ...DRAFT, title: "By the second", base_revision: 1 }, "second");
    expect(await (await call(path(EVENT, "privacy-notice"), "GET", "first")).json()).toMatchObject({ title: "By the second", by_me: false });
  });

  it("says who wrote the last change and in which zone of the browser, and never takes a made up zone", async () => {
    let revision: number | null = null;
    const write = async (zone: string) => {
      const res = await
      app.request(path(EVENT, "privacy-notice"), {
        method: "PUT",
        headers: { Cookie: cookie.first, Origin: "http://localhost", "Content-Type": "application/json", "x-client-timezone": zone },
        body: JSON.stringify({ ...DRAFT, base_revision: revision, base_draft_id: revision === null ? null : await copyId("privacy-notice", EVENT) }),
      });
      const dto = (await res.json()) as { revision: number };
      revision = dto.revision;
      return dto;
    };
    expect(await write("Europe/Warsaw")).toMatchObject({ time_zone: "Europe/Warsaw", by_name: expect.any(String) });
    expect(await (await call(path(EVENT, "privacy-notice"), "GET", "second")).json()).toMatchObject({ time_zone: "Europe/Warsaw", by_me: false });
    expect(await write("Not/AZone")).toMatchObject({ time_zone: null });
  });

  it("answers no name when the account that wrote the copy is gone", async () => {
    await put("privacy-notice");
    await prisma.legalDocumentDraft.updateMany({ where: { event_id: EVENT }, data: { updated_by: "gone-user" } });
    expect(await (await call(path(EVENT, "privacy-notice"), "GET", "first")).json()).toMatchObject({ by_name: null, by_me: false });
  });

  it("counts the writes of a copy, and a write over a newer revision is a conflict that carries the copy", async () => {
    const first = (await (await put("privacy-notice")).json()) as { revision: number };
    expect(first.revision).toBe(1);
    const second = (await (await put("privacy-notice", { ...DRAFT, title: "Second", base_revision: 1 })).json()) as { revision: number };
    expect(second.revision).toBe(2);

    const stale = await put("privacy-notice", { ...DRAFT, title: "From a stale screen", base_revision: 1 }, "second");

    expect(stale.status).toBe(409);
    const answer = (await stale.json()) as { error: string; draft: { title: string; revision: number; by_me: boolean } };
    expect(answer.error).toBe("legal_draft_conflict");
    expect(answer.draft).toMatchObject({ title: "Second", revision: 2, by_me: false });
    expect(await prisma.legalDocumentDraft.findFirst({ where: { event_id: EVENT } })).toMatchObject({ title: "Second", revision: 2 });
  });

  it("refuses a write that saw no copy when one exists, and takes a write on a copy that is gone", async () => {
    await put("privacy-notice");
    expect((await put("privacy-notice", { ...DRAFT, base_revision: null }, "second")).status).toBe(409);
    await call(path(EVENT, "privacy-notice"), "DELETE", "first");

    expect((await put("privacy-notice", { ...DRAFT, base_revision: 7 }, "second")).status).toBe(200);
  });

  it("refuses a write built on a copy that was written anew under the same key, although the revision matches", async () => {
    const old = (await (await put("privacy-notice")).json()) as { draft_id: string };
    await prisma.legalDocumentDraft.deleteMany({ where: { event_id: EVENT } });
    const fresh = (await (await put("privacy-notice", { ...DRAFT, title: "Fresh" }, "second")).json()) as { draft_id: string; revision: number };
    expect(fresh.revision).toBe(1);
    expect(fresh.draft_id).not.toBe(old.draft_id);

    const stale = await put("privacy-notice", { ...DRAFT, title: "Stale", base_revision: 1, base_draft_id: old.draft_id });
    expect(stale.status).toBe(409);
    const right = await put("privacy-notice", { ...DRAFT, title: "Right", base_revision: 1, base_draft_id: fresh.draft_id });
    expect(right.status).toBe(200);
  });

  it("refuses a write that does not say which copy it was built on", async () => {
    const { base_draft_id: _unused, ...withoutId } = DRAFT;
    expect((await put("privacy-notice", withoutId)).status).toBe(400);
  });

  it("lets the write made as the page closes follow the same editor's newer writes, but not another tab's or someone else's", async () => {
    await put("privacy-notice", { ...DRAFT, editor_id: "tab-a" });
    await put("privacy-notice", { ...DRAFT, title: "Newer", base_revision: 1, editor_id: "tab-a" });

    const own = await put("privacy-notice", { ...DRAFT, title: "Leave", base_revision: 1, leave: true, editor_id: "tab-a" });
    expect(own.status).toBe(200);

    const otherTab = await put("privacy-notice", { ...DRAFT, title: "Leave of tab B", base_revision: 1, leave: true, editor_id: "tab-b" });
    expect(otherTab.status).toBe(409);
    const unnamed = await put("privacy-notice", { ...DRAFT, title: "Leave of nobody", base_revision: 1, leave: true });
    expect(unnamed.status).toBe(409);
    const foreign = await put("privacy-notice", { ...DRAFT, title: "Leave of the other", base_revision: 1, leave: true, editor_id: "tab-a" }, "second");
    expect(foreign.status).toBe(409);
  });

  it("keeps the drafts of two events and of two kinds apart", async () => {
    await put("privacy-notice", { ...DRAFT, title: "One" });
    await put("privacy-notice", { ...DRAFT, title: "Other event" }, "first", EVENT_OTHER);
    await put("event-terms", { ...DRAFT, title: "Terms" });
    await put("consent-photos", { ...DRAFT, title: "Photos" });
    expect(await (await call(path(EVENT, "privacy-notice"), "GET")).json()).toMatchObject({ title: "One" });
    expect(await (await call(path(EVENT_OTHER, "privacy-notice"), "GET")).json()).toMatchObject({ title: "Other event" });
    expect(await (await call(path(EVENT, "consent-photos"), "GET")).json()).toMatchObject({ ref: "consent-photos", title: "Photos" });
  });

  it("refuses an unknown field, a long title, a body past the cap, unsupported HTML and bad JSON", async () => {
    expect((await put("privacy-notice", { ...DRAFT, extra: 1 })).status).toBe(400);
    expect((await put("privacy-notice", { ...DRAFT, title: "x".repeat(201) })).status).toBe(400);
    expect((await put("privacy-notice", { ...DRAFT, base_content_at: "yesterday" })).status).toBe(400);
    expect((await put("privacy-notice", { title: "x", content_html: "" })).status).toBe(400);
    const bad = await app.request(path(EVENT, "privacy-notice"), {
      method: "PUT",
      headers: { Cookie: cookie.first, Origin: "http://localhost", "Content-Type": "application/json" },
      body: "{not json",
    });
    expect(bad.status).toBe(400);
    expect(await prisma.legalDocumentDraft.count({ where: { event_id: EVENT } })).toBe(0);
  });

  it("writes no audit entry for an autosave and never stores the text anywhere else", async () => {
    await put("privacy-notice");
    expect(await prisma.adminAuditLog.count({ where: { organization_id: ORG_A } })).toBe(0);
    expect(await prisma.legalDocument.count({ where: { event_id: EVENT } })).toBe(0);
  });

  it("caps the drafts of extra consents per event, and a draft that exists can still be changed", async () => {
    for (let i = 0; i < MAX_CONSENT_DOCUMENTS_PER_EVENT; i += 1) expect((await put(`consent-c${i}`)).status).toBe(200);
    const refused = await put("consent-one-more");
    expect(refused.status).toBe(422);
    expect(await refused.json()).toEqual({ error: "legal_document_limit_reached" });
    expect((await put("consent-c0", { ...DRAFT, title: "Changed", base_revision: 1 })).status).toBe(200);
    expect((await put("privacy-notice")).status).toBe(200);
  });
});

describe("deleting a draft", () => {
  it("removes it, and answers 200 again when there is none", async () => {
    await put("privacy-notice");
    expect((await call(path(EVENT, "privacy-notice"), "DELETE")).status).toBe(200);
    expect((await call(path(EVENT, "privacy-notice"), "GET")).status).toBe(404);
    expect((await call(path(EVENT, "privacy-notice"), "DELETE")).status).toBe(200);
  });

  it("removes only the draft of the text it names", async () => {
    await put("privacy-notice");
    await put("event-terms");
    await call(path(EVENT, "privacy-notice"), "DELETE");
    expect(await prisma.legalDocumentDraft.count({ where: { event_id: EVENT } })).toBe(1);
  });
});

describe("a draft and the text", () => {
  const textUrl = (ref: string) => `/api/admin/events/${EVENT}/legal-documents/${ref}`;

  it("is not what a guest reads: /legal never serves it, and the list does not count it as a text", async () => {
    await put("privacy-notice");
    const list = (await (await call(`/api/admin/events/${EVENT}/legal-documents`, "GET")).json()) as { items: unknown[] };
    expect(list.items).toEqual([]);
    expect((await call(textUrl("privacy-notice"), "GET")).status).toBe(404);
    const slug = (await prisma.event.findUniqueOrThrow({ where: { id: EVENT } })).slug;
    expect((await app.request(`/legal/${slug}/privacy-notice`)).status).toBe(404);
  });

  it("goes when the text is saved", async () => {
    await put("privacy-notice");
    const res = await call(textUrl("privacy-notice"), "PUT", "first", { title: "Privacy notice", content_html: "<p>Done.</p>" });
    expect(res.status).toBe(201);
    expect(await prisma.legalDocumentDraft.count({ where: { event_id: EVENT } })).toBe(0);
  });

  it("moves the content stamp when the text is saved, not when it is published", async () => {
    const save = (html: string) => call(textUrl("privacy-notice"), "PUT", "first", { title: "Privacy notice", content_html: html });
    const first = (await (await save("<p>One.</p>")).json()) as { content_updated_at: string };
    await new Promise((resolve) => setTimeout(resolve, 20));

    const published = await call(`${textUrl("privacy-notice")}/publish`, "POST", "first");
    expect(published.status).toBe(200);
    expect(((await published.json()) as { content_updated_at: string }).content_updated_at).toBe(first.content_updated_at);

    const again = (await (await save("<p>Two.</p>")).json()) as { content_updated_at: string };
    expect(new Date(again.content_updated_at).getTime()).toBeGreaterThan(new Date(first.content_updated_at).getTime());
  });

  it("keeps the content stamp when a save changes nothing", async () => {
    const save = () => call(textUrl("privacy-notice"), "PUT", "first", { title: "Privacy notice", content_html: "<p>Same.</p>" });
    const first = (await (await save()).json()) as { content_updated_at: string };
    await new Promise((resolve) => setTimeout(resolve, 20));

    const again = (await (await save()).json()) as { content_updated_at: string };

    expect(again.content_updated_at).toBe(first.content_updated_at);
  });

  it("stays when a save is refused", async () => {
    await put("privacy-notice");
    const res = await call(textUrl("privacy-notice"), "PUT", "first", { title: "Privacy notice", content_html: "" });
    expect(res.status).toBe(422);
    expect(await prisma.legalDocumentDraft.count({ where: { event_id: EVENT } })).toBe(1);
  });

  it("goes when the text is deleted", async () => {
    await call(textUrl("privacy-notice"), "PUT", "first", { title: "Privacy notice", content_html: "<p>Done.</p>" });
    await put("privacy-notice");
    expect((await call(textUrl("privacy-notice"), "DELETE")).status).toBe(200);
    expect(await prisma.legalDocumentDraft.count({ where: { event_id: EVENT } })).toBe(0);
  });

  it("goes with the event", async () => {
    await put("privacy-notice", DRAFT, "first", EVENT_OTHER);
    await prisma.event.delete({ where: { id: EVENT_OTHER } });
    expect(await prisma.legalDocumentDraft.count({ where: { event_id: EVENT_OTHER } })).toBe(0);
    await prisma.event.create({
      data: { id: EVENT_OTHER, title: "legal-draft-other", slug: "legal-draft-other", date: new Date("2026-10-01"), organization_id: ORG_A },
    });
  });
});

describe("a draft nobody touched", () => {
  const idle = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);

  it(`is not served after ${LEGAL_DRAFT_MAX_IDLE_DAYS} days`, async () => {
    await put("privacy-notice");
    await prisma.legalDocumentDraft.updateMany({ where: { event_id: EVENT }, data: { updated_at: idle(LEGAL_DRAFT_MAX_IDLE_DAYS + 1) } });
    expect((await call(path(EVENT, "privacy-notice"), "GET")).status).toBe(404);
    await prisma.legalDocumentDraft.updateMany({ where: { event_id: EVENT }, data: { updated_at: idle(LEGAL_DRAFT_MAX_IDLE_DAYS - 1) } });
    expect((await call(path(EVENT, "privacy-notice"), "GET")).status).toBe(200);
  });

  it("is purged by the next draft write on the event, and no other event's draft is", async () => {
    await put("privacy-notice");
    await put("event-terms", DRAFT, "first", EVENT_OTHER);
    await prisma.legalDocumentDraft.updateMany({ where: { event_id: { in: [EVENT, EVENT_OTHER] } }, data: { updated_at: idle(LEGAL_DRAFT_MAX_IDLE_DAYS + 1) } });
    await put("event-terms");
    const left = await prisma.legalDocumentDraft.findMany({ where: { event_id: { in: [EVENT, EVENT_OTHER] } }, select: { event_id: true, kind: true } });
    expect(left.sort((a, b) => a.event_id.localeCompare(b.event_id))).toEqual([
      { event_id: EVENT, kind: "event_terms" },
      { event_id: EVENT_OTHER, kind: "event_terms" },
    ]);
  });

  it("is replaced by a write over the same text, not resurrected with old content", async () => {
    await put("privacy-notice", { ...DRAFT, title: "Old" });
    await prisma.legalDocumentDraft.updateMany({ where: { event_id: EVENT }, data: { updated_at: idle(LEGAL_DRAFT_MAX_IDLE_DAYS + 1) } });
    await put("privacy-notice", { ...DRAFT, title: "New" });
    expect(await (await call(path(EVENT, "privacy-notice"), "GET")).json()).toMatchObject({ title: "New" });
  });
});
