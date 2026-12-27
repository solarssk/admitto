import type { InlineImage } from "./types.js";

/** The file name a transport gives a picture that travels inside a message: its content id and the extension of its type. */
export function inlineImageFileName(image: InlineImage): string {
  switch (image.contentType) {
    case "image/jpeg":
      return `${image.contentId}.jpg`;
    case "image/webp":
      return `${image.contentId}.webp`;
    default:
      return `${image.contentId}.png`;
  }
}
