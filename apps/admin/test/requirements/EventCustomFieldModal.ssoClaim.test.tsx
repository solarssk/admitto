// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SSO_QUESTION_CLAIMS_MAX } from "@admitto/shared";
import { ApiError } from "../../src/api/client.js";
import type { EventCustomFieldDto, EventSsoClaimDto } from "../../src/api/types.js";
import { EventCustomFieldModal } from "../../src/requirements/EventCustomFieldModal.js";
import { CLAIM_HINTS, type SsoQuestionClaims, type SsoQuestionClaimsLoad } from "../../src/requirements/ssoQuestionClaims.js";
import { renderWithToast } from "../test-utils.js";
import { answerField } from "../attendees/answerTypeFixtures.js";

/**
 * "Fill from the company account" (D-C4, a question that takes one claim of the provider): when the picker is on the form, what it offers,
 * what is saved, and the questions that cannot take a claim (a companion's, a sensitive one, a type that is not a short text). The host reads
 * the event's sign-in (`useSsoQuestionClaims`, tested with the card); the editor takes what it read as `ssoClaims`.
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

const NAME: EventSsoClaimDto = { claim: "given_name", label: "First name", kind: "standard" };
const TITLE: EventSsoClaimDto = { claim: "jobTitle", label: "Job title", kind: "extra" };
const TEAM: EventSsoClaimDto = { claim: "teamName", label: "Team", kind: "extra" };
const OFFER: SsoQuestionClaims = { used: true, hasProvider: true, claims: [NAME, TITLE, TEAM] };

const load = (claims: SsoQuestionClaims | null = OFFER, extra: Partial<SsoQuestionClaimsLoad> = {}): SsoQuestionClaimsLoad => ({
  claims,
  error: null,
  retry: vi.fn(),
  retrying: false,
  slow: false,
  waiting: false,
  ...extra,
});

const title = answerField("job_title", "Job title", "text", { show_on_form: true, rules: { max_length: 40, sso_claim: "jobTitle" } });
const badge = answerField("badge", "Badge name", "text", { show_on_form: true });
const notes = answerField("notes", "Notes", "long_text", { show_on_form: true });
const EVENT = [title, badge, notes];

/** Opens the editor for `field` (null: a new question); `ssoClaims` is what the host read of the event's sign-in, or "none" for a host that reads nothing. */
async function openEditor(field: EventCustomFieldDto | null, ssoClaims: SsoQuestionClaimsLoad | "none" = load(), fields: readonly EventCustomFieldDto[] = EVENT) {
  renderWithToast(
    <EventCustomFieldModal
      eventId="evt-1"
      field={field}
      fields={fields}
      showOnForm
      ssoClaims={ssoClaims === "none" ? undefined : ssoClaims}
      onClose={vi.fn()}
      onSaved={vi.fn()}
    />,
  );
  await act(async () => {});
}

const PICKER = "Fill from the company account";
const trigger = () => screen.queryByRole("button", { name: new RegExp(`^${PICKER}, `) }) as HTMLButtonElement | null;
const open = () => fireEvent.click(trigger()!);
const choose = (option: string) => {
  open();
  fireEvent.click(within(screen.getByRole("list", { name: PICKER })).getByRole("button", { name: option, exact: true }));
};
const saveButton = () => screen.getByRole("button", { name: /^(Save|Create field)$/ }) as HTMLButtonElement;
const typeLabel = (label: string) => fireEvent.change(screen.getByLabelText("Display label"), { target: { value: label } });
const recipientButton = (name: string) => within(screen.getByRole("group", { name: "Applies to" })).getByRole("button", { name, exact: true });
const patchSent = () => api.update.mock.calls[0]![2] as Record<string, unknown>;
const bodySent = () => api.create.mock.calls[0]![1] as Record<string, unknown>;

