import type { BasicSetupOptions } from "@uiw/react-codemirror";

/**
 * The basic setup of every CodeMirror in the admin: its own autocompletion is off (each editor brings its own, or none).
 * It is one object, never written inline in the markup: @uiw/react-codemirror reconfigures the editor whenever this prop is a
 * new object, which builds every extension again and so closes the search panel (Ctrl+F) the moment anything re-renders.
 */
export const CODE_EDITOR_BASIC_SETUP: BasicSetupOptions = { autocompletion: false };
