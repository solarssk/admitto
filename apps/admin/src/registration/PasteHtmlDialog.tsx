import { useEffect, useId, useRef, useState } from "react";
import { Button, ModalBackdrop, Notice } from "@admitto/ui";
import type { LegalHtmlLossDto, LegalHtmlPreviewDto } from "../api/types.js";
import { operatorApiErrorMessage } from "../api/operator-api-error.js";
import { useModalFocusTrap } from "../components/useModalFocusTrap.js";
import { useOverscrollBounceGuard } from "../hooks/useOverscrollBounceGuard.js";
import { describeLegalHtmlRemoved } from "./legalHtml.js";
import { handedToSignIn } from "./useLegalTextActions.js";
import "../attendees/add-attendee-modal.css";

/** What a check of the pasted source came back with: the text as the editor would hold it, and what was left out of it. */
interface Checked {
  html: string;
  removed: LegalHtmlLossDto[];
  /** The editor has no italics, quotes, small headings or rules: what the server keeps of them is plain text here. */
  editorDropsMore: boolean;
}

export interface PasteHtmlDialogProps {
  open: boolean;
  onClose: () => void;
  /** The server's cleaning of the source, as a save does it; nothing is stored. */
  preview: (html: string) => Promise<LegalHtmlPreviewDto>;
  /** The text in the form the editor holds it. */
  settle: (cleanedHtml: string) => string;
  /** The cleaned text, to put in the editor in place of what is there. */
  onApply: (html: string) => void;
}

/**
 * The advanced paste of a legal text: the HTML source of an existing notice goes in, the server's cleaner says what it makes of
 * it and what it removes, and only then is the text put in the editor. The cleaner is the one a save uses; this window holds no
 * copy of its rules.
 */
export function PasteHtmlDialog({ open, onClose, preview, settle, onApply }: Readonly<PasteHtmlDialogProps>) {
  const titleId = useId();
  const sourceId = useId();
  const resultId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  useOverscrollBounceGuard(scrollRef, open);
  useModalFocusTrap(panelRef, open, onClose);
  const [source, setSource] = useState("");
  const [checked, setChecked] = useState<Checked | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const working = useRef(false);

  useEffect(() => {
    if (!open) return;
    setSource("");
    setChecked(null);
    setError(null);
    working.current = false;
    setBusy(false);
  }, [open]);

  if (!open) return null;

  async function check() {
    if (working.current) return;
    if (source.trim() === "") {
      setError("Paste the HTML source of the text first.");
      return;
    }
    working.current = true;
    setBusy(true);
    setError(null);
    try {
      const cleaned = await preview(source);
      const html = settle(cleaned.content_html);
      setChecked({ html, removed: cleaned.removed, editorDropsMore: html !== cleaned.content_html });
    } catch (err) {
      if (handedToSignIn(err)) return;
      setChecked(null);
      setError(operatorApiErrorMessage(err, "Could not check this text. Try again."));
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  const empty = checked !== null && checked.html === "";
  const removedText = checked === null ? "" : describeLegalHtmlRemoved(checked.removed);

  return (
    <dialog className="add-attendee-modal" open aria-modal="true" aria-labelledby={titleId}>
      <ModalBackdrop />
      <div className="add-attendee-modal__panel add-attendee-modal__panel--wide" ref={panelRef}>
        <div className="add-attendee-modal__scroll at-flow at-scroll" ref={scrollRef}>
          <h2 className="add-attendee-modal__title" id={titleId}>
            Paste HTML
          </h2>
          <p className="add-attendee-modal__hint">
            Paste the HTML source of an existing text. It is cleaned the way a save cleans it, and you see what was removed before it is
            put in the editor.
          </p>
          <div className="at-field">
            <label className="at-label" htmlFor={sourceId}>
              HTML source
            </label>
            <textarea
              id={sourceId}
              className="at-textarea"
              rows={8}
              value={source}
              spellCheck={false}
              readOnly={busy}
              onChange={(event) => {
                setSource(event.target.value);
                setChecked(null);
                setError(null);
              }}
            />
          </div>
          {error && (
            <Notice variant="error" role="alert">
              {error}
            </Notice>
          )}
          {checked !== null && (
            <>
              {removedText === "" ? (
                <Notice variant="success">Nothing was removed.</Notice>
              ) : (
                <Notice variant="warning">{`Removed: ${removedText}. The words inside them stay where there are any.`}</Notice>
              )}
              {checked.editorDropsMore && (
                <Notice variant="info">The editor has no italics, quotes, small headings or rules, so they become plain text.</Notice>
              )}
              {empty ? (
                <Notice variant="warning">Nothing is left to put in the editor.</Notice>
              ) : (
                <div className="at-field">
                  <label className="at-label" htmlFor={resultId}>
                    Result
                  </label>
                  <textarea id={resultId} className="at-textarea" rows={8} value={checked.html} readOnly spellCheck={false} />
                </div>
              )}
            </>
          )}
          <div className="add-attendee-modal__actions">
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            {checked === null || empty ? (
              <Button type="button" variant="primary" loading={busy} onClick={() => void check()}>
                Check
              </Button>
            ) : (
              <Button
                type="button"
                variant="primary"
                onClick={() => {
                  onApply(checked.html);
                  onClose();
                }}
              >
                Replace the text
              </Button>
            )}
          </div>
        </div>
      </div>
    </dialog>
  );
}
