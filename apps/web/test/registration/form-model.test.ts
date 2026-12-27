import type { PrismaClient } from "@admitto/db";
import { loadRegistrantFormFields, type RegistrantFormField } from "@admitto/tickets";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadRegistrationPage, resolveConfirmation, resolveRegistration } from "../../src/registration/form-model.js";
import { resolveAccessMethodAvailability } from "../../src/registration/access-methods.js";
import { getBotProtectionMode } from "../../src/registration/bot-protection-mode.js";
import { resolveGuestSsoProvider } from "../../src/registration/sso-provider.js";
import { resolveTurnstileKeys } from "../../src/registration/turnstile-settings.js";

vi.mock("../../src/registration/access-methods.js", () => ({ resolveAccessMethodAvailability: vi.fn() }));
vi.mock("../../src/registration/bot-protection-mode.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/registration/bot-protection-mode.js")>()),
  getBotProtectionMode: vi.fn(async () => "required"),
}));
vi.mock("../../src/registration/sso-provider.js", () => ({ resolveGuestSsoProvider: vi.fn() }));
vi.mock("../../src/registration/turnstile-settings.js", () => ({ resolveTurnstileKeys: vi.fn() }));
vi.mock("../../src/legal/registration-gate.js", () => ({
  loadRequiredLegalDocuments: vi.fn(async () => ({
    published: [
      { kind: "privacy_notice", key: "", title: "Privacy notice" },
      { kind: "event_terms", key: "", title: "Event terms" },
    ],
    missing: [],
  })),
}));
vi.mock("@admitto/mail-templates", () => ({
  resolveEventContactVars: vi.fn(async () => ({ contact_name: "", contact_email: "", contact_line: "" })),
}));
vi.mock("@admitto/tickets", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@admitto/tickets")>()),
  loadRegistrantFormFields: vi.fn(async () => []),
}));

const row = {
  id: "evt-1",
  slug: "nethervane-summit",
  title: "Nethervane",
  date: new Date("2099-05-14T12:00:00Z"),
  timezone: "Europe/Warsaw",
  event_hours_start: null,
  event_hours_end: null,
  archived_at: null,
  logo_url: null,
  header_image_url: null,
  organization: { name: "Nethervane Partners", logo_url: null, header_image_url: null, guest_footer: { text: null, powered_by: true } },
  location_details: null,
  registration_settings: {
    mode: "approval",
    access_methods: ["link"],
    verify_email: true,
    ask_company: false,
    ask_department: false,
    consent_keys: [],
    max_companions: 0,
    bot_protection_enabled: true,
    keep_origin: true,
    sso_provider_id: null,
    sso_first_name_claim: null,
    sso_last_name_claim: null,
    sso_company_claim: null,
    sso_department_claim: null,
    sso_claim_name: null,
    sso_claim_values: [],
  },
};

const db = { event: { findUnique: vi.fn(async () => row) } } as unknown as PrismaClient;
const NOW = new Date("2026-10-21T12:00:00Z");

const availability = (available: boolean) => [
  { method: "link" as const, enabled: true, available, blockedBy: null },
  { method: "password" as const, enabled: false, available: false, blockedBy: null },
  { method: "sso" as const, enabled: false, available: false, blockedBy: null },
];

beforeEach(() => {
  vi.mocked(resolveAccessMethodAvailability).mockResolvedValue(availability(true));
  vi.mocked(resolveTurnstileKeys).mockResolvedValue({ state: "ready", siteKey: "site-key", secret: "secret" });
  vi.mocked(getBotProtectionMode).mockResolvedValue("required");
});

describe("loadRegistrationPage, when the answers of its dependencies do not agree", () => {
  it("opens for an event whose link is available and whose keys are ready", async () => {
    const state = await loadRegistrationPage(db, "nethervane-summit", NOW);
    expect(state.kind).toBe("open");
    if (state.kind === "open") expect(state.form.turnstileSiteKey).toBe("site-key");
  });

  it("does not open when the link was available a moment ago but the keys are not ready now", async () => {
    vi.mocked(resolveTurnstileKeys).mockResolvedValue({ state: "incomplete" });
    expect(await loadRegistrationPage(db, "nethervane-summit", NOW)).toEqual({ kind: "not_found" });
    vi.mocked(resolveTurnstileKeys).mockResolvedValue({ state: "unreadable" });
    expect(await loadRegistrationPage(db, "nethervane-summit", NOW)).toEqual({ kind: "not_found" });
  });

  it("has the widget and asks for the token while bot protection is required", async () => {
    const state = await loadRegistrationPage(db, "nethervane-summit", NOW);
    expect(state.kind === "open" ? state.form.needsChallenge : null).toBe(true);
  });

  it("opens without the keys, with no widget and no site key, when bot protection is not used", async () => {
    vi.mocked(getBotProtectionMode).mockResolvedValue("not_used");
    vi.mocked(resolveTurnstileKeys).mockResolvedValue({ state: "incomplete" });
    const state = await loadRegistrationPage(db, "nethervane-summit", NOW);
    expect(state.kind).toBe("open");
    if (state.kind === "open") {
      expect(state.form.needsChallenge).toBe(false);
      expect(state.form.turnstileSiteKey).toBe("");
    }
  });

  it("does not send the site key when bot protection is not used, even though keys are saved", async () => {
    vi.mocked(getBotProtectionMode).mockResolvedValue("not_used");
    const state = await loadRegistrationPage(db, "nethervane-summit", NOW);
    expect(state.kind === "open" ? [state.form.needsChallenge, state.form.turnstileSiteKey] : null).toEqual([false, ""]);
  });

  it("asks the page to send the zone of the browser only while the event keeps where a request came from", async () => {
    const on = await loadRegistrationPage(db, "nethervane-summit", NOW);
    const off = { event: { findUnique: vi.fn(async () => ({ ...row, registration_settings: { ...row.registration_settings, keep_origin: false } })) } } as unknown as PrismaClient;

    expect(on.kind === "open" ? on.form.keepOrigin : null).toBe(true);
    const state = await loadRegistrationPage(off, "nethervane-summit", NOW);
    expect(state.kind === "open" ? state.form.keepOrigin : null).toBe(false);
  });

  it("opens without the keys, with no widget and no site key, when the event has switched its own bot protection off", async () => {
    const eventOff = { ...row, registration_settings: { ...row.registration_settings, bot_protection_enabled: false } };
    const fake = { event: { findUnique: vi.fn(async () => eventOff) } } as unknown as PrismaClient;
    vi.mocked(resolveTurnstileKeys).mockResolvedValue({ state: "incomplete" });

    const state = await loadRegistrationPage(fake, "nethervane-summit", NOW);

    expect(state.kind).toBe("open");
    if (state.kind === "open") expect([state.form.needsChallenge, state.form.turnstileSiteKey]).toEqual([false, ""]);
    // The availability of the way in is asked with the event's switch, so that it does not wait for keys the event does not use.
    expect(vi.mocked(resolveAccessMethodAvailability)).toHaveBeenLastCalledWith(fake, false);
  });

  it("keeps the check, and asks the availability with the event's switch on, for an event that has not switched it off", async () => {
    await loadRegistrationPage(db, "nethervane-summit", NOW);
    expect(vi.mocked(resolveAccessMethodAvailability)).toHaveBeenLastCalledWith(db, true);
  });

  it("still closes the form of a way in that is not available, whatever the mode", async () => {
    vi.mocked(getBotProtectionMode).mockResolvedValue("not_used");
    vi.mocked(resolveAccessMethodAvailability).mockResolvedValue(availability(false));
    expect(await loadRegistrationPage(db, "nethervane-summit", NOW)).toEqual({ kind: "not_found" });
  });

  it("does not open when the link is not available", async () => {
    vi.mocked(resolveAccessMethodAvailability).mockResolvedValue(availability(false));
    expect(await loadRegistrationPage(db, "nethervane-summit", NOW)).toEqual({ kind: "not_found" });
  });

  it("is closed, with no contact, once the event is over, whatever the keys say", async () => {
    vi.mocked(resolveTurnstileKeys).mockResolvedValue({ state: "incomplete" });
    const over = new Date("2099-05-15T12:00:00Z");
    const state = await loadRegistrationPage(db, "nethervane-summit", over);
    expect(state.kind).toBe("closed");
    if (state.kind === "closed") expect(state.page.contact).toBeNull();
  });

  it("does not look anything else up for a slug that cannot be an event's", async () => {
    const findUnique = vi.mocked(db.event.findUnique);
    findUnique.mockClear();
    expect(await loadRegistrationPage(db, "Bad Slug", NOW)).toEqual({ kind: "not_found" });
    expect(findUnique).not.toHaveBeenCalled();
    expect(resolveAccessMethodAvailability).not.toHaveBeenCalled();
  });
});

