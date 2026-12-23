import { useId } from "react";
import { Checkbox } from "@admitto/ui";
import "./dialog-option.css";

/**
 * One yes-or-no choice inside a confirm dialog: the tick with its label (the title) and, under the text of the label, one short line that says
 * what the label does not (the description). Not "Off: ... On: ...", because the tick shows which it is, and not the label said again in other
 * words: `dialog-option-wording.test.tsx` keeps both out. The three are one grey outlined block, so that the tick and its explanation read as one thing and not as two lines left floating between the message and
 * the buttons. The block takes the colour of the tick when it is on. The explanation is the description of the tick, so a screen reader
 * says it after the label and does not read it as part of the name.
 */
export function DialogOption({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: Readonly<{ label: string; hint: string; checked: boolean; disabled: boolean; onChange: (checked: boolean) => void }>) {
  const hintId = useId();
  return (
    <div className="dialog-option">
      <Checkbox
        label={label}
        checked={checked}
        disabled={disabled}
        aria-describedby={hintId}
        onChange={(event) => onChange(event.target.checked)}
      />
      <p id={hintId} className="dialog-option__hint">
        {hint}
      </p>
    </div>
  );
}
