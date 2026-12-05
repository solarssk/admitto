/**
 * Organiser API for the legal texts of one event (D-F2): the privacy notice, the terms and the extra
 * consents. Every route is under `/api/admin/events/:eventId/legal-documents`, and every one checks
 * on the server that the caller manages that event (an organisation admin or a superadmin, like the
 * other event routes); an operator gets 403. The routes that change anything are also refused for an
 * archived event.
 *
 * A text is named by its ref (`privacy-notice`, `event-terms`, `consent-<key>`, see
 * legal/legal-documents.ts). There is one current text per ref and no history (D-F1): saving
 * replaces it, and a published text changes on its public page at once. Publishing is a separate
 * step, so a text can be written and read through before a guest can see it.
 *
 * The HTML is cleaned here, on save (legal/sanitize-legal-html.ts), and the cleaned HTML is what
 * every answer returns, so an editor can show what was kept. Audit entries carry the event, the
 * kind and the key, never the text.
 *
 * A text that is being written has a draft (`…/:ref/draft`): one per text, shared by the event's staff,
 * kept on the server so it survives a closed tab. A draft is not a text: it can be blank, it is never
 * published, and /legal/* never reads it. Saving or deleting the text removes the draft. A draft idle for
 * LEGAL_DRAFT_MAX_IDLE_DAYS days is no longer served and the next draft write on the event purges it. Draft
 * writes are autosaves, so they leave no audit entry.
 */
import type { Context } from "hono";
import { z } from "zod";
import { Prisma, LEGAL_DOCUMENT_KIND, type LegalDocumentKind, type PrismaClient } from "@admitto/db";
import { writeAdminAuditLog, type OpsAuditContext } from "@admitto/tickets";
import { assertEventManageAccess, requireAuditActor, requireEventId, resolveClientTimezone } from "./admin-helpers.js";
import {
  MAX_CONSENT_DOCUMENTS_PER_EVENT,
  MAX_LEGAL_CONTENT_CHARS,
  MAX_LEGAL_TITLE_CHARS,
  LEGAL_DRAFT_MAX_IDLE_DAYS,
  legalDocumentPath,
  legalDocumentRef,
  normalizeLegalTitle,
  parseLegalDocumentRef,
  type LegalDocumentRef,
} from "../legal/legal-documents.js";
import {
  acquireEventLegalDocumentsLock,
  evaluateLegalGate,
  legalDocumentRefDto,
  registrationNeedsLegalDocument,
} from "../legal/registration-gate.js";
import { describeLegalHtmlLoss, legalHtmlHasVisibleText, sanitizeLegalHtml } from "../legal/sanitize-legal-html.js";

/** Admin API shape of one legal text, without its HTML. */
export type LegalDocumentDto = {
  id: string;
  /** Names the text in URLs: `privacy-notice`, `event-terms` or `consent-<key>`. */
  ref: string;
  kind: LegalDocumentKind;
  /** The consent key; null for the privacy notice and the terms. */
  key: string | null;
  title: string;
  published: boolean;
  published_at: string | null;
  updated_at: string;
  /** When the title or the text last changed; publishing and withdrawing do not move it. A draft is compared with it. */
  content_updated_at: string;
  /** The page a guest reads. It answers 404 until the text is published. */
  public_path: string;
  /** True for the privacy notice, the terms, and a consent the event asks for (`consent_keys`). */
  required: boolean;
};

export type LegalDocumentWithContentDto = LegalDocumentDto & {
  /** The cleaned HTML, which can differ from what was sent. */
  content_html: string;
};

/** Read from `GET …/legal-documents`: the limits an editor should respect before it sends a text. */
export type LegalDocumentLimitsDto = { title_chars: number; content_chars: number; consents: number };

type StoredSummary = {
  id: string;
  kind: string;
  key: string;
  title: string;
  published_at: Date | null;
  updated_at: Date;
  content_updated_at: Date;
};
type StoredDocument = StoredSummary & { content_html: string };

const SUMMARY_SELECT = {
  id: true,
  kind: true,
  key: true,
  title: true,
  published_at: true,
  updated_at: true,
  content_updated_at: true,
} as const;

const AUDIT_ACTION = {
  saved: "legal_document_saved",
  published: "legal_document_published",
  unpublished: "legal_document_unpublished",
  deleted: "legal_document_deleted",
} as const;

