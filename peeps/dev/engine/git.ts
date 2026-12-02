// git work for Peeps Dev. the app folder always sits on a "build commit": the branch's commit plus
// the Peeps brand, made locally without touching the folder. that way switching versions is a plain
// git checkout that writes only the files that really changed, and `git status` stays clean unless
// a person edited something.

import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { applyDevBrand, BADGE_DIR, DEV_BRAND_FILES } from "./devBrand.ts";
import { CommandError, run, type Env } from "./run.ts";

const GENERATED = "apps/web/src/routeTree.gen.ts";
const BUILD_SUBJECT = "Peeps Dev build of ";

export interface GitConfig {
  readonly git: string;
  readonly node: string;
  readonly repoUrl: string;
  readonly appDir: string;
  readonly tempDir: string;
  readonly badgeScript: string;
  readonly env: Env;
}

export interface BranchInfo {
  readonly branch: string;
  readonly commit: string;
  readonly subject: string;
  readonly date: number;
}

export class BrandError extends Error {}

export class Git {
  readonly config: GitConfig;
  constructor(config: GitConfig) {
    this.config = config;
  }

  run(
    args: readonly string[],
    options: { cwd?: string; env?: Env; input?: string; timeoutMs?: number } = {},
  ) {
    return run(
      this.config.git,
      [
        // never ask for a sign-in (the repo is public), never convert line ends (the brand script
        // matches exact text), never run hooks, never start maintenance behind our back
        ...["-c", "credential.helper="],
        ...["-c", "core.autocrlf=false"],
        ...["-c", "core.longpaths=true"],
        ...["-c", "core.hooksPath=/dev/null"],
        ...["-c", "maintenance.auto=false"],
        ...["-c", "gc.auto=0"],
        // git for windows caches folder listings during a checkout. files the same checkout just
        // fetched are then "missing", and it still exits 0. took a while to find
        ...["-c", "core.fscache=false"],
        ...["-c", "advice.detachedHead=false"],
        ...args,
      ],
      {
        cwd: options.cwd ?? this.config.appDir,
        env: {
          ...this.config.env,
          GIT_TERMINAL_PROMPT: "0",
          GCM_INTERACTIVE: "never",
          ...options.env,
        },
        timeoutMs: options.timeoutMs ?? 180_000,
        label: `git ${args[0]}`,
        ...(options.input === undefined ? {} : { input: options.input }),
      },
    );
  }

  async out(args: readonly string[], options: Parameters<Git["run"]>[1] = {}) {
    return (await this.run(args, options)).trim();
  }

  async clone(branch: string) {
    const { appDir, repoUrl } = this.config;
    const partial = `${appDir}.partial`;
    NodeFS.rmSync(partial, { recursive: true, force: true });
    await this.run(
      ["clone", "-q", "--filter=blob:none", "--no-checkout", "--no-tags", repoUrl, partial],
      { cwd: NodePath.dirname(appDir), timeoutMs: 900_000 },
    );
    const at = { cwd: partial };
    await this.run(["config", "core.autocrlf", "false"], at);
    await this.run(["config", "core.longpaths", "true"], at);
    // .repos is 24000 files of reference code nothing here builds
    await this.run(["sparse-checkout", "set", "--no-cone", "/*", "!/.repos/"], at);
    await this.run(["rev-parse", `refs/remotes/origin/${branch}`], at);
    NodeFS.appendFileSync(
      NodePath.join(partial, ".git/info/exclude"),
      `/${BADGE_DIR}/version.json\n`,
    );
    NodeFS.renameSync(partial, appDir);
  }

  fetch(timeoutMs?: number) {
    return this.run(
      ["fetch", "-q", "--prune", "--no-tags", "origin"],
      timeoutMs ? { timeoutMs } : {},
    );
  }

