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
  run: { onfinish: (() => void) | null; oncancel: (() => void) | null; finish: () => void; progress: number };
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

/** A choice with a follow-up for two of its options, in one panel: f-q0 the choice, f-q1 "Hotel name" (for "Both days"), f-q2 "Train ticket" (for "Day 1 only"), the panel f-q0-reveal. */
const DAYS: FormQuestion[] = [
  question({ key: "day", label: "Which days will you attend?", type: "select", options: ["Both days", "Day 1 only", "Day 2 only"] }),
  question({ key: "hotel", label: "Hotel name", type: "text", showWhen: { field: "day", value: "Both days" } }),
  question({ key: "train", label: "Train ticket", type: "text", showWhen: { field: "day", value: "Day 1 only" } }),
];

/** What a browser measures for every block: 100 px high, 10 px of padding, 1 px of border, and a gap of 8 px in the grid. jsdom measures nothing. */
const sized = (doc: Dom) => {
  doc.defaultView.getComputedStyle = () => ({
    height: "100px",
    paddingTop: "10px",
    paddingBottom: "10px",
    marginTop: "0px",
    marginBottom: "0px",
    borderTopWidth: "1px",
    borderBottomWidth: "1px",
    rowGap: "8px",
    getPropertyValue: () => "",
  });
};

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
          /** How far the run has got, after the easing: the test sets it. */
          progress: 0,
          onfinish: null as (() => void) | null,
          oncancel: null as (() => void) | null,
          effect: { getComputedTiming: () => ({ progress: run.progress }) },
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
    expect(ghost.querySelector("[data-field]").hidden).toBe(false);
    // What was hidden before stays hidden in it.
    expect(ghost.querySelectorAll("[hidden]")).toHaveLength(0);
  });

  it("plays the one panel of two questions that come in together, and not the questions", async () => {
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

  it("plays the question that changes inside a panel that stays open, and not the panel: one comes in and a copy of the other goes out", async () => {
    const page = motionPage(DAYS);
    chooseOption(page, "f-q0", "Both days");
    await flush();
    page.played.forEach((entry) => entry.run.finish());
    page.played.length = 0;

    chooseOption(page, "f-q0", "Day 1 only");
    await flush();

    const panel = page.doc.getElementById("f-q0-reveal");
    const playedOn = page.played.map((entry) => entry.node);
    expect(panel.hidden).toBe(false);
    expect(playedOn).toHaveLength(2);
    expect(playedOn).not.toContain(panel);
    expect(playedOn).toContain(field(page, "f-q2"));
    expect(playedOn.some((node) => node.nextElementSibling === field(page, "f-q1") && node !== field(page, "f-q1"))).toBe(true);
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

  it("sends a block that goes out while it is still coming in from how far it had come, not from its full size", async () => {
    const page = motionPage(QUESTIONS, { before: sized });
    tickBox(page, "f-q2");
    await flush();
    // Half way, after the easing: half of the height, of the padding and of the border, and half of the gap that went with it.
    page.played[0]!.run.progress = 0.5;
    page.played.length = 0;

    tickBox(page, "f-q2", false);
    await flush();

    expect(page.played).toHaveLength(1);
    expect(page.played[0]!.keyframes[0]).toMatchObject({ opacity: 0.5, height: "50px", paddingTop: "5px", paddingBottom: "5px", marginTop: "-4px", borderTopWidth: "0.5px" });
    expect(page.played[0]!.keyframes[1]).toMatchObject({ opacity: 0, height: "0px" });
  });

  it("grows a block that comes back while its copy is still going out from how far the copy had shrunk", async () => {
    const page = motionPage(QUESTIONS, { before: sized });
    tickBox(page, "f-q2");
    await flush();
    page.played[0]!.run.finish();
    tickBox(page, "f-q2", false);
    await flush();
    // The copy has gone a quarter of the way from its size to nothing.
    page.played[page.played.length - 1]!.run.progress = 0.25;
    page.played.length = 0;

    tickBox(page, "f-q2");
    await flush();

    expect(page.played).toHaveLength(1);
    expect(page.played[0]!.node).toBe(page.doc.getElementById("f-q2-reveal"));
    expect(page.played[0]!.keyframes[0]).toMatchObject({ opacity: 0.75, height: "75px", paddingTop: "7.5px", marginTop: "-2px" });
    expect(page.played[0]!.keyframes[1]).toMatchObject({ opacity: 1, height: "100px" });
  });

  it("starts from the whole look when the browser does not say how far a run has got: nothing is read that is not there", async () => {
    const page = motionPage(QUESTIONS, {
      before: (doc) => {
        sized(doc);
        const animate = doc.defaultView.Element.prototype.animate;
        doc.defaultView.Element.prototype.animate = function (this: Dom, ...args: unknown[]) {
          const run = animate.apply(this, args);
          run.effect = undefined;
          return run;
        };
      },
    });
    tickBox(page, "f-q2");
    await flush();
    page.played[0]!.run.progress = 0.5;
    page.played.length = 0;

    tickBox(page, "f-q2", false);
    await flush();

    expect(page.played[0]!.keyframes[0]).toMatchObject({ opacity: 1, height: "100px" });
  });

  it("does not let a run that was stopped clear the clipping of the run that took its place", async () => {
    const page = motionPage();
    tickBox(page, "f-q2");
    await flush();
    const first = page.played[0]!;
    tickBox(page, "f-q2", false);
    await flush();
    tickBox(page, "f-q2");
    await flush();
    const panel = page.doc.getElementById("f-q2-reveal");
    const second = page.played[page.played.length - 1]!;
    expect(second.node).toBe(panel);
    expect(panel.style.overflow).toBe("hidden");

    // The browser tells the first run that it was cancelled a frame after the second one began.
    first.run.oncancel?.();
    expect(panel.style.overflow).toBe("hidden");

    second.run.finish();
    expect(panel.style.overflow).toBe("");
  });

  it("gives the copy none of the attributes by which the form picks out its blocks, on the copy and on all it holds", async () => {
    const page = motionPage();
    tickBox(page, "f-q2");
    await flush();
    page.played[0]!.run.finish();
    page.played.length = 0;

    tickBox(page, "f-q2", false);
    await flush();

    const marks = "[data-show-when-field], [data-reveal], [data-companion-panel]";
    const ghost = page.played[0]!.node;
    expect(ghost.matches(marks)).toBe(false);
    expect(ghost.querySelectorAll(marks)).toHaveLength(0);
    // The page keeps its own.
    expect(page.doc.getElementById("f-q2-reveal").hasAttribute("data-reveal")).toBe(true);
    expect(field(page, "f-q3").hasAttribute("data-show-when-field")).toBe(true);
  });

  it("hides the panel as soon as no question of it is asked, though the copy of an earlier question is still going out", async () => {
    const page = motionPage(DAYS);
    chooseOption(page, "f-q0", "Both days");
    await flush();
    page.played.forEach((entry) => entry.run.finish());
    // Three choices in a row, within the time a copy takes to go: arrow keys on a list do it. Nothing finishes in between.
    chooseOption(page, "f-q0", "Day 1 only");
    await flush();
    chooseOption(page, "f-q0", "Day 2 only");
    await flush();

    const panel = page.doc.getElementById("f-q0-reveal");
    expect(field(page, "f-q1").hidden).toBe(true);
    expect(field(page, "f-q2").hidden).toBe(true);
    expect(panel.hidden).toBe(true);
  });
});

function typeInto(page: { doc: Dom; win: Dom }, id: string, value: string): void {
  const el = page.doc.getElementById(id);
  el.value = value;
  el.dispatchEvent(new page.win.Event("input", { bubbles: true }));
}
