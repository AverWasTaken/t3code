# Peeps

An unofficial, open-source fork of [T3 Code](https://github.com/pingdotgg/t3code) by T3 Tools. Today Peeps is T3 Code under its own name, synced with upstream every day. Bots (named helpers with a face, memory, instructions, and schedules) are coming, but they are not in Peeps yet.

> Peeps is not made, endorsed, or supported by T3 Tools. Please report Peeps bugs in [this repo's issues](https://github.com/AverWasTaken/t3code/issues), not in the T3 Code repo.

## Download and install

Get builds from [GitHub Releases](https://github.com/AverWasTaken/t3code/releases):

- **Windows (x64 desktop):** `Peeps-<version>-x64.exe`
- **Linux (x64 server):** `t3-<version>-linux-x64.tar.gz`

macOS and ARM builds will come later.

### First install on Windows

The Windows installer is not code-signed, so Windows SmartScreen will show a warning on the first install:

1. Download and run `Peeps-<version>-x64.exe`. Windows shows "Windows protected your PC".
2. Click **More info**.
3. Click **Run anyway**.

After that, in-app updates install without that prompt.

### Try the latest without installers

Peeps Dev for Windows runs the newest code and updates itself while it is open. See [Try the latest Peeps](../peeps/README.md#try-the-latest-peeps).

## Channels and updates

- **Nightly:** a new build after each day's upstream merge passes its checks. Published as a GitHub pre-release.
- **Stable:** published once a week from the newest nightly that passed, rebuilt as a stable release and marked "Latest".

The installed app updates itself from this repo's releases on its channel. To switch between Nightly and Stable, install the build you want from the Releases page; the channel switch in Settings doesn't work in Peeps yet.

## What's different from T3 Code

- **Installs side by side with T3 Code.** Peeps has its own app name, app id, `peeps://` links, and data folders (`%APPDATA%\peeps` for the desktop profile and `~/.peeps` for its home folder instead of `~/.t3`). Nothing is shared with an installed T3 Code. Peeps doesn't add a `t3` command to your PATH by itself; if you install it from Settings, it can shadow T3 Code's `t3` command.
- **Usage analytics are off.** Upstream sends anonymous usage data to T3's analytics. Peeps sends none and ships no analytics key.
- **Some text inside the app still says "T3 Code".** The app name, window titles, icon and installer are Peeps; the rest of the wording gets replaced over time.
- **T3 Connect is off.** T3's relay and sign-in at `relay.t3.codes` are disabled. Without T3 Connect there is no phone access through T3's relay and no public webhook URLs. To reach a Peeps server from another machine, use Tailscale, SSH, or a direct address.

## Staying in sync with upstream

A daily GitHub Action merges upstream's `main` branch, runs typecheck and unit tests, and publishes the nightly build. If the merge conflicts, the last good build stays up and an issue labelled `upstream-conflict` is opened. See [peeps/docs/upstream-merge.md](../peeps/docs/upstream-merge.md) for details.

## License

MIT, same as T3 Code. Upstream's copyright notice (`Copyright (c) 2026 T3 Tools Inc.`) stays in [LICENSE](../LICENSE), and Peeps' own additions are MIT too.

T3 Code, T3 Connect, T3 Tools, and the T3 logos are T3 Tools' trademarks and are not covered by the MIT license (see [TRADEMARK.md](../TRADEMARK.md)). Peeps uses its own name and icon for that reason.

## Building from source

The `peeps` branch keeps upstream's files unchanged. Run the branding script to apply the Peeps name, ids, and icon to a checkout (CI does this before building):

```bash
node peeps/brand/brand.ts
```

Development otherwise follows upstream's docs in the root [README.md](../README.md) and [CONTRIBUTING.md](../CONTRIBUTING.md).
