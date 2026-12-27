import { beforeEach, describe, expect, it, vi } from "vitest";
import { testOidcConnection } from "../src/oidc/discovery.js";
import { safeOidcFetch } from "../src/oidc/safe-oidc-fetch.js";

vi.mock("../src/oidc/safe-oidc-fetch.js", () => ({ safeOidcFetch: vi.fn() }));

const fetchMock = vi.mocked(safeOidcFetch);

const ENDPOINTS = {
  issuer: "https://idp.example.com/application/o/admitto/",
  authorization_endpoint: "https://idp.example.com/authorize",
  token_endpoint: "https://idp.example.com/token",
  jwks_uri: "https://idp.example.com/jwks",
};

const BLOCKED = "A proxy or firewall in front of the provider may be blocking Admitto.";
const SIGNING_KEY = "Set a signing key (RS256) on the provider. Admitto accepts only RS, ES and PS algorithms.";

function answer(status: number, body: unknown = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

beforeEach(() => {
  process.env["NODE_ENV"] = "test";
  fetchMock.mockReset();
});

describe("testOidcConnection: the message of each way the key check can fail", () => {
  it("passes when the provider answers with at least one key", async () => {
    fetchMock.mockResolvedValue(answer(200, { keys: [{ kty: "RSA", kid: "k1" }] }));
    await expect(testOidcConnection(ENDPOINTS)).resolves.toEqual({ ok: true });
  });

  it.each([401, 403])("says a proxy or a firewall may block Admitto when the key address answers %i", async (status) => {
    fetchMock.mockResolvedValue(answer(status));
    await expect(testOidcConnection(ENDPOINTS)).resolves.toEqual({
      ok: false,
      error: `JWKS endpoint returned HTTP ${status}. ${BLOCKED}`,
    });
  });

  it.each([404, 500, 502])("adds no hint for another status (%i): it says nothing about a proxy", async (status) => {
    fetchMock.mockResolvedValue(answer(status));
    await expect(testOidcConnection(ENDPOINTS)).resolves.toEqual({ ok: false, error: `JWKS endpoint returned HTTP ${status}` });
  });

  it.each([
    ["an empty list", { keys: [] }],
    ["no list", {}],
    ["something that is not a list", { keys: "none" }],
  ])("says to set a signing key when the document has %s", async (_name, body) => {
    fetchMock.mockResolvedValue(answer(200, body));
    await expect(testOidcConnection(ENDPOINTS)).resolves.toEqual({
      ok: false,
      error: `JWKS document has no keys. ${SIGNING_KEY}`,
    });
  });

  it("never repeats what the provider answered: the hint is fixed by the status", async () => {
    fetchMock.mockResolvedValue(answer(403, { error: "secret-detail-from-the-proxy", note: "10.0.0.7 is not allowed" }));
    const result = await testOidcConnection(ENDPOINTS);
    expect(JSON.stringify(result)).not.toMatch(/secret-detail|10\.0\.0\.7/);
  });

  it("gives the same hint when the discovery document is the one that is refused", async () => {
    fetchMock.mockResolvedValue(answer(403));
    await expect(testOidcConnection({ issuer: "https://idp.example.com/application/o/admitto/" })).resolves.toEqual({
      ok: false,
      error: `OIDC discovery failed: HTTP 403. ${BLOCKED}`,
    });
  });

  it("gives no hint for a discovery document that is not there (404)", async () => {
    fetchMock.mockResolvedValue(answer(404));
    await expect(testOidcConnection({ issuer: "https://idp.example.com/application/o/admitto/" })).resolves.toEqual({
      ok: false,
      error: "OIDC discovery failed: HTTP 404",
    });
  });
});
