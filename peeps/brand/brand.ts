#!/usr/bin/env node
// Applies the Peeps identity to an upstream T3 Code tree at build time.
//
// The peeps branch keeps upstream's source files unedited, so daily upstream merges never
// conflict on branding. CI runs this script on the checkout right before it builds. Every
// edit names the exact upstream text it replaces and how often it must appear; if upstream
// changes that text, the script stops and names the file, so the break shows up in the daily
// merge gate instead of in a shipped build.
//
//   node peeps/brand/brand.ts           apply to the repo this file lives in
//   node peeps/brand/brand.ts --check   report what would change, write nothing, fail on drift
//   node peeps/brand/brand.ts --root <dir>
//
// Running it twice is safe: an edit whose replacement is already in place counts as done.

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

export const PEEPS = {
  name: "Peeps",
  nightlyName: "Peeps (Nightly)",
  packageName: "peeps",
  appId: "io.github.averwastaken.peeps",
  scheme: "peeps",
  devScheme: "peeps-dev",
  userDataDir: "peeps",
  devUserDataDir: "peeps-dev",
  homeDirName: ".peeps",
  serviceName: "peeps",
  repository: process.env.PEEPS_REPOSITORY || process.env.GITHUB_REPOSITORY || "AverWasTaken/t3code",
  branch: "peeps",
} as const;

const REPO_URL = `https://github.com/${PEEPS.repository}`;
// Folder names that never exist, so upstream's one-time import of older T3 Code data finds nothing.
const NO_LEGACY = "peeps-no-legacy-import";

type Edit = {
  readonly file: string;
  readonly find: string;
  readonly replace: string;
  /** How often `find` must appear (all are replaced). Default 1; "all" = at least once. */
  readonly count?: number | "all";
  /** Wording only: if upstream drops or rewords it, that is fine and not worth stopping a merge. */
  readonly soft?: true;
  readonly why: string;
};

type Copy = { readonly from: string; readonly to: string; readonly why: string };

// First-run and settings screens where "T3 Code" is this app's name in a sentence. Left alone: text
// about things that really are T3's (its phone app, its theme, its GNOME extension, its reports).
// A changed sentence has no translation, so other languages show it in English.
const WORDING_FILES: readonly string[] = [
  "onboarding/FirstRunGate.tsx",
  ...[
    "BrowserImportWizard.tsx",
    "CaptureShortcutConfig.tsx",
    "ChatGptWelcomeCoordinator.tsx",
    "CliCommandSettingsRow.tsx",
    "CodexSetupSection.tsx",
    "ConnectionsSettings.tsx",
    "DatabaseStorageNotice.tsx",
    "IntegrationsSettings.tsx",
    "KeybindingsSettings.tsx",
    "LocalEnvironmentSetting.tsx",
    "MultipleAccountsNote.tsx",
    "NotificationSettings.tsx",
    "ProviderSettingsForm.tsx",
    "SavedEnvironmentRows.tsx",
    "ScheduledTasksSettings.tsx",
    "SecretsSettings.tsx",
    "SettingsPanels.logic.ts",
    "SnapShotSettings.tsx",
    "UpdateTrackSwitchDialog.tsx",
    "providerStatus.ts",
    "scopedSettings.ts",
    "settingsSearch.ts",
  ].map((file) => `settings/${file}`),
].map((file) => `apps/web/src/components/${file}`);

