// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrandingSettingsPanel } from "../../src/settings/BrandingSettingsPanel.js";
import { advanceTimers, hangUntilAborted, isOff, renderWithToast } from "../test-utils.js";
import { describePanelLoading } from "./panel-loading.js";

vi.mock("../../src/api/client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/api/client.js")>();
  return {
    ...actual,
    fetchOrgBranding: vi.fn(),
    patchOrgBranding: vi.fn(),
    fetchStaffTheme: vi.fn(),
    saveStaffTheme: vi.fn(),
    uploadFile: vi.fn(),
    deleteUploadedFile: vi.fn(),
  };
});

vi.mock("../../src/components/crop/CropImageModal.js", () => ({
  CropImageModal: ({
    open,
    onApply,
    onCancel,
  }: {
    open: boolean;
    onApply: (
      blob: Blob,
      meta: { crop: { unit: "%"; x: number; y: number; width: number; height: number }; zoom: number },
    ) => void | Promise<void>;
    onCancel: () => void;
  }) =>
    open ? (
      <div role="dialog" aria-label="Adjust image">
        <button
          type="button"
          onClick={() =>
            void onApply(new Blob(["x"], { type: "image/png" }), {
              crop: { unit: "%", x: 4, y: 4, width: 92, height: 92 },
              zoom: 1,
            })
          }
        >
          Apply changes
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    ) : null,
}));

// The modal owns its own dropzone/upload/FontFace-preview behavior, covered by its own
// dedicated FontFamilyModal.test.tsx - stubbed here so this file only exercises how the panel
// wires the modal's result into the theme draft, not the modal's own internals.
vi.mock("../../src/settings/FontFamilyModal.js", () => ({
  styleLabel: (weight: number, style: string) => `${weight}${style === "italic" ? " italic" : ""}`,
  FontFamilyModal: ({
    open,
    onSaved,
    initialFamily,
  }: {
    open: boolean;
    onSaved: (result: { familyName: string; variants: Array<{ weight: number; style: string; url: string }> }) => void;
    initialFamily?: { name: string; variants: Array<{ weight: number; style: string; url: string }> } | null;
  }) =>
    open ? (
      <div>
        mock-font-family-modal
        {initialFamily && <div>editing: {initialFamily.name}</div>}
        <button
          type="button"
          onClick={() =>
            onSaved({
              familyName: initialFamily?.name ?? "Acme Sans",
              variants: initialFamily?.variants ?? [
                { weight: 400, style: "normal", url: "/uploads/default/theme/abc123.woff2" },
              ],
            })
          }
        >
          mock-save-family
        </button>
        {initialFamily && (
          <button
            type="button"
            onClick={() => onSaved({ familyName: `${initialFamily.name} Renamed`, variants: initialFamily.variants })}
          >
            mock-save-family-renamed
          </button>
        )}
        {initialFamily && (
          <button
            type="button"
            onClick={() =>
              onSaved({
                familyName: initialFamily.name,
                variants: [{ weight: 400, style: "normal", url: "/uploads/default/theme/replaced.woff2" }],
              })
            }
          >
            mock-save-family-replaced-url
          </button>
        )}
        <button
          type="button"
          onClick={() =>
            onSaved({
              familyName: "Https Only",
              variants: [{ weight: 400, style: "normal", url: "https://cdn.example.com/font.woff2" }],
            })
          }
        >
          mock-save-family-https
        </button>
      </div>
    ) : null,
}));

import {
  ApiError,
  deleteUploadedFile,
  fetchOrgBranding,
  fetchStaffTheme,
  patchOrgBranding,
  saveStaffTheme,
  uploadFile,
} from "../../src/api/client.js";
import type { ThemeResponse } from "../../src/api/types.js";

const mockFetchOrg = vi.mocked(fetchOrgBranding);
const mockPatchOrg = vi.mocked(patchOrgBranding);
const mockFetchTheme = vi.mocked(fetchStaffTheme);
const mockSaveTheme = vi.mocked(saveStaffTheme);
const mockUploadFile = vi.mocked(uploadFile);
const mockDeleteUploadedFile = vi.mocked(deleteUploadedFile);

function isDisabled(el: HTMLElement): boolean {
  return (el as HTMLInputElement | HTMLButtonElement).disabled;
}

/** The shared font library tile-grid (Admin panel's font, and the only upload/edit/remove entry
 * point) - scoped so its tiles' own text ("Acme Sans", button names, etc.) doesn't collide with
 * unrelated page text. */
function adminFontPicker(): HTMLElement {
  return document.querySelector('[aria-labelledby="branding-font-label"]') as HTMLElement;
}

/** Clicks a font family's Remove button in the library grid, then confirms the removal in the
 * follow-up dialog. */
function removeFamily(name: string): void {
  fireEvent.click(within(adminFontPicker()).getByRole("button", { name: `Remove ${name}` }));
  fireEvent.click(screen.getByRole("button", { name: "Remove", exact: true }));
}

/** Uploads and saves a new custom font family via the mocked FontFamilyModal's default
 * "Acme Sans" result, waiting for it to land in the library tile-grid - shared setup for the
 * provisional-upload cleanup tests below. */
async function uploadAcmeSansFamily(): Promise<void> {
  fireEvent.click(within(adminFontPicker()).getByRole("button", { name: /^Custom font/ }));
  fireEvent.click(screen.getByText("mock-save-family"));
  await waitFor(() => {
    expect(within(adminFontPicker()).getByText("Acme Sans")).toBeTruthy();
  });
}

/** The "Font by surface" row controls are SearchableSelects, not tile-grids. Admin panel's is a
 * second control over the same font_family_name field the tile-grid above already drives (so the
 * two always agree); Ticket page's current value is unset ("Same as Admin panel") whenever
 * ticket_font_family_name hasn't been explicitly overridden, even while the resolved font it falls
 * back to changes live with the Admin panel's own pick. */
function adminFontTrigger(): HTMLElement {
  return screen.getByRole("button", { name: /^Admin panel font,/ });
}
function ticketFontTrigger(): HTMLElement {
  return screen.getByRole("button", { name: /^Ticket page font,/ });
}

/** Reads the current pick off the trigger's own accessible name ("<label>, <value>") - the same
 * thing a screen reader (and these tests) actually observe. Both selects resolve their unset/
 * default state to a real, reserved option id (DEFAULT_BRANDING_FONT_FAMILY_NAME for Admin panel,
 * ":same-as-admin" for Ticket page) rather than a falsy value, so the accessible name always shows
 * the matching label instead of falling back to "none selected". */
function adminFontValue(): string {
  return adminFontTrigger().getAttribute("aria-label")!.replace(/^Admin panel font, /, "");
}
function ticketFontValue(): string {
  return ticketFontTrigger().getAttribute("aria-label")!.replace(/^Ticket page font, /, "");
}

function registrationFontTrigger(): HTMLElement {
  return screen.getByRole("button", { name: /^Registration form font,/ });
}
function registrationFontValue(): string {
  return registrationFontTrigger().getAttribute("aria-label")!.replace(/^Registration form font, /, "");
}
function pickRegistrationFont(label: string): void {
  fireEvent.click(registrationFontTrigger());
  fireEvent.click(screen.getByRole("button", { name: label }));
}

function pickAdminFont(label: string): void {
  fireEvent.click(adminFontTrigger());
  fireEvent.click(screen.getByRole("button", { name: label }));
}
function pickTicketFont(label: string): void {
  fireEvent.click(ticketFontTrigger());
  fireEvent.click(screen.getByRole("button", { name: label }));
}

/** The colour pill triggers sit next to the font selects in the same Theme-by-surface row - same
 * "<label>, <value>" accessible-name shape as the font triggers above, and same reason: Ticket
 * page resolves its unset state to a real label ("Same as Admin panel") rather than a falsy
 * value. Admin panel's own trigger always shows the actual colour name (e.g. "Admitto blue"),
 * matching how its font trigger always shows "Admitto Sans" rather than a generic placeholder. */
function adminColorTrigger(): HTMLElement {
  return screen.getByRole("button", { name: /^Admin panel colour,/ });
}
function ticketColorTrigger(): HTMLElement {
  return screen.getByRole("button", { name: /^Ticket page colour,/ });
}
function registrationColorTrigger(): HTMLElement {
  return screen.getByRole("button", { name: /^Registration form colour,/ });
}
function registrationColorValue(): string {
  return registrationColorTrigger().getAttribute("aria-label")!.replace(/^Registration form colour, /, "");
}
function pickRegistrationColor(label: string): void {
  fireEvent.click(registrationColorTrigger());
  fireEvent.click(screen.getByRole("button", { name: label }));
}
/** The colour of the dot on a colour control's trigger (what the surface resolves to). */
function triggerDotColor(trigger: HTMLElement): string {
  return (trigger.querySelector(".color-surface-control__dot") as HTMLElement).style.background;
}
function adminColorValue(): string {
  return adminColorTrigger().getAttribute("aria-label")!.replace(/^Admin panel colour, /, "");
}
function ticketColorValue(): string {
  return ticketColorTrigger().getAttribute("aria-label")!.replace(/^Ticket page colour, /, "");
}
function pickAdminColor(label: string): void {
  fireEvent.click(adminColorTrigger());
  fireEvent.click(screen.getByRole("button", { name: label }));
}
function pickTicketColor(label: string): void {
  fireEvent.click(ticketColorTrigger());
  fireEvent.click(screen.getByRole("button", { name: label }));
}

const defaultOrg = {
  org_name: "Acme Corp",
  logo_url: null as string | null,
  logo_original_url: null as string | null,
  logo_crop: null as null,
  guest_footer: { text: null as string | null, powered_by: true },
};
const defaultTheme = { theme: {} };

/** Seeds one saved custom family ("Acme Sans", single 400-weight variant), active for
 * Admin panel - the fixture most font-picker tests below start from. */
