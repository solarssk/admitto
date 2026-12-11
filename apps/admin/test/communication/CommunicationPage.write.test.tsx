// @vitest-environment jsdom
import type { Editor } from "@tiptap/core";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router";
import { CommunicationPage } from "../../src/pages/CommunicationPage.js";
import { stubProseMirrorLayout } from "../registration/proseMirrorJsdom.js";
import { renderWithToast } from "../test-utils.js";
import { communicationApiMocks } from "./communicationApiMock.js";
import { bodyValue, getBodyView, setBodyValue } from "./codeMirrorTestUtils.js";
import { variableChip } from "./insertVariableMenu.js";
import { openBlockSettings } from "./mailWriteHelpers.js";
import { BUTTON_ATTRS, buttonBlock, frame, textBlock } from "./mailFixtures.js";

// The Write view of the template card: which view a template opens in, what keeps it from Write, and where a variable goes.

const { fetchEventTemplates, fetchEventTemplate, fetchEventTemplateById, fetchEventOverview } = communicationApiMocks;
const saveEventTemplate = vi.fn();
const saveEventTemplateById = vi.fn();

const outlet = { event: { id: "evt-1", title: "Demo", archived_at: null as string | null } };

vi.mock("../../src/connection/ConnectionStateProvider.js");

vi.mock("../../src/api/client.js", async (importOriginal) => {
  const { buildCommunicationApiMock } = await import("./communicationApiMock.js");
  return {
    ...buildCommunicationApiMock(await importOriginal<typeof import("../../src/api/client.js")>()),
    saveEventTemplate: (...args: unknown[]) => saveEventTemplate(...args),
    saveEventTemplateById: (...args: unknown[]) => saveEventTemplateById(...args),
  };
});

vi.mock("react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router")>();
  return {
    ...actual,
    useBlocker: () => ({ state: "unblocked" as const, proceed: vi.fn(), reset: vi.fn() }),
    useOutletContext: () => outlet,
  };
});

beforeAll(() => {
  stubProseMirrorLayout();
});

const READABLE = frame([textBlock("Hello {{first_name}}"), buttonBlock("View ticket")].join("\n"));
/** Write refuses it: `<mj-spacer>` is not one of its blocks. */
const UNREADABLE = frame([textBlock("Hello {{first_name}}"), "        <mj-spacer />"].join("\n"));
const REASON = "The visual editor cannot show this template: <mj-spacer> is not supported";
const NOTE = `${REASON}. It stays editable as MJML, and nothing is lost.`;

function template(body: string, overrides: Record<string, unknown> = {}) {
  return {
    source: "builtin" as const,
    allowed_placeholders: ["first_name", "logo_url", "qr_image_url", "apple_wallet_url"],
    required_url_placeholders: [],
    image_placeholders: ["logo_url", "qr_image_url"],
    subject_template: "Hello",
    body_template: body,
    logo_url: "",
    header_image_url: "",
    ...overrides,
  };
}

const ticketRow = {
  id: "tpl-ticket",
  name: "ticket",
  label: "Ticket email",
  icon: null,
  description: null,
  subject_template: "Hello",
  updated_at: "2026-01-01T00:00:00.000Z",
};
const reminderRow = { ...ticketRow, id: "tpl-rem", name: "reminder", label: "Reminder", subject_template: "Reminder subject" };

