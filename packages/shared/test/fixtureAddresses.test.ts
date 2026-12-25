import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * A fixture never holds the mail domain or the web host of a real organisation. An address in a test, an end-to-end spec, a seed or a data file (CSV,
 * JSON, SQL) uses a reserved domain (`example.com`, `example.org`, `example.net`, their subdomains, a name ending in `.test` or `.invalid`), so no fixture
 * names a company that could object and none could ever send a mail to one. A URL does the same, or names a service that Admitto itself
 * calls (`SERVICE_HOSTS`). This test reads those files the way `time-look.test.ts` in the admin reads the stylesheets, as text: an address
 * or a URL that a test assembles in code is out of its reach. The invented names to use instead are in `syntheticData.ts`.
 */

const THIS_FILE = fileURLToPath(import.meta.url);
const ROOT = join(dirname(THIS_FILE), "../../..");
const SKIPPED_FOLDERS = new Set(["node_modules", "dist", "coverage"]);

/** Files in which an address with a real domain is the thing under test. Each one says why; a file that no longer needs its entry fails the second test. */
const ALLOWED: Readonly<Record<string, string>> = {
  "apps/web/test/integration/geocoding-user-agent.test.ts": "an address that is not reserved is the case the contact rule must refuse",
  "apps/web/test/unit/user-agent-reserved-email.test.ts": "an address that is not reserved is the case the contact rule must refuse",
  "apps/web/test/registration/form-script.test.ts": "repeats the placeholder of the guest form (apps/web/src/registration/form-fields.ts)",
  "packages/mail-delivery/test/bounceIngest/parseBounceLine.test.ts": "the parser skips this relay on purpose",
};

/** Single addresses that are the case under test, wherever they stand. Each one says why; one that no file holds any more fails the second test. */
const ALLOWED_ADDRESSES: ReadonlyMap<string, string> = new Map([
  ["sender@example.co", "the mail form must accept a two-character top level, and no reserved name has one"],
  ["events@nethervane.xn--p1ai", "the contact link of the guest form must accept a top level in the xn-- form, and no reserved name has one"],
]);

/**
 * The hosts of services that Admitto itself calls or links to. A URL in a fixture may point at one, because the code under test does.
 * Each one says what for, and covers its subdomains; one that no fixture uses any more fails the third test of "the URLs in fixtures".
 */
const SERVICE_HOSTS: Readonly<Record<string, string>> = {
  "google.com": "Google sign-in and Maps links",
  "googleapis.com": "Google sign-in and APIs",
  "goo.gl": "short Google Maps links",
  "microsoft.com": "Microsoft Graph and sign-in claims",
  "microsoftonline.com": "Microsoft Entra sign-in",
  "windows.net": "Microsoft token issuer",
  "azure.com": "Power Automate and Azure webhooks",
  "cloudflare.com": "Cloudflare Turnstile and the page security policy",
  "cloudflareaccess.com": "Cloudflare Access sign-in",
  "cloudflareinsights.com": "Cloudflare beacon in the page security policy",
  "open-meteo.com": "weather forecast",
  "met.no": "weather forecast",
  "openstreetmap.org": "Nominatim search and map tiles",
  "carto.com": "map tiles",
  "cartocdn.com": "map tiles",
  "apple.com": "Apple Maps links",
  "github.com": "GitHub API in the repository scripts",
  "slack.com": "Slack webhooks",
  "discord.com": "Discord webhooks",
  "jsdelivr.net": "a CDN origin in the page security policy",
  "w3.org": "an XML namespace",
  "openxmlformats.org": "an XLSX namespace",
};

/** Single hosts that are neither reserved nor a service. Each one says why; one that no file holds any more fails the same test. */
const ALLOWED_HOSTS: ReadonlyMap<string, string> = new Map([
  ["auth.example.lan", "the private-network example of SSO_PRIVATE_DESTINATION_ALLOWLIST in .env.example; .lan is not a delegated top level"],
]);

/** The names RFC 2606 keeps for examples. Each one, and every subdomain of it, belongs to no organisation. */
const RESERVED_DOMAINS = ["example.com", "example.org", "example.net"];
const RESERVED_TOP_LEVEL = new Set(["example", "test", "invalid", "localhost", "local", "internal"]);
/**
 * The ending of a file name that looks like an address, such as `logo@2x.png` or `private@example.com.csv`. None of them is a delegated
 * top-level domain (the second test of "a file ending" checks it), so an address that ends in one is a file name. `md` is not here:
 * it is the top level of Moldova.
 */
