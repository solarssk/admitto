import { HintLabel, Skeleton, StatusBadge } from "@admitto/ui";
import type { WalletPushHistoryEntry, WalletPushHistoryScope } from "../api/client.js";
import { ActorOrViewerLocalTimeLine } from "../components/ActorOrViewerLocalTimeLine.js";
import { TimeStack } from "../components/TimeStack.js";
import { formatUtcDateTime } from "../utils/event-dates.js";
import { SLOW_NOTICE_TEXT } from "../utils/loading-timing.js";
import "../components/item-table.css";
import "./wallet-push-history-table.css";

/** This is when the push job ran on the server, not an event-schedule fact - always UTC-primary
 * with the triggering admin's own local time underneath, same as Delivery log's "Sent / Queued"
 * column. Deliberately not event-timezone: an admin in one timezone triggering a push for an
 * event venue in another would otherwise see neither their own clock nor a real operational
 * instant, just a third, unrelated time. */
const WALLET_PUSH_HISTORY_TIME_HINT =
  "Top: when this ran, in UTC. Below: the same moment in the local time of whoever's browser triggered it, when known.";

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

/** The three counts of a push as one line: what a screen with no room for their columns (and a card) shows of them. */
const countsLine = (entry: WalletPushHistoryEntry): string => `${entry.reissued} updated · ${entry.skipped} skipped · ${entry.errored} errored`;

/** The three number columns, which a screen under 1180px folds into a line under the scope (wallet-push-history-table.css). */
const COUNT_COLUMNS = ["Updated", "Skipped", "Errored"] as const;
const COUNT_CELL = "wallet-push-history__count wallet-push-history__from-1180";
const SKELETON_ROWS = 3;
const SKELETON_CARDS = 3;
/** The bar inside a row (66px with its cell padding, as a row with a time and a local-time line is at its widest column) and inside a card, measured in Chrome. */
const ROW_BAR_HEIGHT = 41;
const CARD_BAR_HEIGHT = 96;

function PushTime({ entry }: Readonly<{ entry: WalletPushHistoryEntry }>) {
  return (
    <TimeStack primary={formatUtcDateTime(entry.created_at)}>
      {entry.client_timezone && <ActorOrViewerLocalTimeLine iso={entry.created_at} actorTimezone={entry.client_timezone} />}
    </TimeStack>
  );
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

function PushRow({ entry }: Readonly<{ entry: WalletPushHistoryEntry }>) {
  return (
    <tr>
      <td>
        <PushTime entry={entry} />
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

/** A push as a card, for a screen too narrow for the table. */
function PushCard({ entry }: Readonly<{ entry: WalletPushHistoryEntry }>) {
  return (
    <li className="wallet-push-history__item">
      <div className="wallet-push-history__item-head">
        <StatusBadge status={entry.status} />
        <span className="wallet-push-history__item-scope">{describeWalletPushScope(entry.scope)}</span>
      </div>
      <PushTime entry={entry} />
      <div className="wallet-push-history__item-counts">{countsLine(entry)}</div>
      {entry.status === "failed" && entry.error && <div className="wallet-push-history__error">{entry.error}</div>}
    </li>
  );
}

/** The pushes of one page: a table in the shared box on a wide screen, cards on a narrow one (`isDesktop` is `useIsDesktop(1024)`). */
export function WalletPushHistoryRows({ rows, isDesktop }: Readonly<{ rows: readonly WalletPushHistoryEntry[]; isDesktop: boolean }>) {
  if (!isDesktop) {
    return (
      <ul className="wallet-push-history__cards">
        {rows.map((entry) => (
          <PushCard key={entry.id} entry={entry} />
        ))}
      </ul>
    );
  }
  return (
    <div className="item-table wallet-push-history-box">
      <div className="attendees-table-wrap">
        <table className="table">
          <thead>
            <ColumnHeads withHint />
          </thead>
          <tbody>
            {rows.map((entry) => (
              <PushRow key={entry.id} entry={entry} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/**
 * The placeholder of the first read: the table with the real column headings (or the cards, for the narrow layout the real list switches to), rows as
 * tall as real ones, in a status region named after what is loading. `held` is the first 200ms, when the room is reserved and nothing is drawn; after 8
 * seconds (`slow`) the region says it is taking longer than usual.
 */
export function WalletPushHistorySkeleton({ held, slow, desktop }: Readonly<{ held: boolean; slow: boolean; desktop: boolean }>) {
  return (
    <output aria-label="Loading wallet push history" className={held ? "wallet-push-history__skeleton at-loading-hold" : "wallet-push-history__skeleton"}>
      {desktop ? (
        <div className="item-table wallet-push-history-box" aria-hidden="true">
          <div className="attendees-table-wrap">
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
      ) : (
        <ul className="wallet-push-history__cards" aria-hidden="true">
          {Array.from({ length: SKELETON_CARDS }, (_, card) => (
            <li key={card} className="wallet-push-history__item">
              <Skeleton variant="rect" height={CARD_BAR_HEIGHT} />
            </li>
          ))}
        </ul>
      )}
      {slow ? <span className="at-hint wallet-push-history__skeleton-note">{SLOW_NOTICE_TEXT}</span> : null}
    </output>
  );
}
