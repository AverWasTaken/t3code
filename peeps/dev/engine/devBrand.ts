// edits only Peeps Dev gets, on top of peeps/brand: its icon and the badge that says which version
// is running. none of it may stop a start, so a piece whose upstream text moved is just skipped.

import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export const BADGE_DIR = "apps/web/public/peeps-dev";
export const VERSION_FILE = `${BADGE_DIR}/version.json`;
export const BADGE_FILE = `${BADGE_DIR}/badge.js`;
const INDEX_HTML = "apps/web/index.html";
const BADGE_TAG = '    <script src="/peeps-dev/badge.js" defer></script>\n  </head>';

// upstream's dev icons are the T3 blueprint. the launcher's own window uses the same peeps icon
const ICONS: readonly (readonly [from: string, to: string])[] = [
  ["peeps/assets/peeps.ico", "assets/dev/blueprint-windows.ico"],
  ["peeps/assets/peeps.ico", "assets/dev/blueprint-web-favicon.ico"],
];

export const DEV_BRAND_FILES: readonly string[] = [INDEX_HTML, ...ICONS.map(([, to]) => to)];

/** Applies the edits under `root` and returns the files they touched. */
export function applyDevBrand(root: string, badgeScript: string): string[] {
  const touched: string[] = [];
  for (const [from, to] of ICONS) {
    const source = NodePath.join(root, from);
    const target = NodePath.join(root, to);
    if (!NodeFS.existsSync(source) || !NodeFS.existsSync(target)) continue;
    NodeFS.copyFileSync(source, target);
    touched.push(to);
  }
  const indexPath = NodePath.join(root, INDEX_HTML);
  const html = NodeFS.existsSync(indexPath) ? NodeFS.readFileSync(indexPath, "utf8") : "";
  if (html.split("  </head>").length === 2) {
    NodeFS.writeFileSync(indexPath, html.replace("  </head>", BADGE_TAG));
    NodeFS.mkdirSync(NodePath.join(root, BADGE_DIR), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(root, BADGE_FILE), badgeScript);
    touched.push(INDEX_HTML, BADGE_FILE);
  }
  return touched;
}
