import { useEffect, useState, type ReactNode } from "react";
import { useDropdownMenu } from "./useDropdownMenu.js";
import { floatingOnly, usePanelOpenState } from "./InlineAccordionContext.js";
import { SearchableSelectSearchBox } from "./SearchableSelectSearchBox.js";
import { searchableSelectPanelClassName, searchableSelectTriggerClassName } from "./searchable-select-class-names.js";
import "./searchable-select.css";
import "./searchable-select-motion.css";

export interface SearchableSelectOption {
  id: string;
  label: string;
  /** Tabler icon name (without the `ti-` prefix), shown before the label in both the trigger
   * and each option row - e.g. "calendar-event" for an event, "building" for an organization. */
  icon?: string;
  /** A second, muted line under the label in the open list (what the option is for). The closed trigger shows the label only. */
  description?: string;
}

/** The closed trigger's own content - the selected option's icon+label, or the placeholder when
 * nothing is selected yet. */
function triggerContent(selected: SearchableSelectOption | undefined, placeholder: string): ReactNode {
  if (!selected) return <span className="searchable-select__placeholder">{placeholder}</span>;
  return (
    <>
      {selected.icon && <i className={`ti ti-${selected.icon}`} aria-hidden="true" />}
      <span className="searchable-select__label">{selected.label}</span>
    </>
  );
}

interface SearchableSelectPanelProps {
  isInline: boolean;
  dropdown: Pick<
    ReturnType<typeof useDropdownMenu<HTMLButtonElement, HTMLDivElement>>,
    "openUpward" | "panelRef" | "panelStyle"
  >;
  children: ReactNode;
}

/** The open panel's own wrapper `<div>` - identical className/ref/style resolution in
 * `SearchableSelect` and `MultiSelect`, factored out so the two components don't each carry a
 * literal copy of the same 3 lines (SonarCloud duplication). */
export function SearchableSelectPanel({
  isInline,
  dropdown,
  children,
}: Readonly<SearchableSelectPanelProps>) {
  return (
    <div
      className={searchableSelectPanelClassName(isInline, dropdown.openUpward)}
      ref={floatingOnly(isInline, dropdown.panelRef)}
      style={floatingOnly(isInline, dropdown.panelStyle)}
    >
      {children}
    </div>
  );
}

/** The open panel's option list - the empty-state row, or one button per result. */
function optionListBody(
  results: readonly SearchableSelectOption[],
  emptyLabel: string,
  onSelect: (option: SearchableSelectOption) => void,
): ReactNode {
  if (results.length === 0) return <li className="searchable-select__empty">{emptyLabel}</li>;
  return results.map((o) => (
    <li key={o.id}>
      <button
        type="button"
        className="searchable-select__option"
        aria-label={o.label}
        aria-describedby={o.description ? `searchable-select-description-${o.id}` : undefined}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => onSelect(o)}
      >
        {o.icon && <i className={`ti ti-${o.icon}`} aria-hidden="true" />}
        {o.description ? (
          <span className="searchable-select__text">
            <span className="searchable-select__name">{o.label}</span>
            {/* The list clamps a description at two lines (a long one a person wrote); the whole text stays one hover away. */}
            <span id={`searchable-select-description-${o.id}`} className="searchable-select__description" title={o.description}>
              {o.description}
            </span>
          </span>
        ) : (
          <span className="searchable-select__name">{o.label}</span>
        )}
      </button>
    </li>
  ));
}

/** Above this option count, a search box earns its keep; at or below it, a short list (e.g. the
 * 4 possible staff roles) is faster to scan in full than to type into (PO report: a search field
 * with no indication of what it searches, on a 4-option list, read as pure friction). */
const SEARCH_THRESHOLD = 6;

interface SearchableSelectProps {
  id: string;
  label: string;
  placeholder: string;
  searchPlaceholder: string;
  emptyLabel: string;
  value: string;
  options: readonly SearchableSelectOption[];
  disabled?: boolean;
  /** Gives the trigger the same error border styling as `Input`'s own `invalid` prop
   * (`@admitto/ui`). Pair with `describedBy` pointing at the visible error text - unlike
   * `Input`'s native `<input>` (role `textbox`), this trigger is a `<button>`, and
   * `aria-invalid` isn't a supported property of role `button` (SonarCloud S6811), so the error
   * is conveyed to assistive tech via `aria-describedby` instead. */
  invalid?: boolean;
  /** Id of the element (usually the visible error message) this trigger's `aria-describedby`
   * should point at - see `invalid`'s own comment for why this replaces `aria-invalid` here. */
  describedBy?: string;
  /** Supplementary text below the trigger, same `.at-hint` styling and placement as `Input`'s
   * own `hint` prop (`@admitto/ui`) - so a hint under this field reads identically to one under
   * a plain text field instead of a caller improvising its own paragraph/spacing. */
  hint?: string;
  /** Native tooltip on the trigger, e.g. explaining why the field is disabled. */
  title?: string;
  /** Floor for the panel's width, in px - default 260 fits most option sets, but a list of long
   * labels (e.g. audit log action names like "Attendees bulk erased or removed") truncates
   * more than is comfortable at that width even though it's technically working as designed
   * (PO report). Raise it per call site instead of widening the shared default for every short
   * list too. */
  minWidth?: number;
  /** False for callers that already render their own visible `<label htmlFor>` around this
   * field (e.g. a FiltersMenu panel's own field wrapper) - default true renders one here, since
   * most callers don't have one of their own (PO report: the Invite/Edit user role picker had
   * no visible caption at all). Either way the button's own aria-label (below) carries the
   * accessible name. */
  showLabel?: boolean;
  /** Default "floating": `useDropdownMenu`'s `position: fixed` overlay, escaping any scrolling
   * ancestor - the right choice standalone, or as the *only* open picker in a panel. "inline":
   * renders the option list in normal document flow directly under the trigger instead, with no
   * border/shadow of its own - for a caller that stacks several of these inside one already-
   * floating panel (a FiltersMenu accordion), where each picker's own floating overlay would
   * cover the rows below it rather than making room for its content (PO report, design mockup:
   * see AttendeesTable.tsx's FilterToolbar). */
  panelMode?: "floating" | "inline";
  onChange: (id: string) => void;
}

