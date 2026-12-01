/**
 * A small `.env` reader and editor. It keeps lines it does not own (comments, other names) so a
 * person can add their own settings to the same file, and it never expands `$VAR` references.
 */

const ASSIGNMENT = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/;
const BARE_VALUE = /^[A-Za-z0-9_\-.:/@+,]*$/;

const unquote = (raw: string): string => {
  const value = raw.trim();
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    return value
      .slice(1, -1)
      .replace(/\\(["\\n])/g, (_match, char: string) => (char === "n" ? "\n" : char));
  }
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1);
  }
  const comment = value.search(/\s#/);
  return (comment === -1 ? value : value.slice(0, comment)).trim();
};

/** Later assignments of the same name win, as in dotenv. */
export const parseEnvFile = (text: string): ReadonlyMap<string, string> => {
  const values = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const match = ASSIGNMENT.exec(line);
    if (match === null || match[1] === undefined) continue;
    values.set(match[1], unquote(match[2] ?? ""));
  }
  return values;
};

/** Values written here are checked by the caller; a newline or NUL would break the file. */
export const formatEnvValue = (value: string): string => {
  if (/[\r\n\0]/.test(value)) {
    throw new Error("An .env value cannot contain a line break or NUL.");
  }
  return BARE_VALUE.test(value) ? value : `"${value.replace(/(["\\])/g, "\\$1")}"`;
};

/**
 * Sets (string) or removes (undefined) each name. The first existing line of a name is
 * rewritten in place, later duplicates are dropped, and new names are appended.
 */
export const updateEnvFile = (
  text: string,
  updates: Readonly<Record<string, string | undefined>>,
  header?: string,
): string => {
  const pending = new Map(Object.entries(updates));
  const seen = new Set<string>();
  const lines = text.length === 0 ? [] : text.replace(/\r?\n$/, "").split(/\r?\n/);
  const out: string[] = [];
  for (const line of lines) {
    const name = ASSIGNMENT.exec(line)?.[1];
    if (name === undefined || !pending.has(name)) {
      out.push(line);
      continue;
    }
    if (seen.has(name)) continue;
    seen.add(name);
    const value = pending.get(name);
    if (value !== undefined) out.push(`${name}=${formatEnvValue(value)}`);
  }
  for (const [name, value] of pending) {
    if (!seen.has(name) && value !== undefined) out.push(`${name}=${formatEnvValue(value)}`);
  }
  if (out.length > 0 && lines.length === 0 && header !== undefined) {
    out.unshift(...header.split("\n").map((line) => `# ${line}`));
  }
  return out.length === 0 ? "" : `${out.join("\n")}\n`;
};
