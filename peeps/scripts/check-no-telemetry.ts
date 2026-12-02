#!/usr/bin/env node
// Peeps collects no usage data (owner's decision), so a branded tree must hold no analytics key, no
// analytics host and no notice that says otherwise. Also looks at built output when there is any.
// Usage, after peeps/brand/brand.ts: node peeps/scripts/check-no-telemetry.ts [--root <dir>]

import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

// what Peeps ships. the phone app and the website are T3's
const SOURCE_ROOTS = ["apps/web", "apps/server", "apps/desktop", "packages"];
const SKIP_FOLDERS = new Set(["node_modules", "Vendor", ".vite", ".expo"]);
const TEXT = /\.([cm]?[jt]sx?|json|html|css|yml|toml)$/;

const KEY_OR_HOST: readonly RegExp[] = [/phc_[A-Za-z0-9]{20,}/, /ingest\.t3\.codes/];
const NOTICE: readonly RegExp[] = [
  /usage\s+data\s+(T3 Code|Peeps)\s+collects/,
  /collects\s+pseudonymous/,
];
// Upstream's translation catalogs still list the old sentence; without the sentence in a screen
// nothing looks it up. Tests may quote anything.
const NO_NOTICE_CHECK = /(\/i18n\/|\.test\.|\/(dist|dist-electron)\/)/;
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;

export type Found = { readonly file: string; readonly text: string };

export function findTelemetry(root: string): Found[] {
  const found: Found[] = [];
  const visit = (folder: string) => {
    for (const entry of NodeFS.readdirSync(folder, { withFileTypes: true })) {
      const full = NodePath.join(folder, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_FOLDERS.has(entry.name)) visit(full);
        continue;
      }
      if (!entry.isFile() || !TEXT.test(entry.name) || TEST_FILE.test(entry.name)) continue;
      const file = NodePath.relative(root, full).replaceAll("\\", "/");
      const text = NodeFS.readFileSync(full, "utf8");
      const patterns = NO_NOTICE_CHECK.test(file) ? KEY_OR_HOST : [...KEY_OR_HOST, ...NOTICE];
      for (const pattern of patterns) {
        const match = pattern.exec(text);
        if (match) found.push({ file, text: match[0] });
      }
    }
  };
  for (const name of SOURCE_ROOTS) {
    const folder = NodePath.join(root, name);
    if (NodeFS.existsSync(folder)) visit(folder);
  }
  return found;
}

const self = NodeURL.fileURLToPath(import.meta.url);
if (process.argv[1] && NodePath.resolve(process.argv[1]) === self) {
  const index = process.argv.indexOf("--root");
  const root =
    index === -1
      ? NodePath.resolve(NodePath.dirname(self), "../..")
      : NodePath.resolve(process.argv[index + 1] ?? ".");
  const found = findTelemetry(root);
  for (const { file, text } of found) console.error(`${file}: ${text}`);
  if (found.length > 0) {
    console.error("\nPeeps must not ship this. Fix it in peeps/brand/brand.ts.");
    process.exit(1);
  }
  console.log("No analytics key, host or usage data notice.");
}
