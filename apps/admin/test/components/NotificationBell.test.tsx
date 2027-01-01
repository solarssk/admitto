// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NotificationBell, resetNotificationBellCache } from "../../src/components/NotificationBell.js";
import type { NotificationDto } from "../../src/api/types.js";
import { renderWithToast, timeText } from "../test-utils.js";

const fetchAccountNotifications = vi.fn();
const fetchAccountNotificationsUnreadCount = vi.fn();
const markAccountNotificationRead = vi.fn();
const markAllAccountNotificationsRead = vi.fn();
const clearAllAccountNotifications = vi.fn();

vi.mock("../../src/api/client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/api/client.js")>();
  return {
    ...actual,
    fetchAccountNotifications: (...args: unknown[]) => fetchAccountNotifications(...args),
    fetchAccountNotificationsUnreadCount: (...args: unknown[]) => fetchAccountNotificationsUnreadCount(...args),
    markAccountNotificationRead: (...args: unknown[]) => markAccountNotificationRead(...args),
    markAllAccountNotificationsRead: (...args: unknown[]) => markAllAccountNotificationsRead(...args),
    clearAllAccountNotifications: (...args: unknown[]) => clearAllAccountNotifications(...args),
  };
});

function makeNotification(overrides: Partial<NotificationDto> = {}): NotificationDto {
  return {
    id: "notif-1",
    organization_name: "Demo Org",
    notification_type: "auth.login.repeated_failures",
    severity: "error",
    title: "5 consecutive failed sign-in attempts",
    body: "5 consecutive failed sign-in attempts on admin@example.com.",
    details: [],
    created_at: "2026-09-10T10:00:00.000Z",
    read_at: null,
    ...overrides,
  };
}

function openBell() {
  fireEvent.click(screen.getByRole("button", { name: /Notifications/ }));
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
  resetNotificationBellCache();
});

describe("NotificationBell trigger", () => {
  it("stays visible with no badge when there are zero unread notifications", async () => {
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 0 });

    renderWithToast(<NotificationBell />);
    await act(async () => {});

    expect(screen.getByRole("button", { name: "Notifications" })).toBeTruthy();
    expect(screen.queryByText("0")).toBeNull();
  });

  it("shows the unread count on the badge", async () => {
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 3 });

    renderWithToast(<NotificationBell />);
    await act(async () => {});

    expect(screen.getByRole("button", { name: "Notifications, 3 unread" })).toBeTruthy();
    expect(screen.getByText("3")).toBeTruthy();
  });

  it("keeps showing the last-known count across a remount instead of flashing back to 0", async () => {
    // StaffShell (this component's parent) is mounted separately by each top-level shell
    // (EventsListShell/AdminShell/OperatorShell/InstanceSettingsShell), so NotificationBell
    // genuinely remounts on every switch between them - the bug this cache fixes (PO report).
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 5 });

    const { unmount } = renderWithToast(<NotificationBell />);
    await act(async () => {});
    expect(screen.getByRole("button", { name: "Notifications, 5 unread" })).toBeTruthy();
    unmount();

    fetchAccountNotificationsUnreadCount.mockClear();
    renderWithToast(<NotificationBell />);

    expect(screen.getByRole("button", { name: "Notifications, 5 unread" })).toBeTruthy();
    expect(fetchAccountNotificationsUnreadCount).not.toHaveBeenCalled();
  });

  it("caps a large unread count at 99+", async () => {
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 150 });

    renderWithToast(<NotificationBell />);
    await act(async () => {});

    expect(screen.getByText("99+")).toBeTruthy();
  });
});

