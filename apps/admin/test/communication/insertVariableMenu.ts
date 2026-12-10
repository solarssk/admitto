import { fireEvent, screen, within } from "@testing-library/react";

/** Opens the "Insert variable" menu, where a template's variable chips are, unless it is open already, and returns its panel. */
export function openVariableMenu(): HTMLElement {
  const trigger = screen.getByRole("button", { name: "Insert variable" });
  if (trigger.getAttribute("aria-expanded") !== "true") fireEvent.click(trigger);
  return screen.getByRole("group", { name: "Insert variable" });
}

/** A variable chip of the menu, which is opened first when it is closed. Throws when the template does not offer it. */
export function variableChip(name: string): HTMLElement {
  return within(openVariableMenu()).getByRole("button", { name });
}

/** The same, but `null` when the template does not offer the chip. */
export function queryVariableChip(name: string): HTMLElement | null {
  return within(openVariableMenu()).queryByRole("button", { name });
}
