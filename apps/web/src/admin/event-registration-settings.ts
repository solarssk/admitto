/**
 * The registration settings of one event, as the organiser reads and saves them (PR 99a): the mode, the way in, the
 * switches of the form, the consents and whether a password is set. Reading them also says whether the event is ready to
 * have registration on (registration/readiness.ts), and saving them refuses to turn it on, or to change the way in or the
 * consents of an event that has it on, while it is not.
 *
 * What the answers hold: the settings, whether a password is set (a yes or a no: the hash is not read into this process
 * at all, so it cannot leave in an answer, a log line or an audit entry, and neither can its length), the address of the
 * form, the readiness checks (fixed keys) and the questions the guest will see. No guest and no secret.
 *
 * Saving is one transaction. It takes the locks of the event's questions and then of its texts, so that two saves cannot
 * interleave (each reads the settings, judges the change and writes), and neither a question nor a text can change between
 * the check and the commit (docs/dev/attendee-erasure.md, "Taking locks: one order"). It takes no seat and changes no
 * registration, so it takes neither the capacity lock nor the registration queue. Turning registration off is never
 * refused, and it never waits for a guest who is sending the form: that guest finds it closed once they hold their locks.
 */
import {
  Prisma,
  REGISTRATION_ACCESS_METHOD,
  REGISTRATION_MODE,
  type PrismaClient,
  type RegistrationAccessMethod,
  type RegistrationMode,
} from "@admitto/db";
import { parseGuestFooter, resolveGuestOrigin, type CustomDomainCheckResult, type CustomDomainStatus, type GuestDomain, type GuestFooter } from "@admitto/shared";
import { loadRegistrantFormFields, writeAdminAuditLog, type RegistrantFormField, type StaffActor } from "@admitto/tickets";
import { normalizeHostname } from "../guest-host/guest-host.js";
import { lockAndLoadLegalGateRows, loadLegalGateRows, publishedConsentKeys } from "../legal/registration-gate.js";
import type { SelectableAccessMethod } from "../registration/access-methods.js";
import type { BotProtectionMode } from "../registration/bot-protection-mode.js";
import { isOver } from "../registration/form-model.js";
import { listSelectableSsoProviders, loadEventSsoProvider, type EventSsoProviderDto, type SelectableSsoProvider } from "../registration/sso-provider.js";
import {
  evaluateRegistrationReadiness,
  loadReadinessEnvironment,
  publicFieldsOf,
  readinessBlockers,
  type PublicFieldDto,
  type ReadinessEnvironment,
  type RegistrationReadinessCheck,
  type RegistrationReadinessKey,
} from "../registration/readiness.js";
import { acquireEventCustomFieldsLock } from "./event-custom-fields-routes.js";

type Client = PrismaClient | Prisma.TransactionClient;

/** The columns of the settings that a person chooses. The password hash is not one of them. */
export type SettingsValues = {
  /** `null`: registration is off. */
  mode: RegistrationMode | null;
  access_methods: RegistrationAccessMethod[];
  waitlist_enabled: boolean;
  verify_email: boolean;
  max_companions: number;
  ask_company: boolean;
  ask_department: boolean;
  consent_keys: string[];
  /** The bot check of the link and password forms of this event. Only a superadmin changes it, and it counts only while the organisation's
   * own switch (`bot_protection` of the answer) is on. */
  bot_protection_enabled: boolean;
  /** A new request keeps where it came from: the guest's time zone, the approximate place of the IP address and the address itself. Only requests that come after the change. */
  keep_origin: boolean;
  /** An accepted guest gets the ticket in the mail that accepts them (on), or an acceptance mail now and the ticket later, when staff send it (off). Only guests accepted after the change. */
  ticket_with_acceptance: boolean;
  /** The company sign-in only (D-C4): the one claim of the provider's token that a guest must hold, and the values that let
   * them register. Both are empty (`null` and `[]`) for no restriction; they move together. */
  sso_claim_name: string | null;
  sso_claim_values: string[];
  /** The company sign-in only: the identity provider guests of this event sign in with. `null` while none is chosen, and always
   * `null` for another way in. */
  sso_provider_id: string | null;
  /** The company sign-in only: for each field of the form that can take its value from the company account, the claim of the provider
   * it is filled from, or `null` when the guest types it. Always `null` for another way in. Only a claim the provider lists can be picked. */
  sso_first_name_claim: string | null;
  sso_last_name_claim: string | null;
  sso_company_claim: string | null;
  sso_department_claim: string | null;
  /** The footer of this event's guest pages and registration mails: its own, or `null` while it follows the organisation's (`organisation_footer`). */
  guest_footer: GuestFooter | null;
};

