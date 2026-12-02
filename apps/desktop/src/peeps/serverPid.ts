// @effect-diagnostics nodeBuiltinImport:off -- Reads the bundled server's own runtime file.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
};

/** The process of the server that runs this home, or null when none does. */
export function readServerPid(stateDir: string): number | null {
  try {
    const raw: unknown = JSON.parse(
      NodeFS.readFileSync(NodePath.join(stateDir, "server-runtime.json"), "utf8"),
    );
    const pid = typeof raw === "object" && raw !== null && "pid" in raw ? raw.pid : null;
    return typeof pid === "number" && Number.isInteger(pid) && pid > 0 && isAlive(pid) ? pid : null;
  } catch {
    return null;
  }
}
