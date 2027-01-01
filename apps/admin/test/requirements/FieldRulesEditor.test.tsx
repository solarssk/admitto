// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FieldRulesEditor } from "../../src/requirements/FieldRulesEditor.js";
import { EMPTY_RULES_DRAFT } from "../../src/requirements/fieldRules.js";

afterEach(cleanup);

describe("FieldRulesEditor", () => {
  it("shows nothing for a type of question that has no length to limit", () => {
    const { container } = render(<FieldRulesEditor type="boolean" draft={EMPTY_RULES_DRAFT} problems={{}} onChange={vi.fn()} saving={false} />);

    expect(container.textContent).toBe("");
  });
});
