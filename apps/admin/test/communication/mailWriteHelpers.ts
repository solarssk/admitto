// What the tests of the Write view do to a block, shared by the tests of the editor and of the page.
import { act, fireEvent, within } from "@testing-library/react";

/** Opens the settings of the first block of a kind with the gear in its head, and gives the queries of the window they are in. */
export async function openBlockSettings(kind: "button" | "image") {
  const block = document.querySelector<HTMLElement>(`.mail-block--${kind}`) as HTMLElement;
  await act(async () => {
    fireEvent.click(within(block).getByRole("button", { name: /settings$/ }));
  });
  return within(block.querySelector<HTMLElement>(".mail-block__panel") as HTMLElement);
}
