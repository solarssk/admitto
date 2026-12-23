import type { ReactNode } from "react";
import { formatEventDateTime, formatUtcDateTime, formatZonedClockTime } from "../utils/event-dates.js";
import { TimeText } from "./TimeStack.js";

/** The clock of the person who acted, when Admitto stored the zone of their browser. `label` says whose it is ("Guest's zone"). */
export type ActorClock = { zone: string | null | undefined; label: string };

/**
 * The other clocks a time on an event screen can be read on, one per line, for the tooltip of the time: UTC (unless the event's own clock
 * is UTC) and the clock of the person who acted, when its zone was stored and is not the event's. Undefined when there is nothing to add.
 */
export function otherClocks(iso: string, eventZone: string, actor?: ActorClock): string | undefined {
  const lines: string[] = [];
  if (eventZone !== "UTC") lines.push(formatUtcDateTime(iso));
  if (actor?.zone && actor.zone !== eventZone && actor.zone !== "UTC") lines.push(`${actor.label}: ${formatZonedClockTime(iso, actor.zone)}`);
  return lines.length > 0 ? lines.join("\n") : undefined;
}

/**
 * A time on an event screen: the event's own clock with its offset ("24 Nov 2026, 07:57 UTC+1"), the same text for every staff member and the one
 * the guest form and the check-in use. The tooltip names the other clocks. A system screen shows UTC instead (standards/admin-spa/time-display.md).
 */
export function EventTime({
  iso,
  eventZone,
  actor,
  className,
}: Readonly<{ iso: string; eventZone: string; actor?: ActorClock; /** The class of a time that has a look of its own where it stands (a line of a timeline). */ className?: string }>): ReactNode {
  return (
    <time className={className ? `event-time ${className}` : "event-time"} dateTime={iso} title={otherClocks(iso, eventZone, actor)}>
      <TimeText>{formatEventDateTime(iso, eventZone)}</TimeText>
    </time>
  );
}
