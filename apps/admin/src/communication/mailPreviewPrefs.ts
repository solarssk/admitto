import { useSyncExternalStore } from "react";

export type PreviewDevice = "desktop" | "phone";
export type PreviewScheme = "light" | "dark";
export interface MailPreviewPrefs {
  device: PreviewDevice;
  scheme: PreviewScheme;
}

const KEY = "admitto_mail_preview";
const DEFAULTS: MailPreviewPrefs = { device: "desktop", scheme: "light" };

/** One choice for every mail preview (Send, Templates): the width and the colour scheme follow the person, not the card. Held per browser; it carries no personal data. */
function read(): MailPreviewPrefs {
  if (typeof window === "undefined") return DEFAULTS;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<MailPreviewPrefs> | null;
    return {
      device: raw?.device === "phone" ? "phone" : "desktop",
      scheme: raw?.scheme === "dark" ? "dark" : "light",
    };
  } catch {
    return DEFAULTS;
  }
}

let current = read();
const listeners = new Set<() => void>();

export function setMailPreviewPrefs(patch: Partial<MailPreviewPrefs>): void {
  current = { ...current, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // Best effort: without storage the choice lasts until the page is closed.
  }
  for (const listener of listeners) listener();
}

/** For tests: forget the choice, in memory and in storage. */
export function resetMailPreviewPrefs(): void {
  current = DEFAULTS;
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing to forget.
  }
  for (const listener of listeners) listener();
}

export function useMailPreviewPrefs(): MailPreviewPrefs {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
    () => DEFAULTS,
  );
}
