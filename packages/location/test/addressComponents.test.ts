import { describe, expect, it } from "vitest";
import {
  EMPTY_ADDRESS_COMPONENTS,
  addressComponentsFromNominatimLabel,
  addressComponentsFromParts,
  isAddressComponentsEmpty,
  isAddressComponentsSparse,
  mergeAddressComponents,
  normalizeAddressComponents,
  parseStoredAddressComponents,
  preferNumberedStreet,
  streetLineLooksNumbered,
  formatDirectionsAddressFromComponents,
} from "../src/addressComponents.js";

describe("addressComponentsFromParts", () => {
  it("maps Nominatim parts onto the grid fields", () => {
    expect(
      addressComponentsFromParts({
        name: "Stadion Valdrenn",
        street: "Brzozowa",
        housenumber: "3",
        postcode: "01-835",
        city: "Warsaw",
        state: "Masovian Voivodeship",
        country: "Poland",
      }),
    ).toEqual({
      object_name: "Stadion Valdrenn",
      street: "Brzozowa 3",
      postcode: "01-835",
      city: "Warsaw",
      region: "Masovian Voivodeship",
      country: "Poland",
    });
  });
});

describe("addressComponentsFromNominatimLabel", () => {
  it("parses a Polish amenity label into street/city/region/country", () => {
    expect(
      addressComponentsFromNominatimLabel(
        "Szafirowe Zakątki, 24, Łąkowa, Śródmieście, Warszawa, województwo mazowieckie, Polska",
        "Szafirowe Zakątki",
      ),
    ).toEqual({
      object_name: "Szafirowe Zakątki",
      street: "Łąkowa 24",
      postcode: null,
      city: "Warszawa",
      region: "województwo mazowieckie",
      country: "Polska",
    });
  });

  it("extracts the postcode when the label carries one", () => {
    expect(
      addressComponentsFromNominatimLabel(
        "Szafirowe Zakątki, 24, Łąkowa, Śródmieście, Warszawa, województwo mazowieckie, 00-731, Polska",
        "Szafirowe Zakątki",
      ),
    ).toEqual({
      object_name: "Szafirowe Zakątki",
      street: "Łąkowa 24",
      postcode: "00-731",
      city: "Warszawa",
      region: "województwo mazowieckie",
      country: "Polska",
    });
  });

  it("uses the first leftover segment as street when no housenumber is present", () => {
    expect(
      addressComponentsFromNominatimLabel(
        "Some Venue, Łąkowa, Śródmieście, Warszawa, Polska",
        "Some Venue",
      ),
    ).toEqual({
      object_name: "Some Venue",
      street: "Łąkowa",
      postcode: null,
      city: "Warszawa",
      region: null,
      country: "Polska",
    });
  });

  it("returns empty components for a blank label", () => {
    expect(addressComponentsFromNominatimLabel("   ", "Only Name")).toEqual({
      ...EMPTY_ADDRESS_COMPONENTS,
      object_name: "Only Name",
    });
  });

  it("parses housenumber glued onto the street segment", () => {
    expect(
      addressComponentsFromNominatimLabel(
        "Valdrenn Arena, Nabrzeże Żeglarskie 1, Warszawa, województwo mazowieckie, Polska",
        "Valdrenn Arena",
      ),
    ).toEqual({
      object_name: "Valdrenn Arena",
      street: "Nabrzeże Żeglarskie 1",
      postcode: null,
      city: "Warszawa",
      region: "województwo mazowieckie",
      country: "Polska",
    });
  });

  it("parses housenumber not in the first leftover segment", () => {
    expect(
      addressComponentsFromNominatimLabel("Venue, Łąkowa, 12, Warszawa, Polska", "Venue"),
    ).toEqual({
      object_name: "Venue",
      street: "Łąkowa 12",
      postcode: null,
      city: "Warszawa",
      region: null,
      country: "Polska",
    });
  });

  it("returns null street when leftovers are only a house number", () => {
    expect(
      addressComponentsFromNominatimLabel("Venue, 12, Warszawa, Polska", "Venue"),
    ).toEqual({
      object_name: "Venue",
      street: null,
      postcode: null,
      city: "Warszawa",
      region: null,
      country: "Polska",
    });
  });

  it("returns null street when every leftover segment was consumed as country/city", () => {
    expect(addressComponentsFromNominatimLabel("Venue, Polska", "Venue")).toEqual({
      object_name: "Venue",
      street: null,
      postcode: null,
      city: null,
      region: null,
      country: "Polska",
    });
  });

  it("keeps leading segments when the POI name is not the first label token", () => {
    expect(
      addressComponentsFromNominatimLabel("24, Łąkowa, Warszawa, Polska", "Other Name"),
    ).toEqual({
      object_name: "Other Name",
      street: "Łąkowa 24",
      postcode: null,
      city: "Warszawa",
      region: null,
      country: "Polska",
    });
  });
});

