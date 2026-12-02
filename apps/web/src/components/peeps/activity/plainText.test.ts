import { expect, it } from "vite-plus/test";

import { plainText } from "./plainText";

it("shows what would not be seen, and keeps the rest", () => {
  expect(plainText("two\r\nlines\tand ünïcode 👍")).toBe("two\nlines\tand ünïcode 👍");
  expect(plainText("a‮b​c\u0007d e\u{e0041}")).toBe("a[U+202E]b[U+200B]c[U+0007]d[U+2028]e[U+E0041]");
});
