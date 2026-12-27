import type { NotificationDetail } from "./types.js";

/**
 * The reader-facing facts of a notification as label and value rows: the "Details" box of the notification email and of the in-app message window. ONE
 * builder feeds both, so the mail and the app never differ.
 *
 * The notification body is the account of what happened; these rows add only useful, human-facing context. In particular, never dump the event
 * metadata here: fields such as actor_user_id, target_user_id and scope_id are durable audit references, not something a reader can identify or act
 * on. Unknown types deliberately get no rows until their own reader-facing labels have been designed.
 */

/** Own-property lookups only: indexing a plain object would also answer for inherited names such
 * as "constructor", and is what security/detect-object-injection flags. */
function labelMap(labels: Record<string, string>): ReadonlyMap<string, string> {
  return new Map(Object.entries(labels));
}

const ROLE_LABEL = labelMap({
  admin: "Administrator",
  superadmin: "Superadmin",
});

const AUTH_SETTINGS_RESOURCE_LABEL = labelMap({
  oidc_provider: "Single sign-on provider",
  cf_access: "Cloudflare Access",
});

const AUTH_SETTINGS_ACTION_LABEL = labelMap({
  create: "Created",
  update: "Updated",
  enable: "Enabled",
  disable: "Disabled",
  discover: "Configuration refreshed",
});

const BREAK_GLASS_ACTION_LABEL = labelMap({
  reset_mfa: "Two-factor authentication reset",
  generate_emergency_recovery: "Emergency recovery code generated",
});

function metadataValue(metadata: Record<string, unknown>, key: string): unknown {
  return Object.getOwnPropertyDescriptor(metadata, key)?.value;
}

function stringMetadata(metadata: Record<string, unknown>, key: string): string | undefined {
  const value = metadataValue(metadata, key);
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

function numberMetadata(metadata: Record<string, unknown>, key: string): number | undefined {
  const value = metadataValue(metadata, key);
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

type MaybeRow = NotificationDetail | undefined;

function textRow(label: string, value: string | undefined): MaybeRow {
  return value === undefined ? undefined : { label, value };
}

/** A row with a designed label for `key`, otherwise nothing (never the raw key). */
function labelRow(label: string, labels: ReadonlyMap<string, string>, key: string | undefined): MaybeRow {
  return textRow(label, key === undefined ? undefined : labels.get(key));
}

function roleScopeRow(scopeType: string | undefined, organizationName: string | null | undefined): MaybeRow {
  if (scopeType === "instance") return { label: "Scope", value: "Entire Admitto instance" };
  if (scopeType !== "organization") return undefined;
  return { label: "Scope", value: organizationName || "This organisation" };
}

function locationLabel(country: string | undefined, city: string | undefined): string | undefined {
  if (country === undefined) return undefined;
  return city === undefined ? country : `${city}, ${country}`;
}

function definedRows(rows: MaybeRow[]): NotificationDetail[] {
  return rows.filter((row): row is NotificationDetail => row !== undefined);
}

/** The time of the event, first in the mail, which has no other cue for it. The in-app window shows it as "Received" and leaves this row out. */
function whenRow(metadata: Record<string, unknown>, withTime: boolean): MaybeRow {
  return withTime ? textRow("When", stringMetadata(metadata, "time")) : undefined;
}

/** Who made a change and how they signed in, as the audit call site wrote it: the account with its address, the sign-in method with the provider, the IP address. */
function actorRows(metadata: Record<string, unknown>): MaybeRow[] {
  return [
    textRow("Made by", stringMetadata(metadata, "actor")),
    textRow("Signed in with", stringMetadata(metadata, "signed_in_with")),
    textRow("IP address", stringMetadata(metadata, "ip")),
  ];
}

function failedSignInRows(metadata: Record<string, unknown>): NotificationDetail[] {
  const streak = numberMetadata(metadata, "streak");
  return streak === undefined ? [] : [{ label: "Failed sign-in attempts", value: String(streak) }];
}

function settingsChangedRows(metadata: Record<string, unknown>, withTime: boolean): NotificationDetail[] {
  return definedRows([
    whenRow(metadata, withTime),
    ...actorRows(metadata),
    labelRow("Changed", AUTH_SETTINGS_RESOURCE_LABEL, stringMetadata(metadata, "resource")),
    labelRow("Action", AUTH_SETTINGS_ACTION_LABEL, stringMetadata(metadata, "action")),
    textRow("Provider", stringMetadata(metadata, "target_label")),
  ]);
}

function roleElevatedRows(
  metadata: Record<string, unknown>,
  organizationName: string | null | undefined,
  withTime: boolean,
): NotificationDetail[] {
  return definedRows([
    whenRow(metadata, withTime),
    ...actorRows(metadata),
    labelRow("Role", ROLE_LABEL, stringMetadata(metadata, "role")),
    roleScopeRow(stringMetadata(metadata, "scope_type"), organizationName),
  ]);
}

function signInLocationRows(metadata: Record<string, unknown>, withTime: boolean): NotificationDetail[] {
  const location = locationLabel(stringMetadata(metadata, "country"), stringMetadata(metadata, "city"));
  return definedRows([
    textRow("Location", location),
    textRow("Device", stringMetadata(metadata, "device")),
    textRow("IP address", stringMetadata(metadata, "ip")),
    withTime ? textRow("Time", stringMetadata(metadata, "time")) : undefined,
  ]);
}

export interface NotificationDetailsInput {
  type: string;
  metadata: Record<string, unknown> | null | undefined;
  organizationName?: string | null;
  /** The mail has no other cue for when it happened, so its rows carry the time. The in-app window already shows it as "Received", so it asks for none. */
  withTime: boolean;
}

export function buildNotificationDetails(input: NotificationDetailsInput): NotificationDetail[] {
  const metadata = input.metadata ?? {};

  switch (input.type) {
    case "auth.login.repeated_failures":
      return failedSignInRows(metadata);
    case "auth.mfa.break_glass":
      return definedRows([labelRow("Action", BREAK_GLASS_ACTION_LABEL, stringMetadata(metadata, "action"))]);
    case "auth.settings.changed":
      return settingsChangedRows(metadata, input.withTime);
    case "auth.role.elevated":
      return roleElevatedRows(metadata, input.organizationName, input.withTime);
    case "auth.login.new_country":
    case "account.login.new_location":
      return signInLocationRows(metadata, input.withTime);
    default:
      return [];
  }
}
