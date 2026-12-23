import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { Prisma, PrismaClient } from "@admitto/db";
import { createTestPrismaClient } from "@admitto/db/testing";
import { hashPassword, setSetting, SETTING_INSTANCE_URL } from "@admitto/auth";
import { setMailSettings } from "@admitto/mailer-config";
import {
  DEFAULT_BODY_MJML,
  DEFAULT_SUBJECT_TEMPLATE,
  MjmlCompileError,
  PlaceholderInHtmlCommentError,
  UnknownPlaceholdersError,
  UnquotedAttributePlaceholderError,
} from "@admitto/mail-templates";
import type { ExportPayload } from "@admitto/mailer";
import { EXPORT_ROW_CAP, generateToken } from "@admitto/tickets";
import { encryptToString } from "@admitto/crypto";
import { countDeliveries, listDeliveries } from "@admitto/mail-delivery";
import { createApp } from "../../src/app.js";
import {
  handleExportEventDeliveries,
  handleGetEventDelivery,
  handleGetRenderedEventDelivery,
  handleListEventDeliveries,
  MAX_TEMPLATE_BODY_BYTES,
  MAX_TEMPLATE_TEST_SEND_BODY_BYTES,
} from "../../src/admin/communication-api-routes.js";
import { createRateLimitStore } from "../../src/rate-limit/index.js";
import { mjmlBody } from "../helpers/mjml-body.js";
import { sessionCookieFor } from "../helpers/session-cookie.js";
import { seedOrgAndEvent, createAdminAndOp } from "../helpers/seed-org-and-event.js";
import { enrollConfirmedTotp } from "../helpers/enroll-confirmed-totp.js";

// Real implementations by default (every other test in this file exercises the genuine DB-backed
// behavior) - only the one TOCTOU test below overrides these for a single call each via
// mockResolvedValueOnce, to simulate the real total changing between handleExportEventDeliveries'
// count-before-fetch cap check and its own fetch, which no amount of real concurrent inserts in a
// single-threaded test process can otherwise reproduce deterministically.
vi.mock("@admitto/mail-delivery", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@admitto/mail-delivery")>();
  return {
    ...actual,
    countDeliveries: vi.fn(actual.countDeliveries),
    listDeliveries: vi.fn(actual.listDeliveries),
  };
});

const adminDistRoot = join(dirname(fileURLToPath(import.meta.url)), "../fixtures/admin-dist");
const sameOrigin = { Origin: "http://localhost" };

const ORG_A = "org-admin-comm-a";
const ORG_B = "org-admin-comm-b";
const EVENT_A = "evt-admin-comm-a";
const EVENT_B = "evt-admin-comm-b";
const EVENT_C = "evt-admin-comm-c";
// Under ORG_A (not a new org) so adminCookie's existing org-level access already covers it -
// dedicated event with Apple Wallet turned off, Google left on, to prove the two placeholders are
// gated independently (disallowedWalletPlaceholders, communication-api-routes.ts).
const EVENT_NO_APPLE_WALLET = "evt-admin-comm-no-apple-wallet";

const EMAIL_ADMIN = "admin-comm-admin@example.com";
const EMAIL_OP = "admin-comm-op@example.com";
const PASSWORD = "admin-comm-pass-123";

const ATT_A1 = "att-admin-comm-a1";
const ATT_A2 = "att-admin-comm-a2";
const ATT_A3 = "att-admin-comm-a3";
const ATT_A4 = "att-admin-comm-a4";
const ATT_A5 = "att-admin-comm-a5";
const ATT_A6 = "att-admin-comm-a6";
const ATT_A7 = "att-admin-comm-a7";
const ATT_C1 = "att-admin-comm-c1";

/** A stored ticket mail as the send pipeline leaves it: the link is still a placeholder, filled in only when the message is shown or sent. */
const TICKET_MAIL_HTML = '<a href="{{ticket_url}}">Open ticket</a>';
const DLV_A1_INITIAL = "dlv-admin-comm-a1-initial";
const DLV_A1_RESEND = "dlv-admin-comm-a1-resend";
const DLV_A2_TEMPLATED = "dlv-admin-comm-a2-templated";
const DLV_A3_FAILED = "dlv-admin-comm-a3-failed";
const DLV_A4_EXPIRED = "dlv-admin-comm-a4-expired";
const DLV_A5_SUBJECT_ONLY = "dlv-admin-comm-a5-subject-only";
const DLV_A6_HTML_ONLY = "dlv-admin-comm-a6-html-only";
const DLV_A7_AGENCY_NO_REF = "dlv-admin-comm-a7-agency-no-ref";
const DLV_A8_BAD_TOKEN = "dlv-admin-comm-a8-bad-token";

const exported: ExportPayload[] = [];

let prisma: PrismaClient;
let app: ReturnType<typeof createApp>;
let adminId: string;
let opId: string;
let adminCookie = "";
let opCookie = "";
let vipTemplateId = "";

const validTemplate = {
  subject_template: DEFAULT_SUBJECT_TEMPLATE,
  body_template: DEFAULT_BODY_MJML,
};