  async remoteCommit(branch: string): Promise<string | undefined> {
    const ref = `refs/remotes/origin/${branch}`;
    const found = await this.out(["for-each-ref", "--format=%(objectname) %(refname)", ref]);
    const line = found.split("\n").find((entry) => entry.endsWith(` ${ref}`));
    return line?.split(" ")[0];
  }

  async head(): Promise<string | undefined> {
    try {
      return await this.out(["rev-parse", "--verify", "-q", "HEAD"]);
    } catch {
      return undefined;
    }
  }

  /** The branch commit a build commit was made from, or undefined for any other commit. */
  async sourceOf(commit: string): Promise<string | undefined> {
    const subject = await this.out(["show", "-s", "--format=%s", commit]);
    return subject.startsWith(BUILD_SUBJECT) ? subject.slice(BUILD_SUBJECT.length) : undefined;
  }

  /** What a person changed in the app folder, or undefined when it is untouched. */
  async localChanges(): Promise<string | undefined> {
    // the dev server rewrites this one whenever a screen is added or removed
    if ((await this.out(["ls-files", "-m", "--", GENERATED])) !== "") {
      await this.run(["checkout", "-q", "--", GENERATED]);
    }
    const status = await this.out(["status", "--porcelain", "--untracked-files=normal"]);
    if (status !== "") return status;
    const head = await this.head();
    if (head !== undefined && (await this.sourceOf(head)) === undefined) return "own commits";
    return undefined;
  }

  async describe(commit: string): Promise<{ subject: string; date: number }> {
    const [date = "0", subject = ""] = (
      await this.out(["show", "-s", "--format=%ct%n%s", commit])
    ).split("\n");
    return { subject, date: Number(date) * 1000 };
  }

  async changedFiles(from: string, to: string): Promise<string[]> {
    const listed = await this.out(["diff", "--name-only", "--no-renames", "-z", from, to]);
    return listed.split("\0").filter((file) => file !== "");
  }

  readFile(commit: string, file: string) {
    return this.run(["show", `${commit}:${file}`]);
  }

  /** Changes when dependencies have to be installed again. */
  async dependencyKey(commit: string): Promise<string> {
    const listed = await this.out([
      ...["ls-tree", commit, "--"],
      ...["pnpm-lock.yaml", "pnpm-workspace.yaml", ".pnpmfile.cjs", "patches", "package.json"],
    ]);
    return listed
      .split("\n")
      .map((line) => line.split(/\s+/)[2] ?? "")
      .join("-");
  }

  #checkingOut: Promise<unknown> = Promise.resolve();
  #marker = () => NodePath.join(this.config.appDir, ".git/peeps-dev-moving");

  async checkout(commit: string) {
    const before = await this.head();
    // everything that needs the network comes first, while the folder is still untouched
    await this.#downloadChanges(before, commit);
    NodeFS.writeFileSync(this.#marker(), `${before ?? ""} ${commit}`);
    // refuses instead of overwriting local edits
    const moving = this.#move(commit);
    this.#checkingOut = moving.catch(() => undefined);
    await moving;
    NodeFS.rmSync(this.#marker(), { force: true });
  }

  async #downloadChanges(before: string | undefined, commit: string) {
    if (before === undefined || (await this.out(["ls-files", "--", "package.json"])) === "") return;
    const raw = await this.out(["diff-tree", "-r", "--no-renames", "--raw", "-z", before, commit]);
    const changed = [...raw.matchAll(/:\d+ \d+ [0-9a-f]+ ([0-9a-f]+) /g)].map((match) => match[1]);
    await this.#download(changed.filter((id) => id !== undefined));
  }

  async #move(commit: string) {
    await this.run(["checkout", "-q", "--detach", commit], { timeoutMs: 900_000 });
    // an exit code of 0 is not enough to believe every file is there
    const missing = await this.run(["ls-files", "-d", "-z"]);
    if (missing === "") return;
    await this.run(["checkout", "-q", "--pathspec-from-file=-", "--pathspec-file-nul"], {
      input: missing,
      timeoutMs: 900_000,
    });
    if ((await this.run(["ls-files", "-d", "-z"])) !== "")
      throw new Error("some files are missing");
  }

