import { useEffect, useRef, useState } from "react";
import { useToast } from "@admitto/ui";
import { ApiError, checkCustomDomain, saveCustomDomain } from "../api/client.js";
import { hasApiErrorCode, operatorApiErrorMessage } from "../api/operator-api-error.js";
import type { CustomDomainDto, RegistrationOwnAddressDto } from "../api/types.js";
import { redirectToLogin } from "../identity/loginRedirect.js";
import { judgeAddressInput } from "./ownAddress.js";

export interface OwnAddressInput {
  eventId: string;
  /** The address as saved, and the host of the instance (an own address cannot be that). */
  saved: RegistrationOwnAddressDto | null;
  instanceHost: string | null;
  /** An answer of the server changed the state: the page takes it and reads the settings again (the link for guests may have moved). */
  onChanged: (state: CustomDomainDto) => void;
  /** A request was refused because the event is archived: the page reads the event again. */
  onArchived: () => void;
}

/**
 * What a superadmin does with the event's own address: type it, save it, remove it and ask for a check. One busy flag for each of the
 * three requests; a failure is a sentence at the field (never the text the server sent), and a request that cannot work for want of a
 * session sends the person to the sign-in.
 */
export function useOwnAddress({ eventId, saved, instanceHost, onChanged, onArchived }: OwnAddressInput) {
  const { addToast } = useToast();
  const [typed, setTyped] = useState(saved?.domain ?? "");
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The typed text follows the saved address when a request changes it, so the controls stay mounted and keep the focus. Not on the
  // first render: the state starts from the saved address already, and a reset then runs after whatever the person typed before the
  // first effects were flushed (on a loaded machine that is possible), which wiped the text and the judgement of it.
  const savedDomain = saved?.domain ?? "";
  const followed = useRef(savedDomain);
  useEffect(() => {
    if (followed.current === savedDomain) return;
    followed.current = savedDomain;
    setTyped(savedDomain);
    setTouched(false);
  }, [savedDomain]);

  const judged = judgeAddressInput(typed, instanceHost);
  // Nothing typed is no mistake until the person tries to save; a name is judged as soon as there is one and the field was left.
  const fieldError = touched && typed.trim() !== "" && !judged.ok ? judged.message : undefined;
  const unchanged = judged.ok && judged.domain === saved?.domain;

  /** The answer of a request that worked, or a sentence at the field for one that did not. */
  async function run(request: () => Promise<CustomDomainDto>, fallback: string): Promise<CustomDomainDto | null> {
    setError(null);
    try {
      return await request();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) redirectToLogin();
      else {
        setError(operatorApiErrorMessage(err, fallback));
        if (hasApiErrorCode(err, "event_archived")) onArchived();
      }
      return null;
    }
  }

  async function save() {
    setTouched(true);
    // The button is busy while a request runs and off for an address that is already saved; for one that is wrong it says why, at the field.
    if (!judged.ok) return;
    setSaving(true);
    const state = await run(() => saveCustomDomain(eventId, judged.domain), "Could not set the address.");
    setSaving(false);
    if (state === null) return;
    // The server answers a saved state with the address that was sent; null is the removed address, which the box shows empty.
    /* v8 ignore next */
    setTyped(state.custom_domain ?? "");
    addToast("Address set. Check it once IT has set it up.", "success");
    onChanged(state);
  }

  async function remove(): Promise<boolean> {
    /* v8 ignore if */
    if (removing) return false;
    setRemoving(true);
    const state = await run(() => saveCustomDomain(eventId, null), "Could not remove the address.");
    setRemoving(false);
    if (state === null) return false;
    setTyped("");
    setTouched(false);
    addToast("Address removed. Guests get links on the main address.", "success");
    onChanged(state);
    return true;
  }

  async function check() {
    /* v8 ignore if */
    if (checking) return;
    setChecking(true);
    const state = await run(() => checkCustomDomain(eventId), "Could not check the address.");
    setChecking(false);
    if (state !== null) onChanged(state);
  }

  return {
    typed,
    edit: (value: string) => {
      setTyped(value);
      setError(null);
    },
    leave: () => setTouched(true),
    fieldError,
    unchanged,
    saving,
    removing,
    checking,
    error,
    save: () => void save(),
    remove,
    check: () => void check(),
  };
}
