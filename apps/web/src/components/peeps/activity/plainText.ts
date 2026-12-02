/** Characters that draw nothing, or turn text around, so it can read as something else. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u{e0000}-\u{e0fff}]/gu;

/** What somebody else wrote, as it is: hidden characters are written out, line breaks stay. */
export const plainText = (text: string) =>
  text
    .replaceAll("\r\n", "\n")
    .replace(UNSEEN, (char) =>
      char === "\n" || char === "\t"
        ? char
        : `[U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}]`,
    );