export const EDITS: readonly Edit[] = [
  // Desktop packaging (electron-builder config built by this script).
  {
    file: "scripts/build-desktop-artifact.ts",
    find: 'const DESKTOP_APP_ID = "com.t3tools.t3code";',
    replace: `const DESKTOP_APP_ID = "${PEEPS.appId}";`,
    why: "app id: Windows install identity, uninstall entry, taskbar grouping",
  },
  {
    file: "scripts/build-desktop-artifact.ts",
    find: '    ? "T3 Code (Nightly)"\n    : (desktopPackageJson.productName ?? "T3 Code");',
    replace: `    ? "${PEEPS.nightlyName}"\n    : "${PEEPS.name}";`,
    why: "product name: exe name, Start menu shortcut, installer title",
  },
  {
    file: "scripts/build-desktop-artifact.ts",
    find: 'artifactName: "T3-Code-${version}-${arch}.${ext}",',
    replace: 'artifactName: "Peeps-${version}-${arch}.${ext}",',
    why: "installer file names",
  },
  {
    file: "scripts/build-desktop-artifact.ts",
    find: '    name: "t3code",\n    version: appVersion,',
    replace: `    name: "${PEEPS.packageName}",\n    version: appVersion,`,
    why: "package name: electron-builder derives the install folder from it",
  },
  {
    file: "scripts/build-desktop-artifact.ts",
    find: '      "T3 Code is an open-source desktop app for coding agents. Work with your existing agent subscriptions, review code changes, and run commands in your projects. Connect from desktop, web, or mobile to continue working remotely.",\n    license: "MIT",\n    homepage: "https://t3.codes",\n    author: "T3 Tools",',
    replace: `      "Peeps is an unofficial open-source fork of T3 Code with bots.",\n    license: "MIT",\n    homepage: "${REPO_URL}",\n    author: "${PEEPS.name}",`,
    why: "installer metadata: description, homepage, publisher shown by Windows",
  },
  {
    file: "apps/desktop/resources/installer.nsh",
    find: "'T3 Code (Alpha)', 'T3 Code (Beta)', 'T3 Code (Nightly)'",
    replace: `'${PEEPS.name}', '${PEEPS.nightlyName}'`,
    why: "installer's running-app check looks for these exe names",
  },
  {
    file: "apps/desktop/resources/installer.nsh",
    find: '      ${If} $1 == "T3 Code (Alpha)"\n      ${OrIf} $1 == "T3 Code (Beta)"\n      ${OrIf} $1 == "T3 Code (Nightly)"',
    replace: `      \${If} $1 == "${PEEPS.name}"\n      \${OrIf} $1 == "${PEEPS.nightlyName}"`,
    why: "installer's running-app check looks for these exe names",
  },
  {
    // electron-builder runs the old uninstaller with --updated on every update and reinstall, so the
    // guard keeps the owner's choice there. The entry name is SIGN_IN_ENTRY in
    // apps/desktop/src/peeps/signIn.ts.
    file: "apps/desktop/resources/installer.nsh",
    find: "!macro customInstall\n  !ifndef DO_NOT_CREATE_START_MENU_SHORTCUT",
    replace: [
      "!macro customUnInstall",
      "  ${ifNot} ${isUpdated}",
      `    DeleteRegValue HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Run" "${PEEPS.appId}"`,
      `    DeleteRegValue HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run" "${PEEPS.appId}"`,
      "    ClearErrors",
      "  ${endIf}",
      "!macroend",
      "",
      "!macro customInstall",
      "  # Peeps build",
      "  !ifndef DO_NOT_CREATE_START_MENU_SHORTCUT",
    ].join("\n"),
    why: "uninstalling removes the sign-in entry",
  },

  // Desktop runtime: names, data folders, protocol.
  {
    file: "apps/desktop/src/app/DesktopEnvironment.ts",
    find: 'const APP_BASE_NAME = "T3 Code";',
    replace: `const APP_BASE_NAME = "${PEEPS.name}";`,
    why: "window titles, menus, About box",
  },
  {
    file: "apps/desktop/src/app/DesktopEnvironment.ts",
    find: 'isDevelopment ? "com.t3tools.t3code.dev" : "com.t3tools.t3code",',
    replace: `isDevelopment ? "${PEEPS.appId}.dev" : "${PEEPS.appId}",`,
    why: "Windows AppUserModelID must match the app id",
  },
  {
    file: "apps/desktop/src/app/DesktopUserData.ts",
    find: '      ? { current: "t3code-dev", legacy: "T3 Code (Dev)" }\n      : { current: "t3code-v2", legacy: "T3 Code (Alpha)" };',
    replace: `      ? { current: "${PEEPS.devUserDataDir}", legacy: "${NO_LEGACY}-dev" }\n      : { current: "${PEEPS.userDataDir}", legacy: "${NO_LEGACY}" };`,
    why: "own Electron data folder; never copies T3 Code's profile",
  },
  {
    file: "apps/desktop/src/app/DesktopUserData.ts",
    find: 'path.join(input.appDataDirectory, "t3code", "Local State")',
    replace: `path.join(input.appDataDirectory, "${NO_LEGACY}", "Local State")`,
    why: "never copies T3 Code's Windows safeStorage keys",
  },
  {
    file: "apps/desktop/src/app/DesktopLegacyLocalStorage.ts",
    find: 'const V1_PROFILE_NAMES = ["T3 Code (Alpha)", "t3code"];',
    replace: `const V1_PROFILE_NAMES = ["${NO_LEGACY}"];`,
    why: "never imports T3 Code's old local storage",
  },
  {
    file: "apps/desktop/src/app/DesktopStatePaths.ts",
    find: 'input.joinPath(input.homeDirectory, ".t3"),',
    replace: `input.joinPath(input.homeDirectory, "${PEEPS.homeDirName}"),`,
    why: "desktop's home folder (~/.peeps, not ~/.t3): database, settings, CLI shim",
  },
  {
    file: "apps/desktop/src/electron/ElectronProtocol.ts",
    find: 'const DESKTOP_PRODUCTION_SCHEME = "t3code";\nconst DESKTOP_DEVELOPMENT_SCHEME = "t3code-dev";',
    replace: `const DESKTOP_PRODUCTION_SCHEME = "${PEEPS.scheme}";\nconst DESKTOP_DEVELOPMENT_SCHEME = "${PEEPS.devScheme}";`,
    why: "protocol scheme (peeps://), so links never open T3 Code",
  },
  {
    file: "apps/desktop/src/compileCache.ts",
    find: 'NodePath.join(cacheRoot, "t3code", "compile-cache")',
    replace: `NodePath.join(cacheRoot, "${PEEPS.packageName}", "compile-cache")`,
    why: "own compile cache folder",
  },
  {
    file: "apps/desktop/src/app/DesktopStartupRecovery.ts",
    find: 'const RELEASES_URL = "https://github.com/pingdotgg/t3code/releases";',
    replace: `const RELEASES_URL = "${REPO_URL}/releases";`,
    why: "startup-recovery link points at Peeps releases",
  },

  // Server / CLI.
  {
    file: "apps/server/src/os-jank.ts",
    find: 'return join(yield* HostProcess.HomeDirectory, ".t3");',
    replace: `return join(yield* HostProcess.HomeDirectory, "${PEEPS.homeDirName}");`,
    why: "server/CLI home folder (~/.peeps), separate from T3 Code's ~/.t3",
  },
  {
    file: "apps/server/src/cli/browser.ts",
    find: 'return home ? path.join(home, ".t3") : yield* resolveBaseDir(undefined);',
    replace: `return home ? path.join(home, "${PEEPS.homeDirName}") : yield* resolveBaseDir(undefined);`,
    why: "same home folder under sudo",
  },
  {
    file: "apps/server/src/device/sshDeviceScript.ts",
    find: "const root = path.join(os.homedir(), '.t3', 'device');",
    replace: `const root = path.join(os.homedir(), '${PEEPS.homeDirName}', 'device');`,
    why: "SSH device helper folder on remote machines",
  },
  {
    file: "apps/server/src/device/SshDeviceHost.ts",
    find: '`cd "$HOME/.t3/device/hosts/${owner}" && exec',
    replace: `\`cd "$HOME/${PEEPS.homeDirName}/device/hosts/\${owner}" && exec`,
    why: "SSH device commands run in the Peeps device folder (matches sshDeviceScript.ts)",
  },
  {
    file: "apps/desktop/src/wsl/DesktopWslEnvironment.ts",
    find: `? 'runtime_parent="$HOME/.t3/wsl-runtime"'`,
    replace: `? 'runtime_parent="$HOME/${PEEPS.homeDirName}/wsl-runtime"'`,
    why: "own WSL runtime cache, so Peeps and T3 Code never prune each other's",
  },
  {
    file: "apps/desktop/src/app/DesktopCliCommand.ts",
    find: '      if (!freshInstall) {\n        return yield* logInfo("left the t3 command to Settings on an existing install");\n      }',
    replace:
      '      // Peeps never puts a t3 command on PATH by itself: it could shadow T3 Code\'s.\n      if (freshInstall || !freshInstall) {\n        return yield* logInfo("left the t3 command to Settings (Peeps build)");\n      }',
    why: "no t3 command on PATH on first launch (Settings can still install it)",
  },
  {
    file: "apps/server/src/cliCompileCache.ts",
    find: 'NodePath.join(cacheRoot, "t3code", "compile-cache")',
    replace: `NodePath.join(cacheRoot, "${PEEPS.packageName}", "compile-cache")`,
    why: "own compile cache folder",
  },
  {
    file: "apps/server/src/httpCors.ts",
    find: 'export const DESKTOP_RENDERER_ORIGINS = ["t3code://app", "t3code-dev://app"] as const;',
    replace: `export const DESKTOP_RENDERER_ORIGINS = [\n  "${PEEPS.scheme}://app",\n  "${PEEPS.devScheme}://app",\n  "t3code://app",\n  "t3code-dev://app",\n] as const;`,
    why: "server trusts the Peeps desktop origin (and still T3 Code's)",
  },
  {
    file: "packages/shared/src/codexAuthHandoff.ts",
    find: 'const url = new URL(`${development ? "t3code-dev" : "t3code"}://auth/codex`);',
    replace: `const url = new URL(\`\${development ? "${PEEPS.devScheme}" : "${PEEPS.scheme}"}://auth/codex\`);`,
    why: "Codex sign-in hands back to Peeps, not T3 Code",
  },
  {
    file: "packages/shared/src/codexAuthHandoff.ts",
    find: 'url.protocol !== (development ? "t3code-dev:" : "t3code:") ||',
    replace: `url.protocol !== (development ? "${PEEPS.devScheme}:" : "${PEEPS.scheme}:") ||`,
    why: "Codex sign-in hands back to Peeps, not T3 Code",
  },
  {
    file: "packages/shared/src/providerAuthReturnUrl.ts",
    find: '["t3code:", "t3code-dev:"].includes(url.protocol) && url.host === "app"',
    replace: `["${PEEPS.scheme}:", "${PEEPS.devScheme}:"].includes(url.protocol) && url.host === "app"`,
    why: "a sign-in returns to the Peeps app (and no longer to T3 Code's); hosts and paths stay as they are",
  },
  {
    file: "packages/shared/src/cliRelease.ts",
    find: 'const CLI_RELEASE_REPOSITORY = "pingdotgg/t3code";',
    replace: `const CLI_RELEASE_REPOSITORY = "${PEEPS.repository}";`,
    why: "server/CLI downloads and `t3 update` use Peeps releases (T3CODE_RELEASE_BASE_URL still overrides the download base)",
  },
  {
    file: "apps/server/src/cloud/bootService.ts",
    find: 'const BOOT_SERVICE_NAME = "t3code";',
    replace: `const BOOT_SERVICE_NAME = "${PEEPS.serviceName}";`,
    why: "background service is peeps.service, never replaces T3 Code's",
  },
  {
    file: "apps/server/src/cloud/bootService.ts",
    find: 'export const BOOT_SERVICE_LAUNCHD_LABEL = "com.t3tools.t3code.service";',
    replace: `export const BOOT_SERVICE_LAUNCHD_LABEL = "${PEEPS.appId}.service";`,
    why: "background service id on macOS",
  },
  {
    file: "apps/server/src/cloud/bootService.ts",
    find: 'path.join(localAppData, "t3code", BOOT_SERVICE_TASK_FILE)',
    replace: `path.join(localAppData, "${PEEPS.serviceName}", BOOT_SERVICE_TASK_FILE)`,
    why: "background service task file on Windows",
  },
  {
    file: "apps/server/src/serviceLauncher.ts",
    find: "=> `t3code-${domain}-${userName}`;",
    replace: `=> \`${PEEPS.serviceName}-\${domain}-\${userName}\`;`,
    why: "background task name on Windows, so it never takes over T3 Code's task",
  },
  {
    file: "apps/server/src/serviceLauncher.ts",
    find: 'NodePath.win32.join(localAppData, "t3code", unitName)',
    replace: `NodePath.win32.join(localAppData, "${PEEPS.serviceName}", unitName)`,
    why: "background task file on Windows (same folder as bootService.ts)",
  },
  {
    file: "apps/server/src/cloud/bootService.ts",
    find: "systemctl --user status t3code.service",
    replace: `systemctl --user status ${PEEPS.serviceName}.service`,
    why: "help text names the right service",
  },
  {
    file: "apps/server/src/telemetry/AnalyticsService.ts",
    find: "const enabledAtStartup = Option.getOrElse(telemetryConfig.enabled, () => enabledByDefault);",
    replace:
      'const enabledAtStartup =\n    telemetryConfig.ingestKey !== "" &&\n    Option.getOrElse(telemetryConfig.enabled, () => enabledByDefault);',
    why: "usage analytics never send without an analytics key, and Peeps ships none",
  },
  {
    file: "apps/server/src/telemetry/AnalyticsService.ts",
    find: 'Config.withDefault("phc_XOWci4oZP4VvLiEyrFqkFjP4CZn55mjYYBMREK5Wd6m"),',
    replace: 'Config.withDefault(""),',
    why: "no T3 analytics key in Peeps builds",
  },
  {
    file: "apps/server/src/telemetry/AnalyticsService.ts",
    find: 'Config.withDefault("https://ingest.t3.codes"),',
    replace: 'Config.withDefault(""),',
    why: "no default analytics host (upstream: ingest.t3.codes)",
  },
  {
    file: "apps/server/src/triage/TriageService.ts",
    find: 'const T3CODE_REPOSITORY_URL = "https://github.com/pingdotgg/t3code";',
    replace: `const T3CODE_REPOSITORY_URL = "${REPO_URL}";`,
    why: "in-app triage reads and files issues on the Peeps repo",
  },
  {
    file: "apps/server/src/triage/triagePrompt.ts",
    find: "raw.githubusercontent.com/pingdotgg/t3code/main/",
    replace: `raw.githubusercontent.com/${PEEPS.repository}/${PEEPS.branch}/`,
    why: "triage playbook from the Peeps branch",
  },
  {
    file: "apps/server/src/triage/triagePrompt.ts",
    find: "pingdotgg/t3code",
    replace: PEEPS.repository,
    count: "all",
    why: "in-app triage files issues on the Peeps repo, never upstream",
  },

  // Web UI (also loaded by the desktop app).
  {
    file: "apps/web/src/branding.ts",
    find: 'injectedDesktopAppBranding?.baseName ?? "T3 Code";',
    replace: `injectedDesktopAppBranding?.baseName ?? "${PEEPS.name}";`,
    why: "app name in the browser UI",
  },
  {
    file: "apps/web/vite.config.ts",
    find: 'formatAppDisplayName({ baseName: "T3 Code", stageLabel });',
    replace: `formatAppDisplayName({ baseName: "${PEEPS.name}", stageLabel });`,
    why: "page title",
  },
  {
    file: "apps/web/index.html",
    find: "<title>T3 Code</title>",
    replace: `<title>${PEEPS.name}</title>`,
    why: "page title before scripts run",
  },
  {
    file: "apps/web/index.html",
    find: 'aria-label="T3 Code splash screen"',
    replace: `aria-label="${PEEPS.name} splash screen"`,
    why: "splash screen label",
  },
  {
    file: "apps/web/index.html",
    find: 'alt="T3 Code"',
    replace: `alt="${PEEPS.name}"`,
    why: "splash screen label",
  },
  {
    file: "apps/web/public/manifest.webmanifest",
    find: '"name": "T3 Code",\n  "short_name": "T3 Code",',
    replace: `"name": "${PEEPS.name}",\n  "short_name": "${PEEPS.name}",`,
    why: "installed web app name",
  },
  {
    file: "apps/web/src/components/onboarding/WelcomePage.tsx",
    find: '          T3 Code collects pseudonymous product usage data to improve the app. To opt out, see the{" "}\n          <a\n            className="underline decoration-current/40 underline-offset-2 hover:text-muted-foreground"\n            href={PRIVACY_POLICY_URL}\n            target="_blank"\n            rel="noreferrer noopener"\n          >\n            privacy policy\n          </a>\n          .\n',
    replace: `          ${PEEPS.name} does not collect usage data.\n`,
    why: "first-run footer: T3's usage data notice is false here, analytics are off",
  },
  {
    file: "apps/web/src/components/settings/SettingsPanels.tsx",
    find: "gt`How we handle your data, including the pseudonymous product usage data T3 Code collects.`",
    replace: `gt\`How T3 Code handles your data. ${PEEPS.name} does not collect usage data.\``,
    why: "settings: same false notice; the link goes to T3's policy",
  },
  {
    file: "apps/web/src/components/onboarding/WelcomePage.tsx",
    find: "<T>Welcome to T3 Code</T>",
    replace: `<T>Welcome to ${PEEPS.name}</T>`,
    soft: true,
    why: "first-run title",
  },
  {
    file: "apps/web/src/components/onboarding/WelcomePage.tsx",
    find: "T3 Code can read your <Var>{importSourcesLabel}</Var>",
    replace: `${PEEPS.name} can read your <Var>{importSourcesLabel}</Var>`,
    soft: true,
    why: "first-run project import",
  },
  {
    file: "apps/web/src/components/settings/SettingsPanels.tsx",
    find: "optional tools used by T3 Code.",
    replace: `optional tools used by ${PEEPS.name}.`,
    soft: true,
    why: "settings wording",
  },
  {
    // the form above looks its translation up by this exact text, so the two change together
    file: "packages/provider-opencode/src/settings.ts",
    find: "Leave blank to let T3 Code spawn the server when needed.",
    replace: `Leave blank to let ${PEEPS.name} spawn the server when needed.`,
    soft: true,
    why: "settings wording",
  },
  ...WORDING_FILES.map(
    (file): Edit => ({
      file,
      find: "T3 Code",
      replace: PEEPS.name,
      count: "all",
      soft: true,
      why: "first-run and settings wording",
    }),
  ),
  {
    file: "apps/web/src/components/GitHubStarPrompt.tsx",
    find: 'const REPOSITORY = "pingdotgg/t3code";',
    replace: `const REPOSITORY = "${PEEPS.repository}";`,
    why: "star prompt points at the Peeps repo",
  },
  {
    file: "apps/web/src/lib/bootError.ts",
    find: 'const ISSUE_URL = "https://github.com/pingdotgg/t3code/issues/new";',
    replace: `const ISSUE_URL = "${REPO_URL}/issues/new";`,
    why: "boot error 'report' link goes to the Peeps repo",
  },
];

