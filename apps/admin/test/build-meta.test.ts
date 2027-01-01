import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveAppVersion } from "../build-meta.ts";

const packageVersion = (
  JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")) as {
    version: string;
  }
).version;

describe("resolveAppVersion", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  // The image build passes the version of the published tag as APP_VERSION. Anything that is not a
  // version (an empty build argument, a tag name, a line break) leaves package.json in charge.
  it.each([
    ["", packageVersion],
    ["   ", packageVersion],
    ["0.8.0-beta.1", "0.8.0-beta.1"],
    [" 0.8.0 ", "0.8.0"],
    ["1.2.3-rc.2", "1.2.3-rc.2"],
    ["latest", packageVersion],
    ["0.8", packageVersion],
    ["v0.8.0", packageVersion],
    ["0.8.0-beta.1\nX-Other: 1", packageVersion],
  ])("APP_VERSION %j gives %j", (fromBuild, expected) => {
    vi.stubEnv("APP_VERSION", fromBuild);
    expect(resolveAppVersion()).toBe(expected);
  });
});
