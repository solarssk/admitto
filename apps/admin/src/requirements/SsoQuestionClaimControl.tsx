import { Skeleton } from "@admitto/ui";
import { RetryHint } from "../components/RetryHint.js";
import { SearchableSelect } from "../components/SearchableSelect.js";
import { SlowNote } from "../components/SlowNote.js";
import "../pages/users-page.css";
import { NOT_FILLED, claimOptions } from "../registration/ssoClaimOptions.js";
import type { ClaimControl } from "./ssoQuestionClaims.js";

/**
 * "Fill from the company account": the claim of the provider that gives the answer to this question when a guest signs in with a company
 * account. The picker offers the claims of the provider the event has saved, the ones the Details card of the registration settings offers
 * for the fixed fields. What it holds is the claim only: the answer itself is never stored with the question. The server judges the same
 * things (a text question about the guest, not sensitive, at most five to an event); `claimControlOf` says which of them keeps the picker shut.
 */
export function SsoQuestionClaimControl({
  control,
  value,
  disabled,
  onChange,
}: Readonly<{
  /** What the control shows: the picker, the read that is on its way, or the read that failed. */
  control: Exclude<ClaimControl, { kind: "hidden" }>;
  /** The claim the question holds, "" for none; shown as none while the question cannot take one. */
  value: string;
  /** The question is being saved. */
  disabled: boolean;
  onChange: (claim: string) => void;
}>) {
  if (control.kind === "loading") {
    // The placeholder of a lookup of the dialog (`LookupSlot`), drawn here because the hook has already waited its 200ms: a label and a control, and the note after 8 seconds.
    return (
      <output aria-label="Loading the company sign-in" className="users-modal__lookup-skeleton">
        <Skeleton variant="rect" width="35%" height={17} />
        <Skeleton variant="rect" height={38} />
        {control.slow ? <SlowNote /> : null}
      </output>
    );
  }
  if (control.kind === "failed") {
    return <RetryHint message={control.message} busy={control.retrying} onRetry={control.retry} retryLabel="Retry reading the company sign-in" />;
  }
  return (
    <div className="at-field">
      <SearchableSelect
        id="cf-sso-claim"
        label="Fill from the company account"
        placeholder={NOT_FILLED}
        searchPlaceholder="Search claims"
        emptyLabel="No claims found"
        value={value}
        options={claimOptions(control.claims, value === "" ? null : value)}
        disabled={disabled || control.disabled}
        hint={control.hint}
        onChange={onChange}
      />
    </div>
  );
}
