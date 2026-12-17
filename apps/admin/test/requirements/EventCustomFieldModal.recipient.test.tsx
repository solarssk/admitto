// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EventCustomFieldDto } from "../../src/api/types.js";
import { EventCustomFieldModal } from "../../src/requirements/EventCustomFieldModal.js";
import { renderWithToast } from "../test-utils.js";
import { answerField } from "../attendees/answerTypeFixtures.js";

/**
 * Whose answer a question asks for (D-E5): the "Applies to" choice of the field editor, what a new and an edited field send, the notice for
 * a move that leaves answers where they are, a move that the questions waiting for this one hold back, and the questions a condition may
 * wait for (those about the same person).
 */
const api = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), usage: vi.fn() }));
vi.mock("../../src/api/client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/api/client.js")>()),
  createEventCustomField: api.create,
  updateEventCustomField: api.update,
  fetchEventCustomFieldOptionUsage: api.usage,
}));

beforeEach(() => {
  api.usage.mockResolvedValue({});
  api.create.mockResolvedValue({});
  api.update.mockResolvedValue({});
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const parking = answerField("parking", "Parking", "boolean", { show_on_form: true });
const plate = answerField("plate", "Plate number", "text", { show_on_form: true, rules: { show_when: { field: "parking", value: true } } });
const pet = answerField("pet", "Pet", "boolean", { show_on_form: true, applies_to: "companion" });
const badge = answerField("badge", "Badge name", "text", { show_on_form: true, applies_to: "companion" });
const notes = answerField("notes", "Notes", "long_text", { show_on_form: true });
const EVENT = [parking, plate, pet, badge, notes];

async function openEditor(field: EventCustomFieldDto | null, fields: readonly EventCustomFieldDto[] = EVENT, showOnForm = false) {
  renderWithToast(<EventCustomFieldModal eventId="evt-1" field={field} fields={fields} showOnForm={showOnForm} onClose={vi.fn()} onSaved={vi.fn()} />);
  await act(() => Promise.resolve());
}

const recipients = () => screen.getByRole("group", { name: "Applies to" });
const recipientButton = (name: string) => within(recipients()).getByRole("button", { name, exact: true });
const pressed = () => within(recipients()).getAllByRole("button", { pressed: true }).map((button) => button.textContent);
const saveButton = () => screen.getByRole("button", { name: /^(Save|Create field)$/ }) as HTMLButtonElement;
const typeLabel = (label: string) => fireEvent.change(screen.getByLabelText("Display label"), { target: { value: label } });
const noticeText = () => Array.from(document.querySelectorAll(".at-notice")).map((notice) => notice.textContent ?? "");
const MOVE_NOTICE = "Answers already given stay where they are and are not moved to the other person.";

describe("EventCustomFieldModal: Applies to", { timeout: 30_000 }, () => {
  it("is a group of buttons named Applies to, before the field type: Guest, Companion and Both for a new field, Guest pressed", async () => {
    await openEditor(null, []);
    const group = recipients();
    expect(group.tagName).toBe("FIELDSET");
    expect(within(group).getAllByRole("button").map((button) => button.textContent)).toEqual(["Guest", "Companion", "Both"]);
    expect(pressed()).toEqual(["Guest"]);
    expect(within(group).getAllByRole("button").map((button) => button.querySelectorAll("i.ti").length)).toEqual([1, 1, 1]);
    const types = screen.getByRole("group", { name: "Field type" });
    expect(Boolean(group.compareDocumentPosition(types) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  });

  it("starts from the recipient of the field being edited: the guest's for a field that says nothing, the companion's for one that says so", async () => {
    await openEditor(notes);
    expect(pressed()).toEqual(["Guest"]);
    cleanup();
    await openEditor(badge);
    expect(pressed()).toEqual(["Companion"]);
  });

  it("says what each recipient means under the buttons, and changes it with the choice", async () => {
    await openEditor(null, []);
    expect(screen.getByText(/^Asked of the guest\./)).toBeTruthy();
    fireEvent.click(recipientButton("Companion"));
    expect(screen.getByText(/^Asked about the person the guest brings/)).toBeTruthy();
    expect(screen.queryByText(/^Asked of the guest\./)).toBeNull();
    expect(pressed()).toEqual(["Companion"]);
  });

  it("creates a question about the companion with applies_to, and one about the guest without it", async () => {
    await openEditor(null, [], true);
    typeLabel("Badge name");
    fireEvent.click(recipientButton("Companion"));
    fireEvent.click(saveButton());
    await act(() => Promise.resolve());
    expect(api.create.mock.calls[0]![1]).toMatchObject({ source_field: "badge_name", applies_to: "companion", show_on_form: true });
    cleanup();

    await openEditor(null, [], true);
    typeLabel("Shirt");
    fireEvent.click(saveButton());
    await act(() => Promise.resolve());
    expect(api.create.mock.calls[1]![1]).not.toHaveProperty("applies_to");
  });

  it("edits a question: moving it to the companion sends the move, with a notice that answers are not moved, and moving it back unsends it", async () => {
    await openEditor(notes);
    expect(saveButton().disabled).toBe(true);
    expect(noticeText().some((text) => text.includes(MOVE_NOTICE))).toBe(false);

    fireEvent.click(recipientButton("Companion"));
    expect(saveButton().disabled).toBe(false);
    expect(noticeText().some((text) => text.includes(MOVE_NOTICE))).toBe(true);

    fireEvent.click(recipientButton("Guest"));
    expect(saveButton().disabled).toBe(true);
    expect(noticeText().some((text) => text.includes(MOVE_NOTICE))).toBe(false);

    fireEvent.click(recipientButton("Companion"));
    fireEvent.click(saveButton());
    await act(() => Promise.resolve());
    expect(api.update.mock.calls[0]![2]).toMatchObject({ applies_to: "companion" });
  });

  it("turns the choice off while the save runs, like every other control of the editor", async () => {
    let finish!: () => void;
    api.update.mockReturnValueOnce(new Promise((resolve) => (finish = () => resolve({}))));
    await openEditor(notes);
    fireEvent.click(recipientButton("Companion"));
    fireEvent.click(saveButton());
    await act(() => Promise.resolve());

    expect((recipientButton("Guest") as HTMLButtonElement).disabled).toBe(true);
    expect((recipientButton("Companion") as HTMLButtonElement).disabled).toBe(true);
    await act(() => Promise.resolve(finish()));
  });

  it("sends no move for a save of something else, whichever recipient the question has", async () => {
    await openEditor(badge);
    typeLabel("Badge");
    fireEvent.click(saveButton());
    await act(() => Promise.resolve());
    expect(api.update.mock.calls[0]![2]).not.toHaveProperty("applies_to");
  });

  it("holds back a move of a question that others are shown for, says which, and turns Save off, as the server refuses it", async () => {
    await openEditor(parking);
    fireEvent.click(recipientButton("Companion"));
    expect(noticeText().some((text) => text.includes("“Plate number” (for Yes) depends on this field, so this change can't be saved."))).toBe(true);
    expect(saveButton().disabled).toBe(true);
    fireEvent.click(recipientButton("Guest"));
    expect(noticeText().some((text) => text.includes("depends on this field"))).toBe(false);
  });

  it("holds back a move of a question that waits for another to the other person, and says its condition cannot be kept", async () => {
    await openEditor(plate);
    fireEvent.click(recipientButton("Companion"));
    expect(screen.getByText("This condition can't be kept. Choose another question and answer, or remove the condition.")).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
  });

  it("lets the condition of a moved question be removed when the companion has no question to wait for, and then allows the save", async () => {
    await openEditor(plate, [parking, plate]);
    fireEvent.click(recipientButton("Companion"));
    const question = screen.getByRole("button", { name: "Question, none selected" }) as HTMLButtonElement;
    expect(question.disabled).toBe(false);
    expect(saveButton().disabled).toBe(true);

    fireEvent.click(question);
    expect(within(screen.getByRole("list", { name: "Question" })).getAllByRole("button").map((button) => button.textContent)).toEqual(["No condition"]);
    fireEvent.click(within(screen.getByRole("list", { name: "Question" })).getByRole("button", { name: "No condition" }));

    expect(screen.queryByText("This condition can't be kept. Choose another question and answer, or remove the condition.")).toBeNull();
    expect(saveButton().disabled).toBe(false);
    fireEvent.click(saveButton());
    await act(() => Promise.resolve());
    expect(api.update.mock.calls[0]![2]).toMatchObject({ applies_to: "companion", rules: null });
  });
});

describe("EventCustomFieldModal: the questions a condition may wait for", { timeout: 30_000 }, () => {
  const offered = () => within(screen.getByRole("list", { name: "Question" })).getAllByRole("button").map((button) => button.textContent);
  const open = () => fireEvent.click(screen.getByRole("button", { name: "Question, none selected" }));

  it("are the questions about the guest for a question about the guest", async () => {
    await openEditor(notes);
    open();
    expect(offered()).toEqual(["No condition", "Parking"]);
  });

  it("are the questions about the companion for a question about the companion", async () => {
    await openEditor(badge);
    open();
    expect(offered()).toEqual(["No condition", "Pet"]);
  });

  it("follow the choice made in the editor, before it is saved", async () => {
    await openEditor(notes);
    fireEvent.click(recipientButton("Companion"));
    open();
    expect(offered()).toEqual(["No condition", "Pet"]);
  });

  it("say so, in the words of the companion, when there is no question about the companion to wait for", async () => {
    await openEditor(badge, [parking, badge]);
    const question = screen.getByRole("button", { name: "Question, none selected" }) as HTMLButtonElement;
    expect(question.disabled).toBe(true);
    expect(screen.getByText("This event has no yes/no or single choice question about the companion without a condition yet. Add one first.")).toBeTruthy();
  });

  it("are still those about the guest in the words that were always there, for a question about the guest", async () => {
    await openEditor(notes, [notes, pet]);
    expect(screen.getByText("This event has no yes/no or single choice question without a condition yet. Add one first.")).toBeTruthy();
  });
});

describe("EventCustomFieldModal: Both", { timeout: 30_000 }, () => {
  const bothButton = () => within(recipients()).queryByRole("button", { name: "Both", exact: true });

  it("is a third button of Applies to for a new question, and not for an edit", async () => {
    await openEditor(null);
    expect(bothButton()).not.toBeNull();
    expect(pressed()).toEqual(["Guest"]);
    cleanup();
    await openEditor(notes);
    expect(bothButton()).toBeNull();
  });

  it("says what it does, and gives the choice back to Guest or Companion when it is left", async () => {
    await openEditor(null);
    fireEvent.click(bothButton()!);
    expect(pressed()).toEqual(["Both"]);
    expect(screen.getByText(/two separate questions with the same label, type and options/)).toBeTruthy();
    fireEvent.click(recipientButton("Companion"));
    expect(pressed()).toEqual(["Companion"]);
    fireEvent.click(recipientButton("Guest"));
    expect(pressed()).toEqual(["Guest"]);
  });

  it("gives the companion another key when the guest's own key already ends the way the companion's would", async () => {
    await openEditor(null, EVENT, true);
    // 50 characters of slug, then "_companion": the guest key is the key the copy would have, and it is not in the list yet.
    typeLabel(`${"a".repeat(50)} companion`);
    fireEvent.click(bothButton()!);
    fireEvent.click(saveButton());
    await act(() => Promise.resolve());
    const [guest, companion] = api.create.mock.calls.map((call) => (call[1] as { source_field: string }).source_field);
    expect(guest).toBe(`${"a".repeat(50)}_companion`);
    expect(companion).not.toBe(guest);
  });

  it("saves one question for Guest, and a second about the companion for Both, with its own key and no condition", async () => {
    await openEditor(null, EVENT, true);
    typeLabel("Dietary needs");
    fireEvent.click(saveButton());
    await act(() => Promise.resolve());
    expect(api.create).toHaveBeenCalledTimes(1);
    cleanup();
    api.create.mockClear();

    await openEditor(null, EVENT, true);
    typeLabel("Dietary needs");
    fireEvent.click(bothButton()!);
    fireEvent.click(saveButton());
    await act(() => Promise.resolve());
    expect(api.create).toHaveBeenCalledTimes(2);
    expect(api.create.mock.calls[0]![1]).toMatchObject({ source_field: "dietary_needs", label: "Dietary needs" });
    expect(api.create.mock.calls[0]![1]).not.toHaveProperty("applies_to");
    expect(api.create.mock.calls[1]![1]).toMatchObject({ source_field: "dietary_needs_companion", label: "Dietary needs", applies_to: "companion", show_on_form: true });
  });

  it("takes the next free key when the companion's key is already used", async () => {
    const taken = answerField("dietary_needs_companion", "Old", "text", { applies_to: "companion" });
    await openEditor(null, [...EVENT, taken]);
    typeLabel("Dietary needs");
    fireEvent.click(bothButton()!);
    fireEvent.click(saveButton());
    await act(() => Promise.resolve());
    expect(api.create.mock.calls[1]![1]).toMatchObject({ source_field: "dietary_needs_companion_2" });
  });

  it("says so, and still closes with the guest's question saved, when the companion's question fails", async () => {
    const onSaved = vi.fn();
    renderWithToast(<EventCustomFieldModal eventId="evt-1" field={null} fields={EVENT} onClose={vi.fn()} onSaved={onSaved} />);
    await act(() => Promise.resolve());
    typeLabel("Dietary needs");
    fireEvent.click(bothButton()!);
    api.create.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("boom"));
    fireEvent.click(saveButton());
    await act(() => Promise.resolve());
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/The question about the guest was added, but the one about the companion was not/)).toBeTruthy();
  });
});
