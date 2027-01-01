import { afterEach, describe, expect, it, vi } from "vitest";
import {
  calendarDateInZone,
  formatAdmissionDisplay,
  formatActorTime,
  formatEventDate,
  formatEventDayMonth,
  formatWalletDatePreview,
  formatWalletDatePreviewShort,
  formatEventDateTime,
  formatEventClockTime,
  formatEventTime,
  formatRelativeMagnitude,
  formatRelativeTime,
  formatRelativeAdmissionDisplay,
  formatUtcDateTime,
  formatUtcPrimaryTime,
  formatWallClockDateTime,
  calendarDateValidationHint,
  localeDateInputPattern,
  isoDateOfParts,
  formatCalendarMonth,
  parseFlexibleCalendarDate,
  utcCalendarDate,
  utcDayEndIso,
  utcDayStartIso,
  zonedDayEndIso,
  zonedDayStartIso,
  utcOffsetLabel,
  zonedTimeLabel,
  truncatedToEventHour,
} from "../../src/utils/event-dates.js";
import { setPreferredLocale } from "../../src/utils/locale-store.js";

describe("formatEventDate with preferred locale", () => {
  afterEach(() => setPreferredLocale(null));

  const ISO = "2026-06-28T12:00:00.000Z";

  it("returns en-GB format when locale set to en-GB", () => {
    setPreferredLocale("en-GB");
    expect(formatEventDate(ISO, "Europe/Warsaw")).toBe("28 Jun 2026");
  });

  it("returns en-US format when locale set to en-US", () => {
    setPreferredLocale("en-US");
    expect(formatEventDate(ISO, "Europe/Warsaw")).toMatch(/Jun 28, 2026/);
  });

  it("returns pl-PL format when locale set to pl-PL", () => {
    setPreferredLocale("pl-PL");
    expect(formatEventDate(ISO, "Europe/Warsaw")).toMatch(/28[.\s]06[.\s]2026|28 cze 2026/);
  });

  it("falls back to browser locale when locale is null", () => {
    setPreferredLocale(null);
    expect(() => formatEventDate(ISO, "UTC")).not.toThrow();
  });

  it("respects event timezone with locale", () => {
    setPreferredLocale("en-GB");
    expect(formatEventDate("2026-06-28T15:00:00.000Z", "Asia/Tokyo")).toBe("29 Jun 2026");
  });
});

describe("formatWalletDatePreview", () => {
  afterEach(() => setPreferredLocale(null));

  it("formats a date en-GB regardless of the admin's own preferred locale", () => {
    setPreferredLocale("de-DE");
    expect(formatWalletDatePreview("2026-06-28")).toBe("28 June 2026");
  });

  it("returns null for an empty date instead of the literal string 'Invalid Date'", () => {
    expect(formatWalletDatePreview("")).toBeNull();
  });
});

describe("formatWalletDatePreviewShort", () => {
  afterEach(() => setPreferredLocale(null));

  it("abbreviates the month to a fixed 3 letters ('Sep', not CLDR en-GB's own 'Sept')", () => {
    setPreferredLocale("de-DE");
    expect(formatWalletDatePreviewShort("2026-09-24")).toBe("24 Sep 2026");
  });

  it("returns null for an empty date instead of the literal string 'Invalid Date'", () => {
    expect(formatWalletDatePreviewShort("")).toBeNull();
  });
});

describe("formatActorTime", () => {
  afterEach(() => setPreferredLocale(null));

  const ISO = "2026-06-28T13:00:00.000Z";

  it("shows the zone the actor was in, with its offset", () => {
    setPreferredLocale("en-GB");
    // An admin who acted from Zurich reads as Zurich time, and one who acted in Bangalore as Bangalore time,
    // whoever looks at the entry and from wherever.
    expect(formatActorTime(ISO, "Europe/Zurich")).toBe("28 Jun 2026, 15:00 UTC+2");
    expect(formatActorTime(ISO, "Asia/Kolkata")).toBe("28 Jun 2026, 18:30 UTC+5:30");
  });

  it("shows UTC when no zone was stored, never the event's zone or the viewer's", () => {
    setPreferredLocale("en-GB");
    for (const none of [null, undefined, ""]) {
      expect(formatActorTime(ISO, none)).toBe("28 Jun 2026, 13:00 UTC");
    }
  });
});

