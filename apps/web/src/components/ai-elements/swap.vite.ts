// @effect-diagnostics nodeBuiltinImport:off - a Vite plugin, run by Node when the config loads.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import type { Plugin } from "vite-plus";

import type * as MarkdownCodeBlock from "./t3/MarkdownCodeBlock";
import type * as MessageCopyButton from "./t3/MessageCopyButton";
import type * as TimelinePendingApprovalRow from "./t3/TimelinePendingApprovalRow";
import type * as ThreadActivityBanners from "./t3/ThreadActivityBanners";
import type * as TimelineSystemDivider from "./t3/TimelineSystemDivider";
import type * as TimelineWorkEntryRow from "./t3/TimelineWorkEntryRow";
import type * as TimelineWorkGroupRows from "./t3/TimelineWorkGroupRows";
import type * as WorkLog from "./t3/WorkLog";

// Upstream chat modules (components/chat/) the app loads from ours (components/ai-elements/t3/), never in
// tests. Ours re-export the original and take its props from it, so upstream files stay untouched.
// The module types tell knip the swaps are used; the plugin finds them by name.
const swap = <_Module>(name: string) => name;
const AI_ELEMENTS_SWAPS = [
  swap<typeof TimelinePendingApprovalRow>("TimelinePendingApprovalRow"),
  swap<typeof TimelineSystemDivider>("TimelineSystemDivider"),
  swap<typeof MessageCopyButton>("MessageCopyButton"),
  swap<typeof WorkLog>("WorkLog"),
  swap<typeof TimelineWorkGroupRows>("TimelineWorkGroupRows"),
  swap<typeof TimelineWorkEntryRow>("TimelineWorkEntryRow"),
  swap<typeof MarkdownCodeBlock>("MarkdownCodeBlock"),
  swap<typeof ThreadActivityBanners>("ThreadActivityBanners"),
];

const srcDir = NodePath.resolve(
  NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
  "..",
  "..",
);
const slash = (path: string) => path.replaceAll("\\", "/");
const ownDir = slash(NodePath.join(srcDir, "components/ai-elements/"));
const stem = (path: string) => (path.split("/").pop() ?? "").replace(/\.[cm]?[jt]sx?$/, "");

export function aiElementsSwapPlugin(): Plugin {
  const swaps = new Map<string, string>();
  for (const name of AI_ELEMENTS_SWAPS) {
    const from = `components/chat/${name}.tsx`;
    const to = `components/ai-elements/t3/${name}.tsx`;
    const original = NodePath.join(srcDir, from);
    // A renamed or deleted upstream file just ends the swap; T3's own component shows again.
    if (!NodeFS.existsSync(original)) {
      console.warn(`[ai-elements] ${from} is gone, its swap is off`);
      continue;
    }
    swaps.set(slash(original), slash(NodePath.join(srcDir, to)));
  }
  const stems = new Set([...swaps.keys()].map(stem));
  return {
    name: "peeps-ai-elements-swap",
    enforce: "pre",
    apply: (_config, env) => env.mode !== "test" && !process.env.VITEST,
    resolveId: {
      // Only these module names reach the JS hook; every other import stays in the bundler.
      filter: { id: new RegExp(`(?:^|/)(?:${[...stems].join("|")})(?:\\.tsx)?$`) },
      async handler(source, importer, options) {
        if (!importer || !stems.has(stem(source))) return null;
        // Our own files reach the originals.
        if (slash(importer).startsWith(ownDir)) return null;
        const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
        if (!resolved) return null;
        return swaps.get(slash(resolved.id).split("?")[0]!) ?? resolved;
      },
    },
  };
}