/** What an event without a settings row has: registration off, and everything else as the columns default. A test keeps the
 * two together, so a guest's form and this answer cannot disagree about a new event. */
export function defaultSettings(): SettingsValues {
  return {
    mode: null,
    access_methods: [],
    waitlist_enabled: true,
    verify_email: true,
    max_companions: 0,
    ask_company: false,
    ask_department: false,
    consent_keys: [],
    bot_protection_enabled: true,
    keep_origin: true,
    ticket_with_acceptance: true,
    sso_claim_name: null,
    sso_claim_values: [],
    sso_provider_id: null,
    sso_first_name_claim: null,
    sso_last_name_claim: null,
    sso_company_claim: null,
    sso_department_claim: null,
    guest_footer: null,
  };
}

/**
 * How the event's own address for guests stands (D-C6), for the warning on the Registration tab of Event settings. Read only here: a superadmin sets the
 * address and asks for a check elsewhere (./event-custom-domain-routes.ts). The address is not personal data, and guests see it in
 * every link they are sent.
 */
export type OwnAddressDto = {
  domain: string;
  status: CustomDomainStatus;
  /** What the last check found, null before the first. */
  check_result: CustomDomainCheckResult | null;
  /** The check has found it working once, so guests' links use it. */
  verified: boolean;
  checked_at: string | null;
};

export type RegistrationSettingsDto = SettingsValues & {
  /** The provider the event chose (`sso_provider_id`) with its name, kind and state, or null for no choice. */
  sso_provider: EventSsoProviderDto | null;
  /** What an event may choose for the company sign-in: the enabled OIDC providers. The organiser who saves the event is not a superadmin,
   * so the list travels with the settings. Id, name and kind only. */
  sso_providers: SelectableSsoProvider[];
  /** Whether the organisation checks guests for bots on the link and password forms: `not_used` when a superadmin switched it off. */
  bot_protection: BotProtectionMode;
  /** Whether a password is stored for the event. Only that: never the hash, never its length. */
  password_set: boolean;
  /** The address guests use: `/r/<slug>` on the event's own address once it is verified (D-C6), else on the instance's. Null while the
   * instance has no address. */
  guest_url: string | null;
  /** The host name of the instance (where an own address is pointed by CNAME), or null while it has no address. */
  instance_host: string | null;
  /** The event's own address and how it stands; null while the event has none. */
  own_address: OwnAddressDto | null;
  readiness: RegistrationReadinessCheck[];
  /** The questions the form asks, in the order it asks them. */
  public_fields: PublicFieldDto[];
  /** What the organisation says at the bottom of the guest pages, which the event follows while `guest_footer` is `null`. Read only here. */
  organisation_footer: GuestFooter;
  /** The name of the organisation: what a footer text may call {organisation}. */
  organisation_name: string;
};

/** A change to the settings: only what is there is changed. */
export type RegistrationSettingsPatch = Partial<Omit<SettingsValues, "access_methods">> & {
  access_methods?: SelectableAccessMethod[];
  /** The provider the caller's screen showed. Sent, and different from the one stored when the save holds its locks: nothing is saved
   * (`sso_provider_changed`), so a restriction set on the screen is never applied to a provider chosen meanwhile by someone else. */
  expected_sso_provider_id?: string | null;
};

/**
 * - `saved`: the settings are as the answer says (also when nothing changed: nothing is written then, and nothing audited);
 * - `not_found`: no such event;
 * - `archived`: the event is archived, and an archived event is read only;
 * - `consent_not_published`: a consent key is not one of the event's published extra consents;
 * - `sso_claim_needs_sso`: the save sets a restriction of the company sign-in, and the way in it leaves the event with is
 *   another;
 * - `sso_claim_superadmin_only`: the save changes the restriction of the company sign-in, and the caller is not a superadmin;
 * - `sso_provider_changed`: the save carries the provider its screen showed (`expected_sso_provider_id`), and the event has another now;
 * - `sso_provider_needs_sso`: the save names a provider, and the way in it leaves the event with is another;
 * - `sso_provider_not_available`: the provider named is not one of the enabled OIDC providers (unknown, switched off, not OIDC);
 * - `sso_field_claim_needs_sso`: the save picks a claim for a field of the form, and the way in it leaves the event with is another;
 * - `sso_field_claim_not_available`: the save picks a claim that the event's provider does not list (or the event has no provider);
 * - `access_method_superadmin_only`: the save changes the way in, and the caller is not a superadmin;
 * - `bot_protection_superadmin_only`: the save turns the bot check of the event on or off, and the caller is not a superadmin;
 * - `sso_provider_superadmin_only`: the save changes the provider of the company sign-in, and the caller is not a superadmin;
 * - `not_ready`: the change needs the event to be ready, and these checks are not met.
 */