const ICON = (variant: "peeps" | "peeps-nightly", suffix: string) =>
  `peeps/assets/${variant}${suffix}`;

export const COPIES: readonly Copy[] = [
  // Desktop and web icons, by channel (paths from scripts/lib/brand-assets.ts).
  ...(
    [
      ["prod", "black-macos-1024.png", "peeps", "-1024.png"],
      ["prod", "black-universal-1024.png", "peeps", "-1024.png"],
      ["prod", "black-ios-1024.png", "peeps", "-1024.png"],
      ["prod", "t3-black-windows.ico", "peeps", ".ico"],
      ["prod", "t3-black-web-favicon.ico", "peeps", ".ico"],
      ["prod", "t3-black-web-favicon-16x16.png", "peeps", "-16.png"],
      ["prod", "t3-black-web-favicon-32x32.png", "peeps", "-32.png"],
      ["prod", "t3-black-web-apple-touch-180.png", "peeps", "-180.png"],
      ["prod", "t3-black-web-icon-192x192.png", "peeps", "-192.png"],
      ["prod", "t3-black-web-icon-512x512.png", "peeps", "-512.png"],
      ["nightly", "nightly-macos-1024.png", "peeps-nightly", "-1024.png"],
      ["nightly", "nightly-universal-1024.png", "peeps-nightly", "-1024.png"],
      ["nightly", "nightly-ios-1024.png", "peeps-nightly", "-1024.png"],
      ["nightly", "nightly-windows.ico", "peeps-nightly", ".ico"],
      ["nightly", "nightly-web-favicon.ico", "peeps-nightly", ".ico"],
      ["nightly", "nightly-web-favicon-16x16.png", "peeps-nightly", "-16.png"],
      ["nightly", "nightly-web-favicon-32x32.png", "peeps-nightly", "-32.png"],
      ["nightly", "nightly-web-apple-touch-180.png", "peeps-nightly", "-180.png"],
      ["nightly", "nightly-web-icon-192x192.png", "peeps-nightly", "-192.png"],
      ["nightly", "nightly-web-icon-512x512.png", "peeps-nightly", "-512.png"],
    ] as const
  ).map(([channel, file, variant, suffix]) => ({
    from: ICON(variant, suffix),
    to: `assets/${channel}/${file}`,
    why: `placeholder Peeps icon (${channel})`,
  })),
  ...(
    [
      ["apple-touch-icon.png", "-180.png"],
      ["favicon-16x16.png", "-16.png"],
      ["favicon-32x32.png", "-32.png"],
      ["favicon.ico", ".ico"],
      ["icon-192x192.png", "-192.png"],
      ["icon-512x512.png", "-512.png"],
    ] as const
  ).map(([file, suffix]) => ({
    from: ICON("peeps", suffix),
    to: `apps/web/public/${file}`,
    why: "placeholder Peeps icon (web default)",
  })),
  {
    from: "peeps/brand/files/T3Wordmark.tsx",
    to: "apps/web/src/components/T3Wordmark.tsx",
    why: "in-app logo: Peeps blob instead of the T3 wordmark (same export name)",
  },
];

