import { useCallback, useEffect, useRef } from "react";
import { fetchTimezoneForCoordinates } from "../api/client.js";
import type { GeocodingResultDto } from "../api/types.js";

/**
 * Fills the event timezone from the venue the admin picked on the map search, as long as the
 * admin has not chosen a timezone themselves. A timezone they picked is never replaced, and a
 * failed or empty lookup changes nothing.
 */
export function useTimezoneFromPin(apply: (timezone: string) => void) {
  const chosenByAdmin = useRef(false);
  const request = useRef(0);
  const applyRef = useRef(apply);
  useEffect(() => {
    applyRef.current = apply;
  });

  const markChosen = useCallback(() => {
    chosenByAdmin.current = true;
    request.current += 1;
  }, []);

  /** Drops a lookup that is still running (venue text changed, or the form is being saved). */
  const cancel = useCallback(() => {
    request.current += 1;
  }, []);

  const reset = useCallback(() => {
    chosenByAdmin.current = false;
    request.current += 1;
  }, []);

  const followPin = useCallback((result: GeocodingResultDto) => {
    const mine = ++request.current;
    if (chosenByAdmin.current) return;
    fetchTimezoneForCoordinates(result.latitude, result.longitude).then(
      ({ timezone }) => {
        if (timezone && mine === request.current && !chosenByAdmin.current) {
          applyRef.current(timezone);
        }
      },
      () => undefined,
    );
  }, []);

  return { followPin, markChosen, cancel, reset };
}
