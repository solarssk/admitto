/**
 * The motion of what the form shows only when it is asked for: a question that waits for a condition, the panel that holds such
 * questions, and the panel of the guest's companion. It is written here and put as text into the script of the form
 * (./form-script.ts), inside its function, so it uses the names of that script (`form`, `noMotion`) and the page has no other script for it.
 *
 * The script of the form shows and hides these blocks at once, by setting `hidden`, and takes every decision from that attribute: which
 * question is asked, which is checked, which is sent. This part changes none of it. It watches the attribute and only makes the change
 * gentle: a block that comes in grows from nothing and fades in, a block that goes out shrinks and fades, for `REVEAL_MS`, and the rest of
 * the form moves with it, so nothing jumps.
 *
 * - What comes in is already in the layout when the watcher hears of it. It is played from the look of a block that takes no room (height,
 *   padding, margin and border at nothing) to the size it has, and the gap of the grid it stands in goes with it (a negative margin), so no
 *   gap appears at the first frame.
 * - What goes out is already out of the layout (`hidden` is `display: none`). A copy of how it looked takes its place, shrinks and fades, and
 *   is thrown away. The copy has no id, no name and nothing to focus (`inert`, `aria-hidden`), keeps what was typed, and is taken out also by
 *   a timer, so a tab that does not play animations cannot leave it behind. The element itself is never delayed, so the page script sees
 *   the state it set.
 * - Only the outermost block of a change is played: a question that comes in with its panel is part of the panel.
 * - A block that goes out while it is still coming in goes out from how far it had come, and a block that comes back while its copy is still
 *   going out grows from how far the copy had shrunk: the look of a run at this moment is read from how far it has got (`revealReached`),
 *   so the rest of the form does not jump when a guest changes their mind within the 240 ms.
 * - The copy has none of the attributes by which the form picks out these blocks (`revealUnmark`). The form counts the questions of a panel
 *   that are not hidden, and a copy that still waited for a condition would count as one that is asked.
 * - What counts is the net change since the last look, so a block that was ticked and unticked in one turn does not move.
 * - Nothing is played while the page loads (the watcher starts after the first look at the form), for a guest who asked for less motion
 *   (`noMotion`), where the browser has no Web Animations, or where the block is not drawn at all (the form is behind the password
 *   screen, or a block of a closed panel): then it is the switch the script made.
 * - No transform and no `fill` on what comes in: a transform that is left behind makes its element the containing block of the lists
 *   that are `position: fixed` inside it (see the trap noted for `reg-enter`), and the end state of a block is the one it has anyway.
 */
