// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountPage } from "../../src/account/AccountPage.js";
import type { AccountDto, AccountMfaMethodDto, SessionListDto } from "../../src/api/types.js";
import { PASSWORD_STRENGTH_STRONG } from "@admitto/auth/password-strength-fixtures";
import { BACKUP_RECOVERY_CODE_COUNT } from "@admitto/auth/constants";
import { deferred, mockMatchMedia, renderWithToast } from "../test-utils.js";

vi.mock("../../src/api/client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/api/client.js")>();
  return {
    ...actual,
    fetchAccount: vi.fn(),
    fetchAccountSessions: vi.fn(),
    // Defaults to an empty grid (not overridden per-test like fetchAccount/fetchAccountSessions)
    // so it never errors and renders a stray "Retry" button that would collide with the Sessions
    // card's own - tests that specifically exercise the notifications card override this.
    fetchAccountNotificationPreferences: vi.fn().mockResolvedValue({ notification_types: [] }),
    patchAccountNotificationPreference: vi.fn(),
    patchAccountProfile: vi.fn(),
    patchAccountPassword: vi.fn(),
    enrollMfaTotp: vi.fn(),
    cancelMfaEnroll: vi.fn().mockResolvedValue(undefined),
    confirmMfaTotp: vi.fn(),
    resetMfa: vi.fn(),
    deleteAccountSession: vi.fn(),
    forgetAllTrustedDevices: vi.fn(),
    unlinkAccountExternalIdentity: vi.fn(),
    beginWebauthnRegistration: vi.fn(),
    finishWebauthnRegistration: vi.fn(),
    beginWebauthnAssertion: vi.fn(),
    deleteWebauthnCredential: vi.fn(),
    deleteAccountTotp: vi.fn(),
    fetchBackupCodesStatus: vi.fn(),
    regenerateBackupCodes: vi.fn(),
  };
});

// startRegistration()/startAuthentication() call the real navigator.credentials.create()/get(),
// neither of which exists in jsdom - every test drives them through these mocks instead of a
// real WebAuthn ceremony.
vi.mock("@simplewebauthn/browser", () => ({
  startRegistration: vi.fn(),
  startAuthentication: vi.fn(),
  browserSupportsPasskeys: vi.fn().mockResolvedValue(true),
  sendSignal: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../src/account/TotpQrCode.js", () => ({
  TotpQrCode: ({
    onRenderFailed,
    onRenderSuccess,
  }: {
    onRenderFailed?: () => void;
    onRenderSuccess?: () => void;
  }) => (
    <div data-testid="totp-qr">
      <button type="button" onClick={() => onRenderFailed?.()}>
        Simulate QR fail
      </button>
      <button type="button" onClick={() => onRenderSuccess?.()}>
        Simulate QR ok
      </button>
    </div>
  ),
}));

import {
  fetchAccount,
  fetchAccountNotificationPreferences,
  fetchAccountSessions,
  patchAccountNotificationPreference,
  patchAccountProfile,
  patchAccountPassword,
  enrollMfaTotp,
  cancelMfaEnroll,
  confirmMfaTotp,
  resetMfa,
  deleteAccountSession,
  forgetAllTrustedDevices,
  unlinkAccountExternalIdentity,
  beginWebauthnRegistration,
  finishWebauthnRegistration,
  beginWebauthnAssertion,
  deleteWebauthnCredential,
  deleteAccountTotp,
  fetchBackupCodesStatus,
  regenerateBackupCodes,
} from "../../src/api/client.js";
import { browserSupportsPasskeys, sendSignal, startRegistration, startAuthentication } from "@simplewebauthn/browser";

const mockDeleteSession = vi.mocked(deleteAccountSession);

const mockFetchAccount = vi.mocked(fetchAccount);
const mockFetchSessions = vi.mocked(fetchAccountSessions);
const mockFetchNotificationPreferences = vi.mocked(fetchAccountNotificationPreferences);
const mockPatchNotificationPreference = vi.mocked(patchAccountNotificationPreference);
const mockPatchProfile = vi.mocked(patchAccountProfile);
const mockPatchPassword = vi.mocked(patchAccountPassword);
const mockEnrollMfaTotp = vi.mocked(enrollMfaTotp);
const mockCancelMfaEnroll = vi.mocked(cancelMfaEnroll);
const mockConfirmMfaTotp = vi.mocked(confirmMfaTotp);
const mockResetMfa = vi.mocked(resetMfa);
const mockForgetAllTrustedDevices = vi.mocked(forgetAllTrustedDevices);
const mockUnlinkExternalIdentity = vi.mocked(unlinkAccountExternalIdentity);
const mockBeginWebauthnRegistration = vi.mocked(beginWebauthnRegistration);
const mockFinishWebauthnRegistration = vi.mocked(finishWebauthnRegistration);
const mockBeginWebauthnAssertion = vi.mocked(beginWebauthnAssertion);
const mockStartAuthentication = vi.mocked(startAuthentication);
const mockDeleteWebauthnCredential = vi.mocked(deleteWebauthnCredential);
const mockDeleteAccountTotp = vi.mocked(deleteAccountTotp);
const mockFetchBackupCodesStatus = vi.mocked(fetchBackupCodesStatus);
const mockRegenerateBackupCodes = vi.mocked(regenerateBackupCodes);
const mockStartRegistration = vi.mocked(startRegistration);
const mockBrowserSupportsPasskeys = vi.mocked(browserSupportsPasskeys);
const mockSendSignal = vi.mocked(sendSignal);

const REVOKE_SESSION_BUTTON = /Revoke session for admin@example.com/;

const baseAccount: AccountDto = {
  id: "usr-1",
  email: "admin@example.com",
  display_name: "Admin",
  preferred_locale: "en-GB",
  preferred_time_format: null,
  is_active: true,
  must_change_password: false,
  has_local_password: true,
  phone_country_code: null,
  phone_number: null,
  roles: [],
  mfa_methods: [],
  external_identities: [],
  available_identity_providers: [],
  webauthn_enabled: true,
  trusted_devices_count: 0,
};

const totpEnrolledAccount: AccountDto = {
  ...baseAccount,
  mfa_methods: [{ type: "totp", confirmed: true, last_used_at: null }],
};

/** A registered passkey ("platform") or security key ("cross-platform") row, mirrors what
 * GET /api/account returns for a confirmed webauthn credential. */
function makeWebauthnMethod(overrides: Partial<AccountMfaMethodDto> = {}): AccountMfaMethodDto {
  return {
    type: "webauthn",
    confirmed: true,
    last_used_at: null,
    id: "cred-1",
    // Deliberately distinct from `id` - proves callers use the real WebAuthn credential id
    // (server-side: UserMfaMethod.webauthn_credential_id) for the Signal API, not this row's own
    // database id (which is only ever valid for the deleteWebauthnCredential(id) call).
    credential_id: "webauthn-cred-1",
    label: "MacBook Touch ID",
    attachment: "platform",
    ...overrides,
  };
}

/** Plausible fake shapes for the two @simplewebauthn/browser payloads that cross the wire during
 * registration - opaque to AccountPage.tsx (it forwards options -> ceremony -> response as-is),
 * so only their presence/round-tripping matters here, not exact spec conformance. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const FAKE_REGISTRATION_OPTIONS: any = {
  rp: { id: "localhost", name: "Admitto" },
  user: { id: "dXNyLTE", name: "admin@example.com", displayName: "Admin" },
  challenge: "Y2hhbGxlbmdl",
  pubKeyCredParams: [{ type: "public-key", alg: -7 }],
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const FAKE_REGISTRATION_RESPONSE: any = {
  id: "cred-1",
  rawId: "cred-1",
  type: "public-key",
  clientExtensionResults: {},
  response: {
    clientDataJSON: "eyJ0eXBlIjoid2ViYXV0aG4uY3JlYXRlIn0",
    attestationObject: "o2NmbXRk",
  },
};

const newPasswordLabel = /^New password/;

function fillPasswordForm() {
  fireEvent.change(screen.getByLabelText("Current password"), {
    target: { value: "old-password-1" },
  });
  fireEvent.change(screen.getByLabelText(newPasswordLabel), {
    target: { value: "new-password-12" },
  });
  fireEvent.change(screen.getByLabelText("Confirm new password"), {
    target: { value: "new-password-12" },
  });
}

/** Renders the page and fills the password-change form, without submitting it. Caller must mock
 * `mockFetchAccount`/`mockFetchSessions` beforehand. */
async function renderAndFillPasswordForm(): Promise<void> {
  renderWithToast(<AccountPage activeTab="password" />);
  await waitFor(() => {
    expect(screen.getByLabelText("Current password")).toBeTruthy();
  });
  fillPasswordForm();
}

/** Same as `renderAndFillPasswordForm`, but also submits it. Caller must configure
 * `mockPatchPassword` beforehand. */
async function submitPasswordChangeForm(): Promise<void> {
  await renderAndFillPasswordForm();
  fireEvent.click(screen.getByRole("button", { name: "Change password" }));
}

/** Same as `submitPasswordChangeForm`, but for the totp_required case: returns the step-up
 * dialog it opens. */
async function openPasswordStepUpDialog(): Promise<HTMLElement> {
  await submitPasswordChangeForm();
  return screen.findByRole("dialog");
}

function makeAccountSession(overrides: Partial<SessionListDto> = {}): SessionListDto {
  return {
    id: "sess-1",
    userId: "usr-1",
    userEmail: "admin@example.com",
    userDisplayName: "Admin",
    role: "superadmin",
    deviceLabel: "This device",
    ip: null,
    country: { kind: "unknown" },
    userAgent: null,
    loginAt: "2026-01-01T00:00:00.000Z",
    lastSeenAt: "2026-01-01T01:00:00.000Z",
    expiresAt: "2026-01-02T00:00:00.000Z",
    authMethod: "local",
    stage: "active",
    timezone: null,
    isCurrent: true,
    ...overrides,
  };
}

function makeCurrentAndOtherSessions(otherOverrides: Partial<SessionListDto> = {}) {
  const currentSession = makeAccountSession();
  const otherSession = makeAccountSession({
    id: "sess-2",
    isCurrent: false,
    deviceLabel: "Other",
    ...otherOverrides,
  });
  return { currentSession, otherSession };
}

function mockLoadedAccount(account: AccountDto = baseAccount) {
  mockFetchAccount.mockResolvedValue(account);
  mockFetchSessions.mockResolvedValue({ sessions: [] });
}

/** Renders the account page and starts TOTP enrollment, resolving `enrollMfaTotp` with
 * `otpauthUri`. Caller may set up other mocks (e.g. `mockCancelMfaEnroll`) beforehand. */
async function startTotpSetup(otpauthUri: string): Promise<void> {
  mockLoadedAccount();
  mockEnrollMfaTotp.mockResolvedValueOnce({
    otpauthUri,
    backupCodes: [],
    backupCodesAlreadyShown: true,
  });

  renderWithToast(<AccountPage activeTab="password" />);
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "Set up" })).toBeTruthy();
  });
  fireEvent.click(screen.getByRole("button", { name: "Set up" }));
}

/** The TOTP row's own action button is just "Manage" (matching passkey/security-key rows), so
 * tests need to scope by the row's container - unscoped, it's ambiguous with the passkey,
 * security-key, and backup-codes rows' own "Manage" buttons. */
function totpRow(): HTMLElement {
  return screen.getByText("Authenticator app (TOTP)").closest(".account-mfa-method") as HTMLElement;
}

/** Same scoping need as totpRow() - the Backup codes row's own "Manage" button. */
function backupCodesRow(): HTMLElement {
  return screen.getByText("Backup codes").closest(".account-mfa-method") as HTMLElement;
}

// Defaults every test to the desktop sessions table (useIsDesktop()) - the mobile-card layout
// gets its own dedicated tests below with an explicit mockMatchMedia(false).
beforeEach(() => {
  mockMatchMedia(true);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("AccountPage delayed loading", () => {
  it("shows the account spinner once the fetch has genuinely taken a moment", () => {
    mockFetchAccount.mockImplementation(() => new Promise(() => {}));
    mockFetchSessions.mockImplementation(() => new Promise(() => {}));
    vi.useFakeTimers();
    renderWithToast(<AccountPage />);
    // In the page from the first frame (so its space is held), but not painted before 200ms.
    act(() => {
      vi.advanceTimersByTime(199);
    });
    expect(screen.getByLabelText("Loading account").closest(".at-card")?.className).toContain("at-loading-hold");
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByLabelText("Loading account").closest(".at-card")?.className).not.toContain("at-loading-hold");
  });

  it("shows the sessions spinner once the fetch has genuinely taken a moment", async () => {
    let resolveAccountFetch: (value: AccountDto) => void = () => {};
    mockFetchAccount.mockImplementation(
      () => new Promise((resolve) => { resolveAccountFetch = resolve; }),
    );
    mockFetchSessions.mockImplementation(() => new Promise(() => {}));
    vi.useFakeTimers();
    renderWithToast(<AccountPage activeTab="sessions" />);
    await act(async () => {
      resolveAccountFetch(baseAccount);
    });
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.getByLabelText("Loading sessions")).toBeTruthy();
  });

  it("measures the sessions no-flash window from when the sessions card becomes visible, not from mount (Sonar/PO review)", async () => {
    let resolveAccountFetch: (value: AccountDto) => void = () => {};
    mockFetchAccount.mockImplementation(
      () => new Promise((resolve) => { resolveAccountFetch = resolve; }),
    );
    mockFetchSessions.mockImplementation(() => new Promise(() => {}));
    vi.useFakeTimers();
    renderWithToast(<AccountPage activeTab="sessions" />);

    // Let 150ms elapse on the account fetch's own clock before it resolves, almost the
    // whole no-flash window, to prove the sessions spinner's window doesn't inherit this
    // elapsed time from a timer that started ticking at mount.
    act(() => {
      vi.advanceTimersByTime(150);
    });
    await act(async () => {
      resolveAccountFetch(baseAccount);
    });

    // Only 50ms further (200ms total since mount), not nearly enough for the sessions
    // card's own fresh 200ms window, which only starts once it becomes visible here: its loader
    // is in the card (so the space is held) but not painted.
    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(screen.getByLabelText("Loading sessions").className).toContain("at-loading-hold");

    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(screen.getByLabelText("Loading sessions").className).not.toContain("at-loading-hold");
  });
});

describe("AccountPage: a password that has to be changed", () => {
  it("says so at the top of the password card when the account is required to change it", async () => {
    mockLoadedAccount({ ...baseAccount, must_change_password: true });

    renderWithToast(<AccountPage />);

    expect(await screen.findByText("You are required to change your password.")).toBeTruthy();
  });
});

