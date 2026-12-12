import { useCallback, useEffect, useRef, useState } from "react";
import { deleteLegalDraft, fetchLegalDraft, LegalDraftConflictError, saveLegalDraft, saveLegalDraftOnLeave } from "../api/client.js";
import type { LegalDocumentDraftDto } from "../api/types.js";

/** How long the text must stay unchanged before it is autosaved. */
export const LEGAL_DRAFT_DELAY_MS = 2000;

/** How long to wait before the look for an existing copy is tried again after it failed. */
export const LEGAL_DRAFT_LOOKUP_RETRY_MS = 5000;

/** `saved`: the server holds what is on the screen. `failed`: the last autosave did not reach it. `conflict`: someone else wrote the copy meanwhile. */
export type LegalDraftStatus = "idle" | "saved" | "failed" | "conflict";

interface LegalDraftArgs {
  eventId: string;
  /** The text the draft belongs to; null for a text whose address is not known yet (a new extra consent), which has no draft. */
  textRef: string | null;
  enabled: boolean;
  title: string;
  /** What the editor reports; null before it has reported. */
  html: string | null;
  /** True while the title or the text differs from what is saved. */
  dirty: boolean;
  /** `content_updated_at` of the saved text, null for one that is not saved. */
  baseContentAt: string | null;
}

/**
 * The autosaved copy of a text on the server. On opening it looks for a copy and offers it (`offer`); while the text differs from
 * the saved one it writes the copy after LEGAL_DRAFT_DELAY_MS of quiet, one write at a time; when the text is back to the saved one
 * it removes the copy. `onServer` is true while the server holds exactly what is on the screen. A copy that someone else wrote after the one this editor saw is never overwritten: autosaving stops and `conflict` holds their copy until the person chooses (`keepMine` or `takeTheirs`). Nothing is written while an offered copy waits for an answer, so the offer is not overwritten. A failed
 * read or write is a `failed` status, never an error that stops the writing of the text itself.
 */