describe("formatEventDateTime and formatUtcDateTime", () => {
  afterEach(() => setPreferredLocale(null));

  it("formatEventDateTime shows event TZ as a locale-independent UTC offset", () => {
    setPreferredLocale("en-GB");
    const result = formatEventDateTime("2026-06-28T13:00:00.000Z", "Europe/Warsaw");
    expect(result).toMatch(/28 Jun 2026/);
    expect(result).toMatch(/15:00/);
    expect(result).toMatch(/UTC\+2/);
  });

  it("formatUtcDateTime always shows UTC regardless of input TZ", () => {
    setPreferredLocale("en-GB");
    const result = formatUtcDateTime("2026-06-28T13:00:00.000Z");
    expect(result).toMatch(/28 Jun 2026/);
    expect(result).toMatch(/13:00/);
    expect(result).toMatch(/UTC/);
  });

  it("formatUtcDateTime is locale-aware (date format, not TZ)", () => {
    setPreferredLocale("pl-PL");
    const result = formatUtcDateTime("2026-06-28T13:00:00.000Z");
    expect(result).toMatch(/UTC/);
    expect(result).toMatch(/28/);
  });

  it("formatUtcDateTime shows UTC label even with null locale (browser default)", () => {
    setPreferredLocale(null);
    const result = formatUtcDateTime("2026-06-28T13:00:00.000Z");
    expect(result).toMatch(/UTC/);
    expect(result).toMatch(/28/);
    expect(result).toMatch(/2026/);
  });

  it("formatEventTime shows time and UTC offset only", () => {
    setPreferredLocale("en-GB");
    const result = formatEventTime("2026-06-28T13:00:00.000Z", "Europe/Warsaw");
    expect(result).not.toMatch(/Jun 2026/);
    expect(result).toMatch(/15:00/);
    expect(result).toMatch(/UTC\+2/);
  });

  it("formatEventClockTime shows the time in the event's zone and no UTC offset", () => {
    setPreferredLocale("en-GB");
    expect(formatEventClockTime("2026-06-28T13:00:00.000Z", "Europe/Warsaw")).toBe("15:00");
    expect(formatEventClockTime("2026-06-28T13:00:00.000Z", "America/New_York")).toBe("09:00");
  });

  it("defaults event date and time formatting to UTC when no event timezone is supplied", () => {
    setPreferredLocale("en-GB");
    expect(formatEventClockTime("2026-06-28T13:00:00.000Z")).toBe("13:00");
    expect(formatEventDateTime("2026-06-28T13:00:00.000Z")).toMatch(/UTC$/);
    expect(formatEventTime("2026-06-28T13:00:00.000Z")).toMatch(/UTC$/);
  });
});

describe("formatUtcPrimaryTime", () => {
  it("trims a UTC ISO instant to the standard 'YYYY-MM-DD HH:MM:SS UTC' form", () => {
    expect(formatUtcPrimaryTime("2026-09-19T12:57:18.482Z")).toBe("2026-09-19 12:57:18 UTC");
  });

  it("does not depend on the preferred locale", () => {
    setPreferredLocale("en-GB");
    try {
      expect(formatUtcPrimaryTime("2026-01-01T00:00:00.000Z")).toBe("2026-01-01 00:00:00 UTC");
    } finally {
      setPreferredLocale(null);
    }
  });
});

describe("timezone offset labels", () => {
  it("uses UTC by default and calculates a DST-aware numeric offset", () => {
    expect(utcOffsetLabel("2026-06-28T13:00:00.000Z")).toBe("UTC");
    expect(utcOffsetLabel("2026-06-28T13:00:00.000Z", "Europe/Warsaw")).toBe("UTC+2");
    expect(utcOffsetLabel("2026-01-28T13:00:00.000Z", "Europe/Warsaw")).toBe("UTC+1");
    expect(utcOffsetLabel("2026-06-28T13:00:00.000Z", "Asia/Kolkata")).toBe("UTC+5:30");
  });

  it("does not throw for an invalid date and keeps the IANA zone visible", () => {
    expect(utcOffsetLabel("not-a-date", "Europe/Warsaw")).toBe("");
    expect(zonedTimeLabel("2026-06-28T13:00:00.000Z")).toBe("(UTC)");
    expect(zonedTimeLabel("2026-06-28T13:00:00.000Z", "Asia/Kolkata")).toBe("(Asia/Kolkata, UTC+5:30)");
    expect(zonedTimeLabel("not-a-date", "Europe/Warsaw")).toBe("(Europe/Warsaw)");
    expect(formatEventDateTime("not-a-date", "Europe/Warsaw")).toBe("Invalid Date");
    expect(formatEventTime("not-a-date", "Europe/Warsaw")).toBe("Invalid Date");
  });
});

