import { dirname, join, relative, sep } from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient, Prisma } from "@admitto/db";
import { createTestPrismaClient } from "@admitto/db/testing";
import { hashPassword } from "@admitto/auth";
import { drainImportJobs } from "@admitto/import";
import { querySystemLogs } from "@admitto/shared/system-log";
import { SYNTHETIC_COMPANIES } from "@admitto/shared/synthetic-data";
import { createUnderAttendeeJobQueueLock, lockAttendeeJobQueue } from "@admitto/tickets";
import { getDefaultStorage, resetDefaultStorageForTests, sweepOrphanedJobFiles } from "@admitto/storage";
import * as xlsxToCsv from "../../src/admin/xlsx-to-csv.js";
import { buildXlsxBuffer } from "../../src/admin/xlsx-to-csv.js";
import { createApp } from "../../src/app.js";
import { CAPACITY_EXCLUDED_STATUSES } from "../../src/admin/event-capacity.js";
import { InMemoryRateLimitStore } from "../../src/rate-limit/index.js";
import { sessionCookieFor } from "../helpers/session-cookie.js";
import { seedOrgAndEvent, createAdminAndOp } from "../helpers/seed-org-and-event.js";
import { enrollConfirmedTotp } from "../helpers/enroll-confirmed-totp.js";
import {
  POLISH_ATTENDEES,
  POLISH_ATTENDEE_NAMES,
  encodeUtf16be,
  encodeUtf16le,
  encodeUtf8WithBom,
  encodeWindows1250,
  polishAttendeesCsv,
} from "../helpers/csv-encodings.js";

// Passes through to the real function; a test replaces it once to stop the enqueue where a killed process would.
vi.mock("@admitto/tickets", async (importActual) => {
  const actual = await importActual<typeof import("@admitto/tickets")>();
  return { ...actual, createUnderAttendeeJobQueueLock: vi.fn(actual.createUnderAttendeeJobQueueLock) };
});

const adminDistRoot = join(dirname(fileURLToPath(import.meta.url)), "../fixtures/admin-dist");
const sameOrigin = { Origin: "http://localhost" };

const ORG_A = "org-admin-import-a";
const ORG_B = "org-admin-import-b";
const EVENT_A = "evt-admin-import-a";
const EVENT_B = "evt-admin-import-b";

const EMAIL_ADMIN = "admin-import-admin@example.com";
const EMAIL_OP = "admin-import-op@example.com";
const PASSWORD = "admin-import-pass-123";

const EXISTING_ATT = "att-import-existing";

const VALID_CSV = [
  "first_name,last_name,email,ticket_type,company",
  "Eve,Example,eve@example.com,standard,Example Co",
  "Frank,Fresh,frank@example.com,vip,Fresh Ltd",
].join("\n");

const INVALID_CSV = [
  "first_name,last_name,email",
  "Bad,,missing@example.com",
  "Good,Row,not-an-email",
].join("\n");

let prisma: PrismaClient;
let app: ReturnType<typeof createApp>;
let rateLimitStore: InMemoryRateLimitStore;
let adminId: string;
let adminCookie = "";
let opCookie = "";
let uploadDir = "";
let prevUploadDir: string | undefined;

/** Build multipart form data for a CSV import fixture. */
function csvFormData(content: string | Uint8Array<ArrayBuffer>, filename = "import.csv", overwrite = false): FormData {
  const fd = new FormData();
  fd.append("file", new Blob([content], { type: "text/csv" }), filename);
  if (overwrite) fd.append("overwrite", "true");
  return fd;
}

/** Build multipart form data for an XLSX import fixture. */
async function xlsxFormData(rows: string[][]): Promise<FormData> {
  const buf = await buildXlsxBuffer(rows);
  const fd = new FormData();
  fd.append("file", new Blob([buf]), "import.xlsx");
  return fd;
}

/** POST a multipart import request with session cookie and CSRF Origin header. */
async function postImport(
  path: string,
  formData: FormData,
  cookie: string,
): Promise<Response> {
  return app.request(path, {
    method: "POST",
    headers: { Cookie: cookie, ...sameOrigin },
    body: formData,
  });
}

type ImportCommitResultBody = {
  importId: string;
  toCreate?: number;
  toUpdate?: number;
  toSkip?: number;
  created: number;
  updated: number;
  skipped: { email: string; reason: string }[];
  invalidRows?: { rowIndex: number; reason: string }[];
  invalidCount?: number;
};

/**
 * Enqueue commit (202), drain worker jobs, return job result payload.
 * Non-202 responses (403/409/…) are returned as-is without draining.
 */
async function postCommitAndDrain(
  eventId: string,
  formData: FormData,
  cookie: string,
  force = false,
): Promise<{ status: number; body: Record<string, unknown>; result: ImportCommitResultBody | null }> {
  const forceQuery = force ? "?force=1" : "";
  const res = await postImport(
    `/api/admin/events/${eventId}/import/commit${forceQuery}`,
    formData,
    cookie,
  );
  const body = (await res.json()) as Record<string, unknown>;
  if (res.status !== 202) {
    return { status: res.status, body, result: null };
  }

  const jobId = String(body.jobId);
  const drained = await drainImportJobs(prisma, getDefaultStorage(), { limit: 10 });
  expect(drained.claimed).toBeGreaterThanOrEqual(1);

  const statusRes = await app.request(
    `/api/admin/events/${eventId}/import/jobs/${encodeURIComponent(jobId)}`,
    { headers: { Cookie: cookie } },
  );
  expect(statusRes.status).toBe(200);
  const statusBody = (await statusRes.json()) as {
    status: string;
    error: string | null;
    result: ImportCommitResultBody | null;
  };
  expect(statusBody.status).toBe("succeeded");
  expect(statusBody.result).not.toBeNull();
  return { status: 202, body, result: statusBody.result };
}

/** Seed orgs, events, users, and a baseline attendee for import integration tests. */
async function seed(client: PrismaClient) {
  await client.attendeeActionLog.deleteMany({
    where: { event_id: { in: [EVENT_A, EVENT_B] } },
  });
  await client.attendee.deleteMany({ where: { event_id: { in: [EVENT_A, EVENT_B] } } });
  await client.roleAssignment.deleteMany({
    where: { OR: [{ scope_id: { in: [ORG_A, ORG_B, EVENT_A, EVENT_B] } }] },
  });
  await client.session.deleteMany({
    where: { user: { email: { in: [EMAIL_ADMIN, EMAIL_OP] } } },
  });
  await client.userMfaMethod.deleteMany({
    where: { user: { email: { in: [EMAIL_ADMIN] } } },
  });
  await client.user.deleteMany({ where: { email: { in: [EMAIL_ADMIN, EMAIL_OP] } } });
  await client.event.deleteMany({ where: { id: { in: [EVENT_A, EVENT_B] } } });
  await client.organization.deleteMany({ where: { id: { in: [ORG_A, ORG_B] } } });

  const password_hash = await hashPassword(PASSWORD);

  await Promise.all([seedOrgAndEvent(client, { id: ORG_A, name: "Org Import A", slug: "admin-import-a" }, { id: EVENT_A, title: "Import Event A", slug: "event-admin-import-a", date: "2026-10-01", organizationId: ORG_A }), seedOrgAndEvent(client, { id: ORG_B, name: "Org Import B", slug: "admin-import-b" }, { id: EVENT_B, title: "Import Event B", slug: "event-admin-import-b", date: "2026-11-01", organizationId: ORG_B })]);

  ({ adminId } = await createAdminAndOp(client, { adminEmail: EMAIL_ADMIN, opEmail: EMAIL_OP, passwordHash: password_hash, orgId: ORG_A, eventId: EVENT_A }));
  await enrollConfirmedTotp(client, adminId);

  await client.attendee.create({
    data: {
      id: EXISTING_ATT,
      event_id: EVENT_A,
      email: "existing@example.com",
      name: "Existing Person",
      company: "Old Co",
    },
  });

  await client.eventItem.create({
    data: { event_id: EVENT_A, key: "swag", label: "Swag pack" },
  });
  await client.eventCustomField.createMany({
    data: [
      { event_id: EVENT_A, source_field: "sock_size", label: "Sock size" },
      {
        event_id: EVENT_A,
        source_field: "cap_size",
        label: "Cap size",
        type: "select",
        options: ["S", "M", "L"],
      },
    ],
  });
  await client.ticketType.createMany({
    data: [
      { event_id: EVENT_A, key: "standard", label: "Standard", sort_order: 0 },
      { event_id: EVENT_A, key: "vip", label: "VIP", color: "purple", sort_order: 1 },
    ],
  });
}

/** Create a full-session cookie string for the given user id. */

beforeAll(async () => {
  uploadDir = await mkdtemp(join(tmpdir(), "admitto-import-"));
  prevUploadDir = process.env.UPLOAD_DIR;
  process.env.UPLOAD_DIR = uploadDir;
  resetDefaultStorageForTests();

  prisma = createTestPrismaClient();
  await seed(prisma);
  rateLimitStore = new InMemoryRateLimitStore();
  app = createApp({
    prisma,
    checkinToken: "admin-import-checkin-token-32chars!",
    allowCheckinBearer: true,
    baseUrl: "https://tickets.example.com",
    rateLimitStore,
    skipCheckinBootValidation: true,
    adminDistRoot,
  });
  adminCookie = await sessionCookieFor(prisma, adminId);
  const opUser = await prisma.user.findUniqueOrThrow({ where: { email: EMAIL_OP } });
  opCookie = await sessionCookieFor(prisma, opUser.id);
});