describe("AccountPage toasts", () => {
  /** Opens the "Two-factor authentication" card's header kebab menu and clicks its
   * "Reset everything" item (account-wide, not part of any one method's Manage popup - see
   * AccountPage.tsx's TwoFactorMoreActions/renderTwoFactorCard), landing on the "Reset
   * two-factor authentication" confirmation dialog. */
  async function openResetMfaDialog(): Promise<HTMLElement> {
    fireEvent.click(screen.getByRole("button", { name: "Two-factor authentication options" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Reset everything/ }));
    return screen.findByRole("dialog", { name: "Reset two-factor authentication" });
  }

  it("toasts profile save success", async () => {
    mockLoadedAccount();
    mockPatchProfile.mockResolvedValueOnce({ ...baseAccount, display_name: "New Name" });

    renderWithToast(<AccountPage />);
    await waitFor(() => {
      expect(screen.getByLabelText("Display name")).toBeTruthy();
    });

    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "New Name" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/^Profile saved\./);
    });
    expect(screen.queryByText("Profile saved.", { selector: ".text-success" })).toBeNull();
  });

  it("keeps locale-change reload reminder visible until dismissed", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mockLoadedAccount();
    mockPatchProfile.mockResolvedValueOnce({ ...baseAccount, preferred_locale: "pl-PL" });

    renderWithToast(<AccountPage />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /^Regional format,/ })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /^Regional format,/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Polski:/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Reload this page/);
    });

    vi.advanceTimersByTime(10_000);
    expect(screen.getByTestId("at-toast").textContent).toMatch(/Reload this page/);
    vi.useRealTimers();
  });

  it("selecting System default clears the locale to null and updates the example date", async () => {
    mockLoadedAccount();
    renderWithToast(<AccountPage />);
    await screen.findByRole("button", { name: /^Regional format,/ });
    expect(screen.getByRole("button", { name: /^Regional format, English \(UK\)/ })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /^Regional format,/ }));
    fireEvent.click(screen.getByRole("button", { name: /^System default \(browser\):/ }));

    expect(screen.getByRole("button", { name: /^Regional format, System default \(browser\)/ })).toBeTruthy();
  });

  it("saves a time format independently from the regional date format", async () => {
    mockLoadedAccount();
    mockPatchProfile.mockResolvedValueOnce({ ...baseAccount, preferred_time_format: "12h" });

    renderWithToast(<AccountPage />);
    await screen.findByRole("button", { name: /^Time format,/ });

    fireEvent.click(screen.getByRole("button", { name: /^Time format,/ }));
    fireEvent.click(screen.getByRole("button", { name: "12-hour time (1:30 PM)" }));
    expect(screen.getByRole("button", { name: /^Time format, 12-hour time/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(mockPatchProfile).toHaveBeenCalledWith({ preferred_time_format: "12h" });
    });
    expect(screen.getByRole("button", { name: /^Regional format, English \(UK\)/ })).toBeTruthy();
  });

  it("clears the time-format preference without changing the regional date format", async () => {
    mockFetchAccount.mockResolvedValueOnce({ ...baseAccount, preferred_time_format: "24h" });
    mockPatchProfile.mockResolvedValueOnce({ ...baseAccount, preferred_time_format: null });

    renderWithToast(<AccountPage />);
    await screen.findByRole("button", { name: /^Time format, 24-hour time/ });
    fireEvent.click(screen.getByRole("button", { name: /^Time format, 24-hour time/ }));
    fireEvent.click(screen.getByRole("button", { name: "System default (browser)" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(mockPatchProfile).toHaveBeenCalledWith({ preferred_time_format: null });
    });
    expect(screen.getByRole("button", { name: /^Regional format, English \(UK\)/ })).toBeTruthy();
  });

  it("toasts profile save errors", async () => {
    mockLoadedAccount();
    const { ApiError } = await import("../../src/api/client.js");
    mockPatchProfile.mockRejectedValueOnce(new ApiError(400, "Invalid display name"));

    renderWithToast(<AccountPage />);
    await waitFor(() => {
      expect(screen.getByLabelText("Display name")).toBeTruthy();
    });

    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "New Name" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Invalid display name/);
    });
  });

  it("keeps password mismatch inline without a toast", async () => {
    mockLoadedAccount();

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(screen.getByLabelText(newPasswordLabel)).toBeTruthy();
    });

    fireEvent.change(screen.getByLabelText(newPasswordLabel), {
      target: { value: "long-enough-pass" },
    });
    fireEvent.change(screen.getByLabelText("Confirm new password"), {
      target: { value: "different-pass" },
    });

    expect(screen.getByText("Passwords do not match.")).toBeTruthy();
    expect(screen.queryByTestId("at-toast")).toBeNull();
  });

  it("shows password strength feedback while typing a new password", async () => {
    mockLoadedAccount();

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(screen.getByLabelText(newPasswordLabel)).toBeTruthy();
    });

    fireEvent.change(screen.getByLabelText(newPasswordLabel), {
      target: { value: "short" },
    });
    expect(screen.getByText("Too short")).toBeTruthy();

    fireEvent.change(screen.getByLabelText(newPasswordLabel), {
      target: { value: PASSWORD_STRENGTH_STRONG },
    });
    expect(screen.getByText("Strong")).toBeTruthy();
  });

  it("exposes password-manager hints on the change-password form", async () => {
    mockLoadedAccount();

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(screen.getByLabelText("Current password")).toBeTruthy();
    });

    const form = screen.getByRole("form", { name: "Change password" });
    expect(form).toBeTruthy();

    expect(screen.getByLabelText("Current password").getAttribute("name")).toBe("current-password");
    expect(screen.getByLabelText("Current password").getAttribute("autocomplete")).toBe("current-password");

    const newPassword = screen.getByLabelText(newPasswordLabel);
    expect(newPassword.getAttribute("name")).toBe("new-password");
    expect(newPassword.getAttribute("autocomplete")).toBe("new-password");
    expect(newPassword.getAttribute("passwordrules")).toBe("minlength: 12;");

    // Matches the SSR /setup and /change-password pages, "new-password" lets
    // password managers fill/save the confirm field consistently.
    expect(screen.getByLabelText("Confirm new password").getAttribute("autocomplete")).toBe(
      "new-password",
    );

    const username = document.querySelector<HTMLInputElement>('input[name="username"]');
    expect(username?.value).toBe("admin@example.com");
    expect(username?.getAttribute("autocomplete")).toBe("username");
  });

  it("toasts password change success", async () => {
    mockLoadedAccount();
    mockPatchPassword.mockResolvedValueOnce({ sessions_revoked: 2 });

    await submitPasswordChangeForm();

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(
        /Password changed\. 2 other sessions revoked\./,
      );
    });
  });

  it("omits the revoked-session suffix when changing a password revokes no other sessions", async () => {
    mockLoadedAccount();
    mockPatchPassword.mockResolvedValueOnce({ sessions_revoked: 0 });

    await submitPasswordChangeForm();

    await waitFor(() => {
      expect(screen.getByText("Password changed.")).toBeTruthy();
    });
  });

  it("toasts password change errors", async () => {
    mockLoadedAccount();
    const { ApiError } = await import("../../src/api/client.js");
    mockPatchPassword.mockRejectedValueOnce(new ApiError(401, "wrong_password", "wrong_password"));

    await submitPasswordChangeForm();

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Current password is incorrect/);
    });
  });

  it("opens a step-up dialog on totp_required, without touching the password form's own layout", async () => {
    mockFetchAccount.mockResolvedValue(totpEnrolledAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    const { ApiError } = await import("../../src/api/client.js");
    mockPatchPassword.mockRejectedValueOnce(new ApiError(400, "totp_required", "totp_required"));

    await renderAndFillPasswordForm();
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Change password" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Authenticator or backup code")).toBeTruthy();
    // The field appears in the dialog, not in the (unchanged) form behind it.
    expect(screen.getByLabelText("Current password")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Change password" }).hasAttribute("disabled")).toBe(true);
  });

  it("shows an inline error in the dialog for a wrong step-up code and keeps it open", async () => {
    mockFetchAccount.mockResolvedValue(totpEnrolledAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    const { ApiError } = await import("../../src/api/client.js");
    mockPatchPassword
      .mockRejectedValueOnce(new ApiError(400, "totp_required", "totp_required"))
      .mockRejectedValueOnce(new ApiError(401, "invalid_totp", "invalid_totp"));

    const dialog = await openPasswordStepUpDialog();

    fireEvent.change(within(dialog).getByLabelText("Authenticator or backup code"), {
      target: { value: "000000" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Change password" }));

    await waitFor(() => {
      expect(within(dialog).getByText("Invalid authenticator or backup code.")).toBeTruthy();
    });
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect((screen.getByLabelText("Current password") as HTMLInputElement).value).toBe("old-password-1");
  });

  it("submits the code entered in the dialog and completes the password change", async () => {
    mockFetchAccount.mockResolvedValue(totpEnrolledAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    const { ApiError } = await import("../../src/api/client.js");
    mockPatchPassword
      .mockRejectedValueOnce(new ApiError(400, "totp_required", "totp_required"))
      .mockResolvedValueOnce({ sessions_revoked: 1 });

    const dialog = await openPasswordStepUpDialog();

    fireEvent.change(within(dialog).getByLabelText("Authenticator or backup code"), {
      target: { value: "123456" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Change password" }));

    await waitFor(() => {
      expect(screen.getByText(/Password changed\. 1 other session revoked\./)).toBeTruthy();
    });
    expect(mockPatchPassword).toHaveBeenLastCalledWith({
      current_password: "old-password-1",
      new_password: "new-password-12",
      new_password_confirm: "new-password-12",
      code: "123456",
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes the step-up dialog, toasts, and clears the entered code on a non-invalid_totp failure", async () => {
    mockFetchAccount.mockResolvedValue(totpEnrolledAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    const { ApiError } = await import("../../src/api/client.js");
    mockPatchPassword
      .mockRejectedValueOnce(new ApiError(400, "totp_required", "totp_required"))
      .mockRejectedValueOnce(new ApiError(429, "too many requests"))
      .mockRejectedValueOnce(new ApiError(400, "totp_required", "totp_required"));

    let dialog = await openPasswordStepUpDialog();

    fireEvent.change(within(dialog).getByLabelText("Authenticator or backup code"), {
      target: { value: "123456" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Change password" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.getByTestId("at-toast").textContent).toMatch(/too many requests/i);
    });

    // Reopening the dialog must not resurface the previously-rejected/rate-limited code.
    fireEvent.click(screen.getByRole("button", { name: "Change password" }));
    dialog = await screen.findByRole("dialog");
    expect((within(dialog).getByLabelText("Authenticator or backup code") as HTMLInputElement).value).toBe("");
  });

  it("cancels the step-up dialog without submitting and clears the entered code", async () => {
    mockFetchAccount.mockResolvedValue(totpEnrolledAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    const { ApiError } = await import("../../src/api/client.js");
    mockPatchPassword
      .mockRejectedValueOnce(new ApiError(400, "totp_required", "totp_required"))
      .mockRejectedValueOnce(new ApiError(400, "totp_required", "totp_required"));

    let dialog = await openPasswordStepUpDialog();

    fireEvent.change(within(dialog).getByLabelText("Authenticator or backup code"), {
      target: { value: "123456" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(mockPatchPassword).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Change password" }));
    dialog = await screen.findByRole("dialog");
    expect((within(dialog).getByLabelText("Authenticator or backup code") as HTMLInputElement).value).toBe("");
  });

  it("toasts MFA enrollment errors", async () => {
    mockLoadedAccount();
    const { ApiError } = await import("../../src/api/client.js");
    mockEnrollMfaTotp.mockRejectedValueOnce(new ApiError(409, "already_enrolled", "already_enrolled"));

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Set up" })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Set up" }));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/already enabled/i);
    });
  });

  it("requires backup-code acknowledgement before confirming fresh enrollment", async () => {
    mockLoadedAccount();
    mockEnrollMfaTotp.mockResolvedValueOnce({
      otpauthUri: "otpauth://totp/Admitto?secret=ABC",
      backupCodes: ["1111-2222", "3333-4444"],
      backupCodesAlreadyShown: false,
    });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Set up" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Set up" }));

    await waitFor(() => {
      expect(screen.getByLabelText("I've saved my backup codes")).toBeTruthy();
    });

    fireEvent.change(screen.getByLabelText("Authenticator code"), { target: { value: "123456" } });
    expect(screen.getByRole("button", { name: "Enable" }).hasAttribute("disabled")).toBe(true);

    fireEvent.click(screen.getByLabelText("I've saved my backup codes"));
    expect(screen.getByRole("button", { name: "Enable" }).hasAttribute("disabled")).toBe(false);
  });

  it("keeps enrollment usable when no backup-code section needs to be shown", async () => {
    mockLoadedAccount();
    mockEnrollMfaTotp.mockResolvedValueOnce({
      otpauthUri: "otpauth://totp/Admitto?secret=NONE",
      backupCodes: [],
      backupCodesAlreadyShown: false,
    });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Set up" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Set up" }));

    await waitFor(() => {
      expect(screen.getByLabelText("Authenticator code")).toBeTruthy();
    });
    expect(screen.queryByText("Backup codes: save all 10, shown once")).toBeNull();
    expect(screen.queryByLabelText("I've saved my backup codes")).toBeNull();
  });

  it("downloads backup codes as .txt in the enrollment page format", async () => {
    mockLoadedAccount();
    mockEnrollMfaTotp.mockResolvedValueOnce({
      otpauthUri: "otpauth://totp/Admitto?secret=ABC",
      backupCodes: ["1111-2222", "3333-4444"],
      backupCodesAlreadyShown: false,
    });

    const createObjectURL = vi.fn((_blob: Blob | MediaSource) => "blob:mock-codes");
    const revokeObjectURL = vi.fn();
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
    const anchorClicks: string[] = [];
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function (this: HTMLAnchorElement) {
        anchorClicks.push(this.download);
      });

    try {
      renderWithToast(<AccountPage activeTab="password" />);
      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Set up" })).toBeTruthy();
      });
      fireEvent.click(screen.getByRole("button", { name: "Set up" }));

      fireEvent.click(await screen.findByRole("button", { name: "Download" }));

      expect(createObjectURL).toHaveBeenCalledOnce();
      const blob = createObjectURL.mock.calls[0]![0] as Blob;
      const text = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(reader.error);
        reader.readAsText(blob);
      });
      expect(text).toBe("1111-2222\n3333-4444\n");
      expect(blob.type).toContain("text/plain");
      expect(anchorClicks).toEqual(["admitto-backup-codes.txt"]);
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:mock-codes");
    } finally {
      clickSpy.mockRestore();
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    }
  });

  it("toasts MFA confirm success", async () => {
    mockFetchAccount
      .mockResolvedValueOnce(baseAccount)
      .mockResolvedValueOnce(totpEnrolledAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockEnrollMfaTotp.mockResolvedValueOnce({
      otpauthUri: "otpauth://totp/Admitto?secret=ABC",
      backupCodes: [],
      backupCodesAlreadyShown: true,
    });
    mockConfirmMfaTotp.mockResolvedValueOnce(undefined);

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Set up" })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Set up" }));
    await waitFor(() => {
      expect(screen.getByLabelText("Authenticator code")).toBeTruthy();
    });

    fireEvent.change(screen.getByLabelText("Authenticator code"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Enable" }));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(
        /Two-factor authentication is enabled\./,
      );
    });
  });

  it("toasts MFA confirm errors", async () => {
    mockLoadedAccount();
    mockEnrollMfaTotp.mockResolvedValueOnce({
      otpauthUri: "otpauth://totp/Admitto?secret=ABC",
      backupCodes: [],
      backupCodesAlreadyShown: true,
    });
    const { ApiError } = await import("../../src/api/client.js");
    mockConfirmMfaTotp.mockRejectedValueOnce(new ApiError(400, "invalid_code", "invalid_code"));

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Set up" })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Set up" }));
    await waitFor(() => {
      expect(screen.getByLabelText("Authenticator code")).toBeTruthy();
    });

    fireEvent.change(screen.getByLabelText("Authenticator code"), { target: { value: "000000" } });
    fireEvent.click(screen.getByRole("button", { name: "Enable" }));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Invalid authenticator code/);
    });
  });

  it("asks for a step-up code before attaching an authenticator app to an account that has a method", async () => {
    mockFetchAccount
      .mockResolvedValueOnce(baseAccount)
      .mockResolvedValueOnce(totpEnrolledAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockEnrollMfaTotp.mockResolvedValueOnce({
      otpauthUri: "otpauth://totp/Admitto?secret=ABC",
      backupCodes: [],
      backupCodesAlreadyShown: true,
    });
    const { ApiError } = await import("../../src/api/client.js");
    mockConfirmMfaTotp
      .mockRejectedValueOnce(new ApiError(400, "totp_required", "totp_required"))
      .mockResolvedValueOnce(undefined);

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Set up" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Set up" }));
    await waitFor(() => {
      expect(screen.getByLabelText("Authenticator code")).toBeTruthy();
    });
    fireEvent.change(screen.getByLabelText("Authenticator code"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Enable" }));

    const proofField = await screen.findByLabelText("Authenticator or backup code");
    expect(screen.getByRole("button", { name: "Enable" }).hasAttribute("disabled")).toBe(true);
    fireEvent.change(proofField, { target: { value: "654321" } });
    fireEvent.click(screen.getByRole("button", { name: "Enable" }));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Two-factor authentication is enabled\./);
    });
    expect(mockConfirmMfaTotp).toHaveBeenLastCalledWith({ code: "123456", step_up: { code: "654321" } });
  });

  it("keeps a rejected authenticator-app step-up proof inside the dialog instead of a toast", async () => {
    mockLoadedAccount();
    mockEnrollMfaTotp.mockResolvedValueOnce({
      otpauthUri: "otpauth://totp/Admitto?secret=ABC",
      backupCodes: [],
      backupCodesAlreadyShown: true,
    });
    const { ApiError } = await import("../../src/api/client.js");
    mockConfirmMfaTotp
      .mockRejectedValueOnce(new ApiError(400, "totp_required", "totp_required"))
      .mockRejectedValueOnce(new ApiError(401, "invalid_totp", "invalid_totp"));

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Set up" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Set up" }));
    await waitFor(() => {
      expect(screen.getByLabelText("Authenticator code")).toBeTruthy();
    });
    fireEvent.change(screen.getByLabelText("Authenticator code"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Enable" }));
    fireEvent.change(await screen.findByLabelText("Authenticator or backup code"), { target: { value: "000000" } });
    fireEvent.click(screen.getByRole("button", { name: "Enable" }));

    const dialog = await screen.findByRole("dialog", { name: "Set up two-factor authentication" });
    await waitFor(() => {
      expect(within(dialog).getByText("Invalid authenticator or backup code.")).toBeTruthy();
    });
    expect(screen.queryByTestId("at-toast")).toBeNull();
  });

  it("toasts MFA reset success", async () => {
    mockFetchAccount
      .mockResolvedValueOnce(totpEnrolledAccount)
      .mockResolvedValueOnce(baseAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockResetMfa.mockResolvedValueOnce({ sessions_revoked: 1 });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(totpRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });

    const dialog = await openResetMfaDialog();
    expect(dialog.textContent).toMatch(/stay signed in on this device/i);
    fireEvent.change(within(dialog).getByLabelText("Current password", { selector: "#account-reset-password" }), {
      target: { value: "current-password" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reset" }));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(
        /Two-factor authentication reset\. 1 other session ended\./,
      );
    });
  });

  it("pluralizes the revoked-session count in the MFA reset toast", async () => {
    mockFetchAccount
      .mockResolvedValueOnce(totpEnrolledAccount)
      .mockResolvedValueOnce(baseAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockResetMfa.mockResolvedValueOnce({ sessions_revoked: 2 });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(totpRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });

    const dialog = await openResetMfaDialog();
    fireEvent.change(within(dialog).getByLabelText("Current password", { selector: "#account-reset-password" }), {
      target: { value: "current-password" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reset" }));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(
        /Two-factor authentication reset\. 2 other sessions ended\./,
      );
    });
  });

  it("cancels pending MFA enrollment and calls cancel API", async () => {
    mockLoadedAccount();
    mockEnrollMfaTotp.mockResolvedValueOnce({
      otpauthUri: "otpauth://totp/Admitto?secret=ABC",
      backupCodes: ["1111-2222"],
      backupCodesAlreadyShown: false,
    });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Set up" })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Set up" }));
    await waitFor(() => {
      expect(screen.getByText("Backup codes: save all 1, shown once")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(mockCancelMfaEnroll).toHaveBeenCalled();
      expect(screen.queryByLabelText("Authenticator code")).toBeNull();
    });
  });

  it("cancels the reset dialog without calling the reset API and clears the entered password", async () => {
    mockFetchAccount.mockResolvedValue(totpEnrolledAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(totpRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });

    let dialog = await openResetMfaDialog();
    fireEvent.change(within(dialog).getByLabelText("Current password", { selector: "#account-reset-password" }), {
      target: { value: "current-password" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(mockResetMfa).not.toHaveBeenCalled();

    dialog = await openResetMfaDialog();
    expect(
      (within(dialog).getByLabelText("Current password", { selector: "#account-reset-password" }) as HTMLInputElement)
        .value,
    ).toBe("");
  });

  it("revokes all other sessions successfully", async () => {
    const { currentSession, otherSession } = makeCurrentAndOtherSessions();
    mockLoadedAccount();
    mockFetchSessions.mockResolvedValue({ sessions: [currentSession, otherSession] });
    mockDeleteSession.mockResolvedValue(undefined);

    renderWithToast(<AccountPage activeTab="sessions" />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Revoke all other sessions" })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Revoke all other sessions" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

    await waitFor(() => {
      expect(mockDeleteSession).toHaveBeenCalledWith("sess-2");
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it("shows a recoverable session-load error and retries the request", async () => {
    mockFetchAccount.mockResolvedValue(baseAccount);
    mockFetchSessions
      .mockRejectedValueOnce(new Error("internal session transport detail"))
      .mockResolvedValueOnce({ sessions: [] });

    renderWithToast(<AccountPage activeTab="sessions" />);
    expect(await screen.findByText("Could not load sessions.")).toBeTruthy();
    expect(screen.getByText("Could not load sessions.").closest("[role='alert']")).not.toBeNull();
    expect(screen.queryByText("internal session transport detail")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => {
      expect(mockFetchSessions).toHaveBeenCalledTimes(2);
      expect(screen.getByText("No active sessions.")).toBeTruthy();
    });
  });

  it("cancels individual and bulk session revocation dialogs without making changes", async () => {
    const { currentSession, otherSession } = makeCurrentAndOtherSessions();
    mockFetchAccount.mockResolvedValue(baseAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [currentSession, otherSession] });

    renderWithToast(<AccountPage activeTab="sessions" />);
    await screen.findByRole("button", { name: "Revoke all other sessions" });

    const otherSessionRevoke = screen
      .getAllByRole("button", { name: REVOKE_SESSION_BUTTON })
      .find((btn) => !(btn as HTMLButtonElement).disabled);
    expect(otherSessionRevoke).toBeTruthy();
    fireEvent.click(otherSessionRevoke!);
    let dialog = await screen.findByRole("dialog", { name: "Revoke session" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Revoke all other sessions" }));
    dialog = await screen.findByRole("dialog", { name: "Revoke all other sessions" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mockDeleteSession).not.toHaveBeenCalled();
  });

  it("labels sessions from browser and operating-system user agents", async () => {
    mockLoadedAccount();
    mockFetchSessions.mockResolvedValue({
      sessions: [
        makeAccountSession({
          id: "edge-windows",
          deviceLabel: null,
          userAgent: "Mozilla/5.0 (Windows NT 10.0) Edg/123.0",
        }),
        makeAccountSession({
          id: "chrome-macos",
          isCurrent: false,
          deviceLabel: null,
          userAgent: "Mozilla/5.0 (Mac OS X 10_15_7) Chrome/123.0",
        }),
        makeAccountSession({
          id: "firefox-linux",
          isCurrent: false,
          deviceLabel: null,
          userAgent: "Mozilla/5.0 (X11; Linux x86_64) Firefox/123.0",
        }),
        makeAccountSession({
          id: "safari-ios",
          isCurrent: false,
          deviceLabel: null,
          userAgent: "Mobile iPhone Safari/17.0",
        }),
        makeAccountSession({
          id: "unknown",
          isCurrent: false,
          deviceLabel: null,
          userAgent: "curl/8.7.1",
        }),
      ],
    });

    renderWithToast(<AccountPage activeTab="sessions" />);

    await waitFor(() => {
      expect(screen.getByText("Edge / Windows")).toBeTruthy();
    });
    expect(screen.getByText("Chrome / macOS")).toBeTruthy();
    expect(screen.getByText("Firefox / Linux")).toBeTruthy();
    expect(screen.getByText("Safari / iOS")).toBeTruthy();
    expect(screen.getByText("curl/8.7.1")).toBeTruthy();
  });

  it("shows the signer's stored timezone under Logged in when Session.timezone is set", async () => {
    mockLoadedAccount();
    mockFetchSessions.mockResolvedValue({
      sessions: [
        makeAccountSession({
          timezone: "Europe/Warsaw",
          loginAt: "2026-01-01T12:00:00.000Z",
        }),
      ],
    });

    renderWithToast(<AccountPage activeTab="sessions" />);

    await waitFor(() => {
      expect(screen.getByText(/Europe\/Warsaw/)).toBeTruthy();
    });
    expect(screen.getByTitle("Signer's local time")).toBeTruthy();
  });

  it("shows the resolved country under the IP address for a session with one", async () => {
    mockLoadedAccount();
    mockFetchSessions.mockResolvedValue({
      sessions: [
        makeAccountSession({ ip: "192.0.2.10", country: { kind: "resolved", countryCode: "FR" } }),
      ],
    });

    renderWithToast(<AccountPage activeTab="sessions" />);

    await waitFor(() => {
      expect(screen.getByText("192.0.2.10")).toBeTruthy();
    });
    expect(screen.getByText("France")).toBeTruthy();
  });

  it("shows OIDC-only MFA guidance when local password is unavailable", async () => {
    mockFetchAccount.mockResolvedValue({ ...baseAccount, has_local_password: false, roles: [] });
    mockFetchSessions.mockResolvedValue({ sessions: [] });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(
        screen.getByText(/Two-factor setup requires a local password/i),
      ).toBeTruthy();
    });
    expect(screen.queryByRole("button", { name: "Set up" })).toBeNull();
  });

  it("shows OIDC-only MFA reset guidance alongside the methods list, when already enrolled with no local password", async () => {
    mockFetchAccount.mockResolvedValue({ ...totpEnrolledAccount, has_local_password: false, roles: [] });
    mockFetchSessions.mockResolvedValue({ sessions: [] });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(
        screen.getByText(/Two-factor reset requires a local password/i),
      ).toBeTruthy();
    });
    expect(screen.getByText("Authenticator app (TOTP)")).toBeTruthy();
    // "Reset everything" needs a local password to reset with, so it stays hidden here - but the
    // menu itself still shows for "Forget all trusted devices", which doesn't need one.
    fireEvent.click(screen.getByRole("button", { name: "Two-factor authentication options" }));
    expect(await screen.findByRole("menuitem", { name: /^Forget all trusted devices/ })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: /^Reset everything/ })).toBeNull();
  });

  it("copies the otpauth URI during enrollment", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const originalClipboard = navigator.clipboard;
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    try {
      await startTotpSetup("otpauth://totp/Admitto?secret=ABC");

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Copy URI" })).toBeTruthy();
      });
      fireEvent.click(screen.getByRole("button", { name: "Copy URI" }));

      await waitFor(() => {
        expect(writeText).toHaveBeenCalledWith("otpauth://totp/Admitto?secret=ABC");
        expect(screen.getByRole("button", { name: "Copied!" })).toBeTruthy();
      });

      vi.advanceTimersByTime(2000);
      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Copy URI" })).toBeTruthy();
      });
    } finally {
      vi.useRealTimers();
      Object.assign(navigator, { clipboard: originalClipboard });
    }
  });

  it("shows the otpauth URI when QR rendering fails", async () => {
    await startTotpSetup("otpauth://totp/Admitto?secret=QRFAIL");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Simulate QR fail" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Simulate QR fail" }));

    await waitFor(() => {
      expect(screen.getByText("otpauth://totp/Admitto?secret=QRFAIL")).toBeTruthy();
    });
  });

  it("hides the QR fallback URI when a later render succeeds", async () => {
    await startTotpSetup("otpauth://totp/Admitto?secret=QRRECOVER");
    await screen.findByRole("button", { name: "Simulate QR fail" });
    fireEvent.click(screen.getByRole("button", { name: "Simulate QR fail" }));
    expect(await screen.findByText("otpauth://totp/Admitto?secret=QRRECOVER")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Simulate QR ok" }));
    await waitFor(() => {
      expect(screen.queryByText("otpauth://totp/Admitto?secret=QRRECOVER")).toBeNull();
    });
  });

  it("keeps the otpauth URI visible after copy when QR rendering failed", async () => {
    const originalClipboard = navigator.clipboard;
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    try {
      await startTotpSetup("otpauth://totp/Admitto?secret=QRCLIP");
      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Simulate QR fail" })).toBeTruthy();
      });
      fireEvent.click(screen.getByRole("button", { name: "Simulate QR fail" }));
      fireEvent.click(screen.getByRole("button", { name: "Copy URI" }));

      await waitFor(() => {
        expect(writeText).toHaveBeenCalledWith("otpauth://totp/Admitto?secret=QRCLIP");
        expect(screen.getByText("otpauth://totp/Admitto?secret=QRCLIP")).toBeTruthy();
      });
    } finally {
      Object.assign(navigator, { clipboard: originalClipboard });
    }
  });

  it("copies via execCommand when clipboard API is unavailable", async () => {
    const originalClipboard = navigator.clipboard;
    Object.assign(navigator, { clipboard: undefined });
    const originalExecCommand = document.execCommand;
    const execCommand = vi.fn().mockReturnValue(true);
    document.execCommand = execCommand as typeof document.execCommand;

    try {
      await startTotpSetup("otpauth://totp/Admitto?secret=EXEC");
      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Copy URI" })).toBeTruthy();
      });
      fireEvent.click(screen.getByRole("button", { name: "Copy URI" }));

      await waitFor(() => {
        expect(execCommand).toHaveBeenCalledWith("copy");
        expect(screen.getByRole("button", { name: "Copied!" })).toBeTruthy();
      });
    } finally {
      document.execCommand = originalExecCommand;
      Object.assign(navigator, { clipboard: originalClipboard });
    }
  });

  it("continues MFA setup when canceling a missing pending enrollment fails", async () => {
    mockCancelMfaEnroll.mockRejectedValueOnce(new Error("no pending enrollment"));
    await startTotpSetup("otpauth://totp/Admitto?secret=ABC");

    await waitFor(() => {
      expect(mockCancelMfaEnroll).toHaveBeenCalled();
      expect(mockEnrollMfaTotp).toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "Copy URI" })).toBeTruthy();
    });
  });

  it("shows the otpauth URI when clipboard is unavailable", async () => {
    const originalClipboard = navigator.clipboard;
    Object.assign(navigator, { clipboard: undefined });

    try {
      await startTotpSetup("otpauth://totp/Admitto?secret=NOCLIP");
      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Copy URI" })).toBeTruthy();
      });
      fireEvent.click(screen.getByRole("button", { name: "Copy URI" }));

      await waitFor(() => {
        expect(screen.getByText("otpauth://totp/Admitto?secret=NOCLIP")).toBeTruthy();
      });
    } finally {
      Object.assign(navigator, { clipboard: originalClipboard });
    }
  });

  it("revokes a single other session successfully", async () => {
    const { currentSession, otherSession } = makeCurrentAndOtherSessions();
    mockLoadedAccount();
    mockFetchSessions.mockResolvedValue({ sessions: [currentSession, otherSession] });
    mockDeleteSession.mockResolvedValue(undefined);

    renderWithToast(<AccountPage activeTab="sessions" />);
    await waitFor(() => {
      expect(screen.getAllByRole("button", { name: REVOKE_SESSION_BUTTON }).length).toBeGreaterThan(0);
    });

    const revokeButtons = screen.getAllByRole("button", { name: REVOKE_SESSION_BUTTON });
    const otherRevoke = revokeButtons.find((btn) => !btn.hasAttribute("disabled"));
    expect(otherRevoke).toBeTruthy();
    fireEvent.click(otherRevoke!);
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

    await waitFor(() => {
      expect(mockDeleteSession).toHaveBeenCalledWith("sess-2");
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it("closes reset confirmation dialog on cancel", async () => {
    mockFetchAccount.mockResolvedValue(totpEnrolledAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(totpRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });

    const dialog = await openResetMfaDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(mockResetMfa).not.toHaveBeenCalled();
  });

  it("shows load account failure", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    mockFetchAccount.mockRejectedValueOnce(new ApiError(500, "secret_internal"));
    mockFetchSessions.mockResolvedValueOnce({ sessions: [] });
    renderWithToast(<AccountPage />);
    await waitFor(() => {
      expect(screen.getByText("Could not load account.")).toBeTruthy();
    });
    expect(screen.getByText("Could not load account")).toBeTruthy();
    expect(screen.getByText("Could not load account").closest("[role='alert']")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(screen.queryByText("secret_internal")).toBeNull();
  });

  it("shows load sessions failure", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    mockFetchAccount.mockResolvedValueOnce(baseAccount);
    mockFetchSessions.mockRejectedValueOnce(new ApiError(500, "secret_internal"));
    renderWithToast(<AccountPage activeTab="sessions" />);
    // The title says what failed, in the shared error placeholder (the glyph over it), and the description says why.
    await waitFor(() => expect(document.querySelector(".at-empty-state--error[role='alert']")).not.toBeNull());
    const alert = document.querySelector(".at-empty-state--error[role='alert']");
    expect(alert?.querySelector(".at-empty-state__title")?.textContent).toBe("Could not load sessions");
    expect(alert?.querySelector(".at-empty-state__desc")?.textContent).toBe("Could not load sessions.");
    expect(alert?.querySelector(".at-empty-state__icon i.ti-circle-x")).not.toBeNull();
    expect(screen.queryByText("secret_internal")).toBeNull();
  });

  it("shows revoke session failure", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    const otherSession = {
      id: "sess-2",
      userId: "usr-1",
      userEmail: "admin@example.com",
      userDisplayName: "Admin",
      role: "superadmin" as const,
      deviceLabel: "Other",
      ip: null,
      country: { kind: "unknown" as const },
      userAgent: null,
      loginAt: "2026-01-01T00:00:00.000Z",
      lastSeenAt: "2026-01-01T01:00:00.000Z",
      expiresAt: "2026-01-02T00:00:00.000Z",
      authMethod: "local",
      stage: "active",
      timezone: null,
      isCurrent: false,
    };
    mockLoadedAccount();
    mockFetchSessions.mockResolvedValue({ sessions: [otherSession] });
    mockDeleteSession.mockRejectedValueOnce(new ApiError(500, "secret_internal"));
    renderWithToast(<AccountPage activeTab="sessions" />);
    await waitFor(() => {
      expect(screen.getAllByRole("button", { name: REVOKE_SESSION_BUTTON }).length).toBeGreaterThan(0);
    });
    fireEvent.click(screen.getAllByRole("button", { name: REVOKE_SESSION_BUTTON })[0]!);
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));
    await waitFor(() => {
      expect(within(dialog).getByText(/Failed to revoke session/)).toBeTruthy();
    });
  });

  it("shows revoke all sessions failure", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    const currentSession = {
      id: "sess-1",
      userId: "usr-1",
      userEmail: "admin@example.com",
      userDisplayName: "Admin",
      role: "superadmin" as const,
      deviceLabel: "This device",
      ip: null,
      country: { kind: "unknown" as const },
      userAgent: null,
      loginAt: "2026-01-01T00:00:00.000Z",
      lastSeenAt: "2026-01-01T01:00:00.000Z",
      expiresAt: "2026-01-02T00:00:00.000Z",
      authMethod: "local",
      stage: "active",
      timezone: null,
      isCurrent: true,
    };
    const otherSession = {
      ...currentSession,
      id: "sess-2",
      deviceLabel: "Other device",
      isCurrent: false,
    };
    mockLoadedAccount();
    mockFetchSessions.mockResolvedValue({ sessions: [currentSession, otherSession] });
    mockDeleteSession.mockRejectedValueOnce(new ApiError(500, "secret_internal"));
    renderWithToast(<AccountPage activeTab="sessions" />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Revoke all other sessions" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Revoke all other sessions" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));
    await waitFor(() => {
      expect(within(dialog).getByText(/Failed to revoke sessions/)).toBeTruthy();
    });
  });

  it("shows reset 2FA failure", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    mockFetchAccount.mockResolvedValue(totpEnrolledAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockResetMfa.mockRejectedValueOnce(new ApiError(500, "secret_internal"));
    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(totpRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });
    const dialog = await openResetMfaDialog();
    fireEvent.change(within(dialog).getByLabelText("Current password", { selector: "#account-reset-password" }), {
      target: { value: "current-password" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reset" }));
    await waitFor(() => {
      expect(within(dialog).getByText(/Failed to reset 2FA/)).toBeTruthy();
    });
  });

  it("toasts and reveals the code field when reset requires a step-up code", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    mockFetchAccount.mockResolvedValue(totpEnrolledAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockResetMfa.mockRejectedValueOnce(new ApiError(400, "totp_required", "totp_required"));
    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(totpRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });
    const dialog = await openResetMfaDialog();
    fireEvent.change(within(dialog).getByLabelText("Current password", { selector: "#account-reset-password" }), {
      target: { value: "current-password" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reset" }));

    // The dialog stays open, progressive disclosure reveals the code field right here (same
    // pattern as the remove-credential dialog), plus a toast explaining why.
    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(
        /Enter your authenticator app code to continue\./,
      );
    });
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(within(dialog).getByLabelText("Authenticator or backup code")).toBeTruthy();
  });

  it("submits the entered step-up code and completes the reset", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    mockFetchAccount
      .mockResolvedValueOnce(totpEnrolledAccount)
      .mockResolvedValueOnce(baseAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockResetMfa
      .mockRejectedValueOnce(new ApiError(400, "totp_required", "totp_required"))
      .mockResolvedValueOnce({ sessions_revoked: 0 });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(totpRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });
    const dialog = await openResetMfaDialog();
    fireEvent.change(within(dialog).getByLabelText("Current password", { selector: "#account-reset-password" }), {
      target: { value: "current-password" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reset" }));
    await waitFor(() => {
      expect(within(dialog).getByLabelText("Authenticator or backup code")).toBeTruthy();
    });
    // Confirm button stays disabled once the code field appears, until a code is entered.
    expect(within(dialog).getByRole("button", { name: "Reset" }).hasAttribute("disabled")).toBe(true);

    fireEvent.change(within(dialog).getByLabelText("Authenticator or backup code"), {
      target: { value: "123456" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reset" }));

    await waitFor(() => {
      expect(screen.getByText(/Two-factor authentication reset\./)).toBeTruthy();
    });
    expect(mockResetMfa).toHaveBeenLastCalledWith({ password: "current-password", code: "123456" });
  });

  it("resets MFA using a passkey/security key as step-up proof instead of a code", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    const account: AccountDto = {
      ...totpEnrolledAccount,
      mfa_methods: [...totpEnrolledAccount.mfa_methods, makeWebauthnMethod()],
    };
    mockFetchAccount.mockResolvedValueOnce(account).mockResolvedValueOnce(baseAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockResetMfa
      .mockRejectedValueOnce(new ApiError(400, "totp_required", "totp_required"))
      .mockResolvedValueOnce({ sessions_revoked: 0 });
    mockBeginWebauthnAssertion.mockResolvedValue({ options: { challenge: "chal-1" } } as never);
    mockStartAuthentication.mockResolvedValue({ id: "cred-1" } as never);

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(totpRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });
    const dialog = await openResetMfaDialog();
    fireEvent.change(within(dialog).getByLabelText("Current password", { selector: "#account-reset-password" }), {
      target: { value: "current-password" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reset" }));
    const stepUpButton = await screen.findByRole("button", { name: "Use a passkey or security key" });
    fireEvent.click(stepUpButton);

    await waitFor(() => {
      expect(screen.getByText(/Two-factor authentication reset\./)).toBeTruthy();
    });
    expect(mockResetMfa).toHaveBeenLastCalledWith({
      password: "current-password",
      webauthn: { response: { id: "cred-1" } },
    });
  });

  it("clears a stale reset error when the confirm dialog is reopened", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    mockFetchAccount.mockResolvedValue(totpEnrolledAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockResetMfa.mockRejectedValueOnce(new ApiError(500, "secret_internal"));
    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(totpRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });
    let dialog = await openResetMfaDialog();
    fireEvent.change(within(dialog).getByLabelText("Current password", { selector: "#account-reset-password" }), {
      target: { value: "current-password" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reset" }));
    await waitFor(() => {
      expect(within(dialog).getByText(/Failed to reset 2FA/)).toBeTruthy();
    });

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    dialog = await openResetMfaDialog();
    expect(within(dialog).queryByText(/Failed to reset 2FA/)).toBeNull();
  });
});

describe("AccountPage: Sessions pagination and responsive layout", () => {
  function manySessions(n: number) {
    return Array.from({ length: n }, (_, i) =>
      makeAccountSession({ id: `sess-${i}`, deviceLabel: `Device ${i}`, isCurrent: i === 0 }),
    );
  }

  it("paginates active sessions 10 per page by default", async () => {
    mockLoadedAccount();
    mockFetchSessions.mockResolvedValue({ sessions: manySessions(12) });

    renderWithToast(<AccountPage activeTab="sessions" />);
    await screen.findByRole("table");

    expect(screen.getByText("Showing 1–10 of 12")).toBeTruthy();
    expect(screen.getByText("Page 1 of 2")).toBeTruthy();
    expect(screen.getByText("Device 0")).toBeTruthy();
    expect(screen.queryByText("Device 10")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Next" }));

    expect(screen.getByText("Showing 11–12 of 12")).toBeTruthy();
    expect(screen.getByText("Page 2 of 2")).toBeTruthy();
    expect(screen.getByText("Device 10")).toBeTruthy();
    expect(screen.queryByText("Device 0")).toBeNull();
  });

  it("changing rows-per-page resets to page 1 and shows every session on one page", async () => {
    mockLoadedAccount();
    mockFetchSessions.mockResolvedValue({ sessions: manySessions(12) });

    renderWithToast(<AccountPage activeTab="sessions" />);
    await screen.findByRole("table");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Page 2 of 2")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /^Rows per page,/ }));
    fireEvent.click(screen.getByRole("button", { name: "25" }));

    expect(screen.getByText("Showing 1–12 of 12")).toBeTruthy();
    expect(screen.getByText("Page 1 of 1")).toBeTruthy();
  });

  it("steps from the clamped page, not a stale raw page, after a revoke shrinks the page count", async () => {
    // 21 sessions = 3 pages of 10/10/1. Revoking the sole session on page 3 leaves 20 = 2 pages,
    // clamping the view to page 2 - Previous must then land on page 1, not stay on page 2
    // (same fix, and same test shape, as Users & roles' ActiveSessionsTab).
    mockFetchAccount.mockResolvedValueOnce(baseAccount);
    mockFetchSessions.mockResolvedValueOnce({ sessions: manySessions(21) });
    mockDeleteSession.mockResolvedValueOnce(undefined);
    mockFetchSessions.mockResolvedValueOnce({ sessions: manySessions(20) });

    renderWithToast(<AccountPage activeTab="sessions" />);
    await screen.findByRole("table");

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Page 3 of 3")).toBeTruthy();

    fireEvent.click(screen.getAllByRole("button", { name: REVOKE_SESSION_BUTTON })[0]!);
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

    await waitFor(() => {
      expect(screen.getByText("Page 2 of 2")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    expect(screen.getByText("Page 1 of 2")).toBeTruthy();
  });

  it("draws the sessions in the shared box of a padded card and asks for the 1024px breakpoint, not 768px", async () => {
    const queries: string[] = [];
    vi.stubGlobal("matchMedia", (query: string) => {
      queries.push(query);
      return { matches: true, media: query, addEventListener: () => undefined, removeEventListener: () => undefined };
    });
    mockLoadedAccount();
    const { currentSession, otherSession } = makeCurrentAndOtherSessions();
    mockFetchSessions.mockResolvedValue({ sessions: [currentSession, otherSession] });

    const { container } = renderWithToast(<AccountPage activeTab="sessions" />);
    await screen.findByRole("table");

    // A box inside the padded body of the card, not the table bled to the card's edges, and no scroll region of its own around it.
    const box = container.querySelector(".item-table.account-sessions-table > .attendees-table-wrap > table.table");
    expect(box).toBeTruthy();
    expect(box!.closest(".at-card")?.querySelector(".at-card__body")?.contains(box)).toBe(true);
    expect(container.querySelector(".account-sessions-table-wrap")).toBeNull();
    expect(queries).toContain("(min-width: 1024px)");
    expect(queries).not.toContain("(min-width: 768px)");
  });

  it("keeps the columns in the order their widths are written for, with Sign-in the only one a laptop-width box drops", async () => {
    mockLoadedAccount();
    const { currentSession, otherSession } = makeCurrentAndOtherSessions();
    mockFetchSessions.mockResolvedValue({ sessions: [currentSession, otherSession] });

    const { container } = renderWithToast(<AccountPage activeTab="sessions" />);
    await screen.findByRole("table");

    // The widths in account-page.css are `:nth-child` rules, so a column moved here would take another column's width.
    const headings = [...container.querySelectorAll(".account-sessions-table thead th")];
    expect(headings.map((th) => th.textContent?.trim())).toEqual(["Device", "IP address", "Logged in", "Last active", "Sign-in", "Actions"]);
    expect(headings.filter((th) => th.classList.contains("sessions-col-tablet-hide")).map((th) => th.textContent)).toEqual(["Sign-in"]);
    for (const row of container.querySelectorAll(".account-sessions-table tbody tr")) {
      expect(row.children).toHaveLength(6);
      expect(row.children[4]?.classList.contains("sessions-col-tablet-hide")).toBe(true);
    }
  });

  it("keeps the device and the Current badge of this browser's session in one wrapper, in the table and in a card", async () => {
    mockLoadedAccount();
    const { currentSession, otherSession } = makeCurrentAndOtherSessions();
    mockFetchSessions.mockResolvedValue({ sessions: [currentSession, otherSession] });

    const desktop = renderWithToast(<AccountPage activeTab="sessions" />);
    await screen.findByRole("table");
    // The wrapper lays the two out on one line while they fit (CSS); only the current session has a badge.
    let devices = [...desktop.container.querySelectorAll(".account-sessions-table .sessions-device")];
    expect(devices.map((d) => d.textContent)).toEqual(["This deviceCurrent", "Other"]);
    cleanup();

    mockMatchMedia(false);
    const mobile = renderWithToast(<AccountPage activeTab="sessions" />);
    await screen.findByText("Other");
    devices = [...mobile.container.querySelectorAll(".account-sessions-card__head .sessions-device")];
    expect(devices.map((d) => d.textContent)).toEqual(["This deviceCurrent", "Other"]);
  });

  it("shows a stacked card layout instead of a table below the desktop breakpoint", async () => {
    mockMatchMedia(false);
    mockLoadedAccount();
    const { currentSession, otherSession } = makeCurrentAndOtherSessions();
    mockFetchSessions.mockResolvedValue({ sessions: [currentSession, otherSession] });

    renderWithToast(<AccountPage activeTab="sessions" />);
    await waitFor(() => {
      expect(screen.getByText("Other")).toBeTruthy();
    });

    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByText("This device")).toBeTruthy();
    expect(screen.getByText("Showing 1–2 of 2")).toBeTruthy();

    const revokeButtons = screen.getAllByRole("button", { name: REVOKE_SESSION_BUTTON });
    const otherRevoke = revokeButtons.find((btn) => !btn.hasAttribute("disabled"));
    expect(otherRevoke).toBeTruthy();
    fireEvent.click(otherRevoke!);
    expect(await screen.findByRole("dialog")).toBeTruthy();
  });
});

describe("AccountPage profile: phone number", () => {
  it("pre-fills the country code and number from the account, and saves changes to both", async () => {
    mockLoadedAccount({ ...baseAccount, phone_country_code: "+48", phone_number: "500100200" });
    mockPatchProfile.mockResolvedValueOnce({
      display_name: baseAccount.display_name,
      preferred_locale: baseAccount.preferred_locale,
      preferred_time_format: baseAccount.preferred_time_format,
      phone_country_code: "+1",
      phone_number: "5551234",
    });

    renderWithToast(<AccountPage />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Phone country code, Poland \+48/ })).toBeTruthy();
    });
    expect((document.getElementById("account-phone-number") as HTMLInputElement).value).toBe("500100200");

    fireEvent.click(screen.getByRole("button", { name: /Phone country code/ }));
    fireEvent.change(screen.getByLabelText("Search country or dial code"), {
      target: { value: "United States" },
    });
    fireEvent.click(screen.getByRole("button", { name: /United States/ }));
    fireEvent.change(document.getElementById("account-phone-number")!, { target: { value: "5551234" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(mockPatchProfile).toHaveBeenCalledWith({
        phone_country_code: "+1",
        phone_number: "5551234",
      });
    });
  });

  it("sends null for only the field that was cleared (phone fields are diffed independently)", async () => {
    mockLoadedAccount({ ...baseAccount, phone_country_code: "+48", phone_number: "500100200" });
    mockPatchProfile.mockResolvedValueOnce({
      display_name: baseAccount.display_name,
      preferred_locale: baseAccount.preferred_locale,
      preferred_time_format: baseAccount.preferred_time_format,
      phone_country_code: "+48",
      phone_number: null,
    });

    renderWithToast(<AccountPage />);
    await waitFor(() => {
      expect((document.getElementById("account-phone-number") as HTMLInputElement).value).toBe("500100200");
    });

    fireEvent.change(document.getElementById("account-phone-number")!, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(mockPatchProfile).toHaveBeenCalledWith({ phone_number: null });
    });
  });

  it("does not send phone fields when they are unchanged", async () => {
    mockLoadedAccount();
    mockPatchProfile.mockResolvedValueOnce({ ...baseAccount, display_name: "New Name" });

    renderWithToast(<AccountPage />);
    await waitFor(() => {
      expect(screen.getByLabelText("Display name")).toBeTruthy();
    });

    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "New Name" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(mockPatchProfile).toHaveBeenCalledWith({ display_name: "New Name" });
    });
  });
});

describe("AccountPage profile: account type", () => {
  it("shows 'Local account' and the password hint for accounts with only a local password", async () => {
    mockFetchAccount.mockResolvedValue({ ...baseAccount, has_local_password: true, external_identities: [] });
    mockFetchSessions.mockResolvedValue({ sessions: [] });

    renderWithToast(<AccountPage />);
    await waitFor(() => {
      expect(screen.getByText("Local account")).toBeTruthy();
    });
    expect(screen.getByText(/Signed in with a password you set/)).toBeTruthy();
  });

  it("shows 'Managed by <provider>' and the IdP hint for accounts without a local password", async () => {
    mockFetchAccount.mockResolvedValue({
      ...baseAccount,
      has_local_password: false,
      external_identities: [{ id: "ei1", provider_id: "p1", provider_display_name: "Okta", linked_at: "2026-01-01T00:00:00.000Z" }],
    });
    mockFetchSessions.mockResolvedValue({ sessions: [] });

    renderWithToast(<AccountPage />);
    await waitFor(() => {
      expect(screen.getByText("Managed by Okta")).toBeTruthy();
    });
    expect(screen.getByText(/password and two-factor authentication are managed there/i)).toBeTruthy();
  });

  it("prioritizes the linked provider and mentions the fallback password when the account has both", async () => {
    mockFetchAccount.mockResolvedValue({
      ...baseAccount,
      has_local_password: true,
      external_identities: [{ id: "ei1", provider_id: "p1", provider_display_name: "Okta", linked_at: "2026-01-01T00:00:00.000Z" }],
    });
    mockFetchSessions.mockResolvedValue({ sessions: [] });

    renderWithToast(<AccountPage />);
    await waitFor(() => {
      expect(screen.getByText("Managed by Okta")).toBeTruthy();
    });
    expect(screen.getByText(/local password available as a fallback/)).toBeTruthy();
  });

  it("joins multiple linked providers by name", async () => {
    mockFetchAccount.mockResolvedValue({
      ...baseAccount,
      has_local_password: false,
      external_identities: [
        { id: "ei1", provider_id: "p1", provider_display_name: "Okta", linked_at: "2026-01-01T00:00:00.000Z" },
        { id: "ei2", provider_id: "p2", provider_display_name: "Authentik", linked_at: "2026-01-02T00:00:00.000Z" },
      ],
    });
    mockFetchSessions.mockResolvedValue({ sessions: [] });

    renderWithToast(<AccountPage />);
    await waitFor(() => {
      expect(screen.getByText("Managed by Okta + Authentik")).toBeTruthy();
    });
  });

  it("shows 'Regional format' label for locale select", async () => {
    mockFetchAccount.mockResolvedValue(baseAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });

    renderWithToast(<AccountPage />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /^Regional format,/ })).toBeTruthy();
    });
  });

  it("shows a separate Time format select", async () => {
    mockFetchAccount.mockResolvedValue(baseAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });

    renderWithToast(<AccountPage />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /^Time format,/ })).toBeTruthy();
    });
  });
});