const ACME_SANS_THEME: ThemeResponse["theme"] = {
  font_family_name: "Acme Sans",
  custom_font_families: [
    { name: "Acme Sans", variants: [{ weight: 400, style: "normal", url: "/uploads/default/theme/a.woff2" }] },
  ],
};

/** Mocks a loaded org + theme and renders the panel, waiting for it to settle. Shared setup for
 * the many tests below that only differ in the theme fields they seed. */
async function renderWithTheme(theme: ThemeResponse["theme"] = {}): Promise<void> {
  mockFetchOrg.mockResolvedValueOnce(defaultOrg);
  mockFetchTheme.mockResolvedValueOnce({ theme });
  renderWithToast(<BrandingSettingsPanel />);
  await screen.findByLabelText("Organisation name");
}

beforeEach(() => {
  // jsdom implements neither the FontFace constructor nor document.fonts (the CSS Font Loading
  // API) - both are stubbed here for the panel's own "preview every saved custom family" effect
  // (independent of FontFamilyModal, which is mocked out above and would otherwise be the only
  // thing needing this in this file).
  class FakeFontFace {
    constructor(
      public family: string,
      public source: unknown,
      public descriptors?: { weight?: string; style?: string },
    ) {}
    async load() {
      return this;
    }
  }
  vi.stubGlobal("FontFace", FakeFontFace);
  Object.defineProperty(document, "fonts", {
    value: { add: vi.fn(), delete: vi.fn() },
    configurable: true,
  });
});

afterEach(() => {
  cleanup();
  // resetAllMocks, not clearAllMocks - the latter doesn't clear queued mockResolvedValueOnce/
  // mockRejectedValueOnce chains, so a test whose own queued value goes unconsumed silently leaks
  // it into the next test that calls the same mock (see reference_vitest4_node24_gotchas).
  vi.resetAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, "fonts");
});

describePanelLoading({
  label: "Loading branding settings",
  errorTitle: "Could not load branding settings",
  render: () => renderWithToast(<BrandingSettingsPanel />),
  hang: () => {
    mockFetchOrg.mockImplementationOnce(hangUntilAborted);
    mockFetchTheme.mockImplementationOnce(hangUntilAborted);
  },
});