function renderPage() {
  return renderWithToast(
    <MemoryRouter initialEntries={["/admin/events/evt-comm/communication?tab=templates"]}>
      <Routes>
        <Route path="/admin/events/:eventId/communication" element={<CommunicationPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

/** The two ways to the body: the Write view's text, or the MJML source. */
const writeBox = () => screen.queryByRole("textbox", { name: "Mail body" });
const mjmlBox = () => screen.queryByLabelText("MJML body");
const viewOption = (name: "Write" | "MJML") => screen.getByRole("radio", { name: name === "Write" ? "Visual" : name }) as HTMLButtonElement;
const saveButton = () => screen.getByRole("button", { name: /^Save/ });

/** Opens the page with `body` as the ticket template and waits for the card's body field, whichever view it is in. */
async function openWith(body: string) {
  fetchEventTemplate.mockResolvedValue(template(body));
  renderPage();
  await waitFor(() => expect(writeBox() ?? mjmlBox()).toBeTruthy());
}

/** What the Write option says about itself to assistive technology: the reason it is off. */
function writeOptionNote(): string | null {
  const noteId = viewOption("Write").getAttribute("aria-describedby");
  return noteId ? (document.getElementById(noteId)?.textContent ?? null) : null;
}

function tiptap(): Editor {
  return (writeBox() as HTMLElement & { editor: Editor }).editor;
}

/** Waits for the block views that Tiptap draws a moment after the editor is made. */
const flush = () =>
  act(async () => {
    await Promise.resolve();
  });

beforeEach(() => {
  outlet.event.archived_at = null;
  fetchEventOverview.mockResolvedValue({ email_bounced: 0, email_failed: 0, email_sent: 0, email_queued: 0 });
  fetchEventTemplates.mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  fetchEventTemplates.mockReset();
  fetchEventTemplate.mockReset();
  fetchEventTemplateById.mockReset();
  saveEventTemplate.mockReset();
  saveEventTemplateById.mockReset();
});

describe("which view a template opens in", () => {
  it("opens a template Write can show in Write, with no note and the MJML one click away", async () => {
    await openWith(READABLE);

    expect(writeBox()).toBeTruthy();
    expect(mjmlBox()).toBeNull();
    expect(viewOption("Write").getAttribute("aria-checked")).toBe("true");
    expect(viewOption("MJML").getAttribute("aria-checked")).toBe("false");
    expect(viewOption("Write").disabled).toBe(false);
    expect(screen.queryByText(/The visual editor cannot show this template/)).toBeNull();

    fireEvent.click(viewOption("MJML"));

    expect(writeBox()).toBeNull();
    expect(bodyValue(getBodyView())).toBe(READABLE);
  });

  it("gives the Write and MJML switch the small size of the other controls in the header of the card", async () => {
    await openWith(READABLE);

    // The height itself is in staff.css (pinned in test/styles/mail-write-css.test.ts); here the switch has to ask for it.
    expect(screen.getByRole("radiogroup", { name: "Template editor" }).className).toBe("seg-control seg-control--sm");
  });

  it("changes nothing in the template by going to the MJML and back, and leaves it saved", async () => {
    await openWith(READABLE);
    expect(screen.getByRole("button", { name: "Saved" })).toBeTruthy();

    fireEvent.click(viewOption("MJML"));
    fireEvent.click(viewOption("Write"));
    await flush();
    fireEvent.click(viewOption("MJML"));

    expect(bodyValue(getBodyView())).toBe(READABLE);
    expect(screen.getByRole("button", { name: "Saved" })).toBeTruthy();
  });

  it("opens a template Write cannot show in MJML, says why, and keeps Write off with the same reason", async () => {
    await openWith(UNREADABLE);

    expect(writeBox()).toBeNull();
    expect(bodyValue(getBodyView())).toBe(UNREADABLE);
    expect(viewOption("MJML").getAttribute("aria-checked")).toBe("true");
    expect(viewOption("Write").disabled).toBe(true);
    expect(writeOptionNote()).toBe(REASON);
    expect(screen.getByText(`${REASON}. It stays editable as MJML, and nothing is lost.`)).toBeTruthy();
  });

  it("keeps the MJML view while the source is mended by typing, then lets the person go to Write", async () => {
    await openWith(UNREADABLE);

    act(() => setBodyValue(getBodyView(), READABLE));

    // The source reads again, but the editor under the caret is not swapped for the other one.
    expect(mjmlBox()).toBeTruthy();
    expect(writeBox()).toBeNull();
    expect(viewOption("Write").disabled).toBe(false);
    expect(viewOption("Write").getAttribute("aria-describedby")).toBeNull();
    // The note speaks of the template as it is saved, and that has not changed: it stays, and nothing under it moves.
    expect(screen.getByText(NOTE)).toBeTruthy();

    fireEvent.click(viewOption("Write"));
    await flush();
    expect(writeBox()).toBeTruthy();
    expect(mjmlBox()).toBeNull();
    expect(screen.queryByText(/It stays editable as MJML/)).toBeNull();
  });

  it("keeps the note away while someone who chose MJML breaks the source, and only turns Write off", async () => {
    await openWith(READABLE);
    fireEvent.click(viewOption("MJML"));

    act(() => setBodyValue(getBodyView(), UNREADABLE));

    expect(viewOption("Write").disabled).toBe(true);
    expect(writeOptionNote()).toBe(REASON);
    expect(screen.queryByText(/It stays editable as MJML/)).toBeNull();
    expect(mjmlBox()).toBeTruthy();
  });

  it("keeps the note where it is while the source breaks and mends, since it speaks of the template as it is saved", async () => {
    await openWith(UNREADABLE);
    const note = screen.getByText(NOTE);

    // Each of these would have put the note in or taken it out, and moved the editor under the caret, with the next key.
    act(() => setBodyValue(getBodyView(), READABLE));
    expect(screen.getByText(NOTE)).toBe(note);
    act(() => setBodyValue(getBodyView(), UNREADABLE));
    act(() => setBodyValue(getBodyView(), READABLE));
    act(() => setBodyValue(getBodyView(), UNREADABLE));
    expect(screen.getByText(NOTE)).toBe(note);
    expect(viewOption("Write").disabled).toBe(true);
    expect(writeOptionNote()).toBe(REASON);
  });

  it("slides the note away when the template is saved so that Write can show it, and not before", async () => {
    const runs: { onfinish: (() => void) | null; cancel: () => void }[] = [];
    (HTMLElement.prototype as { animate?: unknown }).animate = vi.fn(() => {
      const run = { onfinish: null, cancel: vi.fn() };
      runs.push(run);
      return run;
    });
    try {
      await openWith(UNREADABLE);
      const note = screen.getByText(NOTE);
      // It stands there when the template opens: nothing slides in.
      expect(note.closest("[data-reveal]")).not.toBeNull();
      expect(runs).toHaveLength(0);

      // The source reads again, but the saved template does not: nothing moves.
      act(() => setBodyValue(getBodyView(), READABLE));
      expect(runs).toHaveLength(0);
      expect(note.closest("[data-reveal]")?.hasAttribute("inert")).toBe(false);

      saveEventTemplate.mockResolvedValueOnce(undefined);
      fetchEventTemplates.mockResolvedValueOnce([ticketRow]);
      fetchEventTemplateById.mockResolvedValueOnce({ ...ticketRow, body_template: READABLE, compiled_html_template: "<p></p>" });
      fireEvent.click(saveButton());
      fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
      await waitFor(() => expect(runs).toHaveLength(1));
      expect(screen.getByText(NOTE)).toBe(note);
      expect(note.closest("[data-reveal]")?.hasAttribute("inert")).toBe(true);
      act(() => runs.at(-1)?.onfinish?.());
      expect(screen.queryByText(/It stays editable as MJML/)).toBeNull();
    } finally {
      delete (HTMLElement.prototype as { animate?: unknown }).animate;
    }
  });

  it("gives the note to a template that is saved as MJML Write cannot show, and not while it is only typed", async () => {
    await openWith(READABLE);
    fireEvent.click(viewOption("MJML"));

    act(() => setBodyValue(getBodyView(), UNREADABLE));
    expect(screen.queryByText(/It stays editable as MJML/)).toBeNull();

    saveEventTemplate.mockResolvedValueOnce(undefined);
    fetchEventTemplates.mockResolvedValueOnce([ticketRow]);
    fetchEventTemplateById.mockResolvedValueOnce({ ...ticketRow, body_template: UNREADABLE, compiled_html_template: "<p></p>" });
    fireEvent.click(saveButton());
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));

    expect(await screen.findByText(NOTE)).toBeTruthy();
    expect(mjmlBox()).toBeTruthy();
  });

  it("keeps the view the person chose when they go to another tab and come back, and the template as they left it", async () => {
    await openWith(READABLE);
    fireEvent.click(viewOption("MJML"));
    act(() => setBodyValue(getBodyView(), READABLE.replace("Hello ", "Hi ")));

    fireEvent.click(screen.getByRole("tab", { name: "Email" }));
    expect(mjmlBox()).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: /^Templates/ }));
    await flush();

    expect(mjmlBox()).toBeTruthy();
    expect(writeBox()).toBeNull();
    expect(viewOption("MJML").getAttribute("aria-checked")).toBe("true");
    expect(bodyValue(getBodyView())).toBe(READABLE.replace("Hello ", "Hi "));
  });

  it("opens a template the person did not touch in Write again after another tab", async () => {
    await openWith(READABLE);

    fireEvent.click(screen.getByRole("tab", { name: "Email" }));
    fireEvent.click(screen.getByRole("tab", { name: /^Templates/ }));
    await flush();

    expect(writeBox()).toBeTruthy();
    expect(mjmlBox()).toBeNull();
  });

  it("starts over for each template: the one the person read as MJML opens in Write again when they come back, an unreadable one in MJML", async () => {
    fetchEventTemplate.mockResolvedValue(template(READABLE));
    fetchEventTemplates.mockResolvedValue([ticketRow, reminderRow]);
    fetchEventTemplateById.mockImplementation(async (_eventId: string, id: string) => ({
      ...(id === "tpl-rem" ? reminderRow : ticketRow),
      body_template: id === "tpl-rem" ? UNREADABLE : READABLE,
      compiled_html_template: "<p></p>",
    }));
    renderPage();
    await waitFor(() => expect(writeBox()).toBeTruthy());
    fireEvent.click(viewOption("MJML"));
    expect(mjmlBox()).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /^Template,/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Reminder", exact: true }));
    await waitFor(() => expect(screen.getByDisplayValue("Reminder subject")).toBeTruthy());
    expect(mjmlBox()).toBeTruthy();
    expect(screen.getByText(/It stays editable as MJML/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /^Template,/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Ticket email", exact: true }));
    await waitFor(() => expect(writeBox()).toBeTruthy());
    expect(mjmlBox()).toBeNull();
  });
});

