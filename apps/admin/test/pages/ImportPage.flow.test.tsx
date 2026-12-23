// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RouterProvider } from "react-router/dom";
import { createMemoryRouter, MemoryRouter, Route, Routes } from "react-router";
import { ImportPage } from "../../src/pages/ImportPage.js";
import { makeOrgAdminAssignment, makeSuperadminAssignment, renderWithToast } from "../test-utils.js";
import { importApiMocks } from "./importApiMock.js";
import { setPreferredLocale } from "../../src/utils/locale-store.js";

const { fetchEventCustomFields, previewImport, commitImport, fetchImportJobStatus, fetchImportHistory } = importApiMocks;

const waitForImportJobResultHarness = vi.hoisted(() => {
  type WaitFn = (
    eventId: string,
    jobId: string,
    signal: AbortSignal,
    options?: {
      maxAttempts?: number;
      intervalMs?: number;
      sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
    },
  ) => Promise<unknown>;
  return {
    actual: null as WaitFn | null,
  };
});

let mockAssignments: Array<{ role: string; scope_type: string; scope_id: string | null }> = [
  makeOrgAdminAssignment(),
];

vi.mock("../../src/connection/ConnectionStateProvider.js", () => ({
  useConnectionState: () => ({ reportApiError: vi.fn() }),
}));

vi.mock("../../src/auth/AuthProvider.js", () => ({
  useAuth: () => ({ assignments: mockAssignments }),
}));

vi.mock("../../src/api/client.js", async (importOriginal) => {
  const { buildImportApiMock } = await import("./importApiMock.js");
  return buildImportApiMock(await importOriginal<typeof import("../../src/api/client.js")>());
});

vi.mock("../../src/import/waitForImportJobResult.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/import/waitForImportJobResult.js")>();
  waitForImportJobResultHarness.actual = actual.waitForImportJobResult;
  return {
    ...actual,
    waitForImportJobResult: vi.fn(actual.waitForImportJobResult),
  };
});

import { ApiError } from "../../src/api/client.js";
import { waitForImportJobResult } from "../../src/import/waitForImportJobResult.js";

vi.mock("react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router")>();
  return {
    ...actual,
    useOutletContext: () => ({
      event: { id: "evt-1", title: "Demo", archived_at: null, timezone: "Europe/Warsaw" },
    }),
  };
});