async function seed(client: PrismaClient) {
  await client.attendeeActionLog.deleteMany({
    where: { event_id: { in: [EVENT_A, EVENT_B, EVENT_C] } },
  });
  await client.emailDelivery.deleteMany({
    where: { event_id: { in: [EVENT_A, EVENT_B, EVENT_C] } },
  });
  await client.mailTemplate.deleteMany({
    where: { scope_id: { in: [EVENT_A, EVENT_B, EVENT_C, ORG_A, ORG_B] } },
  });
  await client.attendee.deleteMany({ where: { event_id: { in: [EVENT_A, EVENT_B, EVENT_C] } } });
  await client.roleAssignment.deleteMany({
    where: { OR: [{ scope_id: { in: [ORG_A, ORG_B, EVENT_A, EVENT_B, EVENT_C] } }] },
  });
  await client.session.deleteMany({
    where: { user: { email: { in: [EMAIL_ADMIN, EMAIL_OP] } } },
  });
  await client.userMfaMethod.deleteMany({
    where: { user: { email: { in: [EMAIL_ADMIN] } } },
  });
  await client.user.deleteMany({ where: { email: { in: [EMAIL_ADMIN, EMAIL_OP] } } });
  await client.event.deleteMany({ where: { id: { in: [EVENT_A, EVENT_B, EVENT_C, EVENT_NO_APPLE_WALLET] } } });
  await client.organization.deleteMany({ where: { id: { in: [ORG_A, ORG_B] } } });

  const password_hash = await hashPassword(PASSWORD);

  await Promise.all([seedOrgAndEvent(client, { id: ORG_A, name: "Org A", slug: "admin-comm-a" }, { id: EVENT_A, title: "Event A", slug: "event-admin-comm-a", date: "2026-10-01", organizationId: ORG_A }), seedOrgAndEvent(client, { id: ORG_B, name: "Org B", slug: "admin-comm-b" }, { id: EVENT_B, title: "Event B", slug: "event-admin-comm-b", date: "2026-11-01", organizationId: ORG_B })]);
  await client.event.create({
    data: {
      id: EVENT_C,
      title: "Event C",
      slug: "event-admin-comm-c",
      date: new Date("2026-12-01"),
      organization_id: ORG_A,
    },
  });
  await client.event.create({
    data: {
      id: EVENT_NO_APPLE_WALLET,
      title: "Event No Apple Wallet",
      slug: "event-admin-comm-no-apple-wallet",
      date: new Date("2026-12-02"),
      organization_id: ORG_A,
      wallet_apple_enabled: false,
    },
  });

  ({ adminId, opId } = await createAdminAndOp(client, { adminEmail: EMAIL_ADMIN, opEmail: EMAIL_OP, passwordHash: password_hash, orgId: ORG_A, eventId: EVENT_A }));
  await enrollConfirmedTotp(client, adminId);

  await setMailSettings(
    { scopeType: "organization", scopeId: ORG_A },
    { provider: "export_only", fromAddress: "events@example.com" },
    client,
  );

  await client.attendee.create({
    data: {
      id: ATT_A1,
      event_id: EVENT_A,
      email: "anna@example.com",
      name: "Anna Alpha",
    },
  });
  await client.attendee.create({
    data: {
      id: ATT_A2,
      event_id: EVENT_A,
      email: "bob@example.com",
      name: "Bob Beta",
      token_enc: encryptToString(generateToken()),
    },
  });
  await client.attendee.create({
    data: {
      id: ATT_A3,
      event_id: EVENT_A,
      email: "carol@example.com",
      name: "Carol Gamma",
    },
  });
  await client.attendee.create({
    data: {
      id: ATT_A4,
      event_id: EVENT_A,
      email: "dana@example.com",
      name: "Dana Delta",
    },
  });
  await client.attendee.create({
    data: {
      id: ATT_A5,
      event_id: EVENT_A,
      email: "eve@example.com",
      name: "Eve Epsilon",
      token_enc: encryptToString(generateToken()),
    },
  });
  await client.attendee.create({
    data: {
      id: ATT_A6,
      event_id: EVENT_A,
      email: "frank@example.com",
      name: "Frank Foxtrot",
      // Agency attendee (external_uuid set) with no public_ref yet - the "not issued" branch of
      // resolveAttendeeMailLinks for the agency path, distinct from the internal-token branch.
      external_uuid: "agency-ext-uuid-a6",
    },
  });
  await client.attendee.create({
    data: {
      id: ATT_A7,
      event_id: EVENT_A,
      email: "grace@example.com",
      name: "Grace Golf",
      // Corrupt ciphertext - decryptFromString throws a real error here, distinct from the
      // "missing token_enc" not-issued case, to exercise the unexpected-error propagation path.
      token_enc: "not-valid-encrypted-payload",
    },
  });
  await client.attendee.create({
    data: {
      id: ATT_C1,
      event_id: EVENT_C,
      email: "cap@example.com",
      name: "Cap Case",
    },
  });

  const vipTemplate = await client.mailTemplate.create({
    data: {
      scope_type: "event",
      scope_id: EVENT_A,
      name: "vip",
      label: "VIP invite",
      subject_template: DEFAULT_SUBJECT_TEMPLATE,
      body_template: DEFAULT_BODY_MJML,
      compiled_html_template: DEFAULT_BODY_MJML,
    },
  });
  vipTemplateId = vipTemplate.id;

  await client.emailDelivery.create({
    data: {
      id: DLV_A1_INITIAL,
      organization_id: ORG_A,
      event_id: EVENT_A,
      attendee_id: ATT_A1,
      purpose: "initial",
      provider: "export_only",
      status: "sent",
      recipient_email: "anna@example.com",
      rendered_subject: "Your ticket",
      rendered_html: TICKET_MAIL_HTML,
      sent_at: new Date("2026-09-01T12:00:00Z"),
    },
  });

  await client.emailDelivery.create({
    data: {
      id: DLV_A1_RESEND,
      organization_id: ORG_A,
      event_id: EVENT_A,
      attendee_id: ATT_A1,
      purpose: "resend",
      provider: "export_only",
      status: "sent",
      recipient_email: "anna@example.com",
      rendered_subject: "Your ticket (resend)",
      rendered_html: "<p>secret resend html</p>",
      sent_at: new Date("2026-09-02T12:00:00Z"),
      actor_user_id: adminId,
    },
  });

  // Custom-template delivery with unresolved link placeholders still literal in storage (as the
  // real send pipeline leaves them, see renderTemplateTrustedForStorage) — exercises the
  // template filter/name AND is the one row that can meaningfully prove the rendered-preview
  // route redacts a real placeholder rather than just happening to have nothing to redact.
  await client.emailDelivery.create({
    data: {
      id: DLV_A2_TEMPLATED,
      organization_id: ORG_A,
      event_id: EVENT_A,
      attendee_id: ATT_A2,
      purpose: "initial",
      template_id: vipTemplateId,
      provider: "smtp",
      provider_message_id: "msg-vip-123",
      status: "sent",
      recipient_email: "bob@example.com",
      rendered_subject: "Ticket for {{first_name}}, link: {{ticket_url}}",
      rendered_html:
        '<a href="{{ticket_url}}">Open ticket</a><img src="{{qr_image_url}}" alt="QR" width="200" height="200" />',
      sent_at: new Date("2026-09-03T12:00:00Z"),
    },
  });

  // Failed/retryable delivery with sanitized error text — exercises the new diagnostic fields
  // (provider, error, error_code, retryable, attempts) end-to-end through list/detail/export.
  await client.emailDelivery.create({
    data: {
      id: DLV_A3_FAILED,
      organization_id: ORG_A,
      event_id: EVENT_A,
      attendee_id: ATT_A3,
      purpose: "initial",
      provider: "smtp",
      status: "failed",
      error_code: "smtp_connect",
      error: "Connection refused",
      retryable: true,
      attempts: 2,
      recipient_email: "carol@example.com",
      rendered_subject: "Your ticket",
      rendered_html: "<p>secret ticket html</p>",
      failed_at: new Date("2026-09-04T12:00:00Z"),
    },
  });

  // Simulates a delivery whose stored rendered snapshot was already nulled by the retention job
  // (see retention.ts nullifyDeliverySnapshots) — the rendered-preview route must tell this apart
  // from "not found" and return an explicit null/null pair instead of empty strings.
  await client.emailDelivery.create({
    data: {
      id: DLV_A4_EXPIRED,
      organization_id: ORG_A,
      event_id: EVENT_A,
      attendee_id: ATT_A4,
      purpose: "initial",
      provider: "export_only",
      status: "sent",
      recipient_email: "dana@example.com",
      rendered_subject: null,
      rendered_html: null,
      sent_at: new Date("2026-09-05T12:00:00Z"),
    },
  });

  // Partial-retention edge case: only one half of the stored snapshot was nulled, so the
  // both-null early-return in handleGetRenderedEventDelivery doesn't apply and the per-field
  // `??`/`!= null` handling for subject and html run independently of each other. Also carries
  // retryable: false to exercise the CSV "no" value, distinct from blank (never retried) and
  // "yes" (DLV_A3_FAILED).
  await client.emailDelivery.create({
    data: {
      id: DLV_A5_SUBJECT_ONLY,
      organization_id: ORG_A,
      event_id: EVENT_A,
      attendee_id: ATT_A5,
      purpose: "initial",
      provider: "export_only",
      status: "sent",
      retryable: false,
      recipient_email: "eve@example.com",
      rendered_subject: "Your ticket",
      rendered_html: null,
      sent_at: new Date("2026-09-06T12:00:00Z"),
    },
  });
  await client.emailDelivery.create({
    data: {
      id: DLV_A6_HTML_ONLY,
      organization_id: ORG_A,
      event_id: EVENT_A,
      attendee_id: ATT_A5,
      // ATT_A5 already has one "initial" delivery (DLV_A5_SUBJECT_ONLY) - EmailDelivery_initial_unique
      // (attendee_id, event_id) WHERE purpose='initial' allows only one per attendee/event.
      purpose: "resend",
      provider: "export_only",
      status: "sent",
      recipient_email: "eve@example.com",
      rendered_subject: null,
      rendered_html: "<p>only html survived</p>",
      sent_at: new Date("2026-09-07T12:00:00Z"),
      // Orphaned actor: the triggering user was since deleted, so resolveUserDisplayMap won't
      // find an entry for it - distinct from DLV_A1_RESEND's resolvable actor and DLV_A3_FAILED's
      // null actor, exercising the optional-chaining fallback in handleGetEventDelivery.
      actor_user_id: "user-admin-comm-deleted-orphan",
    },
  });

  await client.emailDelivery.create({
    data: {
      id: DLV_A7_AGENCY_NO_REF,
      organization_id: ORG_A,
      event_id: EVENT_A,
      attendee_id: ATT_A6,
      purpose: "initial",
      provider: "export_only",
      status: "sent",
      recipient_email: "frank@example.com",
      rendered_subject: "Your ticket",
      rendered_html: TICKET_MAIL_HTML,
      sent_at: new Date("2026-09-08T12:00:00Z"),
    },
  });

  await client.emailDelivery.create({
    data: {
      id: DLV_A8_BAD_TOKEN,
      organization_id: ORG_A,
      event_id: EVENT_A,
      attendee_id: ATT_A7,
      purpose: "initial",
      provider: "export_only",
      status: "sent",
      recipient_email: "grace@example.com",
      rendered_subject: "Your ticket",
      rendered_html: TICKET_MAIL_HTML,
      sent_at: new Date("2026-09-09T12:00:00Z"),
    },
  });
}

