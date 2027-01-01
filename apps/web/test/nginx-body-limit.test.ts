import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MAX_IMPORT_BODY_BYTES } from "../src/admin/import-api-routes.js";

function readRepoFile(path: string): string {
  return readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
}

// nginx counts k, m and g in powers of 1024.
function unitBytes(unit: string): number {
  switch (unit.toLowerCase()) {
    case "k":
      return 1024;
    case "m":
      return 1024 * 1024;
    case "g":
      return 1024 * 1024 * 1024;
    default:
      return 1;
  }
}

function nginxBodyLimitBytes(): number {
  const match = /^\s*client_max_body_size\s+(\d+)([kKmMgG]?)\s*;/m.exec(
    readRepoFile("deploy/nginx/default.conf"),
  );
  if (!match) throw new Error("deploy/nginx/default.conf sets no client_max_body_size");
  const [, amount = "", unit = ""] = match;
  return Number(amount) * unitBytes(unit);
}

// The limits of a branding image (2.1 MB) and a font file (5.1 MB) are written inline in app.ts as
// `maxSize: Math.ceil(2.1 * 1024 * 1024)`.
function uploadBodyLimitsInApp(): number[] {
  const source = readRepoFile("apps/web/src/app.ts");
  return [...source.matchAll(/maxSize:\s*Math\.ceil\(([\d.]+)\s*\*\s*1024\s*\*\s*1024\)/g)].map(
    (match) => Math.ceil(Number(match[1]) * 1024 * 1024),
  );
}

describe("the bundled nginx request body limit", () => {
  // Above client_max_body_size nginx answers 413 before the app sees the request, and its default
  // is 1 MB, below an import (5 MB) and a font file (5.1 MB).
  it("is above the largest body the app accepts", () => {
    const uploads = uploadBodyLimitsInApp();
    expect(uploads.length, "the inline body limits of app.ts were not found").toBeGreaterThanOrEqual(2);
    expect(nginxBodyLimitBytes()).toBeGreaterThanOrEqual(Math.max(MAX_IMPORT_BODY_BYTES, ...uploads));
  });
});
