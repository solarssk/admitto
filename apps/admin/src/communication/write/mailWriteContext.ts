import { createContext } from "react";

/** What the blocks of the Write view need to know about the template they are in (they are drawn by Tiptap, so it reaches them through context). */
export interface MailWriteContextValue {
  /** The template cannot be changed (an archived event): the blocks show their fields but take no input. */
  readOnly: boolean;
  /** The image variables this template may use: what the Source of an image block offers. */
  imagePlaceholders: readonly string[];
  /** The picture an image variable stands for, by variable name: a sample, or the real branding. */
  imagePreviews: Readonly<Record<string, string>>;
}

export const MailWriteContext = createContext<MailWriteContextValue>({ readOnly: false, imagePlaceholders: [], imagePreviews: {} });
