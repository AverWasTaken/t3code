import { expect, it } from "vite-plus/test";

import { plainText } from "./plainText";

it("shows what would not be seen, and keeps the rest", () => {
  expect(plainText("two\r\nlines\tand ünïcode 👍")).toBe("two\nlines\tand ünïcode 👍");
  expect(plainText("a‮b​c\u0007d e\u{e0041}")).toBe("a[U+202E]b[U+200B]c[U+0007]d[U+2028]e[U+E0041]");
});

it("writes out selectors and fillers, but for the one an emoji needs", () => {
  expect(plainText("ok \u2764\uFE0F")).toBe("ok \u2764\uFE0F");
  expect(plainText("o\uFE0Fk\uFE00\uFE01")).toBe("o[U+FE0F]k[U+FE00][U+FE01]");
  expect(plainText("\u034F\u3164\uFFA0\u17B4\u180B\u2800\u{E0100}")).toBe(
    "[U+034F][U+3164][U+FFA0][U+17B4][U+180B][U+2800][U+E0100]",
  );
});

it("leaves emoji whole", () => {
  for (const text of ["👨‍👩‍👧", "❤️‍🔥", "👍🏽", "🏳️‍🌈", "1️⃣", "🇩🇪"]) expect(plainText(text)).toBe(text);
  expect(plainText("a\u200Db")).toBe("a[U+200D]b");
  expect(plainText("1\u200D2 1\uFE0F2 #\u200D*")).toBe("1[U+200D]2 1[U+FE0F]2 #[U+200D]*");
  expect(plainText("👨\u200Dx")).toBe("👨[U+200D]x");
  expect(plainText("👨\uFE0F\uFE0F")).toBe("👨\uFE0F[U+FE0F]");
});
