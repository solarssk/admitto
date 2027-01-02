import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Button, Card, Notice } from "@admitto/ui";
import type { RegistrationSettingsDto } from "../api/types.js";
import { Reveal } from "../components/Reveal.js";
import { SearchableSelect } from "../components/SearchableSelect.js";
import { IDENTITY_PROVIDERS_ROUTE } from "../identity/routes.js";
import { keepLastWords } from "../utils/keep-last-words.js";
import type { AccessDraft, FieldClaims } from "./accessSettings.js";
import { fieldClaimsOf } from "./accessSettings.js";
import { SsoDetailsDialog } from "./SsoDetailsDialog.js";
import { SsoWhoDialog } from "./SsoWhoDialog.js";
import { ADD_PROVIDER, NO_PROVIDER, PROVIDER_HINT, providerNotice, providerOptions } from "./ssoProviderChoice.js";
import { detailsSummary, whoSummary } from "./ssoSummary.js";
import "./registration-access.css";

const INTRO = "How guests sign in, who may register and which details come from their company account.";
const SUPERADMIN_ONLY = "Only a superadmin can change the provider and who can register.";

/** A row of the card: what is set in a line, and the button that opens its window (the look of the event password). */
function SummaryRow({ title, text, action, disabled, onOpen }: Readonly<{ title: string; text: string; action: string; disabled: boolean; onOpen: () => void }>) {
  return (
    <div className="settings-row settings-row--switch">
      <div className="settings-row__text">
        <strong>{title}</strong>
        <p>{text}</p>
      </div>
      <div className="settings-row__controls">
        <Button type="button" variant="secondary" disabled={disabled} aria-label={`${action}: ${title}`} onClick={onOpen}>
          {action}
        </Button>
      </div>
    </div>
  );
}

/**
 * The company sign-in of an event, as a short card (it is there while the way in is Company SSO): the identity provider, a row for who can
 * register and a row for the details from the account, each with what is set in a line and a button that opens its own window, and the setup
 * for IT. The provider is chosen in the card, as the other settings of the tab are, and the Save of the tab saves it. The provider and the
 * restriction are a superadmin's (for everybody else the buttons are grey and the card says so); the details are an administrator's.
 */
export function SsoCard({
  eventId,
  draft,
  settings,
  savedProviderId,
  savedMethod,
  archived,
  saving,
  readOnly,
  setup,
  onChange,
}: Readonly<{
  eventId: string;
  draft: AccessDraft;
  /** What the server holds: the providers to choose from and the saved provider with its claims. */
  settings: RegistrationSettingsDto;
  savedProviderId: string | null;
  /** The access method as it is saved, for the notice under the provider. */
  savedMethod: AccessDraft["method"];
  archived: boolean;
  saving: boolean;
  /** Only a superadmin changes the provider and the restriction. */
  readOnly: boolean;
  /** The setup for IT, under the rows. */
  setup: ReactNode;
  onChange: (change: Partial<AccessDraft>) => void;
}>) {
  const [open, setOpen] = useState<"who" | "details" | null>(null);
  const off = archived || saving;
  const locked = off || readOnly;
  const options = providerOptions(settings.sso_providers, settings.sso_provider, draft.sso_provider_id);
  const notice = readOnly ? null : providerNotice({ providers: settings.sso_providers, current: settings.sso_provider, chosenId: draft.sso_provider_id, saved: { method: savedMethod, providerId: savedProviderId } });
  const restricted = whoSummary(draft) !== whoSummary({ sso_claim_name: "", sso_claim_values: "" });

  function close() {
    setOpen(null);
  }

  return (
    <Card title="Company SSO">
      <div className="settings-card-stack">
        <p className="settings-card-intro">{INTRO}</p>
        {readOnly && <Notice variant="info">{SUPERADMIN_ONLY}</Notice>}
        <div className="access-form-group__rows">
          <div className="settings-row access-claim-row">
            <div className="settings-row__text">
              <strong>Identity provider</strong>
              <p>{keepLastWords(PROVIDER_HINT)}</p>
            </div>
            <div className="settings-row__controls access-claim-row__controls">
              <SearchableSelect
                id="access-sso-provider"
                label="Identity provider"
                showLabel={false}
                placeholder="Choose a provider"
                searchPlaceholder="Search providers"
                emptyLabel={NO_PROVIDER}
                value={draft.sso_provider_id ?? ""}
                options={options}
                disabled={locked || options.length === 0}
                describedBy="access-sso-provider-note"
                onChange={(providerId) => onChange({ sso_provider_id: providerId })}
              />
            </div>
          </div>
          {options.length === 0 && (
            <p className="settings-card-intro">
              {NO_PROVIDER} <Link to={IDENTITY_PROVIDERS_ROUTE}>{ADD_PROVIDER}</Link>
            </p>
          )}
          <SummaryRow title="Who can register" text={whoSummary(draft)} action={restricted ? "Change" : "Limit"} disabled={locked} onOpen={() => setOpen("who")} />
          <SummaryRow title="Details from the account" text={detailsSummary(draft)} action="Edit" disabled={off} onOpen={() => setOpen("details")} />
        </div>
        <Reveal open={notice !== null}>
          {notice !== null && (
            <Notice variant={notice.variant} id="access-sso-provider-note">
              {keepLastWords(notice.text)}
            </Notice>
          )}
        </Reveal>
        {setup}
      </div>
      {open === "who" && (
        <SsoWhoDialog
          claim={{ sso_claim_name: draft.sso_claim_name, sso_claim_values: draft.sso_claim_values }}
          onCancel={close}
          onDone={(claim) => {
            onChange(claim);
            close();
          }}
        />
      )}
      {open === "details" && (
        <SsoDetailsDialog
          eventId={eventId}
          claims={fieldClaimsOf(draft)}
          asks={draft}
          provider={settings.sso_provider}
          chosenProviderId={draft.sso_provider_id}
          savedProviderId={savedProviderId}
          onCancel={close}
          onDone={(claims: FieldClaims) => {
            onChange(claims);
            close();
          }}
        />
      )}
    </Card>
  );
}
