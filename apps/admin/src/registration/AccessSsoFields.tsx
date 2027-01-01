import { Card, Notice } from "@admitto/ui";
import type { EventSsoClaimDto, EventSsoProviderDto } from "../api/types.js";
import { SearchableSelect, type SearchableSelectOption } from "../components/SearchableSelect.js";
import type { AccessDraft, FieldClaimKey } from "./accessSettings.js";
import "./registration-access.css";

const INTRO = "Which field of the form takes its value from which claim of the provider.";
const LOCKED_NOTE = "Guests who sign in see these fields filled from their company account and locked. If the account has no value, they type it.";
const NO_PROVIDER = "Choose an identity provider above to pick from its claims.";
const PROVIDER_UNSAVED = "Save the identity provider first. The claims you can pick come from the saved one.";
const NO_CLAIMS = "The provider lists no claims. A superadmin can list them in Organisation settings, under Identity.";
const NOT_FILLED = "Not filled: the guest types it";

interface RowSpec {
  key: FieldClaimKey;
  title: string;
  /** The switch of the Form card that adds this field to the form: without it there is nothing to fill. */
  asks?: { switch: "ask_company" | "ask_department"; words: string };
}

const ROWS: ReadonlyArray<RowSpec> = [
  { key: "sso_first_name_claim", title: "First name" },
  { key: "sso_last_name_claim", title: "Last name" },
  { key: "sso_company_claim", title: "Company", asks: { switch: "ask_company", words: "Ask for the company" } },
  { key: "sso_department_claim", title: "Department", asks: { switch: "ask_department", words: "Ask for the department" } },
];

/** The choices of one field: none, then every claim the provider lists (an extra claim says so). A claim the event has that the provider does not list
 * any more stays in the list, marked, so that the choice reads as it is. */
function optionsOf(claims: readonly EventSsoClaimDto[], value: string | null): SearchableSelectOption[] {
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

/** The line that says why the pickers are grey while the provider is not ready: none chosen yet, or chosen but not saved. */
function providerStateNote(chosenProviderId: string | null, savedProviderId: string | null): string | null {
  if (chosenProviderId === null) return NO_PROVIDER;
  return chosenProviderId === savedProviderId ? null : PROVIDER_UNSAVED;
}

function ClaimRow({
  spec,
  value,
  claims,
  off,
  reason,
  onChange,
}: Readonly<{
  spec: RowSpec;
  value: string | null;
  claims: readonly EventSsoClaimDto[];
  /** The picker is grey: the event cannot pick now (archived, saving, no saved provider). */
  off: boolean;
  /** Why this field has nothing to pick, in a line under its name. */
  reason: string | null;
  onChange: (key: FieldClaimKey, claim: string | null) => void;
}>) {
  const stale = value !== null && !claims.some((claim) => claim.claim === value);
  const text = reason ?? (stale ? "The provider does not list this claim any more, so the form ignores it." : null);
  // With no claim to pick the picker has nothing to offer, unless it holds a claim: then it stays open, so that the claim can be cleared.
  const nothingToPick = claims.length === 0 && value === null;
  const noteId = text === null ? undefined : `access-claim-${spec.key}-note`;
  return (
    <div className="settings-row access-claim-row">
      <div className="settings-row__text">
        <strong>{spec.title}</strong>
        {text !== null && <p id={noteId}>{text}</p>}
      </div>
      <div className="settings-row__controls access-claim-row__controls">
        <SearchableSelect
          id={`access-claim-${spec.key}`}
          label={spec.title}
          showLabel={false}
          placeholder={NOT_FILLED}
          searchPlaceholder="Search claims"
          emptyLabel="No claims found"
          value={value ?? ""}
          options={optionsOf(claims, value)}
          disabled={off || reason !== null || nothingToPick}
          describedBy={noteId}
          onChange={(id) => onChange(spec.key, id === "" ? null : id)}
        />
      </div>
    </div>
  );
}

/**
 * Which field of the form takes its value from which claim of the identity provider (Company SSO only). The administrator of the event picks from what the
 * provider lists, which a superadmin decided (Organisation settings, Identity). The picker offers the claims of the SAVED provider: a provider that is
 * being changed in the form has to be saved first. The address is always taken from the sign-in and always locked. A field the form does not ask for has
 * nothing to fill, and says which switch of the Form card turns it on.
 */
export function AccessSsoFields({
  draft,
  provider,
  savedProviderId,
  disabled,
  onChange,
}: Readonly<{
  draft: AccessDraft;
  /** The provider the event has saved, with the claims it lists. */
  provider: EventSsoProviderDto | null;
  savedProviderId: string | null;
  disabled: boolean;
  onChange: (change: Partial<AccessDraft>) => void;
}>) {
  const claims = provider?.claims ?? [];
  const stateNote = providerStateNote(draft.sso_provider_id, savedProviderId);
  const off = disabled || stateNote !== null;
  return (
    <Card title="Details from the company account">
      <div className="settings-card-stack">
        <p className="settings-card-intro">{INTRO}</p>
        <Notice variant="info">{stateNote ?? (claims.length === 0 ? NO_CLAIMS : LOCKED_NOTE)}</Notice>
        <div className="access-form-group__rows">
          {ROWS.slice(0, 2).map((spec) => (
            <ClaimRow key={spec.key} spec={spec} value={draft[spec.key]} claims={claims} off={off} reason={null} onChange={(key, claim) => onChange({ [key]: claim })} />
          ))}
          <div className="settings-row access-claim-row">
            <div className="settings-row__text">
              <strong>Email</strong>
              <p>The address always comes from the sign-in.</p>
            </div>
            <div className="settings-row__controls access-claim-row__controls">
              <span className="access-claim-row__fixed">Always locked</span>
            </div>
          </div>
          {ROWS.slice(2).map((spec) => {
            const asked = spec.asks === undefined || draft[spec.asks.switch];
            const reason = asked || spec.asks === undefined ? null : `The form does not ask for it. Turn on “${spec.asks.words}” in the Form card.`;
            return (
              <ClaimRow key={spec.key} spec={spec} value={draft[spec.key]} claims={claims} off={off} reason={reason} onChange={(key, claim) => onChange({ [key]: claim })} />
            );
          })}
        </div>
      </div>
    </Card>
  );
}
