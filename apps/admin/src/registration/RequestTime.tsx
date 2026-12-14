import type { ReactNode } from "react";
import { TimeText } from "../components/TimeStack.js";
import { formatActorTime } from "../utils/event-dates.js";

/**
 * A time of a request in a sentence or a list of facts ("The link works until ...", "Sent ..."): the same text for every viewer. A thing the guest did is in
 * the zone of the guest's browser when the event kept it (`timeZone`), otherwise, and for what the system or a staff member did, in UTC. In the look of every time (time-stack.css: digits that align, the zone quiet). `<time>` keeps its machine-readable form.
 */
export function RequestInlineTime({ iso, timeZone }: Readonly<{ iso: string; timeZone?: string | null }>): ReactNode {
  return (
    <time dateTime={iso}>
      <TimeText>{formatActorTime(iso, timeZone)}</TimeText>
    </time>
  );
}

/**
 * The time a guest sent a request, as a row or a card of the list shows it: one line, in the zone of the guest's browser when the event kept it (`timeZone`,
 * null when it did not: then UTC). The zone's offset says whose clock it is; the viewer's own zone is never put in its place.
 */
export function RequestSentTime({ iso, timeZone }: Readonly<{ iso: string; timeZone: string | null | undefined }>): ReactNode {
  return (
    <time dateTime={iso} title={timeZone ? "Guest's local time" : undefined}>
      <TimeText>{formatActorTime(iso, timeZone)}</TimeText>
    </time>
  );
}
