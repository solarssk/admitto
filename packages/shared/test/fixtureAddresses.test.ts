import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * A fixture never holds the mail domain of a real organisation. An address in a test, an end-to-end spec or a seed uses a reserved
 * domain (`example.com`, `example.org`, `example.net`, their subdomains, a name ending in `.test` or `.invalid`), so no fixture
 * names a company that could object and none could ever send a mail to one. This test reads those files the way `time-look.test.ts`
 * in the admin reads the stylesheets. The invented names to use instead are in `syntheticData.ts`.
 */

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const SKIPPED_FOLDERS = new Set(["node_modules", "dist", "coverage"]);

/** Files in which an address with a real domain is the thing under test. Each one says why; a file that no longer needs its entry fails the second test. */
const ALLOWED: Readonly<Record<string, string>> = {
  "apps/web/test/integration/geocoding-user-agent.test.ts": "an address that is not reserved is the case the contact rule must refuse",
  "apps/web/test/unit/user-agent-reserved-email.test.ts": "an address that is not reserved is the case the contact rule must refuse",
  "apps/web/test/registration/form-script.test.ts": "repeats the placeholder of the guest form (apps/web/src/registration/form-fields.ts)",
  "packages/mail-delivery/test/bounceIngest/parseBounceLine.test.ts": "the parser skips this relay on purpose",
};

const RESERVED_TOP_LEVEL = new Set(["example", "test", "invalid", "localhost", "local", "internal"]);
/** The ending of a file name that looks like an address, such as `logo@2x.png`. */
const FILE_ENDINGS = new Set(["png", "jpg", "jpeg", "gif", "svg", "webp", "css", "js", "ts", "tsx", "json", "pdf", "csv", "xlsx", "txt", "md", "html"]);

const ADDRESS = /(?<![\w.%+-])([\w.%+-]+)@([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi;
/** `user:password@host` in a URL is a login, not an address. */
const LOGIN_IN_URL = /\/\/[^\s/@]*:?$/;

/** True for a name that cannot belong to an organisation: reserved, made up of a label `example`, not a real top level (one letter, digits, a file ending). */
function isReservedDomain(domain: string): boolean {
  const labels = domain
    .toLowerCase()
    .split(".")
    .map((label) => label.replaceAll(/^-+|-+$/g, ""));
  const topLevel = labels.at(-1) ?? "";
  return labels.includes("example") || RESERVED_TOP_LEVEL.has(topLevel) || FILE_ENDINGS.has(topLevel) || topLevel.length < 2 || /^\d+$/.test(topLevel);
}

function filesIn(folder: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return SKIPPED_FOLDERS.has(entry.name) ? [] : filesIn(path);
    return /\.(?:tsx?|mjs|md|html)$/.test(entry.name) ? [path] : [];
  });
}

/** The folders of fixtures: `test` and `e2e` of every app and package, the seeds, and the tests of the repository scripts. */
function fixtureFiles(): string[] {
  const workspaces = ["apps", "packages"].flatMap((group) =>
    readdirSync(join(ROOT, group), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => join(ROOT, group, entry.name)),
  );
  return [
    ...workspaces.flatMap((workspace) => ["test", "e2e"].flatMap((folder) => filesIn(join(workspace, folder)))),
    ...filesIn(join(ROOT, "packages/db/prisma")),
    ...filesIn(join(ROOT, "packages/db/src/scripts")),
    ...filesIn(join(ROOT, "scripts")).filter((file) => /\.test\.[cm]?[jt]s$/.test(file)),
  ];
}

/** Every address with a real-looking domain in a file, as `file:line address`. */
function unreservedAddresses(file: string): string[] {
  const found: string[] = [];
  for (const [index, line] of readFileSync(file, "utf8").split("\n").entries()) {
    for (const match of line.matchAll(ADDRESS)) {
      if (LOGIN_IN_URL.test(line.slice(0, match.index))) continue;
      if (!isReservedDomain(match[2]!)) found.push(`${relative(ROOT, file).replaceAll("\\", "/")}:${index + 1} ${match[0]}`);
    }
  }
  return found;
}

describe("the addresses in fixtures", () => {
  const FILES = fixtureFiles();
  const rel = (file: string) => relative(ROOT, file).replaceAll("\\", "/");

  it("reads the folders it is meant to read", () => {
    expect(FILES.length).toBeGreaterThan(500);
    expect(FILES.map(rel)).toContain("packages/shared/test/fixtureAddresses.test.ts");
  });

  it("use a reserved domain, except in the files that are listed with a reason", () => {
    const offenders = FILES.filter((file) => !(rel(file) in ALLOWED)).flatMap(unreservedAddresses);
    expect(
      offenders,
      "Use an address at example.com, example.org or example.net (a subdomain is fine). An invented name for a company, a person or a venue is in packages/shared/src/syntheticData.ts.",
    ).toEqual([]);
  });

  it("are the only reason for each exception", () => {
    const stale = Object.keys(ALLOWED).filter((file) => !existsSync(join(ROOT, file)) || unreservedAddresses(join(ROOT, file)).length === 0);
    expect(stale, "These files no longer hold an address with a real domain: take them out of ALLOWED.").toEqual([]);
  });
});

describe("a reserved domain", () => {
  it.each(["example.com", "mail.example.org", "a.b.example.net", "example.co", "example-.com", "host.test", "mail.invalid", "db.internal", "127.0.0.1", "2x.png", "b.c"])(
    "includes %s",
    (domain) => {
      expect(isReservedDomain(domain)).toBe(true);
    },
  );

  it.each(["realcompany.com", "mail.partner.io", "acme.pl", "example-corp.com", "examples.org", "mailhop.org"])("excludes %s", (domain) => {
    expect(isReservedDomain(domain)).toBe(false);
  });
});