const saveBodySchema = z
  .object({
    title: z.string().max(MAX_LEGAL_TITLE_CHARS),
    content_html: z.string().max(MAX_LEGAL_CONTENT_CHARS),
  })
  .strict();

/** What the routes need to know about the event around a text. */
type EventLegalContext = { organizationId: string; slug: string; consentKeys: string[] };

async function loadEventLegalContext(db: PrismaClient, eventId: string): Promise<EventLegalContext | null> {
  const event = await db.event.findUnique({
    where: { id: eventId },
    select: { organization_id: true, slug: true, registration_settings: { select: { consent_keys: true } } },
  });
  if (!event) return null;
  return {
    organizationId: event.organization_id,
    slug: event.slug,
    consentKeys: event.registration_settings?.consent_keys ?? [],
  };
}

function uniqueKey(eventId: string, doc: LegalDocumentRef) {
  return { event_id_kind_key: { event_id: eventId, kind: doc.kind, key: doc.key } };
}

function serialize(row: StoredSummary, ctx: EventLegalContext): LegalDocumentDto {
  const doc: LegalDocumentRef = { kind: row.kind as LegalDocumentKind, key: row.key };
  return {
    id: row.id,
    ref: legalDocumentRef(doc),
    kind: doc.kind,
    key: row.key === "" ? null : row.key,
    title: row.title,
    published: row.published_at !== null,
    published_at: row.published_at?.toISOString() ?? null,
    updated_at: row.updated_at.toISOString(),
    content_updated_at: row.content_updated_at.toISOString(),
    public_path: legalDocumentPath(ctx.slug, doc),
    required: doc.kind !== "consent" || ctx.consentKeys.includes(row.key),
  };
}

function serializeWithContent(row: StoredDocument, ctx: EventLegalContext): LegalDocumentWithContentDto {
  return { ...serialize(row, ctx), content_html: row.content_html };
}

/** The privacy notice, then the terms, then the consents by key. */
function compareDocuments(a: StoredSummary, b: StoredSummary): number {
  const byKind =
    LEGAL_DOCUMENT_KIND.indexOf(a.kind as LegalDocumentKind) - LEGAL_DOCUMENT_KIND.indexOf(b.kind as LegalDocumentKind);
  return byKind !== 0 ? byKind : a.key.localeCompare(b.key);
}

/** The event and the text a request names, after the access check; or the answer to send. */
type Target = { eventId: string; doc: LegalDocumentRef; ctx: EventLegalContext };

type Actor = OpsAuditContext & { operator: string };

async function resolveTarget(c: Context, db: PrismaClient): Promise<Target | Response> {
  const eventId = requireEventId(c);
  if (eventId instanceof Response) return eventId;
  const forbidden = await assertEventManageAccess(c, db, eventId);
  if (forbidden) return forbidden;
  const doc = parseLegalDocumentRef(c.req.param("ref") ?? "");
  if (!doc) return c.json({ error: "not_found" }, 404);
  const ctx = await loadEventLegalContext(db, eventId);
  if (!ctx) return c.json({ error: "not_found" }, 404);
  return { eventId, doc, ctx };
}

async function writeLegalAudit(
  tx: Prisma.TransactionClient,
  target: Target,
  actor: Actor,
  actionType: (typeof AUDIT_ACTION)[keyof typeof AUDIT_ACTION],
): Promise<void> {
  await writeAdminAuditLog(tx, {
    organizationId: target.ctx.organizationId,
    actorUserId: actor.operator,
    sessionId: actor.sessionId,
    ip: actor.ip,
    timezone: actor.timezone,
    actionType,
    metadata: { eventId: target.eventId, kind: target.doc.kind, key: target.doc.key },
  });
}

/** The text a write names and who writes it, after the access check; or the answer to send. */
async function resolveWriteTarget(c: Context, db: PrismaClient): Promise<{ target: Target; actor: Actor } | Response> {
  const target = await resolveTarget(c, db);
  if (target instanceof Response) return target;
  const actor = requireAuditActor(c);
  if (actor instanceof Response) return actor;
  return { target, actor };
}

/** Runs `change` in a transaction that holds the event's lock, with the stored text (null when there is
 * none) read under it. Everything that publishes, withdraws, saves or deletes goes through here. */
