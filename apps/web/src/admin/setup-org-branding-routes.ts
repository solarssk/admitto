import type { Context } from "hono";
import type { PrismaClient } from "@admitto/db";
import { canManageInstance } from "@admitto/auth";
import {
  setBranding,
  InvalidHttpUrlError,
  logoCropFromDb,
  parseLogoCrop,
  type LogoCropMeta,
  type LogoPersistenceDto,
} from "@admitto/mail-templates";
import {
  DEFAULT_GUEST_FOOTER_TEXT,
  guestFooterTextProblem,
  normalizeGuestFooterText,
  parseGuestFooter,
  type GuestFooter,
} from "@admitto/shared";
import { emitSystemLog } from "@admitto/shared/system-log";
import { resolveActorEmailForLog } from "./admin-helpers.js";
import { resolveInstanceOrganizationId } from "./instance-org.js";
import { bestEffortDeleteReplacedUploadUrls } from "./branding-upload.js";
import { isManagedUploadUrlReferenced } from "./branding-upload-refs.js";

export type SetupOrgBrandingDto = {
  org_name: string | null;
  /** What the guest pages and the registration mails say at the bottom (J). */
  guest_footer: GuestFooter;
} & LogoPersistenceDto;

type OrgBrandingPatch = {
  org_name?: string;
  logo_url?: string | null;
  logo_original_url?: string | null;
  logo_crop?: LogoCropMeta | null;
  guest_footer?: GuestFooter;
};

/** A footer text the rules refuse, as the code the admin maps to a sentence (422). */
class GuestFooterTextError extends Error {
  constructor(readonly code: "guest_footer_too_long" | "guest_footer_unknown_variable" | "guest_footer_forbidden_character") {
    super(code);
  }
}

const FOOTER_PROBLEM_CODE = {
  too_long: "guest_footer_too_long",
  unknown_variable: "guest_footer_unknown_variable",
  forbidden_character: "guest_footer_forbidden_character",
} as const;

/**
 * The footer of a body: `{ text, powered_by }` and nothing else. The text is kept as the page shows it (white space collapsed, ends trimmed), and a text
 * that is the default sentence is kept as the default (null), so it keeps following the product's own words. Null when the body is not that shape; a
 * `GuestFooterTextError` when the shape is right and the text is not one the rules keep.
 */
function parseGuestFooterField(raw: unknown): GuestFooter | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (Object.keys(record).some((key) => key !== "text" && key !== "powered_by")) return null;
  const poweredBy: unknown = Object.getOwnPropertyDescriptor(record, "powered_by")?.value;
  const text: unknown = Object.getOwnPropertyDescriptor(record, "text")?.value;
  if (typeof poweredBy !== "boolean") return null;
  if (text === null) return { text: null, powered_by: poweredBy };
  if (typeof text !== "string") return null;
  const normalized = normalizeGuestFooterText(text);
  const problem = guestFooterTextProblem(normalized);
  if (problem !== null) throw new GuestFooterTextError(FOOTER_PROBLEM_CODE[problem]);
  return { text: normalized === DEFAULT_GUEST_FOOTER_TEXT ? null : normalized, powered_by: poweredBy };
}

/** Read an optional string|null field; returns null on type mismatch. */
function readOptionalStringField(
  record: Record<string, unknown>,
  key: string,
): { ok: true; value: string | null | undefined } | { ok: false } {
  if (!(key in record)) return { ok: true, value: undefined };
  const raw = record[key];
  if (raw !== null && typeof raw !== "string") return { ok: false };
  return { ok: true, value: raw };
}

/** Puts the guest footer of a body into the patch. False when it is not a footer; a footer with a bad text throws `GuestFooterTextError`. */
function readGuestFooterInto(record: Record<string, unknown>, out: OrgBrandingPatch): boolean {
  if (!("guest_footer" in record)) return true;
  const footer = parseGuestFooterField(record.guest_footer);
  if (footer === null) return false;
  out.guest_footer = footer;
  return true;
}