function createMailAppWithoutInjectedBaseUrl(): ReturnType<typeof createApp> {
  const prevNode = process.env.NODE_ENV;
  process.env.NODE_ENV = "development";
  try {
    return createApp({
      prisma,
      checkinToken: "admin-comm-checkin-token-32chars!!",
      allowCheckinBearer: true,
      rateLimitStore: createRateLimitStore(),
      skipCheckinBootValidation: true,
      adminDistRoot,
      mailDeliveryDeps: { exportSink: (p) => { exported.push(p); } },
    });
  } finally {
    process.env.NODE_ENV = prevNode;
  }
}

beforeAll(async () => {
  prisma = createTestPrismaClient();
  await seed(prisma);
  exported.length = 0;
  app = createApp({
    prisma,
    checkinToken: "admin-comm-checkin-token-32chars!!",
    allowCheckinBearer: true,
    baseUrl: "https://tickets.example.com",
    rateLimitStore: createRateLimitStore(),
    skipCheckinBootValidation: true,
    adminDistRoot,
    mailDeliveryDeps: { exportSink: (p) => { exported.push(p); } },
  });
  adminCookie = await sessionCookieFor(prisma, adminId);
  opCookie = await sessionCookieFor(prisma, opId);
});

afterAll(async () => {
  await prisma?.$disconnect();
});

describe("GET /api/admin/events/:eventId/template", () => {
  it("returns builtin template when event has no override", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/template`, {
      headers: { Cookie: adminCookie },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      source: string;
      body_template: string;
      allowed_placeholders: string[];
      image_placeholders: string[];
    };
    expect(body.source).toBe("builtin");
    expect(body.body_template).toContain("mjml");
    expect(body.allowed_placeholders).toContain("ticket_url");
    expect(body.allowed_placeholders).toEqual(
      expect.arrayContaining([
        "event_address",
        "directions_text",
        "accessibility_text",
        "event_map_url",
        "google_maps_url",
        "apple_maps_url",
      ]),
    );
    expect(body.image_placeholders).toEqual(
      expect.arrayContaining(["logo_url", "header_image_url", "qr_image_url", "event_map_url"]),
    );
    expect(body.image_placeholders).not.toContain("ticket_url");
  });

  it("rejects operator", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/template`, {
      headers: { Cookie: opCookie },
    });
    expect(res.status).toBe(403);
  });

  it("rejects cross-event admin without access", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_B}/template`, {
      headers: { Cookie: adminCookie },
    });
    expect(res.status).toBe(403);
  });

  it("excludes a wallet placeholder for a platform the event has turned off, but keeps the other", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_NO_APPLE_WALLET}/template`, {
      headers: { Cookie: adminCookie },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { allowed_placeholders: string[] };
    expect(body.allowed_placeholders).not.toContain("apple_wallet_url");
    expect(body.allowed_placeholders).toContain("google_wallet_url");
  });
});

describe("PUT /api/admin/events/:eventId/template", () => {
  it("saves and compiles event-scoped template", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/template`, {
      method: "PUT",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify(validTemplate),
    });
    expect(res.status).toBe(200);

    const row = await prisma.mailTemplate.findUnique({
      where: {
        scope_type_scope_id_name: { scope_type: "event", scope_id: EVENT_A, name: "ticket" },
      },
    });
    expect(row).not.toBeNull();
    expect(row!.compiled_html_template.length).toBeGreaterThan(0);

    const log = await prisma.attendeeActionLog.findFirst({
      where: { event_id: EVENT_A, action_type: "mail_template_updated" },
      orderBy: { created_at: "desc" },
    });
    expect(log).not.toBeNull();
  });

  it("rejects unknown placeholder", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/template`, {
      method: "PUT",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        ...validTemplate,
        subject_template: "Hi {{not_a_real_placeholder}}",
      }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { errors: string[] };
    expect(body.errors.some((e) => e.includes("not_a_real_placeholder"))).toBe(true);
  });

  it("rejects a wallet placeholder for a platform the event has turned off, the same as any other unknown placeholder", async () => {
    // Regression coverage: apple_wallet_url is normally in ALLOWED_PLACEHOLDERS, but
    // EVENT_NO_APPLE_WALLET has wallet_apple_enabled: false - the button couldn't produce a
    // working link for this event, so saving it is blocked the same way a genuinely unrecognized
    // token is.
    const res = await app.request(`/api/admin/events/${EVENT_NO_APPLE_WALLET}/template`, {
      method: "PUT",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        ...validTemplate,
        body_template: mjmlBody('<p><a href="{{apple_wallet_url}}">Add to Apple Wallet</a></p>'),
      }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { errors: string[] };
    expect(body.errors).toContain("Unknown placeholder: apple_wallet_url");
  });

  it("allows google_wallet_url for the same event - only the disabled platform is blocked", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_NO_APPLE_WALLET}/template`, {
      method: "PUT",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        subject_template: "Ticket for {{event_name}}",
        body_template:
          mjmlBody('<p><a href="{{ticket_url}}">Ticket</a></p><img src="{{qr_image_url}}"><p><a href="{{google_wallet_url}}">Add to Google Wallet</a></p>'),
      }),
    });
    expect(res.status).toBe(200);
  });

  it("rejects missing required URL placeholders", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/template`, {
      method: "PUT",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        subject_template: "Ticket for {{event_name}}",
        body_template: mjmlBody("<p>Hi {{first_name}}</p>"),
      }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { errors: string[] };
    expect(body.errors.some((e) => e.includes("ticket_url"))).toBe(true);
    expect(body.errors.some((e) => e.includes("qr_image_url"))).toBe(true);
  });

  it("rejects body larger than schema char limit", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/template`, {
      method: "PUT",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        subject_template: "Subject",
        body_template: "x".repeat(260_000),
      }),
    });
    expect(res.status).toBe(400);
  });

  it("rejects JSON body larger than wire byte cap", async () => {
    const oversizeChars = MAX_TEMPLATE_BODY_BYTES;
    const res = await app.request(`/api/admin/events/${EVENT_A}/template`, {
      method: "PUT",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        subject_template: "Subject",
        body_template: "x".repeat(oversizeChars),
      }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toBe("template too large");
  });

  it("rejects operator", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/template`, {
      method: "PUT",
      headers: { Cookie: opCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify(validTemplate),
    });
    expect(res.status).toBe(403);
  });

  it.each([
    [
      "MJML compilation errors",
      () => new MjmlCompileError([{ message: "Invalid MJML" }]),
      {
        error: "template_validation_failed",
        errors: ["There's a formatting problem in the template body. Check that area and try again."],
      },
    ],
    [
      "unknown placeholders",
      () => new UnknownPlaceholdersError(["not_a_placeholder"]),
      { error: "template_validation_failed", errors: ["Unknown placeholder: not_a_placeholder"] },
    ],
    [
      "placeholders inside HTML comments",
      () => new PlaceholderInHtmlCommentError(["event_name"]),
      { error: "template_validation_failed", errors: ["Placeholder in HTML comment: event_name"] },
    ],
    [
      "unquoted placeholder attributes",
      () => new UnquotedAttributePlaceholderError(["href"]),
      { error: "template_validation_failed", errors: ["Unquoted attribute placeholder: href"] },
    ],
  ])("keeps the established response for %s thrown during the template write", async (_label, writeError, expected) => {
    const transaction = vi.spyOn(prisma, "$transaction").mockRejectedValue(writeError());

    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/template`, {
        method: "PUT",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify(validTemplate),
      });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual(expected);
    } finally {
      transaction.mockRestore();
    }
  });

  it("does not turn an unexpected ticket-template write failure into a validation response", async () => {
    const transaction = vi.spyOn(prisma, "$transaction").mockRejectedValue(new Error("database unavailable"));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);

    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/template`, {
        method: "PUT",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify(validTemplate),
      });
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: "internal_error" });
    } finally {
      consoleError.mockRestore();
      transaction.mockRestore();
    }
  });
});

