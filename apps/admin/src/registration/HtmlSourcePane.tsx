import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { html } from "@codemirror/lang-html";
import { EditorView } from "@codemirror/view";
import { Button, Notice, TopProgressBar } from "@admitto/ui";
import { ApiError } from "../api/client.js";
import { useDelayedLoading, useLoadingGate } from "../hooks/useDelayedLoading.js";
import { LOAD_TIMEOUT_MESSAGE, LOAD_TIMEOUT_MS, SLOW_NOTICE_MS, SLOW_NOTICE_TEXT } from "../utils/loading-timing.js";
import type { LegalHtmlLossDto, LegalHtmlPreviewDto } from "../api/types.js";
import { CODE_EDITOR_BASIC_SETUP } from "../components/codeEditorSetup.js";
import { operatorApiErrorMessage } from "../api/operator-api-error.js";
import { describeLegalHtmlRemoved } from "./legalHtml.js";
import { handedToSignIn } from "./useLegalTextActions.js";
import "../communication/communication.css";
import "./legal-editor.css";

/** How long typing rests before the source is checked and put in the editor. */
export const SOURCE_CHECK_DELAY_MS = 400;

/** Whether what is typed here is in the editor: "checking" from the first key until the server's answer is in, "failed" when the answer was a refusal or none. */
export type SourceState = "idle" | "checking" | "failed";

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
  preview: (html: string, signal: AbortSignal) => Promise<LegalHtmlPreviewDto>;
  /** The text in the form the editor holds it. */
  settle: (cleanedHtml: string) => string;
  /** The cleaned text, to put in the editor in place of what is there. */
  onApply: (html: string) => void;
  /** Whether the typed source is in the editor yet: until it is, a save would leave it out. */
  onState: (state: SourceState) => void;
}

/**
 * The HTML source of a legal text. What is typed here goes through the server's cleaner, the one a save uses, a moment after
 * typing stops, and the result is put in the editor: the editor, and so a save, always hold what this view shows once it
 * has been cleaned. The view says what the cleaner removed. It holds no copy of the cleaner's rules. It is the code editor of the
 * mail templates (CodeMirror), so it is loaded only when the view is opened (`React.lazy` in LegalHtmlEditor.tsx).
 */
export default function HtmlSourcePane({ initialSource, readOnly, labelledBy, preview, settle, onApply, onState }: Readonly<HtmlSourcePaneProps>) {
  const noteId = useId();
  const [source, setSource] = useState(initialSource);
  const [checked, setChecked] = useState<Checked | null>(null);
  const [error, setError] = useState<string | null>(null);
  // True when the failed check can be tried again as it is: it did not answer, or the server was not well (a refusal of the text is not).
  const [retryable, setRetryable] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const latest = useRef(0);
  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; html: string } | null>(null);
  // The check that is out: its deadline, and the means to call the request off.
  const inflight = useRef<{ timer: ReturnType<typeof setTimeout>; controller: AbortController } | null>(null);
  const typed = useRef(initialSource);
  // True from the first key until the server's answer is in: the wait is told to the person, and typing goes on.
  const [waiting, setWaiting] = useState(false);
  const gate = useLoadingGate(waiting);
  const slow = useDelayedLoading(waiting, SLOW_NOTICE_MS);
  function tell(state: SourceState) {
    setWaiting(state === "checking");
    onState(state);
  }

  function drop() {
    if (!inflight.current) return;
    clearTimeout(inflight.current.timer);
    inflight.current.controller.abort();
    inflight.current = null;
  }

  async function check(html: string) {
    drop();
    const turn = ++latest.current;
    const controller = new AbortController();
    // A check that does not answer in time is an error with a Retry, never a wait without end.
    // Every move of `latest` also drops the check and its timer, so when this fires the turn is still the current one.
    const timer = setTimeout(() => {
      latest.current += 1;
      drop();
      setChecked(null);
      setError(LOAD_TIMEOUT_MESSAGE);
      setRetryable(true);
      setRetrying(false);
      tell("failed");
    }, LOAD_TIMEOUT_MS);
    inflight.current = { timer, controller };
    try {
      const cleaned = await preview(html, controller.signal);
      if (turn !== latest.current) return;
      drop();
      setRetrying(false);
      const settled = settle(cleaned.content_html);
      setChecked({ removed: cleaned.removed, editorDropsMore: settled !== cleaned.content_html });
      setError(null);
      onApply(settled);
      tell("idle");
    } catch (err) {
      if (turn !== latest.current) return;
      drop();
      setRetrying(false);
      setRetryable(!(err instanceof ApiError && err.status >= 400 && err.status < 500));
      tell("failed");
      if (handedToSignIn(err)) return;
      setChecked(null);
      setError(operatorApiErrorMessage(err, "Could not check this text. Try again."));
    }
  }
  // The effect that runs on leaving the view reads this, so it checks with the latest props.
  const run = useRef(check);
  run.current = check;
  const stateRef = useRef(tell);
  stateRef.current = tell;

  // The view cannot be left while a check is out (LegalHtmlEditor), so nothing is waiting when it goes. A check that is
  // still out then (the form went away) must not put its answer in an editor that has moved on.
  useEffect(
    () => () => {
      if (pending.current) clearTimeout(pending.current.timer);
      pending.current = null;
      latest.current += 1;
      drop();
    },
    [],
  );

  // One function for the life of the editor: a new one reconfigures it (see CODE_EDITOR_BASIC_SETUP).
  const change = useCallback((html: string) => {
    setSource(html);
    typed.current = html;
    // A check that is out for earlier typing is out of date from this key on.
    latest.current += 1;
    drop();
    stateRef.current("checking");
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
    <div className={`legal-source${gate.showIndicator ? " refetch-card" : ""}`} ref={wrapper}>
      {/* Outside the editor: what a screen reader is told about the pause. */}
      <output className="sr-only">{gate.showIndicator ? "Checking the HTML. Saving is paused until it finishes." : ""}</output>
      <TopProgressBar active={gate.showIndicator} placement="container" label="Checking the HTML" />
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
      {slow && !error && (
        <div className="legal-source__notes">
          <Notice variant="info">{SLOW_NOTICE_TEXT}</Notice>
        </div>
      )}
      {notes && (
        <div id={noteId} className="legal-source__notes">
          {error && (
            <Notice variant="error" role="alert">
              {error}
              {retryable && (
                <>
                  {" "}
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={retrying}
                    onClick={() => {
                      // The error stays on screen, with its button busy, until the answer is in.
                      setRetrying(true);
                      tell("checking");
                      void run.current(typed.current);
                    }}
                  >
                    Retry
                  </Button>
                </>
              )}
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