describe("loadRegistrationPage, and the questions it draws", () => {
  const field = (overrides: Partial<RegistrantFormField> & Pick<RegistrantFormField, "source_field">): RegistrantFormField => ({
    label: overrides.source_field,
    show_on_form: true,
    ...overrides,
  });
  /** The page of an event whose questions on the form are `fields`. */
  async function pageWith(fields: RegistrantFormField[]) {
    vi.mocked(loadRegistrantFormFields).mockResolvedValueOnce(fields);
    return loadRegistrationPage(db, "nethervane-summit", NOW);
  }
  const questionsOf = async (fields: RegistrantFormField[]) => {
    const state = await pageWith(fields);
    if (state.kind !== "open") throw new Error(`the form is ${state.kind}`);
    return state.form.questions;
  };
  // A type this version of the page does not know, as a database row from a later version could hold it.
  const unknownType = "multi_select" as unknown as RegistrantFormField["type"];

  it.each(["long_text", "date", "datetime", "phone"] as const)("draws a required %s question, and the form stays open", async (type) => {
    expect(await questionsOf([field({ source_field: "q", type, required: true })])).toEqual([
      { key: "q", label: "q", description: null, required: true, type, options: [], rules: null, icon: null, showWhen: null, suggestions: [] },
    ]);
  });

  it("draws a text, a choice and a Yes/No question as before", async () => {
    const drawn = await questionsOf([
      field({ source_field: "a", type: "text", required: true }),
      field({ source_field: "b", type: "select", options: ["One"] }),
      field({ source_field: "c", type: "boolean" }),
      field({ source_field: "d" }),
    ]);
    expect(drawn.map((q) => [q.key, q.type])).toEqual([
      ["a", "text"],
      ["b", "select"],
      ["c", "boolean"],
      ["d", "text"],
    ]);
  });

  it("closes the form, as if registration were off, for a required question of a type it does not know", async () => {
    expect(await pageWith([field({ source_field: "later", type: unknownType, required: true })])).toEqual({ kind: "not_found" });
    expect(
      await pageWith([field({ source_field: "ok", type: "phone", required: true }), field({ source_field: "later", type: unknownType, required: true })]),
    ).toEqual({ kind: "not_found" });
  });

  it("leaves out an optional question of a type it does not know, and keeps the rest", async () => {
    const drawn = await questionsOf([field({ source_field: "later", type: unknownType }), field({ source_field: "ok", type: "date" })]);
    expect(drawn.map((q) => q.key)).toEqual(["ok"]);
  });

  it("does not draw a question about a companion, required or not, and does not close the form for it", async () => {
    const drawn = await questionsOf([
      field({ source_field: "diet", type: "select", options: ["Vegan"] }),
      field({ source_field: "companion_badge", required: true, applies_to: "companion" }),
      field({ source_field: "companion_note", applies_to: "companion" }),
      field({ source_field: "companion_pick", type: "select", required: true, options: [], applies_to: "companion" }),
    ]);
    expect(drawn.map((q) => q.key)).toEqual(["diet"]);
  });

  it("closes the form for a required choice with no choices, as before", async () => {
    expect(await pageWith([field({ source_field: "pick", type: "select", required: true, options: [] })])).toEqual({ kind: "not_found" });
  });

  it("hands the rules of a text, a long text and a phone number to the page, and none for a type that takes none", async () => {
    const rules = { min_length: 3, max_length: 6, digits_only: true, example: "1234" };
    const drawn = await questionsOf(
      (["text", "long_text", "phone", "date", "datetime", "select", "boolean"] as const).map((type) =>
        field({ source_field: type, type, rules, options: type === "select" ? ["One"] : undefined }),
      ),
    );
    expect(drawn.map((q) => [q.key, q.rules])).toEqual([
      ["text", rules],
      ["long_text", rules],
      ["phone", rules],
      ["date", null],
      ["datetime", null],
      ["select", null],
      ["boolean", null],
    ]);
  });

  it("has no rules for a question that was saved without any", async () => {
    expect((await questionsOf([field({ source_field: "q", type: "phone" })]))[0]!.rules).toBeNull();
  });

  it("carries the event's time zone, and UTC for an event that has none saved", async () => {
    const zone = async () => {
      const state = await pageWith([]);
      return state.kind === "open" ? state.form.event.timezone : state.kind;
    };
    expect(await zone()).toBe("Europe/Warsaw");
    for (const none of ["", null]) {
      vi.mocked(db.event.findUnique).mockResolvedValueOnce({ ...row, timezone: none } as never);
      expect(await zone(), String(none)).toBe("UTC");
    }
  });

  describe("an icon, a condition and suggestions", () => {
    const parking = field({ source_field: "parking", type: "boolean" });
    const plate = (rules: RegistrantFormField["rules"], overrides: Partial<RegistrantFormField> = {}) =>
      field({ source_field: "plate", type: "text", rules, ...overrides });
    const when = { field: "parking", value: true } as const;
    const keysOf = async (fields: RegistrantFormField[]) => (await questionsOf(fields)).map((q) => q.key);

    it("reads them into fields of their own, and keeps only the format rules in `rules`", async () => {
      const [, drawn] = await questionsOf([
        parking,
        plate({ icon: "car", show_when: when, suggestions: ["WA 1", "KR 2"], min_length: 2, max_length: 9, digits_only: false, example: "WA 12345" }),
      ]);
      expect(drawn).toEqual({
        key: "plate",
        label: "plate",
        description: null,
        required: false,
        type: "text",
        options: [],
        rules: { min_length: 2, max_length: 9, digits_only: false, example: "WA 12345" },
        icon: "car",
        showWhen: when,
        suggestions: ["WA 1", "KR 2"],
      });
    });

    it("has no format rules for a question that has only an icon, a condition or suggestions", async () => {
      const drawn = await questionsOf([parking, plate({ icon: "car", show_when: when, suggestions: ["WA 1"] })]);
      expect(drawn[1]!.rules).toBeNull();
    });

    it("has none of the three for a question saved without rules", async () => {
      const [drawn] = await questionsOf([plate(undefined)]);
      expect([drawn!.icon, drawn!.showWhen, drawn!.suggestions]).toEqual([null, null, []]);
    });

    it("keeps the icon of a question of every type, which all take one", async () => {
      const types = ["text", "long_text", "date", "datetime", "phone", "select", "boolean"] as const;
      const drawn = await questionsOf(
        types.map((type) => field({ source_field: type, type, rules: { icon: "pin" }, options: type === "select" ? ["One"] : undefined })),
      );
      expect(drawn.map((q) => [q.type, q.icon])).toEqual(types.map((type) => [type, "pin"]));
    });

    it("offers suggestions on a text question only, whatever a row holds", async () => {
      const suggestions = ["One", "Two"];
      const drawn = await questionsOf(
        (["text", "long_text", "phone", "date", "select", "boolean"] as const).map((type) =>
          field({ source_field: type, type, rules: { suggestions }, options: type === "select" ? ["One"] : undefined }),
        ),
      );
      expect(drawn.map((q) => [q.key, q.suggestions])).toEqual([
        ["text", suggestions],
        ["long_text", []],
        ["phone", []],
        ["date", []],
        ["select", []],
        ["boolean", []],
      ]);
    });

    it("draws a question with a condition, in the organiser's order, even before the question it names", async () => {
      expect(await keysOf([plate({ show_when: when }), parking])).toEqual(["plate", "parking"]);
    });

    it("draws a question under a choice, for an option of it", async () => {
      const day = field({ source_field: "day", type: "select", options: ["Both days", "Day 1"] });
      const hotel = field({ source_field: "hotel", rules: { show_when: { field: "day", value: "Both days" } } });
      expect(await keysOf([day, hotel])).toEqual(["day", "hotel"]);
    });

    it("leaves out a question with a condition that nothing can meet, whatever it asks, and does not close the form for it", async () => {
      const nothingToShow: Array<[string, RegistrantFormField[]]> = [
        ["a question that is not on the page", [plate({ show_when: when })]],
        ["a question that is off the form", [{ ...parking, show_on_form: false }, plate({ show_when: when })]],
        ["a question that is not a Yes/No or a choice", [field({ source_field: "parking", type: "text" }), plate({ show_when: when })]],
        ["a question that has a condition of its own", [parking, field({ source_field: "mid", rules: { show_when: when } }), plate({ show_when: { field: "mid", value: true } })]],
        ["the question itself", [plate({ show_when: { field: "plate", value: true } })]],
        ["a choice with no choices", [field({ source_field: "parking", type: "select" }), plate({ show_when: when })]],
      ];
      for (const [name, fields] of nothingToShow) {
        expect((await keysOf(fields)).includes("plate"), name).toBe(false);
        expect(await pageWith([...fields, plate({ show_when: when }, { required: true })]), `${name}, required`).not.toEqual({ kind: "not_found" });
      }
    });

    it("does not ask a required question that nothing can show, so it does not close the form", async () => {
      const state = await pageWith([plate({ show_when: when }, { required: true })]);
      expect(state.kind).toBe("open");
      if (state.kind === "open") expect(state.form.questions).toEqual([]);
    });

    it("closes the form for a required question it cannot draw when a guest can ask it, and not when nothing can", async () => {
      const stuck = (overrides: Partial<RegistrantFormField>) => field({ source_field: "later", type: unknownType, required: true, ...overrides });
      expect(await pageWith([parking, stuck({ rules: { show_when: when } })])).toEqual({ kind: "not_found" });
      expect((await pageWith([stuck({ rules: { show_when: when } })])).kind).toBe("open");
      expect(await pageWith([stuck({})])).toEqual({ kind: "not_found" });
      const noChoices = field({ source_field: "pick", type: "select", required: true, options: [], rules: { show_when: when } });
      expect(await pageWith([parking, noChoices])).toEqual({ kind: "not_found" });
      expect((await pageWith([noChoices])).kind).toBe("open");
    });

    it("closes the form for a required question it cannot draw only when the answer its condition asks for can be given", async () => {
      const stuck = (show_when: { field: string; value: string | true }) =>
        field({ source_field: "later", type: unknownType, required: true, rules: { show_when } });
      const meal = field({ source_field: "meal", type: "select", options: ["Standard", "Vegan"] });
      expect(await pageWith([meal, stuck({ field: "meal", value: "Vegan" })])).toEqual({ kind: "not_found" });
      // An option that was removed, or an answer a Yes/No cannot have, shows nothing, so nobody is stuck.
      expect((await pageWith([meal, stuck({ field: "meal", value: "Kosher" })])).kind).toBe("open");
      expect((await pageWith([parking, stuck({ field: "parking", value: "maybe" })])).kind).toBe("open");
      // A tick can only say Yes; a list of Yes and No can say No as well.
      expect((await pageWith([parking, stuck({ field: "parking", value: "false" })])).kind).toBe("open");
      expect(await pageWith([{ ...parking, required: true }, stuck({ field: "parking", value: "false" })])).toEqual({ kind: "not_found" });
    });

    it("leaves out a question whose condition asks for an answer its question cannot have, and does not close the form for it", async () => {
      const day = field({ source_field: "day", type: "select", options: ["Both days", "Day 1"] });
      const hotel = (value: string, overrides: Partial<RegistrantFormField> = {}) =>
        field({ source_field: "hotel", rules: { show_when: { field: "day", value } }, ...overrides });
      expect(await keysOf([day, hotel("Both days")])).toEqual(["day", "hotel"]);
      expect(await keysOf([day, hotel("Day 3")])).toEqual(["day"]);
      expect(await keysOf([parking, plate({ show_when: { field: "parking", value: "false" } })])).toEqual(["parking"]);
      expect((await pageWith([day, hotel("Day 3", { required: true })])).kind).toBe("open");
    });

    it("does not draw an optional question it cannot draw, under a condition or not", async () => {
      expect(await keysOf([parking, field({ source_field: "later", type: unknownType, rules: { show_when: when } })])).toEqual(["parking"]);
    });
  });
});

