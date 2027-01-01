import type { EventSsoClaimDto } from "../api/types.js";
import type { SearchableSelectOption } from "../components/SearchableSelect.js";

/** What a picker of a claim says while it holds none: the guest types the answer. */
export const NOT_FILLED = "Not filled: the guest types it";

/** The choices of one picker of a claim: none, then every claim the provider lists (an extra claim says so). A claim that is held and the
 * provider does not list any more stays in the list, marked, so that the choice reads as it is. */
export function claimOptions(claims: readonly EventSsoClaimDto[], value: string | null): SearchableSelectOption[] {
  const options: SearchableSelectOption[] = [
    { id: "", label: NOT_FILLED },
    ...claims.map((claim) => ({
      id: claim.claim,
      label: `${claim.label} (${claim.claim})`,
      ...(claim.kind === "extra" ? { description: "Extra claim of the provider" } : {}),
    })),
  ];
  if (value !== null && !claims.some((claim) => claim.claim === value)) options.push({ id: value, label: `${value} (not listed)` });
  return options;
}