describe("BrandingSettingsPanel - loading and errors", () => {
  it("shows an operator-safe error with Retry when loading fails, without a toast", async () => {
    mockFetchOrg.mockRejectedValueOnce(new ApiError(500, "secret_internal"));
    mockFetchTheme.mockResolvedValueOnce(defaultTheme);
    renderWithToast(<BrandingSettingsPanel />);
    await screen.findByRole("button", { name: "Retry" });
    expect(screen.getByText("Could not load branding settings")).toBeTruthy();
    expect(screen.getByText("Could not load branding settings.")).toBeTruthy();
    expect(screen.queryByText("secret_internal")).toBeNull();
    expect(screen.queryByTestId("at-toast")).toBeNull();
  });

  it("keeps the error and a busy Retry on screen while it loads again, then shows the form", async () => {
    mockFetchOrg.mockRejectedValueOnce(new ApiError(500, "secret_internal"));
    mockFetchTheme.mockResolvedValueOnce(defaultTheme);
    renderWithToast(<BrandingSettingsPanel />);
    const retry = await screen.findByRole("button", { name: "Retry" });
    let resolveOrg: (value: typeof defaultOrg) => void = () => {};
    mockFetchOrg.mockReturnValueOnce(new Promise((resolve) => (resolveOrg = resolve)));
    mockFetchTheme.mockResolvedValueOnce(defaultTheme);
    fireEvent.click(retry);
    await waitFor(() => expect(screen.getByRole("button", { name: "Retry" }).getAttribute("aria-busy")).toBe("true"));
    expect(screen.getByText("Could not load branding settings")).toBeTruthy();
    expect(screen.queryByLabelText("Loading branding settings")).toBeNull();
    await act(async () => resolveOrg(defaultOrg));
    expect(await screen.findByLabelText("Organisation name")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("recovers on Retry", async () => {
    mockFetchOrg.mockRejectedValueOnce(new Error("network"));
    mockFetchTheme.mockResolvedValueOnce(defaultTheme);
    renderWithToast(<BrandingSettingsPanel />);
    await screen.findByRole("button", { name: "Retry" });

    mockFetchOrg.mockResolvedValueOnce(defaultOrg);
    mockFetchTheme.mockResolvedValueOnce(defaultTheme);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByLabelText("Organisation name")).toHaveProperty("value", "Acme Corp");
  });

  it("ignores a load that resolves after the component has already unmounted", async () => {
    let resolveOrg!: (v: typeof defaultOrg) => void;
    mockFetchOrg.mockImplementationOnce(() => new Promise((resolve) => (resolveOrg = resolve)));
    mockFetchTheme.mockResolvedValueOnce(defaultTheme);
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { unmount } = renderWithToast(<BrandingSettingsPanel />);

    unmount();
    // Resolving after unmount races the abort guard - a broken one would surface as React's
    // "state update on an unmounted component" console.error.
    resolveOrg(defaultOrg);
    await new Promise((r) => setTimeout(r, 0));

    expect(consoleErrorSpy).not.toHaveBeenCalled();
    consoleErrorSpy.mockRestore();
  });

  it("ignores a load that rejects after the component has already unmounted", async () => {
    let rejectOrg!: (err: Error) => void;
    mockFetchOrg.mockImplementationOnce(() => new Promise((_, reject) => (rejectOrg = reject)));
    mockFetchTheme.mockResolvedValueOnce(defaultTheme);
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { unmount } = renderWithToast(<BrandingSettingsPanel />);

    unmount();
    rejectOrg(new Error("network"));
    await new Promise((r) => setTimeout(r, 0));

    expect(consoleErrorSpy).not.toHaveBeenCalled();
    consoleErrorSpy.mockRestore();
  });
});

describe("BrandingSettingsPanel - organisation fields", () => {
  it("loads and displays the saved organisation name and logo preview", async () => {
    mockFetchOrg.mockResolvedValueOnce({
      org_name: "Acme Corp",
      logo_url: "https://cdn.example.com/logo.png",
      logo_original_url: null,
      logo_crop: null,
      guest_footer: { text: null, powered_by: true },
    });
    mockFetchTheme.mockResolvedValueOnce(defaultTheme);
    renderWithToast(<BrandingSettingsPanel />);
    await waitFor(() => {
      expect(screen.getByLabelText("Organisation name")).toHaveProperty("value", "Acme Corp");
    });
    expect(screen.getByAltText(/organisation logo preview/i)).toBeTruthy();
  });

  it("treats a missing organisation name from the server as empty instead of crashing", async () => {
    mockFetchOrg.mockResolvedValueOnce({ org_name: undefined, logo_url: "" } as unknown as typeof defaultOrg);
    mockFetchTheme.mockResolvedValueOnce(defaultTheme);
    renderWithToast(<BrandingSettingsPanel />);
    const nameInput = await screen.findByLabelText("Organisation name");
    expect(nameInput).toHaveProperty("value", "");
    // Save is disabled on a clean load - dirty the field (still empty once trimmed) so it
    // becomes clickable, matching "blocks save with an empty organisation name" below.
    fireEvent.change(nameInput, { target: { value: "  " } });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(screen.getByText("Organisation name is required.")).toBeTruthy();
    });
  });

  it("blocks save with an empty organisation name, without calling either API", async () => {
    await renderWithTheme();
    fireEvent.change(screen.getByLabelText("Organisation name"), { target: { value: "  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(screen.getByText("Organisation name is required.")).toBeTruthy();
    });
    expect(mockPatchOrg).not.toHaveBeenCalled();
    expect(mockSaveTheme).not.toHaveBeenCalled();
  });

  it("blocks save with a non-HTTPS logo URL, without calling either API", async () => {
    await renderWithTheme();
    fireEvent.click(screen.getByRole("button", { name: "Use a web link instead" }));
    fireEvent.change(screen.getByLabelText("Web link to your logo (must start with https://)"), {
      target: { value: "http://insecure.example.com/logo.png" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Logo must be a valid HTTPS URL/);
    });
    expect(mockPatchOrg).not.toHaveBeenCalled();
    expect(mockSaveTheme).not.toHaveBeenCalled();
  });

  it("disables Save and Reset while a logo upload is in flight", async () => {
    mockFetchOrg.mockResolvedValueOnce(defaultOrg);
    mockFetchTheme.mockResolvedValueOnce(defaultTheme);
    let resolveOriginal!: (result: { url: string }) => void;
    mockUploadFile
      .mockReturnValueOnce(new Promise((resolve) => (resolveOriginal = resolve)))
      .mockResolvedValueOnce({ url: "/uploads/default/logo.png" });
    renderWithToast(<BrandingSettingsPanel />);
    const nameInput = await screen.findByLabelText("Organisation name");
    // Something to save, so that only the upload keeps Save and Reset off.
    fireEvent.change(nameInput, { target: { value: "Acme Events" } });
    expect(isOff(screen.getByRole("button", { name: "Save" }))).toBe(false);

    const [logoInput] = document.querySelectorAll(".logo-upload__file-input");
    fireEvent.change(logoInput!, {
      target: { files: [new File(["x"], "logo.png", { type: "image/png" })] },
    });

    await waitFor(() => {
      expect(isOff(screen.getByRole("button", { name: "Save" }))).toBe(true);
    });
    expect(isOff(screen.getByRole("button", { name: "Reset to saved" }))).toBe(true);

    resolveOriginal({ url: "/uploads/default/logo-original.png" });
    fireEvent.click(await screen.findByRole("button", { name: "Apply changes" }));
    await waitFor(() => {
      expect(isOff(screen.getByRole("button", { name: "Save" }))).toBe(false);
    });
  });

  it("gives Save and Reset back when the logo is removed while a replacement file goes up", async () => {
    mockFetchOrg.mockResolvedValueOnce({ ...defaultOrg, logo_url: "https://cdn.example.com/logo.png" });
    mockFetchTheme.mockResolvedValueOnce(defaultTheme);
    let resolveOriginal!: (result: { url: string }) => void;
    mockUploadFile.mockReturnValueOnce(new Promise((resolve) => (resolveOriginal = resolve)));
    renderWithToast(<BrandingSettingsPanel />);
    fireEvent.change(await screen.findByLabelText("Organisation name"), { target: { value: "Acme Events" } });
    const [logoInput] = document.querySelectorAll(".logo-upload__file-input");
    fireEvent.change(logoInput!, {
      target: { files: [new File(["x"], "logo.png", { type: "image/png" })] },
    });
    await waitFor(() => {
      expect(isOff(screen.getByRole("button", { name: "Save" }))).toBe(true);
    });

    fireEvent.click(screen.getByRole("button", { name: /^Remove .*logo$/i }));
    // The upload Remove dropped answers late: it must not keep Save off for good.
    await act(async () => {
      resolveOriginal({ url: "/uploads/default/logo-original.png" });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(isOff(screen.getByRole("button", { name: "Save" }))).toBe(false);
    expect(isOff(screen.getByRole("button", { name: "Reset to saved" }))).toBe(false);
  });

  it("keeps Save and Reset focusable, but off, while nothing has changed", async () => {
    await renderWithTheme();
    const save = screen.getByRole("button", { name: "Save" });
    const reset = screen.getByRole("button", { name: "Reset to saved" });
    for (const button of [save, reset]) {
      expect(isOff(button)).toBe(true);
      expect((button as HTMLButtonElement).disabled).toBe(false);
    }
  });

  it("keeps Save focusable and busy, with its label, while it saves, and ignores a second click", async () => {
    await renderWithTheme();
    let resolveOrg: (value: typeof defaultOrg) => void = () => {};
    mockPatchOrg.mockReturnValueOnce(new Promise((resolve) => (resolveOrg = resolve)));
    mockSaveTheme.mockResolvedValueOnce({ theme: {} });
    fireEvent.change(screen.getByLabelText("Organisation name"), { target: { value: "Acme Events" } });
    const save = screen.getByRole("button", { name: "Save" });
    save.focus();
    fireEvent.click(save);
    await waitFor(() => expect(save.getAttribute("aria-busy")).toBe("true"));
    expect(save.textContent).toContain("Save");
    expect(screen.queryByText("Saving…")).toBeNull();
    expect((save as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(save);
    expect(mockPatchOrg).toHaveBeenCalledTimes(1);
    await act(async () => resolveOrg({ ...defaultOrg, org_name: "Acme Events" }));
    await waitFor(() => expect(save.getAttribute("aria-busy")).toBeNull());
  });

  it("saves logo_original_url and logo_crop after a cropped upload", async () => {
    mockFetchOrg.mockResolvedValueOnce(defaultOrg);
    mockFetchTheme.mockResolvedValueOnce(defaultTheme);
    mockUploadFile
      .mockResolvedValueOnce({ url: "/uploads/default/logo-original.png" })
      .mockResolvedValueOnce({ url: "/uploads/default/logo.png" });
    mockPatchOrg.mockResolvedValueOnce({
      org_name: "Acme Corp",
      logo_url: "/uploads/default/logo.png",
      logo_original_url: "/uploads/default/logo-original.png",
      logo_crop: { unit: "%", x: 4, y: 4, width: 92, height: 92, zoom: 1 },
      guest_footer: { text: null, powered_by: true },
    });
    mockSaveTheme.mockResolvedValueOnce({ theme: {} });
    renderWithToast(<BrandingSettingsPanel />);
    await screen.findByLabelText("Organisation name");

    const [logoInput] = document.querySelectorAll(".logo-upload__file-input");
    fireEvent.change(logoInput!, {
      target: { files: [new File(["x"], "logo.png", { type: "image/png" })] },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Apply changes" }));
    await screen.findByAltText("Organisation logo preview");

    // The zone tells the panel that the upload is over from a passive effect, one commit after the
    // preview shows, and Save swallows a click until then.
    const save = await screen.findByRole("button", { name: "Save" });
    await waitFor(() => expect(isOff(save)).toBe(false));
    fireEvent.click(save);
    await waitFor(() => {
      expect(mockPatchOrg).toHaveBeenCalledWith(
        expect.objectContaining({
          logo_url: "/uploads/default/logo.png",
          logo_original_url: "/uploads/default/logo-original.png",
          logo_crop: { unit: "%", x: 4, y: 4, width: 92, height: 92, zoom: 1 },
        }),
      );
    });
  });
});

describe("BrandingSettingsPanel - colour palette", () => {
  it("shows the Admitto blue palette swatch active by default", async () => {
    await renderWithTheme();
    fireEvent.click(adminColorTrigger());
    expect(screen.getByRole("button", { name: "Admitto blue" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("selects a different palette colour on click", async () => {
    await renderWithTheme();

    pickAdminColor("Violet");
    expect(adminColorValue()).toBe("Violet");
    expect(screen.getByText(/Unsaved changes/)).toBeTruthy();
  });

  it("keeps the popover open after picking a colour, so trying several stays a single open/close cycle", async () => {
    await renderWithTheme();

    fireEvent.click(adminColorTrigger());
    fireEvent.click(screen.getByRole("button", { name: "Violet" }));
    // Still open - the "Purple" swatch (rendered only while the popover is open) is reachable
    // without reopening the trigger.
    fireEvent.click(screen.getByRole("button", { name: "Purple" }));
    expect(adminColorValue()).toBe("Purple");

    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("button", { name: "Purple" })).toBeNull();
  });

  it("shows the custom hex as the trigger's label when the saved primary isn't in the palette", async () => {
    await renderWithTheme({ primary: "#123456" });
    expect(adminColorValue()).toBe("#123456");
  });

  it("switches to custom mode via the native colour picker", async () => {
    await renderWithTheme();

    fireEvent.click(adminColorTrigger());
    fireEvent.change(screen.getByLabelText("Custom colour picker"), { target: { value: "#abcdef" } });
    expect(adminColorValue()).toBe("#abcdef");
  });

  it("keeps the colour popover open for the press that dismisses the native colour picker, and closes on the next outside press", async () => {
    await renderWithTheme();

    fireEvent.click(adminColorTrigger());
    fireEvent.click(screen.getByLabelText("Custom colour picker"));
    fireEvent.pointerDown(document.body);
    expect(screen.getByLabelText("Custom colour picker")).toBeTruthy();

    fireEvent.pointerDown(document.body);
    expect(screen.queryByLabelText("Custom colour picker")).toBeNull();
  });

  it("closes the colour popover on the first outside press when the native colour picker was never opened", async () => {
    await renderWithTheme();

    fireEvent.click(adminColorTrigger());
    fireEvent.pointerDown(document.body);
    expect(screen.queryByLabelText("Custom colour picker")).toBeNull();
  });

  it("switches Ticket page to its own custom colour via the native colour picker, independent of Admin panel", async () => {
    await renderWithTheme();

    fireEvent.click(ticketColorTrigger());
    fireEvent.change(screen.getByLabelText("Custom colour picker"), { target: { value: "#abcdef" } });
    expect(ticketColorValue()).toBe("#abcdef");
    expect(adminColorValue()).toBe("Admitto blue");
  });

  it("Restore defaults reverts colour and font (all three surfaces) to Admitto's own defaults without touching organisation name/logo", async () => {
    mockFetchOrg.mockResolvedValueOnce({
      org_name: "Acme Corp",
      logo_url: "https://cdn.example.com/logo.png",
      logo_original_url: null,
      logo_crop: null,
      guest_footer: { text: null, powered_by: true },
    });
    mockFetchTheme.mockResolvedValueOnce({
      theme: {
        primary: "#123456",
        ticket_primary: "#ea580c",
        registration_primary: "#16a34a",
        font_family_name: "Old Font",
        ticket_font_family_name: "Manrope",
        registration_font_family_name: "Space Grotesk",
        custom_font_families: [
          { name: "Old Font", variants: [{ weight: 400, style: "normal", url: "/uploads/default/theme/old.woff2" }] },
        ],
      },
    });
    renderWithToast(<BrandingSettingsPanel />);
    await screen.findByLabelText("Organisation name");
    expect(adminColorValue()).toBe("#123456");
    expect(ticketColorValue()).toBe("Orange");
    expect(registrationColorValue()).toBe("Green");
    expect(registrationFontValue()).toBe("Space Grotesk");

    fireEvent.click(screen.getByRole("button", { name: "Restore defaults" }));

    expect(adminColorValue()).toBe("Admitto blue");
    expect(ticketColorValue()).toBe("Same as Admin panel");
    fireEvent.click(adminColorTrigger());
    expect(screen.getByRole("button", { name: "Admitto blue" }).getAttribute("aria-pressed")).toBe("true");
    expect(adminFontValue()).toBe("Admitto Sans");
    expect(ticketFontValue()).toBe("Same as Admin panel");
    expect(registrationColorValue()).toBe("Same as Ticket page");
    expect(registrationFontValue()).toBe("Same as Ticket page");
    expect(screen.getByLabelText("Organisation name")).toHaveProperty("value", "Acme Corp");
    expect(screen.getByAltText(/organisation logo preview/i)).toBeTruthy();
  });

  it("picking a swatch on Ticket page sets its own ticket_primary, independent of Admin panel", async () => {
    mockFetchOrg.mockResolvedValueOnce(defaultOrg);
    mockFetchTheme.mockResolvedValueOnce(defaultTheme);
    mockPatchOrg.mockResolvedValueOnce(defaultOrg);
    mockSaveTheme.mockResolvedValueOnce({ theme: { ticket_primary: "#ea580c" } });
    renderWithToast(<BrandingSettingsPanel />);
    await screen.findByLabelText("Organisation name");

    expect(ticketColorValue()).toBe("Same as Admin panel");
    pickTicketColor("Orange");
    expect(ticketColorValue()).toBe("Orange");
    expect(adminColorValue()).toBe("Admitto blue");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(mockSaveTheme).toHaveBeenCalledWith(expect.objectContaining({ ticket_primary: "#ea580c" }));
    });
  });

  it("picking \"Same as Admin panel\" on Ticket page's colour clears its override", async () => {
    await renderWithTheme({ primary: "#066fd1", ticket_primary: "#ea580c" });
    expect(ticketColorValue()).toBe("Orange");

    fireEvent.click(ticketColorTrigger());
    fireEvent.click(screen.getByRole("button", { name: "Same as Admin panel" }));
    expect(ticketColorValue()).toBe("Same as Admin panel");
  });
});

describe("BrandingSettingsPanel - Registration form row", () => {
  it("is a working row, third of the surfaces, with both controls on and \"Same as Ticket page\" as the default", async () => {
    await renderWithTheme();

    const rows = [...document.querySelectorAll(".theme-surface-rows .settings-row strong")].map((el) => el.textContent);
    expect(rows).toEqual(["Admin panel", "Ticket page", "Registration form"]);
    const icons = [...document.querySelectorAll(".theme-surface-rows .settings-row .identity-row-icon i")].map((el) => el.className);
    expect(icons).toEqual(["ti ti-layout-dashboard", "ti ti-ticket", "ti ti-forms"]);
    expect(registrationColorValue()).toBe("Same as Ticket page");
    expect(registrationFontValue()).toBe("Same as Ticket page");
    expect(isDisabled(registrationColorTrigger())).toBe(false);
    expect(isDisabled(registrationFontTrigger())).toBe(false);
    expect(screen.queryByText("Not available yet")).toBeNull();
  });

  it("shows on its colour dot what it resolves to: its own pick, else the ticket page's, else the admin's", async () => {
    await renderWithTheme({ primary: "#111111", ticket_primary: "#222222", registration_primary: "#333333" });
    expect(triggerDotColor(registrationColorTrigger())).toBe("rgb(51, 51, 51)");
    cleanup();
    await renderWithTheme({ primary: "#111111", ticket_primary: "#222222" });
    expect(triggerDotColor(registrationColorTrigger())).toBe("rgb(34, 34, 34)");
    cleanup();
    await renderWithTheme({ primary: "#111111" });
    expect(triggerDotColor(registrationColorTrigger())).toBe("rgb(17, 17, 17)");
  });

  it("previews the ticket page's colour on its \"Same as Ticket page\" row, not the pick it would replace", async () => {
    await renderWithTheme({ primary: "#111111", ticket_primary: "#222222", registration_primary: "#333333" });

    fireEvent.click(registrationColorTrigger());
    const option = screen.getByRole("button", { name: "Same as Ticket page" });
    expect((option.querySelector(".color-surface-control__dot") as HTMLElement).style.background).toBe("rgb(34, 34, 34)");
    expect(screen.queryByRole("button", { name: "Same as Admin panel" })).toBeNull();
  });

  it("picking a swatch sets its own registration_primary and leaves the other two alone", async () => {
    mockFetchOrg.mockResolvedValueOnce(defaultOrg);
    mockFetchTheme.mockResolvedValueOnce(defaultTheme);
    mockPatchOrg.mockResolvedValueOnce(defaultOrg);
    mockSaveTheme.mockResolvedValueOnce({ theme: { registration_primary: "#16a34a" } });
    renderWithToast(<BrandingSettingsPanel />);
    await screen.findByLabelText("Organisation name");

    pickRegistrationColor("Green");
    expect(registrationColorValue()).toBe("Green");
    expect(adminColorValue()).toBe("Admitto blue");
    expect(ticketColorValue()).toBe("Same as Admin panel");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(mockSaveTheme).toHaveBeenCalledWith({ registration_primary: "#16a34a" });
    });
  });

  it("switches to its own custom colour via the native colour picker, independent of the ticket page", async () => {
    await renderWithTheme({ ticket_primary: "#ea580c" });

    fireEvent.click(registrationColorTrigger());
    fireEvent.change(screen.getByLabelText("Custom colour picker"), { target: { value: "#abcdef" } });
    expect(registrationColorValue()).toBe("#abcdef");
    expect(ticketColorValue()).toBe("Orange");
  });

  it("picking \"Same as Ticket page\" clears its colour override, so it follows the ticket page again", async () => {
    await renderWithTheme({ ticket_primary: "#ea580c", registration_primary: "#16a34a" });
    expect(registrationColorValue()).toBe("Green");

    fireEvent.click(registrationColorTrigger());
    fireEvent.click(screen.getByRole("button", { name: "Same as Ticket page" }));
    expect(registrationColorValue()).toBe("Same as Ticket page");
    expect(triggerDotColor(registrationColorTrigger())).toBe("rgb(234, 88, 12)");
  });

  it("offers the same fonts as the ticket page, led by \"Same as Ticket page\" and without a \"Same as Admin panel\"", async () => {
    await renderWithTheme(ACME_SANS_THEME);

    fireEvent.click(registrationFontTrigger());
    const names = within(document.querySelector(".searchable-select__list") as HTMLElement)
      .getAllByRole("button")
      .map((b) => b.textContent);
    expect(names).toEqual(["Same as Ticket page", "Admitto Sans", "Manrope", "Space Grotesk", "IBM Plex Sans", "Acme Sans"]);
  });

  it("saves the font picked for it as registration_font_family_name, and a built-in or custom family alike", async () => {
    mockFetchOrg.mockResolvedValueOnce(defaultOrg);
    mockFetchTheme.mockResolvedValueOnce({ theme: ACME_SANS_THEME });
    mockPatchOrg.mockResolvedValueOnce(defaultOrg);
    mockSaveTheme.mockResolvedValueOnce({ theme: ACME_SANS_THEME });
    renderWithToast(<BrandingSettingsPanel />);
    await screen.findByLabelText("Organisation name");

    pickRegistrationFont("Acme Sans");
    expect(registrationFontValue()).toBe("Acme Sans");
    expect(ticketFontValue()).toBe("Same as Admin panel");
    pickRegistrationFont("Manrope");
    expect(registrationFontValue()).toBe("Manrope");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(mockSaveTheme).toHaveBeenCalledWith(expect.objectContaining({ registration_font_family_name: "Manrope" }));
    });
    expect(mockSaveTheme.mock.calls[0]![0]).not.toHaveProperty("ticket_font_family_name");
  });

  it("picking \"Same as Ticket page\" clears its font, and \"Admitto Sans\" pins it to the default", async () => {
    await renderWithTheme({ ticket_font_family_name: "Manrope", registration_font_family_name: "Space Grotesk" });
    expect(registrationFontValue()).toBe("Space Grotesk");

    pickRegistrationFont("Admitto Sans");
    expect(registrationFontValue()).toBe("Admitto Sans");
    pickRegistrationFont("Same as Ticket page");
    expect(registrationFontValue()).toBe("Same as Ticket page");
    expect(ticketFontValue()).toBe("Manrope");
  });

  it("falls back to following the ticket page when the family it used is removed, and keeps its own pick when another is", async () => {
    await renderWithTheme({
      font_family_name: "Acme Sans",
      registration_font_family_name: "Acme Sans",
      custom_font_families: [
        { name: "Acme Sans", variants: [{ weight: 400, style: "normal", url: "/uploads/default/theme/a.woff2" }] },
        { name: "Other Sans", variants: [{ weight: 400, style: "normal", url: "/uploads/default/theme/b.woff2" }] },
      ],
    });

    removeFamily("Other Sans");
    expect(registrationFontValue()).toBe("Acme Sans");
    removeFamily("Acme Sans");
    expect(registrationFontValue()).toBe("Same as Ticket page");
  });

  it("follows a family that is renamed in the editor", async () => {
    await renderWithTheme({ ...ACME_SANS_THEME, registration_font_family_name: "Acme Sans" });

    fireEvent.click(within(adminFontPicker()).getByRole("button", { name: "Edit Acme Sans" }));
    fireEvent.click(screen.getByText("mock-save-family-renamed"));
    expect(registrationFontValue()).toBe("Acme Sans Renamed");
  });
});

describe("BrandingSettingsPanel - font picker", () => {
  it("shows Admitto Sans as the default in both the tile-grid's library and the Font-by-surface selects", async () => {
    await renderWithTheme();
    expect(within(adminFontPicker()).getByText("Admitto Sans")).toBeTruthy();
    expect(adminFontValue()).toBe("Admitto Sans");
    expect(ticketFontValue()).toBe("Same as Admin panel");
  });

  it("clicking a built-in tile in the library does nothing - it's a preview, not a picker", async () => {
    await renderWithTheme({
      font_family_name: "Old Font",
      custom_font_families: [
        { name: "Old Font", variants: [{ weight: 400, style: "normal", url: "/uploads/default/theme/old.woff2" }] },
      ],
    });

    // The tile is a plain, non-interactive <div> now - querying by its label text (not role
    // "button") confirms there's nothing clickable to fire on in the first place.
    const ibmPlexTile = within(adminFontPicker()).getByText("IBM Plex Sans").closest(".font-option-card__select")!;
    fireEvent.click(ibmPlexTile);

    expect(screen.queryByText(/Unsaved changes/)).toBeNull();
    expect(adminFontValue()).toBe("Old Font");
    expect(ticketFontValue()).toBe("Same as Admin panel");
  });

  it("picking a font from the Admin panel's own Font-by-surface select is the only way to change it", async () => {
    await renderWithTheme();

    pickAdminFont("Manrope");

    expect(adminFontValue()).toBe("Manrope");
    expect(screen.getByText(/Unsaved changes/)).toBeTruthy();
  });

  it("shows the real uploaded style list on the custom tile for an already-saved family", async () => {
    await renderWithTheme({
      font_family_name: "Acme Sans",
      custom_font_families: [
        {
          name: "Acme Sans",
          variants: [
            { weight: 400, style: "normal", url: "/uploads/default/theme/a.woff2" },
            { weight: 700, style: "normal", url: "/uploads/default/theme/b.woff2" },
          ],
        },
      ],
    });

    const customTile = within(adminFontPicker()).getByText("Acme Sans").closest(".font-option-card");
    expect(customTile).not.toBeNull();
    expect(within(customTile as HTMLElement).getByText("2 styles")).toBeTruthy();
  });

  it("opens the styles popover on click, listing each style label", async () => {
    await renderWithTheme({
      font_family_name: "Acme Sans",
      custom_font_families: [
        {
          name: "Acme Sans",
          variants: [
            { weight: 400, style: "normal", url: "/uploads/default/theme/a.woff2" },
            { weight: 700, style: "normal", url: "/uploads/default/theme/b.woff2" },
          ],
        },
      ],
    });

    const customTile = within(adminFontPicker()).getByText("Acme Sans").closest(".font-option-card") as HTMLElement;
    fireEvent.click(within(customTile).getByRole("button", { name: /2 styles/ }));
    expect(within(customTile).getByText("400")).toBeTruthy();
    expect(within(customTile).getByText("700")).toBeTruthy();
  });

  it("closes the styles popover when clicking outside it", async () => {
    await renderWithTheme(ACME_SANS_THEME);

    fireEvent.click(within(adminFontPicker()).getByRole("button", { name: /1 style/ }));
    expect(within(adminFontPicker()).getByText("400")).toBeTruthy();

    fireEvent.mouseDown(document.body);
    expect(within(adminFontPicker()).queryByText("400")).toBeNull();
  });

  it("does not close the styles popover when clicking one of its own listed styles", async () => {
    await renderWithTheme(ACME_SANS_THEME);

    fireEvent.click(within(adminFontPicker()).getByRole("button", { name: /1 style/ }));
    const item = within(adminFontPicker()).getByText("400");

    fireEvent.mouseDown(item);
    expect(within(adminFontPicker()).getByText("400")).toBeTruthy();
  });

  it("reflects each surface's own saved font in its own Font-by-surface select", async () => {
    await renderWithTheme({
      font_family_name: "Acme Sans",
      ticket_font_family_name: "Manrope",
      custom_font_families: [
        { name: "Acme Sans", variants: [{ weight: 400, style: "normal", url: "/uploads/default/theme/a.woff2" }] },
      ],
    });

    expect(adminFontValue()).toBe("Acme Sans");
    expect(ticketFontValue()).toBe("Manrope");
  });

  it("opens the font family modal when the Custom font tile is clicked", async () => {
    await renderWithTheme();

    expect(screen.queryByText("mock-font-family-modal")).toBeNull();
    fireEvent.click(within(adminFontPicker()).getByRole("button", { name: /^Custom font/ }));
    expect(screen.getByText("mock-font-family-modal")).toBeTruthy();
  });

  it("replaces the Custom font upload tile with a locked state once 8 families are already saved", async () => {
    await renderWithTheme({
      font_family_name: "Family 1",
      custom_font_families: Array.from({ length: 8 }, (_, i) => ({
        name: `Family ${i + 1}`,
        variants: [{ weight: 400, style: "normal", url: `/uploads/default/theme/${i}.woff2` }],
      })),
    });

    expect(within(adminFontPicker()).queryByRole("button", { name: /^Custom font/ })).toBeNull();
    expect(within(adminFontPicker()).getByText("Limit reached")).toBeTruthy();
  });

  it("wires the modal's saved family into the theme draft, active on Admin panel (Ticket page still following it), and eventual Save", async () => {
    mockFetchOrg.mockResolvedValueOnce(defaultOrg);
    mockFetchTheme.mockResolvedValueOnce(defaultTheme);
    mockPatchOrg.mockResolvedValueOnce(defaultOrg);
    mockSaveTheme.mockResolvedValueOnce({
      theme: {
        font_family_name: "Acme Sans",
        custom_font_families: [
          { name: "Acme Sans", variants: [{ weight: 400, style: "normal", url: "/uploads/default/theme/abc123.woff2" }] },
        ],
      },
    });
    renderWithToast(<BrandingSettingsPanel />);
    await screen.findByLabelText("Organisation name");

    fireEvent.click(within(adminFontPicker()).getByRole("button", { name: /^Custom font/ }));
    fireEvent.click(screen.getByText("mock-save-family"));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Saved.*Acme Sans/);
    });
    expect(adminFontValue()).toBe("Acme Sans");
    // A brand-new family only ever activates for Admin panel (the sole upload entry point) -
    // Ticket page's own field stays unset, still following whatever Admin panel is.
    expect(ticketFontValue()).toBe("Same as Admin panel");
    // But it's now available to explicitly pick for Ticket page too, from the shared library.
    fireEvent.click(ticketFontTrigger());
    expect(screen.getByRole("button", { name: "Acme Sans" })).toBeTruthy();
    fireEvent.click(ticketFontTrigger());
    expect(screen.queryByText("mock-font-family-modal")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(mockSaveTheme).toHaveBeenCalledWith(
        expect.objectContaining({
          font_family_name: "Acme Sans",
          custom_font_families: [
            { name: "Acme Sans", variants: [{ weight: 400, style: "normal", url: "/uploads/default/theme/abc123.woff2" }] },
          ],
        }),
      );
    });
  });

  it("picking a saved custom family from the Ticket page dropdown overrides it independently of Admin panel", async () => {
    await renderWithTheme({
      custom_font_families: [
        { name: "Acme Sans", variants: [{ weight: 400, style: "normal", url: "/uploads/default/theme/a.woff2" }] },
      ],
    });

    pickTicketFont("Acme Sans");

    expect(ticketFontValue()).toBe("Acme Sans");
    // Admin panel's own pick is untouched - still the default.
    expect(adminFontValue()).toBe("Admitto Sans");
  });

  it("picking the reserved \"Admitto Sans\" option for Ticket page pins it to the default, decoupled from whatever Admin panel later becomes", async () => {
    await renderWithTheme({ font_family_name: "Manrope" });

    pickTicketFont("Admitto Sans");
    expect(ticketFontValue()).toBe("Admitto Sans");

    // Unlike "Same as Admin panel" (the fallback), this is a real, persisted value - changing
    // Admin panel afterwards does not drag Ticket page's own pick along with it.
    pickAdminFont("Space Grotesk");
    expect(adminFontValue()).toBe("Space Grotesk");
    expect(ticketFontValue()).toBe("Admitto Sans");
  });

  it("resetting Admin panel's select back to Admitto Sans clears font_family_name", async () => {
    await renderWithTheme({ font_family_name: "Manrope" });

    expect(adminFontValue()).toBe("Manrope");
    pickAdminFont("Admitto Sans");
    expect(adminFontValue()).toBe("Admitto Sans");
  });

  it("resetting Ticket page's select back to \"Same as Admin panel\" clears its override", async () => {
    await renderWithTheme({ font_family_name: "Manrope", ticket_font_family_name: "Space Grotesk" });

    expect(ticketFontValue()).toBe("Space Grotesk");
    pickTicketFont("Same as Admin panel");
    expect(ticketFontValue()).toBe("Same as Admin panel");
  });

  it("clicking a saved custom family's preview tile does nothing - switching between two saved families only happens via the Font-by-surface select, without losing either", async () => {
    await renderWithTheme({
      font_family_name: "First Family",
      custom_font_families: [
        { name: "First Family", variants: [{ weight: 400, style: "normal", url: "/uploads/default/theme/a.woff2" }] },
        { name: "Second Family", variants: [{ weight: 400, style: "normal", url: "/uploads/default/theme/b.woff2" }] },
      ],
    });

    expect(adminFontValue()).toBe("First Family");
    const secondTile = within(adminFontPicker()).getByText("Second Family").closest(".font-option-card__select")!;

    fireEvent.click(secondTile);
    expect(adminFontValue()).toBe("First Family");

    pickAdminFont("Second Family");

    expect(adminFontValue()).toBe("Second Family");
    // Neither saved family was deleted by switching between them.
    expect(within(adminFontPicker()).getByText("First Family")).toBeTruthy();
    expect(within(adminFontPicker()).getByText("Second Family")).toBeTruthy();
  });

  it("clicking Edit on a saved custom family opens the modal pre-filled with that family", async () => {
    await renderWithTheme(ACME_SANS_THEME);

    expect(screen.queryByText("mock-font-family-modal")).toBeNull();
    fireEvent.click(within(adminFontPicker()).getByRole("button", { name: "Edit Acme Sans" }));

    expect(screen.getByText("mock-font-family-modal")).toBeTruthy();
    expect(screen.getByText("editing: Acme Sans")).toBeTruthy();
  });

  it("saving an edited family under the same name replaces it in place instead of duplicating it, keeping Admin panel's active status", async () => {
    await renderWithTheme(ACME_SANS_THEME);

    fireEvent.click(within(adminFontPicker()).getByRole("button", { name: "Edit Acme Sans" }));
    fireEvent.click(screen.getByText("mock-save-family"));

    expect(within(adminFontPicker()).getAllByText("Acme Sans")).toHaveLength(1);
    expect(adminFontValue()).toBe("Acme Sans");
    // Ticket page's field was never set - stays unset (still following Admin panel).
    expect(ticketFontValue()).toBe("Same as Admin panel");
    expect(screen.queryByText("mock-font-family-modal")).toBeNull();
  });

  it("renaming a family while editing it drops the old name and keeps the new one active for Admin panel", async () => {
    await renderWithTheme(ACME_SANS_THEME);

    fireEvent.click(within(adminFontPicker()).getByRole("button", { name: "Edit Acme Sans" }));
    fireEvent.click(screen.getByText("mock-save-family-renamed"));

    expect(screen.queryByText("Acme Sans")).toBeNull();
    expect(within(adminFontPicker()).getByText("Acme Sans Renamed")).toBeTruthy();
    expect(adminFontValue()).toBe("Acme Sans Renamed");
    expect(ticketFontValue()).toBe("Same as Admin panel");
  });

  it("renaming a family that was active only for Ticket page updates its override, keeping Admin panel's own pick untouched", async () => {
    await renderWithTheme({
      font_family_name: "Manrope",
      ticket_font_family_name: "Acme Sans",
      custom_font_families: [
        { name: "Acme Sans", variants: [{ weight: 400, style: "normal", url: "/uploads/default/theme/a.woff2" }] },
      ],
    });

    // "Acme Sans" is still a saved family, so it's still listed (with its own Edit button) in the
    // shared library grid even though Admin panel's own active pick is "Manrope".
    fireEvent.click(within(adminFontPicker()).getByRole("button", { name: "Edit Acme Sans" }));
    fireEvent.click(screen.getByText("mock-save-family-renamed"));

    expect(ticketFontValue()).toBe("Acme Sans Renamed");
    // Admin panel was never active for this family - a rename must not touch it.
    expect(adminFontValue()).toBe("Manrope");
  });

  it("editing a saved-but-inactive family does not make it active after saving", async () => {
    await renderWithTheme({
      font_family_name: "Manrope",
      custom_font_families: [
        { name: "Acme Sans", variants: [{ weight: 400, style: "normal", url: "/uploads/default/theme/a.woff2" }] },
      ],
    });

    fireEvent.click(within(adminFontPicker()).getByRole("button", { name: "Edit Acme Sans" }));
    fireEvent.click(screen.getByText("mock-save-family"));

    expect(adminFontValue()).toBe("Manrope");
  });

  it("a custom family literally named 'same-as-admin' is selectable and never collapses into the sentinel (bot review finding, #761)", async () => {
    await renderWithTheme({
      font_family_name: "Manrope",
      custom_font_families: [
        { name: "same-as-admin", variants: [{ weight: 400, style: "normal", url: "/uploads/default/theme/a.woff2" }] },
      ],
    });

    expect(ticketFontValue()).toBe("Same as Admin panel");

    pickTicketFont("same-as-admin");

    // Selecting the real family, not the sentinel option that happens to share its old id.
    expect(ticketFontValue()).toBe("same-as-admin");
    expect(screen.getByText(/Unsaved changes/)).toBeTruthy();
  });

  it("deleting the active custom family falls back to the default built-in font", async () => {
    await renderWithTheme(ACME_SANS_THEME);

    removeFamily("Acme Sans");

    expect(screen.queryByText("Acme Sans")).toBeNull();
    expect(adminFontValue()).toBe("Admitto Sans");
    expect(ticketFontValue()).toBe("Same as Admin panel");
    expect(screen.getByText(/Unsaved changes/)).toBeTruthy();
  });

  it("deleting a family active only for Ticket page clears its override, leaving Admin panel's own pick untouched", async () => {
    await renderWithTheme({
      font_family_name: "Manrope",
      ticket_font_family_name: "Acme Sans",
      custom_font_families: [
        { name: "Acme Sans", variants: [{ weight: 400, style: "normal", url: "/uploads/default/theme/a.woff2" }] },
      ],
    });

    // "Acme Sans" is still listed (with its own Remove button) in the shared library grid, even
    // though it's Ticket page's override, not Admin panel's active pick.
    removeFamily("Acme Sans");

    // ticket_font_family_name clears back to undefined ("Same as Admin panel"), not some
    // hardcoded default.
    expect(ticketFontValue()).toBe("Same as Admin panel");
    expect(adminFontValue()).toBe("Manrope");
  });

  it("removing a saved-but-inactive family leaves the active pick untouched", async () => {
    await renderWithTheme({
      font_family_name: "Active Family",
      custom_font_families: [
        { name: "Active Family", variants: [{ weight: 400, style: "normal", url: "/uploads/default/theme/a.woff2" }] },
        { name: "Other Family", variants: [{ weight: 400, style: "normal", url: "/uploads/default/theme/b.woff2" }] },
      ],
    });

    removeFamily("Other Family");

    expect(screen.queryByText("Other Family")).toBeNull();
    expect(adminFontValue()).toBe("Active Family");
  });

  it("saves the plural 'variants' toast wording for a family with more than one variant", async () => {
    await renderWithTheme({
      font_family_name: "Acme Sans",
      custom_font_families: [
        {
          name: "Acme Sans",
          variants: [
            { weight: 400, style: "normal", url: "/uploads/default/theme/a.woff2" },
            { weight: 700, style: "normal", url: "/uploads/default/theme/b.woff2" },
          ],
        },
      ],
    });

    fireEvent.click(within(adminFontPicker()).getByRole("button", { name: "Edit Acme Sans" }));
    fireEvent.click(screen.getByText("mock-save-family"));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/2 variants\./);
    });
  });

  it("clicking Remove asks for confirmation first - Cancel keeps the family", async () => {
    await renderWithTheme(ACME_SANS_THEME);

    fireEvent.click(within(adminFontPicker()).getByRole("button", { name: "Remove Acme Sans" }));
    expect(screen.getByText('Remove "Acme Sans"?')).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByText('Remove "Acme Sans"?')).toBeNull();
    expect(within(adminFontPicker()).getByText("Acme Sans")).toBeTruthy();
  });

  it("deleting a saved-but-inactive custom family leaves an active built-in pick untouched", async () => {
    await renderWithTheme({
      font_family_name: "Manrope",
      custom_font_families: [
        { name: "Acme Sans", variants: [{ weight: 400, style: "normal", url: "/uploads/default/theme/a.woff2" }] },
      ],
    });

    removeFamily("Acme Sans");

    expect(screen.queryByText("Acme Sans")).toBeNull();
    expect(adminFontValue()).toBe("Manrope");
  });

  it("saving a family under a name that already exists in the library updates that entry in place", async () => {
    await renderWithTheme({
      font_family_name: "Acme Sans",
      custom_font_families: [
        { name: "Acme Sans", variants: [{ weight: 400, style: "normal", url: "/uploads/default/theme/old.woff2" }] },
      ],
    });

    fireEvent.click(within(adminFontPicker()).getByRole("button", { name: /^Custom font/ }));
    fireEvent.click(screen.getByText("mock-save-family"));

    // Exactly one "Acme Sans" entry remains - the upload replaced the existing library entry in
    // place rather than creating a second one, and it's still the active pick.
    await waitFor(() => {
      expect(within(adminFontPicker()).getAllByText("Acme Sans")).toHaveLength(1);
    });
    expect(adminFontValue()).toBe("Acme Sans");
  });

});

