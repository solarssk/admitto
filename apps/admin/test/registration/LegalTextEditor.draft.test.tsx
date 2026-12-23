// @vitest-environment jsdom
import type { Editor } from "@tiptap/core";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryRouter, RouterProvider } from "react-router";
import { EditorView } from "@codemirror/view";
import { ToastProvider } from "@admitto/ui";
import type { EventDto, LegalDocumentDraftDto, LegalDocumentLimitsDto, LegalDocumentWithContentDto } from "../../src/api/types.js";
import { LegalTextEditor, type LegalTextEditorProps } from "../../src/registration/LegalTextEditor.js";
import { LegalDraftConflictError } from "../../src/api/client.js";
import { LEGAL_DRAFT_DELAY_MS, LEGAL_DRAFT_LOOKUP_RETRY_MS } from "../../src/registration/useLegalDraft.js";
import { PRIVACY_NOTICE_TARGET, consentTarget } from "../../src/registration/legalTexts.js";
import { advanceTimers, timeText } from "../test-utils.js";
import { stubProseMirrorLayout } from "./proseMirrorJsdom.js";

const fetchLegalDocument = vi.fn();
const saveLegalDocument = vi.fn();
const deleteLegalDocument = vi.fn();
const previewLegalHtml = vi.fn();
const fetchLegalDraft = vi.fn();
const saveLegalDraft = vi.fn();
const saveLegalDraftOnLeave = vi.fn();
const deleteLegalDraft = vi.fn();

vi.mock("../../src/api/client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/api/client.js")>()),
  fetchLegalDocument: (...args: unknown[]) => fetchLegalDocument(...args),
  saveLegalDocument: (...args: unknown[]) => saveLegalDocument(...args),
  previewLegalHtml: (...args: unknown[]) => previewLegalHtml(...args),
  fetchLegalDraft: (...args: unknown[]) => fetchLegalDraft(...args),
  saveLegalDraft: (...args: unknown[]) => saveLegalDraft(...args),
  deleteLegalDocument: (...args: unknown[]) => deleteLegalDocument(...args),
  saveLegalDraftOnLeave: (...args: unknown[]) => saveLegalDraftOnLeave(...args),
  deleteLegalDraft: (...args: unknown[]) => deleteLegalDraft(...args),
}));
vi.mock("../../src/auth/login-navigation.js", () => ({ goToLogin: vi.fn() }));
vi.mock("../../src/connection/ConnectionStateProvider.js");
vi.mock("@admitto/ui", async (importOriginal) => ({ ...(await importOriginal<typeof import("@admitto/ui")>()), useToast: () => ({ addToast: vi.fn() }) }));

const event = { id: "evt-1", title: "Demo", slug: "demo", archived_at: null, timezone: "Europe/Warsaw" } as EventDto;
const archivedEvent = { ...event, archived_at: "2026-10-01T10:00:00.000Z" } as EventDto;
const limits: LegalDocumentLimitsDto = { title_chars: 200, content_chars: 100_000, consents: 10 };
const SAVED_AT = "2026-10-20T09:00:00.000Z";

const text = (extra: Partial<LegalDocumentWithContentDto> = {}): LegalDocumentWithContentDto => ({
  id: "doc-1",
  ref: "privacy-notice",
  kind: "privacy_notice",
  key: null,
  title: "Privacy notice",
  published: false,
  published_at: null,
  updated_at: SAVED_AT,
  content_updated_at: SAVED_AT,
  public_path: "/legal/demo/privacy-notice",
  required: true,
  content_html: "<p>We keep your data.</p>",
  ...extra,
});

const copy = (extra: Partial<LegalDocumentDraftDto> = {}): LegalDocumentDraftDto => ({
  ref: "privacy-notice",
  title: "Privacy notice v2",
  content_html: "<p>Half a new sentence</p>",
  base_content_at: SAVED_AT,
  updated_at: "2026-12-04T10:42:00.000Z",
  by_me: true,
  by_name: "Ada Admin",
  time_zone: "Europe/Warsaw",
  revision: 1,
  draft_id: "draft-1",
  ...extra,
});

