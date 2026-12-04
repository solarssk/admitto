// @vitest-environment jsdom
import { setPreferredLocale } from "../../src/utils/locale-store.js";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AttendeesTable } from "../../src/attendees/AttendeesTable.js";
import type { AttendeeRowDto, TicketTypeDto } from "../../src/api/types.js";

const row: AttendeeRowDto = {
  id: "att-1",
  name: "Jane Doe",
  email: "jane@example.com",
  company: "Acme Industries",
  department: "Finance",
  ticket_type: "vip",
  status: "registered",
  check_in_status: "not_admitted",
  admitted_at: null,
  updated_at: "2026-06-01T10:00:00.000Z",
  last_mail_status: "sent",
  rsvp_status: "confirmed",
  has_issued_items: false,
  wallet_status: null,
};

const vip: TicketTypeDto = {
  id: "tt-1",
  key: "vip",
  label: "VIP guest",
  color: "purple",
  sort_order: 1,
  attendee_count: 1,
  created_at: "2026-06-01T10:00:00.000Z",
};

const props = {
  total: 1,
  page: 1,
  pageSize: 25,
  loading: false,
  hasLoadedOnce: true,
  isUnfilteredEmpty: false,
  searchInput: "",
  statusFilter: "all" as const,
  ticketTypeFilter: [],
  rsvpStatusFilter: [],
  mailStatusFilter: [],
  availableTypes: [] as string[],
  ticketTypes: [vip],
  onSearchChange: vi.fn(),
  onStatusFilterChange: vi.fn(),
  onTicketTypeFilterChange: vi.fn(),
  onRsvpStatusFilterChange: vi.fn(),
  onMailStatusFilterChange: vi.fn(),
  customFieldSelectValues: {},
  onCustomFieldSelectChange: vi.fn(),
  customFieldTextInputs: {},
  onCustomFieldTextInputChange: vi.fn(),
  sortBy: "name" as const,
  sortDir: "asc" as const,
  onSortChange: vi.fn(),
  onViewAttendee: vi.fn(),
  onPageChange: vi.fn(),
  onPageSizeChange: vi.fn(),
  selectedIds: new Set<string>(),
  onToggleRow: vi.fn(),
  onToggleSelectAll: vi.fn(),
  onClearSelection: vi.fn(),
  onBulkSendTickets: vi.fn(),
  bulkSendBusy: false,
  canBulkSend: true,
  eventTimezone: "UTC",
  eventId: "evt-1",
  event: { archived_at: null as string | null },
  walletPlatforms: { apple: true, google: true, samsung: false, any: true },
  walletConfigured: true,
  items: [row],
};

