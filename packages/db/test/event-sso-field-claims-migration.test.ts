import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { assertTestDatabaseUrl } from "../src/testDbGuard.js";

const { Client } = pg;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATION_SQL = readFileSync(path.resolve(__dirname, "../prisma/migrations/20261227130000_add_event_sso_field_claims/migration.sql"), "utf8");

const SCHEMA = "event_sso_field_claims_migration_test";

let client: InstanceType<typeof Client>;

beforeAll(async () => {
  assertTestDatabaseUrl(process.env.DATABASE_URL ?? "");
  client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  await client.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await client.query(`CREATE SCHEMA ${SCHEMA}`);
  await client.query(`SET search_path TO ${SCHEMA}`);
  await client.query(`CREATE TABLE "EventRegistrationSettings" ("id" TEXT PRIMARY KEY, "access_methods" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[])`);
  await client.query(`INSERT INTO "EventRegistrationSettings" VALUES ('e-before-sso', ARRAY['sso']), ('e-before-link', ARRAY['link'])`);
  await client.query(MIGRATION_SQL);
});

afterAll(async () => {
  await client.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await client.end();
});

describe("20261227130000_add_event_sso_field_claims", () => {
  it("leaves every event that exists with no claim for any field", async () => {
    const { rows } = await client.query(
      `SELECT "id", "sso_first_name_claim", "sso_last_name_claim", "sso_company_claim", "sso_department_claim" FROM "EventRegistrationSettings" ORDER BY "id"`,
    );

    expect(rows).toEqual([
      { id: "e-before-link", sso_first_name_claim: null, sso_last_name_claim: null, sso_company_claim: null, sso_department_claim: null },
      { id: "e-before-sso", sso_first_name_claim: null, sso_last_name_claim: null, sso_company_claim: null, sso_department_claim: null },
    ]);
  });

  it("keeps a claim for each field of an event whose way in is the company sign-in", async () => {
    await client.query(
      `INSERT INTO "EventRegistrationSettings" ("id", "access_methods", "sso_first_name_claim", "sso_last_name_claim", "sso_company_claim", "sso_department_claim")
       VALUES ('e-sso', ARRAY['sso'], 'given_name', 'family_name', 'company_name', 'department')`,
    );

    const { rows } = await client.query(`SELECT "sso_department_claim" FROM "EventRegistrationSettings" WHERE "id" = 'e-sso'`);

    expect(rows).toEqual([{ sso_department_claim: "department" }]);
  });

  it.each(["sso_first_name_claim", "sso_last_name_claim", "sso_company_claim", "sso_department_claim"])(
    "refuses %s on an event whose way in is another, so no writer can leave a claim behind a move away from the company sign-in",
    async (column) => {
      await expect(client.query(`INSERT INTO "EventRegistrationSettings" ("id", "access_methods", "${column}") VALUES ('e-link', ARRAY['link'], 'department')`)).rejects.toThrow(
        /EventRegistrationSettings_sso_field_claims_check/,
      );
      await expect(client.query(`INSERT INTO "EventRegistrationSettings" ("id", "${column}") VALUES ('e-none', 'department')`)).rejects.toThrow(
        /EventRegistrationSettings_sso_field_claims_check/,
      );
    },
  );

  it.each(["sso_first_name_claim", "sso_last_name_claim", "sso_company_claim", "sso_department_claim"])(
    "refuses an empty %s, and one over 100 characters, and accepts one of 100",
    async (column) => {
      const insert = (id: string, value: string) =>
        client.query(`INSERT INTO "EventRegistrationSettings" ("id", "access_methods", "${column}") VALUES ($1, ARRAY['sso'], $2)`, [id, value]);

      await expect(insert("e-empty", "")).rejects.toThrow(/EventRegistrationSettings_sso_field_claims_length_check/);
      await expect(insert("e-long", "a".repeat(101))).rejects.toThrow(/EventRegistrationSettings_sso_field_claims_length_check/);
      await expect(insert(`e-limit-${column}`, "a".repeat(100))).resolves.toBeDefined();
    },
  );
});