function renderPage() {
  return renderWithToast(
    <MemoryRouter initialEntries={["/admin/events/evt-1/attendees/import"]}>
      <Routes>
        <Route path="/admin/events/:eventId/attendees/import" element={<ImportPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

/** Queue 202 + one succeeded poll with the given commit result payload. */
function mockQueuedCommitSuccess(
  result: Record<string, unknown>,
  jobId = "job-1",
): void {
  const importId = typeof result.importId === "string" ? result.importId : "imp-1";
  commitImport.mockResolvedValueOnce({
    jobId,
    status: "pending",
    importId,
  });
  fetchImportJobStatus.mockResolvedValueOnce({
    jobId,
    status: "succeeded",
    importId,
    error: null,
    result,
    created_at: "2026-08-07T12:00:00.000Z",
    started_at: "2026-08-07T12:00:01.000Z",
  });
}

function samplePreview(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    importId: "imp-1",
    parse: { validCount: 1, invalidRows: [], invalidCount: 0, warnings: [] },
    summary: { toCreate: 1, toUpdate: 0, toSkip: 0, skipped: [] },
    sampleRows: [
      {
        rowIndex: 1,
        name: "Jane",
        email: "jane@example.com",
        ticket_type: "vip",
        company: "",
        department: "",
        external_uuid: "",
        custom_data: {},
      },
    ],
    attributeFieldLabels: [],
    ...overrides,
  };
}

function selectFile() {
  const fileInput = screen.getByLabelText("File (.csv or .xlsx)") as HTMLInputElement;
  const file = new File(["a,b\n1,2"], "attendees.csv", { type: "text/csv" });
  fireEvent.change(fileInput, { target: { files: [file] } });
}

beforeEach(() => {
  fetchImportHistory.mockReset().mockResolvedValue([]);
  fetchImportJobStatus.mockReset();
  commitImport.mockReset();
  previewImport.mockReset();
  fetchEventCustomFields.mockReset();
  vi.mocked(waitForImportJobResult).mockReset();
  vi.mocked(waitForImportJobResult).mockImplementation((eventId, jobId, signal, options) => {
    const impl = waitForImportJobResultHarness.actual;
    if (!impl) throw new Error("waitForImportJobResult actual not captured");
    return impl(eventId, jobId, signal, options) as ReturnType<typeof waitForImportJobResult>;
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
  mockAssignments = [makeOrgAdminAssignment()];
});

describe("ImportPage upload → preview → commit flow", () => {
  it("selects a file, toggles overwrite, previews, and commits", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    previewImport.mockResolvedValueOnce(samplePreview());
    mockQueuedCommitSuccess({
      importId: "imp-1",
      toCreate: 1,
      toUpdate: 0,
      toSkip: 0,
      created: 1,
      updated: 0,
      skipped: [],
      invalidRows: [],
      invalidCount: 0,
    });
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();

    selectFile();
    fireEvent.click(screen.getByLabelText(/Overwrite existing attendees/));

    fireEvent.click(screen.getByRole("button", { name: "Validate file" }));
    await waitFor(() => {
      expect(previewImport).toHaveBeenCalledWith("evt-1", expect.any(File), true, expect.any(AbortSignal));
    });

    expect(await screen.findByText("To create")).toBeTruthy();

    // Commit stays disabled while Dry run is on - turn it off first (mockup Options card).
    const commitBtn = screen.getByRole("button", { name: /^Commit import \(1 attendee\)$/ }) as HTMLButtonElement;
    expect(commitBtn.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText(/Dry run/));
    fireEvent.click(screen.getByRole("button", { name: /^Commit import \(1 attendee\)$/ }));
    await waitFor(() => {
      expect(commitImport).toHaveBeenCalledWith("evt-1", expect.any(File), true, {
        force: false,
        signal: expect.any(AbortSignal),
      });
    });
    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Attendees imported: 1 created/);
    });
  });

  it("shows the two options as the settings rows of the rest of the admin: a title, a description and a switch with no On or Off text", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();

    for (const [title, description] of [
      ["Dry run", "Only checks the file, nothing is saved. You can turn it off once the file is validated."],
      ["Overwrite existing attendees", "When off, attendees that already exist (matched by email) are skipped."],
    ]) {
      const row = screen.getByText(title, { selector: "strong" }).closest(".settings-row") as HTMLElement;
      expect(row.classList.contains("settings-row--switch")).toBe(true);
      expect(within(row).getByText(description)).toBeTruthy();
      expect(within(row).getByRole("switch", { name: title })).toBeTruthy();
      expect(row.querySelector(".at-switch__label")).toBeNull();
    }
  });

  it("is one column of cards in the order of the work, and draws every table in the shared box of the admin", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    fetchImportHistory.mockResolvedValue([
      { id: "h1", created_at: "2026-11-20T09:12:00.000Z", client_timezone: "UTC", filename: "guests.csv", status: "succeeded", error: null, created: 1, updated: 0, skipped: 0 },
    ]);
    previewImport.mockResolvedValueOnce(
      samplePreview({
        parse: { validCount: 1, invalidRows: [{ rowIndex: 3, reason: "Email is missing" }], invalidCount: 1, warnings: [] },
        summary: { toCreate: 1, toUpdate: 0, toSkip: 1, skipped: [{ email: "old@example.com", reason: "Attendee already exists" }] },
      }),
    );
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();
    selectFile();
    fireEvent.click(screen.getByRole("button", { name: "Validate file" }));
    await screen.findByText("To create");
    await screen.findByText("guests.csv");

    // One column: the cards are children of one stack, in the order of the work.
    const titles = Array.from(document.querySelectorAll(".at-card__title")).map((title) => title.textContent);
    expect(titles).toEqual(["1 · Upload file", "2 · Options", "Validation summary", "Row preview", "Import history"]);
    const stack = document.querySelector(".settings-sections");
    expect(stack?.querySelectorAll(":scope > .at-card")).toHaveLength(5);
    expect(document.querySelector(".import-two-col")).toBeNull();

    // The columns of a file, the rows that are not imported, the preview and the history: each table is the shared box.
    const tables = Array.from(document.querySelectorAll("table"));
    expect(tables.map((table) => table.closest(".item-table")?.className.match(/import-table--(\w+)/)?.[1])).toEqual(["columns", "invalid", "skipped", "sample", "history"]);
    for (const table of tables) {
      expect(table.closest(".item-table .attendees-table-wrap")).not.toBeNull();
      expect(table.classList.contains("table")).toBe(true);
    }
  });

  it("says there is nothing to import when no row of the file is valid", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    previewImport.mockResolvedValueOnce(
      samplePreview({
        parse: { validCount: 0, invalidRows: [{ rowIndex: 2, reason: "Email is missing" }], invalidCount: 1, warnings: [] },
        summary: { toCreate: 0, toUpdate: 0, toSkip: 0, skipped: [] },
      }),
    );
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();
    selectFile();
    fireEvent.click(screen.getByRole("button", { name: "Validate file" }));

    expect(await screen.findByText(/No valid rows to import/)).toBeTruthy();
  });

  it("names the first column of the table of columns for what it is: the column name in the file", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Column name in the file" })).toBeTruthy();
  });

  it("keeps Dry run locked on until a validation summary is showing, so it can't be turned off on reflex before ever validating (Codex review)", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    previewImport.mockResolvedValueOnce(samplePreview());
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();

    selectFile();
    const dryRunSwitch = screen.getByLabelText(/Dry run/) as HTMLInputElement;
    expect(dryRunSwitch.disabled).toBe(true);
    expect(dryRunSwitch.checked).toBe(true);
    // The row says why it is locked: a pale switch with no reason is not an answer.
    expect(screen.getByText("Only checks the file, nothing is saved. You can turn it off once the file is validated.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Validate file" }));
    expect(await screen.findByText("To create")).toBeTruthy();

    // Only now, with the summary on screen, can it be toggled, and the row says when to do it.
    expect(screen.getByText("Only checks the file, nothing is saved. Turn it off after you have read the summary, to import.")).toBeTruthy();
    expect(dryRunSwitch.disabled).toBe(false);
    const commitBtn = screen.getByRole("button", { name: /^Commit import \(1 attendee\)$/ }) as HTMLButtonElement;
    expect(commitBtn.disabled).toBe(true);
    fireEvent.click(dryRunSwitch);
    expect(commitBtn.disabled).toBe(false);
  });

  it("re-arms Dry run when a different file is picked, so a summary already unlocked for the first file can't unlock committing the new one on arrival", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    previewImport.mockResolvedValueOnce(samplePreview());
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();

    selectFile();
    fireEvent.click(screen.getByRole("button", { name: "Validate file" }));
    expect(await screen.findByText("To create")).toBeTruthy();
    const dryRunSwitch = screen.getByLabelText(/Dry run/) as HTMLInputElement;
    fireEvent.click(dryRunSwitch);
    expect(dryRunSwitch.checked).toBe(false);

    // Picking a different file drops back to the upload step and back to Dry run.
    selectFile();
    expect(dryRunSwitch.checked).toBe(true);
    expect(dryRunSwitch.disabled).toBe(true);
  });

  it("re-validates the same file on Re-validate, keeping the summary card open", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    previewImport.mockResolvedValue(samplePreview());
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();

    selectFile();
    fireEvent.click(screen.getByRole("button", { name: "Validate file" }));
    expect(await screen.findByText("To create")).toBeTruthy();
    expect(previewImport).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Re-validate" }));
    await waitFor(() => expect(previewImport).toHaveBeenCalledTimes(2));
    expect(screen.getByText("To create")).toBeTruthy();
  });

  it("re-arms Dry run on Re-validate, so turning it off before re-validating can't unlock committing the refreshed summary (CodeRabbit review)", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    previewImport.mockResolvedValue(samplePreview());
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();

    selectFile();
    fireEvent.click(screen.getByRole("button", { name: "Validate file" }));
    expect(await screen.findByText("To create")).toBeTruthy();

    const dryRunSwitch = screen.getByLabelText(/Dry run/) as HTMLInputElement;
    fireEvent.click(dryRunSwitch);
    expect(dryRunSwitch.checked).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Re-validate" }));
    await waitFor(() => expect(previewImport).toHaveBeenCalledTimes(2));
    expect(dryRunSwitch.checked).toBe(true);
  });

  it("lists configured custom attribute fields as extra rows in the Required CSV columns reference, showing the field's own description", async () => {
    fetchEventCustomFields.mockResolvedValue([
      {
        id: "1",
        source_field: "shirt_size",
        label: "Shirt size",
        description: "Attendee's t-shirt size for the swag bag",
        type: "text",
        required: false,
        options: null,
        created_at: "2026-01-01T00:00:00.000Z",
      },
    ]);
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();

    expect(await screen.findByText("shirt_size")).toBeTruthy();
    expect(screen.getByText("Attendee's t-shirt size for the swag bag")).toBeTruthy();
    expect(screen.queryByText("Shirt size")).toBeNull();
    // The help under the table says it in plain words, with no "source_field slug".
    expect(screen.getByText(/The columns for this event's own questions are named as in the table above/)).toBeTruthy();
    expect(screen.queryByText(/source_field/)).toBeNull();
  });

  it("falls back to a plain 'No description provided' note for a custom field with no description set", async () => {
    fetchEventCustomFields.mockResolvedValue([
      {
        id: "1",
        source_field: "shirt_size",
        label: "Shirt size",
        description: null,
        type: "text",
        required: false,
        options: null,
        created_at: "2026-01-01T00:00:00.000Z",
      },
    ]);
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();

    expect(await screen.findByText("shirt_size")).toBeTruthy();
    expect(screen.getByText("No description provided")).toBeTruthy();
  });

  it("shows required, select, and boolean custom-field import hints", async () => {
    fetchEventCustomFields.mockResolvedValue([
      {
        id: "select-1",
        source_field: "meal",
        label: "Meal",
        description: "Meal preference",
        type: "select",
        required: true,
        options: ["Vegetarian", "Standard"],
        created_at: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "boolean-1",
        source_field: "newsletter",
        label: "Newsletter",
        description: "Newsletter consent",
        type: "boolean",
        required: false,
        options: null,
        created_at: "2026-01-01T00:00:00.000Z",
      },
    ]);
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();

    const mealRow = screen.getByText("meal").closest("tr");
    const newsletterRow = screen.getByText("newsletter").closest("tr");
    expect(mealRow?.textContent).toContain("Yes");
    expect(mealRow?.textContent).toContain("Meal preference (select: Vegetarian, Standard)");
    expect(newsletterRow?.textContent).toContain("Newsletter consent (Yes/No or true/false)");
  });

  it("tells how to write a date, a date and time, a phone number and a long text, and what the rules of a text field ask for", async () => {
    const field = (source_field: string, label: string, type: string, extra: Record<string, unknown> = {}) => ({
      id: source_field,
      source_field,
      label,
      description: null,
      type,
      required: false,
      options: null,
      rules: null,
      created_at: "2026-01-01T00:00:00.000Z",
      ...extra,
    });
    fetchEventCustomFields.mockResolvedValue([
      field("arrival_day", "Arrival day", "date", { description: "The day they arrive" }),
      field("arrival", "Arrival", "datetime"),
      field("mobile", "Mobile", "phone", { rules: { digits_only: true, example: "600100200" } }),
      field("abstract", "Abstract", "long_text"),
      field("postcode", "Postcode", "text", { description: "Postcode", rules: { digits_only: true, min_length: 5, max_length: 5, example: "01234" } }),
      field("diet", "Diet", "text", { description: "Dietary needs" }),
    ]);
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();

    const noteOf = (slug: string) => screen.getByText(slug).closest("tr")!.querySelectorAll("td")[2]!.textContent;
    expect(noteOf("arrival_day")).toBe("The day they arrive (date as YYYY-MM-DD)");
    expect(noteOf("arrival")).toBe("No description provided (date and time as YYYY-MM-DDTHH:mm, the time at the event)");
    expect(noteOf("mobile")).toBe("No description provided (phone number with 3 to 15 digits, digits only, for example 600100200)");
    expect(noteOf("abstract")).toBe("No description provided (long text, at most 1000 characters)");
    expect(noteOf("postcode")).toBe("Postcode (digits only, exactly 5 characters, for example 01234)");
    // A text field with no rules has no note.
    expect(noteOf("diet")).toBe("Dietary needs");
  });

  it("lists parse warnings on the validation summary", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    previewImport.mockResolvedValueOnce(
      samplePreview({
        parse: { validCount: 1, invalidRows: [], invalidCount: 0, warnings: ['Row 3: "email" looks malformed'] },
      }),
    );
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();

    selectFile();
    fireEvent.click(screen.getByRole("button", { name: "Validate file" }));

    expect(await screen.findByText("Warnings")).toBeTruthy();
    expect(screen.getByText('Row 3: "email" looks malformed')).toBeTruthy();
  });

  it("explains why each row was skipped, so 'To skip' isn't a bare unexplained count (PO feedback)", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    previewImport.mockResolvedValueOnce(
      samplePreview({
        summary: {
          toCreate: 0,
          toUpdate: 0,
          toSkip: 1,
          skipped: [
            {
              email: "existing@example.com",
              reason: 'Attendee already exists. Turn on "Overwrite existing attendees" to update it instead of skipping',
            },
          ],
        },
      }),
    );
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();

    selectFile();
    fireEvent.click(screen.getByRole("button", { name: "Validate file" }));

    expect(await screen.findByText("Skipped rows")).toBeTruthy();
    expect(screen.getByText("existing@example.com")).toBeTruthy();
    expect(
      screen.getByText(
        'Attendee already exists. Turn on "Overwrite existing attendees" to update it instead of skipping',
      ),
    ).toBeTruthy();
  });

  it("notes the true total when the server capped the skipped/invalid row detail (CodeRabbit review)", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    previewImport.mockResolvedValueOnce(
      samplePreview({
        parse: {
          validCount: 1,
          invalidRows: [{ rowIndex: 1, reason: "Missing email" }],
          invalidCount: 5,
          warnings: [],
        },
        summary: {
          toCreate: 0,
          toUpdate: 0,
          toSkip: 5,
          skipped: [{ email: "existing@example.com", reason: "Attendee already exists" }],
        },
      }),
    );
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();

    selectFile();
    fireEvent.click(screen.getByRole("button", { name: "Validate file" }));

    expect(await screen.findByText("Invalid rows (showing first 1 of 5)")).toBeTruthy();
    expect(screen.getByText("Skipped rows (showing first 1 of 5)")).toBeTruthy();
  });

  it("shows a plain heading with no count note when every skipped/invalid row detail is returned", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    previewImport.mockResolvedValueOnce(
      samplePreview({
        parse: {
          validCount: 1,
          invalidRows: [{ rowIndex: 1, reason: "Missing email" }],
          invalidCount: 1,
          warnings: [],
        },
        summary: {
          toCreate: 0,
          toUpdate: 0,
          toSkip: 1,
          skipped: [{ email: "existing@example.com", reason: "Attendee already exists" }],
        },
      }),
    );
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();

    selectFile();
    fireEvent.click(screen.getByRole("button", { name: "Validate file" }));

    expect(await screen.findByText("Invalid rows")).toBeTruthy();
    expect(screen.queryByText(/showing first/)).toBeNull();
  });

  it("notes the true total on Row preview too when the sample is fewer than all valid rows", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    previewImport.mockResolvedValueOnce(
      samplePreview({ parse: { validCount: 5, invalidRows: [], invalidCount: 0, warnings: [] } }),
    );
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();

    selectFile();
    fireEvent.click(screen.getByRole("button", { name: "Validate file" }));

    expect(await screen.findByText("Row preview (showing first 1 of 5 valid rows)")).toBeTruthy();
  });

  it("renders dash fallbacks for empty optional values when their preview columns are present", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    previewImport.mockResolvedValueOnce(
      samplePreview({
        parse: { validCount: 2, invalidRows: [], invalidCount: 0, warnings: [] },
        sampleRows: [
          {
            rowIndex: 1,
            name: "",
            email: "blank-values@example.com",
            ticket_type: "",
            company: "",
            department: "",
            external_uuid: "",
            custom_data: {},
          },
          {
            rowIndex: 2,
            name: "Sam",
            email: "sam@example.com",
            ticket_type: "vip",
            company: "Admitto",
            department: "Events",
            external_uuid: "external-2",
            custom_data: { dietary: "Vegetarian" },
          },
        ],
        attributeFieldLabels: [{ source_field: "dietary", label: "Dietary requirements" }],
      }),
    );
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();

    selectFile();
    fireEvent.click(screen.getByRole("button", { name: "Validate file" }));

    await screen.findByText("Dietary requirements");
    const previewTable = document.querySelector(".import-table--sample table");
    expect(previewTable).not.toBeNull();
    expect(within(previewTable as HTMLElement).getAllByText("-")).toHaveLength(6);
  });

  it("tells the stylesheet how many columns the preview has after the email, so that its minimum width keeps each of them readable", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    previewImport.mockResolvedValueOnce(
      samplePreview({
        sampleRows: [
          {
            rowIndex: 1,
            name: "Sam",
            email: "sam@example.com",
            ticket_type: "vip",
            company: "Admitto",
            department: "Events",
            external_uuid: "external-2",
            custom_data: { dietary: "Vegetarian" },
          },
        ],
        attributeFieldLabels: [{ source_field: "dietary", label: "Dietary requirements" }],
      }),
    );
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();

    selectFile();
    fireEvent.click(screen.getByRole("button", { name: "Validate file" }));

    await screen.findByText("Dietary requirements");
    const box = document.querySelector<HTMLElement>(".import-table--sample");
    expect(box).not.toBeNull();
    const headings = box!.querySelectorAll("th").length;
    expect(headings).toBe(8);
    expect(box!.style.getPropertyValue("--import-sample-extra")).toBe(String(headings - 3));
  });

  it("shows rows the commit-time re-parse invalidated (e.g. a ticket type deleted between preview and commit)", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    previewImport.mockResolvedValueOnce(samplePreview());
    mockQueuedCommitSuccess({
      importId: "imp-1",
      toCreate: 0,
      toUpdate: 0,
      toSkip: 0,
      created: 0,
      updated: 0,
      skipped: [],
      invalidRows: [{ rowIndex: 1, reason: 'Unknown ticket type: "vip"' }],
      invalidCount: 1,
    });
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();

    selectFile();
    fireEvent.click(screen.getByRole("button", { name: "Validate file" }));
    expect(await screen.findByText("To create")).toBeTruthy();

    fireEvent.click(screen.getByLabelText(/Dry run/));
    fireEvent.click(screen.getByRole("button", { name: /^Commit import \(1 attendee\)$/ }));
    await waitFor(() => expect(commitImport).toHaveBeenCalled());

    expect(await screen.findByText("Invalid rows")).toBeTruthy();
    expect(screen.getByText('Unknown ticket type: "vip"')).toBeTruthy();
  });

  it("lets a superadmin override a capacity block and re-commit with force (plural count)", async () => {
    mockAssignments = [makeSuperadminAssignment()];
    fetchEventCustomFields.mockResolvedValue([]);
    previewImport.mockResolvedValueOnce(
      samplePreview({ summary: { toCreate: 2, toUpdate: 0, toSkip: 0, skipped: [] } }),
    );
    const { ApiError } = await import("../../src/api/client.js");
    commitImport
      .mockRejectedValueOnce(
        new ApiError(409, "event full", "event_full", { capacity: 10, current: 10, incoming: 2 }),
      )
      .mockResolvedValueOnce({
        jobId: "job-force",
        status: "pending",
        importId: "imp-1",
      });
    fetchImportJobStatus.mockResolvedValueOnce({
      jobId: "job-force",
      status: "succeeded",
      importId: "imp-1",
      error: null,
      result: {
        importId: "imp-1",
        toCreate: 2,
        toUpdate: 0,
        toSkip: 0,
        created: 2,
        updated: 0,
        skipped: [],
        invalidRows: [],
        invalidCount: 0,
      },
    });
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();

    selectFile();
    fireEvent.click(screen.getByRole("button", { name: "Validate file" }));
    expect(await screen.findByText("To create")).toBeTruthy();

    fireEvent.click(screen.getByLabelText(/Dry run/));
    fireEvent.click(screen.getByRole("button", { name: /^Commit import \(2 attendees\)$/ }));
    await waitFor(() => {
      const banner = screen.getByText(/Event is at capacity/);
      expect(banner.closest(".at-notice--warning")).toBeTruthy();
    });

    fireEvent.click(screen.getByLabelText(/Override capacity limit/));
    fireEvent.click(screen.getByRole("button", { name: /^Commit import \(2 attendees\)$/ }));

    await waitFor(() => {
      expect(commitImport).toHaveBeenLastCalledWith("evt-1", expect.any(File), false, {
        force: true,
        signal: expect.any(AbortSignal),
      });
    });
  });

  it("polls pending then succeeded with the abort signal", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    previewImport.mockResolvedValueOnce(samplePreview());
    commitImport.mockResolvedValueOnce({
      jobId: "job-poll",
      status: "pending",
      importId: "imp-1",
    });
    // Job timestamps must be within IMPORT_JOB_CLIENT_STALE_MS of Date.now(); fixed Aug 7
    // noon UTC goes stale against CI wall clock later the same day.
    const createdAt = new Date(Date.now() - 60_000).toISOString();
    const startedAt = new Date(Date.now() - 55_000).toISOString();
    fetchImportJobStatus
      .mockResolvedValueOnce({
        jobId: "job-poll",
        status: "pending",
        importId: "imp-1",
        error: null,
        result: null,
        created_at: createdAt,
        started_at: null,
      })
      .mockResolvedValueOnce({
        jobId: "job-poll",
        status: "succeeded",
        importId: "imp-1",
        error: null,
        result: {
          importId: "imp-1",
          toCreate: 1,
          toUpdate: 0,
          toSkip: 0,
          created: 1,
          updated: 0,
          skipped: [],
          invalidRows: [],
          invalidCount: 0,
        },
        created_at: createdAt,
        started_at: startedAt,
      });
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();

    selectFile();
    fireEvent.click(screen.getByRole("button", { name: "Validate file" }));
    expect(await screen.findByText("To create")).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/Dry run/));

    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(screen.getByRole("button", { name: /^Commit import \(1 attendee\)$/ }));

    await act(async () => {
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(5000);
      await Promise.resolve();
    });

    expect(await screen.findByText("Import complete")).toBeTruthy();
    expect(fetchImportJobStatus).toHaveBeenCalledWith("evt-1", "job-poll", expect.any(AbortSignal));
    expect(fetchImportJobStatus).toHaveBeenCalledTimes(2);
  });

  it("toasts when the import job fails while polling", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    previewImport.mockResolvedValueOnce(samplePreview());
    commitImport.mockResolvedValueOnce({
      jobId: "job-fail",
      status: "pending",
      importId: "imp-1",
    });
    fetchImportJobStatus.mockResolvedValueOnce({
      jobId: "job-fail",
      status: "failed",
      importId: "imp-1",
      error: "Import failed.",
      result: null,
    });
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();

    selectFile();
    fireEvent.click(screen.getByRole("button", { name: "Validate file" }));
    expect(await screen.findByText("To create")).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/Dry run/));
    fireEvent.click(screen.getByRole("button", { name: /^Commit import \(1 attendee\)$/ }));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Import failed/);
    });
    expect(screen.queryByText("Import complete")).toBeNull();
  });

  it("toasts a 408 timeout when the job stays pending across the poll budget", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    previewImport.mockResolvedValueOnce(samplePreview());
    commitImport.mockResolvedValueOnce({
      jobId: "job-stuck",
      status: "pending",
      importId: "imp-1",
    });
    // Budget exhaustion is covered in waitForImportJobResult unit tests; here we only
    // assert ImportPage surfaces the soft 408 as a toast (not a connection banner).
    vi.mocked(waitForImportJobResult).mockRejectedValueOnce(
      new ApiError(
        408,
        "Import is still running. Check history later or keep the worker running.",
      ),
    );
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();

    selectFile();
    fireEvent.click(screen.getByRole("button", { name: "Validate file" }));
    expect(await screen.findByText("To create")).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/Dry run/));
    fireEvent.click(screen.getByRole("button", { name: /^Commit import \(1 attendee\)$/ }));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/still running/i);
    });
    expect(screen.queryByText("Import complete")).toBeNull();
  });

  it("swallows AbortError when the page unmounts mid-poll without toasting", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    previewImport.mockResolvedValueOnce(samplePreview());
    commitImport.mockResolvedValueOnce({
      jobId: "job-leave",
      status: "pending",
      importId: "imp-1",
    });
    fetchImportJobStatus.mockImplementation(
      (_eventId: string, _jobId: string, signal?: AbortSignal) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true },
          );
        }),
    );
    const view = renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();

    selectFile();
    fireEvent.click(screen.getByRole("button", { name: "Validate file" }));
    expect(await screen.findByText("To create")).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/Dry run/));
    fireEvent.click(screen.getByRole("button", { name: /^Commit import \(1 attendee\)$/ }));

    await waitFor(() => {
      expect(fetchImportJobStatus).toHaveBeenCalled();
    });

    expect(screen.queryByTestId("at-toast")).toBeNull();
    view.unmount();

    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.queryByTestId("at-toast")).toBeNull();
    expect(screen.queryByText("Import complete")).toBeNull();
  });

  it("ignores a cancelled file picker and resets to the upload step when a new file is chosen after preview", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    previewImport.mockResolvedValueOnce(samplePreview());
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();

    // Cancelling the native file picker fires a change event with an empty FileList.
    fireEvent.change(screen.getByLabelText("File (.csv or .xlsx)"), { target: { files: [] } });
    expect((screen.getByRole("button", { name: "Validate file" }) as HTMLButtonElement).disabled).toBe(true);

    selectFile();
    fireEvent.click(screen.getByRole("button", { name: "Validate file" }));
    expect(await screen.findByText("To create")).toBeTruthy();

    // Choosing a different file after previewing sends the flow back to "upload".
    selectFile();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Validate file" })).toBeTruthy();
      expect(screen.queryByText("To create")).toBeNull();
    });
  });
});

