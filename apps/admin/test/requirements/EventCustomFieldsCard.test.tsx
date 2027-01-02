// @vitest-environment jsdom
import { useState } from "react";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../src/api/client.js";
import type { EventCustomFieldDto, EventDto, RegistrationSettingsDto } from "../../src/api/types.js";
import { ARCHIVED_ACTION_TOOLTIP } from "../../src/components/ArchivedGuard.js";
import { EventCustomFieldsCard } from "../../src/requirements/EventCustomFieldsCard.js";
import type { FieldsChange } from "../../src/requirements/useFieldFormControls.js";
import { deferred, getTooltipText, renderWithToast } from "../test-utils.js";

vi.mock("../../src/api/client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/api/client.js")>();
  return {
    ...actual,
    addSuggestedEventCustomFields: vi.fn(),
    deleteEventCustomField: vi.fn(),
    createEventCustomField: vi.fn(),
    updateEventCustomField: vi.fn(),
    reorderEventCustomFields: vi.fn(),
    fetchEventCustomFieldOptionUsage: vi.fn(),
    fetchRegistrationSettings: vi.fn(),
  };
});

import {
  addSuggestedEventCustomFields,
  createEventCustomField,
  deleteEventCustomField,
  fetchRegistrationSettings,
  reorderEventCustomFields,
  updateEventCustomField,
} from "../../src/api/client.js";

const addToast = vi.fn();
vi.mock("@admitto/ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@admitto/ui")>();
  return { ...actual, useToast: () => ({ addToast }) };
});

const event: EventDto = { id: "evt-1", title: "Demo", archived_at: null } as EventDto;
const archivedEvent: EventDto = { ...event, archived_at: "2026-01-01T00:00:00.000Z" };

const dietaryField: EventCustomFieldDto = {
  id: "field-dietary",
  source_field: "dietary",
  label: "Dietary requirements",
  description: "Allergies and meal preferences",
  type: "text",
  required: false,
  show_on_form: true,
  display_order: 0,
  options: null,
  created_at: "2026-01-01T00:00:00.000Z",
};

const shirtField: EventCustomFieldDto = {
  ...dietaryField,
  id: "field-shirt",
  source_field: "shirt_size",
  label: "Shirt size",
  description: null,
  type: "select",
  required: true,
  show_on_form: false,
  display_order: 1,
  options: ["S", "M"],
};

const parkingField: EventCustomFieldDto = {
  ...dietaryField,
  id: "field-parking",
  source_field: "parking",
  label: "Needs parking",
  description: null,
  type: "boolean",
  show_on_form: false,
  display_order: 2,
};

/** What the window of a question reads of the event: how guests sign in, and the claims of the provider. */
const settingsOf = (methods: Array<"link" | "password" | "sso">, claims: Array<{ claim: string; label: string; kind: "standard" | "extra" }> = []) =>
  ({
    access_methods: methods,
    sso_provider: methods.includes("sso") ? { id: "p1", state: "ready", display_name: "Directory", kind: "generic", claims } : null,
  }) as RegistrationSettingsDto;

