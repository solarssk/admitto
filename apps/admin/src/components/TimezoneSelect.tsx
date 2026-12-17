/**
 * Searchable timezone picker backed by the full IANA tz database.
 *
 * Default browse order: west → east by current UTC offset (not alphabetical).
 * Search: city, country alias, region, abbreviation, or numeric offset.
 */
import {
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { getTimeZones, normalizeTimeZone } from "@admitto/shared/timezones";
import { useClickOutside, type OutsideInteraction } from "./useClickOutside.js";
import { loadCities, searchCities, type CityPlace } from "./timezoneCities.js";
import { useFloatingPlacement } from "./useFloatingPlacement.js";

const PANEL_GAP_PX = 6;
const PANEL_Z_INDEX = 1100;
/** The list is never squeezed below this, even when there is less room (it then overflows). */
const PANEL_MIN_LIST_HEIGHT_PX = 200;

interface TzEntry {
  iana: string;
  city: string;
  countryName: string;
  abbr: string;
  offsetLabel: string;
  offsetHours: number;
  searchText: string;
  /** Set on a row that came from the city search: "Las Vegas · Nevada, United States of America". */
  place?: string;
}

type TimezoneListItem =
  | { kind: "group"; id: string; label: string }
  | { kind: "option"; id: string; entry: TzEntry; optionIndex: number };

const MAX_SEARCH_RESULTS = 120;

function buildTzEntry(
  zone: ReturnType<typeof getTimeZones>[number],
  now: Date,
): TzEntry {
  const iana = zone.iana;
  const abbrParts = new Intl.DateTimeFormat("en", {
    timeZone: iana,
    timeZoneName: "short",
  }).formatToParts(now);
  const abbr = abbrParts.find((p) => p.type === "timeZoneName")?.value ?? "";

  const offsetParts = new Intl.DateTimeFormat("en", {
    timeZone: iana,
    timeZoneName: "shortOffset",
  }).formatToParts(now);
  const offsetRaw =
    offsetParts.find((p) => p.type === "timeZoneName")?.value ?? "GMT+0";
  // Product convention: always show numeric offsets as UTC±N (not GMT), same as event-dates.
  const offsetLabel = offsetRaw.replace(/^GMT/i, "UTC");

  // eslint-disable-next-line security/detect-unsafe-regex -- bounded input; validated pattern
  const m = /(?:GMT|UTC)([+-])(\d+)(?::(\d+))?/i.exec(offsetRaw);
  const offsetSign = m?.[1] === "+" ? 1 : -1;
  const offsetHours = m
    ? offsetSign *
      (Number.parseInt(m[2] ?? "0", 10) + Number.parseInt(m[3] ?? "0", 10) / 60)
    : 0;

  const segments = iana.split("/");
  const city = iana === "UTC" ? "UTC" : (segments.at(-1) ?? iana).replaceAll("_", " ");

  const searchText = [
    iana,
    city,
    segments[0] ?? "",
    abbr,
    offsetLabel,
    offsetRaw,
    offsetLabel.replace(/^UTC/i, ""),
    offsetRaw.replace(/^GMT/i, ""),
    zone.countryName,
    zone.continentName,
    zone.alternativeName,
    ...zone.mainCities,
    ...zone.aliases,
  ]
    .join(" ")
    .toLowerCase()
    .replace(/\s/g, "");

  return { iana, city, countryName: zone.countryName, abbr, offsetLabel, offsetHours, searchText };
}

function sortByOffset(entries: TzEntry[]): TzEntry[] {
  return [...entries].sort((a, b) => {
    if (a.offsetHours !== b.offsetHours) return a.offsetHours - b.offsetHours;
    return a.city.localeCompare(b.city, undefined, { sensitivity: "base" });
  });
}

function buildTzIndex(): TzEntry[] {
  const now = new Date();
  return sortByOffset(getTimeZones().map((zone) => buildTzEntry(zone, now)));
}

let tzIndex: TzEntry[] | null = null;

function getTzIndex(): TzEntry[] {
  tzIndex ??= buildTzIndex();
  return tzIndex;
}

function searchTz(index: TzEntry[], query: string): TzEntry[] {
  const q = query.trim().toLowerCase().replace(/\s/g, "");
  if (!q) return index;

  // eslint-disable-next-line security/detect-unsafe-regex -- bounded input; validated pattern
  const om = /^(gmt)?([+-])(\d{1,2})(?:[:.，,](\d{1,2}))?$/.exec(q);
  if (om) {
    const sign = om[2] === "+" ? 1 : -1;
    const h = Number.parseInt(om[3] ?? "0", 10);
    const rawMin = Number.parseInt(om[4] ?? "0", 10);
    const fractHours = sign * (h + (rawMin > 5 ? rawMin / 60 : rawMin / 10));
    return sortByOffset(index.filter((e) => Math.abs(e.offsetHours - fractHours) < 0.09));
  }

  // Prefer an exact country match over incidental IANA text such as the `Indian/` region.
  const countryMatches = index.filter(
    (entry) => entry.countryName.toLowerCase().replace(/\s/g, "") === q,
  );
  if (countryMatches.length > 0) return sortByOffset(countryMatches);

  return sortByOffset(index.filter((entry) => entry.searchText.includes(q))).slice(
    0,
    MAX_SEARCH_RESULTS,
  );
}

/** A city found by name, shown as the timezone it is in. */
function cityToEntry(index: TzEntry[], place: CityPlace): TzEntry | undefined {
  const zone = findTzEntry(index, place.iana);
  if (!zone) return undefined;
  return {
    ...zone,
    city: place.name,
    place: place.region,
    countryName: place.region,
  };
}

function findTzEntry(index: TzEntry[], iana: string): TzEntry | undefined {
  const preferred = normalizeTimeZone(iana) ?? iana;
  return index.find((entry) => entry.iana === preferred);
}

function ensureSelectedInOptions(
  options: TzEntry[],
  value: string,
  index: TzEntry[],
): TzEntry[] {
  const preferred = normalizeTimeZone(value) ?? value;
  if (!value || options.some((entry) => entry.iana === preferred)) return options;
  const entry = findTzEntry(index, preferred);
  if (entry) return sortByOffset([entry, ...options]);
  return sortByOffset([
    {
      iana: value,
      city: value.replaceAll("_", " "),
      countryName: "",
      abbr: value,
      offsetLabel: "UTC+0",
      offsetHours: 0,
      searchText: value.toLowerCase(),
    },
    ...options,
  ]);
}

function optionKey(entry: TzEntry): string {
  return entry.place ? `${entry.iana}|${entry.city}|${entry.place}` : entry.iana;
}

function buildListItems(entries: TzEntry[], grouped: boolean): TimezoneListItem[] {
  if (!grouped) {
    return entries.map((entry, optionIndex) => ({
      kind: "option" as const,
      id: optionKey(entry),
      entry,
      optionIndex,
    }));
  }

  const items: TimezoneListItem[] = [];
  let lastOffset: number | null = null;
  let optionIndex = 0;
  for (const entry of entries) {
    if (entry.offsetHours !== lastOffset) {
      lastOffset = entry.offsetHours;
      items.push({
        kind: "group",
        id: `group-${entry.offsetHours}`,
        label: entry.offsetLabel,
      });
    }
    items.push({ kind: "option", id: optionKey(entry), entry, optionIndex });
    optionIndex += 1;
  }
  return items;
}

interface TimezoneSelectProps {
  value: string;
  onChange: (tz: string) => void;
  disabled?: boolean;
  id?: string;
  required?: boolean;
  /** Single-line trigger label (wizard / tight forms). */
  compact?: boolean;
  /** Optional help text under the control (plain language for IANA zone IDs). */
  hint?: string;
}

export function TimezoneSelect({
  value,
  onChange,
  disabled,
  id,
  required,
  compact = false,
  hint,
}: Readonly<TimezoneSelectProps>) {
  const autoId = useId();
  const controlId = id ?? `tz-${autoId}`;
  const listboxId = `${controlId}-listbox`;
  const hintId = hint ? `${controlId}-hint` : undefined;

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlightIndex, setHighlightIndex] = useState(0);
  const deferred = useDeferredValue(query);
  const containerRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  // After an outside pointerdown closes the panel, the same gesture's click can land on the
  // trigger (or a <label for> forwards one) and would reopen it - ignore that one click.
  const suppressNextTriggerClickRef = useRef(false);

  const index = getTzIndex();
  const searching = Boolean(deferred.trim());
  const selectedIana = normalizeTimeZone(value) ?? value;

  const [cities, setCities] = useState<CityPlace[] | null>(null);
  useEffect(() => {
    if (!open || cities) return;
    let cancelled = false;
    // A failed load leaves the zone search as it was.
    loadCities().then(
      (loaded) => {
        if (!cancelled) setCities(loaded);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [open, cities]);

  const options = useMemo(() => {
    if (!searching) return ensureSelectedInOptions(index, value, index);
    const zones = searchTz(index, deferred);
    const places = cities
      ? searchCities(cities, deferred)
          .map((place) => cityToEntry(index, place))
          .filter((entry): entry is TzEntry => entry !== undefined)
      : [];
    return [...zones, ...places];
  }, [cities, deferred, index, searching, value]);

  const listItems = useMemo(
    () => buildListItems(options, !searching),
    [options, searching],
  );

  const optionCount = options.length;

  const activeDescendantId =
    optionCount > 0 ? `${listboxId}-option-${highlightIndex}` : undefined;

  const isSelectedZone = (entry: TzEntry) => !entry.place && entry.iana === selectedIana;

  const selectedEntry = value ? findTzEntry(index, value) : undefined;

  // `reason === "focus"` / `"scroll"`: do not steal focus back (Tab already moved on, or an
  // ancestor scroll closed the fixed panel — refocusing would undo that scroll).
  const closePanel = (reason?: OutsideInteraction) => {
    setOpen(false);
    setQuery("");
    if (reason === "pointer") {
      // Suppress only the same gesture's click (which can land on the re-focused trigger).
      // Clear on the next macrotask so an ordinary outside click that never hits the trigger
      // does not leave the flag stuck and force a double-click to reopen later.
      suppressNextTriggerClickRef.current = true;
      window.setTimeout(() => {
        suppressNextTriggerClickRef.current = false;
      }, 0);
    }
    if (reason !== "focus" && reason !== "scroll") {
      window.setTimeout(() => triggerRef.current?.focus(), 0);
    }
  };

  useEffect(() => {
    if (!open) return;
    const selectedIdx = options.findIndex((entry) => !entry.place && entry.iana === selectedIana);
    setHighlightIndex(Math.max(selectedIdx, 0));
    const t = window.setTimeout(() => searchRef.current?.focus(), 0);
    return () => window.clearTimeout(t);
  }, [open, selectedIana, options]);

  // The panel is fixed so it can escape an overflowing modal. Keep it explicitly in the
  // inside boundary as well: this remains correct if its positioning/rendering changes and
  // prevents an interaction with the results from being mistaken for a click-away.
  useClickOutside(containerRef, open, closePanel, [panelRef]);

  useEffect(() => {
    if (!open) return;
    const item = listRef.current?.querySelector(
      `[data-option-index="${highlightIndex}"]`,
    ) as HTMLElement | undefined;
    item?.scrollIntoView?.({ block: "nearest" });
  }, [highlightIndex, open]);

  // As wide as the field (or the trigger, if that is wider), flipped above when there is no room below.
  const { openUpward: panelAbove, panelStyle } = useFloatingPlacement({
    open,
    anchorRef: triggerRef,
    panelRef,
    onScrollClose: () => closePanel("scroll"),
    gap: PANEL_GAP_PX,
    align: "start",
    matchWidth: true,
    widthFloorRef: containerRef,
    minMaxHeight: PANEL_MIN_LIST_HEIGHT_PX,
    zIndex: PANEL_Z_INDEX,
    remeasureKey: `${optionCount}-${query}`,
  });

  const openPanel = () => {
    setOpen(true);
  };
  const selectOption = (entry: TzEntry) => {
    onChange(entry.iana);
    closePanel();
  };

  const onOptionKeyDown = (event: KeyboardEvent<HTMLLIElement>, entry: TzEntry) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    selectOption(entry);
  };

  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closePanel();
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setHighlightIndex((i) => Math.min(i + 1, Math.max(optionCount - 1, 0)));
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlightIndex((i) => Math.max(i - 1, 0));
      return;
    }
    if (event.key === "Enter" && options[highlightIndex]) {
      event.preventDefault();
      selectOption(options[highlightIndex]);
    }
  };

  const selectedTriggerContent = selectedEntry ? (
    <span className="timezone-select__trigger-line">
      <span className="timezone-select__trigger-city">{selectedEntry.city}</span>
      <span className="timezone-select__trigger-meta">
        {selectedEntry.iana}
        {selectedEntry.offsetLabel ? ` · ${selectedEntry.offsetLabel}` : ""}
      </span>
    </span>
  ) : (
    <span className="timezone-select__trigger-placeholder">Select timezone…</span>
  );

  const triggerLabel = selectedTriggerContent;

  return (
    <div
      className={["timezone-select", compact && "timezone-select--compact"].filter(Boolean).join(" ")}
      ref={containerRef}
    >
      <button
        ref={triggerRef}
        type="button"
        id={controlId}
        className="timezone-select__trigger"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-describedby={hintId}
        onClick={() => {
          // `disabled` is enforced by the button attribute — no click handler when disabled.
          if (suppressNextTriggerClickRef.current) {
            suppressNextTriggerClickRef.current = false;
            return;
          }
          if (open) {
            setOpen(false);
            return;
          }
          openPanel();
        }}
      >
        <span className="timezone-select__trigger-text">{triggerLabel}</span>
        <i className="ti ti-chevron-down timezone-select__chevron" aria-hidden="true" />
      </button>

      {hint ? (
        <span id={hintId} className="at-hint">
          {hint}
        </span>
      ) : null}

      {open && (
        <div
          ref={panelRef}
          className={[
            "timezone-select__panel",
            panelAbove && "timezone-select__panel--above",
          ]
            .filter(Boolean)
            .join(" ")}
          style={panelStyle}
        >
          <input
            ref={searchRef}
            type="search"
            name="timezone-search"
            className="at-input timezone-select__search"
            placeholder="Search city, country or offset (e.g. Las Vegas, India, +5:30)…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setHighlightIndex(0);
            }}
            onKeyDown={onSearchKeyDown}
            disabled={disabled}
            aria-label="Search timezones"
            aria-controls={listboxId}
            aria-activedescendant={activeDescendantId}
            autoComplete="off"
          />
          {!searching && (
            <p className="timezone-select__hint">
              Sorted west to east by UTC offset · type to filter
            </p>
          )}
          {/* Shell clips the native scrollbar to the rounded corner (same pattern as
              .identity-modal__panel -> .identity-modal__scroll). */}
          <div className="timezone-select__list-shell">
            <ul
              id={listboxId}
              ref={listRef}
              role="listbox"
              className="timezone-select__list at-scroll"
              aria-label="Select timezone"
              // aria-required lives here, not on the trigger button above: SonarCloud
              // typescript:S6811 - aria-required isn't valid on a bare button's implicit
              // "button" role. Tried role="combobox" on the trigger first, but that changes how
              // its accessible name gets computed (a combobox's name doesn't come from its own
              // visible text content the way a button's does) and broke every test asserting the
              // trigger's name includes the selected timezone - too large a behavior change for
              // this. listbox does support aria-required directly per the ARIA spec, and the
              // caller's own visible "*" in its <label> (CreateEventModal's convention) already
              // tells a user this is required before they ever open the dropdown - this is a
              // supplementary, spec-valid signal for screen-reader users once it's open, not the
              // only place required-ness is conveyed.
              aria-required={required || undefined}
            >
              {optionCount === 0 ? (
                <li className="timezone-select__empty" role="presentation" /* NOSONAR - decorative row inside role="listbox", not an <img>; no semantic tag replaces this ARIA technique */>
                  No matching timezones
                </li>
              ) : (
                listItems.map((item) =>
                  item.kind === "group" ? (
                    <li key={item.id} className="timezone-select__group" role="presentation" /* NOSONAR - group-header row inside role="listbox", not an <img>; keeps it out of AT's option list */>
                      {item.label}
                    </li>
                  ) : (
                    <li
                      key={item.id}
                      id={`${listboxId}-option-${item.optionIndex}`}
                      role="option"
                      tabIndex={-1}
                      data-option-index={item.optionIndex}
                      aria-selected={isSelectedZone(item.entry)}
                      className={[
                        "timezone-select__option",
                        isSelectedZone(item.entry) && "timezone-select__option--selected",
                        item.optionIndex === highlightIndex && "timezone-select__option--highlighted",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      onKeyDown={(event) => onOptionKeyDown(event, item.entry)}
                      // Pointer movement is deliberately used in addition to mouse enter:
                      // fixed panels can be entered while the pointer is already held down.
                      onPointerMove={() => setHighlightIndex(item.optionIndex)}
                      onMouseEnter={() => setHighlightIndex(item.optionIndex)}
                      onClick={() => selectOption(item.entry)}
                    >
                      <span className="timezone-select__option-row">
                        <span className="timezone-select__option-city">{item.entry.city}</span>
                        <span className="timezone-select__option-iana">
                          {item.entry.place ? `${item.entry.iana} · ${item.entry.place}` : item.entry.iana}
                        </span>
                        {searching && item.entry.offsetLabel ? (
                          <span className="timezone-select__option-offset">{item.entry.offsetLabel}</span>
                        ) : null}
                      </span>
                    </li>
                  ),
                )
              )}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