describe("loadRegistrationPage, and the section for a guest's companion", () => {
  const field = (overrides: Partial<RegistrantFormField> & Pick<RegistrantFormField, "source_field">): RegistrantFormField => ({
    label: overrides.source_field,
    show_on_form: true,
    ...overrides,
  });
  /** The page of an event that takes `maxCompanions` companions and has `fields`. */
  async function pageOf(maxCompanions: number, fields: RegistrantFormField[] = []) {
    vi.mocked(loadRegistrantFormFields).mockResolvedValueOnce(fields);
    const withSettings = { event: { findUnique: vi.fn(async () => ({ ...row, registration_settings: { ...row.registration_settings, max_companions: maxCompanions } })) } };
    return loadRegistrationPage(withSettings as unknown as PrismaClient, "nethervane-summit", NOW);
  }
  const formOf = async (maxCompanions: number, fields: RegistrantFormField[] = []) => {
    const state = await pageOf(maxCompanions, fields);
    if (state.kind !== "open") throw new Error(`the form is ${state.kind}`);
    return state.form;
  };

  it("is not there for an event that takes no companion, and the page is what it was", async () => {
    expect((await formOf(0, [field({ source_field: "badge", applies_to: "companion" })])).companion).toBeNull();
  });

  it("is there, with the questions about the companion that are on the form, for an event that takes one", async () => {
    const form = await formOf(1, [
      field({ source_field: "diet", type: "select", options: ["Vegan"] }),
      field({ source_field: "badge", label: "Badge name", required: true, applies_to: "companion" }),
      field({ source_field: "hidden_one", show_on_form: false, applies_to: "companion" }),
    ]);
    expect(form.companion?.max).toBe(1);
    expect(form.companion?.questions.map((q) => [q.key, q.label, q.required])).toEqual([["badge", "Badge name", true]]);
    // The two sets are apart: the guest's own questions hold none of the companion's.
    expect(form.questions.map((q) => q.key)).toEqual(["diet"]);
  });

  it.each([2, 5, 1000])("never takes more than the application allows: %i in the settings is one on the page", async (setting) => {
    expect((await formOf(setting)).companion?.max).toBe(1);
  });

  it("is there with no questions when the organiser asked none about the companion", async () => {
    expect((await formOf(1)).companion).toEqual({ max: 1, questions: [] });
  });

  it("draws the questions about the companion by the rules of the guest's: types, conditions and rules", async () => {
    const form = await formOf(1, [
      field({ source_field: "needs_car", type: "boolean", applies_to: "companion" }),
      field({ source_field: "plate", rules: { show_when: { field: "needs_car", value: true }, max_length: 8 }, applies_to: "companion" }),
      field({ source_field: "notes", type: "long_text", applies_to: "companion" }),
    ]);
    expect(form.companion?.questions.map((q) => [q.key, q.type, q.showWhen])).toEqual([
      ["needs_car", "boolean", null],
      ["plate", "text", { field: "needs_car", value: true }],
      ["notes", "long_text", null],
    ]);
  });

  it("leaves out a question about the companion that waits for a question about the guest: no panel of the companion holds its controller", async () => {
    const form = await formOf(1, [
      field({ source_field: "parking", type: "boolean" }),
      field({ source_field: "plate", required: true, rules: { show_when: { field: "parking", value: true } }, applies_to: "companion" }),
      field({ source_field: "badge", applies_to: "companion" }),
    ]);
    expect(form.companion?.questions.map((q) => q.key)).toEqual(["badge"]);
  });

  it("offers no section, and keeps the form open, when a required question about the companion cannot be drawn", async () => {
    const unknownType = "multi_select" as unknown as RegistrantFormField["type"];
    const state = await pageOf(1, [
      field({ source_field: "diet", required: true }),
      field({ source_field: "later", type: unknownType, required: true, applies_to: "companion" }),
    ]);
    expect(state.kind).toBe("open");
    if (state.kind === "open") {
      expect(state.form.companion).toBeNull();
      expect(state.form.questions.map((q) => q.key)).toEqual(["diet"]);
    }
  });

  it("still closes the form for a required question about the guest that cannot be drawn, whatever the companion's questions are", async () => {
    const unknownType = "multi_select" as unknown as RegistrantFormField["type"];
    expect(await pageOf(1, [field({ source_field: "later", type: unknownType, required: true })])).toEqual({ kind: "not_found" });
  });

  it("is handed to the route with the form, so that the page and the route judge the same section", async () => {
    vi.mocked(loadRegistrantFormFields).mockResolvedValueOnce([field({ source_field: "badge", applies_to: "companion" })]);
    const withSettings = { event: { findUnique: vi.fn(async () => ({ ...row, registration_settings: { ...row.registration_settings, max_companions: 1 } })) } };
    const state = await resolveRegistration(withSettings as unknown as PrismaClient, "nethervane-summit", NOW);
    expect(state.kind).toBe("open");
    if (state.kind === "open") {
      expect(state.form.companion?.questions.map((q) => q.key)).toEqual(["badge"]);
      expect(state.fields.map((f) => f.source_field)).toEqual(["badge"]);
    }
  });
});

