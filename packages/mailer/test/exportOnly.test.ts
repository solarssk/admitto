import { beforeEach, describe, expect, it, vi } from "vitest";
import { ExportOnlyAdapter } from "../src/adapters/exportOnly.js";
import { createMailer } from "../src/index.js";
import { querySystemLogs, resetSystemLogBufferForTest } from "@admitto/shared/system-log";
import { resetMailSentThrottleForTest } from "../src/adapterUtils.js";

beforeEach(() => {
  resetSystemLogBufferForTest();
  resetMailSentThrottleForTest();
});

describe("ExportOnlyAdapter", () => {
  it("returns accepted without sending and invokes exportSink", async () => {
    const sink = vi.fn();
    const adapter = new ExportOnlyAdapter(
      { provider: "export_only", fromAddress: "events@example.com", fromName: "Events" },
      sink,
    );

    const message = { to: "jan@example.com", subject: "Hi", html: "<p>x</p>", idempotencyKey: "k1" };
    const res = await adapter.send(message);

    expect(res.status).toBe("accepted");
    expect(res.provider).toBe("export_only");
    expect(res.idempotencyKey).toBe("k1");
    expect(sink).toHaveBeenCalledWith({
      message,
      sender: { fromAddress: "events@example.com", fromName: "Events" },
    });
  });

  it("refuses a message with a picture inside it, as it cannot carry one, and exports nothing", async () => {
    const sink = vi.fn();
    const adapter = new ExportOnlyAdapter({ provider: "export_only", fromAddress: "events@example.com" }, sink);
    const res = await adapter.send({
      to: "jan@example.com",
      subject: "Hi",
      html: '<img src="cid:ticket-qr">',
      inlineImages: [{ contentId: "ticket-qr", contentType: "image/png", content: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("test image bytes")]) }],
    });
    expect(res).toMatchObject({ status: "rejected", retryable: false, error: "this transport cannot carry inline images" });
    expect(sink).not.toHaveBeenCalled();
  });

  it("returns failed when exportSink throws (sync)", async () => {
    const adapter = new ExportOnlyAdapter(
      { provider: "export_only", fromAddress: "events@example.com" },
      () => {
        throw new Error("disk full");
      },
    );
    const res = await adapter.send({ to: "a@example.com", subject: "S", html: "<p>x</p>" });
    expect(res.status).toBe("failed");
    expect(res.retryable).toBe(false);
    expect(res.error).toContain("disk full");
  });

  it("returns failed when exportSink rejects (async)", async () => {
    const adapter = new ExportOnlyAdapter(
      { provider: "export_only", fromAddress: "events@example.com" },
      async () => {
        throw new Error("write timeout");
      },
    );
    const res = await adapter.send({ to: "a@example.com", subject: "S", html: "<p>x</p>" });
    expect(res.status).toBe("failed");
    expect(res.retryable).toBe(false);
    expect(res.error).toContain("write timeout");
  });

  it("is created by createMailer factory", async () => {
    const sink = vi.fn();
    const mailer = await createMailer(
      { provider: "export_only", fromAddress: "a@example.com" },
      { exportSink: sink },
    );
    expect(mailer.provider).toBe("export_only");
    expect(mailer.capabilities.supportsTestConnection).toBe(true);
  });

  it("logs the real, unmasked recipient when the message opts in via logRecipientUnmasked", async () => {
    const adapter = new ExportOnlyAdapter(
      { provider: "export_only", fromAddress: "events@example.com", fromName: "Events" },
      vi.fn(),
    );

    await adapter.send({
      to: "jan@example.com",
      subject: "Admin login from a new country",
      html: "<p>hello</p>",
      logRecipientUnmasked: true,
    });

    const logs = querySystemLogs({ source: "mail" });
    expect(
      logs.some((entry) => entry.message === "mail_sent" && entry.fields?.to === "jan@example.com"),
    ).toBe(true);
  });

  it("close() resolves (no persistent connection to release)", async () => {
    const adapter = new ExportOnlyAdapter({ provider: "export_only", fromAddress: "a@example.com" });
    await expect(adapter.close()).resolves.toBeUndefined();
  });
});