function renderEditor(props: Partial<LegalTextEditorProps> = {}) {
  const router = createMemoryRouter(
    [{ path: "/admin/events/evt-1/registration", element: <LegalTextEditor eventId="evt-1" event={event} target={PRIVACY_NOTICE_TARGET} exists newConsent={false} usedKeys={new Set()} limits={limits} onBack={vi.fn()} onChanged={vi.fn()} onDeleted={vi.fn()} {...props} /> }],
    { initialEntries: ["/admin/events/evt-1/registration?tab=legal"] },
  );
  render(
    <ToastProvider>
      <RouterProvider router={router} />
    </ToastProvider>,
  );
}

const tiptap = async () => ((await screen.findByRole("textbox", { name: "Text" })) as HTMLElement & { editor: Editor }).editor;

/** The editor is loaded with real timers; the clock is then the test's, so the quiet time can be passed at once. */
async function openEditor(props: Partial<LegalTextEditorProps> = {}) {
  renderEditor(props);
  const editor = await tiptap();
  vi.useFakeTimers();
  return editor;
}

async function type(editor: Editor, html: string) {
  act(() => {
    editor.commands.setContent(html, { emitUpdate: true });
  });
}

beforeAll(() => {
  stubProseMirrorLayout();
});

beforeEach(() => {
  fetchLegalDocument.mockResolvedValue(text());
  fetchLegalDraft.mockResolvedValue(null);
  saveLegalDraft.mockResolvedValue(copy());
  deleteLegalDraft.mockResolvedValue(undefined);
  saveLegalDocument.mockImplementation(async (_event, _ref, body) => text({ title: body.title, content_html: body.content_html }));
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("autosaving the text", () => {
  it("writes nothing before the quiet time is over, then writes the title, the text and what it was written over", async () => {
    const editor = await openEditor();
    await type(editor, "<p>A new sentence.</p>");

    await advanceTimers(LEGAL_DRAFT_DELAY_MS - 1);
    expect(saveLegalDraft).not.toHaveBeenCalled();
    await advanceTimers(1);

    expect(saveLegalDraft).toHaveBeenCalledTimes(1);
    expect(saveLegalDraft).toHaveBeenCalledWith("evt-1", "privacy-notice", {
      title: "Privacy notice",
      content_html: "<p>A new sentence.</p>",
      base_content_at: SAVED_AT,
      base_revision: null,
      base_draft_id: null,
      editor_id: expect.any(String),
    });
    expect(screen.getByText("Your changes are autosaved on the server. Save to put them in the text.")).toBeTruthy();
  });

  it("writes once for a burst of changes, and starts the quiet time again with each", async () => {
    const editor = await openEditor();
    await type(editor, "<p>One.</p>");
    await advanceTimers(LEGAL_DRAFT_DELAY_MS - 500);
    await type(editor, "<p>One. Two.</p>");
    await advanceTimers(LEGAL_DRAFT_DELAY_MS - 500);
    expect(saveLegalDraft).not.toHaveBeenCalled();
    await advanceTimers(500);

    expect(saveLegalDraft).toHaveBeenCalledTimes(1);
    expect(saveLegalDraft.mock.calls[0]![2]).toMatchObject({ content_html: "<p>One. Two.</p>" });
  });

  it("removes the copy when the text is back to the saved one", async () => {
    const editor = await openEditor();
    await type(editor, "<p>Other.</p>");
    await advanceTimers(LEGAL_DRAFT_DELAY_MS);
    await type(editor, "<p>We keep your data.</p>");
    await advanceTimers(0);

    expect(deleteLegalDraft).toHaveBeenCalledWith("evt-1", "privacy-notice");
    expect(screen.queryByText(/autosaved on the server/)).toBeNull();
  });

  it("goes on when the copy cannot be removed", async () => {
    deleteLegalDraft.mockRejectedValue(new Error("down"));
    const editor = await openEditor();
    await type(editor, "<p>Other.</p>");
    await advanceTimers(LEGAL_DRAFT_DELAY_MS);
    await type(editor, "<p>We keep your data.</p>");
    await advanceTimers(0);

    expect(deleteLegalDraft).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/autosaved on the server/)).toBeNull();
  });

  it("does not touch the server for a text that has no changes", async () => {
    await openEditor();
    await advanceTimers(LEGAL_DRAFT_DELAY_MS * 2);

    expect(saveLegalDraft).not.toHaveBeenCalled();
    expect(deleteLegalDraft).not.toHaveBeenCalled();
  });

  it("says so when the copy could not be written, and goes on", async () => {
    saveLegalDraft.mockRejectedValue(new Error("down"));
    const editor = await openEditor();
    await type(editor, "<p>Words.</p>");
    await advanceTimers(LEGAL_DRAFT_DELAY_MS);

    expect(screen.getByText("Could not autosave. Your changes are only in this tab until you save.")).toBeTruthy();
    expect(screen.getByText("Unsaved changes")).toBeTruthy();
  });

  it("leaves a text of an archived event alone", async () => {
    renderEditor({ event: archivedEvent });
    await tiptap();
    await waitFor(() => expect(fetchLegalDocument).toHaveBeenCalled());

    expect(fetchLegalDraft).not.toHaveBeenCalled();
  });

  it("has no copy for a new extra consent, whose address is not known until its title makes one", async () => {
    const editor = await openEditorForNewConsent();
    await type(editor, "<p>Words.</p>");
    await advanceTimers(LEGAL_DRAFT_DELAY_MS);

    expect(fetchLegalDraft).not.toHaveBeenCalled();
    expect(saveLegalDraft).not.toHaveBeenCalled();
  });

  it("has no copy to remove when the changes to a new extra consent are given up", async () => {
    const editor = await openEditorForNewConsent();
    await type(editor, "<p>Words.</p>");

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    await advanceTimers(0);

    expect(deleteLegalDraft).not.toHaveBeenCalled();
  });

  async function openEditorForNewConsent() {
    return openEditor({ target: consentTarget(""), exists: false, newConsent: true });
  }
});