describe("resolveConfirmation: the event of a confirmation link", () => {
  const withRow = (changes: Record<string, unknown>) =>
    ({ event: { findUnique: vi.fn(async () => ({ ...row, ...changes })) } }) as unknown as PrismaClient;
  const settings = (changes: Record<string, unknown>) => ({ ...row.registration_settings, ...changes });

  it("opens for an event with registration on, with its id, its page and its contact", async () => {
    const state = await resolveConfirmation(db, "nethervane-summit", NOW);

    expect(state).toMatchObject({ kind: "open", eventId: "evt-1", event: { slug: "nethervane-summit", title: "Nethervane" }, contact: null });
  });

  it("does not ask what the form needs: the way in, the keys of the bot check, the texts and the questions", async () => {
    vi.mocked(resolveAccessMethodAvailability).mockClear();
    vi.mocked(resolveTurnstileKeys).mockClear();
    vi.mocked(resolveAccessMethodAvailability).mockResolvedValue(availability(false));
    vi.mocked(resolveTurnstileKeys).mockResolvedValue({ state: "incomplete" });
    vi.mocked(loadRegistrantFormFields).mockClear();

    expect((await resolveConfirmation(db, "nethervane-summit", NOW)).kind).toBe("open");
    expect((await resolveConfirmation(withRow({ registration_settings: settings({ access_methods: ["password"] }) }), "nethervane-summit", NOW)).kind).toBe("open");

    expect(resolveAccessMethodAvailability).not.toHaveBeenCalled();
    expect(resolveTurnstileKeys).not.toHaveBeenCalled();
    expect(loadRegistrantFormFields).not.toHaveBeenCalled();
    // The form itself is closed meanwhile, as the same two answers say.
    expect(await resolveRegistration(db, "nethervane-summit", NOW)).toEqual({ kind: "not_found" });
  });

  it("is not found for an event with registration off, without settings, or archived, and for a slug that cannot be an event's", async () => {
    expect(await resolveConfirmation(withRow({ registration_settings: settings({ mode: null }) }), "nethervane-summit", NOW)).toEqual({ kind: "not_found" });
    expect(await resolveConfirmation(withRow({ registration_settings: null }), "nethervane-summit", NOW)).toEqual({ kind: "not_found" });
    expect(await resolveConfirmation(withRow({ archived_at: new Date("2026-10-01T00:00:00Z") }), "nethervane-summit", NOW)).toEqual({ kind: "not_found" });
    const untouched = withRow({});
    expect(await resolveConfirmation(untouched, "Bad Slug", NOW)).toEqual({ kind: "not_found" });
    expect(untouched.event.findUnique).not.toHaveBeenCalled();
    expect(await resolveConfirmation({ event: { findUnique: vi.fn(async () => null) } } as unknown as PrismaClient, "no-such-event", NOW)).toEqual({ kind: "not_found" });
  });

  it("is closed, with the event, once the event is over", async () => {
    const state = await resolveConfirmation(db, "nethervane-summit", new Date("2099-05-15T12:00:00Z"));

    expect(state).toMatchObject({ kind: "closed", page: { event: { title: "Nethervane" } } });
  });

  it("lets the same events through, shut out and close as the form does, which has the same rule", async () => {
    const rows: Array<Record<string, unknown>> = [
      {},
      { registration_settings: settings({ mode: null }) },
      { registration_settings: null },
      { archived_at: new Date("2026-10-01T00:00:00Z") },
    ];
    for (const now of [NOW, new Date("2099-05-15T12:00:00Z")]) {
      for (const changes of rows) {
        const fake = withRow(changes);
        expect((await resolveConfirmation(fake, "nethervane-summit", now)).kind, JSON.stringify(changes)).toBe(
          (await resolveRegistration(fake, "nethervane-summit", now)).kind,
        );
      }
    }
  });
});

