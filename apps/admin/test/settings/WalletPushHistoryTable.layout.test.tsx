// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { WalletPushHistoryEntry } from "../../src/api/client.js";
import { WalletPushHistoryRows, WalletPushHistorySkeleton } from "../../src/settings/WalletPushHistoryTable.js";
import { SLOW_NOTICE_TEXT } from "../../src/utils/loading-timing.js";

afterEach(cleanup);

const entry = (id: string, over: Partial<WalletPushHistoryEntry> = {}): WalletPushHistoryEntry => ({
  id,
  created_at: "2026-06-07T10:00:00.000Z",
  client_timezone: null,
  reissued: 3,
  skipped: 1,
  errored: 0,
  status: "succeeded",
  error: null,
  scope: { kind: "attendee_ids", count: 3 },
  ...over,
});

const ROWS = [
  entry("j1", { client_timezone: "Asia/Tokyo" }),
  entry("j2", { reissued: 0, skipped: 0, errored: 2, status: "failed", error: "The wallet provider did not answer in time.", scope: { kind: "event_wide", reason: "location" } }),
  entry("j3", { reissued: 1204, skipped: 12, scope: null }),
];

const text = (element: Element | null | undefined) => element?.textContent ?? null;

describe("the Wallet push history table", () => {
  it("draws the pushes in the shared box, with the Date heading explained and none of the old wrapper that scrolled", () => {
    const { container } = render(<WalletPushHistoryRows rows={ROWS} timezone="Europe/Warsaw" />);

    const table = container.querySelector(".item-table.wallet-push-history-box > .attendees-table-wrap > table.table");
    expect(table).toBeTruthy();
    expect(container.querySelector(".wallet-push-history-table-wrap")).toBeNull();
    expect(table!.querySelectorAll("tbody tr")).toHaveLength(3);
    // The hint of the first heading says which clock the times are on.
    const date = table!.querySelector("thead th");
    expect(date?.textContent).toContain("Date");
    expect(date?.querySelector(".at-hint-label .ti-info-circle")).toBeTruthy();
  });

  it("keeps the columns in the order their widths are written for, with the three counts the ones a narrower screen folds", () => {
    const { container } = render(<WalletPushHistoryRows rows={ROWS} timezone="Europe/Warsaw" />);

    // wallet-push-history-table.css writes the widths by position, so a column moved here would take another column's width.
    const head = [...container.querySelectorAll("thead th")];
    expect(head.map((th) => th.textContent?.trim())).toEqual(["Date", "Status", "Scope", "Updated", "Skipped", "Errored"]);
    expect(head.filter((th) => th.classList.contains("wallet-push-history__from-1180")).map(text)).toEqual(["Updated", "Skipped", "Errored"]);
    expect(head.filter((th) => th.classList.contains("wallet-push-history__count")).map(text)).toEqual(["Updated", "Skipped", "Errored"]);

    for (const row of container.querySelectorAll("tbody tr")) {
      expect(row.children).toHaveLength(6);
      expect([...row.children].map((cell) => cell.classList.contains("wallet-push-history__from-1180"))).toEqual([false, false, false, true, true, true]);
      expect([...row.children].map((cell) => cell.classList.contains("wallet-push-history__count"))).toEqual([false, false, false, true, true, true]);
    }
    expect([...container.querySelectorAll("tbody tr")[2]!.children].slice(3).map(text)).toEqual(["1204", "12", "0"]);
  });

  it("folds the counts into one line under the scope, which is the only place that line is, so that no number is in the page twice", () => {
    const { container } = render(<WalletPushHistoryRows rows={ROWS} timezone="Europe/Warsaw" />);

    const lines = [...container.querySelectorAll(".wallet-push-history__below-1180")];
    expect(lines.map(text)).toEqual(["3 updated · 1 skipped · 0 errored", "0 updated · 0 skipped · 2 errored", "1204 updated · 12 skipped · 0 errored"]);
    for (const [index, line] of lines.entries()) expect(line.parentElement).toBe(container.querySelectorAll("tbody tr")[index]!.children[2]);
    // The scope is the text of its cell; the cells of the counts hold the bare numbers.
    expect(screen.getByText("3 attendees")).toBeTruthy();
    expect(screen.getByText("Whole event · location update")).toBeTruthy();
    expect(screen.getByText("—")).toBeTruthy();
  });

  it("gives a failed push the reason under its badge, and a push that succeeded none", () => {
    const { container } = render(<WalletPushHistoryRows rows={ROWS} timezone="Europe/Warsaw" />);

    const reasons = [...container.querySelectorAll("tbody tr")].map((row) => text(row.querySelector(".wallet-push-history__error")));
    expect(reasons).toEqual([null, "The wallet provider did not answer in time.", null]);
    expect(within(container.querySelectorAll("tbody tr")[1] as HTMLElement).getByText("Failed")).toBeTruthy();
  });

  it("shows the time on the event's clock, and names the clock of whoever triggered the push in the tooltip, when it is known", () => {
    const { container } = render(<WalletPushHistoryRows rows={ROWS} timezone="Europe/Warsaw" />);

    // The event is in Warsaw: 10:00 UTC is 12:00 there in June.
    const rows = [...container.querySelectorAll("tbody tr")];
    expect(rows[0]!.querySelector("time.event-time")?.textContent).toMatch(/12:00.* UTC\+2$/);
    expect(rows[0]!.querySelector("time.event-time")?.getAttribute("title")).toContain("Asia/Tokyo, UTC+9");
    expect(rows[1]!.querySelector("time.event-time")?.getAttribute("title")).toMatch(/10:00.* UTC$/);
    expect(container.querySelector(".time-stack__local")).toBeNull();
  });
});

describe("the Wallet push history on a narrow screen", () => {
  it("is the same table, which scrolls sideways, and never cards", () => {
    const { container } = render(<WalletPushHistoryRows rows={ROWS} timezone="Europe/Warsaw" />);

    expect(container.querySelector(".attendees-table-wrap.scroll-table > table")).toBeTruthy();
    expect(container.querySelector(".wallet-push-history__cards")).toBeNull();
  });
});

describe("the Wallet push history placeholder", () => {
  it("is the same box with the same headings, three bars as tall as a row, in a status region named after what is loading", () => {
    const { container } = render(<WalletPushHistorySkeleton held={false} slow={false} />);

    const region = screen.getByRole("status", { name: "Loading wallet push history" });
    const heads = [...region.querySelectorAll(".item-table.wallet-push-history-box > .attendees-table-wrap thead th")];
    expect(heads.map((th) => th.textContent)).toEqual(["Date", "Status", "Scope", "Updated", "Skipped", "Errored"]);
    expect(heads.filter((th) => th.classList.contains("wallet-push-history__from-1180")).map(text)).toEqual(["Updated", "Skipped", "Errored"]);
    expect(region.querySelectorAll("tbody tr")).toHaveLength(3);
    // Nothing is explained yet, so the heading has no hint.
    expect(region.querySelector("thead .at-hint-label")).toBeNull();
    expect(container.querySelector(".at-loading-hold")).toBeNull();
  });

  it("holds its room for the first 200ms, and says after 8 seconds that it takes longer than usual", () => {
    const { container, rerender } = render(<WalletPushHistorySkeleton held slow={false} />);
    expect(container.querySelector(".at-loading-hold")).not.toBeNull();
    expect(screen.queryByText(SLOW_NOTICE_TEXT)).toBeNull();

    rerender(<WalletPushHistorySkeleton held={false} slow />);
    expect(screen.getByText(SLOW_NOTICE_TEXT)).toBeTruthy();
  });
});
