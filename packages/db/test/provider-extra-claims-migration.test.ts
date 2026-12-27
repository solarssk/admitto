import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { assertTestDatabaseUrl } from "../src/testDbGuard.js";

const { Client } = pg;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATION_SQL = readFileSync(path.resolve(__dirname, "../prisma/migrations/20261227120000_add_provider_extra_claims/migration.sql"), "utf8");

const SCHEMA = "provider_extra_claims_migration_test";

let client: InstanceType<typeof Client>;

const claims = (count: number) => JSON.stringify(Array.from({ length: count }, (_, i) => ({ claim: `claim_${i}`, label: `Claim ${i}` })));

beforeAll(async () => {
  assertTestDatabaseUrl(process.env.DATABASE_URL ?? "");
  client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  await client.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await client.query(`CREATE SCHEMA ${SCHEMA}`);
  await client.query(`SET search_path TO ${SCHEMA}`);
  await client.query(`CREATE TABLE "IdentityProvider" ("id" TEXT PRIMARY KEY, "display_name" TEXT NOT NULL)`);
  await client.query(`INSERT INTO "IdentityProvider" VALUES ('p-before', 'Existing provider')`);
  await client.query(MIGRATION_SQL);
});

afterAll(async () => {
  await client.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await client.end();
});

describe("20261227120000_add_provider_extra_claims", () => {
  it("gives a provider that exists no extra claims, and a provider added later that says nothing the same", async () => {
    await client.query(`INSERT INTO "IdentityProvider" ("id", "display_name") VALUES ('p-after', 'New provider')`);

    const { rows } = await client.query<{ id: string; extra_claims: unknown }>(`SELECT "id", "extra_claims" FROM "IdentityProvider" ORDER BY "id"`);

    expect(rows).toEqual([
      { id: "p-after", extra_claims: [] },
      { id: "p-before", extra_claims: [] },
    ]);
  });

  it("keeps a list of up to 20 claims, in the order it was written", async () => {
    await client.query(`INSERT INTO "IdentityProvider" ("id", "display_name", "extra_claims") VALUES ('p-twenty', 'Twenty', $1)`, [claims(20)]);

    const { rows } = await client.query<{ extra_claims: Array<{ claim: string }> }>(`SELECT "extra_claims" FROM "IdentityProvider" WHERE "id" = 'p-twenty'`);

    expect(rows[0]?.extra_claims).toHaveLength(20);
    expect(rows[0]?.extra_claims[0]?.claim).toBe("claim_0");
    expect(rows[0]?.extra_claims[19]?.claim).toBe("claim_19");
  });

  it("refuses a list of 21, so no writer can pass the line the application holds", async () => {
    await expect(
      client.query(`INSERT INTO "IdentityProvider" ("id", "display_name", "extra_claims") VALUES ('p-many', 'Many', $1)`, [claims(21)]),
    ).rejects.toThrow(/IdentityProvider_extra_claims_check/);
  });

  it.each([
    ["an object", `{"claim":"department"}`],
    ["a string", `"department"`],
    ["a number", `3`],
  ])("refuses %s, which is not a list", async (_name, value) => {
    await expect(
      client.query(`INSERT INTO "IdentityProvider" ("id", "display_name", "extra_claims") VALUES ('p-bad', 'Bad', $1::jsonb)`, [value]),
    ).rejects.toThrow(/IdentityProvider_extra_claims_check/);
  });

  it("is a column that cannot be null, so a provider never has no answer about its list", async () => {
    await expect(
      client.query(`INSERT INTO "IdentityProvider" ("id", "display_name", "extra_claims") VALUES ('p-null', 'Null', NULL)`),
    ).rejects.toThrow(/null value/);
  });
});
