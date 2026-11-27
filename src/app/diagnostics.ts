// Live application status for the Diagnostics screen, plus a small capped
// error collector. Only messages and short locations are kept (no user data).

export interface DiagValue {
  label: string;
  value: string;
  status?: "ok" | "warn" | "fail";
}

type Provider = () => DiagValue[];

const providers = new Map<string, Provider>();

/** Register a section provider; returns an unregister function. */
export function provideDiagnostics(section: string, fn: Provider): () => void {
  providers.set(section, fn);
  return () => {
    if (providers.get(section) === fn) providers.delete(section);
  };
}

export function collectDiagnostics(): { section: string; values: DiagValue[] }[] {
  const out: { section: string; values: DiagValue[] }[] = [];
  for (const [section, fn] of providers) {
    try {
      out.push({ section, values: fn() });
    } catch (e) {
      out.push({ section, values: [{ label: "Error", value: e instanceof Error ? e.message : String(e), status: "fail" }] });
    }
  }
  return out;
}

export interface CollectedError {
  at: string;
  message: string;
  where: string;
}

const MAX_ERRORS = 25;
const errors: CollectedError[] = [];
let installed = false;

/** Strips query strings (tokens can live there) and keeps only file:line. */
function shortWhere(src: string | undefined, line?: number): string {
  if (!src) return "";
  const file = src.split("?")[0]!.split("/").pop() ?? "";
  return line ? `${file}:${line}` : file;
}

export function recordError(message: string, where = ""): void {
  errors.push({ at: new Date().toISOString().slice(11, 19), message: message.slice(0, 300), where });
  if (errors.length > MAX_ERRORS) errors.shift();
}

export function recentErrors(): readonly CollectedError[] {
  return errors;
}

/** Installs window error listeners once per window. */
export function installErrorCollector(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("error", (e) => recordError(e.message || "Unknown error", shortWhere(e.filename, e.lineno)));
  window.addEventListener("unhandledrejection", (e) => {
    const r = e.reason as unknown;
    recordError(r instanceof Error ? r.message : typeof r === "string" ? r : "Unhandled promise rejection", "promise");
  });
}
