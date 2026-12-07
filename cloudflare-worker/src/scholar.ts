/**
 * SSRF-hardened live academic citation-graph client (OpenAlex + arXiv).
 *
 * Strictly restricted to HTTPS allowlisted hosts only (zero LAN, metadata, or arbitrary URL access).
 */

const ALLOWED_ACADEMIC_HOSTS = new Set([
  "api.openalex.org",
  "export.arxiv.org",
  "api.semanticscholar.org",
]);

export function assertAllowedAcademicUrl(rawUrl: string): URL {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    throw new Error("Invalid academic URL");
  }
  if (u.protocol !== "https:") {
    throw new Error("Only HTTPS academic endpoints are allowed");
  }
  if (!ALLOWED_ACADEMIC_HOSTS.has(u.hostname.toLowerCase())) {
    throw new Error(`Blocked academic host: ${u.hostname}`);
  }
  return u;
}

const OPENALEX_MAILTO = "research@example.com";

async function safeAcademicFetch(rawUrl: string, timeoutMs = 12000): Promise<Response> {
  const u = assertAllowedAcademicUrl(rawUrl);
  return fetch(u.toString(), {
    method: "GET",
    redirect: "manual",
    headers: {
      "User-Agent": `StacksResearchICLR/1.0 (mailto:${OPENALEX_MAILTO})`,
      Accept: "application/json, application/atom+xml",
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
}

export function reconstructOpenAlexAbstract(inverted?: Record<string, number[]> | null): string {
  if (!inverted || typeof inverted !== "object") return "";
  const map = new Map<number, string>();
  let maxPos = 0;
  for (const [word, positions] of Object.entries(inverted)) {
    if (!Array.isArray(positions)) continue;
    for (const p of positions) {
      map.set(p, word);
      if (p > maxPos) maxPos = p;
    }
  }
  const out: string[] = [];
  for (let i = 0; i <= Math.min(maxPos, 500); i++) {
    const w = map.get(i);
    if (w) out.push(w);
  }
  return out.join(" ");
}

export interface LiveScholarPaper {
  source: "openalex" | "arxiv";
  external_id: string;
  title: string;
  year: number;
  authors: string[];
  venue: string;
  citation_count: number;
  url: string;
  doi: string;
  arxiv_id: string;
  abstract: string;
  referenced_works_count?: number;
}

export async function searchOpenAlexWorks(query: string, limit = 8): Promise<LiveScholarPaper[]> {
  const q = encodeURIComponent(query.trim().slice(0, 200));
  if (!q) return [];
  const url = `https://api.openalex.org/works?search=${q}&sort=cited_by_count:desc&per-page=${Math.min(limit, 15)}&mailto=${OPENALEX_MAILTO}`;
  const res = await safeAcademicFetch(url);
  if (!res.ok) return [];
  const data = (await res.json()) as { results?: any[] };
  return (data.results ?? []).map((w) => {
    const oaId = String(w.id ?? "").split("/").pop() ?? "";
    const doi = String(w.doi ?? "").replace("https://doi.org/", "");
    const venue = w.primary_location?.source?.display_name || "OpenAlex / Preprint";
    const authors = (w.authorships ?? [])
      .map((a: any) => a?.author?.display_name)
      .filter((x: unknown): x is string => typeof x === "string" && x.length > 0)
      .slice(0, 8);
    return {
      source: "openalex" as const,
      external_id: oaId,
      title: String(w.display_name ?? "").trim(),
      year: Number(w.publication_year ?? 2025),
      authors,
      venue,
      citation_count: Number(w.cited_by_count ?? 0),
      url: w.id || (doi ? `https://doi.org/${doi}` : ""),
      doi,
      arxiv_id: "",
      abstract: reconstructOpenAlexAbstract(w.abstract_inverted_index).slice(0, 1200),
      referenced_works_count: Array.isArray(w.referenced_works) ? w.referenced_works.length : 0,
    };
  });
}

export async function searchOpenAlexAuthor(name: string): Promise<{
  id: string;
  name: string;
  affiliation: string;
  works_count: number;
  cited_by_count: number;
} | null> {
  const q = encodeURIComponent(name.trim().slice(0, 120));
  if (!q) return null;
  const res = await safeAcademicFetch(
    `https://api.openalex.org/authors?search=${q}&per-page=3&mailto=${OPENALEX_MAILTO}`,
  );
  if (!res.ok) return null;
  const data = (await res.json()) as { results?: any[] };
  const top = data.results?.[0];
  if (!top) return null;
  return {
    id: String(top.id ?? "").split("/").pop() ?? "",
    name: String(top.display_name ?? name),
    affiliation: String(top.affiliations?.[0]?.institution?.display_name ?? ""),
    works_count: Number(top.works_count ?? 0),
    cited_by_count: Number(top.cited_by_count ?? 0),
  };
}

export async function fetchOpenAlexAuthorWorks(authorOaId: string, limit = 12): Promise<LiveScholarPaper[]> {
  if (!/^A\d+$/.test(authorOaId)) return [];
  const res = await safeAcademicFetch(
    `https://api.openalex.org/works?filter=author.id:${authorOaId}&sort=cited_by_count:desc&per-page=${Math.min(limit, 20)}&mailto=${OPENALEX_MAILTO}`,
  );
  if (!res.ok) return [];
  const data = (await res.json()) as { results?: any[] };
  return (data.results ?? []).map((w) => {
    const oaId = String(w.id ?? "").split("/").pop() ?? "";
    const doi = String(w.doi ?? "").replace("https://doi.org/", "");
    const venue = w.primary_location?.source?.display_name || "OpenAlex";
    const authors = (w.authorships ?? [])
      .map((a: any) => a?.author?.display_name)
      .filter((x: unknown): x is string => typeof x === "string")
      .slice(0, 8);
    return {
      source: "openalex" as const,
      external_id: oaId,
      title: String(w.display_name ?? "").trim(),
      year: Number(w.publication_year ?? 2025),
      authors,
      venue,
      citation_count: Number(w.cited_by_count ?? 0),
      url: w.id || "",
      doi,
      arxiv_id: "",
      abstract: reconstructOpenAlexAbstract(w.abstract_inverted_index).slice(0, 1200),
      referenced_works_count: Array.isArray(w.referenced_works) ? w.referenced_works.length : 0,
    };
  });
}

/**
 * Live Multi-Author Bridging Search on OpenAlex 250M+ graph:
 * Resolves 2-4 author names to their top seed works, then queries OpenAlex for papers
 * citing works across MULTIPLE of those authors AT ONCE!
 */
export async function liveOpenAlexBridging(authorNames: string[]): Promise<{
  resolved_authors: { name: string; oa_id: string; top_work_ids: string[] }[];
  bridging_papers: LiveScholarPaper[];
}> {
  const resolved: { name: string; oa_id: string; top_work_ids: string[] }[] = [];
  for (const name of authorNames.slice(0, 4)) {
    const author = await searchOpenAlexAuthor(name);
    if (!author) continue;
    const works = await fetchOpenAlexAuthorWorks(author.id, 4);
    const ids = works.map((w) => w.external_id).filter((id) => /^W\d+$/.test(id));
    if (ids.length) resolved.push({ name: author.name, oa_id: author.id, top_work_ids: ids });
  }
  if (resolved.length < 2) return { resolved_authors: resolved, bridging_papers: [] };

  // OpenAlex filter: cites:W1|W2,cites:W3|W4 finds works citing AT LEAST ONE work from author 1 AND AT LEAST ONE from author 2!
  const filterClauses = resolved.map((r) => `cites:${r.top_work_ids.slice(0, 3).join("|")}`);
  const filter = encodeURIComponent(filterClauses.join(","));
  const res = await safeAcademicFetch(
    `https://api.openalex.org/works?filter=${filter}&sort=cited_by_count:desc&per-page=10&mailto=${OPENALEX_MAILTO}`,
  );
  if (!res.ok) return { resolved_authors: resolved, bridging_papers: [] };
  const data = (await res.json()) as { results?: any[] };
  const bridging_papers: LiveScholarPaper[] = (data.results ?? []).map((w) => {
    const oaId = String(w.id ?? "").split("/").pop() ?? "";
    const doi = String(w.doi ?? "").replace("https://doi.org/", "");
    const venue = w.primary_location?.source?.display_name || "OpenAlex";
    const authors = (w.authorships ?? [])
      .map((a: any) => a?.author?.display_name)
      .filter((x: unknown): x is string => typeof x === "string")
      .slice(0, 6);
    return {
      source: "openalex" as const,
      external_id: oaId,
      title: String(w.display_name ?? "").trim(),
      year: Number(w.publication_year ?? 2025),
      authors,
      venue,
      citation_count: Number(w.cited_by_count ?? 0),
      url: w.id || "",
      doi,
      arxiv_id: "",
      abstract: reconstructOpenAlexAbstract(w.abstract_inverted_index).slice(0, 900),
    };
  });
  return { resolved_authors: resolved, bridging_papers };
}

export async function searchArxiv(queryOrId: string, limit = 6): Promise<LiveScholarPaper[]> {
  const idMatch = /(\d{4}\.\d{4,5}(?:v\d+)?)/.exec(queryOrId.trim());
  const url = idMatch
    ? `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(idMatch[1])}`
    : `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(queryOrId.trim().slice(0, 140))}&sortBy=relevance&max_results=${Math.min(limit, 10)}`;

  const res = await safeAcademicFetch(url);
  if (!res.ok) return [];
  const xml = await res.text();
  const entries = xml.split("<entry>").slice(1);
  const out: LiveScholarPaper[] = [];

  for (const raw of entries) {
    const grab = (tag: string) => {
      const m = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i").exec(raw);
      return m ? m[1].replace(/\s+/g, " ").trim() : "";
    };
    const idUrl = grab("id");
    const arxivId = (idUrl.split("/abs/")[1] || "").replace(/v\d+$/, "");
    const title = grab("title");
    if (!title) continue;
    const summary = grab("summary");
    const published = grab("published");
    const year = Number(published.slice(0, 4)) || 2025;
    const authors = [...raw.matchAll(/<author>\s*<name>([\s\S]*?)<\/name>/gi)].map((m) => m[1].trim());
    const catMatch = /<category[^>]*term="([^"]+)"/i.exec(raw);
    out.push({
      source: "arxiv",
      external_id: arxivId,
      title,
      year,
      authors: authors.slice(0, 8),
      venue: catMatch ? `arXiv (${catMatch[1]})` : "arXiv",
      citation_count: 0,
      url: `https://arxiv.org/abs/${arxivId}`,
      doi: "",
      arxiv_id: arxivId,
      abstract: summary.slice(0, 1200),
    });
  }
  return out;
}
