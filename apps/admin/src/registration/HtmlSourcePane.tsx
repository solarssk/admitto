import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { html } from "@codemirror/lang-html";
import { EditorView } from "@codemirror/view";
import { Notice } from "@admitto/ui";
import type { LegalHtmlLossDto, LegalHtmlPreviewDto } from "../api/types.js";
import { CODE_EDITOR_BASIC_SETUP } from "../components/codeEditorSetup.js";
import { operatorApiErrorMessage } from "../api/operator-api-error.js";
import { describeLegalHtmlRemoved } from "./legalHtml.js";
import { handedToSignIn } from "./useLegalTextActions.js";
import "../communication/communication.css";
import "./legal-editor.css";

/** How long typing rests before the source is checked and put in the editor. */
export const SOURCE_CHECK_DELAY_MS = 400;

/** What the last check of the source came back with: what was left out of it, and whether the editor drops more. */
interface Checked {
  removed: LegalHtmlLossDto[];
  /** The editor shows less than the server keeps (a line break): the text it holds is the shorter one. */
  editorDropsMore: boolean;
}

export interface HtmlSourcePaneProps {
  /** The text as the editor holds it when the view opens. */
  initialSource: string;
  readOnly: boolean;
  labelledBy: string;
  /** The server's cleaning of the source, as a save does it; nothing is stored. */
  preview: (html: string) => Promise<LegalHtmlPreviewDto>;
  /** The text in the form the editor holds it. */
  settle: (cleanedHtml: string) => string;
  /** The cleaned text, to put in the editor in place of what is there. */
  onApply: (html: string) => void;
}

/**
 * The HTML source of a legal text. What is typed here goes through the server's cleaner, the one a save uses, a moment after
 * typing stops, and the result is put in the editor: the editor, and so a save, always hold what this view shows once it
 * has been cleaned. The view says what the cleaner removed. It holds no copy of the cleaner's rules. It is the code editor of the
 * mail templates (CodeMirror), so it is loaded only when the view is opened (`React.lazy` in LegalHtmlEditor.tsx).
 */
export default function HtmlSourcePane({ initialSource, readOnly, labelledBy, preview, settle, onApply }: Readonly<HtmlSourcePaneProps>) {
  const noteId = useId();
  const [source, setSource] = useState(initialSource);
  const [checked, setChecked] = useState<Checked | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; html: string } | null>(null);

  async function check(html: string) {
    const turn = ++latest.current;
    try {
      const cleaned = await preview(html);
      if (turn !== latest.current) return;
      const settled = settle(cleaned.content_html);
      setChecked({ removed: cleaned.removed, editorDropsMore: settled !== cleaned.content_html });
      setError(null);
      onApply(settled);
    } catch (err) {
      if (turn !== latest.current || handedToSignIn(err)) return;
      setChecked(null);
      setError(operatorApiErrorMessage(err, "Could not check this text. Try again."));
    }
  }
  // The effect that runs on leaving the view reads this, so it checks with the latest props.
  const run = useRef(check);
  run.current = check;

  // Leaving the view (or the page) does not drop what was typed in the last moment: it is checked at once.
  useEffect(
    () => () => {
      const waiting = pending.current;
      if (!waiting) return;
      clearTimeout(waiting.timer);
      void run.current(waiting.html);
    },
    [],
  );

  // One function for the life of the editor: a new one reconfigures it (see CODE_EDITOR_BASIC_SETUP).
  const change = useCallback((html: string) => {
    setSource(html);
    if (pending.current) clearTimeout(pending.current.timer);
    const timer = setTimeout(() => {
      pending.current = null;
      void run.current(html);
    }, SOURCE_CHECK_DELAY_MS);
    pending.current = { timer, html };
  }, []);

  const removedText = checked === null ? "" : describeLegalHtmlRemoved(checked.removed);
  const notes = Boolean(error) || removedText !== "" || checked?.editorDropsMore === true;
  const extensions = useMemo(
    () => [
      html(),
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({
        "aria-labelledby": labelledBy,
        ...(readOnly ? { inputmode: "none" } : {}),
      }),
    ],
    [labelledBy, readOnly],
  );
  // The notes are named on the field by hand: putting them in the extensions would reconfigure the editor each time a check
  // answers, and close the search panel with it.
  const wrapper = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const content = wrapper.current?.querySelector(".cm-content");
    if (notes) content?.setAttribute("aria-describedby", noteId);
    else content?.removeAttribute("aria-describedby");
  }, [notes, noteId]);

  return (
    <div className="legal-source" ref={wrapper}>
      <CodeMirror
        className={`communication-code-editor legal-source__field${readOnly ? " communication-code-editor--disabled" : ""}`}
        value={source}
        theme="light"
        basicSetup={CODE_EDITOR_BASIC_SETUP}
        extensions={extensions}
        readOnly={readOnly}
        indentWithTab={false}
        onChange={change}
      />
      {notes && (
        <div id={noteId} className="legal-source__notes">
          {error && (
            <Notice variant="error" role="alert">
              {error}
            </Notice>
          )}
          {removedText !== "" && <Notice variant="warning">{`Removed: ${removedText}. The words inside them stay where there are any.`}</Notice>}
          {checked?.editorDropsMore && (
            <Notice variant="info">The editor cannot show everything the HTML had, such as line breaks, so they are left out.</Notice>
          )}
        </div>
      )}
    </div>
  );
}
