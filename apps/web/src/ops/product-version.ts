import { readFileSync } from "node:fs";
import { join } from "node:path";
import { findAdmittoRepoRoot } from "./repo-root.js";

let cachedVersion: string | undefined;

// A published image gets the version of its tag as APP_VERSION (Dockerfile, publish-container.yml):
// package.json changes only in the release commit, so a pre-release would show the last release.
// The admin build reads it the same way (apps/admin/build-meta.ts). Two flat patterns: one pattern
// with an optional suffix has a nested quantifier, which security/detect-unsafe-regex rejects.
const RELEASE_VERSION_PATTERN = /^\d+\.\d+\.\d+$/;
const PRERELEASE_VERSION_PATTERN = /^\d+\.\d+\.\d+-[0-9A-Za-z.-]+$/;

function isBuildVersion(value: string): boolean {
  return RELEASE_VERSION_PATTERN.test(value) || PRERELEASE_VERSION_PATTERN.test(value);
}

/** Product semver from `APP_VERSION` when the image build set it, else from root `package.json` (not workspace package versions). */
export function resolveProductVersion(): string {
  if (cachedVersion) return cachedVersion;
  const fromBuild = process.env.APP_VERSION?.trim();
  if (fromBuild && isBuildVersion(fromBuild)) {
    cachedVersion = fromBuild;
    return cachedVersion;
  }
  try {
    const root = findAdmittoRepoRoot();
    if (!root) {
      cachedVersion = "unknown";
      return cachedVersion;
    }
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- path joined from trusted repo root or upload dir
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version?: string };
    cachedVersion = typeof pkg.version === "string" ? pkg.version : "unknown";
  } catch {
    cachedVersion = "unknown";
  }
  return cachedVersion;
}

/** @internal test helper */
export function resetProductVersionCache(): void {
  cachedVersion = undefined;
}
