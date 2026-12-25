// @vitest-environment jsdom
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WalletsReportsTab } from "../../src/reports/ReportsTabs.js";
import { ApiError } from "../../src/api/client.js";
import type { EventWalletReportsResponse } from "../../src/api/types.js";
import { advanceTimers, connectionStateValue, deferred, getTooltipText, mockMatchMedia, renderWithToast } from "../test-utils.js";
import { setPreferredLocale } from "../../src/utils/locale-store.js";

const fetchEventWalletReports = vi.fn();
const reportApiError = vi.fn();

vi.mock("../../src/connection/ConnectionStateProvider.js", () => ({
  useConnectionState: () => connectionStateValue("connected", reportApiError),
}));

vi.mock("../../src/api/client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/api/client.js")>()),
  fetchEventWalletReports: (...args: unknown[]) => fetchEventWalletReports(...args),
}));

// Donut/cumulative/bar Tooltip and axis formatters (see below).
let capturedDonut: { values: number[]; tooltipFormatter?: (value: unknown) => string } | undefined;
let capturedCumulative:
  | {
      points: Array<{ date: number; value: number }>;
      yTickFormatter?: (v: number) => string;
      yTicks?: number[];
      yWidth?: number;
      labelFormatter?: (label: number) => string;
      xTickFormatter?: (ts: number) => string;
    }
  | undefined;
let capturedTap:
  | {
      rows: Array<{ label: string; pct: number; count: number }>;
      yTickFormatter?: (v: number) => string;
      yWidth?: number;
      tooltipFormatter?: (
        value: unknown,
        name: string,
        props: { payload: { count: number } },
      ) => [string, undefined];
      barShape?: (props: {
        x: number;
        y: number;
        width: number;
        height: number;
        payload: { pct: number; count: number; fill: string };
      }) => ReactElement;
    }
  | undefined;

// Recharts has no jsdom-verified rendering path here (no ResizeObserver polyfill in
// apps/admin/vitest.config.ts, and jsdom doesn't do real layout anyway, so ResponsiveContainer
// would always measure a 0x0 box) - stubbing it out lets these tests assert on the *data this
// component computes and passes into each chart* (the actual logic worth covering) instead of
// depending on a third-party SVG chart library rendering correctly under jsdom. Each mocked
// chart-root component (RadialBarChart/PieChart/AreaChart/BarChart) renders a marker div carrying
// its own `data` as a `data-*` JSON attribute (the direct equivalent of ApexCharts' own `series`),
// and separately captures its Tooltip/axis-formatter and Bar `label` render-prop functions (not
// JSON-serializable) so a test can invoke them directly - the only way to exercise that logic
// without a real Recharts instance calling them itself.
vi.mock("recharts", () => {
  function childProps(children: ReactNode, type: unknown): any {
    let found: any;
    Children.forEach(children, (child) => {
      if (isValidElement(child) && child.type === type) found = child.props;
    });
    return found;
  }

  /** Same idea as childProps above, but returns every matching child's props in order instead of
   * just the last one - RegistrationsPerAttendeeDonut renders two <Pie> children (one ring each)
   * inside a single <PieChart>, unlike every other donut in this file's one-Pie-per-chart shape. */
  function allChildProps(children: ReactNode, type: unknown): any[] {
    const found: any[] = [];
    Children.forEach(children, (child) => {
      if (isValidElement(child) && child.type === type) found.push(child.props);
    });
    return found;
  }

  const RadialBar = () => null;
  const PolarAngleAxis = () => null;
  const Cell = () => null;
  const Area = () => null;
  const Bar = () => null;
  const XAxis = () => null;
  const YAxis = () => null;
  const CartesianGrid = () => null;
  const Tooltip = () => null;
  const Pie = () => null;

  const ResponsiveContainer = ({ children }: { children: ReactNode }) => <>{children}</>;

  const RadialBarChart = ({ data }: { data: Array<{ value: number }> }) => (
    <div data-testid="rc-radialbar" data-values={JSON.stringify(data.map((d) => d.value))} />
  );

  const PieChart = ({ children }: { children: ReactNode }) => {
    const pies = allChildProps(children, Pie);
    const tooltip = childProps(children, Tooltip);
    const valuesOf = (pie: { data?: Array<Record<string, number>>; dataKey?: string }) =>
      (pie.data ?? []).map((d) => d[pie.dataKey ?? "count"]);
    // Unchanged for every existing one-ring donut (PlatformDonut, WalletLifecycleDonut, ...): the
    // sole <Pie> is both "the first ring" and what capturedDonut has always exposed.
    capturedDonut = { values: valuesOf(pies[0] ?? {}), tooltipFormatter: tooltip?.formatter };
    // One marker div per <Pie> - RegistrationsPerAttendeeDonut's two concentric rings each need
    // their own data-values to assert on independently (getAllByTestId("rc-pie")), unlike every
    // other donut here which only ever renders one.
    return (
      <>
        {pies.map((pie, index) => (
          <div key={index} data-testid="rc-pie" data-values={JSON.stringify(valuesOf(pie))} />
        ))}
      </>
    );
  };

  const AreaChart = ({
    data,
    children,
  }: {
    data: Array<{ date: number; value: number }>;
    children: ReactNode;
  }) => {
    const xAxis = childProps(children, XAxis);
    const yAxis = childProps(children, YAxis);
    const tooltip = childProps(children, Tooltip);
    capturedCumulative = {
      points: data,
      xTickFormatter: xAxis?.tickFormatter,
      yTickFormatter: yAxis?.tickFormatter,
      yTicks: yAxis?.ticks,
      yWidth: yAxis?.width,
      labelFormatter: tooltip?.labelFormatter,
    };
    return <div data-testid="rc-area" data-points={JSON.stringify(data)} />;
  };

  const BarChart = ({
    data,
    children,
  }: {
    data: Array<{ label: string; pct: number; count: number }>;
    children: ReactNode;
  }) => {
    const yAxis = childProps(children, YAxis);
    const tooltip = childProps(children, Tooltip);
    const bar = childProps(children, Bar);
    capturedTap = {
      rows: data,
      yTickFormatter: yAxis?.tickFormatter,
      yWidth: yAxis?.width,
      tooltipFormatter: tooltip?.formatter,
      barShape: bar?.shape,
    };
    return <div data-testid="rc-bar" data-rows={JSON.stringify(data)} />;
  };

  return {
    ResponsiveContainer,
    RadialBarChart,
    RadialBar,
    PolarAngleAxis,
    PieChart,
    Pie,
    Cell,
    AreaChart,
    Area,
    BarChart,
    Bar,
    XAxis,
    YAxis,
    CartesianGrid,
    Tooltip,
  };
});

