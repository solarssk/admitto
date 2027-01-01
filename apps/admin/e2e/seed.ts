/**
 * Deterministic seed data for the check-in E2E smoke test (Playwright).
 *
 * Creates exactly one org / event / attendee / operator account, keyed on fixed slugs and
 * emails so re-running this script against the same database is idempotent: the attendee's
 * admitted_at is reset to null every run, so the "not admitted -> admitted" transition the
 * test asserts is always reproducible, not just true the first time.
 *
 * Not wired into `npm run db:seed` (packages/db/prisma/seed.ts) — this is E2E-only fixture
 * data, run explicitly by playwright.config.ts's globalSetup against whatever DATABASE_URL
 * the E2E run points at (see apps/admin/README.md's "E2E (Playwright)" section for local setup).
 */
import { writeFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Prisma, prisma } from "@admitto/db";
import { bootstrapSuperadmin, createUser, findUserByEmail, resetUserMfa } from "@admitto/auth";
import { SECRET_CONTEXTS, encryptToString, signRegistrationConfirm } from "@admitto/crypto";
import { SUGGESTED_EVENT_FIELDS } from "@admitto/shared";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const E2E_ORG_SLUG = "e2e-checkin-org";
export const E2E_EVENT_SLUG = "e2e-checkin-smoke-event";
export const E2E_ATTENDEE_EMAIL = "e2e.attendee@example.com";
export const E2E_ATTENDEE_NAME = "Ada Halvorsen";
export const E2E_OPERATOR_EMAIL = "e2e.operator@example.com";
// Local-only fixture password for a synthetic operator account in a disposable E2E database —
// never a real credential, never used outside this seed script and its matching Playwright spec.
export const E2E_OPERATOR_PASSWORD = "E2eCheckinSmoke!2026";
export const E2E_ADMIN_EMAIL = "e2e.admin@example.com";
// Same disposable-database-only fixture-password convention as the operator's above.
export const E2E_ADMIN_PASSWORD = "E2eAdminSmoke!2026";
export const E2E_REGISTRATION_EVENT_SLUG = "e2e-registration-form-event";
// Cloudflare's published test site key and its always-passing secret: public values, and only ever used here.
const TURNSTILE_TEST_SITE_KEY = "1x00000000000000000000AA";
const TURNSTILE_TEST_SECRET = "1x0000000000000000000000000000000AA";

export interface SeedResult {
  organizationId: string;
  eventId: string;
  attendeeId: string;
  operatorUserId: string;
  attendeeName: string;
  attendeeEmail: string;
  operatorEmail: string;
  operatorPassword: string;
  adminEmail: string;
  adminPassword: string;
  registrationSlug: string;
  /** The path of the link in a confirmation mail, for a registration that waits for its address. */
  registrationConfirmPath: string;
}

/**
 * An event whose guest form is open (`/r/<slug>`), for the accessibility scan of the public pages: the way in is the public link,
 * the bot protection has Cloudflare's test keys, the legal texts are published, the questions are the suggested set (a conditional
 * question, a single choice, a date and time) and one about a companion, and one registration waits for its address (the page its
 * confirmation link opens). Idempotent, like the rest of the seed.
 */
