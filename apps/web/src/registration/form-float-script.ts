/**
 * The one piece of script that both scripts of the registration page share: the placing of a panel that floats under its box.
 *
 * The first script (./form-script.ts) uses it for the list of a choice, the second (./form-controls-script.ts) for the list of
 * countries and for the calendar and the lists of times. It is written here once and put as text into each script that needs it,
 * so the two scripts stay apart in the page (each is a fixed text that runs on its own) and the code exists in one place.
 *
 * The panel is a fixed layer (the rules are in ./form-style.ts), placed as the staff app places its lists
 * (`useFloatingPlacement`): under the box it belongs to, or above it when the room below is smaller and the room above is larger,
 * inside the visible screen, and no taller than the room it has. Nothing below the box moves, as the panel is out of the flow.
 * A panel that opens upward carries `searchable-select__panel--up`, so the product's motion makes it rise and not drop.
 */
export const FLOAT_PANEL_SCRIPT = String.raw`
  // A panel that floats under its box and follows it while it is open: a scroll of the page moves the box from under the panel,
  // a scroll inside the panel (its lists) does not, and a keyboard that covers the lower part of a phone changes the visual
  // viewport and not the layout one. boxOf gives the box. fit: the panel is as wide as its box.
  function floatPanel(boxOf, panel, fit) {
    var resizer = null;

    function place() {
      var rect = boxOf().getBoundingClientRect();
      var view = window.visualViewport;
      var left = view ? view.offsetLeft : 0;
      var top = view ? view.offsetTop : 0;
      var width = view ? view.width : document.documentElement.clientWidth;
      var height = view ? view.height : window.innerHeight;
      var gap = 4;
      var edge = 8;
      panel.style.maxHeight = "";
      panel.style.overflowY = "";
      if (fit) panel.style.width = rect.width + "px";
      var below = top + height - rect.bottom - gap - edge;
      var above = rect.top - top - gap - edge;
      var up = panel.offsetHeight > below && above > below;
      var room = up ? above : below;
      if (panel.offsetHeight > room) {
        panel.style.maxHeight = Math.max(room, 0) + "px";
        panel.style.overflowY = "auto";
      }
      var y = up ? rect.top - gap - panel.offsetHeight : rect.bottom + gap;
      var x = Math.max(left + edge, Math.min(rect.left, left + width - panel.offsetWidth - edge));
      panel.classList.toggle("searchable-select__panel--up", up);
      panel.style.transform = "translate(" + Math.round(x) + "px, " + Math.round(y) + "px)";
    }

    function onScroll(event) {
      if (!panel.contains(event.target)) place();
    }

    function start() {
      place();
      window.addEventListener("resize", place);
      document.addEventListener("scroll", onScroll, true);
      if (window.visualViewport) {
        window.visualViewport.addEventListener("resize", place);
        window.visualViewport.addEventListener("scroll", place);
      }
      if (typeof ResizeObserver !== "undefined") {
        resizer = new ResizeObserver(place);
        resizer.observe(panel);
      }
    }

    function stop() {
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", onScroll, true);
      if (window.visualViewport) {
        window.visualViewport.removeEventListener("resize", place);
        window.visualViewport.removeEventListener("scroll", place);
      }
      if (resizer) resizer.disconnect();
      resizer = null;
    }

    return { place: place, start: start, stop: stop };
  }
`;
