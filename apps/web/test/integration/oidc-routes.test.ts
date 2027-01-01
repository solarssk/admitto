import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@admitto/db";
import { createTestPrismaClient } from "@admitto/db/testing";
import { Hono } from "hono";
import { hashPassword, SESSION_COOKIE_NAME, OIDC_FLOW_COOKIE_NAME, createSession, SESSION_STAGE } from "@admitto/auth";
import { createApp } from "../../src/app.js";
import { beginOidcAuthorizationRedirect } from "../../src/auth/oidc-flow.js";
import { createRateLimitStore, type InMemoryRateLimitStore } from "../../src/rate-limit/index.js";
import { startMockOidcIdp, stopMockOidcIdp, type MockOidcIdp } from "../helpers/mock-oidc-idp.js";
import { encryptClientSecret } from "@admitto/auth";
import { querySystemLogs, resetSystemLogBufferForTest } from "@admitto/shared/system-log";

/** Polls for the account.auth_factor.changed in-app Notification a successful SSO link fires
 * (fire-and-forget, see notifyAuthFactorChanged's own doc comment) - it can still be in flight
 * when the HTTP response returns. */
async function expectAuthFactorChangedNotification(forUserId: string, expectedTitle: string): Promise<void> {
  await vi.waitFor(async () => {
    const rows = await prisma.notification.findMany({
      where: { user_id: forUserId, notification_type: "account.auth_factor.changed", title: expectedTitle },
    });
    expect(rows).toHaveLength(1);
  });
}

const PROVIDER_ID = "web-oidc-flow-provider";
const BASE = "http://localhost";

let prisma: PrismaClient;
let app: ReturnType<typeof createApp>;
let mockIdp: MockOidcIdp;
let rateLimitStore: InMemoryRateLimitStore;

beforeAll(async () => {
  prisma = createTestPrismaClient();
  mockIdp = await startMockOidcIdp();

  await prisma.oidcAuthState.deleteMany({ where: { provider_id: PROVIDER_ID } });
  await prisma.externalIdentity.deleteMany({ where: { provider_id: PROVIDER_ID } });
  await prisma.identityProvider.deleteMany({ where: { id: PROVIDER_ID } });
  await prisma.user.deleteMany({ where: { email: "oidc-flow@example.com" } });

  await prisma.identityProvider.create({
    data: {
      id: PROVIDER_ID,
      provider_type: "oidc",
      issuer: mockIdp.issuer,
      client_id: "test-oidc-client",
      client_secret_enc: encryptClientSecret("mock-secret"),
      authorization_endpoint: mockIdp.authorizeEndpoint,
      token_endpoint: mockIdp.tokenEndpoint,
      jwks_uri: mockIdp.jwksUri,
      display_name: "Mock SSO",
      enabled: true,
    },
  });

  rateLimitStore = createRateLimitStore() as InMemoryRateLimitStore;
  app = createApp({
    prisma,
    baseUrl: BASE,
    skipCheckinBootValidation: true,
    rateLimitStore,
    allowCheckinBearer: false,
    checkinToken: "test-checkin-token-for-vitest-32chars!",
  });
});

beforeEach(() => {
  rateLimitStore.reset();
  resetSystemLogBufferForTest();
});

afterAll(async () => {
  await prisma.oidcAuthState.deleteMany({ where: { provider_id: PROVIDER_ID } });
  await prisma.externalIdentity.deleteMany({ where: { provider_id: PROVIDER_ID } });
  await prisma.identityProvider.deleteMany({ where: { id: PROVIDER_ID } });
  await prisma.session.deleteMany({ where: { user: { email: "oidc-flow@example.com" } } });
  await prisma.user.deleteMany({ where: { email: "oidc-flow@example.com" } });
  await prisma.$disconnect();
  await stopMockOidcIdp(mockIdp);
});

/** A failed step leaves a security log entry whose `reason` tells it apart from the other failures. */
function expectFailureLogged(message: string, reason: string): void {
  const entry = querySystemLogs({ source: "security" }).find((candidate) => candidate.message === message);
  expect(entry).toMatchObject({ level: "warn", fields: { errorKind: "non_error", reason } });
}

function extractSessionCookie(res: Response): string | undefined {
  const lines =
    typeof res.headers.getSetCookie === "function"
      ? res.headers.getSetCookie()
      : [res.headers.get("set-cookie") ?? ""];
  const match = lines.find((line) => line.startsWith(`${SESSION_COOKIE_NAME}=`));
  return match?.split(";")[0];
}

