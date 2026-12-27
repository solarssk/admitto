import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { assertTestDatabaseUrl } from "../src/testDbGuard.js";

const { Client } = pg;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATION_SQL = readFileSync(path.resolve(__dirname, "../prisma/migrations/20261227150000_add_event_guest_footer/migration.sql"), "utf8");

const SCHEMA = "event_guest_footer_migration_test";

let client: InstanceType<typeof Client>;

const insert = (id: string, footer: unknown) =>
  client.query(`INSERT INTO "EventRegistrationSettings" ("id", "guest_footer") VALUES ($1, $2::jsonb)`, [id, JSON.stringify(footer)]);

beforeAll(async () => {
  assertTestDatabaseUrl(process.env.DATABASE_URL ?? "");
  client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  await client.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await client.query(`CREATE SCHEMA ${SCHEMA}`);
  await client.query(`SET search_path TO ${SCHEMA}`);
  await client.query(`CREATE TABLE "EventRegistrationSettings" ("id" TEXT PRIMARY KEY)`);
  await client.query(`INSERT INTO "EventRegistrationSettings" VALUES ('event-before')`);
  await client.query(MIGRATION_SQL);
});

afterAll(async () => {
  await client.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await client.end();
});

describe("20261227150000_add_event_guest_footer", () => {
  it("leaves an event that exists following its organisation, and one added later that says nothing the same", async () => {
    await client.query(`INSERT INTO "EventRegistrationSettings" ("id") VALUES ('event-after')`);

    const { rows } = await client.query<{ id: string; guest_footer: unknown }>(`SELECT "id", "guest_footer" FROM "EventRegistrationSettings" ORDER BY "id"`);

    expect(rows).toEqual([
      { id: "event-after", guest_footer: null },
      { id: "event-before", guest_footer: null },
    ]);
  });

  it.each([
    ["an own text", { text: "Questions about parking? Write to {contact_email}.", powered_by: true }],
    ["no contact line", { text: "", powered_by: false }],
    ["today's sentence with the line off", { text: null, powered_by: false }],
    ["a text of exactly 160 characters", { text: "a".repeat(160), powered_by: true }],
    ["a text of 160 characters that are not ASCII", { text: "\u6f22".repeat(160), powered_by: true }],
  ])("keeps %s", async (name, footer) => {
    const id = `event-ok-${name.length}`;
    await insert(id, footer);

    const { rows } = await client.query<{ guest_footer: unknown }>(`SELECT "guest_footer" FROM "EventRegistrationSettings" WHERE "id" = $1`, [id]);

    expect(rows[0]?.guest_footer).toEqual(footer);
  });

  it("takes an SQL NULL back, which is the organisation's footer again", async () => {
    await insert("event-null", { text: "Own text", powered_by: true });

    await client.query(`UPDATE "EventRegistrationSettings" SET "guest_footer" = NULL WHERE "id" = 'event-null'`);

    const { rows } = await client.query<{ guest_footer: unknown }>(`SELECT "guest_footer" FROM "EventRegistrationSettings" WHERE "id" = 'event-null'`);
    expect(rows[0]?.guest_footer).toBeNull();
  });

  it.each([
    ["a text of 161 characters", { text: "a".repeat(161), powered_by: true }],
    ["a text of 161 characters that are not ASCII", { text: "\u6f22".repeat(161), powered_by: true }],
    ["no switch", { text: null }],
    ["a switch that is not a boolean", { text: null, powered_by: "yes" }],
    ["a switch that is null", { text: null, powered_by: null }],
    ["no text key", { powered_by: true }],
    ["a text that is a number", { text: 7, powered_by: true }],
    ["a text that is a list", { text: ["a"], powered_by: true }],
    ["a list instead of an object", [{ text: null, powered_by: true }]],
    ["a text instead of an object", "Questions?"],
    ["a JSON null, which is not the NULL that means the organisation's footer", null],
  ])("refuses %s, so no writer can pass the line the application holds", async (name, footer) => {
    await expect(insert(`event-bad-${name.length}-${String(name).slice(0, 4)}`, footer)).rejects.toThrow(/EventRegistrationSettings_guest_footer_check|violates/);
  });

  it("refuses to change a footer that is kept into one that is not", async () => {
    await insert("event-update", { text: null, powered_by: true });

    await expect(client.query(`UPDATE "EventRegistrationSettings" SET "guest_footer" = '{"text": null}'::jsonb WHERE "id" = 'event-update'`)).rejects.toThrow(
      /EventRegistrationSettings_guest_footer_check/,
    );
  });
});
