import { describe, expect, it } from "vitest";
import { question, type Dom } from "../helpers/registration-form-fixtures.js";
import { bootPage, fillFixedFields, sendForm, tickBox, typeInto, until, type ScriptPage } from "../helpers/registration-script-page.js";

// The Send button waits for the event terms, and a screen of the page changes with a short fade. The real script runs in a browser
// model; the look of both (the dimmed button, the fade) is the stylesheet's, which a test of the stylesheet and a real browser check.

const page = (options: Parameters<typeof bootPage>[1] = {}): ScriptPage => bootPage([question({ key: "a", label: "A", type: "text" })], options);
const button = (p: ScriptPage): Dom => p.doc.getElementById("reg-submit");
const hint = (p: ScriptPage): Dom => p.doc.getElementById("reg-send-hint");

describe("the Send button, before the event terms are ticked", () => {
  it("is off, and the line under it says why: the button keeps the focus, so the line is read with it", () => {
    const p = page();
    expect(button(p).getAttribute("aria-disabled")).toBe("true");
    expect(button(p).getAttribute("aria-describedby")).toBe("reg-send-hint");
    expect(button(p).disabled).toBe(false);
    expect(hint(p).hidden).toBe(false);
    expect(hint(p).textContent).toBe("Tick the event terms to send your registration.");
  });

  it("sends nothing when it is pressed, marks nothing, and takes the guest to the tick", () => {
    const p = page();
    fillFixedFields(p);
    tickBox(p, "f-terms", false);
    sendForm(p);
    expect(p.fetchMock).not.toHaveBeenCalled();
    expect(p.doc.querySelectorAll(".has-error")).toHaveLength(0);
    expect(p.doc.getElementById("reg-error").hidden).toBe(true);
    expect(p.doc.activeElement).toBe(p.doc.getElementById("f-terms"));
  });

  it("sends nothing either when the form is sent from a field with Enter", () => {
    const p = page();
    fillFixedFields(p);
    tickBox(p, "f-terms", false);
    p.doc.getElementById("reg-form").dispatchEvent(new p.win.Event("submit", { bubbles: true, cancelable: true }));
    expect(p.fetchMock).not.toHaveBeenCalled();
    expect(p.doc.querySelectorAll(".has-error")).toHaveLength(0);
  });

  it("is on once the terms are ticked, with no line left under it, and off again when they are not", () => {
    const p = page();
    tickBox(p, "f-terms");
    expect(button(p).hasAttribute("aria-disabled")).toBe(false);
    expect(button(p).hasAttribute("aria-describedby")).toBe(false);
    expect(hint(p).hidden).toBe(true);
    tickBox(p, "f-terms", false);
    expect(button(p).getAttribute("aria-disabled")).toBe("true");
    expect(hint(p).hidden).toBe(false);
  });

  it("is on from the start when the browser gave the tick back, as it does after a reload or a step back", () => {
    const p = page({ before: (doc) => (doc.getElementById("f-terms").checked = true) });
    expect(button(p).hasAttribute("aria-disabled")).toBe(false);
    expect(hint(p).hidden).toBe(true);
  });

  it("sends the form once the terms are ticked, and checks the rest as it did", async () => {
    const p = page();
    tickBox(p, "f-terms");
    sendForm(p);
    expect(p.fetchMock).not.toHaveBeenCalled();
    expect(p.doc.getElementById("reg-error").hidden).toBe(false);
    fillFixedFields(p);
    typeInto(p, "f-q0", "x");
    sendForm(p);
    await until(() => expect(p.fetchMock).toHaveBeenCalledTimes(1));
  });
});

/** Tells the page what the guest's browser says about motion: `reduce` is whether the guest asked for less. */
function withMatchMedia(p: ScriptPage, reduce: boolean): void {
  p.win.matchMedia = (query: string) => ({ matches: query.includes("reduce") ? reduce : !reduce, media: query });
}

const form = (p: ScriptPage): Dom => p.doc.getElementById("reg-form");
const done = (p: ScriptPage): Dom => p.doc.getElementById("reg-done");

