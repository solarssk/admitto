/**
 * What an erasure does about copies of the person that are not on their own rows: the saved result
 * of an import (emails and CSV rows of skipped and unreadable entries) and the wallet pass at the
 * provider.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { execSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PrismaClient, type Prisma } from "@admitto/db";
import { createTestPrismaClient } from "@admitto/db/testing";
import { assertTestDatabaseUrl } from "@admitto/db/test-db-guard";
import type { WalletPassProvider } from "@admitto/wallet";
import { eraseAttendees } from "../src/erase-attendees.js";
import { scrubImportJobResults } from "../src/erase-job-results.js";
import {
  CREATION_SETTLE_WINDOW_MS,
  PASS_ROW_STILL_AT_PROVIDER,
  SETTLED_RECHECK_HORIZON_MS,
  deleteErasedWalletPasses,
  erasedPassToDeleteWhere,
  passIsStillToDelete,
  recheckSettledWalletPasses,
} from "../src/erase-wallet-passes.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_ROOT = path.resolve(__dirname, "../../db");
const ORG_ID = "org_copies";
const EVENT_ID = "evt-erase-copies";
const OTHER_EVENT_ID = "evt-erase-copies-other";

let prisma: PrismaClient;

beforeAll(async () => {
  assertTestDatabaseUrl(process.env.DATABASE_URL ?? "");
  execSync("npx prisma db push --force-reset --accept-data-loss", {
    cwd: DB_ROOT,
    env: { ...process.env },
    stdio: "pipe",
  });
  prisma = createTestPrismaClient();
  await prisma.organization.create({ data: { id: ORG_ID, name: "Copies", slug: "copies-org" } });
  for (const id of [EVENT_ID, OTHER_EVENT_ID]) {
    await prisma.event.create({
      data: { id, title: id, slug: id, organization_id: ORG_ID, date: new Date("2026-09-01T09:00:00Z") },
    });
  }
});

afterAll(async () => {
  await prisma?.$disconnect();
});

const importJob = (eventId: string, resultJson: unknown) =>
  prisma.adminJob.create({
    data: { type: "import_commit", organization_id: ORG_ID, event_id: eventId, result_json: resultJson as never },
  });

describe("erasing an attendee: the previous address", () => {
  it("is returned in memory, lower-cased, for the attendees erased by this call only", async () => {
    await prisma.attendee.create({ data: { id: "copies-prev-1", event_id: EVENT_ID, email: "Mixed.Case@Example.com", name: "Prev One" } });
    await prisma.attendee.create({ data: { id: "copies-prev-2", event_id: EVENT_ID, email: "prev2@example.com", name: "Prev Two" } });
    await prisma.$transaction((tx) => eraseAttendees(tx, { eventId: EVENT_ID, attendeeIds: ["copies-prev-2"] }));

    const result = await prisma.$transaction((tx) =>
      eraseAttendees(tx, { eventId: EVENT_ID, attendeeIds: ["copies-prev-1", "copies-prev-2"] }),
    );

    expect(result.previousEmails).toEqual(["mixed.case@example.com"]);
  });
});

describe("erasing an attendee: addresses that are not the attendee's own row", () => {
  it("ignores an empty stored address and trims the others", async () => {
    await prisma.attendee.create({ data: { id: "copies-norm-empty", event_id: EVENT_ID, email: "", name: "Norm Empty" } });
    await prisma.attendee.create({ data: { id: "copies-norm-pad", event_id: EVENT_ID, email: "  Padded@Example.com ", name: "Norm Pad" } });

    const result = await prisma.$transaction((tx) =>
      eraseAttendees(tx, { eventId: EVENT_ID, attendeeIds: ["copies-norm-empty", "copies-norm-pad"] }),
    );

    expect(result.previousEmails).toEqual(["padded@example.com"]);
  });

  it("erases an attendee whose stored address is empty and has no address to clean up after", async () => {
    await prisma.attendee.create({ data: { id: "copies-only-empty", event_id: EVENT_ID, email: "", name: "Only Empty" } });

    const result = await prisma.$transaction((tx) => eraseAttendees(tx, { eventId: EVENT_ID, attendeeIds: ["copies-only-empty"] }));

    expect(result.erasedIds).toEqual(["copies-only-empty"]);
    expect(result.previousEmails).toEqual([]);
  });

  it("removes the address from another attendee's delivery that was sent to it as an override, and cancels it if waiting", async () => {
    await prisma.attendee.create({ data: { id: "copies-ovr-erased", event_id: EVENT_ID, email: "ovr.person@example.com", name: "Ovr Erased" } });
    await prisma.attendee.create({ data: { id: "copies-ovr-other", event_id: EVENT_ID, email: "ovr.other@example.com", name: "Ovr Other" } });
    const delivery = (status: string, recipient: string) =>
      prisma.emailDelivery.create({
        data: {
          organization_id: ORG_ID,
          event_id: EVENT_ID,
          attendee_id: "copies-ovr-other",
          provider: "smtp",
          status,
          recipient_email: recipient,
          rendered_subject: "s",
          rendered_html: "h",
        },
      });
    const waiting = await delivery("queued", "Ovr.Person@Example.com");
    const sent = await delivery("sent", "ovr.person@example.com");
    const ownAddress = await delivery("sent", "ovr.other@example.com");

    await prisma.$transaction((tx) => eraseAttendees(tx, { eventId: EVENT_ID, attendeeIds: ["copies-ovr-erased"] }));

    expect(await prisma.emailDelivery.findUniqueOrThrow({ where: { id: waiting.id } })).toMatchObject({ status: "cancelled", recipient_email: null });
    expect(await prisma.emailDelivery.findUniqueOrThrow({ where: { id: sent.id } })).toMatchObject({ status: "sent", recipient_email: null });
    expect(await prisma.emailDelivery.findUniqueOrThrow({ where: { id: ownAddress.id } })).toMatchObject({ recipient_email: "ovr.other@example.com" });
  });
});

describe("scrubImportJobResults", () => {
  it("blanks the entries that mention an erased address and keeps everything else, counts included", async () => {
    const job = await importJob(EVENT_ID, {
      importId: "imp-1",
      created: 3,
      skipped: [
        { email: "gone@example.com", reason: "Duplicate email" },
        { email: "stays@example.com", reason: "Duplicate email" },
      ],
      skippedCount: 2,
      invalidRows: [
        { rowIndex: 4, raw: { first_name: "G", last_name: "One", email: "Gone@Example.com" }, reason: 'Invalid ticket type for "gone@example.com"' },
        { rowIndex: 5, raw: { email: "other@example.com" }, reason: "Missing last_name" },
      ],
      invalidCount: 2,
    });

    const rewritten = await prisma.$transaction((tx) => scrubImportJobResults(tx, EVENT_ID, ["gone@example.com"]));

    expect(rewritten).toBe(1);
    const after = (await prisma.adminJob.findUniqueOrThrow({ where: { id: job.id } })).result_json as Record<string, unknown>;
    expect(after).toMatchObject({ created: 3, skippedCount: 2, invalidCount: 2 });
    expect(after.skipped).toEqual([
      { email: null, reason: expect.stringContaining("erased") },
      { email: "stays@example.com", reason: "Duplicate email" },
    ]);
    expect(after.invalidRows).toEqual([
      { rowIndex: 4, raw: null, reason: expect.stringContaining("erased") },
      { rowIndex: 5, raw: { email: "other@example.com" }, reason: "Missing last_name" },
    ]);
    expect(JSON.stringify(after).toLowerCase()).not.toContain("gone@example.com");
  });

  it("matches whole addresses only, ignores empty needles, and does not blank everything for them", async () => {
    const job = await importJob(EVENT_ID, {
      skipped: [
        { email: "banana@boundary.example.com", reason: "Duplicate email" },
        { email: "a@boundary.example.com", reason: "Duplicate email" },
      ],
    });

    await prisma.$transaction((tx) => scrubImportJobResults(tx, EVENT_ID, ["", "  "]));
    expect((await prisma.adminJob.findUniqueOrThrow({ where: { id: job.id } })).result_json).toEqual(job.result_json);

    await prisma.$transaction((tx) => scrubImportJobResults(tx, EVENT_ID, [" A@Boundary.example.com "]));
    const after = (await prisma.adminJob.findUniqueOrThrow({ where: { id: job.id } })).result_json as { skipped: unknown[] };
    expect(after.skipped).toEqual([
      { email: "banana@boundary.example.com", reason: "Duplicate email" },
      { email: null, reason: expect.stringContaining("erased") },
    ]);
  });

  it("blanks an entry that quotes the address at the end of a sentence or a word", async () => {
    const job = await importJob(EVENT_ID, {
      skipped: [
        { email: "other@punct.example.com", reason: "Duplicate of gone@punct.example.com." },
        { email: "keeps@punct.example.com", reason: "Duplicate email" },
      ],
      invalidRows: [{ rowIndex: 7, raw: { note: "see gone@punct.example.com-" }, reason: "Both first_name and last_name are required" }],
    });

    const rewritten = await prisma.$transaction((tx) => scrubImportJobResults(tx, EVENT_ID, ["gone@punct.example.com"]));

    expect(rewritten).toBe(1);
    const after = (await prisma.adminJob.findUniqueOrThrow({ where: { id: job.id } })).result_json as Record<string, unknown>;
    expect(after.skipped).toEqual([
      { email: null, reason: expect.stringContaining("erased") },
      { email: "keeps@punct.example.com", reason: "Duplicate email" },
    ]);
    expect(after.invalidRows).toEqual([{ rowIndex: 7, raw: null, reason: expect.stringContaining("erased") }]);
    expect(JSON.stringify(after)).not.toContain("gone@punct.example.com");
  });

  it("blanks an entry whose cell holds the address between stray quote marks", async () => {
    const job = await importJob(EVENT_ID, {
      invalidRows: [
        { rowIndex: 9, raw: { email: "'gone@quote.example.com'" }, reason: 'Invalid email: "\'gone@quote.example.com\'"' },
        { rowIndex: 10, raw: { note: "`gone@quote.example.com`" }, reason: "Missing last_name" },
        { rowIndex: 11, raw: { email: "keeps@quote.example.com" }, reason: "Missing last_name" },
      ],
    });

    const rewritten = await prisma.$transaction((tx) => scrubImportJobResults(tx, EVENT_ID, ["gone@quote.example.com"]));

    expect(rewritten).toBe(1);
    const after = (await prisma.adminJob.findUniqueOrThrow({ where: { id: job.id } })).result_json as { invalidRows: unknown[] };
    expect(after.invalidRows).toEqual([
      { rowIndex: 9, raw: null, reason: expect.stringContaining("erased") },
      { rowIndex: 10, raw: null, reason: expect.stringContaining("erased") },
      { rowIndex: 11, raw: { email: "keeps@quote.example.com" }, reason: "Missing last_name" },
    ]);
    expect(JSON.stringify(after)).not.toContain("gone@quote.example.com");
  });

  it("does not blank the entry of another address that only ends with the erased one", async () => {
    const result = {
      // Addresses this app's own validator accepts: other people, whatever stands before the name.
      skipped: [
        { email: "o'brien@tail.example.com", reason: "Duplicate email" },
        { email: "_brien@tail.example.com", reason: "Duplicate email" },
        { email: "+brien@tail.example.com", reason: "Duplicate email" },
      ],
      invalidRows: [
        { rowIndex: 3, raw: { email: "x!brien@tail.example.com" }, reason: 'Invalid email: "x!brien@tail.example.com"' },
        { rowIndex: 4, raw: { email: "x=brien@tail.example.com" }, reason: 'Invalid email: "x=brien@tail.example.com"' },
        { rowIndex: 5, raw: { email: "=brien@tail.example.com" }, reason: 'Invalid email: "=brien@tail.example.com"' },
      ],
    };
    const job = await importJob(EVENT_ID, result);

    const rewritten = await prisma.$transaction((tx) => scrubImportJobResults(tx, EVENT_ID, ["brien@tail.example.com"]));

    expect(rewritten).toBe(0);
    expect((await prisma.adminJob.findUniqueOrThrow({ where: { id: job.id } })).result_json).toEqual(result);
  });

  it("does not lose either blanking when two erasures rewrite the same job at once", async () => {
    const job = await importJob(EVENT_ID, {
      skipped: [
        { email: "race.one@example.com", reason: "x" },
        { email: "race.two@example.com", reason: "x" },
      ],
    });

    await Promise.all([
      prisma.$transaction((tx) => scrubImportJobResults(tx, EVENT_ID, ["race.one@example.com"])),
      prisma.$transaction((tx) => scrubImportJobResults(tx, EVENT_ID, ["race.two@example.com"])),
    ]);

    const text = JSON.stringify((await prisma.adminJob.findUniqueOrThrow({ where: { id: job.id } })).result_json);
    expect(text).not.toContain("race.one@example.com");
    expect(text).not.toContain("race.two@example.com");
  });

  it("leaves the jobs of other events, other kinds of jobs and jobs without a mention alone", async () => {
    const other = await importJob(OTHER_EVENT_ID, { skipped: [{ email: "shared@example.com", reason: "x" }] });
    const untouched = await importJob(EVENT_ID, { skipped: [{ email: "nobody@example.com", reason: "x" }] });
    const notImport = await prisma.adminJob.create({
      data: { type: "export", organization_id: ORG_ID, event_id: EVENT_ID, result_json: { skipped: [{ email: "shared@example.com" }] } },
    });

    const rewritten = await prisma.$transaction((tx) => scrubImportJobResults(tx, EVENT_ID, ["shared@example.com"]));

    expect(rewritten).toBe(0);
    for (const job of [other, untouched, notImport]) {
      expect((await prisma.adminJob.findUniqueOrThrow({ where: { id: job.id } })).result_json).toEqual(job.result_json);
    }
  });

  it("copes with results that are not shaped like an import result", async () => {
    const odd = [
      await importJob(EVENT_ID, "just a string"),
      await importJob(EVENT_ID, ["an", "array"]),
      await importJob(EVENT_ID, { skipped: "not a list", invalidRows: { not: "a list" } }),
      await importJob(EVENT_ID, {
        skipped: ["odd.entry@example.com"],
        invalidRows: ["odd.entry@example.com", { raw: "x,odd.entry@example.com", reason: "bad row" }],
      }),
    ];

    const rewritten = await prisma.$transaction((tx) => scrubImportJobResults(tx, EVENT_ID, ["odd.entry@example.com"]));

    expect(rewritten).toBe(1);
    expect((await prisma.adminJob.findUniqueOrThrow({ where: { id: odd[0]!.id } })).result_json).toBe("just a string");
    expect((await prisma.adminJob.findUniqueOrThrow({ where: { id: odd[1]!.id } })).result_json).toEqual(["an", "array"]);
    expect((await prisma.adminJob.findUniqueOrThrow({ where: { id: odd[3]!.id } })).result_json).toEqual({
      skipped: [{ email: null, reason: expect.stringContaining("erased") }],
      invalidRows: [
        { rowIndex: null, raw: null, reason: expect.stringContaining("erased") },
        { rowIndex: null, raw: null, reason: expect.stringContaining("erased") },
      ],
    });
  });

  it("does nothing for an empty list and tolerates jobs without a result", async () => {
    await prisma.adminJob.create({ data: { type: "import_commit", organization_id: ORG_ID, event_id: EVENT_ID } });
    expect(await prisma.$transaction((tx) => scrubImportJobResults(tx, EVENT_ID, []))).toBe(0);
    expect(await prisma.$transaction((tx) => scrubImportJobResults(tx, EVENT_ID, ["x@example.com"]))).toBe(0);
  });
});

describe("deleteErasedWalletPasses", () => {
  /** What the provider answers when it is asked for an id: it holds `count` passes under each of the given ids (a delete
   * takes one away, so the next question finds one less) and none under any other id. */
  const holding = (ids: Record<string, number> = {}) => {
    const left = new Map(Object.entries(ids));
    return vi.fn(async (userProvidedId: string) => {
      const count = left.get(userProvidedId) ?? 0;
      if (count > 0) left.set(userProvidedId, count - 1);
      return count > 0;
    });
  };

  const stubProvider = (
    deletePass: ReturnType<typeof vi.fn> = vi.fn(async () => undefined),
    deletePassByUserProvidedId: ReturnType<typeof vi.fn> = holding(),
  ) =>
    ({ deletePass, deletePassByUserProvidedId }) as unknown as WalletPassProvider & {
      deletePass: ReturnType<typeof vi.fn>;
      deletePassByUserProvidedId: ReturnType<typeof vi.fn>;
    };

  const DAY_MS = 24 * 3_600_000;
  /** Sets the clock to `ms` after the person was erased (restore it with `mockRestore`): the erasure date cannot be moved. */
  const clockAfterErasureOf = async (attendeeId: string, ms: number) => {
    const erasedAt = (await prisma.attendee.findUniqueOrThrow({ where: { id: attendeeId } })).erased_at!;
    return vi.spyOn(Date, "now").mockReturnValue(erasedAt.getTime() + ms);
  };
  /** An attendee with a recorded pass, erased unless `erase` is false; the pass was issued `issuedAgo` ms ago (`null`: no issuing time). */
  const attendeeWithPass = async (id: string, eventId = EVENT_ID, erase = true, issuedAgo: number | null = 3 * DAY_MS) => {
    await prisma.attendee.create({ data: { id, event_id: eventId, email: `${id}@example.com`, name: id } });
    await prisma.walletPass.create({
      data: {
        attendee_id: id,
        status: "active",
        provider_pass_id: `pc-${id}`,
        user_provided_id: `u-${id}`,
        apple_url: "https://pc/a",
        issued_at: issuedAgo === null ? null : new Date(Date.now() - issuedAgo),
      },
    });
    if (erase) await prisma.$transaction((tx) => eraseAttendees(tx, { eventId, attendeeIds: [id] }));
  };

  it("deletes each pass at the provider and marks it removed, then does nothing the second time", async () => {
    await attendeeWithPass("copies-wp-1");
    await attendeeWithPass("copies-wp-2");
    const provider = stubProvider();

    const first = await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-1", "copies-wp-2"], provider);
    const second = await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-1", "copies-wp-2"], provider);

    expect(first).toMatchObject({ deleted: 2, failedAttendeeIds: [] });
    expect(second).toMatchObject({ deleted: 0, failedAttendeeIds: [] });
    expect(provider.deletePass.mock.calls.map((call) => call[0]).sort()).toEqual(["pc-copies-wp-1", "pc-copies-wp-2"]);
    // A row with the provider's id is deleted by it, and the id reserved for it is asked about as well (once each: none held).
    expect(provider.deletePassByUserProvidedId.mock.calls.map((call) => call[0]).sort()).toEqual(["u-copies-wp-1", "u-copies-wp-2"]);
    for (const id of ["copies-wp-1", "copies-wp-2"]) {
      expect((await prisma.walletPass.findUniqueOrThrow({ where: { attendee_id: id } })).provider_removed_at).not.toBeNull();
    }
  });

  it("keeps a pass whose delete failed marked as still to delete, and a retry finishes it", async () => {
    await attendeeWithPass("copies-wp-3");
    await attendeeWithPass("copies-wp-4");
    const failing = stubProvider(
      vi.fn(async (id: string) => {
        if (id === "pc-copies-wp-3") throw new Error("provider down");
      }),
    );

    const result = await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-3", "copies-wp-4"], failing);

    expect(result).toMatchObject({ deleted: 1, failedAttendeeIds: ["copies-wp-3"] });
    expect((await prisma.walletPass.findUniqueOrThrow({ where: { attendee_id: "copies-wp-3" } })).provider_removed_at).toBeNull();

    const retry = await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-3", "copies-wp-4"], stubProvider());
    expect(retry).toMatchObject({ deleted: 1, failedAttendeeIds: [] });
    expect((await prisma.walletPass.findUniqueOrThrow({ where: { attendee_id: "copies-wp-3" } })).provider_removed_at).not.toBeNull();
  });

  describe("a second pass under the id of a recorded pass (two creations at once can both succeed)", () => {
    const removedAtOf = async (id: string) =>
      (await prisma.walletPass.findUniqueOrThrow({ where: { attendee_id: id } })).provider_removed_at;

    it("deletes the recorded pass by its id and then every pass the provider holds under the reserved id, and counts what it found", async () => {
      await attendeeWithPass("copies-wp-dup-1");
      const provider = stubProvider(undefined, holding({ "u-copies-wp-dup-1": 2 }));

      const result = await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-dup-1"], provider);

      // Two passes under the id besides the recorded one: both are counted, not the row.
      expect(result).toMatchObject({ deleted: 1, untrackedDeleted: 2, undecided: 0, failedAttendeeIds: [] });
      expect(provider.deletePass.mock.calls).toEqual([["pc-copies-wp-dup-1"]]);
      expect(provider.deletePassByUserProvidedId.mock.calls).toEqual([["u-copies-wp-dup-1"], ["u-copies-wp-dup-1"], ["u-copies-wp-dup-1"]]);
      expect(await removedAtOf("copies-wp-dup-1")).not.toBeNull();
    });

    it("counts every pass found under the id of rows that were never recorded, and adds the rows up", async () => {
      // An unrecorded row with two passes under its id (two creations at once), another with one, a third with none.
      const reservedOf = (id: string) => `admitto:${EVENT_ID}:${id}`;
      for (const id of ["copies-wp-dup-sum-1", "copies-wp-dup-sum-2", "copies-wp-dup-sum-3"]) {
        await prisma.attendee.create({ data: { id, event_id: EVENT_ID, email: `${id}@example.com`, name: id } });
        await prisma.walletPass.create({ data: { attendee_id: id, status: "pending", user_provided_id: reservedOf(id) } });
      }
      await prisma.$transaction((tx) =>
        eraseAttendees(tx, { eventId: EVENT_ID, attendeeIds: ["copies-wp-dup-sum-1", "copies-wp-dup-sum-2", "copies-wp-dup-sum-3"] }),
      );
      const provider = stubProvider(
        undefined,
        holding({ [reservedOf("copies-wp-dup-sum-1")]: 2, [reservedOf("copies-wp-dup-sum-2")]: 1 }),
      );

      const result = await deleteErasedWalletPasses(
        prisma,
        EVENT_ID,
        ["copies-wp-dup-sum-1", "copies-wp-dup-sum-2", "copies-wp-dup-sum-3"],
        provider,
      );

      // Every row that had a pass is settled at once (the second look asks again); the row with none waits for the window.
      expect(result).toMatchObject({ deleted: 2, undecided: 1, untrackedDeleted: 3, failedAttendeeIds: [] });
    });

    it("counts every pass found beside a recorded pass whose row has to wait for the window, and beside a pass left in another account", async () => {
      // Recorded just now and erased just now: "there is none" cannot settle it yet, but the two passes under its id are deleted.
      await attendeeWithPass("copies-wp-dup-wait", EVENT_ID, true, 0);
      // A row that carries the mark of a pass left in another account stays open whatever is found.
      await prisma.attendee.create({ data: { id: "copies-wp-dup-mark", event_id: EVENT_ID, email: "copies-wp-dup-mark@example.com", name: "copies-wp-dup-mark" } });
      await prisma.walletPass.create({
        data: { attendee_id: "copies-wp-dup-mark", status: "pending", user_provided_id: `admitto:${EVENT_ID}:copies-wp-dup-mark`, left_behind_pass_id: "pc-old-account-dup" },
      });
      await prisma.$transaction((tx) => eraseAttendees(tx, { eventId: EVENT_ID, attendeeIds: ["copies-wp-dup-mark"] }));
      const provider = stubProvider(undefined, holding({ "u-copies-wp-dup-wait": 2, [`admitto:${EVENT_ID}:copies-wp-dup-mark`]: 2 }));

      const result = await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-dup-wait", "copies-wp-dup-mark"], provider);

      expect(result).toMatchObject({
        deleted: 0,
        undecided: 1,
        untrackedDeleted: 4,
        failedAttendeeIds: ["copies-wp-dup-mark"],
        failureCodes: ["wallet_credential_changed"],
      });
    });

    it("gives up on the row, and leaves it still to delete, when the provider keeps answering with a pass", async () => {
      await attendeeWithPass("copies-wp-dup-2");
      const provider = stubProvider(undefined, vi.fn(async (_userProvidedId: string) => true));

      const result = await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-dup-2"], provider);

      expect(result).toMatchObject({ deleted: 0, failedAttendeeIds: ["copies-wp-dup-2"], failureCodes: ["wallet_provider_rejected"] });
      // Five deletions, and the sixth question that still finds one.
      expect(provider.deletePassByUserProvidedId).toHaveBeenCalledTimes(6);
      expect(await removedAtOf("copies-wp-dup-2")).toBeNull();
    });

    it("settles a recorded pass at once when it was issued long ago, and holds it back when it was issued a minute before the erasure", async () => {
      await attendeeWithPass("copies-wp-dup-old");
      await attendeeWithPass("copies-wp-dup-new", EVENT_ID, true, 60_000);
      const provider = stubProvider();

      const first = await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-dup-old", "copies-wp-dup-new"], provider);

      expect(first).toMatchObject({ deleted: 1, undecided: 1, failedAttendeeIds: [] });
      expect(await removedAtOf("copies-wp-dup-old")).not.toBeNull();
      expect(await removedAtOf("copies-wp-dup-new")).toBeNull();
      // Both were deleted at the provider by their ids; the held back one is asked again and settles once its creation is old enough.
      expect(provider.deletePass.mock.calls.map((call) => call[0]).sort()).toEqual(["pc-copies-wp-dup-new", "pc-copies-wp-dup-old"]);
      const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + CREATION_SETTLE_WINDOW_MS);
      try {
        expect(await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-dup-new"], stubProvider())).toMatchObject({ deleted: 1, undecided: 0 });
      } finally {
        clock.mockRestore();
      }
      expect(await removedAtOf("copies-wp-dup-new")).not.toBeNull();
    });

    it("counts a recorded pass as settled from the moment its issuing is as old as the window, and not a moment before", async () => {
      await attendeeWithPass("copies-wp-dup-edge-a");
      await attendeeWithPass("copies-wp-dup-edge-b");
      const base = Date.now();
      await prisma.walletPass.update({ where: { attendee_id: "copies-wp-dup-edge-a" }, data: { issued_at: new Date(base - CREATION_SETTLE_WINDOW_MS) } });
      await prisma.walletPass.update({ where: { attendee_id: "copies-wp-dup-edge-b" }, data: { issued_at: new Date(base - CREATION_SETTLE_WINDOW_MS + 1) } });
      const clock = vi.spyOn(Date, "now").mockReturnValue(base);

      try {
        const result = await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-dup-edge-a", "copies-wp-dup-edge-b"], stubProvider());

        expect(result).toMatchObject({ deleted: 1, undecided: 1 });
      } finally {
        clock.mockRestore();
      }
      expect(await removedAtOf("copies-wp-dup-edge-a")).not.toBeNull();
      expect(await removedAtOf("copies-wp-dup-edge-b")).toBeNull();
    });

    it("goes by the age of the erasure for a recorded pass that has no issuing time", async () => {
      await attendeeWithPass("copies-wp-dup-null", EVENT_ID, true, null);

      expect(await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-dup-null"], stubProvider())).toMatchObject({ deleted: 0, undecided: 1 });
      expect(await removedAtOf("copies-wp-dup-null")).toBeNull();
      const clock = await clockAfterErasureOf("copies-wp-dup-null", CREATION_SETTLE_WINDOW_MS);
      try {
        expect(await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-dup-null"], stubProvider())).toMatchObject({ deleted: 1, undecided: 0 });
      } finally {
        clock.mockRestore();
      }
      expect(await removedAtOf("copies-wp-dup-null")).not.toBeNull();
    });

    it("does not settle an unrecorded pass by an issuing time: only a recorded pass has one that says when its creation ended", async () => {
      await prisma.attendee.create({ data: { id: "copies-wp-dup-unrecorded", event_id: EVENT_ID, email: "copies-wp-dup-unrecorded@example.com", name: "x" } });
      await prisma.walletPass.create({
        data: { attendee_id: "copies-wp-dup-unrecorded", status: "pending", user_provided_id: "u-copies-wp-dup-unrecorded", issued_at: new Date(Date.now() - 3 * DAY_MS) },
      });
      await prisma.$transaction((tx) => eraseAttendees(tx, { eventId: EVENT_ID, attendeeIds: ["copies-wp-dup-unrecorded"] }));

      const result = await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-dup-unrecorded"], stubProvider());

      expect(result).toMatchObject({ deleted: 0, undecided: 1 });
      expect(await removedAtOf("copies-wp-dup-unrecorded")).toBeNull();
    });

    it("counts a second pass it deleted even when the row is held back, so that it is reported once", async () => {
      await attendeeWithPass("copies-wp-dup-held", EVENT_ID, true, 60_000);
      const provider = stubProvider(undefined, holding({ "u-copies-wp-dup-held": 1 }));

      const result = await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-dup-held"], provider);

      expect(result).toMatchObject({ deleted: 0, undecided: 1, untrackedDeleted: 1 });
      expect(await removedAtOf("copies-wp-dup-held")).toBeNull();
    });
  });

  it("never touches the pass of an attendee who is not erased, or of another event", async () => {
    await attendeeWithPass("copies-wp-live", EVENT_ID, false);
    await attendeeWithPass("copies-wp-elsewhere", OTHER_EVENT_ID);
    const provider = stubProvider();

    const result = await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-live", "copies-wp-elsewhere"], provider);

    expect(result).toMatchObject({ deleted: 0, failedAttendeeIds: [] });
    expect(provider.deletePass).not.toHaveBeenCalled();
  });

  it("does nothing for an empty list", async () => {
    const provider = stubProvider();
    expect(await deleteErasedWalletPasses(prisma, EVENT_ID, [], provider)).toEqual({
      deleted: 0,
      untrackedDeleted: 0,
      undecided: 0,
      failedAttendeeIds: [],
      failureCodes: [],
      notTried: 0,
    });
  });

  it("reports why a delete failed by the provider's error code, never by the error text", async () => {
    await attendeeWithPass("copies-wp-code");
    const failing = stubProvider(
      vi.fn(async () => {
        throw Object.assign(new Error("secret text with an address"), { code: "wallet_provider_timeout" });
      }),
    );

    const result = await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-code"], failing);

    expect(result.failureCodes).toEqual(["wallet_provider_timeout"]);
  });

  it("does not publish arbitrary exception codes in erasure failure summaries", async () => {
    await attendeeWithPass("copies-wp-private-code");
    const failing = stubProvider(vi.fn(async () => {
      throw Object.assign(new Error("private@example.com"), { code: "private@example.com" });
    }));
    const result = await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-private-code"], failing);
    expect(result.failureCodes).toEqual(["unknown"]);
    expect(result.failedAttendeeIds).toEqual(["copies-wp-private-code"]);
  });

  it("reports a failure that is not an error object as an unknown code", async () => {
    await attendeeWithPass("copies-wp-string");
    const failing = stubProvider(
      vi.fn(async () => {
        throw "plain string";
      }),
    );

    const result = await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-string"], failing);

    expect(result.failureCodes).toEqual(["unknown"]);
  });

  it("goes by attendee id, so that what it did not try is the end of the ids, whatever order the rows were written in", async () => {
    // Nine passes, written from the highest id to the lowest: one batch is eight, so one pass is left for the next call.
    const ids = Array.from({ length: 9 }, (_, i) => `copies-wp-ord-${9 - i}`);
    for (const id of ids) await attendeeWithPass(id);
    let elapsed = 0;
    const provider = stubProvider(vi.fn(async () => { elapsed = 2; return undefined; }));
    // Starting the first batch must not depend on whether the runner preempts us for 1ms.
    // Advance the budget only when a real provider call begins; database results stay real.
    const base = Date.now();
    const clock = vi.spyOn(Date, "now").mockImplementation(() => base + elapsed);
    try {
      const result = await deleteErasedWalletPasses(prisma, EVENT_ID, [...ids], provider, { budgetMs: 1 });

      expect(result).toMatchObject({ deleted: 8, notTried: 1 });
      expect(provider.deletePass.mock.calls.map((call) => call[0]).sort()).toEqual(
        [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `pc-copies-wp-ord-${n}`),
      );
      expect((await prisma.walletPass.findUniqueOrThrow({ where: { attendee_id: "copies-wp-ord-9" } })).provider_removed_at).toBeNull();
    } finally { clock.mockRestore(); }
  });

  it("stops starting batches when the time budget is used up and reports what it did not try", async () => {
    await attendeeWithPass("copies-wp-budget-1");
    await attendeeWithPass("copies-wp-budget-2");
    const provider = stubProvider();

    const result = await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-budget-1", "copies-wp-budget-2"], provider, { budgetMs: 0 });

    expect(result).toMatchObject({ deleted: 0, notTried: 2 });
    expect(provider.deletePass).not.toHaveBeenCalled();
    expect((await prisma.walletPass.findUniqueOrThrow({ where: { attendee_id: "copies-wp-budget-1" } })).provider_removed_at).toBeNull();
  });

  describe("a pass the creating request could not record", () => {
    /** An attendee, erased unless `erase` is false, whose pass row holds only what a creating request wrote before it
     * called the provider: the id reserved for the pass (`reserved`, a different one than the deterministic id when
     * a string is given), no provider id, `lastErrorCode` when the creating request left one, and `leftBehind` (the id of
     * a pass it could not delete in an account the event no longer uses) when it did. */
    const attendeeWithReservedId = async (
      id: string,
      options: {
        reserved?: string | false;
        status?: string;
        erase?: boolean;
        eventId?: string;
        lastErrorCode?: string;
        leftBehind?: string;
      } = {},
    ) => {
      const eventId = options.eventId ?? EVENT_ID;
      await prisma.attendee.create({ data: { id, event_id: eventId, email: `${id}@example.com`, name: id } });
      const reserved = options.reserved ?? `admitto:${eventId}:${id}`;
      await prisma.walletPass.create({
        data: {
          attendee_id: id,
          status: options.status ?? "pending",
          ...(reserved === false ? {} : { user_provided_id: reserved }),
          ...(options.lastErrorCode === undefined ? {} : { last_error_code: options.lastErrorCode }),
          ...(options.leftBehind === undefined ? {} : { left_behind_pass_id: options.leftBehind }),
        },
      });
      if (options.erase !== false) await prisma.$transaction((tx) => eraseAttendees(tx, { eventId, attendeeIds: [id] }));
    };
    const removedAt = async (id: string) =>
      (await prisma.walletPass.findUniqueOrThrow({ where: { attendee_id: id } })).provider_removed_at;
    /** Sets the clock to `ms` after the person was erased (restore it with `mockRestore`): the erasure date cannot be moved. */
    const clockAfterErasure = async (attendeeId: string, ms: number) => {
      const erasedAt = (await prisma.attendee.findUniqueOrThrow({ where: { id: attendeeId } })).erased_at!;
      return vi.spyOn(Date, "now").mockReturnValue(erasedAt.getTime() + ms);
    };

    it("deletes it by the id reserved on the row, marks the row removed, and does nothing the second time", async () => {
      await attendeeWithReservedId("copies-wp-res-1", { reserved: "reserved-id-copies-wp-res-1" });
      const provider = stubProvider(undefined, holding({ "reserved-id-copies-wp-res-1": 1 }));

      const first = await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-res-1"], provider);
      const second = await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-res-1"], provider);

      expect(first).toMatchObject({ deleted: 1, untrackedDeleted: 1, failedAttendeeIds: [], notTried: 0 });
      expect(second).toMatchObject({ deleted: 0, untrackedDeleted: 0 });
      // The id that was written on the row is the one asked for, until the provider has none (the second question), and the provider's own delete is not called for it.
      expect(provider.deletePassByUserProvidedId.mock.calls).toEqual([["reserved-id-copies-wp-res-1"], ["reserved-id-copies-wp-res-1"]]);
      expect(provider.deletePass).not.toHaveBeenCalled();
      expect(await removedAt("copies-wp-res-1")).not.toBeNull();
    });

    it("counts it as deleted, but not as a pass it found, when the provider had none under that id and the erasure is old enough to rely on that", async () => {
      await attendeeWithReservedId("copies-wp-res-2");
      const provider = stubProvider(undefined, vi.fn(async (_userProvidedId: string) => false));
      const clock = await clockAfterErasure("copies-wp-res-2", CREATION_SETTLE_WINDOW_MS);

      try {
        const result = await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-res-2"], provider);

        expect(result).toMatchObject({ deleted: 1, untrackedDeleted: 0, undecided: 0, failedAttendeeIds: [] });
      } finally {
        clock.mockRestore();
      }
      expect(await removedAt("copies-wp-res-2")).not.toBeNull();
    });

    it("leaves the rows of a run as they are when the provider has none yet and the erasure is a moment old, and says which are undecided, which are gone and which failed", async () => {
      await attendeeWithReservedId("copies-wp-und-a");
      await attendeeWithPass("copies-wp-und-b");
      await attendeeWithReservedId("copies-wp-und-c");
      await attendeeWithReservedId("copies-wp-und-d");
      const held = holding({ [`admitto:${EVENT_ID}:copies-wp-und-d`]: 1 });
      const provider = stubProvider(
        undefined,
        vi.fn(async (userProvidedId: string) => {
          if (userProvidedId.endsWith("copies-wp-und-c")) throw Object.assign(new Error("down"), { code: "wallet_provider_timeout" });
          return held(userProvidedId);
        }),
      );
      const ids = ["copies-wp-und-a", "copies-wp-und-b", "copies-wp-und-c", "copies-wp-und-d"];

      const result = await deleteErasedWalletPasses(prisma, EVENT_ID, ids, provider);

      // b (a tracked pass: its own delete answers for it) and d (a pass the provider held) are gone; a may still be being made.
      expect(result).toMatchObject({
        deleted: 2,
        untrackedDeleted: 1,
        undecided: 1,
        failedAttendeeIds: ["copies-wp-und-c"],
        failureCodes: ["wallet_provider_timeout"],
      });
      expect(await removedAt("copies-wp-und-a")).toBeNull();
      expect(await removedAt("copies-wp-und-b")).not.toBeNull();
      expect(await removedAt("copies-wp-und-c")).toBeNull();
      expect(await removedAt("copies-wp-und-d")).not.toBeNull();

      // Asked again once the erasure is old enough (of the last of them to be erased), the undecided one is settled, and the rest is left alone.
      const clock = await clockAfterErasure("copies-wp-und-d", CREATION_SETTLE_WINDOW_MS);
      try {
        const later = await deleteErasedWalletPasses(prisma, EVENT_ID, ids, stubProvider(undefined, vi.fn(async () => false)));
        expect(later).toMatchObject({ deleted: 2, untrackedDeleted: 0, undecided: 0, failedAttendeeIds: [] });
      } finally {
        clock.mockRestore();
      }
      expect(await removedAt("copies-wp-und-a")).not.toBeNull();
      expect(await removedAt("copies-wp-und-c")).not.toBeNull();
    });

    it("relies on 'there is none' once the erasure is exactly as old as the window, and not a moment before", async () => {
      await attendeeWithReservedId("copies-wp-res-edge");
      const none = stubProvider(undefined, vi.fn(async (_userProvidedId: string) => false));

      const justBefore = await clockAfterErasure("copies-wp-res-edge", CREATION_SETTLE_WINDOW_MS - 1);
      try {
        expect(await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-res-edge"], none)).toMatchObject({ deleted: 0, undecided: 1 });
      } finally {
        justBefore.mockRestore();
      }
      expect(await removedAt("copies-wp-res-edge")).toBeNull();

      const exactly = await clockAfterErasure("copies-wp-res-edge", CREATION_SETTLE_WINDOW_MS);
      try {
        expect(await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-res-edge"], none)).toMatchObject({ deleted: 1, undecided: 0 });
      } finally {
        exactly.mockRestore();
      }
      expect(await removedAt("copies-wp-res-edge")).not.toBeNull();
    });

    describe("when the creating request left a pass behind in an account the event no longer uses (left_behind_pass_id)", () => {
      const YEAR_MS = 365 * 24 * 3_600_000;
      /** What the creating request writes when it could not delete the pass it made under the old credentials. */
      const LEFT_BEHIND = { status: "failed", lastErrorCode: "wallet_credential_changed" } as const;

      it("never settles on 'there is none', however old the erasure is: the person stays still to delete, with that code", async () => {
        await attendeeWithReservedId("copies-wp-cred-1", { ...LEFT_BEHIND, leftBehind: "pc-old-account-1" });
        const none = stubProvider(undefined, vi.fn(async (_userProvidedId: string) => false));
        const clock = await clockAfterErasure("copies-wp-cred-1", YEAR_MS);

        try {
          const result = await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-cred-1"], none);

          expect(result).toEqual({
            deleted: 0,
            untrackedDeleted: 0,
            undecided: 0,
            failedAttendeeIds: ["copies-wp-cred-1"],
            failureCodes: ["wallet_credential_changed"],
            notTried: 0,
          });
        } finally {
          clock.mockRestore();
        }
        expect(none.deletePassByUserProvidedId).toHaveBeenCalledTimes(1);
        expect(await removedAt("copies-wp-cred-1")).toBeNull();
        expect(await prisma.walletPass.count({ where: erasedPassToDeleteWhere(EVENT_ID, ["copies-wp-cred-1"]) })).toBe(1);
      });

      it("deletes and counts what the account the event uses now holds under the id, and still keeps the row open", async () => {
        await attendeeWithReservedId("copies-wp-cred-2", { ...LEFT_BEHIND, leftBehind: "pc-old-account-2" });
        const provider = stubProvider(undefined, holding({ [`admitto:${EVENT_ID}:copies-wp-cred-2`]: 1 }));

        const result = await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-cred-2"], provider);

        // A pass found in the current account may be another one than the one left behind: nothing says which.
        expect(result).toMatchObject({
          deleted: 0,
          untrackedDeleted: 1,
          failedAttendeeIds: ["copies-wp-cred-2"],
          failureCodes: ["wallet_credential_changed"],
        });
        expect(provider.deletePassByUserProvidedId).toHaveBeenCalledTimes(2); // the pass, then none
        expect(await removedAt("copies-wp-cred-2")).toBeNull();
      });

      it("outlives a later creation: a pass made under the new credentials clears the code, not the marker", async () => {
        // What markActive leaves after the attendee tapped again: active, recorded, and no code, with the marker kept.
        await prisma.attendee.create({ data: { id: "copies-wp-cred-3", event_id: EVENT_ID, email: "copies-wp-cred-3@example.com", name: "copies-wp-cred-3" } });
        await prisma.walletPass.create({
          data: {
            attendee_id: "copies-wp-cred-3",
            status: "active",
            provider_pass_id: "pc-copies-wp-cred-3",
            user_provided_id: `admitto:${EVENT_ID}:copies-wp-cred-3`,
            last_error_code: null,
            left_behind_pass_id: "pc-old-account-3",
            issued_at: new Date(Date.now() - 3 * 24 * 3_600_000),
          },
        });
        await prisma.$transaction((tx) => eraseAttendees(tx, { eventId: EVENT_ID, attendeeIds: ["copies-wp-cred-3"] }));
        const provider = stubProvider();

        const result = await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-cred-3"], provider);

        expect(provider.deletePass).toHaveBeenCalledWith("pc-copies-wp-cred-3");
        expect(result).toMatchObject({ deleted: 0, failedAttendeeIds: ["copies-wp-cred-3"], failureCodes: ["wallet_credential_changed"] });
        expect(await removedAt("copies-wp-cred-3")).toBeNull();
      });

      it("keeps asking on every run and settles once the marker is cleared by hand, as the procedure says", async () => {
        await attendeeWithReservedId("copies-wp-cred-4", { ...LEFT_BEHIND, leftBehind: "pc-old-account-4" });
        const provider = stubProvider(undefined, vi.fn(async (_userProvidedId: string) => false));
        const clock = await clockAfterErasure("copies-wp-cred-4", YEAR_MS);

        try {
          for (let run = 0; run < 3; run += 1) {
            expect(await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-cred-4"], provider)).toMatchObject({
              deleted: 0,
              failedAttendeeIds: ["copies-wp-cred-4"],
            });
          }
          // Someone deleted the pass in the other account's console and cleared the marker.
          await prisma.walletPass.update({ where: { attendee_id: "copies-wp-cred-4" }, data: { left_behind_pass_id: null } });
          expect(await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-cred-4"], provider)).toMatchObject({
            deleted: 1,
            failedAttendeeIds: [],
          });
        } finally {
          clock.mockRestore();
        }
        expect(await removedAt("copies-wp-cred-4")).not.toBeNull();
      });

      it("is the column that keeps a row open, not the failure code: a failed row without it is settled by 'there is none'", async () => {
        await attendeeWithReservedId("copies-wp-cred-5", { status: "failed", lastErrorCode: "wallet_credential_changed" });
        await attendeeWithReservedId("copies-wp-cred-6", { status: "failed", lastErrorCode: "wallet_provider_timeout" });
        const none = stubProvider(undefined, vi.fn(async (_userProvidedId: string) => false));
        const clock = await clockAfterErasure("copies-wp-cred-6", CREATION_SETTLE_WINDOW_MS);

        try {
          expect(await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-cred-5", "copies-wp-cred-6"], none)).toMatchObject({
            deleted: 2,
            failedAttendeeIds: [],
          });
        } finally {
          clock.mockRestore();
        }
        expect(await removedAt("copies-wp-cred-5")).not.toBeNull();
        expect(await removedAt("copies-wp-cred-6")).not.toBeNull();
      });
    });

    describe("the second look at rows that were settled on 'there is none'", () => {
      const HOUR_MS = 3_600_000;
      beforeEach(async () => {
        // The rows the tests before left behind (several of them were settled just now) would be asked about as well.
        await prisma.walletPass.deleteMany({ where: { attendee: { event_id: { in: [EVENT_ID, OTHER_EVENT_ID] } } } });
      });
      /** An erased attendee whose unrecorded pass row was marked removed `ago` ms ago, as a settled answer of 'none' does. */
      const settledRow = async (
        id: string,
        ago: number,
        options: Parameters<typeof attendeeWithReservedId>[1] = {},
      ) => {
        await attendeeWithReservedId(id, options);
        await prisma.walletPass.update({ where: { attendee_id: id }, data: { provider_removed_at: new Date(Date.now() - ago) } });
      };
      const asked = (provider: ReturnType<typeof stubProvider>) =>
        provider.deletePassByUserProvidedId.mock.calls.map((call: unknown[]) => call[0] as string);

      it("keeps asking for a week after a row was settled", () => {
        expect(SETTLED_RECHECK_HORIZON_MS).toBe(7 * 24 * HOUR_MS);
      });

      it("asks the provider for the reserved id again and deletes a pass that turned up after the row was settled, without touching the row", async () => {
        await settledRow("copies-wp-look-1", 2 * HOUR_MS, { reserved: "reserved-id-look-1" });
        const provider = stubProvider(undefined, holding({ "reserved-id-look-1": 1 }));

        const result = await recheckSettledWalletPasses(prisma, EVENT_ID, provider);

        expect(result).toEqual({ checked: 1, found: 1, failed: 0, incomplete: false, last: "copies-wp-look-1" });
        // Found, then asked again until the provider has none.
        expect(asked(provider)).toEqual(["reserved-id-look-1", "reserved-id-look-1"]);
        expect(provider.deletePass).not.toHaveBeenCalled();
        const row = await prisma.walletPass.findUniqueOrThrow({ where: { attendee_id: "copies-wp-look-1" } });
        expect(row.provider_removed_at).not.toBeNull();
        expect(row.provider_pass_id).toBeNull();
      });

      it("counts every pass it deletes under one id, not the row", async () => {
        await settledRow("copies-wp-look-two", HOUR_MS, { reserved: "reserved-id-look-two" });
        const provider = stubProvider(undefined, holding({ "reserved-id-look-two": 2 }));

        expect(await recheckSettledWalletPasses(prisma, EVENT_ID, provider)).toEqual({
          checked: 1,
          found: 2,
          failed: 0,
          incomplete: false,
          last: "copies-wp-look-two",
        });
      });

      it("counts an id the provider has no pass under as checked and leaves everything as it was", async () => {
        await settledRow("copies-wp-look-2", HOUR_MS);
        const provider = stubProvider(undefined, vi.fn(async (_userProvidedId: string) => false));

        expect(await recheckSettledWalletPasses(prisma, EVENT_ID, provider)).toEqual({
          checked: 1,
          found: 0,
          failed: 0,
          incomplete: false,
          last: "copies-wp-look-2",
        });
        expect(asked(provider)).toEqual([`admitto:${EVENT_ID}:copies-wp-look-2`]);
      });

      it("builds the id from the event and the attendee for a failed creation from before ids were reserved", async () => {
        await settledRow("copies-wp-look-3", HOUR_MS, { reserved: false, status: "failed" });
        const builtId = `admitto:${EVENT_ID}:copies-wp-look-3`;
        const provider = stubProvider(undefined, holding({ [builtId]: 1 }));

        expect(await recheckSettledWalletPasses(prisma, EVENT_ID, provider)).toMatchObject({ checked: 1, found: 1 });
        expect(asked(provider)).toEqual([builtId, builtId]);
      });

      it("asks only about unrecorded passes of erased attendees of this event that were settled within the horizon", async () => {
        await settledRow("copies-wp-look-in", HOUR_MS);
        await settledRow("copies-wp-look-edge", SETTLED_RECHECK_HORIZON_MS - HOUR_MS);
        await settledRow("copies-wp-look-old", SETTLED_RECHECK_HORIZON_MS + HOUR_MS);
        await settledRow("copies-wp-look-other-event", HOUR_MS, { eventId: OTHER_EVENT_ID });
        await settledRow("copies-wp-look-live", HOUR_MS, { erase: false });
        await attendeeWithReservedId("copies-wp-look-pending"); // erased, but still to be deleted: the walk over pending passes has it
        await attendeeWithReservedId("copies-wp-look-bare", { reserved: false }); // no id and not failed: nothing was ever reserved
        await settledRow("copies-wp-look-tracked", HOUR_MS);
        await prisma.walletPass.update({ where: { attendee_id: "copies-wp-look-tracked" }, data: { provider_pass_id: "pc-copies-wp-look-tracked" } });
        const provider = stubProvider(
          undefined,
          holding({ [`admitto:${EVENT_ID}:copies-wp-look-edge`]: 1, [`admitto:${EVENT_ID}:copies-wp-look-in`]: 1 }),
        );

        const result = await recheckSettledWalletPasses(prisma, EVENT_ID, provider);

        expect(result).toEqual({ checked: 2, found: 2, failed: 0, incomplete: false, last: "copies-wp-look-in" });
        expect([...new Set(asked(provider))].sort()).toEqual(
          [`admitto:${EVENT_ID}:copies-wp-look-edge`, `admitto:${EVENT_ID}:copies-wp-look-in`].sort(),
        );
      });

      it("asks in attendee id order and at most as many as the limit says, and says where it stopped", async () => {
        await settledRow("copies-wp-look-c", 5 * HOUR_MS);
        await settledRow("copies-wp-look-a", 1 * HOUR_MS);
        await settledRow("copies-wp-look-b", 3 * HOUR_MS);
        const provider = stubProvider();

        const result = await recheckSettledWalletPasses(prisma, EVENT_ID, provider, { limit: 2 });

        // A full page: there may be more. Whatever the age of the rows, the order is by attendee id.
        expect(result).toEqual({ checked: 2, found: 0, failed: 0, incomplete: true, last: "copies-wp-look-b" });
        expect(asked(provider)).toEqual([`admitto:${EVENT_ID}:copies-wp-look-a`, `admitto:${EVENT_ID}:copies-wp-look-b`]);
      });

      it("goes on after the attendee it was told to and stops at the one it was told to, which still belongs to the part", async () => {
        for (const id of ["a", "b", "c", "d"]) await settledRow(`copies-wp-look-r${id}`, HOUR_MS);
        const provider = stubProvider();

        const result = await recheckSettledWalletPasses(prisma, EVENT_ID, provider, { after: "copies-wp-look-ra", upTo: "copies-wp-look-rc" });

        expect(result).toEqual({ checked: 2, found: 0, failed: 0, incomplete: false, last: "copies-wp-look-rc" });
        expect(asked(provider)).toEqual([`admitto:${EVENT_ID}:copies-wp-look-rb`, `admitto:${EVENT_ID}:copies-wp-look-rc`]);
      });

      it("asks about every row exactly once when the caller goes on after `last`, however small the page", async () => {
        const ids = ["a", "b", "c", "d", "e"].map((id) => `copies-wp-look-w${id}`);
        for (const id of ids) await settledRow(id, HOUR_MS);
        const provider = stubProvider();
        const pages: string[][] = [];
        let after: string | undefined;

        for (let page = 0; page < ids.length; page += 1) {
          const before = asked(provider).length;
          const result = await recheckSettledWalletPasses(prisma, EVENT_ID, provider, { limit: 2, after });
          pages.push(asked(provider).slice(before).map((id) => id.slice(`admitto:${EVENT_ID}:`.length)));
          if (!result.incomplete) break;
          after = result.last ?? undefined;
        }

        expect(pages).toEqual([ids.slice(0, 2), ids.slice(2, 4), ids.slice(4)]);
      });

      it("counts a failure of the provider and goes on with the others, and leaves the rows alone", async () => {
        await settledRow("copies-wp-look-f1", HOUR_MS);
        await settledRow("copies-wp-look-f2", 2 * HOUR_MS);
        const provider = stubProvider(
          undefined,
          vi.fn(async (userProvidedId: string) => {
            if (userProvidedId.endsWith("copies-wp-look-f1")) throw new Error("provider down");
            return false;
          }),
        );

        expect(await recheckSettledWalletPasses(prisma, EVENT_ID, provider)).toEqual({
          checked: 1,
          found: 0,
          failed: 1,
          incomplete: false,
          last: "copies-wp-look-f2",
        });
        expect(await removedAt("copies-wp-look-f1")).not.toBeNull();
      });

      it("asks about nothing when the time budget is already used up", async () => {
        await settledRow("copies-wp-look-budget", HOUR_MS);
        const provider = stubProvider();

        expect(await recheckSettledWalletPasses(prisma, EVENT_ID, provider, { budgetMs: 0 })).toEqual({
          checked: 0,
          found: 0,
          failed: 0,
          incomplete: true,
          last: null,
        });
        expect(provider.deletePassByUserProvidedId).not.toHaveBeenCalled();
      });
    });

    it("finds a failed creation from before ids were reserved (no id of any kind on the row) and deletes by the id built from the event and the attendee", async () => {
      await attendeeWithReservedId("copies-wp-res-3", { reserved: false, status: "failed" });
      const builtId = `admitto:${EVENT_ID}:copies-wp-res-3`;
      const provider = stubProvider(undefined, holding({ [builtId]: 1 }));

      const result = await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-res-3"], provider);

      expect(result).toMatchObject({ deleted: 1, untrackedDeleted: 1 });
      expect(provider.deletePassByUserProvidedId.mock.calls).toEqual([[builtId], [builtId]]);
      expect(await removedAt("copies-wp-res-3")).not.toBeNull();
    });

    it("sends each pass to the call that fits it, whichever order the rows were written in", async () => {
      await attendeeWithReservedId("copies-wp-mix-d", { reserved: false, status: "failed" });
      await attendeeWithPass("copies-wp-mix-c");
      await attendeeWithReservedId("copies-wp-mix-b");
      await attendeeWithPass("copies-wp-mix-a");
      const provider = stubProvider(
        undefined,
        holding({ [`admitto:${EVENT_ID}:copies-wp-mix-b`]: 1, [`admitto:${EVENT_ID}:copies-wp-mix-d`]: 1 }),
      );

      const result = await deleteErasedWalletPasses(
        prisma,
        EVENT_ID,
        ["copies-wp-mix-a", "copies-wp-mix-b", "copies-wp-mix-c", "copies-wp-mix-d"],
        provider,
      );

      expect(result).toMatchObject({ deleted: 4, untrackedDeleted: 2, failedAttendeeIds: [] });
      expect(provider.deletePass.mock.calls.map((call) => call[0]).sort()).toEqual(["pc-copies-wp-mix-a", "pc-copies-wp-mix-c"]);
      // Every row is asked for its reserved id: the two recorded passes for theirs (none held), the two others for the
      // id that is held (found, then asked again).
      expect([...new Set(provider.deletePassByUserProvidedId.mock.calls.map((call) => call[0]))].sort()).toEqual([
        `admitto:${EVENT_ID}:copies-wp-mix-b`,
        `admitto:${EVENT_ID}:copies-wp-mix-d`,
        "u-copies-wp-mix-a",
        "u-copies-wp-mix-c",
      ]);
    });

    it("keeps the row as still to delete when the provider fails, reports its code, and a retry finishes it", async () => {
      await attendeeWithReservedId("copies-wp-res-4");
      const failing = stubProvider(
        undefined,
        vi.fn(async (_userProvidedId: string) => {
          throw Object.assign(new Error("secret text"), { code: "wallet_provider_timeout" });
        }),
      );

      const result = await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-res-4"], failing);

      expect(result).toMatchObject({
        deleted: 0,
        untrackedDeleted: 0,
        failedAttendeeIds: ["copies-wp-res-4"],
        failureCodes: ["wallet_provider_timeout"],
      });
      expect(await removedAt("copies-wp-res-4")).toBeNull();

      const retry = await deleteErasedWalletPasses(
        prisma,
        EVENT_ID,
        ["copies-wp-res-4"],
        stubProvider(undefined, holding({ [`admitto:${EVENT_ID}:copies-wp-res-4`]: 1 })),
      );
      expect(retry).toMatchObject({ deleted: 1, failedAttendeeIds: [] });
      expect(await removedAt("copies-wp-res-4")).not.toBeNull();
    });

    it("never touches the reserved id of a live attendee or of another event, nor a row that holds no id and no failure", async () => {
      await attendeeWithReservedId("copies-wp-res-live", { erase: false });
      await attendeeWithReservedId("copies-wp-res-elsewhere", { eventId: OTHER_EVENT_ID });
      await attendeeWithReservedId("copies-wp-res-bare", { reserved: false });
      const provider = stubProvider();

      const result = await deleteErasedWalletPasses(
        prisma,
        EVENT_ID,
        ["copies-wp-res-live", "copies-wp-res-elsewhere", "copies-wp-res-bare"],
        provider,
      );

      expect(result).toMatchObject({ deleted: 0, failedAttendeeIds: [], notTried: 0 });
      expect(provider.deletePass).not.toHaveBeenCalled();
      expect(provider.deletePassByUserProvidedId).not.toHaveBeenCalled();
    });

    it("leaves the row open, with the provider's id on it, when the creating request saved that id while the delete was under way", async () => {
      await attendeeWithReservedId("copies-wp-res-race");
      const racing = stubProvider(
        undefined,
        vi.fn(async (_userProvidedId: string) => {
          // The request that was creating the pass finishes meanwhile and saves the provider's id of what it made.
          await prisma.walletPass.update({ where: { attendee_id: "copies-wp-res-race" }, data: { provider_pass_id: "pc-late" } });
          return false;
        }),
      );
      // Old enough for "there is none" to settle the row, so that it is the stamp itself that has to hold back.
      const clock = await clockAfterErasure("copies-wp-res-race", CREATION_SETTLE_WINDOW_MS);

      try {
        await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-res-race"], racing);
      } finally {
        clock.mockRestore();
      }

      expect(await prisma.walletPass.findUniqueOrThrow({ where: { attendee_id: "copies-wp-res-race" } })).toMatchObject({
        provider_pass_id: "pc-late",
        provider_removed_at: null,
      });
      // That pass is a tracked one now, and the next run deletes it by its own id.
      const next = stubProvider();
      const later = await clockAfterErasure("copies-wp-res-race", CREATION_SETTLE_WINDOW_MS);
      try {
        await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-res-race"], next);
      } finally {
        later.mockRestore();
      }
      expect(next.deletePass.mock.calls).toEqual([["pc-late"]]);
      expect(await removedAt("copies-wp-res-race")).not.toBeNull();
    });

    it("leaves the row open when a pass was recorded as left behind while the delete was under way", async () => {
      await attendeeWithReservedId("copies-wp-res-marker-race");
      const racing = stubProvider(
        undefined,
        vi.fn(async (_userProvidedId: string) => {
          // A request that made a pass under credentials the event no longer has could not delete it, and records that.
          await prisma.walletPass.update({
            where: { attendee_id: "copies-wp-res-marker-race" },
            data: { left_behind_pass_id: "pc-old-account-race" },
          });
          return false;
        }),
      );
      // Old enough for "there is none" to settle the row, so that it is the stamp itself that has to hold back.
      const clock = await clockAfterErasure("copies-wp-res-marker-race", CREATION_SETTLE_WINDOW_MS);

      try {
        await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-res-marker-race"], racing);
      } finally {
        clock.mockRestore();
      }

      expect(await removedAt("copies-wp-res-marker-race")).toBeNull();
      // The next run reads the marker, and keeps the row open for good.
      const next = stubProvider();
      const later = await clockAfterErasure("copies-wp-res-marker-race", CREATION_SETTLE_WINDOW_MS);
      try {
        expect(await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-res-marker-race"], next)).toMatchObject({
          deleted: 0,
          failedAttendeeIds: ["copies-wp-res-marker-race"],
          failureCodes: ["wallet_credential_changed"],
        });
      } finally {
        later.mockRestore();
      }
      expect(await removedAt("copies-wp-res-marker-race")).toBeNull();
    });

    it("keeps asking about a row marked removed by something else when it carries the marker, and still never settles it", async () => {
      await attendeeWithReservedId("copies-wp-res-marker-removed", { leftBehind: "pc-old-account-removed" });
      await prisma.walletPass.update({
        where: { attendee_id: "copies-wp-res-marker-removed" },
        data: { provider_removed_at: new Date("2026-10-01T10:00:00Z") },
      });
      const none = stubProvider(undefined, vi.fn(async (_userProvidedId: string) => false));
      const clock = await clockAfterErasure("copies-wp-res-marker-removed", 365 * 24 * 3_600_000);

      try {
        expect(await deleteErasedWalletPasses(prisma, EVENT_ID, ["copies-wp-res-marker-removed"], none)).toMatchObject({
          deleted: 0,
          failedAttendeeIds: ["copies-wp-res-marker-removed"],
          failureCodes: ["wallet_credential_changed"],
        });
      } finally {
        clock.mockRestore();
      }
      expect(none.deletePassByUserProvidedId).toHaveBeenCalledTimes(1);
      expect((await removedAt("copies-wp-res-marker-removed"))?.toISOString()).toBe("2026-10-01T10:00:00.000Z");
    });

    describe("which rows are still to be deleted", () => {
      const removed = new Date("2026-10-01T10:00:00Z");
      // [name, the row, whether the pass is still to be deleted once the attendee is erased]
      const shapes: Array<[string, Omit<Prisma.WalletPassUncheckedCreateInput, "attendee_id">, boolean]> = [
        ["tracked", { status: "active", provider_pass_id: "pc-m-tracked", user_provided_id: "u-m-tracked" }, true],
        ["tracked, with no reserved id", { status: "active", provider_pass_id: "pc-m-bare" }, true],
        ["tracked and removed", { status: "active", provider_pass_id: "pc-m-gone", provider_removed_at: removed }, false],
        ["reserved id only", { status: "pending", user_provided_id: "u-m-reserved" }, true],
        ["reserved id only, and removed", { status: "pending", user_provided_id: "u-m-reserved-gone", provider_removed_at: removed }, false],
        ["failed, no id of any kind", { status: "failed", last_error_code: "wallet_provider_timeout" }, true],
        ["failed, no id of any kind, and removed", { status: "failed", provider_removed_at: removed }, false],
        ["pending, no id of any kind", { status: "pending" }, false],
        ["voided, no id of any kind", { status: "voided" }, false],
        // A pass may be left in an account the event no longer uses: nothing that marks the recorded pass removed
        // (the admin action that removes a voided pass from the provider) takes the row out of the question.
        ["left behind, and the recorded pass removed", { status: "voided", provider_pass_id: "pc-m-lb", provider_removed_at: removed, left_behind_pass_id: "pc-old-m-lb" }, true],
        ["left behind, and nothing else on the row", { status: "pending", provider_removed_at: removed, left_behind_pass_id: "pc-old-m-lb-bare" }, true],
      ];
      const idOf = (index: number) => `copies-wp-shape-${index}`;

      it("is the same for the where that finds them and for the function that reads one row, and the where adds who the attendee is", async () => {
        for (const [index, [, data]] of shapes.entries()) {
          await prisma.attendee.create({ data: { id: idOf(index), event_id: EVENT_ID, email: `${idOf(index)}@example.com`, name: "Shape" } });
          await prisma.walletPass.create({ data: { attendee_id: idOf(index), ...data } });
        }
        await prisma.$transaction((tx) => eraseAttendees(tx, { eventId: EVENT_ID, attendeeIds: shapes.map((_, index) => idOf(index)) }));
        // A live attendee, and an erased one of another event, each with a row that would match.
        await prisma.attendee.create({ data: { id: "copies-wp-shape-live", event_id: EVENT_ID, email: "shape-live@example.com", name: "Shape" } });
        await prisma.walletPass.create({ data: { attendee_id: "copies-wp-shape-live", status: "active", provider_pass_id: "pc-m-live" } });
        await attendeeWithReservedId("copies-wp-shape-elsewhere", { eventId: OTHER_EVENT_ID });

        const found = new Set(
          (await prisma.walletPass.findMany({ where: erasedPassToDeleteWhere(EVENT_ID), select: { attendee_id: true } })).map(
            (row) => row.attendee_id,
          ),
        );
        for (const [index, [name, , expected]] of shapes.entries()) {
          const row = await prisma.walletPass.findUniqueOrThrow({ where: { attendee_id: idOf(index) } });
          expect(passIsStillToDelete(row), name).toBe(expected);
          expect(found.has(idOf(index)), name).toBe(expected);
        }
        // The function only reads the row, so it says yes for the live attendee's pass; the where is what keeps it out.
        expect(found.has("copies-wp-shape-live")).toBe(false);
        expect(found.has("copies-wp-shape-elsewhere")).toBe(false);
        // Narrowed to given attendees, it finds those and no others.
        const narrowed = await prisma.walletPass.findMany({
          where: erasedPassToDeleteWhere(EVENT_ID, [idOf(0), idOf(3), idOf(7)]),
          select: { attendee_id: true },
        });
        expect(narrowed.map((row) => row.attendee_id).sort()).toEqual([idOf(0), idOf(3)]);
        // A left-behind pass of a live attendee, or of an erased one of another event, is not this event's to delete.
        await prisma.walletPass.update({ where: { attendee_id: "copies-wp-shape-live" }, data: { left_behind_pass_id: "pc-old-live" } });
        const withMarker = new Set(
          (await prisma.walletPass.findMany({ where: erasedPassToDeleteWhere(EVENT_ID), select: { attendee_id: true } })).map((row) => row.attendee_id),
        );
        expect(withMarker.has("copies-wp-shape-live")).toBe(false);
      });

      it("is valid inside a relation filter too: an event with such a pass is found by it, and one with only rows that are not is not", async () => {
        const QUIET_EVENT_ID = "evt-erase-copies-quiet";
        await prisma.event.create({
          data: { id: QUIET_EVENT_ID, title: QUIET_EVENT_ID, slug: QUIET_EVENT_ID, organization_id: ORG_ID, date: new Date("2026-09-01T09:00:00Z") },
        });
        await attendeeWithReservedId("copies-wp-quiet-bare", { eventId: QUIET_EVENT_ID, reserved: false });
        await attendeeWithReservedId("copies-wp-quiet-removed", { eventId: QUIET_EVENT_ID });
        await prisma.walletPass.update({ where: { attendee_id: "copies-wp-quiet-removed" }, data: { provider_removed_at: removed } });
        await attendeeWithReservedId("copies-wp-loud", { eventId: OTHER_EVENT_ID });

        const events = await prisma.event.findMany({
          where: { attendees: { some: { erased_at: { not: null }, wallet_pass: { is: PASS_ROW_STILL_AT_PROVIDER } } } },
          select: { id: true },
        });

        expect(events.map((event) => event.id)).toContain(OTHER_EVENT_ID);
        expect(events.map((event) => event.id)).not.toContain(QUIET_EVENT_ID);
      });
    });
  });
});
