import { Link } from "react-router";
import { Card, Notice, Switch } from "@admitto/ui";
import { Reveal } from "../components/Reveal.js";
import type { AccessDraft } from "./accessSettings.js";
import { registrationTabPath } from "./registrationTabs.js";
import "./registration-access.css";

type ToggleKey = "waitlist_enabled" | "verify_email" | "ask_company" | "ask_department" | "companion" | "keep_origin" | "ticket_with_acceptance";

const TOGGLES: Readonly<Record<ToggleKey, { title: string; text: string }>> = {
  waitlist_enabled: { title: "Waiting list", text: "When the event is full, new requests wait for a free place." },
  verify_email: { title: "Confirm email addresses", text: "Guests confirm by a link. It works for 24 hours." },
  ask_company: { title: "Ask for the company", text: "Adds a company question to the form." },
  ask_department: { title: "Ask for the department", text: "Adds a department question to the form." },
  companion: { title: "Guests can bring one person", text: "That person takes a place too." },
  ticket_with_acceptance: { title: "Send the ticket with the acceptance", text: "Guests get their ticket in the email that accepts them." },
  keep_origin: {
    title: "Keep where a request came from",
    text: "Saves the guest's time zone, approximate location and IP address with the request, so staff can see them. Mention it in your privacy notice. Erased with the request.",
  },
};

/** What the confirmation switch says under the company SSO: the address comes from the identity provider, so no link is sent. */
const VERIFY_EMAIL_PROVIDER_TEXT = "Not used with Company SSO. The identity provider confirms the address.";

/** Whether the provider's sign-in makes this switch meaningless (the server skips the link for the company SSO). */
function providerDecides(key: ToggleKey, draft: AccessDraft): boolean {
  return key === "verify_email" && draft.method === "sso";
}

/** What the switch says while it is off, and the line under the card: an accepted guest has an acceptance email now and no ticket until staff send it. */
const TICKET_LATER_TEXT = "Off: guests get an acceptance email now. You send the tickets later from Communication.";
const TICKET_LATER_NOTICE = "Accepted guests have no ticket until you send it. The Attendees list shows them as “Not sent”.";

const APPROVAL_TITLE = "Approve requests by hand";
const APPROVAL_TEXT = "You accept or reject each request on the Requests tab.";
const APPROVAL_OFF_TEXT = "You can choose this once registration is on.";

type FormChange = Partial<Pick<AccessDraft, ToggleKey | "mode">>;

/** The sentence under a switch: the reason when the identity provider decides it, the "off" sentence of the ticket switch while it is off, else its own text. */
function toggleText(name: ToggleKey, draft: AccessDraft, text: string, byProvider: boolean): string {
  if (byProvider) return VERIFY_EMAIL_PROVIDER_TEXT;
  if (name === "ticket_with_acceptance" && !draft[name]) return TICKET_LATER_TEXT;
  return text;
}

function ToggleRow({ name, draft, disabled, onChange }: Readonly<{ name: ToggleKey; draft: AccessDraft; disabled: boolean; onChange: (change: FormChange) => void }>) {
  const { title, text } = TOGGLES[name];
  const byProvider = providerDecides(name, draft);
  return (
    <div className="settings-row settings-row--switch">
      <div className="settings-row__text">
        <strong>{title}</strong>
        <p>{toggleText(name, draft, text, byProvider)}</p>
      </div>
      <Switch checked={draft[name]} disabled={disabled || byProvider} aria-label={title} onChange={(event) => onChange({ [name]: event.target.checked })} />
    </div>
  );
}

/** The mode of registration while it is on: with approval, or automatic. It is a switch of the form, since the Registration page only turns registration on or off. */
function ApprovalRow({ draft, disabled, onChange }: Readonly<{ draft: AccessDraft; disabled: boolean; onChange: (change: FormChange) => void }>) {
  const registrationOn = draft.mode !== null;
  return (
    <div className="settings-row settings-row--switch">
      <div className="settings-row__text">
        <strong>{APPROVAL_TITLE}</strong>
        <p>{registrationOn ? APPROVAL_TEXT : APPROVAL_OFF_TEXT}</p>
      </div>
      <Switch
        checked={draft.mode === "approval"}
        disabled={disabled || !registrationOn}
        aria-label={APPROVAL_TITLE}
        onChange={(event) => onChange({ mode: event.target.checked ? "approval" : "automatic" })}
      />
    </div>
  );
}

/** A settings row whose action is to go somewhere else: the title, one line, and a secondary small button at the right (the look of the rows of the Checklist tab). */
function GoToRow({ title, text, label, to }: Readonly<{ title: string; text: string; label: string; to: string }>) {
  return (
    <div className="settings-row settings-row--switch settings-row--go">
      <div className="settings-row__text">
        <strong>{title}</strong>
        <p>{text}</p>
      </div>
      <div className="settings-row__controls">
        <Link className="at-btn at-btn--secondary at-btn--sm" to={to} aria-label={`${label}: ${title}`}>
          Open
        </Link>
      </div>
    </div>
  );
}

type CardProps = Readonly<{ draft: AccessDraft; disabled: boolean; onChange: (change: FormChange) => void }>;

/** What guests fill in: the questions (the company, the department, one more person, and the event's own on the Fields tab). The consents the form asks for are chosen on the Legal tab. */
export function AccessFormCard({ eventId, draft, disabled, onChange }: CardProps & Readonly<{ eventId: string }>) {
  const row = (name: ToggleKey) => <ToggleRow name={name} draft={draft} disabled={disabled} onChange={onChange} />;
  return (
    <Card title="Form">
      <div className="settings-card-stack">
        <p className="settings-card-intro">The questions on the form.</p>
        <div className="access-form-group__rows">
          {row("ask_company")}
          {row("ask_department")}
          {row("companion")}
          <GoToRow title="Your own questions" text="Add or change them on the Fields tab." label="Open Fields" to={registrationTabPath(eventId, "fields")} />
        </div>
      </div>
    </Card>
  );
}

/** How a new request is handled: the confirmation of the address, the decision by hand, and the waiting list. */
export function AccessAfterFormCard({ draft, disabled, onChange }: CardProps) {
  return (
    <Card title="Handling requests">
      <div className="settings-card-stack">
        <p className="settings-card-intro">Decide how new requests are checked and accepted.</p>
        <div className="access-form-group__rows">
          <ToggleRow name="verify_email" draft={draft} disabled={disabled} onChange={onChange} />
          <ApprovalRow draft={draft} disabled={disabled} onChange={onChange} />
          <ToggleRow name="ticket_with_acceptance" draft={draft} disabled={disabled} onChange={onChange} />
          <ToggleRow name="waitlist_enabled" draft={draft} disabled={disabled} onChange={onChange} />
          <ToggleRow name="keep_origin" draft={draft} disabled={disabled} onChange={onChange} />
        </div>
        <Reveal open={!draft.ticket_with_acceptance}>{!draft.ticket_with_acceptance && <Notice variant="info">{TICKET_LATER_NOTICE}</Notice>}</Reveal>
      </div>
    </Card>
  );
}