function fixture(overrides: Partial<EventWalletReportsResponse> = {}): EventWalletReportsResponse {
  return {
    total_attendees: 20,
    synced_at: "2026-08-01T10:00:00.000Z",
    passes_truncated: false,
    adoption: { got_pass: 15, got_pass_pct: 75, confirmed: 10, confirmed_pct: 66.7 },
    platform: { apple_only: 6, google_only: 3, samsung_only: 0, both: 1 },
    // Bucket counts sum to confirmed=10 above (6+3+1+0). `registrations`/`total` are the uncapped
    // device counts those buckets/attendees sort into: 6*1 + 3*2 + 1*3 + 0*4 = 15.
    registrations_per_attendee: {
      buckets: [
        { key: "1", count: 6, pct: 60, registrations: 6 },
        { key: "2", count: 3, pct: 30, registrations: 6 },
        { key: "3", count: 1, pct: 10, registrations: 3 },
        { key: "4_plus", count: 0, pct: 0, registrations: 0 },
      ],
      total: 15,
    },
    // got_pass/pct (issued) deliberately differ from confirmed/confirmed_pct (installed) below -
    // the "Adoption by ticket type" card must read the confirmed numbers, not got_pass, since a
    // ticket type can have issued-but-not-installed passes (e.g. VIP: 5 issued, only 4 installed).
    by_ticket_type: [
      { key: "vip", type: "VIP", color: "purple", total: 5, got_pass: 5, pct: 100, confirmed: 4, confirmed_pct: 80 },
      { key: "standard", type: "Standard", color: "gray", total: 10, got_pass: 8, pct: 80, confirmed: 6, confirmed_pct: 60 },
      { key: null, type: "Unknown", color: "gray", total: 2, got_pass: 1, pct: 50, confirmed: 0, confirmed_pct: 0 },
    ],
    issued_by_day: [
      { date: "2026-06-01", count: 2, cumulative: 2 },
      { date: "2026-06-02", count: 3, cumulative: 5 },
    ],
    time_to_wallet_tap: {
      average_days: 4.2,
      buckets: [
        { key: "same_day", count: 5, pct: 50 },
        { key: "1_3", count: 3, pct: 30 },
        { key: "4_7", count: 1, pct: 10 },
        { key: "8_plus", count: 1, pct: 10 },
      ],
    },
    time_to_install_after_reminder: {
      eligible_count: 0,
      average_days: null,
      buckets: [
        { key: "same_day", count: 0, pct: 0 },
        { key: "1_3", count: 0, pct: 0 },
        { key: "4_7", count: 0, pct: 0 },
        { key: "8_plus", count: 0, pct: 0 },
      ],
    },
    admission_by_wallet: {
      with_wallet: { total: 12, admitted: 9, pct: 75 },
      without_wallet: { total: 8, admitted: 2, pct: 25 },
    },
    // Sums to adoption.got_pass=15 above, not adoption.confirmed=10 (unlike `platform` and
    // `registrations_per_attendee` above) - never_installed passes were issued but never
    // confirmed installed at all, so they're outside `confirmed` while still counting here.
    wallet_lifecycle: { active: 6, removed: 3, never_installed: 6 },
    // Independent of wallet_lifecycle above (a voided/removed pass can still read as
    // active/registered there) - both also sum to adoption.got_pass=15.
    pass_validity: { active: 10, voided: 3, expired: 2, failed: 0 },
    provider_state: { managed: 13, removed: 2 },
    // Default 0: most tests don't exercise the pending-removal Notice, which only renders when
    // this is above 0 (see the dedicated describe block below).
    pending_removal: 0,
    ...overrides,
  };
}

/** Cards title their header with `<HintLabel>` for four of these cards ("Wallet adoption",
 * "Wallet platform", "Devices per attendee", "Pass validity"), which renders the title text alongside a trailing
 * icon inside the same tooltip-trigger wrapper as `.at-card__title` itself - both nodes end up
 * with identical `textContent`, so a plain `screen.getByText(title)` throws "multiple elements
 * found" for those cards. Locating the `.at-card` by its title text via `closest` sidesteps that
 * ambiguity for every card uniformly. */
function cardByTitle(title: string): HTMLElement {
  const titleEl = Array.from(document.querySelectorAll(".at-card__title")).find((el) =>
    el.textContent?.includes(title),
  );
  const card = titleEl?.closest(".at-card");
  if (!card) throw new Error(`Card titled "${title}" not found`);
  return card as HTMLElement;
}

function breakdownRows(container: HTMLElement): Array<{ name: string; meta: string }> {
  return Array.from(container.querySelectorAll(".reports-breakdown-row")).map((row) => ({
    name: row.querySelector(".reports-breakdown-row__name")?.textContent ?? "",
    meta: row.querySelector(".reports-breakdown-row__meta")?.textContent ?? "",
  }));
}

/** Reads the `data-values` JSON attribute the mocked `RadialBarChart`/`PieChart` (see the
 * "recharts" mock above) captures from each ring's/slice's own `value`/`count` field - the
 * Recharts equivalent of the old `data-series` attribute. */
function dataValues(el: HTMLElement): number[] {
  return JSON.parse(el.getAttribute("data-values") ?? "null");
}

function dataPoints(el: HTMLElement): Array<{ date: number; value: number }> {
  return JSON.parse(el.getAttribute("data-points") ?? "null");
}

function dataRows(el: HTMLElement): Array<{ label: string; pct: number; count: number }> {
  return JSON.parse(el.getAttribute("data-rows") ?? "null");
}