export type SettingsUpdate =
  | { kind: "saved"; settings: RegistrationSettingsDto }
  | { kind: "not_found" | "archived" | "consent_not_published" | "sso_claim_needs_sso" | "sso_claim_superadmin_only" | "sso_provider_changed" | "sso_provider_needs_sso" | "sso_provider_not_available" | "sso_provider_superadmin_only" | "sso_field_claim_needs_sso" | "sso_field_claim_not_available" | "access_method_superadmin_only" | "bot_protection_superadmin_only" }
  | { kind: "not_ready"; blockers: RegistrationReadinessKey[] };

export interface SettingsOptions {
  /** The moment the end of the event is judged at; tests set it. The save reads the clock itself once it holds its locks. */
  now?: Date;
  /** The environment the mail provider and the address of the instance are read from. Default: the process's. */
  env?: NodeJS.ProcessEnv;
}

const EVENT_SELECT = {
  slug: true,
  title: true,
  organization_id: true,
  archived_at: true,
  date: true,
  event_hours_start: true,
  event_hours_end: true,
  timezone: true,
  organization: { select: { name: true, guest_footer: true } },
} as const satisfies Prisma.EventSelect;

/** Deliberately without `password_hash`: whether there is one is asked of the database apart (see `readStoredSettings`). */
const SETTINGS_SELECT = {
  mode: true,
  access_methods: true,
  waitlist_enabled: true,
  verify_email: true,
  max_companions: true,
  ask_company: true,
  ask_department: true,
  consent_keys: true,
  bot_protection_enabled: true,
  keep_origin: true,
  ticket_with_acceptance: true,
  sso_claim_name: true,
  sso_claim_values: true,
  sso_provider_id: true,
  sso_first_name_claim: true,
  sso_last_name_claim: true,
  sso_company_claim: true,
  sso_department_claim: true,
  guest_footer: true,
  // Not settings of this form (a superadmin sets the address, ./event-custom-domain-routes.ts), but what the address of the form is.
  custom_domain: true,
  custom_domain_verified_at: true,
  custom_domain_status: true,
  custom_domain_check_result: true,
  custom_domain_checked_at: true,
} as const satisfies Prisma.EventRegistrationSettingsSelect;

type StoredRow = Prisma.EventRegistrationSettingsGetPayload<{ select: typeof SETTINGS_SELECT }>;

function valuesOf(row: StoredRow): SettingsValues {
  return {
    // The database refuses any other value (the CHECK constraints of the table); this keeps the type honest.
    mode: REGISTRATION_MODE.find((mode) => mode === row.mode) ?? null,
    access_methods: REGISTRATION_ACCESS_METHOD.filter((method) => row.access_methods.includes(method)),
    waitlist_enabled: row.waitlist_enabled,
    verify_email: row.verify_email,
    max_companions: row.max_companions,
    ask_company: row.ask_company,
    ask_department: row.ask_department,
    consent_keys: [...row.consent_keys],
    bot_protection_enabled: row.bot_protection_enabled,
    keep_origin: row.keep_origin,
    ticket_with_acceptance: row.ticket_with_acceptance,
    // Both or none, as the table checks; a row that holds one without the other reads as no restriction.
    sso_claim_name: row.sso_claim_values.length > 0 ? row.sso_claim_name : null,
    sso_claim_values: row.sso_claim_name === null ? [] : [...row.sso_claim_values],
    sso_provider_id: row.sso_provider_id,
    sso_first_name_claim: row.sso_first_name_claim,
    sso_last_name_claim: row.sso_last_name_claim,
    sso_company_claim: row.sso_company_claim,
    sso_department_claim: row.sso_department_claim,
    guest_footer: row.guest_footer === null ? null : parseGuestFooter(row.guest_footer),
  };
}

/** What the row says of the event's own address: the columns that choose the host of the links, and the ones that say how it stands. */
type StoredDomain = GuestDomain & Pick<StoredRow, "custom_domain_status" | "custom_domain_check_result" | "custom_domain_checked_at">;

type StoredSettings = { values: SettingsValues; passwordSet: boolean; domain: StoredDomain };

const NO_DOMAIN: StoredDomain = {
  custom_domain: null,
  custom_domain_verified_at: null,
  custom_domain_status: "unchecked",
  custom_domain_check_result: null,
  custom_domain_checked_at: null,
};

