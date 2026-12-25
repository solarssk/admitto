import type { ReactNode } from "react";
import { EventTime } from "../components/EventTime.js";

/**
 * A time of a request, in a list, a sentence or a note: the event's clock, as every time on an event screen. The tooltip adds UTC and, when the
 * event kept the zone of the guest's browser (`guestZone`), the guest's own clock.
 */
export function RequestTime({ iso, eventZone, guestZone }: Readonly<{ iso: string; eventZone: string; guestZone?: string | null }>): ReactNode {
  return <EventTime iso={iso} eventZone={eventZone} actor={{ zone: guestZone, label: "Guest's zone" }} />;
}