beforeEach(() => {
  // An event that lets guests in with the link: the window of a question offers no claim, as in most of the tests here.
  vi.mocked(fetchRegistrationSettings).mockResolvedValue(settingsOf(["link"]));
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderCard(fields: EventCustomFieldDto[], hostEvent: EventDto = event) {
  const onChanged = vi.fn();
  const onUpdated = vi.fn();
  renderWithToast(
    <EventCustomFieldsCard
      eventId="evt-1"
      event={hostEvent}
      fields={fields}
      onChanged={onChanged}
      onUpdated={onUpdated}
    />,
  );
  return { onChanged, onUpdated };
}

/** The list as a host keeps it: what `onUpdated` is told to change is applied, so a test can see the rows in their new order. */
function Host({ initial }: Readonly<{ initial: EventCustomFieldDto[] }>) {
  const [fields, setFields] = useState(initial);
  return (
    <EventCustomFieldsCard
      eventId="evt-1"
      event={event}
      fields={fields}
      onChanged={vi.fn()}
      onUpdated={(change: FieldsChange) => setFields(change)}
    />
  );
}

/** One place up or down with the arrow keys on the handle of a question: the handle is named after it. */
const keyMove = (name: string, direction: "up" | "down") =>
  fireEvent.keyDown(screen.getByRole("button", { name: `Move ${name}` }), { key: direction === "up" ? "ArrowUp" : "ArrowDown" });

const rowNames = () => screen.getAllByRole("row").slice(1).map((row) => row.querySelector(".requirements-item-name")?.firstChild?.textContent);

describe("EventCustomFieldsCard", () => {
  it("is titled Attendee fields", () => {
    renderCard([dietaryField]);
    expect(screen.getByText("Attendee fields")).toBeTruthy();
  });

  it("shows EmptyState when there are no fields", () => {
    renderCard([]);
    expect(screen.getByText("No attendee fields yet")).toBeTruthy();
    expect(screen.getByText(/Add a field to ask guests a question on the registration form, like dietary requirements/)).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("keeps the card's padding for the empty state and for the table, which sits in its own box inside it", () => {
    const { container, unmount } = renderWithToast(
      <EventCustomFieldsCard eventId="evt-1" event={event} fields={[]} onChanged={vi.fn()} />,
    );
    expect(container.querySelector(".at-card__body")).not.toBeNull();
    unmount();

    const withFields = renderWithToast(
      <EventCustomFieldsCard eventId="evt-1" event={event} fields={[dietaryField]} onChanged={vi.fn()} />,
    );
    expect(withFields.container.querySelector(".at-card__body > .attendees-table-wrap")).not.toBeNull();
    expect(withFields.container.querySelector(".at-card > .attendees-table-wrap")).toBeNull();
  });

  it("lists fields with description and required status", () => {
    renderCard([dietaryField, shirtField]);

    expect(screen.getByRole("columnheader", { name: "Description" })).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "Type" })).toBeNull();

    const dietaryRow = screen.getByText("Dietary requirements").closest("tr");
    const shirtRow = screen.getByText("Shirt size").closest("tr");
    expect(dietaryRow).not.toBeNull();
    expect(shirtRow).not.toBeNull();

    expect(within(dietaryRow!).queryByText("dietary")).toBeNull();
    expect(within(dietaryRow!).getByText("Allergies and meal preferences")).toBeTruthy();
    expect(within(dietaryRow!).getByLabelText("Text")).toBeTruthy();
    expect(within(dietaryRow!).getByRole("img", { name: "Optional" })).toBeTruthy();

    expect(within(shirtRow!).getByRole("img", { name: "Required" })).toBeTruthy();
    expect(within(shirtRow!).getByLabelText("Single choice")).toBeTruthy();
    expect(within(shirtRow!).queryByText("Single choice")).toBeNull();
  });

  it.each([
    ["text", "Text", "ti-letter-case"],
    ["long_text", "Long text", "ti-align-left"],
    ["date", "Date", "ti-calendar"],
    ["datetime", "Date and time", "ti-calendar-time"],
    ["phone", "Phone", "ti-phone"],
    ["select", "Single choice", "ti-list"],
    ["boolean", "Yes / No", "ti-checkbox"],
  ] as const)("draws a %s field with the name and the icon of its type", (type, name, icon) => {
    renderCard([{ ...dietaryField, id: `field-${type}`, source_field: type, label: `A ${type} field`, type }]);

    const row = screen.getByText(`A ${type} field`).closest("tr")!;
    const marker = within(row).getByLabelText(name);
    expect(marker.getAttribute("role")).toBe("img");
    expect(marker.querySelector(`i.${icon}`)).not.toBeNull();
  });

  it("marks a question about the companion with the two-people icon in the column For, and the one-person icon on a question about the guest", () => {
    const badgeField: EventCustomFieldDto = { ...dietaryField, id: "field-badge", source_field: "badge", label: "Badge name", applies_to: "companion" };
    renderCard([dietaryField, badgeField]);

    const companionRow = screen.getByText("Badge name").closest("tr")!;
    // Two marks: the one in the For column, and the one beside the name that a phone shows when the column is folded away (css).
    const [beside, mark] = within(companionRow).getAllByRole("img", { name: "Companion" });
    expect(mark!.querySelector("i.ti-users")).not.toBeNull();
    expect(mark!.closest(".requirements-item-for-col")).not.toBeNull();
    expect(beside!.classList.contains("requirements-item-mark--companion")).toBe(true);
    expect(within(screen.getByText("Dietary requirements").closest("tr")!).queryByRole("img", { name: "Companion" })).toBeNull();
    // The name stays the question's own, without the word.
    expect(rowNames()).toEqual(["Dietary requirements", "Badge name"]);
  });

  it("marks a sensitive question with a lock after its name, and no other", () => {
    const access: EventCustomFieldDto = { ...dietaryField, id: "field-access", source_field: "access", label: "Accessibility needs", sensitive: true };
    renderCard([dietaryField, access]);

    const mark = within(screen.getByText("Accessibility needs").closest("tr")!).getByRole("img", { name: "Sensitive" });
    expect(mark.querySelector("i.ti-lock")).not.toBeNull();
    expect(within(screen.getByText("Dietary requirements").closest("tr")!).queryByRole("img", { name: "Sensitive" })).toBeNull();
    expect(rowNames()).toEqual(["Dietary requirements", "Accessibility needs"]);
  });

  it("marks a question that is filled from the company account with an account icon after its name, naming the claim, and no other", () => {
    const job: EventCustomFieldDto = { ...dietaryField, id: "field-job", source_field: "job_title", label: "Job title", rules: { sso_claim: "jobTitle" } };
    renderCard([dietaryField, job]);

    const mark = within(screen.getByText("Job title").closest("tr")!).getByRole("img", { name: "Filled from the company account: jobTitle" });
    expect(mark.querySelector("i.ti-id-badge-2")).not.toBeNull();
    expect(mark.classList.contains("requirements-item-mark--account")).toBe(true);
    expect(within(screen.getByText("Dietary requirements").closest("tr")!).queryByRole("img", { name: /^Filled from the company account/ })).toBeNull();
    expect(rowNames()).toEqual(["Dietary requirements", "Job title"]);
  });

  it("marks a field that says nothing of its recipient as the guest's: no badge", () => {
    renderCard([dietaryField, { ...shirtField, applies_to: "guest" }]);
    expect(screen.queryByRole("img", { name: "Companion" })).toBeNull();
  });

  it("opens the edit modal of a question about the companion with Companion pressed", () => {
    const badgeField: EventCustomFieldDto = { ...dietaryField, id: "field-badge", source_field: "badge", label: "Badge name", applies_to: "companion" };
    renderCard([dietaryField, badgeField]);
    fireEvent.click(within(screen.getByText("Badge name").closest("tr")!).getByRole("button", { name: "Edit field" }));
    const recipients = screen.getByRole("group", { name: "Applies to" });
    expect(within(recipients).getByRole("button", { name: "Companion" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(recipients).getByRole("button", { name: "Guest" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("disambiguates two fields that share a display label with their slug", () => {
    const shirtA: EventCustomFieldDto = { ...dietaryField, id: "f-shirt-a", source_field: "shirt_size", label: "Shirt size" };
    const shirtB: EventCustomFieldDto = { ...dietaryField, id: "f-shirt-b", source_field: "shirt_size_2", label: "Shirt size" };
    renderCard([shirtA, shirtB]);

    expect(screen.getByText("Shirt size (shirt_size)")).toBeTruthy();
    expect(screen.getByText("Shirt size (shirt_size_2)")).toBeTruthy();
    expect(screen.queryByText("Shirt size")).toBeNull();
  });

  it("shows the add-field modal with a header subtitle", () => {
    renderCard([]);
    fireEvent.click(screen.getByRole("button", { name: "Add field" }));
    expect(screen.getByRole("heading", { name: "Add custom field" })).toBeTruthy();
    expect(
      screen.getByText(
        "Collect extra attendee details on import and show them to operators during check-in.",
      ),
    ).toBeTruthy();
  });

  it("opens the edit modal pre-filled for an existing field", () => {
    renderCard([dietaryField]);
    fireEvent.click(screen.getByRole("button", { name: "Edit field" }));
    expect(screen.getByRole("heading", { name: "Edit custom field" })).toBeTruthy();
    expect(screen.getByLabelText("Display label")).toHaveProperty("value", "Dietary requirements");
  });

  it("deletes a field after confirmation", async () => {
    vi.mocked(deleteEventCustomField).mockResolvedValueOnce(undefined);
    const { onChanged } = renderCard([dietaryField]);
    fireEvent.click(screen.getByRole("button", { name: "Delete field" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => {
      expect(deleteEventCustomField).toHaveBeenCalledWith("evt-1", "field-dietary");
      expect(onChanged).toHaveBeenCalled();
    });
  });

  it("shows a specific warning when delete is blocked by field_in_use", async () => {
    vi.mocked(deleteEventCustomField).mockRejectedValueOnce(
      new ApiError(409, "field_in_use", "field_in_use"),
    );
    renderCard([dietaryField]);
    fireEvent.click(screen.getByRole("button", { name: "Delete field" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith(
        expect.stringMatching(/item on the Event items page still uses this field/),
        "warning",
      );
    });
  });

  it("shows a generic error toast when delete fails for another reason", async () => {
    vi.mocked(deleteEventCustomField).mockRejectedValueOnce(new ApiError(500, "server error", ""));
    renderCard([dietaryField]);
    fireEvent.click(screen.getByRole("button", { name: "Delete field" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith(expect.any(String), "error");
    });
  });

  it("closes the delete confirmation without deleting on Cancel", () => {
    renderCard([dietaryField]);
    fireEvent.click(screen.getByRole("button", { name: "Delete field" }));
    expect(screen.getByRole("heading", { name: "Delete custom field" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("heading", { name: "Delete custom field" })).toBeNull();
    expect(deleteEventCustomField).not.toHaveBeenCalled();
  });

  it("closes the add modal and refreshes after a field is created", async () => {
    vi.mocked(createEventCustomField).mockResolvedValueOnce(dietaryField);
    const { onChanged } = renderCard([]);
    fireEvent.click(screen.getByRole("button", { name: "Add field" }));
    fireEvent.change(screen.getByLabelText("Display label"), {
      target: { value: "Dietary requirements" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create field" }));
    await waitFor(() => {
      expect(onChanged).toHaveBeenCalled();
      expect(screen.queryByRole("heading", { name: "Add custom field" })).toBeNull();
    });
  });

  it("locks every control of an archived event, with the reason", () => {
    renderCard([dietaryField, shirtField], archivedEvent);
    const controls = [
      screen.getByRole("button", { name: "Add field" }),
      ...screen.getAllByRole("button", { name: "Edit field" }),
      ...screen.getAllByRole("button", { name: "Delete field" }),
      screen.getByRole("button", { name: "Add suggested questions" }),
      screen.getByRole("switch", { name: "Dietary requirements on the form" }),
      screen.getByRole("button", { name: "Move Dietary requirements" }),
      screen.getByRole("button", { name: "Move Shirt size" }),
    ];
    for (const control of controls) {
      expect((control as HTMLButtonElement | HTMLInputElement).disabled).toBe(true);
      expect(getTooltipText(control)).toBe(ARCHIVED_ACTION_TOOLTIP);
    }
  });
});

describe("EventCustomFieldsCard: the form controls of the Fields tab", () => {
  it("has an On the form switch for each field, on for the fields that are on the form", () => {
    renderCard([dietaryField, shirtField]);

    expect(screen.getByRole("columnheader", { name: "On the form" })).toBeTruthy();
    expect((screen.getByRole("switch", { name: "Dietary requirements on the form" }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("switch", { name: "Shirt size on the form" }) as HTMLInputElement).checked).toBe(false);
    expect(document.querySelector(".requirements-section--registration")).not.toBeNull();
  });

  it("names the switch and the handle of two fields with the same label by their slugs", () => {
    const first: EventCustomFieldDto = { ...dietaryField, id: "f-a", source_field: "shirt_size", label: "Shirt size" };
    const second: EventCustomFieldDto = { ...dietaryField, id: "f-b", source_field: "shirt_size_2", label: "Shirt size" };
    renderCard([first, second]);

    expect(screen.getByRole("switch", { name: "Shirt size (shirt_size) on the form" })).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Shirt size (shirt_size_2) on the form" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Move Shirt size (shirt_size_2)" })).toBeTruthy();
  });

  it("creates a new field already on the form", async () => {
    vi.mocked(createEventCustomField).mockResolvedValueOnce(dietaryField);
    renderCard([]);
    fireEvent.click(screen.getByRole("button", { name: "Add field" }));
    fireEvent.change(screen.getByLabelText("Display label"), { target: { value: "Dietary requirements" } });
    fireEvent.click(screen.getByRole("button", { name: "Create field" }));
    await waitFor(() => {
      expect(createEventCustomField).toHaveBeenCalledWith("evt-1", {
        source_field: "dietary_requirements",
        label: "Dietary requirements",
        description: undefined,
        type: "text",
        required: false,
        options: undefined,
        show_on_form: true,
      });
    });
  });

  it("does not move a field on or off the form when its other details are edited", async () => {
    vi.mocked(updateEventCustomField).mockResolvedValueOnce({ ...dietaryField, required: true });
    renderCard([dietaryField]);
    fireEvent.click(screen.getByRole("button", { name: "Edit field" }));
    fireEvent.click(screen.getByRole("button", { name: "Required" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(updateEventCustomField).toHaveBeenCalled());
    expect(vi.mocked(updateEventCustomField).mock.calls[0]![2]).not.toHaveProperty("show_on_form");
  });

  describe("the Add suggested questions button", () => {
    const ADDED = { added: ["parking", "parking_plate", "travel", "arrival", "accommodation", "accessibility_needs"], skipped: [] };
    const suggestButton = () => screen.getByRole("button", { name: "Add suggested questions" });
    const suggestDialog = () => screen.queryByRole("dialog", { name: "Add suggested questions" });

    it("stands beside Add field, before it, as a secondary button", () => {
      renderCard([dietaryField]);

      const buttons = within(document.querySelector(".at-card__actions") as HTMLElement).getAllByRole("button");
      expect(buttons.map((button) => button.textContent)).toEqual(["Add suggested questions", "Add"]);
      expect(suggestButton().className).toContain("at-btn--secondary");
      expect(suggestDialog()).toBeNull();
    });

    it("opens the window for the fields the event has now, and Cancel closes it without asking the server, with the focus back on the button", () => {
      renderCard([{ ...parkingField, show_on_form: true }]);

      fireEvent.click(suggestButton());

      const dialog = suggestDialog() as HTMLElement;
      expect(within(dialog).getAllByText("Already in your list")).toHaveLength(1);
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      expect(suggestDialog()).toBeNull();
      expect(addSuggestedEventCustomFields).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(suggestButton());
    });

    it("gives the focus back to the button when the window is closed with Escape", () => {
      renderCard([]);
      fireEvent.click(suggestButton());

      fireEvent.keyDown(document, { key: "Escape" });

      expect(suggestDialog()).toBeNull();
      expect(document.activeElement).toBe(suggestButton());
    });

    it("adds the questions, says how many, reads the list again, closes the window and gives the focus back", async () => {
      vi.mocked(addSuggestedEventCustomFields).mockResolvedValueOnce(ADDED);
      const { onChanged } = renderCard([]);
      fireEvent.click(suggestButton());

      fireEvent.click(within(suggestDialog() as HTMLElement).getByRole("button", { name: "Add 6 questions" }));

      await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
      expect(addSuggestedEventCustomFields).toHaveBeenCalledWith("evt-1");
      expect(addToast).toHaveBeenCalledWith("Added 6 suggested questions.", "success");
      expect(suggestDialog()).toBeNull();
      expect(document.activeElement).toBe(suggestButton());
    });

    it("says so, and still reads the list again, when another admin had added the questions first and none was added", async () => {
      vi.mocked(addSuggestedEventCustomFields).mockResolvedValueOnce({
        added: [],
        skipped: ADDED.added.map((source_field) => ({ source_field, reason: "exists" as const })),
      });
      const { onChanged } = renderCard([]);
      fireEvent.click(suggestButton());

      fireEvent.click(within(suggestDialog() as HTMLElement).getByRole("button", { name: "Add 6 questions" }));

      await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
      expect(addToast).toHaveBeenCalledWith("The suggested questions are already in your list.", "info");
    });

    it("keeps the window open with the refusal, and neither reads the list again nor says it added anything", async () => {
      vi.mocked(addSuggestedEventCustomFields).mockRejectedValueOnce(new ApiError(422, "field_limit_reached", "field_limit_reached"));
      const { onChanged } = renderCard([]);
      fireEvent.click(suggestButton());

      fireEvent.click(within(suggestDialog() as HTMLElement).getByRole("button", { name: "Add 6 questions" }));

      expect((await screen.findByRole("alert")).textContent).toBe("This event has reached its custom field limit.");
      expect(suggestDialog()).not.toBeNull();
      expect(onChanged).not.toHaveBeenCalled();
      expect(addToast).not.toHaveBeenCalled();
    });

    it("tells an event over the limit by how much, and asks nothing of the server", () => {
      const own: EventCustomFieldDto[] = Array.from({ length: 18 }, (_, index) => ({ ...dietaryField, id: `f-${index}`, source_field: `own_${index}`, label: `Own ${index}` }));
      renderCard(own);

      fireEvent.click(suggestButton());

      expect((suggestDialog() as HTMLElement).textContent).toContain("This event has 18 of 20 fields, and adding 6 questions would take it to 24. Delete 4 fields first");
      expect(addSuggestedEventCustomFields).not.toHaveBeenCalled();
    });

    it("is locked for an archived event, with the reason, and opens nothing", () => {
      renderCard([], archivedEvent);

      fireEvent.click(suggestButton());

      expect((suggestButton() as HTMLButtonElement).disabled).toBe(true);
      expect(getTooltipText(suggestButton())).toBe(ARCHIVED_ACTION_TOOLTIP);
      expect(suggestDialog()).toBeNull();
    });
  });

  describe("the On the form switch", () => {
    it("saves the other state, shows the answer on the list the host has now and says so", async () => {
      const saved = { ...shirtField, show_on_form: true };
      vi.mocked(updateEventCustomField).mockResolvedValueOnce(saved);
      const { onUpdated, onChanged } = renderCard([dietaryField, shirtField]);

      fireEvent.click(screen.getByRole("switch", { name: "Shirt size on the form" }));

      await waitFor(() => expect(onUpdated).toHaveBeenCalledTimes(1));
      expect(updateEventCustomField).toHaveBeenCalledWith("evt-1", "field-shirt", { show_on_form: true });
      // The change is applied to whatever the host holds when it runs, so a list that changed meanwhile is not put back.
      const change = onUpdated.mock.calls[0]![0] as FieldsChange;
      expect(change([dietaryField, { ...shirtField, label: "Older" }])).toEqual([dietaryField, saved]);
      expect(addToast).toHaveBeenCalledWith("Added to the form", "success");
      expect(onChanged).not.toHaveBeenCalled();
    });

    it("takes a field off the form with the same request the other way", async () => {
      vi.mocked(updateEventCustomField).mockResolvedValueOnce({ ...dietaryField, show_on_form: false });
      renderCard([dietaryField]);

      fireEvent.click(screen.getByRole("switch", { name: "Dietary requirements on the form" }));

      await waitFor(() => expect(addToast).toHaveBeenCalledWith("Removed from the form", "success"));
      expect(updateEventCustomField).toHaveBeenCalledWith("evt-1", "field-dietary", { show_on_form: false });
    });

    it("reads the list again instead, when the host has no way to show the answer", async () => {
      vi.mocked(updateEventCustomField).mockResolvedValueOnce({ ...shirtField, show_on_form: true });
      const onChanged = vi.fn();
      renderWithToast(<EventCustomFieldsCard eventId="evt-1" event={event} fields={[shirtField]} onChanged={onChanged} />);

      fireEvent.click(screen.getByRole("switch", { name: "Shirt size on the form" }));

      await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    });

    it("is busy while its request is on its way, keeps the focus and ignores a second change", async () => {
      const request = deferred<EventCustomFieldDto>();
      vi.mocked(updateEventCustomField).mockReturnValueOnce(request.promise);
      const { onUpdated } = renderCard([shirtField]);
      const toggle = screen.getByRole("switch", { name: "Shirt size on the form" }) as HTMLInputElement;

      toggle.focus();
      fireEvent.click(toggle);

      // Never `disabled`: a control that turns disabled under the keyboard drops its focus.
      expect(toggle.getAttribute("aria-busy")).toBe("true");
      expect(toggle.getAttribute("aria-disabled")).toBe("true");
      expect(toggle.disabled).toBe(false);
      expect(document.activeElement).toBe(toggle);
      fireEvent.click(toggle);
      expect(updateEventCustomField).toHaveBeenCalledTimes(1);

      await act(async () => request.resolve({ ...shirtField, show_on_form: true }));

      expect(onUpdated).toHaveBeenCalledTimes(1);
      expect(toggle.hasAttribute("aria-busy")).toBe(false);
      expect(toggle.hasAttribute("aria-disabled")).toBe(false);
    });

    it("says why a required field cannot leave the form, and changes nothing", async () => {
      vi.mocked(updateEventCustomField).mockRejectedValueOnce(new ApiError(422, "required_field_not_on_form", "required_field_not_on_form"));
      const { onUpdated } = renderCard([{ ...dietaryField, required: true }]);

      fireEvent.click(screen.getByRole("switch", { name: "Dietary requirements on the form" }));

      await waitFor(() =>
        expect(addToast).toHaveBeenCalledWith(expect.stringMatching(/A required field must also be on the registration form/), "error"),
      );
      expect(onUpdated).not.toHaveBeenCalled();
      expect((screen.getByRole("switch", { name: "Dietary requirements on the form" }) as HTMLInputElement).checked).toBe(true);
    });

    it("says that it failed, never the server's own words", async () => {
      vi.mocked(updateEventCustomField).mockRejectedValueOnce(new ApiError(500, "SELECT secret FROM x", ""));
      renderCard([shirtField]);

      fireEvent.click(screen.getByRole("switch", { name: "Shirt size on the form" }));

      await waitFor(() => expect(addToast).toHaveBeenCalledWith("Failed to update the field.", "error"));
    });
  });

  describe("the handle", () => {
    it("is named after the field, and off for no field but those of an archived event", () => {
      renderCard([dietaryField, shirtField, parkingField]);

      const off = (name: string) => (screen.getByRole("button", { name }) as HTMLButtonElement).disabled;
      expect(off("Move Dietary requirements")).toBe(false);
      expect(off("Move Shirt size")).toBe(false);
      expect(off("Move Needs parking")).toBe(false);
      expect(screen.queryByRole("button", { name: /Move .* (up|down)$/ })).toBeNull();
    });

    it("sends the ids of all the fields with the moved one a place further, show the new order at once, and then the order the server answers", async () => {
      const answer = [shirtField, dietaryField, parkingField];
      vi.mocked(reorderEventCustomFields).mockResolvedValueOnce(answer);
      const { onUpdated, onChanged } = renderCard([dietaryField, shirtField, parkingField]);

      keyMove("Dietary requirements", "down");

      // At once, before the server has answered.
      expect(onUpdated).toHaveBeenCalledTimes(1);
      expect(reorderEventCustomFields).toHaveBeenCalledWith("evt-1", ["field-shirt", "field-dietary", "field-parking"]);
      const atOnce = (onUpdated.mock.calls[0]![0] as FieldsChange)([dietaryField, shirtField, parkingField]);
      expect(atOnce.map((row) => row.id)).toEqual(["field-shirt", "field-dietary", "field-parking"]);
      await waitFor(() => expect(onUpdated).toHaveBeenCalledTimes(2));
      expect((onUpdated.mock.calls[1]![0] as FieldsChange)([dietaryField, shirtField, parkingField])).toEqual(answer);
      // A move that lands says nothing: the rows moving is the answer.
      expect(addToast).not.toHaveBeenCalled();
      expect(onChanged).not.toHaveBeenCalled();
    });

    it("moves a field up the same way", async () => {
      vi.mocked(reorderEventCustomFields).mockResolvedValueOnce([]);
      renderCard([dietaryField, shirtField, parkingField]);

      keyMove("Needs parking", "up");

      await waitFor(() => expect(reorderEventCustomFields).toHaveBeenCalled());
      expect(reorderEventCustomFields).toHaveBeenCalledWith("evt-1", ["field-dietary", "field-parking", "field-shirt"]);
    });

    describe("dragged", () => {
      /** jsdom has no layout: each row is 40 px high and the rows stack in the order they are drawn. */
      const stackRows = () =>
        vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
          const row = this.closest("tr[data-row-id]");
          const top = row?.parentElement ? [...row.parentElement.children].indexOf(row) * 40 : 0;
          return { top, bottom: top + 40, left: 0, right: 100, width: 100, height: 40, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
        });
      const drag = (name: string, from: number, to: number) => {
        const handle = screen.getByRole("button", { name: `Move ${name}` });
        fireEvent.pointerDown(handle, { button: 0, pointerId: 1, isPrimary: true, clientY: from });
        fireEvent.pointerMove(handle, { pointerId: 1, clientY: to });
        fireEvent.pointerUp(handle, { pointerId: 1, clientY: to });
      };

      it("puts a question where it is dropped, among the questions of its own, and asks for the new order once", async () => {
        vi.mocked(reorderEventCustomFields).mockResolvedValueOnce([]);
        const spy = stackRows();
        try {
          renderWithToast(<Host initial={[dietaryField, shirtField, parkingField]} />);

          drag("Dietary requirements", 20, 200);

          expect(reorderEventCustomFields).toHaveBeenCalledTimes(1);
          expect(reorderEventCustomFields).toHaveBeenCalledWith("evt-1", ["field-shirt", "field-parking", "field-dietary"]);
          expect(rowNames()).toEqual(["Shirt size", "Needs parking", "Dietary requirements"]);
          await waitFor(() => expect(screen.getByRole("button", { name: "Move Dietary requirements" }).hasAttribute("aria-busy")).toBe(false));
        } finally {
          spy.mockRestore();
        }
      });

      it("moves a question with what hangs under it, and leaves what is dropped where it was dragged from alone", () => {
        vi.mocked(reorderEventCustomFields).mockResolvedValue([]);
        const spy = stackRows();
        try {
          const plate: EventCustomFieldDto = {
            ...dietaryField,
            id: "field-plate",
            source_field: "plate",
            label: "Plate number",
            description: null,
            rules: { show_when: { field: "parking", value: true } },
          };
          renderWithToast(<Host initial={[parkingField, plate, dietaryField]} />);

          // The question that has one under it: its block is two rows, and dropping it below the last takes both.
          drag("Needs parking", 20, 300);

          expect(reorderEventCustomFields).toHaveBeenCalledWith("evt-1", ["field-dietary", "field-parking", "field-plate"]);
          // A drop where it was changes nothing.
          vi.mocked(reorderEventCustomFields).mockClear();
          drag("Dietary requirements", 20, 22);
          expect(reorderEventCustomFields).not.toHaveBeenCalled();
        } finally {
          spy.mockRestore();
        }
      });

      it("does not take a question out from under the one it waits for", () => {
        const spy = stackRows();
        try {
          const plate: EventCustomFieldDto = { ...dietaryField, id: "field-plate", source_field: "plate", label: "Plate number", description: null, rules: { show_when: { field: "parking", value: true } } };
          renderWithToast(<Host initial={[parkingField, plate, shirtField]} />);

          // The only question under "Needs parking": there is no other place for it, so it has no handle to suggest a drag.
          expect(screen.queryByRole("button", { name: "Move Plate number" })).toBeNull();
          expect(screen.getByRole("button", { name: "Move Needs parking" })).toBeTruthy();
          expect(screen.getByRole("button", { name: "Move Shirt size" })).toBeTruthy();
          expect(reorderEventCustomFields).not.toHaveBeenCalled();
          expect(rowNames()).toEqual(["Needs parking", "Plate number", "Shirt size"]);
        } finally {
          spy.mockRestore();
        }
      });

      it("puts everything back when Escape is pressed, or the pointer is cancelled", () => {
        const spy = stackRows();
        try {
          renderWithToast(<Host initial={[dietaryField, shirtField, parkingField]} />);
          const handle = screen.getByRole("button", { name: "Move Dietary requirements" });

          fireEvent.pointerDown(handle, { button: 0, pointerId: 1, isPrimary: true, clientY: 20 });
          fireEvent.pointerMove(handle, { pointerId: 1, clientY: 200 });
          expect((handle.closest("tr") as HTMLElement).style.transform).not.toBe("");
          fireEvent.keyDown(document, { key: "Escape" });

          expect((handle.closest("tr") as HTMLElement).style.transform).toBe("");
          fireEvent.pointerUp(handle, { pointerId: 1, clientY: 200 });
          expect(reorderEventCustomFields).not.toHaveBeenCalled();
        } finally {
          spy.mockRestore();
        }
      });

      it("moves a question up when it is dragged above the one before it, and ignores a second pointer, a button that is not the main one and any key but Escape", () => {
        vi.mocked(reorderEventCustomFields).mockResolvedValue([]);
        const spy = stackRows();
        try {
          renderWithToast(<Host initial={[dietaryField, shirtField, parkingField]} />);
          const handle = screen.getByRole("button", { name: "Move Needs parking" });

          fireEvent.pointerDown(handle, { button: 0, pointerId: 2, isPrimary: false, clientY: 100 });
          fireEvent.pointerDown(handle, { button: 2, pointerId: 1, isPrimary: true, clientY: 100 });
          fireEvent.pointerMove(handle, { pointerId: 1, clientY: 0 });
          fireEvent.pointerUp(handle, { pointerId: 1, clientY: 0 });
          expect(reorderEventCustomFields).not.toHaveBeenCalled();

          handle.setPointerCapture = vi.fn();
          fireEvent.pointerDown(handle, { button: 0, pointerId: 1, isPrimary: true, clientY: 100 });
          expect(handle.setPointerCapture).toHaveBeenCalledWith(1);
          fireEvent.pointerMove(handle, { pointerId: 1, clientY: 0 });
          fireEvent.keyDown(document, { key: "a" });
          expect((handle.closest("tr") as HTMLElement).style.transform).not.toBe("");
          fireEvent.pointerCancel(handle, { pointerId: 1 });
          expect((handle.closest("tr") as HTMLElement).style.transform).toBe("");
          expect(reorderEventCustomFields).not.toHaveBeenCalled();

          drag("Needs parking", 100, 0);
          expect(reorderEventCustomFields).toHaveBeenCalledWith("evt-1", ["field-parking", "field-dietary", "field-shirt"]);
        } finally {
          spy.mockRestore();
        }
      });

      it("follows only the pointer that started it, and lets go of the page when the card goes while it is held", () => {
        vi.mocked(reorderEventCustomFields).mockResolvedValue([]);
        const spy = stackRows();
        try {
          const view = renderWithToast(<Host initial={[dietaryField, shirtField, parkingField]} />);
          const handle = screen.getByRole("button", { name: "Move Dietary requirements" });

          fireEvent.pointerDown(handle, { button: 0, pointerId: 1, isPrimary: true, clientY: 20 });
          // A second finger moves and lifts on the same handle: neither the preview nor the drop is its business.
          fireEvent.pointerMove(handle, { pointerId: 2, clientY: 200 });
          expect((handle.closest("tr") as HTMLElement).style.transform).toBe("");
          fireEvent.pointerUp(handle, { pointerId: 2, clientY: 200 });
          fireEvent.pointerCancel(handle, { pointerId: 2 });
          expect(reorderEventCustomFields).not.toHaveBeenCalled();
          expect(document.body.style.userSelect).toBe("none");

          // The card goes with the pointer still down (Back, a shortcut): the page is left as it was found.
          view.unmount();
          expect(document.body.style.userSelect).toBe("");
        } finally {
          spy.mockRestore();
        }
      });

      it("starts no drag from a handle whose move is still out, and drops through the order of the moment, not the one the drag began with", async () => {
        const first = deferred<EventCustomFieldDto[]>();
        vi.mocked(reorderEventCustomFields).mockReturnValueOnce(first.promise).mockResolvedValue([]);
        const spy = stackRows();
        try {
          renderWithToast(<Host initial={[dietaryField, shirtField, parkingField]} />);
          keyMove("Dietary requirements", "down");
          const busy = screen.getByRole("button", { name: "Move Dietary requirements" });
          fireEvent.pointerDown(busy, { button: 0, pointerId: 1, isPrimary: true, clientY: 20 });
          fireEvent.pointerMove(busy, { pointerId: 1, clientY: 200 });
          expect((busy.closest("tr") as HTMLElement).style.transform).toBe("");
          fireEvent.pointerUp(busy, { pointerId: 1, clientY: 200 });
          expect(reorderEventCustomFields).toHaveBeenCalledTimes(1);
          await act(async () => first.resolve([shirtField, dietaryField, parkingField]));
          vi.mocked(reorderEventCustomFields).mockClear();

          // Rows: Shirt size, Dietary requirements, Needs parking. Drag the first down one place; meanwhile the last moves up with a key.
          const handle = screen.getByRole("button", { name: "Move Shirt size" });
          fireEvent.pointerDown(handle, { button: 0, pointerId: 1, isPrimary: true, clientY: 20 });
          keyMove("Needs parking", "up");
          fireEvent.pointerMove(handle, { pointerId: 1, clientY: 70 });
          fireEvent.pointerUp(handle, { pointerId: 1, clientY: 70 });

          await waitFor(() => expect(reorderEventCustomFields).toHaveBeenCalledTimes(2));
          // The key put the last one second; the drop then puts the dragged one second among three: the key's move is kept.
          expect(vi.mocked(reorderEventCustomFields).mock.calls[1]![1]).toEqual(["field-parking", "field-shirt", "field-dietary"]);
        } finally {
          spy.mockRestore();
        }
      });

      it("cannot be dragged from the handle of an archived event", () => {
        const spy = stackRows();
        try {
          renderCard([dietaryField, shirtField], archivedEvent);
          drag("Dietary requirements", 20, 200);
          expect(reorderEventCustomFields).not.toHaveBeenCalled();
        } finally {
          spy.mockRestore();
        }
      });
    });

    it("does nothing at the end of the list", () => {
      renderCard([dietaryField, shirtField]);

      keyMove("Dietary requirements", "up");
      keyMove("Shirt size", "down");

      expect(reorderEventCustomFields).not.toHaveBeenCalled();
    });

    it("keeps the used handle busy, with its focus, lets the same handle through once and puts a move of another handle behind the first", async () => {
      const first = deferred<EventCustomFieldDto[]>();
      vi.mocked(reorderEventCustomFields).mockReturnValueOnce(first.promise).mockResolvedValueOnce([]);
      renderWithToast(<Host initial={[dietaryField, shirtField, parkingField]} />);
      const pressed = screen.getByRole("button", { name: "Move Dietary requirements" });

      pressed.focus();
      keyMove("Dietary requirements", "down");

      // The rows are in their new places at once, and the used handle went with its row.
      expect(rowNames()).toEqual(["Shirt size", "Dietary requirements", "Needs parking"]);
      expect(pressed.getAttribute("aria-busy")).toBe("true");
      expect(pressed.getAttribute("aria-disabled")).toBe("true");
      expect((pressed as HTMLButtonElement).disabled).toBe(false);
      expect(document.activeElement).toBe(pressed);
      // The same handle again is swallowed. The handle of another row goes through, behind the first move, made from the order that
      // is on the screen now, and is busy itself.
      keyMove("Dietary requirements", "down");
      const other = screen.getByRole("button", { name: "Move Needs parking" });
      keyMove("Needs parking", "up");
      expect(reorderEventCustomFields).toHaveBeenCalledTimes(1);
      expect(other.getAttribute("aria-busy")).toBe("true");
      expect(rowNames()).toEqual(["Shirt size", "Needs parking", "Dietary requirements"]);

      await act(async () => first.resolve([shirtField, dietaryField, parkingField]));

      expect(reorderEventCustomFields).toHaveBeenCalledTimes(2);
      expect(reorderEventCustomFields).toHaveBeenLastCalledWith("evt-1", ["field-shirt", "field-parking", "field-dietary"]);
      await waitFor(() => expect(other.hasAttribute("aria-busy")).toBe(false));
      expect(pressed.hasAttribute("aria-busy")).toBe(false);
      expect(rowNames()).toEqual(["Shirt size", "Needs parking", "Dietary requirements"]);
    });

    it("keeps the switches usable during a move: one pressed then is busy on its own row, waits for the move and keeps the rows where they are", async () => {
      const move = deferred<EventCustomFieldDto[]>();
      vi.mocked(reorderEventCustomFields).mockReturnValueOnce(move.promise);
      // The answer of the switch carries the place the row had before the move.
      vi.mocked(updateEventCustomField).mockResolvedValueOnce({ ...shirtField, show_on_form: true, display_order: 1 });
      renderWithToast(<Host initial={[dietaryField, shirtField, parkingField]} />);
      keyMove("Dietary requirements", "down");
      const toggle = screen.getByRole("switch", { name: "Shirt size on the form" });
      expect(toggle.hasAttribute("aria-busy")).toBe(false);

      fireEvent.click(toggle);

      expect(toggle.getAttribute("aria-busy")).toBe("true");
      expect(screen.getByRole("switch", { name: "Needs parking on the form" }).hasAttribute("aria-busy")).toBe(false);
      expect(updateEventCustomField).not.toHaveBeenCalled();
      await act(async () => move.resolve([shirtField, dietaryField, parkingField]));

      expect(updateEventCustomField).toHaveBeenCalledWith("evt-1", "field-shirt", { show_on_form: true });
      await waitFor(() => expect(toggle.hasAttribute("aria-busy")).toBe(false));
      expect((toggle as HTMLInputElement).checked).toBe(true);
      expect(rowNames()).toEqual(["Shirt size", "Dietary requirements", "Needs parking"]);
    });

    it("shows a move made while a switch request is on its way at once, and send it when the switch has landed", async () => {
      const request = deferred<EventCustomFieldDto>();
      vi.mocked(updateEventCustomField).mockReturnValueOnce(request.promise);
      vi.mocked(reorderEventCustomFields).mockResolvedValueOnce([shirtField, dietaryField, parkingField]);
      renderWithToast(<Host initial={[dietaryField, shirtField, parkingField]} />);
      fireEvent.click(screen.getByRole("switch", { name: "Shirt size on the form" }));

      keyMove("Dietary requirements", "down");

      expect(rowNames()).toEqual(["Shirt size", "Dietary requirements", "Needs parking"]);
      expect(reorderEventCustomFields).not.toHaveBeenCalled();
      await act(async () => request.resolve({ ...shirtField, show_on_form: true }));
      await waitFor(() => expect(reorderEventCustomFields).toHaveBeenCalledTimes(1));
      expect(reorderEventCustomFields).toHaveBeenCalledWith("evt-1", ["field-shirt", "field-dietary", "field-parking"]);
    });

    it("gives the focus back to the handle that was used once its row has moved", async () => {
      vi.mocked(reorderEventCustomFields).mockImplementation(async (_eventId, ids) =>
        ids.map((id) => [dietaryField, shirtField, parkingField].find((field) => field.id === id)!),
      );
      renderWithToast(<Host initial={[dietaryField, shirtField, parkingField]} />);
      const press = async (direction: "up" | "down") => {
        const handle = screen.getByRole("button", { name: "Move Dietary requirements" });
        handle.focus();
        keyMove("Dietary requirements", direction);
        await waitFor(() => expect(handle.hasAttribute("aria-busy")).toBe(false));
      };

      await press("down");
      expect(rowNames()).toEqual(["Shirt size", "Dietary requirements", "Needs parking"]);
      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Move Dietary requirements" })));

      // At the end of the list the handle keeps the focus too: there is no other control of the row to give it to.
      await press("down");
      expect(rowNames()).toEqual(["Shirt size", "Needs parking", "Dietary requirements"]);
      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Move Dietary requirements" })));
    });

    it("slides the two rows that change places to their new places, and no other", async () => {
      // jsdom has no layout and no Web Animations: rows are 40 px high and stack in the order they are drawn.
      const animate = vi.fn();
      const originalTop = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetTop");
      Object.defineProperty(HTMLElement.prototype, "animate", { configurable: true, writable: true, value: animate });
      Object.defineProperty(HTMLElement.prototype, "offsetTop", {
        configurable: true,
        get(this: HTMLElement) {
          const row = this.closest("tr[data-row-id]");
          return row?.parentElement ? [...row.parentElement.children].indexOf(row) * 40 : 0;
        },
      });
      try {
        vi.mocked(reorderEventCustomFields).mockResolvedValueOnce([]);
        renderWithToast(<Host initial={[dietaryField, shirtField, parkingField]} />);

        keyMove("Dietary requirements", "down");

        expect(animate).toHaveBeenCalledTimes(2);
        expect(animate.mock.contexts.map((row) => (row as HTMLElement).dataset.rowId).sort()).toEqual(["field-dietary", "field-shirt"]);
        await waitFor(() => expect(screen.getByRole("button", { name: "Move Dietary requirements" }).hasAttribute("aria-busy")).toBe(false));
        // The answer that lands changes no place: nothing slides again.
        expect(animate).toHaveBeenCalledTimes(2);
      } finally {
        delete (HTMLElement.prototype as { animate?: unknown }).animate;
        if (originalTop) Object.defineProperty(HTMLElement.prototype, "offsetTop", originalTop);
      }
    });

    it("refreshes the list when it is out of date, and says so", async () => {
      vi.mocked(reorderEventCustomFields).mockRejectedValueOnce(new ApiError(409, "stale_write", "stale_write"));
      const { onChanged, onUpdated } = renderCard([dietaryField, shirtField]);

      keyMove("Dietary requirements", "down");

      await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
      expect(addToast).toHaveBeenCalledWith(expect.stringMatching(/so it was refreshed. Move the field again\./), "warning");
      // Only the move that was shown at once: no answer was shown.
      expect(onUpdated).toHaveBeenCalledTimes(1);
    });

    it("says that a move failed for any other reason, never the server's own words, and read the list again to put the rows back", async () => {
      vi.mocked(reorderEventCustomFields).mockRejectedValueOnce(new ApiError(500, "SELECT secret FROM x", ""));
      const { onChanged, onUpdated } = renderCard([dietaryField, shirtField]);

      keyMove("Dietary requirements", "down");

      await waitFor(() => expect(addToast).toHaveBeenCalledWith("Failed to move the field.", "error"));
      // The rows moved at once (told to the host once); reading the list again puts them where the server has them.
      expect(onUpdated).toHaveBeenCalledTimes(1);
      expect(onChanged).toHaveBeenCalledTimes(1);
      // The handle is free again.
      expect(screen.getByRole("button", { name: "Move Dietary requirements" }).hasAttribute("aria-busy")).toBe(false);
    });
  });
});

describe("EventCustomFieldsCard: the icon and the condition of a question", { timeout: 30_000 }, () => {
  const parking = { ...parkingField, show_on_form: true, rules: { icon: "parking" } } as EventCustomFieldDto;
  const plate: EventCustomFieldDto = {
    ...dietaryField,
    id: "field-plate",
    source_field: "plate",
    label: "Plate number",
    description: null,
    rules: { icon: "car", show_when: { field: "parking", value: true } },
  };
  const meal: EventCustomFieldDto = { ...shirtField, id: "field-meal", source_field: "meal", label: "Meal", options: ["Standard", "Vegan"], show_on_form: true };
  const veganNote: EventCustomFieldDto = {
    ...dietaryField,
    id: "field-vegan",
    source_field: "vegan_note",
    label: "Vegan note",
    description: null,
    rules: { show_when: { field: "meal", value: "Vegan" } },
  };
  const food: EventCustomFieldDto = { ...dietaryField, rules: { icon: "food" } };
  const rowOf = (name: string) => screen.getByText(name, { selector: ".requirements-item-name" }).closest("tr") as HTMLTableRowElement;

  it("keeps the icon of the guest form out of the list: it is chosen in the editor, and the type of the answer is the only icon of a row", () => {
    renderCard([food, parking]);
    expect(screen.queryByRole("img", { name: /Icon on the form/ })).toBeNull();
    expect(within(rowOf("Dietary requirements")).getByRole("img", { name: "Text" })).toBeTruthy();
  });

  it("draws the type of a question that has none, or whose icon this version does not know, all the same", () => {
    const unknown = { ...shirtField, rules: { icon: "rocket" } } as unknown as EventCustomFieldDto;
    renderCard([dietaryField, unknown]);
    expect(within(rowOf("Dietary requirements")).queryByRole("img", { name: /Icon on the form/ })).toBeNull();
    expect(within(rowOf("Shirt size")).queryByRole("img", { name: /Icon on the form/ })).toBeNull();
    // The type of the answer keeps its own icon, named by the type.
    expect(within(rowOf("Dietary requirements")).getByRole("img", { name: "Text" })).toBeTruthy();
  });

  it("says under the name of a question that hangs under another only which answer shows it, since the question is above", () => {
    renderCard([parking, plate, meal, veganNote]);
    expect(within(rowOf("Plate number")).getByText("Shown only if the answer above is Yes")).toBeTruthy();
    expect(within(rowOf("Vegan note")).getByText("Shown only if the answer above is “Vegan”")).toBeTruthy();
    const line = within(rowOf("Plate number")).getByText("Shown only if the answer above is Yes");
    expect(line.classList.contains("requirements-item-condition")).toBe(true);
    expect(line.previousElementSibling?.classList.contains("requirements-item-name")).toBe(true);
  });

  it("says in every row whether the question is about the guest or the person the guest brings", () => {
    renderCard([dietaryField, { ...shirtField, applies_to: "companion" } as EventCustomFieldDto]);
    expect(within(rowOf("Dietary requirements")).getByRole("img", { name: "Guest" })).toBeTruthy();
    expect(within(rowOf("Shirt size")).getAllByRole("img", { name: "Companion" })).toHaveLength(2);
    expect(within(rowOf("Shirt size")).queryByRole("img", { name: "Guest" })).toBeNull();
  });

  it("says nothing under a question that is always asked, and the question it depends on is not marked", () => {
    renderCard([parking, plate, meal, veganNote]);
    expect(rowOf("Needs parking").querySelector(".requirements-item-condition")).toBeNull();
    expect(rowOf("Meal").querySelector(".requirements-item-condition")).toBeNull();
  });

  it("names the question in that line when it is not above, because it is gone from the list", () => {
    renderCard([plate]);
    expect(within(rowOf("Plate number")).getByText("Shown only when “parking” is Yes")).toBeTruthy();
  });

  it("opens the editor of a question with its condition in place, and offers the questions of the event", async () => {
    renderCard([parking, plate, meal, veganNote]);
    fireEvent.click(within(rowOf("Plate number")).getByRole("button", { name: "Edit field" }));
    expect(await screen.findByRole("button", { name: "Question, Needs parking" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Answer, Yes" })).toBeTruthy();
  });

  it("holds back deleting a question that others are shown for: the dialog says which, in text, and Delete is off", () => {
    renderCard([parking, plate, meal, veganNote]);
    fireEvent.click(within(rowOf("Needs parking")).getByRole("button", { name: "Delete field" }));
    const dialog = screen.getByRole("dialog", { name: "Delete custom field" });
    expect(within(dialog).getByText("“Needs parking” can't be deleted, because “Plate number” depends on it. Remove its condition first.")).toBeTruthy();
    expect(within(dialog).queryByText(/This cannot be undone/)).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Delete" }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(deleteEventCustomField).not.toHaveBeenCalled();
    expect(within(dialog).queryByRole("button", { name: "Cancel" })).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "Delete custom field" })).toBeNull();
  });

  it("deletes a question that nothing depends on as before, and one that depends on others, with the usual dialog", async () => {
    vi.mocked(deleteEventCustomField).mockResolvedValueOnce(undefined as never);
    const { onChanged } = renderCard([parking, plate]);
    fireEvent.click(within(rowOf("Plate number")).getByRole("button", { name: "Delete field" }));
    const dialog = screen.getByRole("dialog", { name: "Delete custom field" });
    expect(within(dialog).getByText(/Delete "Plate number"\? This cannot be undone\./)).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(deleteEventCustomField).toHaveBeenCalledWith("evt-1", "field-plate"));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it("says that the answers go too when the question is sensitive, and only then", () => {
    renderCard([parking, { ...plate, sensitive: true }]);
    fireEvent.click(within(rowOf("Plate number")).getByRole("button", { name: "Delete field" }));
    expect(
      within(screen.getByRole("dialog", { name: "Delete custom field" })).getByText(
        'Delete "Plate number"? The answers already given to it are deleted too. This cannot be undone.',
      ),
    ).toBeTruthy();
  });

  it("names every field that is shown for a question that is to be deleted", () => {
    const second = { ...plate, id: "field-second", source_field: "second", label: "Second" };
    renderCard([parking, plate, second]);
    fireEvent.click(within(rowOf("Needs parking")).getByRole("button", { name: "Delete field" }));
    expect(
      screen.getByText("“Needs parking” can't be deleted, because “Plate number” and “Second” depend on it. Remove their conditions first."),
    ).toBeTruthy();
  });
});

describe("EventCustomFieldsCard: other keys on the handle", () => {
  it("moves nothing for a key that is not an arrow", () => {
    renderCard([dietaryField, shirtField]);
    const before = rowNames();

    fireEvent.keyDown(screen.getByRole("button", { name: `Move ${dietaryField.label}` }), { key: "a" });

    expect(rowNames()).toEqual(before);
  });
});

describe("EventCustomFieldsCard: the claims a question can be filled from", () => {
  const TITLE = { claim: "jobTitle", label: "Job title", kind: "extra" as const };
  const picker = () => screen.queryByRole("button", { name: /^Fill from the company account, / });
  const openAdd = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Add field" }));
    await act(async () => {});
  };

  it("reads nothing of the event until the window of a question opens", async () => {
    renderCard([dietaryField]);
    await act(async () => {});
    expect(fetchRegistrationSettings).not.toHaveBeenCalled();
  });

  it("reads the settings of the event as the add window opens, and offers the claims of its provider to a text question", async () => {
    vi.mocked(fetchRegistrationSettings).mockResolvedValue(settingsOf(["sso"], [TITLE]));
    renderCard([dietaryField]);
    await openAdd();
    expect(fetchRegistrationSettings).toHaveBeenCalledTimes(1);
    expect(vi.mocked(fetchRegistrationSettings).mock.calls[0]![0]).toBe("evt-1");
    expect(picker()).not.toBeNull();
    fireEvent.click(picker()!);
    expect(within(screen.getByRole("list", { name: "Fill from the company account" })).getByRole("button", { name: "Job title (jobTitle)" })).toBeTruthy();
  });

  it("reads them for the edit window of a question too", async () => {
    vi.mocked(fetchRegistrationSettings).mockResolvedValue(settingsOf(["sso"], [TITLE]));
    renderCard([dietaryField]);
    fireEvent.click(screen.getByRole("button", { name: "Edit field" }));
    await act(async () => {});
    expect(fetchRegistrationSettings).toHaveBeenCalledTimes(1);
    expect(picker()).not.toBeNull();
  });

  it("offers no claim for an event whose guests sign in with the link or a password", async () => {
    for (const methods of [["link"], ["password"]] as const) {
      vi.mocked(fetchRegistrationSettings).mockResolvedValue(settingsOf([...methods]));
      renderCard([dietaryField]);
      await openAdd();
      expect(picker(), methods[0]).toBeNull();
      cleanup();
    }
  });

  it("reads again each time the window opens, so that a provider that changed meanwhile is read as it is", async () => {
    renderCard([dietaryField]);
    await openAdd();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await act(async () => {});
    vi.mocked(fetchRegistrationSettings).mockResolvedValue(settingsOf(["sso"], [TITLE]));
    await openAdd();
    expect(fetchRegistrationSettings).toHaveBeenCalledTimes(2);
    expect(picker()).not.toBeNull();
  });

  describe("while the read is on its way", () => {
    const placeholder = () => screen.queryByRole("status", { name: "Loading the company sign-in" });
    const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

    afterEach(() => {
      vi.useRealTimers();
    });

    it("draws the placeholder only after 200ms, says it takes longer after 8 seconds, and brings the picker when the read answers", async () => {
      vi.useFakeTimers();
      const read = deferred<ReturnType<typeof settingsOf>>();
      vi.mocked(fetchRegistrationSettings).mockReturnValue(read.promise as never);
      renderCard([dietaryField]);
      fireEvent.click(screen.getByRole("button", { name: "Add field" }));

      await wait(100);
      expect(placeholder()).toBeNull();
      await wait(150);
      expect(placeholder()).not.toBeNull();
      expect(screen.queryByText(/Taking longer than usual/)).toBeNull();
      await wait(8000);
      expect(screen.getByText(/Taking longer than usual/)).toBeTruthy();
      read.resolve(settingsOf(["sso"], [TITLE]));
      // The answer is rendered first, and only then does the placeholder start the 400ms it stays for at least, so that it does not flash.
      await wait(0);
      expect(placeholder()).not.toBeNull();
      await wait(500);
      expect(picker()).not.toBeNull();
      expect(placeholder()).toBeNull();
    });

    it("draws no placeholder for a read that answers within 200ms", async () => {
      vi.useFakeTimers();
      const read = deferred<ReturnType<typeof settingsOf>>();
      vi.mocked(fetchRegistrationSettings).mockReturnValue(read.promise as never);
      renderCard([dietaryField]);
      fireEvent.click(screen.getByRole("button", { name: "Add field" }));
      await wait(80);
      read.resolve(settingsOf(["sso"], [TITLE]));
      await wait(50);

      expect(placeholder()).toBeNull();
      expect(picker()).not.toBeNull();
      await wait(1000);
      expect(placeholder()).toBeNull();
    });
  });

  it("says when the read failed, with a Retry that reads again and brings the picker", async () => {
    vi.mocked(fetchRegistrationSettings).mockRejectedValueOnce(new ApiError("Forbidden", 500));
    renderCard([dietaryField]);
    await openAdd();
    expect(picker()).toBeNull();
    expect(screen.getByRole("button", { name: "Retry reading the company sign-in" })).toBeTruthy();
    vi.mocked(fetchRegistrationSettings).mockResolvedValue(settingsOf(["sso"], [TITLE]));
    fireEvent.click(screen.getByRole("button", { name: "Retry reading the company sign-in" }));
    await waitFor(() => expect(picker()).not.toBeNull());
    expect(fetchRegistrationSettings).toHaveBeenCalledTimes(2);
  });
});