describe("the first save of a default template", () => {
  it("leaves the view the person chose where it is, though the template has a row and a key of its own after it", async () => {
    await openWith(READABLE);
    fireEvent.click(viewOption("MJML"));
    const edited = READABLE.replace("Hello ", "Hi ");
    act(() => setBodyValue(getBodyView(), edited));
    saveEventTemplate.mockResolvedValueOnce(undefined);
    fetchEventTemplates.mockResolvedValueOnce([ticketRow]);
    fetchEventTemplateById.mockResolvedValueOnce({ ...ticketRow, body_template: edited, compiled_html_template: "<p></p>" });

    fireEvent.click(saveButton());
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    await waitFor(() => expect(screen.getByTestId("at-toast").textContent).toMatch(/Template saved/));
    await flush();

    expect(fetchEventTemplateById).toHaveBeenCalledWith("evt-comm", "tpl-ticket");
    expect(mjmlBox()).toBeTruthy();
    expect(writeBox()).toBeNull();
    expect(bodyValue(getBodyView())).toBe(edited);
  });
});

describe("a template edited in Write", () => {
  it("is edited as soon as a block is changed, and saves the MJML the view wrote", async () => {
    await openWith(READABLE);
    await flush();

    const label = (await openBlockSettings("button")).getByLabelText("Label");
    await act(async () => {
      fireEvent.change(label, { target: { value: "Open it" } });
    });

    expect(saveButton().textContent).toContain("Save");
    saveEventTemplate.mockResolvedValue(undefined);
    fireEvent.click(saveButton());
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    await waitFor(() =>
      expect(saveEventTemplate).toHaveBeenCalledWith(
        "evt-comm",
        expect.objectContaining({ body_template: frame([textBlock("Hello {{first_name}}"), buttonBlock("Open it", BUTTON_ATTRS)].join("\n")) }),
      ),
    );
  });

  it("stays in Write when a label ends with a no-break space, which the view writes and reads back as it was", async () => {
    await openWith(READABLE);
    await flush();

    const label = (await openBlockSettings("button")).getByLabelText("Label");
    await act(async () => {
      fireEvent.change(label, { target: { value: "Go " } });
    });

    expect(writeBox()).toBeTruthy();
    expect(mjmlBox()).toBeNull();
    expect(viewOption("Write").disabled).toBe(false);
    fireEvent.click(viewOption("MJML"));
    expect(bodyValue(getBodyView())).toContain("Go&nbsp;");
  });

  it("shows the same edit in the MJML, and the MJML edit in Write", async () => {
    await openWith(READABLE);
    await flush();
    act(() => {
      tiptap().commands.insertContentAt(2, "Dear ");
    });

    fireEvent.click(viewOption("MJML"));
    expect(bodyValue(getBodyView())).toContain("Dear Hello {{first_name}}");

    act(() => setBodyValue(getBodyView(), READABLE));
    fireEvent.click(viewOption("Write"));
    await flush();
    expect(writeBox()?.textContent).toContain("Hello ");
    expect(writeBox()?.textContent).not.toContain("Dear");
  });

  it("is read-only for an archived event, with the Insert variable button off too", async () => {
    outlet.event.archived_at = "2026-01-01T00:00:00.000Z";
    await openWith(READABLE);
    await flush();

    expect(writeBox()?.getAttribute("contenteditable")).toBe("false");
    expect(writeBox()?.getAttribute("aria-readonly")).toBe("true");
    expect((screen.getByRole("button", { name: "Bold" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Add button" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("Insert variable in the template card", () => {
  it("puts a variable into the Write text once the person has been working there", async () => {
    await openWith(READABLE);
    await flush();
    fireEvent.focus(screen.getByRole("textbox", { name: "Mail body" }));
    act(() => {
      tiptap().commands.setTextSelection(2);
    });

    fireEvent.click(variableChip("{{first_name}}"));

    expect(writeBox()?.querySelectorAll(".mail-variable")).toHaveLength(2);
    expect((screen.getByLabelText("Subject") as HTMLInputElement).value).toBe("Hello");
  });

  it("puts it into the Subject once the person has been working there", async () => {
    await openWith(READABLE);
    await flush();
    const subject = screen.getByLabelText("Subject") as HTMLInputElement;
    fireEvent.focus(subject);
    subject.setSelectionRange(subject.value.length, subject.value.length);

    fireEvent.click(variableChip("{{first_name}}"));

    expect(subject.value).toBe("Hello{{first_name}}");
    expect(writeBox()?.querySelectorAll(".mail-variable")).toHaveLength(1);
  });

  it("makes an image variable a block of its own in Write, and the wallet one the badge", async () => {
    await openWith(READABLE);
    await flush();
    fireEvent.focus(screen.getByRole("textbox", { name: "Mail body" }));

    fireEvent.click(variableChip("{{qr_image_url}}"));
    fireEvent.click(variableChip("{{apple_wallet_url}}"));
    fireEvent.click(viewOption("MJML"));

    const mjml = bodyValue(getBodyView());
    expect(mjml).toContain('<mj-image src="{{qr_image_url}}"');
    expect(mjml).toContain('<mj-image href="{{apple_wallet_url}}" src="/assets/apple-wallet-badge.png"');
  });

  it("fills the MJML source in the MJML view, as before", async () => {
    await openWith(READABLE);
    fireEvent.click(viewOption("MJML"));
    const view = getBodyView();
    const caret = READABLE.indexOf("Hello ") + "Hello ".length;
    view.dispatch({ selection: { anchor: caret } });

    fireEvent.click(variableChip("{{first_name}}"));

    expect(bodyValue(getBodyView())).toBe(`${READABLE.slice(0, caret)}{{first_name}}${READABLE.slice(caret)}`);
  });
});
