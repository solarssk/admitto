// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { SYNTHETIC_COMPANIES, SYNTHETIC_DEPARTMENTS, SYNTHETIC_PEOPLE } from "@admitto/shared/synthetic-data";
import { afterEach, describe, expect, it } from "vitest";
import type { AttendeeCardDto } from "../../src/api/types.js";
import { AttendeeCard } from "../../src/checkin/AttendeeCard.js";

afterEach(() => {
  cleanup();
});

function baseCard(overrides: Partial<AttendeeCardDto> = {}): AttendeeCardDto {
  return {
    id: "att-1",
    name: "Anna Alpha",
    company: null,
    department: null,
    ticket_type: "vip",
    check_in_status: "admitted",
    admitted_at: "2026-09-01T09:44:00.000Z",
    items: [],
    notes: [],
    blocked: false,
    ...overrides,
  };
}

function renderCard(overrides: Partial<AttendeeCardDto>) {
  render(<AttendeeCard card={baseCard(overrides)} eventTimezone="UTC" canAct={true} />);
}

describe("AttendeeCard, company and department separator", () => {
  it.each(Object.entries(SYNTHETIC_COMPANIES))(
    "keeps the separator attached to the company, not a standalone flex item, when both are set (%s)",
    (_shape, company) => {
      renderCard({ company, department: SYNTHETIC_DEPARTMENTS.oneWord });

      const companyLabel = screen.getByText(company).closest("span");
      expect(companyLabel?.textContent).toBe(`${company} ·`);
      expect(screen.getByText(SYNTHETIC_DEPARTMENTS.oneWord)).toBeTruthy();
    },
  );

  it.each(Object.entries(SYNTHETIC_DEPARTMENTS))(
    "shows a department of this shape after the company (%s)",
    (_shape, department) => {
      renderCard({ company: SYNTHETIC_COMPANIES.oneWord, department });

      expect(screen.getByText(SYNTHETIC_COMPANIES.oneWord).textContent).toBe(`${SYNTHETIC_COMPANIES.oneWord} ·`);
      expect(screen.getByText(department)).toBeTruthy();
    },
  );

  it.each(Object.entries(SYNTHETIC_COMPANIES))(
    "shows the company alone with no separator when the department is missing (%s)",
    (_shape, company) => {
      renderCard({ company, department: null });

      expect(screen.getByText(company).textContent).toBe(company);
      expect(screen.queryByText("·")).toBeNull();
    },
  );

  it.each(Object.entries(SYNTHETIC_DEPARTMENTS))(
    "shows the department alone with no separator when the company is missing (%s)",
    (_shape, department) => {
      renderCard({ company: null, department });

      expect(screen.getByText(department)).toBeTruthy();
      expect(screen.queryByText("·")).toBeNull();
    },
  );
});

describe("AttendeeCard, name of the guest", () => {
  it.each(Object.entries(SYNTHETIC_PEOPLE))("shows the name as it was typed (%s)", (_shape, person) => {
    renderCard({ name: person.name });

    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(person.name);
  });
});