describe("the change from the form to the Check your inbox screen", () => {
  it("is one step for a guest who asked for less motion", async () => {
    const p = page();
    withMatchMedia(p, true);
    fillFixedFields(p);
    sendForm(p);
    await until(() => expect(done(p).hidden).toBe(false));
    expect(form(p).hidden).toBe(true);
    expect(form(p).classList.contains("reg-leave")).toBe(false);
    expect(p.doc.activeElement).toBe(p.doc.getElementById("reg-done-title"));
  });

  it("is one step where the browser cannot tell", async () => {
    const p = page();
    fillFixedFields(p);
    sendForm(p);
    await until(() => expect(done(p).hidden).toBe(false));
    expect(form(p).hidden).toBe(true);
  });

  it("lets the form fade out first, and then shows the screen, which comes in on its own", async () => {
    const p = page();
    withMatchMedia(p, false);
    fillFixedFields(p);
    sendForm(p);
    await until(() => {
      expect(form(p).classList.contains("reg-leave")).toBe(true);
      expect(done(p).hidden).toBe(true);
    });
    await until(() => expect(done(p).hidden).toBe(false));
    expect(form(p).hidden).toBe(true);
    expect(form(p).classList.contains("reg-leave")).toBe(false);
    expect(done(p).classList.contains("reg-enter")).toBe(true);
    expect(p.doc.activeElement).toBe(p.doc.getElementById("reg-done-title"));
  });

  it("keeps the form from being sent again while it fades out: Enter in a field or on the button sends nothing", async () => {
    const p = page();
    withMatchMedia(p, false);
    fillFixedFields(p);
    sendForm(p);
    // The answer is in and the form is still on the screen, for the length of the fade.
    await until(() => {
      expect(form(p).classList.contains("reg-leave")).toBe(true);
      expect(done(p).hidden).toBe(true);
    });
    expect(button(p).disabled).toBe(true);
    expect(button(p).getAttribute("aria-busy")).toBe("true");
    form(p).dispatchEvent(new p.win.Event("submit", { bubbles: true, cancelable: true }));
    sendForm(p);
    await until(() => expect(done(p).hidden).toBe(false));
    expect(p.fetchMock).toHaveBeenCalledTimes(1);
    // Once the form is hidden the button is free again, for the guest who starts again.
    expect(button(p).disabled).toBe(false);
    expect(button(p).hasAttribute("aria-busy")).toBe(false);
  });

  it("goes back the same way when the guest starts again, and the form comes in", async () => {
    const p = page();
    withMatchMedia(p, false);
    fillFixedFields(p);
    sendForm(p);
    await until(() => expect(done(p).hidden).toBe(false));
    p.doc.getElementById("reg-again").click();
    await until(() => expect(done(p).classList.contains("reg-leave")).toBe(true));
    await until(() => expect(form(p).hidden).toBe(false));
    expect(done(p).hidden).toBe(true);
    expect(form(p).classList.contains("reg-enter")).toBe(true);
    expect(p.win.turnstile.reset).toHaveBeenCalled();
  });
});

/** The text of the block that opens with `head` (which ends with its opening brace), up to the brace that closes it, or "" when there is none. */
function blockOf(css: string, head: string): string {
  const start = css.indexOf(head);
  if (start === -1) return "";
  let depth = 0;
  for (let at = start + head.length - 1; at < css.length; at += 1) {
    if (css[at] === "{") depth += 1;
    else if (css[at] === "}") {
      depth -= 1;
      if (depth === 0) return css.slice(start, at + 1);
    }
  }
  return "";
}

describe("the stylesheet of the change of screen", () => {
  it("moves nothing for a guest who asked for less motion: the entrance and the fade are in the block for the others", async () => {
    const { REGISTRATION_PAGE_CSS } = await import("../../src/registration/form-style.js");
    const block = blockOf(REGISTRATION_PAGE_CSS, "@media (prefers-reduced-motion: no-preference) {");
    expect(block).toContain(".reg-center, .reg-enter { animation: reg-enter 0.3s var(--ease-out) backwards; }");
    // A screen keeps nothing of its entrance: a transform that stays on the form, even the resting one, makes it the frame of the
    // fixed lists above it. (A real browser check: after Start again the list of a choice sits under its button.)
    expect(blockOf(block, ".reg-center, .reg-enter {")).not.toMatch(/\b(?:forwards|both)\b/);
    expect(block).toContain(".reg-center .reg-badge { animation: reg-pop");
    expect(block).toContain(".reg-leave { opacity: 0; pointer-events: none; transition: opacity 0.14s ease-in; }");
    // No other rule of the page's own starts an animation, so none runs outside that block.
    expect(REGISTRATION_PAGE_CSS.replace(block, "")).not.toMatch(/animation:\s*reg-/);
  });

  it("fixes the list of a choice in place, so that the card of the page does not clip it", async () => {
    const { REGISTRATION_PAGE_CSS } = await import("../../src/registration/form-style.js");
    expect(REGISTRATION_PAGE_CSS).toContain(".picker__panel { position: fixed;");
    expect(REGISTRATION_PAGE_CSS).not.toContain("top: calc(100% + 4px); margin: 0; }\n@media (pointer: coarse) {\n  .picker");
  });
});

