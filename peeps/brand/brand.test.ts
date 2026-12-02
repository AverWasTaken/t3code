// node --test peeps/brand/brand.test.ts

import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { describe, it } from "node:test";

import { findTelemetry } from "../scripts/check-no-telemetry.ts";
import { brand, COPIES, EDITS } from "./brand.ts";

const REPO = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "../..");

/** A copy of just the files the brand touches, so the checkout stays as it is. */
function copyTree(): string {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "peeps-brand-"));
  const files = [...EDITS.map((e) => e.file), ...COPIES.flatMap((c) => [c.from, c.to])];
  for (const file of new Set(files)) {
    const source = NodePath.join(REPO, file);
    if (!NodeFS.existsSync(source)) continue;
    NodeFS.mkdirSync(NodePath.dirname(NodePath.join(root, file)), { recursive: true });
    NodeFS.copyFileSync(source, NodePath.join(root, file));
  }
  return root;
}

const WELCOME = "apps/web/src/components/onboarding/WelcomePage.tsx";

describe("brand", () => {
  it("leaves no analytics key, host or usage data notice", () => {
    const root = copyTree();
    NodeAssert.ok(brand(root, true).ok);
    NodeAssert.deepEqual(findTelemetry(root), []);
    const welcome = NodeFS.readFileSync(NodePath.join(root, WELCOME), "utf8");
    NodeAssert.doesNotMatch(welcome, /Welcome to T3 Code/);
    NodeAssert.match(welcome, /Peeps does not collect usage data/);
    NodeAssert.doesNotMatch(welcome, /pseudonymous/);
    const again = brand(root, true);
    NodeAssert.ok(again.ok, "a second run changes nothing");
    NodeAssert.ok(!again.lines.some((line) => line.startsWith("edit")));
    NodeFS.rmSync(root, { recursive: true, force: true });
  });

  it("stops when the usage data notice changes, but not for plain wording", () => {
    const root = copyTree();
    const file = NodePath.join(root, WELCOME);
    const text = NodeFS.readFileSync(file, "utf8").replace("Welcome to T3 Code", "Hello there");
    NodeFS.writeFileSync(file, text);
    NodeFS.rmSync(NodePath.join(root, "apps/web/src/components/settings/SecretsSettings.tsx"), {
      force: true,
    });
    NodeAssert.ok(brand(root, false).ok);
    NodeFS.writeFileSync(file, text.replace("pseudonymous product", "some product"));
    NodeAssert.ok(!brand(root, false).ok);
    NodeFS.rmSync(root, { recursive: true, force: true });
  });
});
