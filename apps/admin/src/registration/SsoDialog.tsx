import { useId, useRef, type FormEvent, type ReactNode } from "react";
import { Button, ModalBackdrop } from "@admitto/ui";
import { DialogHeader } from "../components/DialogHeader.js";
import { useModalFocusTrap } from "../components/useModalFocusTrap.js";
import "../attendees/add-attendee-modal.css";
import "./registration-access.css";

/**
 * The window of one part of the company sign-in (who can register, the details from the account): the look of the window that sets the
 * event password. It holds a copy of what it edits. Done hands the copy to the form of the tab, and the Save of the tab saves it with the rest;
 * Cancel and Escape throw the copy away. A click outside does not close it, so what was typed is not lost by a slip.
 */
export function SsoDialog({
  title,
  icon,
  description,
  width,
  doneDisabled = false,
  children,
  onCancel,
  onDone,
}: Readonly<{
  title: string;
  /** A Tabler icon element, in the round chip before the title. */
  icon: ReactNode;
  description: string;
  width: 560 | 640 | 720;
  /** What is typed cannot be kept yet: the fields say why, and Done waits. */
  doneDisabled?: boolean;
  children: ReactNode;
  onCancel: () => void;
  onDone: () => void;
}>) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  useModalFocusTrap(panelRef, true, onCancel);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!doneDisabled) onDone();
  }

  return (
    <dialog className="add-attendee-modal" open aria-modal="true" aria-labelledby={titleId}>
      <ModalBackdrop />
      <div className={`add-attendee-modal__panel add-attendee-modal__panel--w${width}`} ref={panelRef}>
        <form className="add-attendee-modal__scroll at-flow at-scroll" onSubmit={submit}>
          <DialogHeader titleId={titleId} title={title} icon={icon} description={description} />
          {children}
          <div className="add-attendee-modal__actions">
            <Button type="button" variant="secondary" onClick={onCancel}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={doneDisabled}>
              Done
            </Button>
          </div>
        </form>
      </div>
    </dialog>
  );
}