describe("ImportPage dropzone (#358 Phase A)", () => {
  it("accepts a dropped .csv exactly like the file picker and shows the file chip", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();

    const dropzone = screen.getByRole("button", { name: "Upload a CSV or XLSX file" });
    const file = new File(["a,b\n1,2"], "dropped.csv", { type: "text/csv" });
    fireEvent.drop(dropzone, { dataTransfer: { files: [file] } });

    expect(screen.getByText("dropped.csv")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove file" })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Validate file" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("keeps the proxied file input out of the tab order — the dropzone button is the keyboard path (Codex review)", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();

    const fileInput = screen.getByLabelText("File (.csv or .xlsx)") as HTMLInputElement;
    expect(fileInput.tabIndex).toBe(-1);
  });

  it("opens the file picker with Enter or Space on the focused dropzone, but not other keys", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();

    const clickSpy = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
    try {
      const dropzone = screen.getByRole("button", { name: "Upload a CSV or XLSX file" });

      fireEvent.keyDown(dropzone, { key: "a" });
      expect(clickSpy).not.toHaveBeenCalled();

      fireEvent.keyDown(dropzone, { key: "Enter" });
      expect(clickSpy).toHaveBeenCalledTimes(1);

      fireEvent.keyDown(dropzone, { key: " " });
      expect(clickSpy).toHaveBeenCalledTimes(2);
    } finally {
      clickSpy.mockRestore();
    }
  });

  it("highlights the dropzone while a file is dragged over it, and clears on drag leave", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();

    const dropzone = screen.getByRole("button", { name: "Upload a CSV or XLSX file" });
    expect(dropzone.className).not.toContain("import-dropzone--over");

    fireEvent.dragOver(dropzone);
    expect(dropzone.className).toContain("import-dropzone--over");

    fireEvent.dragLeave(dropzone);
    expect(dropzone.className).not.toContain("import-dropzone--over");
  });

  it("rejects a dropped file with an unsupported extension via a toast", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();

    const dropzone = screen.getByRole("button", { name: "Upload a CSV or XLSX file" });
    const file = new File(["%PDF"], "attendees.pdf", { type: "application/pdf" });
    fireEvent.drop(dropzone, { dataTransfer: { files: [file] } });

    expect(screen.getByTestId("at-toast").textContent).toContain("Only .csv or .xlsx files");
    expect(screen.queryByRole("button", { name: "Remove file" })).toBeNull();
    expect((screen.getByRole("button", { name: "Validate file" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("tells the operator to save a file the server cannot read as text again as CSV UTF-8", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    previewImport.mockRejectedValueOnce(new ApiError(400, "unsupported file encoding", "unsupported file encoding"));
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();

    selectFile();
    fireEvent.click(screen.getByRole("button", { name: "Validate file" }));

    expect((await screen.findByTestId("at-toast")).textContent).toContain("Save it again as CSV UTF-8");
    expect(screen.queryByText("To create")).toBeNull();
  });

  it("removing the picked file via the chip brings the dropzone back and clears any preview", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    previewImport.mockResolvedValueOnce(samplePreview());
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();

    selectFile();
    fireEvent.click(screen.getByRole("button", { name: "Validate file" }));
    expect(await screen.findByText("To create")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Remove file" }));

    expect(screen.getByRole("button", { name: "Upload a CSV or XLSX file" })).toBeTruthy();
    expect(screen.queryByText("To create")).toBeNull();
    expect((screen.getByRole("button", { name: "Validate file" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("clears the native file input when the file is removed, so Browse-ing the same file again re-fires the picker (CodeRabbit review)", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();

    selectFile();
    const fileInput = screen.getByLabelText("File (.csv or .xlsx)") as HTMLInputElement;
    // jsdom doesn't emulate the browser's fake-path auto-value on a real file pick, so assert
    // the underlying reset the fix relies on: the native input's value setter is invoked with
    // "" when the file is removed (real browsers require this to re-fire onChange for the same
    // file next time).
    const valueSetter = vi.spyOn(fileInput, "value", "set");

    fireEvent.click(screen.getByRole("button", { name: "Remove file" }));

    expect(valueSetter).toHaveBeenCalledWith("");
  });
});

describe("ImportPage history + done screen (#358 Phase C)", () => {
  it("renders the import history card with recent commits", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    fetchImportHistory.mockResolvedValue([
      {
        id: "log-1",
        created_at: "2026-06-07T10:00:00.000Z",
        filename: "attendees_final.csv",
        created: 312,
        updated: 171,
        skipped: 4,
        status: "succeeded",
        error: null,
      },
    ]);
    renderPage();

    expect(await screen.findByText("Import history")).toBeTruthy();
    expect(await screen.findByText("attendees_final.csv")).toBeTruthy();
    expect(screen.getByText("312")).toBeTruthy();
    expect(screen.getByText("171")).toBeTruthy();
  });

  it("shows the time of an import on the event's clock, and names the zone it was queued from in the tooltip when one was stored", async () => {
    setPreferredLocale("en-GB");
    try {
      fetchEventCustomFields.mockResolvedValue([]);
      const entry = (id: string, filename: string, clientTimezone: string | null) => ({
        id,
        created_at: "2026-06-07T10:00:00.000Z",
        filename,
        created: 1,
        updated: 0,
        skipped: 0,
        status: "succeeded" as const,
        error: null,
        client_timezone: clientTimezone,
      });
      fetchImportHistory.mockResolvedValue([entry("log-2", "kolkata.csv", "Asia/Kolkata"), entry("log-3", "unzoned.csv", null)]);
      renderPage();

      expect(await screen.findByText("unzoned.csv")).toBeTruthy();
      // The event is in Warsaw (UTC+2 in June): 10:00 UTC is 12:00 there, whatever zone the import was queued from.
      const timeOf = (filename: string) => screen.getByText(filename).closest("tr")?.querySelector(".import-history__date time");
      expect(timeOf("kolkata.csv")?.textContent).toBe("07 Jun 2026, 12:00 UTC+2");
      expect(timeOf("unzoned.csv")?.textContent).toBe("07 Jun 2026, 12:00 UTC+2");
      expect(timeOf("kolkata.csv")?.getAttribute("title")).toContain("Asia/Kolkata, UTC+5:30");
      expect(timeOf("unzoned.csv")?.getAttribute("title")).toBe("07 Jun 2026, 10:00 UTC");
    } finally {
      setPreferredLocale(null);
    }
  });

  it("shows an empty state when there are no imports yet", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    renderPage();
    expect(await screen.findByText("No imports yet")).toBeTruthy();
  });

  it("shows an inline error with Retry when history fails to load, and retries", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    fetchImportHistory.mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce([]);
    renderPage();

    expect(await screen.findByText("Could not load import history.")).toBeTruthy();
    expect(screen.getByText("Could not load import history.").closest("[role='alert']")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No imports yet")).toBeTruthy();
  });

  it("keeps the error on screen with a busy Retry until the answer is in, instead of replacing it with a loading line", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    fetchImportHistory.mockRejectedValueOnce(new Error("boom"));
    renderPage();

    expect(await screen.findByText("Could not load import history.")).toBeTruthy();

    let resolveRetry!: (items: unknown) => void;
    fetchImportHistory.mockImplementationOnce(
      () => new Promise((resolve) => { resolveRetry = resolve; }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(screen.getByText("Could not load import history.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" }).getAttribute("aria-busy")).toBe("true");
    expect(screen.queryByText("Loading…")).toBeNull();

    await act(async () => {
      resolveRetry([]);
    });
    expect(await screen.findByText("No imports yet")).toBeTruthy();
    expect(screen.queryByText("Could not load import history.")).toBeNull();
  });

  it("shows the mockup done screen after commit and 'Import another file' resets the flow", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    previewImport.mockResolvedValueOnce(samplePreview());
    mockQueuedCommitSuccess({
      importId: "imp-1",
      toCreate: 1,
      toUpdate: 0,
      toSkip: 0,
      created: 1,
      updated: 0,
      skipped: [],
      invalidRows: [],
      invalidCount: 0,
    });
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();

    selectFile();
    fireEvent.click(screen.getByRole("button", { name: "Validate file" }));
    expect(await screen.findByText("To create")).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/Dry run/));
    fireEvent.click(screen.getByRole("button", { name: /^Commit import \(1 attendee\)$/ }));

    expect(await screen.findByText("Import complete")).toBeTruthy();
    expect(screen.getByText(/1 attendee created · 0 updated · 0 skipped/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "View attendees" })).toBeTruthy();
    // History refreshes after a successful commit (initial load + post-commit) — the
    // historyToken-keyed effect that triggers the second fetch runs in the same commit as the
    // "Import complete" text, but isn't guaranteed to have flushed by the time findByText's own
    // MutationObserver-driven resolution hands control back here, so this needs its own wait
    // rather than asserting synchronously right after (flaky under CI's parallel test load).
    await waitFor(() => {
      expect(fetchImportHistory).toHaveBeenCalledTimes(2);
    });

    fireEvent.click(screen.getByRole("button", { name: "Import another file" }));
    expect(await screen.findByRole("button", { name: "Upload a CSV or XLSX file" })).toBeTruthy();
    expect((screen.getByLabelText(/Dry run/) as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByText("Import complete")).toBeNull();
  });

  it("notes the true total on the done screen when the server capped commit's skipped/invalid row detail (CodeRabbit review)", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    previewImport.mockResolvedValueOnce(samplePreview());
    mockQueuedCommitSuccess({
      importId: "imp-1",
      toCreate: 0,
      toUpdate: 0,
      toSkip: 5,
      created: 0,
      updated: 0,
      skipped: [{ email: "existing@example.com", reason: "Attendee already exists" }],
      invalidRows: [{ rowIndex: 1, reason: "Missing email" }],
      invalidCount: 5,
    });
    renderPage();
    expect(await screen.findByRole("button", { name: "Validate file" })).toBeTruthy();

    selectFile();
    fireEvent.click(screen.getByRole("button", { name: "Validate file" }));
    expect(await screen.findByText("To create")).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/Dry run/));
    fireEvent.click(screen.getByRole("button", { name: /^Commit import \(1 attendee\)$/ }));

    expect(await screen.findByText("Import complete")).toBeTruthy();
    expect(screen.getByText("Skipped rows (showing first 1 of 5)")).toBeTruthy();
    expect(screen.getByText("Invalid rows (showing first 1 of 5)")).toBeTruthy();
  });

  it("starts again with the placeholder when navigating directly from one event's import page to another, so the previous event's history can't flash under the new event's timezone (CodeRabbit review)", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    fetchImportHistory.mockResolvedValueOnce([
      {
        id: "log-evt1",
        created_at: "2026-06-01T10:00:00.000Z",
        filename: "evt1.csv",
        created: 5,
        updated: 1,
        skipped: 0,
        status: "succeeded",
        error: null,
      },
    ]);
    let resolveSecond!: (items: unknown) => void;
    const secondFetch = new Promise((resolve) => {
      resolveSecond = resolve;
    });
    fetchImportHistory.mockImplementationOnce(() => secondFetch);

    const router = createMemoryRouter(
      [{ path: "/admin/events/:eventId/attendees/import", element: <ImportPage /> }],
      { initialEntries: ["/admin/events/evt-1/attendees/import"], initialIndex: 0 },
    );
    renderWithToast(<RouterProvider router={router} />);

    expect(await screen.findByText("evt1.csv")).toBeTruthy();

    // The placeholder is only drawn once the fetch has stayed pending past its 200ms grace window (avoids flashing it
    // for a near-instant response): fake timers must be installed before the navigation so the gate's timer is one of ours.
    vi.useFakeTimers();
    try {
      await act(async () => {
        await router.navigate("/admin/events/evt-2/attendees/import");
      });

      expect(screen.queryByText("evt1.csv")).toBeNull();

      act(() => {
        vi.advanceTimersByTime(200);
      });
      const placeholder = screen.getByRole("status", { name: "Loading import history" });
      expect(placeholder.classList.contains("at-loading-hold")).toBe(false);
    } finally {
      vi.useRealTimers();
    }

    await act(async () => {
      resolveSecond([
        {
          id: "log-evt2",
          created_at: "2026-06-02T10:00:00.000Z",
          filename: "evt2.csv",
          created: 2,
          updated: 0,
          skipped: 0,
        },
      ]);
    });

    expect(await screen.findByText("evt2.csv")).toBeTruthy();
  });
});