describe("the claim control of the question editor while the event's sign-in is being read", () => {
  it("draws the placeholder of a lookup, in the place of the picker, once the read has taken its 200ms, and the picker is not there yet", async () => {
    await openEditor(badge, load(null, { waiting: true }));

    const placeholder = screen.getByRole("status", { name: "Loading the company sign-in" });
    expect(placeholder.querySelectorAll(".at-skeleton").length).toBeGreaterThanOrEqual(2);
    expect(trigger()).toBeNull();
    expect(screen.queryByText("Taking longer than usual…")).toBeNull();
  });

  it("says that it is taking longer than usual after 8 seconds, in the same place, and the rest of the form stays editable", async () => {
    await openEditor(badge, load(null, { waiting: true, slow: true }));

    expect(within(screen.getByRole("status", { name: "Loading the company sign-in" })).getByText(/Taking longer than usual/)).toBeTruthy();
    typeLabel("Job role");
    expect((screen.getByLabelText("Display label") as HTMLInputElement).value).toBe("Job role");
  });

  it("draws nothing before the 200ms are over, and for a question that cannot take a claim", async () => {
    await openEditor(badge, load(null));
    expect(screen.queryByRole("status", { name: "Loading the company sign-in" })).toBeNull();
    cleanup();

    await openEditor(notes, load(null, { waiting: true }));
    expect(screen.queryByRole("status", { name: "Loading the company sign-in" })).toBeNull();
  });
});

describe("when the server refuses a claim", () => {
  it.each([
    ["sso_claim_not_for_companion", /A companion has no company account, so a question about a companion cannot be filled from one\. Reload the page, then clear the claim or make the question about the guest\./],
    ["sso_claim_not_for_sensitive", /The guest always types a sensitive answer, so a sensitive question cannot be filled from the company account\. Reload the page, then clear the claim or turn off Sensitive\./],
  ])("says, in the words of its own cause, why the server refuses the claim (%s), and keeps what was typed", async (code, words) => {
    api.update.mockRejectedValueOnce(new ApiError(422, code, code));
    await openEditor(title);
    choose("Team (teamName)");
    fireEvent.click(saveButton());

    expect(await screen.findByText(words)).toBeTruthy();
    expect(screen.queryByText(/rules do not fit the field/)).toBeNull();
    expect(trigger()!.getAttribute("aria-label")).toBe(`${PICKER}, Team (teamName)`);
    expect(saveButton().disabled).toBe(false);
  });

  it("says the limit in its own words too, and not the generic words about the rules", async () => {
    api.update.mockRejectedValueOnce(new ApiError(422, "sso_question_limit_reached", "sso_question_limit_reached"));
    await openEditor(badge);
    choose("Team (teamName)");
    fireEvent.click(saveButton());

    expect(await screen.findByText(new RegExp(`At most ${SSO_QUESTION_CLAIMS_MAX} questions of an event can be filled`))).toBeTruthy();
    expect(screen.queryByText(/rules do not fit the field/)).toBeNull();
  });
});

