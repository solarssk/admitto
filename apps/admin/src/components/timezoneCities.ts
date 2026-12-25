/**
 * City search for the timezone picker: a place name ("Las Vegas") finds its timezone even when
 * the timezone database does not list that city. The city list is large (about 2 MB), so it is
 * loaded on first use, not with the page, and only cities of 100,000 people or more are kept.
 */
import { normalizeTimeZone } from "@admitto/shared/timezones";

export interface CityPlace {
  /** "Las Vegas" */
  name: string;
  /** "Nevada, United States of America" */
  region: string;
  iana: string;
  population: number;
  /** Lower case, no accents and no spaces: what a query is compared with. */
  key: string;
}

/** Common names the list spells differently. */
const QUERY_ALIASES: Readonly<Record<string, string>> = {
  bangalore: "bengaluru",
};

const MIN_POPULATION = 100_000;
export const MAX_CITY_RESULTS = 8;

export function foldPlaceName(text: string): string {
  return text
    .normalize("NFD")
    .replaceAll(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}]/gu, "");
}

let cityLoad: Promise<CityPlace[]> | null = null;

/** Loads the city list once. A failed load is retried on the next call, so search keeps working offline. */
export function loadCities(): Promise<CityPlace[]> {
  cityLoad ??= import("city-timezones")
    .then((mod) =>
      mod.cityMapping
        .flatMap((row): CityPlace[] => {
          // Some rows have no timezone, and some name a zone the picker does not list.
          const iana = row.timezone ? normalizeTimeZone(row.timezone) : null;
          if (!iana || row.pop < MIN_POPULATION) return [];
          return [
            {
              name: row.city,
              region: [row.province, row.country].filter(Boolean).join(", "),
              iana,
              population: row.pop,
              key: foldPlaceName(row.city),
            },
          ];
        })
        .sort((a, b) => b.population - a.population),
    )
    .catch((error: unknown) => {
      cityLoad = null;
      throw error;
    });
  return cityLoad;
}

/** Cities whose name starts with the query, largest first. */
export function searchCities(cities: readonly CityPlace[], query: string): CityPlace[] {
  const folded = foldPlaceName(query);
  if (folded.length < 2) return [];
  const wanted = QUERY_ALIASES[folded] ?? folded;
  return cities.filter((city) => city.key.startsWith(wanted)).slice(0, MAX_CITY_RESULTS);
}
