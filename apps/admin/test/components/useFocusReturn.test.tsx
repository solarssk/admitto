// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode, useEffect, useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfirmDialog } from "../../src/components/ConfirmDialog.js";
import { useDropdownMenu } from "../../src/components/useDropdownMenu.js";
import { useModalFocusTrap } from "../../src/components/useModalFocusTrap.js";
import { CreateTemplateDialog } from "../../src/communication/CreateTemplateDialog.js";
import { useFocusHandover } from "../../src/hooks/useFocusHandover.js";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

/** What a person does with the keyboard: the button holds the focus, then it is pressed. (A click alone does not focus in jsdom.) */
function press(button: HTMLElement) {
  button.focus();
  fireEvent.click(button);
}
const pressEscape = () => fireEvent.keyDown(document, { key: "Escape" });
const button = (name: string) => screen.getByRole("button", { name });
/** A dialog that has closed gives the focus back after the effects of the render that closed it, in a microtask. */
const settle = () => act(async () => undefined);

/** A page with one button that opens a `ConfirmDialog`, which stays mounted and only turns `open` on and off, as it does in the app. */
function ConfirmPage({ onConfirm }: Readonly<{ onConfirm?: () => void }>) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Delete</button>
      <ConfirmDialog
        open={open}
        title="Delete this?"
        message="It cannot be undone."
        confirmLabel="Yes, delete"
        onConfirm={() => {
          onConfirm?.();
          setOpen(false);
        }}
        onCancel={() => setOpen(false)}
      />
    </>
  );
}

