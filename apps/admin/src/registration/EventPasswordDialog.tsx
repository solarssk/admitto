import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Button, ModalBackdrop, Notice } from "@admitto/ui";
import { REGISTRATION_PASSWORD_MAX, REGISTRATION_PASSWORD_MIN, registrationPasswordLength } from "@admitto/shared";
import { ApiError, setRegistrationPassword } from "../api/client.js";
import { hasApiErrorCode, operatorApiErrorMessage } from "../api/operator-api-error.js";
import { useModalFocusTrap } from "../components/useModalFocusTrap.js";
import { redirectToLogin } from "../identity/loginRedirect.js";
import { NO_AUTOFILL_PROPS } from "../utils/no-autofill.js";
import "../attendees/add-attendee-modal.css";
import "./event-password-dialog.css";
import { DialogHeader } from "../components/DialogHeader.js";

const LENGTH_MESSAGE = `The password needs ${REGISTRATION_PASSWORD_MIN} to ${REGISTRATION_PASSWORD_MAX} characters.`;

const ignore = () => undefined;

/**
 * Sets the password of the event, or changes it. It is hidden as it is typed, with a button to show it, because there is no
 * second chance to read it: the password is checked here for its length only and goes to the server in the body of one request,
 * never in an address, and the server never sends it back. A click outside does not close the dialog (what was typed would be
 * lost); Cancel and Escape do, and none of them while the request runs.
 */
export function EventPasswordDialog({
  open,
  eventId,
  hasPassword,
  onClose,
  onSaved,
  onArchived,
}: Readonly<{
  open: boolean;
  eventId: string;
  /** A password is set already: this one replaces it. */
  hasPassword: boolean;
  onClose: () => void;
  /** The password was saved. */
  onSaved: () => void;
  /** The server refused because the event is archived (with the words for it): there is nothing to save, so the dialog closes itself. */
  onArchived: (message: string) => void;
}>) {
  const titleId = useId();
  const fieldId = useId();
  const hintId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState("");
  const [shown, setShown] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useModalFocusTrap(panelRef, open, saving ? ignore : onClose);

  // A password that was typed is not kept: not after the dialog closes, and not for the next time it opens. The field has the focus
  // when it opens (the focus trap puts it on the first control, which is the button that shows the password, so this comes after it).
  useEffect(() => {
    setValue("");
    setShown(false);
    setError(null);
    if (open) fieldRef.current?.focus();
  }, [open]);

  if (!open) return null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    const length = registrationPasswordLength(value);
    if (length < REGISTRATION_PASSWORD_MIN || length > REGISTRATION_PASSWORD_MAX) {
      setError(LENGTH_MESSAGE);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await setRegistrationPassword(eventId, value);
      setValue("");
      onSaved();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        redirectToLogin();
        return;
      }
      const message = operatorApiErrorMessage(err, "Could not save the password.");
      if (hasApiErrorCode(err, "event_archived")) {
        onClose();
        onArchived(message);
      } else setError(message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog className="add-attendee-modal" open aria-modal="true" aria-labelledby={titleId}>
      <ModalBackdrop />
      <div className="add-attendee-modal__panel add-attendee-modal__panel--w560" ref={panelRef}>
        <form className="add-attendee-modal__scroll at-flow at-scroll" onSubmit={(event) => void submit(event)}>
          <DialogHeader
            titleId={titleId}
            title={hasPassword ? "Change the event password" : "Set the event password"}
            icon={<i className="ti ti-lock" />}
            description="Guests enter this password before they see the form. You cannot read it again after you save it, so keep a copy to share with them."
          />
          <div className="at-field">
            <label className="at-label" htmlFor={fieldId}>
              Password
            </label>
            <div className="at-control event-password__control">
              <input
                ref={fieldRef}
                id={fieldId}
                className={`at-input${error === null ? "" : " at-input--invalid"}`}
                type={shown ? "text" : "password"}
                {...NO_AUTOFILL_PROPS}
                value={value}
                readOnly={saving}
                aria-invalid={error === null ? undefined : true}
                aria-describedby={hintId}
                onChange={(event) => {
                  setValue(event.target.value);
                  setError(null);
                }}
              />
              <button
                type="button"
                className="event-password__eye"
                aria-label={shown ? "Hide the password" : "Show the password"}
                onClick={() => setShown((current) => !current)}
              >
                <i className={`ti ti-${shown ? "eye-off" : "eye"}`} aria-hidden="true" />
              </button>
            </div>
            <span id={hintId} className="at-hint">
              {`${REGISTRATION_PASSWORD_MIN} to ${REGISTRATION_PASSWORD_MAX} characters. Guests type it exactly as you do, spaces included.`}
            </span>
          </div>
          {error && (
            <Notice variant="error" role="alert">
              {error}
            </Notice>
          )}
          <div className="add-attendee-modal__actions">
            <Button type="button" variant="secondary" disabled={saving} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={saving}>
              Save
            </Button>
          </div>
        </form>
      </div>
    </dialog>
  );
}
