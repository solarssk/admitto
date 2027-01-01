import { RetryHint } from "../components/RetryHint.js";
import { SearchableSelect } from "../components/SearchableSelect.js";
import { NOT_FILLED, claimOptions } from "../registration/ssoClaimOptions.js";
import type { ClaimControl, SsoQuestionClaimsLoad } from "./ssoQuestionClaims.js";

/**
 * "Fill from the company account": the claim of the provider that gives the answer to this question when a guest signs in with a company
 * account. The picker offers the claims of the provider the event has saved, the ones the Details card of the registration settings offers
 * for the fixed fields. What it holds is the claim only: the answer itself is never stored with the question. The server judges the same
 * things (a text question about the guest, not sensitive, at most five to an event); `claimControlOf` says which of them keeps the picker shut.
 */
export function SsoQuestionClaimControl({
  control,
  load,
  value,
  disabled,
  onChange,
}: Readonly<{
  control: ClaimControl;
  load: SsoQuestionClaimsLoad;
  /** The claim the question holds, "" for none; shown as none while the question cannot take one. */
  value: string;
  /** The question is being saved. */
  disabled: boolean;
  onChange: (claim: string) => void;
}>) {
  if (control.failed) {
    return <RetryHint message={load.error ?? ""} busy={load.retrying} onRetry={load.retry} retryLabel="Retry reading the company sign-in" />;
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
        options={claimOptions(load.claims?.claims ?? [], value === "" ? null : value)}
        disabled={disabled || control.disabled}
        hint={control.hint}
        onChange={onChange}
      />
    </div>
  );
}
