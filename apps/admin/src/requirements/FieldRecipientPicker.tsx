import type { EventCustomFieldRecipient } from "../api/types.js";
import { FieldChoicePicker } from "./FieldChoicePicker.js";

/** Whose answer a question asks for, as the editor names it: the guest's own, or the person the guest brings (D-E5). */
export const FIELD_RECIPIENTS: readonly { value: EventCustomFieldRecipient; icon: string; label: string; hint: string }[] = [
  {
    value: "guest",
    icon: "ti-user",
    label: "Guest",
    hint: "Asked of the guest. It is part of the attendee's own details, the attendee form, imports and exports.",
  },
  {
    value: "companion",
    icon: "ti-users",
    label: "Companion",
    hint: "Asked about the person the guest brings, and answered on the registration form only when the event lets a guest bring someone. The answer is kept with the companion.",
  },
];

/** "Both" of the Add window: a question about the guest and a second, separate one about the companion (see `companionCopyOf`). Not a stored value:
 * a field is always about one of the two, so an edit has no such button. */
export type FieldRecipientChoice = EventCustomFieldRecipient | "both";

export const BOTH_RECIPIENT: { value: "both"; icon: string; label: string; hint: string } = {
  value: "both",
  icon: "ti-users-group",
  label: "Both",
  hint: "Asked of the guest and of the companion: two separate questions with the same label, type and options. After saving, each is edited on its own.",
};

export interface FieldRecipientPickerProps {
  value: FieldRecipientChoice;
  onChange: (recipient: FieldRecipientChoice) => void;
  /** Offer "Both": for a new question only. */
  allowBoth?: boolean;
  /** The id of the text that names the group (the "Applies to" label). */
  labelledBy: string;
  disabled?: boolean;
}

/** The recipients of a question as a row of buttons, one pressed. */
export function FieldRecipientPicker({ value, onChange, allowBoth, labelledBy, disabled }: Readonly<FieldRecipientPickerProps>) {
  const choices: readonly { value: FieldRecipientChoice; icon: string; label: string }[] = allowBoth ? [...FIELD_RECIPIENTS, BOTH_RECIPIENT] : FIELD_RECIPIENTS;
  return <FieldChoicePicker choices={choices} value={value} onChange={onChange} labelledBy={labelledBy} disabled={disabled} />;
}