describe("the password as the way in (D-C3)", () => {
  const HASH = "$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHQ$aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaGhhc2g";
  const withSettings = (changes: Record<string, unknown>) =>
    ({
      event: { findUnique: vi.fn(async () => ({ ...row, registration_settings: { ...row.registration_settings, access_methods: ["password"], password_hash: HASH, ...changes } })) },
    }) as unknown as PrismaClient;
  const passwordAvailability = (available: boolean) => [
    { method: "link" as const, enabled: false, available: false, blockedBy: null },
    { method: "password" as const, enabled: true, available, blockedBy: null },
    { method: "sso" as const, enabled: false, available: false, blockedBy: null },
  ];
  const OVER = new Date("2099-05-15T12:00:00Z");

  beforeEach(() => {
    vi.mocked(resolveAccessMethodAvailability).mockResolvedValue(passwordAvailability(true));
  });

  it("opens an event whose way in is the password and which has one, and asks for the password on its page", async () => {
    const state = await resolveRegistration(withSettings({}), "nethervane-summit", NOW);

    expect(state.kind).toBe("open");
    if (state.kind === "open") {
      expect(state.form.needsPassword).toBe(true);
      expect(state.access).toEqual({ method: "password", passwordHash: HASH });
    }
  });

  it("gives the hash to the route that checks the password, and never to the page: the model of the page holds no word of it", async () => {
    const fake = withSettings({});
    const resolved = await resolveRegistration(fake, "nethervane-summit", NOW);
    const page = await loadRegistrationPage(fake, "nethervane-summit", NOW);

    expect(JSON.stringify(page)).not.toContain(HASH);
    expect(JSON.stringify(page)).not.toContain("argon2");
    expect(page).toEqual({ kind: "open", form: resolved.kind === "open" ? resolved.form : null });
    expect(page.kind === "open" ? Object.keys(page.form) : []).not.toContain("passwordHash");
  });

  it("is not found while the event has no password, over or not: as good as off", async () => {
    for (const passwordHash of [null, undefined, ""]) {
      const fake = withSettings({ password_hash: passwordHash });
      expect(await resolveRegistration(fake, "nethervane-summit", NOW), String(passwordHash)).toEqual({ kind: "not_found" });
      expect(await resolveRegistration(fake, "nethervane-summit", OVER), String(passwordHash)).toEqual({ kind: "not_found" });
      expect(await loadRegistrationPage(fake, "nethervane-summit", NOW)).toEqual({ kind: "not_found" });
    }
  });

  it("is closed, like any event, once it is over, when it has a password", async () => {
    expect((await resolveRegistration(withSettings({}), "nethervane-summit", OVER)).kind).toBe("closed");
  });

  it("is not found while the password is not available: the system administrator has not allowed it, or the keys of the bot check are not ready", async () => {
    vi.mocked(resolveAccessMethodAvailability).mockResolvedValue(passwordAvailability(false));
    expect(await resolveRegistration(withSettings({}), "nethervane-summit", NOW)).toEqual({ kind: "not_found" });

    vi.mocked(resolveAccessMethodAvailability).mockResolvedValue(passwordAvailability(true));
    vi.mocked(resolveTurnstileKeys).mockResolvedValue({ state: "incomplete" });
    expect(await resolveRegistration(withSettings({}), "nethervane-summit", NOW)).toEqual({ kind: "not_found" });
  });

  it("asks the availability of the way the event has, not of the link: an event of the link is not opened by a password that is available", async () => {
    vi.mocked(resolveAccessMethodAvailability).mockResolvedValue(passwordAvailability(true));

    expect(await resolveRegistration(withSettings({ access_methods: ["link"], password_hash: null }), "nethervane-summit", NOW)).toEqual({ kind: "not_found" });
  });

  it("opens an event of the link as the link, whether or not a hash was left in its settings, and asks for no password", async () => {
    vi.mocked(resolveAccessMethodAvailability).mockResolvedValue(availability(true));
    for (const hash of [null, HASH]) {
      const state = await resolveRegistration(withSettings({ access_methods: ["link"], password_hash: hash }), "nethervane-summit", NOW);

      expect(state.kind).toBe("open");
      if (state.kind === "open") {
        expect(state.access).toEqual({ method: "link" });
        expect(state.form.needsPassword).toBe(false);
      }
    }
  });

  it("is not found for a way in that is not built, for none, for more than one, and for the company sign-in while no provider is chosen", async () => {
    for (const access_methods of [["sso"], [], ["password", "link"], ["link", "password"], ["unknown"]]) {
      expect(await resolveRegistration(withSettings({ access_methods }), "nethervane-summit", NOW), access_methods.join()).toEqual({ kind: "not_found" });
    }
  });
});