describe("formatRelativeTime", () => {
  it("uses stable singular and plural labels at every threshold", () => {
    const dateNow = vi.spyOn(Date, "now").mockReturnValue(new Date("2026-06-28T13:00:00.000Z").getTime());

    expect(formatRelativeTime("2026-06-28T12:59:30.000Z")).toBe("Just now");
    expect(formatRelativeTime("2026-06-28T12:59:00.000Z")).toBe("1 min ago");
    expect(formatRelativeTime("2026-06-28T12:00:00.000Z")).toBe("1 hour ago");
    expect(formatRelativeTime("2026-06-28T10:00:00.000Z")).toBe("3 hours ago");
    expect(formatRelativeTime("2026-06-27T11:00:00.000Z")).toBe("1 day ago");
    expect(formatRelativeTime("2026-06-26T13:00:00.000Z")).toBe("2 days ago");
    expect(formatRelativeTime("2026-05-29T13:00:00.000Z")).toBe("1 month ago");
    expect(formatRelativeTime("2026-04-29T13:00:00.000Z")).toBe("2 months ago");

    dateNow.mockRestore();
  });

  it("returns an empty string for an invalid date instead of NaN months ago", () => {
    expect(formatRelativeTime("not-a-date")).toBe("");
  });

  it("accepts an explicit now instead of always the live clock", () => {
    expect(formatRelativeTime("2026-06-28T12:48:00.000Z", new Date("2026-06-28T13:00:00.000Z"))).toBe(
      "12 min ago",
    );
    expect(formatRelativeTime("2026-06-28T12:48:00.000Z", new Date("2026-06-28T13:00:00.000Z").getTime())).toBe(
      "12 min ago",
    );
  });
});

describe("formatRelativeMagnitude", () => {
  it("returns the bare quantity with no suffix", () => {
    const now = new Date("2026-06-28T13:00:00.000Z");
    expect(formatRelativeMagnitude("2026-06-28T12:48:00.000Z", now)).toBe("12 min");
    expect(formatRelativeMagnitude("2026-06-28T10:00:00.000Z", now)).toBe("3 hours");
    expect(formatRelativeMagnitude("2026-06-26T13:00:00.000Z", now)).toBe("2 days");
    expect(formatRelativeMagnitude("2026-04-29T13:00:00.000Z", now)).toBe("2 months");
  });

  it("returns null under a minute, for an invalid date, or for a future instant", () => {
    const now = new Date("2026-06-28T13:00:00.000Z");
    expect(formatRelativeMagnitude("2026-06-28T12:59:30.000Z", now)).toBeNull();
    expect(formatRelativeMagnitude("not-a-date", now)).toBeNull();
    expect(formatRelativeMagnitude("2026-06-28T13:05:00.000Z", now)).toBeNull();
  });
});

describe("utcDayIso helpers", () => {
  it("utcDayStartIso and utcDayEndIso bound UTC calendar days", () => {
    expect(utcDayStartIso("2026-06-28")).toBe("2026-06-28T00:00:00.000Z");
    expect(utcDayEndIso("2026-06-28")).toBe("2026-06-28T23:59:59.999Z");
  });
});