describe("NotificationBell dropdown", () => {
  it("fetches the list only once per open, not on every render", async () => {
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 0 });
    fetchAccountNotifications.mockResolvedValue({ notifications: [], unread_count: 0 });

    renderWithToast(<NotificationBell />);
    await act(async () => {});

    openBell();
    await waitFor(() => expect(fetchAccountNotifications).toHaveBeenCalledTimes(1));
  });

  it("shows an empty state when there are no notifications at all", async () => {
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 0 });
    fetchAccountNotifications.mockResolvedValue({ notifications: [], unread_count: 0 });

    renderWithToast(<NotificationBell />);
    await act(async () => {});
    openBell();

    expect(await screen.findByText("You’re all caught up.")).toBeTruthy();
  });

  it("shows no tooltip for the first control when the bell is opened with a pointer: the focus it gets by script has nothing to announce", async () => {
    // jsdom answers `:focus-visible` from the last input event it saw, which an earlier test may have left behind.
    const realMatches = Element.prototype.matches;
    const spy = vi.spyOn(Element.prototype, "matches").mockImplementation(function (this: Element, selector: string) {
      return selector === ":focus-visible" ? false : realMatches.call(this, selector);
    });
    try {
      fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 1 });
      fetchAccountNotifications.mockResolvedValue({ notifications: [makeNotification()], unread_count: 1 });

      renderWithToast(<NotificationBell />);
      await act(async () => {});
      openBell();
      await screen.findByText("5 consecutive failed sign-in attempts");

      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Mark all as read" }));
      expect(screen.queryByRole("tooltip")).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

  it("lists notifications with their organization name and severity", async () => {
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 1 });
    fetchAccountNotifications.mockResolvedValue({
      notifications: [makeNotification()],
      unread_count: 1,
    });

    renderWithToast(<NotificationBell />);
    await act(async () => {});
    openBell();

    await screen.findByText("5 consecutive failed sign-in attempts");
    expect(screen.getByText(/Demo Org/)).toBeTruthy();
  });

  it("marks an unread notification read on click and decrements the badge", async () => {
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 1 });
    fetchAccountNotifications.mockResolvedValue({
      notifications: [makeNotification()],
      unread_count: 1,
    });
    markAccountNotificationRead.mockResolvedValue({ unread_count: 0 });

    renderWithToast(<NotificationBell />);
    await act(async () => {});
    openBell();
    await screen.findByText("5 consecutive failed sign-in attempts");

    fireEvent.click(screen.getByRole("menuitem", { name: /5 consecutive failed sign-in attempts/ }));

    // The actual network call is queued (fires on the next microtask, not synchronously in the
    // click handler) so two mark-read/mark-all-read mutations can never run concurrently.
    await waitFor(() => expect(markAccountNotificationRead).toHaveBeenCalledWith("notif-1"));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Notifications" })).toBeTruthy();
    });
  });

  it("carries the decremented count into a later remount, not the stale pre-read value", async () => {
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 1 });
    fetchAccountNotifications.mockResolvedValue({
      notifications: [makeNotification()],
      unread_count: 1,
    });
    markAccountNotificationRead.mockResolvedValue({ unread_count: 0 });

    const { unmount } = renderWithToast(<NotificationBell />);
    await act(async () => {});
    openBell();
    await screen.findByText("5 consecutive failed sign-in attempts");
    fireEvent.click(screen.getByRole("menuitem", { name: /5 consecutive failed sign-in attempts/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Notifications" })).toBeTruthy());
    unmount();

    fetchAccountNotificationsUnreadCount.mockClear();
    renderWithToast(<NotificationBell />);

    expect(screen.getByRole("button", { name: "Notifications" })).toBeTruthy();
    expect(fetchAccountNotificationsUnreadCount).not.toHaveBeenCalled();
  });

  it("does not re-mark an already-read notification on click", async () => {
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 0 });
    fetchAccountNotifications.mockResolvedValue({
      notifications: [makeNotification({ read_at: "2026-09-10T11:00:00.000Z" })],
      unread_count: 0,
    });

    renderWithToast(<NotificationBell />);
    await act(async () => {});
    openBell();
    await screen.findByText("5 consecutive failed sign-in attempts");

    fireEvent.click(screen.getByRole("menuitem", { name: /5 consecutive failed sign-in attempts/ }));

    expect(markAccountNotificationRead).not.toHaveBeenCalled();
  });

  it("shows a retry action when the list fails to load, and retrying loads it", async () => {
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 0 });
    fetchAccountNotifications.mockRejectedValueOnce(new Error("boom"));

    renderWithToast(<NotificationBell />);
    await act(async () => {});
    openBell();
    expect(await screen.findByText("Could not load notifications.")).toBeTruthy();
    expect(screen.getByText("Could not load notifications.").closest("[role='alert']")).not.toBeNull();
    // The failure has the glyph a failed load has everywhere, so it is not taken for the empty list's bell-off.
    const failureGlyph = screen.getByRole("alert").querySelector("i.ti-circle-x");
    expect(failureGlyph?.getAttribute("aria-hidden")).toBe("true");
    expect(failureGlyph?.nextElementSibling?.textContent).toBe("Could not load notifications.");

    fetchAccountNotifications.mockResolvedValueOnce({ notifications: [], unread_count: 0 });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("You’re all caught up.")).toBeTruthy();
  });

  it("reports the failure and keeps the row unread when marking one as read fails", async () => {
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 2 });
    fetchAccountNotifications.mockResolvedValue({
      notifications: [
        makeNotification(),
        makeNotification({
          id: "notif-2",
          title: "MFA break-glass used",
          body: "An operator used the emergency two-factor bypass.",
        }),
      ],
      unread_count: 2,
    });
    markAccountNotificationRead.mockRejectedValue(new Error("network down"));

    renderWithToast(<NotificationBell />);
    await act(async () => {});
    openBell();
    await screen.findByText("5 consecutive failed sign-in attempts");

    fireEvent.click(screen.getByRole("menuitem", { name: /5 consecutive failed sign-in attempts/ }));

    expect(await screen.findByText("Failed to mark notification as read.")).toBeTruthy();
    // Both optimistic updates (the row's read_at and the badge count) must roll back on
    // rejection - previously only the toast fired, leaving the row shown as read and the badge
    // decremented even though the server never confirmed it (bot review finding).
    expect(screen.getByRole("button", { name: "Notifications, 2 unread" })).toBeTruthy();
    expect(
      screen.getByRole("menuitem", { name: /5 consecutive failed sign-in attempts/ }).className,
    ).toContain("notif-bell__row--unread");
    // The other notification, never clicked, must stay exactly as it was.
    expect(
      screen.getByRole("menuitem", { name: /MFA break-glass used/ }).className,
    ).toContain("notif-bell__row--unread");
  });

  it("queues mark-read behind a pending poll tick, so the poll can never apply a stale count after it", async () => {
    // No waitFor/findBy* below (they poll via real setTimeout internally, which never fires
    // under fake timers and just times the test out) - every async settle point uses a direct
    // act() instead, same convention as the "NotificationBell polling" describe block below.
    vi.useFakeTimers();
    fetchAccountNotificationsUnreadCount.mockResolvedValueOnce({ unread_count: 2 });
    fetchAccountNotifications.mockResolvedValue({
      notifications: [makeNotification()],
      unread_count: 2,
    });
    markAccountNotificationRead.mockResolvedValue({ unread_count: 1 });

    renderWithToast(<NotificationBell />);
    await act(async () => {});
    expect(screen.getByRole("button", { name: "Notifications, 2 unread" })).toBeTruthy();

    // Open the dropdown before the poll tick, so the list is already loaded and the shared queue
    // is empty when the poll starts.
    fireEvent.click(screen.getByRole("button", { name: "Notifications, 2 unread" }));
    await act(async () => {});

    // The next poll tick (30s later) starts a request that stays pending until resolvePoll runs -
    // simulates it still being in flight when the user marks something read.
    let resolvePoll: (value: { unread_count: number }) => void = () => {};
    fetchAccountNotificationsUnreadCount.mockImplementationOnce(
      () => new Promise((resolve) => { resolvePoll = resolve; }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });

    // The poll's own request is now queued/in-flight - the click's own mark-read call is queued
    // behind it and must not fire yet (the shared queue, not generation numbers, is what
    // prevents a stale poll from ever outliving a newer mutation now).
    fireEvent.click(screen.getByRole("menuitem", { name: /5 consecutive failed sign-in attempts/ }));
    await act(async () => {});
    expect(markAccountNotificationRead).not.toHaveBeenCalled();

    await act(async () => {
      resolvePoll({ unread_count: 2 });
    });

    // Only now does the queued mark-read actually run, and its response is the final word.
    await act(async () => {});
    expect(markAccountNotificationRead).toHaveBeenCalledWith("notif-1");
    expect(screen.getByRole("button", { name: "Notifications, 1 unread" })).toBeTruthy();
  });

  it("queues a dropdown reopen behind a pending mutation instead of showing stale list data", async () => {
    // Regression test for the Codex review finding: reopening the dropdown while a mark-read is
    // still in flight used to start a second, unqueued list fetch that could apply a pre-mutation
    // snapshot after the mutation's own optimistic update, silently un-reading the row again.
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 1 });
    fetchAccountNotifications.mockResolvedValueOnce({
      notifications: [makeNotification()],
      unread_count: 1,
    });
    let resolveMarkRead: (value: { unread_count: number }) => void = () => {};
    markAccountNotificationRead.mockImplementationOnce(
      () => new Promise((resolve) => { resolveMarkRead = resolve; }),
    );

    renderWithToast(<NotificationBell />);
    await act(async () => {});
    openBell();
    await screen.findByText("5 consecutive failed sign-in attempts");

    fireEvent.click(screen.getByRole("menuitem", { name: /5 consecutive failed sign-in attempts/ }));
    await act(async () => {});
    expect(fetchAccountNotifications).toHaveBeenCalledTimes(1);

    // Close, then reopen while the mark-read is still pending - queues a second list fetch.
    openBell();
    fetchAccountNotifications.mockResolvedValueOnce({
      notifications: [makeNotification()],
      unread_count: 1,
    });
    openBell();
    await act(async () => {});

    // The reopen's own fetch must stay queued behind the still-pending mutation.
    expect(fetchAccountNotifications).toHaveBeenCalledTimes(1);

    resolveMarkRead({ unread_count: 0 });
    await act(async () => {});

    await waitFor(() => expect(fetchAccountNotifications).toHaveBeenCalledTimes(2));
  });

  it("shows a toast when 'Mark all as read' fails", async () => {
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 1 });
    fetchAccountNotifications.mockResolvedValue({
      notifications: [makeNotification()],
      unread_count: 1,
    });
    markAllAccountNotificationsRead.mockRejectedValue(new Error("network down"));

    renderWithToast(<NotificationBell />);
    await act(async () => {});
    openBell();
    await screen.findByText("5 consecutive failed sign-in attempts");

    fireEvent.click(screen.getByRole("button", { name: "Mark all as read" }));

    expect(await screen.findByText("Failed to mark all as read.")).toBeTruthy();
  });

  it("marks every unread notification read via 'Mark all as read'", async () => {
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 2 });
    fetchAccountNotifications.mockResolvedValue({
      notifications: [
        makeNotification({ id: "notif-1" }),
        makeNotification({ id: "notif-2", title: "MFA break-glass used" }),
      ],
      unread_count: 2,
    });
    markAllAccountNotificationsRead.mockResolvedValue({ updated_count: 2, unread_count: 0 });

    renderWithToast(<NotificationBell />);
    await act(async () => {});
    openBell();
    await screen.findByText("MFA break-glass used");

    fireEvent.click(screen.getByRole("button", { name: "Mark all as read" }));

    await waitFor(() => expect(markAllAccountNotificationsRead).toHaveBeenCalled());
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Notifications" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Mark all as read" })).toBeNull();
    });
  });

  it("leaves other notifications untouched when marking one read", async () => {
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 2 });
    fetchAccountNotifications.mockResolvedValue({
      notifications: [
        makeNotification({ id: "notif-1" }),
        makeNotification({ id: "notif-2", title: "MFA break-glass used" }),
      ],
      unread_count: 2,
    });
    markAccountNotificationRead.mockResolvedValue({ unread_count: 1 });

    renderWithToast(<NotificationBell />);
    await act(async () => {});
    openBell();
    await screen.findByText("MFA break-glass used");

    fireEvent.click(screen.getByRole("menuitem", { name: /^5 consecutive failed sign-in attempts/ }));

    await waitFor(() => expect(markAccountNotificationRead).toHaveBeenCalledWith("notif-1"));
    const otherRow = screen.getByRole("menuitem", { name: /MFA break-glass used/ });
    expect(otherRow.className).toContain("notif-bell__row--unread");
  });

  it("serializes two quick mark-read clicks so the badge settles on the true final count", async () => {
    // Regression test for the bot review finding: without a queue, two concurrent mark-read
    // requests can resolve out of order, and discarding by generation/start-order alone could
    // throw away the one whose *server-side write* actually happened last (the truly fresh
    // count), leaving the badge stuck at a wrong value until the next poll. Serializing removes
    // the ambiguity entirely - the second click's own request cannot even start until the first
    // one has fully resolved.
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 2 });
    fetchAccountNotifications.mockResolvedValue({
      notifications: [
        makeNotification({ id: "notif-1" }),
        makeNotification({
          id: "notif-2",
          title: "MFA break-glass used",
          body: "An operator used the emergency two-factor bypass.",
        }),
      ],
      unread_count: 2,
    });
    let resolveFirst: (value: { unread_count: number }) => void = () => {};
    markAccountNotificationRead.mockImplementationOnce(
      () => new Promise((resolve) => { resolveFirst = resolve; }),
    );

    renderWithToast(<NotificationBell />);
    await act(async () => {});
    openBell();
    await screen.findByText("MFA break-glass used");

    fireEvent.click(screen.getByRole("menuitem", { name: /^5 consecutive failed sign-in attempts/ }));
    await waitFor(() => expect(markAccountNotificationRead).toHaveBeenCalledWith("notif-1"));

    markAccountNotificationRead.mockResolvedValueOnce({ unread_count: 0 });
    fireEvent.click(screen.getByRole("menuitem", { name: /MFA break-glass used/ }));

    // The second click's own network call must stay queued - not fired concurrently - while the
    // first one is still pending.
    await act(async () => {});
    expect(markAccountNotificationRead).toHaveBeenCalledTimes(1);

    // The first (slower) call resolves with a count that was already stale by the time it
    // arrives (notif-2 wasn't marked read server-side yet when it was computed) - the queue
    // means the second call only starts, and its own genuinely fresher count only applies,
    // after this one is fully done.
    resolveFirst({ unread_count: 1 });

    await waitFor(() => expect(markAccountNotificationRead).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole("button", { name: "Notifications" })).toBeTruthy());
  });

  it("falls back to a generic icon for a severity not in the icon map", async () => {
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 1 });
    fetchAccountNotifications.mockResolvedValue({
      notifications: [makeNotification({ severity: "unknown" as NotificationDto["severity"] })],
      unread_count: 1,
    });

    renderWithToast(<NotificationBell />);
    await act(async () => {});
    openBell();
    await screen.findByText("5 consecutive failed sign-in attempts");

    expect(document.querySelector(".ti-info-circle")).toBeTruthy();
  });

  it("omits the organization prefix when a notification has no organization_name", async () => {
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 1 });
    fetchAccountNotifications.mockResolvedValue({
      notifications: [makeNotification({ organization_name: null })],
      unread_count: 1,
    });

    renderWithToast(<NotificationBell />);
    await act(async () => {});
    openBell();
    await screen.findByText("5 consecutive failed sign-in attempts");

    expect(screen.queryByText(/Demo Org/)).toBeNull();
  });
});