describe("POST /api/admin/events/:eventId/template/preview", () => {
  it("returns subject and html for valid draft", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/template/preview`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify(validTemplate),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { subject: string; html: string };
    expect(body.subject).toContain("Event A");
    expect(body.html.length).toBeGreaterThan(0);
  });

  it("still previews a wallet placeholder for a platform the event has turned off - unlike a save of the same content", async () => {
    // Regression coverage (CodeRabbit): 23-Template-Variables.md's own Wallet row promises Preview
    // always shows a placeholder link regardless of Wallet configuration - collectTemplateSourceErrors'
    // checkWalletAvailability: false here must keep that true even though PUT /template would
    // reject this exact body for EVENT_NO_APPLE_WALLET (see the PUT describe block's own test).
    const res = await app.request(`/api/admin/events/${EVENT_NO_APPLE_WALLET}/template/preview`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        subject_template: "Ticket for {{event_name}}",
        body_template:
          mjmlBody('<p><a href="{{ticket_url}}">Ticket</a></p><img src="{{qr_image_url}}"><p><a href="{{apple_wallet_url}}">Add to Apple Wallet</a></p>'),
      }),
    });
    expect(res.status).toBe(200);
  });

  it("renders event location and map vars for a saved pin", async () => {
    await prisma.eventLocation.create({
      data: {
        event_id: EVENT_A,
        venue_name: "Event venue",
        formatted_address: "Example Street 1, Warsaw",
        latitude: 52.2297,
        longitude: 21.0122,
        directions_text: "Enter through gate A.",
        accessibility_text: "Step-free access is available.",
      },
    });
    const res = await app.request(`/api/admin/events/${EVENT_A}/template/preview`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        subject_template: "{{event_location}}",
        body_template:
          mjmlBody('<img src="{{event_map_url}}" alt="Map" /><p>{{event_address}}</p><p>{{directions_text}}</p><p>{{accessibility_text}}</p><a href="{{google_maps_url}}">Google</a><a href="{{apple_maps_url}}">Apple</a><a href="{{ticket_url}}">Ticket</a><img src="{{qr_image_url}}" alt="QR" />'),
      }),
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as { subject: string; html: string };
    expect(body.subject).toBe("Event venue");
    expect(body.html).toContain(`/m/${EVENT_A}.png`);
    expect(body.html).toContain("Example Street 1, Warsaw");
    expect(body.html).toContain("https://www.google.com/maps/search/");
    expect(body.html).toContain("https://maps.apple.com/");
  });

  it("rejects invalid MJML", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/template/preview`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        ...validTemplate,
        body_template: "<mjml><mj-body><mj-broken /></mj-body></mjml>",
      }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { errors: string[] };
    expect(body.errors.length).toBeGreaterThan(0);
  });

  it("rejects body larger than schema char limit", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/template/preview`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        ...validTemplate,
        body_template: "x".repeat(260_000),
      }),
    });
    expect(res.status).toBe(400);
  });

  it("rejects JSON body larger than wire byte cap", async () => {
    const oversizeChars = MAX_TEMPLATE_BODY_BYTES;
    const res = await app.request(`/api/admin/events/${EVENT_A}/template/preview`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        ...validTemplate,
        body_template: "x".repeat(oversizeChars),
      }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toBe("template too large");
  });

  it("absolutizes uploaded logo using DB instance_url when BASE_URL env is unset", async () => {
    const logoPath = "/uploads/default/a1b2c3d4-e5f6-7890-abcd-ef1234567890.png";
    const instanceUrl = "https://tickets-from-db.example.com";
    const prevBase = process.env.BASE_URL;
    delete process.env.BASE_URL;

    await prisma.organization.update({
      where: { id: ORG_A },
      data: { logo_url: logoPath },
    });
    await setSetting(prisma, SETTING_INSTANCE_URL, instanceUrl);

    const logoTemplate = {
      subject_template: "Logo preview {{event_name}}",
      body_template: mjmlBody(
        '<p><img src="{{logo_url}}" alt="Logo" width="120" height="40" /></p>' +
          '<p><a href="{{ticket_url}}">Ticket</a></p>' +
          '<p><img src="{{qr_image_url}}" alt="QR" width="80" height="80" /></p>',
      ),
    };

    try {
      const dbOnlyApp = createMailAppWithoutInjectedBaseUrl();
      const res = await dbOnlyApp.request(`/api/admin/events/${EVENT_A}/template/preview`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify(logoTemplate),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { html: string };
      expect(body.html).toContain(`${instanceUrl}${logoPath}`);
    } finally {
      if (prevBase === undefined) delete process.env.BASE_URL;
      else process.env.BASE_URL = prevBase;
      await Promise.allSettled([
        prisma.systemSettings.deleteMany({ where: { key: SETTING_INSTANCE_URL } }),
        prisma.organization.update({ where: { id: ORG_A }, data: { logo_url: null } }),
      ]);
    }
  });

  it("rejects operator", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/template/preview`, {
      method: "POST",
      headers: { Cookie: opCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify(validTemplate),
    });
    expect(res.status).toBe(403);
  });
});

