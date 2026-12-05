import { Prisma, type PrismaClient } from "@admitto/db";
import type { Context } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/admin/admin-helpers.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/admin/admin-helpers.js")>();
  return {
    ...actual,
    assertEventManageAccess: vi.fn().mockResolvedValue(null),
    requireAuditActor: vi.fn().mockReturnValue({ operator: "user-1", organizationId: "org-1" }),
  };
});

import { assertEventManageAccess } from "../../src/admin/admin-helpers.js";
import { handleDeleteLegalDraft, handlePutLegalDraft } from "../../src/admin/legal-documents-routes.js";

function fakeContext(body: unknown): Context {
  return {
    req: {
      param: (key: string) => ({ eventId: "evt-1", ref: "privacy-notice" })[key],
      json: async () => body,
      header: () => undefined,
    },
    json: (payload: unknown, status?: number) => Response.json(payload, { status: status ?? 200 }),
  } as unknown as Context;
}

const body = { title: "Notice", content_html: "<p>Half</p>", base_content_at: null, base_revision: null, base_draft_id: null };

function fakeDb(transaction: () => Promise<unknown>): PrismaClient {
  return {
    event: {
      findUnique: vi.fn().mockResolvedValue({ organization_id: "org-1", slug: "evt", registration_settings: null }),
    },
    $transaction: vi.fn(transaction),
  } as unknown as PrismaClient;
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("handlePutLegalDraft: transaction failure mapping", () => {
  it("maps an event deleted between the access check and the write (P2003) to 404 not_found", async () => {
    const fk = new Prisma.PrismaClientKnownRequestError("Foreign key constraint violated", { code: "P2003", clientVersion: "test" });
    const res = await handlePutLegalDraft(fakeContext(body), fakeDb(() => Promise.reject(fk)));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
  });

  it("rethrows any other failure", async () => {
    await expect(handlePutLegalDraft(fakeContext(body), fakeDb(() => Promise.reject(new Error("boom"))))).rejects.toThrow("boom");
  });
});

describe("handleDeleteLegalDraft: access", () => {
  it("answers the refusal of the access check and deletes nothing", async () => {
    vi.mocked(assertEventManageAccess).mockResolvedValueOnce(Response.json({ error: "forbidden" }, { status: 403 }));
    const deleteMany = vi.fn();
    const db = { legalDocumentDraft: { deleteMany } } as unknown as PrismaClient;

    const res = await handleDeleteLegalDraft(fakeContext(body), db);

    expect(res.status).toBe(403);
    expect(deleteMany).not.toHaveBeenCalled();
  });
});
