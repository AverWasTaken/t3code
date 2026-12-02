// node --test peeps/brand/brand.test.ts

import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { describe, it } from "node:test";

import { findTelemetry } from "../scripts/check-no-telemetry.ts";
import { brand, COPIES, EDITS, PEEPS } from "./brand.ts";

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

  it("gives the Windows background task its own name and folder", () => {
    const root = copyTree();
    NodeAssert.ok(brand(root, true).ok);
    const read = (file: string) => NodeFS.readFileSync(NodePath.join(root, file), "utf8");
    const launcher = read("apps/server/src/serviceLauncher.ts");
    NodeAssert.match(launcher, /=> `peeps-\$\{domain\}-\$\{userName\}`;/);
    const folder = 'localAppData, "peeps", ';
    NodeAssert.ok(launcher.includes(folder));
    NodeAssert.ok(read("apps/server/src/cloud/bootService.ts").includes(folder));
    NodeFS.rmSync(root, { recursive: true, force: true });
  });

  it("clears the app's own sign-in entry on uninstall, never on an update", () => {
    const root = copyTree();
    NodeAssert.ok(brand(root, true).ok);
    const nsh = NodeFS.readFileSync(
      NodePath.join(root, "apps/desktop/resources/installer.nsh"),
      "utf8",
    );
    const macro = nsh.match(/!macro customUnInstall\n([\s\S]*?)!macroend/)?.[1]?.trim() ?? "";
    NodeAssert.match(macro, /^\$\{ifNot\} \$\{isUpdated\}[\s\S]*\$\{endIf\}$/);
    NodeAssert.equal(macro.split(`" "${PEEPS.appId}"`).length - 1, 2);
    NodeAssert.ok(macro.includes('HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Run"'));
    const signIn = NodeFS.readFileSync(
      NodePath.join(REPO, "apps/desktop/src/peeps/signIn.ts"),
      "utf8",
    );
    NodeAssert.ok(signIn.includes(`SIGN_IN_ENTRY = "${PEEPS.appId}"`));
    NodeFS.rmSync(root, { recursive: true, force: true });
  });
});