async function runOidcCallback(startQuery = ""): Promise<Response> {
  const start = await app.request(`/api/auth/oidc/${PROVIDER_ID}/start${startQuery}`, {
    redirect: "manual",
  });
  const authorizeUrl = new URL(start.headers.get("location")!);
  const state = authorizeUrl.searchParams.get("state")!;

  const callbackFromIdp = await fetch(authorizeUrl.toString(), { redirect: "manual" });
  const callbackLocation = new URL(callbackFromIdp.headers.get("location")!);
  const code = callbackLocation.searchParams.get("code")!;

  return app.request(
    `/api/auth/oidc/${PROVIDER_ID}/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`,
    {
      redirect: "manual",
      headers: { Cookie: `${OIDC_FLOW_COOKIE_NAME}=${state}` },
    },
  );
}

/** The full Set-Cookie line (attributes included) of the session cookie, which extractSessionCookie
 * above deliberately cuts down to name=value. */
function sessionSetCookieLine(res: Response): string | undefined {
  return res.headers.getSetCookie().find((line) => line.startsWith(`${SESSION_COOKIE_NAME}=`));
}

/** runOidcCallback with `Date` frozen at `instant`, so the session's "now" is exactly the instant
 * the test built its event date from and a run that crosses UTC midnight cannot move the event
 * day. Only Date is faked: the HTTP round trips, Prisma and the DB's own NOW() keep real time, so
 * `instant` must be (close to) the real current time for the OIDC state row to still be valid. */
async function runOidcCallbackAt(instant: Date): Promise<Response> {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(instant);
  try {
    return await runOidcCallback();
  } finally {
    vi.useRealTimers();
  }
}

const EVENT_DAY_ORG_ID = "oidc-event-day-org";
const EVENT_DAY_EVENT_ID = "oidc-event-day-event";

/** Noon UTC of `instant`'s UTC calendar day, `offsetDays` later: what Event.date stores. */
function eventDateSentinel(instant: Date, offsetDays = 0): Date {
  return new Date(
    Date.UTC(instant.getUTCFullYear(), instant.getUTCMonth(), instant.getUTCDate() + offsetDays, 12),
  );
}

/** Like withOidcLinkedUser for an operator assigned to a real UTC event on `eventDate`, the
 * account an event-day session is granted to. */
async function withEventOperator(
  email: string,
  eventDate: Date,
  run: (userId: string) => Promise<void>,
): Promise<void> {
  await prisma.event.deleteMany({ where: { id: EVENT_DAY_EVENT_ID } });
  await prisma.organization.deleteMany({ where: { id: EVENT_DAY_ORG_ID } });
  await prisma.organization.create({
    data: { id: EVENT_DAY_ORG_ID, name: "OIDC Event Day Org", slug: "oidc-event-day-org" },
  });
  await prisma.event.create({
    data: {
      id: EVENT_DAY_EVENT_ID,
      organization_id: EVENT_DAY_ORG_ID,
      title: "OIDC Event Day Event",
      slug: "oidc-event-day-event",
      date: eventDate,
      timezone: "UTC",
    },
  });
  try {
    await withOidcLinkedUser(
      email,
      { role: "operator", scope_type: "event", scope_id: EVENT_DAY_EVENT_ID },
      async () => run((await prisma.user.findUniqueOrThrow({ where: { email } })).id),
    );
  } finally {
    await prisma.event.deleteMany({ where: { id: EVENT_DAY_EVENT_ID } });
    await prisma.organization.deleteMany({ where: { id: EVENT_DAY_ORG_ID } });
  }
}

async function withOidcLinkedUser(
  email: string,
  assignment: { role: string; scope_type: string; scope_id: string | null },
  run: () => Promise<void>,
): Promise<void> {
  await prisma.externalIdentity.deleteMany({ where: { provider_id: PROVIDER_ID } });
  await prisma.roleAssignment.deleteMany({ where: { user: { email } } });
  await prisma.session.deleteMany({ where: { user: { email } } });
  await prisma.user.deleteMany({ where: { email } });

  const user = await prisma.user.create({
    data: {
      email,
      password_hash: await hashPassword("unused"),
      is_active: true,
    },
  });
  await prisma.roleAssignment.create({
    data: {
      user_id: user.id,
      role: assignment.role,
      scope_type: assignment.scope_type,
      scope_id: assignment.scope_id,
    },
  });
  await prisma.externalIdentity.create({
    data: {
      provider_id: PROVIDER_ID,
      subject: "mock-subject-oidc",
      user_id: user.id,
      email,
    },
  });

  try {
    await run();
  } finally {
    await prisma.externalIdentity.deleteMany({ where: { user_id: user.id } });
    await prisma.roleAssignment.deleteMany({ where: { user_id: user.id } });
    await prisma.session.deleteMany({ where: { user_id: user.id } });
    await prisma.user.delete({ where: { id: user.id } });
  }
}