/** Generic searchable combobox: a disclosure button (same trigger/panel/outside-click mechanism
 * as FiltersMenu) whose panel holds a search box and an icon+label list - the same shape as
 * PhoneCountrySelect, generalized past phone-country data for any options list too long for a
 * plain `<select>` to stay usable (e.g. picking one event out of dozens). Need more than one
 * value at once (e.g. a multi-value filter)? See the sibling `MultiSelect` in this same
 * directory - same trigger/panel/`useDropdownMenu` mechanism, checkbox rows instead of
 * close-on-click - rather than building a second one-off picker. */
export function SearchableSelect({
  id,
  label,
  placeholder,
  searchPlaceholder,
  emptyLabel,
  value,
  options,
  disabled,
  invalid,
  describedBy,
  hint,
  title,
  showLabel = true,
  minWidth = 260,
  panelMode = "floating",
  onChange,
}: Readonly<SearchableSelectProps>) {
  const dropdown = useDropdownMenu<HTMLButtonElement, HTMLDivElement>({
    align: "start",
    matchTriggerWidth: true,
    minWidth,
  });
  const { isInline, open, setOpen } = usePanelOpenState(dropdown, id, panelMode);
  const close = isInline ? () => setOpen(false) : dropdown.close;
  const [query, setQuery] = useState("");
  const showSearch = options.length > SEARCH_THRESHOLD;

  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  const selected = value ? options.find((o) => o.id === value) : undefined;
  const normalizedQuery = showSearch ? query.trim().toLowerCase() : "";
  const results = normalizedQuery
    ? options.filter((o) => o.label.toLowerCase().includes(normalizedQuery))
    : options;

  function handleSelect(option: SearchableSelectOption): void {
    onChange(option.id);
    close();
  }

  // aria-label (not a <label for>, which a button's own subtree content would win over per the
  // accessible-name spec, silencing the selected value) - states the field's purpose *and*
  // current selection together, matching PhoneCountrySelect's own trigger.
  const triggerLabel = selected ? `${label}, ${selected.label}` : `${label}, none selected`;
  const hintId = hint ? `${id}-hint` : undefined;
  const triggerDescribedBy = [describedBy, hintId].filter(Boolean).join(" ") || undefined;

  return (
    <div className="at-field searchable-select" ref={dropdown.rootRef}>
      {/* Visible caption - the button's own aria-label above carries the accessible name (a
       * <label for> a button would lose to the button's own subtree content per the accname
       * spec), but sighted users still need to see what this field picks (PO report: "None"
       * with no caption gave no clue this was the role picker). Skipped when the caller already
       * renders its own (showLabel: false) - see that prop's own comment. */}
      {showLabel && (
        <label className="at-label" htmlFor={id}>
          {label}
        </label>
      )}
      <button
        type="button"
        id={id}
        ref={floatingOnly(isInline, dropdown.triggerRef)}
        className={searchableSelectTriggerClassName(invalid, isInline, open)}
        disabled={disabled}
        title={title}
        aria-expanded={open}
        aria-describedby={triggerDescribedBy}
        aria-label={triggerLabel}
        onClick={() => setOpen((current) => !current)}
      >
        {triggerContent(selected, placeholder)}
        <i className="ti ti-chevron-down searchable-select__chevron" aria-hidden="true" />
      </button>
      {hint && (
        <span id={hintId} className="at-hint">
          {hint}
        </span>
      )}
      {open && (
        <SearchableSelectPanel isInline={isInline} dropdown={dropdown}>
          {showSearch && (
            <SearchableSelectSearchBox
              id={id}
              searchPlaceholder={searchPlaceholder}
              query={query}
              onQueryChange={setQuery}
              onEnter={() => {
                if (results.length > 0) handleSelect(results[0]!);
              }}
            />
          )}
          <ul className="searchable-select__list at-scroll" aria-label={label}>
            {optionListBody(results, emptyLabel, handleSelect)}
          </ul>
        </SearchableSelectPanel>
      )}
    </div>
  );
}