async function seedRegistrationForm(organizationId: string): Promise<{ slug: string; confirmPath: string }> {
  const event = await prisma.event.upsert({
    where: { slug: E2E_REGISTRATION_EVENT_SLUG },
    update: { archived_at: null },
    create: {
      title: "E2E Registration Form Event",
      slug: E2E_REGISTRATION_EVENT_SLUG,
      date: new Date("2099-09-01T10:00:00Z"),
      organization_id: organizationId,
    },
  });
  const settings = {
    mode: "automatic",
    access_methods: ["link"],
    verify_email: true,
    max_companions: 1,
    ask_company: true,
    consent_keys: ["photos"],
  };
  await prisma.eventRegistrationSettings.upsert({
    where: { event_id: event.id },
    update: settings,
    create: { event_id: event.id, ...settings },
  });
  const published = new Date("2026-10-20T10:00:00Z");
  const texts = [
    { kind: "privacy_notice", key: "", title: "Privacy notice" },
    { kind: "event_terms", key: "", title: "Event terms" },
    { kind: "consent", key: "photos", title: "Photos at the event" },
  ];
  for (const text of texts) {
    const content_html = `<p>${text.title} of a synthetic event.</p>`;
    await prisma.legalDocument.upsert({
      where: { event_id_kind_key: { event_id: event.id, kind: text.kind, key: text.key } },
      update: { published_at: published },
      create: { event_id: event.id, ...text, content_html, published_at: published },
    });
  }
  const fields = [
    ...SUGGESTED_EVENT_FIELDS.map((field) => ({ ...field, applies_to: "guest" })),
    { source_field: "badge", label: "Badge name", type: "text", applies_to: "companion", required: true },
    // A phone question puts the list of countries on the form, the third floating panel besides the calendar and the time of the date and time.
    { source_field: "phone", label: "Mobile phone", type: "phone", applies_to: "guest", required: false },
  ];
  for (const [index, field] of fields.entries()) {
    const data = {
      label: field.label,
      description: "description" in field ? (field.description ?? null) : null,
      type: field.type,
      options: "options" in field && field.options ? [...field.options] : Prisma.DbNull,
      rules: "rules" in field && field.rules ? (field.rules as Prisma.InputJsonValue) : Prisma.DbNull,
      required: "required" in field ? field.required : false,
      sensitive: "sensitive" in field ? field.sensitive : false,
      applies_to: field.applies_to,
      show_on_form: true,
      display_order: index,
    };
    await prisma.eventCustomField.upsert({
      where: { event_id_source_field: { event_id: event.id, source_field: field.source_field } },
      update: data,
      create: { event_id: event.id, source_field: field.source_field, ...data },
    });
  }
  // The keys sit in system settings, one set for the instance; the secret is encrypted as the settings screen saves it.
  const system = [
    {
      key: "registration_turnstile",
      value_json: JSON.stringify({
        siteKey: TURNSTILE_TEST_SITE_KEY,
        secretEnc: encryptToString(TURNSTILE_TEST_SECRET, SECRET_CONTEXTS.turnstileSecret),
      }),
    },
  ];
  for (const row of system) {
    await prisma.systemSettings.upsert({ where: { key: row.key }, update: row, create: row });
  }
  const waiting = await prisma.registration.upsert({
    where: { event_id_email: { event_id: event.id, email: "e2e.waiting@example.com" } },
    update: { status: "awaiting_email", confirm_expires_at: new Date(Date.now() + 86_400_000) },
    create: {
      event_id: event.id,
      email: "e2e.waiting@example.com",
      first_name: "Wanda",
      last_name: "Waiting",
      name: "Wanda Waiting",
      status: "awaiting_email",
      confirm_expires_at: new Date(Date.now() + 86_400_000),
    },
  });
  return {
    slug: event.slug,
    confirmPath: `/r/${event.slug}/confirm/${waiting.id}.${signRegistrationConfirm(waiting.id)}`,
  };
}

