// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DeliveryDetailDto, DeliveryDto } from "../../src/api/types.js";
import { DeliveryDetailsModal } from "../../src/communication/DeliveryDetailsModal.js";
import { setPreferredLocale } from "../../src/utils/locale-store.js";

vi.mock("../../src/api/client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/api/client.js")>();
  return { ...actual, fetchEventDelivery: vi.fn() };
});

import { fetchEventDelivery } from "../../src/api/client.js";

const mockDetail = vi.mocked(fetchEventDelivery);

function deliveryIn(clientTimezone: string | null): DeliveryDto {
  return {
    id: "del-1",
    attendee_id: "att-1",
    attendee_name: "Jane Doe",
    purpose: "initial",
    status: "accepted",
    provider: "graph",
    provider_message_id: "msg-1",
    attempts: 1,
    retryable: null,
    recipient_email: "jane@example.com",
    rendered_subject: "Your ticket",
    template_id: null,
    template_name: null,
    queued_at: "2026-06-28T13:00:00.000Z",
    accepted_at: "2026-06-28T13:00:05.000Z",
    sent_at: null,
    failed_at: null,
    error_code: null,
    error: null,
    client_timezone: clientTimezone,
  };
}

async function openWith(clientTimezone: string | null) {
  const row = deliveryIn(clientTimezone);
  const detail: DeliveryDetailDto = { ...row, batch_id: null, actor_user_id: null, actor_display: "Sam Staff", session_id: null, timeline: [row] };
  mockDetail.mockResolvedValue(detail);
  render(
    <MemoryRouter>
      <DeliveryDetailsModal eventId="evt-1" timezone="Europe/Warsaw" row={row} onClose={vi.fn()} onViewSentMessage={vi.fn()} />
    </MemoryRouter>,
  );
  await screen.findByText("Provider message ID");
}

const valueOf = (label: string) => screen.getByText(label).closest("div")?.querySelector("dd")?.textContent;
const titleOf = (label: string) => screen.getByText(label).closest("div")?.querySelector("dd time")?.getAttribute("title");

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  setPreferredLocale(null);
});

describe("DeliveryDetailsModal: the times of a delivery", () => {
  // The event is in Warsaw, UTC+2 in June: 13:00 UTC is 15:00 there, whatever zone the sending browser was in.
  it("shows them on the event's clock, and names the clock of the browser that triggered the send in the tooltip", async () => {
    setPreferredLocale("en-GB");
    await openWith("Asia/Kolkata");

    expect(valueOf("Queued at")).toBe("28 Jun 2026, 15:00 UTC+2");
    expect(valueOf("Accepted at")).toBe("28 Jun 2026, 15:00 UTC+2");
    expect(valueOf("Sent at")).toBe("-");
    expect(titleOf("Queued at")).toContain("28 Jun 2026, 13:00 UTC");
    expect(titleOf("Queued at")).toContain("Sender's zone: ");
    expect(titleOf("Queued at")).toContain("Asia/Kolkata, UTC+5:30");
  });

  it("shows them on the event's clock, with UTC only in the tooltip, when the send stored no zone", async () => {
    setPreferredLocale("en-GB");
    await openWith(null);

    expect(valueOf("Queued at")).toBe("28 Jun 2026, 15:00 UTC+2");
    expect(titleOf("Queued at")).toBe("28 Jun 2026, 13:00 UTC");
  });
});