describe("BrandingSettingsPanel - the Theme card", () => {
  it("has no live preview: no block, no sample text, no faked-style hint", async () => {
    await renderWithTheme(ACME_SANS_THEME);

    expect(screen.queryByText("Live preview")).toBeNull();
    expect(screen.queryByText("Primary action")).toBeNull();
    expect(document.querySelector(".theme-preview")).toBeNull();
    expect(document.querySelector(".theme-preview__faux")).toBeNull();
  });

  it("names Font and Theme by surface with the blue section label and its line, hints kept under them", async () => {
    await renderWithTheme();

    for (const [id, text] of [
      ["branding-font-label", "Font"],
      ["branding-theme-surface-label", "Theme by surface"],
    ]) {
      const label = document.getElementById(id)!;
      expect(label.className).toContain("attendees-section-label");
      expect(label.textContent).toBe(text);
      expect(label.nextElementSibling?.className).toContain("branding-scope-hint");
    }
    expect(document.querySelector(".theme-section .overline")).toBeNull();
    expect(screen.getByText("Give each surface its own colour and font, or keep it the same as the one before.")).toBeTruthy();
  });

  it("still applies the Admin panel pick to the whole app while the panel is open, and not the other two", async () => {
    await renderWithTheme({ primary: "#123456" });
    const appCss = () => document.getElementById("admitto-theme")?.textContent ?? "";
    expect(appCss()).toContain("--primary: #123456");

    pickAdminColor("Violet");
    expect(appCss()).toContain("--primary: #7c3aed");
    pickRegistrationColor("Green");
    pickTicketColor("Orange");
    expect(appCss()).toContain("--primary: #7c3aed");
    expect(appCss()).not.toContain("#16a34a");
    expect(appCss()).not.toContain("#ea580c");
  });

  it("holds a placeholder of the new shape (the card's intro, the fonts and the surfaces) with no block for a preview", async () => {
    mockFetchOrg.mockImplementationOnce(hangUntilAborted);
    mockFetchTheme.mockImplementationOnce(hangUntilAborted);
    vi.useFakeTimers();
    renderWithToast(<BrandingSettingsPanel />);
    await advanceTimers(200);

    const cards = [...screen.getByLabelText("Loading branding settings").querySelectorAll(".at-card")];
    const themeCard = cards.find((c) => c.textContent?.includes("Theme"))!;
    const blocks = [...themeCard.querySelectorAll(".at-skeleton--rect")].filter((el) => (el as HTMLElement).style.height === "226px");
    expect(blocks).toHaveLength(2);
  });
});

