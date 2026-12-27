import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { assertTestDatabaseUrl } from "../src/testDbGuard.js";

const { Client } = pg;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATION_SQL = readFileSync(path.resolve(__dirname, "../prisma/migrations/20261227140000_add_org_guest_footer/migration.sql"), "utf8");

const SCHEMA = "org_guest_footer_migration_test";

let client: InstanceType<typeof Client>;

const insert = (id: string, footer: unknown) =>
  client.query(`INSERT INTO "Organization" ("id", "name", "guest_footer") VALUES ($1, 'Org', $2::jsonb)`, [id, JSON.stringify(footer)]);

beforeAll(async () => {
  assertTestDatabaseUrl(process.env.DATABASE_URL ?? "");
  client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  await client.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await client.query(`CREATE SCHEMA ${SCHEMA}`);
  await client.query(`SET search_path TO ${SCHEMA}`);
  await client.query(`CREATE TABLE "Organization" ("id" TEXT PRIMARY KEY, "name" TEXT NOT NULL)`);
  await client.query(`INSERT INTO "Organization" VALUES ('org-before', 'Existing organisation')`);
  await client.query(MIGRATION_SQL);
});

afterAll(async () => {
  await client.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await client.end();
});

describe("20261227140000_add_org_guest_footer", () => {
  it("gives an organisation that exists today's sentence and the Powered by line, and one added later that says nothing the same", async () => {
    await client.query(`INSERT INTO "Organization" ("id", "name") VALUES ('org-after', 'New organisation')`);

    const { rows } = await client.query<{ id: string; guest_footer: unknown }>(`SELECT "id", "guest_footer" FROM "Organization" ORDER BY "id"`);

    expect(rows).toEqual([
      { id: "org-after", guest_footer: { text: null, powered_by: true } },
      { id: "org-before", guest_footer: { text: null, powered_by: true } },
    ]);
  });

  it.each([
    ["an own text", { text: "Questions? Write to {contact_email}.", powered_by: true }],
    ["no contact line", { text: "", powered_by: false }],
    ["today's sentence with the line off", { text: null, powered_by: false }],
    ["a text of exactly 160 characters", { text: "a".repeat(160), powered_by: true }],
    ["a text of 160 characters that are not ASCII", { text: "\u6f22".repeat(160), powered_by: true }],
  ])("keeps %s", async (name, footer) => {
    const id = `org-ok-${name.length}`;
    await insert(id, footer);

    const { rows } = await client.query<{ guest_footer: unknown }>(`SELECT "guest_footer" FROM "Organization" WHERE "id" = $1`, [id]);

    expect(rows[0]?.guest_footer).toEqual(footer);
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
    ["a JSON null", null],
  ])("refuses %s, so no writer can pass the line the application holds", async (name, footer) => {
    await expect(insert(`org-bad-${name.length}-${String(name).slice(0, 4)}`, footer)).rejects.toThrow(/Organization_guest_footer_check|null value|violates/);
  });

  it("refuses to change a footer that is kept into one that is not", async () => {
    await insert("org-update", { text: null, powered_by: true });

    await expect(client.query(`UPDATE "Organization" SET "guest_footer" = '{"text": null}'::jsonb WHERE "id" = 'org-update'`)).rejects.toThrow(/Organization_guest_footer_check/);
  });
});
