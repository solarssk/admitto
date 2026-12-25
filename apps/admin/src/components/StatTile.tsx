import type { ReactNode } from "react";
import { Card } from "@admitto/ui";
import "./stat-tile.css";

export type StatTone = "neutral" | "primary" | "info" | "ok" | "warn" | "error";

/**
 * The one KPI tile of the admin app (Overview, Reports, Users): a tinted icon square beside a value, a label and, when there is one,
 * a line of detail. Its size, its phone size and its tones are in `stat-tile.css` and nowhere else, so a tile is fixed in one place.
 * Put the tiles in a `.stat-tiles` grid.
 */
export function StatTile({
  icon,
  tone,
  value,
  label,
  sub,
}: Readonly<{
  icon: ReactNode;
  tone: StatTone;
  value: ReactNode;
  label: ReactNode;
  sub?: ReactNode;
}>) {
  return (
    <Card className="stat-tile-card">
      <div className="stat-tile">
        <span className={`stat-tile__icon stat-tile__icon--${tone}`} aria-hidden="true">
          {icon}
        </span>
        <div className="stat-tile__body">
          <span className="stat-tile__value">{value}</span>
          <span className="stat-tile__label">{label}</span>
          {sub !== undefined && <span className="stat-tile__sub">{sub}</span>}
        </div>
      </div>
    </Card>
  );
}
