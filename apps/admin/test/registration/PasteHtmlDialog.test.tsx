// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../src/api/client.js";
import type { LegalHtmlPreviewDto } from "../../src/api/types.js";
import { PasteHtmlDialog } from "../../src/registration/PasteHtmlDialog.js";

const goToLogin = vi.fn();
vi.mock("../../src/auth/login-navigation.js", () => ({ goToLogin: (...args: unknown[]) => goToLogin(...args) }));

afterEach(() => {
  cleanup();
  goToLogin.mockReset();
});

function setup({ preview, settle = (html: string) => html }: { preview: (html: string) => Promise<LegalHtmlPreviewDto>; settle?: (html: string) => string }) {
  const onClose = vi.fn();
  const onApply = vi.fn();
  const previewMock = vi.fn(preview);
  const view = render(<PasteHtmlDialog open onClose={onClose} preview={previewMock} settle={settle} onApply={onApply} />);
  return { onClose, onApply, previewMock, view };
}

const source = () => screen.getByRole("textbox", { name: "HTML source" }) as HTMLTextAreaElement;
const type = (text: string) => fireEvent.change(source(), { target: { value: text } });
const check = () => fireEvent.click(screen.getByRole("button", { name: "Check" }));

describe("PasteHtmlDialog", () => {
  it("renders nothing while closed", () => {
    render(<PasteHtmlDialog open={false} onClose={vi.fn()} preview={vi.fn()} settle={(html) => html} onApply={vi.fn()} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("asks for a source before it checks anything", () => {
    const { previewMock } = setup({ preview: async () => ({ content_html: "", removed: [] }) });

    type("   ");
    check();

    expect(screen.getByRole("alert").textContent).toBe("Paste the HTML source of the text first.");
    expect(previewMock).not.toHaveBeenCalled();
  });

  it("checks the source, says nothing was removed and puts the cleaned text in the editor on Replace the text", async () => {
    const { previewMock, onApply, onClose } = setup({ preview: async () => ({ content_html: "<p>Hello</p>", removed: [] }) });

    type("<p>Hello</p>");
    check();

    await screen.findByText("Nothing was removed.");
    expect(previewMock).toHaveBeenCalledWith("<p>Hello</p>");
    expect((screen.getByRole("textbox", { name: "Result" }) as HTMLTextAreaElement).value).toBe("<p>Hello</p>");
    expect(screen.queryByText(/The editor has no italics/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Replace the text" }));

    expect(onApply).toHaveBeenCalledWith("<p>Hello</p>");
    expect(onClose).toHaveBeenCalled();
  });

  it("lists what was removed, and says what the editor itself will turn to plain text", async () => {
    setup({
      preview: async () => ({ content_html: "<p><em>Hi</em></p>", removed: [{ kind: "tables", count: 2 }, { kind: "images", count: 1 }] }),
      settle: () => "<p>Hi</p>",
    });

    type("<table></table>");
    check();

    await screen.findByText("Removed: 2 tables, 1 image. The words inside them stay where there are any.");
    expect(screen.getByText("The editor has no italics, quotes, small headings or rules, so they become plain text.")).toBeTruthy();
    expect((screen.getByRole("textbox", { name: "Result" }) as HTMLTextAreaElement).value).toBe("<p>Hi</p>");
  });

  it("offers no replacement when nothing is left, and checks again after the source changes", async () => {
    const preview = vi
      .fn<(html: string) => Promise<LegalHtmlPreviewDto>>()
      .mockResolvedValueOnce({ content_html: "", removed: [{ kind: "embedded_content", count: 1 }] })
      .mockResolvedValueOnce({ content_html: "<p>x</p>", removed: [] });
    setup({ preview });

    type("<script>x()</script>");
    check();

    await screen.findByText("Nothing is left to put in the editor.");
    expect(screen.queryByRole("button", { name: "Replace the text" })).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Result" })).toBeNull();

    type("<p>x</p>");
    expect(screen.queryByText("Nothing is left to put in the editor.")).toBeNull();
    check();

    await screen.findByRole("button", { name: "Replace the text" });
  });

  it("drops a result when the source is edited after the check", async () => {
    setup({ preview: async () => ({ content_html: "<p>a</p>", removed: [] }) });

    type("<p>a</p>");
    check();
    await screen.findByRole("button", { name: "Replace the text" });

    type("<p>b</p>");

    expect(screen.queryByRole("button", { name: "Replace the text" })).toBeNull();
    expect(screen.getByRole("button", { name: "Check" })).toBeTruthy();
  });

  it("shows the plain message of a refusal, never the server's text, and lets the person try again", async () => {
    const preview = vi
      .fn<(html: string) => Promise<LegalHtmlPreviewDto>>()
      .mockRejectedValueOnce(new ApiError(422, "raw server text", "legal_document_unsupported"))
      .mockResolvedValueOnce({ content_html: "<p>ok</p>", removed: [] });
    setup({ preview });

    type("<p>x</p>");
    check();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("cannot be saved safely");
    expect(alert.textContent).not.toContain("raw server text");

    check();
    await screen.findByText("Nothing was removed.");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("sends a session that has ended to the sign-in and shows no message", async () => {
    setup({ preview: async () => Promise.reject(new ApiError(401, "no session", "unauthorized")) });

    type("<p>x</p>");
    check();

    await waitFor(() => expect(goToLogin).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not send a second request while one is on its way", async () => {
    let finish: (value: LegalHtmlPreviewDto) => void = () => undefined;
    const { previewMock } = setup({ preview: () => new Promise((resolve) => (finish = resolve)) });

    type("<p>x</p>");
    const checkButton = screen.getByRole("button", { name: "Check" });
    act(() => {
      checkButton.click();
      checkButton.click();
    });
    expect(previewMock).toHaveBeenCalledTimes(1);

    await act(async () => finish({ content_html: "<p>x</p>", removed: [] }));
    await screen.findByText("Nothing was removed.");
  });

  it("closes on Cancel", () => {
    const { onClose } = setup({ preview: async () => ({ content_html: "", removed: [] }) });

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onClose).toHaveBeenCalled();
  });
});
