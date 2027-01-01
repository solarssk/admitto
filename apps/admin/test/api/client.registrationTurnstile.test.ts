// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchRegistrationTurnstile, saveRegistrationTurnstile } from "../../src/api/client.js";

function stubFetch(body: unknown) {
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, statusText: "", json: async () => body });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("Turnstile calls (client)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reads the settings, with the abort signal, and returns the answer", async () => {
    const answer = { site_key: "site-key-1", secret_configured: true };
    const fetchMock = stubFetch(answer);
    const controller = new AbortController();

    const result = await fetchRegistrationTurnstile(controller.signal);

    expect(fetchMock).toHaveBeenCalledWith("/api/admin/registration/turnstile", { credentials: "same-origin", signal: controller.signal });
    expect(result).toEqual(answer);
  });

  it("saves the settings with a PUT and returns the answer", async () => {
    const answer = { site_key: "site-key-2", secret_configured: true };
    const fetchMock = stubFetch(answer);

    const result = await saveRegistrationTurnstile({ site_key: "site-key-2" } as Parameters<typeof saveRegistrationTurnstile>[0]);

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/admin/registration/turnstile");
    expect(init).toMatchObject({ method: "PUT", credentials: "same-origin" });
    expect(JSON.parse((init as { body: string }).body)).toEqual({ site_key: "site-key-2" });
    expect(result).toEqual(answer);
  });
});