describe("NotificationBell abort races", () => {
  it("does not update state after unmounting mid-poll", async () => {
    let resolveCount: (value: { unread_count: number }) => void = () => {};
    fetchAccountNotificationsUnreadCount.mockImplementation(
      () => new Promise((resolve) => { resolveCount = resolve; }),
    );

    const { unmount } = renderWithToast(<NotificationBell />);
    await act(async () => {});
    unmount();

    await act(async () => {
      resolveCount({ unread_count: 7 });
      await Promise.resolve();
    });
    // No crash and nothing left to query - the effect's own AbortController was already
    // aborted by unmount's cleanup, so the resolved promise's `if (ac.signal.aborted) return;`
    // guard discards it instead of calling setState on an unmounted component.
    expect(screen.queryByRole("button", { name: /Notifications/ })).toBeNull();
  });

  it("does not update state after unmounting mid-clear-all", async () => {
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 1 });
    fetchAccountNotifications.mockResolvedValue({
      notifications: [makeNotification()],
      unread_count: 1,
    });
    let resolveClear: (value: { cleared_count: number; unread_count: number }) => void = () => {};
    clearAllAccountNotifications.mockImplementation(
      () => new Promise((resolve) => { resolveClear = resolve; }),
    );

    const { unmount } = renderWithToast(<NotificationBell />);
    await act(async () => {});
    openBell();
    await screen.findByText("5 consecutive failed sign-in attempts");
    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    const dialog = await screen.findByRole("dialog", { name: "Clear all notifications?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Clear all notifications" }));
    await act(async () => {});
    unmount();

    await act(async () => {
      resolveClear({ cleared_count: 1, unread_count: 0 });
      await Promise.resolve();
    });
    // No crash - the isMountedRef guard inside handleClearAll discards the late response
    // instead of calling setState on an unmounted component.
    expect(screen.queryByRole("button", { name: /Notifications/ })).toBeNull();
  });

  it("does not update state after unmounting mid-clear-all when the request fails", async () => {
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 1 });
    fetchAccountNotifications.mockResolvedValue({
      notifications: [makeNotification()],
      unread_count: 1,
    });
    let rejectClear: (err: Error) => void = () => {};
    clearAllAccountNotifications.mockImplementation(
      () => new Promise((_resolve, reject) => { rejectClear = reject; }),
    );

    const { unmount } = renderWithToast(<NotificationBell />);
    await act(async () => {});
    openBell();
    await screen.findByText("5 consecutive failed sign-in attempts");
    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    const dialog = await screen.findByRole("dialog", { name: "Clear all notifications?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Clear all notifications" }));
    await act(async () => {});
    unmount();

    await act(async () => {
      rejectClear(new Error("network down"));
      await Promise.resolve();
    });
    // No crash, and no attempt to set clearError on the now-unmounted component.
    expect(screen.queryByRole("button", { name: /Notifications/ })).toBeNull();
  });

  it("discards a list fetch that resolves after the dropdown has already closed", async () => {
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 1 });
    let resolveList: (value: { notifications: NotificationDto[]; unread_count: number }) => void = () => {};
    fetchAccountNotifications.mockImplementation(
      () => new Promise((resolve) => { resolveList = resolve; }),
    );

    renderWithToast(<NotificationBell />);
    await act(async () => {});
    openBell();
    await act(async () => {});
    openBell();

    await act(async () => {
      resolveList({ notifications: [makeNotification()], unread_count: 1 });
      await Promise.resolve();
    });
    // Closed before the fetch resolved - the stale response must not reopen or repopulate the
    // panel via the aborted request's own state updates.
    expect(screen.queryByText("5 consecutive failed sign-in attempts")).toBeNull();
  });
});