describe("the own boxes of the form (D-E9)", () => {
  beforeEach(() => {
    vi.mocked(resolveAccessMethodAvailability).mockResolvedValue(availability(true));
  });

  it("reads no column for the look of the boxes: every form has its own", async () => {
    const fake = { event: { findUnique: vi.fn(async () => row) } };
    await loadRegistrationPage(fake as unknown as PrismaClient, "nethervane-summit", NOW);
    expect(fake.event.findUnique).toHaveBeenCalledTimes(1);
    const select = (fake.event.findUnique.mock.calls[0] as unknown as [{ select: { registration_settings: { select: Record<string, boolean> } } }])[0].select;
    expect(select.registration_settings.select).not.toHaveProperty("styled_form_controls");
  });
});

describe("the company sign-in as the way in (D-C4)", () => {
  const withSettings = (changes: Record<string, unknown> = {}) =>
    ({
      event: {
        findUnique: vi.fn(async () => ({
          ...row,
          registration_settings: { ...row.registration_settings, access_methods: ["sso"], sso_provider_id: "idp-1", sso_claim_name: null, sso_claim_values: [], ...changes },
        })),
      },
    }) as unknown as PrismaClient;
  const ssoAvailability = (available: boolean) => [
    { method: "link" as const, enabled: false, available: false, blockedBy: null },
    { method: "password" as const, enabled: false, available: false, blockedBy: null },
    { method: "sso" as const, enabled: true, available, blockedBy: available ? null : ("identity_provider" as const) },
  ];
  const OVER = new Date("2099-05-15T12:00:00Z");

  beforeEach(() => {
    vi.mocked(resolveAccessMethodAvailability).mockResolvedValue(ssoAvailability(true));
    vi.mocked(resolveGuestSsoProvider).mockResolvedValue(readyProvider());
  });

  /** The provider of the company sign-in, with the claims it maps and lists (the catalog reads them). */
  const readyProvider = (extra: Array<{ claim: string; label: string }> = [{ claim: "company_name", label: "Company" }, { claim: "department", label: "Department" }]) =>
    ({
      state: "ready" as const,
      provider: {
        id: "idp-1",
        claim_given_name: "given_name",
        claim_family_name: "family_name",
        claim_name: "name",
        claim_email: "email",
        claim_groups: "groups",
        claim_phone: "phone_number",
        extra_claims: extra,
      } as never,
    });

  it("opens an event whose way in is the company sign-in while the provider chosen for guests is available, and tells the route which", async () => {
    const state = await resolveRegistration(withSettings(), "nethervane-summit", NOW);

    expect(state.kind).toBe("open");
    if (state.kind !== "open") return;
    expect(state.access).toEqual({ method: "sso", providerId: "idp-1", restriction: null, fieldClaims: [] });
    expect(state.form.needsSso).toBe(true);
    expect(state.form.needsPassword).toBe(false);
  });

  it("needs no Turnstile keys: the form stands behind a sign-in, so it opens without them and holds no site key", async () => {
    vi.mocked(resolveTurnstileKeys).mockResolvedValue({ state: "incomplete" });

    const state = await resolveRegistration(withSettings(), "nethervane-summit", NOW);

    expect(state.kind).toBe("open");
    expect(state.kind === "open" ? state.form.turnstileSiteKey : null).toBe("");
  });

  it("holds no site key even when the keys are saved, and no link to confirm: the provider vouches for the address (D-C5)", async () => {
    const state = await resolveRegistration(withSettings({ verify_email: true }), "nethervane-summit", NOW);

    expect(state.kind === "open" ? state.form.turnstileSiteKey : null).toBe("");
    expect(state.kind === "open" ? state.form.verifyEmail : null).toBe(false);
    // Only for the company sign-in: the link, with the same setting, still confirms the address.
    vi.mocked(resolveAccessMethodAvailability).mockResolvedValue(availability(true));
    const link = await resolveRegistration(withSettings({ access_methods: ["link"], verify_email: true }), "nethervane-summit", NOW);
    expect(link.kind === "open" ? link.form.verifyEmail : null).toBe(true);
  });

  it("reads the restriction of the event: one claim and the values that may register", async () => {
    const state = await resolveRegistration(
      withSettings({ sso_claim_name: "tid", sso_claim_values: ["tenant-a", "tenant-b"] }),
      "nethervane-summit",
      NOW,
    );

    expect(state.kind === "open" ? state.access : null).toEqual({
      method: "sso",
      providerId: "idp-1",
      restriction: { name: "tid", values: ["tenant-a", "tenant-b"] },
      fieldClaims: [],
    });
  });

  it("reads the claims the event fills the fields of its form from: the ones it has, in the order of the form, and none for a field with none", async () => {
    const state = await resolveRegistration(
      withSettings({ ask_company: true, ask_department: true, sso_first_name_claim: "given_name", sso_company_claim: "company_name", sso_department_claim: "department" }),
      "nethervane-summit",
      NOW,
    );

    expect(state.kind === "open" ? state.access : null).toMatchObject({
      method: "sso",
      fieldClaims: [
        { field: "first_name", claim: "given_name" },
        { field: "company", claim: "company_name" },
        { field: "department", claim: "department" },
      ],
    });
  });

  it("leaves out the claim of the company or the department while the form does not ask for it, and keeps the others", async () => {
    const state = await resolveRegistration(
      withSettings({ ask_company: false, ask_department: true, sso_first_name_claim: "given_name", sso_company_claim: "company_name", sso_department_claim: "department" }),
      "nethervane-summit",
      NOW,
    );

    expect(state.kind === "open" ? state.access : null).toMatchObject({
      fieldClaims: [
        { field: "first_name", claim: "given_name" },
        { field: "department", claim: "department" },
      ],
    });
  });

  it("keeps only the claims the provider lists now: one it took off its list since is no field's claim, so a sign-in made before cannot go on supplying it", async () => {
    vi.mocked(resolveGuestSsoProvider).mockResolvedValue(readyProvider([{ claim: "department", label: "Department" }]));

    const state = await resolveRegistration(
      withSettings({ ask_company: true, ask_department: true, sso_first_name_claim: "given_name", sso_company_claim: "company_name", sso_department_claim: "department" }),
      "nethervane-summit",
      NOW,
    );

    expect(state.kind === "open" ? state.access : null).toMatchObject({
      fieldClaims: [
        { field: "first_name", claim: "given_name" },
        { field: "department", claim: "department" },
      ],
    });
  });

  it("asks the database for the four claim columns, and for no value of the provider", async () => {
    const fake = withSettings();
    await resolveRegistration(fake, "nethervane-summit", NOW);
    const calls = (fake as unknown as { event: { findUnique: { mock: { calls: unknown[][] } } } }).event.findUnique.mock.calls;
    const select = (calls[0] as unknown as [{ select: { registration_settings: { select: Record<string, boolean> } } }])[0].select.registration_settings.select;

    expect([select["sso_first_name_claim"], select["sso_last_name_claim"], select["sso_company_claim"], select["sso_department_claim"]]).toEqual([true, true, true, true]);
  });

  it("reads a restriction that is half there as none, and never as one nobody can meet", async () => {
    for (const changes of [{ sso_claim_name: "tid", sso_claim_values: [] }, { sso_claim_name: null, sso_claim_values: ["tenant-a"] }]) {
      const state = await resolveRegistration(withSettings(changes), "nethervane-summit", NOW);

      expect(state.kind === "open" ? state.access : null, JSON.stringify(changes)).toMatchObject({ restriction: null });
    }
  });

  it("reads the provider of the event from its own column, and asks for the state of that one", async () => {
    await resolveRegistration(withSettings({ sso_provider_id: "idp-event" }), "nethervane-summit", NOW);

    expect(resolveGuestSsoProvider).toHaveBeenCalledWith(expect.anything(), "idp-event");
  });

  it("is not found while the event has chosen no provider: no look at the provider is made", async () => {
    vi.mocked(resolveGuestSsoProvider).mockClear();

    expect(await resolveRegistration(withSettings({ sso_provider_id: null }), "nethervane-summit", NOW)).toEqual({ kind: "not_found" });
    expect(resolveGuestSsoProvider).not.toHaveBeenCalled();
  });

  it("is not found while the provider of the event is not ready: switched off, or gone", async () => {
    for (const state of ["disabled", "missing", "not_selected"] as const) {
      vi.mocked(resolveGuestSsoProvider).mockResolvedValue({ state });
      expect(await resolveRegistration(withSettings(), "nethervane-summit", NOW), state).toEqual({ kind: "not_found" });
    }
  });

  it("is not found while the system has not enabled the company sign-in", async () => {
    vi.mocked(resolveAccessMethodAvailability).mockResolvedValue(ssoAvailability(false));
    expect(await resolveRegistration(withSettings(), "nethervane-summit", NOW)).toEqual({ kind: "not_found" });
  });

  it("does not look for a provider for the link or the password", async () => {
    vi.mocked(resolveGuestSsoProvider).mockClear();
    vi.mocked(resolveAccessMethodAvailability).mockResolvedValue(availability(true));

    await resolveRegistration(withSettings({ access_methods: ["link"] }), "nethervane-summit", NOW);
    expect(resolveGuestSsoProvider).not.toHaveBeenCalled();
  });

  it("asks the availability of the company sign-in, not of the link: a link that is available does not open it", async () => {
    vi.mocked(resolveAccessMethodAvailability).mockResolvedValue(availability(true));

    expect(await resolveRegistration(withSettings(), "nethervane-summit", NOW)).toEqual({ kind: "not_found" });
  });

  it("is closed, like any event, once it is over", async () => {
    expect((await resolveRegistration(withSettings(), "nethervane-summit", OVER)).kind).toBe("closed");
  });

  it("keeps the provider, the restriction and everything of the person out of the model of the page", async () => {
    const fake = withSettings({ sso_claim_name: "tid", sso_claim_values: ["tenant-secret-guid"] });
    const page = await loadRegistrationPage(fake, "nethervane-summit", NOW);

    const text = JSON.stringify(page);
    expect(text).not.toContain("idp-1");
    expect(text).not.toContain("tenant-secret-guid");
    expect(text).not.toContain("restriction");
    expect(page.kind === "open" ? Object.keys(page.form) : []).not.toContain("access");
  });

  it("leaves the link and the password as they were: no sign-in asked, the site key still there", async () => {
    vi.mocked(resolveAccessMethodAvailability).mockResolvedValue(availability(true));
    const link = await resolveRegistration(withSettings({ access_methods: ["link"] }), "nethervane-summit", NOW);

    expect(link.kind === "open" ? link.form.needsSso : null).toBe(false);
    expect(link.kind === "open" ? link.form.turnstileSiteKey : null).toBe("site-key");
  });
});