describe("a copy that is waiting", () => {
  beforeEach(() => {
    fetchLegalDraft.mockResolvedValue(copy());
  });

  it("is offered with its time and who wrote it, and nothing is autosaved over it until the person answers", async () => {
    const editor = await openEditor();
    await advanceTimers(0);
    expect(screen.getByText(/An autosaved version of this text is waiting/)).toBeTruthy();
    expect(screen.getByText(/ by you\./)).toBeTruthy();

    await type(editor, "<p>Typed meanwhile.</p>");
    await advanceTimers(LEGAL_DRAFT_DELAY_MS * 2);

    expect(saveLegalDraft).not.toHaveBeenCalled();
  });

  it("says when another member of the team wrote it, and when the saved text has changed since", async () => {
    fetchLegalDraft.mockResolvedValue(copy({ by_me: false, base_content_at: "2026-10-01T09:00:00.000Z" }));
    await openEditor();
    await advanceTimers(0);

    expect(screen.getByText(/ by Ada Admin\./)).toBeTruthy();
    expect(screen.getByText(/The saved text has changed since\./)).toBeTruthy();
  });

  it("says someone else on the team when the writer's account is gone, and shows the time on the event's clock with the writer's clock in the tooltip", async () => {
    fetchLegalDraft.mockResolvedValue(copy({ by_me: false, by_name: null, time_zone: "Asia/Tokyo" }));
    await openEditor();
    await advanceTimers(0);

    expect(screen.getByText(/by someone else on your team/)).toBeTruthy();
    expect(screen.getByText(timeText("Dec 04, 2026, 11:42 AM UTC+1"))).toBeTruthy();
    // The writer sat in Tokyo: the tooltip names UTC and that clock, and the text stays the same for every viewer.
    const title = screen.getByText(timeText("Dec 04, 2026, 11:42 AM UTC+1")).closest("time")?.getAttribute("title");
    expect(title).toContain("Dec 04, 2026, 10:42 AM UTC");
    expect(title).toContain("Author's zone: ");
    expect(title).toContain("Asia/Tokyo, UTC+9");
  });

  it("puts the title and the text of the copy into the editor when it is restored, and they count as unsaved", async () => {
    await openEditor();
    await advanceTimers(0);

    fireEvent.click(screen.getByRole("button", { name: "Restore it" }));
    await advanceTimers(0);

    expect(screen.queryByText(/An autosaved version/)).toBeNull();
    expect((screen.getByRole("textbox", { name: "Title" }) as HTMLInputElement).value).toBe("Privacy notice v2");
    const editor = (screen.getByRole("textbox", { name: "Text" }) as HTMLElement & { editor: Editor }).editor;
    expect(editor.getHTML()).toBe("<p>Half a new sentence</p>");
    expect(screen.getByText("Your changes are autosaved on the server. Save to put them in the text.")).toBeTruthy();
    expect(screen.getByText("Unsaved changes")).toBeTruthy();
  });

  it("is removed from the server when it is thrown away, and the text stays as saved", async () => {
    await openEditor();
    await advanceTimers(0);

    fireEvent.click(screen.getByRole("button", { name: "Discard it" }));
    await advanceTimers(0);

    expect(deleteLegalDraft).toHaveBeenCalledWith("evt-1", "privacy-notice");
    expect(screen.queryByText(/An autosaved version/)).toBeNull();
    expect((screen.getByRole("textbox", { name: "Title" }) as HTMLInputElement).value).toBe("Privacy notice");
  });

  it("goes on when a copy that was thrown away cannot be removed from the server", async () => {
    deleteLegalDraft.mockRejectedValue(new Error("down"));
    await openEditor();
    await advanceTimers(0);

    fireEvent.click(screen.getByRole("button", { name: "Discard it" }));
    await advanceTimers(0);

    expect(deleteLegalDraft).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/An autosaved version/)).toBeNull();
  });

  it("is offered for a text that is not saved yet, with nothing to say about a saved text that changed", async () => {
    fetchLegalDraft.mockResolvedValue(copy({ base_content_at: null }));
    await openEditor({ exists: false });
    await advanceTimers(0);

    expect(screen.getByText(/An autosaved version of this text is waiting/)).toBeTruthy();
    expect(screen.queryByText(/The saved text has changed since\./)).toBeNull();
  });

  it("writes nothing until it knows whether a copy exists, and offers the copy that a slow look finds", async () => {
    let answer: (value: LegalDocumentDraftDto) => void = () => undefined;
    fetchLegalDraft.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const editor = await openEditor();
    await type(editor, "<p>Words.</p>");
    await advanceTimers(LEGAL_DRAFT_DELAY_MS * 2);
    expect(saveLegalDraft).not.toHaveBeenCalled();

    answer(copy());
    await advanceTimers(0);

    expect(screen.getByText(/An autosaved version of this text is waiting/)).toBeTruthy();
    await advanceTimers(LEGAL_DRAFT_DELAY_MS * 2);
    expect(saveLegalDraft).not.toHaveBeenCalled();
  });

  it("writes nothing while the look for a copy fails, says so, and tries again until it knows", async () => {
    // The look fails once the test's clock is in charge, so its retry runs on that clock.
    let fail: (error: Error) => void = () => undefined;
    fetchLegalDraft.mockImplementationOnce(() => new Promise((_resolve, reject) => (fail = reject))).mockResolvedValue(null);
    const editor = await openEditor();
    fail(new Error("down"));
    await type(editor, "<p>Words.</p>");
    await advanceTimers(LEGAL_DRAFT_DELAY_MS);

    expect(saveLegalDraft).not.toHaveBeenCalled();
    expect(screen.getByText(/Could not autosave/)).toBeTruthy();

    await advanceTimers(LEGAL_DRAFT_LOOKUP_RETRY_MS * 2);
    await advanceTimers(0);
    await advanceTimers(LEGAL_DRAFT_DELAY_MS);

    expect(fetchLegalDraft).toHaveBeenCalledTimes(2);
    expect(saveLegalDraft).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Could not autosave/)).toBeNull();
  });
});

