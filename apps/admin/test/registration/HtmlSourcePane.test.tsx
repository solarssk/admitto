// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openSearchPanel } from "@codemirror/search";
import { EditorView } from "@codemirror/view";
import { ApiError } from "../../src/api/client.js";
import type { LegalHtmlPreviewDto } from "../../src/api/types.js";
import HtmlSourcePane, { SOURCE_CHECK_DELAY_MS } from "../../src/registration/HtmlSourcePane.js";
import { LOAD_TIMEOUT_MESSAGE, LOAD_TIMEOUT_MS, SLOW_NOTICE_MS, SLOW_NOTICE_TEXT } from "../../src/utils/loading-timing.js";

const goToLogin = vi.fn();
vi.mock("../../src/auth/login-navigation.js", () => ({ goToLogin: (...args: unknown[]) => goToLogin(...args) }));

// jsdom has no layout: CodeMirror asks a text range where it is drawn.
Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  goToLogin.mockReset();
});

function setup(preview: (html: string, signal: AbortSignal) => Promise<LegalHtmlPreviewDto>, settle: (html: string) => string = (html) => html) {
  vi.useFakeTimers();
  const previewMock = vi.fn(preview);
  const onApply = vi.fn();
  const onState = vi.fn();
  const view = render(
    <>
      <span id="label">Text</span>
      <HtmlSourcePane initialSource="<p>a</p>" readOnly={false} labelledBy="label" preview={previewMock} settle={settle} onApply={onApply} onState={onState} />
    </>,
  );
  return { previewMock, onApply, onState, view };
}

const field = () => screen.getByRole("textbox", { name: "Text" });
const view = () => EditorView.findFromDOM(field().closest(".cm-editor") as HTMLElement) as EditorView;
const value = () => view().state.doc.toString();
const type = (html: string) => act(() => view().dispatch({ changes: { from: 0, to: view().state.doc.length, insert: html } }));
const rest = () => act(async () => void (await vi.advanceTimersByTimeAsync(SOURCE_CHECK_DELAY_MS)));