describe("NotificationBell polling", () => {
  it("keeps the last-known unread count when a background poll tick fails", async () => {
    vi.useFakeTimers();
    fetchAccountNotificationsUnreadCount.mockResolvedValueOnce({ unread_count: 2 });
    fetchAccountNotificationsUnreadCount.mockRejectedValueOnce(new Error("transient network error"));

    renderWithToast(<NotificationBell />);
    await act(async () => {});
    expect(screen.getByRole("button", { name: "Notifications, 2 unread" })).toBeTruthy();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });

    expect(fetchAccountNotificationsUnreadCount).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("button", { name: "Notifications, 2 unread" })).toBeTruthy();
  });

  it("re-polls the unread count automatically ~30s after the initial load", async () => {
    vi.useFakeTimers();
    fetchAccountNotificationsUnreadCount.mockResolvedValueOnce({ unread_count: 1 });
    fetchAccountNotificationsUnreadCount.mockResolvedValueOnce({ unread_count: 4 });

    renderWithToast(<NotificationBell />);
    await act(async () => {});
    expect(screen.getByRole("button", { name: "Notifications, 1 unread" })).toBeTruthy();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });

    expect(screen.getByRole("button", { name: "Notifications, 4 unread" })).toBeTruthy();
  });

  it("stops polling once unmounted", async () => {
    vi.useFakeTimers();
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 1 });

    const { unmount } = renderWithToast(<NotificationBell />);
    await act(async () => {});
    expect(fetchAccountNotificationsUnreadCount).toHaveBeenCalledTimes(1);

    unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    expect(fetchAccountNotificationsUnreadCount).toHaveBeenCalledTimes(1);
  });
});

