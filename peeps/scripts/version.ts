#!/usr/bin/env node
// Picks the version for the next Peeps release from the fork's existing releases.
//
//   node peeps/scripts/version.ts --channel nightly|stable --releases <releases.json> \
//     [--date YYYYMMDD] [--github-output]
//
// <releases.json> is `gh api repos/<repo>/releases --paginate` output (one or more JSON arrays).
//
// Peeps has its own version line, 0.0.<S>:
//   nightly  0.0.<S>-nightly.<YYYYMMDD>.<N>   S = last stable + 1, N = last nightly N + 1
//   stable   0.0.<S>                          S = last stable + 1
// so 0.0.1-nightly.20261202.1 < 0.0.1-nightly.20261203.2 < 0.0.1 < 0.0.2-nightly.20261209.3.
// The "-nightly.<8 digits>.<n>" shape is what upstream's build script and updater use to put a
// build on the nightly update channel, so it must stay exactly like this.
//
// Why 0.0.x: this repository also holds the old T3-branded fork nightlies (0.1.x, newest
// 0.1.12-nightly.20261122.107). The desktop updater never downgrades, so as long as Peeps stays
// below those, an old T3-branded install never gets offered a Peeps build.
// The reverse is not covered: a new T3-branded 0.1.x nightly published to this repository (the
// old hp pipeline, ~/t3-fork/update-fork.sh) would be offered to every Peeps nightly install and
// picked by `t3 update`. Nothing but Peeps' workflows may publish here.

import * as fs from "node:fs";

const PEEPS_MAJOR_MINOR = "0.0";
const NIGHTLY = /^v?0\.0\.(\d+)-nightly\.(\d{8})\.(\d+)$/;
const STABLE = /^v?0\.0\.(\d+)$/;

type Release = { readonly tag_name: string; readonly draft?: boolean };

export function resolvePeepsVersion(
  releases: readonly Release[],
  channel: "nightly" | "stable",
  date: string,
): { version: string; tag: string } {
  let lastStable = 0;
  let lastNightly = 0;
  for (const release of releases) {
    const stable = STABLE.exec(release.tag_name);
    if (stable) lastStable = Math.max(lastStable, Number(stable[1]));
    const nightly = NIGHTLY.exec(release.tag_name);
    // Drafts count too: a draft left by an interrupted run still owns its number.
    if (nightly) lastNightly = Math.max(lastNightly, Number(nightly[3]));
  }
  const next = lastStable + 1;
  const version =
    channel === "stable"
      ? `${PEEPS_MAJOR_MINOR}.${next}`
      : `${PEEPS_MAJOR_MINOR}.${next}-nightly.${date}.${lastNightly + 1}`;
  return { version, tag: `v${version}` };
}

function readReleases(file: string): Release[] {
  // `gh api --paginate` concatenates one JSON array per page.
  const text = fs.readFileSync(file, "utf8").trim();
  if (text === "") return [];
  return JSON.parse(`[${text.replace(/\]\s*\[/g, "],[")}]`).flat();
}

function main(argv: readonly string[]) {
  const arg = (name: string) => {
    const i = argv.indexOf(name);
    return i === -1 ? undefined : argv[i + 1];
  };
  const channel = arg("--channel");
  if (channel !== "nightly" && channel !== "stable") {
    throw new Error("--channel must be nightly or stable");
  }
  const releasesFile = arg("--releases");
  if (!releasesFile) throw new Error("--releases <file> is required");
  const date = arg("--date") ?? new Date().toISOString().slice(0, 10).replaceAll("-", "");
  if (!/^\d{8}$/.test(date)) throw new Error("--date must be YYYYMMDD");

  const { version, tag } = resolvePeepsVersion(readReleases(releasesFile), channel, date);
  const name = channel === "stable" ? `Peeps ${version}` : `Peeps Nightly ${version}`;
  const lines = [`version=${version}`, `tag=${tag}`, `name=${name}`];
  if (argv.includes("--github-output") && process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join("\n")}\n`);
  }
  console.log(lines.join("\n"));
}

if (import.meta.main) main(process.argv.slice(2));
