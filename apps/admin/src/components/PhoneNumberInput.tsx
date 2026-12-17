import { useState, type InputHTMLAttributes, type ReactNode } from "react";
import { CONTACT_PHONE_MAX_LENGTH, sanitizeContactPhoneInput } from "@admitto/shared";
import { composePhoneE164, splitPhoneForPicker } from "@admitto/shared/phone-countries";
import { Input } from "@admitto/ui";
import { PhoneCountrySelect } from "./PhoneCountrySelect.js";
import "./phone-number-input.css";

export interface PhoneNumberInputProps {
  /** The id of the number box; the country picker takes `${id}-country`. */
  id: string;
  /** The text of the label above the row. */
  label: ReactNode;
  /** The accessible name of the country picker. */
  countryLabel: string;
  /** The number as one value, the code and the digits (`+48600100200`), or what was typed whole when no code is picked. */
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  required?: boolean;
  /** The number box is marked as wrong (the text saying why goes in `hint`). */
  invalid?: boolean;
  /** The text under the row, and the id it has (the number box is described by it). */
  hint?: ReactNode;
  /** More attributes of the number box (the autofill ones of an attendee form). */
  inputProps?: Omit<InputHTMLAttributes<HTMLInputElement>, "id" | "value" | "onChange" | "type" | "maxLength">;
}

/** A phone number, in the picker the staff phone fields use: a country code with its flag, and the number beside it. The value is still
 * one string, the code and the digits (`+48600100200`). With no code picked the number is typed whole, and may start with a +. The attendee's
 * phone answers and the example of a phone question both use it, so a number is entered the same way everywhere. */
export function PhoneNumberInput({ id, label, countryLabel, value, onChange, disabled, required, invalid, hint, inputProps }: Readonly<PhoneNumberInputProps>) {
  // What was typed stays as typed: the value holds only the digits, and is empty while a code is picked and no number is.
  const [typed, setTyped] = useState(() => ({ ...splitPhoneForPicker(value), answer: value }));
  // A value the form changed (cleared, or another attendee's) takes the place of what was typed.
  if (value !== typed.answer) setTyped({ ...splitPhoneForPicker(value), answer: value });
  const change = (dialCode: string, nationalNumber: string): void => {
    const answer = composePhoneE164(dialCode, nationalNumber);
    setTyped({ dialCode, nationalNumber, answer });
    onChange(answer);
  };
  return (
    <div className="at-field">
      <label className="at-label" htmlFor={id}>
        {label}
      </label>
      <div className="custom-data-field__phone-row">
        <PhoneCountrySelect
          id={`${id}-country`}
          label={countryLabel}
          value={typed.dialCode}
          disabled={disabled}
          // The picker supplies the country code, so a typed "+" has no place in the number.
          onChange={(code) => change(code, sanitizeContactPhoneInput(typed.nationalNumber, !code))}
        />
        <Input
          id={id}
          type="tel"
          inputMode="tel"
          maxLength={CONTACT_PHONE_MAX_LENGTH}
          value={typed.nationalNumber}
          disabled={disabled}
          required={required}
          invalid={invalid}
          aria-describedby={hint ? `${id}-hint` : undefined}
          onChange={(e) => {
            // A number typed or pasted with its country code sets the picker, instead of becoming a second code after the one picked.
            const text = sanitizeContactPhoneInput(e.target.value, true);
            const next = text.startsWith("+") ? splitPhoneForPicker(text) : { dialCode: typed.dialCode, nationalNumber: text };
            change(next.dialCode, next.nationalNumber);
          }}
          {...inputProps}
        />
      </div>
      {hint ? (
        <span id={`${id}-hint`} className="at-hint">
          {hint}
        </span>
      ) : null}
    </div>
  );
}
