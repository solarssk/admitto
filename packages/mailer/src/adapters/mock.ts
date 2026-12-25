import { rejectedSendResult } from "../adapterUtils.js";
import { MOCK_CAPABILITIES } from "../capabilities.js";
import { validateMailMessage } from "../validation.js";
import type { MailMessage, MailerAdapter, MailerProvider, SendResult } from "../types.js";

/**
 * Test / preview adapter. Does not send anything — records messages in memory.
 * Useful for: unit tests, dry-run mode, and rendering a preview in the UI.
 */
export class MockAdapter implements MailerAdapter {
  readonly provider: MailerProvider;
  readonly capabilities = MOCK_CAPABILITIES;
  readonly sent: MailMessage[] = [];
  private readonly failOn?: (m: MailMessage) => boolean;

  constructor(opts: { provider?: MailerProvider; failOn?: (m: MailMessage) => boolean } = {}) {
    this.provider = opts.provider ?? "powerautomate";
    this.failOn = opts.failOn;
  }

  close(): Promise<void> {
    return Promise.resolve();
  }

  send(message: MailMessage): Promise<SendResult> {
    return new Promise((resolve) => {
      const validationError = validateMailMessage(message, this.capabilities);
      if (validationError) {
        resolve(rejectedSendResult(this.provider, validationError, message.idempotencyKey));
        return;
      }

      if (this.failOn?.(message)) {
        resolve({
          status: "failed",
          provider: this.provider,
          error: "MockAdapter: forced failure",
          retryable: false,
          idempotencyKey: message.idempotencyKey,
        });
        return;
      }
      this.sent.push(message);
      resolve({
        status: "accepted",
        provider: this.provider,
        providerMessageId: `mock-${this.sent.length}`,
        idempotencyKey: message.idempotencyKey,
      });
    });
  }
}
