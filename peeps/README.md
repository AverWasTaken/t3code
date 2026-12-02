# Peeps

This folder holds what makes Peeps different from T3 Code. The main readme is [../.github/README.md](../.github/README.md).

## Try the latest Peeps

Peeps Dev runs the newest version of Peeps straight from the code and updates itself while it is open, with no installers to download. It keeps its own data, so it never touches your installed Peeps or T3 Code.

It works on 64-bit Windows 10 and 11 (x64) only. Plan on about 4 GB of free disk space for its folder and about 3 GB of memory while it is open.

### Install

1. Press the Windows key.
2. Type `PowerShell` and press Enter.
3. Paste this line into the window and press Enter:

```powershell
irm https://raw.githubusercontent.com/AverWasTaken/t3code/peeps/peeps/dev/install.ps1 | iex
```

This adds "Peeps Dev" and "Uninstall Peeps Dev" to your Start Menu and opens Peeps Dev right away. You do not need admin rights. The first start takes about 2 to 5 minutes depending on your internet connection. Later starts take about 10 seconds.

This command runs code from this repository on your PC, so only run it if you trust the project. You can read the script at [peeps/dev/install.ps1](dev/install.ps1).

### What you see

Two windows open. First is a small "Peeps Dev launcher" window that minimizes itself to the taskbar once the app is open. Then the app opens, with a purple label at the top showing the branch and version, for example "Peeps Dev · peeps 295eff934c".

### Updates

Peeps Dev checks for updates about every 40 seconds. Screen changes appear by themselves. Bigger updates restart the app and tell you first, which stops anything an agent is doing in Peeps Dev at that moment.

If an update does not work, Peeps Dev stays on the last version that did and tells you. If you change files in its folder, it pauses updates instead of overwriting your changes.

### Try a fix

To test a fix, open the "Peeps Dev launcher" window from the taskbar and press "Try a fix...". Pick a version from the list and press "Switch to this". Press "Back to latest" when you want to return to the newest Peeps.

### Copy your bots in

Peeps Dev does not copy anything from your installed Peeps unless you press "Copy my bots into Peeps Dev" in the launcher window.

When you press it, Peeps Dev makes a one-way copy of each bot's personality, memory, and skills. It does not copy chats or keys, and it leaves bots already in Peeps Dev alone. After copying, each bot starts with a fresh chat.

### Stop and uninstall

To stop Peeps Dev, close the app window or the "Peeps Dev launcher" window.

To uninstall it, open "Uninstall Peeps Dev" from the Start Menu. It removes the app folder at `C:\Users\<you>\peeps-dev` and its test data at `C:\Users\<you>\.peeps-dev`.

### If something goes wrong

- Press "Open" in the launcher window to start Peeps Dev again.
- Press "Show details" to open the log file.
- Closing the launcher and starting Peeps Dev again fixes most issues.
- Running the install line again repairs the launcher.

Report problems at https://github.com/AverWasTaken/t3code/issues.

### Good to know

Peeps Dev uses the Claude or Codex sign-in already on your PC, so agent work in it counts against those same plans.