describe("Clear all", () => {
  it("does not show a Clear all trigger when the list is empty", async () => {
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 0 });
    fetchAccountNotifications.mockResolvedValue({ notifications: [], unread_count: 0 });

    renderWithToast(<NotificationBell />);
    await act(async () => {});
    openBell();
    await screen.findByText("You’re all caught up.");

    expect(screen.queryByRole("button", { name: "Clear all" })).toBeNull();
  });

  it("shows a Clear all trigger even when every notification is already read", async () => {
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 0 });
    fetchAccountNotifications.mockResolvedValue({
      notifications: [makeNotification({ read_at: "2026-09-10T11:00:00.000Z" })],
      unread_count: 0,
    });

    renderWithToast(<NotificationBell />);
    await act(async () => {});
    openBell();
    await screen.findByText("5 consecutive failed sign-in attempts");

    expect(screen.getByRole("button", { name: "Clear all" })).toBeTruthy();
    // No unread rows - "Mark all as read" must not appear alongside it.
    expect(screen.queryByRole("button", { name: "Mark all as read" })).toBeNull();
  });

  it("asks for confirmation before clearing, and does nothing on Cancel", async () => {
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 1 });
    fetchAccountNotifications.mockResolvedValue({
      notifications: [makeNotification()],
      unread_count: 1,
    });

    renderWithToast(<NotificationBell />);
    await act(async () => {});
    openBell();
    await screen.findByText("5 consecutive failed sign-in attempts");

    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    const dialog = await screen.findByRole("dialog", { name: "Clear all notifications?" });

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(clearAllAccountNotifications).not.toHaveBeenCalled();
    expect(screen.getByText("5 consecutive failed sign-in attempts")).toBeTruthy();
  });

  it("closes only the confirm dialog on Escape, leaving the dropdown open behind it (bot review finding)", async () => {
    // Regression test: the dropdown's own useDropdownMenu instance used to stay registered in
    // openDropdownCount the whole time the dialog was open, so ConfirmDialog's Escape handler
    // always stepped aside (thinking a nested combobox was open) and the dropdown's own
    // bubble-phase Escape handler closed the panel instead, leaving the dialog orphaned.
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 1 });
    fetchAccountNotifications.mockResolvedValue({
      notifications: [makeNotification()],
      unread_count: 1,
    });

    renderWithToast(<NotificationBell />);
    await act(async () => {});
    openBell();
    await screen.findByText("5 consecutive failed sign-in attempts");

    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    await screen.findByRole("dialog", { name: "Clear all notifications?" });

    fireEvent.keyDown(document, { key: "Escape" });

    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Clear all notifications?" })).toBeNull(),
    );
    expect(clearAllAccountNotifications).not.toHaveBeenCalled();
    // The dropdown itself must still be open behind the now-closed dialog, not also closed by the
    // same Escape press.
    expect(screen.getByText("5 consecutive failed sign-in attempts")).toBeTruthy();
  });

  it("ignores Escape while the delete is still in flight, so a slow request can't be cancelled after it's already unabortably running (bot review finding)", async () => {
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 1 });
    fetchAccountNotifications.mockResolvedValue({
      notifications: [makeNotification()],
      unread_count: 1,
    });
    let resolveClear: (value: { cleared_count: number; unread_count: number }) => void = () => {};
    clearAllAccountNotifications.mockImplementation(
      () => new Promise((resolve) => { resolveClear = resolve; }),
    );

    renderWithToast(<NotificationBell />);
    await act(async () => {});
    openBell();
    await screen.findByText("5 consecutive failed sign-in attempts");

    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    const dialog = await screen.findByRole("dialog", { name: "Clear all notifications?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Clear all notifications" }));
    await act(async () => {});

    // The request is still pending - Escape must not close the dialog out from under it.
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("dialog", { name: "Clear all notifications?" })).toBeTruthy();

    await act(async () => {
      resolveClear({ cleared_count: 1, unread_count: 0 });
      await Promise.resolve();
    });
    await screen.findByText("You’re all caught up.");
  });

  it("shows the empty state (not a stale load error) after clearing all, even when an earlier refresh had failed (bot review finding)", async () => {
    // If the list loaded once, a later refresh failed (listError set) while the old notifications
    // stayed in state, the header's Clear all trigger remains visible (it only checks
    // notifications.length, not listError). Confirming must not leave the dropdown showing
    // "Could not load notifications" on top of the now-correctly-empty list.
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 1 });
    fetchAccountNotifications
      .mockResolvedValueOnce({ notifications: [makeNotification()], unread_count: 1 })
      .mockRejectedValueOnce(new Error("network down"));
    clearAllAccountNotifications.mockResolvedValue({ cleared_count: 1, unread_count: 0 });

    renderWithToast(<NotificationBell />);
    await act(async () => {});
    openBell();
    await screen.findByText("5 consecutive failed sign-in attempts");
    openBell(); // close
    openBell(); // reopen - triggers the second, rejecting fetchAccountNotifications call
    await screen.findByText("Could not load notifications.");

    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    const dialog = await screen.findByRole("dialog", { name: "Clear all notifications?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Clear all notifications" }));

    await waitFor(() => expect(clearAllAccountNotifications).toHaveBeenCalled());
    await screen.findByText("You’re all caught up.");
    expect(screen.queryByText("Could not load notifications.")).toBeNull();
  });

  it("permanently clears the list and shows the empty state after confirming", async () => {
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 1 });
    fetchAccountNotifications.mockResolvedValue({
      notifications: [makeNotification()],
      unread_count: 1,
    });
    clearAllAccountNotifications.mockResolvedValue({ cleared_count: 1, unread_count: 0 });

    renderWithToast(<NotificationBell />);
    await act(async () => {});
    openBell();
    await screen.findByText("5 consecutive failed sign-in attempts");

    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    const dialog = await screen.findByRole("dialog", { name: "Clear all notifications?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Clear all notifications" }));

    await waitFor(() => expect(clearAllAccountNotifications).toHaveBeenCalled());
    await screen.findByText("You’re all caught up.");
    expect(screen.queryByText("5 consecutive failed sign-in attempts")).toBeNull();
    expect(screen.getByRole("button", { name: "Notifications" })).toBeTruthy();
  });

  it("applies the server's re-queried unread_count after clearing, not a hardcoded 0 (bot review finding)", async () => {
    // InAppChannel can insert a fresh unread notification between the server's delete and its
    // response - the badge must reflect that real count, not assume clearing always means 0.
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 1 });
    fetchAccountNotifications.mockResolvedValue({
      notifications: [makeNotification()],
      unread_count: 1,
    });
    clearAllAccountNotifications.mockResolvedValue({ cleared_count: 1, unread_count: 1 });

    renderWithToast(<NotificationBell />);
    await act(async () => {});
    openBell();
    await screen.findByText("5 consecutive failed sign-in attempts");

    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    const dialog = await screen.findByRole("dialog", { name: "Clear all notifications?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Clear all notifications" }));

    await waitFor(() => expect(clearAllAccountNotifications).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Notifications, 1 unread" })).toBeTruthy(),
    );
  });

  it("keeps the dialog open and shows the error inside it (not a toast) when clearing fails", async () => {
    // ConfirmDialog now sits above the toast stack (--z-modal > --z-toast, the z-index fix
    // elsewhere in this round), so a toast-only failure message would render invisibly behind the
    // dialog's own backdrop - the error must show inside the still-open dialog instead (bot review
    // finding), matching AGENTS.md's own toast-vs-inline convention for ConfirmDialog.
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 1 });
    fetchAccountNotifications.mockResolvedValue({
      notifications: [makeNotification()],
      unread_count: 1,
    });
    clearAllAccountNotifications.mockRejectedValue(new Error("network down"));

    renderWithToast(<NotificationBell />);
    await act(async () => {});
    openBell();
    await screen.findByText("5 consecutive failed sign-in attempts");

    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    const dialog = await screen.findByRole("dialog", { name: "Clear all notifications?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Clear all notifications" }));

    await within(dialog).findByText("Failed to clear notifications.");
    // Exactly one copy of the message - inside the dialog, not also duplicated as a toast.
    expect(screen.getAllByText("Failed to clear notifications.")).toHaveLength(1);
    expect(screen.getByRole("dialog", { name: "Clear all notifications?" })).toBeTruthy();
    expect(screen.getByText("5 consecutive failed sign-in attempts")).toBeTruthy();
  });

  it("refetches the list instead of assuming it's empty when the server reports a nonzero unread_count after clearing (bot review finding)", async () => {
    // InAppChannel can insert a fresh notification between the server's delete and its response -
    // the endpoint then correctly reports a nonzero unread_count, and the client must not still
    // show "You're all caught up" while the badge disagrees.
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 1 });
    fetchAccountNotifications.mockResolvedValueOnce({
      notifications: [makeNotification()],
      unread_count: 1,
    });
    clearAllAccountNotifications.mockResolvedValue({ cleared_count: 1, unread_count: 1 });

    renderWithToast(<NotificationBell />);
    await act(async () => {});
    openBell();
    await screen.findByText("5 consecutive failed sign-in attempts");

    fetchAccountNotifications.mockResolvedValueOnce({
      notifications: [makeNotification({ id: "notif-2", title: "New alert since the clear" })],
      unread_count: 1,
    });

    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    const dialog = await screen.findByRole("dialog", { name: "Clear all notifications?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Clear all notifications" }));

    await waitFor(() => expect(clearAllAccountNotifications).toHaveBeenCalled());
    await screen.findByText("New alert since the clear");
    expect(screen.queryByText("You’re all caught up.")).toBeNull();
    expect(screen.getByRole("button", { name: "Notifications, 1 unread" })).toBeTruthy();
  });
});