describe("a dialog gives the keyboard back to the control that opened it", () => {
  it.each([
    ["Escape", () => pressEscape()],
    ["the Cancel button", () => fireEvent.click(button("Cancel"))],
    ["a confirmation", () => fireEvent.click(button("Yes, delete"))],
  ])("when it is closed with %s", async (_way, close) => {
    render(<ConfirmPage />);
    const opener = button("Delete");
    press(opener);
    expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true);

    close();
    await settle();

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("when its panel is mounted only while it is open, as a dialog that its page draws on a condition", async () => {
    function Page() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>Open</button>
          {open && <ConditionalWindow onClose={() => setOpen(false)} />}
        </>
      );
    }
    function ConditionalWindow({ onClose }: Readonly<{ onClose: () => void }>) {
      const panelRef = useRef<HTMLDivElement>(null);
      useModalFocusTrap(panelRef, true, onClose);
      return (
        <div ref={panelRef} role="dialog" aria-label="Window">
          <button onClick={onClose}>Close</button>
        </div>
      );
    }
    render(<Page />);
    const opener = button("Open");
    press(opener);

    fireEvent.click(button("Close"));
    await settle();

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("when a field of its panel has autoFocus, which takes the focus before any effect runs", async () => {
    function Page() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>New template</button>
          <CreateTemplateDialog open={open} busy={false} onClose={() => setOpen(false)} onCreate={() => undefined} />
        </>
      );
    }
    render(<Page />);
    const opener = button("New template");
    press(opener);
    expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true);

    pressEscape();
    await settle();

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("when an effect of the dialog focuses a field before the trap's own effects run, as the date picker's does for its day", async () => {
    function Window({ open, onClose }: Readonly<{ open: boolean; onClose: () => void }>) {
      const panelRef = useRef<HTMLDivElement>(null);
      const dayRef = useRef<HTMLButtonElement>(null);
      useEffect(() => {
        if (open) dayRef.current?.focus();
      }, [open]);
      useModalFocusTrap(panelRef, open, onClose);
      if (!open) return null;
      return (
        <div ref={panelRef} role="dialog" aria-label="Calendar">
          <button>Previous month</button>
          <button ref={dayRef}>Day</button>
        </div>
      );
    }
    function Page() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>Open calendar</button>
          <Window open={open} onClose={() => setOpen(false)} />
        </>
      );
    }
    render(<Page />);
    const opener = button("Open calendar");
    press(opener);

    pressEscape();
    await settle();

    expect(document.activeElement).toBe(opener);
  });

  it.each([
    ["Escape", () => pressEscape()],
    ["the Cancel button", () => fireEvent.click(button("Cancel"))],
  ])("to the trigger of the menu whose item opened it, when it is closed with %s", async (_way, close) => {
    function Page() {
      const { open, setOpen, rootRef, triggerRef, panelRef } = useDropdownMenu<HTMLButtonElement>();
      const [asking, setAsking] = useState(false);
      return (
        <>
          <div ref={rootRef}>
            <button ref={triggerRef} onClick={() => setOpen((o) => !o)}>
              More actions
            </button>
            {open && (
              <div ref={panelRef} role="menu">
                <button
                  role="menuitem"
                  onClick={() => {
                    // What the items of the More actions menus do: the menu goes, and the dialog comes, in one click.
                    setOpen(false);
                    setAsking(true);
                  }}
                >
                  Remove
                </button>
              </div>
            )}
          </div>
          <ConfirmDialog open={asking} title="Remove?" message="m" onConfirm={() => setAsking(false)} onCancel={() => setAsking(false)} />
        </>
      );
    }
    render(<Page />);
    const trigger = button("More actions");
    press(trigger);
    const item = screen.getByRole("menuitem", { name: "Remove" });
    expect(document.activeElement).toBe(item);
    fireEvent.click(item);
    expect(screen.getByRole("dialog", { name: "Remove?" })).toBeTruthy();

    close();
    await settle();

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("each time it opens, from whichever control opened it this time", async () => {
    function Page() {
      const [from, setFrom] = useState<string | null>(null);
      return (
        <>
          <button onClick={() => setFrom("A")}>Open from A</button>
          <button onClick={() => setFrom("B")}>Open from B</button>
          <ConfirmDialog open={from !== null} title="Go on?" message={`Opened from ${from}.`} onConfirm={() => setFrom(null)} onCancel={() => setFrom(null)} />
        </>
      );
    }
    render(<Page />);

    press(button("Open from A"));
    pressEscape();
    await settle();
    expect(document.activeElement).toBe(button("Open from A"));

    press(button("Open from B"));
    pressEscape();
    await settle();
    expect(document.activeElement).toBe(button("Open from B"));
  });

  it("without scrolling the page to it", async () => {
    render(<ConfirmPage />);
    const opener = button("Delete");
    press(opener);
    const focus = vi.spyOn(opener, "focus");

    pressEscape();
    await settle();

    expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
  });

  it("when React runs the effects twice in development, without taking the focus out of the dialog at mount", async () => {
    render(
      <StrictMode>
        <ConfirmPage />
      </StrictMode>,
    );
    const opener = button("Delete");
    press(opener);
    await settle();
    expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true);

    pressEscape();
    await settle();

    expect(document.activeElement).toBe(opener);
  });
});

