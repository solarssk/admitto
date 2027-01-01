import { Card, Skeleton } from "@admitto/ui";
import { StatTile } from "../components/StatTile.js";
import "../components/item-table.css";
import "../components/scroll-table.css";
import "../pages/reports-log-table.css";
import { SettingsSkeletonRegion } from "../settings/SettingsPanelSkeleton.js";
import { BreakdownSkeleton } from "./skeletonParts.js";

/** The four KPI tiles of Event day, by their real names and icons: only their values are what the read says. */
const STAT_TILES = [
  { variant: "neutral", icon: "users", label: "Total attendees" },
  { variant: "ok", icon: "circle-check", label: "Admitted" },
  { variant: "warn", icon: "circle-x", label: "No-shows" },
  { variant: "primary", icon: "clock", label: "Peak hour" },
] as const;

/** The hours the chart shows at the least (the real chart pads sparse data out to as many columns), as bars of varying height. */
const CHART_BARS = [
  { hour: 9, height: 28 },
  { hour: 10, height: 52 },
  { hour: 11, height: 84 },
  { hour: 12, height: 112 },
  { hour: 13, height: 96 },
  { hour: 14, height: 64 },
  { hour: 15, height: 40 },
  { hour: 16, height: 24 },
  { hour: 17, height: 12 },
] as const;

function ChartSkeleton() {
  return (
    <div className="reports-chart">
      {CHART_BARS.map((bar) => (
        <div key={bar.hour} className="reports-chart__bar-wrap">
          <div className="reports-chart__count" />
          <div className="reports-chart__track">
            <Skeleton variant="rect" height={bar.height} />
          </div>
          <div className="reports-chart__label">
            <Skeleton variant="rect" width={14} height={10} />
          </div>
        </div>
      ))}
    </div>
  );
}

const LOG_COLUMNS = ["Attendee", "Ticket type", "Admitted at", "Checked in by", "Items"] as const;
const LOG_ROWS = 5;

/** The admission log: its real column headings over a few rows of bars (the log has up to a page of rows), and the line of paging
 * controls under them. */
function AdmissionLogSkeleton() {
  return (
    <Card title="Admission log" actions={<Skeleton variant="rect" width={88} height={32} />}>
      <div className="item-table reports-log-box">
        <div className="attendees-table-wrap scroll-table">
          <table className="table">
            <thead>
              <tr>
                {LOG_COLUMNS.map((column) => (
                  <th key={column} className={[column === "Items" ? "reports-log-table__from-1180" : undefined].filter(Boolean).join(" ") || undefined}>
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: LOG_ROWS }, (_, row) => (
                <tr key={row}>
                  <td>
                    <div className="reports-log-user">
                      <Skeleton variant="rect" width={120} height={14} />
                      <Skeleton variant="rect" width={170} height={12} />
                    </div>
                  </td>
                  <td>
                    <Skeleton variant="rect" width={72} height={22} />
                  </td>
                  <td>
                    <Skeleton variant="rect" width={64} height={14} />
                  </td>
                  <td>
                    <Skeleton variant="rect" width={96} height={14} />
                  </td>
                  <td className="reports-log-table__from-1180">
                    <Skeleton variant="rect" width={24} height={14} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="reports-skeleton__footer">
        <Skeleton variant="rect" width={96} height={14} />
        <Skeleton variant="rect" width={72} height={28} />
      </div>
    </Card>
  );
}

/**
 * The Event day report below its tabs while its first read is on its way: the four tiles, the hourly chart and the
 * breakdowns with their real titles, and the admission log with its real column headings, in a status region named after
 * what is loading (invisible for the first 200ms, with the 8 second note). Decoration, so hidden from assistive tech.
 */
export function ReportsEventDaySkeleton({ held, slow }: Readonly<{ held: boolean; slow: boolean }>) {
  return (
    <SettingsSkeletonRegion label="Loading the report" held={held} slow={slow}>
      <div className="reports-eventday reports-skeleton" aria-hidden="true">
        <div className="reports-stats-grid stat-tiles">
          {STAT_TILES.map((tile) => (
            <StatTile
              key={tile.label}
              tone={tile.variant}
              icon={<i className={`ti ti-${tile.icon}`} />}
              value={<Skeleton variant="rect" width={56} height={22} />}
              label={tile.label}
              sub={<Skeleton variant="rect" width={96} height={12} />}
            />
          ))}
        </div>

        <div className="reports-panels">
          <Card title="Hourly admissions">
            <ChartSkeleton />
          </Card>
          <Card title="By ticket type">
            <BreakdownSkeleton rows={3} />
          </Card>
        </div>

        <h2 className="reports-section-title">Check-in details</h2>
        <div className="reports-grid-3">
          <Card title="Attendance confirmation">
            <BreakdownSkeleton rows={6} />
          </Card>
          <Card title="Check-in method">
            <BreakdownSkeleton rows={2} />
          </Card>
          <Card title="By operator">
            <BreakdownSkeleton rows={2} />
          </Card>
        </div>

        <AdmissionLogSkeleton />
      </div>
    </SettingsSkeletonRegion>
  );
}
