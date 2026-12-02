// Peeps Dev only: shows which version is running, in the window title and a small label at the top.
// the launcher rewrites version.json after each update.
(() => {
  let label = "Peeps Dev";
  let badge = null;

  const titled = (title) => {
    const rest = title
      .replace(/^Peeps Dev[^|]*\| /, "")
      .replace(/(T3 Code|Peeps) \(Dev\)/, "")
      .replace(/^[\s|·—–-]+|[\s|·—–-]+$/g, "");
    return rest && !rest.startsWith("Peeps Dev") ? `${label} | ${rest}` : label;
  };
  const retitle = () => {
    const next = titled(document.title);
    if (document.title !== next) document.title = next;
  };

  const paint = () => {
    if (!document.body) return;
    if (!badge) {
      badge = document.createElement("div");
      badge.id = "peeps-dev-badge";
      badge.setAttribute("aria-hidden", "true");
      badge.style.cssText =
        "position:fixed;top:0;left:50%;transform:translateX(-50%);z-index:2147483000;" +
        "pointer-events:none;user-select:none;padding:1px 10px 2px;border-radius:0 0 8px 8px;" +
        "background:#7c5cff;color:#fff;opacity:.92;white-space:nowrap;" +
        "font:600 11px/15px 'Segoe UI',system-ui,sans-serif";
      document.body.append(badge);
    }
    if (badge.textContent !== label) badge.textContent = label;
  };

  // the bar for an update that needs a restart. the engine decides, this only shows it
  let engineUrl = "";
  let bar = null;
  let barText = null;
  let nowButton = null;
  let laterButton = null;
  let state = { mode: "", restartAt: 0, working: false };

  const ask = async (path, method) => {
    if (!engineUrl) return;
    try {
      const response = await fetch(`${engineUrl}/${path}`, { method, cache: "no-store" });
      if (response.ok) state = await response.json();
    } catch {
      // the engine is gone, and with it the update
      state = { mode: "", restartAt: 0, working: false };
    }
    paintBar();
  };

  const barButton = (path, filled) => {
    const button = document.createElement("button");
    button.type = "button";
    button.style.cssText =
      "all:unset;cursor:pointer;border-radius:6px;padding:3px 10px;white-space:nowrap;" +
      "border:1px solid #fff9;" +
      (filled ? "background:#fff;color:#4c2fd1" : "color:#fff");
    button.addEventListener("focus", () => (button.style.outline = "2px solid #fff"));
    button.addEventListener("blur", () => (button.style.outline = "none"));
    button.addEventListener("click", () => void ask(path, "POST"));
    return button;
  };

  const paintBar = () => {
    if (!state.mode || !document.body) {
      bar?.remove();
      return;
    }
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "peeps-dev-update";
      bar.setAttribute("role", "status");
      // the top of the window is the part you drag it by, hence no-drag
      bar.style.cssText =
        "position:fixed;top:22px;left:50%;transform:translateX(-50%);z-index:2147483000;" +
        "display:flex;align-items:center;gap:8px;max-width:calc(100vw - 24px);box-sizing:border-box;" +
        "padding:6px 8px 6px 14px;border-radius:10px;background:#4c2fd1;color:#fff;" +
        "box-shadow:0 4px 18px #0006;-webkit-app-region:no-drag;" +
        "font:500 13px/18px 'Segoe UI',system-ui,sans-serif";
      barText = document.createElement("span");
      nowButton = barButton("now", true);
      laterButton = barButton("later", false);
      nowButton.textContent = "Restart now";
      bar.append(barText, nowButton, laterButton);
    }
    const seconds = Math.max(0, Math.ceil((state.restartAt - Date.now()) / 1000));
    const text =
      state.mode === "restarting"
        ? "Restarting with the new version..."
        : state.mode === "countdown"
          ? `Restarting for an update in ${seconds} seconds.`
          : state.working
            ? "A new version is ready. Restarting now stops what is running."
            : "A new version is ready.";
    if (barText.textContent !== text) barText.textContent = text;
    const later = state.mode === "countdown" ? "Cancel" : "Later";
    if (laterButton.textContent !== later) laterButton.textContent = later;
    nowButton.style.display = laterButton.style.display =
      state.mode === "restarting" ? "none" : "inline-block";
    if (!bar.isConnected) document.body.append(bar);
  };

  const refresh = async () => {
    try {
      const response = await fetch("/peeps-dev/version.json", { cache: "no-store" });
      if (response.ok) {
        const version = await response.json();
        label = version.label;
        engineUrl = version.bar ?? "";
      }
    } catch {
      // the dev server is restarting. keep the old label
    }
    paint();
    retitle();
  };

  const title = document.querySelector("title");
  if (title) new MutationObserver(retitle).observe(title, { childList: true });
  setInterval(refresh, 4_000);
  setInterval(() => void ask("state", "GET"), 1_000);
  void refresh();
})();
