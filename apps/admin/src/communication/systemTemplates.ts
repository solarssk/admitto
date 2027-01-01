import {
  SYSTEM_TEMPLATE_NAMES,
  isSystemTemplateName,
  systemTemplateLabel,
  type SystemTemplateName,
} from "@admitto/mail-templates/systemTemplates";
import type { MailTemplateListItem } from "../api/types.js";

/** Picker key of the ticket template while the event has no row of its own (it runs on the shared default). */
export const VIRTUAL_TICKET_KEY = "virtual-ticket";

const VIRTUAL_KEY_PREFIX = "virtual-";

/** Picker key of a registration mail while the event has no row of its own, so it runs on the built-in default. */
export function virtualSystemKey(name: SystemTemplateName): string {
  return `${VIRTUAL_KEY_PREFIX}${name}`;
}

/** Whether a picker key stands for a template that has no row yet: the ticket template, or a registration mail, running
 * on the default. */
export function isVirtualKey(key: string): boolean {
  return key === VIRTUAL_TICKET_KEY || virtualSystemName(key) !== null;
}

/** The system mail a picker key stands for while it has no row, else null (a saved row's key is its id). */
export function virtualSystemName(key: string): SystemTemplateName | null {
  if (!key.startsWith(VIRTUAL_KEY_PREFIX)) return null;
  const name = key.slice(VIRTUAL_KEY_PREFIX.length);
  return isSystemTemplateName(name) ? name : null;
}

/** The registration mail the open picker entry is: a virtual entry, or the saved row of one. Null for any other template. */
export function activeSystemName(
  activeKey: string,
  templates: readonly MailTemplateListItem[],
): SystemTemplateName | null {
  const virtual = virtualSystemName(activeKey);
  if (virtual) return virtual;
  const row = templates.find((t) => t.id === activeKey);
  return row && isSystemTemplateName(row.name) ? row.name : null;
}

/** A Tabler icon for each mail, so they read apart in the picker. A saved row has no icon of its own to show (its
 * icon is locked, like its name). */
export function systemTemplateIcon(name: SystemTemplateName): string {
  switch (name) {
    case "registration-confirm":
      return "mail-check";
    case "registration-received":
      return "mail-opened";
    case "registration-waitlist":
      return "hourglass";
    case "registration-rejected":
      return "user-x";
    case "registration-known":
      return "user-check";
    case "registration-accepted":
      return "mail-forward";
    case "ticket-revoked":
      return "ticket-off";
  }
}

/** What each mail is for, in the words of the organizer (D-D2): one short line, about the same length for all of them, shown
 * under its name in the picker. */
export function systemTemplateDescription(name: SystemTemplateName): string {
  switch (name) {
    case "registration-confirm":
      return "Asks a guest to confirm their email address. The link works for 24 hours.";
    case "registration-received":
      return "Tells a guest their registration is waiting for your decision.";
    case "registration-waitlist":
      return "Tells a guest the event is full and they are on the waiting list.";
    case "registration-rejected":
      return "Tells a guest their registration was declined, when you choose to let them know.";
    case "registration-known":
      return "Tells the owner of an address that it is registered, when someone sends the form again.";
    case "registration-accepted":
      return "Tells a guest they are accepted when you send the ticket later.";
    case "ticket-revoked":
      return "Tells a guest their pass was cancelled, when you choose to let them know.";
  }
}

export interface SystemPickerOption {
  id: string;
  label: string;
  icon: string;
  description: string;
}

/** The system mails as template picker entries, in the order a guest meets them: the saved row of each, else
 * the virtual entry for its built-in default. The name and the icon are the product's, never the stored ones. */
export function systemPickerOptions(templates: readonly MailTemplateListItem[]): SystemPickerOption[] {
  return SYSTEM_TEMPLATE_NAMES.map((name) => ({
    id: templates.find((t) => t.name === name)?.id ?? virtualSystemKey(name),
    label: systemTemplateLabel(name),
    icon: systemTemplateIcon(name),
    description: systemTemplateDescription(name),
  }));
}
