import { useEffect, useRef, useState, type ReactNode } from "react";
import { CONTACT_PHONE_MAX_LENGTH, sanitizeContactPhoneInput } from "@admitto/shared";
import { Button, Input, type InputProps } from "@admitto/ui";
import { DatePicker } from "../components/DatePicker.js";
import { PhoneNumberInput } from "../components/PhoneNumberInput.js";
import { SearchableSelect } from "../components/SearchableSelect.js";
import { TimeInput } from "../components/TimeInput.js";
import { operatorApiErrorMessage } from "../api/operator-api-error.js";
import { LOAD_TIMEOUT_MESSAGE, LOAD_TIMEOUT_MS } from "../utils/loading-timing.js";
import { attendeeFieldAttrs } from "../utils/no-autofill.js";
import { answerHint, codePointLength, joinDateTime, longTextLimit, splitDateTime } from "./answerFormat.js";
import { customDataFieldLabel, type CustomDataFieldDef } from "./customData.js";
import { REVEAL_RECORDED_TEXT } from "./SensitiveAnswers.js";
import { REVEAL_VISIBLE_MS } from "./useSensitiveReveal.js";
import "./custom-data-field-input.css";

export interface CustomDataFieldInputProps {
  field: CustomDataFieldDef;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
  /** The event's time zone: a date and time answer is the time on the clock there, and the input says so. */
  eventTimeZone?: string;
  /** Where the box is drawn: when the form creates the answer (`new`) or corrects one that is saved (`replace`). A sensitive question is
   * write-only in both: the box is empty, never filled with what is saved (the server does not send it), and a note says so. */
  mode?: "new" | "replace";
  /** Only for whoever may use "Show": reads the saved answer of a sensitive question (the one recorded "Show" of the server) so it can be
   * edited in the box. Without it the box stays write-only. */
  revealCurrent?: () => Promise<string>;
  /** A line under a long answer's box, with its count: the write-only note of a sensitive question. */
  note?: ReactNode;
}

/** A long answer: a box that grows by hand, with a count of the characters as the server counts them (an emoji is one) against
 * the limit, so that a text that is too long is seen before it is sent. */
function LongTextInput({ field, value, disabled, onChange, note }: Readonly<CustomDataFieldInputProps>) {
  const fieldId = `custom-field-${field.source_field}`;
  const limit = longTextLimit(field);
  const count = codePointLength(value.trim());
  const over = count > limit;
  const hint = answerHint(field);
  const describedBy = [hint ? `${fieldId}-hint` : null, `${fieldId}-count`].filter(Boolean).join(" ");
  return (
    <div className="at-field custom-data-field--wide">
      <label className="at-label" htmlFor={fieldId}>
        {customDataFieldLabel(field)}
      </label>
      <textarea
        id={fieldId}
        className={`at-textarea${over ? " at-textarea--invalid" : ""}`}
        rows={4}
        value={value}
        disabled={disabled}
        required={field.required}
        aria-invalid={over || undefined}
        aria-describedby={describedBy}
        onChange={(e) => onChange(e.target.value)}
      />
      <div className="custom-data-field__meta">
        {hint || note ? (
          <span className="custom-data-field__hints">
            {hint ? (
              <span id={`${fieldId}-hint`} className="at-hint">
                {hint}
              </span>
            ) : null}
            {note}
          </span>
        ) : null}
        <span id={`${fieldId}-count`} className={`at-hint custom-data-field__count${over ? " at-hint--error" : ""}`}>
          {over ? `${count} / ${limit}, ${count - limit} too many` : `${count} / ${limit}`}
        </span>
      </div>
    </div>
  );
}

/** A date and a time of day side by side, held as one answer (`YYYY-MM-DDTHH:mm`, the time at the event). While only one half is
 * filled in, the answer is the half with an empty other (`2026-11-04T`), which the form refuses to send. */
function DateTimeInput({ field, value, disabled, onChange, eventTimeZone }: Readonly<CustomDataFieldInputProps>) {
  const labelId = `custom-field-${field.source_field}-label`;
  const { date, time } = splitDateTime(value);
  const hint = answerHint(field, eventTimeZone);
  return (
    <fieldset className="at-field custom-data-field__group" aria-labelledby={labelId}>
      <span className="at-label" id={labelId}>
        {customDataFieldLabel(field)}
      </span>
      <div className="custom-data-field__datetime">
        <DatePicker
          ariaLabel={`${field.label}, date`}
          value={date}
          disabled={disabled}
          onChange={(next) => onChange(joinDateTime(next, time))}
        />
        <TimeInput
          ariaLabel={`${field.label}, time`}
          value={time}
          disabled={disabled}
          onChange={(next) => onChange(joinDateTime(date, next))}
          // A time that was typed and cannot be read must not leave the one before it in the answer: it counts as no time.
          onValidityChange={(valid) => {
            if (!valid) onChange(joinDateTime(date, ""));
          }}
        />
      </div>
      <span className="at-hint">{hint}</span>
    </fieldset>
  );
}