describe("POST /api/admin/events/:eventId/template/test-send", () => {
  it("sends test mail, audits, and does not create attendee delivery", async () => {
    await app.request(`/api/admin/events/${EVENT_A}/template`, {
      method: "PUT",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify(validTemplate),
    });

    const before = await prisma.emailDelivery.count({ where: { event_id: EVENT_A } });
    exported.length = 0;

    const res = await app.request(`/api/admin/events/${EVENT_A}/template/test-send`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ to: "tester@example.com" }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string };
    expect(body.status).toBe("sent");
    expect(exported).toHaveLength(1);

    const after = await prisma.emailDelivery.count({ where: { event_id: EVENT_A } });
    expect(after).toBe(before);

    const log = await prisma.attendeeActionLog.findFirst({
      where: { event_id: EVENT_A, action_type: "mail_test_sent" },
      orderBy: { created_at: "desc" },
    });
    expect(log).not.toBeNull();
    const meta = log!.metadata as { to?: string } | null;
    expect(meta?.to).toBeUndefined();
  });

  it("rejects invalid email", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/template/test-send`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ to: "not-an-email" }),
    });
    expect(res.status).toBe(400);
  });

  it("rejects operator", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/template/test-send`, {
      method: "POST",
      headers: { Cookie: opCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ to: "tester@example.com" }),
    });
    expect(res.status).toBe(403);
  });

  it("rejects oversized JSON body", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/template/test-send`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ to: `${"x".repeat(MAX_TEMPLATE_TEST_SEND_BODY_BYTES)}@example.com` }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toBe("request too large");
  });

  it("returns 429 from the shared per-recipient budget across two different events, even though neither event's own burst bucket is exhausted", async () => {
    // admin:test-send's burst/sustained buckets are keyed per event, so EVENT_A and EVENT_C
    // (both managed by adminCookie's admin) each get their own fresh burst budget - this isolates
    // the block to checkMailTestRecipientRateLimit rather than either event's own middleware
    // check, and exercises that check's blocked branch for this route (not just the allowed one).
    const recipient = "test-send-recipient-budget@example.com";

    for (let i = 0; i < 3; i++) {
      const res = await app.request(`/api/admin/events/${EVENT_A}/template/test-send`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ to: recipient }),
      });
      expect(res.status).not.toBe(429);
    }
    for (let i = 0; i < 2; i++) {
      const res = await app.request(`/api/admin/events/${EVENT_C}/template/test-send`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ to: recipient }),
      });
      expect(res.status).not.toBe(429);
    }

    const limited = await app.request(`/api/admin/events/${EVENT_C}/template/test-send`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ to: recipient }),
    });
    expect(limited.status).toBe(429);
    const body = (await limited.json()) as { error?: string };
    expect(body.error).toBe("too many requests");
  });
});

describe("GET /api/admin/events/:eventId/deliveries", () => {
  it("returns paginated event-wide log with diagnostic fields but no rendered_html", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/deliveries?page=1&pageSize=10`,
      { headers: { Cookie: adminCookie } },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: Record<string, unknown>[];
      total: number;
      page: number;
      pageSize: number;
    };
    expect(body.total).toBe(9);
    expect(body.items).toHaveLength(9);
    for (const row of body.items) {
      expect(row).not.toHaveProperty("rendered_html");
      expect(row).not.toHaveProperty("token");
    }

    const failedRow = body.items.find((r) => r.id === DLV_A3_FAILED) as
      | Record<string, unknown>
      | undefined;
    expect(failedRow).toBeDefined();
    expect(failedRow).toMatchObject({
      attendee_id: ATT_A3,
      attendee_name: "Carol Gamma",
      provider: "smtp",
      provider_message_id: null,
      attempts: 2,
      retryable: true,
      status: "failed",
      error_code: "smtp_connect",
      error: "Connection refused",
      template_id: null,
      template_name: null,
    });

    const templatedRow = body.items.find((r) => r.id === DLV_A2_TEMPLATED) as
      | Record<string, unknown>
      | undefined;
    expect(templatedRow).toMatchObject({
      attendee_name: "Bob Beta",
      provider: "smtp",
      provider_message_id: "msg-vip-123",
      template_id: vipTemplateId,
      template_name: "VIP invite",
    });
  });

  it("filters by status", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/deliveries?status=sent`,
      { headers: { Cookie: adminCookie } },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: { status: string }[] };
    expect(body.items.every((r) => r.status === "sent")).toBe(true);
  });

  it("filters by purpose", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/deliveries?purpose=resend`,
      { headers: { Cookie: adminCookie } },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: { purpose: string }[]; total: number };
    expect(body.total).toBe(2);
    expect(body.items.every((r) => r.purpose === "resend")).toBe(true);
  });

  it("returns 400 for invalid purpose filter", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/deliveries?purpose=not-a-purpose`,
      { headers: { Cookie: adminCookie } },
    );
    expect(res.status).toBe(400);
  });

  it("returns 400 for invalid status filter", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/deliveries?status=not-a-status`,
      { headers: { Cookie: adminCookie } },
    );
    expect(res.status).toBe(400);
  });

  it("filters by search matching attendee name or email, case-insensitively", async () => {
    const byName = await app.request(
      `/api/admin/events/${EVENT_A}/deliveries?search=anna`,
      { headers: { Cookie: adminCookie } },
    );
    expect(byName.status).toBe(200);
    const nameBody = (await byName.json()) as { items: { attendee_id: string }[]; total: number };
    expect(nameBody.total).toBe(2);
    expect(nameBody.items.every((r) => r.attendee_id === ATT_A1)).toBe(true);

    const byEmail = await app.request(
      `/api/admin/events/${EVENT_A}/deliveries?search=${encodeURIComponent("bob@example.com")}`,
      { headers: { Cookie: adminCookie } },
    );
    expect(byEmail.status).toBe(200);
    const emailBody = (await byEmail.json()) as { items: { attendee_id: string }[]; total: number };
    expect(emailBody.total).toBe(1);
    expect(emailBody.items[0]?.attendee_id).toBe(ATT_A2);

    const noMatch = await app.request(
      `/api/admin/events/${EVENT_A}/deliveries?search=nobody-matches-this`,
      { headers: { Cookie: adminCookie } },
    );
    const noMatchBody = (await noMatch.json()) as { total: number };
    expect(noMatchBody.total).toBe(0);
  });

  it("filters by templateId, with the \"default\" sentinel matching the built-in template", async () => {
    const custom = await app.request(
      `/api/admin/events/${EVENT_A}/deliveries?templateId=${vipTemplateId}`,
      { headers: { Cookie: adminCookie } },
    );
    expect(custom.status).toBe(200);
    const customBody = (await custom.json()) as { items: { id: string }[]; total: number };
    expect(customBody.total).toBe(1);
    expect(customBody.items[0]?.id).toBe(DLV_A2_TEMPLATED);

    const builtin = await app.request(
      `/api/admin/events/${EVENT_A}/deliveries?templateId=default`,
      { headers: { Cookie: adminCookie } },
    );
    expect(builtin.status).toBe(200);
    const builtinBody = (await builtin.json()) as { items: { id: string }[]; total: number };
    expect(builtinBody.items.some((r) => r.id === DLV_A2_TEMPLATED)).toBe(false);
    expect(builtinBody.total).toBeGreaterThanOrEqual(4);
  });

  it("rejects operator", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/deliveries`, {
      headers: { Cookie: opCookie },
    });
    expect(res.status).toBe(403);
  });

  it("rejects cross-org access", async () => {
    // EVENT_B belongs to ORG_B; adminCookie's admin only manages ORG_A.
    const res = await app.request(`/api/admin/events/${EVENT_B}/deliveries`, {
      headers: { Cookie: adminCookie },
    });
    expect(res.status).toBe(403);
  });
});

describe("GET /api/admin/events/:eventId/deliveries/:deliveryId", () => {
  it("returns full detail with the attendee's timeline ordered oldest-first", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/deliveries/${DLV_A1_RESEND}`,
      { headers: { Cookie: adminCookie } },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      id: string;
      attendee_id: string;
      attendee_name: string;
      actor_user_id: string | null;
      actor_display: string | null;
      timeline: { id: string }[];
    };
    expect(body).not.toHaveProperty("rendered_html");
    expect(body.id).toBe(DLV_A1_RESEND);
    expect(body.attendee_id).toBe(ATT_A1);
    expect(body.attendee_name).toBe("Anna Alpha");
    // Resend triggered by an admin - the actor id/email resolve via resolveUserDisplayMap,
    // distinct from DLV_A3_FAILED's null/null (an automated initial send below).
    expect(body.actor_user_id).toBe(adminId);
    expect(body.actor_display).toBe(EMAIL_ADMIN);
    expect(body.timeline.map((t) => t.id)).toEqual([DLV_A1_INITIAL, DLV_A1_RESEND]);
  });

  it("surfaces sanitized error diagnostics for a failed, retryable delivery", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/deliveries/${DLV_A3_FAILED}`,
      { headers: { Cookie: adminCookie } },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown> & { timeline: unknown[] };
    expect(body).toMatchObject({
      status: "failed",
      provider: "smtp",
      error_code: "smtp_connect",
      error: "Connection refused",
      retryable: true,
      attempts: 2,
      actor_user_id: null,
      actor_display: null,
      batch_id: null,
      session_id: null,
    });
    expect(body.timeline).toHaveLength(1);
  });

  it("leaves actor_display null when the recorded actor_user_id no longer resolves to a user", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/deliveries/${DLV_A6_HTML_ONLY}`,
      { headers: { Cookie: adminCookie } },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { actor_user_id: string | null; actor_display: string | null };
    expect(body.actor_user_id).toBe("user-admin-comm-deleted-orphan");
    expect(body.actor_display).toBeNull();
  });

  it("returns 404 for an unknown delivery id", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/deliveries/dlv-does-not-exist`,
      { headers: { Cookie: adminCookie } },
    );
    expect(res.status).toBe(404);
  });

  it("rejects cross-org access before ever checking whether the delivery id exists", async () => {
    // EVENT_B belongs to ORG_B; adminCookie's admin only manages ORG_A. The access check must
    // run (and reject) before the delivery lookup, so this is 403 rather than 404 — the API must
    // not tell an unauthorized admin whether a given id exists in another org's event.
    const res = await app.request(
      `/api/admin/events/${EVENT_B}/deliveries/${DLV_A1_INITIAL}`,
      { headers: { Cookie: adminCookie } },
    );
    expect(res.status).toBe(403);
  });

  it("rejects operator", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/deliveries/${DLV_A1_INITIAL}`,
      { headers: { Cookie: opCookie } },
    );
    expect(res.status).toBe(403);
  });
});

