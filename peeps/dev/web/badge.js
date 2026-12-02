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

  const refresh = async () => {
    try {
      const response = await fetch("/peeps-dev/version.json", { cache: "no-store" });
      if (response.ok) label = (await response.json()).label;
    } catch {
      // the dev server is restarting. keep the old label
    }
    paint();
    retitle();
  };

  const title = document.querySelector("title");
  if (title) new MutationObserver(retitle).observe(title, { childList: true });
  setInterval(refresh, 4_000);
  void refresh();
})();
