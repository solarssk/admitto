import { useEffect, useState, type ReactNode } from "react";
import { Button, Input } from "@admitto/ui";
import { useDropdownMenu } from "../components/useDropdownMenu.js";
import "./insert-variable-menu.css";

/** What the menu hands to the list of variables inside it. */
export interface InsertVariableMenuApi {
  /** The text in the search box. */
  readonly query: string;
  /** Closes the menu, for the variable that has just been inserted. */
  readonly close: () => void;
}

/** "Insert variable": one button above the editor of the template card that opens the template's variables with a search box,
 * so that the list does not push the editor down the page. The variables themselves are the `children` (which ones there
 * are depends on the template); the names a template must contain stand under them, so that they are not missed. */
export function InsertVariableMenu({
  requiredPlaceholders,
  children,
}: Readonly<{
  requiredPlaceholders: readonly string[];
  children: (menu: InsertVariableMenuApi) => ReactNode;
}>) {
  const { open, setOpen, panelStyle, rootRef, triggerRef, panelRef } = useDropdownMenu<
    HTMLButtonElement,
    HTMLFieldSetElement
  >({ align: "end" });
  const [query, setQuery] = useState("");
  // A search left in the box would show the next opening a list that is already cut down.
  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  return (
    <div className="insert-variable" ref={rootRef}>
      {/* Small, like the buttons in a card header: it stands in a bar next to a hint and a toolbar, where a default
          size button is out of scale with both. */}
      <Button
        ref={triggerRef}
        type="button"
        variant="secondary"
        size="sm"
        icon={<i className="ti ti-braces" aria-hidden="true" />}
        hasMenu
        title="Insert variable"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        {/* The words go on a narrow screen and the icon stays (the screen reader still has them). */}
        <span className="insert-variable__label">Insert variable</span>
      </Button>
      {open && (
        // A native <fieldset> groups the search box and the list, like the panel of FiltersMenu: a disclosure
        // that reveals a form, not a menu, so no aria-haspopup on the button and no menuitem roles inside.
        // The panel itself scrolls (it is what useDropdownMenu caps to the room on the screen), not a list inside it.
        <fieldset className="insert-variable__panel at-scroll" style={panelStyle} ref={panelRef}>
          <legend className="sr-only">Insert variable</legend>
          <div className="insert-variable__search">
            <Input
              aria-label="Search variables"
              placeholder="Search variables..."
              autoComplete="off"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              icon={<i className="ti ti-search" aria-hidden="true" />}
            />
          </div>
          <div className="insert-variable__list">{children({ query, close: () => setOpen(false) })}</div>
          {requiredPlaceholders.length > 0 && (
            <p className="insert-variable__foot">
              Required in this template: <strong>{requiredPlaceholders.join(", ")}</strong>
            </p>
          )}
        </fieldset>
      )}
    </div>
  );
}