/** How the address stands, or null for an event with none. */
function ownAddressOf(domain: StoredDomain): OwnAddressDto | null {
  if (domain.custom_domain === null) return null;
  return {
    domain: domain.custom_domain,
    // The table's CHECKs keep both to their words; this keeps the types honest.
    status: domain.custom_domain_status === "ok" || domain.custom_domain_status === "failing" ? domain.custom_domain_status : "unchecked",
    check_result: domain.custom_domain_check_result as CustomDomainCheckResult | null,
    verified: domain.custom_domain_verified_at !== null,
    checked_at: domain.custom_domain_checked_at?.toISOString() ?? null,
  };
}

async function readStoredSettings(db: Client, eventId: string): Promise<StoredSettings> {
  const row = await db.eventRegistrationSettings.findUnique({ where: { event_id: eventId }, select: SETTINGS_SELECT });
  // A count, not a read: the hash is never loaded.
  const withPassword = await db.eventRegistrationSettings.count({ where: { event_id: eventId, password_hash: { not: null } } });
  return {
    values: row ? valuesOf(row) : defaultSettings(),
    passwordSet: withPassword > 0,
    domain: row ?? NO_DOMAIN,
  };
}

/**
 * The restriction of the company sign-in after a save. It is for that way in alone, so an event that does not have it as its
 * way in has none: a restriction that waits for the way in must not come back by itself when the event returns to the
 * company sign-in (as a password does not).
 */
function claimAfter(
  current: SettingsValues,
  patch: RegistrationSettingsPatch,
  hasSso: boolean,
): Pick<SettingsValues, "sso_claim_name" | "sso_claim_values"> {
  const none = { sso_claim_name: null, sso_claim_values: [] };
  if (!hasSso) return none;
  const name = patch.sso_claim_name === undefined ? current.sso_claim_name : patch.sso_claim_name;
  const values = patch.sso_claim_values === undefined ? current.sso_claim_values : [...new Set(patch.sso_claim_values)];
  // The two move together (a CHECK of the table): a name with no values, or values with no name, is no restriction.
  return name === null || values.length === 0 ? none : { sso_claim_name: name, sso_claim_values: values };
}

/**
 * The provider of the company sign-in after a save. It is for that way in alone: an event that does not have it has none, so a move
 * away clears it (as the restriction, and the CHECK of the table needs it), and a provider that waits for the way in does not come back.
 */
function providerAfter(current: SettingsValues, patch: RegistrationSettingsPatch, hasSso: boolean): string | null {
  if (!hasSso) return null;
  return patch.sso_provider_id === undefined ? current.sso_provider_id : patch.sso_provider_id;
}

/** One field's claim after a save: what the save sends (`null` clears it), else what the event had. */
function pickedClaim(sent: string | null | undefined, stored: string | null, providerChanged: boolean): string | null {
  if (sent !== undefined) return sent;
  // A claim is picked from the list of one provider, and means nothing to another.
  return providerChanged ? null : stored;
}

type FieldClaims = Pick<SettingsValues, "sso_first_name_claim" | "sso_last_name_claim" | "sso_company_claim" | "sso_department_claim">;

/**
 * The claims the fields of the form are filled from after a save. They are for the company sign-in alone, as its restriction and its
 * provider are, so an event that does not have it has none, and one that waits for the way in does not get them back by itself. A new
 * provider clears the ones the event had, unless the same save picks them again.
 */
function fieldClaimsAfter(current: SettingsValues, patch: RegistrationSettingsPatch, hasSso: boolean, providerChanged: boolean): FieldClaims {
  if (!hasSso) return { sso_first_name_claim: null, sso_last_name_claim: null, sso_company_claim: null, sso_department_claim: null };
  return {
    sso_first_name_claim: pickedClaim(patch.sso_first_name_claim, current.sso_first_name_claim, providerChanged),
    sso_last_name_claim: pickedClaim(patch.sso_last_name_claim, current.sso_last_name_claim, providerChanged),
    sso_company_claim: pickedClaim(patch.sso_company_claim, current.sso_company_claim, providerChanged),
    sso_department_claim: pickedClaim(patch.sso_department_claim, current.sso_department_claim, providerChanged),
  };
}

