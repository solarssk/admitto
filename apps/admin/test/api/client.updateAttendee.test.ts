// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { updateAttendee } from "../../src/api/client.js";

describe("updateAttendee (client)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("PATCHes the encoded attendee with the patch as it is, and hands back what the server answered, notice included", async () => {
    const answer = { id: "att 1", status: "revoked", guest_notice: "queued" };
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => answer });
    vi.stubGlobal("fetch", fetchMock);

    const result = await updateAttendee("evt with space", "att 1", {
      status: "revoked",
      notify_guest: true,
      expected_updated_at: "2026-01-01T00:00:00.000Z",
    });

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/events/evt%20with%20space/attendees/att%201",
      expect.objectContaining({
        method: "PATCH",
        credentials: "same-origin",
        body: JSON.stringify({ status: "revoked", notify_guest: true, expected_updated_at: "2026-01-01T00:00:00.000Z" }),
      }),
    );
    expect(result).toEqual(answer);
    expect(result.guest_notice).toBe("queued");
  });

  it("asks for the capacity override only when told to, with ?force=1", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ id: "att-1" }) });
    vi.stubGlobal("fetch", fetchMock);

    await updateAttendee("evt-1", "att-1", { status: "registered" }, { force: true });
    await updateAttendee("evt-1", "att-1", { status: "registered" });

    expect(fetchMock.mock.calls[0]![0]).toBe("/api/admin/events/evt-1/attendees/att-1?force=1");
    expect(fetchMock.mock.calls[1]![0]).toBe("/api/admin/events/evt-1/attendees/att-1");
  });

  it("propagates API errors", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 409,
      statusText: "Conflict",
      json: async () => ({ error: "stale_write" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(updateAttendee("evt-1", "att-1", { status: "revoked" })).rejects.toMatchObject({ status: 409 });
  });
});
