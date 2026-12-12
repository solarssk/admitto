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
    const { container } = render(<WalletPushHistoryRows rows={ROWS} isDesktop />);

    const table = container.querySelector(".item-table.wallet-push-history-box > .attendees-table-wrap > table.table");
    expect(table).toBeTruthy();
    expect(container.querySelector(".wallet-push-history-table-wrap")).toBeNull();
    expect(table!.querySelectorAll("tbody tr")).toHaveLength(3);
    // The hint of the first heading says whose clock the second line of a time is.
    const date = table!.querySelector("thead th");
    expect(date?.textContent).toContain("Date");
    expect(date?.querySelector(".at-hint-label .ti-info-circle")).toBeTruthy();
  });

  it("keeps the columns in the order their widths are written for, with the three counts the ones a narrower screen folds", () => {
    const { container } = render(<WalletPushHistoryRows rows={ROWS} isDesktop />);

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
    const { container } = render(<WalletPushHistoryRows rows={ROWS} isDesktop />);

    const lines = [...container.querySelectorAll(".wallet-push-history__below-1180")];
    expect(lines.map(text)).toEqual(["3 updated · 1 skipped · 0 errored", "0 updated · 0 skipped · 2 errored", "1204 updated · 12 skipped · 0 errored"]);
    for (const [index, line] of lines.entries()) expect(line.parentElement).toBe(container.querySelectorAll("tbody tr")[index]!.children[2]);
    // The scope is the text of its cell; the cells of the counts hold the bare numbers.
    expect(screen.getByText("3 attendees")).toBeTruthy();
    expect(screen.getByText("Whole event · location update")).toBeTruthy();
    expect(screen.getByText("—")).toBeTruthy();
  });

  it("gives a failed push the reason under its badge, and a push that succeeded none", () => {
    const { container } = render(<WalletPushHistoryRows rows={ROWS} isDesktop />);

    const reasons = [...container.querySelectorAll("tbody tr")].map((row) => text(row.querySelector(".wallet-push-history__error")));
    expect(reasons).toEqual([null, "The wallet provider did not answer in time.", null]);
    expect(within(container.querySelectorAll("tbody tr")[1] as HTMLElement).getByText("Failed")).toBeTruthy();
  });

  it("shows the time in UTC with the clock of whoever triggered the push under it, when it is known", () => {
    const { container } = render(<WalletPushHistoryRows rows={ROWS} isDesktop />);

    const rows = [...container.querySelectorAll("tbody tr")];
    expect(rows[0]!.querySelector(".time-stack__utc")?.textContent).toMatch(/10:00.* UTC$/);
    expect(rows[0]!.querySelector(".time-stack__local")).toBeTruthy();
    expect(rows[1]!.querySelector(".time-stack__local")).toBeNull();
  });
});

describe("the Wallet push history cards", () => {
  it("draw one card for each push, with the counts as a line and no table, no folded line and no box", () => {
    const { container } = render(<WalletPushHistoryRows rows={ROWS} isDesktop={false} />);

    expect(container.querySelector("table")).toBeNull();
    expect(container.querySelector(".wallet-push-history-box")).toBeNull();
    expect(container.querySelector(".wallet-push-history__below-1180")).toBeNull();
    const cards = [...container.querySelectorAll(".wallet-push-history__cards > li")];
    expect(cards).toHaveLength(3);
    expect(cards.map((card) => text(card.querySelector(".wallet-push-history__item-counts")))).toEqual([
      "3 updated · 1 skipped · 0 errored",
      "0 updated · 0 skipped · 2 errored",
      "1204 updated · 12 skipped · 0 errored",
    ]);
    expect(cards.map((card) => text(card.querySelector(".wallet-push-history__item-scope")))).toEqual(["3 attendees", "Whole event · location update", "—"]);
    expect(text(cards[1]!.querySelector(".wallet-push-history__error"))).toBe("The wallet provider did not answer in time.");
    expect(cards[0]!.querySelector(".time-stack__local")).toBeTruthy();
  });
});

describe("the Wallet push history placeholder", () => {
  it("is the same box with the same headings, three bars as tall as a row, in a status region named after what is loading", () => {
    const { container } = render(<WalletPushHistorySkeleton held={false} slow={false} desktop />);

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
    const { container, rerender } = render(<WalletPushHistorySkeleton held slow={false} desktop />);
    expect(container.querySelector(".at-loading-hold")).not.toBeNull();
    expect(screen.queryByText(SLOW_NOTICE_TEXT)).toBeNull();

    rerender(<WalletPushHistorySkeleton held={false} slow desktop />);
    expect(screen.getByText(SLOW_NOTICE_TEXT)).toBeTruthy();
  });

  it("is three cards where the real list is cards", () => {
    const { container } = render(<WalletPushHistorySkeleton held={false} slow={false} desktop={false} />);

    expect(container.querySelector("table")).toBeNull();
    expect(container.querySelectorAll(".wallet-push-history__cards > li")).toHaveLength(3);
  });
});