/** A phone number, in the picker the staff phone fields use (`PhoneNumberInput`). */
function PhoneInput({ field, value, disabled, onChange }: Readonly<CustomDataFieldInputProps>) {
  const fieldId = `custom-field-${field.source_field}`;
  return (
    <PhoneNumberInput
      id={fieldId}
      label={customDataFieldLabel(field)}
      countryLabel={`${field.label} country code`}
      value={value}
      onChange={onChange}
      disabled={disabled}
      required={field.required}
      hint={answerHint(field)}
      inputProps={attendeeFieldAttrs(fieldId)}
    />
  );
}

/** The keyboard a phone shows for the field: the one of a phone number, or the one of digits. */
function lineInputMode(field: CustomDataFieldDef): InputProps["inputMode"] {
  if (field.type === "phone") return "tel";
  return field.rules?.digits_only ? "numeric" : undefined;
}

/** A short answer, and a phone number: a line of text, with what the field asks for under it. A phone number takes only what a
 * number is written with. */
function LineInput({ field, value, disabled, onChange }: Readonly<CustomDataFieldInputProps>) {
  const isPhone = field.type === "phone";
  return (
    <Input
      label={customDataFieldLabel(field)}
      value={value}
      disabled={disabled}
      required={field.required}
      hint={answerHint(field)}
      type={isPhone ? "tel" : undefined}
      inputMode={lineInputMode(field)}
      maxLength={isPhone ? CONTACT_PHONE_MAX_LENGTH : undefined}
      onChange={(e) => onChange(isPhone ? sanitizeContactPhoneInput(e.target.value, true) : e.target.value)}
      {...(isPhone ? attendeeFieldAttrs(`custom-field-${field.source_field}`) : {})}
    />
  );
}

/** What a sensitive question's box says under it: its answer is hidden after saving, and an empty box in an edit keeps it. */
export const WRITE_ONLY_NEW_NOTE = "Hidden after saving.";
export const WRITE_ONLY_REPLACE_NOTE = "Hidden after saving. Type a new value to replace it; leave it empty to keep the current one.";

/** "Show current answer" under the box of a sensitive question in an edit: reads the saved answer once, with the recorded "Show", and puts it in
 * the box. "Hide" empties the box again while it still holds that answer (a box that was edited is not emptied behind the editor's back). */
class TimedOut extends Error {}

function RevealCurrent({ value, disabled, load, onChange }: Readonly<{ value: string; disabled?: boolean; load: () => Promise<string>; onChange: (value: string) => void }>) {
  const [revealed, setRevealed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The box as it is now: an answer that arrives after the person typed in it is not put over what they typed.
  const latest = useRef(value);
  latest.current = value;
  // Which request may still answer: a new one, the 30 second limit and closing the editor each end the one before.
  const request = useRef(0);
  // The answer put in the box lives as long as a shown answer does (two minutes, and until the page is left): then the box is emptied,
  // unless it was edited, and so is the closing of the editor. What the person typed is never emptied behind their back.
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const shown = useRef<string | null>(null);
  shown.current = revealed;
  const clearUnedited = () => {
    if (shown.current !== null && shown.current !== "" && latest.current === shown.current) onChangeRef.current("");
  };
  useEffect(() => {
    if (revealed === null || revealed === "") return;
    const expire = () => {
      clearUnedited();
      setRevealed(null);
    };
    const timer = setTimeout(expire, REVEAL_VISIBLE_MS);
    window.addEventListener("pagehide", expire);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pagehide", expire);
    };
  }, [revealed]);
  useEffect(
    () => () => {
      request.current += 1;
      clearUnedited();
    },
    [],
  );
  async function show() {
    // A busy button ignores clicks (aria-disabled), so a second request cannot start while one is out.
    setBusy(true);
    setError(null);
    request.current += 1;
    const mine = request.current;
    const before = value;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // An answer that has not come in 30 seconds is given up, and the one that comes after is dropped.
    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new TimedOut()), LOAD_TIMEOUT_MS);
    });
    try {
      const answer = await Promise.race([load(), limit]);
      if (request.current !== mine) return;
      setRevealed(answer);
      if (answer !== "" && latest.current === before) onChange(answer);
    } catch (err) {
      if (request.current !== mine) return;
      request.current += 1;
      setError(err instanceof TimedOut ? LOAD_TIMEOUT_MESSAGE : operatorApiErrorMessage(err, "Could not show the answer."));
    } finally {
      clearTimeout(timer);
      // Closing the editor ends the request without a state update on a component that is gone.
      setBusy(false);
    }
  }
  const canHide = revealed !== null && revealed !== "" && value === revealed;
  // The note takes the place of the button, so the two never stand over each other.
  let control: ReactNode;
  if (revealed === "") {
    control = <span className="at-hint custom-data-field__reveal custom-data-field__reveal-empty">No answer is saved.</span>;
  } else if (canHide) {
    control = (
      <Button type="button" variant="ghost" size="sm" className="custom-data-field__reveal" icon={<i className="ti ti-eye-off" aria-hidden="true" />} onClick={() => { setRevealed(null); onChange(""); }}>
        Hide
      </Button>
    );
  } else {
    control = (
      <Button type="button" variant="ghost" size="sm" className="custom-data-field__reveal" icon={<i className="ti ti-eye" aria-hidden="true" />} title={REVEAL_RECORDED_TEXT} loading={busy} aria-disabled={disabled || undefined} onClick={() => void show()}>
        Show current answer
      </Button>
    );
  }
  return (
    <>
      {control}
      {error ? <span className="at-hint at-hint--error custom-data-field__reveal-note">{error}</span> : null}
    </>
  );
}

