import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

interface Manifest {
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

function readManifest(directory: string): Manifest {
  const url = new URL(`../../../${directory}/package.json`, import.meta.url);
  return JSON.parse(readFileSync(url, "utf8")) as Manifest;
}

describe("production dependencies of the server", () => {
  // `npm prune --omit=dev` ignores a library that a workspace package lists as a peer and a dev
  // dependency (@admitto/ui does this for react), so the server must list it to keep it in the image.
  it("lists every peer dependency of the workspace packages it depends on", () => {
    const provided = new Set(Object.keys(readManifest("apps/web").dependencies ?? {}));
    const missing: string[] = [];
    for (const name of provided) {
      if (!name.startsWith("@admitto/")) continue;
      const peers = Object.keys(readManifest(`packages/${name.slice("@admitto/".length)}`).peerDependencies ?? {});
      for (const peer of peers) {
        if (!provided.has(peer)) missing.push(`${name} needs ${peer}`);
      }
    }
    expect(missing, "add these to dependencies in apps/web/package.json").toEqual([]);
  });
});