function runLocked<T>(
  db: PrismaClient,
  target: Target,
  change: (tx: Prisma.TransactionClient, existing: StoredDocument | null) => Promise<T>,
): Promise<T> {
  return db.$transaction(async (tx) => {
    await acquireEventLegalDocumentsLock(tx, target.eventId);
    const existing = await tx.legalDocument.findUnique({ where: uniqueKey(target.eventId, target.doc) });
    return change(tx, existing);
  });
}

/** 409 for a text that registration needs while registration is on. */
function inUse(c: Context): Response {
  return c.json({ error: "legal_document_in_use" }, 409);
}

/** GET /api/admin/events/:eventId/legal-documents */
export async function handleListLegalDocuments(c: Context, db: PrismaClient): Promise<Response> {
  const eventId = requireEventId(c);
  if (eventId instanceof Response) return eventId;
  const forbidden = await assertEventManageAccess(c, db, eventId);
  if (forbidden) return forbidden;
  const ctx = await loadEventLegalContext(db, eventId);
  if (!ctx) return c.json({ error: "not_found" }, 404);

  const rows = await db.legalDocument.findMany({ where: { event_id: eventId }, select: SUMMARY_SELECT });
  const limits: LegalDocumentLimitsDto = {
    title_chars: MAX_LEGAL_TITLE_CHARS,
    content_chars: MAX_LEGAL_CONTENT_CHARS,
    consents: MAX_CONSENT_DOCUMENTS_PER_EVENT,
  };
  return c.json({
    items: rows.sort(compareDocuments).map((row) => serialize(row, ctx)),
    // What registration still lacks before it can be turned on (see legal/registration-gate.ts).
    missing: evaluateLegalGate(rows, ctx.consentKeys).missing.map(legalDocumentRefDto),
    limits,
  });
}

/** GET /api/admin/events/:eventId/legal-documents/:ref */
export async function handleGetLegalDocument(c: Context, db: PrismaClient): Promise<Response> {
  const target = await resolveTarget(c, db);
  if (target instanceof Response) return target;
  const row = await db.legalDocument.findUnique({ where: uniqueKey(target.eventId, target.doc) });
  if (!row) return c.json({ error: "not_found" }, 404);
  return c.json(serializeWithContent(row, target.ctx));
}

type SaveOutcome = { kind: "limit_reached" } | { kind: "saved"; row: StoredDocument; created: boolean };

/** The body of a save, checked and cleaned; or the answer to send when it cannot be saved. */
async function readSaveBody(c: Context): Promise<{ title: string; contentHtml: string } | Response> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid_json" }, 400);
  }
  const parsed = saveBodySchema.safeParse(body);
  const title = parsed.success ? normalizeLegalTitle(parsed.data.title) : "";
  if (!parsed.success || title === "") return c.json({ error: "validation_failed" }, 400);

  const contentHtml = sanitizeLegalHtml(parsed.data.content_html);
  if (contentHtml === null) return c.json({ error: "legal_document_unsupported" }, 422);
  if (!legalHtmlHasVisibleText(contentHtml)) return c.json({ error: "legal_document_empty" }, 422);
  return { title, contentHtml };
}

/** PUT /api/admin/events/:eventId/legal-documents/:ref
 *  Body `{ title, content_html }`. Creates the text or replaces it; publication is not touched. */
export async function handlePutLegalDocument(c: Context, db: PrismaClient): Promise<Response> {
  const write = await resolveWriteTarget(c, db);
  if (write instanceof Response) return write;
  const { target, actor } = write;
  const body = await readSaveBody(c);
  if (body instanceof Response) return body;

  try {
    const outcome = await runLocked(db, target, async (tx, existing): Promise<SaveOutcome> => {
      if (!existing && target.doc.kind === "consent") {
        const consents = await tx.legalDocument.count({ where: { event_id: target.eventId, kind: "consent" } });
        if (consents >= MAX_CONSENT_DOCUMENTS_PER_EVENT) return { kind: "limit_reached" };
      }
      const row = await tx.legalDocument.upsert({
        where: uniqueKey(target.eventId, target.doc),
        create: {
          event_id: target.eventId,
          kind: target.doc.kind,
          key: target.doc.key,
          title: body.title,
          content_html: body.contentHtml,
          updated_by: actor.operator,
        },
        // The stamp is the content's: a save that changes nothing keeps it, so a draft written over this text is not called outdated.
        update: {
          title: body.title,
          content_html: body.contentHtml,
          ...(existing?.title === body.title && existing.content_html === body.contentHtml ? {} : { content_updated_at: new Date() }),
          updated_by: actor.operator,
        },
      });
      await tx.legalDocumentDraft.deleteMany({ where: { event_id: target.eventId, kind: target.doc.kind, key: target.doc.key } });
      await writeLegalAudit(tx, target, actor, AUDIT_ACTION.saved);
      return { kind: "saved", row, created: existing === null };
    });
    if (outcome.kind === "limit_reached") return c.json({ error: "legal_document_limit_reached" }, 422);
    return c.json(serializeWithContent(outcome.row, target.ctx), outcome.created ? 201 : 200);
  } catch (err) {
    // The event was deleted between the access check and the write.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2003") {
      return c.json({ error: "not_found" }, 404);
    }
    throw err;
  }
}