describe("the footer the organisation chose (J)", () => {
  const withFooter = (guest_footer: unknown, name = "Nethervane Partners") =>
    ({ event: { findUnique: vi.fn(async () => ({ ...row, organization: { ...row.organization, name, guest_footer } })) } }) as unknown as PrismaClient;
  const OVER_DATE = new Date("2099-05-15T12:00:00Z");

  beforeEach(() => {
    vi.mocked(resolveAccessMethodAvailability).mockResolvedValue(availability(true));
  });

  it("asks the database for the name of the organisation and its footer, with the rest of the event, in the one read", async () => {
    const fake = withFooter({ text: null, powered_by: true });

    await loadRegistrationPage(fake, "nethervane-summit", NOW);

    const calls = (fake as unknown as { event: { findUnique: { mock: { calls: unknown[][] } } } }).event.findUnique.mock.calls;
    const select = (calls[0] as unknown as [{ select: { organization: { select: Record<string, boolean> } } }])[0].select.organization.select;
    expect([select["name"], select["guest_footer"]]).toEqual([true, true]);
  });

  it("gives the form today's sentence and the product line for an organisation that chose nothing", async () => {
    const state = await loadRegistrationPage(withFooter({ text: null, powered_by: true }), "nethervane-summit", NOW);

    expect(state.kind === "open" ? state.form.footer : null).toEqual({ organisation: "Nethervane Partners", setting: { text: null, powered_by: true } });
  });

  it("gives the form the text and the switch the organisation chose, and its name for {organisation}", async () => {
    const state = await loadRegistrationPage(withFooter({ text: "Questions? Write to {contact_email}.", powered_by: false }, "Cavelmoor Ltd"), "nethervane-summit", NOW);

    expect(state.kind === "open" ? state.form.footer : null).toEqual({
      organisation: "Cavelmoor Ltd",
      setting: { text: "Questions? Write to {contact_email}.", powered_by: false },
    });
  });

  it.each([[null], ["Questions?"], [[]], [{}], [{ text: 7, powered_by: true }], [{ text: "Write to {phone}", powered_by: true }]])(
    "reads a footer that is %j as today's sentence, not as an error on a guest page",
    async (guest_footer) => {
      const state = await loadRegistrationPage(withFooter(guest_footer), "nethervane-summit", NOW);

      expect(state.kind === "open" ? state.form.footer.setting.text : "not open").toBeNull();
    },
  );

  it("gives the page of an event that is over the same footer", async () => {
    const state = await loadRegistrationPage(withFooter({ text: "", powered_by: false }), "nethervane-summit", OVER_DATE);

    expect(state.kind === "closed" ? state.page.footer.setting : null).toEqual({ text: "", powered_by: false });
  });

  it("gives the pages of a confirmation link the same footer, open or over", async () => {
    const fake = withFooter({ text: "Ask us.", powered_by: true });

    const open = await resolveConfirmation(fake, "nethervane-summit", NOW);
    const over = await resolveConfirmation(fake, "nethervane-summit", OVER_DATE);

    expect(open.kind === "open" ? open.footer.setting.text : null).toBe("Ask us.");
    expect(over.kind === "closed" ? over.page.footer.setting.text : null).toBe("Ask us.");
  });
});