describe("BrandingSettingsPanel - save and reset", () => {
  it("saves both organisation branding and theme together", async () => {
    mockFetchOrg.mockResolvedValueOnce(defaultOrg);
    mockFetchTheme.mockResolvedValueOnce(defaultTheme);
    mockPatchOrg.mockResolvedValueOnce({
      org_name: "New Name Inc",
      logo_url: null,
      logo_original_url: null,
      logo_crop: null,
      guest_footer: { text: null, powered_by: true },
    });
    mockSaveTheme.mockResolvedValueOnce({ theme: { primary: "#7c3aed" } });
    renderWithToast(<BrandingSettingsPanel />);
    await screen.findByLabelText("Organisation name");

    fireEvent.change(screen.getByLabelText("Organisation name"), { target: { value: "New Name Inc" } });
    pickAdminColor("Violet");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(mockPatchOrg).toHaveBeenCalledWith({
        org_name: "New Name Inc",
        logo_url: null,
        logo_original_url: null,
        logo_crop: null,
      });
    });
    expect(mockSaveTheme).toHaveBeenCalledWith(expect.objectContaining({ primary: "#7c3aed" }));
    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Branding saved/);
    });
  });

  it("blocks save when the loaded theme already has an invalid saved custom font family, without calling either API", async () => {
    mockFetchOrg.mockResolvedValueOnce(defaultOrg);
    mockFetchTheme.mockResolvedValueOnce({
      theme: {
        font_family_name: "Bad Family",
        custom_font_families: [{ name: "Bad Family", variants: [] }],
      },
    });
    renderWithToast(<BrandingSettingsPanel />);
    const nameInput = await screen.findByLabelText("Organisation name");
    // Save is disabled on a clean load - dirty an unrelated field so it becomes clickable,
    // exercising the theme validation that still covers the untouched, already-invalid font.
    fireEvent.change(nameInput, { target: { value: "Acme Renamed" } });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(screen.getByText(/saved custom fonts are invalid/i)).toBeTruthy();
    });
    expect(mockPatchOrg).not.toHaveBeenCalled();
    expect(mockSaveTheme).not.toHaveBeenCalled();
  });

  it("reports a partial failure when the organisation save rejects but the theme save succeeds", async () => {
    mockFetchOrg.mockResolvedValueOnce(defaultOrg);
    mockFetchTheme.mockResolvedValueOnce(defaultTheme);
    mockPatchOrg.mockRejectedValueOnce(new ApiError(500, "secret_internal"));
    mockSaveTheme.mockResolvedValueOnce({ theme: { primary: "#7c3aed" } });
    renderWithToast(<BrandingSettingsPanel />);
    await screen.findByLabelText("Organisation name");

    pickAdminColor("Violet");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Failed to save organization branding/);
    });
    expect(screen.queryByText("secret_internal")).toBeNull();
  });

  it("reports a partial failure when the theme save rejects but the organisation save succeeds", async () => {
    mockFetchOrg.mockResolvedValueOnce(defaultOrg);
    mockFetchTheme.mockResolvedValueOnce(defaultTheme);
    mockPatchOrg.mockResolvedValueOnce({
      org_name: "Acme Corp",
      logo_url: null,
      logo_original_url: null,
      logo_crop: null,
      guest_footer: { text: null, powered_by: true },
    });
    mockSaveTheme.mockRejectedValueOnce(new ApiError(500, "secret_internal"));
    renderWithToast(<BrandingSettingsPanel />);
    const nameInput = await screen.findByLabelText("Organisation name");
    // Save is disabled on a clean load - a trailing space dirties the field without changing
    // the trimmed value handleSave actually sends.
    fireEvent.change(nameInput, { target: { value: "Acme Corp " } });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Failed to save theme/);
    });
    expect(screen.queryByText("secret_internal")).toBeNull();
  });

  it("blocks save when the loaded theme already has an invalid primary colour, without calling either API", async () => {
    mockFetchOrg.mockResolvedValueOnce(defaultOrg);
    mockFetchTheme.mockResolvedValueOnce({ theme: { primary: "not-a-hex" } });
    renderWithToast(<BrandingSettingsPanel />);
    const nameInput = await screen.findByLabelText("Organisation name");
    // Save is disabled on a clean load - dirty an unrelated field so it becomes clickable,
    // exercising the theme validation that still covers the untouched, already-invalid colour.
    fireEvent.change(nameInput, { target: { value: "Acme Renamed" } });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(screen.getByText(/valid 6-digit hex colour/i)).toBeTruthy();
    });
    expect(mockPatchOrg).not.toHaveBeenCalled();
    expect(mockSaveTheme).not.toHaveBeenCalled();
  });

  it("blocks save when the loaded theme's active font_family_name itself has invalid characters", async () => {
    mockFetchOrg.mockResolvedValueOnce(defaultOrg);
    mockFetchTheme.mockResolvedValueOnce({ theme: { font_family_name: "bad</name>" } });
    renderWithToast(<BrandingSettingsPanel />);
    const nameInput = await screen.findByLabelText("Organisation name");
    // Save is disabled on a clean load - dirty an unrelated field so it becomes clickable,
    // exercising the theme validation that still covers the untouched, already-invalid font name.
    fireEvent.change(nameInput, { target: { value: "Acme Renamed" } });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(screen.getByText(/letters, numbers, spaces, hyphens/i)).toBeTruthy();
    });
    expect(mockPatchOrg).not.toHaveBeenCalled();
    expect(mockSaveTheme).not.toHaveBeenCalled();
  });

  it("blocks save and shows an inline error next to Ticket page when the loaded theme's ticket_font_family_name itself has invalid characters", async () => {
    mockFetchOrg.mockResolvedValueOnce(defaultOrg);
    mockFetchTheme.mockResolvedValueOnce({ theme: { ticket_font_family_name: "bad</name>" } });
    renderWithToast(<BrandingSettingsPanel />);
    const nameInput = await screen.findByLabelText("Organisation name");
    // Save is disabled on a clean load - dirty an unrelated field so it becomes clickable,
    // exercising the theme validation that still covers the untouched, already-invalid font name.
    fireEvent.change(nameInput, { target: { value: "Acme Renamed" } });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(screen.getByText(/letters, numbers, spaces, hyphens/i)).toBeTruthy();
    });
    expect(mockPatchOrg).not.toHaveBeenCalled();
    expect(mockSaveTheme).not.toHaveBeenCalled();
  });

  it("blocks save and shows an inline error next to Theme by surface when the loaded theme's ticket_primary itself is invalid", async () => {
    mockFetchOrg.mockResolvedValueOnce(defaultOrg);
    mockFetchTheme.mockResolvedValueOnce({ theme: { ticket_primary: "not-a-hex" } });
    renderWithToast(<BrandingSettingsPanel />);
    const nameInput = await screen.findByLabelText("Organisation name");
    // Save is disabled on a clean load - dirty an unrelated field so it becomes clickable,
    // exercising the theme validation that still covers the untouched, already-invalid colour.
    fireEvent.change(nameInput, { target: { value: "Acme Renamed" } });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(screen.getByText(/valid 6-digit hex colour/i)).toBeTruthy();
    });
    expect(mockPatchOrg).not.toHaveBeenCalled();
    expect(mockSaveTheme).not.toHaveBeenCalled();
  });

  it.each([
    ["registration_primary", { registration_primary: "not-a-hex" }, /valid 6-digit hex colour/i],
    ["registration_font_family_name", { registration_font_family_name: "bad</name>" }, /letters, numbers, spaces, hyphens/i],
  ])("blocks save and shows an inline error when the loaded theme's %s itself is invalid", async (_key, theme, message) => {
    mockFetchOrg.mockResolvedValueOnce(defaultOrg);
    mockFetchTheme.mockResolvedValueOnce({ theme });
    renderWithToast(<BrandingSettingsPanel />);
    fireEvent.change(await screen.findByLabelText("Organisation name"), { target: { value: "Acme Renamed" } });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(screen.getByText(message)).toBeTruthy();
    });
    expect(mockPatchOrg).not.toHaveBeenCalled();
    expect(mockSaveTheme).not.toHaveBeenCalled();
  });

  it("reports a generic failure toast when both the organisation and theme saves reject", async () => {
    mockFetchOrg.mockResolvedValueOnce(defaultOrg);
    mockFetchTheme.mockResolvedValueOnce(defaultTheme);
    mockPatchOrg.mockRejectedValueOnce(new ApiError(500, "secret_internal_1"));
    mockSaveTheme.mockRejectedValueOnce(new ApiError(500, "secret_internal_2"));
    renderWithToast(<BrandingSettingsPanel />);
    const nameInput = await screen.findByLabelText("Organisation name");
    // Save is disabled on a clean load - a trailing space dirties the field without changing
    // the trimmed value handleSave actually sends.
    fireEvent.change(nameInput, { target: { value: "Acme Corp " } });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Failed to save branding\./);
    });
  });

  it("treats a missing logo URL from the server as empty instead of crashing", async () => {
    mockFetchOrg.mockResolvedValueOnce({ org_name: "Acme Corp", logo_url: undefined } as unknown as typeof defaultOrg);
    mockFetchTheme.mockResolvedValueOnce(defaultTheme);
    mockPatchOrg.mockResolvedValueOnce(defaultOrg);
    mockSaveTheme.mockResolvedValueOnce(defaultTheme);
    renderWithToast(<BrandingSettingsPanel />);
    const nameInput = await screen.findByLabelText("Organisation name");
    // Save is disabled on a clean load - a trailing space dirties the field without changing
    // the trimmed org_name the assertion below expects.
    fireEvent.change(nameInput, { target: { value: "Acme Corp " } });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(mockPatchOrg).toHaveBeenCalledWith({
        org_name: "Acme Corp",
        logo_url: null,
        logo_original_url: null,
        logo_crop: null,
      });
    });
  });

  it("restores last saved values via Reset to saved, including the colour palette selection", async () => {
    mockFetchOrg.mockResolvedValueOnce(defaultOrg);
    mockFetchTheme.mockResolvedValueOnce(defaultTheme);
    renderWithToast(<BrandingSettingsPanel />);
    await waitFor(() => expect(screen.getByLabelText("Organisation name")).toHaveProperty("value", "Acme Corp"));

    fireEvent.change(screen.getByLabelText("Organisation name"), { target: { value: "Unsaved Draft" } });
    pickAdminColor("Violet");
    fireEvent.click(screen.getByRole("button", { name: "Reset to saved" }));

    expect(screen.getByLabelText("Organisation name")).toHaveProperty("value", "Acme Corp");
    expect(adminColorValue()).toBe("Admitto blue");
    expect(mockPatchOrg).not.toHaveBeenCalled();
    expect(mockSaveTheme).not.toHaveBeenCalled();
  });

  it("replacing a provisional family's variant URL deletes the orphaned upload", async () => {
    await renderWithTheme();

    await uploadAcmeSansFamily();

    fireEvent.click(within(adminFontPicker()).getByRole("button", { name: "Edit Acme Sans" }));
    fireEvent.click(screen.getByText("mock-save-family-replaced-url"));

    await waitFor(() => {
      expect(mockDeleteUploadedFile).toHaveBeenCalledWith("/uploads/default/theme/abc123.woff2");
    });
  });

  it("removing a provisional custom family deletes its uploaded font files", async () => {
    await renderWithTheme();

    await uploadAcmeSansFamily();

    removeFamily("Acme Sans");

    await waitFor(() => {
      expect(mockDeleteUploadedFile).toHaveBeenCalledWith("/uploads/default/theme/abc123.woff2");
    });
    expect(within(adminFontPicker()).queryByText("Acme Sans")).toBeNull();
  });

  it("Reset to saved deletes provisional font uploads that left the draft", async () => {
    await renderWithTheme();

    await uploadAcmeSansFamily();
    mockDeleteUploadedFile.mockClear();

    fireEvent.click(screen.getByRole("button", { name: "Reset to saved" }));
    await waitFor(() => {
      expect(mockDeleteUploadedFile).toHaveBeenCalledWith("/uploads/default/theme/abc123.woff2");
    });
    expect(within(adminFontPicker()).queryByText("Acme Sans")).toBeNull();
  });

  it("saving a family with an external HTTPS font URL does not track it as provisional", async () => {
    await renderWithTheme();

    fireEvent.click(within(adminFontPicker()).getByRole("button", { name: /^Custom font/ }));
    fireEvent.click(screen.getByText("mock-save-family-https"));
    await waitFor(() => {
      expect(within(adminFontPicker()).getByText("Https Only")).toBeTruthy();
    });
    expect(mockDeleteUploadedFile).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Reset to saved" }));
    expect(mockDeleteUploadedFile).not.toHaveBeenCalled();
  });

  it("Reset skips non-upload font URLs when releasing provisional drafts", async () => {
    await renderWithTheme({
      custom_font_families: [
        {
          name: "Cdn Sans",
          variants: [{ weight: 400, style: "normal", url: "https://cdn.example.com/cdn.woff2" }],
        },
      ],
    });
    await waitFor(() => {
      expect(within(adminFontPicker()).getByText("Cdn Sans")).toBeTruthy();
    });

    await uploadAcmeSansFamily();
    mockDeleteUploadedFile.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Reset to saved" }));
    await waitFor(() => {
      expect(mockDeleteUploadedFile).toHaveBeenCalledWith("/uploads/default/theme/abc123.woff2");
    });
    // Saved CDN URL must not be passed to deleteUploadedFile.
    expect(mockDeleteUploadedFile).not.toHaveBeenCalledWith("https://cdn.example.com/cdn.woff2");
  });

  it("removing one of two provisional families only deletes that family's uploads", async () => {
    await renderWithTheme();

    fireEvent.click(within(adminFontPicker()).getByRole("button", { name: /^Custom font/ }));
    fireEvent.click(screen.getByText("mock-save-family"));
    await waitFor(() => expect(within(adminFontPicker()).getByText("Acme Sans")).toBeTruthy());

    fireEvent.click(within(adminFontPicker()).getByRole("button", { name: /^Custom font/ }));
    fireEvent.click(screen.getByText("mock-save-family-https"));
    await waitFor(() => expect(within(adminFontPicker()).getByText("Https Only")).toBeTruthy());

    mockDeleteUploadedFile.mockClear();
    removeFamily("Acme Sans");

    await waitFor(() => {
      expect(mockDeleteUploadedFile).toHaveBeenCalledWith("/uploads/default/theme/abc123.woff2");
    });
    expect(within(adminFontPicker()).getByText("Https Only")).toBeTruthy();
  });

  it("unmount deletes provisional font uploads that were never saved to the theme", async () => {
    mockFetchOrg.mockResolvedValueOnce(defaultOrg);
    mockFetchTheme.mockResolvedValueOnce(defaultTheme);
    const { unmount } = renderWithToast(<BrandingSettingsPanel />);
    await screen.findByLabelText("Organisation name");

    await uploadAcmeSansFamily();
    mockDeleteUploadedFile.mockClear();
    unmount();
    expect(mockDeleteUploadedFile).toHaveBeenCalledWith("/uploads/default/theme/abc123.woff2");
  });
});