beforeEach(() => {
  mockMatchMedia(true);
  capturedDonut = undefined;
  capturedCumulative = undefined;
  capturedTap = undefined;
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

/** Waits until the report is on screen. Its placeholder draws the cards' real titles too, so a title alone does not say that the
 * read has answered. */
async function reportLoaded(title: string) {
  await waitFor(() => expect(screen.queryByRole("status", { name: "Loading the wallet report" })).toBeNull(), { timeout: 3000 });
  return screen.getByText(title);
}

describe("WalletsReportsTab", () => {
  it("holds its room invisibly for 200ms, then draws its own shape, and the report replaces it when the read answers", async () => {
    vi.useFakeTimers();
    const read = deferred<EventWalletReportsResponse>();
    fetchEventWalletReports.mockReturnValue(read.promise);
    try {
      renderWithToast(<WalletsReportsTab isActive eventId="evt-1" timezone="Europe/Warsaw" walletPlatforms={{ apple: true, google: true, samsung: true, any: true }} />);
      const placeholder = screen.getByRole("status", { name: "Loading the wallet report" });
      expect(placeholder.classList.contains("at-loading-hold")).toBe(true);
      expect(screen.queryByText("No wallet passes yet")).toBeNull();

      await advanceTimers(200);
      expect(placeholder.classList.contains("at-loading-hold")).toBe(false);
      for (const title of ["Wallet adoption", "Wallet platform", "Devices per attendee", "Adoption by ticket type", "Time to wallet install", "Time to install after reminder", "Pass validity", "Provider state", "Registration state (last known)", "Cumulative passes issued", "Admission rate by wallet status"]) {
        expect(within(placeholder).getByText(title)).toBeTruthy();
      }
      // The shapes are decoration for the eyes only.
      expect(placeholder.querySelector(".reports-skeleton")?.getAttribute("aria-hidden")).toBe("true");
      read.resolve(fixture());
    } finally {
      vi.useRealTimers();
    }
    await reportLoaded("Wallet adoption");
    expect(screen.queryByRole("status", { name: "Loading the wallet report" })).toBeNull();
  });

  it("skips mounting every chart while the tab is hidden (isActive=false), keeping the cards and their titles", async () => {
    fetchEventWalletReports.mockResolvedValue(fixture());

    renderWithToast(
      <WalletsReportsTab isActive={false} eventId="evt-1" timezone="Europe/Warsaw" walletPlatforms={{ apple: true, google: true, samsung: true, any: true }} />,
    );
    await reportLoaded("Wallet adoption");

    // ReportsPage keeps this tab mounted with display:none instead of unmounting it on a tab switch (to avoid reading it
    // again): isActive gates only the charts, since a chart left alive under a display:none ancestor measures a 0x0 box.
    for (const chart of ["rc-radialbar", "rc-pie", "rc-area", "rc-bar"]) {
      expect(screen.queryAllByTestId(chart)).toHaveLength(0);
    }
    expect(screen.getByText("Wallet platform")).toBeTruthy();
  });

  it("names the time of the last sync on the event's clock in the hints of Wallet adoption and Pass validity", async () => {
    setPreferredLocale("en-GB");
    try {
      fetchEventWalletReports.mockResolvedValue(fixture({ synced_at: "2026-08-01T10:00:00.000Z" }));
      renderWithToast(<WalletsReportsTab isActive eventId="evt-1" timezone="Europe/Warsaw" walletPlatforms={{ apple: true, google: true, samsung: true, any: true }} />);
      await reportLoaded("Wallet adoption");

      const hintOf = (title: string) => getTooltipText(cardByTitle(title).querySelector(".at-tooltip-trigger") as HTMLElement);
      // The fixture event is in Warsaw: 10:00 UTC is 12:00 there in August.
      expect(hintOf("Wallet adoption")).toContain("Synced at 01 Aug 2026, 12:00 UTC+2 - ");
      expect(hintOf("Pass validity")).toContain("Most recently checked at 01 Aug 2026, 12:00 UTC+2 (");
    } finally {
      setPreferredLocale(null);
    }
  });

  it("shows an EmptyState with a Retry action on a generic fetch error, and re-fetches on click", async () => {
    fetchEventWalletReports.mockRejectedValueOnce(new ApiError(500, "Internal server problem"));
    fetchEventWalletReports.mockResolvedValueOnce(fixture());

    renderWithToast(
      <WalletsReportsTab isActive eventId="evt-1" timezone="Europe/Warsaw" walletPlatforms={{ apple: true, google: true, samsung: true, any: true }} />,
    );

    await screen.findByText("Could not load wallet report");
    expect(screen.getByText("Internal server problem")).toBeTruthy();
    expect(reportApiError).toHaveBeenCalledWith(500);

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => {
      expect(fetchEventWalletReports).toHaveBeenCalledTimes(2);
    });
    expect(await reportLoaded("Wallet adoption")).toBeTruthy();
    expect(screen.queryByText("Could not load wallet report")).toBeNull();
  });

  it("shows a generic message for a non-ApiError failure (e.g. a network error)", async () => {
    fetchEventWalletReports.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    renderWithToast(
      <WalletsReportsTab isActive eventId="evt-1" timezone="Europe/Warsaw" walletPlatforms={{ apple: true, google: true, samsung: true, any: true }} />,
    );

    await screen.findByText("Could not load wallet report");
    expect(screen.getByText("Could not load wallet report.")).toBeTruthy();
    expect(reportApiError).not.toHaveBeenCalled();
  });

  it("shows the 403-specific access message instead of the server's own error text", async () => {
    // Real 403 body is { error: "forbidden" }, which client.ts's parseJson maps to both message
    // and code (see apiErrorCodeFromBody's fallback to body.error) - passed explicitly here since
    // the source now branches on the normalized code, not the raw status.
    fetchEventWalletReports.mockRejectedValueOnce(new ApiError(403, "forbidden", "forbidden"));

    renderWithToast(
      <WalletsReportsTab isActive eventId="evt-1" timezone="Europe/Warsaw" walletPlatforms={{ apple: true, google: true, samsung: true, any: true }} />,
    );

    await screen.findByText("Could not load wallet report");
    expect(screen.getByText("You do not have access to this event.")).toBeTruthy();
    expect(reportApiError).toHaveBeenCalledWith(403);
  });

  it("renders populated adoption, platform, ticket-type, and time-to-tap data with correctly computed percentages", async () => {
    const data = fixture();
    fetchEventWalletReports.mockResolvedValue(data);

    renderWithToast(
      <WalletsReportsTab isActive eventId="evt-1" timezone="Europe/Warsaw" walletPlatforms={{ apple: true, google: true, samsung: true, any: true }} />,
    );
    await reportLoaded("Wallet adoption");

    // Adoption gauge: rings are listed [installedPct, issuedPct] (innermost to outermost) so
    // Issued actually renders as the outer ring - see the AdoptionGauge doc comment. Both rings
    // share the same base (total_attendees=20): installed is 10/20=50%, not confirmed_pct's own
    // 66.7% (which is a share of issued=15, kept in the breakdown row's text only - bot review).
    const adoptionCard = cardByTitle("Wallet adoption");
    expect(dataValues(within(adoptionCard).getByTestId("rc-radialbar"))).toEqual([50, 75]);
    expect(breakdownRows(adoptionCard)).toEqual([
      { name: "Issued", meta: "15 · 75% of attendees" },
      { name: "Installed", meta: "10 · 66.7% of issued" },
    ]);

    // Platform donut: apple_only, google_only, samsung_only (real data, 0 in this fixture), both -
    // no "not installed" slice (that's the Wallet adoption card's job) - and the breakdown list's
    // own per-platform percentages, each independently computed by pctOf(count,
    // installed=wallet_lifecycle.active=6). This card reads wallet_lifecycle.active, not
    // adoption.confirmed=10 - platform stays a live-right-now count, unlike adoption.confirmed
    // itself (see EventWalletReportsResponse's own doc comment) - so this fixture's own
    // platform slices (6+3+0+1=10) don't actually sum to the donut's center value (6); a real
    // server response keeps the two in sync (platform sums to wallet_lifecycle.active by
    // construction), this hand-written fixture just doesn't bother modeling that.
    const platformCard = cardByTitle("Wallet platform");
    expect(dataValues(within(platformCard).getByTestId("rc-pie"))).toEqual([6, 3, 0, 1]);
    expect(breakdownRows(platformCard)).toEqual([
      { name: "Apple Wallet", meta: "6 · 100%" },
      { name: "Google Wallet", meta: "3 · 50%" },
      { name: "Samsung Wallet", meta: "0 · 0%" },
      { name: "More than one wallet", meta: "1 · 16.7%" },
    ]);

    // Devices per attendee: two concentric donuts, not a bar chart - outer ring is attendees per
    // bucket (6/3/1/0, matching fixture()'s own counts), inner ring is the same buckets weighted
    // by registrations (6/6/3/0, matching fixture()'s own comment on the uncapped total).
    const devicesCard = cardByTitle("Devices per attendee");
    const [outerRing, innerRing] = Array.from(within(devicesCard).getAllByTestId("rc-pie"));
    expect(dataValues(outerRing!)).toEqual([6, 3, 1, 0]);
    expect(dataValues(innerRing!)).toEqual([6, 6, 3, 0]);
    // Center overlay: wallet_lifecycle.active (6) as the primary attendee total, registrations_
    // per_attendee.total (15) as the secondary registration total - not the outer/inner rings'
    // own sums, matching PlatformDonut's own use of wallet_lifecycle.active two cards over.
    expect(within(devicesCard).getByText("6")).toBeTruthy();
    expect(within(devicesCard).getByText("attendees")).toBeTruthy();
    expect(within(devicesCard).getByText("15")).toBeTruthy();
    expect(within(devicesCard).getByText("registrations")).toBeTruthy();
    expect(breakdownRows(devicesCard)).toEqual([
      { name: "1 device", meta: "6 attendees · 6 registrations" },
      { name: "2 devices", meta: "3 attendees · 6 registrations" },
      { name: "3 devices", meta: "1 attendee · 3 registrations" },
      { name: "4+ devices", meta: "0 attendees · 0 registrations" },
    ]);

    // Ticket-type breakdown: sorted descending by confirmed_pct (installed, not got_pass/pct
    // which are issued), and the null-key row relabeled "No ticket type" instead of showing its
    // raw `type` string.
    const ticketCard = cardByTitle("Adoption by ticket type");
    expect(breakdownRows(ticketCard)).toEqual([
      { name: "VIP", meta: "4 of 5 · 80%" },
      { name: "Standard", meta: "6 of 10 · 60%" },
      { name: "No ticket type", meta: "0 of 2 · 0%" },
    ]);

    // Cumulative chart: a leading zero point one day before the first real day is unshifted onto
    // the series, so a 2-row fixture produces 3 plotted points ending at the real final cumulative.
    const cumulativeCard = cardByTitle("Cumulative passes issued");
    const cumulativePoints = dataPoints(within(cumulativeCard).getByTestId("rc-area"));
    expect(cumulativePoints).toHaveLength(3);
    expect(cumulativePoints[0]!.value).toBe(0);
    expect(cumulativePoints.at(-1)).toEqual({ date: Date.parse("2026-06-02T12:00:00Z"), value: 5 });
    // axisMax=5 (1 digit) here - see the dedicated Y-axis-width tests below for how this scales
    // with the actual digit count instead of Recharts' own flat 60px default gutter.
    expect(capturedCumulative?.yWidth).toBe(23);

    // Time-to-tap bar chart: one bar per bucket, each row carrying its own bucket's own pct.
    const tapCard = cardByTitle("Time to wallet install");
    const tapRows = dataRows(within(tapCard).getByTestId("rc-bar"));
    expect(tapRows.map((r) => r.pct)).toEqual([50, 30, 10, 10]);
    // Percentage axes share one fixed width (PERCENT_Y_AXIS_WIDTH) regardless of the actual
    // values, since their domain is always [0, 100] - "100%" is always the longest possible label.
    expect(capturedTap?.yWidth).toBe(46);

    // Admission-by-wallet compare: two independent gauges (their own percentage rendered as
    // plain text now, not a chart-native label) plus the delta pill between them.
    const compareCard = cardByTitle("Admission rate by wallet status");
    const compareGauges = within(compareCard).getAllByTestId("rc-radialbar");
    expect(compareGauges.map((el) => dataValues(el))).toEqual([[75], [25]]);
    expect(within(compareCard).getByText("75%")).toBeTruthy();
    expect(within(compareCard).getByText("25%")).toBeTruthy();
    const subs = compareCard.querySelectorAll(".wallets-compare-group__sub");
    expect(subs[0]?.textContent).toBe("9 of 12 attendees");
    expect(subs[1]?.textContent).toBe("2 of 8 attendees");
    expect(compareCard.querySelector(".wallets-compare-delta__pill")?.textContent).toBe("▲ +50 pts");

    // Registration state (last known) donut: active, removed, never_installed (fixture's 6/3/6,
    // summing to adoption.got_pass=15, not adoption.confirmed=10) - and the breakdown list's own
    // percentages, each independently computed against got_pass (not confirmed, unlike the
    // platform card). Labels read "Registered"/"Previously registered" (not "Active"/"Removed") -
    // the wallet_lifecycle DTO field/value names themselves stay as-is (plan v4.2 step 4).
    const lifecycleCard = cardByTitle("Registration state (last known)");
    expect(dataValues(within(lifecycleCard).getByTestId("rc-pie"))).toEqual([6, 3, 6]);
    expect(breakdownRows(lifecycleCard)).toEqual([
      { name: "Registered", meta: "6 · 40%" },
      { name: "Previously registered", meta: "3 · 20%" },
      { name: "Never installed", meta: "6 · 40%" },
    ]);
    // Centers on the ring's whole (got_pass=15), not the "Previously registered" slice's own
    // value - that value is already shown in its own legend row above.
    expect(lifecycleCard.querySelector(".wallets-gauge-overlay__value")?.textContent).toBe("15");
    expect(lifecycleCard.querySelector(".wallets-gauge-overlay__label")?.textContent).toBe("issued");

    // Pass validity donut: active/voided/expired/failed (fixture's 10/3/2/0), independent of
    // Registration state above - all sum to adoption.got_pass=15 but answer different questions.
    // "Failed" always renders as its own row (0 here) - it's a diagnostic bucket for a concurrency
    // race (see pass_validity's own DTO doc comment), not something worth hiding at zero the way
    // Samsung Wallet's own 0-until-activated slice isn't hidden elsewhere on this tab either.
    const validityCard = cardByTitle("Pass validity");
    expect(dataValues(within(validityCard).getByTestId("rc-pie"))).toEqual([10, 3, 2]);
    // The defensive "Failed (unexpected)" bucket is only listed when it is not 0.
    expect(breakdownRows(validityCard)).toEqual([
      { name: "Active", meta: "10 · 66.7%" },
      { name: "Voided", meta: "3 · 20%" },
      { name: "Expired", meta: "2 · 13.3%" },
    ]);
    expect(validityCard.querySelector(".wallets-gauge-overlay__value")?.textContent).toBe("15");

    // Provider state donut: managed/removed (fixture's 13/2).
    const providerCard = cardByTitle("Provider state");
    expect(dataValues(within(providerCard).getByTestId("rc-pie"))).toEqual([13, 2]);
    expect(breakdownRows(providerCard)).toEqual([
      { name: "Managed", meta: "13 · 86.7%" },
      { name: "Removed from provider", meta: "2 · 13.3%" },
    ]);
    expect(providerCard.querySelector(".wallets-gauge-overlay__value")?.textContent).toBe("15");

    // No truncation notice for this (default) fixture.
    expect(document.querySelector(".wallets-truncated-notice")).toBeNull();
    // No pending-removal notice either - fixture's pending_removal defaults to 0.
    expect(within(providerCard).queryByText(/not eligible to remove yet/)).toBeNull();
  });

  it.each([
    [
      1,
      "1 voided or expired pass is less than a day old, so not eligible to remove yet - Admitto waits 24 hours in case one needs restoring.",
    ],
    [
      3,
      "3 voided or expired passes are less than a day old, so not eligible to remove yet - Admitto waits 24 hours in case one needs restoring.",
    ],
  ])("shows the pending-removal Notice on Provider state when pending_removal is %i, with correct singular/plural wording", async (pendingRemoval, expectedText) => {
    fetchEventWalletReports.mockResolvedValue(fixture({ pending_removal: pendingRemoval }));

    renderWithToast(
      <WalletsReportsTab isActive eventId="evt-1" timezone="Europe/Warsaw" walletPlatforms={{ apple: true, google: true, samsung: true, any: true }} />,
    );
    await reportLoaded("Wallet adoption");

    const providerCard = cardByTitle("Provider state");
    const notice = within(providerCard).getByText(expectedText);
    expect(notice.closest(".at-notice")).not.toBeNull();
  });

  it("renders a nonzero Failed (unexpected) count in Pass validity instead of hiding it or folding it into another status", async () => {
    fetchEventWalletReports.mockResolvedValue(
      fixture({ pass_validity: { active: 8, voided: 3, expired: 2, failed: 2 } }),
    );

    renderWithToast(
      <WalletsReportsTab isActive eventId="evt-1" timezone="Europe/Warsaw" walletPlatforms={{ apple: true, google: true, samsung: true, any: true }} />,
    );
    await reportLoaded("Wallet adoption");

    const validityCard = cardByTitle("Pass validity");
    expect(dataValues(within(validityCard).getByTestId("rc-pie"))).toEqual([8, 3, 2, 2]);
    expect(breakdownRows(validityCard)).toEqual([
      { name: "Active", meta: "8 · 53.3%" },
      { name: "Voided", meta: "3 · 20%" },
      { name: "Expired", meta: "2 · 13.3%" },
      { name: "Failed (unexpected)", meta: "2 · 13.3%" },
    ]);
  });

  it("shows the down-arrow delta when the wallet group's admission rate trails the no-wallet group's", async () => {
    fetchEventWalletReports.mockResolvedValue(
      fixture({
        admission_by_wallet: {
          with_wallet: { total: 10, admitted: 3, pct: 30 },
          without_wallet: { total: 10, admitted: 5, pct: 50 },
        },
      }),
    );

    renderWithToast(
      <WalletsReportsTab isActive eventId="evt-1" timezone="Europe/Warsaw" walletPlatforms={{ apple: true, google: true, samsung: true, any: true }} />,
    );
    await reportLoaded("Wallet adoption");

    const compareCard = cardByTitle("Admission rate by wallet status");
    expect(compareCard.querySelector(".wallets-compare-delta__pill")?.textContent).toBe("▼ 20 pts");
  });

  it("renders the truncation notice when passes_truncated is true, and omits it otherwise", async () => {
    fetchEventWalletReports.mockResolvedValue(fixture({ passes_truncated: true }));

    renderWithToast(
      <WalletsReportsTab isActive eventId="evt-1" timezone="Europe/Warsaw" walletPlatforms={{ apple: true, google: true, samsung: true, any: true }} />,
    );
    await reportLoaded("Wallet adoption");

    const notice = document.querySelector(".wallets-truncated-notice");
    expect(notice).toBeTruthy();
    expect(notice?.textContent).toContain(
      "This event has too many issued passes for one report to process at once",
    );
    // Cumulative passes issued and admission rate by wallet status are the two exact (non-sampled)
    // numbers on this tab - the notice must keep naming both, so a regression that dropped one
    // wouldn't pass unnoticed.
    expect(notice?.textContent).toContain("Cumulative passes issued and admission rate by wallet status are exact");
  });

  it("shows the CumulativeChart's own empty copy when no passes have been issued yet", async () => {
    fetchEventWalletReports.mockResolvedValue(fixture({ issued_by_day: [] }));

    renderWithToast(
      <WalletsReportsTab isActive eventId="evt-1" timezone="Europe/Warsaw" walletPlatforms={{ apple: true, google: true, samsung: true, any: true }} />,
    );
    await reportLoaded("Wallet adoption");

    const cumulativeCard = cardByTitle("Cumulative passes issued");
    expect(within(cumulativeCard).getByText("No passes issued yet.")).toBeTruthy();
    expect(within(cumulativeCard).queryByTestId("rc-area")).toBeNull();
  });

  it("still renders the time-to-tap chart, all-zero, when there's no average yet - buckets are always 4 zero-filled entries from the backend, never truly absent", async () => {
    fetchEventWalletReports.mockResolvedValue(
      fixture({
        time_to_wallet_tap: {
          average_days: null,
          buckets: [
            { key: "same_day", count: 0, pct: 0 },
            { key: "1_3", count: 0, pct: 0 },
            { key: "4_7", count: 0, pct: 0 },
            { key: "8_plus", count: 0, pct: 0 },
          ],
        },
      }),
    );

    renderWithToast(
      <WalletsReportsTab isActive eventId="evt-1" timezone="Europe/Warsaw" walletPlatforms={{ apple: true, google: true, samsung: true, any: true }} />,
    );
    await reportLoaded("Wallet adoption");

    const tapCard = cardByTitle("Time to wallet install");
    const tapRows = dataRows(within(tapCard).getByTestId("rc-bar"));
    expect(tapRows.map((r) => r.pct)).toEqual([0, 0, 0, 0]);
  });

  it("still renders the Time to install after reminder chart, all-zero, when eligible_count is 0 - same as Time to wallet install, never a text-only fallback", async () => {
    fetchEventWalletReports.mockResolvedValue(fixture());

    renderWithToast(
      <WalletsReportsTab isActive eventId="evt-1" timezone="Europe/Warsaw" walletPlatforms={{ apple: true, google: true, samsung: true, any: true }} />,
    );
    await reportLoaded("Wallet adoption");

    const reminderCard = cardByTitle("Time to install after reminder");
    const reminderRows = dataRows(within(reminderCard).getByTestId("rc-bar"));
    expect(reminderRows.map((r) => r.pct)).toEqual([0, 0, 0, 0]);
  });

  it("renders real, non-zero bars for Time to install after reminder once eligible_count is non-zero", async () => {
    fetchEventWalletReports.mockResolvedValue(
      fixture({
        time_to_install_after_reminder: {
          eligible_count: 4,
          average_days: 0.5,
          buckets: [
            { key: "same_day", count: 3, pct: 75 },
            { key: "1_3", count: 1, pct: 25 },
            { key: "4_7", count: 0, pct: 0 },
            { key: "8_plus", count: 0, pct: 0 },
          ],
        },
      }),
    );

    renderWithToast(
      <WalletsReportsTab isActive eventId="evt-1" timezone="Europe/Warsaw" walletPlatforms={{ apple: true, google: true, samsung: true, any: true }} />,
    );
    await reportLoaded("Wallet adoption");

    const reminderCard = cardByTitle("Time to install after reminder");
    const reminderRows = dataRows(within(reminderCard).getByTestId("rc-bar"));
    expect(reminderRows.map((r) => r.pct)).toEqual([75, 25, 0, 0]);
  });

  it("still renders the devices-per-attendee donut, all-zero, when nothing is confirmed - buckets are always 4 zero-filled entries from the backend, never truly absent", async () => {
    fetchEventWalletReports.mockResolvedValue(
      fixture({
        adoption: { got_pass: 15, got_pass_pct: 75, confirmed: 0, confirmed_pct: 0 },
        registrations_per_attendee: {
          buckets: [
            { key: "1", count: 0, pct: 0, registrations: 0 },
            { key: "2", count: 0, pct: 0, registrations: 0 },
            { key: "3", count: 0, pct: 0, registrations: 0 },
            { key: "4_plus", count: 0, pct: 0, registrations: 0 },
          ],
          total: 0,
        },
        wallet_lifecycle: { active: 0, removed: 0, never_installed: 15 },
      }),
    );

    renderWithToast(
      <WalletsReportsTab isActive eventId="evt-1" timezone="Europe/Warsaw" walletPlatforms={{ apple: true, google: true, samsung: true, any: true }} />,
    );
    await reportLoaded("Wallet adoption");

    const devicesCard = cardByTitle("Devices per attendee");
    const [outerRing, innerRing] = Array.from(within(devicesCard).getAllByTestId("rc-pie"));
    expect(dataValues(outerRing!)).toEqual([0, 0, 0, 0]);
    expect(dataValues(innerRing!)).toEqual([0, 0, 0, 0]);
    // Both center numbers, and all 4 breakdown rows, still render at zero rather than the card
    // collapsing or hiding anything once there's nothing to show.
    expect(within(devicesCard).getAllByText("0")).toHaveLength(2);
    expect(breakdownRows(devicesCard)).toHaveLength(4);
  });

  it("formats chart tooltip/label text with correct singular/plural and rounding", async () => {
    fetchEventWalletReports.mockResolvedValue(fixture());
    renderWithToast(
      <WalletsReportsTab isActive eventId="evt-1" timezone="Europe/Warsaw" walletPlatforms={{ apple: true, google: true, samsung: true, any: true }} />,
    );
    await reportLoaded("Wallet adoption");

    expect(capturedDonut?.tooltipFormatter?.(1)).toBe("1 pass");
    expect(capturedDonut?.tooltipFormatter?.(2)).toBe("2 passes");
    expect(capturedDonut?.tooltipFormatter?.(0)).toBe("0 passes");
    expect(capturedDonut?.tooltipFormatter?.(undefined)).toBe(" passes");

    // buckets fixture: [{count:5},{count:3},{count:1},{count:1}] - index 2 is one of the
    // fixture's two count===1 buckets (pct 10, below the 15% "label fits inside the bar"
    // threshold), exercising the same singular/plural and color-threshold logic the old
    // ApexCharts dataLabels formatter/color array covered. The bar and its count label are both
    // drawn by the <Bar shape> render prop now (not Recharts' own default rectangle + a separate
    // label prop - see WalletsReportsTab.tsx's BarShape comment for why) - calling it directly
    // with synthetic geometry, then reaching into its <text> child, is the only way to exercise
    // this without a real Recharts render.
    const tallBarShape = capturedTap?.barShape?.({
      x: 0,
      y: 100,
      width: 40,
      height: 130,
      payload: { pct: 50, count: 5, fill: "#000000" },
    });
    const tallBarText = (tallBarShape?.props.children as ReactElement[])[1] as ReactElement<{ children: number; fill: string }>;
    expect(tallBarText.props.children).toBe(5);
    expect(tallBarText.props.fill).toBe("#ffffff");
    const shortBarShape = capturedTap?.barShape?.({
      x: 0,
      y: 220,
      width: 40,
      height: 10,
      payload: { pct: 10, count: 1, fill: "#000000" },
    });
    const shortBarText = (shortBarShape?.props.children as ReactElement[])[1] as ReactElement<{ children: number; fill: string }>;
    expect(shortBarText.props.children).toBe(1);
    expect(shortBarText.props.fill).not.toBe("#ffffff");

    expect(capturedTap?.tooltipFormatter?.(50, "pct", { payload: { count: 5 } })).toEqual([
      "5 attendees (50%)",
      undefined,
    ]);
    expect(capturedTap?.tooltipFormatter?.(undefined, "pct", { payload: { count: 5 } })).toEqual([
      "5 attendees (%)",
      undefined,
    ]);
    expect(capturedTap?.tooltipFormatter?.(10, "pct", { payload: { count: 1 } })).toEqual([
      "1 attendee (10%)",
      undefined,
    ]);

    expect(capturedCumulative?.yTickFormatter?.(2.6)).toBe("3");
    expect(capturedTap?.yTickFormatter?.(49.6)).toBe("50%");
  });

  it("computes a 'nice' whole-number Y-axis step for the cumulative chart, not a fractional default", async () => {
    // niceStepMultiplier's three non-trivial bands (normalized <= 2, <= 5, and the > 5 fallback
    // to 10) - the <= 1 band is already exercised by the main fixture test above (final
    // cumulative 5 normalizes to exactly 1).
    const cases: Array<{ finalCumulative: number; ticks: number[] }> = [
      { finalCumulative: 8, ticks: [0, 2, 4, 6, 8] },
      { finalCumulative: 20, ticks: [0, 5, 10, 15, 20] },
      { finalCumulative: 45, ticks: [0, 10, 20, 30, 40, 50] },
    ];

    for (const { finalCumulative, ticks } of cases) {
      fetchEventWalletReports.mockResolvedValue(
        fixture({ issued_by_day: [{ date: "2026-06-01", count: finalCumulative, cumulative: finalCumulative }] }),
      );

      renderWithToast(
        <WalletsReportsTab isActive eventId="evt-1" timezone="Europe/Warsaw" walletPlatforms={{ apple: true, google: true, samsung: true, any: true }} />,
      );
      await reportLoaded("Wallet adoption");

      expect(capturedCumulative?.yTicks).toEqual(ticks);
      cleanup();
    }
  });

  it("gives the cumulative chart's Y-axis one tick of headroom above the max when it's 1, instead of pinning the line to the axis's own ceiling", async () => {
    fetchEventWalletReports.mockResolvedValue(
      fixture({ issued_by_day: [{ date: "2026-06-01", count: 1, cumulative: 1 }] }),
    );

    renderWithToast(
      <WalletsReportsTab isActive eventId="evt-1" timezone="Europe/Warsaw" walletPlatforms={{ apple: true, google: true, samsung: true, any: true }} />,
    );
    await reportLoaded("Wallet adoption");

    expect(capturedCumulative?.yTicks).toEqual([0, 1, 2]);
  });

  it("widens the cumulative chart's Y-axis gutter for a wider axis max, instead of Recharts' own flat default", async () => {
    // axisMax=2 (1 digit, from the headroom test above) vs axisMax=1000 (4 digits) - real digit
    // counts an event's actual pass total can produce, not two arbitrary numbers.
    const cases: Array<{ finalCumulative: number; width: number }> = [
      { finalCumulative: 1, width: 23 },
      { finalCumulative: 999, width: 42 },
    ];

    for (const { finalCumulative, width } of cases) {
      fetchEventWalletReports.mockResolvedValue(
        fixture({ issued_by_day: [{ date: "2026-06-01", count: finalCumulative, cumulative: finalCumulative }] }),
      );

      renderWithToast(
        <WalletsReportsTab isActive eventId="evt-1" timezone="Europe/Warsaw" walletPlatforms={{ apple: true, google: true, samsung: true, any: true }} />,
      );
      await reportLoaded("Wallet adoption");

      expect(capturedCumulative?.yWidth).toBe(width);
      cleanup();
    }
  });

  it("formats the cumulative chart's tooltip label as a full date", async () => {
    fetchEventWalletReports.mockResolvedValue(fixture());
    renderWithToast(
      <WalletsReportsTab isActive eventId="evt-1" timezone="Europe/Warsaw" walletPlatforms={{ apple: true, google: true, samsung: true, any: true }} />,
    );
    await reportLoaded("Wallet adoption");

    expect(capturedCumulative?.labelFormatter?.(Date.parse("2026-06-02T12:00:00Z"))).toBe("02 Jun 2026");
  });

  it("formats the days of the cumulative chart in UTC, the zone its points are pinned in, whatever zone the browser is in", async () => {
    fetchEventWalletReports.mockResolvedValue(fixture());
    renderWithToast(
      <WalletsReportsTab isActive eventId="evt-1" timezone="Europe/Warsaw" walletPlatforms={{ apple: true, google: true, samsung: true, any: true }} />,
    );
    await reportLoaded("Wallet adoption");

    // The server bucketed each day in the event's zone and the chart pins it to noon UTC, so the label is that
    // calendar day only when it is formatted in UTC: in the browser's own zone a viewer far east of UTC would
    // read the next day. The zone the formatters name is what is checked, since the test machine's own zone is not ours to set.
    const RealDateTimeFormat = Intl.DateTimeFormat;
    const zones: unknown[] = [];
    Intl.DateTimeFormat = function (locales?: string | string[], options?: Intl.DateTimeFormatOptions) {
      zones.push(options?.timeZone);
      return new RealDateTimeFormat(locales, options);
    } as unknown as typeof Intl.DateTimeFormat;
    try {
      capturedCumulative?.xTickFormatter?.(Date.parse("2026-06-02T12:00:00Z"));
      capturedCumulative?.labelFormatter?.(Date.parse("2026-06-02T12:00:00Z"));
    } finally {
      Intl.DateTimeFormat = RealDateTimeFormat;
    }
    expect(zones).toEqual(["UTC", "UTC"]);
  });

  it("prevents the browser's default focus-ring outline on a chart click, at the mousedown event level", async () => {
    fetchEventWalletReports.mockResolvedValue(fixture());
    renderWithToast(
      <WalletsReportsTab isActive eventId="evt-1" timezone="Europe/Warsaw" walletPlatforms={{ apple: true, google: true, samsung: true, any: true }} />,
    );
    await reportLoaded("Wallet adoption");

    // fireEvent's return value mirrors native dispatchEvent: false once a handler in the
    // (bubbling) chain has called preventDefault() - see preventFocusRing's own comment in
    // WalletsReportsTab.tsx for why this runs at the event level instead of relying on CSS.
    const cumulativeCard = cardByTitle("Cumulative passes issued");
    const notPrevented = fireEvent.mouseDown(within(cumulativeCard).getByTestId("rc-area"));
    expect(notPrevented).toBe(false);
  });

  it("excludes the Google slice and 'More than one wallet' from the donut and breakdown when Google Wallet is disabled for the event", async () => {
    fetchEventWalletReports.mockResolvedValue(fixture());

    renderWithToast(
      <WalletsReportsTab isActive eventId="evt-1" timezone="Europe/Warsaw" walletPlatforms={{ apple: true, google: false, samsung: true, any: true }} />,
    );
    await reportLoaded("Wallet adoption");

    const platformCard = cardByTitle("Wallet platform");
    expect(dataValues(within(platformCard).getByTestId("rc-pie"))).toEqual([6, 0]);
    expect(breakdownRows(platformCard)).toEqual([
      { name: "Apple Wallet", meta: "6 · 100%" },
      { name: "Samsung Wallet", meta: "0 · 0%" },
    ]);
    expect(within(platformCard).getByText(/they used\.$/)).toBeTruthy();
    expect(within(platformCard).queryByText(/more than one at once/)).toBeNull();
  });

  it("excludes the Apple slice from the donut and breakdown when Apple Wallet is disabled for the event", async () => {
    fetchEventWalletReports.mockResolvedValue(fixture());

    renderWithToast(
      <WalletsReportsTab isActive eventId="evt-1" timezone="Europe/Warsaw" walletPlatforms={{ apple: false, google: true, samsung: true, any: true }} />,
    );
    await reportLoaded("Wallet adoption");

    const platformCard = cardByTitle("Wallet platform");
    expect(dataValues(within(platformCard).getByTestId("rc-pie"))).toEqual([3, 0]);
    expect(breakdownRows(platformCard)).toEqual([
      { name: "Google Wallet", meta: "3 · 50%" },
      { name: "Samsung Wallet", meta: "0 · 0%" },
    ]);
  });

  it("keeps the 'More than one wallet' slice and the 'more than one at once' description only when both platforms are enabled", async () => {
    fetchEventWalletReports.mockResolvedValue(fixture());

    renderWithToast(
      <WalletsReportsTab isActive eventId="evt-1" timezone="Europe/Warsaw" walletPlatforms={{ apple: true, google: true, samsung: true, any: true }} />,
    );
    await reportLoaded("Wallet adoption");

    const platformCard = cardByTitle("Wallet platform");
    expect(within(platformCard).getByText(/more than one at once\.$/)).toBeTruthy();
    expect(breakdownRows(platformCard).map((r) => r.name)).toContain("More than one wallet");
  });

  it("excludes the Samsung Wallet slice from the donut and breakdown when Samsung Wallet is disabled for the event", async () => {
    fetchEventWalletReports.mockResolvedValue(fixture());

    renderWithToast(
      <WalletsReportsTab
        isActive
        eventId="evt-1"
        walletPlatforms={{ apple: true, google: true, samsung: false, any: true }}
      />,
    );
    await reportLoaded("Wallet adoption");

    const platformCard = cardByTitle("Wallet platform");
    // Apple, Google, More than one wallet - no Samsung slice.
    expect(dataValues(within(platformCard).getByTestId("rc-pie"))).toEqual([6, 3, 1]);
    expect(breakdownRows(platformCard).map((r) => r.name)).toEqual([
      "Apple Wallet",
      "Google Wallet",
      "More than one wallet",
    ]);
  });

  it("does not count Samsung toward 'More than one wallet', which stays Apple+Google only", async () => {
    fetchEventWalletReports.mockResolvedValue(fixture());

    renderWithToast(
      <WalletsReportsTab
        isActive
        eventId="evt-1"
        walletPlatforms={{ apple: true, google: false, samsung: true, any: true }}
      />,
    );
    await reportLoaded("Wallet adoption");

    const platformCard = cardByTitle("Wallet platform");
    expect(breakdownRows(platformCard).map((r) => r.name)).toEqual(["Apple Wallet", "Samsung Wallet"]);
  });

  // Regression: platformSlices() used to hardcode the Samsung slice's count to 0 - proves it now
  // reads platform.samsung_only from the DTO the same way the Apple/Google slices read their own
  // counts, not just that it happens to render 0 when the fixture's value is 0.
  it("renders a real, non-zero Samsung slice from platform.samsung_only", async () => {
    fetchEventWalletReports.mockResolvedValue(
      fixture({
        adoption: { got_pass: 15, got_pass_pct: 75, confirmed: 12, confirmed_pct: 80 },
        platform: { apple_only: 6, google_only: 3, samsung_only: 2, both: 1 },
      }),
    );

    renderWithToast(
      <WalletsReportsTab isActive eventId="evt-1" timezone="Europe/Warsaw" walletPlatforms={{ apple: true, google: true, samsung: true, any: true }} />,
    );
    await reportLoaded("Wallet adoption");

    const platformCard = cardByTitle("Wallet platform");
    expect(dataValues(within(platformCard).getByTestId("rc-pie"))).toEqual([6, 3, 2, 1]);
    // Denominator is wallet_lifecycle.active=6 (unchanged by this override, base fixture()'s own
    // value - it isn't overridden here), not adoption.confirmed=12 as overridden above.
    expect(breakdownRows(platformCard)).toContainEqual({ name: "Samsung Wallet", meta: "2 · 33.3%" });
  });

  it("shows the 'No wallet passes yet' EmptyState when nothing has been issued at all", async () => {
    fetchEventWalletReports.mockResolvedValue(
      fixture({
        adoption: { got_pass: 0, got_pass_pct: 0, confirmed: 0, confirmed_pct: 0 },
      }),
    );

    renderWithToast(
      <WalletsReportsTab isActive eventId="evt-1" timezone="Europe/Warsaw" walletPlatforms={{ apple: true, google: true, samsung: true, any: true }} />,
    );

    expect(await screen.findByText("No wallet passes yet")).toBeTruthy();
    expect(
      screen.getByText(
        "This card fills in once attendees start adding their ticket to Apple or Google Wallet.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("Wallet adoption")).toBeNull();
  });
});