const LINKED_ACCOUNT: AccountDto = {
  ...baseAccount,
  has_local_password: false,
  external_identities: [
    { id: "ei1", provider_id: "p1", provider_display_name: "Okta", provider_type: "oidc", linked_at: "2026-01-01T00:00:00.000Z" },
  ],
};

/** Opens the Profile card's "SSO" menu and clicks one item in it. */
function clickIdentityMenuItem(namePattern: RegExp | string) {
  fireEvent.click(screen.getByRole("button", { name: "SSO" }));
  fireEvent.click(screen.getByRole("menuitem", { name: namePattern }));
}

/** Opens the "Unlink SSO" confirm dialog and submits it with a valid new password. Caller must
 * mock `mockFetchAccount`/`mockFetchSessions` and configure `mockUnlinkExternalIdentity`
 * beforehand. Returns the dialog element, for callers that assert on it staying open. */
async function submitUnlinkSsoDialog(): Promise<HTMLElement> {
  renderWithToast(<AccountPage />);

  await screen.findByRole("button", { name: "SSO" });
  clickIdentityMenuItem(/Unlink SSO/);
  const dialog = await screen.findByRole("dialog");
  fireEvent.change(within(dialog).getByLabelText("New local password"), { target: { value: "long-enough-password" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Unlink" }));
  return dialog;
}

/** Same as `submitUnlinkSsoDialog`, but for the totp_required case: waits for the rejected first
 * attempt and returns the step-up dialog it opens. */
async function openUnlinkStepUpDialog(): Promise<HTMLElement> {
  await submitUnlinkSsoDialog();

  await waitFor(() => {
    expect(mockUnlinkExternalIdentity).toHaveBeenCalledTimes(1);
  });
  return screen.findByRole("dialog");
}

describe("AccountPage profile: identity provider actions menu", () => {
  it("hides the menu trigger when nothing is linked and no providers are available", async () => {
    mockLoadedAccount();
    renderWithToast(<AccountPage />);
    await waitFor(() => {
      expect(screen.getByText("Local account")).toBeTruthy();
    });
    expect(screen.queryByRole("button", { name: "SSO" })).toBeNull();
  });

  it("shows a Connect item per available provider when nothing is linked yet", async () => {
    vi.stubGlobal("location", { ...window.location, assign: vi.fn() });
    mockFetchAccount.mockResolvedValue({
      ...baseAccount,
      available_identity_providers: [
        { id: "p1", display_name: "Okta" },
        { id: "p2", display_name: "Authentik" },
      ],
    });
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    renderWithToast(<AccountPage />);

    await screen.findByRole("button", { name: "SSO" });
    clickIdentityMenuItem(/Connect Okta/);
    expect(window.location.assign).toHaveBeenCalledWith("/account/oidc/p1/link?next=/account");
  });

  it("shows Unlink SSO and a Connect item together when linked to one provider with another still available", async () => {
    // Accounts can be linked to more than one provider at once (no uniqueness constraint on
    // ExternalIdentity.user_id), so Unlink (for what's linked) and Connect (for what isn't)
    // aren't mutually exclusive states - as long as the account also has a local password, since
    // Connect's re-auth step requires one (see the JIT test right below).
    mockFetchAccount.mockResolvedValue({
      ...LINKED_ACCOUNT,
      has_local_password: true,
      available_identity_providers: [{ id: "p2", display_name: "Authentik" }],
    });
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    renderWithToast(<AccountPage />);

    fireEvent.click(await screen.findByRole("button", { name: "SSO" }));
    expect(screen.getByRole("menuitem", { name: /Unlink SSO/ })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: /Connect Authentik/ })).toBeTruthy();
  });

  it("positions the SSO menu with position:fixed so it does not inflate the Profile card header", async () => {
    // Regression: without useDropdownMenu's panelStyle the panel stayed in document flow and
    // stretched .at-card__header around Connect / Unlink (same fixed-panel pattern as
    // UserMoreActionsMenu).
    mockFetchAccount.mockResolvedValue({
      ...baseAccount,
      available_identity_providers: [{ id: "p1", display_name: "Authentik" }],
    });
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    renderWithToast(<AccountPage />);

    fireEvent.click(await screen.findByRole("button", { name: "SSO" }));
    const panel = screen.getByRole("menu");
    expect(panel.style.position).toBe("fixed");
    expect(panel.style.top).not.toBe("");
    expect(panel.style.left).not.toBe("");
  });

  it("hides Connect items for a JIT SSO-only account with no local password, even when providers are available", async () => {
    // /account/oidc/:id/link hard-requires a real local password to re-authenticate, so a JIT
    // account (has_local_password: false) can never finish that flow - only Unlink SSO shows.
    mockFetchAccount.mockResolvedValue({
      ...LINKED_ACCOUNT,
      available_identity_providers: [{ id: "p2", display_name: "Authentik" }],
    });
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    renderWithToast(<AccountPage />);

    fireEvent.click(await screen.findByRole("button", { name: "SSO" }));
    expect(screen.getByRole("menuitem", { name: /Unlink SSO/ })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: /Connect Authentik/ })).toBeNull();
  });
});