describe("GET /api/admin/events/:eventId/deliveries/:deliveryId/rendered", () => {
  it("materializes the real ticket link and QR image, same as the recipient's actual email", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/deliveries/${DLV_A2_TEMPLATED}/rendered`,
      { headers: { Cookie: adminCookie } },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = (await res.json()) as { subject: string | null; html: string | null };

    expect(body.subject).not.toContain("{{ticket_url}}");
    expect(body.subject).toContain("https://tickets.example.com/t/");

    expect(body.html).not.toContain("{{ticket_url}}");
    expect(body.html).not.toContain("{{qr_image_url}}");
    expect(body.html).toContain('href="https://tickets.example.com/t/');
    expect(body.html).toContain('src="https://tickets.example.com/q/');

    const log = await prisma.attendeeActionLog.findFirst({
      where: { attendee_id: ATT_A2, action_type: "ticket_link_retrieved" },
      orderBy: { created_at: "desc" },
    });
    expect(log).not.toBeNull();
  });

  it("returns null subject/html rather than erroring when the attendee has no ticket token yet", async () => {
    // ATT_A1 has no token_enc set - resolveAttendeeMailLinks throws its expected "nothing to
    // build a link from yet" error, which must be treated the same as expired retention, not as
    // a server error.
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/deliveries/${DLV_A1_INITIAL}/rendered`,
      { headers: { Cookie: adminCookie } },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { subject: string | null; html: string | null };
    expect(body).toEqual({ subject: null, html: null });
  });

  it("shows a stored message that holds no link to an attendee who has no ticket yet, and records no ticket link", async () => {
    // The notice that a pass was revoked: it links nothing, so it needs no ticket, and no ticket link was handed out by showing it.
    const id = "dlv-admin-comm-no-link-notice";
    await prisma.emailDelivery.create({
      data: {
        id,
        organization_id: ORG_A,
        event_id: EVENT_A,
        attendee_id: ATT_A1,
        purpose: "resend",
        provider: "export_only",
        status: "sent",
        recipient_email: "anna@example.com",
        rendered_subject: "Your ticket for Event A was cancelled",
        rendered_html: "<p>The organizers cancelled your ticket.</p>",
        template_label_snapshot: "Ticket: revoked",
        sent_at: new Date("2026-09-10T12:00:00Z"),
      },
    });
    const logged = () => prisma.attendeeActionLog.count({ where: { attendee_id: ATT_A1, action_type: "ticket_link_retrieved" } });
    const before = await logged();

    const res = await app.request(`/api/admin/events/${EVENT_A}/deliveries/${id}/rendered`, { headers: { Cookie: adminCookie } });

    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({
      subject: "Your ticket for Event A was cancelled",
      html: "<p>The organizers cancelled your ticket.</p>",
    });
    expect(await logged()).toBe(before);
  });

  it("returns null subject/html rather than erroring for an agency attendee with no public_ref yet", async () => {
    // ATT_A6 is an agency attendee (external_uuid set) with no public_ref - the agency-path
    // branch of the same "nothing to build a link from yet" condition covered above.
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/deliveries/${DLV_A7_AGENCY_NO_REF}/rendered`,
      { headers: { Cookie: adminCookie } },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { subject: string | null; html: string | null };
    expect(body).toEqual({ subject: null, html: null });
  });

  it("propagates an unexpected link-resolution error instead of swallowing it", async () => {
    // ATT_A7's token_enc is corrupt ciphertext - decryptFromString throws a real error, distinct
    // from the recognized "missing token_enc"/"missing public_ref" not-issued shape, so it must
    // surface as a genuine server error rather than the same response used for expired retention.
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/deliveries/${DLV_A8_BAD_TOKEN}/rendered`,
      { headers: { Cookie: adminCookie } },
    );
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("internal_error");
    consoleError.mockRestore();
  });

  it("answers null subject/html, not a server error, for a stored snapshot the renderer now refuses", async () => {
    // Saved before the stricter template check: a link placeholder in an unquoted attribute.
    const id = "dlv-admin-comm-unusable-snapshot";
    await prisma.emailDelivery.create({
      data: {
        id,
        organization_id: ORG_A,
        event_id: EVENT_A,
        attendee_id: ATT_A2,
        purpose: "resend",
        provider: "export_only",
        status: "sent",
        recipient_email: "bob@example.com",
        rendered_subject: "Your ticket",
        rendered_html: "<a href={{ticket_url}}>Open ticket</a>",
        sent_at: new Date("2026-09-03T12:00:00Z"),
      },
    });
    const res = await app.request(`/api/admin/events/${EVENT_A}/deliveries/${id}/rendered`, {
      headers: { Cookie: adminCookie },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ subject: null, html: null });
  });

  it("returns null subject/html once the retention window has nulled the stored snapshot", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/deliveries/${DLV_A4_EXPIRED}/rendered`,
      { headers: { Cookie: adminCookie } },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { subject: string | null; html: string | null };
    expect(body).toEqual({ subject: null, html: null });
  });

  it("returns the subject alone when only the html half of the snapshot was nulled", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/deliveries/${DLV_A5_SUBJECT_ONLY}/rendered`,
      { headers: { Cookie: adminCookie } },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { subject: string | null; html: string | null };
    expect(body.subject).toBe("Your ticket");
    expect(body.html).toBeNull();
  });

  it("returns the html alone when only the subject half of the snapshot was nulled", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/deliveries/${DLV_A6_HTML_ONLY}/rendered`,
      { headers: { Cookie: adminCookie } },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { subject: string | null; html: string | null };
    expect(body.subject).toBeNull();
    expect(body.html).toContain("only html survived");
  });

  it("returns 404 for an unknown delivery id", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/deliveries/dlv-does-not-exist/rendered`,
      { headers: { Cookie: adminCookie } },
    );
    expect(res.status).toBe(404);
  });

  it("rejects operator", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/deliveries/${DLV_A2_TEMPLATED}/rendered`,
      { headers: { Cookie: opCookie } },
    );
    expect(res.status).toBe(403);
  });

  it("rejects cross-org access", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_B}/deliveries/${DLV_A2_TEMPLATED}/rendered`,
      { headers: { Cookie: adminCookie } },
    );
    expect(res.status).toBe(403);
  });
});

