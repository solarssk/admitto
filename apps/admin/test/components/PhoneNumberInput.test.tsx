// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PhoneNumberInput } from "../../src/components/PhoneNumberInput.js";

afterEach(cleanup);

const noop = () => undefined;

describe("PhoneNumberInput", () => {
  it("describes the number box by the text under the row when there is one", () => {
    render(<PhoneNumberInput id="phone" label="Phone" countryLabel="Country code" value="" onChange={noop} hint="Digits only" />);

    const box = screen.getByLabelText("Phone");
    expect(box.getAttribute("aria-describedby")).toBe("phone-hint");
    expect(document.getElementById("phone-hint")?.textContent).toBe("Digits only");
  });

  it("leaves out the text under the row, and the link to it, when there is none", () => {
    render(<PhoneNumberInput id="phone" label="Phone" countryLabel="Country code" value="" onChange={noop} />);

    expect(screen.getByLabelText("Phone").hasAttribute("aria-describedby")).toBe(false);
    expect(document.getElementById("phone-hint")).toBeNull();
  });
});