describe("preferNumberedStreet / streetLineLooksNumbered", () => {
  it("detects a trailing house number on a street line", () => {
    expect(streetLineLooksNumbered("Nabrzeże Żeglarskie 1")).toBe(true);
    expect(streetLineLooksNumbered("12 Main Street")).toBe(true);
    expect(streetLineLooksNumbered("12A")).toBe(true);
    expect(streetLineLooksNumbered("Dr. Sunil Raman Road")).toBe(false);
    expect(streetLineLooksNumbered(null)).toBe(false);
    expect(streetLineLooksNumbered("   ")).toBe(false);
  });

  it("overwrites a street-only primary with a numbered fallback", () => {
    expect(
      preferNumberedStreet(
        {
          ...EMPTY_ADDRESS_COMPONENTS,
          object_name: "Stadium",
          street: "Nabrzeże Żeglarskie",
          city: "Warszawa",
          country: "Polska",
        },
        {
          ...EMPTY_ADDRESS_COMPONENTS,
          street: "Nabrzeże Żeglarskie 1",
          city: "Warszawa",
          country: "Polska",
        },
      ).street,
    ).toBe("Nabrzeże Żeglarskie 1");
  });

  it("keeps the primary street when it is already numbered", () => {
    expect(
      preferNumberedStreet(
        {
          ...EMPTY_ADDRESS_COMPONENTS,
          street: "Main 1",
          city: "Warsaw",
        },
        {
          ...EMPTY_ADDRESS_COMPONENTS,
          street: "Other 9",
          city: "Warsaw",
        },
      ).street,
    ).toBe("Main 1");
  });

  it("prefers a fallback that appends a house number to a numeric street name", () => {
    expect(
      preferNumberedStreet(
        {
          ...EMPTY_ADDRESS_COMPONENTS,
          street: "Route 66",
          city: "Springfield",
        },
        {
          ...EMPTY_ADDRESS_COMPONENTS,
          street: "Route 66 100",
          city: "Springfield",
        },
      ).street,
    ).toBe("Route 66 100");
  });

  it("treats null streets as empty when deciding whether a fallback extends the primary", () => {
    expect(
      preferNumberedStreet(
        { ...EMPTY_ADDRESS_COMPONENTS, street: null, city: "Warsaw" },
        { ...EMPTY_ADDRESS_COMPONENTS, street: "Main 1", city: "Warsaw" },
      ).street,
    ).toBe("Main 1");
    expect(
      preferNumberedStreet(
        { ...EMPTY_ADDRESS_COMPONENTS, street: "Main", city: "Warsaw" },
        { ...EMPTY_ADDRESS_COMPONENTS, street: null, city: "Warsaw" },
      ).street,
    ).toBe("Main");
  });
});

describe("isAddressComponentsSparse / mergeAddressComponents", () => {
  it("treats null/empty and name-only grids as sparse", () => {
    expect(isAddressComponentsSparse(null)).toBe(true);
    expect(isAddressComponentsSparse(EMPTY_ADDRESS_COMPONENTS)).toBe(true);
    expect(
      isAddressComponentsSparse({
        ...EMPTY_ADDRESS_COMPONENTS,
        object_name: "POI",
      }),
    ).toBe(true);
    expect(
      isAddressComponentsSparse({
        ...EMPTY_ADDRESS_COMPONENTS,
        object_name: "POI",
        street: "Main St",
      }),
    ).toBe(false);
  });

  it("fills null fields from the fallback without overwriting set values", () => {
    expect(
      mergeAddressComponents(
        {
          object_name: null,
          street: null,
          postcode: null,
          city: null,
          region: null,
          country: null,
        },
        {
          object_name: "Fallback POI",
          street: "Main 1",
          postcode: "00-001",
          city: "Warsaw",
          region: "Mazovia",
          country: "Poland",
        },
      ),
    ).toEqual({
      object_name: "Fallback POI",
      street: "Main 1",
      postcode: "00-001",
      city: "Warsaw",
      region: "Mazovia",
      country: "Poland",
    });
  });
});

describe("normalizeAddressComponents", () => {
  it("passes null through as clear", () => {
    expect(normalizeAddressComponents(null)).toBeNull();
  });

  it("passes undefined through as omitted", () => {
    expect(normalizeAddressComponents(undefined)).toBeUndefined();
  });

  it("trims and nulls empty strings", () => {
    expect(
      normalizeAddressComponents({
        object_name: "  Arena  ",
        street: "  ",
        postcode: null,
        city: "Warsaw",
        region: undefined,
        country: "Poland",
      }),
    ).toEqual({
      object_name: "Arena",
      street: null,
      postcode: null,
      city: "Warsaw",
      region: null,
      country: "Poland",
    });
  });

  it("rejects non-objects", () => {
    expect(() => normalizeAddressComponents("nope")).toThrow(/object or null/);
  });

  it("rejects non-string field values", () => {
    expect(() => normalizeAddressComponents({ city: 12 })).toThrow(/must be a string or null/);
  });

  it("truncates components longer than the max length", () => {
    const long = "x".repeat(250);
    expect(normalizeAddressComponents({ city: long })?.city).toHaveLength(200);
  });
});