describe("the footer the event wrote itself (J2)", () => {
  const ORG_FOOTER = { text: "Write to the organisation.", powered_by: true };
  const OWN_FOOTER = { text: "Questions about parking? Write to {contact_email}.", powered_by: false };
  const withBoth = (eventFooter: unknown, organisationFooter: unknown = ORG_FOOTER) =>
    ({
      event: {
        findUnique: vi.fn(async () => ({
          ...row,
          organization: { ...row.organization, guest_footer: organisationFooter },
          registration_settings: { ...row.registration_settings, guest_footer: eventFooter },
        })),
      },
    }) as unknown as PrismaClient;
  const OVER_DATE = new Date("2099-05-15T12:00:00Z");

  beforeEach(() => {
    vi.mocked(resolveAccessMethodAvailability).mockResolvedValue(availability(true));
  });

  it("asks the database for the footer of the event with the rest of its settings, in the one read", async () => {
    const fake = withBoth(null);

    await loadRegistrationPage(fake, "nethervane-summit", NOW);

    const calls = (fake as unknown as { event: { findUnique: { mock: { calls: unknown[][] } } } }).event.findUnique.mock.calls;
    const select = (calls[0] as unknown as [{ select: { registration_settings: { select: Record<string, boolean> } } }])[0].select.registration_settings.select;
    expect(select["guest_footer"]).toBe(true);
  });

  it("gives the form the footer the organisation chose while the event wrote none", async () => {
    const state = await loadRegistrationPage(withBoth(null), "nethervane-summit", NOW);

    expect(state.kind === "open" ? state.form.footer.setting : null).toEqual(ORG_FOOTER);
  });

  it("gives the form the footer the event wrote, its text and its switch, and not the organisation's", async () => {
    const state = await loadRegistrationPage(withBoth(OWN_FOOTER), "nethervane-summit", NOW);

    expect(state.kind === "open" ? state.form.footer : null).toEqual({ organisation: "Nethervane Partners", setting: OWN_FOOTER });
  });

  it("keeps an own footer of the event that is no contact line, which is not the organisation's line", async () => {
    const state = await loadRegistrationPage(withBoth({ text: "", powered_by: false }), "nethervane-summit", NOW);

    expect(state.kind === "open" ? state.form.footer.setting : null).toEqual({ text: "", powered_by: false });
  });

  it("reads an own footer of the event that is not the shape as today's sentence, not as the organisation's text and not as an error", async () => {
    const state = await loadRegistrationPage(withBoth({ text: 7 }), "nethervane-summit", NOW);

    expect(state.kind === "open" ? state.form.footer.setting : null).toEqual({ text: null, powered_by: true });
  });

  it("gives the page of an event that is over, and the pages of a confirmation link, the footer of the event", async () => {
    const fake = withBoth(OWN_FOOTER);

    const closed = await loadRegistrationPage(fake, "nethervane-summit", OVER_DATE);
    const open = await resolveConfirmation(fake, "nethervane-summit", NOW);
    const over = await resolveConfirmation(fake, "nethervane-summit", OVER_DATE);

    expect(closed.kind === "closed" ? closed.page.footer.setting : null).toEqual(OWN_FOOTER);
    expect(open.kind === "open" ? open.footer.setting : null).toEqual(OWN_FOOTER);
    expect(over.kind === "closed" ? over.page.footer.setting : null).toEqual(OWN_FOOTER);
  });
});
