// @vitest-environment jsdom
import { act } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resetMailPreviewPrefs, setMailPreviewPrefs } from "../../src/communication/mailPreviewPrefs.js";

describe("the choice of a mail preview", () => {
  afterEach(() => resetMailPreviewPrefs());

  it("is kept in the browser, so the next preview starts as the last one ended", () => {
    setMailPreviewPrefs({ device: "phone" });
    setMailPreviewPrefs({ scheme: "dark" });
    expect(JSON.parse(localStorage.getItem("admitto_mail_preview") ?? "{}")).toEqual({ device: "phone", scheme: "dark" });
  });

  it("forgets the choice when it is reset", () => {
    setMailPreviewPrefs({ device: "phone" });
    resetMailPreviewPrefs();
    expect(localStorage.getItem("admitto_mail_preview")).toBeNull();
  });
});

describe("the choice of a mail preview, read when the page starts", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
    localStorage.clear();
  });

  async function fresh() {
    vi.resetModules();
    return import("../../src/communication/mailPreviewPrefs.js");
  }

  it("starts as the last choice that was kept", async () => {
    localStorage.setItem("admitto_mail_preview", JSON.stringify({ device: "phone", scheme: "dark" }));
    const { useMailPreviewPrefs } = await fresh();
    const { renderHook } = await import("@testing-library/react");
    expect(renderHook(() => useMailPreviewPrefs()).result.current).toEqual({ device: "phone", scheme: "dark" });
  });

  it("starts on desktop and light when what was kept is unreadable or not a choice", async () => {
    localStorage.setItem("admitto_mail_preview", "not json");
    const { useMailPreviewPrefs } = await fresh();
    const { renderHook } = await import("@testing-library/react");
    expect(renderHook(() => useMailPreviewPrefs()).result.current).toEqual({ device: "desktop", scheme: "light" });
    localStorage.setItem("admitto_mail_preview", JSON.stringify({ device: "tv", scheme: 3 }));
    const again = await fresh();
    expect(renderHook(() => again.useMailPreviewPrefs()).result.current).toEqual({ device: "desktop", scheme: "light" });
  });

  it("keeps the choice for the session when the browser refuses storage", async () => {
    const { setMailPreviewPrefs, resetMailPreviewPrefs, useMailPreviewPrefs } = await fresh();
    const { renderHook } = await import("@testing-library/react");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const view = renderHook(() => useMailPreviewPrefs());
    act(() => setMailPreviewPrefs({ device: "phone" }));
    expect(view.result.current.device).toBe("phone");
    act(() => resetMailPreviewPrefs());
    expect(view.result.current.device).toBe("desktop");
  });
});
