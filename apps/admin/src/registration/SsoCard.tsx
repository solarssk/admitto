import { useEffect, useRef, useState, type ReactNode } from "react";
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

/**
 * A row of the card: what is set, in a sentence, and the button that opens its window. The button is the one of the row that opens another
 * place (the Open of the Form card): secondary, at the right on every width, and small only on a phone (`settings-row--go`, in staff.css).
 */
function SummaryRow({ title, text, disabled, onOpen }: Readonly<{ title: string; text: string; disabled: boolean; onOpen: (opener: HTMLElement) => void }>) {
  return (
    <div className="settings-row settings-row--switch settings-row--go">
      <div className="settings-row__text">
        <strong>{title}</strong>
        <p>{text}</p>
      </div>
      <div className="settings-row__controls">
        <Button type="button" variant="secondary" disabled={disabled} aria-label={`Edit: ${title}`} onClick={(event) => onOpen(event.currentTarget)}>
          Edit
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
  // The window that is open, and the provider the event had saved when it opened: a window holds a copy of the form of that moment.
  const [open, setOpen] = useState<{ which: "who" | "details"; providerId: string | null } | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const off = archived || saving;
  const locked = off || readOnly;
  const options = providerOptions(settings.sso_providers, settings.sso_provider, draft.sso_provider_id);
  const listedClaims = (settings.sso_provider?.claims ?? []).map((entry) => entry.claim);
  const notice = readOnly ? null : providerNotice({ providers: settings.sso_providers, current: settings.sso_provider, chosenId: draft.sso_provider_id, saved: { method: savedMethod, providerId: savedProviderId } });

  // A save that finds the provider was changed meanwhile reads the form again. A window opened before that would write its old copy over what was
  // read, so it closes. Adjusting state during render is React's documented way to reset it when a prop changes; the condition turns false on the
  // re-render it triggers, so it cannot loop.
  if (open !== null && open.providerId !== savedProviderId) setOpen(null);

  // The keyboard comes back to the button that opened a window when the window closes, as it does for a request of the Requests tab.
  useEffect(() => {
    if (open !== null) return;
    const opener = openerRef.current;
    openerRef.current = null;
    if (opener?.isConnected) opener.focus();
  }, [open]);

  function openWindow(which: "who" | "details", opener: HTMLElement) {
    openerRef.current = opener;
    setOpen({ which, providerId: savedProviderId });
  }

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
          <SummaryRow title="Who can register" text={whoSummary(draft)} disabled={locked} onOpen={(opener) => openWindow("who", opener)} />
          <SummaryRow title="Details from the account" text={detailsSummary(draft, listedClaims)} disabled={off} onOpen={(opener) => openWindow("details", opener)} />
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
      {open?.which === "who" && (
        <SsoWhoDialog
          claim={{ sso_claim_name: draft.sso_claim_name, sso_claim_values: draft.sso_claim_values }}
          onCancel={close}
          onDone={(claim) => {
            onChange(claim);
            close();
          }}
        />
      )}
      {open?.which === "details" && (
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
