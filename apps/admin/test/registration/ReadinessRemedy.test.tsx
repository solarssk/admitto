// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ReadinessRemedy } from "../../src/registration/AccessReadinessCard.js";

afterEach(cleanup);

describe("ReadinessRemedy", () => {
  it("shows nothing for a check that has nothing to put right", () => {
    const { container } = render(<ReadinessRemedy eventId="evt-1" remedy={undefined} />);

    expect(container.textContent).toBe("");
  });
});