describe("a dialog leaves the focus alone", () => {
  it("when no control held it as the dialog opened (a click in a browser that does not focus buttons)", async () => {
    render(<ConfirmPage />);
    fireEvent.click(button("Delete"));
    expect(document.activeElement).not.toBe(document.body);

    pressEscape();
    await settle();

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  it("when the control that opened it is gone from the page once it has closed", async () => {
    function Page() {
      const [rows, setRows] = useState(["r1"]);
      const [asking, setAsking] = useState(false);
      return (
        <>
          {rows.map((row) => (
            <button key={row} onClick={() => setAsking(true)}>
              Delete {row}
            </button>
          ))}
          <ConfirmDialog
            open={asking}
            title="Delete?"
            message="m"
            confirmLabel="Yes, delete"
            onConfirm={() => {
              setRows([]);
              setAsking(false);
            }}
            onCancel={() => setAsking(false)}
          />
        </>
      );
    }
    render(<Page />);
    press(button("Delete r1"));

    fireEvent.click(button("Yes, delete"));
    await settle();

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  it("when the page moved it on purpose as the action ran (the scan field of check-in)", async () => {
    function Page() {
      const [open, setOpen] = useState(false);
      const scanRef = useRef<HTMLInputElement>(null);
      return (
        <>
          <input ref={scanRef} aria-label="Scan" />
          <button onClick={() => setOpen(true)}>Revoke</button>
          <ConfirmDialog
            open={open}
            title="Revoke?"
            message="m"
            confirmLabel="Yes, revoke"
            onConfirm={() => {
              scanRef.current?.focus();
              setOpen(false);
            }}
            onCancel={() => setOpen(false)}
          />
        </>
      );
    }
    render(<Page />);
    press(button("Revoke"));

    fireEvent.click(button("Yes, revoke"));
    await settle();

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText("Scan"));
  });

  it("when the page hands the focus on in the effects of the render that closed it, as a queue does after an action (`useFocusHandover`)", async () => {
    function Page() {
      const [open, setOpen] = useState(false);
      const [changes, setChanges] = useState(0);
      const cardRef = useRef<HTMLDivElement>(null);
      const holdsFocus = useFocusHandover(`changes:${changes}`, () => cardRef.current);
      return (
        <>
          <button onClick={() => setOpen(true)} onFocus={holdsFocus}>
            More actions
          </button>
          <div ref={cardRef} tabIndex={-1} aria-label="Card" />
          <ConfirmDialog
            open={open}
            title="Delete all?"
            message="m"
            confirmLabel="Yes, delete all"
            onConfirm={() => {
              // What `useRegistrationDecisions` does once the server has answered: the page is told, and the dialog goes, in one render.
              setChanges((count) => count + 1);
              setOpen(false);
            }}
            onCancel={() => setOpen(false)}
          />
        </>
      );
    }
    render(<Page />);
    press(button("More actions"));

    fireEvent.click(button("Yes, delete all"));
    await settle();

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText("Card"));
  });

  it("when the focus already went to another control before it closed (a click elsewhere, a Tab out of a calendar)", async () => {
    render(
      <>
        <input aria-label="Elsewhere" />
        <ConfirmPage />
      </>,
    );
    press(button("Delete"));
    screen.getByLabelText("Elsewhere").focus();

    pressEscape();
    await settle();

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText("Elsewhere"));
  });

  it("while a window is only suspended under a confirmation: the confirmation has the focus, not the page behind", async () => {
    render(<EditorPage />);
    const editOpener = button("Edit");
    press(editOpener);

    press(button("Delete"));
    await settle();

    expect(screen.getByRole("dialog", { name: "Delete this?" }).contains(document.activeElement)).toBe(true);
    expect(screen.getByRole("dialog", { name: "Editor" })).toBeTruthy();
    expect(document.activeElement).not.toBe(editOpener);
  });
});

/** An editor window that asks a confirmation over itself and suspends its own trap meanwhile, as `UserEditModal` does. */
function EditorPage() {
  const [editing, setEditing] = useState(false);
  const [asking, setAsking] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const close = () => setEditing(false);
  useModalFocusTrap(panelRef, editing && !asking, close);
  return (
    <>
      <button onClick={() => setEditing(true)}>Edit</button>
      {editing && (
        <div ref={panelRef} role="dialog" aria-label="Editor">
          <input aria-label="Name" />
          <button onClick={() => setAsking(true)}>Delete</button>
          <button onClick={close}>Close</button>
        </div>
      )}
      <ConfirmDialog
        open={asking}
        title="Delete this?"
        message="It cannot be undone."
        confirmLabel="Yes, delete"
        onConfirm={() => {
          setAsking(false);
          setEditing(false);
        }}
        onCancel={() => setAsking(false)}
      />
    </>
  );
}

describe("a window with a confirmation over it", () => {
  it("gives the keyboard back to the page once the window under it closes with the confirmation", async () => {
    render(<EditorPage />);
    const editOpener = button("Edit");
    press(editOpener);
    press(button("Delete"));

    fireEvent.click(button("Yes, delete"));
    await settle();

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(editOpener);
  });

  it("gives the keyboard back to the page when the window under it is closed, after a confirmation was cancelled", async () => {
    render(<EditorPage />);
    const editOpener = button("Edit");
    press(editOpener);
    press(button("Delete"));
    pressEscape();
    await settle();

    fireEvent.click(button("Close"));
    await settle();

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(editOpener);
  });
});