/** Render one event-item custom_data field with type-aware controls. A sensitive question is the same control, empty, with the note
 * that it is write-only; in an edit it is not required (an empty box keeps the answer that is saved), so the browser does not block
 * the save for it. Whoever may use "Show" gets "Show current answer" in an edit (`revealCurrent`). */
export function CustomDataFieldInput(props: Readonly<CustomDataFieldInputProps>) {
  const { field, mode = "new", revealCurrent } = props;
  if (field.sensitive !== true) return <TypedFieldInput {...props} />;
  const shown = mode === "replace" && field.required ? { ...field, required: false } : field;
  const note = (
    <span className="at-hint custom-data-field__write-only">
      <i className="ti ti-lock" aria-hidden="true" /> {mode === "replace" ? WRITE_ONLY_REPLACE_NOTE : WRITE_ONLY_NEW_NOTE}
    </span>
  );
  const long = field.type === "long_text";
  const canReveal = mode === "replace" && revealCurrent !== undefined;
  const classes = [long ? "custom-data-field--wide" : "", canReveal ? "custom-data-field--revealable" : ""].filter(Boolean).join(" ");
  return (
    <div className={classes || undefined}>
      <TypedFieldInput {...props} field={shown} note={long ? note : undefined} />
      {long ? null : note}
      {canReveal ? <RevealCurrent value={props.value} disabled={props.disabled} load={revealCurrent} onChange={props.onChange} /> : null}
    </div>
  );
}

function TypedFieldInput(props: Readonly<CustomDataFieldInputProps>) {
  const { field, value, disabled, onChange } = props;
  const label = customDataFieldLabel(field);
  const type = field.type ?? "text";
  const fieldId = `custom-field-${field.source_field}`;

  if (type === "select") {
    const placeholder = field.required ? "Choose…" : "-";
    return (
      <div className="at-field">
        <label className="at-label" htmlFor={fieldId}>
          {label}
        </label>
        <SearchableSelect
          id={fieldId}
          label={label}
          placeholder={placeholder}
          searchPlaceholder="Search options…"
          emptyLabel="No options found"
          showLabel={false}
          value={value}
          disabled={disabled}
          options={[
            { id: "", label: placeholder },
            ...(field.options ?? []).map((option) => ({ id: option, label: option })),
          ]}
          onChange={onChange}
        />
      </div>
    );
  }

  if (type === "boolean") {
    const placeholder = field.required ? "Choose…" : "-";
    return (
      <div className="at-field">
        <label className="at-label" htmlFor={fieldId}>
          {label}
        </label>
        <SearchableSelect
          id={fieldId}
          label={label}
          placeholder={placeholder}
          searchPlaceholder="Search options…"
          emptyLabel="No options found"
          showLabel={false}
          value={value}
          disabled={disabled}
          options={[
            { id: "", label: placeholder },
            { id: "true", label: "Yes" },
            { id: "false", label: "No" },
          ]}
          onChange={onChange}
        />
      </div>
    );
  }

  if (type === "long_text") return <LongTextInput {...props} />;
  if (type === "datetime") return <DateTimeInput {...props} />;
  // A field that asks for digits only has no + to take a country code, so it keeps the plain line.
  if (type === "phone" && !field.rules?.digits_only) return <PhoneInput {...props} />;
  if (type === "date") {
    return (
      <DatePicker
        id={fieldId}
        label={field.label}
        required={field.required}
        value={value}
        disabled={disabled}
        onChange={onChange}
      />
    );
  }
  return <LineInput {...props} />;
}