type Result = { readonly ok: boolean; readonly lines: string[] };

function countOf(haystack: string, needle: string): number {
  let n = 0;
  for (let i = haystack.indexOf(needle); i !== -1; i = haystack.indexOf(needle, i + needle.length)) {
    n += 1;
  }
  return n;
}

export function brand(root: string, write: boolean): Result {
  const lines: string[] = [];
  let ok = true;
  const contents = new Map<string, string>();
  const read = (file: string) => {
    if (!contents.has(file)) {
      const full = path.join(root, file);
      if (!fs.existsSync(full)) return undefined;
      contents.set(file, fs.readFileSync(full, "utf8"));
    }
    return contents.get(file);
  };

  for (const edit of EDITS) {
    const text = read(edit.file);
    const expected = edit.count ?? 1;
    if (text === undefined) {
      if (edit.soft) {
        lines.push(`skip  ${edit.file}: file is gone (${edit.why})`);
        continue;
      }
      ok = false;
      lines.push(`DRIFT ${edit.file}: file is gone (${edit.why})`);
      continue;
    }
    const found = countOf(text, edit.find);
    if (expected === "all" ? found > 0 : found === expected) {
      contents.set(edit.file, text.split(edit.find).join(edit.replace));
      lines.push(`edit  ${edit.file}: ${edit.why}`);
    } else if (found === 0 && countOf(text, edit.replace) >= (expected === "all" ? 1 : expected)) {
      lines.push(`done  ${edit.file}: ${edit.why}`);
    } else if (edit.soft) {
      lines.push(`skip  ${edit.file}: wording changed upstream (${edit.why})`);
    } else {
      ok = false;
      lines.push(
        `DRIFT ${edit.file}: expected ${expected === "all" ? "1+" : expected}x, found ${found}x of:\n        ${JSON.stringify(edit.find)}\n        (${edit.why})`,
      );
    }
  }

  for (const copy of COPIES) {
    const from = path.join(root, copy.from);
    const to = path.join(root, copy.to);
    if (!fs.existsSync(from)) {
      ok = false;
      lines.push(`DRIFT ${copy.from}: Peeps asset missing`);
    } else if (!fs.existsSync(to)) {
      ok = false;
      lines.push(`DRIFT ${copy.to}: upstream file is gone (${copy.why})`);
    } else if (Buffer.compare(fs.readFileSync(from), fs.readFileSync(to)) === 0) {
      lines.push(`done  ${copy.to}: ${copy.why}`);
    } else {
      lines.push(`copy  ${copy.to}: ${copy.why}`);
      if (write && ok) fs.copyFileSync(from, to);
    }
  }

  if (write && ok) {
    for (const [file, text] of contents) fs.writeFileSync(path.join(root, file), text);
  }
  return { ok, lines };
}

function main(argv: readonly string[]) {
  const check = argv.includes("--check");
  const rootIndex = argv.indexOf("--root");
  const root =
    rootIndex === -1
      ? path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")
      : path.resolve(argv[rootIndex + 1] ?? ".");
  const result = brand(root, !check);
  for (const line of result.lines) console.log(line);
  if (!result.ok) {
    console.error(
      "\nPeeps brand: upstream changed text this script replaces. Update peeps/brand/brand.ts" +
        " (nothing was written).",
    );
    process.exit(1);
  }
  console.log(check ? "\nPeeps brand: all edits apply." : `\nPeeps brand applied to ${root}.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