describe("AccountPage profile: SSO unlink", () => {
  it("hides the Unlink SSO menu item when no identity is linked", async () => {
    mockLoadedAccount();
    renderWithToast(<AccountPage />);
    await waitFor(() => {
      expect(screen.getByText("Local account")).toBeTruthy();
    });
    expect(screen.queryByRole("button", { name: "SSO" })).toBeNull();
  });

  it("opens a confirm dialog from the menu", async () => {
    mockFetchAccount.mockResolvedValue(LINKED_ACCOUNT);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    renderWithToast(<AccountPage />);

    await screen.findByRole("button", { name: "SSO" });
    clickIdentityMenuItem(/Unlink SSO/);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Unlink SSO from your account/)).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Unlink" }).hasAttribute("disabled")).toBe(true);
  });

  it("enables the confirm button once the password reaches the minimum length", async () => {
    mockFetchAccount.mockResolvedValue(LINKED_ACCOUNT);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    renderWithToast(<AccountPage />);

    await screen.findByRole("button", { name: "SSO" });
    clickIdentityMenuItem(/Unlink SSO/);
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("New local password"), { target: { value: "short" } });
    expect(within(dialog).getByRole("button", { name: "Unlink" }).hasAttribute("disabled")).toBe(true);

    fireEvent.change(within(dialog).getByLabelText("New local password"), { target: { value: "long-enough-password" } });
    expect(within(dialog).getByRole("button", { name: "Unlink" }).hasAttribute("disabled")).toBe(false);
  });

  it("cancel clears the password and closes the dialog without calling the API", async () => {
    mockFetchAccount.mockResolvedValue(LINKED_ACCOUNT);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    renderWithToast(<AccountPage />);

    await screen.findByRole("button", { name: "SSO" });
    clickIdentityMenuItem(/Unlink SSO/);
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("New local password"), { target: { value: "long-enough-password" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(mockUnlinkExternalIdentity).not.toHaveBeenCalled();

    clickIdentityMenuItem(/Unlink SSO/);
    const reopened = await screen.findByRole("dialog");
    expect((within(reopened).getByLabelText("New local password") as HTMLInputElement).value).toBe("");
  });

  it("unlinks successfully, toasts, closes the dialog, and reloads the account", async () => {
    mockFetchAccount.mockResolvedValueOnce(LINKED_ACCOUNT).mockResolvedValue(baseAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockUnlinkExternalIdentity.mockResolvedValueOnce({ ok: true });
    await submitUnlinkSsoDialog();

    await waitFor(() => {
      expect(screen.getByText("SSO unlinked. Sign in with your new password next time.")).toBeTruthy();
    });
    expect(mockUnlinkExternalIdentity).toHaveBeenCalledWith({
      new_password: "long-enough-password",
      code: undefined,
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => {
      expect(screen.getByText("Local account")).toBeTruthy();
    });
  });

  it("maps invalid_request to a specific password-length error and keeps the dialog open", async () => {
    mockFetchAccount.mockResolvedValue(LINKED_ACCOUNT);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    const { ApiError } = await import("../../src/api/client.js");
    mockUnlinkExternalIdentity.mockRejectedValueOnce(new ApiError(400, "invalid_request", "invalid_request"));
    const dialog = await submitUnlinkSsoDialog();

    await waitFor(() => {
      expect(within(dialog).getByText("Password must be at least 12 characters.")).toBeTruthy();
    });
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("opens a step-up dialog on totp_required", async () => {
    mockFetchAccount.mockResolvedValue(LINKED_ACCOUNT);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    const { ApiError } = await import("../../src/api/client.js");
    mockUnlinkExternalIdentity.mockRejectedValueOnce(new ApiError(400, "totp_required", "totp_required"));
    const stepUpDialog = await openUnlinkStepUpDialog();
    expect(within(stepUpDialog).getByLabelText("Authenticator or backup code")).toBeTruthy();
  });

  it("closes the step-up dialog on Cancel, without reopening the unlink confirm dialog", async () => {
    mockFetchAccount.mockResolvedValue(LINKED_ACCOUNT);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    const { ApiError } = await import("../../src/api/client.js");
    mockUnlinkExternalIdentity.mockRejectedValueOnce(new ApiError(400, "totp_required", "totp_required"));
    const stepUpDialog = await openUnlinkStepUpDialog();
    expect(within(stepUpDialog).getByLabelText("Authenticator or backup code")).toBeTruthy();
    fireEvent.click(within(stepUpDialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows an inline error in the step-up dialog for a wrong code and keeps it open", async () => {
    mockFetchAccount.mockResolvedValue(LINKED_ACCOUNT);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    const { ApiError } = await import("../../src/api/client.js");
    mockUnlinkExternalIdentity
      .mockRejectedValueOnce(new ApiError(400, "totp_required", "totp_required"))
      .mockRejectedValueOnce(new ApiError(401, "invalid_totp", "invalid_totp"));
    const stepUpDialog = await openUnlinkStepUpDialog();

    fireEvent.change(within(stepUpDialog).getByLabelText("Authenticator or backup code"), { target: { value: "000000" } });
    fireEvent.click(within(stepUpDialog).getByRole("button", { name: "Unlink" }));

    await waitFor(() => {
      expect(within(stepUpDialog).getByText("Invalid authenticator or backup code.")).toBeTruthy();
    });
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("submits the step-up code and completes the unlink", async () => {
    mockFetchAccount.mockResolvedValueOnce(LINKED_ACCOUNT).mockResolvedValue(baseAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    const { ApiError } = await import("../../src/api/client.js");
    mockUnlinkExternalIdentity
      .mockRejectedValueOnce(new ApiError(400, "totp_required", "totp_required"))
      .mockResolvedValueOnce({ ok: true });
    const stepUpDialog = await openUnlinkStepUpDialog();

    fireEvent.change(within(stepUpDialog).getByLabelText("Authenticator or backup code"), { target: { value: "123456" } });
    fireEvent.click(within(stepUpDialog).getByRole("button", { name: "Unlink" }));

    await waitFor(() => {
      expect(screen.getByText("SSO unlinked. Sign in with your new password next time.")).toBeTruthy();
    });
    expect(mockUnlinkExternalIdentity).toHaveBeenLastCalledWith({
      new_password: "long-enough-password",
      code: "123456",
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes the step-up dialog and toasts on a non-invalid_totp failure", async () => {
    mockFetchAccount.mockResolvedValue(LINKED_ACCOUNT);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    const { ApiError } = await import("../../src/api/client.js");
    mockUnlinkExternalIdentity
      .mockRejectedValueOnce(new ApiError(400, "totp_required", "totp_required"))
      .mockRejectedValueOnce(new ApiError(429, "too many requests"));
    const stepUpDialog = await openUnlinkStepUpDialog();

    fireEvent.change(within(stepUpDialog).getByLabelText("Authenticator or backup code"), { target: { value: "123456" } });
    fireEvent.click(within(stepUpDialog).getByRole("button", { name: "Unlink" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(screen.getByTestId("at-toast")).toBeTruthy();
  });

  it("requires a current password field when the account has a local password", async () => {
    mockFetchAccount.mockResolvedValue({ ...LINKED_ACCOUNT, has_local_password: true });
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    renderWithToast(<AccountPage />);

    await screen.findByRole("button", { name: "SSO" });
    clickIdentityMenuItem(/Unlink SSO/);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Current password")).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("New local password"), { target: { value: "long-enough-password" } });
    expect(within(dialog).getByRole("button", { name: "Unlink" }).hasAttribute("disabled")).toBe(true);

    fireEvent.change(within(dialog).getByLabelText("Current password"), { target: { value: "old-password" } });
    expect(within(dialog).getByRole("button", { name: "Unlink" }).hasAttribute("disabled")).toBe(false);
  });

  it("sends current_password when the account has a local password", async () => {
    mockFetchAccount.mockResolvedValueOnce({ ...LINKED_ACCOUNT, has_local_password: true }).mockResolvedValue(baseAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockUnlinkExternalIdentity.mockResolvedValueOnce({ ok: true });
    renderWithToast(<AccountPage />);

    await screen.findByRole("button", { name: "SSO" });
    clickIdentityMenuItem(/Unlink SSO/);
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Current password"), { target: { value: "old-password" } });
    fireEvent.change(within(dialog).getByLabelText("New local password"), { target: { value: "long-enough-password" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Unlink" }));

    await waitFor(() => {
      expect(mockUnlinkExternalIdentity).toHaveBeenCalledWith({
        new_password: "long-enough-password",
        current_password: "old-password",
        code: undefined,
      });
    });
  });

  it("maps wrong_password to an inline error and keeps the dialog open", async () => {
    mockFetchAccount.mockResolvedValue({ ...LINKED_ACCOUNT, has_local_password: true });
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    const { ApiError } = await import("../../src/api/client.js");
    mockUnlinkExternalIdentity.mockRejectedValueOnce(new ApiError(401, "wrong_password", "wrong_password"));
    renderWithToast(<AccountPage />);

    await screen.findByRole("button", { name: "SSO" });
    clickIdentityMenuItem(/Unlink SSO/);
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Current password"), { target: { value: "wrong" } });
    fireEvent.change(within(dialog).getByLabelText("New local password"), { target: { value: "long-enough-password" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Unlink" }));

    await waitFor(() => {
      expect(within(dialog).getByText("Current password is incorrect.")).toBeTruthy();
    });
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("closes the dialog and toasts when roles are still managed by the identity provider", async () => {
    mockFetchAccount.mockResolvedValue(LINKED_ACCOUNT);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    const { ApiError } = await import("../../src/api/client.js");
    mockUnlinkExternalIdentity.mockRejectedValueOnce(
      new ApiError(409, "provider_managed_roles_exist", "provider_managed_roles_exist"),
    );
    await submitUnlinkSsoDialog();

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(
      screen.getByText(
        "Some of your roles are managed by your identity provider. Ask an administrator to remove them before unlinking SSO.",
      ),
    ).toBeTruthy();

    // Regression: reopening must not still show what was typed before this error closed the dialog.
    clickIdentityMenuItem(/Unlink SSO/);
    const reopened = await screen.findByRole("dialog");
    expect((within(reopened).getByLabelText("New local password") as HTMLInputElement).value).toBe("");
  });

  it("closes the dialog and toasts when the account has no available proof of identity", async () => {
    mockFetchAccount.mockResolvedValue(LINKED_ACCOUNT);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    const { ApiError } = await import("../../src/api/client.js");
    mockUnlinkExternalIdentity.mockRejectedValueOnce(
      new ApiError(400, "insufficient_verification", "insufficient_verification"),
    );
    await submitUnlinkSsoDialog();

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(
      screen.getByText(
        "We can't verify it's you without a password or two-factor authentication. Ask an administrator for help unlinking SSO.",
      ),
    ).toBeTruthy();

    // Regression: reopening must not still show what was typed before this error closed the dialog.
    clickIdentityMenuItem(/Unlink SSO/);
    const reopened = await screen.findByRole("dialog");
    expect((within(reopened).getByLabelText("New local password") as HTMLInputElement).value).toBe("");
  });
});

describe("AccountPage profile: email field", () => {
  it("shows the account email in a disabled field, not a plain read-only row", async () => {
    mockLoadedAccount();

    renderWithToast(<AccountPage />);
    const emailField = (await screen.findByLabelText("Email")) as HTMLInputElement;
    expect(emailField.value).toBe("admin@example.com");
    expect(emailField.disabled).toBe(true);
    expect(screen.getByText("Email cannot be changed here.")).toBeTruthy();
  });
});

describe("AccountPage profile: role display", () => {
  it("shows the role in a disabled, read-only control (not editable)", async () => {
    mockFetchAccount.mockResolvedValue({
      ...baseAccount,
      roles: [{ id: "r1", role: "admin", scope_type: "organization", scope_id: "org-1", scope_label: "Acme Events", is_oidc: false }],
    });
    mockFetchSessions.mockResolvedValue({ sessions: [] });

    renderWithToast(<AccountPage />);
    const trigger = await screen.findByRole("button", { name: /Role, Administrator/ });
    expect((trigger as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows an explanatory hint for a superadmin role, with no scope chips", async () => {
    mockFetchAccount.mockResolvedValue({
      ...baseAccount,
      roles: [{ id: "r1", role: "superadmin", scope_type: "instance", scope_id: null, scope_label: null, is_oidc: false }],
    });
    mockFetchSessions.mockResolvedValue({ sessions: [] });

    renderWithToast(<AccountPage />);
    await waitFor(() => {
      expect(screen.getByText("Superadmin")).toBeTruthy();
    });
    expect(screen.getByText(/Superadmin has access to every event and organization/)).toBeTruthy();
    expect(document.querySelector(".account-scope-chip")).toBeNull();
  });

  it("shows one named chip per scope for a non-superadmin role", async () => {
    mockFetchAccount.mockResolvedValue({
      ...baseAccount,
      roles: [
        { id: "r1", role: "admin", scope_type: "organization", scope_id: "org-1", scope_label: "Acme Events", is_oidc: false },
        { id: "r2", role: "admin", scope_type: "organization", scope_id: "org-2", scope_label: "Beta Org", is_oidc: false },
      ],
    });
    mockFetchSessions.mockResolvedValue({ sessions: [] });

    renderWithToast(<AccountPage />);
    await waitFor(() => {
      expect(screen.getByText("Acme Events")).toBeTruthy();
    });
    expect(screen.getByText("Beta Org")).toBeTruthy();
    expect(screen.getByText(/Admin has management access within the organizations/)).toBeTruthy();
  });

  it("marks a chip as identity-provider-managed when that assignment is IdP-sourced", async () => {
    mockFetchAccount.mockResolvedValue({
      ...baseAccount,
      roles: [{ id: "r1", role: "operator", scope_type: "event", scope_id: "evt-1", scope_label: "Autumn Summit", is_oidc: true }],
    });
    mockFetchSessions.mockResolvedValue({ sessions: [] });

    renderWithToast(<AccountPage />);
    await waitFor(() => {
      expect(screen.getByText("Autumn Summit")).toBeTruthy();
    });
    const chip = screen.getByText("Autumn Summit").closest(".account-scope-chip");
    expect(chip?.querySelector(".ti-cloud-lock")).toBeTruthy();
    // The icon is aria-hidden and its title isn't reliably exposed to screen readers or touch/
    // keyboard users, so this distinction also needs real text in the accessibility tree -
    // same sr-only pattern StaffUserListItem already uses for the same "(IdP)" signal.
    expect(chip?.querySelector(".sr-only")?.textContent).toBe("Managed by identity provider");
  });

  it("falls back to the raw scope id when a scope name isn't resolvable", async () => {
    mockFetchAccount.mockResolvedValue({
      ...baseAccount,
      roles: [{ id: "r1", role: "operator", scope_type: "event", scope_id: "evt-deleted", scope_label: null, is_oidc: false }],
    });
    mockFetchSessions.mockResolvedValue({ sessions: [] });

    renderWithToast(<AccountPage />);
    await waitFor(() => {
      expect(screen.getByText("evt-deleted")).toBeTruthy();
    });
  });

  it("shows a plain message when no role is assigned, with no role control", async () => {
    mockFetchAccount.mockResolvedValue({ ...baseAccount, roles: [] });
    mockFetchSessions.mockResolvedValue({ sessions: [] });

    renderWithToast(<AccountPage />);
    await waitFor(() => {
      expect(screen.getByText("No role assigned.")).toBeTruthy();
    });
    expect(screen.queryByRole("button", { name: /^Role,/ })).toBeFalsy();
  });
});

describe("AccountPage: no role assigned", () => {
  it("shows a notice when the account has no role assignments", async () => {
    mockFetchAccount.mockResolvedValue({ ...baseAccount, roles: [] });
    mockFetchSessions.mockResolvedValue({ sessions: [] });

    renderWithToast(<AccountPage />);
    await waitFor(() => {
      expect(screen.getByText(/doesn't have any role assigned yet/)).toBeTruthy();
    });
    // Password/2FA still work with no role, the notice is informational, not a lockout.
    expect(screen.getByLabelText("Current password")).toBeTruthy();
  });

  it("hides the notice once a role is assigned", async () => {
    mockFetchAccount.mockResolvedValue({
      ...baseAccount,
      roles: [{ id: "r1", role: "admin", scope_type: "organization", scope_id: "org-1", is_oidc: false }],
    });
    mockFetchSessions.mockResolvedValue({ sessions: [] });

    renderWithToast(<AccountPage />);
    await waitFor(() => {
      expect(screen.getByText("Role")).toBeTruthy();
    });
    expect(screen.queryByText(/doesn't have any role assigned yet/)).toBeNull();
  });

  it("shows the notice for an admin assignment with no usable scope, even though roles is non-empty", async () => {
    // A corrupt/legacy row: role: "admin" but no organization scope grants nothing, so this
    // account has the same "nothing to access" experience as roles: [] and should get the same
    // notice - a raw roles.length check would miss this (bot review finding).
    mockFetchAccount.mockResolvedValue({
      ...baseAccount,
      roles: [{ id: "r1", role: "admin", scope_type: "organization", scope_id: null, is_oidc: false }],
    });
    mockFetchSessions.mockResolvedValue({ sessions: [] });

    renderWithToast(<AccountPage />);
    await waitFor(() => {
      expect(screen.getByText(/doesn't have any role assigned yet/)).toBeTruthy();
    });
  });

  it("hides the notice for a valid instance-scoped superadmin assignment", async () => {
    mockFetchAccount.mockResolvedValue({
      ...baseAccount,
      roles: [{ id: "r1", role: "superadmin", scope_type: "instance", scope_id: null, is_oidc: false }],
    });
    mockFetchSessions.mockResolvedValue({ sessions: [] });

    renderWithToast(<AccountPage />);
    await waitFor(() => {
      expect(screen.getByText("Role")).toBeTruthy();
    });
    expect(screen.queryByText(/doesn't have any role assigned yet/)).toBeNull();
  });

  it("shows the notice for a superadmin assignment with the wrong scope type", async () => {
    mockFetchAccount.mockResolvedValue({
      ...baseAccount,
      roles: [{ id: "r1", role: "superadmin", scope_type: "organization", scope_id: "org-1", is_oidc: false }],
    });
    mockFetchSessions.mockResolvedValue({ sessions: [] });

    renderWithToast(<AccountPage />);
    await waitFor(() => {
      expect(screen.getByText(/doesn't have any role assigned yet/)).toBeTruthy();
    });
  });

  it("hides the notice for an operator assignment", async () => {
    mockFetchAccount.mockResolvedValue({
      ...baseAccount,
      roles: [{ id: "r1", role: "operator", scope_type: "event", scope_id: "evt-1", is_oidc: false }],
    });
    mockFetchSessions.mockResolvedValue({ sessions: [] });

    renderWithToast(<AccountPage />);
    await waitFor(() => {
      expect(screen.getByText("Role")).toBeTruthy();
    });
    expect(screen.queryByText(/doesn't have any role assigned yet/)).toBeNull();
  });
});

describe("AccountPage: WebAuthn passkeys & security keys", () => {
  /** The row's own "Add"/"Manage" button is just "Add" regardless of which row it's on (the row
   * already names the method), so tests need to scope by the row's container to tell the passkey
   * and security-key rows apart. */
  function passkeyRow(): HTMLElement {
    return screen.getByText("Passkey").closest(".account-mfa-method") as HTMLElement;
  }
  function securityKeyRow(): HTMLElement {
    return screen.getByText("Security key (YubiKey)").closest(".account-mfa-method") as HTMLElement;
  }

  /** Renders the page and opens the "Add passkey" dialog. */
  async function openAddPasskeyDialog(): Promise<HTMLElement> {
    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(passkeyRow()).getByRole("button", { name: "Add" })).toBeTruthy();
    });
    fireEvent.click(within(passkeyRow()).getByRole("button", { name: "Add" }));
    return screen.findByRole("dialog", { name: "Add passkey" });
  }

  /** Renders the page and opens the "Add security key" dialog. */
  async function openAddSecurityKeyDialog(): Promise<HTMLElement> {
    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(securityKeyRow()).getByRole("button", { name: "Add" })).toBeTruthy();
    });
    fireEvent.click(within(securityKeyRow()).getByRole("button", { name: "Add" }));
    return screen.findByRole("dialog", { name: "Add security key" });
  }

  /** Opens the "Add passkey" dialog, fills the required name, and submits it - shared setup
   * for the add-passkey error-code tests below, which only differ in what the mocked API/
   * ceremony call rejects with. */
  async function openAddPasskeyDialogAndSubmit(label = "MacBook Touch ID") {
    const dialog = await openAddPasskeyDialog();
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: label } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    return dialog;
  }

  /** Security-key mirror of `openAddPasskeyDialogAndSubmit`. */
  async function openAddSecurityKeyDialogAndSubmit(label = "YubiKey 5C") {
    const dialog = await openAddSecurityKeyDialog();
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: label } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    return dialog;
  }

  it("adds a passkey end to end with a required label", async () => {
    mockFetchAccount
      .mockResolvedValueOnce(baseAccount)
      .mockResolvedValueOnce({ ...baseAccount, mfa_methods: [makeWebauthnMethod()] });
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockBeginWebauthnRegistration.mockResolvedValueOnce({ options: FAKE_REGISTRATION_OPTIONS });
    mockStartRegistration.mockResolvedValueOnce(FAKE_REGISTRATION_RESPONSE);
    mockFinishWebauthnRegistration.mockResolvedValueOnce({ ok: true, id: "cred-1", backupCodes: [] });

    const dialog = await openAddPasskeyDialog();
    expect(within(dialog).getByRole("button", { name: "Add" }).hasAttribute("disabled")).toBe(true);

    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "  MacBook Touch ID  " } });
    expect(within(dialog).getByRole("button", { name: "Add" }).hasAttribute("disabled")).toBe(false);
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Passkey added\./);
    });
    expect(mockBeginWebauthnRegistration).toHaveBeenCalledWith({ attachment: "platform" });
    expect(mockStartRegistration).toHaveBeenCalledWith({ optionsJSON: FAKE_REGISTRATION_OPTIONS });
    expect(mockFinishWebauthnRegistration).toHaveBeenCalledWith({
      attachment: "platform",
      label: "MacBook Touch ID",
      response: FAKE_REGISTRATION_RESPONSE,
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => {
      expect(screen.getByText("1 registered")).toBeTruthy();
      expect(within(passkeyRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });
  });

  it("asks for a code when the account already has a method, and reuses the browser ceremony for the retry", async () => {
    mockFetchAccount
      .mockResolvedValueOnce(baseAccount)
      .mockResolvedValueOnce({ ...baseAccount, mfa_methods: [makeWebauthnMethod()] });
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockBeginWebauthnRegistration.mockResolvedValueOnce({ options: FAKE_REGISTRATION_OPTIONS });
    mockStartRegistration.mockResolvedValueOnce(FAKE_REGISTRATION_RESPONSE);
    const { ApiError } = await import("../../src/api/client.js");
    mockFinishWebauthnRegistration
      .mockRejectedValueOnce(new ApiError(400, "totp_required", "totp_required"))
      .mockResolvedValueOnce({ ok: true, id: "cred-1", backupCodes: [] });

    const dialog = await openAddPasskeyDialogAndSubmit();
    const codeField = await within(dialog).findByLabelText("Authenticator or backup code");
    expect(within(dialog).getByRole("button", { name: "Add" }).hasAttribute("disabled")).toBe(true);

    fireEvent.change(codeField, { target: { value: " 123456 " } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Passkey added\./);
    });
    expect(mockBeginWebauthnRegistration).toHaveBeenCalledTimes(1);
    expect(mockStartRegistration).toHaveBeenCalledTimes(1);
    expect(mockFinishWebauthnRegistration).toHaveBeenLastCalledWith({
      attachment: "platform",
      label: "MacBook Touch ID",
      response: FAKE_REGISTRATION_RESPONSE,
      step_up: { code: "123456" },
    });
  });

  it("adds a security key with an existing passkey as the step-up proof", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    mockLoadedAccount({ ...baseAccount, webauthn_enabled: true, mfa_methods: [makeWebauthnMethod()] });
    mockBeginWebauthnRegistration.mockResolvedValueOnce({ options: FAKE_REGISTRATION_OPTIONS });
    mockStartRegistration.mockResolvedValueOnce(FAKE_REGISTRATION_RESPONSE);
    mockBeginWebauthnAssertion.mockResolvedValue({ options: { challenge: "chal-1" } } as never);
    mockStartAuthentication.mockResolvedValue({ id: "cred-1" } as never);
    mockFinishWebauthnRegistration
      .mockRejectedValueOnce(new ApiError(400, "totp_required", "totp_required"))
      .mockResolvedValueOnce({ ok: true, id: "cred-2", backupCodes: [] });

    await openAddSecurityKeyDialogAndSubmit();
    fireEvent.click(await screen.findByRole("button", { name: "Use a passkey or security key" }));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Security key added\./);
    });
    expect(mockFinishWebauthnRegistration).toHaveBeenLastCalledWith({
      attachment: "cross-platform",
      label: "YubiKey 5C",
      response: FAKE_REGISTRATION_RESPONSE,
      step_up: { webauthn: { response: { id: "cred-1" } } },
    });
    expect(mockBeginWebauthnRegistration).toHaveBeenCalledTimes(1);
  });

  it("starts a fresh ceremony after a failure that is not about the proof", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    mockLoadedAccount({ ...baseAccount, webauthn_enabled: true });
    mockBeginWebauthnRegistration.mockResolvedValue({ options: FAKE_REGISTRATION_OPTIONS });
    mockStartRegistration.mockResolvedValue(FAKE_REGISTRATION_RESPONSE);
    mockFinishWebauthnRegistration
      .mockRejectedValueOnce(new ApiError(400, "verification_failed", "verification_failed"))
      .mockResolvedValueOnce({ ok: true, id: "cred-1", backupCodes: [] });

    const dialog = await openAddPasskeyDialogAndSubmit();
    await waitFor(() => {
      expect(within(dialog).getByRole("alert")).toBeTruthy();
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));

    await waitFor(() => {
      expect(mockBeginWebauthnRegistration).toHaveBeenCalledTimes(2);
    });
    expect(mockStartRegistration).toHaveBeenCalledTimes(2);
  });

  it("keeps the code field and says so when the proof is wrong", async () => {
    mockFetchAccount.mockResolvedValue(baseAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockBeginWebauthnRegistration.mockResolvedValueOnce({ options: FAKE_REGISTRATION_OPTIONS });
    mockStartRegistration.mockResolvedValueOnce(FAKE_REGISTRATION_RESPONSE);
    const { ApiError } = await import("../../src/api/client.js");
    mockFinishWebauthnRegistration
      .mockRejectedValueOnce(new ApiError(400, "totp_required", "totp_required"))
      .mockRejectedValueOnce(new ApiError(401, "invalid_totp", "invalid_totp"));

    const dialog = await openAddPasskeyDialogAndSubmit();
    fireEvent.change(await within(dialog).findByLabelText("Authenticator or backup code"), {
      target: { value: "000000" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));

    await waitFor(() => {
      expect(within(dialog).getByText("Invalid authenticator or backup code.")).toBeTruthy();
    });
    expect(within(dialog).getByLabelText("Authenticator or backup code")).toBeTruthy();
    expect(mockStartRegistration).toHaveBeenCalledTimes(1);
  });

  it("shows and requires saving the first-ever batch of backup codes when adding a passkey", async () => {
    mockFetchAccount
      .mockResolvedValueOnce(baseAccount)
      .mockResolvedValueOnce({ ...baseAccount, mfa_methods: [makeWebauthnMethod()] });
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockBeginWebauthnRegistration.mockResolvedValueOnce({ options: FAKE_REGISTRATION_OPTIONS });
    mockStartRegistration.mockResolvedValueOnce(FAKE_REGISTRATION_RESPONSE);
    const codes = Array.from({ length: BACKUP_RECOVERY_CODE_COUNT }, (_, i) => `NEW-CODE-${i}`);
    mockFinishWebauthnRegistration.mockResolvedValueOnce({ ok: true, id: "cred-1", backupCodes: codes });

    const dialog = await openAddPasskeyDialogAndSubmit();

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Passkey added\./);
    });
    // Toasting/confirming the passkey doesn't close the dialog - the backup codes still need
    // to be saved first, same as first-time TOTP setup.
    expect(within(dialog).getByText(`Backup codes: save all ${codes.length}, shown once`)).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Add" }).hasAttribute("disabled")).toBe(true);

    // This popup uses the "stacked" backup-codes layout (a separate Download button below the
    // list, not the inline header one TOTP enrollment uses) - same downloadBackupCodes() call,
    // just wired from the other button.
    const createObjectURL = vi.fn((_blob: Blob | MediaSource) => "blob:mock-codes");
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = vi.fn();
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    fireEvent.click(within(dialog).getByRole("button", { name: "Download" }));
    expect(createObjectURL).toHaveBeenCalledOnce();
    clickSpy.mockRestore();

    // Cannot dismiss (even via the backdrop) until the checkbox is checked.
    fireEvent.click(document.querySelector(".at-modal-backdrop")!);
    expect(screen.getByRole("dialog", { name: "Add passkey" })).toBeTruthy();

    fireEvent.click(within(dialog).getByLabelText("I've saved my backup codes"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("adds a security key end to end", async () => {
    mockFetchAccount
      .mockResolvedValueOnce(baseAccount)
      .mockResolvedValueOnce({
        ...baseAccount,
        mfa_methods: [makeWebauthnMethod({ id: "cred-2", label: "YubiKey 5C", attachment: "cross-platform" })],
      });
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockBeginWebauthnRegistration.mockResolvedValueOnce({ options: FAKE_REGISTRATION_OPTIONS });
    mockStartRegistration.mockResolvedValueOnce(FAKE_REGISTRATION_RESPONSE);
    mockFinishWebauthnRegistration.mockResolvedValueOnce({ ok: true, id: "cred-2", backupCodes: [] });

    const dialog = await openAddSecurityKeyDialog();
    expect(within(dialog).getByLabelText("Name").getAttribute("placeholder")).toBe("e.g. YubiKey 5C");
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "YubiKey 5C" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Security key added\./);
    });
    expect(mockBeginWebauthnRegistration).toHaveBeenCalledWith({ attachment: "cross-platform" });
    expect(mockFinishWebauthnRegistration).toHaveBeenCalledWith({
      attachment: "cross-platform",
      label: "YubiKey 5C",
      response: FAKE_REGISTRATION_RESPONSE,
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows and requires saving the first-ever batch of backup codes when adding a security key", async () => {
    mockFetchAccount
      .mockResolvedValueOnce(baseAccount)
      .mockResolvedValueOnce({
        ...baseAccount,
        mfa_methods: [makeWebauthnMethod({ attachment: "cross-platform" })],
      });
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockBeginWebauthnRegistration.mockResolvedValueOnce({ options: FAKE_REGISTRATION_OPTIONS });
    mockStartRegistration.mockResolvedValueOnce(FAKE_REGISTRATION_RESPONSE);
    const codes = Array.from({ length: BACKUP_RECOVERY_CODE_COUNT }, (_, i) => `NEW-CODE-${i}`);
    mockFinishWebauthnRegistration.mockResolvedValueOnce({ ok: true, id: "cred-2", backupCodes: codes });

    const dialog = await openAddSecurityKeyDialogAndSubmit();

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Security key added\./);
    });
    expect(within(dialog).getByText(`Backup codes: save all ${codes.length}, shown once`)).toBeTruthy();

    fireEvent.click(document.querySelector(".at-modal-backdrop")!);
    expect(screen.getByRole("dialog", { name: "Add security key" })).toBeTruthy();

    fireEvent.click(within(dialog).getByLabelText("I've saved my backup codes"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("surfaces a server API error when adding a security key", async () => {
    mockLoadedAccount({ ...baseAccount, webauthn_enabled: true });
    const { ApiError } = await import("../../src/api/client.js");
    mockBeginWebauthnRegistration.mockRejectedValueOnce(new ApiError(403, "webauthn_disabled", "webauthn_disabled"));

    const dialog = await openAddSecurityKeyDialogAndSubmit();

    await waitFor(() => {
      expect(
        within(dialog).getByText(
          "Passkeys and security keys are turned off for this instance. Ask an administrator to enable them.",
        ),
      ).toBeTruthy();
    });
  });

  it("shows a friendly message when the security-key browser ceremony is cancelled", async () => {
    mockLoadedAccount({ ...baseAccount, webauthn_enabled: true });
    mockBeginWebauthnRegistration.mockResolvedValueOnce({ options: FAKE_REGISTRATION_OPTIONS });
    const cancelled = Object.assign(new Error("The operation either timed out or was not allowed."), {
      name: "NotAllowedError",
    });
    mockStartRegistration.mockRejectedValueOnce(cancelled);

    const dialog = await openAddSecurityKeyDialogAndSubmit();

    await waitFor(() => {
      expect(within(dialog).getByText("Setup was cancelled.")).toBeTruthy();
    });
    expect(mockFinishWebauthnRegistration).not.toHaveBeenCalled();
  });

  it("Cancel dismisses the Add passkey dialog without registering", async () => {
    mockLoadedAccount({ ...baseAccount, webauthn_enabled: true });

    const dialog = await openAddPasskeyDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mockBeginWebauthnRegistration).not.toHaveBeenCalled();
  });

  it("Cancel dismisses the Add security key dialog without registering", async () => {
    mockLoadedAccount({ ...baseAccount, webauthn_enabled: true });

    const dialog = await openAddSecurityKeyDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mockBeginWebauthnRegistration).not.toHaveBeenCalled();
  });

  it("clicking outside the Add passkey dialog while adding does not dismiss it", async () => {
    mockLoadedAccount({ ...baseAccount, webauthn_enabled: true });
    mockBeginWebauthnRegistration.mockImplementationOnce(() => new Promise(() => {}));

    const dialog = await openAddPasskeyDialogAndSubmit();
    await waitFor(() => {
      expect(within(dialog).getByRole("button", { name: "Cancel" }).hasAttribute("disabled")).toBe(true);
    });

    fireEvent.click(document.querySelector(".at-modal-backdrop")!);

    expect(screen.getByRole("dialog", { name: "Add passkey" })).toBeTruthy();
  });

  it("clicking outside the Add security key dialog while adding does not dismiss it", async () => {
    mockLoadedAccount({ ...baseAccount, webauthn_enabled: true });
    mockBeginWebauthnRegistration.mockImplementationOnce(() => new Promise(() => {}));

    const dialog = await openAddSecurityKeyDialogAndSubmit();
    await waitFor(() => {
      expect(within(dialog).getByRole("button", { name: "Cancel" }).hasAttribute("disabled")).toBe(true);
    });

    fireEvent.click(document.querySelector(".at-modal-backdrop")!);

    expect(screen.getByRole("dialog", { name: "Add security key" })).toBeTruthy();
  });

  it("surfaces the webauthn_disabled error from the server", async () => {
    mockLoadedAccount({ ...baseAccount, webauthn_enabled: true });
    const { ApiError } = await import("../../src/api/client.js");
    mockBeginWebauthnRegistration.mockRejectedValueOnce(new ApiError(403, "webauthn_disabled", "webauthn_disabled"));

    const dialog = await openAddPasskeyDialogAndSubmit();

    await waitFor(() => {
      expect(
        within(dialog).getByText(
          "Passkeys and security keys are turned off for this instance. Ask an administrator to enable them.",
        ),
      ).toBeTruthy();
    });
    expect(mockStartRegistration).not.toHaveBeenCalled();
  });

  it("surfaces the no_local_password error from the server", async () => {
    mockLoadedAccount({ ...baseAccount, webauthn_enabled: true });
    const { ApiError } = await import("../../src/api/client.js");
    mockBeginWebauthnRegistration.mockRejectedValueOnce(new ApiError(400, "no_local_password", "no_local_password"));

    const dialog = await openAddPasskeyDialogAndSubmit();

    await waitFor(() => {
      expect(within(dialog).getByText("Password is managed by your identity provider.")).toBeTruthy();
    });
  });

  it("surfaces the challenge_expired error from the server", async () => {
    mockLoadedAccount({ ...baseAccount, webauthn_enabled: true });
    const { ApiError } = await import("../../src/api/client.js");
    mockBeginWebauthnRegistration.mockResolvedValueOnce({ options: FAKE_REGISTRATION_OPTIONS });
    mockStartRegistration.mockResolvedValueOnce(FAKE_REGISTRATION_RESPONSE);
    mockFinishWebauthnRegistration.mockRejectedValueOnce(new ApiError(400, "challenge_expired", "challenge_expired"));

    const dialog = await openAddPasskeyDialogAndSubmit();

    await waitFor(() => {
      expect(within(dialog).getByText("This passkey/security key setup request expired. Start again.")).toBeTruthy();
    });
  });

  it("surfaces the verification_failed error from the server", async () => {
    mockLoadedAccount({ ...baseAccount, webauthn_enabled: true });
    const { ApiError } = await import("../../src/api/client.js");
    mockBeginWebauthnRegistration.mockResolvedValueOnce({ options: FAKE_REGISTRATION_OPTIONS });
    mockStartRegistration.mockResolvedValueOnce(FAKE_REGISTRATION_RESPONSE);
    mockFinishWebauthnRegistration.mockRejectedValueOnce(new ApiError(400, "verification_failed", "verification_failed"));

    const dialog = await openAddPasskeyDialogAndSubmit();

    await waitFor(() => {
      expect(within(dialog).getByText("Could not verify the passkey/security key. Try again.")).toBeTruthy();
    });
  });

  it("shows a friendly message when the browser ceremony is cancelled, without calling finish", async () => {
    mockLoadedAccount({ ...baseAccount, webauthn_enabled: true });
    mockBeginWebauthnRegistration.mockResolvedValueOnce({ options: FAKE_REGISTRATION_OPTIONS });
    // A real browser's DOMException is an Error subclass (webauthnCeremonyErrorMessage checks
    // `err instanceof Error`) - jsdom's own DOMException isn't, so build a stand-in that matches
    // real-browser shape instead of `new DOMException(...)`, which would false-negative here.
    const cancelled = Object.assign(new Error("The operation either timed out or was not allowed."), {
      name: "NotAllowedError",
    });
    mockStartRegistration.mockRejectedValueOnce(cancelled);

    const dialog = await openAddPasskeyDialogAndSubmit();

    await waitFor(() => {
      expect(within(dialog).getByText("Setup was cancelled.")).toBeTruthy();
    });
    expect(mockFinishWebauthnRegistration).not.toHaveBeenCalled();
  });

  it("shows a generic message for other browser ceremony failures", async () => {
    mockLoadedAccount({ ...baseAccount, webauthn_enabled: true });
    mockBeginWebauthnRegistration.mockResolvedValueOnce({ options: FAKE_REGISTRATION_OPTIONS });
    mockStartRegistration.mockRejectedValueOnce(new Error("authenticator not supported"));

    const dialog = await openAddPasskeyDialogAndSubmit();

    await waitFor(() => {
      expect(within(dialog).getByText("Could not complete the setup in your browser. Try again.")).toBeTruthy();
    });
  });

  it("shows the same generic message when the browser rejects with a non-Error value", async () => {
    mockLoadedAccount({ ...baseAccount, webauthn_enabled: true });
    mockBeginWebauthnRegistration.mockResolvedValueOnce({ options: FAKE_REGISTRATION_OPTIONS });
    // jsdom's own DOMException isn't an Error instance (unlike a real browser's) - a natural,
    // non-contrived way to exercise webauthnCeremonyErrorMessage's `err instanceof Error` false
    // branch, same fallback text as any other non-Error rejection.
    mockStartRegistration.mockRejectedValueOnce(new DOMException("aborted"));

    const dialog = await openAddPasskeyDialogAndSubmit();

    await waitFor(() => {
      expect(within(dialog).getByText("Could not complete the setup in your browser. Try again.")).toBeTruthy();
    });
  });

  it("Add from within the Manage passkeys dialog opens Add passkey", async () => {
    mockLoadedAccount({ ...baseAccount, mfa_methods: [makeWebauthnMethod()] });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(passkeyRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });
    fireEvent.click(within(passkeyRow()).getByRole("button", { name: "Manage" }));
    const manageDialog = await screen.findByRole("dialog", { name: "Manage passkeys" });
    fireEvent.click(within(manageDialog).getByRole("button", { name: "Add" }));

    expect(await screen.findByRole("dialog", { name: "Add passkey" })).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Manage passkeys" })).toBeNull();
  });

  it("Add from within the Manage security keys dialog opens Add security key", async () => {
    mockLoadedAccount({
      ...baseAccount,
      mfa_methods: [makeWebauthnMethod({ attachment: "cross-platform" })],
    });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(securityKeyRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });
    fireEvent.click(within(securityKeyRow()).getByRole("button", { name: "Manage" }));
    const manageDialog = await screen.findByRole("dialog", { name: "Manage security keys" });
    fireEvent.click(within(manageDialog).getByRole("button", { name: "Add" }));

    expect(await screen.findByRole("dialog", { name: "Add security key" })).toBeTruthy();
  });

  it("Close dismisses the Manage passkeys dialog", async () => {
    mockLoadedAccount({ ...baseAccount, mfa_methods: [makeWebauthnMethod()] });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(passkeyRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });
    fireEvent.click(within(passkeyRow()).getByRole("button", { name: "Manage" }));
    const manageDialog = await screen.findByRole("dialog", { name: "Manage passkeys" });
    fireEvent.click(within(manageDialog).getByRole("button", { name: "Close" }));

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows Never used for a credential that has never been used", async () => {
    mockLoadedAccount({ ...baseAccount, mfa_methods: [makeWebauthnMethod({ last_used_at: null })] });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(passkeyRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });
    fireEvent.click(within(passkeyRow()).getByRole("button", { name: "Manage" }));
    const dialog = await screen.findByRole("dialog", { name: "Manage passkeys" });
    expect(within(dialog).getByText("Never used")).toBeTruthy();
  });

  it("falls back to a generic name for an unlabeled passkey", async () => {
    mockLoadedAccount({ ...baseAccount, mfa_methods: [makeWebauthnMethod({ label: null })] });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(passkeyRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });
    fireEvent.click(within(passkeyRow()).getByRole("button", { name: "Manage" }));
    const dialog = await screen.findByRole("dialog", { name: "Manage passkeys" });
    expect(within(dialog).getByText("Passkey")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Remove passkey" })).toBeTruthy();
  });

  it("removes a credential without a step-up code", async () => {
    const account: AccountDto = {
      ...baseAccount,
      mfa_methods: [
        { type: "totp", confirmed: true, last_used_at: null },
        makeWebauthnMethod({ last_used_at: "2026-08-01T00:00:00.000Z" }),
      ],
    };
    mockFetchAccount
      .mockResolvedValueOnce(account)
      .mockResolvedValueOnce({ ...account, mfa_methods: [account.mfa_methods[0]!] });
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockDeleteWebauthnCredential.mockResolvedValueOnce({ ok: true });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(passkeyRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });
    fireEvent.click(within(passkeyRow()).getByRole("button", { name: "Manage" }));
    const manageDialog = await screen.findByRole("dialog", { name: "Manage passkeys" });
    expect(within(manageDialog).getByText("MacBook Touch ID")).toBeTruthy();
    expect(within(manageDialog).getByText(/^Last used/)).toBeTruthy();

    fireEvent.click(within(manageDialog).getByRole("button", { name: "Remove MacBook Touch ID" }));
    const dialog = await screen.findByRole("dialog", { name: "Remove passkey" });
    expect(
      within(dialog).getByText('Remove "MacBook Touch ID"? You can register another passkey any time.'),
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/"MacBook Touch ID" removed\./);
    });
    expect(mockDeleteWebauthnCredential).toHaveBeenCalledWith("cred-1", undefined);
    expect(screen.queryByRole("dialog")).toBeNull();
    // The Signal API call must use the actual WebAuthn credential id ("webauthn-cred-1"), not
    // this row's own database id ("cred-1") passed to deleteWebauthnCredential above - the
    // browser/authenticator has no notion of our internal row ids.
    expect(mockSendSignal).toHaveBeenCalledWith({
      signalName: "unknownCredential",
      rpID: "localhost",
      credentialID: "webauthn-cred-1",
    });
  });

  it("still toasts a successful credential removal when the WebAuthn Signal API call fails", async () => {
    const account: AccountDto = {
      ...baseAccount,
      mfa_methods: [
        { type: "totp", confirmed: true, last_used_at: null },
        makeWebauthnMethod({ last_used_at: "2026-08-01T00:00:00.000Z" }),
      ],
    };
    mockFetchAccount
      .mockResolvedValueOnce(account)
      .mockResolvedValueOnce({ ...account, mfa_methods: [account.mfa_methods[0]!] });
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockDeleteWebauthnCredential.mockResolvedValueOnce({ ok: true });
    mockSendSignal.mockRejectedValueOnce(new Error("Signal API unsupported"));

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(passkeyRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });
    fireEvent.click(within(passkeyRow()).getByRole("button", { name: "Manage" }));
    const manageDialog = await screen.findByRole("dialog", { name: "Manage passkeys" });
    fireEvent.click(within(manageDialog).getByRole("button", { name: "Remove MacBook Touch ID" }));
    const dialog = await screen.findByRole("dialog", { name: "Remove passkey" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/"MacBook Touch ID" removed\./);
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not call the Signal API when the account response is missing a credential_id", async () => {
    const account: AccountDto = {
      ...baseAccount,
      mfa_methods: [makeWebauthnMethod({ credential_id: undefined, last_used_at: "2026-08-01T00:00:00.000Z" })],
    };
    mockFetchAccount.mockResolvedValueOnce(account).mockResolvedValueOnce({ ...account, mfa_methods: [] });
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockDeleteWebauthnCredential.mockResolvedValueOnce({ ok: true });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(passkeyRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });
    fireEvent.click(within(passkeyRow()).getByRole("button", { name: "Manage" }));
    const manageDialog = await screen.findByRole("dialog", { name: "Manage passkeys" });
    fireEvent.click(within(manageDialog).getByRole("button", { name: "Remove MacBook Touch ID" }));
    const dialog = await screen.findByRole("dialog", { name: "Remove passkey" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/"MacBook Touch ID" removed\./);
    });
    expect(mockSendSignal).not.toHaveBeenCalled();
  });

  it("removes a credential that requires a step-up code, revealing the code field in the same dialog", async () => {
    const account: AccountDto = {
      ...baseAccount,
      mfa_methods: [
        { type: "totp", confirmed: true, last_used_at: null },
        makeWebauthnMethod(),
      ],
    };
    mockFetchAccount.mockResolvedValue(account);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    const { ApiError } = await import("../../src/api/client.js");
    mockDeleteWebauthnCredential
      .mockRejectedValueOnce(new ApiError(400, "totp_required", "totp_required"))
      .mockResolvedValueOnce({ ok: true });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(passkeyRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });
    fireEvent.click(within(passkeyRow()).getByRole("button", { name: "Manage" }));
    const manageDialog = await screen.findByRole("dialog", { name: "Manage passkeys" });
    fireEvent.click(within(manageDialog).getByRole("button", { name: "Remove MacBook Touch ID" }));
    const dialog = await screen.findByRole("dialog", { name: "Remove passkey" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

    await waitFor(() => {
      expect(within(dialog).getByLabelText("Authenticator or backup code")).toBeTruthy();
    });
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Remove" }).hasAttribute("disabled")).toBe(true);

    fireEvent.change(within(dialog).getByLabelText("Authenticator or backup code"), {
      target: { value: "123456" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(mockDeleteWebauthnCredential).toHaveBeenLastCalledWith("cred-1", { code: "123456" });
  });

  it("refreshes the backup codes status after removing a credential with a step-up code", async () => {
    const account: AccountDto = {
      ...baseAccount,
      mfa_methods: [
        { type: "totp", confirmed: true, last_used_at: null },
        makeWebauthnMethod(),
      ],
    };
    mockFetchAccount.mockResolvedValue(account);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockFetchBackupCodesStatus
      .mockResolvedValueOnce({ total: 10, remaining: 10 })
      .mockResolvedValueOnce({ total: 10, remaining: 9 });
    const { ApiError } = await import("../../src/api/client.js");
    mockDeleteWebauthnCredential
      .mockRejectedValueOnce(new ApiError(400, "totp_required", "totp_required"))
      .mockResolvedValueOnce({ ok: true });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(passkeyRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });
    fireEvent.click(within(passkeyRow()).getByRole("button", { name: "Manage" }));
    const manageDialog = await screen.findByRole("dialog", { name: "Manage passkeys" });
    fireEvent.click(within(manageDialog).getByRole("button", { name: "Remove MacBook Touch ID" }));
    const dialog = await screen.findByRole("dialog", { name: "Remove passkey" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
    await waitFor(() => {
      expect(within(dialog).getByLabelText("Authenticator or backup code")).toBeTruthy();
    });
    fireEvent.change(within(dialog).getByLabelText("Authenticator or backup code"), {
      target: { value: "a-backup-code" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

    await waitFor(() => {
      expect(mockFetchBackupCodesStatus).toHaveBeenCalledTimes(2);
    });
  });

  it("removes a credential using a passkey/security key as step-up proof instead of a code", async () => {
    const account: AccountDto = {
      ...baseAccount,
      mfa_methods: [
        { type: "totp", confirmed: true, last_used_at: null },
        makeWebauthnMethod(),
      ],
    };
    mockFetchAccount.mockResolvedValue(account);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockFetchBackupCodesStatus.mockResolvedValue({ total: 10, remaining: 10 });
    const { ApiError } = await import("../../src/api/client.js");
    mockDeleteWebauthnCredential
      .mockRejectedValueOnce(new ApiError(400, "totp_required", "totp_required"))
      .mockResolvedValueOnce({ ok: true });
    mockBeginWebauthnAssertion.mockResolvedValue({ options: { challenge: "chal-1" } } as never);
    mockStartAuthentication.mockResolvedValue({ id: "cred-1" } as never);

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(passkeyRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });
    fireEvent.click(within(passkeyRow()).getByRole("button", { name: "Manage" }));
    const manageDialog = await screen.findByRole("dialog", { name: "Manage passkeys" });
    fireEvent.click(within(manageDialog).getByRole("button", { name: "Remove MacBook Touch ID" }));
    const dialog = await screen.findByRole("dialog", { name: "Remove passkey" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
    const stepUpButton = await screen.findByRole("button", { name: "Use a passkey or security key" });
    fireEvent.click(stepUpButton);

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(mockDeleteWebauthnCredential).toHaveBeenLastCalledWith("cred-1", {
      webauthn: { response: { id: "cred-1" } },
    });
  });

  it("shows an inline error for a non-step-up credential removal failure", async () => {
    mockLoadedAccount({
      ...baseAccount,
      mfa_methods: [
        { type: "totp", confirmed: true, last_used_at: null },
        makeWebauthnMethod(),
      ],
    });
    mockDeleteWebauthnCredential.mockRejectedValueOnce(new Error("network down"));

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(passkeyRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });
    fireEvent.click(within(passkeyRow()).getByRole("button", { name: "Manage" }));
    const manageDialog = await screen.findByRole("dialog", { name: "Manage passkeys" });
    fireEvent.click(within(manageDialog).getByRole("button", { name: "Remove MacBook Touch ID" }));
    const dialog = await screen.findByRole("dialog", { name: "Remove passkey" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

    await waitFor(() => {
      expect(within(dialog).getByText("Failed to remove credential.")).toBeTruthy();
    });
  });

  it("Cancel dismisses the Remove credential dialog without removing it", async () => {
    mockLoadedAccount({
      ...baseAccount,
      mfa_methods: [
        { type: "totp", confirmed: true, last_used_at: null },
        makeWebauthnMethod(),
      ],
    });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(passkeyRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });
    fireEvent.click(within(passkeyRow()).getByRole("button", { name: "Manage" }));
    const manageDialog = await screen.findByRole("dialog", { name: "Manage passkeys" });
    fireEvent.click(within(manageDialog).getByRole("button", { name: "Remove MacBook Touch ID" }));
    const dialog = await screen.findByRole("dialog", { name: "Remove passkey" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mockDeleteWebauthnCredential).not.toHaveBeenCalled();
  });

  it("clicking outside the Remove credential dialog while removing does not dismiss it", async () => {
    mockLoadedAccount({
      ...baseAccount,
      mfa_methods: [
        { type: "totp", confirmed: true, last_used_at: null },
        makeWebauthnMethod(),
      ],
    });
    mockDeleteWebauthnCredential.mockImplementationOnce(() => new Promise(() => {}));

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(passkeyRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });
    fireEvent.click(within(passkeyRow()).getByRole("button", { name: "Manage" }));
    const manageDialog = await screen.findByRole("dialog", { name: "Manage passkeys" });
    fireEvent.click(within(manageDialog).getByRole("button", { name: "Remove MacBook Touch ID" }));
    const dialog = await screen.findByRole("dialog", { name: "Remove passkey" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
    await waitFor(() => {
      expect(within(dialog).getByRole("button", { name: "Cancel" }).hasAttribute("disabled")).toBe(true);
    });

    fireEvent.click(document.querySelector(".at-modal-backdrop")!);

    expect(screen.getByRole("dialog", { name: "Remove passkey" })).toBeTruthy();
  });

  it("warns that removing the only confirmed method leaves the account without two-factor authentication", async () => {
    mockLoadedAccount({ ...baseAccount, mfa_methods: [makeWebauthnMethod()] });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(passkeyRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });
    fireEvent.click(within(passkeyRow()).getByRole("button", { name: "Manage" }));
    const manageDialog = await screen.findByRole("dialog", { name: "Manage passkeys" });
    fireEvent.click(within(manageDialog).getByRole("button", { name: "Remove MacBook Touch ID" }));
    const dialog = await screen.findByRole("dialog", { name: "Remove passkey" });
    expect(
      within(dialog).getByText('Remove "MacBook Touch ID"? You can register another passkey any time.'),
    ).toBeTruthy();
    expect(
      within(dialog).getByText(
        "This is your last two-factor method. You will need to set one up again the next time you sign in.",
      ),
    ).toBeTruthy();
  });

  it("does not show the last-remaining-method warning when another confirmed method remains", async () => {
    mockLoadedAccount({
      ...baseAccount,
      mfa_methods: [
        { type: "totp", confirmed: true, last_used_at: null },
        makeWebauthnMethod(),
      ],
    });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(passkeyRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });
    fireEvent.click(within(passkeyRow()).getByRole("button", { name: "Manage" }));
    const manageDialog = await screen.findByRole("dialog", { name: "Manage passkeys" });
    fireEvent.click(within(manageDialog).getByRole("button", { name: "Remove MacBook Touch ID" }));
    const dialog = await screen.findByRole("dialog", { name: "Remove passkey" });
    expect(within(dialog).queryByText(/This is your last two-factor method/)).toBeNull();
    expect(
      within(dialog).getByText('Remove "MacBook Touch ID"? You can register another passkey any time.'),
    ).toBeTruthy();
  });

  it("manages and removes an unlabeled security key (the security-key/no-label side of the shared passkey UI)", async () => {
    const account: AccountDto = {
      ...baseAccount,
      mfa_methods: [
        { type: "totp", confirmed: true, last_used_at: null },
        makeWebauthnMethod({
          id: "cred-2",
          label: null,
          attachment: "cross-platform",
          last_used_at: "2026-08-01T00:00:00.000Z",
        }),
      ],
    };
    mockFetchAccount
      .mockResolvedValueOnce(account)
      .mockResolvedValueOnce({ ...account, mfa_methods: [account.mfa_methods[0]!] });
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockDeleteWebauthnCredential.mockResolvedValueOnce({ ok: true });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(securityKeyRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });
    fireEvent.click(within(securityKeyRow()).getByRole("button", { name: "Manage" }));
    const manageDialog = await screen.findByRole("dialog", { name: "Manage security keys" });
    expect(within(manageDialog).getByText("Security key")).toBeTruthy();

    fireEvent.click(within(manageDialog).getByRole("button", { name: "Remove security key" }));
    const dialog = await screen.findByRole("dialog", { name: "Remove security key" });
    expect(
      within(dialog).getByText("Remove this security key? You can register another security key any time."),
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Credential removed\./);
    });
    expect(mockDeleteWebauthnCredential).toHaveBeenCalledWith("cred-2", undefined);
  });

  it("shows a disabled Add passkey/Add security key and a note when webauthn is disabled for the instance", async () => {
    mockLoadedAccount({ ...baseAccount, webauthn_enabled: false });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(screen.getByText("Passkey")).toBeTruthy();
    });
    // Both rows still show Add, but disabled - hiding it entirely gave no indication the
    // feature exists at all, just that it's off (P0 UX review).
    const addButtons = screen.queryAllByRole("button", { name: "Add" });
    expect(addButtons).toHaveLength(2);
    addButtons.forEach((button) => expect(button.hasAttribute("disabled")).toBe(true));
    expect(
      screen.getByText(
        "Passkeys and security keys are turned off for this instance. Ask an administrator to enable them.",
      ),
    ).toBeTruthy();
  });

  it("keeps Manage available for an already-registered passkey, and shows a disabled Add for security keys, when webauthn is disabled for the instance", async () => {
    mockLoadedAccount({
      ...baseAccount,
      webauthn_enabled: false,
      mfa_methods: [makeWebauthnMethod()],
    });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(passkeyRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });
    // The passkey row only offers Manage for the one already registered - a second passkey
    // isn't addable here regardless of the instance setting. The security-key row has none
    // registered, so it shows its own (disabled) Add instead.
    expect(within(passkeyRow()).queryByRole("button", { name: "Add" })).toBeNull();
    const securityKeyAdd = within(securityKeyRow()).getByRole("button", { name: "Add" });
    expect(securityKeyAdd.hasAttribute("disabled")).toBe(true);
  });

  it("disables Add inside the Manage passkeys dialog when webauthn is disabled for the instance", async () => {
    mockLoadedAccount({
      ...baseAccount,
      webauthn_enabled: false,
      mfa_methods: [makeWebauthnMethod()],
    });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(passkeyRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });
    fireEvent.click(within(passkeyRow()).getByRole("button", { name: "Manage" }));
    const manageDialog = await screen.findByRole("dialog", { name: "Manage passkeys" });
    const addButton = within(manageDialog).getByRole("button", { name: "Add" });
    expect(addButton.hasAttribute("disabled")).toBe(true);

    fireEvent.click(addButton);
    expect(screen.queryByRole("dialog", { name: "Add passkey" })).toBeNull();
  });

  it("disables Add passkey (but not Add security key) when the browser reports no passkey support", async () => {
    mockBrowserSupportsPasskeys.mockResolvedValueOnce(false);
    mockLoadedAccount(baseAccount);

    renderWithToast(<AccountPage activeTab="password" />);
    const passkeyAdd = await waitFor(() => {
      const button = within(passkeyRow()).getByRole("button", { name: "Add" });
      expect(button.hasAttribute("disabled")).toBe(true);
      return button;
    });
    expect(passkeyAdd).toBeTruthy();
    const securityKeyAdd = within(securityKeyRow()).getByRole("button", { name: "Add" });
    expect(securityKeyAdd.hasAttribute("disabled")).toBe(false);
  });

  it("hides Add passkey/Add security key when the account has no local password", async () => {
    mockFetchAccount.mockResolvedValue({ ...baseAccount, has_local_password: false, webauthn_enabled: true, roles: [] });
    mockFetchSessions.mockResolvedValue({ sessions: [] });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(screen.getByText(/Two-factor setup requires a local password/i)).toBeTruthy();
    });
    expect(screen.queryAllByRole("button", { name: "Add" })).toHaveLength(0);
    // The has_local_password note already covers the webauthn_enabled:false gate too - it
    // must not also show its own separate note (decision 5).
    expect(
      screen.queryByText("Passkeys and security keys are turned off for this instance. Ask an administrator to enable them."),
    ).toBeNull();
  });
});

describe("AccountPage: Manage authenticator app (TOTP) dialog", () => {
  it("Remove removes only TOTP, leaving other methods untouched, and does not open the reset flow", async () => {
    const account: AccountDto = {
      ...baseAccount,
      mfa_methods: [
        { type: "totp", confirmed: true, last_used_at: null },
        makeWebauthnMethod(),
      ],
    };
    mockFetchAccount
      .mockResolvedValueOnce(account)
      .mockResolvedValueOnce({ ...account, mfa_methods: [account.mfa_methods[1]!] });
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockDeleteAccountTotp.mockResolvedValueOnce({ ok: true });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(totpRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });
    fireEvent.click(within(totpRow()).getByRole("button", { name: "Manage" }));
    const dialog = await screen.findByRole("dialog", { name: "Manage authenticator app" });
    // Another confirmed method remains (the passkey), so no last-method warning here.
    expect(within(dialog).queryByText(/This is your last two-factor method/)).toBeNull();

    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Authenticator app removed\./);
    });
    expect(mockDeleteAccountTotp).toHaveBeenCalledWith(undefined);
    expect(mockResetMfa).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows the last-method warning and still removes when TOTP is the account's only confirmed method", async () => {
    mockFetchAccount
      .mockResolvedValueOnce(totpEnrolledAccount)
      .mockResolvedValueOnce(baseAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockDeleteAccountTotp.mockResolvedValueOnce({ ok: true });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(totpRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });
    fireEvent.click(within(totpRow()).getByRole("button", { name: "Manage" }));
    const dialog = await screen.findByRole("dialog", { name: "Manage authenticator app" });
    expect(
      within(dialog).getByText(
        "This is your last two-factor method. You will need to set one up again the next time you sign in.",
      ),
    ).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Authenticator app removed\./);
    });
    expect(mockDeleteAccountTotp).toHaveBeenCalledWith(undefined);
  });

  it("reveals the step-up code field on totp_required and submits it with Remove", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    mockFetchAccount
      .mockResolvedValueOnce(totpEnrolledAccount)
      .mockResolvedValueOnce(baseAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockDeleteAccountTotp
      .mockRejectedValueOnce(new ApiError(400, "totp_required", "totp_required"))
      .mockResolvedValueOnce({ ok: true });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(totpRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });
    fireEvent.click(within(totpRow()).getByRole("button", { name: "Manage" }));
    const dialog = await screen.findByRole("dialog", { name: "Manage authenticator app" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

    await waitFor(() => {
      expect(within(dialog).getByLabelText("Authenticator or backup code")).toBeTruthy();
    });
    expect(within(dialog).getByRole("button", { name: "Remove" }).hasAttribute("disabled")).toBe(true);

    fireEvent.change(within(dialog).getByLabelText("Authenticator or backup code"), {
      target: { value: "123456" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(mockDeleteAccountTotp).toHaveBeenLastCalledWith({ code: "123456" });
  });

  it("removes TOTP using a passkey/security key as step-up proof instead of a code", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    const account: AccountDto = {
      ...totpEnrolledAccount,
      mfa_methods: [...totpEnrolledAccount.mfa_methods, makeWebauthnMethod()],
    };
    mockFetchAccount.mockResolvedValueOnce(account).mockResolvedValueOnce(baseAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockDeleteAccountTotp
      .mockRejectedValueOnce(new ApiError(400, "totp_required", "totp_required"))
      .mockResolvedValueOnce({ ok: true });
    mockBeginWebauthnAssertion.mockResolvedValue({ options: { challenge: "chal-1" } } as never);
    mockStartAuthentication.mockResolvedValue({ id: "cred-1" } as never);

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(totpRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });
    fireEvent.click(within(totpRow()).getByRole("button", { name: "Manage" }));
    const dialog = await screen.findByRole("dialog", { name: "Manage authenticator app" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
    const stepUpButton = await screen.findByRole("button", { name: "Use a passkey or security key" });
    fireEvent.click(stepUpButton);

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(mockDeleteAccountTotp).toHaveBeenLastCalledWith({ webauthn: { response: { id: "cred-1" } } });
  });

  it("refreshes the backup codes status after removing TOTP with a step-up code", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    mockFetchAccount
      .mockResolvedValueOnce(totpEnrolledAccount)
      .mockResolvedValueOnce(baseAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockFetchBackupCodesStatus
      .mockResolvedValueOnce({ total: 10, remaining: 10 })
      .mockResolvedValueOnce({ total: 10, remaining: 9 });
    mockDeleteAccountTotp
      .mockRejectedValueOnce(new ApiError(400, "totp_required", "totp_required"))
      .mockResolvedValueOnce({ ok: true });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(totpRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });
    fireEvent.click(within(totpRow()).getByRole("button", { name: "Manage" }));
    const dialog = await screen.findByRole("dialog", { name: "Manage authenticator app" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
    await waitFor(() => {
      expect(within(dialog).getByLabelText("Authenticator or backup code")).toBeTruthy();
    });
    fireEvent.change(within(dialog).getByLabelText("Authenticator or backup code"), {
      target: { value: "a-backup-code" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

    await waitFor(() => {
      expect(mockFetchBackupCodesStatus).toHaveBeenCalledTimes(2);
    });
  });

  it("shows an inline error for a non-step-up removal failure", async () => {
    mockFetchAccount.mockResolvedValue(totpEnrolledAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockDeleteAccountTotp.mockRejectedValueOnce(new Error("network down"));

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(totpRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });
    fireEvent.click(within(totpRow()).getByRole("button", { name: "Manage" }));
    const dialog = await screen.findByRole("dialog", { name: "Manage authenticator app" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

    await waitFor(() => {
      expect(within(dialog).getByText("Failed to remove authenticator app.")).toBeTruthy();
    });
  });

  it("Reset everything opens the full reset dialog, unchanged, and performs a full wipe", async () => {
    mockFetchAccount
      .mockResolvedValueOnce(totpEnrolledAccount)
      .mockResolvedValueOnce(baseAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockResetMfa.mockResolvedValueOnce({ sessions_revoked: 0 });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Two-factor authentication options" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Two-factor authentication options" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Reset everything/ }));

    const resetDialog = await screen.findByRole("dialog", { name: "Reset two-factor authentication" });
    expect(resetDialog.textContent).toMatch(
      /removes your authenticator app, passkeys, security keys, and all backup codes/,
    );
    fireEvent.change(
      within(resetDialog).getByLabelText("Current password", { selector: "#account-reset-password" }),
      { target: { value: "current-password" } },
    );
    fireEvent.click(within(resetDialog).getByRole("button", { name: "Reset" }));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/Two-factor authentication reset\./);
    });
    expect(mockResetMfa).toHaveBeenCalledWith({ password: "current-password", code: undefined });
    // The "Reset everything" path goes through the unmodified reset flow, not the new
    // TOTP-only removal endpoint.
    expect(mockDeleteAccountTotp).not.toHaveBeenCalled();
  });

  it("offers Forget all trusted devices even without a local password, but hides Reset everything there", async () => {
    mockLoadedAccount({ ...totpEnrolledAccount, has_local_password: false });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Two-factor authentication options" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Two-factor authentication options" }));

    expect(await screen.findByRole("menuitem", { name: /^Forget all trusted devices/ })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: /^Reset everything/ })).toBeNull();
  });

  it("disables Forget all trusted devices when no device is currently remembered", async () => {
    mockLoadedAccount({ ...totpEnrolledAccount, trusted_devices_count: 0 });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Two-factor authentication options" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Two-factor authentication options" }));

    const item = await screen.findByRole("menuitem", { name: /^Forget all trusted devices/ });
    expect(item.hasAttribute("disabled")).toBe(true);
    fireEvent.click(item);
    expect(screen.queryByRole("dialog", { name: "Forget all trusted devices" })).toBeNull();
  });

  it("Forget all trusted devices revokes devices, toasts the count, and reloads the account", async () => {
    mockFetchAccount
      .mockResolvedValueOnce({ ...totpEnrolledAccount, trusted_devices_count: 3 })
      .mockResolvedValueOnce({ ...totpEnrolledAccount, trusted_devices_count: 0 });
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockForgetAllTrustedDevices.mockResolvedValueOnce({ devices_revoked: 3 });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Two-factor authentication options" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Two-factor authentication options" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Forget all trusted devices/ }));

    const dialog = await screen.findByRole("dialog", { name: "Forget all trusted devices" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Forget devices" }));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/^3 devices forgotten\./);
    });
    expect(mockForgetAllTrustedDevices).toHaveBeenCalledWith();
    expect(screen.queryByRole("dialog", { name: "Forget all trusted devices" })).toBeNull();
    // Reloaded so a now-empty count disables the menu item again without a page refresh.
    await waitFor(() => {
      expect(mockFetchAccount).toHaveBeenCalledTimes(2);
    });
    fireEvent.click(screen.getByRole("button", { name: "Two-factor authentication options" }));
    expect((await screen.findByRole("menuitem", { name: /^Forget all trusted devices/ })).hasAttribute("disabled")).toBe(
      true,
    );
  });

  it("Forget all trusted devices uses singular wording when exactly one device is revoked", async () => {
    mockFetchAccount
      .mockResolvedValueOnce({ ...totpEnrolledAccount, trusted_devices_count: 1 })
      .mockResolvedValueOnce({ ...totpEnrolledAccount, trusted_devices_count: 0 });
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockForgetAllTrustedDevices.mockResolvedValueOnce({ devices_revoked: 1 });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Two-factor authentication options" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Two-factor authentication options" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Forget all trusted devices/ }));

    const dialog = await screen.findByRole("dialog", { name: "Forget all trusted devices" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Forget devices" }));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(
        /^1 device forgotten\. You'll be asked to verify again next time you sign in on it\./,
      );
    });
  });

  it("Cancel dismisses the Forget all trusted devices dialog without revoking anything", async () => {
    mockLoadedAccount({ ...totpEnrolledAccount, trusted_devices_count: 2 });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Two-factor authentication options" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Two-factor authentication options" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Forget all trusted devices/ }));

    const dialog = await screen.findByRole("dialog", { name: "Forget all trusted devices" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog", { name: "Forget all trusted devices" })).toBeNull();
    expect(mockForgetAllTrustedDevices).not.toHaveBeenCalled();
  });

  it("Forget all trusted devices toasts a no-op message when the server finds nothing left to revoke", async () => {
    mockLoadedAccount({ ...totpEnrolledAccount, trusted_devices_count: 1 });
    mockForgetAllTrustedDevices.mockResolvedValueOnce({ devices_revoked: 0 });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Two-factor authentication options" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Two-factor authentication options" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Forget all trusted devices/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Forget devices" }));

    await waitFor(() => {
      expect(screen.getByTestId("at-toast").textContent).toMatch(/^No devices were remembered\./);
    });
  });

  it("shows an error in the dialog and does not close it when forgetting devices fails", async () => {
    mockLoadedAccount({ ...totpEnrolledAccount, trusted_devices_count: 1 });
    mockForgetAllTrustedDevices.mockRejectedValueOnce(new Error("network down"));

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Two-factor authentication options" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Two-factor authentication options" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Forget all trusted devices/ }));
    const dialog = await screen.findByRole("dialog", { name: "Forget all trusted devices" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Forget devices" }));

    await waitFor(() => {
      expect(within(dialog).getByText("Failed to forget devices.")).toBeTruthy();
    });
  });

  it("clicking outside the Reset dialog while resetting does not dismiss it", async () => {
    mockFetchAccount.mockResolvedValue(totpEnrolledAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockResetMfa.mockImplementationOnce(() => new Promise(() => {}));

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Two-factor authentication options" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Two-factor authentication options" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Reset everything/ }));
    const resetDialog = await screen.findByRole("dialog", { name: "Reset two-factor authentication" });
    fireEvent.change(
      within(resetDialog).getByLabelText("Current password", { selector: "#account-reset-password" }),
      { target: { value: "current-password" } },
    );
    fireEvent.click(within(resetDialog).getByRole("button", { name: "Reset" }));
    await waitFor(() => {
      expect(within(resetDialog).getByRole("button", { name: "Cancel" }).hasAttribute("disabled")).toBe(true);
    });

    fireEvent.click(document.querySelector(".at-modal-backdrop")!);

    expect(screen.getByRole("dialog", { name: "Reset two-factor authentication" })).toBeTruthy();
  });

  it("Close dismisses the manage dialog without removing TOTP or opening the reset flow", async () => {
    mockFetchAccount.mockResolvedValue(totpEnrolledAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(totpRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });
    fireEvent.click(within(totpRow()).getByRole("button", { name: "Manage" }));
    const dialog = await screen.findByRole("dialog", { name: "Manage authenticator app" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(mockDeleteAccountTotp).not.toHaveBeenCalled();
    expect(mockResetMfa).not.toHaveBeenCalled();
  });

  it("clicking outside the dialog while a removal is in flight does not dismiss it", async () => {
    mockFetchAccount.mockResolvedValue(totpEnrolledAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockDeleteAccountTotp.mockImplementationOnce(() => new Promise(() => {}));

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(totpRow()).getByRole("button", { name: "Manage" })).toBeTruthy();
    });
    fireEvent.click(within(totpRow()).getByRole("button", { name: "Manage" }));
    const dialog = await screen.findByRole("dialog", { name: "Manage authenticator app" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
    await waitFor(() => {
      expect(within(dialog).getByRole("button", { name: "Close" }).hasAttribute("disabled")).toBe(true);
    });

    // The backdrop's click-outside-to-close bypasses the (now-disabled) Close button, so this
    // is the only way left to reach onCancel's own loading guard.
    fireEvent.click(document.querySelector(".at-modal-backdrop")!);

    expect(screen.getByRole("dialog", { name: "Manage authenticator app" })).toBeTruthy();
  });
});

