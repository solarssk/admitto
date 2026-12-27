import { describe, expect, it } from "vitest";
import { inlineImageFileName } from "../src/inlineImageName.js";
import { PNG_BYTES } from "./inlineImageFixture.js";

describe("inlineImageFileName", () => {
  it.each([
    ["image/png", "logo.png"],
    ["image/jpeg", "logo.jpg"],
    ["image/webp", "logo.webp"],
  ] as const)("names a %s picture %s", (contentType, fileName) => {
    expect(inlineImageFileName({ contentId: "logo", contentType, content: PNG_BYTES })).toBe(fileName);
  });
});