function parsePatchBody(body: unknown): OrgBrandingPatch | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  const out: OrgBrandingPatch = {};

  const orgName = readOptionalStringField(record, "org_name");
  if (!orgName.ok) return null;
  if (orgName.value !== undefined) {
    out.org_name = orgName.value === null ? "" : orgName.value.trim();
  }

  const logoUrl = readOptionalStringField(record, "logo_url");
  if (!logoUrl.ok) return null;
  if (logoUrl.value !== undefined) out.logo_url = logoUrl.value;

  const logoOriginal = readOptionalStringField(record, "logo_original_url");
  if (!logoOriginal.ok) return null;
  if (logoOriginal.value !== undefined) out.logo_original_url = logoOriginal.value;

  if ("logo_crop" in record) {
    try {
      out.logo_crop = parseLogoCrop(record.logo_crop);
    } catch {
      return null;
    }
  }

  if (!readGuestFooterInto(record, out)) return null;

  if (Object.keys(out).length === 0) return null;
  return out;
}

/** GET /api/admin/setup/org-branding - instance org name and logo URL. */
export async function handleGetSetupOrgBranding(c: Context, db: PrismaClient): Promise<Response> {
  const auth = c.get("auth");
  if (!(await canManageInstance(db, auth.userId))) {
    return c.json({ error: "forbidden" }, 403);
  }

  const orgId = await resolveInstanceOrganizationId(db, process.env);
  const org = await db.organization.findUniqueOrThrow({
    where: { id: orgId },
    select: { name: true, logo_url: true, logo_original_url: true, logo_crop: true, guest_footer: true },
  });

  const payload: SetupOrgBrandingDto = {
    org_name: org.name,
    guest_footer: parseGuestFooter(org.guest_footer),
    logo_url: org.logo_url,
    logo_original_url: org.logo_original_url,
    logo_crop: logoCropFromDb(org.logo_crop),
  };
  return c.json(payload, 200);
}

/** PATCH /api/admin/setup/org-branding - update org display name and HTTPS logo URL. */
export async function handlePatchSetupOrgBranding(c: Context, db: PrismaClient): Promise<Response> {
  const auth = c.get("auth");
  if (!(await canManageInstance(db, auth.userId))) {
    return c.json({ error: "forbidden" }, 403);
  }

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid JSON" }, 400);
  }

  let patch: OrgBrandingPatch | null;
  try {
    patch = parsePatchBody(body);
  } catch (err) {
    if (err instanceof GuestFooterTextError) return c.json({ error: err.code }, 422);
    throw err;
  }
  if (!patch) {
    return c.json({ error: "invalid body" }, 400);
  }

  const orgId = await resolveInstanceOrganizationId(db, process.env);

  const name = patch.org_name?.trim();
  if (patch.org_name !== undefined && !name) {
    return c.json({ error: "org_name required" }, 400);
  }

  const previous = await db.organization.findUniqueOrThrow({
    where: { id: orgId },
    select: { logo_url: true, logo_original_url: true },
  });

  try {
    await db.$transaction(async (tx) => {
      if (name !== undefined) {
        await tx.organization.update({
          where: { id: orgId },
          data: { name },
        });
      }

      if (patch.guest_footer !== undefined) {
        await tx.organization.update({
          where: { id: orgId },
          // The two keys written out: an interface is not a JSON value to the client's types.
          data: { guest_footer: { text: patch.guest_footer.text, powered_by: patch.guest_footer.powered_by } },
        });
      }

      if (
        patch.logo_url !== undefined ||
        patch.logo_original_url !== undefined ||
        patch.logo_crop !== undefined
      ) {
        await setBranding(
          { scopeType: "organization", scopeId: orgId },
          {
            logoUrl: patch.logo_url,
            logoOriginalUrl: patch.logo_original_url,
            logoCrop: patch.logo_crop,
          },
          tx,
        );
      }
    });
  } catch (err) {
    if (err instanceof InvalidHttpUrlError) {
      return c.json({ error: err.message }, 400);
    }
    throw err;
  }

  const next = await db.organization.findUniqueOrThrow({
    where: { id: orgId },
    select: { logo_url: true, logo_original_url: true },
  });
  // Interim orphan cleanup (ADR 0008): drop replaced/cleared managed upload files.
  await bestEffortDeleteReplacedUploadUrls(
    [previous.logo_url, previous.logo_original_url],
    [next.logo_url, next.logo_original_url],
    { expectedOrgId: "default", expectedKind: "org" },
    { isStillReferenced: (url) => isManagedUploadUrlReferenced(db, url) },
  );

  emitSystemLog("admin", "info", "org_branding_updated", {
    orgId,
    fields: Object.keys(patch),
    actorUserId: auth.userId,
    actorEmail: await resolveActorEmailForLog(db, auth.userId),
  });

  return handleGetSetupOrgBranding(c, db);
}
