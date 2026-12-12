import { Button, Card, EmptyState, Notice } from "@admitto/ui";
import type { LegalDocumentLimitsDto } from "../api/types.js";
import { ArchivedGuard } from "../components/ArchivedGuard.js";
import { LegalTextTable, type LegalRowControls } from "./LegalTextTable.js";
import type { LegalTextRow } from "./legalTexts.js";
import "./legal-texts.css";

export interface LegalTextsListProps {
  controls: LegalRowControls;
  rows: readonly LegalTextRow[];
  /** What registration still needs published, by the names the list shows. */
  missingNames: readonly string[];
  limits: LegalDocumentLimitsDto;
  onAddConsent: () => void;
  onCopy: () => void;
}

/** The texts of the event, in two cards: the privacy notice and the terms (always on the form), and the extra consents (each one switched on or off). */
export function LegalTextsList({ controls, rows, missingNames, limits, onAddConsent, onCopy }: Readonly<LegalTextsListProps>) {
  const { event } = controls;
  const required = rows.filter((row) => row.target.kind !== "consent");
  const consents = rows.filter((row) => row.target.kind === "consent");
  const consentLimitReached = consents.length >= limits.consents;
  const addButton = (
    <ArchivedGuard event={event} reasonId="legal-add-consent-reason" disabled={consentLimitReached} tooltip={`This event has reached its limit of ${limits.consents} extra consents.`}>
      {(guard) => (
        <Button variant="secondary" size="sm" icon={<i className="ti ti-plus" aria-hidden="true" />} title="Add consent" onClick={onAddConsent} {...guard}>
          Add consent
        </Button>
      )}
    </ArchivedGuard>
  );
  return (
    <div className="legal-cards">
      <Card
        title="Required texts"
        className="legal-texts-card card-actions-icons"
        actions={
          <ArchivedGuard event={event} reasonId="legal-copy-reason">
            {(guard) => (
              <Button variant="secondary" icon={<i className="ti ti-copy" aria-hidden="true" />} title="Copy from another event" onClick={onCopy} {...guard}>
                Copy from another event
              </Button>
            )}
          </ArchivedGuard>
        }
      >
        <div className="legal-card-body">
          <p className="settings-card-intro">Always on the form. Both must be published before registration can be turned on.</p>
          {missingNames.length > 0 && (
            <Notice variant="info">Registration cannot be turned on until these are published: {missingNames.join(", ")}.</Notice>
          )}
          <LegalTextTable rows={required} showAsked={false} controls={controls} />
        </div>
      </Card>
      <Card title="Extra consents" className="legal-texts-card card-actions-icons" actions={addButton}>
        <div className="legal-card-body">
          <p className="settings-card-intro">Extra checkboxes guests tick on the form, such as photos or a newsletter. Each has its own text, and only a published one can be switched on.</p>
          {consents.length === 0 ? (
            <EmptyState
              className="legal-empty"
              icon={<i className="ti ti-checkbox" aria-hidden="true" />}
              title="No extra consents yet"
            />
          ) : (
            <LegalTextTable rows={consents} showAsked controls={controls} />
          )}
        </div>
      </Card>
    </div>
  );
}