export const REVEAL_SCRIPT = `
  // What the form asks only when a condition is met is shown and hidden by the code above with the attribute hidden, at once, and every
  // decision is taken from that attribute. This part changes none of it: it watches the attribute and makes the change gentle (see
  // ./form-reveal-script.ts). It is started after the first look at the form, so that nothing moves while the page loads.
  var REVEAL_MS = 240;
  var REVEAL_EASE = "cubic-bezier(0.22, 0.61, 0.36, 1)";
  var revealItems = Array.prototype.slice.call(form.querySelectorAll("[data-show-when-field], [data-reveal], [data-companion-panel]"));
  var revealShown = revealItems.map(function (node) { return !node.hidden; });
  var revealGhosts = revealItems.map(function () { return null; });
  // The run that is playing for each block, with its first and its last look: what comes in plays on the block, what goes out on its copy.
  var revealRuns = revealItems.map(function () { return null; });
  // The attributes by which the form picks out these blocks. The form counts the questions of a panel that are not hidden, so a copy that
  // kept them would be one more question that is asked: the copy has none.
  var REVEAL_MARKS = ["data-show-when-field", "data-reveal", "data-companion-panel"];

  function revealRendered(node) {
    return !!node && node.getClientRects().length > 0;
  }

  // One keyframe: how opaque the block is, and its size (the height and what adds to it).
  function revealLook(opacity, size) {
    var look = { opacity: opacity };
    for (var key in size) look[key] = size[key];
    return look;
  }

  function revealSize(node) {
    var style = window.getComputedStyle(node);
    return {
      height: style.height,
      paddingTop: style.paddingTop,
      paddingBottom: style.paddingBottom,
      marginTop: style.marginTop,
      marginBottom: style.marginBottom,
      borderTopWidth: style.borderTopWidth,
      borderBottomWidth: style.borderBottomWidth
    };
  }

  // The look of a block that takes no room. The gap of the grid it stands in goes with it, so that nothing jumps by one gap.
  function revealShut(node) {
    var gap = parseFloat(window.getComputedStyle(node.parentNode).rowGap) || 0;
    return {
      height: "0px",
      paddingTop: "0px",
      paddingBottom: "0px",
      marginTop: -gap + "px",
      marginBottom: "0px",
      borderTopWidth: "0px",
      borderBottomWidth: "0px"
    };
  }

  function revealUnmark(copy) {
    REVEAL_MARKS.forEach(function (mark) { copy.removeAttribute(mark); });
  }

  // The look a run has at this moment: between its first and its last look, as far as it has got (its progress is the one after the easing,
  // which is how far the look has moved). Nothing when there is no run, or when the browser does not say how far it is.
  function revealReached(record) {
    var effect = record && record.run.effect;
    if (!effect || typeof effect.getComputedTiming !== "function") return null;
    var progress = effect.getComputedTiming().progress;
    if (typeof progress !== "number") return null;
    var look = {};
    for (var key in record.from) {
      var from = parseFloat(record.from[key]);
      var to = parseFloat(record.to[key]);
      if (isNaN(from) || isNaN(to)) return null;
      var value = from + (to - from) * progress;
      look[key] = key === "opacity" ? value : value + "px";
    }
    return look;
  }

  function revealStop(node) {
    if (node.getAnimations) node.getAnimations().forEach(function (run) { run.cancel(); });
  }

  function revealForget(index) {
    var ghost = revealGhosts[index];
    if (ghost && ghost.parentNode) ghost.parentNode.removeChild(ghost);
    revealGhosts[index] = null;
    revealRuns[index] = null;
  }

  // What comes in is in the layout already: it grows from nothing to the size it has, and fades in. When its copy was still going out, it
  // grows from how far the copy had shrunk, so that nothing jumps. It lets the clipping go only when its own run is the one that ended: a
  // run that was cancelled is told so a frame later, when a newer run may have begun.
  function revealIn(index) {
    var node = revealItems[index];
    var back = revealReached(revealRuns[index]);
    revealForget(index);
    if (!revealRendered(node)) return;
    revealStop(node);
    var size = revealSize(node);
    node.style.overflow = "hidden";
    var first = back || revealLook(0, revealShut(node));
    var last = revealLook(1, size);
    var run = node.animate([first, last], { duration: REVEAL_MS, easing: REVEAL_EASE });
    var record = { run: run, from: first, to: last };
    revealRuns[index] = record;
    var settle = function () {
      if (revealRuns[index] !== record) return;
      revealRuns[index] = null;
      node.style.overflow = "";
    };
    run.onfinish = settle;
    run.oncancel = settle;
  }

  // What goes out is out of the layout already: a copy of how it looked takes its place, shrinks and fades, and is thrown away. The list
  // leaving is everything that went out in this turn, so that a block inside the copy that went out with it is drawn in the copy. A block
  // that was still coming in goes out from how far it had come: its run is read before it is stopped.
  function revealOut(index, leaving) {
    var node = revealItems[index];
    var reached = revealReached(revealRuns[index]);
    revealStop(node);
    revealRuns[index] = null;
    node.style.overflow = "";
    if (!revealRendered(node.parentNode)) return;
    revealForget(index);
    var ghost = node.cloneNode(true);
    var originals = node.querySelectorAll("*");
    var copies = ghost.querySelectorAll("*");
    ghost.hidden = false;
    revealUnmark(ghost);
    for (var i = 0; i < originals.length; i++) {
      var copy = copies[i];
      if (leaving.indexOf(originals[i]) !== -1) copy.hidden = false;
      revealUnmark(copy);
      copy.removeAttribute("id");
      copy.removeAttribute("name");
      copy.removeAttribute("for");
      copy.removeAttribute("disabled");
      if (copy.tagName === "INPUT" || copy.tagName === "TEXTAREA" || copy.tagName === "SELECT") {
        copy.value = originals[i].value;
        copy.checked = originals[i].checked;
      }
    }
    ghost.removeAttribute("id");
    ghost.setAttribute("aria-hidden", "true");
    ghost.setAttribute("inert", "");
    ghost.style.pointerEvents = "none";
    node.parentNode.insertBefore(ghost, node);
    revealGhosts[index] = ghost;
    var size = revealSize(ghost);
    ghost.style.overflow = "hidden";
    var first = reached || revealLook(1, size);
    var last = revealLook(0, revealShut(ghost));
    var run = ghost.animate([first, last], { duration: REVEAL_MS, easing: REVEAL_EASE, fill: "forwards" });
    var record = { run: run, from: first, to: last };
    revealRuns[index] = record;
    var drop = function () {
      if (revealGhosts[index] === ghost) revealGhosts[index] = null;
      if (revealRuns[index] === record) revealRuns[index] = null;
      if (ghost.parentNode) ghost.parentNode.removeChild(ghost);
    };
    run.onfinish = drop;
    run.oncancel = drop;
    setTimeout(drop, REVEAL_MS + 200);
  }

  // Looks at which blocks changed since the last look, and plays the outermost of what came in and of what went out.
  function revealChanged() {
    var entering = [];
    var leaving = [];
    revealItems.forEach(function (node, index) {
      var shown = !node.hidden;
      if (shown === revealShown[index]) return;
      revealShown[index] = shown;
      (shown ? entering : leaving).push(node);
    });
    if (entering.length === 0 && leaving.length === 0) return;
    if (noMotion() || typeof Element.prototype.animate !== "function") return;
    function outermost(list) {
      return list.filter(function (node) {
        return !list.some(function (other) { return other !== node && other.contains(node); });
      });
    }
    outermost(entering).forEach(function (node) { revealIn(revealItems.indexOf(node)); });
    outermost(leaving).forEach(function (node) { revealOut(revealItems.indexOf(node), leaving); });
  }
  if (typeof window.MutationObserver === "function") {
    new MutationObserver(revealChanged).observe(form, { subtree: true, attributes: true, attributeFilter: ["hidden"] });
  }
`;