  /** Downloads the given blobs in one go. git by itself fetches them one at a time, slowly. */
  async #download(ids: readonly string[]) {
    const wanted = [...new Set(ids)].filter((id) => !/^0+$/.test(id));
    if (wanted.length === 0) return;
    // asking about single objects would make git fetch them one by one. listing what is here does not
    const here = await this.run([
      ...["cat-file", "--batch-all-objects", "--unordered"],
      "--batch-check=%(objectname)",
    ]);
    const known = new Set(here.split("\n"));
    const missing = wanted.filter((id) => !known.has(id));
    if (missing.length === 0) return;
    await this.run(
      [
        ...["-c", "fetch.negotiationAlgorithm=noop"],
        ...["fetch", "-q", "origin", "--no-tags", "--no-write-fetch-head"],
        ...["--recurse-submodules=no", "--filter=blob:none", "--stdin"],
      ],
      { input: `${missing.join("\n")}\n`, timeoutMs: 900_000 },
    );
  }

  /** Every download adds a pack file. Tidies up once there are many. */
  async tidy() {
    const packs = NodeFS.readdirSync(NodePath.join(this.config.appDir, ".git/objects/pack"));
    if (packs.filter((file) => file.endsWith(".pack")).length < 80) return;
    await this.run(["gc", "-q"], { timeoutMs: 900_000 });
  }

  /** Closing waits for a checkout in progress: half of one looks like someone's edits. */
  async settled() {
    await this.#checkingOut;
  }

  /**
   * A checkout that was cut off (power loss, task manager) leaves a mix of both versions. It is
   * finished only when every odd file is exactly one of the two, so nobody's edit is ever lost.
   */
  async finishInterruptedCheckout() {
    if (!NodeFS.existsSync(this.#marker())) return;
    const [from = "", to = ""] = NodeFS.readFileSync(this.#marker(), "utf8").split(" ");
    NodeFS.rmSync(NodePath.join(this.config.appDir, ".git/index.lock"), { force: true });
    const head = (await this.head()) ?? "";
    // a commit of their own on top is theirs to keep
    if (head !== from && head !== to) return;
    const status = await this.run(["status", "--porcelain", "-z", "--untracked-files=all"]);
    if (status === "" && (await this.out(["ls-files", "--", "package.json"])) !== "") {
      NodeFS.rmSync(this.#marker(), { force: true });
      return;
    }
    const odd = status
      .split("\0")
      .filter((entry) => entry !== "")
      .map((entry) => entry.slice(3));
    for (const file of odd) {
      const full = NodePath.join(this.config.appDir, file);
      if (!NodeFS.existsSync(full)) continue;
      const now = await this.out(["hash-object", "--", file]);
      const known = await Promise.all(
        [from, to].map((commit) =>
          this.out(["rev-parse", "-q", "--verify", `${commit}:${file}`]).catch(() => ""),
        ),
      );
      if (!known.includes(now)) return;
    }
    await this.run(["checkout", "-q", "-f", "--detach", to || from], { timeoutMs: 900_000 });
    NodeFS.rmSync(this.#marker(), { force: true });
  }

  /** Branches of the fork that carry Peeps and have work that is not in `base` yet. */
  async tryableBranches(base: string): Promise<BranchInfo[]> {
    const listed = await this.out([
      "for-each-ref",
      `--no-merged=refs/remotes/origin/${base}`,
      "--sort=-committerdate",
      "--format=%(refname:lstrip=3)%09%(objectname)%09%(committerdate:unix)%09%(contents:subject)",
      "refs/remotes/origin",
    ]);
    const result: BranchInfo[] = [];
    for (const line of listed.split("\n")) {
      const [branch, commit, date, subject] = line.split("\t");
      if (!branch || !commit || branch === "HEAD" || branch === base) continue;
      try {
        await this.run(["cat-file", "-e", `${commit}:peeps/brand/brand.ts`]);
      } catch {
        // from before Peeps: plain T3 Code, not something to test here
        continue;
      }
      result.push({ branch, commit, date: Number(date) * 1000, subject: subject ?? "" });
    }
    return result;
  }

  /** Makes the build commit for a branch commit. Same input, same result, no files touched. */
  async buildCommit(source: string): Promise<string> {
    const temp = NodeFS.mkdtempSync(NodePath.join(this.config.tempDir, "brand-"));
    try {
      const tree = NodePath.join(temp, "tree");
      NodeFS.mkdirSync(tree);
      const env = { GIT_INDEX_FILE: NodePath.join(temp, "index") };
      await this.run(["read-tree", source], { env });
      const take = async (files: readonly string[]) => {
        const listed = await this.out(["ls-tree", "-r", source, "--", ...files]);
        await this.#download(listed.split("\n").map((line) => line.split(/\s+/)[2] ?? "0"));
        await this.run(
          [
            ...["--work-tree", tree, "checkout", source],
            ...["--pathspec-from-file=-", "--pathspec-file-nul"],
          ],
          { env, input: files.join("\0") },
        );
      };
      await take(["peeps"]);
      const brandScript = NodePath.join(tree, "peeps/brand/brand.ts");
      const branded = await this.#brandedFiles(brandScript);
      const known = new Set(
        (await this.out(["ls-tree", "-r", "-z", "--name-only", source])).split("\0"),
      );
      const wanted = [...new Set([...branded, ...DEV_BRAND_FILES])].filter((file) =>
        known.has(file),
      );
      await take(wanted);
      await this.#applyBrand(brandScript);
      const extra = applyDevBrand(tree, this.config.badgeScript);
      const changed = [...new Set([...branded.filter((file) => known.has(file)), ...extra])];
      await this.run(
        ["--work-tree", tree, "add", "-f", "--pathspec-from-file=-", "--pathspec-file-nul"],
        { env, input: changed.join("\0") },
      );
      // missing-ok: without it git downloads every file of the repo, .repos too, just to look at it
      const treeId = await this.out(["write-tree", "--missing-ok"], { env });
      const date = `${await this.out(["show", "-s", "--format=%ct", source])} +0000`;
      const identity = { NAME: "Peeps Dev", EMAIL: "peeps-dev@localhost", DATE: date };
      const who: Env = {};
      for (const [key, value] of Object.entries(identity)) {
        who[`GIT_AUTHOR_${key}`] = value;
        who[`GIT_COMMITTER_${key}`] = value;
      }
      return await this.out(
        ["commit-tree", treeId, "-p", source, "-m", `${BUILD_SUBJECT}${source}`],
        { env: who },
      );
    } finally {
      NodeFS.rmSync(temp, { recursive: true, force: true });
    }
  }

  async #brandedFiles(brandScript: string): Promise<string[]> {
    const url = JSON.stringify(NodeURL.pathToFileURL(brandScript).href);
    const listed = await run(
      this.config.node,
      [
        "--input-type=module",
        "-e",
        `const b = await import(${url}); console.log(JSON.stringify([...b.EDITS.map((e) => e.file), ...b.COPIES.map((c) => c.to)]))`,
      ],
      { cwd: NodePath.dirname(brandScript), env: this.config.env, timeoutMs: 60_000 },
    );
    return [...new Set(JSON.parse(listed) as string[])];
  }

  async #applyBrand(brandScript: string) {
    try {
      await run(this.config.node, [brandScript], {
        cwd: NodePath.dirname(brandScript),
        env: this.config.env,
        timeoutMs: 60_000,
      });
    } catch (cause) {
      throw new BrandError(cause instanceof CommandError ? cause.output : String(cause));
    }
  }
}
