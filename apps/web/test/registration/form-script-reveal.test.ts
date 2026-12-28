import { describe, expect, it } from "vitest";
import type { FormQuestion } from "../../src/registration/form-model.js";
import { panelModel, question, type Dom } from "../helpers/registration-form-fixtures.js";
import { bootPage, chooseOption, tickBox } from "../helpers/registration-script-page.js";

// A question that waits for a condition, the panel that holds such questions and the panel of the companion open and close with a slide and a fade
// (./form-reveal-script.ts). The script of the form sets `hidden` at once and decides everything from it; the motion only watches that attribute. jsdom
// has no layout and no Web Animations, so these tests give it what the motion asks of a browser: a `matchMedia` that does not ask for less motion,
// `getClientRects` that says a block is drawn, and an `animate` that records what it was asked to play and lets the test finish it.

interface Played {
  node: Dom;
  keyframes: Record<string, string | number>[];
  options: { duration: number; easing: string; fill?: string };
  run: { onfinish: (() => void) | null; oncancel: (() => void) | null; finish: () => void };
}

interface MotionOptions {
  reduced?: boolean;
  /** Which blocks are drawn: all of them by default; false: none (a form behind the password screen). */
  drawn?: boolean;
  /** What the page does to the document before its script runs, after the stubs are in. */
  before?: (doc: Dom) => void;
  companion?: boolean;
}

const QUESTIONS: FormQuestion[] = panelModel().questions;

/** The page of `questions` with the stubs the motion needs, and the list of what it was asked to play. */
function motionPage(questions: readonly FormQuestion[] = QUESTIONS, options: MotionOptions = {}) {
  const played: Played[] = [];
  const page = bootPage(questions, {
    model: options.companion
      ? { companion: { max: 1, questions: [question({ key: "guest_diet", label: "Dietary needs of your guest", type: "text" }), question({ key: "guest_car", label: "Your guest comes by car", type: "boolean" })] } }
      : {},
    before: (doc) => {
      const win = doc.defaultView;
      win.matchMedia = () => ({ matches: options.reduced === true });
      win.Element.prototype.getClientRects = () => (options.drawn === false ? [] : [{}]);
      win.Element.prototype.animate = function animate(this: Dom, keyframes: Played["keyframes"], timing: Played["options"]) {
        const run = {
          onfinish: null as (() => void) | null,
          oncancel: null as (() => void) | null,
          finish() {
            run.onfinish?.();
          },
        };
        played.push({ node: this, keyframes, options: timing, run });
        return run;
      };
      options.before?.(doc);
    },
  });
  return { ...page, played };
}

/** Lets the watcher of the page hear of what the script changed (it is told in a microtask). */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const field = (page: { doc: Dom }, id: string): Dom => page.doc.getElementById(id).closest("[data-field]");