describe("oidc routes", () => {
  it("rejects a missing provider before either OIDC redirect entry point", async () => {
    const start = await app.request("/api/auth/oidc/not-configured/start", { redirect: "manual" });
    expect(start.headers.get("location")).toBe("/login?error=oidc_failed");

    const directFlow = new Hono();
    directFlow.get("/", (c) => beginOidcAuthorizationRedirect(c, prisma, BASE, "not-configured"));
    const flow = await directFlow.request("/", { redirect: "manual" });
    expect(flow.headers.get("location")).toBe("/login?error=oidc_failed");
  });

  it("start redirects to authorize with state", async () => {
    const res = await app.request(`/api/auth/oidc/${PROVIDER_ID}/start`, { redirect: "manual" });
    expect(res.status).toBe(302);
    const location = res.headers.get("location");
    expect(location).toContain("/authorize");
    expect(location).toContain("state=");
    expect(location).toContain("code_challenge=");
  });

  it("start without next stores null redirect_next for role-based callback landing", async () => {
    const res = await app.request(`/api/auth/oidc/${PROVIDER_ID}/start`, { redirect: "manual" });
    const authorizeUrl = new URL(res.headers.get("location")!);
    const state = authorizeUrl.searchParams.get("state")!;
    const row = await prisma.oidcAuthState.findFirst({ where: { state } });
    expect(row?.redirect_next).toBeNull();
  });

  it("callback without next redirects superadmin to /admin", async () => {
    await withOidcLinkedUser(
      "oidc-superadmin@example.com",
      { role: "superadmin", scope_type: "instance", scope_id: null },
      async () => {
        const res = await runOidcCallback();
        expect(res.status).toBe(302);
        expect(res.headers.get("location")).toBe("/admin");
      },
    );
  });

  it("callback without next redirects operator to /operator", async () => {
    await withOidcLinkedUser(
      "oidc-operator@example.com",
      { role: "operator", scope_type: "event", scope_id: "ev-1" },
      async () => {
        const res = await runOidcCallback();
        expect(res.status).toBe(302);
        expect(res.headers.get("location")).toBe("/operator");
      },
    );
  });

  it("callback honors explicit allowed next for operator", async () => {
    const explicitNext = "/operator/events/ev-1/checkin";
    await withOidcLinkedUser(
      "oidc-operator-next@example.com",
      { role: "operator", scope_type: "event", scope_id: "ev-1" },
      async () => {
        const start = await app.request(
          `/api/auth/oidc/${PROVIDER_ID}/start?next=${encodeURIComponent(explicitNext)}`,
          { redirect: "manual" },
        );
        const authorizeUrl = new URL(start.headers.get("location")!);
        const state = authorizeUrl.searchParams.get("state")!;
        const row = await prisma.oidcAuthState.findFirst({ where: { state } });
        expect(row?.redirect_next).toBe(explicitNext);

        const res = await runOidcCallback(`?next=${encodeURIComponent(explicitNext)}`);
        expect(res.status).toBe(302);
        expect(res.headers.get("location")).toBe(explicitNext);
      },
    );
  });

  it("start?link=1 redirects to step-up page", async () => {
    const res = await app.request(`/api/auth/oidc/${PROVIDER_ID}/start?link=1`, {
      redirect: "manual",
    });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(`/account/oidc/${PROVIDER_ID}/link`);
  });

  it("callback requires both an authorization code and a state", async () => {
    resetSystemLogBufferForTest();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await app.request(`/api/auth/oidc/${PROVIDER_ID}/callback?code=x`, {
      redirect: "manual",
    });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/login?error=oidc_failed");
    const [entry] = querySystemLogs({ source: "security" });
    expect(entry).toMatchObject({
      level: "warn",
      message: "oidc_callback_failed",
      fields: { errorKind: "non_error", reason: "missing code or state" },
    });
    expect(JSON.stringify(entry)).not.toContain("code=x");
    expect(errorSpy).toHaveBeenCalledWith("OIDC callback:", "missing code or state");
    errorSpy.mockRestore();
  });

  it("callback rejects a mismatched OIDC flow cookie", async () => {
    const res = await app.request(
      `/api/auth/oidc/${PROVIDER_ID}/callback?code=x&state=invalid-state`,
      {
        redirect: "manual",
        headers: { Cookie: `${OIDC_FLOW_COOKIE_NAME}=another-state` },
      },
    );
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/login?error=oidc_failed");
    expectFailureLogged("oidc_callback_failed", "oidc flow cookie mismatch");
  });

  it("callback rejects a state that was not created or was replayed", async () => {
    const state = "unconsumed-state";
    const res = await app.request(
      `/api/auth/oidc/${PROVIDER_ID}/callback?code=x&state=${encodeURIComponent(state)}`,
      {
        redirect: "manual",
        headers: { Cookie: `${OIDC_FLOW_COOKIE_NAME}=${state}` },
      },
    );
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/login?error=oidc_failed");
    expectFailureLogged("oidc_callback_failed", "invalid or replayed state");
  });

  it("callback rejects a missing or disabled provider after the flow cookie is validated", async () => {
    const state = "missing-provider-state";
    const res = await app.request(
      `/api/auth/oidc/not-configured/callback?code=x&state=${encodeURIComponent(state)}`,
      {
        redirect: "manual",
        headers: { Cookie: `${OIDC_FLOW_COOKIE_NAME}=${state}` },
      },
    );
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/login?error=oidc_failed");
    expectFailureLogged("oidc_callback_failed", "provider missing or disabled");
  });

  it("callback rejects link flow when the step-up time is missing", async () => {
    const linkUser = await prisma.user.create({
      data: {
        email: "oidc-link-user@example.com",
        password_hash: await hashPassword("pw"),
      },
    });
    const state = "link-flow-state-test";
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await prisma.oidcAuthState.create({
      data: {
        provider_id: PROVIDER_ID,
        state,
        nonce: "nonce",
        code_verifier: "verifier",
        link_user_id: linkUser.id,
        expires_at: expiresAt,
      },
    });

    const res = await app.request(
      `/api/auth/oidc/${PROVIDER_ID}/callback?code=fake&state=${encodeURIComponent(state)}`,
      {
        redirect: "manual",
        headers: { Cookie: `${OIDC_FLOW_COOKIE_NAME}=${state}` },
      },
    );
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/login?error=oidc_failed");
    expectFailureLogged("oidc_callback_failed", "link flow missing step-up");

    await prisma.oidcAuthState.deleteMany({ where: { state } });
    await prisma.user.delete({ where: { id: linkUser.id } });
  });

  it("callback rejects link flow when step-up timestamp expired", async () => {
    const linkUser = await prisma.user.create({
      data: {
        email: "oidc-link-expired@example.com",
        password_hash: await hashPassword("pw"),
      },
    });
    const state = "link-flow-expired-state";
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await prisma.oidcAuthState.create({
      data: {
        provider_id: PROVIDER_ID,
        state,
        nonce: "nonce",
        code_verifier: "verifier",
        link_user_id: linkUser.id,
        link_step_up_at: new Date(Date.now() - 10 * 60 * 1000),
        expires_at: expiresAt,
      },
    });

    const session = await createSession(prisma, {
      userId: linkUser.id,
      stage: SESSION_STAGE.FULL,
    });

    const res = await app.request(
      `/api/auth/oidc/${PROVIDER_ID}/callback?code=fake&state=${encodeURIComponent(state)}`,
      {
        redirect: "manual",
        headers: {
          Cookie: `${OIDC_FLOW_COOKIE_NAME}=${state}; ${SESSION_COOKIE_NAME}=${session.rawToken}`,
        },
      },
    );
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/login?error=oidc_failed");
    expectFailureLogged("oidc_callback_failed", "link step-up expired");

    await prisma.oidcAuthState.deleteMany({ where: { state } });
    await prisma.session.deleteMany({ where: { user_id: linkUser.id } });
    await prisma.user.delete({ where: { id: linkUser.id } });
  });

  it("callback rejects link flow when no current session accompanies a fresh step-up", async () => {
    const linkUser = await prisma.user.create({
      data: {
        email: "oidc-link-no-session@example.com",
        password_hash: await hashPassword("pw"),
      },
    });
    const state = "link-flow-no-session-state";
    await prisma.oidcAuthState.create({
      data: {
        provider_id: PROVIDER_ID,
        state,
        nonce: "nonce",
        code_verifier: "verifier",
        link_user_id: linkUser.id,
        link_step_up_at: new Date(),
        expires_at: new Date(Date.now() + 10 * 60 * 1000),
      },
    });

    const res = await app.request(
      `/api/auth/oidc/${PROVIDER_ID}/callback?code=fake&state=${encodeURIComponent(state)}`,
      {
        redirect: "manual",
        headers: { Cookie: `${OIDC_FLOW_COOKIE_NAME}=${state}` },
      },
    );
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/login?error=oidc_failed");
    expectFailureLogged("oidc_callback_failed", "link flow missing session");

    await prisma.oidcAuthState.deleteMany({ where: { state } });
    await prisma.user.delete({ where: { id: linkUser.id } });
  });

  it("callback rejects link flow when the current full session belongs to a different user", async () => {
    const [linkUser, otherUser] = await Promise.all([
      prisma.user.create({
        data: { email: "oidc-link-mismatch@example.com", password_hash: await hashPassword("pw") },
      }),
      prisma.user.create({
        data: { email: "oidc-link-other-user@example.com", password_hash: await hashPassword("pw") },
      }),
    ]);
    const state = "link-flow-session-mismatch-state";
    await prisma.oidcAuthState.create({
      data: {
        provider_id: PROVIDER_ID,
        state,
        nonce: "nonce",
        code_verifier: "verifier",
        link_user_id: linkUser.id,
        link_step_up_at: new Date(),
        expires_at: new Date(Date.now() + 10 * 60 * 1000),
      },
    });
    const session = await createSession(prisma, { userId: otherUser.id, stage: SESSION_STAGE.FULL });

    const res = await app.request(
      `/api/auth/oidc/${PROVIDER_ID}/callback?code=fake&state=${encodeURIComponent(state)}`,
      {
        redirect: "manual",
        headers: {
          Cookie: `${OIDC_FLOW_COOKIE_NAME}=${state}; ${SESSION_COOKIE_NAME}=${session.rawToken}`,
        },
      },
    );
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/login?error=oidc_failed");
    expectFailureLogged("oidc_callback_failed", "link flow session mismatch");

    await prisma.oidcAuthState.deleteMany({ where: { state } });
    await prisma.session.deleteMany({ where: { user_id: otherUser.id } });
    await prisma.user.deleteMany({ where: { id: { in: [linkUser.id, otherUser.id] } } });
  });

  it("fails closed when the authorization code exchange is rejected", async () => {
    resetSystemLogBufferForTest();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const start = await app.request(`/api/auth/oidc/${PROVIDER_ID}/start`, { redirect: "manual" });
    const authorizeUrl = new URL(start.headers.get("location")!);
    const state = authorizeUrl.searchParams.get("state")!;

    const res = await app.request(
      `/api/auth/oidc/${PROVIDER_ID}/callback?code=unissued-code&state=${encodeURIComponent(state)}`,
      {
        redirect: "manual",
        headers: { Cookie: `${OIDC_FLOW_COOKIE_NAME}=${state}` },
      },
    );

    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/login?error=oidc_failed");
    const tokenValidationCall = errorSpy.mock.calls.find(([message]) => message === "OIDC token validation:");
    expect(tokenValidationCall?.[1]).toEqual(expect.any(String));
    expect(tokenValidationCall?.[1]).not.toBe("unknown");
    const [entry] = querySystemLogs({ source: "security" });
    expect(entry).toMatchObject({
      message: "oidc_token_validation_failed",
      fields: { errorKind: "error" },
    });
    // An Error's message is only written to the console, never to the system log.
    expect(entry?.fields).not.toHaveProperty("reason");
    expect(JSON.stringify(entry)).not.toContain("unissued-code");
    errorSpy.mockRestore();
  });

  it("fails closed instead of auto-linking a pre-existing local account", async () => {
    const existing = await prisma.user.create({
      data: {
        email: "oidc-flow@example.com",
        password_hash: await hashPassword("local-only-password"),
      },
    });

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const res = await runOidcCallback();
      expect(res.status).toBe(302);
      expect(res.headers.get("location")).toBe("/login?error=oidc_failed");
      expect(
        await prisma.externalIdentity.count({ where: { provider_id: PROVIDER_ID, user_id: existing.id } }),
      ).toBe(0);
      // The log names the conflict by its code and never carries the address that collided.
      expectFailureLogged("oidc_identity_link_failed", "email_already_exists");
      expect(errorSpy).toHaveBeenCalledWith("OIDC identity link:", "email_already_exists");
      expect(JSON.stringify(querySystemLogs({ source: "security" }))).not.toContain("oidc-flow@example.com");
      expect(JSON.stringify(errorSpy.mock.calls)).not.toContain("oidc-flow@example.com");
    } finally {
      errorSpy.mockRestore();
      await prisma.session.deleteMany({ where: { user_id: existing.id } });
      await prisma.user.delete({ where: { id: existing.id } });
    }
  });

  it("happy path creates full session", async () => {
    const start = await app.request(`/api/auth/oidc/${PROVIDER_ID}/start`, { redirect: "manual" });
    const authorizeUrl = new URL(start.headers.get("location")!);
    const state = authorizeUrl.searchParams.get("state")!;

    const callbackFromIdp = await fetch(authorizeUrl.toString(), { redirect: "manual" });
    const callbackLocation = new URL(callbackFromIdp.headers.get("location")!);
    const code = callbackLocation.searchParams.get("code")!;

    const res = await app.request(
      `/api/auth/oidc/${PROVIDER_ID}/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`,
      {
        redirect: "manual",
        headers: { Cookie: `${OIDC_FLOW_COOKIE_NAME}=${state}` },
      },
    );
    expect(res.status).toBe(302);
    const sessionCookie = extractSessionCookie(res);
    expect(sessionCookie).toBeDefined();

    const user = await prisma.user.findUnique({ where: { email: "oidc-flow@example.com" } });
    expect(user).not.toBeNull();
    const me = await app.request("/api/auth/me", {
      headers: { Cookie: sessionCookie! },
    });
    expect(me.status).toBe(200);
  });

  it.each([
    {
      name: "the provider says it did not verify the address",
      claims: { email: "unverified-new@example.com", email_verified: false },
    },
    { name: "the address is a list", claims: { email: "first@example.com, second@example.com" } },
  ])("creates a first sign-in account under its placeholder address when $name", async ({ claims }) => {
    const subject = "mock-subject-unasserted-email";
    mockIdp.setNextToken({ subject, claims });
    try {
      const res = await runOidcCallback();
      expect(res.status).toBe(302);
      expect(extractSessionCookie(res)).toBeDefined();

      const identity = await prisma.externalIdentity.findUniqueOrThrow({
        where: { provider_id_subject: { provider_id: PROVIDER_ID, subject } },
        include: { user: true },
      });
      expect(identity.user.email).toBe(`oidc+${PROVIDER_ID}+${subject}@oidc.local`);
      expect(identity.email).toBeNull();
    } finally {
      const identity = await prisma.externalIdentity.findUnique({
        where: { provider_id_subject: { provider_id: PROVIDER_ID, subject } },
      });
      if (identity) {
        await prisma.externalIdentity.delete({ where: { id: identity.id } });
        await prisma.session.deleteMany({ where: { user_id: identity.user_id } });
        await prisma.user.delete({ where: { id: identity.user_id } });
      }
    }
  });

  it("still refuses a first sign-in whose unverified address belongs to an existing account, and opens no second one", async () => {
    const existing = await prisma.user.create({
      data: {
        email: "unverified-owner@example.com",
        password_hash: await hashPassword("local-only-password"),
      },
    });
    const subject = "mock-subject-unverified-owner";
    mockIdp.setNextToken({ subject, claims: { email: "unverified-owner@example.com", email_verified: false } });

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const res = await runOidcCallback();
      expect(res.status).toBe(302);
      expect(res.headers.get("location")).toBe("/login?error=oidc_failed");
      expect(await prisma.externalIdentity.count({ where: { provider_id: PROVIDER_ID, subject } })).toBe(0);
      expectFailureLogged("oidc_identity_link_failed", "email_already_exists");
    } finally {
      errorSpy.mockRestore();
      await prisma.session.deleteMany({ where: { user_id: existing.id } });
      await prisma.user.delete({ where: { id: existing.id } });
    }
  });

  it("callback persists the session cookie for an operator signing in on the day of an assigned event", async () => {
    const instant = new Date();
    await withEventOperator("oidc-event-day-operator@example.com", eventDateSentinel(instant), async (userId) => {
      const res = await runOidcCallbackAt(instant);
      expect(res.status).toBe(302);

      // UTC event without event hours: the session runs until 06:00 UTC the next morning.
      const sessionEnd = eventDateSentinel(instant, 1);
      sessionEnd.setUTCHours(6);
      const maxAge = Math.floor((sessionEnd.getTime() - instant.getTime()) / 1000);
      expect(sessionSetCookieLine(res)).toContain(`Max-Age=${maxAge}`);

      const session = await prisma.session.findFirstOrThrow({ where: { user_id: userId } });
      expect(session.remember_me).toBe(true);
      expect(session.expires_at).toEqual(sessionEnd);
    });
  });

  it("callback keeps a browser-session cookie for an operator whose assigned event is not today", async () => {
    const instant = new Date();
    await withEventOperator("oidc-event-day-yesterday@example.com", eventDateSentinel(instant, -1), async (userId) => {
      const res = await runOidcCallbackAt(instant);
      expect(res.status).toBe(302);

      const cookie = sessionSetCookieLine(res);
      expect(cookie).toBeDefined();
      expect(cookie).not.toContain("Max-Age");
      const session = await prisma.session.findFirstOrThrow({ where: { user_id: userId } });
      expect(session.remember_me).toBe(false);
    });
  });

  it("callback keeps a browser-session cookie for an administrator even on the day of an assigned event", async () => {
    const instant = new Date();
    await withEventOperator("oidc-event-day-admin@example.com", eventDateSentinel(instant), async (userId) => {
      await prisma.roleAssignment.create({
        data: { user_id: userId, role: "admin", scope_type: "organization", scope_id: EVENT_DAY_ORG_ID },
      });
      const res = await runOidcCallbackAt(instant);
      expect(res.status).toBe(302);

      const cookie = sessionSetCookieLine(res);
      expect(cookie).toBeDefined();
      expect(cookie).not.toContain("Max-Age");
      const session = await prisma.session.findFirstOrThrow({ where: { user_id: userId } });
      expect(session.remember_me).toBe(false);
    });
  });

  it("successful link flow creates a new ExternalIdentity for an already-logged-in user and fires account.auth_factor.changed (bot review finding, PR #1304)", async () => {
    // The mock IdP always issues the same subject ("mock-subject-oidc") - a still-linked row from
    // an earlier test in this file (e.g. "happy path creates full session") would otherwise make
    // resolveOrCreateUserFromExternalIdentity take the resync-existing-identity branch instead of
    // the fresh-link one, same cleanup withOidcLinkedUser's own helper does at its own start.
    await prisma.externalIdentity.deleteMany({ where: { provider_id: PROVIDER_ID } });

    const linkUser = await prisma.user.create({
      data: { email: "oidc-link-success@example.com", password_hash: await hashPassword("pw"), is_active: true },
    });
    const session = await createSession(prisma, { userId: linkUser.id, stage: SESSION_STAGE.FULL });

    try {
      const start = await app.request(`/api/auth/oidc/${PROVIDER_ID}/start`, { redirect: "manual" });
      const authorizeUrl = new URL(start.headers.get("location")!);
      const state = authorizeUrl.searchParams.get("state")!;

      // Mirrors what oidc-link-routes.ts's own step-up-gated /account/oidc/:id/link flow sets on
      // this same auth-state row before redirecting to the IdP - same shape the "callback rejects
      // link flow..." tests above construct directly, just with fresh, valid values this time.
      await prisma.oidcAuthState.update({
        where: { state },
        data: { link_user_id: linkUser.id, link_step_up_at: new Date() },
      });

      const callbackFromIdp = await fetch(authorizeUrl.toString(), { redirect: "manual" });
      const callbackLocation = new URL(callbackFromIdp.headers.get("location")!);
      const code = callbackLocation.searchParams.get("code")!;

      const res = await app.request(
        `/api/auth/oidc/${PROVIDER_ID}/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`,
        {
          redirect: "manual",
          headers: {
            Cookie: `${OIDC_FLOW_COOKIE_NAME}=${state}; ${SESSION_COOKIE_NAME}=${session.rawToken}`,
          },
        },
      );
      expect(res.status).toBe(302);

      const identity = await prisma.externalIdentity.findFirst({
        where: { provider_id: PROVIDER_ID, user_id: linkUser.id },
      });
      expect(identity).not.toBeNull();

      await expectAuthFactorChangedNotification(linkUser.id, "A new single sign-on connection was linked");
    } finally {
      await prisma.externalIdentity.deleteMany({ where: { user_id: linkUser.id } });
      await prisma.session.deleteMany({ where: { user_id: linkUser.id } });
      await prisma.notification.deleteMany({ where: { user_id: linkUser.id } });
      await prisma.user.delete({ where: { id: linkUser.id } });
    }
  });

  it("does not fire account.auth_factor.changed for a plain login (existing identity, not a new link)", async () => {
    await withOidcLinkedUser(
      "oidc-plain-login-no-notify@example.com",
      { role: "operator", scope_type: "event", scope_id: "ev-1" },
      async () => {
        const res = await runOidcCallback();
        expect(res.status).toBe(302);
        const user = await prisma.user.findUniqueOrThrow({
          where: { email: "oidc-plain-login-no-notify@example.com" },
        });
        const rows = await prisma.notification.findMany({
          where: { user_id: user.id, notification_type: "account.auth_factor.changed" },
        });
        expect(rows).toHaveLength(0);
      },
    );
  });

  // Gaining admin/superadmin through a group-role sync is the path most likely to change access
  // without an admin actively watching, so it must raise the same auth.role.elevated alert as a
  // manual grant through the admin UI (bot review finding, PR #1312).
  it("dispatches auth.role.elevated (org-staff) when a group-role mapping elevates a linked user with no prior role", async () => {
    const recipient = await prisma.user.create({
      data: { email: "oidc-role-elevated-recipient@example.com", password_hash: await hashPassword("unused"), is_active: true },
    });
    await prisma.roleAssignment.create({
      data: { user_id: recipient.id, role: "superadmin", scope_type: "instance", scope_id: null },
    });
    const target = await prisma.user.create({
      data: { email: "oidc-role-elevated-target@example.com", password_hash: await hashPassword("unused"), is_active: true },
    });
    await prisma.externalIdentity.create({
      data: { provider_id: PROVIDER_ID, subject: "mock-subject-oidc", user_id: target.id, email: target.email },
    });
    await prisma.oidcGroupRoleMapping.create({
      data: { provider_id: PROVIDER_ID, group: "sso-admins", role: "superadmin", scope_type: "instance", scope_id: "" },
    });

    try {
      // No initial role: ensureOidcGrantForRule refuses to create a conflicting type on top of
      // an existing one (see its own doc comment), so a real elevation here needs a target
      // starting from no role at all - the same starting state group-role-mapping.test.ts's own
      // "adds role from matching group rule" test relies on, unlike withOidcLinkedUser (which
      // always seeds one).
      mockIdp.setNextGroups(["sso-admins"]);
      const res = await runOidcCallback();
      expect(res.status).toBe(302);

      await vi.waitFor(async () => {
        const rows = await prisma.notification.findMany({
          where: {
            user_id: recipient.id,
            notification_type: "auth.role.elevated",
            metadata: { path: ["target_user_id"], equals: target.id },
          },
        });
        expect(rows).toHaveLength(1);
        expect(rows[0]?.body).toContain("Automatic single sign-on sync");
      });
    } finally {
      // Cleaned by type + target metadata, not just user_id: recipient.id - the org-staff
      // audience for an instance-scoped superadmin grant is EVERY active instance superadmin in
      // the shared integration DB, not only the one this test created, so any other active
      // superadmin present at the time would also receive (and otherwise leak) a row here (same
      // class of bot review finding as PR #1312's users-routes.test.ts fix).
      await prisma.notification.deleteMany({
        where: {
          notification_type: "auth.role.elevated",
          metadata: { path: ["target_user_id"], equals: target.id },
        },
      });
      await prisma.oidcRoleGrant.deleteMany({ where: { provider_id: PROVIDER_ID, user_id: target.id } });
      await prisma.roleAssignment.deleteMany({ where: { user_id: { in: [recipient.id, target.id] } } });
      await prisma.externalIdentity.deleteMany({ where: { user_id: target.id } });
      await prisma.oidcGroupRoleMapping.deleteMany({ where: { provider_id: PROVIDER_ID, group: "sso-admins" } });
      await prisma.user.deleteMany({ where: { id: { in: [recipient.id, target.id] } } });
    }
  });
});