describe("zonedDayIso helpers (bot review)", () => {
  it("passing through UTC matches the plain utcDay helpers", () => {
    expect(zonedDayStartIso("2026-06-28", "UTC")).toBe(utcDayStartIso("2026-06-28"));
    expect(zonedDayEndIso("2026-06-28", "UTC")).toBe(utcDayEndIso("2026-06-28"));
  });

  it("bounds a calendar day in a UTC-behind zone (America/New_York, EDT -4 in June)", () => {
    expect(zonedDayStartIso("2026-06-15", "America/New_York")).toBe("2026-06-15T04:00:00.000Z");
    expect(zonedDayEndIso("2026-06-15", "America/New_York")).toBe("2026-06-16T03:59:59.999Z");
  });

  it("bounds a calendar day in a UTC-ahead zone (Europe/Warsaw, CEST +2 in June)", () => {
    expect(zonedDayStartIso("2026-06-15", "Europe/Warsaw")).toBe("2026-06-14T22:00:00.000Z");
    expect(zonedDayEndIso("2026-06-15", "Europe/Warsaw")).toBe("2026-06-15T21:59:59.999Z");
  });

  it("uses the zone's own offset at that date, not a fixed one (DST: EST -5 in January)", () => {
    expect(zonedDayStartIso("2026-01-15", "America/New_York")).toBe("2026-01-15T05:00:00.000Z");
  });

  it("resolves a local midnight that a spring-forward DST transition skips over, instead of landing on the previous day (bot review)", () => {
    // Egypt's 2023 DST transition jumped clocks from 00:00 EET straight to 01:00 EEST, so
    // 2023-04-28T00:00:00 local never existed. A one-pass correction returns 2023-04-27T21:00Z
    // (23:00 the previous day locally) - the first instant that actually reads as April 28 is
    // 2023-04-27T22:00Z (01:00, right after the gap).
    expect(zonedDayStartIso("2023-04-28", "Africa/Cairo")).toBe("2023-04-27T22:00:00.000Z");
  });

  it("resolves a wall-clock time that exists but sits right before the same transition, using the correct (pre-transition) offset", () => {
    // 2023-04-27T23:59:59.999 local isn't itself skipped (unlike the gap above), but a naive
    // single-pass correction reads it against the *post*-transition offset anyway (the naive
    // UTC guess for these digits already falls after the actual transition instant), landing an
    // hour early at 2023-04-27T20:59:59.999Z instead of 21:59:59.999Z.
    expect(zonedDayEndIso("2023-04-27", "Africa/Cairo")).toBe("2023-04-27T21:59:59.999Z");
  });
});

describe("parseFlexibleCalendarDate", () => {
  afterEach(() => setPreferredLocale(null));

  it("parses ISO dates", () => {
    expect(parseFlexibleCalendarDate("2026-07-15")).toBe("2026-07-15");
  });

  it("parses day-first dates for pl-PL locale", () => {
    setPreferredLocale("pl-PL");
    expect(parseFlexibleCalendarDate("15.07.2026")).toBe("2026-07-15");
  });

  it("parses month-first dates for en-US locale", () => {
    setPreferredLocale("en-US");
    expect(parseFlexibleCalendarDate("07/15/2026")).toBe("2026-07-15");
  });

  it("parses year-first dates for ja-JP locale", () => {
    setPreferredLocale("ja-JP");
    expect(parseFlexibleCalendarDate("2026/07/08")).toBe("2026-07-08");
  });

  it("parses year-first input as ISO order in day-first locales", () => {
    setPreferredLocale("pl-PL");
    expect(parseFlexibleCalendarDate("2026.3.15")).toBe("2026-03-15");
    expect(parseFlexibleCalendarDate("2026/3/15")).toBe("2026-03-15");
    expect(parseFlexibleCalendarDate("2026.07.15")).toBe("2026-07-15");
    expect(parseFlexibleCalendarDate("2026.3.7")).toBe("2026-03-07");
    expect(parseFlexibleCalendarDate("2026/3/7")).toBe("2026-03-07");
  });

  it("parses year-first input as ISO order in de-DE locale", () => {
    setPreferredLocale("de-DE");
    expect(parseFlexibleCalendarDate("2026.3.15")).toBe("2026-03-15");
    expect(parseFlexibleCalendarDate("2026-3-7")).toBe("2026-03-07");
  });

  it("rejects invalid calendar dates", () => {
    expect(parseFlexibleCalendarDate("2026-02-30")).toBeNull();
  });

  it("rejects chunks with non-numeric suffixes", () => {
    setPreferredLocale("pl-PL");
    expect(parseFlexibleCalendarDate("15a.07.2026")).toBeNull();
  });

  it("parses day-first when day is greater than 12", () => {
    setPreferredLocale("pl-PL");
    expect(parseFlexibleCalendarDate("15.01.2026")).toBe("2026-01-15");
  });

  it("rejects day and month values above 31", () => {
    setPreferredLocale("pl-PL");
    expect(parseFlexibleCalendarDate("32.32.2026")).toBeNull();
  });

  it("rejects year in the middle", () => {
    setPreferredLocale("en-US");
    expect(parseFlexibleCalendarDate("07/2026/15")).toBeNull();
  });
});