describe("ImportPage dry-run reflex guard (code review)", () => {
  it("re-arms Dry run on every fresh validate, even if it was already switched off beforehand", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    previewImport.mockResolvedValueOnce(samplePreview());
    renderPage();
    await screen.findByRole("button", { name: "Validate file" });

    selectFile();
    // Flip Dry run off BEFORE validating — this must not count as "reviewed the summary".
    fireEvent.click(screen.getByLabelText(/Dry run/));
    expect((screen.getByLabelText(/Dry run/) as HTMLInputElement).checked).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Validate file" }));
    await screen.findByText("To create");

    // The switch is forced back to safe, and Commit stays disabled until it's turned off again.
    expect((screen.getByLabelText(/Dry run/) as HTMLInputElement).checked).toBe(true);
    const commitBtn = screen.getByRole("button", { name: /^Commit import \(1 attendee\)$/ }) as HTMLButtonElement;
    expect(commitBtn.disabled).toBe(true);
  });

  it("re-arms Dry run on Re-validate too, not just the first Validate file click", async () => {
    fetchEventCustomFields.mockResolvedValue([]);
    previewImport.mockResolvedValue(samplePreview());
    renderPage();
    await screen.findByRole("button", { name: "Validate file" });

    selectFile();
    fireEvent.click(screen.getByRole("button", { name: "Validate file" }));
    await screen.findByText("To create");

    fireEvent.click(screen.getByLabelText(/Dry run/));
    expect((screen.getByLabelText(/Dry run/) as HTMLInputElement).checked).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Re-validate" }));
    await waitFor(() => expect(previewImport).toHaveBeenCalledTimes(2));

    expect((screen.getByLabelText(/Dry run/) as HTMLInputElement).checked).toBe(true);
  });
});
