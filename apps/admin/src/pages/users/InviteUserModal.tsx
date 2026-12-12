import { useEffect, useId, useRef, useState } from "react";
import { Button, Input, ModalBackdrop, Notice, Switch } from "@admitto/ui";
import { PASSWORD_MIN_LENGTH } from "@admitto/auth/constants";
import { ApiError, createAdminUser, grantUserRole } from "../../api/client.js";
import { hasApiErrorCode, operatorApiErrorMessage } from "../../api/operator-api-error.js";
import type { UserListItemDto } from "../../api/types.js";
import { PhoneCountrySelect } from "../../components/PhoneCountrySelect.js";
import { SearchableSelect } from "../../components/SearchableSelect.js";
import { useModalFocusTrap } from "../../components/useModalFocusTrap.js";
import { roleLabel } from "../../auth/role-labels.js";
import { useEventOptions } from "../../hooks/useEventOptions.js";
import { useOrganizationOptions } from "../../hooks/useOrganizationOptions.js";
import { useOverscrollBounceGuard } from "../../hooks/useOverscrollBounceGuard.js";
import { NO_AUTOFILL_PROPS } from "../../settings/mailTransportFormParts.js";
import { isValidEmailFormat } from "../../utils/email.js";
import { LookupSlot } from "./LookupSlot.js";
import { organizationPlaceholder } from "./lookup-copy.js";
import "../../attendees/add-attendee-modal.css";
import { DialogHeader } from "../../components/DialogHeader.js";

export type InviteUserCreatedResult = {
  user: UserListItemDto;
  warning?: string;
};

type InviteUserModalProps = {
  open: boolean;
  onClose: () => void;
  onCreated: (result: InviteUserCreatedResult) => void;
};

type InitialRole = "" | "superadmin" | "admin" | "operator";

function mapRoleGrantError(err: unknown): string {
  return operatorApiErrorMessage(err, "Failed to assign role.");
}

/** Validation checked once the trivial "nothing to submit yet" guard (empty/short fields,
 * already submitting) has passed - each of these needs its own message shown to the operator. */
function inviteFormValidationError(
  email: string,
  initialRole: InitialRole,
  orgId: string,
  eventId: string,
): string | null {
  // The Send button's own disabled prop already checks the identical !isValidEmailFormat
  // condition, so this can't fire from a real click - kept for callers other than the form's
  // own submit handler, and so this function's contract holds even if that duplication is
  // ever refactored away.
  /* v8 ignore if */
  if (!isValidEmailFormat(email.trim())) return "Enter a valid email address.";
  if (initialRole === "operator" && !eventId) return "Select an event for the operator role.";
  if (initialRole === "admin" && !orgId) return "Select an organization for the admin role.";
  return null;
}

function mapCreateUserError(err: unknown): string {
  if (err instanceof ApiError && (hasApiErrorCode(err, "email_taken") || hasApiErrorCode(err, "email_conflict"))) {
    return "A user with this email already exists.";
  }
  if (err instanceof ApiError && hasApiErrorCode(err, "invalid_request")) {
    return `Check the email address and the temporary password (at least ${PASSWORD_MIN_LENGTH} characters).`;
  }
  return operatorApiErrorMessage(err, "Failed to invite user. Check the email address and password.");
}

