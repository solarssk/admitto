import type { ReactNode } from "react";
import { Card, EmptyState } from "@admitto/ui";
import type { ImportHistoryEntry } from "../api/client.js";
import { RefetchRegion } from "../components/RefetchRegion.js";
import { RefreshWarning } from "../components/RefreshWarning.js";
import { RetryEmptyState } from "../components/RetryEmptyState.js";
import { useCardLoad } from "../hooks/useCardLoad.js";
import type { ListLoad } from "../hooks/useListLoad.js";
import { EventTime } from "../components/EventTime.js";
import { ImportHistorySkeleton } from "./ImportHistorySkeleton.js";
import "../attendees/attendees.css";
import "../components/item-table.css";
import "../pages/import.css";

const NO_ENTRIES: ImportHistoryEntry[] = [];

function ImportHistoryTable({ entries, timezone }: Readonly<{ entries: readonly ImportHistoryEntry[]; timezone: string }>) {
  return (
    <div className="item-table import-table import-table--history">
      <div className="attendees-table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Date</th>
              <th>File</th>
              <th>Status</th>
              <th>Created</th>
              <th>Updated</th>
              <th>Skipped</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => (
              <tr key={entry.id}>
                <td className="import-history__date">
                  <EventTime iso={entry.created_at} eventZone={timezone} actor={{ zone: entry.client_timezone, label: "Actor's zone" }} />
                </td>
                <td className="import-history__file">{entry.filename ?? <span className="import-sample__empty">-</span>}</td>
                <td
                  className={
                    entry.status === "failed" ? "import-history__num import-history__num--warn" : "import-history__num import-history__num--ok"
                  }
                >
                  {entry.status === "failed" ? (entry.error ?? "Failed") : "Succeeded"}
                </td>
                <td className="import-history__num import-history__num--ok">{entry.created}</td>
                <td className="import-history__num import-history__num--warn">{entry.updated}</td>
                <td className="import-history__num">{entry.skipped}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/**
 * "Import history" card from the design mockup: recent commits with their outcome counts, read from the audit log (no
 * dedicated table). Timestamps read on the event's clock; the tooltip adds UTC and the zone the import was queued from, when one was stored.
 * It follows the loading standard of a list in a card (`useListLoad` and `useCardLoad`): a placeholder with the table's own
 * shape for the first read, an error with a busy Retry that stays on screen until the answer is in, and the rows kept,
 * blocked and dimmed, while the refresh that follows an import runs (a refresh that fails keeps them and says so).
 */
export function ImportHistoryCard({ list, timezone }: Readonly<{ list: ListLoad<ImportHistoryEntry[]>; /** The event's zone: the clock the dates are read on. */ timezone: string }>) {
  const card = useCardLoad(list);
  const entries = list.data ?? NO_ENTRIES;
  let body: ReactNode;
  if (!card.gate.showContent) {
    body = <ImportHistorySkeleton held={!card.gate.showIndicator} slow={card.slow} />;
  } else if (card.failure.error) {
    body = (
      <RetryEmptyState
        title="Could not load import history"
        message={card.failure.error}
        retrying={card.failure.retrying}
        onRetry={card.failure.retry}
      />
    );
  } else {
    body = (
      <RefetchRegion refreshing={list.refreshing} label="Refreshing import history">
        {entries.length === 0 ? (
          <EmptyState
            className="import-history__empty"
            icon={<i className="ti ti-history" aria-hidden="true" />}
            title="No imports yet"
            description="The imports of this event are listed here."
          />
        ) : (
          <ImportHistoryTable entries={entries} timezone={timezone} />
        )}
      </RefetchRegion>
    );
  }
  return (
    <Card title="Import history" className="import-card">
      {list.refreshError ? (
        <div className="import-history__warning">
          <RefreshWarning message={list.refreshError} onRetry={list.reload} />
        </div>
      ) : null}
      {body}
    </Card>
  );
}
