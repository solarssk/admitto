// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  deleteLegalDocument,
  deleteLegalDraft,
  fetchLegalDocument,
  fetchLegalDraft,
  fetchLegalDocuments,
  previewLegalHtml,
  publishLegalDocument,
  saveLegalDocument,
  saveLegalDraft,
  LegalDraftConflictError,
  saveLegalDraftOnLeave,
  unpublishLegalDocument,
} from "../../src/api/client.js";

function stubFetch(body: unknown, init: { ok?: boolean; status?: number } = {}) {
  const response = { ok: init.ok ?? true, status: init.status ?? 200, statusText: "", json: async () => body, clone: () => response };
  const fetchMock = vi.fn().mockResolvedValue(response);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("legal text calls (client)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reads the list of an event, with the abort signal, and returns the whole answer", async () => {
    const answer = { items: [], missing: [{ ref: "privacy-notice", kind: "privacy_notice", key: null }], limits: { title_chars: 200, content_chars: 100000, consents: 10 } };
    const fetchMock = stubFetch(answer);
    const controller = new AbortController();

    const result = await fetchLegalDocuments("evt one", controller.signal);

    expect(fetchMock).toHaveBeenCalledWith("/api/admin/events/evt%20one/legal-documents", { credentials: "same-origin", signal: controller.signal });
    expect(result).toEqual(answer);
  });

  it("reads one text by its ref, encoded", async () => {
    const fetchMock = stubFetch({ ref: "consent-photo", content_html: "<p>x</p>" });

    await fetchLegalDocument("evt-1", "consent-photo");

    expect(fetchMock).toHaveBeenCalledWith("/api/admin/events/evt-1/legal-documents/consent-photo", { credentials: "same-origin", signal: undefined });
  });

  it("saves a text with PUT and the title and HTML as the body", async () => {
    const fetchMock = stubFetch({ ref: "privacy-notice", content_html: "<p>kept</p>" });

    const saved = await saveLegalDocument("evt-1", "privacy-notice", { title: "Privacy notice", content_html: "<p>sent</p>" });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/admin/events/evt-1/legal-documents/privacy-notice");
    expect(init).toMatchObject({ method: "PUT", credentials: "same-origin" });
    expect(JSON.parse(init.body as string)).toEqual({ title: "Privacy notice", content_html: "<p>sent</p>" });
    expect(saved.content_html).toBe("<p>kept</p>");
  });

  it.each([
    ["publishes", publishLegalDocument, "publish"],
    ["unpublishes", unpublishLegalDocument, "unpublish"],
  ] as const)("%s a text with POST", async (_name, call, segment) => {
    const fetchMock = stubFetch({ ref: "event-terms", published: segment === "publish" });

    await call("evt-1", "event-terms");

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`/api/admin/events/evt-1/legal-documents/event-terms/${segment}`);
    expect(init).toMatchObject({ method: "POST", credentials: "same-origin" });
  });

  it("sends pasted HTML to the preview route with POST and returns what the server answers", async () => {
    const answer = { content_html: "<p>x</p>", removed: [{ kind: "tables", count: 1 }] };
    const fetchMock = stubFetch(answer);

    await expect(previewLegalHtml("evt/1", "<table></table><p>x</p>")).resolves.toEqual(answer);

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/admin/events/evt%2F1/legal-html/preview");
    expect(init).toMatchObject({ method: "POST", credentials: "same-origin", body: JSON.stringify({ content_html: "<table></table><p>x</p>" }) });
  });

  it("deletes a text with DELETE", async () => {
    const fetchMock = stubFetch({ ok: true });

    await deleteLegalDocument("evt-1", "consent-photo");

    expect(fetchMock).toHaveBeenCalledWith("/api/admin/events/evt-1/legal-documents/consent-photo", expect.objectContaining({ method: "DELETE" }));
  });

  it("throws an ApiError that carries the status and the machine code of a refusal", async () => {
    stubFetch({ error: "legal_document_in_use" }, { ok: false, status: 409 });

    await expect(unpublishLegalDocument("evt-1", "privacy-notice")).rejects.toMatchObject({ status: 409, code: "legal_document_in_use" });
  });

  it("reads the autosaved copy of a text, and takes a 404 for no copy", async () => {
    const copy = { ref: "privacy-notice", title: "T", content_html: "<p>x</p>", base_content_at: null, updated_at: "2026-12-04T10:00:00.000Z", by_me: true, by_name: "Ada Admin", time_zone: null };
    const fetchMock = stubFetch(copy);
    const controller = new AbortController();

    expect(await fetchLegalDraft("evt-1", "privacy-notice", controller.signal)).toEqual(copy);
    expect(fetchMock).toHaveBeenCalledWith("/api/admin/events/evt-1/legal-documents/privacy-notice/draft", { credentials: "same-origin", signal: controller.signal });

    stubFetch({ error: "not_found" }, { ok: false, status: 404 });
    expect(await fetchLegalDraft("evt-1", "privacy-notice")).toBeNull();
  });

  it("does not take any other failure of the read of a copy for no copy", async () => {
    stubFetch({ error: "boom" }, { ok: false, status: 500 });

    await expect(fetchLegalDraft("evt-1", "privacy-notice")).rejects.toBeDefined();
  });

  it("writes the autosaved copy with PUT, the title, the HTML and what it was written over", async () => {
    const fetchMock = stubFetch({ ref: "privacy-notice" });

    await saveLegalDraft("evt-1", "privacy-notice", { title: "T", content_html: "<p>x</p>", base_content_at: "2026-10-20T09:00:00.000Z", base_revision: 2 });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/admin/events/evt-1/legal-documents/privacy-notice/draft");
    expect(init).toMatchObject({ method: "PUT", credentials: "same-origin" });
    expect(JSON.parse((init as { body: string }).body)).toEqual({ title: "T", content_html: "<p>x</p>", base_content_at: "2026-10-20T09:00:00.000Z", base_revision: 2 });
  });

  it("answers a write over a newer copy with an error that carries that copy", async () => {
    const theirs = { ref: "privacy-notice", revision: 4 };
    stubFetch({ error: "legal_draft_conflict", draft: theirs }, { ok: false, status: 409 });

    const error = await saveLegalDraft("evt-1", "privacy-notice", { title: "T", content_html: "<p>x</p>", base_content_at: null, base_revision: null }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(LegalDraftConflictError);
    expect((error as LegalDraftConflictError).draft).toEqual(theirs);
  });

  it("keeps any other 409 an ordinary error", async () => {
    stubFetch({ error: "other" }, { ok: false, status: 409 });

    await expect(saveLegalDraft("evt-1", "privacy-notice", { title: "T", content_html: "<p>x</p>", base_content_at: null, base_revision: null })).rejects.not.toBeInstanceOf(LegalDraftConflictError);
  });

  it("keeps a 409 whose answer is not JSON an ordinary error", async () => {
    const response = { ok: false, status: 409, statusText: "Conflict", json: async () => Promise.reject(new Error("not json")), clone: () => response };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));

    await expect(saveLegalDraft("evt-1", "privacy-notice", { title: "T", content_html: "<p>x</p>", base_content_at: null, base_revision: null })).rejects.not.toBeInstanceOf(LegalDraftConflictError);
  });

  it("writes the copy as the page is left with keepalive, and never rejects", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("gone"));
    vi.stubGlobal("fetch", fetchMock);

    saveLegalDraftOnLeave("evt-1", "privacy-notice", { title: "T", content_html: "<p>x</p>", base_content_at: null, base_revision: null, leave: true });
    await Promise.resolve();

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/admin/events/evt-1/legal-documents/privacy-notice/draft");
    expect(init).toMatchObject({ method: "PUT", keepalive: true });
  });

  it("removes the autosaved copy with DELETE", async () => {
    const fetchMock = stubFetch({ ok: true });

    await deleteLegalDraft("evt-1", "consent-photo");

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/admin/events/evt-1/legal-documents/consent-photo/draft");
    expect(init).toMatchObject({ method: "DELETE", credentials: "same-origin" });
  });
});
