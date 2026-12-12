/**
 * Invented names for tests, seeds and demos.
 *
 * Every name here was made up for this repository and names no real company, venue or person, so a fixture can use
 * one without anyone checking who owns it. Add a value here instead of writing a brand or a real person into a test.
 * An email address in a fixture uses a reserved example domain (`example.com`, `example.org` or `example.net`).
 *
 * The lists are keyed by what is unusual about a value (a long name, a name with quotes, a name in another script),
 * so `it.each(Object.entries(SYNTHETIC_COMPANIES))` covers the shapes that real registrations have. The guest form
 * accepts up to 100 characters for a company and a department, the admin API up to 200.
 */

/** Repeats `phrase` until the text is exactly `length` characters long and does not end in a space. */
function ofLength(length: number, phrase: string): string {
  return `${phrase} `
    .repeat(Math.ceil(length / (phrase.length + 1)))
    .slice(0, length)
    .trimEnd()
    .padEnd(length, "x");
}

export const SYNTHETIC_COMPANIES = {
  tiny: "Qx",
  oneWord: "Quorvane",
  twoWords: "Brindlemoor Works",
  legalForm: "Wexbury Sp. z o.o.",
  ampersand: "Tessilby & Orrin GmbH",
  quotes: `Halvern "Fine" Goods, O'Dell & Sons (Holdings)`,
  formulaPrefix: "=Quorvane Holdings",
  accented: "Żółtawa Łąka Sp. z o.o.",
  greek: "Βρίνδλμουρ Α.Ε.",
  cyrillic: "Бриндлмур Трейд ООО",
  chinese: "布林德摩尔科技有限公司",
  japanese: "ブリンドルムーア株式会社",
  arabic: "برندلمور للتجارة",
  emoji: "Quorvane 🚀 Labs",
  long: "Ostrelith International Cold Chain and Logistics Services",
  max100: ofLength(100, "Pelmarch Halvern Orrinsgate"),
  max200: ofLength(200, "Pelmarch Halvern Orrinsgate"),
} as const;

export const SYNTHETIC_DEPARTMENTS = {
  initialism: "IT",
  ampersand: "R&D",
  oneWord: "Logistics",
  phrase: "Customer Success and Partner Enablement",
  parentheses: "Platform Engineering (EMEA, night shift)",
  slashes: "Marketing / Brand / Events",
  quotes: 'Ops "Night Watch"',
  german: "Abteilung für Qualitätssicherung und Prozessoptimierung",
  polish: "Dział Obsługi Klienta i Relacji z Partnerami",
  japanese: "第二営業企画部",
  max100: ofLength(100, "Quality Assurance and Process Optimisation"),
} as const;

export interface SyntheticPerson {
  readonly first: string;
  readonly last: string;
  /** What a guest types into a single name field. */
  readonly name: string;
}

export const SYNTHETIC_PEOPLE = {
  short: { first: "Bo", last: "Li", name: "Bo Li" },
  typical: { first: "Marta", last: "Halvorsen", name: "Marta Halvorsen" },
  doubleBarrelled: { first: "Ingrid", last: "Solheim-Varga", name: "Ingrid Solheim-Varga" },
  particles: { first: "Anouk", last: "van der Meulen de Wit", name: "Anouk van der Meulen de Wit" },
  apostrophe: { first: "Siobhán", last: "O'Rourke", name: "Siobhán O'Rourke" },
  polish: { first: "Żaneta", last: "Wąsowicz-Łukasik", name: "Żaneta Wąsowicz-Łukasik" },
  french: { first: "Ségolène", last: "Duchâteau", name: "Ségolène Duchâteau" },
  cyrillic: { first: "Ярослава", last: "Мирошниченко", name: "Ярослава Мирошниченко" },
  chinese: { first: "小明", last: "王", name: "王小明" },
  arabic: { first: "ليلى", last: "الحداد", name: "ليلى الحداد" },
  mononym: { first: "Ravindra", last: "", name: "Ravindra" },
  veryLong: {
    first: "Maximiliane-Guadalupe",
    last: "Brynjólfsdóttir-Hartvigsen-Castellanos de Oyelaran",
    name: "Maximiliane-Guadalupe Brynjólfsdóttir-Hartvigsen-Castellanos de Oyelaran",
  },
} as const satisfies Record<string, SyntheticPerson>;

export const SYNTHETIC_VENUES = {
  congressCentre: "Mossgate Congress Centre",
  exhibitionHall: "Orrinsgate Exhibition Hall",
  arena: "Valdrenn Arena",
  gallery: "Szafirowe Zakątki",
} as const;

export const SYNTHETIC_EVENTS = {
  summit: { name: "Brindlemoor Summit", slug: "brindlemoor-summit" },
  safetyWeek: { name: "Valdrenn Safety Week 2026", slug: "valdrenn-safety-week-2026" },
} as const;