describe("GET /api/admin/events/:eventId/deliveries/export", () => {
  it("exports the filtered delivery log as CSV with the new diagnostic columns", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/deliveries/export?format=csv&status=failed`,
      { headers: { Cookie: adminCookie } },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/csv");
    expect(res.headers.get("Content-Disposition")).toContain('filename="delivery-log-');

    const text = await res.text();
    const lines = text.replace(/^\uFEFF/, "").split("\r\n");
    expect(lines[0]).toContain('"Provider"');
    expect(lines[0]).toContain('"Attempts"');
    expect(lines[0]).toContain('"Retryable"');
    expect(lines[0]).toContain('"Error code"');
    expect(lines[0]).toContain('"Error"');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('"Carol Gamma"');
    expect(lines[1]).toContain('"smtp_connect"');
    expect(lines[1]).toContain('"Connection refused"');
    expect(lines[1]).toContain('"yes"');
  });

  it("rejects a missing format", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/deliveries/export`, {
      headers: { Cookie: adminCookie },
    });
    expect(res.status).toBe(400);
  });

  it("rejects an invalid status filter", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/deliveries/export?format=csv&status=not-a-status`,
      { headers: { Cookie: adminCookie } },
    );
    expect(res.status).toBe(400);
  });

  it("rejects operator", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/deliveries/export?format=csv`,
      { headers: { Cookie: opCookie } },
    );
    expect(res.status).toBe(403);
  });

  it("rejects cross-org access", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_B}/deliveries/export?format=csv`,
      { headers: { Cookie: adminCookie } },
    );
    expect(res.status).toBe(403);
  });

  it("leaves Retryable blank for a delivery that never recorded a retry outcome, distinct from yes/no", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/deliveries/export?format=csv`,
      { headers: { Cookie: adminCookie } },
    );
    expect(res.status).toBe(200);

    const text = await res.text();
    const lines = text.replace(/^﻿/, "").split("\r\n").filter(Boolean);
    const cellsOf = (line: string) => Array.from(line.matchAll(/"((?:[^"]|"")*)"/g), (m) => m[1]!.replaceAll('""', '"'));
    const header = cellsOf(lines[0]!);
    const retryableCol = header.indexOf("Retryable");
    const purposeCol = header.indexOf("Purpose");
    const nameCol = header.indexOf("Recipient name");

    const initialRow = lines.slice(1).map(cellsOf).find(
      (cells) => cells[nameCol] === "Anna Alpha" && cells[purposeCol] === "initial",
    );
    expect(initialRow?.[retryableCol]).toBe("");

    const failedRow = lines.slice(1).map(cellsOf).find((cells) => cells[nameCol] === "Carol Gamma");
    expect(failedRow?.[retryableCol]).toBe("yes");

    const eveRows = lines.slice(1).map(cellsOf).filter((cells) => cells[nameCol] === "Eve Epsilon");
    expect(eveRows.some((cells) => cells[retryableCol] === "no")).toBe(true);
  });

  it(
    "rejects an export whose result would exceed the row cap",
    async () => {
      const totalRows = EXPORT_ROW_CAP + 1;
      // A single server-side bulk insert, not createMany() in chunks: seeding 50,001 rows one
      // Prisma round trip per 5,000-row chunk was slow enough under this suite's now-concurrent
      // integration workers (see vitest.integration.config.ts) to intermittently blow this test's
      // own 30s budget in CI, even though the actual code path under test - the export handler's
      // count-before-fetch cap check - is fast (see handleExportEventDeliveries). generate_series
      // computes every row server-side in one statement instead.
      //
      // status: "sent", not the column's own "queued" default - admitto_email_delivery_wake (see
      // schema.prisma) fires AFTER INSERT for every row whose status is "queued" and issues a
      // real pg_notify(). With no worker LISTENing in this test process, 50,001 unconsumed
      // notifications made even a single bulk INSERT dramatically slower (confirmed locally: the
      // exact same insert dropped from 30s+ to under a second once no row here was "queued").
      // These rows only need to exist and be counted - "sent" also matches what a real resend log
      // entry looks like once actually delivered, which "queued" (still pending) does not.
      await prisma.$executeRaw`
        INSERT INTO "EmailDelivery" (id, organization_id, event_id, attendee_id, purpose, provider, status, attempts, updated_at)
        SELECT 'dlv-admin-comm-cap-' || gs, ${ORG_A}, ${EVENT_C}, ${ATT_C1},
          -- EmailDelivery_initial_unique allows only one purpose="initial" row per
          -- attendee/event - "resend" has no such constraint, and purpose is irrelevant to
          -- the row-cap check itself.
          'resend', 'export_only', 'sent', 1, now()
        FROM generate_series(0, ${totalRows - 1}) AS gs
      `;

      const res = await app.request(
        `/api/admin/events/${EVENT_C}/deliveries/export?format=csv`,
        { headers: { Cookie: adminCookie } },
      );
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: string; count: number; cap: number };
      expect(body.error).toBe("export_too_large");
      expect(body.cap).toBe(EXPORT_ROW_CAP);
      expect(body.count).toBe(totalRows);
    },
    // Already double the file's default before this: genuinely inserting/counting 50,001+ rows
    // is heavier than a typical test, and this suite's integration project no longer runs one
    // file at a time (see vitest.integration.config.ts) - it now shares the same Postgres
    // instance with up to 3 other concurrent workers, so this test's own wall-clock has more
    // legitimate variance than before even after removing the wasted 50k-row fetch this test used
    // to also pay for (see handleExportEventDeliveries). This bump doesn't touch maxWorkers/
    // concurrency at all - it only gives this one already-known-heavy test more headroom.
    60_000,
  );

  it("rejects an export whose real total grows between the cap check and the fetch (TOCTOU)", async () => {
    // countDeliveries (the cap check) sees an under-cap count; listDeliveries' own count (run at
    // fetch time - see its own Promise.all) sees the cap already exceeded, simulating a delivery
    // inserted in the window between the two. Both mocks are single-use (mockResolvedValueOnce) -
    // every other test in this file still exercises the real, unmocked implementations.
    vi.mocked(countDeliveries).mockResolvedValueOnce(1);
    vi.mocked(listDeliveries).mockResolvedValueOnce({ items: [], total: EXPORT_ROW_CAP + 1 });

    const res = await app.request(
      `/api/admin/events/${EVENT_A}/deliveries/export?format=csv`,
      { headers: { Cookie: adminCookie } },
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string; count: number; cap: number };
    expect(body.error).toBe("export_too_large");
    expect(body.cap).toBe(EXPORT_ROW_CAP);
    expect(body.count).toBe(EXPORT_ROW_CAP + 1);
  });
});