/** POST /api/admin/events/:eventId/legal-documents/:ref/publish
 *  Idempotent: a text that is already published keeps its publication date. */
export async function handlePublishLegalDocument(c: Context, db: PrismaClient): Promise<Response> {
  const write = await resolveWriteTarget(c, db);
  if (write instanceof Response) return write;
  const { target, actor } = write;

  const row = await runLocked(db, target, async (tx, existing) => {
    if (existing?.published_at !== null) return existing;
    const published = await tx.legalDocument.update({
      where: { id: existing.id },
      data: { published_at: new Date(), updated_by: actor.operator },
    });
    await writeLegalAudit(tx, target, actor, AUDIT_ACTION.published);
    return published;
  });
  if (!row) return c.json({ error: "not_found" }, 404);
  return c.json(serialize(row, target.ctx));
}

/** POST /api/admin/events/:eventId/legal-documents/:ref/unpublish
 *  Idempotent. Refused (409 `legal_document_in_use`) while registration is on and needs the text. */
export async function handleUnpublishLegalDocument(c: Context, db: PrismaClient): Promise<Response> {
  const write = await resolveWriteTarget(c, db);
  if (write instanceof Response) return write;
  const { target, actor } = write;

  const outcome = await runLocked(db, target, async (tx, existing) => {
    if (!existing?.published_at) return { kind: "done" as const, row: existing };
    if (await registrationNeedsLegalDocument(tx, target.eventId, target.doc)) return { kind: "in_use" as const };
    const draft = await tx.legalDocument.update({
      where: { id: existing.id },
      data: { published_at: null, updated_by: actor.operator },
    });
    await writeLegalAudit(tx, target, actor, AUDIT_ACTION.unpublished);
    return { kind: "done" as const, row: draft };
  });
  if (outcome.kind === "in_use") return inUse(c);
  if (!outcome.row) return c.json({ error: "not_found" }, 404);
  return c.json(serialize(outcome.row, target.ctx));
}

/** DELETE /api/admin/events/:eventId/legal-documents/:ref
 *  Refused (409 `legal_document_in_use`) while registration is on and needs the text. */
export async function handleDeleteLegalDocument(c: Context, db: PrismaClient): Promise<Response> {
  const write = await resolveWriteTarget(c, db);
  if (write instanceof Response) return write;
  const { target, actor } = write;

  const outcome = await runLocked(db, target, async (tx, existing) => {
    if (!existing) return "not_found" as const;
    if (await registrationNeedsLegalDocument(tx, target.eventId, target.doc)) return "in_use" as const;
    await tx.legalDocument.delete({ where: { id: existing.id } });
    await tx.legalDocumentDraft.deleteMany({ where: { event_id: target.eventId, kind: target.doc.kind, key: target.doc.key } });
    await writeLegalAudit(tx, target, actor, AUDIT_ACTION.deleted);
    return "deleted" as const;
  });
  if (outcome === "in_use") return inUse(c);
  if (outcome === "not_found") return c.json({ error: "not_found" }, 404);
  return c.json({ ok: true });
}

const previewBodySchema = z.object({ content_html: z.string() }).strict();

/** POST /api/admin/events/:eventId/legal-html/preview
 *  Body `{ content_html }`. Cleans pasted HTML exactly as a save does, and answers with the cleaned HTML and what
 *  cleaning took out (`removed`: `{ kind, count }` per kind), without storing anything. The one cleaner is the one a
 *  save uses (SEC-17), so the editor never holds a second copy of the rules. An editor that sends the cleaned HTML
 *  on to a save still goes through the save route, which cleans it again. */
