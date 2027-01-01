import { describe, expect, it } from "vitest";
import {
  SYNTHETIC_COMPANIES,
  SYNTHETIC_DEPARTMENTS,
  SYNTHETIC_EVENTS,
  SYNTHETIC_PEOPLE,
  SYNTHETIC_VENUES,
} from "../src/syntheticData.js";

const GUEST_FORM_LIMIT = 100;
const NON_ASCII = /[^\x20-\x7e]/;

describe("the invented companies and departments", () => {
  it("keeps every value distinct inside its list", () => {
    for (const list of [SYNTHETIC_COMPANIES, SYNTHETIC_DEPARTMENTS, SYNTHETIC_VENUES]) {
      const values = Object.values(list);
      expect(new Set(values).size).toBe(values.length);
    }
  });

  it("has the exact sizes that the keys max100 and max200 promise, and no trailing space", () => {
    expect(SYNTHETIC_COMPANIES.max100).toHaveLength(100);
    expect(SYNTHETIC_COMPANIES.max200).toHaveLength(200);
    expect(SYNTHETIC_DEPARTMENTS.max100).toHaveLength(100);
    for (const value of [SYNTHETIC_COMPANIES.max100, SYNTHETIC_COMPANIES.max200, SYNTHETIC_DEPARTMENTS.max100]) {
      expect(value).toBe(value.trim());
    }
  });

  it("keeps every value except max200 inside the 100 characters of the guest form", () => {
    const { max200, ...companies } = SYNTHETIC_COMPANIES;
    expect(max200).toHaveLength(200);
    for (const value of [...Object.values(companies), ...Object.values(SYNTHETIC_DEPARTMENTS)]) {
      expect([...value].length).toBeLessThanOrEqual(GUEST_FORM_LIMIT);
    }
  });

  it("has values that are what their keys say they are", () => {
    expect(SYNTHETIC_COMPANIES.tiny).toHaveLength(2);
    expect(SYNTHETIC_COMPANIES.quotes).toMatch(/".*,|,.*"/);
    expect(SYNTHETIC_COMPANIES.ampersand).toContain("&");
    expect(SYNTHETIC_COMPANIES.formulaPrefix).toMatch(/^[=+\-@]/);
    expect(SYNTHETIC_COMPANIES.long.length).toBeGreaterThan(50);
    expect(SYNTHETIC_COMPANIES.long.length).toBeLessThan(GUEST_FORM_LIMIT);
    for (const key of ["accented", "greek", "cyrillic", "chinese", "japanese", "arabic", "emoji"] as const) {
      expect(SYNTHETIC_COMPANIES[key]).toMatch(NON_ASCII);
    }
    for (const key of ["greek", "cyrillic", "chinese", "japanese", "arabic"] as const) {
      expect(SYNTHETIC_COMPANIES[key]).not.toMatch(/[A-Za-z]/);
    }
    expect(SYNTHETIC_DEPARTMENTS.ampersand).toContain("&");
    expect(SYNTHETIC_DEPARTMENTS.quotes).toContain('"');
    expect(SYNTHETIC_DEPARTMENTS.initialism).toHaveLength(2);
  });
});

describe("the invented people", () => {
  it("writes the single name field from the first and the last name", () => {
    for (const { first, last, name } of Object.values(SYNTHETIC_PEOPLE)) {
      expect(name).toContain(first);
      if (last !== "") expect(name).toContain(last);
    }
  });

  it("has a person with no last name, one with a very long name and one in each other script", () => {
    expect(SYNTHETIC_PEOPLE.mononym.last).toBe("");
    expect(SYNTHETIC_PEOPLE.veryLong.name.length).toBeGreaterThan(60);
    expect(SYNTHETIC_PEOPLE.veryLong.name.length).toBeLessThanOrEqual(GUEST_FORM_LIMIT);
    for (const key of ["cyrillic", "chinese", "arabic"] as const) {
      expect(SYNTHETIC_PEOPLE[key].name).not.toMatch(/[A-Za-z]/);
    }
  });

  it("keeps every name distinct", () => {
    const names = Object.values(SYNTHETIC_PEOPLE).map((person) => person.name);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe("the invented events", () => {
  it("has a slug that is the name in lower case with hyphens", () => {
    for (const { name, slug } of Object.values(SYNTHETIC_EVENTS)) {
      expect(slug).toBe(name.toLowerCase().replaceAll(" ", "-"));
    }
  });
});
