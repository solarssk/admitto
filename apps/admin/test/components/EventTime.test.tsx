// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EventTime, otherClocks } from "../../src/components/EventTime.js";
import { formatEventDateTime, formatUtcDateTime, formatZonedClockTime } from "../../src/utils/event-dates.js";

// The zone the viewer's browser reports. Nothing in a time on an event screen may depend on it.
let mockViewerZone = "Europe/Warsaw";
vi.mock("../../src/utils/event-dates.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/utils/event-dates.js")>();
  return { ...actual, getBrowserTimeZone: () => mockViewerZone };
});

const ISO = "2026-11-24T06:57:00.000Z";

afterEach(() => {
  cleanup();
  mockViewerZone = "Europe/Warsaw";
});

describe("EventTime", () => {
  it("reads on the clock of the event, with its offset, and keeps the zone quiet in an element of its own", () => {
    const { container } = render(<EventTime iso={ISO} eventZone="Europe/Warsaw" />);

    const time = container.querySelector("time")!;
    expect(time.getAttribute("datetime")).toBe(ISO);
    expect(time.textContent).toBe(formatEventDateTime(ISO, "Europe/Warsaw"));
    expect(time.textContent).toMatch(/ UTC\+1$/);
    expect(time.querySelector(".time-stack__zone")?.textContent).toBe(" UTC+1");
  });

  it("is the same text whatever zone the viewer's browser reports", () => {
    mockViewerZone = "Pacific/Auckland";
    const first = render(<EventTime iso={ISO} eventZone="Europe/Warsaw" actor={{ zone: "Asia/Tokyo", label: "Guest's zone" }} />);
    const inAuckland = first.container.querySelector("time")!.outerHTML;
    first.unmount();

    mockViewerZone = "America/Los_Angeles";
    const second = render(<EventTime iso={ISO} eventZone="Europe/Warsaw" actor={{ zone: "Asia/Tokyo", label: "Guest's zone" }} />);

    expect(second.container.querySelector("time")!.outerHTML).toBe(inAuckland);
  });

  it("keeps the class of a time that has a look of its own where it stands, beside its own", () => {
    const { container } = render(<EventTime iso={ISO} eventZone="UTC" className="at-tl-time" />);

    expect(container.querySelector("time")!.className).toBe("event-time at-tl-time");
    expect(render(<EventTime iso={ISO} eventZone="UTC" />).container.querySelector("time")!.className).toBe("event-time");
  });

  it("names UTC and the clock of whoever acted in the tooltip, one to a line", () => {
    const { container } = render(<EventTime iso={ISO} eventZone="Europe/Warsaw" actor={{ zone: "America/New_York", label: "Guest's zone" }} />);

    expect(container.querySelector("time")!.getAttribute("title")).toBe(
      `${formatUtcDateTime(ISO)}\nGuest's zone: ${formatZonedClockTime(ISO, "America/New_York")}`,
    );
  });
});

describe("otherClocks", () => {
  it("names only UTC when no zone of the actor was stored", () => {
    expect(otherClocks(ISO, "Europe/Warsaw")).toBe(formatUtcDateTime(ISO));
    expect(otherClocks(ISO, "Europe/Warsaw", { zone: null, label: "Guest's zone" })).toBe(formatUtcDateTime(ISO));
    expect(otherClocks(ISO, "Europe/Warsaw", { zone: undefined, label: "Guest's zone" })).toBe(formatUtcDateTime(ISO));
  });

  it("does not repeat a clock that the time already reads on", () => {
    // The actor sat in the zone of the event: there is nothing to add to UTC.
    expect(otherClocks(ISO, "Europe/Warsaw", { zone: "Europe/Warsaw", label: "Guest's zone" })).toBe(formatUtcDateTime(ISO));
    // The actor's zone is UTC: the UTC line says it.
    expect(otherClocks(ISO, "Europe/Warsaw", { zone: "UTC", label: "Guest's zone" })).toBe(formatUtcDateTime(ISO));
  });

  it("has no tooltip when the event is in UTC and nothing else is known", () => {
    expect(otherClocks(ISO, "UTC")).toBeUndefined();
    expect(otherClocks(ISO, "UTC", { zone: "UTC", label: "Guest's zone" })).toBeUndefined();
  });

  it("leaves out the UTC line for an event in UTC, and keeps the clock of the actor", () => {
    expect(otherClocks(ISO, "UTC", { zone: "Asia/Tokyo", label: "Author's zone" })).toBe(`Author's zone: ${formatZonedClockTime(ISO, "Asia/Tokyo")}`);
  });
});