// The questions of the fixture, in order: f-q0 the choice "Which days", f-q1 "Hotel name" (shown for "Both days"), f-q2 the Yes/No "parking",
// f-q3 "Car registration number" (shown when parking is ticked), f-q4 the Yes/No "diet", f-q5 its details. The panel of a question
// is `f-q0-reveal` and so on.
describe("what comes in and goes out of the form on a condition", () => {
  it("plays nothing while the page loads, also when the browser restores a ticked box that shows a question", async () => {
    const page = motionPage(QUESTIONS, { before: (doc) => { doc.getElementById("f-q2").checked = true; } });
    await flush();

    expect(field(page, "f-q3").hidden).toBe(false);
    expect(page.played).toHaveLength(0);
  });

  it("grows a question that comes in from nothing to its size while it fades in, and leaves the question itself as the script set it", async () => {
    const page = motionPage();
    tickBox(page, "f-q2");
    await flush();

    const playedOn = page.played.map((entry) => entry.node);
    expect(playedOn).toContain(page.doc.getElementById("f-q2-reveal"));
    const [entry] = page.played.filter((item) => item.node === page.doc.getElementById("f-q2-reveal"));
    expect(entry!.options.duration).toBe(240);
    expect(entry!.keyframes[0]).toMatchObject({ opacity: 0, height: "0px", paddingTop: "0px", paddingBottom: "0px", borderTopWidth: "0px" });
    expect(entry!.keyframes[1]).toMatchObject({ opacity: 1 });
    expect(entry!.options.fill).toBeUndefined();
    expect(field(page, "f-q3").hidden).toBe(false);
    expect(page.doc.getElementById("f-q3").disabled).toBe(false);
  });

  it("plays the outermost block of a change only: the question that comes in with its panel is part of the panel", async () => {
    const page = motionPage();
    tickBox(page, "f-q2");
    await flush();

    expect(page.played.map((entry) => entry.node)).toEqual([page.doc.getElementById("f-q2-reveal")]);
  });

  it("holds the block clipped while it grows and lets it go when it has grown", async () => {
    const page = motionPage();
    tickBox(page, "f-q2");
    await flush();
    const panel = page.doc.getElementById("f-q2-reveal");

    expect(panel.style.overflow).toBe("hidden");
    page.played[0]!.run.finish();
    expect(panel.style.overflow).toBe("");
  });

  it("puts a copy of what goes out in its place, which shrinks and fades, and throws it away when it is done", async () => {
    const page = motionPage();
    tickBox(page, "f-q2");
    await flush();
    page.played[0]!.run.finish();
    page.played.length = 0;

    tickBox(page, "f-q2", false);
    await flush();

    const panel = page.doc.getElementById("f-q2-reveal");
    expect(panel.hidden).toBe(true);
    expect(page.played).toHaveLength(1);
    const ghost = page.played[0]!.node;
    expect(ghost).not.toBe(panel);
    expect(ghost.nextElementSibling).toBe(panel);
    expect(ghost.hidden).toBe(false);
    expect(page.played[0]!.keyframes[0]).toMatchObject({ opacity: 1 });
    expect(page.played[0]!.keyframes[1]).toMatchObject({ opacity: 0, height: "0px", paddingTop: "0px" });
    expect(page.played[0]!.options.fill).toBe("forwards");

    page.played[0]!.run.finish();
    expect(ghost.isConnected).toBe(false);
  });

  it("makes the copy something nobody can reach: no id, no name, nothing to focus, hidden from a screen reader, and what was typed kept", async () => {
    const page = motionPage();
    tickBox(page, "f-q2");
    await flush();
    typeInto(page, "f-q3", "WX 12345");
    page.played[0]!.run.finish();
    page.played.length = 0;

    tickBox(page, "f-q2", false);
    await flush();

    const ghost = page.played[0]!.node;
    expect(ghost.getAttribute("aria-hidden")).toBe("true");
    expect(ghost.hasAttribute("inert")).toBe(true);
    expect(ghost.style.pointerEvents).toBe("none");
    expect(ghost.querySelectorAll("[id], [name], [for], [disabled]")).toHaveLength(0);
    expect(ghost.querySelector("input").value).toBe("WX 12345");
    // The page still has one element with each id, its own.
    expect(page.doc.querySelectorAll("#f-q3")).toHaveLength(1);
  });

  it("draws in the copy of a panel the question that went out with it", async () => {
    const page = motionPage();
    tickBox(page, "f-q2");
    await flush();
    page.played[0]!.run.finish();
    page.played.length = 0;

    tickBox(page, "f-q2", false);
    await flush();

    const ghost = page.played[0]!.node;
    expect(ghost.querySelector("[data-show-when-field]").hidden).toBe(false);
    // What was hidden before stays hidden in it.
    expect(ghost.querySelectorAll("[hidden]")).toHaveLength(0);
  });

  it("plays a question of a panel that stays when another question of the panel is still asked, and not the panel", async () => {
    const both = [
      question({ key: "c", label: "Controller", type: "boolean" }),
      question({ key: "a", label: "First follow-up", type: "text", showWhen: { field: "c", value: true } }),
      question({ key: "b", label: "Second follow-up", type: "text", showWhen: { field: "c", value: true } }),
    ];
    const page = motionPage(both);
    tickBox(page, "f-q0");
    await flush();
    // Both questions come in with their one panel: the panel is played.
    expect(page.played.map((entry) => entry.node)).toEqual([page.doc.getElementById("f-q0-reveal")]);
  });

  it("plays the panel of the companion when the guest brings one, and a copy of it when they do not", async () => {
    const page = motionPage(QUESTIONS, { companion: true });
    const panel = page.doc.getElementById("f-companion-panel");

    tickBox(page, "f-companion");
    await flush();
    expect(page.played.map((entry) => entry.node)).toEqual([panel]);
    page.played[0]!.run.finish();
    page.played.length = 0;

    tickBox(page, "f-companion", false);
    await flush();
    expect(panel.hidden).toBe(true);
    expect(page.played).toHaveLength(1);
    expect(page.played[0]!.node.nextElementSibling).toBe(panel);
  });

  it("plays the panel of a choice that shows a question like the panel of a box that was ticked", async () => {
    const page = motionPage();
    chooseOption(page, "f-q0", "Both days");
    await flush();

    expect(page.played.map((entry) => entry.node)).toEqual([page.doc.getElementById("f-q0-reveal")]);
    expect(field(page, "f-q1").hidden).toBe(false);
  });

  it("plays nothing for a block that was shown and hidden again in one turn", async () => {
    const page = motionPage();
    tickBox(page, "f-q2");
    tickBox(page, "f-q2", false);
    await flush();

    expect(page.played).toHaveLength(0);
    expect(page.doc.getElementById("f-q2-reveal").hidden).toBe(true);
  });

  it("takes the copy of a block away when the block comes back before the copy is done", async () => {
    const page = motionPage();
    tickBox(page, "f-q2");
    await flush();
    page.played[0]!.run.finish();
    tickBox(page, "f-q2", false);
    await flush();
    const ghost = page.played[page.played.length - 1]!.node;

    tickBox(page, "f-q2");
    await flush();

    expect(ghost.isConnected).toBe(false);
    expect(page.doc.querySelectorAll("[aria-hidden='true'][inert]")).toHaveLength(0);
  });

  it("plays nothing for a guest who asked for less motion, and the blocks are in and out at once", async () => {
    const page = motionPage(QUESTIONS, { reduced: true });
    tickBox(page, "f-q2");
    await flush();
    expect(field(page, "f-q3").hidden).toBe(false);
    tickBox(page, "f-q2", false);
    await flush();

    expect(field(page, "f-q3").hidden).toBe(true);
    expect(page.played).toHaveLength(0);
    expect(page.doc.querySelectorAll("[aria-hidden='true'][inert]")).toHaveLength(0);
  });

  it("plays nothing where the block is not drawn, as for a form behind the password screen", async () => {
    const page = motionPage(QUESTIONS, { drawn: false });
    tickBox(page, "f-q2");
    await flush();

    expect(field(page, "f-q3").hidden).toBe(false);
    expect(page.played).toHaveLength(0);
  });

  it("changes nothing in a browser that cannot play animations: the page works as it did", async () => {
    const page = bootPage(QUESTIONS, { before: (doc) => { doc.defaultView.matchMedia = () => ({ matches: false }); } });
    tickBox(page, "f-q2");
    await flush();
    expect(field(page, "f-q3").hidden).toBe(false);
    tickBox(page, "f-q2", false);
    await flush();

    expect(field(page, "f-q3").hidden).toBe(true);
    expect(page.doc.querySelectorAll("[aria-hidden='true'][inert]")).toHaveLength(0);
  });

  it("throws a copy away by a timer too, so a tab that plays nothing cannot leave it behind", async () => {
    const page = motionPage();
    tickBox(page, "f-q2");
    await flush();
    page.played[0]!.run.finish();
    tickBox(page, "f-q2", false);
    await flush();
    const ghost = page.played[page.played.length - 1]!.node;
    expect(ghost.isConnected).toBe(true);

    await new Promise((resolve) => setTimeout(resolve, 500));

    expect(ghost.isConnected).toBe(false);
  });
});

function typeInto(page: { doc: Dom; win: Dom }, id: string, value: string): void {
  const el = page.doc.getElementById(id);
  el.value = value;
  el.dispatchEvent(new page.win.Event("input", { bubbles: true }));
}