describe("BrandingSettingsPanel - the guest page footer", () => {
  const field = () => screen.getByLabelText("Contact line") as HTMLTextAreaElement;
  const load = async (footer: { text: string | null; powered_by: boolean } = { text: null, powered_by: true }) => {
    mockFetchOrg.mockResolvedValueOnce({ ...defaultOrg, guest_footer: footer });
    mockFetchTheme.mockResolvedValueOnce(defaultTheme);
    renderWithToast(<BrandingSettingsPanel />);
    await screen.findByLabelText("Organisation name");
  };

  it("is the first card of the Branding tab, above the organisation's name and logo, with what was saved", async () => {
    await load({ text: "Questions? Write to {contact_email}.", powered_by: false });

    const titles = [...document.querySelectorAll(".at-card__title")].map((title) => title.textContent ?? "");
    expect(titles).toHaveLength(3);
    expect(titles[0]).toBe("Guest page footer");
    expect(titles[1]).toContain("Organisation branding");
    expect(titles[2]).toContain("Theme");
    expect(field().value).toBe("Questions? Write to {contact_email}.");
    expect((screen.getByRole("switch", { name: "Show “Powered by Admitto”" }) as HTMLInputElement).checked).toBe(false);
  });

  it("shows the default sentence and the Powered by line on for an organisation that chose nothing, and Save stays off", async () => {
    await load();

    expect(field().value).toBe("Questions? Contact {contact_name} at {contact_email}.");
    expect((screen.getByRole("switch", { name: "Show “Powered by Admitto”" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByRole("button", { name: "Save" }).getAttribute("aria-disabled")).toBe("true");
  });

  it("saves the text and the switch with the rest of the branding", async () => {
    await load();
    mockPatchOrg.mockResolvedValueOnce({ ...defaultOrg, guest_footer: { text: "Ask us at {contact_email}.", powered_by: false } });
    mockSaveTheme.mockResolvedValueOnce({ theme: {} });

    fireEvent.change(field(), { target: { value: "Ask us at {contact_email}." } });
    fireEvent.click(screen.getByRole("switch", { name: "Show “Powered by Admitto”" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(mockPatchOrg).toHaveBeenCalledWith(expect.objectContaining({ guest_footer: { text: "Ask us at {contact_email}.", powered_by: false } }));
    });
    await waitFor(() => expect(screen.getByTestId("at-toast").textContent).toMatch(/Branding saved/));
  });

  it("follows the name typed above in its preview, before anything is saved", async () => {
    await load({ text: "{organisation} welcomes you.", powered_by: true });

    fireEvent.change(screen.getByLabelText("Organisation name"), { target: { value: "Cavelmoor Ltd" } });

    expect(screen.getByText("Preview: Cavelmoor Ltd welcomes you.")).toBeTruthy();
  });

  it("refuses a text the rules would refuse, says why under the field, and sends nothing", async () => {
    await load();

    fireEvent.change(field(), { target: { value: "x".repeat(161) } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("The contact line is too long. Use 160 characters or fewer.")).toBeTruthy();
    expect(within(field().closest(".at-field") as HTMLElement).getByRole("alert").textContent).toBe("The contact line is too long. Use 160 characters or fewer.");
    expect(mockPatchOrg).not.toHaveBeenCalled();
    expect(mockSaveTheme).not.toHaveBeenCalled();
  });

  it("leaves the footer out of a save that did not edit it, so a footer another superadmin saved since is not put back, and then shows the stored one", async () => {
    await load();
    mockPatchOrg.mockResolvedValueOnce({ ...defaultOrg, org_name: "New Name Inc", guest_footer: { text: "Saved by another superadmin.", powered_by: false } });
    mockSaveTheme.mockResolvedValueOnce({ theme: {} });

    fireEvent.change(screen.getByLabelText("Organisation name"), { target: { value: "New Name Inc" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(mockPatchOrg).toHaveBeenCalledTimes(1));
    expect(mockPatchOrg.mock.calls[0]?.[0]).not.toHaveProperty("guest_footer");
    await waitFor(() => expect(field().value).toBe("Saved by another superadmin."));
  });

  it("takes the message away when the text is edited again", async () => {
    await load();
    fireEvent.change(field(), { target: { value: "Write to {email}." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/variable that does not exist/)).toBeTruthy();

    fireEvent.change(field(), { target: { value: "Write to {contact_email}." } });

    expect(screen.queryByText(/variable that does not exist/)).toBeNull();
  });

  it("goes back to what was saved with Reset, and the message with it", async () => {
    await load({ text: "Kept.", powered_by: true });
    fireEvent.change(field(), { target: { value: "y".repeat(200) } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/too long/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Reset to saved" }));

    expect(field().value).toBe("Kept.");
    expect(screen.queryByText(/too long/)).toBeNull();
  });

  it("keeps the footer a server answered with: the field shows the text the server kept", async () => {
    await load();
    mockPatchOrg.mockResolvedValueOnce({ ...defaultOrg, guest_footer: { text: "Questions? Write to {contact_email}.", powered_by: true } });
    mockSaveTheme.mockResolvedValueOnce({ theme: {} });

    fireEvent.change(field(), { target: { value: "  Questions?\n\n Write to {contact_email}.  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(field().value).toBe("Questions? Write to {contact_email}."));
  });
});
