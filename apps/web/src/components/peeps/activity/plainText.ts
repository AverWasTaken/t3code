/** Characters that draw nothing, or turn text around, so it can read as something else. */
const UNSEEN =
  /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800\u{e0000}-\u{e0fff}]/gu;
const EMOJI = /\p{Emoji}$/u;

/** What somebody else wrote, as it is: hidden characters are written out, line breaks stay. */
export const plainText = (text: string) =>
  text.replaceAll("\r\n", "\n").replace(UNSEEN, (char, at: number, whole: string) =>
    char === "\n" ||
    char === "\t" ||
    // The one that makes an emoji colourful, where it belongs.
    (char === "\uFE0F" && EMOJI.test(whole.slice(0, at)))
      ? char
      : `[U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}]`,
  );