describe("AccountPage: Backup codes", () => {
  it("is not shown when the account has no confirmed MFA method yet", async () => {
    mockLoadedAccount(baseAccount);

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Set up" })).toBeTruthy();
    });
    expect(screen.queryByText("Backup codes")).toBeNull();
  });

  it("says the status is unavailable, rather than loading for good or crashing the page, when the status fetch fails", async () => {
    mockFetchAccount.mockResolvedValue(totpEnrolledAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockFetchBackupCodesStatus.mockRejectedValueOnce(new Error("network down"));

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(mockFetchBackupCodesStatus).toHaveBeenCalledTimes(1);
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(within(backupCodesRow()).getByText("Status unavailable")).toBeTruthy();
    expect(within(backupCodesRow()).queryByText("Loading…")).toBeNull();
  });

  it("redirects to login when the status fetch fails with a 401", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    vi.stubGlobal("location", { ...window.location, assign: vi.fn() });
    mockFetchAccount.mockResolvedValue(totpEnrolledAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockFetchBackupCodesStatus.mockRejectedValueOnce(new ApiError(401, "unauthorized", "unauthorized"));

    renderWithToast(<AccountPage activeTab="password" />);

    await waitFor(() => {
      expect(window.location.assign).toHaveBeenCalledWith(expect.stringContaining("/login?next="));
    });
  });

  it("does nothing (no crash, no state update) when the status fetch settles after unmount", async () => {
    mockFetchAccount.mockResolvedValue(totpEnrolledAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    let rejectStatus!: (err: unknown) => void;
    mockFetchBackupCodesStatus.mockImplementationOnce(
      () => new Promise((_, reject) => { rejectStatus = reject; }),
    );

    const { unmount } = renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(mockFetchBackupCodesStatus).toHaveBeenCalledTimes(1);
    });
    unmount();
    await act(async () => {
      rejectStatus(new Error("network down"));
      await Promise.resolve();
    });
  });

  it("renders the remaining/total status once loaded", async () => {
    mockFetchAccount.mockResolvedValue(totpEnrolledAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockFetchBackupCodesStatus.mockResolvedValueOnce({ total: 10, remaining: 7 });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(backupCodesRow()).getByText("7 of 10 remaining")).toBeTruthy();
    });
  });

  it("renders 'None generated yet' when the batch is empty", async () => {
    mockFetchAccount.mockResolvedValue(totpEnrolledAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockFetchBackupCodesStatus.mockResolvedValueOnce({ total: 0, remaining: 0 });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(backupCodesRow()).getByText("None generated yet")).toBeTruthy();
    });
  });

  it("opens the Manage dialog showing the current status", async () => {
    mockFetchAccount.mockResolvedValue(totpEnrolledAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockFetchBackupCodesStatus.mockResolvedValueOnce({ total: 10, remaining: 3 });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(backupCodesRow()).getByText("3 of 10 remaining")).toBeTruthy();
    });
    fireEvent.click(within(backupCodesRow()).getByRole("button", { name: "Manage" }));
    const dialog = await screen.findByRole("dialog", { name: "Manage backup codes" });
    expect(within(dialog).getByText(/3 of 10 backup codes remaining/)).toBeTruthy();
  });

  it("regenerates and shows the new plaintext codes with a download button, disabling further regeneration until saved is confirmed", async () => {
    mockFetchAccount.mockResolvedValue(totpEnrolledAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockFetchBackupCodesStatus.mockResolvedValueOnce({ total: 10, remaining: 3 });
    const newCodes = Array.from({ length: BACKUP_RECOVERY_CODE_COUNT }, (_, i) => `NEW-CODE-${i}`);
    mockRegenerateBackupCodes.mockResolvedValueOnce({ ok: true, codes: newCodes });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(backupCodesRow()).getByText("3 of 10 remaining")).toBeTruthy();
    });
    fireEvent.click(within(backupCodesRow()).getByRole("button", { name: "Manage" }));
    const dialog = await screen.findByRole("dialog", { name: "Manage backup codes" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Regenerate" }));

    await waitFor(() => {
      expect(within(dialog).getByText(`Backup codes: save all ${newCodes.length}, shown once`)).toBeTruthy();
    });
    expect(within(dialog).getByRole("button", { name: "Download" })).toBeTruthy();
    expect(mockRegenerateBackupCodes).toHaveBeenCalledWith(undefined);
    // Can't invalidate the batch just shown before confirming it's saved.
    expect(within(dialog).getByRole("button", { name: "Regenerate" }).hasAttribute("disabled")).toBe(true);

    fireEvent.click(within(dialog).getByLabelText("I've saved my backup codes"));
    // Confirming the save unlocks a fresh regenerate cycle.
    expect(within(dialog).getByRole("button", { name: "Regenerate" }).hasAttribute("disabled")).toBe(false);
  });

  it("lets a second regenerate cycle run after the first batch is confirmed saved, requiring its own fresh step-up code", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    mockFetchAccount.mockResolvedValue(totpEnrolledAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockFetchBackupCodesStatus.mockResolvedValueOnce({ total: 10, remaining: 3 });
    const firstCodes = Array.from({ length: BACKUP_RECOVERY_CODE_COUNT }, (_, i) => `FIRST-${i}`);
    const secondCodes = Array.from({ length: BACKUP_RECOVERY_CODE_COUNT }, (_, i) => `SECOND-${i}`);
    mockRegenerateBackupCodes
      .mockResolvedValueOnce({ ok: true, codes: firstCodes })
      .mockRejectedValueOnce(new ApiError(400, "totp_required", "totp_required"))
      .mockResolvedValueOnce({ ok: true, codes: secondCodes });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(backupCodesRow()).getByText("3 of 10 remaining")).toBeTruthy();
    });
    fireEvent.click(within(backupCodesRow()).getByRole("button", { name: "Manage" }));
    const dialog = await screen.findByRole("dialog", { name: "Manage backup codes" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Regenerate" }));
    await waitFor(() => {
      expect(within(dialog).getByText(`Backup codes: save all ${firstCodes.length}, shown once`)).toBeTruthy();
    });
    fireEvent.click(within(dialog).getByLabelText("I've saved my backup codes"));

    fireEvent.click(within(dialog).getByRole("button", { name: "Regenerate" }));
    // Falls back to the code-entry flow instead of leaving the first batch on screen, and the
    // second attempt needs its own step-up proof rather than reusing the first one.
    await waitFor(() => {
      expect(within(dialog).getByLabelText("Authenticator or backup code")).toBeTruthy();
    });
    expect(within(dialog).queryByText(`Backup codes: save all ${firstCodes.length}, shown once`)).toBeNull();
    expect(mockRegenerateBackupCodes).toHaveBeenNthCalledWith(2, undefined);

    fireEvent.change(within(dialog).getByLabelText("Authenticator or backup code"), {
      target: { value: "654321" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Regenerate" }));

    await waitFor(() => {
      expect(within(dialog).getByText(`Backup codes: save all ${secondCodes.length}, shown once`)).toBeTruthy();
    });
    expect(mockRegenerateBackupCodes).toHaveBeenNthCalledWith(3, { code: "654321" });
    // Newly disabled again until this second batch is confirmed saved too.
    expect(within(dialog).getByRole("button", { name: "Regenerate" }).hasAttribute("disabled")).toBe(true);
  });

  it("regenerates backup codes using a passkey/security key as step-up proof instead of a code", async () => {
    const account: AccountDto = {
      ...totpEnrolledAccount,
      mfa_methods: [...totpEnrolledAccount.mfa_methods, makeWebauthnMethod()],
    };
    mockFetchAccount.mockResolvedValue(account);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockFetchBackupCodesStatus.mockResolvedValueOnce({ total: 10, remaining: 3 });
    const { ApiError } = await import("../../src/api/client.js");
    const codes = Array.from({ length: BACKUP_RECOVERY_CODE_COUNT }, (_, i) => `NEW-${i}`);
    mockRegenerateBackupCodes
      .mockRejectedValueOnce(new ApiError(400, "totp_required", "totp_required"))
      .mockResolvedValueOnce({ ok: true, codes });
    mockBeginWebauthnAssertion.mockResolvedValue({ options: { challenge: "chal-1" } } as never);
    mockStartAuthentication.mockResolvedValue({ id: "cred-1" } as never);

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(backupCodesRow()).getByText("3 of 10 remaining")).toBeTruthy();
    });
    fireEvent.click(within(backupCodesRow()).getByRole("button", { name: "Manage" }));
    const dialog = await screen.findByRole("dialog", { name: "Manage backup codes" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Regenerate" }));
    const stepUpButton = await screen.findByRole("button", { name: "Use a passkey or security key" });
    fireEvent.click(stepUpButton);

    await waitFor(() => {
      expect(within(dialog).getByText(`Backup codes: save all ${codes.length}, shown once`)).toBeTruthy();
    });
    expect(mockRegenerateBackupCodes).toHaveBeenLastCalledWith({ webauthn: { response: { id: "cred-1" } } });
  });

  it("requires a step-up code for regeneration on an MFA-required account, and submits it", async () => {
    const { ApiError } = await import("../../src/api/client.js");
    mockFetchAccount.mockResolvedValue(totpEnrolledAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockFetchBackupCodesStatus.mockResolvedValueOnce({ total: 10, remaining: 10 });
    const newCodes = Array.from({ length: BACKUP_RECOVERY_CODE_COUNT }, (_, i) => `NEW-CODE-${i}`);
    mockRegenerateBackupCodes
      .mockRejectedValueOnce(new ApiError(400, "totp_required", "totp_required"))
      .mockResolvedValueOnce({ ok: true, codes: newCodes });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(backupCodesRow()).getByText("10 of 10 remaining")).toBeTruthy();
    });
    fireEvent.click(within(backupCodesRow()).getByRole("button", { name: "Manage" }));
    const dialog = await screen.findByRole("dialog", { name: "Manage backup codes" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Regenerate" }));

    await waitFor(() => {
      expect(within(dialog).getByLabelText("Authenticator or backup code")).toBeTruthy();
    });
    expect(within(dialog).getByRole("button", { name: "Regenerate" }).hasAttribute("disabled")).toBe(true);

    fireEvent.change(within(dialog).getByLabelText("Authenticator or backup code"), {
      target: { value: "123456" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Regenerate" }));

    await waitFor(() => {
      expect(within(dialog).getByText(`Backup codes: save all ${newCodes.length}, shown once`)).toBeTruthy();
    });
    expect(mockRegenerateBackupCodes).toHaveBeenLastCalledWith({ code: "123456" });
  });

  it("Close dismisses the manage dialog without regenerating", async () => {
    mockFetchAccount.mockResolvedValue(totpEnrolledAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockFetchBackupCodesStatus.mockResolvedValueOnce({ total: 10, remaining: 3 });

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(backupCodesRow()).getByText("3 of 10 remaining")).toBeTruthy();
    });
    fireEvent.click(within(backupCodesRow()).getByRole("button", { name: "Manage" }));
    const dialog = await screen.findByRole("dialog", { name: "Manage backup codes" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(mockRegenerateBackupCodes).not.toHaveBeenCalled();
  });

  it("shows an inline error for a non-step-up regeneration failure", async () => {
    mockFetchAccount.mockResolvedValue(totpEnrolledAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockFetchBackupCodesStatus.mockResolvedValueOnce({ total: 10, remaining: 3 });
    mockRegenerateBackupCodes.mockRejectedValueOnce(new Error("network down"));

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(backupCodesRow()).getByText("3 of 10 remaining")).toBeTruthy();
    });
    fireEvent.click(within(backupCodesRow()).getByRole("button", { name: "Manage" }));
    const dialog = await screen.findByRole("dialog", { name: "Manage backup codes" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Regenerate" }));

    await waitFor(() => {
      expect(within(dialog).getByText("Failed to regenerate backup codes.")).toBeTruthy();
    });
  });

  it("clicking outside the dialog while regenerating does not dismiss it", async () => {
    mockFetchAccount.mockResolvedValue(totpEnrolledAccount);
    mockFetchSessions.mockResolvedValue({ sessions: [] });
    mockFetchBackupCodesStatus.mockResolvedValueOnce({ total: 10, remaining: 3 });
    mockRegenerateBackupCodes.mockImplementationOnce(() => new Promise(() => {}));

    renderWithToast(<AccountPage activeTab="password" />);
    await waitFor(() => {
      expect(within(backupCodesRow()).getByText("3 of 10 remaining")).toBeTruthy();
    });
    fireEvent.click(within(backupCodesRow()).getByRole("button", { name: "Manage" }));
    const dialog = await screen.findByRole("dialog", { name: "Manage backup codes" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Regenerate" }));
    await waitFor(() => {
      expect(within(dialog).getByRole("button", { name: "Close" }).hasAttribute("disabled")).toBe(true);
    });

    fireEvent.click(document.querySelector(".at-modal-backdrop")!);

    expect(screen.getByRole("dialog", { name: "Manage backup codes" })).toBeTruthy();
  });
});

describe("AccountPage: Notifications", () => {
  const TYPE_A = {
    id: "auth.login.repeated_failures",
    label: "Repeated failed logins on an admin account",
    default_severity: "error",
    available_channels: ["email", "in_app"] as ("email" | "in_app")[],
    channels: { email: true, in_app: true },
  };

  it("renders the grid with the loaded preferences", async () => {
    mockLoadedAccount();
    mockFetchNotificationPreferences.mockResolvedValue({ notification_types: [TYPE_A] });

    renderWithToast(<AccountPage activeTab="notifications" />);

    await screen.findByText(TYPE_A.label);
    const emailSwitch = screen.getByRole("switch", {
      name: `${TYPE_A.label} - Email`,
    }) as HTMLInputElement;
    const inAppSwitch = screen.getByRole("switch", {
      name: `${TYPE_A.label} - In-app`,
    }) as HTMLInputElement;
    expect(emailSwitch.checked).toBe(true);
    expect(inAppSwitch.checked).toBe(true);
  });

  it("names each channel cell of the grid, also the one that does not apply, for the phone's stacked layout that shows it above the toggle", async () => {
    mockLoadedAccount();
    const TYPE_IN_APP_ONLY = { ...TYPE_A, id: "some.in-app.type", label: "An in-app only type", available_channels: ["in_app"] as ("email" | "in_app")[] };
    mockFetchNotificationPreferences.mockResolvedValue({
      notification_types: [{ ...TYPE_A, available_channels: ["email"] as ("email" | "in_app")[] }, TYPE_IN_APP_ONLY],
    });

    renderWithToast(<AccountPage activeTab="notifications" />);

    const emailSwitch = await screen.findByRole("switch", { name: `${TYPE_A.label} - Email` });
    expect(emailSwitch.closest("td")?.getAttribute("data-label")).toBe("Email");
    const inAppSwitch = screen.getByRole("switch", { name: `${TYPE_IN_APP_ONLY.label} - In-app` });
    expect(inAppSwitch.closest("td")?.getAttribute("data-label")).toBe("In-app");
    // The cell that does not apply is named too: In-app for the first type, Email for the second.
    const [notApplicableForFirst, notApplicableForSecond] = screen.getAllByText("Not applicable").map((el) => el.closest("td"));
    expect(notApplicableForFirst?.getAttribute("data-label")).toBe("In-app");
    expect(notApplicableForSecond?.getAttribute("data-label")).toBe("Email");
  });

  it("draws the info icon for a severity it does not know, and a channel the preferences do not mention as on", async () => {
    mockLoadedAccount();
    mockFetchNotificationPreferences.mockResolvedValue({
      notification_types: [{ ...TYPE_A, default_severity: "some-future-severity", channels: {} }],
    });

    renderWithToast(<AccountPage activeTab="notifications" />);

    const emailSwitch = (await screen.findByRole("switch", { name: `${TYPE_A.label} - Email` })) as HTMLInputElement;
    expect(emailSwitch.checked).toBe(true);
    expect((screen.getByRole("switch", { name: `${TYPE_A.label} - In-app` }) as HTMLInputElement).checked).toBe(true);
    expect(emailSwitch.closest("tr")?.querySelector(".status-circle i")?.className).toContain("ti-info-circle");
  });

  it("draws the notification matrix in the shared box of a padded card", async () => {
    mockLoadedAccount();
    mockFetchNotificationPreferences.mockResolvedValue({ notification_types: [TYPE_A] });

    renderWithToast(<AccountPage activeTab="notifications" />);

    await screen.findByRole("switch", { name: `${TYPE_A.label} - Email` });
    const box = document.querySelector(".item-table.notifications-matrix");
    expect(box?.querySelector(":scope > .attendees-table-wrap > table.table.notifications-type-matrix")).toBeTruthy();
    expect(box?.closest(".at-card__body")).toBeTruthy();
  });

  it("falls back to a generic description for a type not in the known description map", async () => {
    const TYPE_UNMAPPED = { ...TYPE_A, id: "some.future.type", label: "Some future alert type" };
    mockLoadedAccount();
    mockFetchNotificationPreferences.mockResolvedValue({ notification_types: [TYPE_UNMAPPED] });

    renderWithToast(<AccountPage activeTab="notifications" />);

    await screen.findByText(TYPE_UNMAPPED.label);
    expect(screen.getByText("Alerts admin staff when this event occurs.")).toBeTruthy();
  });

  it("saves a toggle immediately and reflects the server's response", async () => {
    mockLoadedAccount();
    mockFetchNotificationPreferences.mockResolvedValue({ notification_types: [TYPE_A] });
    mockPatchNotificationPreference.mockResolvedValue({
      notification_types: [{ ...TYPE_A, channels: { email: false, in_app: true } }],
    });

    renderWithToast(<AccountPage activeTab="notifications" />);
    await screen.findByText(TYPE_A.label);

    fireEvent.click(screen.getByRole("switch", { name: `${TYPE_A.label} - Email` }));

    // The actual PATCH is queued onto a shared chain (fired on the next microtask, not
    // synchronously in the click handler) so overlapping saves can never resolve out of order -
    // await it instead of asserting the call happened within the same tick as the click.
    await waitFor(() => {
      expect(mockPatchNotificationPreference).toHaveBeenCalledWith({
        notification_type: TYPE_A.id,
        channel: "email",
        enabled: false,
      });
    });
    await waitFor(() => {
      expect((screen.getByRole("switch", { name: `${TYPE_A.label} - Email` }) as HTMLInputElement).checked).toBe(
        false,
      );
    });
  });

  it("queues a second toggle behind a still-pending first one, instead of firing both at once", async () => {
    const TYPE_B = {
      ...TYPE_A,
      id: "auth.mfa.break_glass",
      label: "MFA break-glass used",
    };
    mockLoadedAccount();
    mockFetchNotificationPreferences.mockResolvedValue({ notification_types: [TYPE_A, TYPE_B] });

    let resolveFirst: (value: { notification_types: typeof TYPE_A[] }) => void = () => {};
    const firstCall = new Promise<{ notification_types: typeof TYPE_A[] }>((resolve) => {
      resolveFirst = resolve;
    });
    mockPatchNotificationPreference.mockImplementationOnce(() => firstCall);

    renderWithToast(<AccountPage activeTab="notifications" />);
    await screen.findByText(TYPE_A.label);

    fireEvent.click(screen.getByRole("switch", { name: `${TYPE_A.label} - Email` }));
    await waitFor(() => expect(mockPatchNotificationPreference).toHaveBeenCalledTimes(1));

    mockPatchNotificationPreference.mockResolvedValueOnce({
      notification_types: [
        { ...TYPE_A, channels: { email: false, in_app: true } },
        { ...TYPE_B, channels: { email: false, in_app: true } },
      ],
    });
    fireEvent.click(screen.getByRole("switch", { name: `${TYPE_B.label} - Email` }));

    // The second click's own network call must stay queued - not fired concurrently - while the
    // first one is still pending (bot review finding: two responses racing let an older one's
    // full-grid snapshot land after, and overwrite, a newer choice).
    await act(async () => {});
    expect(mockPatchNotificationPreference).toHaveBeenCalledTimes(1);

    resolveFirst({ notification_types: [{ ...TYPE_A, channels: { email: false, in_app: true } }, TYPE_B] });

    await waitFor(() => expect(mockPatchNotificationPreference).toHaveBeenCalledTimes(2));
    await waitFor(() => {
      expect((screen.getByRole("switch", { name: `${TYPE_B.label} - Email` }) as HTMLInputElement).checked).toBe(
        false,
      );
    });
  });

  it("reverts the toggle and shows a toast when the save fails", async () => {
    mockLoadedAccount();
    mockFetchNotificationPreferences.mockResolvedValue({ notification_types: [TYPE_A] });
    mockPatchNotificationPreference.mockRejectedValue(new Error("network down"));

    renderWithToast(<AccountPage activeTab="notifications" />);
    await screen.findByText(TYPE_A.label);

    fireEvent.click(screen.getByRole("switch", { name: `${TYPE_A.label} - Email` }));

    await waitFor(() => {
      expect(screen.getByText("Failed to update notification preference.")).toBeTruthy();
    });
    expect((screen.getByRole("switch", { name: `${TYPE_A.label} - Email` }) as HTMLInputElement).checked).toBe(
      true,
    );
  });

  it("shows a retry action when the initial load fails", async () => {
    mockLoadedAccount();
    mockFetchNotificationPreferences.mockRejectedValueOnce(new Error("boom"));

    renderWithToast(<AccountPage activeTab="notifications" />);
    expect(await screen.findByText("Could not load notification preferences.")).toBeTruthy();
    expect(screen.getByText("Could not load notification preferences.").closest("[role='alert']")).not.toBeNull();

    mockFetchNotificationPreferences.mockResolvedValue({ notification_types: [TYPE_A] });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText(TYPE_A.label)).toBeTruthy();
  });
});

describe("AccountPage on the loading standard", () => {
  const HOLD = "at-loading-hold";
  const accountLoader = () => document.querySelector('[aria-label="Loading account"]') as HTMLElement | null;
  const slowRequest = (signals: AbortSignal[]) =>
    ((...args: unknown[]) => {
      const signal = args.find((arg): arg is AbortSignal => arg instanceof AbortSignal);
      if (signal) signals.push(signal);
      return new Promise((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(new DOMException("The operation was aborted.", "AbortError")));
      });
    }) as never;

  const advance = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });

  afterEach(() => {
    // Whatever a test here left behind must not answer the next test's first call.
    mockFetchAccount.mockReset();
    mockFetchSessions.mockReset();
    mockFetchBackupCodesStatus.mockReset();
    mockFetchNotificationPreferences.mockReset().mockResolvedValue({ notification_types: [] });
    mockPatchProfile.mockReset();
  });

  describe("the first load", () => {
    it("holds the space, draws the loader after 200ms, keeps it for 400ms, and says so after 8 seconds", async () => {
      let answer!: (account: AccountDto) => void;
      mockFetchAccount.mockReturnValue(new Promise((resolve) => (answer = resolve)));
      mockFetchSessions.mockResolvedValue({ sessions: [] });
      vi.useFakeTimers();
      renderWithToast(<AccountPage />);

      expect(accountLoader()?.closest(".at-card")?.className).toContain(HOLD);
      await advance(199);
      expect(accountLoader()?.closest(".at-card")?.className).toContain(HOLD);
      await advance(1);
      expect(accountLoader()?.closest(".at-card")?.className).not.toContain(HOLD);
      expect(screen.queryByText("Taking longer than usual. Check your connection.")).toBeNull();

      // The answer comes 50ms after the loader was drawn: it stays until 400ms have passed.
      await advance(50);
      await act(async () => {
        answer(baseAccount);
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(accountLoader()).not.toBeNull();
      await advance(349);
      expect(accountLoader()).not.toBeNull();
      await advance(1);
      expect(accountLoader()).toBeNull();
      expect(screen.getByLabelText("Display name")).toBeTruthy();
    });

    it("draws the shape of the profile form (a label, a control and a hint per field, and the Save button) instead of a spinner or the logo", async () => {
      mockFetchAccount.mockReturnValue(new Promise(() => {}));
      mockFetchSessions.mockResolvedValue({ sessions: [] });
      vi.useFakeTimers();
      renderWithToast(<AccountPage />);
      await advance(200);

      const region = accountLoader()!;
      // Laid out by the form's own grid, so the real form replaces it without moving anything.
      expect(region.classList.contains("account-profile-editable")).toBe(true);
      expect(region.querySelectorAll(".at-field")).toHaveLength(8);
      const heights = [...region.querySelectorAll<HTMLElement>(".at-field > .at-skeleton")].map((el) => el.style.height);
      expect(heights).toEqual(Array.from({ length: 8 }, () => ["14px", "36px", "12px"]).flat());
      expect(region.closest(".at-card")?.querySelector(".mail-transport-footer .at-skeleton")).not.toBeNull();
      expect(document.querySelector(".at-loader, .at-spinner")).toBeNull();
    });

    describe("the placeholder follows the tab the page was opened on, so nothing below it jumps", () => {
      const opened = async (tab: "password" | "sessions" | "notifications") => {
        mockFetchAccount.mockReturnValue(new Promise(() => {}));
        mockFetchSessions.mockResolvedValue({ sessions: [] });
        vi.useFakeTimers();
        renderWithToast(<AccountPage activeTab={tab} />);
      };
      const titles = () => [...document.querySelectorAll(".at-card__title")].map((el) => el.textContent);

      it("Password: the two cards of the tab (the password form and the two-factor methods), held for 200ms as one", async () => {
        await opened("password");
        const region = accountLoader()!;
        expect(region.classList.contains("account-security-grid")).toBe(true);
        expect(region.className).toContain(HOLD);
        expect(titles()).toEqual(["Password", "Two-factor authentication"]);
        // The form: an explanation and three fields; the methods: three rows.
        expect(region.querySelectorAll(".at-field")).toHaveLength(3);
        expect(region.querySelectorAll(".at-card")[1]?.querySelectorAll(".at-skeleton")).toHaveLength(3);
        await advance(200);
        expect(region.className).not.toContain(HOLD);
      });

      it("Sessions: the Active sessions card with rows, and no Profile card", async () => {
        await opened("sessions");
        expect(titles()).toEqual(["Active sessions"]);
        expect(accountLoader()?.closest(".at-card")?.className).toContain(HOLD);
        expect([...accountLoader()!.querySelectorAll<HTMLElement>(":scope > .at-skeleton")].map((bar) => bar.style.height)).toEqual(["44px", "44px", "44px"]);
        await advance(200);
        expect(accountLoader()?.closest(".at-card")?.className).not.toContain(HOLD);
      });

      it("Notifications: the Notifications card with its own explanation (not data) and rows", async () => {
        await opened("notifications");
        expect(titles()).toEqual(["Notifications"]);
        expect(screen.getByText(/Choose which of your enabled security alert types/)).toBeTruthy();
        expect([...accountLoader()!.querySelectorAll<HTMLElement>(":scope > .at-skeleton")].map((bar) => bar.style.height)).toEqual(["56px", "56px", "56px", "56px"]);
        expect(accountLoader()?.closest(".at-card")?.className).toContain(HOLD);
      });

      it("says it is taking longer than usual in the placeholder of every tab", async () => {
        await opened("password");
        await advance(8000);
        const message = screen.getByText("Taking longer than usual. Check your connection.");
        expect(message.closest('[aria-label="Loading account"]')).toBe(accountLoader());
        // On the Password tab the line sits on the page background, where muted grey is under 4.5:1.
        expect(message.style.color).toBe("var(--text-secondary)");
      });
    });

    it("the sessions wait starts only when its card can render: an answer that came while the account placeholder was still held is shown at once", async () => {
      let answerAccount!: (account: AccountDto) => void;
      let answerSessions!: (value: { sessions: SessionListDto[] }) => void;
      mockFetchAccount.mockReturnValue(new Promise((resolve) => (answerAccount = resolve)));
      mockFetchSessions.mockReturnValue(new Promise((resolve) => (answerSessions = resolve)));
      vi.useFakeTimers();
      renderWithToast(<AccountPage activeTab="sessions" />);

      await advance(250); // the account placeholder was drawn at 200ms
      await act(async () => answerAccount(baseAccount)); // answered at 250ms, but the placeholder stays until 600ms
      await advance(250);
      // 500ms: counted from the answer, the sessions placeholder would have been drawn at 450ms and held for 400ms.
      await act(async () => answerSessions({ sessions: [] }));
      await advance(0);

      await advance(110); // 610ms: the account placeholder is gone and the card can render
      expect(screen.queryByLabelText("Loading sessions")).toBeNull();
      expect(screen.getByText("No active sessions.")).toBeTruthy();
    });

    it("the notifications wait starts only when its card can render, too", async () => {
      let answerAccount!: (account: AccountDto) => void;
      let answerPrefs!: (value: { notification_types: never[] }) => void;
      mockFetchAccount.mockReturnValue(new Promise((resolve) => (answerAccount = resolve)));
      mockFetchSessions.mockResolvedValue({ sessions: [] });
      mockFetchNotificationPreferences.mockReturnValue(new Promise((resolve) => (answerPrefs = resolve)));
      vi.useFakeTimers();
      renderWithToast(<AccountPage activeTab="notifications" />);

      await advance(250);
      await act(async () => answerAccount(baseAccount));
      await advance(250);
      await act(async () => answerPrefs({ notification_types: [] }));
      await advance(0);

      await advance(110); // 610ms: the account placeholder is gone and the card can render
      expect(screen.queryByLabelText("Loading notification preferences")).toBeNull();
      expect(screen.queryByLabelText("Loading account")).toBeNull();
    });

    it("puts the 8 second message inside the region, so it is announced and takes a full row of the grid", async () => {
      mockFetchAccount.mockReturnValue(new Promise(() => {}));
      mockFetchSessions.mockResolvedValue({ sessions: [] });
      vi.useFakeTimers();
      renderWithToast(<AccountPage />);
      await advance(8000);
      const message = screen.getByText("Taking longer than usual. Check your connection.");
      expect(message.closest('[aria-label="Loading account"]')).toBe(accountLoader());
      expect(message.style.gridColumn).toBe("1 / -1");
    });

    it("says it is taking longer than usual after 8 seconds", async () => {
      mockFetchAccount.mockReturnValue(new Promise(() => {}));
      mockFetchSessions.mockResolvedValue({ sessions: [] });
      vi.useFakeTimers();
      renderWithToast(<AccountPage />);
      await advance(7999);
      expect(screen.queryByText("Taking longer than usual. Check your connection.")).toBeNull();
      await advance(1);
      expect(screen.getByText("Taking longer than usual. Check your connection.")).toBeTruthy();
    });

    it("gives up after 30 seconds with an error and Retry, and a retry gets its own 30 seconds", async () => {
      const signals: AbortSignal[] = [];
      mockFetchAccount.mockImplementation(slowRequest(signals));
      mockFetchSessions.mockResolvedValue({ sessions: [] });
      vi.useFakeTimers();
      renderWithToast(<AccountPage />);

      await advance(29_999);
      expect(screen.queryByText("Could not load account")).toBeNull();
      await advance(1);
      await advance(600);
      expect(screen.getByText("Could not load account")).toBeTruthy();
      expect(screen.getByText("The server did not answer in time. Check your connection and try again.")).toBeTruthy();
      expect(signals[0]?.aborted).toBe(true);

      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      expect(signals).toHaveLength(2);
      expect(signals[1]?.aborted).toBe(false);
      await advance(29_999);
      expect(signals[1]?.aborted).toBe(false);
    });

    it("sessions: a request that never answers ends in the error with Retry, not a loader for good", async () => {
      const signals: AbortSignal[] = [];
      mockFetchAccount.mockResolvedValue(baseAccount);
      mockFetchSessions.mockImplementation(slowRequest(signals));
      vi.useFakeTimers();
      renderWithToast(<AccountPage activeTab="sessions" />);
      await advance(30_000);
      await advance(600);
      expect(screen.getByText("The server did not answer in time. Check your connection and try again.")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    });

    it("notifications: a request that never answers ends in the error with Retry", async () => {
      const signals: AbortSignal[] = [];
      mockFetchAccount.mockResolvedValue(baseAccount);
      mockFetchSessions.mockResolvedValue({ sessions: [] });
      mockFetchNotificationPreferences.mockImplementation(slowRequest(signals));
      vi.useFakeTimers();
      renderWithToast(<AccountPage activeTab="notifications" />);
      await advance(30_000);
      await advance(600);
      expect(screen.getAllByText("The server did not answer in time. Check your connection and try again.").length).toBeGreaterThan(0);
    });

    it("backup codes: a placeholder while the count is on its way, and 'unavailable' when it never comes", async () => {
      const signals: AbortSignal[] = [];
      mockFetchAccount.mockResolvedValue(totpEnrolledAccount);
      mockFetchSessions.mockResolvedValue({ sessions: [] });
      mockFetchBackupCodesStatus.mockImplementation(slowRequest(signals));
      vi.useFakeTimers();
      renderWithToast(<AccountPage activeTab="password" />);
      // Let the account answer be committed first: inside one act, a single long advance would run the
      // loader's 200ms timer before React had rendered the answer that ends the wait.
      await advance(0);
      await advance(1000);
      expect(within(backupCodesRow()).queryByText("Loading…")).toBeNull();
      expect(backupCodesRow().querySelector(".at-skeleton")).not.toBeNull();
      expect(within(backupCodesRow()).queryByText("Status unavailable")).toBeNull();

      await advance(30_000);
      expect(within(backupCodesRow()).getByText("Status unavailable")).toBeTruthy();
      expect(backupCodesRow().querySelector(".at-skeleton")).toBeNull();
    });
  });

  describe("a refresh after saving", () => {
    function slowSecondAccountFetch() {
      let answerRefresh!: (account: AccountDto) => void;
      let failRefresh!: (error: Error) => void;
      mockFetchAccount
        .mockResolvedValueOnce(baseAccount)
        .mockReturnValueOnce(new Promise((resolve, reject) => { answerRefresh = resolve; failRefresh = reject; }));
      return { answerRefresh: (a: AccountDto) => answerRefresh(a), failRefresh: (e: Error) => failRefresh(e) };
    }

    async function saveNewDisplayName() {
      renderWithToast(<AccountPage />);
      const name = (await screen.findByLabelText("Display name")) as HTMLInputElement;
      fireEvent.change(name, { target: { value: "Renamed Admin" } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(mockPatchProfile).toHaveBeenCalled());
    }

    it("keeps the page, and whatever is open on it, instead of replacing it with a loader", async () => {
      mockFetchSessions.mockResolvedValue({ sessions: [] });
      const refresh = slowSecondAccountFetch();
      mockPatchProfile.mockResolvedValue({ ...baseAccount, display_name: "Renamed Admin" } as never);

      await saveNewDisplayName();
      // The refresh is still on its way: nothing was unmounted.
      await waitFor(() => expect(mockFetchAccount).toHaveBeenCalledTimes(2));
      expect(screen.getByLabelText("Display name")).toBeTruthy();
      expect(accountLoader()).toBeNull();
      expect((screen.getByLabelText("Display name") as HTMLInputElement).value).toBe("Renamed Admin");

      await act(async () => refresh.answerRefresh({ ...baseAccount, display_name: "Renamed Admin" }));
      expect(screen.getByLabelText("Display name")).toBeTruthy();
    });

    it("keeps the Save button in place while it saves, marked busy instead of swapping its text", async () => {
      mockFetchSessions.mockResolvedValue({ sessions: [] });
      const refresh = slowSecondAccountFetch();
      mockPatchProfile.mockResolvedValue({ ...baseAccount, display_name: "Renamed Admin" } as never);

      await saveNewDisplayName();
      const save = screen.getByRole("button", { name: "Save" });
      expect(save.getAttribute("aria-busy")).toBe("true");
      expect(save.getAttribute("aria-disabled")).toBe("true");

      await act(async () => refresh.answerRefresh({ ...baseAccount, display_name: "Renamed Admin" }));
      await waitFor(() => expect(screen.getByRole("button", { name: "Save" }).getAttribute("aria-busy")).toBeNull());
    });

    it("keeps the page when the refresh itself fails, and says so in the page with a Retry, instead of replacing it with an error", async () => {
      mockFetchSessions.mockResolvedValue({ sessions: [] });
      const refresh = slowSecondAccountFetch();
      mockPatchProfile.mockResolvedValue({ ...baseAccount, display_name: "Renamed Admin" } as never);

      await saveNewDisplayName();
      await waitFor(() => expect(mockFetchAccount).toHaveBeenCalledTimes(2));
      await act(async () => refresh.failRefresh(new Error("network down")));

      // Not a toast that is gone in seconds: what the page shows may be older than what was saved.
      const notice = await screen.findByText(/Could not refresh this page, so it may show older details/);
      expect(notice.closest('[role="alert"]')).not.toBeNull();
      expect(screen.getByLabelText("Display name")).toBeTruthy();
      expect(screen.queryByText("Could not load account")).toBeNull();
      expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    });

    it("Retry in that notice asks again in place, busy meanwhile, and the notice goes when it works", async () => {
      mockFetchSessions.mockResolvedValue({ sessions: [] });
      let answerRetry!: (account: AccountDto) => void;
      mockFetchAccount
        .mockResolvedValueOnce(baseAccount)
        .mockRejectedValueOnce(new Error("network down"))
        .mockReturnValueOnce(new Promise((resolve) => (answerRetry = resolve)));
      mockPatchProfile.mockResolvedValue({ ...baseAccount, display_name: "Renamed Admin" } as never);

      await saveNewDisplayName();
      await screen.findByText(/Could not refresh this page/);

      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      await waitFor(() => expect(screen.getByRole("button", { name: "Retry" }).getAttribute("aria-busy")).toBe("true"));
      expect(screen.getByText(/Could not refresh this page/)).toBeTruthy();
      expect(accountLoader()).toBeNull();

      await act(async () => answerRetry({ ...baseAccount, display_name: "Renamed Admin" }));
      await waitFor(() => expect(screen.queryByText(/Could not refresh this page/)).toBeNull());
      expect(screen.getByLabelText("Display name")).toBeTruthy();
    });

    it("a Retry that fails again at once still shows that it ran: busy for at least 400ms, and the warning is announced again", async () => {
      mockFetchSessions.mockResolvedValue({ sessions: [] });
      mockFetchAccount
        .mockResolvedValueOnce(baseAccount)
        .mockRejectedValueOnce(new Error("network down"))
        .mockRejectedValueOnce(new Error("network down"));
      mockPatchProfile.mockResolvedValue({ ...baseAccount, display_name: "Renamed Admin" } as never);

      await saveNewDisplayName();
      const before = await screen.findByText(/Could not refresh this page/);

      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      await waitFor(() => expect(mockFetchAccount).toHaveBeenCalledTimes(3));
      // The request has failed already (microtasks), and the button is still busy: the hold is 400ms from the click.
      await act(async () => {});
      expect(screen.getByRole("button", { name: "Retry" }).getAttribute("aria-busy")).toBe("true");

      await waitFor(() => expect(screen.getByRole("button", { name: "Retry" }).getAttribute("aria-busy")).toBeNull(), { timeout: 2000 });
      // The same text again, but a new element: that is what makes the live region read it out once more.
      const after = screen.getByText(/Could not refresh this page/);
      expect(after).not.toBe(before);
    });

    it("a saved profile stays saved when the refresh that follows fails: Save does not light up again for what was just saved", async () => {
      mockFetchSessions.mockResolvedValue({ sessions: [] });
      const refresh = slowSecondAccountFetch();
      mockPatchProfile.mockResolvedValue({ ...baseAccount, display_name: "Renamed Admin" } as never);

      await saveNewDisplayName();
      await waitFor(() => expect(mockFetchAccount).toHaveBeenCalledTimes(2));
      await act(async () => refresh.failRefresh(new Error("network down")));
      await screen.findByText(/Could not refresh this page/);

      await waitFor(() => expect(screen.getByRole("button", { name: "Save" }).getAttribute("aria-busy")).toBeNull());
      // The saved values are the baseline, though the page still holds the older account.
      expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    });

    /**
     * Two refreshes of the account at once. The cards that show the account swallow every click while one is
     * on its way, so the only way to start a second is from a dialog, which lives outside them: the "Forget all
     * trusted devices" dialog is opened first, then a profile Save starts the first refresh, then the dialog's
     * action starts the second.
     */
    async function overlappingRefreshes() {
      mockFetchSessions.mockResolvedValue({ sessions: [] });
      const answers = {} as {
        answerFirst: (account: AccountDto) => void;
        failFirst: (error: Error) => void;
        answerSecond: (account: AccountDto) => void;
      };
      mockFetchAccount
        .mockResolvedValueOnce({ ...totpEnrolledAccount, trusted_devices_count: 3 })
        .mockReturnValueOnce(new Promise((resolve, reject) => { answers.answerFirst = resolve; answers.failFirst = reject; }))
        .mockReturnValueOnce(new Promise((resolve) => (answers.answerSecond = resolve)));
      mockPatchProfile.mockResolvedValue({ ...totpEnrolledAccount, display_name: "Renamed Admin" } as never);
      mockForgetAllTrustedDevices.mockResolvedValue({ devices_revoked: 0 });

      renderWithToast(<AccountPage />);
      const name = (await screen.findByLabelText("Display name")) as HTMLInputElement;
      fireEvent.click(await screen.findByRole("button", { name: "Two-factor authentication options", hidden: true }));
      fireEvent.click(await screen.findByRole("menuitem", { name: /^Forget all trusted devices/, hidden: true }));
      const dialog = await screen.findByRole("dialog", { name: "Forget all trusted devices" });

      fireEvent.change(name, { target: { value: "Renamed Admin" } });
      fireEvent.click(screen.getByRole("button", { name: "Save", hidden: true }));
      await waitFor(() => expect(mockFetchAccount).toHaveBeenCalledTimes(2));
      fireEvent.click(within(dialog).getByRole("button", { name: "Forget devices" }));
      await waitFor(() => expect(mockFetchAccount).toHaveBeenCalledTimes(3));
      return answers;
    }

    it("an older answer never replaces a newer one: two refreshes that resolve out of order leave the newest snapshot", async () => {
      const answers = await overlappingRefreshes();

      await act(async () => answers.answerSecond({ ...totpEnrolledAccount, email: "new@example.com" }));
      await act(async () => answers.answerFirst({ ...totpEnrolledAccount, email: "old@example.com" }));
      expect((screen.getByLabelText("Email") as HTMLInputElement).value).toBe("new@example.com");
    });

    it("an older refresh that fails after a newer one worked does not put the warning back", async () => {
      const answers = await overlappingRefreshes();

      await act(async () => answers.answerSecond({ ...totpEnrolledAccount, email: "new@example.com" }));
      await act(async () => answers.failFirst(new Error("network down")));
      // The newest snapshot is on screen and current: nothing says it may be out of date.
      expect(screen.queryByText(/Could not refresh this page/)).toBeNull();
      expect((screen.getByLabelText("Email") as HTMLInputElement).value).toBe("new@example.com");
    });

    it("an older answer that arrives first leaves the cards blocked until the newest one is in", async () => {
      const answers = await overlappingRefreshes();
      mockPatchPassword.mockResolvedValue({ sessions_revoked: 0 });
      const busy = () => document.querySelectorAll(".at-card.refetch-card--busy");

      await act(async () => answers.answerFirst({ ...totpEnrolledAccount, email: "old@example.com" }));
      // The newest refresh is still on its way: Profile, Password and Two-factor stay blocked.
      expect(busy()).toHaveLength(3);
      fillPasswordForm();
      fireEvent.click(screen.getByRole("button", { name: "Change password", hidden: true }));
      expect(mockPatchPassword).not.toHaveBeenCalled();

      await act(async () => answers.answerSecond({ ...totpEnrolledAccount, email: "new@example.com" }));
      await waitFor(() => expect(busy()).toHaveLength(0));
    });

    it("while the account is refreshed no other action in its cards can be started, by a click or by the key press that makes one, though the cards are not inert", async () => {
      mockFetchSessions.mockResolvedValue({ sessions: [] });
      const refresh = slowSecondAccountFetch();
      mockFetchAccount.mockResolvedValue(baseAccount); // any refresh after the two above
      mockPatchProfile.mockResolvedValue({ ...baseAccount, display_name: "Renamed Admin" } as never);
      mockPatchPassword.mockResolvedValue({ sessions_revoked: 0 });

      await saveNewDisplayName();
      await waitFor(() => expect(mockFetchAccount).toHaveBeenCalledTimes(2));
      fillPasswordForm();
      const change = screen.getByRole("button", { name: "Change password", hidden: true });
      const form = document.querySelector("form.account-password-form") as HTMLFormElement;

      // Pressing Enter or Space on a button makes a click, and Enter in a field submits the form: both are swallowed.
      fireEvent.click(change);
      fireEvent.submit(form);
      expect(mockPatchPassword).not.toHaveBeenCalled();
      // Not inert, so the button that was pressed keeps keyboard focus, and typing still works.
      expect(change.closest(".at-card")?.hasAttribute("inert")).toBe(false);
      fireEvent.change(screen.getByLabelText("Current password"), { target: { value: "typed meanwhile" } });
      expect((screen.getByLabelText("Current password") as HTMLInputElement).value).toBe("typed meanwhile");

      await act(async () => refresh.answerRefresh({ ...baseAccount, display_name: "Renamed Admin" }));
      await waitFor(() => expect(document.querySelectorAll(".at-card.refetch-card--busy")).toHaveLength(0));
      fireEvent.click(screen.getByRole("button", { name: "Change password", hidden: true }));
      await waitFor(() => expect(mockPatchPassword).toHaveBeenCalledTimes(1));
    });

    it("tells a screen reader that the account is being refreshed and that actions are paused, once the wait is noticeable", async () => {
      mockFetchSessions.mockResolvedValue({ sessions: [] });
      const refresh = slowSecondAccountFetch();
      mockPatchProfile.mockResolvedValue({ ...baseAccount, display_name: "Renamed Admin" } as never);

      await saveNewDisplayName();
      expect(await screen.findByText("Refreshing your account. Actions are paused until it finishes.")).toBeTruthy();
      await act(async () => refresh.answerRefresh({ ...baseAccount, display_name: "Renamed Admin" }));
      await waitFor(() => expect(screen.queryByText(/Refreshing your account/)).toBeNull());
    });

    it("the refresh warning does not appear with a busy Retry, nor announce itself twice, when the refresh itself is what failed", async () => {
      mockFetchSessions.mockResolvedValue({ sessions: [] });
      const refresh = slowSecondAccountFetch();
      mockPatchProfile.mockResolvedValue({ ...baseAccount, display_name: "Renamed Admin" } as never);

      await saveNewDisplayName();
      await waitFor(() => expect(mockFetchAccount).toHaveBeenCalledTimes(2));
      // The refresh runs for a moment before it fails (a request that fails in the same tick would not show this).
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
      });
      await act(async () => refresh.failRefresh(new Error("network down")));
      const message = await screen.findByText(/Could not refresh this page/);
      expect(screen.getByRole("button", { name: "Retry" }).getAttribute("aria-busy")).toBeNull();
      // Nobody pressed Retry: the message stays the same element (a new one is what a live region reads out again).
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(screen.getByText(/Could not refresh this page/)).toBe(message);
      expect(screen.getByRole("button", { name: "Retry" }).getAttribute("aria-busy")).toBeNull();
    });

    describe("the profile form after a refresh", () => {
      async function forgetDevicesRefresh(freshName: string, typed?: string) {
        mockFetchAccount
          .mockResolvedValueOnce({ ...totpEnrolledAccount, display_name: "Admin", trusted_devices_count: 3 })
          .mockResolvedValueOnce({ ...totpEnrolledAccount, display_name: freshName, trusted_devices_count: 0 });
        mockFetchSessions.mockResolvedValue({ sessions: [] });
        mockForgetAllTrustedDevices.mockResolvedValueOnce({ devices_revoked: 3 });

        renderWithToast(<AccountPage activeTab="password" />);
        const name = (await screen.findByLabelText("Display name")) as HTMLInputElement;
        if (typed !== undefined) fireEvent.change(name, { target: { value: typed } });
        fireEvent.click(await screen.findByRole("button", { name: "Two-factor authentication options" }));
        fireEvent.click(await screen.findByRole("menuitem", { name: /^Forget all trusted devices/ }));
        const dialog = await screen.findByRole("dialog", { name: "Forget all trusted devices" });
        fireEvent.click(within(dialog).getByRole("button", { name: "Forget devices" }));
        await waitFor(() => expect(mockFetchAccount).toHaveBeenCalledTimes(2));
        await waitFor(() => expect(document.querySelectorAll(".at-card.refetch-card--busy")).toHaveLength(0));
        return name;
      }
      const save = () => screen.getByRole("button", { name: "Save", hidden: true }) as HTMLButtonElement;

      it("takes the new value of a field nobody has touched, so a change made elsewhere does not light Save up with the old one", async () => {
        const name = await forgetDevicesRefresh("Changed elsewhere");
        expect(name.value).toBe("Changed elsewhere");
        expect(save().disabled).toBe(true);
      });

      it("keeps what was typed into a field, and Save compares it with the newest account", async () => {
        const name = await forgetDevicesRefresh("Changed elsewhere", "Typed meanwhile");
        expect(name.value).toBe("Typed meanwhile");
        expect(save().disabled).toBe(false);
      });
    });

    it("sessions: an older list that arrives last never replaces a newer one, and the password change refreshes the sessions at once, not after the account", async () => {
      const { currentSession, otherSession } = makeCurrentAndOtherSessions();
      mockFetchAccount.mockResolvedValueOnce(baseAccount).mockReturnValue(new Promise(() => {})); // the refresh after the password change never answers
      let answerOlder!: (value: { sessions: SessionListDto[] }) => void;
      let answerNewer!: (value: { sessions: SessionListDto[] }) => void;
      mockFetchSessions
        .mockResolvedValueOnce({ sessions: [currentSession, otherSession] })
        .mockReturnValueOnce(new Promise((resolve) => (answerOlder = resolve)))
        .mockReturnValueOnce(new Promise((resolve) => (answerNewer = resolve)));
      mockPatchPassword.mockResolvedValue({ sessions_revoked: 1 });
      mockDeleteSession.mockResolvedValue(undefined);

      renderWithToast(<AccountPage activeTab="sessions" />);
      await waitFor(() => expect(screen.getByRole("button", { name: "Revoke all other sessions" })).toBeTruthy());
      fireEvent.click(screen.getByRole("button", { name: "Revoke all other sessions" }));
      const dialog = await screen.findByRole("dialog");

      fillPasswordForm();
      fireEvent.click(screen.getByRole("button", { name: "Change password", hidden: true }));
      // The account refresh is pending for good, and the sessions are already being refreshed (and blocked).
      await waitFor(() => expect(mockFetchSessions).toHaveBeenCalledTimes(2));
      const card = screen.getByText("Active sessions").closest(".at-card") as HTMLElement;
      await waitFor(() => expect(card.hasAttribute("inert")).toBe(true));

      fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));
      await waitFor(() => expect(mockFetchSessions).toHaveBeenCalledTimes(3));
      await act(async () => answerNewer({ sessions: [currentSession] }));
      await act(async () => answerOlder({ sessions: [currentSession, otherSession] }));
      expect(screen.queryByText("Other")).toBeNull();
    });

    it("while the account is refreshed its cards cannot be clicked, are marked busy, and are dimmed with a bar; none is inert, so the pressed button keeps keyboard focus", async () => {
      mockFetchSessions.mockResolvedValue({ sessions: [] });
      const refresh = slowSecondAccountFetch();
      mockPatchProfile.mockResolvedValue({ ...baseAccount, display_name: "Renamed Admin" } as never);

      await saveNewDisplayName();
      await waitFor(() => expect(mockFetchAccount).toHaveBeenCalledTimes(2));
      const refreshing = () => [...document.querySelectorAll<HTMLElement>(".at-card.refetch-card")];
      // Profile, Password and Two-factor: the cards that show the account. Not the sessions or notifications cards.
      await waitFor(() => expect(refreshing()).toHaveLength(3));
      expect(refreshing().every((card) => card.getAttribute("aria-busy") === "true")).toBe(true);
      expect(refreshing().some((card) => card.hasAttribute("inert"))).toBe(false);

      await waitFor(() => expect(refreshing().every((card) => card.className.includes("refetch-card--dim"))).toBe(true));
      expect(await screen.findAllByLabelText("Refreshing account")).toHaveLength(3);

      await act(async () => refresh.answerRefresh({ ...baseAccount, display_name: "Renamed Admin" }));
      await waitFor(() => expect(refreshing()).toHaveLength(0));
    });

    it("does not overwrite what is being typed into the profile form while the refresh is on its way", async () => {
      mockFetchSessions.mockResolvedValue({ sessions: [] });
      const refresh = slowSecondAccountFetch();
      mockPatchProfile.mockResolvedValue({ ...baseAccount, display_name: "Renamed Admin" } as never);

      await saveNewDisplayName();
      await waitFor(() => expect(mockFetchAccount).toHaveBeenCalledTimes(2));
      fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Typed meanwhile" } });

      await act(async () => refresh.answerRefresh({ ...baseAccount, display_name: "Renamed Admin" }));
      expect((screen.getByLabelText("Display name") as HTMLInputElement).value).toBe("Typed meanwhile");
    });

    it("sessions: Retry after a failed refresh keeps the error on screen, busy, instead of the stale list or a loader", async () => {
      const { currentSession, otherSession } = makeCurrentAndOtherSessions();
      mockFetchAccount.mockResolvedValue(baseAccount);
      let answerRetry!: (value: { sessions: SessionListDto[] }) => void;
      mockFetchSessions
        .mockResolvedValueOnce({ sessions: [currentSession, otherSession] })
        .mockRejectedValueOnce(new Error("network down"))
        .mockReturnValueOnce(new Promise((resolve) => (answerRetry = resolve)));
      mockDeleteSession.mockResolvedValue(undefined);
      vi.useFakeTimers();

      renderWithToast(<AccountPage activeTab="sessions" />);
      await advance(0);
      fireEvent.click(screen.getByRole("button", { name: "Revoke all other sessions" }));
      await advance(0);
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Revoke" }));
      await advance(0);
      await advance(0);
      expect(screen.getByText("Could not load sessions.")).toBeTruthy();
      // The older snapshot is still held, but nothing in the card acts on it: not the header action either.
      expect(screen.queryByRole("button", { name: "Revoke all other sessions" })).toBeNull();

      const retry = screen.getByRole("button", { name: "Retry" });
      retry.focus();
      fireEvent.click(retry);
      await advance(250);
      // The stale list (with the session just revoked) is not shown as current while it is asked for again, and no loader
      // takes the error's place: the same Retry stays, busy, with its focus.
      expect(screen.queryByText("Other")).toBeNull();
      expect(screen.queryByLabelText("Loading sessions")).toBeNull();
      expect(screen.queryByRole("button", { name: "Revoke all other sessions" })).toBeNull();
      expect(screen.getByText("Could not load sessions.")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Retry" })).toBe(retry);
      expect(retry.getAttribute("aria-busy")).toBe("true");
      expect(document.activeElement).toBe(retry);

      await act(async () => answerRetry({ sessions: [currentSession] }));
      await advance(500);
      expect(screen.queryByLabelText("Loading sessions")).toBeNull();
      expect(screen.queryByText("Could not load sessions.")).toBeNull();
      expect(screen.queryByText("No active sessions.")).toBeNull();
    });

    it("sessions: while the list is refreshed after a revoke nothing in the card can be used, and it is dimmed with a bar once the wait is noticeable", async () => {
      const { currentSession, otherSession } = makeCurrentAndOtherSessions();
      mockFetchAccount.mockResolvedValue(baseAccount);
      let answerRefresh!: (value: { sessions: SessionListDto[] }) => void;
      mockFetchSessions
        .mockResolvedValueOnce({ sessions: [currentSession, otherSession] })
        .mockReturnValueOnce(new Promise((resolve) => (answerRefresh = resolve)));
      mockDeleteSession.mockResolvedValue(undefined);

      renderWithToast(<AccountPage activeTab="sessions" />);
      await waitFor(() => expect(screen.getByRole("button", { name: "Revoke all other sessions" })).toBeTruthy());
      const card = () => screen.getByText("Active sessions").closest(".at-card") as HTMLElement;
      // Not refreshing: usable.
      expect(card().hasAttribute("inert")).toBe(false);
      expect(card().getAttribute("aria-busy")).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "Revoke all other sessions" }));
      fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Revoke" }));
      await waitFor(() => expect(mockFetchSessions).toHaveBeenCalledTimes(2));

      // At once: inert (no click and no key reaches the stale row's Revoke) and busy; the rows stay.
      await waitFor(() => expect(card().hasAttribute("inert")).toBe(true));
      expect(card().getAttribute("aria-busy")).toBe("true");
      expect(card().className).toContain("refetch-card");
      expect(screen.getByText("Other")).toBeTruthy();

      // Once the wait is noticeable (200ms, from useLoadingGate): dimmed, and the bar runs along the card.
      await waitFor(() => expect(card().className).toContain("refetch-card--dim"));
      expect(await screen.findByLabelText("Refreshing sessions")).toBeTruthy();

      await act(async () => answerRefresh({ sessions: [currentSession] }));
      await waitFor(() => expect(card().hasAttribute("inert")).toBe(false));
      expect(card().getAttribute("aria-busy")).toBeNull();
      // The box the bar is positioned in stays for as long as the bar does (a little after the answer), then goes.
      await waitFor(() => expect(card().className).not.toContain("refetch-card"));
    });

    it("sessions: the header action comes back with the list once a Retry has loaded it", async () => {
      const { currentSession, otherSession } = makeCurrentAndOtherSessions();
      mockFetchAccount.mockResolvedValue(baseAccount);
      mockFetchSessions
        .mockResolvedValueOnce({ sessions: [currentSession, otherSession] })
        .mockRejectedValueOnce(new Error("network down"))
        .mockResolvedValueOnce({ sessions: [currentSession, otherSession] });
      mockDeleteSession.mockResolvedValue(undefined);

      renderWithToast(<AccountPage activeTab="sessions" />);
      await waitFor(() => expect(screen.getByRole("button", { name: "Revoke all other sessions" })).toBeTruthy());
      fireEvent.click(screen.getByRole("button", { name: "Revoke all other sessions" }));
      fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Revoke" }));
      await screen.findByText("Could not load sessions.");
      expect(screen.queryByRole("button", { name: "Revoke all other sessions" })).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      expect(await screen.findByRole("button", { name: "Revoke all other sessions" })).toBeTruthy();
      expect(screen.getByText("Other")).toBeTruthy();
    });

    it("sessions: the list stays on screen while it is refreshed after a revoke", async () => {
      const { currentSession, otherSession } = makeCurrentAndOtherSessions();
      mockFetchAccount.mockResolvedValue(baseAccount);
      let answerRefresh!: (value: { sessions: SessionListDto[] }) => void;
      mockFetchSessions
        .mockResolvedValueOnce({ sessions: [currentSession, otherSession] })
        .mockReturnValueOnce(new Promise((resolve) => (answerRefresh = resolve)));
      mockDeleteSession.mockResolvedValue(undefined);

      renderWithToast(<AccountPage activeTab="sessions" />);
      await waitFor(() => expect(screen.getByRole("button", { name: "Revoke all other sessions" })).toBeTruthy());
      fireEvent.click(screen.getByRole("button", { name: "Revoke all other sessions" }));
      fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Revoke" }));
      await waitFor(() => expect(mockFetchSessions).toHaveBeenCalledTimes(2));

      // The refresh has not answered: the table is still there, and no loader took its place.
      expect(screen.getByText("Other")).toBeTruthy();
      expect(screen.queryByLabelText("Loading sessions")).toBeNull();

      await act(async () => answerRefresh({ sessions: [currentSession] }));
      await waitFor(() => expect(screen.queryByText("Other")).toBeNull());
    });
  });

  describe("more of the first load", () => {
    it("account: Retry after a failed first load keeps the error on screen, busy, with no loader, then shows the page", async () => {
      let answerRetry!: (account: AccountDto) => void;
      mockFetchAccount
        .mockRejectedValueOnce(new Error("network down"))
        .mockReturnValueOnce(new Promise((resolve) => (answerRetry = resolve)));
      mockFetchSessions.mockResolvedValue({ sessions: [] });
      vi.useFakeTimers();
      renderWithToast(<AccountPage />);
      await advance(0);
      await advance(600);
      expect(screen.getByText("Could not load account")).toBeTruthy();

      const retry = screen.getByRole("button", { name: "Retry" });
      retry.focus();
      fireEvent.click(retry);
      await advance(250);
      // A Retry is not a first load: no loader takes the error's place, and the same Retry stays, busy, with the focus.
      expect(accountLoader()).toBeNull();
      expect(screen.getByText("Could not load account")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Retry" })).toBe(retry);
      expect(retry.getAttribute("aria-busy")).toBe("true");
      expect(document.activeElement).toBe(retry);

      await act(async () => answerRetry(baseAccount));
      await advance(500);
      expect(accountLoader()).toBeNull();
      expect(screen.queryByText("Could not load account")).toBeNull();
      expect(screen.getByLabelText("Display name")).toBeTruthy();
    });

    it("notifications: the loader holds its space, is drawn after 200ms, and says so after 8 seconds", async () => {
      mockFetchAccount.mockResolvedValue(baseAccount);
      mockFetchSessions.mockResolvedValue({ sessions: [] });
      mockFetchNotificationPreferences.mockReturnValue(new Promise(() => {}));
      vi.useFakeTimers();
      renderWithToast(<AccountPage activeTab="notifications" />);
      await advance(0);
      const loader = () => screen.getByLabelText("Loading notification preferences");
      expect(loader().className).toContain(HOLD);
      await advance(200);
      expect(loader().className).not.toContain(HOLD);
      await advance(7800);
      expect(screen.getByText("Taking longer than usual. Check your connection.")).toBeTruthy();
    });

    it("sessions and notifications draw rows, one bar per row, not a spinner or the logo", async () => {
      mockFetchAccount.mockResolvedValue(baseAccount);
      mockFetchSessions.mockReturnValue(new Promise(() => {}));
      mockFetchNotificationPreferences.mockReturnValue(new Promise(() => {}));
      vi.useFakeTimers();
      const sessions = renderWithToast(<AccountPage activeTab="sessions" />);
      await advance(0); // the account answers and the cards appear before their own 200ms start
      await advance(200);
      const rows = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>(":scope > .at-skeleton")].map((bar) => bar.style.height);
      expect(rows(screen.getByLabelText("Loading sessions"))).toEqual(["44px", "44px", "44px"]);
      expect(screen.getByLabelText("Loading sessions").classList.contains("at-skeleton-stack")).toBe(true);
      sessions.unmount();

      renderWithToast(<AccountPage activeTab="notifications" />);
      await advance(0);
      await advance(200);
      expect(rows(screen.getByLabelText("Loading notification preferences"))).toEqual(["56px", "56px", "56px", "56px"]);
      expect(document.querySelector(".at-loader, .at-spinner")).toBeNull();
    });

    it("sessions: the loader says so after 8 seconds too", async () => {
      mockFetchAccount.mockResolvedValue(baseAccount);
      mockFetchSessions.mockReturnValue(new Promise(() => {}));
      vi.useFakeTimers();
      renderWithToast(<AccountPage activeTab="sessions" />);
      await advance(0);
      await advance(7999);
      expect(screen.queryByText("Taking longer than usual. Check your connection.")).toBeNull();
      await advance(1);
      expect(screen.getByText("Taking longer than usual. Check your connection.")).toBeTruthy();
    });

    it("leaving the page abandons the requests quietly and leaves no timer behind", async () => {
      const signals: AbortSignal[] = [];
      mockFetchAccount.mockImplementation(slowRequest(signals));
      mockFetchSessions.mockImplementation(slowRequest(signals));
      mockFetchNotificationPreferences.mockImplementation(slowRequest(signals));
      mockFetchBackupCodesStatus.mockImplementation(slowRequest(signals));
      vi.useFakeTimers();
      const { unmount } = renderWithToast(<AccountPage />);
      await advance(0);
      expect(signals).toHaveLength(4);
      expect(signals.every((signal) => !signal.aborted)).toBe(true);
      // The four requests each hold a 30 second timer.
      expect(vi.getTimerCount()).toBeGreaterThanOrEqual(4);

      unmount();
      await advance(0);
      expect(signals.every((signal) => signal.aborted)).toBe(true);
      // Counted straight away, before any of them could have fired: every one was cleared when its request settled.
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe("the Retry of a failed read stays on screen", () => {
    const profilePanel = () => screen.getByRole("tabpanel", { name: "Profile" });

    it("account: says the failure again, on the same Retry, when a retry fails again", async () => {
      mockFetchAccount.mockRejectedValueOnce(new Error("network down"));
      mockFetchSessions.mockResolvedValue({ sessions: [] });
      renderWithToast(<AccountPage />);
      const message = await screen.findByText("Could not load account.");
      const retry = screen.getByRole("button", { name: "Retry" });
      expect(retry.getAttribute("aria-busy")).toBeNull();

      const second = deferred<AccountDto>();
      mockFetchAccount.mockReturnValueOnce(second.promise);
      retry.focus();
      fireEvent.click(retry);
      await act(async () => second.reject(new Error("still down")));
      await waitFor(() => expect(retry.getAttribute("aria-busy")).toBeNull(), { timeout: 3000 });

      // The same text again: a new message node (a live region announces it), the same button, still focused.
      expect(screen.getByText("Could not load account.")).not.toBe(message);
      expect(screen.getByRole("button", { name: "Retry" })).toBe(retry);
      expect(document.activeElement).toBe(retry);
    });

    it("account: hands the focus to the open tab's panel when the retry works, and leaves focus that was elsewhere alone", async () => {
      mockFetchAccount.mockRejectedValueOnce(new Error("network down"));
      mockFetchSessions.mockResolvedValue({ sessions: [] });
      renderWithToast(<AccountPage />);
      const retry = await screen.findByRole("button", { name: "Retry" });
      retry.focus();
      mockFetchAccount.mockResolvedValueOnce(baseAccount);
      fireEvent.click(retry);

      await screen.findByLabelText("Display name");
      expect(screen.queryByText("Could not load account")).toBeNull();
      await waitFor(() => expect(document.activeElement).toBe(profilePanel()));
      cleanup();

      // A click does not focus a button in every browser: when the focus was never on the Retry, nobody moves it.
      mockFetchAccount.mockRejectedValueOnce(new Error("network down"));
      renderWithToast(<AccountPage />);
      const clicked = await screen.findByRole("button", { name: "Retry" });
      (document.activeElement as HTMLElement | null)?.blur();
      mockFetchAccount.mockResolvedValueOnce(baseAccount);
      fireEvent.click(clicked);
      await screen.findByLabelText("Display name");
      expect(document.activeElement).toBe(document.body);
    });

    it("notifications: keeps the error with a busy Retry and its focus, no loader or grid in its place, and hands the focus to the card when it works", async () => {
      const typeA = {
        id: "auth.login.repeated_failures",
        label: "Repeated failed logins on an admin account",
        default_severity: "error",
        available_channels: ["email", "in_app"] as ("email" | "in_app")[],
        channels: { email: true, in_app: true },
      };
      mockFetchAccount.mockResolvedValue(baseAccount);
      mockFetchSessions.mockResolvedValue({ sessions: [] });
      mockFetchNotificationPreferences.mockRejectedValueOnce(new Error("network down"));
      renderWithToast(<AccountPage activeTab="notifications" />);
      const message = await screen.findByText("Could not load notification preferences.");
      const retry = screen.getByRole("button", { name: "Retry" });
      const card = retry.closest(".at-card");
      expect(card).not.toBeNull();
      expect(retry.getAttribute("aria-busy")).toBeNull();
      const alert = retry.closest("[role='alert']");

      const second = deferred<{ notification_types: (typeof typeA)[] }>();
      mockFetchNotificationPreferences.mockReturnValueOnce(second.promise);
      retry.focus();
      fireEvent.click(retry);
      expect(screen.getByRole("button", { name: "Retry" })).toBe(retry);
      expect(retry.closest("[role='alert']")).toBe(alert);
      expect(retry.getAttribute("aria-busy")).toBe("true");
      expect(document.activeElement).toBe(retry);
      expect(screen.getByText("Could not load notification preferences.")).toBe(message);
      expect(screen.queryByLabelText("Loading notification preferences")).toBeNull();
      expect(screen.queryByRole("table")).toBeNull();

      await act(async () => second.resolve({ notification_types: [typeA] }));
      await screen.findByText(typeA.label);
      expect(screen.queryByText("Could not load notification preferences.")).toBeNull();
      await waitFor(() => expect(document.activeElement).toBe(card));
    });

    it("notifications: says the failure again, on the same Retry, when a retry fails again", async () => {
      mockFetchAccount.mockResolvedValue(baseAccount);
      mockFetchSessions.mockResolvedValue({ sessions: [] });
      mockFetchNotificationPreferences.mockRejectedValueOnce(new Error("network down"));
      renderWithToast(<AccountPage activeTab="notifications" />);
      const message = await screen.findByText("Could not load notification preferences.");
      const retry = screen.getByRole("button", { name: "Retry" });

      const second = deferred<{ notification_types: never[] }>();
      mockFetchNotificationPreferences.mockReturnValueOnce(second.promise);
      retry.focus();
      fireEvent.click(retry);
      await act(async () => second.reject(new Error("still down")));
      await waitFor(() => expect(retry.getAttribute("aria-busy")).toBeNull(), { timeout: 3000 });

      expect(screen.getByText("Could not load notification preferences.")).not.toBe(message);
      expect(screen.getByRole("button", { name: "Retry" })).toBe(retry);
      expect(document.activeElement).toBe(retry);
    });

    it("sessions: keeps the error with a busy Retry and its focus on a failed first read, and hands the focus to the card when it works", async () => {
      const { currentSession, otherSession } = makeCurrentAndOtherSessions();
      mockFetchAccount.mockResolvedValue(baseAccount);
      mockFetchSessions.mockRejectedValueOnce(new Error("network down"));
      renderWithToast(<AccountPage activeTab="sessions" />);
      const message = await screen.findByText("Could not load sessions.");
      const retry = screen.getByRole("button", { name: "Retry" });
      const card = retry.closest(".at-card");
      expect(card).not.toBeNull();
      expect(retry.getAttribute("aria-busy")).toBeNull();

      const second = deferred<{ sessions: SessionListDto[] }>();
      mockFetchSessions.mockReturnValueOnce(second.promise);
      retry.focus();
      fireEvent.click(retry);
      expect(screen.getByRole("button", { name: "Retry" })).toBe(retry);
      expect(retry.getAttribute("aria-busy")).toBe("true");
      expect(document.activeElement).toBe(retry);
      expect(screen.getByText("Could not load sessions.")).toBe(message);
      // Neither the loader nor "No active sessions." (an empty list that has not answered) takes the error's place.
      expect(screen.queryByLabelText("Loading sessions")).toBeNull();
      expect(screen.queryByText("No active sessions.")).toBeNull();

      await act(async () => second.resolve({ sessions: [currentSession, otherSession] }));
      await screen.findByText("Other");
      expect(screen.queryByText("Could not load sessions.")).toBeNull();
      await waitFor(() => expect(document.activeElement).toBe(card));
    });

    it("sessions: says the failure again, on the same Retry, when a retry fails again", async () => {
      mockFetchAccount.mockResolvedValue(baseAccount);
      mockFetchSessions.mockRejectedValueOnce(new Error("network down"));
      renderWithToast(<AccountPage activeTab="sessions" />);
      const message = await screen.findByText("Could not load sessions.");
      const retry = screen.getByRole("button", { name: "Retry" });

      const second = deferred<{ sessions: SessionListDto[] }>();
      mockFetchSessions.mockReturnValueOnce(second.promise);
      retry.focus();
      fireEvent.click(retry);
      await act(async () => second.reject(new Error("still down")));
      await waitFor(() => expect(retry.getAttribute("aria-busy")).toBeNull(), { timeout: 3000 });

      expect(screen.getByText("Could not load sessions.")).not.toBe(message);
      expect(screen.getByRole("button", { name: "Retry" })).toBe(retry);
      expect(document.activeElement).toBe(retry);
    });
  });

  describe("buttons", () => {
    it("Change password keeps its place while it runs, marked busy instead of switched off", async () => {
      mockFetchAccount.mockResolvedValue(baseAccount);
      mockFetchSessions.mockResolvedValue({ sessions: [] });
      let answerPatch!: (value: { sessions_revoked: number }) => void;
      mockPatchPassword.mockReturnValue(new Promise((resolve) => (answerPatch = resolve)));

      await renderAndFillPasswordForm();
      const change = screen.getByRole("button", { name: "Change password" });
      expect(change.getAttribute("aria-busy")).toBeNull();
      fireEvent.click(change);

      await waitFor(() => expect(screen.getByRole("button", { name: "Change password" }).getAttribute("aria-busy")).toBe("true"));
      expect(screen.getByRole("button", { name: "Change password" }).getAttribute("aria-disabled")).toBe("true");

      await act(async () => answerPatch({ sessions_revoked: 0 }));
      await waitFor(() => expect(screen.getByRole("button", { name: "Change password" }).getAttribute("aria-busy")).toBeNull());
    });
  });

});