describe("saving and leaving", () => {
  it("waits for a copy that is on its way before it saves the text, and writes no copy after the save", async () => {
    let finishCopy: (value: LegalDocumentDraftDto) => void = () => undefined;
    saveLegalDraft.mockImplementationOnce(() => new Promise((resolve) => (finishCopy = resolve)));
    const editor = await openEditor();
    await type(editor, "<p>Words.</p>");
    await advanceTimers(LEGAL_DRAFT_DELAY_MS);

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await advanceTimers(0);
    expect(saveLegalDocument).not.toHaveBeenCalled();
    finishCopy(copy());
    await advanceTimers(0);

    expect(saveLegalDocument).toHaveBeenCalledTimes(1);
    await advanceTimers(LEGAL_DRAFT_DELAY_MS * 2);
    expect(saveLegalDraft).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/autosaved on the server/)).toBeNull();
  });

  it("cancels the write that waits for its quiet time when Save is pressed, so no copy is made while the text is saved", async () => {
    let finishSave: (value: unknown) => void = () => undefined;
    saveLegalDocument.mockImplementationOnce(() => new Promise((resolve) => (finishSave = resolve)));
    const editor = await openEditor();
    await type(editor, "<p>Words.</p>");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await advanceTimers(LEGAL_DRAFT_DELAY_MS * 2);
    expect(saveLegalDraft).not.toHaveBeenCalled();
    finishSave(text());
    await advanceTimers(0);
  });

  it("goes on autosaving when a save is refused", async () => {
    saveLegalDocument.mockRejectedValueOnce(new Error("refused"));
    const editor = await openEditor();
    await type(editor, "<p>Words.</p>");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await advanceTimers(0);
    await advanceTimers(LEGAL_DRAFT_DELAY_MS);

    expect(saveLegalDraft).toHaveBeenCalledTimes(1);
  });

  it("removes the copy when the changes are given up through Back before they were autosaved", async () => {
    const editor = await openEditor();
    await type(editor, "<p>Words.</p>");

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    await advanceTimers(0);

    expect(deleteLegalDraft).toHaveBeenCalledWith("evt-1", "privacy-notice");
  });

  it("says the changes are autosaved only for the text that was written, not for what was typed since", async () => {
    const editor = await openEditor();
    await type(editor, "<p>A.</p>");
    await advanceTimers(LEGAL_DRAFT_DELAY_MS);
    expect(screen.getByText(/autosaved on the server/)).toBeTruthy();

    await type(editor, "<p>A. B.</p>");

    expect(screen.queryByText(/autosaved on the server/)).toBeNull();
  });

  it("leaves through Back without a question after a copy was restored and not changed", async () => {
    fetchLegalDraft.mockResolvedValue(copy());
    await openEditor();
    await advanceTimers(0);
    fireEvent.click(screen.getByRole("button", { name: "Restore it" }));
    await advanceTimers(0);

    fireEvent.click(screen.getByRole("button", { name: "Back" }));

    expect(screen.queryByRole("button", { name: "Discard" })).toBeNull();
  });

  it("takes back what it knew of the copy when the copy is deleted, so the same text typed again is sent as the page is left", async () => {
    const editor = await openEditor();
    await type(editor, "<p>Words.</p>");
    await advanceTimers(LEGAL_DRAFT_DELAY_MS);
    await type(editor, "<p>We keep your data.</p>");
    await advanceTimers(0);
    await type(editor, "<p>Words.</p>");

    window.dispatchEvent(new Event("pagehide"));

    expect(saveLegalDraftOnLeave).toHaveBeenCalledTimes(1);
  });

  it("does not take the screen for kept while the copy is being deleted, even if a write of the same text lands meanwhile", async () => {
    let finishPut: (value: LegalDocumentDraftDto) => void = () => undefined;
    let finishDelete: () => void = () => undefined;
    saveLegalDraft.mockImplementationOnce(() => new Promise((resolve) => (finishPut = resolve)));
    deleteLegalDraft.mockImplementationOnce(() => new Promise<void>((resolve) => (finishDelete = resolve)));
    const editor = await openEditor();
    await type(editor, "<p>Words.</p>");
    await advanceTimers(LEGAL_DRAFT_DELAY_MS);
    await type(editor, "<p>We keep your data.</p>");
    await advanceTimers(0);
    await type(editor, "<p>Words.</p>");
    await act(async () => finishPut(copy()));
    await advanceTimers(0);

    window.dispatchEvent(new Event("pagehide"));
    expect(saveLegalDraftOnLeave).toHaveBeenCalledTimes(1);

    await act(async () => finishDelete());
  });

  it("stops saying the changes are autosaved while typed HTML source waits for its check", async () => {
    previewLegalHtml.mockImplementation(() => new Promise(() => undefined));
    const editor = await openEditor();
    await type(editor, "<p>A.</p>");
    await advanceTimers(LEGAL_DRAFT_DELAY_MS);
    expect(screen.getByText(/autosaved on the server/)).toBeTruthy();

    // The source pane loads lazily, which needs the real clock.
    vi.useRealTimers();
    fireEvent.click(screen.getByRole("radio", { name: "HTML" }));
    await waitFor(() => expect(document.querySelector(".cm-editor")).not.toBeNull());
    vi.useFakeTimers();
    const view = EditorView.findFromDOM(document.querySelector(".cm-editor") as HTMLElement) as EditorView;
    act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "<p>A. B.</p>" } }));
    await advanceTimers(0);

    expect(screen.queryByText(/autosaved on the server/)).toBeNull();
  });

  it("stops saying the changes are autosaved after the check of typed HTML source failed", async () => {
    previewLegalHtml.mockRejectedValue(new Error("down"));
    const editor = await openEditor();
    await type(editor, "<p>A.</p>");
    await advanceTimers(LEGAL_DRAFT_DELAY_MS);
    expect(screen.getByText(/autosaved on the server/)).toBeTruthy();

    // The source pane loads lazily, which needs the real clock.
    vi.useRealTimers();
    fireEvent.click(screen.getByRole("radio", { name: "HTML" }));
    await waitFor(() => expect(document.querySelector(".cm-editor")).not.toBeNull());
    vi.useFakeTimers();
    const view = EditorView.findFromDOM(document.querySelector(".cm-editor") as HTMLElement) as EditorView;
    act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "<p>A. B.</p>" } }));
    await advanceTimers(0);
    await advanceTimers(LEGAL_DRAFT_DELAY_MS);

    expect(previewLegalHtml).toHaveBeenCalled();
    expect(screen.queryByText(/autosaved on the server/)).toBeNull();
  });

  it("does not take the screen for kept while a later write is still out, even when the text is back to what was written", async () => {
    let finishSecond: (value: LegalDocumentDraftDto) => void = () => undefined;
    const editor = await openEditor();
    await type(editor, "<p>A.</p>");
    await advanceTimers(LEGAL_DRAFT_DELAY_MS);
    saveLegalDraft.mockImplementationOnce(() => new Promise((resolve) => (finishSecond = resolve)));
    await type(editor, "<p>A. B.</p>");
    await advanceTimers(LEGAL_DRAFT_DELAY_MS);
    await type(editor, "<p>A.</p>");

    window.dispatchEvent(new Event("pagehide"));

    expect(saveLegalDraftOnLeave).toHaveBeenCalledTimes(1);
    await act(async () => finishSecond(copy()));
  });

  it("drops the offer of a copy when the text is saved without answering it", async () => {
    fetchLegalDraft.mockResolvedValue(copy());
    const editor = await openEditor();
    await advanceTimers(0);
    expect(screen.getByText(/An autosaved version of this text is waiting/)).toBeTruthy();
    await type(editor, "<p>Typed meanwhile.</p>");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await advanceTimers(0);

    expect(saveLegalDocument).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/An autosaved version of this text is waiting/)).toBeNull();
  });

  it("waits for a copy that is on its way before it deletes the text, and goes on autosaving when the delete is refused", async () => {
    let finishCopy: (value: LegalDocumentDraftDto) => void = () => undefined;
    saveLegalDraft.mockImplementationOnce(() => new Promise((resolve) => (finishCopy = resolve)));
    deleteLegalDocument.mockRejectedValueOnce(new Error("refused"));
    const editor = await openEditor();
    await type(editor, "<p>Words.</p>");
    await advanceTimers(LEGAL_DRAFT_DELAY_MS);

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));
    await advanceTimers(0);
    expect(deleteLegalDocument).not.toHaveBeenCalled();
    finishCopy(copy());
    await advanceTimers(0);
    expect(deleteLegalDocument).toHaveBeenCalledTimes(1);

    await type(editor, "<p>Words. More.</p>");
    await advanceTimers(LEGAL_DRAFT_DELAY_MS);
    expect(saveLegalDraft).toHaveBeenCalledTimes(2);
  });

  it("does not offer a copy that a slow first look finds after the text was saved", async () => {
    let answer: (value: LegalDocumentDraftDto) => void = () => undefined;
    fetchLegalDraft.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const editor = await openEditor();
    await type(editor, "<p>Typed.</p>");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await advanceTimers(0);
    expect(saveLegalDocument).toHaveBeenCalledTimes(1);
    answer(copy());
    await advanceTimers(0);

    expect(screen.queryByText(/An autosaved version of this text is waiting/)).toBeNull();
  });

  it("leaves through Back without a question once the changes are on the server", async () => {
    const editor = await openEditor();
    await type(editor, "<p>Words.</p>");
    await advanceTimers(LEGAL_DRAFT_DELAY_MS);

    fireEvent.click(screen.getByRole("button", { name: "Back" }));

    expect(screen.queryByRole("button", { name: "Discard" })).toBeNull();
    expect(deleteLegalDraft).not.toHaveBeenCalled();
  });

  it("sends the changes the server does not hold yet as the page is left", async () => {
    const editor = await openEditor();
    await type(editor, "<p>Words.</p>");

    window.dispatchEvent(new Event("pagehide"));

    expect(saveLegalDraftOnLeave).toHaveBeenCalledWith("evt-1", "privacy-notice", {
      title: "Privacy notice",
      content_html: "<p>Words.</p>",
      base_content_at: SAVED_AT,
      base_revision: null,
      base_draft_id: null,
      leave: true,
      editor_id: expect.any(String),
    });
  });

  it("sends nothing as the page is left when the server holds the changes", async () => {
    const editor = await openEditor();
    await type(editor, "<p>Words.</p>");
    await advanceTimers(LEGAL_DRAFT_DELAY_MS);

    window.dispatchEvent(new Event("pagehide"));

    expect(saveLegalDraftOnLeave).not.toHaveBeenCalled();
  });
});

