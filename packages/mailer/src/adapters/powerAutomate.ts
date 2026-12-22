import type { LookupAddress } from "node:dns";
import type { PowerAutomateConfig } from "../config.js";
import { POWER_AUTOMATE_CAPABILITIES } from "../capabilities.js";
import { mapHttpStatus, mapNetworkError, sanitizeProviderErrorForLog } from "../errorMapping.js";
import { logMailSent, rejectUnsupportedInlineImages, rejectedSendResult } from "../adapterUtils.js";
import { withPinnedFetch } from "../pinnedFetch.js";
import { resolveReplyTo } from "../senderUtils.js";
import { validateMailMessage } from "../validation.js";
import { MailDestinationError, resolveSafeMailDestination } from "../ssrfGuard.js";
import { isSendSuccess, type FetchFn, type MailMessage, type MailerAdapter, type SendResult } from "../types.js";
import { emitSystemLog } from "@admitto/shared/system-log";
import { redactEmail } from "@admitto/shared";
import { awaitWithAbortSignal, NonErrorPromiseRejectionError } from "@admitto/shared/ssrf-guard";

/**
 * Power Automate — sends via an HTTP-triggered flow (Admitto POSTs a ready-to-send
 * message; the flow sends it from a shared mailbox).
 */
export class PowerAutomateAdapter implements MailerAdapter {
  readonly provider = "powerautomate" as const;
  readonly capabilities = POWER_AUTOMATE_CAPABILITIES;

  /** `fetchFn` DI (tests only) bypasses DNS pinning; production leaves it unset. */
  constructor(
    private readonly config: PowerAutomateConfig,
    private readonly fetchFn?: FetchFn,
  ) {}

  close(): Promise<void> {
    return Promise.resolve();
  }

  async send(message: MailMessage): Promise<SendResult> {
    const validationError = validateMailMessage(message);
    if (validationError) {
      return rejectedSendResult(this.provider, validationError, message.idempotencyKey);
    }
    const unsupported = rejectUnsupportedInlineImages(this.provider, message);
    if (unsupported) return unsupported;

    const base: SendResult = {
      status: "failed",
      provider: this.provider,
      idempotencyKey: message.idempotencyKey,
    };

    const hostname = new URL(this.config.url).hostname;
    // Bounds both the DNS-rebinding recheck below (dns.lookup takes no signal of its own -
    // see awaitWithAbortSignal's doc comment) and the send itself. Matches GraphAdapter's
    // token/sendMail deadline and MAIL_PROBE_TIMEOUT_MS.
    const signal = AbortSignal.timeout(15_000);
    const destination = await this.resolveDestination(hostname, signal, base, message.idempotencyKey);
    if (!destination.ok) return destination.result;
    const { records } = destination;

    const headers: Record<string, string> = { "content-type": "application/json" };
    if (this.config.key) headers["x-admitto-key"] = this.config.key;

    const replyTo = resolveReplyTo(this.config.replyTo, message);

    const body = JSON.stringify({
      to: message.to,
      subject: message.subject,
      html: message.html,
      cc: message.cc,
      replyTo,
      fromAddress: this.config.fromAddress,
      fromName: this.config.fromName,
      envelopeFrom: this.config.envelopeFrom,
    });

    const processResponse = async (res: Response): Promise<SendResult> => {
      // Always consume the body — an unread response body keeps the underlying
      // socket/dispatcher from closing (see withPinnedFetch).
      const text = (await res.text().catch(() => "")).slice(0, 200);

      if (res.ok) {
        return {
          status: "accepted",
          provider: this.provider,
          providerMessageId: res.headers.get("x-ms-workflow-run-id") ?? undefined,
          idempotencyKey: message.idempotencyKey,
        };
      }
      const mapped = mapHttpStatus(res.status);
      return {
        ...base,
        status: mapped.status,
        retryable: mapped.retryable,
        error: `Power Automate: HTTP ${res.status}${text ? " - " + text : ""}`,
      };
    };

    try {
      // Reject outright rather than follow a redirect — a same-host-looking URL that
      // 302s to an internal target would otherwise bypass the destination check above.
      const result = this.fetchFn
        ? await this.fetchFn(this.config.url, {
            method: "POST",
            headers,
            redirect: "error",
            body,
            signal,
          }).then(processResponse)
        : await withPinnedFetch(
            this.config.url,
            hostname,
            records,
            { method: "POST", headers, body, signal },
            processResponse,
          );
      if (isSendSuccess(result.status)) {
        logMailSent(this.provider, message.logRecipientUnmasked ? message.to : redactEmail(message.to));
      } else {
        // Drop the response-body suffix - `processResponse` includes up to 200 raw chars
        // of the flow's HTTP response, which could echo the message we just posted
        // (recipient, subject) if the flow reflects request content back on error. The
        // full error (with suffix) still reaches the caller via SendResult.error.
        emitSystemLog("mail", "error", "mail_send_failed", {
          provider: this.provider,
          error: sanitizeProviderErrorForLog(result.error ?? "Power Automate send failed"),
        });
      }
      return result;
    } catch (e) {
      const mapped = mapNetworkError();
      const error = e instanceof Error ? e.message : String(e);
      emitSystemLog("mail", "error", "mail_send_failed", { provider: this.provider, error });
      return {
        ...base,
        status: mapped.status,
        retryable: mapped.retryable,
        error,
      };
    }
  }

  /** Resolves and validates the send destination for `send`, translating a stalled DNS
   * lookup or a blocked/unresolvable host into a terminal SendResult. */
  private async resolveDestination(
    hostname: string,
    signal: AbortSignal,
    base: SendResult,
    idempotencyKey: string | undefined,
  ): Promise<{ ok: true; records: LookupAddress[] } | { ok: false; result: SendResult }> {
    try {
      const records = await awaitWithAbortSignal(resolveSafeMailDestination(hostname), signal);
      return { ok: true, records };
    } catch (e) {
      // A stalled lookup (dns.lookup has no signal of its own, hence awaitWithAbortSignal
      // above) is a transient network condition, not a destination policy decision - map it
      // the same way as a timed-out send instead of the terminal, non-retryable "destination
      // blocked" branch. Same isTimeoutError check as apps/web/src/maps/nominatim-provider.ts
      // (AbortSignal.timeout uses "TimeoutError"; an externally-aborted signal would be
      // "AbortError").
      if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) {
        const mapped = mapNetworkError();
        emitSystemLog("mail", "error", "mail_send_failed", {
          provider: this.provider,
          error: e.message,
        });
        return {
          ok: false,
          result: { ...base, status: mapped.status, retryable: mapped.retryable, error: e.message },
        };
      }
      // Fixed category, not `error` - see the same note in smtp.ts.
      emitSystemLog("security", "warn", "mail_destination_blocked", {
        provider: this.provider,
        error: "destination blocked or unresolvable",
      });
      // Propagate typed destination failures so ticket send/resend can map them to 422
      // instead of a soft-failed delivery with opaque copy.
      if (e instanceof MailDestinationError) throw e;
      const error =
        e instanceof Error && !(e instanceof NonErrorPromiseRejectionError)
          ? e.message
          : "mail transport destination is not permitted";
      return { ok: false, result: rejectedSendResult(this.provider, error, idempotencyKey) };
    }
  }
}
