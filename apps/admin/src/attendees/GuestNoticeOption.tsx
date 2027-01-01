import { DialogOption } from "../components/DialogOption.js";

/**
 * "Tell the guest by email" of the Revoke pass dialogs, for one attendee and for a selection. Off every time a dialog opens: a guest
 * whose pass is revoked is told only when the staff member chooses to, as a declined guest is (D-B8). The line under the tick says what the message
 * says, and repeats nothing of the label above it.
 */
export function GuestNoticeOption({
  many,
  checked,
  disabled,
  onChange,
}: Readonly<{ many: boolean; checked: boolean; disabled: boolean; onChange: (checked: boolean) => void }>) {
  return (
    <DialogOption
      label={many ? "Tell the guests by email" : "Tell the guest by email"}
      hint="The message says the ticket was cancelled."
      checked={checked}
      disabled={disabled}
      onChange={onChange}
    />
  );
}