describe("localeDateInputPattern", () => {
  afterEach(() => setPreferredLocale(null));

  it("drops trailing locale punctuation for ko-KR", () => {
    setPreferredLocale("ko-KR");
    expect(localeDateInputPattern()).toBe("yyyy.mm.dd");
  });

  it("uses slashes for year-first ja-JP", () => {
    setPreferredLocale("ja-JP");
    expect(localeDateInputPattern()).toBe("yyyy/mm/dd");
  });
});

describe("calendarDateValidationHint", () => {
  it("omits hyphenated ISO hint for year-first patterns", () => {
    expect(calendarDateValidationHint("yyyy/mm/dd")).toBe("yyyy/mm/dd");
  });

  it("keeps ISO hint for day-first and month-first patterns", () => {
    expect(calendarDateValidationHint("dd.mm.yyyy")).toBe("dd.mm.yyyy or yyyy-mm-dd");
    expect(calendarDateValidationHint("mm/dd/yyyy")).toBe("mm/dd/yyyy or yyyy-mm-dd");
  });
});

describe("calendarDateInZone", () => {
  it("returns the calendar day in the given timezone", () => {
    // 23:30 UTC on 31 Jul is already 1 Aug in Warsaw (UTC+2 in summer).
    expect(calendarDateInZone("2026-07-31T23:30:00.000Z", "Europe/Warsaw")).toBe("2026-08-01");
    expect(calendarDateInZone("2026-07-31T23:30:00.000Z", "UTC")).toBe("2026-07-31");
  });
});

describe("formatAdmissionDisplay (#359)", () => {
  afterEach(() => setPreferredLocale(null));

  // Event.date is date-only stored as UTC noon.
  const EVENT_DATE = "2026-07-31T12:00:00.000Z";

  it("shows time only when admission is on the event calendar day", () => {
    setPreferredLocale("en-GB");
    const out = formatAdmissionDisplay("2026-07-31T07:44:00.000Z", EVENT_DATE, "Europe/Warsaw");
    expect(out).toMatch(/09:44/);
    expect(out).not.toMatch(/Jul|31/);
  });

  it("shows date and time for a test scan weeks before the event", () => {
    setPreferredLocale("en-GB");
    const out = formatAdmissionDisplay("2026-07-07T07:44:00.000Z", EVENT_DATE, "Europe/Warsaw");
    expect(out).toMatch(/07 Jul 2026/);
    expect(out).toMatch(/09:44/);
  });

  it("compares in the event timezone across midnight", () => {
    setPreferredLocale("en-GB");
    // 22:30 UTC on 30 Jul is 00:30 on 31 Jul in Warsaw — the event day.
    const out = formatAdmissionDisplay("2026-07-30T22:30:00.000Z", EVENT_DATE, "Europe/Warsaw");
    expect(out).not.toMatch(/Jul/);
  });

  it("falls back to date and time when the event date is unknown", () => {
    setPreferredLocale("en-GB");
    const out = formatAdmissionDisplay("2026-07-31T07:44:00.000Z", null, "Europe/Warsaw");
    expect(out).toMatch(/31 Jul 2026/);
  });

  it("defaults to UTC when no timezone is given", () => {
    setPreferredLocale("en-GB");
    // 07:44 UTC on the event day, no timezone passed — compares against UTC.
    const out = formatAdmissionDisplay("2026-07-31T07:44:00.000Z", EVENT_DATE);
    expect(out).toMatch(/07:44/);
    expect(out).toMatch(/UTC/);
  });
});