/** A screen of a width: every `(min-width: Npx)` query answers for it, as the browser would. */
function screenOf(width: number) {
  vi.stubGlobal("matchMedia", (query: string) => {
    const min = Number(/min-width: (\d+)px/.exec(query)?.[1] ?? 0);
    return {
      matches: width >= min,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the Attendees list table", () => {
  it("is the boxed table of the other lists, with its columns in order and a name for the icons column", () => {
    screenOf(1440);
    const { container } = render(<AttendeesTable {...props} />);
    const table = screen.getByRole("table", { name: "Attendees" });
    expect(container.querySelector(".item-table.attendees-list__box .attendees-table-wrap")).toBeTruthy();
    const heads = within(table)
      .getAllByRole("columnheader")
      .map((th) => th.textContent?.trim());
    // Select all (a checkbox, no text), Attendee, Company, Ticket, Pass status, Attendance, Mail, the icons, Check-in.
    expect(heads).toEqual(["", "Attendee", "Company", "Ticket", "Pass status", "Attendance", "Mail", "WalletMail and wallet", "Check-in"]);
  });

  it("marks what a narrow screen folds: Mail below 1440px and Company below 1180px, in the heading and in every row", () => {
    screenOf(1440);
    render(<AttendeesTable {...props} />);
    const table = screen.getByRole("table", { name: "Attendees" });
    const folded = (name: string) => [...table.querySelectorAll(`.${name}`)].map((cell) => cell.tagName);
    expect(folded("attendees-list__from-1440")).toEqual(["TH", "TD"]);
    expect(folded("attendees-list__from-1180")).toEqual(["TH", "TD"]);
  });

  it("shows the last mail twice, as the badge and as the icon of the icons column, and the icon says it in words", () => {
    screenOf(1440);
    render(<AttendeesTable {...props} />);
    const table = within(screen.getByRole("table", { name: "Attendees" }));
    expect(table.getByText("Sent")).toBeTruthy();
    expect(table.getByRole("img", { name: "Mail: Sent" })).toBeTruthy();
    cleanup();
    render(<AttendeesTable {...props} items={[{ ...row, last_mail_status: null }]} />);
    expect(screen.getByRole("img", { name: "Mail: Not sent" })).toBeTruthy();
  });

  it("shows one wallet icon for all the providers, beside the mail icon, in the one cell, with each provider in its name and its tooltip", () => {
    screenOf(1440);
    render(<AttendeesTable {...props} />);
    const table = screen.getByRole("table", { name: "Attendees" });
    const cell = table.querySelector(".attendees-list__delivery-cell") as HTMLElement;
    expect(within(cell).getByRole("img", { name: "Mail: Sent" })).toBeTruthy();
    const wallet = within(cell).getByRole("img", { name: /Wallet/ });
    expect(wallet.getAttribute("aria-label")).toBe("Wallets: Apple Wallet: Not added, Google Wallet: Not added");
    expect(wallet.className).not.toContain("--active");
    expect(within(table).getAllByRole("img", { name: /Wallet/ })).toHaveLength(1);
    // The tooltip lists the providers one to a line, not as one sentence.
    fireEvent.mouseEnter(wallet.parentElement as HTMLElement);
    expect(screen.getByRole("tooltip").textContent).toBe("Apple: Not added\nGoogle: Not added");
  });

  it("colours the one wallet icon when any provider has the pass, and names each provider", () => {
    screenOf(1100);
    const wallet_status = {
      apple_active_registrations: 1,
      apple_inactive_registrations: 0,
      google_active_registrations: 0,
      google_inactive_registrations: 1,
      samsung_active_registrations: 0,
      samsung_inactive_registrations: 0,
      provider_removed_at: null,
    };
    render(<AttendeesTable {...props} items={[{ ...row, wallet_status }]} />);
    const icon = screen.getByRole("img", { name: /Wallets:/ });
    expect(icon.className).toContain("attendees-table-v2__wallet-icon--active");
    expect(icon.getAttribute("aria-label")).toBe("Wallets: Apple Wallet: Registered, Google Wallet: Unregistered");
  });

  it("gives the ticket type as a badge and as an icon with the same name, and the badge a title for when it is cut", () => {
    screenOf(1440);
    render(<AttendeesTable {...props} />);
    const table = within(screen.getByRole("table", { name: "Attendees" }));
    expect(table.getByText("VIP guest").closest(".attendees-list__ticket-badge")?.getAttribute("title")).toBe("VIP guest");
    expect(table.getByRole("img", { name: "VIP guest" })).toBeTruthy();
    cleanup();
    render(<AttendeesTable {...props} items={[{ ...row, ticket_type: "legacy-key" }]} />);
    expect(screen.getByRole("img", { name: "legacy-key" })).toBeTruthy();
    cleanup();
    render(<AttendeesTable {...props} items={[{ ...row, ticket_type: null }]} />);
    expect(screen.getByRole("img", { name: "No ticket type" })).toBeTruthy();
  });

  it("draws the icon of a ticket type whose colour the palette does not know in grey, as the badge does", () => {
    screenOf(1440);
    const odd = { ...vip, color: "magenta" } as unknown as TicketTypeDto;
    render(<AttendeesTable {...props} ticketTypes={[odd]} />);
    const icon = screen.getByRole("img", { name: "VIP guest" });
    expect(icon.getAttribute("style")).toContain("--at-gray-600");
  });

  it("puts the company and its department in one title, for the one-line form", () => {
    screenOf(1440);
    render(<AttendeesTable {...props} />);
    expect(screen.getByTitle("Acme Industries · Finance")).toBeTruthy();
    cleanup();
    // A cut company name is whole in the title even with no department; nothing to show for none at all.
    render(<AttendeesTable {...props} items={[{ ...row, department: null }]} />);
    expect(screen.getByTitle("Acme Industries")).toBeTruthy();
    cleanup();
    const { container } = render(<AttendeesTable {...props} items={[{ ...row, company: null, department: null }]} />);
    expect(container.querySelector(".attendees-table-v2__company")?.getAttribute("title")).toBeNull();
  });

  it("keeps the icons column for the mail icon when the event has no wallet, and hides it beside the Mail column", () => {
    screenOf(1440);
    render(<AttendeesTable {...props} walletPlatforms={{ apple: false, google: false, samsung: false, any: false }} />);
    const table = screen.getByRole("table", { name: "Attendees" });
    const heads = within(table).getAllByRole("columnheader");
    expect(heads[7]?.textContent).toBe("Mail");
    expect(heads[7]?.classList.contains("attendees-list__delivery--mail-only")).toBe(true);
    expect(table.querySelectorAll("td.attendees-list__delivery--mail-only")).toHaveLength(1);
    expect(within(table).queryByRole("img", { name: /Wallet:/ })).toBeNull();
    expect(within(table).getByRole("img", { name: "Mail: Sent" })).toBeTruthy();
  });

  it("has the placeholder in the same boxed columns, nine of them", () => {
    screenOf(1440);
    vi.useFakeTimers();
    const { container } = render(<AttendeesTable {...props} hasLoadedOnce={false} loading items={[]} total={0} />);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(container.querySelector(".item-table.attendees-list__box")).toBeTruthy();
    const table = container.querySelector("table[aria-hidden='true']") as HTMLElement;
    expect(table.querySelectorAll("thead th")).toHaveLength(9);
    expect(table.querySelector("td[colspan='9']")).toBeTruthy();
  });

  it("puts 'Sort by' in the Filters menu only where a column of the table is missing: the cards below 1024px and the table below 1180px", () => {
    const sortIsInMenu = () => {
      fireEvent.click(screen.getByRole("button", { name: "Filters" }));
      return screen.queryByRole("button", { name: "Sort by, Attendee" }) !== null;
    };
    for (const [width, inMenu] of [
      [1440, false],
      [1180, false],
      [1179, true],
      [1024, true],
      [900, true],
    ] as const) {
      screenOf(width);
      render(<AttendeesTable {...props} />);
      expect(sortIsInMenu(), `${width}px`).toBe(inMenu);
      cleanup();
    }
  });

  it("names all three providers in the one wallet icon, and colours it for a Samsung pass alone", () => {
    screenOf(1440);
    const wallet_status = {
      apple_active_registrations: 0,
      apple_inactive_registrations: 0,
      google_active_registrations: 0,
      google_inactive_registrations: 0,
      samsung_active_registrations: 1,
      samsung_inactive_registrations: 0,
      provider_removed_at: null,
    };
    render(<AttendeesTable {...props} walletPlatforms={{ apple: true, google: true, samsung: true, any: true }} items={[{ ...row, wallet_status }]} />);
    const icon = screen.getByRole("img", { name: /Wallets:/ });
    expect(icon.getAttribute("aria-label")).toBe("Wallets: Apple Wallet: Not added, Google Wallet: Not added, Samsung Wallet: Registered");
    expect(icon.className).toContain("attendees-table-v2__wallet-icon--active");
  });

  it("names a Samsung and Google pair and colours the icon for a Google pass alone", () => {
    screenOf(1440);
    const wallet_status = {
      apple_active_registrations: 0,
      apple_inactive_registrations: 0,
      google_active_registrations: 1,
      google_inactive_registrations: 0,
      samsung_active_registrations: 0,
      samsung_inactive_registrations: 0,
      provider_removed_at: null,
    };
    render(<AttendeesTable {...props} walletPlatforms={{ apple: false, google: true, samsung: true, any: true }} items={[{ ...row, wallet_status }]} />);
    const icon = screen.getByRole("img", { name: /Wallets:/ });
    expect(icon.getAttribute("aria-label")).toBe("Wallets: Google Wallet: Registered, Samsung Wallet: Not added");
    expect(icon.className).toContain("attendees-table-v2__wallet-icon--active");
  });

  it.each([
    ["ja-JP", /^5月15日$/],
    ["zh-CN", /^5月15日$/],
    ["ko-KR", /^5월 15일$/],
    ["ru-RU", /^15 мая$/],
  ])("leaves the year out of the check-in day by formatting, not by cutting digits, for %s", (locale, shortDay) => {
    screenOf(1440);
    setPreferredLocale(locale);
    try {
      render(<AttendeesTable {...props} items={[{ ...row, admitted_at: "2020-05-15T09:44:00.000Z" }]} />);
      const day = screen.getByText(shortDay);
      expect(day.getAttribute("title")).toMatch(/2020/);
      expect(day.textContent).not.toMatch(/2020|^年|^년|г\.$/);
    } finally {
      setPreferredLocale(null);
    }
  });
});