const FILE_ENDINGS = new Set(["png", "jpg", "jpeg", "gif", "svg", "webp", "css", "js", "ts", "tsx", "json", "pdf", "csv", "xlsx", "txt", "html"]);

const ADDRESS = /(?<![\w.%+-])([\w.%+-]+)@([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi;
/** `user:password@host` in a URL is a login, not an address. */
const LOGIN_IN_URL = /\/\/[^\s/@]*:?$/;

/**
 * True for a name that cannot belong to an organisation: example.com, example.org or example.net or a subdomain of one, a reserved top
 * level, or not a real top level (one letter, digits, a file ending). A label `example` anywhere else proves nothing: example.co is a
 * different name.
 */
function isReservedDomain(domain: string): boolean {
  const name = domain.toLowerCase();
  const topLevel = name.split(".").at(-1) ?? "";
  const underReserved = RESERVED_DOMAINS.some((reserved) => name === reserved || name.endsWith(`.${reserved}`));
  return underReserved || RESERVED_TOP_LEVEL.has(topLevel) || FILE_ENDINGS.has(topLevel) || topLevel.length < 2 || /^\d+$/.test(topLevel);
}

/** The formats of a fixture that are text and are read as UTF-8: code, scripts, documents, and data such as a CSV file, a JSON file or a SQL dump. A spreadsheet, a PDF or an image is binary and is left out. */
function isTextFixture(fileName: string): boolean {
  return /\.(?:[cm]?[jt]sx?|md|html?|csv|tsv|json|sql|txt|eml|ics|xml|ya?ml|toml|sh|prisma)$/i.test(fileName);
}

function filesIn(folder: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return SKIPPED_FOLDERS.has(entry.name) ? [] : filesIn(path);
    return isTextFixture(entry.name) ? [path] : [];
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

/** A label never ends with a hyphen, so hyphens after the last label are punctuation, as in `see gone@example.com-`. */
function withoutTrailingHyphens(domain: string): string {
  let end = domain.length;
  while (end > 0 && domain.charAt(end - 1) === "-") end -= 1;
  return domain.slice(0, end);
}

/** Every address with a real-looking domain in a text, as `[line, address]`. */
function unreservedIn(text: string): Array<[number, string]> {
  const found: Array<[number, string]> = [];
  for (const [index, line] of text.split("\n").entries()) {
    for (const match of line.matchAll(ADDRESS)) {
      if (LOGIN_IN_URL.test(line.slice(0, match.index)) || ALLOWED_ADDRESSES.has(match[0].toLowerCase())) continue;
      if (!isReservedDomain(withoutTrailingHyphens(match[2]!))) found.push([index + 1, match[0]]);
    }
  }
  return found;
}

/** Every address with a real-looking domain in a file, as `file:line address`. */
function unreservedAddresses(file: string): string[] {
  const name = relative(ROOT, file).replaceAll("\\", "/");
  return unreservedIn(readFileSync(file, "utf8")).map(([line, address]) => `${name}:${line} ${address}`);
}

/** The host of a URL, behind a scheme and an optional login: `https://host`, `https://user:secret@host:8443/path`. A host that a template cuts short (`https://${host}`) does not match. */
const URL_HOST = /\b[a-z][a-z0-9+.-]*:\/\/(?:[^\s/@'"`]*@)?([a-z0-9][a-z0-9._-]*)/gi;

/** A host that a sentence or a template cuts short ends in a dot or a hyphen (`tickets.example.com.`, `forecast-${id}`); neither belongs to the name. */
function withoutTrailingDotsAndHyphens(host: string): string {
  let end = host.length;
  while (end > 0 && (host.charAt(end - 1) === "." || host.charAt(end - 1) === "-")) end -= 1;
  return host.slice(0, end);
}

function isServiceHost(host: string): boolean {
  return Object.keys(SERVICE_HOSTS).some((service) => host === service || host.endsWith(`.${service}`));
}

/** True for a host that names no organisation: a single word (`localhost`, `app`), an IP number, a reserved domain, a service of Admitto or a listed host. */
function isAllowedHost(host: string): boolean {
  if (!host.includes(".") || /^[\d.]+$/.test(host)) return true;
  return isReservedDomain(host) || ALLOWED_HOSTS.has(host) || isServiceHost(host);
}

/** Every URL host in a text, as `[line, host]`. */
function hostsIn(text: string): Array<[number, string]> {
  return text.split("\n").flatMap((line, index) =>
    [...line.matchAll(URL_HOST)].map((match): [number, string] => [index + 1, withoutTrailingDotsAndHyphens(match[1]!.toLowerCase())]),
  );
}

/** Every URL host in a text that no organisation owns and no service of Admitto uses, as `[line, host]`. */
function unlistedHostsIn(text: string): Array<[number, string]> {
  return hostsIn(text).filter(([, host]) => !isAllowedHost(host));
}

/** Every such host in a file, as `file:line host`. */
function unlistedHosts(file: string): string[] {
  const name = relative(ROOT, file).replaceAll("\\", "/");
  return unlistedHostsIn(readFileSync(file, "utf8")).map(([line, host]) => `${name}:${line} ${host}`);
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

    const others = FILES.filter((file) => file !== THIS_FILE);
    const unused = [...ALLOWED_ADDRESSES.keys()].filter((address) => !others.some((file) => readFileSync(file, "utf8").toLowerCase().includes(address)));
    expect(unused, "No file holds these addresses any more: take them out of ALLOWED_ADDRESSES.").toEqual([]);
  });
});

describe("a reserved domain", () => {
  it.each(["example.com", "mail.example.org", "a.b.example.net", "host.test", "mail.invalid", "db.internal", "127.0.0.1", "2x.png", "b.c"])(
    "includes %s",
    (domain) => {
      expect(isReservedDomain(domain)).toBe(true);
    },
  );

  it.each([
    "realcompany.com",
    "mail.partner.io",
    "acme.pl",
    "example-corp.com",
    "examples.org",
    "mailhop.org",
    "notexample.com",
    "example.co",
    "example.partner.io",
    "example.customer.org",
    "example.com.partner.io",
    "example-.com",
    "company.md",
    "example.com.md",
  ])("excludes %s", (domain) => {
    expect(isReservedDomain(domain)).toBe(false);
  });
});

/** The top-level domains that the admin mail form accepts: a snapshot of the IANA list (apps/admin/src/settings/knownTlds.ts). */
function delegatedTopLevels(): Set<string> {
  const source = readFileSync(join(ROOT, "apps/admin/src/settings/knownTlds.ts"), "utf8");
  const list = source.slice(source.indexOf("KNOWN_TLD_LIST ="), source.indexOf("export const KNOWN_TLDS"));
  return new Set([...list.matchAll(/"([^"]*)"/g)].flatMap((match) => match[1]!.split(/\s+/)).filter(Boolean));
}

describe("a file ending", () => {
  it("is never a delegated top-level domain, so an address that ends in one is a file name", () => {
    const delegated = delegatedTopLevels();
    expect(delegated.size).toBeGreaterThan(1000);
    expect([...FILE_ENDINGS].filter((ending) => delegated.has(ending))).toEqual([]);
  });

  it("hides a file named after an address and an image, but not an address on .md", () => {
    expect(unreservedIn("upload private@example.com.csv and logo@2x.png")).toEqual([]);
    expect(unreservedIn(at("guest", "company.md"))).toEqual([[1, at("guest", "company.md")]]);
  });
});

/** `local@domain`, assembled here so that this file holds no address with a real-looking domain of its own. */
const at = (local: string, domain: string) => `${local}@${domain}`;

describe("the addresses it finds", () => {
  it("takes hyphens after the last label for punctuation", () => {
    expect(unreservedIn("see gone@example.com- and gone@a.example.org--, not gone@b.example.net-.")).toEqual([]);
  });

  it("finds a label that starts or ends with a hyphen, and any name that only looks like a reserved one", () => {
    const addresses = [at("a", "-example.com"), at("b", "example-.com"), at("c", "example.co"), at("d", "example.partner.io")];
    expect(unreservedIn(addresses.join("\n"))).toEqual(addresses.map((address, index) => [index + 1, address]));
  });

  it("skips an address that is listed as the case under test, and only that one", () => {
    expect(unreservedIn(`sender@example.co and ${at("other", "example.co")}`)).toEqual([[1, at("other", "example.co")]]);
  });
});

describe("the files it reads", () => {
  it.each([
    "spec.test.ts",
    "page.html",
    "README.md",
    "people.csv",
    "rows.tsv",
    "attendees.json",
    "dump.sql",
    "notes.txt",
    "bounce.eml",
    "invite.ics",
    "feed.xml",
    "PEOPLE.CSV",
    "run.sh",
    "config.yaml",
    "lock.toml",
    "schema.prisma",
    "setup.cjs",
    "view.jsx",
  ])(
    "includes %s",
    (name) => {
      expect(isTextFixture(name)).toBe(true);
    },
  );

  it.each(["import.xlsx", "report.pdf", "logo.png", "font.woff2", "archive.zip"])("leaves out the binary file %s", (name) => {
    expect(isTextFixture(name)).toBe(false);
  });

  it("reads a data fixture and finds the real domain in it", () => {
    const realLooking = at("guest", "realcompany.com");
    const folder = mkdtempSync(join(tmpdir(), "fixture-addresses-"));
    try {
      for (const name of ["people.csv", "rows.json", "dump.sql", "import.xlsx"]) writeFileSync(join(folder, name), `${realLooking}\n`);
      const files = filesIn(folder).map((file) => relative(folder, file)).sort();
      expect(files).toEqual(["dump.sql", "people.csv", "rows.json"]);
      expect(filesIn(folder).flatMap(unreservedAddresses)).toHaveLength(3);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

describe("the URLs in fixtures", () => {
  const FILES = fixtureFiles();

  it("point at a reserved domain or at a service of Admitto, except where a host is listed with a reason", () => {
    expect(
      FILES.flatMap(unlistedHosts),
      "Use a host at example.com, example.org or example.net (a subdomain is fine). A service that Admitto itself calls goes into SERVICE_HOSTS with what it is for.",
    ).toEqual([]);
  });

  it("are the only reason for each listed service and host", () => {
    const hosts = FILES.filter((file) => file !== THIS_FILE).flatMap((file) => hostsIn(readFileSync(file, "utf8")).map(([, host]) => host));
    const unusedServices = Object.keys(SERVICE_HOSTS).filter((service) => !hosts.some((host) => host === service || host.endsWith(`.${service}`)));
    expect(unusedServices, "No fixture uses these services any more: take them out of SERVICE_HOSTS.").toEqual([]);
    const unusedHosts = [...ALLOWED_HOSTS.keys()].filter((host) => !hosts.includes(host));
    expect(unusedHosts, "No fixture holds these hosts any more: take them out of ALLOWED_HOSTS.").toEqual([]);
  });
});

/** `https://host`, assembled here so that this file holds no URL with a real-looking host of its own. */
const url = (host: string, rest = "/") => `https://${host}${rest}`;

describe("the URL hosts it finds", () => {
  it("finds a real-looking host, also behind a login, a port or another scheme", () => {
    const text = [url("realcompany.com"), `https://${"user:secret"}@${"mail.partner.io"}/`, url("cdn.partner.io:8443", "/x.js"), `wss://${"push.partner.io"}`].join("\n");
    expect(unlistedHostsIn(text)).toEqual([
      [1, "realcompany.com"],
      [2, "mail.partner.io"],
      [3, "cdn.partner.io"],
      [4, "push.partner.io"],
    ]);
  });

  it("finds a name that only looks like a service", () => {
    const hosts = ["accounts.google.com.partner.io", "notgoogle.com", "google.com.example.co", "insecure.com"];
    expect(unlistedHostsIn(hosts.map((host) => url(host)).join("\n")).map(([, host]) => host)).toEqual(hosts);
  });

  it("takes a dot after the host for the end of a sentence", () => {
    expect(unlistedHostsIn(`see ${url("realcompany.com", "")}.`)).toEqual([[1, "realcompany.com"]]);
  });

  it("skips a reserved name, a service, one word, an IP number and a template placeholder", () => {
    const skipped = ["example.com", "files.example.org", "mail.example.net.", "app.test", "db.internal", "localhost:3000", "app", "203.0.113.4", "accounts.google.com", "login.microsoftonline.com"];
    expect(unlistedHostsIn([...skipped.map((host) => url(host)), "https://${host}/x", "https://forecast-${id}.example.com/"].join("\n"))).toEqual([]);
  });

  it("skips a host that is listed as the case under test, and only that one", () => {
    expect(unlistedHostsIn(`${url("auth.example.lan")} ${url("other.example.lan")}`)).toEqual([[1, "other.example.lan"]]);
  });
});