export function useLegalDraft({ eventId, textRef, enabled, title, html, dirty, baseContentAt }: Readonly<LegalDraftArgs>) {
  const [offer, setOffer] = useState<LegalDocumentDraftDto | null>(null);
  const [status, setStatus] = useState<LegalDraftStatus>("idle");
  // What the last successful write held: the changes on the screen are on the server only while they equal it.
  const [written, setWritten] = useState<{ title: string; html: string } | null>(null);
  // Whether the server was asked for an existing copy: nothing is written before the answer is in, or a copy would be overwritten
  // before it was offered. A failed look is tried again, and the text keeps being edited meanwhile.
  const [lookup, setLookup] = useState<"pending" | "ready" | "failed">("pending");
  const [lookupTry, setLookupTry] = useState(0);
  // Set from the moment a save starts until it ends, so no copy is written over the text that is being saved.
  const [suspended, setSuspended] = useState(false);
  // The copy that someone else wrote after the one this editor saw; autosaving waits for the person's choice.
  const [conflict, setConflict] = useState<LegalDocumentDraftDto | null>(null);
  // The `revision` of the copy this editor last saw or wrote; null when it knows of none. Every write names it.
  const revision = useRef<number | null>(null);
  // The `draft_id` of that copy: a copy deleted and written anew restarts at revision 1, so the revision alone is not enough.
  const draftId = useRef<string | null>(null);
  // Counts the choices about a conflict or an offered copy: a write queued before one must not be sent after it.
  const generation = useRef(0);
  // Names this editor to the server, so a write as the page closes follows only its own writes, not another tab's.
  const [editorId] = useState(() => crypto.randomUUID());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Set once the text was saved or deleted: a copy that the first look finds late is already gone from the server.
  const gone = useRef(false);
  // True while the server may hold a copy that this editor wrote or took over.
  const stored = useRef(false);
  // The writes, one after another: a slow one is never overtaken by a later one.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const active = enabled && textRef !== null;

  const enqueue = useCallback((job: () => Promise<void>) => {
    queue.current = queue.current.then(job, job);
  }, []);

  // Deleting the copy takes back the acknowledgement of what was written, so the same text typed again is not taken for kept.
  const [deleting, setDeleting] = useState(0);
  // Writes that are queued or out: while one is, the copy on the server is about to change, so an acknowledged snapshot is not safe.
  const [writing, setWriting] = useState(0);
  const removeCopy = useCallback(
    (ref: string) => {
      // Until the delete is through, the server may or may not hold the copy: the screen is not taken for kept.
      setDeleting((n) => n + 1);
      enqueue(() =>
        deleteLegalDraft(eventId, ref)
          .then(
            () => {
              revision.current = null;
              draftId.current = null;
              setWritten(null);
            },
            () => undefined,
          )
          .finally(() => setDeleting((n) => n - 1)),
      );
    },
    [enqueue, eventId],
  );

  useEffect(() => {
    if (!active) return undefined;
    const controller = new AbortController();
    gone.current = false;
    fetchLegalDraft(eventId, textRef, controller.signal)
      .then((draft) => {
        setLookup("ready");
        setStatus((current) => (current === "failed" ? "idle" : current));
        if (draft === null || gone.current) return;
        stored.current = true;
        setOffer(draft);
      })
      .catch(() => {
        // A lookup that was aborted by leaving or by another one answers nothing.
        /* v8 ignore if */
        if (controller.signal.aborted) return;
        setLookup("failed");
        setStatus("failed");
      });
    return () => controller.abort();
  }, [active, eventId, textRef, lookupTry]);

  // A failed look is tried again.
  useEffect(() => {
    if (lookup !== "failed") return undefined;
    const retry = setTimeout(() => setLookupTry((n) => n + 1), LEGAL_DRAFT_LOOKUP_RETRY_MS);
    return () => clearTimeout(retry);
  }, [lookup, lookupTry]);

  useEffect(() => {
    if (!active || html === null || offer !== null || lookup !== "ready" || suspended || conflict !== null) return undefined;
    if (!dirty) {
      if (stored.current) {
        stored.current = false;
        setStatus("idle");
        removeCopy(textRef);
      }
      return undefined;
    }
    timer.current = setTimeout(() => {
      timer.current = null;
      stored.current = true;
      setWriting((n) => n + 1);
      const queuedIn = generation.current;
      enqueue(async () => {
        try {
          // A choice about a conflict was made while this write waited: it holds the text of before the choice.
          if (generation.current !== queuedIn) return;
          const row = await saveLegalDraft(eventId, textRef, {
            title,
            content_html: html,
            base_content_at: baseContentAt,
            base_revision: revision.current,
            base_draft_id: draftId.current,
            editor_id: editorId,
          });
          revision.current = row.revision;
          draftId.current = row.draft_id;
          setStatus("saved");
          setWritten({ title, html });
        } catch (error) {
          if (error instanceof LegalDraftConflictError) {
            generation.current += 1;
            setConflict(error.draft);
            setStatus("conflict");
          } else {
            setStatus("failed");
          }
        } finally {
          setWriting((n) => n - 1);
        }
      });
    }, LEGAL_DRAFT_DELAY_MS);
    return () => {
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
    };
  }, [active, eventId, textRef, title, html, dirty, baseContentAt, offer, lookup, suspended, conflict, editorId, enqueue, removeCopy]);

  // Leaving the page with changes the server does not hold yet: the last of them are sent as the page goes.
  const onServer = deleting === 0 && writing === 0 && status === "saved" && written !== null && written.title === title && written.html === html;
  useEffect(() => {
    if (!active || html === null || offer !== null || lookup !== "ready" || suspended || conflict !== null || !dirty || onServer) return undefined;
    // `leave` lets the server accept the write although a slower one of this editor has already moved the revision on.
    const send = () =>
      saveLegalDraftOnLeave(eventId, textRef, { title, content_html: html, base_content_at: baseContentAt, base_revision: revision.current, base_draft_id: draftId.current, leave: true, editor_id: editorId });
    window.addEventListener("pagehide", send);
    return () => window.removeEventListener("pagehide", send);
  }, [active, eventId, textRef, title, html, dirty, onServer, offer, lookup, suspended, conflict, baseContentAt, editorId]);

  /** A save starts: the write that waits for its quiet time is cancelled, and none starts until `resume` or `saved`. Resolves when the writes that are out are done. */
  const settle = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    setSuspended(true);
    return queue.current;
  }, []);

  /** The save did not go through: autosaving goes on. */
  const resume = useCallback(() => setSuspended(false), []);

  /** The text was saved: the server dropped the copy with it. */
  const saved = useCallback(() => {
    stored.current = false;
    revision.current = null;
    draftId.current = null;
    generation.current += 1;
    setConflict(null);
    setSuspended(false);
    setStatus("idle");
    gone.current = true;
    // The save took the copy off the server: an offer of it, or what was known of it, is void.
    setOffer(null);
    setWritten(null);
  }, []);

  /** The person's answer to the offered copy: it is taken (it stays on the server) or thrown away. */
  const answerOffer = useCallback(
    (copy: LegalDocumentDraftDto, take: boolean) => {
      setOffer(null);
      if (take) {
        revision.current = copy.revision;
        draftId.current = copy.draft_id;
        generation.current += 1;
        setStatus("saved");
        setWritten({ title: copy.title, html: copy.content_html });
        return;
      }
      stored.current = false;
      removeCopy(copy.ref);
    },
    [removeCopy],
  );

  /** The changes are given up: the copy goes too. */
  const discard = useCallback(() => {
    stored.current = false;
    setConflict(null);
    setStatus("idle");
    if (textRef !== null) removeCopy(textRef);
  }, [removeCopy, textRef]);

  /** The text on the screen is kept: it is written over their copy from here on. */
  const keepMine = useCallback((copy: LegalDocumentDraftDto) => {
    revision.current = copy.revision;
    draftId.current = copy.draft_id;
    generation.current += 1;
    setConflict(null);
    setStatus("idle");
  }, []);

  /** Their copy is taken: the caller puts it on the screen, and it is what the server holds. */
  const takeTheirs = useCallback((copy: LegalDocumentDraftDto) => {
    revision.current = copy.revision;
    draftId.current = copy.draft_id;
    generation.current += 1;
    setConflict(null);
    setStatus("saved");
    setWritten({ title: copy.title, html: copy.content_html });
  }, []);

  return { offer, conflict, status, onServer, settle, resume, saved, answerOffer, discard, keepMine, takeTheirs };
}
