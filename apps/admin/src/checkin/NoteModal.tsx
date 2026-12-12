import { useRef, useState } from "react";
import { Button, ModalBackdrop } from "@admitto/ui";
import { DialogHeader } from "../components/DialogHeader.js";
import { useModalFocusTrap } from "../components/useModalFocusTrap.js";
import "./note-modal.css";

type NoteModalProps = {
  open: boolean;
  onClose: () => void;
  onSubmit: (body: string) => Promise<void>;
};

export function NoteModal({ open, onClose, onSubmit }: Readonly<NoteModalProps>) {
  const [value, setValue] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  const handleClose = () => { setValue(""); onClose(); };

  useModalFocusTrap(panelRef, open, handleClose);

  if (!open) return null;

  const handleSubmit = async () => {
    const body = value.trim();
    if (!body || submitting) return;
    setSubmitting(true);
    try {
      await onSubmit(body);
      setValue("");
      onClose();
    } catch {
      // onSubmit already surfaced the error; keep modal open so operator can retry
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <dialog open className="note-modal" aria-modal="true" aria-labelledby="note-modal-title">
      <ModalBackdrop />
      <div ref={panelRef} className="note-modal__panel">
        <DialogHeader
          titleId="note-modal-title"
          title="Add note"
          icon={<i className="ti ti-note" />}
          description="Do not record medical, dietary, or other sensitive personal data."
          descriptionId="note-modal-hint"
        />
        <textarea
          id="note-modal-textarea"
          name="note"
          aria-describedby="note-modal-hint"
          className="note-modal__textarea"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          maxLength={2000}
          rows={4}
          placeholder="Add a note…"
          disabled={submitting}
        />
        <span className="note-modal__counter">{value.length} / 2000</span>
        <div className="note-modal__actions">
          <Button type="button" variant="secondary" disabled={submitting} onClick={handleClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            loading={submitting}
            loadingLabel="Saving…"
            disabled={!value.trim() || submitting}
            onClick={() => void handleSubmit()}
          >
            Add note
          </Button>
        </div>
      </div>
    </dialog>
  );
}
