const KEY = "peeps:bot-files:v1";

function load(): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The last `bot.json` text read from a bot, so a reload with its machine away still knows it. */
export function recallBotFile(key: string): string | null {
  const text = load()[key];
  return typeof text === "string" ? text : null;
}

export function rememberBotFile(key: string, text: string): void {
  const known = load();
  if (known[key] === text) return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...known, [key]: text }));
  } catch {
    // Full or blocked storage only costs the memory.
  }
}
