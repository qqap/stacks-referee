export interface Env {
  DB: D1Database;
  AI?: { run(model: string, input: unknown): Promise<unknown> };
  ASSETS: Fetcher;
  ACCESS_TEAM_DOMAIN: string;
  ACCESS_AUD: string;
  ALLOWED_EMAIL: string;
  ALLOWED_ORIGIN: string;
  LOCAL_DEV_BYPASS?: string;
}

export function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (raw === null || raw === undefined || raw === "") return fallback;
  if (typeof raw === "object") return raw as T;
  try {
    return JSON.parse(String(raw)) as T;
  } catch {
    return fallback;
  }
}

export function slugify(text: string): string {
  return (text || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 88) || "untitled";
}

export function makeBibKey(firstAuthor: string, year: number, title: string): string {
  const parts = (firstAuthor || "ml").trim().split(/\s+/);
  const surname = (parts[parts.length - 1] || "ml").toLowerCase().replace(/[^a-z]/g, "") || "ml";
  const stop = new Set(["with", "from", "that", "this", "toward", "towards", "using", "based", "learning", "neural", "models", "model", "large", "language"]);
  const words = (title || "").split(/\s+/).map((w) => w.toLowerCase().replace(/[^a-z]/g, "")).filter((w) => w.length > 3);
  const kw = words.find((w) => !stop.has(w)) || words[0] || "paper";
  return `${surname}${year}${kw}`;
}
