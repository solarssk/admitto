import { HintLabel, Skeleton, StatusBadge } from "@admitto/ui";
import type { WalletPushHistoryEntry, WalletPushHistoryScope } from "../api/client.js";
import { EventTime } from "../components/EventTime.js";
import { SLOW_NOTICE_TEXT } from "../utils/loading-timing.js";
import "../components/item-table.css";
import "../components/scroll-table.css";
import "./wallet-push-history-table.css";

/** This is when the push job ran on the server. It reads on the event's clock like every time of an event screen, the same text for every
 * viewer; the tooltip of a time adds UTC and the local time of whoever's browser triggered it, when known. */
const WALLET_PUSH_HISTORY_TIME_HINT =
  "When this ran, on the event's clock. Hold the pointer over a time to see it in UTC and in the local time of whoever's browser triggered it, when known.";

/** "3 attendees", "Whole event · location update" - the scope column's text. `null` (a job from
 * before this field existed) reads as an em-dash rather than a blank cell, so it's visibly "we
 * don't know" and not confused with a genuinely-scopeless push. */
function describeWalletPushScope(scope: WalletPushHistoryScope | null): string {
  if (!scope) return "—";
  if (scope.kind === "attendee_ids") {
    return `${scope.count} ${scope.count === 1 ? "attendee" : "attendees"}`;
  }
  if (scope.reason === "location") return "Whole event · location update";
  if (scope.reason === "settings") return "Whole event · settings update";
  if (scope.reason === "manual") return "Whole event · manual push";
  return "Whole event";
}

/** The three counts of a push as one line: what a screen with no room for their columns shows of them. */
const countsLine = (entry: WalletPushHistoryEntry): string => `${entry.reissued} updated · ${entry.skipped} skipped · ${entry.errored} errored`;

/** The three number columns, which a screen under 1180px folds into a line under the scope (wallet-push-history-table.css). */
const COUNT_COLUMNS = ["Updated", "Skipped", "Errored"] as const;
const COUNT_CELL = "wallet-push-history__count wallet-push-history__from-1180";
const SKELETON_ROWS = 3;
/** The bar inside a row (66px with its cell padding, as a row is at its widest column: 67 to 68px with the counts folded under the scope below 1180px, or the time on two lines on a phone; 60px on a wide screen), measured in Chrome. */
const ROW_BAR_HEIGHT = 41;

function PushTime({ entry, timezone }: Readonly<{ entry: WalletPushHistoryEntry; timezone: string }>) {
  return <EventTime iso={entry.created_at} eventZone={timezone} actor={{ zone: entry.client_timezone, label: "Actor's zone" }} />;
}

/** The state of a push, and for one that failed what the job stored of why (a sentence, never an exception message). */
function PushStatus({ entry }: Readonly<{ entry: WalletPushHistoryEntry }>) {
  return (
    <>
      <StatusBadge status={entry.status} />
      {entry.status === "failed" && entry.error && <div className="wallet-push-history__error">{entry.error}</div>}
    </>
  );
}

/** The heading row of the table, which its placeholder draws too (without the hint, which only the real one explains). */
function ColumnHeads({ withHint }: Readonly<{ withHint: boolean }>) {
  return (
    <tr>
      <th>{withHint ? <HintLabel hint={WALLET_PUSH_HISTORY_TIME_HINT}>Date</HintLabel> : "Date"}</th>
      <th>Status</th>
      <th>Scope</th>
      {COUNT_COLUMNS.map((column) => (
        <th key={column} className={COUNT_CELL}>
          {column}
        </th>
      ))}
    </tr>
  );
}

function PushRow({ entry, timezone }: Readonly<{ entry: WalletPushHistoryEntry; timezone: string }>) {
  return (
    <tr>
      <td>
        <PushTime entry={entry} timezone={timezone} />
      </td>
      <td>
        <PushStatus entry={entry} />
      </td>
      <td>
        {describeWalletPushScope(entry.scope)}
        {/* What a screen with no room for the three number columns keeps of them: one line under the scope, a text of its own ("3 updated · ..."), so no number is in the page twice. */}
        <div className="wallet-push-history__below-1180">{countsLine(entry)}</div>
      </td>
      <td className={COUNT_CELL}>{entry.reissued}</td>
      <td className={COUNT_CELL}>{entry.skipped}</td>
      <td className={COUNT_CELL}>{entry.errored}</td>
    </tr>
  );
}

/** The pushes of one page: one table at every width, scrolling sideways on a narrow screen. */
export function WalletPushHistoryRows({ rows, timezone }: Readonly<{ rows: readonly WalletPushHistoryEntry[]; /** The event's zone: the clock the times are read on. */ timezone: string }>) {
  return (
    <div className="item-table wallet-push-history-box">
      <div className="attendees-table-wrap scroll-table">
        <table className="table">
          <thead>
            <ColumnHeads withHint />
          </thead>
          <tbody>
            {rows.map((entry) => (
              <PushRow key={entry.id} entry={entry} timezone={timezone} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/**
 * The placeholder of the first read: the table with the real column headings, rows as
 * tall as real ones, in a status region named after what is loading. `held` is the first 200ms, when the room is reserved and nothing is drawn; after 8
 * seconds (`slow`) the region says it is taking longer than usual.
 */
export function WalletPushHistorySkeleton({ held, slow }: Readonly<{ held: boolean; slow: boolean }>) {
  return (
    <output aria-label="Loading wallet push history" className={held ? "wallet-push-history__skeleton at-loading-hold" : "wallet-push-history__skeleton"}>
      <div className="item-table wallet-push-history-box" aria-hidden="true">
        <div className="attendees-table-wrap scroll-table">
          <table className="table">
            <thead>
              <ColumnHeads withHint={false} />
            </thead>
            <tbody>
              {Array.from({ length: SKELETON_ROWS }, (_, row) => (
                <tr key={row}>
                  <td colSpan={COUNT_COLUMNS.length + 3}>
                    <Skeleton variant="rect" height={ROW_BAR_HEIGHT} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {slow ? <span className="at-hint wallet-push-history__skeleton-note">{SLOW_NOTICE_TEXT}</span> : null}
    </output>
  );
}
