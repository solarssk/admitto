import type { GraphConfig } from "../config.js";
import { GRAPH_CAPABILITIES } from "../capabilities.js";
import { mapHttpStatus, mapNetworkError, sanitizeProviderErrorForLog } from "../errorMapping.js";
import {
  graphDisplayFromAddress,
  graphRecipients,
  resolveReplyTo,
  shouldSetGraphMessageFrom,
} from "../senderUtils.js";
import { logMailSent, rejectedSendResult } from "../adapterUtils.js";
import { inlineImageFileName } from "../inlineImageName.js";
import { validateMailMessage } from "../validation.js";
import type { FetchFn, MailMessage, MailerAdapter, SendResult } from "../types.js";
import { emitSystemLog } from "@admitto/shared/system-log";
import { NO_COMPRESSION_HEADERS, redactEmail } from "@admitto/shared";

/**
 * Microsoft Graph — app-only send (client credentials flow).
 *
 * References:
 * - user: sendMail        https://learn.microsoft.com/en-us/graph/api/user-sendmail
 * - client credentials    https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-client-creds-grant-flow
 * - send from shared mbx  https://learn.microsoft.com/en-us/graph/outlook-send-mail-from-other-user
 *
 * Requires APPLICATION permission `Mail.Send` + admin consent. Recommended to scope
 * it to a single mailbox via Application Access Policy.
 */

interface CachedToken {
  accessToken: string;
  /** epoch ms when token expires (with safety margin). */
  expiresAt: number;
}

export class GraphAdapter implements MailerAdapter {
  readonly provider = "graph" as const;
  readonly capabilities = GRAPH_CAPABILITIES;
  private token: CachedToken | null = null;

  constructor(
    private readonly config: GraphConfig,
    private readonly fetchFn: FetchFn = fetch,
  ) {}

  private get authority() {
    return `https://login.microsoftonline.com/${encodeURIComponent(this.config.tenantId)}`;
  }

