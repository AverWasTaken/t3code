/** Characters that draw nothing, or turn text around, so it can read as something else. */
const UNSEEN =
  /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800\u{e0000}-\u{e0fff}]/gu;
const EMOJI = /^[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}#*0-9]$/u;
const VARIATION = "\uFE0F";
const JOINER = "\u200D";

const isEmoji = (char: string | undefined) => char !== undefined && EMOJI.test(char);
const codeBefore = (text: string, at: number) =>
  Array.from(text.slice(Math.max(0, at - 2), at)).at(-1);
const codeAt = (text: string, at: number) => Array.from(text.slice(at, at + 2))[0];

/** Part of an emoji that is really there: the one that colours it, or what joins two of them. */
const belongsToEmoji = (char: string, at: number, whole: string) => {
  if (char === VARIATION) return isEmoji(codeBefore(whole, at));
  if (char !== JOINER) return false;
  const before = codeBefore(whole, at);
  const last = before === VARIATION ? codeBefore(whole, at - 1) : before;
  return isEmoji(last) && isEmoji(codeAt(whole, at + 1));
};

/** What somebody else wrote, as it is: hidden characters are written out, line breaks stay. */
export const plainText = (text: string) =>
  text
    .replaceAll("\r\n", "\n")
    .replace(UNSEEN, (char, at: number, whole: string) =>
      char === "\n" || char === "\t" || belongsToEmoji(char, at, whole)
        ? char
        : `[U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}]`,
    );
