# T3 Code with bots

A private, unofficial build of [T3 Code](https://github.com/pingdotgg/t3code) by T3 Tools, for two people. It is T3 Code, merged with upstream every day, plus a Bots section: named helpers with memory, instructions, reminders, schedules and web triggers.

> Not made, endorsed, or supported by T3 Tools. Report problems in [this repo's issues](https://github.com/AverWasTaken/t3code/issues), not in the T3 Code repo.

## How to run it

Use Peeps Dev on Windows: it runs the newest code from the `peeps` branch and updates itself while it is open. See [peeps/README.md](../peeps/README.md#try-the-latest-peeps).

Releases (installers and the Linux server) are switched off for now. They are built and published only when the repository variable `PEEPS_PUBLISH` is `true`.

## What's different from T3 Code

- **Bots.** A Bots section at the top of the sidebar, with each bot's chat, memory, schedule, reminders, web address and Activity. On Windows, bots can keep running when the window closes. How they are built: [peeps/docs/bots.md](../peeps/docs/bots.md).
- **Installs side by side with T3 Code.** An installed copy keeps the ids of its first builds (called Peeps then): app id, `peeps://` links, `%APPDATA%\peeps` and `~/.peeps` instead of `~/.t3`. Windows lists it as "T3 Code Bots". Nothing is shared with an installed T3 Code, and it adds no `t3` command to PATH by itself.
- **Usage analytics are off.** No analytics key is shipped.
- **T3 Connect is off.** To reach a server from another machine, use Tailscale, SSH, or a direct address.

## Staying in sync with upstream

A daily GitHub Action merges upstream's `main`, runs typecheck and tests, and pushes to `peeps`. On a conflict nothing is pushed and an issue labelled `upstream-conflict` is opened. See [peeps/docs/upstream-merge.md](../peeps/docs/upstream-merge.md).

## License

MIT, same as T3 Code. Upstream's copyright notice (`Copyright (c) 2026 T3 Tools Inc.`) stays in [LICENSE](../LICENSE). T3 Code, T3 Connect, T3 Tools, and the T3 logos are T3 Tools' trademarks and are not covered by the MIT license (see [TRADEMARK.md](../TRADEMARK.md)). This build uses T3 Code's name and icons inside the app because it is not distributed.

## Building from source

The `peeps` branch keeps upstream's files unchanged. `node peeps/brand/brand.ts` applies the install ids, the Windows name and the analytics switch-off to a checkout (CI and Peeps Dev do this before building). Development otherwise follows upstream's [README.md](../README.md) and [CONTRIBUTING.md](../CONTRIBUTING.md).