describe("HtmlSourcePane", () => {
  it("starts with the source it was given and checks nothing until typing", async () => {
    const { previewMock } = setup(async () => ({ content_html: "", removed: [] }));

    expect(value()).toBe("<p>a</p>");
    await rest();

    expect(previewMock).not.toHaveBeenCalled();
  });

  it("checks once typing rests, applies the cleaned text and keeps the typed source as it is", async () => {
    const { previewMock, onApply } = setup(async () => ({ content_html: "<p>b</p>", removed: [] }));

    type("<p>b");
    type("<p>b</p>");
    await rest();

    expect(previewMock).toHaveBeenCalledTimes(1);
    expect(previewMock).toHaveBeenCalledWith("<p>b</p>", expect.any(AbortSignal));
    expect(onApply).toHaveBeenCalledWith("<p>b</p>");
    expect(value()).toBe("<p>b</p>");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says what was removed, and what the editor itself turns to plain text", async () => {
    setup(async () => ({ content_html: "<p><em>b</em></p>", removed: [{ kind: "tables", count: 2 }] }), () => "<p>b</p>");

    type("<table></table>");
    await rest();

    expect(screen.getByText("Removed: 2 tables. The words inside them stay where there are any.")).toBeTruthy();
    expect(screen.getByText("The editor cannot show everything the HTML had, such as line breaks, so they are left out.")).toBeTruthy();
    expect(field().getAttribute("aria-describedby")).toBeTruthy();
  });

  it("shows the plain message of a refusal, never the server's text, and leaves the editor as it was", async () => {
    const { onApply } = setup(async () => Promise.reject(new ApiError(422, "raw server text", "legal_document_unsupported")));

    type("<p>x</p>");
    await rest();

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("cannot be saved safely");
    expect(alert.textContent).not.toContain("raw server text");
    expect(onApply).not.toHaveBeenCalled();
  });

  it("clears a refusal and the notes when a later check is clean", async () => {
    const preview = vi
      .fn<(html: string) => Promise<LegalHtmlPreviewDto>>()
      .mockRejectedValueOnce(new ApiError(422, "x", "legal_document_unsupported"))
      .mockResolvedValueOnce({ content_html: "<p>ok</p>", removed: [] });
    setup(preview);

    type("<p>x</p>");
    await rest();
    type("<p>ok</p>");
    await rest();

    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("sends a session that has ended to the sign-in and shows no message", async () => {
    setup(async () => Promise.reject(new ApiError(401, "no session", "unauthorized")));

    type("<p>x</p>");
    await rest();

    expect(goToLogin).toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("ignores the answer of a check that a later one has overtaken", async () => {
    const resolvers: Array<(value: LegalHtmlPreviewDto) => void> = [];
    const { onApply } = setup(() => new Promise((resolve) => resolvers.push(resolve)));

    type("<p>1</p>");
    await rest();
    type("<p>2</p>");
    await rest();
    await act(async () => resolvers[1]?.({ content_html: "<p>2</p>", removed: [] }));
    await act(async () => resolvers[0]?.({ content_html: "<p>1</p>", removed: [] }));

    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply).toHaveBeenCalledWith("<p>2</p>");
  });

  it("ignores the answer of a check once more is typed, before the next check has started", async () => {
    let first: (value: LegalHtmlPreviewDto) => void = () => undefined;
    const { onApply } = setup(() => new Promise((resolve) => (first = resolve)));

    type("<p>1</p>");
    await rest();
    type("<p>2</p>");
    await act(async () => first({ content_html: "<p>1</p>", removed: [] }));

    expect(onApply).not.toHaveBeenCalled();
  });

  it("tells a wait that is noticeable, and a slow one, and clears both when the answer is in", async () => {
    let answer: (value: LegalHtmlPreviewDto) => void = () => undefined;
    setup(() => new Promise((resolve) => (answer = resolve)));
    const status = () => document.querySelector("output")?.textContent ?? "";

    type("<p>1</p>");
    expect(status()).toBe("");
    await act(async () => void (await vi.advanceTimersByTimeAsync(250)));
    expect(status()).toContain("Checking the HTML");
    expect(screen.queryByText(SLOW_NOTICE_TEXT)).toBeNull();
    await act(async () => void (await vi.advanceTimersByTimeAsync(SLOW_NOTICE_MS)));
    expect(screen.getByText(SLOW_NOTICE_TEXT)).toBeTruthy();
    expect(value()).toBe("<p>1</p>");

    await act(async () => answer({ content_html: "<p>1</p>", removed: [] }));
    await act(async () => void (await vi.advanceTimersByTimeAsync(500)));

    expect(screen.queryByText(SLOW_NOTICE_TEXT)).toBeNull();
    expect(status()).toBe("");
  });

  it("turns a check that does not answer into an error with a Retry, and keeps what was typed", async () => {
    const signals: AbortSignal[] = [];
    const { previewMock, onState, onApply } = setup((_html, signal) => (signals.push(signal), new Promise(() => undefined)));

    type("<p>kept</p>");
    await rest();
    expect(onState).toHaveBeenLastCalledWith("checking");
    await act(async () => void (await vi.advanceTimersByTimeAsync(LOAD_TIMEOUT_MS)));

    expect(screen.getByRole("alert").textContent).toContain(LOAD_TIMEOUT_MESSAGE);
    expect(onState).toHaveBeenLastCalledWith("failed");
    expect(signals[0]?.aborted).toBe(true);
    expect(value()).toBe("<p>kept</p>");
    previewMock.mockResolvedValueOnce({ content_html: "<p>kept</p>", removed: [] });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    // The error stays, with its button busy, until the answer is in.
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(onState).toHaveBeenLastCalledWith("checking");
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)));

    expect(previewMock).toHaveBeenLastCalledWith("<p>kept</p>", expect.any(AbortSignal));
    expect(onApply).toHaveBeenCalledWith("<p>kept</p>");
    expect(onState).toHaveBeenLastCalledWith("idle");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("offers a Retry for a server that is not well, and none for a refusal of the text", async () => {
    setup(async () => Promise.reject(new ApiError(500, "x", "internal")));
    type("<p>x</p>");
    await rest();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    cleanup();

    setup(async () => Promise.reject(new ApiError(422, "x", "legal_document_unsupported")));
    type("<p>x</p>");
    await rest();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("ignores a refusal that a later check has overtaken", async () => {
    const rejecters: Array<(reason: unknown) => void> = [];
    const resolvers: Array<(value: LegalHtmlPreviewDto) => void> = [];
    setup(() => new Promise((resolve, reject) => (resolvers.push(resolve), rejecters.push(reject))));

    type("<p>1</p>");
    await rest();
    type("<p>2</p>");
    await rest();
    await act(async () => resolvers[1]?.({ content_html: "<p>2</p>", removed: [] }));
    await act(async () => rejecters[0]?.(new ApiError(422, "x", "legal_document_unsupported")));

    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says it is checking from the first key, and idle once the cleaned text is in the editor", async () => {
    const { onState } = setup(async () => ({ content_html: "<p>z</p>", removed: [] }));

    type("<p>z</p>");
    expect(onState).toHaveBeenLastCalledWith("checking");
    await rest();

    expect(onState.mock.calls.map((call) => call[0])).toEqual(["checking", "idle"]);
  });

  it("says it failed when the check is refused, and when the session has ended, and keeps saying checking while a later check is out", async () => {
    const refused = setup(async () => Promise.reject(new ApiError(422, "x", "legal_document_unsupported")));
    type("<p>x</p>");
    await rest();
    expect(refused.onState).toHaveBeenLastCalledWith("failed");
    cleanup();

    const ended = setup(async () => Promise.reject(new ApiError(401, "no session", "unauthorized")));
    type("<p>x</p>");
    await rest();
    expect(ended.onState).toHaveBeenLastCalledWith("failed");
    cleanup();

    const resolvers: Array<(value: LegalHtmlPreviewDto) => void> = [];
    const overtaken = setup(() => new Promise((resolve) => resolvers.push(resolve)));
    type("<p>1</p>");
    await rest();
    type("<p>2</p>");
    await rest();
    await act(async () => resolvers[0]?.({ content_html: "<p>1</p>", removed: [] }));
    expect(overtaken.onState).not.toHaveBeenCalledWith("idle");
  });

  it("does not check or apply anything typed in the last moment when the view goes", async () => {
    const { previewMock, onApply, view: rendered } = setup(async () => ({ content_html: "<p>z</p>", removed: [] }));

    type("<p>z</p>");
    rendered.unmount();
    await act(async () => void (await vi.advanceTimersByTimeAsync(SOURCE_CHECK_DELAY_MS)));

    expect(previewMock).not.toHaveBeenCalled();
    expect(onApply).not.toHaveBeenCalled();
  });

  it("does not put the answer of a check that is still out in the editor once the view has gone", async () => {
    let answer: (value: LegalHtmlPreviewDto) => void = () => undefined;
    const { onApply, view: rendered } = setup(() => new Promise((resolve) => (answer = resolve)));

    type("<p>z</p>");
    await rest();
    rendered.unmount();
    await act(async () => answer({ content_html: "<p>z</p>", removed: [] }));

    expect(onApply).not.toHaveBeenCalled();
  });

  it("keeps the search panel open when the view renders again, and names the notes on the field", async () => {
    const { view: rendered, previewMock } = setup(async () => ({ content_html: "<p>x</p>", removed: [{ kind: "images", count: 1 }] }));

    act(() => void openSearchPanel(view()));
    expect(document.querySelector(".cm-search")).not.toBeNull();
    rendered.rerender(
      <>
        <span id="label">Text</span>
        <HtmlSourcePane initialSource="<p>a</p>" readOnly={false} labelledBy="label" preview={previewMock} settle={(html) => html} onApply={vi.fn()} onState={vi.fn()} />
      </>,
    );
    expect(document.querySelector(".cm-search")).not.toBeNull();

    type("<img>");
    await rest();

    expect(document.querySelector(".cm-search")).not.toBeNull();
    expect(field().getAttribute("aria-describedby")).toBeTruthy();
    type("<p>y</p>");
  });
});
