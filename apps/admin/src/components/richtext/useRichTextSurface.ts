import { useEffect, useRef } from "react";
import type { Editor } from "@tiptap/core";

/** How a rich text editor is named for assistive technology and whether it can be typed in: what its writing surface takes from the page. */
export interface RichTextSurfaceOptions {
  editable: boolean;
  /** The id of the visible label that names the surface, or the name itself when there is no such label. One of the two is given. */
  labelledBy?: string;
  ariaLabel?: string;
  describedBy?: string;
  /** Whether switching between editable and read-only is an update of the editor, which the legal text relies on to report its HTML again; the mail Write view must not (the page would take the template for edited). */
  reportSwitch?: boolean;
  /** What to do with a paste. It returns true when it took the paste over, false to let the editor paste it as it would. */
  onPaste: (event: ClipboardEvent) => boolean;
}

/**
 * Puts a rich text editor's writing surface in order: it is editable or not (by default without an update, so that the page does not take a
 * switch between the two for an edit), it is a multi-line text box with its name and its read-only state, and a paste goes where the editor's
 * use of it says (`onPaste`).
 */
export function useRichTextSurface(editor: Editor | null, { editable, labelledBy, ariaLabel, describedBy, reportSwitch = false, onPaste }: Readonly<RichTextSurfaceOptions>) {
  const pasteRef = useRef(onPaste);
  useEffect(() => {
    pasteRef.current = onPaste;
  });

  useEffect(() => {
    /* v8 ignore next -- the editor is created in the render that asks for it; null is the first draw of Tiptap's own hook only */
    if (!editor) return;
    editor.setEditable(editable, reportSwitch);
  }, [editor, editable, reportSwitch]);

  useEffect(() => {
    /* v8 ignore next */
    if (!editor) return;
    editor.setOptions({
      editorProps: {
        handlePaste: (_view, event) => pasteRef.current(event),
        attributes: {
          ...(labelledBy ? { "aria-labelledby": labelledBy } : {}),
          ...(ariaLabel ? { "aria-label": ariaLabel } : {}),
          "aria-multiline": "true",
          ...(describedBy ? { "aria-describedby": describedBy } : {}),
          ...(editable ? {} : { "aria-readonly": "true" }),
        },
      },
    });
  }, [editor, labelledBy, ariaLabel, describedBy, editable]);
}
