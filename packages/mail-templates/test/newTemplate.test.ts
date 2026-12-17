import { describe, expect, it } from "vitest";
import { compileTemplate } from "../src/compile.js";
import { NEW_TEMPLATE_BODY_MJML, NEW_TEMPLATE_SUBJECT } from "../src/newTemplate.js";
import { validateTemplate } from "../src/validate.js";

describe("the starting text of a new template", () => {
  it("uses only known variables and compiles to email HTML", async () => {
    expect(validateTemplate({ subject: NEW_TEMPLATE_SUBJECT, body: NEW_TEMPLATE_BODY_MJML })).toEqual([]);

    const html = await compileTemplate(NEW_TEMPLATE_BODY_MJML);

    expect(html).toContain("Edit this template before sending.");
  });
});