describe("formatRelativeAdmissionDisplay (#434 review)", () => {
  afterEach(() => {
    setPreferredLocale(null);
    vi.useRealTimers();
  });

  const EVENT_DATE = "2026-07-31T12:00:00.000Z";

  it('shows "Today HH:MM" for an admission on the current calendar day', () => {
    setPreferredLocale("en-GB");
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-31T20:00:00.000Z"));
    const out = formatRelativeAdmissionDisplay("2026-07-31T07:44:00.000Z", EVENT_DATE, "Europe/Warsaw");
    expect(out).toMatch(/^Today 09:44/);
  });

  it('shows "Yesterday HH:MM" for an admission on the previous calendar day', () => {
    setPreferredLocale("en-GB");
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-31T20:00:00.000Z"));
    const out = formatRelativeAdmissionDisplay("2026-07-30T07:44:00.000Z", EVENT_DATE, "Europe/Warsaw");
    expect(out).toMatch(/^Yesterday 09:44/);
  });

  it("falls back to formatAdmissionDisplay for anything older than yesterday", () => {
    setPreferredLocale("en-GB");
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-31T20:00:00.000Z"));
    const out = formatRelativeAdmissionDisplay("2026-07-07T07:44:00.000Z", EVENT_DATE, "Europe/Warsaw");
    expect(out).toMatch(/07 Jul 2026/);
  });

  it('still resolves "Yesterday" correctly right after a spring-forward DST transition (review finding)', () => {
    // America/New_York spring-forward 2026: clocks jump 02:00 -> 03:00 local
    // on 8 Mar (a 23-hour day). "now" is 00:30 local on 9 Mar (04:30Z, already
    // EDT); a fixed 24h/86_400_000ms subtraction from "now" lands at 04:30Z on
    // 8 Mar, which is still EST (before the 07:00Z transition instant) — that
    // resolves to 23:30 local on 7 Mar, i.e. two days back, not yesterday.
    setPreferredLocale("en-GB");
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-09T04:30:00.000Z"));
    // Admission at 11:00 EDT on the transition day itself (8 Mar).
    const out = formatRelativeAdmissionDisplay(
      "2026-03-08T15:00:00.000Z",
      null,
      "America/New_York",
    );
    expect(out).toMatch(/^Yesterday 11:00/);
  });
});

describe("truncatedToEventHour", () => {
  it("cuts an instant to the start of its hour in the event's zone", () => {
    expect(truncatedToEventHour("2026-06-28T13:37:21.123Z", "Europe/Warsaw")).toBe("2026-06-28T13:00:00.000Z");
    expect(truncatedToEventHour("2026-06-28T13:37:21.123Z", "America/New_York")).toBe("2026-06-28T13:00:00.000Z");
    expect(truncatedToEventHour("2026-06-28T13:37:21.123Z", "UTC")).toBe("2026-06-28T13:00:00.000Z");
  });

  it("leaves an instant that is on the hour as it is", () => {
    expect(truncatedToEventHour("2026-06-28T13:00:00.000Z", "Europe/Warsaw")).toBe("2026-06-28T13:00:00.000Z");
  });

  it("cuts to the zone's own hour when the zone is not on a whole hour from UTC", () => {
    // 16:07 in India and 16:22 in Nepal: the hour that started at 16:00 on their clocks.
    expect(truncatedToEventHour("2026-06-28T10:37:21.123Z", "Asia/Kolkata")).toBe("2026-06-28T10:30:00.000Z");
    expect(truncatedToEventHour("2026-06-28T10:37:21.123Z", "Asia/Kathmandu")).toBe("2026-06-28T10:15:00.000Z");
  });

  it("keeps the two passes of the repeated hour apart when the clocks go back", () => {
    // Warsaw, 25 Oct 2026: 02:30 happens twice, at 00:30Z (summer time) and at 01:30Z (winter time).
    expect(truncatedToEventHour("2026-10-25T00:30:45.000Z", "Europe/Warsaw")).toBe("2026-10-25T00:00:00.000Z");
    expect(truncatedToEventHour("2026-10-25T01:30:45.000Z", "Europe/Warsaw")).toBe("2026-10-25T01:00:00.000Z");
  });

  it("works before 1970, where the milliseconds count backwards", () => {
    expect(truncatedToEventHour("1969-12-31T23:59:59.250Z", "UTC")).toBe("1969-12-31T23:00:00.000Z");
  });
});

