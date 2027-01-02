import { useState } from "react";
import { claimErrors, type AccessDraft } from "./accessSettings.js";
import { SsoClaimFields } from "./AccessSsoClaim.js";
import { SsoDialog } from "./SsoDialog.js";

type Restriction = Pick<AccessDraft, "sso_claim_name" | "sso_claim_values">;

const DESCRIPTION =
  "Only guests whose sign-in data matches can register. A change counts at once, also for guests who are already signed in. Leave both fields empty for no limit.";

/** The window "Who can register": the restriction of the company sign-in to one company. It opens with what the form holds, and Done keeps what was typed while it is a restriction the server takes. */
export function SsoWhoDialog({ claim, onCancel, onDone }: Readonly<{ claim: Restriction; onCancel: () => void; onDone: (claim: Restriction) => void }>) {
  const [typed, setTyped] = useState(claim);
  const errors = claimErrors({ method: "sso", ...typed });
  return (
    <SsoDialog
      title="Who can register"
      icon={<i className="ti ti-users" />}
      description={DESCRIPTION}
      width={640}
      doneDisabled={errors.name !== undefined || errors.values !== undefined}
      onCancel={onCancel}
      onDone={() => onDone(typed)}
    >
      <div className="add-attendee-modal__fields">
        <SsoClaimFields name={typed.sso_claim_name} values={typed.sso_claim_values} errors={errors} onChange={(change) => setTyped((current) => ({ ...current, ...change }))} />
      </div>
    </SsoDialog>
  );
}