const LONG_BODY =
  "Your account signed in from Singapore, Singapore using Chrome / macOS, not seen in this account's recent successful logins. If this wasn't you, secure your account immediately. (IP 203.0.113.7 at 2026-09-18 05:39:23 UTC)";

async function openBellWith(notifications: NotificationDto[]) {
  fetchAccountNotificationsUnreadCount.mockResolvedValue({
    unread_count: notifications.filter((n) => !n.read_at).length,
  });
  fetchAccountNotifications.mockResolvedValue({
    notifications,
    unread_count: notifications.filter((n) => !n.read_at).length,
  });
  markAccountNotificationRead.mockResolvedValue({ unread_count: 0 });
  renderWithToast(<NotificationBell />);
  await act(async () => {});
  openBell();
  await screen.findByRole("menuitem", { name: /You signed in from a new location/ });
}

describe("Notification detail dialog", () => {
  const notification = () =>
    makeNotification({
      id: "notif-long",
      severity: "warn",
      title: "You signed in from a new location",
      body: LONG_BODY,
    });

  it("opens the full, untruncated message when a row is clicked", async () => {
    await openBellWith([notification()]);

    fireEvent.click(screen.getByRole("menuitem", { name: /You signed in from a new location/ }));

    const dialog = await screen.findByRole("dialog", { name: "You signed in from a new location" });
    expect(within(dialog).getByText(LONG_BODY)).toBeTruthy();
    expect(within(dialog).getByText("Details")).toBeTruthy();
    expect(within(dialog).getByText("Organisation")).toBeTruthy();
    expect(within(dialog).getByText("Demo Org")).toBeTruthy();
    expect(within(dialog).getByText("Received")).toBeTruthy();
    // Same standard as Sessions and the Audit log: UTC on top, the viewer's local time beneath.
    expect(within(dialog).getByText(timeText("2026-09-10 10:00:00 UTC"))).toBeTruthy();
    expect(within(dialog).getByText(/Your local time:/)).toBeTruthy();
  });

  it("still marks an unread notification as read when opening it", async () => {
    await openBellWith([notification()]);

    fireEvent.click(screen.getByRole("menuitem", { name: /You signed in from a new location/ }));

    await screen.findByRole("dialog", { name: "You signed in from a new location" });
    await waitFor(() => expect(markAccountNotificationRead).toHaveBeenCalledWith("notif-long"));
  });

  it("opens an already-read notification without marking it read again", async () => {
    await openBellWith([{ ...notification(), read_at: "2026-09-10T10:05:00.000Z" }]);

    fireEvent.click(screen.getByRole("menuitem", { name: /You signed in from a new location/ }));

    await screen.findByRole("dialog", { name: "You signed in from a new location" });
    expect(markAccountNotificationRead).not.toHaveBeenCalled();
  });

  it("omits the organisation line when the notification has none", async () => {
    await openBellWith([{ ...notification(), organization_name: null }]);

    fireEvent.click(screen.getByRole("menuitem", { name: /You signed in from a new location/ }));

    const dialog = await screen.findByRole("dialog", { name: "You signed in from a new location" });
    expect(within(dialog).queryByText("Organisation")).toBeNull();
    expect(within(dialog).getByText("Received")).toBeTruthy();
  });

  it("closes only the dialog with the Close button, leaving the dropdown open", async () => {
    await openBellWith([notification()]);
    fireEvent.click(screen.getByRole("menuitem", { name: /You signed in from a new location/ }));
    const dialog = await screen.findByRole("dialog", { name: "You signed in from a new location" });

    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("menuitem", { name: /You signed in from a new location/ })).toBeTruthy();
  });

  it("closes only the dialog on Escape, leaving the dropdown open behind it", async () => {
    // Same regression the Clear-all dialog guards against: the dropdown must step aside for the
    // dialog's own Escape handling instead of closing the panel out from under it.
    await openBellWith([notification()]);
    fireEvent.click(screen.getByRole("menuitem", { name: /You signed in from a new location/ }));
    await screen.findByRole("dialog", { name: "You signed in from a new location" });

    fireEvent.keyDown(document, { key: "Escape" });

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("menuitem", { name: /You signed in from a new location/ })).toBeTruthy();
  });

  it("closes the dialog when the backdrop is clicked, leaving the dropdown open", async () => {
    await openBellWith([notification()]);
    fireEvent.click(screen.getByRole("menuitem", { name: /You signed in from a new location/ }));
    const dialog = await screen.findByRole("dialog", { name: "You signed in from a new location" });

    const backdrop = dialog.querySelector(".at-modal-backdrop");
    expect(backdrop).toBeTruthy();
    fireEvent.click(backdrop as Element);

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("menuitem", { name: /You signed in from a new location/ })).toBeTruthy();
  });

  it("shows a failed mark-as-read inside the dialog, where the toast stack would sit hidden beneath it", async () => {
    markAccountNotificationRead.mockRejectedValue(new Error("network down"));
    await openBellWith([notification()]);
    markAccountNotificationRead.mockRejectedValue(new Error("network down"));

    fireEvent.click(screen.getByRole("menuitem", { name: /You signed in from a new location/ }));

    const dialog = await screen.findByRole("dialog", { name: "You signed in from a new location" });
    const alert = await within(dialog).findByRole("alert");
    expect(alert.textContent).toContain("Failed to mark notification as read.");
    // Once, inside the dialog - not also as a toast rendered under it.
    expect(screen.getAllByText("Failed to mark notification as read.")).toHaveLength(1);
  });

  it("does not carry a previous failure into the next time the dialog opens", async () => {
    await openBellWith([notification()]);
    markAccountNotificationRead.mockRejectedValueOnce(new Error("network down"));
    fireEvent.click(screen.getByRole("menuitem", { name: /You signed in from a new location/ }));
    const first = await screen.findByRole("dialog", { name: "You signed in from a new location" });
    await within(first).findByRole("alert");
    fireEvent.click(within(first).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    markAccountNotificationRead.mockResolvedValue({ unread_count: 0 });
    fireEvent.click(screen.getByRole("menuitem", { name: /You signed in from a new location/ }));

    const second = await screen.findByRole("dialog", { name: "You signed in from a new location" });
    await act(async () => {});
    expect(within(second).queryByRole("alert")).toBeNull();
  });

  it("falls back to a toast when the failure lands after the dialog was already closed", async () => {
    let rejectRead: (reason: Error) => void = () => {};
    await openBellWith([notification()]);
    markAccountNotificationRead.mockReturnValue(
      new Promise((_resolve, reject) => {
        rejectRead = reject;
      }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: /You signed in from a new location/ }));
    const dialog = await screen.findByRole("dialog", { name: "You signed in from a new location" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await act(async () => {
      rejectRead(new Error("network down"));
    });

    expect(await screen.findByText("Failed to mark notification as read.")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("holds a late failure until the dialog now on screen closes, instead of toasting beneath it", async () => {
    let rejectRead: (reason: Error) => void = () => {};
    const other = makeNotification({
      id: "notif-other",
      title: "MFA break-glass used",
      body: "An operator used the emergency two-factor bypass.",
      read_at: "2026-09-10T10:05:00.000Z",
    });
    await openBellWith([notification(), other]);
    markAccountNotificationRead.mockReturnValue(
      new Promise((_resolve, reject) => {
        rejectRead = reject;
      }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: /You signed in from a new location/ }));
    const first = await screen.findByRole("dialog", { name: "You signed in from a new location" });
    fireEvent.click(within(first).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("menuitem", { name: /MFA break-glass used/ }));
    const second = await screen.findByRole("dialog", { name: "MFA break-glass used" });

    await act(async () => {
      rejectRead(new Error("network down"));
    });

    // Neither a toast under the open dialog, nor an inline notice blaming the wrong message.
    expect(screen.queryByText("Failed to mark notification as read.")).toBeNull();
    expect(within(second).queryByRole("alert")).toBeNull();

    fireEvent.click(within(second).getByRole("button", { name: "Close" }));

    expect(await screen.findByText("Failed to mark notification as read.")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("marks each row as opening a dialog, for assistive technology", async () => {
    await openBellWith([notification()]);

    expect(
      screen.getByRole("menuitem", { name: /You signed in from a new location/ }).getAttribute("aria-haspopup"),
    ).toBe("dialog");
  });
});

describe("NotificationBell header actions while busy", () => {
  async function openWithUnread() {
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 1 });
    fetchAccountNotifications.mockResolvedValue({ notifications: [makeNotification()], unread_count: 1 });
    renderWithToast(<NotificationBell />);
    await act(async () => {});
    openBell();
    await screen.findByText("5 consecutive failed sign-in attempts");
  }

  it("keeps keyboard focus on Mark all as read while it runs, shows it is busy and runs the request once", async () => {
    let failMarkAll: (reason: Error) => void = () => {};
    markAllAccountNotificationsRead.mockImplementation(() => new Promise((_, reject) => { failMarkAll = reject; }));
    await openWithUnread();
    const markAll = screen.getByRole("button", { name: "Mark all as read" }) as HTMLButtonElement;
    markAll.focus();

    fireEvent.click(markAll);
    await act(async () => {});

    // Not `disabled`: a browser would have moved focus to <body> the moment it turned busy.
    expect(markAll.disabled).toBe(false);
    expect(markAll.getAttribute("aria-busy")).toBe("true");
    expect(markAll.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(markAll);
    // Its name says what is going on, and the spinner takes the icon's place.
    expect(screen.getByRole("button", { name: "Marking…" })).toBe(markAll);
    expect(markAll.querySelector(".at-iconbtn__spinner")).not.toBeNull();
    expect(markAll.querySelector(".ti-checks")).toBeNull();
    fireEvent.click(markAll);
    fireEvent.click(markAll);
    expect(markAllAccountNotificationsRead).toHaveBeenCalledTimes(1);

    // The request fails: the same button is idle again, still focused, and the operator is told.
    await act(async () => failMarkAll(new Error("network down")));
    expect(await screen.findByText("Failed to mark all as read.")).toBeTruthy();
    expect(markAll.hasAttribute("aria-busy")).toBe(false);
    expect(markAll.hasAttribute("aria-disabled")).toBe(false);
    expect(screen.getByRole("button", { name: "Mark all as read" })).toBe(markAll);
    expect(markAll.querySelector(".ti-checks")).not.toBeNull();
    expect(document.activeElement).toBe(markAll);
  });

  it("puts focus on the next control in the panel when Mark all as read has worked and its button goes away", async () => {
    let finishMarkAll: (value: { updated_count: number; unread_count: number }) => void = () => {};
    markAllAccountNotificationsRead.mockImplementation(() => new Promise((resolve) => { finishMarkAll = resolve; }));
    await openWithUnread();
    const markAll = screen.getByRole("button", { name: "Mark all as read" });
    markAll.focus();

    fireEvent.click(markAll);
    await act(async () => {});
    await act(async () => finishMarkAll({ updated_count: 1, unread_count: 0 }));

    // Everything is read, so the button is gone (not disabled): focus must not be left on <body>.
    expect(screen.queryByRole("button", { name: "Mark all as read" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Clear all" }));
  });

  it("shows the Clear all trigger as busy, not switched off, while the delete runs behind its confirmation", async () => {
    let resolveClear: (value: { cleared_count: number; unread_count: number }) => void = () => {};
    clearAllAccountNotifications.mockImplementation(() => new Promise((resolve) => { resolveClear = resolve; }));
    await openWithUnread();
    const clearAll = screen.getByRole("button", { name: "Clear all" }) as HTMLButtonElement;
    expect(clearAll.hasAttribute("aria-busy")).toBe(false);

    fireEvent.click(clearAll);
    const dialog = await screen.findByRole("dialog", { name: "Clear all notifications?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Clear all notifications" }));
    await act(async () => {});

    expect(clearAll.disabled).toBe(false);
    expect(clearAll.getAttribute("aria-busy")).toBe("true");
    expect(clearAll.getAttribute("aria-disabled")).toBe("true");
    expect(clearAll.querySelector(".at-iconbtn__spinner")).not.toBeNull();
    // A press on the busy trigger neither opens another confirmation nor starts another delete.
    fireEvent.click(clearAll);
    expect(clearAllAccountNotifications).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveClear({ cleared_count: 1, unread_count: 0 });
      await Promise.resolve();
    });
  });
});

describe("NotificationBell list Retry", () => {
  async function openWithFailedList() {
    fetchAccountNotificationsUnreadCount.mockResolvedValue({ unread_count: 0 });
    fetchAccountNotifications.mockRejectedValueOnce(new Error("boom"));
    renderWithToast(<NotificationBell />);
    await act(async () => {});
    openBell();
    await screen.findByText("Could not load notifications.");
  }

  it("keeps the error and a busy Retry on screen, with the focus on it, until the retry has answered", async () => {
    let answer: (value: { notifications: NotificationDto[]; unread_count: number }) => void = () => {};
    await openWithFailedList();
    fetchAccountNotifications.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    const retry = screen.getByRole("button", { name: "Retry" }) as HTMLButtonElement;
    retry.focus();

    fireEvent.click(retry);
    await act(async () => {});

    // The same button, still there and focused: not switched off, not replaced by a spinner.
    expect(screen.getByRole("button", { name: "Retry" })).toBe(retry);
    expect(retry.disabled).toBe(false);
    expect(retry.getAttribute("aria-busy")).toBe("true");
    expect(document.activeElement).toBe(retry);
    expect(screen.getByText("Could not load notifications.")).toBeTruthy();
    expect(screen.queryByRole("status", { name: "Loading notifications" })).toBeNull();
    fireEvent.click(retry);
    expect(fetchAccountNotifications).toHaveBeenCalledTimes(2);

    await act(async () => answer({ notifications: [makeNotification()], unread_count: 1 }));
    expect(await screen.findByText("5 consecutive failed sign-in attempts")).toBeTruthy();
    expect(screen.queryByText("Could not load notifications.")).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("says the failure again, in the same alert and without replacing the button, when the retry fails too", async () => {
    await openWithFailedList();
    fetchAccountNotifications.mockRejectedValueOnce(new Error("still down"));
    const retry = screen.getByRole("button", { name: "Retry" });
    const alert = screen.getByText("Could not load notifications.").closest("[role='alert']");
    const before = screen.getByText("Could not load notifications.");

    fireEvent.click(retry);
    await waitFor(() => expect(fetchAccountNotifications).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(retry.getAttribute("aria-busy")).toBeNull(), { timeout: 2000 });

    // Same text as before, so a live region would stay silent unless the message is a new node.
    expect(screen.getByText("Could not load notifications.")).not.toBe(before);
    expect(screen.getByText("Could not load notifications.").closest("[role='alert']")).toBe(alert);
    expect(screen.getByRole("button", { name: "Retry" })).toBe(retry);
  });

  it("shows no Retry that is busy for the first load that produced the error", async () => {
    await openWithFailedList();
    expect(screen.getByRole("button", { name: "Retry" }).hasAttribute("aria-busy")).toBe(false);
  });
});