/** The settings with the patch laid over them. A list given twice is kept once. */
function mergeSettings(current: SettingsValues, patch: RegistrationSettingsPatch): SettingsValues {
  const accessMethods = patch.access_methods ?? current.access_methods;
  const hasSso = accessMethods.includes("sso");
  const provider = providerAfter(current, patch, hasSso);
  return {
    mode: patch.mode === undefined ? current.mode : patch.mode,
    access_methods: accessMethods,
    waitlist_enabled: patch.waitlist_enabled ?? current.waitlist_enabled,
    verify_email: patch.verify_email ?? current.verify_email,
    max_companions: patch.max_companions ?? current.max_companions,
    ask_company: patch.ask_company ?? current.ask_company,
    ask_department: patch.ask_department ?? current.ask_department,
    consent_keys: patch.consent_keys === undefined ? current.consent_keys : [...new Set(patch.consent_keys)],
    bot_protection_enabled: patch.bot_protection_enabled ?? current.bot_protection_enabled,
    keep_origin: patch.keep_origin ?? current.keep_origin,
    ticket_with_acceptance: patch.ticket_with_acceptance ?? current.ticket_with_acceptance,
    guest_footer: patch.guest_footer === undefined ? current.guest_footer : patch.guest_footer,
    ...claimAfter(current, patch, hasSso),
    sso_provider_id: provider,
    ...fieldClaimsAfter(current, patch, hasSso, provider !== current.sso_provider_id),
  };
}

function sameValue(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, index) => b.at(index) === item);
  // A footer is two plain values: the same when both are (`null`, which follows the organisation, is only the same as `null`).
  if (isFooterValue(a) && isFooterValue(b)) return a.text === b.text && a.powered_by === b.powered_by;
  return a === b;
}

function isFooterValue(value: unknown): value is GuestFooter {
  return typeof value === "object" && value !== null && "text" in value && "powered_by" in value;
}

/** The settings that differ, by name and new value, in the order of the columns. */
function changedValues(before: SettingsValues, after: SettingsValues): [string, unknown][] {
  const earlier = new Map<string, unknown>(Object.entries(before));
  return Object.entries(after).filter(([name, value]) => !sameValue(earlier.get(name), value));
}

function sameMembers(a: readonly string[], b: readonly string[]): boolean {
  const members = new Set(a);
  return members.size === new Set(b).size && b.every((item) => members.has(item));
}

/**
 * Whether a save has to find the event ready: when it turns registration on, and when it changes the way in (or the provider
 * of the company sign-in) or the consents of an event that has it on. Turning registration off is never judged, and neither is a switch that does not
 * touch what the form needs (the waiting list, the check of the address, the companion, the company and department).
 */
function needsReadiness(before: SettingsValues, after: SettingsValues): boolean {
  if (after.mode === null) return false;
  if (before.mode === null) return true;
  return (
    !sameMembers(before.access_methods, after.access_methods) ||
    !sameMembers(before.consent_keys, after.consent_keys) ||
    before.sso_provider_id !== after.sso_provider_id ||
    // Turning the bot check on can shut a form that has no keys; turning it off never does.
    (!before.bot_protection_enabled && after.bot_protection_enabled)
  );
}

/**
 * Whether a save changes the restriction of the company sign-in that is in force afterwards. The restriction goes with the way in
 * (`claimAfter`), so moving an event away from the company sign-in is no change of it, and a list of the same values is the same.
 */
function changesSsoClaim(before: SettingsValues, after: SettingsValues): boolean {
  if (!after.access_methods.includes("sso")) return false;
  return before.sso_claim_name !== after.sso_claim_name || !sameMembers(before.sso_claim_values, after.sso_claim_values);
}

/**
 * Whether a save changes the identity provider that is in force afterwards. Moving the event away from the company sign-in is no
 * such change (the provider goes with the way in; the way in is judged on its own), and the same provider is none.
 */
function changesProvider(before: SettingsValues, after: SettingsValues): boolean {
  return after.access_methods.includes("sso") && before.sso_provider_id !== after.sso_provider_id;
}

type Refusal = Extract<SettingsUpdate["kind"], "consent_not_published" | "access_method_superadmin_only" | "bot_protection_superadmin_only" | `sso_${string}`>;

/**
 * Holds the row of the provider the save ends with (the one it names, or the one the event keeps) `FOR KEY SHARE`: a provider that is
 * deleted after the checks would fail the write on its foreign key, and the catch at the end would read that as "no such event"; held,
 * a delete waits for this save (a switch-off, which changes no key, does not). A provider the event keeps that was deleted since the
 * settings were read is no provider: the settings are read as having none (the form is closed, the readiness says so), and the rest of the
 * save goes through. One the save names that is gone is left to the checks (422).
 */