describe("formatWallClockDateTime", () => {
  afterEach(() => setPreferredLocale(null));

  it("formats the digits of a date and time answer in the account's date format, naming the zone it is read in", () => {
    setPreferredLocale("en-GB");
    expect(formatWallClockDateTime("2026-11-04T10:30", "Europe/Warsaw")).toBe("04 Nov 2026, 10:30 (Europe/Warsaw)");
    expect(formatWallClockDateTime("2026-11-04T22:05", "America/New_York")).toBe("04 Nov 2026, 22:05 (America/New_York)");
    expect(formatWallClockDateTime("2026-11-04T00:00", "UTC")).toBe("04 Nov 2026, 00:00 (UTC)");
    setPreferredLocale("en-US");
    expect(formatWallClockDateTime("2026-11-04T10:30", "Europe/Warsaw")).toBe("Nov 04, 2026, 10:30 AM (Europe/Warsaw)");
  });

  it("converts nothing, so a time on either side of a clock change reads as written, whatever the zone", () => {
    setPreferredLocale("en-GB");
    // 02:30 on 8 March 2026 does not exist on a New York clock (it jumped from 02:00 to 03:00): the digits are still shown as given.
    expect(formatWallClockDateTime("2026-03-08T02:30", "America/New_York")).toBe("08 Mar 2026, 02:30 (America/New_York)");
    expect(formatWallClockDateTime("2026-10-25T02:30", "Europe/Warsaw")).toBe("25 Oct 2026, 02:30 (Europe/Warsaw)");
  });

  it("leaves the zone out when it is not known", () => {
    setPreferredLocale("en-GB");
    expect(formatWallClockDateTime("2026-11-04T10:30")).toBe("04 Nov 2026, 10:30");
  });

  it("returns a value that is not a date and time as it came", () => {
    expect(formatWallClockDateTime("next week", "Europe/Warsaw")).toBe("next week");
    expect(formatWallClockDateTime("2026-11-04", "Europe/Warsaw")).toBe("2026-11-04");
    expect(formatWallClockDateTime("2026-11-04T10:30:00Z", "Europe/Warsaw")).toBe("2026-11-04T10:30:00Z");
    expect(formatWallClockDateTime("", "Europe/Warsaw")).toBe("");
  });

  it("reads a year before 100 as that year, not as 19xx", () => {
    setPreferredLocale("en-GB");
    expect(formatWallClockDateTime("0050-01-02T03:04", "UTC")).toContain("50");
    expect(formatWallClockDateTime("0050-01-02T03:04", "UTC")).not.toContain("1950");
  });
});

describe("early years, which Date.UTC would read as 19xx", () => {
  it("utcCalendarDate keeps the year as written, and the calendar of that year", () => {
    expect(utcCalendarDate(50, 2, 1).getUTCFullYear()).toBe(50);
    // The weekday of 1 March 0050 is the one of the proleptic Gregorian calendar, which an ISO string with a four digit year reads as.
    expect(utcCalendarDate(50, 2, 1).getUTCDay()).toBe(new Date("0050-03-01T00:00:00.000Z").getUTCDay());
    expect(utcCalendarDate(50, 2, 0).getUTCDate()).toBe(28);
    expect(utcCalendarDate(2028, 2, 0).getUTCDate()).toBe(29);
    expect(utcCalendarDate(2028, 2, 0).getUTCMonth()).toBe(1);
  });

  it("isoDateOfParts writes the year with four digits, and the month and the day with two", () => {
    expect(isoDateOfParts(1, 1, 1)).toBe("0001-01-01");
    expect(isoDateOfParts(50, 3, 9)).toBe("0050-03-09");
    expect(isoDateOfParts(999, 12, 31)).toBe("0999-12-31");
    expect(isoDateOfParts(2026, 7, 5)).toBe("2026-07-05");
  });

  it("parseFlexibleCalendarDate keeps a typed early year as four digits, and counts its days as that year does", () => {
    expect(parseFlexibleCalendarDate("0001-01-01")).toBe("0001-01-01");
    expect(parseFlexibleCalendarDate("0050-03-15")).toBe("0050-03-15");
    expect(parseFlexibleCalendarDate("0099-12-31")).toBe("0099-12-31");
    expect(parseFlexibleCalendarDate("0400-02-29")).toBe("0400-02-29");
    expect(parseFlexibleCalendarDate("0100-02-29")).toBeNull();
    expect(parseFlexibleCalendarDate("0050-02-29")).toBeNull();
  });

  it("formatCalendarMonth heads the month of an early year with that year, not with 19xx", () => {
    setPreferredLocale("en-GB");
    expect(formatCalendarMonth(50, 3)).toContain("50");
    expect(formatCalendarMonth(50, 3)).not.toContain("1950");
    setPreferredLocale(null);
  });
});

describe("formatEventDayMonth", () => {
  afterEach(() => setPreferredLocale(null));

  it("writes the day and the month in the zone of the event, and in UTC when the zone is not known", () => {
    setPreferredLocale("en-GB");
    const nearMidnight = "2026-06-28T23:30:00.000Z";

    expect(formatEventDayMonth(nearMidnight, "Europe/Warsaw")).toBe("29 Jun");
    expect(formatEventDayMonth(nearMidnight)).toBe("28 Jun");
  });
});