describe("parseStoredAddressComponents / isAddressComponentsEmpty", () => {
  it("treats empty components as empty", () => {
    expect(isAddressComponentsEmpty(null)).toBe(true);
    expect(isAddressComponentsEmpty(EMPTY_ADDRESS_COMPONENTS)).toBe(true);
    expect(parseStoredAddressComponents(EMPTY_ADDRESS_COMPONENTS)).toBeNull();
  });

  it("returns null when the stored value is omitted or null", () => {
    expect(parseStoredAddressComponents(undefined)).toBeNull();
    expect(parseStoredAddressComponents(null)).toBeNull();
  });

  it("returns null for corrupt JSON", () => {
    expect(parseStoredAddressComponents({ object_name: 12 })).toBeNull();
  });

  it("returns normalized non-empty stored components", () => {
    expect(
      parseStoredAddressComponents({
        object_name: "Hall",
        street: null,
        postcode: null,
        city: "Warsaw",
        region: null,
        country: null,
      }),
    ).toEqual({
      object_name: "Hall",
      street: null,
      postcode: null,
      city: "Warsaw",
      region: null,
      country: null,
    });
  });
});

describe("formatDirectionsAddressFromComponents", () => {
  it("falls back to the long label when the grid is empty", () => {
    expect(formatDirectionsAddressFromComponents(null, "  Hall, City  ")).toBe("Hall, City");
    expect(formatDirectionsAddressFromComponents(EMPTY_ADDRESS_COMPONENTS, null)).toBe("");
  });

  it("formats a structured grid address for attendees", () => {
    expect(
      formatDirectionsAddressFromComponents({
        object_name: "Arena",
        street: "Main 1",
        postcode: "00-001",
        city: "Warsaw",
        region: null,
        country: "Poland",
      }),
    ).toContain("Main 1");
  });

  it("prefers formatted_address when the grid is name-only (sparse)", () => {
    expect(
      formatDirectionsAddressFromComponents(
        {
          object_name: "Szafirowe Zakątki",
          street: null,
          postcode: null,
          city: null,
          region: null,
          country: null,
        },
        "Poland, Warszawa - Szafirowe Zakątki",
      ),
    ).toBe("Poland, Warszawa - Szafirowe Zakątki");
  });

  it("falls back to the POI name when sparse and no formatted_address exists", () => {
    expect(
      formatDirectionsAddressFromComponents(
        {
          object_name: "Only Name",
          street: null,
          postcode: null,
          city: null,
          region: null,
          country: null,
        },
        null,
      ),
    ).toBe("Only Name");
  });
});

describe("house numbers and hostile segments", () => {
  it.each(["Main St 12/14", "Main St 1-3", "Main St 12A/14B", "Main St 12", "12", "12a"])(
    "treats %j as carrying a house number",
    (street) => {
      expect(streetLineLooksNumbered(street)).toBe(true);
    },
  );

  it.each(["Main St", "Main St 12/", "Main St -3", "Main St 12/14/16", "Main St 1--3", "Main St A12"])(
    "does not treat %j as carrying a house number",
    (street) => {
      expect(streetLineLooksNumbered(street)).toBe(false);
    },
  );

  it("splits a trailing number off a street segment", () => {
    expect(addressComponentsFromNominatimLabel("Nabrzeże Żeglarskie 1, Szczecin, 70-001, Polska").street).toBe(
      "Nabrzeże Żeglarskie 1",
    );
  });

  it("stays fast on a very long segment, with or without a usable trailing number", () => {
    const started = performance.now();

    const noNumber = addressComponentsFromNominatimLabel(`${"a ".repeat(50_000)}x, Warszawa, 00-001, Polska`);
    const withNumber = addressComponentsFromNominatimLabel(`${"1 ".repeat(50_000)}12, Warszawa, 00-001, Polska`);

    // The street is capped by cleanComponent, so it is not the whole 100k-character segment.
    expect(noNumber.country).toBe("Polska");
    expect(noNumber.street?.startsWith("a a a")).toBe(true);
    expect(withNumber.street?.startsWith("1 1 1")).toBe(true);
    expect(withNumber.street?.length).toBeLessThanOrEqual(200);
    expect(performance.now() - started).toBeLessThan(2000);
  });
});