async function holdProvider(tx: Prisma.TransactionClient, stored: StoredSettings, patch: RegistrationSettingsPatch): Promise<StoredSettings> {
  const id = patch.sso_provider_id === undefined ? stored.values.sso_provider_id : patch.sso_provider_id;
  if (id === null) return stored;
  const held = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "IdentityProvider" WHERE "id" = ${id} FOR KEY SHARE`;
  const named = patch.sso_provider_id !== undefined && patch.sso_provider_id !== stored.values.sso_provider_id;
  if (held.length > 0 || named) return stored;
  return { ...stored, values: { ...stored.values, sso_provider_id: null } };
}

/** What, if anything, refuses the patch before the readiness is looked at: a consent the event has not published; the company sign-in's restriction and provider. */
function refusalOf(args: {
  patch: RegistrationSettingsPatch;
  before: SettingsValues;
  after: SettingsValues;
  published: readonly string[];
  provider: EventSsoProviderDto | null;
  canChange: boolean;
}): Refusal | null {
  const { patch, before, after, published, provider, canChange } = args;
  if (patch.expected_sso_provider_id !== undefined && patch.expected_sso_provider_id !== before.sso_provider_id) return "sso_provider_changed";
  if (patch.consent_keys?.some((key) => !published.includes(key))) return "consent_not_published";
  // How guests open the form is technical: a superadmin's to change (an event admin may send the value that is there).
  if (!canChange && !sameMembers(before.access_methods, after.access_methods)) return "access_method_superadmin_only";
  // The bot check of an event is technical too: only a superadmin turns it on or off for the event.
  if (!canChange && before.bot_protection_enabled !== after.bot_protection_enabled) return "bot_protection_superadmin_only";
  // A restriction is sent for the company sign-in only: one sent with another way in is refused, not dropped without a word.
  if (patch.sso_claim_name && !after.access_methods.includes("sso")) return "sso_claim_needs_sso";
  // Who may let in the people of one company is a superadmin's to say (the administrator of the event only keeps what is there).
  if (!canChange && changesSsoClaim(before, after)) return "sso_claim_superadmin_only";
  return providerRefusal({ patch, before, after, provider, canChange }) ?? fieldClaimRefusal({ patch, before, after, provider });
}

/**
 * What, if anything, refuses the claims a save picks for the fields of the form. A claim is sent for the company sign-in alone (422
 * `sso_field_claim_needs_sso`), and one that is new must be a claim the event's provider lists: its own claims for a person's name or one
 * of its extra claims, and nothing else of the token (422 `sso_field_claim_not_available`). A claim the event has already is not judged
 * again, so a provider that dropped it does not stop an administrator from saving something else: the form ignores it until it is picked anew.
 * Except in a save that gives the event another provider: every claim that save sends is judged against the list of that provider, even one
 * that is the same text as the claim the event has, since it was picked from the list of the old one.
 * The administrator of the event picks them (they are not a superadmin's, as the provider is): the superadmin decided what the list holds.
 */
function fieldClaimRefusal(args: { patch: RegistrationSettingsPatch; before: SettingsValues; after: SettingsValues; provider: EventSsoProviderDto | null }): Refusal | null {
  const { patch, before, after, provider } = args;
  const picks: Array<[string | null | undefined, string | null]> = [
    [patch.sso_first_name_claim, before.sso_first_name_claim],
    [patch.sso_last_name_claim, before.sso_last_name_claim],
    [patch.sso_company_claim, before.sso_company_claim],
    [patch.sso_department_claim, before.sso_department_claim],
  ];
  const newProvider = changesProvider(before, after);
  const named = picks.flatMap(([sent, stored]) => (typeof sent === "string" && (newProvider || sent !== stored) ? [sent] : []));
  if (named.length === 0) return null;
  if (!after.access_methods.includes("sso")) return "sso_field_claim_needs_sso";
  const listed = new Set((provider?.claims ?? []).map((entry) => entry.claim));
  return named.every((claim) => listed.has(claim)) ? null : "sso_field_claim_not_available";
}

/**
 * What, if anything, refuses the provider of a save: it is named for the company sign-in alone (422 `sso_provider_needs_sso`), a new
 * choice must be one that can be chosen (422 `sso_provider_not_available`; one already the event's may stay while it is switched off,
 * the form is then closed), and only a superadmin changes it (403 `sso_provider_superadmin_only`, first).
 */
function providerRefusal(args: {
  patch: RegistrationSettingsPatch;
  before: SettingsValues;
  after: SettingsValues;
  provider: EventSsoProviderDto | null;
  canChange: boolean;
}): Refusal | null {
  const { patch, before, after, provider, canChange } = args;
  // The provider is technical too: only a superadmin changes it, whether or not the event is limited to one company.
  if (!canChange && changesProvider(before, after)) return "sso_provider_superadmin_only";
  if (patch.sso_provider_id) {
    if (!after.access_methods.includes("sso")) return "sso_provider_needs_sso";
    if (patch.sso_provider_id !== before.sso_provider_id && provider?.state !== "ready") return "sso_provider_not_available";
  }
  return null;
}

/** A password that waits for the way in must not come back by itself: it is cleared with the move away from it. */
function leavesPassword(before: SettingsValues, after: SettingsValues): boolean {
  return before.access_methods.includes("password") && !after.access_methods.includes("password");
}

type EventForSave = Prisma.EventGetPayload<{ select: typeof EVENT_SELECT }>;

/** What the audit log keeps of a changed value: the new value of a switch, the mode (`off` for none), and of the footer only whose it is. Its words are not logged. */
function auditValue(name: string, value: unknown): unknown {
  if (name === "mode") return value ?? "off";
  if (name === "guest_footer") return value === null ? "organisation" : "own";
  return value;
}

/**
 * The entry of the central audit log: the event, the names of what changed with the new values of the switches and the
 * mode (`off` when registration was turned off), the consent keys and the ways in, and whether the move away from the
 * password cleared it. A password, a hash, an address and the words of a footer are none of it.
 */
async function writeSettingsAudit(
  tx: Prisma.TransactionClient,
  { eventId, event, actor, changed, passwordCleared }: {
    eventId: string;
    event: EventForSave;
    actor: StaffActor;
    changed: [string, unknown][];
    passwordCleared: boolean;
  },
): Promise<void> {
  await writeAdminAuditLog(tx, {
    organizationId: event.organization_id,
    actorUserId: actor.operator,
    sessionId: actor.sessionId,
    ip: actor.ip,
    timezone: actor.timezone,
    actionType: "registration_settings_changed",
    metadata: {
      event_id: eventId,
      event_title: event.title,
      fields_changed: changed.map(([name]) => name),
      ...Object.fromEntries(changed.map(([name, value]) => [name, auditValue(name, value)])),
      ...(passwordCleared ? { password_cleared: true } : {}),
    },
  });
}

function toDto(args: {
  values: SettingsValues;
  ssoProvider: EventSsoProviderDto | null;
  passwordSet: boolean;
  domain: StoredDomain;
  slug: string;
  environment: ReadinessEnvironment;
  checks: RegistrationReadinessCheck[];
  fields: readonly RegistrantFormField[];
  organisation: { name: string; guest_footer: unknown };
}): RegistrationSettingsDto {
  const { values, ssoProvider, passwordSet, domain, slug, environment, checks, fields, organisation } = args;
  return {
    ...values,
    sso_provider: ssoProvider,
    sso_providers: [...environment.enabledSsoProviders],
    bot_protection: environment.botProtectionMode,
    password_set: passwordSet,
    guest_url:
      environment.instanceBaseUrl === null
        ? null
        : `${resolveGuestOrigin({ registration_settings: domain }, environment.instanceBaseUrl)}/r/${slug}`,
    instance_host: environment.instanceBaseUrl === null ? null : normalizeHostname(new URL(environment.instanceBaseUrl).hostname),
    own_address: ownAddressOf(domain),
    readiness: checks,
    public_fields: publicFieldsOf(fields),
    organisation_footer: parseGuestFooter(organisation.guest_footer),
    organisation_name: organisation.name,
  };
}

/** The settings of an event with their readiness, or null when there is no such event. Reads only, takes no lock. */
export async function getEventRegistrationSettings(
  db: PrismaClient,
  eventId: string,
  options: SettingsOptions = {},
): Promise<RegistrationSettingsDto | null> {
  const event = await db.event.findUnique({ where: { id: eventId }, select: EVENT_SELECT });
  if (!event) return null;
  const now = options.now ?? new Date();
  const [environment, stored, legalRows, fields] = await Promise.all([
    loadReadinessEnvironment(db, eventId, options.env),
    readStoredSettings(db, eventId),
    loadLegalGateRows(db, eventId),
    loadRegistrantFormFields(db, eventId),
  ]);
  const ssoProvider = await loadEventSsoProvider(db, stored.values.sso_provider_id);
  const checks = evaluateRegistrationReadiness({
    settings: { ...stored.values, password_set: stored.passwordSet },
    environment,
    event: { archived: event.archived_at !== null, ended: isOver(event, now), legalRows, fields },
  });
  return toDto({
    values: stored.values,
    ssoProvider,
    passwordSet: stored.passwordSet,
    domain: stored.domain,
    slug: event.slug,
    environment,
    checks,
    fields,
    organisation: event.organization,
  });
}

type SaveRequest = {
  eventId: string;
  patch: RegistrationSettingsPatch;
  actor: StaffActor;
  environment: ReadinessEnvironment;
  now: Date | undefined;
  /** The caller is a superadmin: only they change the way in, the provider and the restriction of the company sign-in. */
  canChangeSsoClaim: boolean;
};

async function saveSettings(tx: Prisma.TransactionClient, request: SaveRequest): Promise<SettingsUpdate> {
  const { eventId, patch, actor } = request;
  // The locks first, in the one order: the event's questions, then its texts. A question that is saved meanwhile waits for
  // this transaction and finds the mode it leaves, and a text that is withdrawn meanwhile finds the consents it keeps.
  await acquireEventCustomFieldsLock(tx, eventId);
  const legalRows = await lockAndLoadLegalGateRows(tx, eventId);
  const event = await tx.event.findUnique({ where: { id: eventId }, select: EVENT_SELECT });
  if (!event) return { kind: "not_found" };
  if (event.archived_at !== null) return { kind: "archived" };

  const stored = await holdProvider(tx, await readStoredSettings(tx, eventId), patch);
  const after = mergeSettings(stored.values, patch);
  const ssoProvider = await loadEventSsoProvider(tx, after.sso_provider_id);
  // The list of providers is read again here, in the transaction: the one read with the rest of the environment, before the locks, may be older than a switch-off.
  const environment = { ...request.environment, enabledSsoProviders: await listSelectableSsoProviders(tx) };
  const refusal = refusalOf({ patch, before: stored.values, after, published: publishedConsentKeys(legalRows), provider: ssoProvider, canChange: request.canChangeSsoClaim });
  if (refusal) return { kind: refusal };

  const fields = await loadRegistrantFormFields(tx, eventId);
  // The clock is read here, with the locks held, and not when the request came in.
  const checks = evaluateRegistrationReadiness({
    settings: { ...after, password_set: stored.passwordSet },
    environment,
    event: { archived: false, ended: isOver(event, request.now ?? new Date()), legalRows, fields },
  });
  const blockers = readinessBlockers(checks);
  if (blockers.length > 0 && needsReadiness(stored.values, after)) return { kind: "not_ready", blockers };

  const changed = changedValues(stored.values, after);
  const passwordCleared = stored.passwordSet && leavesPassword(stored.values, after);
  if (changed.length > 0) {
    // A footer that follows the organisation is NULL in the table, not a JSON null. The two keys are written out: an interface is not a JSON value to the client's types.
    const { guest_footer: footer, ...columns } = after;
    const data = {
      ...columns,
      guest_footer: footer === null ? Prisma.DbNull : { text: footer.text, powered_by: footer.powered_by },
      ...(passwordCleared ? { password_hash: null } : {}),
    };
    await tx.eventRegistrationSettings.upsert({
      where: { event_id: eventId },
      create: { event_id: eventId, ...data },
      update: data,
    });
    await writeSettingsAudit(tx, { eventId, event, actor, changed, passwordCleared });
  }
  return {
    kind: "saved",
    settings: toDto({
      values: after,
      ssoProvider,
      passwordSet: stored.passwordSet && !passwordCleared,
      domain: stored.domain,
      slug: event.slug,
      environment,
      checks,
      fields,
      organisation: event.organization,
    }),
  };
}

/**
 * Saves a change to the settings of an event. See the head of this file for what it takes and what it refuses; the
 * answer says which. The environment (the Turnstile keys, the ways in the system enabled, the mail provider, the address
 * of the instance) is read before the transaction, because none of it is the event's to lock and none of it can be read
 * with the transaction's own client; a change to it between the read and the commit shuts the form on the next request,
 * as the page judges all of it again on every request.
 */
export async function updateEventRegistrationSettings(
  db: PrismaClient,
  { eventId, patch, actor, canChangeSsoClaim = false, ...options }: {
    eventId: string;
    patch: RegistrationSettingsPatch;
    actor: StaffActor;
    /** The caller is a superadmin. Left out, the restriction of the company sign-in cannot be changed. */
    canChangeSsoClaim?: boolean;
  } & SettingsOptions,
): Promise<SettingsUpdate> {
  const environment = await loadReadinessEnvironment(db, eventId, options.env);
  try {
    return await db.$transaction((tx) => saveSettings(tx, { eventId, patch, actor, environment, now: options.now, canChangeSsoClaim }));
  } catch (err) {
    // The event was deleted after the transaction found it, and the settings row has no event to belong to.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2003") return { kind: "not_found" };
    throw err;
  }
}
