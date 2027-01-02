import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Notice } from "@admitto/ui";
import type { EventSsoProviderDto } from "../api/types.js";
import { SearchableSelect } from "../components/SearchableSelect.js";
import { FIELD_CLAIM_KEYS, type AccessDraft, type FieldClaimKey, type FieldClaims } from "./accessSettings.js";
import { registrationTabPath } from "./registrationTabs.js";
import { SsoDialog } from "./SsoDialog.js";
import { NOT_FILLED, claimOptions } from "./ssoClaimOptions.js";
import "./registration-access.css";

const DESCRIPTION = "A guest who signs in sees these fields filled from the account and locked. If the account has no value, they type it.";
const LOCKED_TEXT = "Locked when the account has it.";
const NO_PROVIDER = "Choose an identity provider first. The claims you can pick come from it.";
const PROVIDER_UNSAVED = "Save the identity provider first. The claims you can pick come from the saved one.";
const NO_CLAIMS = "The provider lists no claims. A superadmin can list them in Organisation settings, under Identity.";
const STALE = "The provider does not list this claim any more, so the form ignores it.";

interface RowSpec {
  key: FieldClaimKey;
  title: string;
  icon: string;
  /** The switch of the Form card that adds this field to the form: a field the form does not ask for has nothing to fill, so it has no row. */
  asks?: "ask_company" | "ask_department";
}

const NAME_ROWS: ReadonlyArray<RowSpec> = [
  { key: "sso_first_name_claim", title: "First name", icon: "user" },
  { key: "sso_last_name_claim", title: "Last name", icon: "user" },
];
const OPTIONAL_ROWS: ReadonlyArray<RowSpec> = [
  { key: "sso_company_claim", title: "Company", icon: "building", asks: "ask_company" },
  { key: "sso_department_claim", title: "Department", icon: "sitemap", asks: "ask_department" },
];

/** The line that says why the pickers are grey while the provider is not ready: none chosen yet, or chosen but not saved. */
function providerStateNote(chosenProviderId: string | null, savedProviderId: string | null): string | null {
  if (chosenProviderId === null) return NO_PROVIDER;
  return chosenProviderId === savedProviderId ? null : PROVIDER_UNSAVED;
}

/** A field of the form, with its icon in the tile of the rows of the Identity page, the line under its name, and the control at the right. */
function FieldRow({ icon, title, text, noteId, children }: Readonly<{ icon: string; title: string; text: string; noteId?: string; children: ReactNode }>) {
  return (
    <div className="settings-row access-claim-row">
      <div className="settings-row__text access-claim-text">
        <span className="identity-row-icon" aria-hidden="true">
          <i className={`ti ti-${icon}`} />
        </span>
        <div>
          <strong>{title}</strong>
          <p id={noteId}>{text}</p>
        </div>
      </div>
      <div className="settings-row__controls access-claim-row__controls">{children}</div>
    </div>
  );
}

/**
 * The window "Details from the company account": which field of the form takes its value from which claim of the identity provider (Company
 * SSO only). The administrator of the event picks from what the provider lists, which a superadmin decided (Organisation settings, Identity).
 * The pickers offer the claims of the SAVED provider: a provider that is being changed in the form has to be saved first. The address always
 * comes from the sign-in and is always locked. A field the form does not ask for has nothing to fill, so it has no row until the Form card turns it
 * on (a claim that was picked for it stays, and works again then). The event's own questions are not here: a question takes its claim where
 * it is edited, on the Fields tab.
 */
export function SsoDetailsDialog({
  eventId,
  claims,
  asks,
  provider,
  chosenProviderId,
  savedProviderId,
  onCancel,
  onDone,
}: Readonly<{
  eventId: string;
  /** The claims the form holds: the window opens with them and gives them back with Done. */
  claims: FieldClaims;
  /** Whether the form asks for the company and for the department. */
  asks: Pick<AccessDraft, "ask_company" | "ask_department">;
  /** The provider the event has saved, with the claims it lists. */
  provider: EventSsoProviderDto | null;
  chosenProviderId: string | null;
  savedProviderId: string | null;
  onCancel: () => void;
  onDone: (claims: FieldClaims) => void;
}>) {
  const [picked, setPicked] = useState(claims);
  const listed = provider?.claims ?? [];
  const stateNote = providerStateNote(chosenProviderId, savedProviderId);
  const notice = stateNote ?? (listed.length === 0 ? NO_CLAIMS : null);
  const optionalRows = OPTIONAL_ROWS.filter((spec) => spec.asks === undefined || asks[spec.asks]);

  function pickerRow(spec: RowSpec) {
    const value = picked[spec.key];
    const stale = value !== null && !listed.some((claim) => claim.claim === value);
    // With no claim to pick the picker has nothing to offer, unless it holds a claim: then it stays open, so that the claim can be cleared.
    const nothingToPick = listed.length === 0 && value === null;
    const noteId = `access-claim-${spec.key}-note`;
    return (
      <FieldRow key={spec.key} icon={spec.icon} title={spec.title} text={stale ? STALE : LOCKED_TEXT} noteId={noteId}>
        <SearchableSelect
          id={`access-claim-${spec.key}`}
          label={spec.title}
          showLabel={false}
          placeholder={NOT_FILLED}
          searchPlaceholder="Search claims"
          emptyLabel="No claims found"
          value={value ?? ""}
          options={claimOptions(listed, value)}
          disabled={stateNote !== null || nothingToPick}
          describedBy={noteId}
          onChange={(id) => setPicked((current) => ({ ...current, [spec.key]: id === "" ? null : id }))}
        />
      </FieldRow>
    );
  }

  return (
    <SsoDialog
      title="Details from the company account"
      icon={<i className="ti ti-id-badge-2" />}
      description={DESCRIPTION}
      width={720}
      onCancel={onCancel}
      onDone={() => onDone(Object.fromEntries(FIELD_CLAIM_KEYS.map((key) => [key, picked[key]])) as FieldClaims)}
    >
      {notice !== null && <Notice variant="info">{notice}</Notice>}
      <div className="add-attendee-modal__fields">
        <div className="access-dialog__fields">
          <div className="access-dialog__columns" aria-hidden="true">
            <span>Form field</span>
            <span>Filled from</span>
          </div>
          <div className="access-form-group__rows">
            {NAME_ROWS.map(pickerRow)}
            <FieldRow icon="mail" title="Email" text="Always locked.">
              <span className="access-claim-fixed">
                <i className="ti ti-lock" aria-hidden="true" />
                <span>From the sign-in</span>
              </span>
            </FieldRow>
            {optionalRows.map(pickerRow)}
          </div>
        </div>
        <p className="at-hint">
          Your own questions are filled from the account in the question, on the <Link to={registrationTabPath(eventId, "fields")}>Fields tab</Link>.
          {optionalRows.length < OPTIONAL_ROWS.length && " Company and department appear when the form asks for them."}
        </p>
      </div>
    </SsoDialog>
  );
}