  /** Fetches (or returns cached) app-only token. Throws on failure. */
  private async getAccessToken(): Promise<string> {
    const now = Date.now();
    if (this.token && this.token.expiresAt > now + 60_000) {
      return this.token.accessToken;
    }
    let res: Response;
    try {
      res = await this.fetchFn(`${this.authority}/oauth2/v2.0/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", ...NO_COMPRESSION_HEADERS },
        body: new URLSearchParams({
          grant_type: "client_credentials",
          client_id: this.config.clientId,
          client_secret: this.config.clientSecret,
          scope: "https://graph.microsoft.com/.default",
        }),
        // A 307/308 redirect preserves method + body, which would replay client_secret against
        // an unintended host - refuse to follow one rather than leaking it.
        redirect: "error",
        // Match OIDC connection tests so hung token endpoints cannot stall live health.
        signal: AbortSignal.timeout(15_000),
      });
    } catch (e) {
      const mapped = mapNetworkError();
      throw new TokenError(
        `Graph token error: ${e instanceof Error ? e.message : String(e)}`,
        mapped,
      );
    }
    const raw = await res.text().catch(() => "");
    let data: Record<string, unknown> = {};
    try {
      data = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      /* non-JSON body */
    }
    if (!res.ok) {
      const mapped = mapHttpStatus(res.status);
      const errorField = data["error"];
      const code = typeof errorField === "string" ? errorField : `HTTP ${res.status}`;
      const errorDescriptionField = data["error_description"];
      const desc =
        typeof errorDescriptionField === "string" ? errorDescriptionField.split("\n")[0] : "";
      const detail = desc || raw.slice(0, 200);
      throw new TokenError(`Graph token error: ${code}${detail ? " - " + detail : ""}`, mapped);
    }
    const accessTokenField = data["access_token"];
    const accessToken = typeof accessTokenField === "string" ? accessTokenField : "";
    const expiresIn = Number(data["expires_in"] ?? 3600);
    if (!accessToken) throw new Error("Graph token error: missing access_token in response");
    this.token = { accessToken, expiresAt: now + expiresIn * 1000 };
    return accessToken;
  }

  close(): Promise<void> {
    return Promise.resolve();
  }

  /** App-only token fetch - proves tenant/client credentials without sending mail. */
  async verifyConnection(): Promise<void> {
    await this.getAccessToken();
  }

  async send(message: MailMessage): Promise<SendResult> {
    const validationError = validateMailMessage(message, this.capabilities);
    if (validationError) {
      return rejectedSendResult(this.provider, validationError, message.idempotencyKey);
    }

    const base: SendResult = {
      status: "failed",
      provider: this.provider,
      idempotencyKey: message.idempotencyKey,
    };

    const tokenResult = await this.acquireToken(base);
    if (!tokenResult.ok) {
      emitSystemLog("mail", "error", "mail_send_failed", { provider: this.provider, error: tokenResult.result.error });
      return tokenResult.result;
    }

    const graphMessage = this.buildGraphMessage(message);
    const endpoint = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(
      this.config.mailbox,
    )}/sendMail`;

    try {
      const res = await this.fetchFn(endpoint, {
        method: "POST",
        headers: {
          authorization: `Bearer ${tokenResult.token}`,
          "content-type": "application/json",
          ...NO_COMPRESSION_HEADERS,
        },
        body: JSON.stringify({
          message: graphMessage,
          saveToSentItems: this.config.saveToSentItems,
        }),
        // Same reasoning as the token request above: a 307/308 would replay the bearer token
        // and message body against an unintended host.
        redirect: "error",
        // Same 15s deadline as the token request above - without a signal here, a Graph
        // endpoint that accepts the connection and then never responds would hang this call
        // (and its caller) forever.
        signal: AbortSignal.timeout(15_000),
      });

      if (res.status === 202) {
        const requestId = res.headers.get("request-id") ?? undefined;
        logMailSent(this.provider, message.logRecipientUnmasked ? message.to : redactEmail(message.to));
        return {
          status: "accepted",
          provider: this.provider,
          providerMessageId: requestId,
          idempotencyKey: message.idempotencyKey,
        };
      }

      const errorResult = await this.buildSendErrorResult(base, res);
      // Drop the response-body suffix - `buildSendErrorResult` falls back to up to 200 raw
      // chars of Graph's response body when it isn't a structured {error} JSON payload,
      // which could echo request content back. The full error still reaches the caller via
      // SendResult.error.
      emitSystemLog("mail", "error", "mail_send_failed", {
        provider: this.provider,
        error: sanitizeProviderErrorForLog(errorResult.error ?? "Graph sendMail failed"),
      });
      return errorResult;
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

  /** Resolves an access token for `send`, translating failures into a terminal SendResult. */
  private async acquireToken(
    base: SendResult,
  ): Promise<{ ok: true; token: string } | { ok: false; result: SendResult }> {
    try {
      const token = await this.getAccessToken();
      return { ok: true, token };
    } catch (e) {
      if (e instanceof TokenError) {
        return {
          ok: false,
          result: {
            ...base,
            status: e.mapped.status,
            retryable: e.mapped.retryable,
            error: e.message,
          },
        };
      }
      // Not a TokenError - getAccessToken() only throws that for a request failure or a non-2xx
      // response, both already mapped above, so this is the "200 OK but the body is missing
      // access_token" case (or some other unclassifiable throw). Same policy as mapSmtpError's
      // own unclassified branch: MAX_MAIL_DRAIN_ATTEMPTS already bounds the retry count, so
      // defaulting to retryable is safer than permanently failing the send after one odd response.
      const mapped = mapNetworkError();
      return {
        ok: false,
        result: {
          ...base,
          retryable: mapped.retryable,
          // getAccessToken() has exactly three throw sites, all Error/TokenError instances (the
          // fetch-failure and non-2xx branches are already caught above as TokenError; this is
          // only ever the plain Error thrown for a missing access_token) - the non-Error side is
          // defense-in-depth against a future throw site that doesn't uphold that invariant.
          /* v8 ignore next */
          error: e instanceof Error ? e.message : String(e),
        },
      };
    }
  }

  /** Builds the Graph API message payload (recipients, reply-to, from) for `send`. */
  private buildGraphMessage(message: MailMessage): Record<string, unknown> {
    const graphMessage: Record<string, unknown> = {
      subject: message.subject,
      body: { contentType: "HTML", content: message.html },
      toRecipients: graphRecipients(message.to),
    };
    if (message.cc) graphMessage["ccRecipients"] = graphRecipients(message.cc);

    // A picture that the HTML names as cid:<id> goes in as an inline file attachment of the message.
    if (message.inlineImages && message.inlineImages.length > 0) {
      graphMessage["attachments"] = message.inlineImages.map((image) => ({
        "@odata.type": "#microsoft.graph.fileAttachment",
        name: inlineImageFileName(image),
        contentType: image.contentType,
        contentBytes: image.content.toString("base64"),
        isInline: true,
        contentId: image.contentId,
      }));
    }

    const replyTo = resolveReplyTo(this.config.replyTo, message);
    if (replyTo) graphMessage["replyTo"] = graphRecipients(replyTo);

    if (shouldSetGraphMessageFrom(this.config)) {
      const address = graphDisplayFromAddress(this.config);
      const from: { emailAddress: { address: string; name?: string } } = {
        emailAddress: { address },
      };
      if (this.config.fromName) from.emailAddress.name = this.config.fromName;
      graphMessage["from"] = from;
    }

    return graphMessage;
  }

  /** Maps a non-202 sendMail response into a terminal SendResult for `send`. */
  private async buildSendErrorResult(base: SendResult, res: Response): Promise<SendResult> {
    const rawBody = await res.text().catch(() => "");
    let errData: { error?: { code?: string; message?: string } } = {};
    try {
      errData = JSON.parse(rawBody) as typeof errData;
    } catch {
      /* non-JSON body */
    }
    const code = errData.error?.code ?? `HTTP ${res.status}`;
    const msg = errData.error?.message ?? rawBody.slice(0, 200);
    const mapped = mapHttpStatus(res.status);
    return {
      ...base,
      status: mapped.status,
      retryable: mapped.retryable,
      error: `Graph sendMail: ${code}${msg ? " - " + msg : ""}`,
    };
  }
}

class TokenError extends Error {
  constructor(
    message: string,
    readonly mapped: { status: "failed" | "rejected"; retryable: boolean },
  ) {
    super(message);
    this.name = "TokenError";
  }
}
