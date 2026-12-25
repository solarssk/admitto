import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetProductVersionCache, resolveProductVersion } from "../src/ops/product-version.js";

function readPackageVersion(): string {
  const url = new URL("../../../package.json", import.meta.url);
  return (JSON.parse(readFileSync(url, "utf8")) as { version: string }).version;
}

describe("resolveProductVersion", () => {
  beforeEach(() => {
    resetProductVersionCache();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    resetProductVersionCache();
  });

  it("reads package.json when the image build passed no version", () => {
    vi.stubEnv("APP_VERSION", "");
    expect(resolveProductVersion()).toBe(readPackageVersion());
  });

  it("shows the version of the published tag, a pre-release included", () => {
    vi.stubEnv("APP_VERSION", "0.8.0-beta.1");
    expect(resolveProductVersion()).toBe("0.8.0-beta.1");
  });

  it("keeps the first answer, as before", () => {
    vi.stubEnv("APP_VERSION", "0.8.0-beta.1");
    resolveProductVersion();
    vi.stubEnv("APP_VERSION", "0.9.0");
    expect(resolveProductVersion()).toBe("0.8.0-beta.1");
  });

  it("ignores a value that is not a version", () => {
    vi.stubEnv("APP_VERSION", "latest\r\nX-Other: 1");
    expect(resolveProductVersion()).toBe(readPackageVersion());
  });
});
