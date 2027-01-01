// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { UsersListSkeleton, UsersStatsSkeleton } from "../../../src/pages/users/UsersListSkeleton.js";
import { SLOW_NOTICE_TEXT } from "../../../src/utils/loading-timing.js";

afterEach(cleanup);

const COLUMNS = [{ label: "User" }, { label: "Device", className: "sessions-col-tablet-hide" }, { label: <span className="sr-only">Action</span> }];

describe("UsersListSkeleton", () => {
  const draw = (props: Partial<Parameters<typeof UsersListSkeleton>[0]> = {}) =>
    render(<UsersListSkeleton label="Loading users" held={false} slow={false} columns={COLUMNS} tableClass="users-table--staff" rows={5} rowHeight={40} {...props} />);

  it("is a status region named after what is loading, whose shapes are hidden from assistive tech", () => {
    const { container } = draw();
    const region = screen.getByRole("status", { name: "Loading users" });
    expect(region.className).not.toContain("at-loading-hold");
    expect(container.querySelector(".item-table.users-table")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("holds its room without painting until the 200ms have passed", () => {
    draw({ held: true });
    expect(screen.getByLabelText("Loading users").className).toContain("at-loading-hold");
  });

  it("keeps the real column headings, with their own classes, and one bar per row at the given height", () => {
    const { container } = draw();
    expect([...container.querySelectorAll("th")].map((th) => th.textContent)).toEqual(["User", "Device", "Action"]);
    expect(container.querySelector("th.sessions-col-tablet-hide")?.textContent).toBe("Device");
    const rows = [...container.querySelectorAll<HTMLElement>("tbody td .at-skeleton")];
    expect(rows).toHaveLength(5);
    expect(rows.every((bar) => bar.style.height === "40px")).toBe(true);
    expect(container.querySelector("tbody td")?.getAttribute("colspan")).toBe("3");
  });

  it("draws the list in the shared box that scrolls sideways, with the same column classes", () => {
    const { container } = draw({ tableClass: "users-table--staff" });
    const box = container.querySelector(".item-table.users-table.users-table--staff");
    expect(box?.getAttribute("aria-hidden")).toBe("true");
    expect(box?.querySelector(":scope > .attendees-table-wrap > table.table")).toBeTruthy();
    expect(box?.querySelector(".attendees-table-wrap.scroll-table")).toBeTruthy();
    expect(container.querySelector(".users-page__cards")).toBeNull();
  });

  it("says it is taking longer than usual after 8 seconds", () => {
    draw({ slow: true });
    expect(screen.getByLabelText("Loading users").textContent).toContain(SLOW_NOTICE_TEXT);
  });
});

describe("UsersStatsSkeleton", () => {
  it("is four tiles in the KPI grid, hidden from assistive tech, and held for 200ms like the list", () => {
    const { container, rerender } = render(<UsersStatsSkeleton held />);
    const grid = container.querySelector(".users-page__stats") as HTMLElement;
    expect(grid.getAttribute("aria-hidden")).toBe("true");
    expect(grid.className).toContain("at-loading-hold");
    expect(grid.querySelectorAll(".stat-tile-card")).toHaveLength(4);
    // The icon square is the real 44px, so the tile is as tall as a real one.
    expect((grid.querySelector(".stat-tile > .at-skeleton") as HTMLElement).style.height).toBe("44px");
    rerender(<UsersStatsSkeleton held={false} />);
    expect(container.querySelector(".users-page__stats")?.className).not.toContain("at-loading-hold");
  });
});
