// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  exportAttendees,
  fetchEventAttendees,
  fetchEventCustomFields,
  makeRow,
  renderPage,
} from "./attendeesPageSetup.js";
import type { EventCustomFieldDto } from "../../src/api/types.js";

function textField(sourceField: string, label: string): EventCustomFieldDto {
  return {
    id: sourceField,
    source_field: sourceField,
    label,
    description: null,
    type: "text",
    required: false,
    options: null,
    created_at: "2026-01-01T00:00:00.000Z",
  };
}

function selectField(sourceField: string, label: string, options: string[]): EventCustomFieldDto {
  return {
    id: sourceField,
    source_field: sourceField,
    label,
    description: null,
    type: "select",
    required: false,
    options,
    created_at: "2026-01-01T00:00:00.000Z",
  };
}

describe("AttendeesPage filters of the free-input field types", () => {
  it.each(["long_text", "date", "datetime", "phone"] as const)(
    "filters a %s field with a text box that sends a contains query, like a text field",
    async (type) => {
      fetchEventCustomFields.mockResolvedValue([{ ...textField("answer", "Answer"), type }]);
      fetchEventAttendees.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 25 });

      vi.useFakeTimers();
      try {
        renderPage();
        await act(async () => {
          await vi.advanceTimersByTimeAsync(0);
        });
        fetchEventAttendees.mockClear();

        fireEvent.click(screen.getByRole("button", { name: "Filters" }));
        fireEvent.change(screen.getByLabelText("Answer"), { target: { value: "abc" } });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(400);
        });

        expect(fetchEventAttendees).toHaveBeenCalledWith(
          "evt-1",
          expect.objectContaining({ customFieldParams: { cf_answer: ["abc"] } }),
          expect.anything(),
        );
      } finally {
        vi.useRealTimers();
      }
    },
  );
});

describe("AttendeesPage and the questions about a companion", () => {
  it("offers a filter for the questions about the guest only: the list holds the guests' own answers", async () => {
    fetchEventCustomFields.mockResolvedValue([
      textField("dietary", "Dietary requirements"),
      { ...textField("badge", "Badge name"), applies_to: "companion" },
      { ...textField("shirt_notes", "Shirt notes"), applies_to: "guest" },
    ]);
    fetchEventAttendees.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 25 });

    renderPage();
    await waitFor(() => expect(fetchEventCustomFields).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole("button", { name: "Filters" }));

    expect(screen.getByLabelText("Dietary requirements")).toBeTruthy();
    expect(screen.getByLabelText("Shirt notes")).toBeTruthy();
    expect(screen.queryByLabelText("Badge name")).toBeNull();
  });
});

describe("AttendeesPage and the sensitive questions", () => {
  it("offers no filter for a sensitive question, and still one for the plain question beside it", async () => {
    fetchEventCustomFields.mockResolvedValue([
      { ...textField("health", "Health notes"), sensitive: true },
      { ...selectField("allergy", "Allergy", ["none", "nuts"]), sensitive: true },
      textField("shirt_notes", "Shirt notes"),
    ]);
    fetchEventAttendees.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 25 });

    renderPage();
    await waitFor(() => expect(fetchEventCustomFields).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole("button", { name: "Filters" }));

    expect(screen.getByLabelText("Shirt notes")).toBeTruthy();
    expect(screen.queryByLabelText("Health notes")).toBeNull();
    expect(screen.queryByText("Allergy")).toBeNull();
  });
});

describe("AttendeesPage custom-field text filter debounce", () => {
  it("debounces two text custom fields independently - typing in one does not reset the other's timer", async () => {
    fetchEventCustomFields.mockResolvedValue([
      textField("dietary", "Dietary requirements"),
      textField("shirt_notes", "Shirt notes"),
    ]);
    fetchEventAttendees.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 25 });

    vi.useFakeTimers();
    try {
      renderPage();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      fetchEventAttendees.mockClear();

      fireEvent.click(screen.getByRole("button", { name: "Filters" }));
      const dietaryInput = screen.getByLabelText("Dietary requirements");
      const shirtInput = screen.getByLabelText("Shirt notes");

      fireEvent.change(dietaryInput, { target: { value: "vegan" } });
      // Just under DEBOUNCE_MS (300ms) - dietary's timer is still pending.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      fireEvent.change(shirtInput, { target: { value: "xl" } });
      // 200ms more: 400ms since "vegan" was typed (past its own debounce), only 200ms since
      // "xl" was typed (not yet past its own). The bug this guards against re-armed dietary's
      // timer to fire 300ms after *this* keystroke instead, delaying it to 500ms total.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });

      expect(fetchEventAttendees).toHaveBeenCalledWith(
        "evt-1",
        expect.objectContaining({ customFieldParams: { cf_dietary: ["vegan"] } }),
        expect.anything(),
      );
      expect(fetchEventAttendees).not.toHaveBeenCalledWith(
        "evt-1",
        expect.objectContaining({ customFieldParams: expect.objectContaining({ cf_shirt_notes: ["xl"] }) }),
        expect.anything(),
      );

      // shirt_notes' own debounce fires on schedule, unaffected by dietary's earlier commit.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      expect(fetchEventAttendees).toHaveBeenCalledWith(
        "evt-1",
        expect.objectContaining({ customFieldParams: { cf_dietary: ["vegan"], cf_shirt_notes: ["xl"] } }),
        expect.anything(),
      );
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("AttendeesPage custom-field select filter", () => {
  it("re-fetches with the selected value and applies the same filter to the export request", async () => {
    fetchEventCustomFields.mockResolvedValue([selectField("shirt_size", "T-Shirt size", ["S", "M", "L"])]);
    // An empty list has nothing to export (the button is off), so the filtered list has a row.
    fetchEventAttendees.mockResolvedValue({ items: [makeRow("a1", "Ada")], total: 1, page: 1, pageSize: 25 });
    exportAttendees.mockResolvedValue(undefined);

    renderPage();
    await screen.findByText("Ada");
    fetchEventAttendees.mockClear();

    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    fireEvent.click(screen.getByRole("button", { name: /^T-Shirt size,/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: "M" }));

    await waitFor(() => {
      expect(fetchEventAttendees).toHaveBeenCalledWith(
        "evt-1",
        expect.objectContaining({ customFieldParams: { cf_shirt_size: ["M"] } }),
        expect.anything(),
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Spreadsheet/i }));

    await waitFor(() => {
      expect(exportAttendees).toHaveBeenCalledWith(
        "evt-1",
        expect.objectContaining({ customFieldParams: { cf_shirt_size: ["M"] } }),
        "csv",
        expect.anything(),
      );
    });
  });
});
