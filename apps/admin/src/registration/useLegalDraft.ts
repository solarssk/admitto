import { useCallback, useEffect, useRef, useState } from "react";
import { deleteLegalDraft, fetchLegalDraft, saveLegalDraft } from "../api/client.js";
import type { LegalDocumentDraftDto } from "../api/types.js";

/** How long the text must stay unchanged before it is autosaved. */
export const LEGAL_DRAFT_DELAY_MS = 2000;

/** `saved`: the server holds what is on the screen. `failed`: the last autosave did not reach it. */
export type LegalDraftStatus = "idle" | "saved" | "failed";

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
  /** `updated_at` of the saved text, null for one that is not saved. */
  baseUpdatedAt: string | null;
}

/**
 * The autosaved copy of a text on the server. On opening it looks for a copy and offers it (`offer`); while the text differs from
 * the saved one it writes the copy after LEGAL_DRAFT_DELAY_MS of quiet, one write at a time; when the text is back to the saved one
 * it removes the copy. Nothing is written while an offered copy waits for an answer, so the offer is not overwritten. A failed
 * read or write is a `failed` status, never an error that stops the writing of the text itself.
 */
export function useLegalDraft({ eventId, textRef, enabled, title, html, dirty, baseUpdatedAt }: Readonly<LegalDraftArgs>) {
  const [offer, setOffer] = useState<LegalDocumentDraftDto | null>(null);
  const [status, setStatus] = useState<LegalDraftStatus>("idle");
  // True while the server may hold a copy that this editor wrote or took over.
  const stored = useRef(false);
  // The writes, one after another: a slow one is never overtaken by a later one.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const active = enabled && textRef !== null;

  const enqueue = useCallback((job: () => Promise<void>) => {
    queue.current = queue.current.then(job, job);
  }, []);

  useEffect(() => {
    if (!active) return undefined;
    const controller = new AbortController();
    fetchLegalDraft(eventId, textRef, controller.signal)
      .then((draft) => {
        if (draft === null) return;
        stored.current = true;
        setOffer(draft);
      })
      // Only an offer: when the copy cannot be read the text is written as if there were none.
      .catch(() => undefined);
    return () => controller.abort();
  }, [active, eventId, textRef]);

  useEffect(() => {
    if (!active || html === null || offer !== null) return undefined;
    if (!dirty) {
      if (stored.current) {
        stored.current = false;
        setStatus("idle");
        enqueue(() => deleteLegalDraft(eventId, textRef).catch(() => undefined));
      }
      return undefined;
    }
    const timer = setTimeout(() => {
      stored.current = true;
      enqueue(async () => {
        try {
          await saveLegalDraft(eventId, textRef, { title, content_html: html, base_updated_at: baseUpdatedAt });
          setStatus("saved");
        } catch {
          setStatus("failed");
        }
      });
    }, LEGAL_DRAFT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [active, eventId, textRef, title, html, dirty, baseUpdatedAt, offer, enqueue]);

  /** Waits for the writes that are out, so a save is not followed by a late copy. */
  const settle = useCallback(() => queue.current, []);

  /** The text was saved: the server dropped the copy with it. */
  const saved = useCallback(() => {
    stored.current = false;
    setStatus("idle");
  }, []);

  /** The person's answer to the offer: the copy is taken (it stays on the server) or thrown away. */
  const answerOffer = useCallback(
    (take: boolean) => {
      setOffer(null);
      if (take) {
        setStatus("saved");
        return;
      }
      stored.current = false;
      if (textRef !== null) enqueue(() => deleteLegalDraft(eventId, textRef).catch(() => undefined));
    },
    [enqueue, eventId, textRef],
  );

  /** The changes are given up: the copy goes too. */
  const discard = useCallback(() => {
    stored.current = false;
    setStatus("idle");
    if (textRef !== null) enqueue(() => deleteLegalDraft(eventId, textRef).catch(() => undefined));
  }, [enqueue, eventId, textRef]);

  return { offer, status, settle, saved, answerOffer, discard };
}