export function InviteUserModal({ open, onClose, onCreated }: Readonly<InviteUserModalProps>) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  useOverscrollBounceGuard(scrollRef, open);
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [phoneCountryCode, setPhoneCountryCode] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [password, setPassword] = useState("");
  const [mustChange, setMustChange] = useState(true);
  const [initialRole, setInitialRole] = useState<InitialRole>("");
  const [orgId, setOrgId] = useState("");
  const [eventId, setEventId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Two lookups of their own, each with its own placeholder, error and Retry: the events (for an Operator scope) and
  // the organizations (for an Admin scope). Neither holds the form back, and one failing does not touch the other.
  const events = useEventOptions({ includeArchived: false, enabled: open });
  const organizations = useOrganizationOptions(open);

  useEffect(() => {
    const first = organizations.organizations[0];
    if (first) setOrgId((current) => current || first.id);
  }, [organizations.organizations]);

  const resetForm = () => {
    setEmail("");
    setDisplayName("");
    setPhoneCountryCode("");
    setPhoneNumber("");
    setPassword("");
    setMustChange(true);
    setInitialRole("");
    setOrgId("");
    setEventId("");
    setError(null);
  };

  const handleClose = () => {
    if (submitting) return;
    resetForm();
    onClose();
  };

  useModalFocusTrap(panelRef, open, handleClose);

  const grantInitialRole = async (userId: string) => {
    if (initialRole === "superadmin") {
      await grantUserRole(userId, { role: "superadmin", scope_type: "instance" });
    } else if (initialRole === "admin") {
      if (!orgId) throw new Error("Select an organization for the admin role.");
      await grantUserRole(userId, { role: "admin", scope_type: "organization", scope_id: orgId });
    } else if (initialRole === "operator" && eventId) {
      await grantUserRole(userId, { role: "operator", scope_type: "event", scope_id: eventId });
    }
  };

  const handleSubmit = async () => {
    if (submitting || !email.trim() || !password || password.length < PASSWORD_MIN_LENGTH) return;
    const validationError = inviteFormValidationError(email, initialRole, orgId, eventId);
    if (validationError) {
      setError(validationError);
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const { user } = await createAdminUser({
        email: email.trim(),
        password,
        display_name: displayName.trim() || null,
        phone_country_code: phoneCountryCode || null,
        phone_number: phoneNumber.trim() || null,
        must_change_password: mustChange,
      });
      if (initialRole) {
        try {
          await grantInitialRole(user.id);
        } catch (roleErr) {
          onCreated({
            user,
            warning: `User created, but role assignment failed: ${mapRoleGrantError(roleErr)}`,
          });
          resetForm();
          onClose();
          return;
        }
      }

      onCreated({ user });
      resetForm();
      onClose();
    } catch (err) {
      setError(mapCreateUserError(err));
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  return (
    <dialog className="add-attendee-modal" aria-modal="true" aria-labelledby={titleId} open>
      {/* No onClose: losing a half-typed invite to a stray click outside the panel is worse
       * than requiring Cancel/Escape, matching the Edit user modal's own backdrop. */}
      <ModalBackdrop />
      <div ref={panelRef} className="add-attendee-modal__panel">
      <div ref={scrollRef} className="add-attendee-modal__scroll at-flow at-scroll">
        <DialogHeader
          titleId={titleId}
          title="Invite a new team member"
          icon={<i className="ti ti-user-plus" />}
          description="Enter their email and a temporary password. Everything else is optional."
        />
        {error && (
          <Notice variant="error" role="alert">{error}</Notice>
        )}
        <div className="add-attendee-modal__fields">
          <Input
            id="invite-email"
            label="Email address *"
            icon={<i className="ti ti-mail" aria-hidden="true" />}
            type="text"
            inputMode="email"
            name="invite-email"
            value={email}
            required
            disabled={submitting}
            onChange={(e) => setEmail(e.target.value)}
            {...NO_AUTOFILL_PROPS}
          />
          <Input
            id="invite-name"
            label="Display name"
            icon={<i className="ti ti-user" aria-hidden="true" />}
            type="text"
            value={displayName}
            disabled={submitting}
            onChange={(e) => setDisplayName(e.target.value)}
          />
          <div className="users-modal__field">
            <label htmlFor="invite-phone-number" className="users-modal__field-label">
              Phone number
            </label>
            <div className="users-modal__phone-row">
              <PhoneCountrySelect
                id="invite-phone-country-code"
                label="Phone country code"
                value={phoneCountryCode}
                disabled={submitting}
                onChange={setPhoneCountryCode}
              />
              <Input
                id="invite-phone-number"
                name="invite-phone"
                icon={<i className="ti ti-phone" aria-hidden="true" />}
                type="tel"
                value={phoneNumber}
                disabled={submitting}
                onChange={(e) => setPhoneNumber(e.target.value)}
                {...NO_AUTOFILL_PROPS}
              />
            </div>
            <p className="at-hint">For internal contact only - not shown on tickets.</p>
          </div>
          <SearchableSelect
            id="invite-role"
            label="Initial role"
            placeholder="None"
            searchPlaceholder="Search roles…"
            emptyLabel="No roles found"
            value={initialRole}
            options={[
              { id: "", label: "None" },
              { id: "superadmin", label: roleLabel("superadmin"), icon: "crown" },
              { id: "admin", label: roleLabel("admin"), icon: "building" },
              { id: "operator", label: roleLabel("operator"), icon: "calendar-event" },
            ]}
            disabled={submitting}
            onChange={(id) => setInitialRole(id as InitialRole)}
          />
          {initialRole === "admin" && (
            <LookupSlot lookup={organizations} label="organizations">
              <SearchableSelect
                id="invite-org"
                label="Organization scope"
                placeholder={organizationPlaceholder(organizations.error, organizations.organizations.length)}
                searchPlaceholder="Search organizations…"
                emptyLabel="No organizations found"
                value={orgId}
                options={organizations.organizations.map((org) => ({ id: org.id, label: org.name, icon: "building" }))}
                disabled={submitting || organizations.error !== null || organizations.organizations.length === 0}
                onChange={setOrgId}
              />
            </LookupSlot>
          )}
          {initialRole === "operator" && (
            <LookupSlot lookup={events} label="events">
              <SearchableSelect
                id="invite-event"
                label="Event scope"
                placeholder={events.error ? "Could not load events" : "Select event…"}
                searchPlaceholder="Search events…"
                emptyLabel="No events found"
                value={eventId}
                options={events.events.map((e) => ({ id: e.id, label: e.title, icon: "calendar-event" }))}
                disabled={submitting || events.error !== null}
                onChange={setEventId}
              />
            </LookupSlot>
          )}
          <Input
            id="invite-password"
            label="Temporary password *"
            icon={<i className="ti ti-key" aria-hidden="true" />}
            type="password"
            minLength={PASSWORD_MIN_LENGTH}
            hint={`At least ${PASSWORD_MIN_LENGTH} characters.`}
            value={password}
            required
            name="invite-temporary-password"
            disabled={submitting}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
          />
          <Switch
            label="Require password change on first login"
            checked={mustChange}
            disabled={submitting}
            onChange={(e) => setMustChange(e.target.checked)}
          />
        </div>
        <div className="add-attendee-modal__actions" style={{ justifyContent: "flex-end" }}>
          <div className="add-attendee-modal__actions-buttons">
            <Button type="button" variant="secondary" disabled={submitting} onClick={handleClose}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              loading={submitting}
              disabled={!isValidEmailFormat(email.trim()) || password.length < PASSWORD_MIN_LENGTH}
              onClick={() => void handleSubmit()}
            >
              Send
            </Button>
          </div>
        </div>
      </div>
      </div>
    </dialog>
  );
}
