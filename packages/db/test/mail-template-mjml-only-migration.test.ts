import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { assertTestDatabaseUrl } from "../src/testDbGuard.js";

const { Client } = pg;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATION_SQL = readFileSync(
  path.resolve(__dirname, "../prisma/migrations/20261208120000_mail_template_mjml_only/migration.sql"),
  "utf8",
);

const SCHEMA = "mail_template_mjml_only_migration_test";
const HTML_BODY = "<p>Hi {{first_name}}</p>";
const MJML_BODY = "<mjml><mj-body><mj-section><mj-column><mj-text>Hi</mj-text></mj-column></mj-section></mj-body></mjml>";

let client: InstanceType<typeof Client>;

type Row = { id: string; template_format: string; body: string; compiled: string };

/** Recreates the three columns the migration touches (plus the CHECK the real table has) and fills them. */
async function runMigrationOn(rows: Row[]) {
  await client.query(`DROP TABLE IF EXISTS "MailTemplate"`);
  await client.query(`CREATE TABLE "MailTemplate" (
    "id" TEXT PRIMARY KEY,
    "body_template" TEXT NOT NULL,
    "template_format" TEXT NOT NULL,
    "compiled_html_template" TEXT NOT NULL,
    CONSTRAINT "MailTemplate_template_format_check" CHECK (template_format IN ('mjml', 'html'))
  )`);
  for (const r of rows) {
    await client.query(
      `INSERT INTO "MailTemplate" ("id", "template_format", "body_template", "compiled_html_template") VALUES ($1, $2, $3, $4)`,
      [r.id, r.template_format, r.body, r.compiled],
    );
  }
  await client.query(MIGRATION_SQL);
  const { rows: after } = await client.query<{ id: string; body_template: string; compiled_html_template: string }>(
    `SELECT "id", "body_template", "compiled_html_template" FROM "MailTemplate" ORDER BY "id"`,
  );
  return Object.fromEntries(after.map((r) => [r.id, r]));
}

// The migration only names "MailTemplate" and three of its columns, so it runs against a copy of
// that shape in a schema of its own: nothing in the shared test database is read or reset.
beforeAll(async () => {
  assertTestDatabaseUrl(process.env.DATABASE_URL ?? "");
  client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  await client.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await client.query(`CREATE SCHEMA ${SCHEMA}`);
  await client.query(`SET search_path TO ${SCHEMA}`);
});

afterAll(async () => {
  await client.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await client.end();
});

describe("20261208120000_mail_template_mjml_only", () => {
  it("wraps the body of an html template in mj-raw and leaves the compiled mail as it was", async () => {
    const rows = await runMigrationOn([{ id: "a", template_format: "html", body: HTML_BODY, compiled: HTML_BODY }]);
    expect(rows["a"]?.body_template).toBe(
      `<mjml><mj-body><mj-section><mj-column><mj-raw>${HTML_BODY}</mj-raw></mj-column></mj-section></mj-body></mjml>`,
    );
    expect(rows["a"]?.compiled_html_template).toBe(HTML_BODY);
  });

  it("leaves an mjml template alone", async () => {
    const rows = await runMigrationOn([{ id: "a", template_format: "mjml", body: MJML_BODY, compiled: "<table></table>" }]);
    expect(rows["a"]).toEqual({ id: "a", body_template: MJML_BODY, compiled_html_template: "<table></table>" });
  });

  it("changes only the html rows when both formats are present", async () => {
    const rows = await runMigrationOn([
      { id: "a", template_format: "html", body: HTML_BODY, compiled: HTML_BODY },
      { id: "b", template_format: "mjml", body: MJML_BODY, compiled: "<table></table>" },
    ]);
    expect(rows["a"]?.body_template).toContain("<mj-raw>");
    expect(rows["b"]?.body_template).toBe(MJML_BODY);
  });

  it("drops the template_format column together with its CHECK constraint", async () => {
    await runMigrationOn([]);
    const columns = await client.query(
      `SELECT 1 FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'MailTemplate' AND column_name = 'template_format'`,
      [SCHEMA],
    );
    expect(columns.rowCount).toBe(0);
    const checks = await client.query(
      `SELECT 1 FROM pg_constraint WHERE conname = 'MailTemplate_template_format_check' AND connamespace = $1::regnamespace`,
      [SCHEMA],
    );
    expect(checks.rowCount).toBe(0);
    await client.query(`INSERT INTO "MailTemplate" ("id", "body_template", "compiled_html_template") VALUES ('x', 'b', 'c')`);
  });
});