export async function handlePreviewLegalHtml(c: Context, db: PrismaClient): Promise<Response> {
  const eventId = requireEventId(c);
  if (eventId instanceof Response) return eventId;
  const forbidden = await assertEventManageAccess(c, db, eventId);
  if (forbidden) return forbidden;
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid_json" }, 400);
  }
  const parsed = previewBodySchema.safeParse(body);
  if (!parsed.success) return c.json({ error: "validation_failed" }, 400);
  const contentHtml = sanitizeLegalHtml(parsed.data.content_html);
  if (contentHtml === null) return c.json({ error: "legal_document_unsupported" }, 422);
  return c.json({ content_html: contentHtml, removed: describeLegalHtmlLoss(parsed.data.content_html) });
}

const draftBodySchema = z
  .object({
    title: z.string().max(MAX_LEGAL_TITLE_CHARS),
    content_html: z.string().max(MAX_LEGAL_CONTENT_CHARS),
    /** `content_updated_at` of the saved text the draft was written over; null for a text not saved yet. */
    base_content_at: z.string().datetime().nullable(),
    /** The `revision` of the copy the writer last saw; null when it saw none. A write over a newer revision is a conflict. */
    base_revision: z.number().int().min(1).nullable(),
    /** The `draft_id` of that copy: a copy purged and written anew starts at revision 1 again, so the id tells the two apart. */
    base_draft_id: z.string().min(1).max(64).nullable().optional(),
    /** Sent as the page is closed: it follows the writer's own newer writes that are still on their way. */
    leave: z.boolean().optional(),
    /** Names the open editor (one per tab): `leave` follows only the writes of the same editor. */
    editor_id: z.string().min(1).max(64).optional(),
  })
  .strict();

/** Admin API shape of the draft of one legal text. */
export type LegalDocumentDraftDto = {
  ref: string;
  title: string;
  /** The cleaned HTML; may be blank. */
  content_html: string;
  base_content_at: string | null;
  updated_at: string;
  /** True when the caller wrote the last change; false when another member of the staff did. */
  by_me: boolean;
  /** Who wrote the last change: the display name, else the email; null when that account is gone. */
  by_name: string | null;
  /** The IANA zone of the writer's browser, null when it was not sent. */
  time_zone: string | null;
  /** Counts the writes of the copy; sent back as `base_revision` by the next write. */
  revision: number;
  /** Identifies the copy itself: a copy that was deleted or purged and written anew has another one. */
  draft_id: string;
};

type StoredDraft = {
  id: string;
  title: string;
  content_html: string;
  base_content_at: Date | null;
  updated_at: Date;
  updated_by: string | null;
  updated_by_timezone: string | null;
  revision: number;
};

async function draftAuthorName(db: PrismaClient, userId: string | null): Promise<string | null> {
  if (userId === null) return null;
  const user = await db.user.findUnique({ where: { id: userId }, select: { display_name: true, email: true } });
  return user ? (user.display_name?.trim() || user.email) : null;
}

function draftCutoff(): Date {
  return new Date(Date.now() - LEGAL_DRAFT_MAX_IDLE_DAYS * 24 * 60 * 60 * 1000);
}

function serializeDraft(row: StoredDraft, doc: LegalDocumentRef, me: string, byName: string | null): LegalDocumentDraftDto {
  return {
    ref: legalDocumentRef(doc),
    title: row.title,
    content_html: row.content_html,
    base_content_at: row.base_content_at?.toISOString() ?? null,
    updated_at: row.updated_at.toISOString(),
    by_me: row.updated_by === me,
    by_name: byName,
    time_zone: row.updated_by_timezone,
    revision: row.revision,
    draft_id: row.id,
  };
}

/** GET /api/admin/events/:eventId/legal-documents/:ref/draft
 *  The draft of the text, or 404 when there is none (or it has been idle too long). Works for a text that is not saved yet. */
export async function handleGetLegalDraft(c: Context, db: PrismaClient): Promise<Response> {
  const write = await resolveWriteTarget(c, db);
  if (write instanceof Response) return write;
  const { target, actor } = write;
  const row = await db.legalDocumentDraft.findUnique({ where: uniqueKey(target.eventId, target.doc) });
  if (!row || row.updated_at < draftCutoff()) return c.json({ error: "not_found" }, 404);
  return c.json(serializeDraft(row, target.doc, actor.operator, await draftAuthorName(db, row.updated_by)));
}