describe("someone else wrote the copy meanwhile", () => {
  const theirs = () => copy({ by_me: false, by_name: "Bob Builder", title: "Their title", content_html: "<p>Their words</p>", revision: 4, draft_id: "draft-2" });

  async function conflictOpen() {
    saveLegalDraft.mockRejectedValueOnce(new LegalDraftConflictError(theirs()));
    const editor = await openEditor();
    await type(editor, "<p>My words.</p>");
    await advanceTimers(LEGAL_DRAFT_DELAY_MS);
    return editor;
  }

  it("names each write after the revision the previous one answered with", async () => {
    saveLegalDraft.mockResolvedValue(copy({ revision: 7 }));
    const editor = await openEditor();
    await type(editor, "<p>One.</p>");
    await advanceTimers(LEGAL_DRAFT_DELAY_MS);
    await type(editor, "<p>Two.</p>");
    await advanceTimers(LEGAL_DRAFT_DELAY_MS);

    expect(saveLegalDraft.mock.calls[0][2]).toMatchObject({ base_revision: null, base_draft_id: null });
    expect(saveLegalDraft.mock.calls[1][2]).toMatchObject({ base_revision: 7, base_draft_id: "draft-1" });
    expect(saveLegalDraft.mock.calls[1][2].editor_id).toBe(saveLegalDraft.mock.calls[0][2].editor_id);
  });

  it("does not send a write that waited in the queue while the conflict was found", async () => {
    let refuse!: (error: unknown) => void;
    saveLegalDraft.mockReturnValueOnce(new Promise((_resolve, reject) => (refuse = reject)));
    const editor = await openEditor();
    await type(editor, "<p>One.</p>");
    await advanceTimers(LEGAL_DRAFT_DELAY_MS);
    await type(editor, "<p>Two.</p>");
    await advanceTimers(LEGAL_DRAFT_DELAY_MS);
    expect(saveLegalDraft).toHaveBeenCalledTimes(1);

    await act(async () => refuse(new LegalDraftConflictError(theirs())));
    await advanceTimers(LEGAL_DRAFT_DELAY_MS);

    expect(saveLegalDraft).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Bob Builder autosaved a different version/)).toBeTruthy();
  });

  it("names another tab of the same person in the warning", async () => {
    saveLegalDraft.mockRejectedValueOnce(new LegalDraftConflictError(copy({ by_me: true, revision: 4, draft_id: "draft-2" })));
    const editor = await openEditor();
    await type(editor, "<p>My words.</p>");
    await advanceTimers(LEGAL_DRAFT_DELAY_MS);
    expect(screen.getByText(/Another tab of yours autosaved a different version/)).toBeTruthy();
  });

  it("falls back to a teammate when the author has no name", async () => {
    saveLegalDraft.mockRejectedValueOnce(new LegalDraftConflictError(copy({ by_me: false, by_name: null, revision: 4, draft_id: "draft-2" })));
    const editor = await openEditor();
    await type(editor, "<p>My words.</p>");
    await advanceTimers(LEGAL_DRAFT_DELAY_MS);
    expect(screen.getByText(/Someone else on your team autosaved a different version/)).toBeTruthy();
  });

  it("warns who wrote it, stops autosaving and keeps the page from closing quietly", async () => {
    const editor = await conflictOpen();

    expect(screen.getByText(/Bob Builder autosaved a different version of this text/)).toBeTruthy();
    expect(screen.queryByText("Your changes are autosaved on the server. Save to put them in the text.")).toBeNull();
    await type(editor, "<p>More of mine.</p>");
    await advanceTimers(LEGAL_DRAFT_DELAY_MS * 2);
    expect(saveLegalDraft).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event("pagehide"));
    expect(saveLegalDraftOnLeave).not.toHaveBeenCalled();
  });

  it("writes the text over their copy once the person keeps theirs of it", async () => {
    await conflictOpen();
    saveLegalDraft.mockResolvedValue(copy({ revision: 5 }));

    fireEvent.click(screen.getByRole("button", { name: "Keep mine" }));
    await advanceTimers(LEGAL_DRAFT_DELAY_MS);

    expect(screen.queryByText(/autosaved a different version/)).toBeNull();
    expect(saveLegalDraft).toHaveBeenCalledTimes(2);
    expect(saveLegalDraft.mock.calls[1][2]).toMatchObject({ content_html: "<p>My words.</p>", base_revision: 4, base_draft_id: "draft-2" });
  });

  it("leaves both choices alone while a save is running", async () => {
    await conflictOpen();
    saveLegalDocument.mockReturnValueOnce(new Promise(() => undefined));

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.click(screen.getByRole("button", { name: "Use their version" }));
    fireEvent.click(screen.getByRole("button", { name: "Keep mine" }));

    expect(screen.getByText(/Bob Builder autosaved a different version/)).toBeTruthy();
    expect((screen.getByRole("textbox", { name: "Title" }) as HTMLInputElement).value).toBe("Privacy notice");
  });

  it("puts their copy on the screen and builds the next write on its revision", async () => {
    await conflictOpen();

    fireEvent.click(screen.getByRole("button", { name: "Use their version" }));
    await advanceTimers(LEGAL_DRAFT_DELAY_MS);

    expect(screen.queryByText(/autosaved a different version/)).toBeNull();
    expect((screen.getByRole("textbox", { name: "Title" }) as HTMLInputElement).value).toBe("Their title");
    expect(saveLegalDraft).toHaveBeenCalledTimes(2);
    expect(saveLegalDraft.mock.calls[1][2]).toMatchObject({ title: "Their title", content_html: "<p>Their words</p>", base_revision: 4, base_draft_id: "draft-2" });
    expect(screen.getByText("Your changes are autosaved on the server. Save to put them in the text.")).toBeTruthy();
  });
});
