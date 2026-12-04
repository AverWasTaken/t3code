// node --test peeps/brand/brand.test.ts

import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeTest from "node:test";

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

NodeTest.describe("brand", () => {
  NodeTest.it("leaves no analytics key, host or usage data notice", () => {
    const root = copyTree();
    NodeAssert.ok(brand(root, true).ok);
    NodeAssert.deepEqual(findTelemetry(root), []);
    const welcome = NodeFS.readFileSync(NodePath.join(root, WELCOME), "utf8");
    NodeAssert.match(welcome, /Welcome to T3 Code/);
    NodeAssert.match(welcome, /This build does not collect usage data/);
    NodeAssert.doesNotMatch(welcome, /pseudonymous/);
    const again = brand(root, true);
    NodeAssert.ok(again.ok, "a second run changes nothing");
    NodeAssert.ok(!again.lines.some((line) => line.startsWith("edit")));
    NodeFS.rmSync(root, { recursive: true, force: true });
  });

  NodeTest.it("stops when the usage data notice changes", () => {
    const root = copyTree();
    const file = NodePath.join(root, WELCOME);
    const text = NodeFS.readFileSync(file, "utf8");
    NodeAssert.ok(brand(root, false).ok);
    NodeFS.writeFileSync(file, text.replace("pseudonymous product", "some product"));
    NodeAssert.ok(!brand(root, false).ok);
    NodeFS.rmSync(root, { recursive: true, force: true });
  });

  NodeTest.it(
    "says T3 Code inside, T3 Code Bots in Windows' lists, and keeps the exe and folders",
    () => {
      const root = copyTree();
      NodeAssert.ok(brand(root, true).ok);
      const read = (file: string) => NodeFS.readFileSync(NodePath.join(root, file), "utf8");
      const build = read("scripts/build-desktop-artifact.ts");
      NodeAssert.ok(build.includes(`"${PEEPS.nightlyDisplayName}" : "${PEEPS.displayName}"`));
      NodeAssert.ok(build.includes("executableName: resolveDesktopProductName(version),"));
      NodeAssert.ok(build.includes(`? "${PEEPS.nightlyName}"\n    : "${PEEPS.name}";`));
      NodeAssert.ok(build.includes(`name: "${PEEPS.packageName}",`));
      NodeAssert.ok(build.includes(`const DESKTOP_APP_ID = "${PEEPS.appId}";`));
      // Window titles, menus, the page title and the in-app name stay upstream's "T3 Code".
      const inside = EDITS.filter((edit) => edit.file !== "scripts/build-desktop-artifact.ts");
      NodeAssert.ok(!inside.some((edit) => edit.find.includes('"T3 Code"')));
      for (const file of [
        "apps/web/src/branding.ts",
        "apps/web/index.html",
        "apps/web/vite.config.ts",
      ]) {
        NodeAssert.ok(!EDITS.some((edit) => edit.file === file), file);
      }
      NodeAssert.deepEqual(COPIES, []);
      NodeAssert.ok(read("apps/desktop/src/app/DesktopStatePaths.ts").includes('".peeps"'));
      NodeFS.rmSync(root, { recursive: true, force: true });
    },
  );

  NodeTest.it("gives the Windows background task its own name and folder", () => {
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

  NodeTest.it(
    "returns a sign-in to the Peeps app only, and to no other scheme, host or page",
    async () => {
      const root = copyTree();
      NodeAssert.ok(brand(root, true).ok);
      const file = NodePath.join(root, "packages/shared/src/providerAuthReturnUrl.ts");
      // Only its check for this computer's own address is needed from there.
      NodeFS.writeFileSync(
        NodePath.join(NodePath.dirname(file), "preview.ts"),
        'export const isLoopbackHost = (host: string) => ["localhost", "127.0.0.1", "[::1]"].includes(host);',
      );
      const branded = await import(NodeURL.pathToFileURL(file).href);
      const upstream = NodePath.join(REPO, "packages/shared/src/providerAuthReturnUrl.ts");
      const before = NodeFS.readFileSync(upstream, "utf8").split("\n");
      const after = NodeFS.readFileSync(file, "utf8").split("\n");
      NodeAssert.equal(after.length, before.length);
      NodeAssert.equal(after.filter((line, index) => line !== before[index]).length, 1);
      const to: (value: string) => string | undefined = branded.providerAuthReturnUrl;
      for (const scheme of [PEEPS.scheme, PEEPS.devScheme]) {
        NodeAssert.equal(
          to(`${scheme}://app/settings/providers?instanceId=work&code=secret`),
          `${scheme}://app/settings/providers?instanceId=work`,
        );
        NodeAssert.equal(to(`${scheme}://app/welcome?code=secret`), `${scheme}://app/welcome`);
      }
      for (const refused of [
        "t3code://app/settings/providers",
        "t3code-dev://app/welcome",
        "peeps://attacker/welcome",
        "peeps://app.evil/welcome",
        "peeps://app:81/welcome",
        "peeps://user@app/welcome",
        "peeps://app/welcome/../evil",
        "peeps://app/bots",
        "peepsx://app/welcome",
        "peeps.evil://app/welcome",
        "https://app/welcome",
        "https://attacker.example/welcome",
        "file:///welcome",
        "javascript:alert(1)//app/welcome",
      ]) {
        NodeAssert.equal(to(refused), undefined, refused);
      }
      NodeAssert.equal(to("http://127.0.0.1:3773/welcome"), "http://127.0.0.1:3773/welcome");
      NodeFS.rmSync(root, { recursive: true, force: true });
    },
  );

  NodeTest.it("clears the app's own sign-in entry on uninstall, never on an update", () => {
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
