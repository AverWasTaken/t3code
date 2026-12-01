import { assert, describe, it } from "@effect/vitest";

import { formatEnvValue, parseEnvFile, updateEnvFile } from "./envFile.ts";

describe("parseEnvFile", () => {
  it("reads bare, quoted, exported, and commented lines", () => {
    const values = parseEnvFile(
      [
        "# a comment",
        "PLAIN=abc",
        'DOUBLE="has space \\"quoted\\""',
        "SINGLE='$NOT_EXPANDED'",
        "export EXPORTED=yes",
        "TRAILING=value # note",
        "not a line",
        "PLAIN=later wins",
      ].join("\r\n"),
    );
    assert.strictEqual(values.get("PLAIN"), "later wins");
    assert.strictEqual(values.get("DOUBLE"), 'has space "quoted"');
    assert.strictEqual(values.get("SINGLE"), "$NOT_EXPANDED");
    assert.strictEqual(values.get("EXPORTED"), "yes");
    assert.strictEqual(values.get("TRAILING"), "value");
    assert.strictEqual(values.size, 5);
  });
});

describe("updateEnvFile", () => {
  it("adds a header only when it creates the file", () => {
    assert.strictEqual(updateEnvFile("", { A: "1" }, "hello\nworld"), "# hello\n# world\nA=1\n");
    assert.strictEqual(updateEnvFile("B=2\n", { A: "1" }, "hello"), "B=2\nA=1\n");
  });

  it("rewrites in place, drops duplicates, and keeps lines it does not own", () => {
    const before = "# mine\nA=old\nOTHER=keep\nA=dupe\n";
    assert.strictEqual(updateEnvFile(before, { A: "new" }), "# mine\nA=new\nOTHER=keep\n");
  });

  it("removes a name", () => {
    assert.strictEqual(updateEnvFile("A=1\nB=2\n", { A: undefined }), "B=2\n");
    assert.strictEqual(updateEnvFile("A=1\n", { A: undefined }), "");
  });

  it("round-trips values that need quotes", () => {
    const text = updateEnvFile("", { A: 'has "quote" and \\ and #' });
    assert.strictEqual(parseEnvFile(text).get("A"), 'has "quote" and \\ and #');
  });
});

describe("formatEnvValue", () => {
  it("refuses a value that would add a line", () => {
    assert.throws(() => formatEnvValue("ak_x\nEVIL=1"));
  });
});
