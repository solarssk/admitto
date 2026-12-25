import { describe, expect, it, vi } from "vitest";

// Cleaning that never settles cannot be made from real input, so the sanitiser is stubbed to refuse.
vi.mock("../../src/legal/sanitize-legal-html.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/legal/sanitize-legal-html.js")>()),
  sanitizeLegalHtml: () => null,
}));

vi.mock("../../src/admin/admin-helpers.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/admin/admin-helpers.js")>()),
  requireEventId: vi.fn(() => "evt-1"),
  assertEventManageAccess: vi.fn(async () => null),
}));

import { handlePreviewLegalHtml } from "../../src/admin/legal-documents-routes.js";

describe("handlePreviewLegalHtml: a text that does not settle", () => {
  it("answers 422 legal_document_unsupported, like a save", async () => {
    const c = {
      req: { json: async () => ({ content_html: "<p>x</p>" }) },
      json: (body: unknown, status?: number) => new Response(JSON.stringify(body), { status: status ?? 200 }),
    };

    const res = await handlePreviewLegalHtml(c as never, {} as never);

    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: "legal_document_unsupported" });
  });
});