describe("the claim picker of the question editor", { timeout: 30_000 }, () => {
  it("is in the Registration form group of a text question, named Fill from the company account, with none chosen for a question that has no claim", async () => {
    await openEditor(badge);
    expect(trigger()).not.toBeNull();
    expect(trigger()!.getAttribute("aria-label")).toBe(`${PICKER}, none selected`);
    expect(within(screen.getByRole("group", { name: "Registration form" })).getByText(PICKER)).toBeTruthy();
    expect(screen.getByText("Not filled: the guest types it")).toBeTruthy();
    expect(screen.getByText(CLAIM_HINTS.normal)).toBeTruthy();
  });

  it("shows the claim the question has, by its name and the name of the claim", async () => {
    await openEditor(title);
    expect(trigger()!.getAttribute("aria-label")).toBe(`${PICKER}, Job title (jobTitle)`);
  });

  it("offers Not filled, then every claim of the provider, an extra claim marked as one", async () => {
    await openEditor(badge);
    open();
    const list = within(screen.getByRole("list", { name: PICKER }));
    expect(list.getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual([
      "Not filled: the guest types it",
      "First name (given_name)",
      "Job title (jobTitle)",
      "Team (teamName)",
    ]);
    // The two extra claims say so; the standard one does not.
    expect(list.getAllByText("Extra claim of the provider")).toHaveLength(2);
  });

  it("saves the claim that was picked, with the rules the question already has", async () => {
    const plain = answerField("badge", "Badge name", "text", { show_on_form: true, rules: { max_length: 20, icon: "users" } });
    await openEditor(plain, load(), [plain]);
    expect(saveButton().disabled).toBe(true);
    choose("Job title (jobTitle)");
    expect(trigger()!.getAttribute("aria-label")).toBe(`${PICKER}, Job title (jobTitle)`);
    expect(saveButton().disabled).toBe(false);
    fireEvent.click(saveButton());
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
    expect(patchSent().rules).toEqual({ max_length: 20, icon: "users", sso_claim: "jobTitle" });
  });

  it("changes the claim, and the other rules stay", async () => {
    await openEditor(title);
    choose("Team (teamName)");
    fireEvent.click(saveButton());
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
    expect(patchSent().rules).toEqual({ max_length: 40, sso_claim: "teamName" });
  });

  it("clears the claim with Not filled: the question keeps its other rules, or has none when the claim was the only one", async () => {
    await openEditor(title);
    choose("Not filled: the guest types it");
    fireEvent.click(saveButton());
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
    expect(patchSent().rules).toEqual({ max_length: 40 });

    cleanup();
    vi.clearAllMocks();
    api.update.mockResolvedValue({});
    const only = answerField("job_title", "Job title", "text", { rules: { sso_claim: "jobTitle" } });
    await openEditor(only, load(), [only]);
    choose("Not filled: the guest types it");
    fireEvent.click(saveButton());
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
    expect(patchSent().rules).toBeNull();
  });

  it("sends nothing about the claim for a save that does not touch it", async () => {
    await openEditor(title);
    fireEvent.change(screen.getByLabelText("Display label"), { target: { value: "Job title of the guest" } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
    expect(patchSent()).not.toHaveProperty("rules");
  });

  it("is saved with a new question", async () => {
    await openEditor(null);
    typeLabel("Job title");
    choose("Job title (jobTitle)");
    fireEvent.click(saveButton());
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
    expect(bodySent()).toMatchObject({ source_field: "job_title", type: "text", rules: { sso_claim: "jobTitle" } });
  });

  it("is left out of the second question that Both makes about the companion", async () => {
    await openEditor(null);
    typeLabel("Job title");
    choose("Job title (jobTitle)");
    fireEvent.click(within(screen.getByRole("group", { name: "Applies to" })).getByRole("button", { name: "Both", exact: true }));
    fireEvent.click(saveButton());
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(2));
    expect(api.create.mock.calls[0]![1]).toMatchObject({ rules: { sso_claim: "jobTitle" } });
    expect(api.create.mock.calls[1]![1]).toMatchObject({ applies_to: "companion" });
    expect(api.create.mock.calls[1]![1]).not.toHaveProperty("rules");
  });
});

describe("the claim picker where it cannot be used", { timeout: 30_000 }, () => {
  it("is not on the form of a question that is not a short text, and comes back with the type", async () => {
    await openEditor(notes);
    expect(trigger()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Text", exact: true }));
    expect(trigger()).not.toBeNull();
  });

  it("is not saved when the type is changed away from text, and the claim comes back when the type does", async () => {
    await openEditor(title);
    expect(trigger()).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Long text" }));
    expect(trigger()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Text", exact: true }));
    expect(trigger()!.getAttribute("aria-label")).toBe(`${PICKER}, Job title (jobTitle)`);
    fireEvent.click(screen.getByRole("button", { name: "Long text" }));
    fireEvent.click(saveButton());
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
    expect(patchSent().type).toBe("long_text");
    // A long text takes the lengths, so they stay; the claim goes.
    expect(patchSent().rules).toEqual({ max_length: 40 });
  });

  it("is left out when the host read nothing, and while the event is being read", async () => {
    await openEditor(badge, "none");
    expect(trigger()).toBeNull();
    cleanup();
    await openEditor(badge, load(null));
    expect(trigger()).toBeNull();
  });

  it("is left out for an event that signs guests in another way, and for a question with no claim", async () => {
    await openEditor(badge, load({ used: false, hasProvider: false, claims: [] }));
    expect(trigger()).toBeNull();
  });

  it("stays for a question that holds a claim in an event that signs guests in another way, says the form ignores it, and can clear it", async () => {
    await openEditor(title, load({ used: false, hasProvider: false, claims: [] }));
    expect(trigger()!.getAttribute("aria-label")).toBe(`${PICKER}, jobTitle (not listed)`);
    expect(screen.getByText(CLAIM_HINTS.notUsed)).toBeTruthy();
    choose("Not filled: the guest types it");
    fireEvent.click(saveButton());
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
    expect(patchSent().rules).toEqual({ max_length: 40 });
  });

  it("is shut for a question about the companion, with the reason, and the claim is not saved with the move", async () => {
    await openEditor(title);
    fireEvent.click(recipientButton("Companion"));
    expect(trigger()!.disabled).toBe(true);
    expect(trigger()!.getAttribute("aria-label")).toBe(`${PICKER}, none selected`);
    expect(screen.getByText(CLAIM_HINTS.companion)).toBeTruthy();
    fireEvent.click(saveButton());
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
    expect(patchSent()).toMatchObject({ applies_to: "companion", rules: { max_length: 40 } });
    expect(patchSent().rules).not.toHaveProperty("sso_claim");
  });

  it("gives the claim back when the question is about the guest again", async () => {
    await openEditor(title);
    fireEvent.click(recipientButton("Companion"));
    fireEvent.click(recipientButton("Guest"));
    expect(trigger()!.disabled).toBe(false);
    expect(trigger()!.getAttribute("aria-label")).toBe(`${PICKER}, Job title (jobTitle)`);
  });

  it("is shut for a sensitive question, with the reason, and the claim is not saved with it", async () => {
    await openEditor(title);
    fireEvent.click(screen.getByRole("switch", { name: /Sensitive/ }));
    expect(trigger()!.disabled).toBe(true);
    expect(screen.getByText(CLAIM_HINTS.sensitive)).toBeTruthy();
    fireEvent.click(saveButton());
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
    expect(patchSent()).toMatchObject({ sensitive: true, rules: { max_length: 40 } });
    expect(patchSent().rules).not.toHaveProperty("sso_claim");
  });

  it("says there is no provider, and there are no claims to pick, and shuts the picker", async () => {
    await openEditor(badge, load({ used: true, hasProvider: false, claims: [] }));
    expect(trigger()!.disabled).toBe(true);
    expect(screen.getByText(CLAIM_HINTS.noProvider)).toBeTruthy();
    cleanup();
    await openEditor(badge, load({ used: true, hasProvider: true, claims: [] }));
    expect(trigger()!.disabled).toBe(true);
    expect(screen.getByText(CLAIM_HINTS.noClaims)).toBeTruthy();
  });

  it("is shut for a question when five others take a claim already, and open for one that has a claim", async () => {
    const claimed = Array.from({ length: SSO_QUESTION_CLAIMS_MAX }, (_, index) =>
      answerField(`claimed_${index}`, `Claimed ${index}`, "text", { rules: { sso_claim: "jobTitle" } }),
    );
    await openEditor(badge, load(), [badge, ...claimed]);
    expect(trigger()!.disabled).toBe(true);
    expect(screen.getByText(CLAIM_HINTS.limit)).toBeTruthy();
    cleanup();
    await openEditor(claimed[0]!, load(), [badge, ...claimed]);
    expect(trigger()!.disabled).toBe(false);
  });

  it("keeps a claim that the provider does not list any more in the list, marked, and says the form ignores it", async () => {
    const old = answerField("job_title", "Job title", "text", { rules: { sso_claim: "oldClaim" } });
    await openEditor(old, load(), [old]);
    expect(trigger()!.getAttribute("aria-label")).toBe(`${PICKER}, oldClaim (not listed)`);
    expect(screen.getByText(CLAIM_HINTS.stale)).toBeTruthy();
  });

  it("says the read failed, with a Retry that reads again, and not the picker", async () => {
    const retry = vi.fn();
    await openEditor(badge, load(null, { error: "Could not read the company sign-in of this event.", retry }));
    expect(trigger()).toBeNull();
    expect(screen.getByText("Could not read the company sign-in of this event.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry reading the company sign-in" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("takes no change while the question is being saved", async () => {
    let finish: (value: object) => void = () => {};
    api.update.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    await openEditor(title);
    choose("Team (teamName)");
    fireEvent.click(saveButton());
    await waitFor(() => expect(trigger()!.disabled).toBe(true));
    await act(async () => finish({}));
  });
});
