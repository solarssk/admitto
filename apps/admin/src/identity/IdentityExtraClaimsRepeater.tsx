import { useEffect, useState } from "react";
import { Button, EmptyState, IconButton, Input } from "@admitto/ui";
import { SSO_CLAIM_NAME_MAX, SSO_EXTRA_CLAIMS_MAX, SSO_EXTRA_CLAIM_LABEL_MAX } from "@admitto/shared";
import { emptyExtraClaimRow, type ExtraClaimRow, type ExtraClaimRowError } from "./identityProviderValidation.js";

interface IdentityExtraClaimsRepeaterProps {
  rows: ExtraClaimRow[];
  errors: ExtraClaimRowError[];
  onChange: (rows: ExtraClaimRow[]) => void;
}

const claimInputId = (rowId: string): string => `identity-extra-claim-${rowId}`;

/**
 * The extra claims of a provider: a row for each claim, with its name in the token and the name a person reads, and the button
 * that adds one. Replace-all like the group mappings: the editor sends the whole list on every save.
 */
export function IdentityExtraClaimsRepeater({ rows, errors, onChange }: Readonly<IdentityExtraClaimsRepeaterProps>) {
  // The row that was just added gets the focus once it is on the page: the button that added it stays where it was.
  const [pendingFocus, setPendingFocus] = useState<string | null>(null);
  useEffect(() => {
    if (pendingFocus === null) return;
    document.getElementById(claimInputId(pendingFocus))?.focus();
    setPendingFocus(null);
  }, [pendingFocus]);

  const updateRow = (index: number, patch: Partial<ExtraClaimRow>) => {
    onChange(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };
  const removeRow = (index: number) => {
    onChange(rows.filter((_, i) => i !== index));
  };
  const addRow = () => {
    const row = emptyExtraClaimRow();
    onChange([...rows, row]);
    setPendingFocus(row.id);
  };
  const full = rows.length >= SSO_EXTRA_CLAIMS_MAX;
  const addButton = (
    <Button type="button" variant="secondary" size="sm" icon={<i className="ti ti-plus" aria-hidden="true" />} onClick={addRow} disabled={full}>
      Add claim
    </Button>
  );

  return (
    <div className="identity-extra-claims">
      {rows.length === 0 && (
        <EmptyState
          icon={<i className="ti ti-list-details" aria-hidden="true" />}
          title="No extra claims yet"
          description="List a claim your provider sends, such as a department, so an event can use it on its form."
          action={addButton}
        />
      )}

      {rows.map((row, index) => {
        const rowError = errors[index] ?? {};
        return (
          <div className="identity-extra-claims__row" key={row.id}>
            <Input
              id={claimInputId(row.id)}
              label="Claim in the token"
              value={row.claim}
              invalid={Boolean(rowError.claim)}
              error={rowError.claim}
              maxLength={SSO_CLAIM_NAME_MAX}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="department"
              onChange={(e) => updateRow(index, { claim: e.target.value })}
            />
            <Input
              label="Name in Admitto"
              value={row.label}
              invalid={Boolean(rowError.label)}
              error={rowError.label}
              maxLength={SSO_EXTRA_CLAIM_LABEL_MAX}
              autoComplete="off"
              placeholder="Department"
              onChange={(e) => updateRow(index, { label: e.target.value })}
            />
            <div className="identity-extra-claims__remove">
              <IconButton
                label={row.claim.trim() ? `Remove ${row.claim.trim()}` : `Remove extra claim ${index + 1}`}
                icon={<i className="ti ti-trash" aria-hidden="true" />}
                onClick={() => removeRow(index)}
              />
            </div>
          </div>
        );
      })}

      {rows.length > 0 && (
        <div className="identity-extra-claims__add">
          {addButton}
          {full && <p className="identity-extra-claims__limit">A provider lists up to {SSO_EXTRA_CLAIMS_MAX} extra claims.</p>}
        </div>
      )}
    </div>
  );
}
