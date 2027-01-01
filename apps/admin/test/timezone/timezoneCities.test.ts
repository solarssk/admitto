import { describe, expect, it } from "vitest";
import { foldPlaceName, loadCities, searchCities } from "../../src/components/timezoneCities.js";

describe("timezone city search", () => {
  it("folds accents, case, spaces and punctuation", () => {
    expect(foldPlaceName("Kraków")).toBe("krakow");
    expect(foldPlaceName(" Las  Vegas ")).toBe("lasvegas");
    expect(foldPlaceName("Washington, D.C.")).toBe("washingtondc");
  });

  it("finds the big cities the zone list does not name, largest first", async () => {
    const cities = await loadCities();
    const vegas = searchCities(cities, "las vegas");
    expect(vegas[0]).toMatchObject({ name: "Las Vegas", iana: "America/Los_Angeles" });
    expect(vegas[0]?.region).toContain("Nevada");
    for (const name of ["miami", "seattle", "frankfurt", "gdansk", "krakow", "washington"]) {
      expect(searchCities(cities, name).length, name).toBeGreaterThan(0);
    }
  });

  it("finds Bangalore under the name the list uses", async () => {
    const cities = await loadCities();
    expect(searchCities(cities, "bangalore")[0]).toMatchObject({
      name: "Bengaluru",
      iana: "Asia/Kolkata",
    });
  });

  it("matches the start of a name, needs two letters and caps the list", async () => {
    const cities = await loadCities();
    expect(searchCities(cities, "l")).toEqual([]);
    expect(searchCities(cities, "vegas")).toEqual([]);
    expect(searchCities(cities, "san").length).toBeLessThanOrEqual(8);
  });

  it("keeps only cities whose timezone the picker knows", async () => {
    const cities = await loadCities();
    expect(cities.length).toBeGreaterThan(1000);
    expect(cities.every((city) => city.iana.includes("/") || city.iana === "UTC")).toBe(true);
  });
});
