/** Characters that draw nothing, or turn text around, so it can read as something else. */
const UNSEEN =
  /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800\u{e0000}-\u{e0fff}]/gu;
const EMOJI = /^[\p{Extended_Pictographic}\p{Emoji_Modifier}]$/u;
const PICTURE = /^\p{Extended_Pictographic}$/u;
/** 1️⃣ is a digit, a selector and this. */
const KEYCAP = "\u20E3";
const VARIATION = "\uFE0F";
const JOINER = "\u200D";

const codeBefore = (text: string, at: number) =>
  Array.from(text.slice(Math.max(0, at - 2), at)).at(-1);
const codeAt = (text: string, at: number) => Array.from(text.slice(at, at + 2))[0];

/** Part of an emoji that is really there: the one that colours it, or what joins two of them. */
const belongsToEmoji = (char: string, at: number, whole: string) => {
  const before = codeBefore(whole, at) ?? "";
  const after = codeAt(whole, at + 1) ?? "";
  if (char === VARIATION) {
    return /^[#*0-9]$/.test(before) ? after === KEYCAP : PICTURE.test(before);
  }
  if (char !== JOINER) return false;
  const last = before === VARIATION ? (codeBefore(whole, at - 1) ?? "") : before;
  return EMOJI.test(last) && PICTURE.test(after);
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