beforeEach(async () => {
  rateLimitStore.reset();
  await prisma.adminJob.deleteMany({
    where: { event_id: { in: [EVENT_A, EVENT_B] } },
  });
});

afterAll(async () => {
  await prisma?.$disconnect();
  if (prevUploadDir === undefined) delete process.env.UPLOAD_DIR;
  else process.env.UPLOAD_DIR = prevUploadDir;
  resetDefaultStorageForTests();
  if (uploadDir) await rm(uploadDir, { recursive: true, force: true });
});

describe("POST /api/admin/events/:eventId/import/preview", () => {
  it("returns dry-run counts and invalid rows without raw PII", async () => {
    const mixed = [
      "first_name,last_name,email",
      "Eve,Example,eve@example.com",
      "Bad,,bad@example.com",
    ].join("\n");

    const res = await postImport(
      `/api/admin/events/${EVENT_A}/import/preview`,
      csvFormData(mixed),
      adminCookie,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      parse: {
        validCount: number;
        invalidRows: { rowIndex: number; reason: string; raw?: unknown }[];
        warnings: string[];
      };
      summary: { toCreate: number; toUpdate: number; toSkip: number };
    };

    expect(body.parse.validCount).toBe(1);
    expect(body.summary.toCreate).toBe(1);
    expect(body.parse.invalidRows).toHaveLength(1);
    expect(body.parse.invalidRows[0]).not.toHaveProperty("raw");
    expect(body.parse.invalidRows[0]!.reason).toMatch(/first_name|last_name|name/i);
    expect(body.parse.invalidRows[0]!.reason).not.toMatch(/@/);
  });

  it("sanitizes invalid-email reasons without exposing the address", async () => {
    const csv = ["first_name,last_name,email", "Ann,Example,not-an-email"].join("\n");
    const res = await postImport(
      `/api/admin/events/${EVENT_A}/import/preview`,
      csvFormData(csv),
      adminCookie,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      parse: { invalidRows: { reason: string }[] };
    };
    expect(body.parse.invalidRows[0]!.reason).toBe("Invalid email format");
    expect(body.parse.invalidRows[0]!.reason).not.toContain("not-an-email");
  });

  it("sanitizes duplicate-email reasons without exposing the address", async () => {
    const csv = [
      "first_name,last_name,email",
      "Ann,One,dup@example.com",
      "Bob,Two,dup@example.com",
    ].join("\n");
    const res = await postImport(
      `/api/admin/events/${EVENT_A}/import/preview`,
      csvFormData(csv),
      adminCookie,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      parse: { invalidRows: { reason: string }[] };
    };
    expect(body.parse.invalidRows[0]!.reason).toBe("Duplicate email in file");
    expect(body.parse.invalidRows[0]!.reason).not.toContain("dup@example.com");
    expect(body.parse.invalidRows[0]!.reason).not.toMatch(/@/);
  });

  it("lists a company or a department over 200 characters as an invalid row and counts it out of the new attendees", async () => {
    // The admin API takes 200 characters: the catalog holds a value of exactly that length, one more is derived.
    const atTheLimit = SYNTHETIC_COMPANIES.max200;
    const overTheLimit = `${SYNTHETIC_COMPANIES.max200}x`;
    const csv = [
      "first_name,last_name,email,company,department",
      `Ann,One,long-company@example.com,${overTheLimit},`,
      `Bob,Two,long-department@example.com,,${overTheLimit}`,
      `Cy,Three,fits-the-limit@example.com,${atTheLimit},${atTheLimit}`,
    ].join("\n");
    const res = await postImport(
      `/api/admin/events/${EVENT_A}/import/preview`,
      csvFormData(csv),
      adminCookie,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      parse: { validCount: number; invalidRows: { rowIndex: number; reason: string }[] };
      summary: { toCreate: number };
    };
    expect(body.parse.validCount).toBe(1);
    expect(body.summary.toCreate).toBe(1);
    expect(body.parse.invalidRows).toEqual([
      { rowIndex: 1, reason: "Company is longer than 200 characters" },
      { rowIndex: 2, reason: "Department is longer than 200 characters" },
    ]);
  });

  it.each(["Synthetic Private 5550100 private@example.com.csv", "batch.csv"])(
    "keeps %s in import history without exposing it in routine logs",
    async (filename) => {
      const csv = "first_name,last_name,email\nSynthetic,Privacy,filename-privacy@example.com";
      let committedImportId: string | undefined;
      const info = vi.spyOn(console, "info").mockImplementation(() => {});
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      const sinceId = querySystemLogs().at(-1)?.id ?? 0;
      try {
        const preview = await postImport(
          `/api/admin/events/${EVENT_A}/import/preview`, csvFormData(csv, filename), adminCookie,
        );
        expect(preview.status).toBe(200);
        const committed = await postCommitAndDrain(EVENT_A, csvFormData(csv, filename), adminCookie);
        committedImportId = String(committed.body.importId);
        expect(committed.status).toBe(202);
        expect(committed.result?.created).toBe(1);
        const job = await prisma.adminJob.findUniqueOrThrow({ where: { id: String(committed.body.jobId) } });
        expect(job.filename).toBe(filename);
        const audit = await prisma.attendeeActionLog.findFirstOrThrow({
          where: { event_id: EVENT_A, action_type: "attendees_imported" },
        });
        expect((audit.metadata as Record<string, unknown>).filename).toBe(filename);
        const history = await app.request(`/api/admin/events/${EVENT_A}/import/history`, {
          headers: { Cookie: adminCookie },
        });
        expect(history.status).toBe(200);
        const historyBody = await history.json() as { items: { filename: string }[] };
        expect(historyBody.items.some((item) => item.filename === filename)).toBe(true);
        const logs = querySystemLogs({ sinceId });
        expect(logs.find((entry) => entry.message === "Import preview complete")?.fields).toMatchObject({
          eventId: EVENT_A, fileType: "csv", fileSizeBytes: new Blob([csv]).size, validCount: 1,
        });
        expect(logs.find((entry) => entry.message === "Import commit queued")?.fields).toMatchObject({
          jobId: committed.body.jobId, importId: committed.body.importId, toCreate: 1,
        });
        expect(JSON.stringify(logs)).not.toContain(filename);
        expect(JSON.stringify(logs)).not.toContain("private@example.com");
        expect(JSON.stringify(logs)).not.toContain("5550100");
        expect(JSON.stringify([...info.mock.calls, ...warn.mock.calls, ...error.mock.calls])).not.toContain(filename);
      } finally {
        info.mockRestore(); warn.mockRestore(); error.mockRestore();
        await prisma.attendee.deleteMany({ where: { event_id: EVENT_A, email: "filename-privacy@example.com" } });
        if (committedImportId) {
          await prisma.attendeeActionLog.deleteMany({ where: {
            event_id: EVENT_A, action_type: "attendees_imported",
            metadata: { path: ["importId"], equals: committedImportId },
          } });
        }
      }
    },
  );

  it.each([
    { filename: "Synthetic Private private@example.com.txt", content: VALID_CSV, reason: "unsupported_file_type" },
    { filename: "Synthetic Private private@example.com.csv", content: "   ", reason: "empty_file" },
    { filename: "Synthetic Private private@example.com.xlsx", content: "not a workbook", reason: "invalid_file_content" },
    {
      filename: "Synthetic Private private@example.com.csv",
      content: `first_name,last_name,email\nSynthetic,Private,private@example.com${String.fromCharCode(0)}`,
      reason: "unsupported_file_encoding",
    },
  ])("omits filenames from rejected upload logs ($reason)", async ({ filename, content, reason }) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const sinceId = querySystemLogs().at(-1)?.id ?? 0;
    try {
      const res = await postImport(`/api/admin/events/${EVENT_A}/import/preview`, csvFormData(content, filename), adminCookie);
      expect(res.status).toBe(400);
      const logs = querySystemLogs({ sinceId });
      expect(logs.find((entry) => entry.message === "Import upload rejected")?.fields).toMatchObject({
        eventId: EVENT_A, reason, fileSizeBytes: new Blob([content]).size,
      });
      expect(JSON.stringify(logs)).not.toContain(filename);
      expect(JSON.stringify(warn.mock.calls)).not.toContain(filename);
    } finally { warn.mockRestore(); }
  });

  it.each(["csv", "xlsx"])("preserves multiline %s values from preview through commit", async (format) => {
    const email = `logical-${format}@example.com`;
    const first = "Synthetic\nFirst";
    const company = 'Synthetic, "Team"\r\nHeadquarters';
    const custom = "One\nTwo";
    const rows = [["first_name", "last_name", "email", "company", "sock_size"], [first, "Person", email, company, custom]];
    const makeForm = async () => {
      if (format === "xlsx") return xlsxFormData(rows);
      const quote = (cell: string) => `"${cell.replaceAll('"', '""')}"`;
      return csvFormData(rows.map((row) => row.map(quote).join(",")).join("\n"));
    };
    let importId: string | undefined;
    try {
      const preview = await postImport(`/api/admin/events/${EVENT_A}/import/preview`, await makeForm(), adminCookie);
      expect(preview.status).toBe(200);
      const body = await preview.json() as { parse: { validCount: number; invalidCount: number }; summary: { toCreate: number } };
      expect(body.parse).toMatchObject({ validCount: 1, invalidCount: 0 });
      expect(body.summary.toCreate).toBe(1);
      expect(await prisma.attendee.count({ where: { event_id: EVENT_A, email } })).toBe(0);
      const committed = await postCommitAndDrain(EVENT_A, await makeForm(), adminCookie);
      importId = String(committed.body.importId);
      expect(committed.result).toMatchObject({ created: 1, invalidCount: 0 });
      const attendee = await prisma.attendee.findUniqueOrThrow({ where: { event_id_email: { event_id: EVENT_A, email } } });
      expect(attendee.name).toBe(`${first} Person`);
      expect(attendee.company).toBe(format === "xlsx" ? company.replaceAll("\r\n", "\n") : company);
      expect(attendee.custom_data).toMatchObject({ sock_size: custom });
    } finally {
      await prisma.attendee.deleteMany({ where: { event_id: EVENT_A, email } });
      if (importId) await prisma.attendeeActionLog.deleteMany({ where: { event_id: EVENT_A, metadata: { path: ["importId"], equals: importId } } });
    }
  });

  it.each([50_000, 50_001])("enforces the logical-record limit at %i multiline records", async (count) => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const csv = "first_name,last_name,email\n" + Array(count).fill('"Synthetic\nRecord",,limit@example.com').join("\n");
    try {
      const res = await postImport(`/api/admin/events/${EVENT_A}/import/preview`, csvFormData(csv), adminCookie);
      expect(res.status).toBe(count === 50_000 ? 200 : 400);
      const body = await res.json() as { error?: string; parse?: { validCount: number; invalidCount: number } };
      if (count === 50_000) expect(body.parse).toMatchObject({ validCount: 0, invalidCount: count });
      else expect(body.error).toBe("too many rows");
    } finally { info.mockRestore(); }
  });

  // PII/log-leak fix (code review): "Unknown ticket type: <value>" had no sanitizePreviewReason
  // case, so groupInvalidByType derived its structured-log key straight from the raw CSV cell
  // value. The client-facing reason must keep showing that value (it's the admin's own upload,
  // not a log-leak concern) while the aggregated log key must not.
  it("redacts unknown-ticket-type values from the aggregated log key but not the client-facing reason", async () => {
    const spy = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      const csv = [
        "first_name,last_name,email,ticket_type",
        "Sec,Ret,secret-value@example.com,TotallyBogusType",
      ].join("\n");
      const res = await postImport(
        `/api/admin/events/${EVENT_A}/import/preview`,
        csvFormData(csv),
        adminCookie,
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        parse: { invalidRows: { reason: string }[] };
      };
      expect(body.parse.invalidRows).toHaveLength(1);
      expect(body.parse.invalidRows[0]!.reason).toBe('Unknown ticket type: "TotallyBogusType"');

      const logEntries = spy.mock.calls
        .map(([line]) => JSON.parse(String(line)) as Record<string, unknown>)
        .filter((entry) => entry.msg === "Import preview complete");
      expect(logEntries).toHaveLength(1);
      const invalidByType = logEntries[0]!.invalidByType as Record<string, number>;
      expect(invalidByType.unknown_ticket_type).toBe(1);
      expect(JSON.stringify(invalidByType)).not.toMatch(/bogus/i);
    } finally {
      spy.mockRestore();
    }
  });

  it("sanitizes unknown-column warnings that could contain email addresses", async () => {
    // No header row — first data row is treated as headers, values become column names.
    const csv = ["john@example.com,Smith,col3", "Jane,Doe,jane@example.com"].join("\n");
    const res = await postImport(
      `/api/admin/events/${EVENT_A}/import/preview`,
      csvFormData(csv),
      adminCookie,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { parse: { warnings: string[] } };
    expect(body.parse.warnings.length).toBeGreaterThan(0);
    expect(body.parse.warnings.some((w) => w.includes("Unknown column ignored"))).toBe(true);
    const allWarnings = body.parse.warnings.join(" ");
    expect(allWarnings).not.toMatch(/@/);
    expect(allWarnings).not.toContain("john@example.com");
  });

  it("sanitizes duplicate-column warnings", async () => {
    const csv = [
      "first_name,last_name,email,email",
      "Jane,Example,jane@example.com,jane@example.com",
    ].join("\n");
    const res = await postImport(
      `/api/admin/events/${EVENT_A}/import/preview`,
      csvFormData(csv),
      adminCookie,
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as { parse: { warnings: string[] } };
    expect(body.parse.warnings).toContain("Duplicate column(s) detected");
  });

  it("returns importId on successful preview", async () => {
    const res = await postImport(
      `/api/admin/events/${EVENT_A}/import/preview`,
      csvFormData(VALID_CSV),
      adminCookie,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { importId: string };
    expect(body.importId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
  });

  it("returns importId when upload is rejected", async () => {
    const fd = new FormData();
    fd.append("file", new Blob(["hello"]), "notes.txt");
    const res = await postImport(
      `/api/admin/events/${EVENT_A}/import/preview`,
      fd,
      adminCookie,
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string; importId: string };
    expect(body.error).toBe("unsupported file type");
    expect(body.importId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
  });

  it("rejects csv with zip magic bytes (renamed xlsx)", async () => {
    const zipLike = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]);
    const fd = new FormData();
    fd.append("file", new Blob([zipLike]), "renamed.csv");
    const res = await postImport(
      `/api/admin/events/${EVENT_A}/import/preview`,
      fd,
      adminCookie,
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string; importId: string };
    expect(body.error).toBe("invalid file content");
    expect(body.importId).toBeTruthy();
  });

  it("answers 429 with the usual wording when the import is busy reading other files", async () => {
    const read = vi.spyOn(xlsxToCsv, "xlsxBufferToCsv").mockRejectedValueOnce(new xlsxToCsv.ImportBusyError());
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const res = await postImport(
        `/api/admin/events/${EVENT_A}/import/preview`,
        await xlsxFormData([["first_name", "last_name", "email"], ["Ada", "Test", "busy@example.com"]]),
        adminCookie,
      );

      expect(read).toHaveBeenCalledTimes(1);
      expect(res.status).toBe(429);
      expect(await res.json()).toMatchObject({ error: "too many requests" });
    } finally {
      read.mockRestore();
      warn.mockRestore();
    }
  });

  it.each([
    { name: "a workbook with too many rows", error: () => new xlsxToCsv.ImportRowLimitError(), message: "too many rows" },
    { name: "a workbook that holds too much inside", error: () => new xlsxToCsv.ImportZipBombError(), message: "too many rows" },
    { name: "a workbook that cannot be read", error: () => new Error("unreadable workbook"), message: "invalid file content" },
  ])("answers 400 for $name", async ({ error, message }) => {
    const read = vi.spyOn(xlsxToCsv, "xlsxBufferToCsv").mockRejectedValueOnce(error());
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const res = await postImport(
        `/api/admin/events/${EVENT_A}/import/preview`,
        await xlsxFormData([["first_name", "last_name", "email"], ["Ada", "Test", "workbook-refused@example.com"]]),
        adminCookie,
      );

      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: message });
    } finally {
      read.mockRestore();
      warn.mockRestore();
    }
  });

  it("rejects corrupt XLSX with 400", async () => {
    const fd = new FormData();
    fd.append("file", new Blob(["not-a-real-xlsx"]), "broken.xlsx");
    const res = await postImport(
      `/api/admin/events/${EVENT_A}/import/preview`,
      fd,
      adminCookie,
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("invalid file content");
  });

  it("counts existing attendee as skip when overwrite=false", async () => {
    const csv = [
      "first_name,last_name,email",
      "Existing,Person,existing@example.com",
      "New,Person,new@example.com",
    ].join("\n");

    const res = await postImport(
      `/api/admin/events/${EVENT_A}/import/preview`,
      csvFormData(csv),
      adminCookie,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      summary: { toCreate: number; toSkip: number; skipped: { email: string; reason: string }[] };
    };
    expect(body.summary.toCreate).toBe(1);
    expect(body.summary.toSkip).toBe(1);
    // The preview and commit endpoints must agree on why a row was skipped — an operator
    // deciding whether to turn on Overwrite reads this before ever reaching commit.
    expect(body.summary.skipped).toEqual([
      {
        email: "existing@example.com",
        reason: 'Attendee already exists. Turn on "Overwrite existing attendees" to update it instead of skipping',
      },
    ]);
  });

  it("caps skipped-row detail in the response, reporting the true total separately (CodeRabbit review)", async () => {
    // A re-import of a file where every row is already an existing attendee (overwrite off) - the
    // scenario that could otherwise put thousands of email/reason pairs in one response.
    const count = 25;
    const emails = Array.from({ length: count }, (_, i) => `cap-skip-${i}@example.com`);
    await prisma.attendee.createMany({
      data: emails.map((email, i) => ({
        event_id: EVENT_A,
        email,
        name: `Cap Skip ${i}`,
      })),
    });

    const csv = [
      "first_name,last_name,email",
      ...emails.map((email, i) => `Cap,Skip ${i},${email}`),
    ].join("\n");

    const res = await postImport(
      `/api/admin/events/${EVENT_A}/import/preview`,
      csvFormData(csv),
      adminCookie,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      summary: { toSkip: number; skipped: { email: string; reason: string }[] };
    };
    expect(body.summary.toSkip).toBe(count);
    expect(body.summary.skipped).toHaveLength(20);

    await prisma.attendee.deleteMany({ where: { email: { in: emails } } });
  });

  it("rejects unsupported file type", async () => {
    const fd = new FormData();
    fd.append("file", new Blob(["hello"]), "notes.txt");
    const res = await postImport(
      `/api/admin/events/${EVENT_A}/import/preview`,
      fd,
      adminCookie,
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("unsupported file type");
  });

  it("rejects oversized file", async () => {
    const fd = new FormData();
    fd.append("file", new Blob([new Uint8Array(5 * 1024 * 1024 + 1)]), "big.csv");
    const res = await postImport(
      `/api/admin/events/${EVENT_A}/import/preview`,
      fd,
      adminCookie,
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("file too large");
  });

  it("rejects operator and cross-event admin", async () => {
    const fd = csvFormData(VALID_CSV);
    const opRes = await postImport(
      `/api/admin/events/${EVENT_A}/import/preview`,
      fd,
      opCookie,
    );
    expect(opRes.status).toBe(403);

    const crossRes = await postImport(
      `/api/admin/events/${EVENT_B}/import/preview`,
      csvFormData(VALID_CSV),
      adminCookie,
    );
    expect(crossRes.status).toBe(403);
  });

  it("parses custom attribute columns into custom_data", async () => {
    const csv = [
      "first_name,last_name,email,sock_size,cap_size",
      "Gina,Gear,gina@example.com,42,L",
    ].join("\n");
    const res = await postImport(
      `/api/admin/events/${EVENT_A}/import/preview`,
      csvFormData(csv),
      adminCookie,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { parse: { validCount: number }; summary: { toCreate: number } };
    expect(body.parse.validCount).toBe(1);
    expect(body.summary.toCreate).toBe(1);
  });

  it("rejects invalid custom attribute values in preview", async () => {
    const csv = [
      "first_name,last_name,email,cap_size",
      "Bad,Cap,bad@example.com,XL",
    ].join("\n");
    const res = await postImport(
      `/api/admin/events/${EVENT_A}/import/preview`,
      csvFormData(csv),
      adminCookie,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      parse: { validCount: number; invalidRows: { reason: string }[] };
    };
    expect(body.parse.validCount).toBe(0);
    expect(body.parse.invalidRows[0]?.reason).toMatch(/invalid value/i);
  });

  it("parses XLSX uploaded as multipart", async () => {
    const fd = await xlsxFormData([
      ["first_name", "last_name", "email"],
      ["Xls", "User", "xls@example.com"],
    ]);
    const res = await postImport(
      `/api/admin/events/${EVENT_A}/import/preview`,
      fd,
      adminCookie,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { parse: { validCount: number }; summary: { toCreate: number } };
    expect(body.parse.validCount).toBe(1);
    expect(body.summary.toCreate).toBe(1);
  });

  type PreviewBody = {
    importId: string;
    parse: { validCount: number; invalidRows: { rowIndex: number; reason: string }[]; warnings: string[] };
    summary: { toCreate: number; toUpdate: number; toSkip: number };
    sampleRows: Array<{
      rowIndex: number;
      name: string;
      email: string;
      ticket_type: string;
      company: string;
      department: string;
      external_uuid: string;
      custom_data: Record<string, string>;
    }>;
    attributeFieldLabels: Array<{ source_field: string; label: string }>;
  };

  function validRowsCsv(count: number): string {
    const header = "first_name,last_name,email";
    const rows = Array.from(
      { length: count },
      (_, i) => `User${i},Test${i},sample${i}@example.com`,
    );
    return [header, ...rows].join("\n");
  }

  it("returns sampleRows capped at 20 for large valid files", async () => {
    const res = await postImport(
      `/api/admin/events/${EVENT_A}/import/preview`,
      csvFormData(validRowsCsv(25)),
      adminCookie,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as PreviewBody;
    expect(body.parse.validCount).toBe(25);
    expect(body.sampleRows).toHaveLength(20);
    expect(body.sampleRows[0]!.email).toBe("sample0@example.com");
    expect(body.sampleRows[19]!.email).toBe("sample19@example.com");
  });

  it("returns all sampleRows when fewer than 20 valid rows", async () => {
    const res = await postImport(
      `/api/admin/events/${EVENT_A}/import/preview`,
      csvFormData(validRowsCsv(5)),
      adminCookie,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as PreviewBody;
    expect(body.sampleRows).toHaveLength(5);
  });

  it("returns empty sampleRows when no valid rows", async () => {
    const res = await postImport(
      `/api/admin/events/${EVENT_A}/import/preview`,
      csvFormData(INVALID_CSV),
      adminCookie,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as PreviewBody;
    expect(body.parse.validCount).toBe(0);
    expect(body.sampleRows).toEqual([]);
  });

  it("includes shaped sampleRows with joined name and empty optional fields", async () => {
    const csv = ["first_name,last_name,email", "Jan,Kowalski,jan@example.com"].join("\n");
    const res = await postImport(
      `/api/admin/events/${EVENT_A}/import/preview`,
      csvFormData(csv),
      adminCookie,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as PreviewBody;
    expect(body.sampleRows).toHaveLength(1);
    const row = body.sampleRows[0]!;
    expect(row).toMatchObject({
      rowIndex: 1,
      name: "Jan Kowalski",
      email: "jan@example.com",
      ticket_type: "",
      company: "",
      department: "",
      external_uuid: "",
      custom_data: { sock_size: "", cap_size: "" },
    });
    expect(body.importId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(body.summary).toMatchObject({ toCreate: 1, toUpdate: 0, toSkip: 0 });
  });

  it("preserves file rowIndex in sampleRows when invalid rows appear between valid rows", async () => {
    const csv = [
      "first_name,last_name,email",
      "Jan,Kowalski,jan@example.com",
      "Bad,,bad@example.com",
      "Eve,Example,eve@example.com",
    ].join("\n");
    const res = await postImport(
      `/api/admin/events/${EVENT_A}/import/preview`,
      csvFormData(csv),
      adminCookie,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as PreviewBody;
    expect(body.sampleRows).toHaveLength(2);
    expect(body.sampleRows[0]!.rowIndex).toBe(1);
    expect(body.sampleRows[1]!.rowIndex).toBe(3);
    expect(body.parse.invalidRows[0]!.rowIndex).toBe(2);
  });

  it("returns custom_data and attributeFieldLabels in sampleRows", async () => {
    const csv = [
      "first_name,last_name,email,sock_size,cap_size",
      "Gina,Gear,gina@example.com,42,L",
    ].join("\n");
    const res = await postImport(
      `/api/admin/events/${EVENT_A}/import/preview`,
      csvFormData(csv),
      adminCookie,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as PreviewBody;
    expect(body.sampleRows[0]!.custom_data).toEqual({ sock_size: "42", cap_size: "L" });
    expect(body.attributeFieldLabels).toEqual(
      expect.arrayContaining([
        { source_field: "sock_size", label: "Sock size" },
        { source_field: "cap_size", label: "Cap size" },
      ]),
    );
  });
});

describe("POST /api/admin/events/:eventId/import/commit", () => {
  async function withSavedEventCapacity(
    capacity: number | null,
    run: () => Promise<void>,
  ): Promise<void> {
    const prior = await prisma.event.findUnique({
      where: { id: EVENT_A },
      select: { capacity: true },
    });
    await prisma.event.update({ where: { id: EVENT_A }, data: { capacity } });
    try {
      await run();
    } finally {
      await prisma.event.update({
        where: { id: EVENT_A },
        data: { capacity: prior?.capacity ?? null },
      });
    }
  }

  it("waits for an erasure or a removal that is open in the event, and queues its job after it", async () => {
    // The queue lock of the event is held the way an erasure holds it (stopOpenAttendeeJobs), until released.
    let release!: () => void;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let locked!: () => void;
    const hasLocked = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const erasure = prisma.$transaction(
      async (tx) => {
        await lockAttendeeJobQueue(tx, EVENT_A, "exclusive");
        locked();
        await released;
      },
      { timeout: 30_000 },
    );
    await hasLocked;
    const jobsBefore = await prisma.adminJob.count({ where: { event_id: EVENT_A, type: "import_commit" } });

    const posted = postImport(`/api/admin/events/${EVENT_A}/import/commit`, csvFormData(VALID_CSV, "batch.csv"), adminCookie);
    try {
      await vi.waitFor(
        async () => {
          const rows = await prisma.$queryRaw<{ waiting: bigint }[]>`
            SELECT count(*)::bigint AS "waiting" FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%pg_advisory_xact_lock_shared%'
          `;
          expect(Number(rows[0]?.waiting ?? 0)).toBeGreaterThan(0);
        },
        { timeout: 5000, interval: 25 },
      );
      expect(await prisma.adminJob.count({ where: { event_id: EVENT_A, type: "import_commit" } })).toBe(jobsBefore);
    } finally {
      release();
      await erasure;
    }

    const res = await posted;
    expect(res.status).toBe(202);
    const { jobId } = (await res.json()) as { jobId: string };
    expect(await prisma.adminJob.findUniqueOrThrow({ where: { id: jobId } })).toMatchObject({ type: "import_commit", status: "pending" });
    await drainImportJobs(prisma, getDefaultStorage(), { limit: 50 });
  });

  describe("when the job cannot be created after the CSV was staged", () => {
    const stagedFilesOf = async () => {
      const { readdir } = await import("node:fs/promises");
      const walk = async (dir: string): Promise<string[]> => {
        const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
        const nested = await Promise.all(
          entries.map((entry) => (entry.isDirectory() ? walk(join(dir, entry.name)) : Promise.resolve([join(dir, entry.name)]))),
        );
        return nested.flat();
      };
      return walk(uploadDir);
    };

    /** The staged files left under the upload root that were not there in `before`, as storage keys. */
    const newKeysSince = async (before: string[]) =>
      (await stagedFilesOf()).filter((file) => !before.includes(file)).map((file) => relative(uploadDir, file).split(sep).join("/"));
    const aDayAndAnHourLater = () => Date.now() + 25 * 60 * 60 * 1000;

    /**
     * Makes the creation of the job fail once, inside the transaction that creates it (under the queue lock of the
     * event), and leaves every other transaction alone.
     */
    const failJobCreationOnce = () => {
      const realTransaction = prisma.$transaction.bind(prisma) as (...args: unknown[]) => Promise<unknown>;
      let failed = false;
      vi.spyOn(prisma, "$transaction").mockImplementation(((work: unknown, ...rest: unknown[]) => {
        if (typeof work !== "function") return realTransaction(work, ...rest);
        return realTransaction(
          (tx: object) =>
            (work as (client: object) => Promise<unknown>)(
              new Proxy(tx, {
                get: (target, prop) => {
                  if (prop === "adminJob" && !failed) {
                    return {
                      create: async () => {
                        failed = true;
                        throw new Error("database is down");
                      },
                    };
                  }
                  const value = Reflect.get(target, prop);
                  return typeof value === "function" ? value.bind(target) : value;
                },
              }),
            ),
          ...rest,
        );
      }) as never);
    };

    it("deletes the staged file again and answers with a server error", async () => {
      const before = (await stagedFilesOf()).length;
      failJobCreationOnce();
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

      const res = await postImport(`/api/admin/events/${EVENT_A}/import/commit`, csvFormData(VALID_CSV, "batch.csv"), adminCookie);
      errSpy.mockRestore();
      vi.restoreAllMocks();

      expect(res.status).toBe(500);
      expect(await stagedFilesOf()).toHaveLength(before);
    });

    it("reports the key of the staged file on stdout when it cannot be deleted either, and the sweep deletes that file a day later", async () => {
      failJobCreationOnce();
      const storage = getDefaultStorage();
      vi.spyOn(storage, "delete").mockRejectedValueOnce(new Error("disk is read only"));
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

      const res = await postImport(`/api/admin/events/${EVENT_A}/import/commit`, csvFormData(VALID_CSV, "batch.csv"), adminCookie);
      const lines = errSpy.mock.calls.map(([text]) => String(text));
      errSpy.mockRestore();
      vi.restoreAllMocks();

      expect(res.status).toBe(500);
      const reported = lines.find((line) => line.includes("Import staged file left in storage"));
      expect(reported).toBeDefined();
      const { key } = JSON.parse(reported as string) as { key: string };
      expect(key).toMatch(/\.csv$/);
      expect(await stagedFilesOf()).toContainEqual(expect.stringContaining(key));

      // No job names the file, so only the sweep reaches it: not while a job could still be about to name it, a day later.
      expect(await sweepOrphanedJobFiles(prisma, storage, { dryRun: false })).toMatchObject({ deleted: 0 });
      expect(await stagedFilesOf()).toContainEqual(expect.stringContaining(key));
      await sweepOrphanedJobFiles(prisma, storage, { dryRun: false, nowMs: aDayAndAnHourLater() });
      expect(await stagedFilesOf()).not.toContainEqual(expect.stringContaining(key));
    });

    it("leaves the staged file in storage when the process is killed before the job exists, and the sweep takes it a day later", async () => {
      const before = await stagedFilesOf();
      // The process dies right after the file is written: nothing after the write runs, so the request never
      // answers and neither the job nor the clean-up of the file ever happens. The stand-in says when it is reached.
      let reached!: () => void;
      const enqueueReached = new Promise<void>((resolve) => {
        reached = resolve;
      });
      vi.mocked(createUnderAttendeeJobQueueLock).mockImplementationOnce(() => {
        reached();
        return new Promise<never>(() => undefined);
      });
      const request = postImport(`/api/admin/events/${EVENT_A}/import/commit`, csvFormData(VALID_CSV, "batch.csv"), adminCookie);
      try {
        // The stand-in is called after the file is written. If the request answers first, it was never reached.
        await Promise.race([
          enqueueReached,
          request.then((res) => {
            throw new Error(`the request answered ${res.status} before the enqueue was stopped`);
          }),
        ]);
      } finally {
        // Back to the real function, also when the stand-in was not used.
        vi.mocked(createUnderAttendeeJobQueueLock).mockReset();
      }
      const [key] = await newKeysSince(before);
      expect(await prisma.adminJob.count({ where: { event_id: EVENT_A, type: "import_commit" } })).toBe(0);

      const storage = getDefaultStorage();
      expect(await sweepOrphanedJobFiles(prisma, storage, { dryRun: false })).toMatchObject({ deleted: 0 });
      expect(await storage.exists(key!)).toBe(true);
      const swept = await sweepOrphanedJobFiles(prisma, storage, { dryRun: false, nowMs: aDayAndAnHourLater() });

      expect(swept.deleted).toBeGreaterThanOrEqual(1);
      expect(await storage.exists(key!)).toBe(false);
    });
  });

  it("creates attendees and writes bulk audit without PII", async () => {
    await prisma.attendeeActionLog.deleteMany({ where: { event_id: EVENT_A } });
    await prisma.attendee.deleteMany({
      where: { event_id: EVENT_A, id: { not: EXISTING_ATT } },
    });

    const { status, body, result } = await postCommitAndDrain(
      EVENT_A,
      csvFormData(VALID_CSV, "batch.csv"),
      adminCookie,
    );
    expect(status).toBe(202);
    expect(String(body.importId)).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(result!.created).toBe(2);

    const rows = await prisma.attendee.findMany({
      where: { event_id: EVENT_A, email: { in: ["eve@example.com", "frank@example.com"] } },
    });
    expect(rows).toHaveLength(2);

    const audit = await prisma.attendeeActionLog.findMany({
      where: { event_id: EVENT_A, action_type: "attendees_imported" },
      orderBy: { created_at: "desc" },
      take: 1,
    });
    expect(audit).toHaveLength(1);
    const entry = audit[0]!;
    expect(entry.attendee_id).toBeNull();
    expect(entry.actor_user_id).toBe(adminId);
    const meta = entry.metadata as Record<string, unknown>;
    expect(meta.created).toBe(2);
    expect(meta.filename).toBe("batch.csv");
    expect(meta).not.toHaveProperty("rows");
    expect(JSON.stringify(meta)).not.toMatch(/eve@example.com/);
  });

  it("persists custom_data from attribute columns on create", async () => {
    await prisma.attendee.deleteMany({
      where: { event_id: EVENT_A, email: "swag@example.com" },
    });

    const csv = [
      "first_name,last_name,email,sock_size,cap_size",
      "Swag,User,swag@example.com,39,M",
    ].join("\n");
    const { status, result } = await postCommitAndDrain(
      EVENT_A,
      csvFormData(csv, "swag.csv"),
      adminCookie,
    );
    expect(status).toBe(202);
    expect(result!.created).toBe(1);

    const row = await prisma.attendee.findFirst({
      where: { event_id: EVENT_A, email: "swag@example.com" },
    });
    expect(row?.custom_data).toEqual({ sock_size: "39", cap_size: "M" });
  });

  it("re-import overwrite=false skips all existing", async () => {
    const { status, result } = await postCommitAndDrain(
      EVENT_A,
      csvFormData(VALID_CSV),
      adminCookie,
    );
    expect(status).toBe(202);
    expect(result!.created).toBe(0);
    expect(result!.updated).toBe(0);
    expect(result!.skipped).toHaveLength(2);
    expect(result!.skipped.every((s) => s.reason.includes("Overwrite existing attendees"))).toBe(true);
  });

  it("caps skipped-row detail on commit too, reporting the true total separately (CodeRabbit review)", async () => {
    const count = 25;
    const emails = Array.from({ length: count }, (_, i) => `cap-commit-skip-${i}@example.com`);
    await prisma.attendee.createMany({
      data: emails.map((email, i) => ({
        event_id: EVENT_A,
        email,
        name: `Cap Commit Skip ${i}`,
      })),
    });

    const csv = [
      "first_name,last_name,email",
      ...emails.map((email, i) => `Cap,Commit ${i},${email}`),
    ].join("\n");

    const { status, result } = await postCommitAndDrain(
      EVENT_A,
      csvFormData(csv),
      adminCookie,
    );
    expect(status).toBe(202);
    expect(result!.toSkip).toBe(count);
    expect(result!.skipped).toHaveLength(20);

    await prisma.attendee.deleteMany({ where: { email: { in: emails } } });
  });

  it("re-import overwrite=true updates profile fields", async () => {
    const updatedCsv = [
      "first_name,last_name,email,company",
      "Eve,Updated,eve@example.com,New Co",
      "Frank,Updated,frank@example.com,New Ltd",
    ].join("\n");

    const { status, result } = await postCommitAndDrain(
      EVENT_A,
      csvFormData(updatedCsv, "update.csv", true),
      adminCookie,
    );
    expect(status).toBe(202);
    expect(result!.updated).toBe(2);

    const eve = await prisma.attendee.findFirst({
      where: { event_id: EVENT_A, email: "eve@example.com" },
    });
    expect(eve?.name).toBe("Eve Updated");
    expect(eve?.company).toBe("New Co");
  });

  it("overwrite=true updates profile when required attributes exist only in DB", async () => {
    await prisma.attendee.update({
      where: { id: EXISTING_ATT },
      data: { custom_data: { cap_size: "M" } },
    });
    await prisma.eventCustomField.update({
      where: { event_id_source_field: { event_id: EVENT_A, source_field: "cap_size" } },
      data: { required: true },
    });

    const csv = [
      "first_name,last_name,email,company",
      "Existing,Person,existing@example.com,Updated Co",
    ].join("\n");
    const { status, result } = await postCommitAndDrain(
      EVENT_A,
      csvFormData(csv, "existing-overwrite.csv", true),
      adminCookie,
    );
    expect(status).toBe(202);
    expect(result!.updated).toBe(1);

    const row = await prisma.attendee.findUniqueOrThrow({ where: { id: EXISTING_ATT } });
    expect(row.company).toBe("Updated Co");
    expect(row.custom_data).toEqual({ cap_size: "M" });

    await prisma.eventCustomField.update({
      where: { event_id_source_field: { event_id: EVENT_A, source_field: "cap_size" } },
      data: { required: false },
    });
    await prisma.attendee.update({
      where: { id: EXISTING_ATT },
      data: { custom_data: {} },
    });
  });

  it("rejects operator on commit", async () => {
    const res = await postImport(
      `/api/admin/events/${EVENT_A}/import/commit`,
      csvFormData(VALID_CSV),
      opCookie,
    );
    expect(res.status).toBe(403);
  });

  it("returns invalid row reasons without raw on preview only", async () => {
    const res = await postImport(
      `/api/admin/events/${EVENT_A}/import/preview`,
      csvFormData(INVALID_CSV),
      adminCookie,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      parse: { validCount: number; invalidRows: Record<string, unknown>[] };
    };
    expect(body.parse.validCount).toBe(0);
    expect(body.parse.invalidRows.length).toBeGreaterThan(0);
    for (const row of body.parse.invalidRows) {
      expect(row).not.toHaveProperty("raw");
      expect(row).toHaveProperty("rowIndex");
      expect(row).toHaveProperty("reason");
      expect(row.reason).not.toMatch(/@/);
    }
  });

  it("caps invalid-row detail in the response, reporting the true total separately (CodeRabbit review)", async () => {
    const count = 25;
    const csv = [
      "first_name,last_name,email",
      ...Array.from({ length: count }, (_, i) => `Missing,Email ${i},`),
    ].join("\n");

    const res = await postImport(
      `/api/admin/events/${EVENT_A}/import/preview`,
      csvFormData(csv),
      adminCookie,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      parse: { invalidCount: number; invalidRows: unknown[] };
    };
    expect(body.parse.invalidCount).toBe(count);
    expect(body.parse.invalidRows).toHaveLength(20);
  });

  // TOCTOU regression: a row valid at preview time can become invalid by commit time if the
  // catalog changes in between (e.g. someone deletes the ticket type it references). The commit
  // handler re-parses with the current catalog and must surface that row as invalid rather than
  // silently dropping it from created/updated/skipped with no trace.
  it("reports rows invalidated by a ticket-type catalog change between preview and commit", async () => {
    const raceType = await prisma.ticketType.create({
      data: { event_id: EVENT_A, key: "race-vip", label: "Race VIP", sort_order: 99 },
    });
    try {
      const csv = [
        "first_name,last_name,email,ticket_type",
        "Race,Condition,race-vip@example.com,race-vip",
      ].join("\n");

      // Preview sees the row as valid while the catalog still has the type.
      const previewRes = await postImport(
        `/api/admin/events/${EVENT_A}/import/preview`,
        csvFormData(csv),
        adminCookie,
      );
      expect(previewRes.status).toBe(200);
      const previewBody = (await previewRes.json()) as { parse: { validCount: number } };
      expect(previewBody.parse.validCount).toBe(1);

      // Simulate the race: someone deletes the ticket type before the admin clicks Commit.
      await prisma.ticketType.delete({ where: { id: raceType.id } });

      const { status, result } = await postCommitAndDrain(
        EVENT_A,
        csvFormData(csv, "race.csv"),
        adminCookie,
      );
      expect(status).toBe(202);
      const body = result!;

      expect(body.created).toBe(0);
      expect(body.updated).toBe(0);
      expect(body.skipped).toHaveLength(0);
      expect(body.invalidRows).toHaveLength(1);
      expect(body.invalidRows![0]!.rowIndex).toBe(1);
      expect(body.invalidRows![0]!.reason).toBe('Unknown ticket type: "race-vip"');

      const attendee = await prisma.attendee.findFirst({
        where: { event_id: EVENT_A, email: "race-vip@example.com" },
      });
      expect(attendee).toBeNull();
    } finally {
      await prisma.attendee.deleteMany({
        where: { event_id: EVENT_A, email: "race-vip@example.com" },
      });
    }
  });

  // Closes a narrower window than the test above: here the type still exists when commit loads
  // its pre-transaction catalog snapshot, and is deleted by a genuinely concurrent request while
  // commit's own transaction is already in flight - the transaction's lock-protected recheck
  // (not the outer re-parse, which never sees this delete at all) must be what excludes the row
  // (Codex review).
  it("never orphans an attendee when a ticket type is deleted concurrently with an import commit", async () => {
    const raceType = await prisma.ticketType.create({
      data: { event_id: EVENT_A, key: "concurrent-vip", label: "Concurrent VIP", sort_order: 98 },
    });
    const csv = [
      "first_name,last_name,email,ticket_type",
      "Concurrent,Race,concurrent-vip@example.com,concurrent-vip",
    ].join("\n");

    try {
      const enqueueRes = await postImport(
        `/api/admin/events/${EVENT_A}/import/commit`,
        csvFormData(csv, "concurrent.csv"),
        adminCookie,
      );
      expect(enqueueRes.status).toBe(202);
      const queued = (await enqueueRes.json()) as { jobId: string };

      // Race the worker execute path against a concurrent ticket-type delete.
      const [drained, deleteRes] = await Promise.all([
        drainImportJobs(prisma, getDefaultStorage(), { limit: 1 }),
        app.request(`/api/admin/events/${EVENT_A}/ticket-types/${raceType.id}`, {
          method: "DELETE",
          headers: { Cookie: adminCookie, ...sameOrigin },
        }),
      ]);
      expect(drained.claimed).toBe(1);

      const statusRes = await app.request(
        `/api/admin/events/${EVENT_A}/import/jobs/${queued.jobId}`,
        { headers: { Cookie: adminCookie } },
      );
      expect(statusRes.status).toBe(200);
      const statusBody = (await statusRes.json()) as {
        status: string;
        result: {
          created: number;
          invalidRows: { rowIndex: number; reason: string }[];
        } | null;
      };
      expect(statusBody.status).toBe("succeeded");
      const body = statusBody.result!;

      const attendee = await prisma.attendee.findFirst({
        where: { event_id: EVENT_A, email: "concurrent-vip@example.com" },
      });

      // Whichever side of the race won the advisory lock first, the outcome must be consistent:
      // either the delete lost (409, blocked by the newly-created attendee) and the import
      // created it normally, or the delete won and the import excluded the row - never both an
      // attendee referencing the now-gone type AND a successful delete.
      if (deleteRes.status === 200) {
        expect(body.created).toBe(0);
        expect(body.invalidRows).toHaveLength(1);
        expect(body.invalidRows[0]!.reason).toBe('Unknown ticket type: "concurrent-vip"');
        expect(attendee).toBeNull();
      } else {
        expect(deleteRes.status).toBe(409);
        expect(body.created).toBe(1);
        expect(attendee?.ticket_type).toBe("concurrent-vip");
      }
    } finally {
      await prisma.attendee.deleteMany({
        where: { event_id: EVENT_A, email: "concurrent-vip@example.com" },
      });
      await prisma.ticketType.deleteMany({ where: { id: raceType.id } });
    }
  });

  it("returns 409 event_full when import would exceed capacity", async () => {
    const current = await prisma.attendee.count({
      where: { event_id: EVENT_A, status: { notIn: [...CAPACITY_EXCLUDED_STATUSES] } },
    });
    const csv = [
      "first_name,last_name,email",
      "New,One,cap-one@example.com",
      "New,Two,cap-two@example.com",
    ].join("\n");
    await withSavedEventCapacity(current, async () => {
      const res = await postImport(
        `/api/admin/events/${EVENT_A}/import/commit`,
        csvFormData(csv),
        adminCookie,
      );
      expect(res.status).toBe(409);
      const body = (await res.json()) as { code: string; projected: number };
      expect(body.code).toBe("event_full");
      expect(body.projected).toBeGreaterThan(current);
    });
    await prisma.attendee.deleteMany({
      where: { event_id: EVENT_A, email: { in: ["cap-one@example.com", "cap-two@example.com"] } },
    });
  });

  it("allows overwrite-only import when event is already over capacity", async () => {
    const current = await prisma.attendee.count({
      where: { event_id: EVENT_A, status: { notIn: [...CAPACITY_EXCLUDED_STATUSES] } },
    });
    expect(current).toBeGreaterThan(0);
    const csv = ["first_name,last_name,email", "Updated,Name,existing@example.com"].join("\n");
    await withSavedEventCapacity(current - 1, async () => {
      const { status } = await postCommitAndDrain(
        EVENT_A,
        csvFormData(csv, "overwrite.csv", true),
        adminCookie,
      );
      expect(status).toBe(202);
    });
  });

  it("allows import within capacity when one slot remains", async () => {
    const current = await prisma.attendee.count({
      where: { event_id: EVENT_A, status: { notIn: [...CAPACITY_EXCLUDED_STATUSES] } },
    });
    const csv = ["first_name,last_name,email", "Slot,Left,slot-left@example.com"].join("\n");
    await withSavedEventCapacity(current + 1, async () => {
      const { status } = await postCommitAndDrain(
        EVENT_A,
        csvFormData(csv),
        adminCookie,
      );
      expect(status).toBe(202);
    });
    await prisma.attendee.deleteMany({
      where: { event_id: EVENT_A, email: "slot-left@example.com" },
    });
  });

  it("allows superadmin force=1 when import would exceed capacity", async () => {
    const password_hash = await hashPassword(PASSWORD);
    const superEmail = "admin-import-super@example.com";
    await prisma.session.deleteMany({ where: { user: { email: superEmail } } });
    await prisma.userMfaMethod.deleteMany({ where: { user: { email: superEmail } } });
    await prisma.roleAssignment.deleteMany({ where: { user: { email: superEmail } } });
    await prisma.user.deleteMany({ where: { email: superEmail } });
    const priorSuper = await prisma.roleAssignment.findFirst({
      where: { role: "superadmin", scope_type: "instance" },
      select: { id: true, user_id: true },
    });
    const superUser = await prisma.user.create({ data: { email: superEmail, password_hash } });
    try {
      if (priorSuper) {
        await prisma.roleAssignment.update({
          where: { id: priorSuper.id },
          data: { user_id: superUser.id },
        });
      } else {
        await prisma.roleAssignment.create({
          data: {
            user_id: superUser.id,
            role: "superadmin",
            scope_type: "instance",
            scope_id: null,
          },
        });
      }
      await enrollConfirmedTotp(prisma, superUser.id);
      const superCookie = await sessionCookieFor(prisma, superUser.id);
      const current = await prisma.attendee.count({
        where: { event_id: EVENT_A, status: { notIn: [...CAPACITY_EXCLUDED_STATUSES] } },
      });
      const csv = [
        "first_name,last_name,email",
        "Forced,One,force-import-one@example.com",
        "Forced,Two,force-import-two@example.com",
      ].join("\n");
      await withSavedEventCapacity(current, async () => {
        const { status, body } = await postCommitAndDrain(
          EVENT_A,
          csvFormData(csv, "force.csv"),
          superCookie,
          true,
        );
        expect(status).toBe(202);
        const job = await prisma.adminJob.findUniqueOrThrow({
          where: { id: String(body.jobId) },
        });
        expect(job.force_capacity).toBe(true);
        expect(job.client_timezone).toBeNull();
      });
    } finally {
      await prisma.attendee.deleteMany({
        where: {
          event_id: EVENT_A,
          email: { in: ["force-import-one@example.com", "force-import-two@example.com"] },
        },
      });
      if (priorSuper) {
        await prisma.roleAssignment.update({
          where: { id: priorSuper.id },
          data: { user_id: priorSuper.user_id },
        });
      } else {
        await prisma.roleAssignment.deleteMany({
          where: { user_id: superUser.id, role: "superadmin", scope_type: "instance" },
        });
      }
      await prisma.session.deleteMany({ where: { user_id: superUser.id } });
      await prisma.userMfaMethod.deleteMany({ where: { user_id: superUser.id } });
      await prisma.roleAssignment.deleteMany({ where: { user_id: superUser.id } });
      await prisma.user.delete({ where: { id: superUser.id } });
    }
  });

  it("stores client timezone on the queued job when the header is valid", async () => {
    const csv = ["first_name,last_name,email", "Tz,Guest,tz-guest@example.com"].join("\n");
    const res = await app.request(`/api/admin/events/${EVENT_A}/import/commit`, {
      method: "POST",
      headers: {
        Cookie: adminCookie,
        ...sameOrigin,
        "x-client-timezone": "Europe/Warsaw",
      },
      body: csvFormData(csv, "tz.csv"),
    });
    expect(res.status).toBe(202);
    const { jobId } = (await res.json()) as { jobId: string };
    const job = await prisma.adminJob.findUniqueOrThrow({ where: { id: jobId } });
    expect(job.client_timezone).toBe("Europe/Warsaw");
    expect(job.force_capacity).toBe(false);
    await drainImportJobs(prisma, getDefaultStorage(), { limit: 5 });
    await prisma.attendee.deleteMany({
      where: { event_id: EVENT_A, email: "tz-guest@example.com" },
    });
  });
});

describe("GET /api/admin/events/:eventId/import/jobs/:jobId", () => {
  it("returns 400/404 for blank and unknown job ids", async () => {
    const blank = await app.request(`/api/admin/events/${EVENT_A}/import/jobs/%20`, {
      headers: { Cookie: adminCookie },
    });
    expect(blank.status).toBe(400);
    expect(await blank.json()).toEqual({ error: "jobId required" });

    const missing = await app.request(`/api/admin/events/${EVENT_A}/import/jobs/does-not-exist`, {
      headers: { Cookie: adminCookie },
    });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "not_found" });
  });

  it("returns 403 for operators and null result while pending or failed", async () => {
    const csv = ["first_name,last_name,email", "Pending,Job,pending-job@example.com"].join("\n");
    const queued = await postImport(
      `/api/admin/events/${EVENT_A}/import/commit`,
      csvFormData(csv, "pending.csv"),
      adminCookie,
    );
    expect(queued.status).toBe(202);
    const { jobId } = (await queued.json()) as { jobId: string };

    const forbidden = await app.request(`/api/admin/events/${EVENT_A}/import/jobs/${jobId}`, {
      headers: { Cookie: opCookie },
    });
    expect(forbidden.status).toBe(403);

    const pending = await app.request(`/api/admin/events/${EVENT_A}/import/jobs/${jobId}`, {
      headers: { Cookie: adminCookie },
    });
    expect(pending.status).toBe(200);
    expect(await pending.json()).toMatchObject({
      jobId,
      status: "pending",
      result: null,
    });
    expect(pending.headers.get("Cache-Control")).toBe("no-store");

    await prisma.adminJob.update({
      where: { id: jobId },
      data: {
        status: "failed",
        error: "boom",
        result_json: Prisma.DbNull,
        finished_at: new Date(),
      },
    });
    const failed = await app.request(`/api/admin/events/${EVENT_A}/import/jobs/${jobId}`, {
      headers: { Cookie: adminCookie },
    });
    expect(await failed.json()).toMatchObject({
      status: "failed",
      error: "Import failed. Upload the file again.",
      result: null,
    });

    await prisma.adminJob.update({
      where: { id: jobId },
      data: { status: "succeeded", error: null, result_json: "oops" },
    });
    const badJson = await app.request(`/api/admin/events/${EVENT_A}/import/jobs/${jobId}`, {
      headers: { Cookie: adminCookie },
    });
    expect(((await badJson.json()) as { result: unknown }).result).toBeNull();

    await prisma.adminJob.update({
      where: { id: jobId },
      data: { status: "succeeded", error: null, result_json: ["not-an-object"] },
    });
    const arrayJson = await app.request(`/api/admin/events/${EVENT_A}/import/jobs/${jobId}`, {
      headers: { Cookie: adminCookie },
    });
    expect(((await arrayJson.json()) as { result: unknown }).result).toBeNull();
  });
});

describe("GET /api/admin/events/:eventId/import/template", () => {
  it("returns CSV header row with base columns and event attribute slugs", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/import/template`,
      { headers: { Cookie: adminCookie } },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/text\/csv/);
    expect(res.headers.get("content-disposition")).toMatch(/admitto-import-template\.csv/);
    const body = await res.text();
    expect(body).toBe(
      "first_name,last_name,email,ticket_type,company,department,external_uuid,qr_payload,sock_size,cap_size\n",
    );
  });

  it("rejects operator", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/import/template`,
      { headers: { Cookie: opCookie } },
    );
    expect(res.status).toBe(403);
  });

  it("ignores reserved source_field slugs when building attribute columns", async () => {
    await prisma.eventCustomField.create({
      data: { event_id: EVENT_A, source_field: "email", label: "Email copy" },
    });

    const res = await app.request(
      `/api/admin/events/${EVENT_A}/import/template`,
      { headers: { Cookie: adminCookie } },
    );
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toBe(
      "first_name,last_name,email,ticket_type,company,department,external_uuid,qr_payload,sock_size,cap_size\n",
    );
    expect(body.match(/email/g)?.length).toBe(1);

    await prisma.eventCustomField.delete({
      where: { event_id_source_field: { event_id: EVENT_A, source_field: "email" } },
    });
  });
});

describe("GET /api/admin/events/:eventId/import/history", () => {
  afterAll(async () => {
    await prisma.adminJob.deleteMany({
      where: { event_id: { in: [EVENT_A, EVENT_B] }, type: "import_commit" },
    });
  });

  it("returns terminal import jobs newest-first including failed/reclaimed", async () => {
    await prisma.adminJob.deleteMany({
      where: { event_id: EVENT_A, type: "import_commit" },
    });
    await prisma.adminJob.createMany({
      data: [
        {
          type: "import_commit",
          status: "succeeded",
          organization_id: ORG_A,
          event_id: EVENT_A,
          filename: "first.csv",
          created_count: 10,
          updated_count: 2,
          skipped_count: 1,
          client_timezone: "Asia/Kolkata",
          created_at: new Date("2026-06-01T10:00:00Z"),
          finished_at: new Date("2026-06-01T10:01:00Z"),
        },
        {
          type: "import_commit",
          status: "failed",
          organization_id: ORG_A,
          event_id: EVENT_A,
          filename: "broken.csv",
          error: "Import job abandoned (worker stopped while running). Upload the file again.",
          // Older created_at than second.xlsx, but later finished_at (reclaim) → first in list.
          created_at: new Date("2026-06-02T09:00:00Z"),
          finished_at: new Date("2026-06-03T12:00:00Z"),
        },
        {
          type: "import_commit",
          status: "succeeded",
          organization_id: ORG_A,
          event_id: EVENT_A,
          filename: "second.xlsx",
          created_count: 5,
          updated_count: 0,
          skipped_count: 0,
          created_at: new Date("2026-06-03T10:00:00Z"),
          finished_at: new Date("2026-06-03T10:01:00Z"),
        },
        // Pending / other events never leak into the history.
        {
          type: "import_commit",
          status: "pending",
          organization_id: ORG_A,
          event_id: EVENT_A,
          filename: "still-pending.csv",
        },
        {
          type: "import_commit",
          status: "succeeded",
          organization_id: ORG_B,
          event_id: EVENT_B,
          filename: "other-event.csv",
          created_count: 99,
        },
      ],
    });

    const res = await app.request(`/api/admin/events/${EVENT_A}/import/history`, {
      headers: { Cookie: adminCookie },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = (await res.json()) as { items: Array<Record<string, unknown>> };
    expect(body.items).toHaveLength(3);
    expect(body.items[0]).toMatchObject({
      filename: "broken.csv",
      status: "failed",
      error: expect.stringMatching(/abandoned/i),
    });
    expect(body.items[1]).toMatchObject({
      filename: "second.xlsx",
      created: 5,
      updated: 0,
      skipped: 0,
      status: "succeeded",
      error: null,
    });
    expect(body.items[2]).toMatchObject({ filename: "first.csv", created: 10, updated: 2, skipped: 1 });
    expect(typeof body.items[0]!.created_at).toBe("string");
    // The zone the import was queued from comes back with the entry, and stays null when none was stored.
    expect(body.items[2]).toMatchObject({ client_timezone: "Asia/Kolkata" });
    expect(body.items[1]).toMatchObject({ client_timezone: null });
  });

  it("tolerates succeeded jobs with missing count columns", async () => {
    await prisma.adminJob.deleteMany({
      where: { event_id: EVENT_A, type: "import_commit" },
    });
    await prisma.adminJob.create({
      data: {
        type: "import_commit",
        status: "succeeded",
        organization_id: ORG_A,
        event_id: EVENT_A,
        result_json: { created: 3 },
      },
    });

    const res = await app.request(`/api/admin/events/${EVENT_A}/import/history`, {
      headers: { Cookie: adminCookie },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: Array<Record<string, unknown>> };
    expect(body.items[0]).toMatchObject({
      filename: null,
      created: 3,
      updated: 0,
      skipped: 0,
      status: "succeeded",
    });
  });

  it("returns 403 for an operator and for an admin outside the event's organization", async () => {
    const opRes = await app.request(`/api/admin/events/${EVENT_A}/import/history`, {
      headers: { Cookie: opCookie },
    });
    expect(opRes.status).toBe(403);

    const crossRes = await app.request(`/api/admin/events/${EVENT_B}/import/history`, {
      headers: { Cookie: adminCookie },
    });
    expect(crossRes.status).toBe(403);
  });
});

describe("CSV files saved by spreadsheet programs", () => {
  const previewPath = `/api/admin/events/${EVENT_A}/import/preview`;
  const commitPath = `/api/admin/events/${EVENT_A}/import/commit`;
  const polishEmails = POLISH_ATTENDEES.map((attendee) => attendee.email);
  const multilineEmail = "semicolon-multiline@example.com";
  const NUL = String.fromCharCode(0);
  const utf8 = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(Buffer.from(text, "utf8"));
  const importIds: string[] = [];

  type PreviewBody = {
    parse: { validCount: number; invalidCount: number; warnings: string[] };
    sampleRows: { name: string; email: string }[];
  };

  afterEach(async () => {
    await prisma.attendee.deleteMany({ where: { event_id: EVENT_A, email: { in: [...polishEmails, multilineEmail] } } });
    for (const importId of importIds.splice(0)) {
      await prisma.attendeeActionLog.deleteMany({
        where: { event_id: EVENT_A, metadata: { path: ["importId"], equals: importId } },
      });
    }
  });

  const readable = [
    { name: "a comma file saved as UTF-8", file: utf8(polishAttendeesCsv(",")), windows1250: false },
    { name: "a comma file with a UTF-8 byte order mark", file: encodeUtf8WithBom(polishAttendeesCsv(",")), windows1250: false },
    { name: "a semicolon file saved as UTF-8", file: utf8(polishAttendeesCsv(";")), windows1250: false },
    { name: "a semicolon file with a UTF-8 byte order mark (Excel CSV UTF-8)", file: encodeUtf8WithBom(polishAttendeesCsv(";")), windows1250: false },
    { name: "a tab file saved as UTF-8", file: utf8(polishAttendeesCsv("\t")), windows1250: false },
    { name: "a semicolon file saved as Windows-1250 (Excel CSV)", file: encodeWindows1250(polishAttendeesCsv(";")), windows1250: true },
    { name: "a comma file saved as Windows-1250", file: encodeWindows1250(polishAttendeesCsv(",")), windows1250: true },
  ];

  it.each(readable)("previews $name with every name spelled right", async ({ file, windows1250 }) => {
    const res = await postImport(previewPath, csvFormData(file), adminCookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as PreviewBody;
    expect(body.parse).toMatchObject({ validCount: POLISH_ATTENDEES.length, invalidCount: 0 });
    expect(body.sampleRows.map((row) => row.name)).toEqual(POLISH_ATTENDEE_NAMES);
    expect(body.parse.warnings).toEqual(windows1250 ? [expect.stringContaining("Windows-1250")] : []);
  });

  it.each(readable)("imports $name through the worker with every name spelled right", async ({ file }) => {
    const committed = await postCommitAndDrain(EVENT_A, csvFormData(file), adminCookie);
    importIds.push(String(committed.body.importId));
    expect(committed.result).toMatchObject({ created: POLISH_ATTENDEES.length, invalidCount: 0 });
    const saved = await prisma.attendee.findMany({ where: { event_id: EVENT_A, email: { in: polishEmails } } });
    expect(saved).toHaveLength(POLISH_ATTENDEES.length);
    expect(saved.map((attendee) => attendee.name)).toEqual(expect.arrayContaining(POLISH_ATTENDEE_NAMES));
  });

  it("puts the Windows-1250 note before the warnings about the columns", async () => {
    const csv = polishAttendeesCsv(";").replace("email\r\n", "email;nickname\r\n");
    const res = await postImport(previewPath, csvFormData(encodeWindows1250(csv)), adminCookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as PreviewBody;
    expect(body.parse.warnings).toEqual([expect.stringContaining("Windows-1250"), "Unknown column ignored"]);
  });

  it("keeps a quoted line break inside one cell of a semicolon file from preview through commit", async () => {
    const csv = `first_name;last_name;email;company\nAda;Test;${multilineEmail};"Acme; North\r\nHeadquarters"\n`;
    const preview = await postImport(previewPath, csvFormData(csv), adminCookie);
    expect(preview.status).toBe(200);
    expect(((await preview.json()) as PreviewBody).parse).toMatchObject({ validCount: 1, invalidCount: 0 });
    const committed = await postCommitAndDrain(EVENT_A, csvFormData(csv), adminCookie);
    importIds.push(String(committed.body.importId));
    const attendee = await prisma.attendee.findUniqueOrThrow({
      where: { event_id_email: { event_id: EVENT_A, email: multilineEmail } },
    });
    expect(attendee.company).toBe("Acme; North\r\nHeadquarters");
  });

  it("counts the records of a semicolon file against the same 50,000 limit", async () => {
    const row = 'Synthetic;;limit@example.com;"Head\nquarters"';
    const csvOf = (count: number) => "first_name;last_name;email;company\n" + Array(count).fill(row).join("\n");
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      const atLimit = await postImport(previewPath, csvFormData(csvOf(50_000)), adminCookie);
      expect(atLimit.status).toBe(200);
      expect(((await atLimit.json()) as PreviewBody).parse).toMatchObject({ validCount: 0, invalidCount: 50_000 });
      const overLimit = await postImport(previewPath, csvFormData(csvOf(50_001)), adminCookie);
      expect(overLimit.status).toBe(400);
      expect(await overLimit.json()).toMatchObject({ error: "too many rows" });
    } finally {
      info.mockRestore();
    }
  });

  const refused = [
    {
      name: "a NUL character inside a cell",
      file: utf8(`first_name,last_name,email,company\nAda,Test,ada@example.com,Acme${NUL}Co\nEve,Example,eve@example.com,Example Co\n`),
    },
    {
      name: "a NUL character in a row that is invalid anyway",
      file: utf8(`first_name,last_name,email\nBad,,bad${NUL}@example.com\nEve,Example,eve@example.com\n`),
    },
    { name: "UTF-16 little-endian with a byte order mark (Excel Unicode Text)", file: encodeUtf16le(polishAttendeesCsv("\t")) },
    { name: "UTF-16 big-endian with a byte order mark", file: encodeUtf16be(polishAttendeesCsv("\t")) },
    { name: "UTF-16 without a byte order mark", file: encodeUtf16le(polishAttendeesCsv("\t"), { bom: false }) },
  ];

  it.each(refused)("refuses $name before the preview", async ({ file }) => {
    const res = await postImport(previewPath, csvFormData(file), adminCookie);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "unsupported file encoding" });
  });

  it.each(refused)("refuses $name before the commit and queues no job", async ({ file }) => {
    const res = await postImport(commitPath, csvFormData(file), adminCookie);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "unsupported file encoding" });
    expect(await prisma.adminJob.count({ where: { event_id: EVENT_A, type: "import_commit" } })).toBe(0);
  });
});