describe("delivery route handlers - missing :eventId/:deliveryId guards", () => {
  // requireEventId's/the handlers' own "!deliveryId" checks defend against an empty path
  // segment, but Hono's router 404s before ever matching :eventId/:deliveryId to "" (verified:
  // both a doubled slash and a trailing/missing segment fail to route at all) - so these branches
  // are unreachable through the real app. Exercised here by calling the exported handlers
  // directly against a permissive test route with optional params, auth stubbed the same way the
  // real session middleware would set it.
  function guardTestApp() {
    const testApp = new Hono();
    testApp.use("*", async (c, next) => {
      c.set("auth", { userId: adminId });
      await next();
    });
    testApp.get("/list/:eventId?", (c) => handleListEventDeliveries(c, prisma));
    testApp.get("/get/:eventId?/:deliveryId?", (c) => handleGetEventDelivery(c, prisma));
    testApp.get("/rendered/:eventId?/:deliveryId?", (c) => handleGetRenderedEventDelivery(c, prisma));
    testApp.get("/export/:eventId?", (c) => handleExportEventDeliveries(c, prisma));
    return testApp;
  }

  it.each([
    { label: "handleListEventDeliveries, missing eventId", path: "/list", error: "eventId required" },
    { label: "handleGetEventDelivery, missing eventId", path: "/get", error: "eventId required" },
    {
      label: "handleGetEventDelivery, missing deliveryId",
      path: `/get/${EVENT_A}`,
      error: "deliveryId required",
    },
    { label: "handleGetRenderedEventDelivery, missing eventId", path: "/rendered", error: "eventId required" },
    {
      label: "handleGetRenderedEventDelivery, missing deliveryId",
      path: `/rendered/${EVENT_A}`,
      error: "deliveryId required",
    },
    { label: "handleExportEventDeliveries, missing eventId", path: "/export", error: "eventId required" },
  ])("returns 400 - $label", async ({ path, error }) => {
    const res = await guardTestApp().request(path);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error });
  });
});

describe("POST /api/admin/events/:eventId/templates", () => {
  async function clearEventTemplates(): Promise<void> {
    await prisma.mailTemplate.deleteMany({
      where: { scope_type: "event", scope_id: EVENT_A },
    });
  }

  it("creates a separately named event template", async () => {
    await clearEventTemplates();
    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/templates`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ label: "Reminder", ...validTemplate }),
      });

      expect(res.status).toBe(201);
      const body = (await res.json()) as { name: string; label: string; compiled_html_template: string };
      expect(body.name).toBe("reminder");
      expect(body.label).toBe("Reminder");
      expect(body.compiled_html_template).toContain("html");
    } finally {
      await clearEventTemplates();
    }
  });

  it("enforces the template cap inside concurrent create transactions", async () => {
    await clearEventTemplates();
    try {
      for (let i = 1; i <= 9; i++) {
        const res = await app.request(`/api/admin/events/${EVENT_A}/templates`, {
          method: "POST",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: JSON.stringify({ label: `Reminder ${i}`, ...validTemplate }),
        });
        expect(res.status).toBe(201);
      }

      const create = (label: string) =>
        app.request(`/api/admin/events/${EVENT_A}/templates`, {
          method: "POST",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: JSON.stringify({ label, ...validTemplate }),
        });
      const [first, second] = await Promise.all([create("Concurrent one"), create("Concurrent two")]);

      expect([first.status, second.status].sort()).toEqual([201, 422]);
      const limitResponse = first.status === 422 ? first : second;
      expect(await limitResponse.json()).toMatchObject({ error: "template_limit_reached", limit: 10 });
      expect(
        await prisma.mailTemplate.count({ where: { scope_type: "event", scope_id: EVENT_A } }),
      ).toBe(10);
    } finally {
      await clearEventTemplates();
    }
  });

  it("retries unique conflicts before returning a client-safe conflict response", async () => {
    await clearEventTemplates();
    const transaction = vi.spyOn(prisma, "$transaction").mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("duplicate template", {
        code: "P2002",
        clientVersion: "test",
      }),
    );

    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/templates`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ label: "Conflict", ...validTemplate }),
      });
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "template_name_conflict" });
      expect(transaction).toHaveBeenCalledTimes(5);
    } finally {
      transaction.mockRestore();
      await clearEventTemplates();
    }
  });

  it.each([
    [
      "MJML compilation errors",
      () => new MjmlCompileError([{ message: "Invalid MJML" }]),
      {
        error: "template_validation_failed",
        errors: ["There's a formatting problem in the template body. Check that area and try again."],
      },
    ],
    [
      "unknown placeholders",
      () => new UnknownPlaceholdersError(["not_a_placeholder"]),
      { error: "template_validation_failed", errors: ["Unknown placeholder: not_a_placeholder"] },
    ],
    [
      "placeholders inside HTML comments",
      () => new PlaceholderInHtmlCommentError(["event_name"]),
      { error: "template_validation_failed", errors: ["Placeholder in HTML comment: event_name"] },
    ],
    [
      "unquoted placeholder attributes",
      () => new UnquotedAttributePlaceholderError(["href"]),
      { error: "template_validation_failed", errors: ["Unquoted attribute placeholder: href"] },
    ],
  ])("maps %s thrown inside the create transaction", async (_label, createError, expected) => {
    await clearEventTemplates();
    const transaction = vi.spyOn(prisma, "$transaction").mockRejectedValue(createError());

    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/templates`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ label: "Mapped failure", ...validTemplate }),
      });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual(expected);
    } finally {
      transaction.mockRestore();
      await clearEventTemplates();
    }
  });

  it("does not disguise an unexpected transaction failure as a validation response", async () => {
    await clearEventTemplates();
    const transaction = vi.spyOn(prisma, "$transaction").mockRejectedValue(new Error("database unavailable"));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);

    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/templates`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ label: "Unexpected failure", ...validTemplate }),
      });
      expect(res.status).toBe(500);
    } finally {
      consoleError.mockRestore();
      transaction.mockRestore();
      await clearEventTemplates();
    }
  });
});