export async function seedCheckinE2eData(): Promise<SeedResult> {
  if (process.env["NODE_ENV"] === "production") {
    throw new Error("Refusing to run E2E seed data in production");
  }
  // A second, independent gate on top of the NODE_ENV check above: this script upserts a
  // synthetic operator with a fixed password against whatever DATABASE_URL it's given, and
  // NODE_ENV alone doesn't prove that's actually a disposable E2E database - it could just as
  // easily be unset or "development" while pointed at a shared team/staging database by mistake.
  // Requires a deliberate opt-in env var, set explicitly by apps/admin/README.md's documented
  // local command and by e2e-checkin-smoke.yml's own ephemeral-Postgres job, rather than
  // inferring "safe to write" from NODE_ENV.
  if (process.env["E2E_SEED_ALLOW_WRITE"] !== "true") {
    throw new Error(
      'Refusing to write E2E seed data: E2E_SEED_ALLOW_WRITE is not "true". This script upserts ' +
        "a synthetic operator account into whatever DATABASE_URL is set - set this flag only when " +
        "you have verified DATABASE_URL points at a disposable E2E database, never a shared one.",
    );
  }

  const org = await prisma.organization.upsert({
    where: { slug: E2E_ORG_SLUG },
    update: {},
    create: { name: "E2E Checkin Org", slug: E2E_ORG_SLUG },
  });

  const event = await prisma.event.upsert({
    where: { slug: E2E_EVENT_SLUG },
    update: { archived_at: null },
    create: {
      title: "E2E Checkin Smoke Event",
      slug: E2E_EVENT_SLUG,
      date: new Date("2026-09-01T10:00:00Z"),
      organization_id: org.id,
    },
  });

  const attendee = await prisma.attendee.upsert({
    where: { event_id_email: { event_id: event.id, email: E2E_ATTENDEE_EMAIL } },
    // Reset to "not admitted" on every run so the test's assertion (not admitted -> admitted)
    // is reproducible across repeated local/CI runs, not just the first one.
    update: { name: E2E_ATTENDEE_NAME, status: "confirmed", admitted_at: null, admitted_by: null },
    create: {
      event_id: event.id,
      email: E2E_ATTENDEE_EMAIL,
      name: E2E_ATTENDEE_NAME,
      status: "confirmed",
    },
  });

  // Clear any check-in history from a previous run so Reports/recent-scans stay clean too.
  await prisma.checkIn.deleteMany({ where: { attendee_id: attendee.id } });
  // Also drop the per-item state a previous run's admit left behind (the badge is issued on
  // admit), so the attendee page always starts from the fresh "Not yet" state a new database has.
  await prisma.attendeeItemState.deleteMany({ where: { attendee_id: attendee.id } });

  let operator = await findUserByEmail(prisma, E2E_OPERATOR_EMAIL);
  if (!operator) {
    operator = await createUser(prisma, {
      email: E2E_OPERATOR_EMAIL,
      password: E2E_OPERATOR_PASSWORD,
      displayName: "E2E Operator",
    });
  } else {
    // Keep the account usable across re-runs even if a prior run left it locked/deactivated.
    await prisma.user.update({
      where: { id: operator.id },
      data: { is_active: true, must_change_password: false, failed_login_streak: 0, failed_mfa_streak: 0 },
    });
  }

  const hasOperatorRole = await prisma.roleAssignment.findFirst({
    where: {
      user_id: operator.id,
      role: "operator",
      scope_type: "event",
      scope_id: event.id,
    },
  });
  if (!hasOperatorRole) {
    await prisma.roleAssignment.create({
      data: {
        user_id: operator.id,
        role: "operator",
        scope_type: "event",
        scope_id: event.id,
      },
    });
  }

  // Superadmin for the admin-side accessibility scan. Admin roles must enrol TOTP on first login,
  // so any MFA left over from a previous run is reset here and the spec enrols it again; the
  // bootstrap path leaves onboarding marked complete, so no setup wizard stands in the way.
  const admin = await findUserByEmail(prisma, E2E_ADMIN_EMAIL);
  if (admin) {
    await resetUserMfa(prisma, admin.id);
    await prisma.user.update({
      where: { id: admin.id },
      data: { is_active: true, must_change_password: false, failed_login_streak: 0, failed_mfa_streak: 0 },
    });
  } else {
    await bootstrapSuperadmin(prisma, E2E_ADMIN_EMAIL, E2E_ADMIN_PASSWORD);
  }

  const registration = await seedRegistrationForm(org.id);

  return {
    organizationId: org.id,
    eventId: event.id,
    attendeeId: attendee.id,
    operatorUserId: operator.id,
    attendeeName: E2E_ATTENDEE_NAME,
    attendeeEmail: E2E_ATTENDEE_EMAIL,
    operatorEmail: E2E_OPERATOR_EMAIL,
    operatorPassword: E2E_OPERATOR_PASSWORD,
    adminEmail: E2E_ADMIN_EMAIL,
    adminPassword: E2E_ADMIN_PASSWORD,
    registrationSlug: registration.slug,
    registrationConfirmPath: registration.confirmPath,
  };
}

const SEED_OUTPUT_PATH = path.join(__dirname, ".auth", "seed-data.json");

/** Runs the seed and writes its result to disk, for Playwright's globalSetup to call. */
export async function seedAndPersist(): Promise<SeedResult> {
  const result = await seedCheckinE2eData();
  await mkdir(path.dirname(SEED_OUTPUT_PATH), { recursive: true });
  await writeFile(SEED_OUTPUT_PATH, JSON.stringify(result, null, 2));
  return result;
}

export async function readSeedData(): Promise<SeedResult> {
  const raw = await readFile(SEED_OUTPUT_PATH, "utf8");
  return JSON.parse(raw) as SeedResult;
}

// Allow running directly: `tsx apps/admin/e2e/seed.ts`.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  seedAndPersist()
    .then((result) => {
      console.log(`Seeded E2E checkin fixtures — event ${result.eventId}, attendee ${result.attendeeId}`);
      return prisma.$disconnect();
    })
    .catch(async (err: unknown) => {
      console.error(err);
      await prisma.$disconnect();
      process.exit(1);
    });
}