/** PUT /api/admin/events/:eventId/legal-documents/:ref/draft
 *  Body `{ title, content_html, base_content_at, base_revision }`. Creates or replaces the draft; the HTML is cleaned like a save,
 *  but a blank title or body is allowed. Refused with 422 `legal_document_limit_reached` for a new extra consent past the cap, and
 *  with 409 `legal_draft_conflict` (and the copy as `draft`) when the copy is newer than `base_revision`: someone else wrote it. */
export async function handlePutLegalDraft(c: Context, db: PrismaClient): Promise<Response> {
  const write = await resolveWriteTarget(c, db);
  if (write instanceof Response) return write;
  const { target, actor } = write;

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid_json" }, 400);
  }
  const parsed = draftBodySchema.safeParse(body);
  if (!parsed.success) return c.json({ error: "validation_failed" }, 400);
  const contentHtml = sanitizeLegalHtml(parsed.data.content_html);
  if (contentHtml === null) return c.json({ error: "legal_document_unsupported" }, 422);
  const title = normalizeLegalTitle(parsed.data.title);
  const timezone = resolveClientTimezone(c);
  const baseUpdatedAt = parsed.data.base_content_at === null ? null : new Date(parsed.data.base_content_at);

  try {
    const outcome = await db.$transaction(async (tx) => {
      await acquireEventLegalDocumentsLock(tx, target.eventId);
      await tx.legalDocumentDraft.deleteMany({ where: { event_id: target.eventId, updated_at: { lt: draftCutoff() } } });
      const existing = await tx.legalDocumentDraft.findUnique({ where: uniqueKey(target.eventId, target.doc) });
      // A write made as the page closes may follow the writer's own newer writes that were still on their way: it is not a conflict.
      // Only the same editor: two tabs of one person must still see each other's copy.
      const followsOwnWrites =
        parsed.data.leave === true &&
        parsed.data.editor_id !== undefined &&
        existing?.updated_by === actor.operator &&
        existing.updated_by_editor === parsed.data.editor_id;
      const staleCopy = parsed.data.base_draft_id !== undefined && existing?.id !== parsed.data.base_draft_id;
      if (existing && !followsOwnWrites && (existing.revision !== parsed.data.base_revision || staleCopy)) return { kind: "conflict", row: existing } as const;
      if (!existing && target.doc.kind === "consent") {
        const drafts = await tx.legalDocumentDraft.count({ where: { event_id: target.eventId, kind: "consent" } });
        if (drafts >= MAX_CONSENT_DOCUMENTS_PER_EVENT) return { kind: "limit" } as const;
      }
      const row = await tx.legalDocumentDraft.upsert({
        where: uniqueKey(target.eventId, target.doc),
        create: {
          event_id: target.eventId,
          kind: target.doc.kind,
          key: target.doc.key,
          title,
          content_html: contentHtml,
          base_content_at: baseUpdatedAt,
          updated_by: actor.operator,
          updated_by_timezone: timezone,
          updated_by_editor: parsed.data.editor_id ?? null,
        },
        update: {
          title,
          content_html: contentHtml,
          base_content_at: baseUpdatedAt,
          updated_by: actor.operator,
          updated_by_timezone: timezone,
          updated_by_editor: parsed.data.editor_id ?? null,
          revision: { increment: 1 },
        },
      });
      return { kind: "written", row } as const;
    });
    if (outcome.kind === "limit") return c.json({ error: "legal_document_limit_reached" }, 422);
    if (outcome.kind === "conflict") {
      const draft = serializeDraft(outcome.row, target.doc, actor.operator, await draftAuthorName(db, outcome.row.updated_by));
      return c.json({ error: "legal_draft_conflict", draft }, 409);
    }
    const row = outcome.row;
    return c.json(serializeDraft(row, target.doc, actor.operator, await draftAuthorName(db, row.updated_by)));
  } catch (err) {
    // The event was deleted between the access check and the write.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2003") {
      return c.json({ error: "not_found" }, 404);
    }
    throw err;
  }
}

/** DELETE /api/admin/events/:eventId/legal-documents/:ref/draft
 *  Idempotent: answers 200 whether or not there was a draft. */
export async function handleDeleteLegalDraft(c: Context, db: PrismaClient): Promise<Response> {
  const target = await resolveTarget(c, db);
  if (target instanceof Response) return target;
  await db.legalDocumentDraft.deleteMany({ where: { event_id: target.eventId, kind: target.doc.kind, key: target.doc.key } });
  return c.json({ ok: true });
}
