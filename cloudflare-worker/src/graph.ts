import {
  fetchOpenAlexAuthorWorks,
  type LiveScholarPaper,
  searchArxiv,
  searchOpenAlexAuthor,
  searchOpenAlexWorks,
} from "./scholar";
import { makeBibKey, safeJsonParse, slugify } from "./types";

export const DEPTH_RANK: Record<string, number> = {
  central: 4,
  substantive: 3,
  supporting: 2,
  passing: 1,
  undetermined: 0,
};

const DEPTH_WEIGHT: Record<string, number> = {
  central: 12,
  substantive: 5.5,
  supporting: 2,
  passing: 0.8,
  undetermined: 0.4,
};

const ENTITY_PALETTE = ["#6366f1", "#e11d48", "#eab308", "#10b981", "#0ea5e9", "#a855f7"];

const STOPWORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "are", "was", "were", "have", "has", "had",
  "not", "but", "can", "into", "over", "under", "their", "they", "them", "when", "where", "which",
  "while", "using", "based", "more", "than", "also", "such", "only", "both", "between", "across",
  "paper", "model", "models", "method", "methods", "show", "shows", "showed", "prove", "proves",
]);

export function extractKeywords(text: string, limit = 10): string[] {
  const tokens = (text || "").toLowerCase().match(/[a-z0-9_-]{3,}/g) ?? [];
  const freq = new Map<string, number>();
  for (const tok of tokens) {
    if (STOPWORDS.has(tok) || /^\d+$/.test(tok)) continue;
    freq.set(tok, (freq.get(tok) ?? 0) + 1);
  }
  return [...freq.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, limit)
    .map(([k]) => k);
}

async function allRows<T = any>(db: D1Database, sql: string, ...binds: unknown[]): Promise<T[]> {
  const stmt = binds.length ? db.prepare(sql).bind(...binds) : db.prepare(sql);
  const res = await stmt.all<T>();
  return res.results ?? [];
}

async function firstRow<T = any>(db: D1Database, sql: string, ...binds: unknown[]): Promise<T | null> {
  const stmt = binds.length ? db.prepare(sql).bind(...binds) : db.prepare(sql);
  return (await stmt.first<T>()) ?? null;
}

// =========================================================================
// 1. BOOTSTRAP & BUNDLES
// =========================================================================
export async function listBundles(db: D1Database): Promise<any[]> {
  const bundles = await allRows(db, "SELECT * FROM bundles ORDER BY id ASC");
  const allItems = await allRows(
    db,
    `SELECT bi.*, w.bib_key, w.title, w.year, w.venue, w.venue_tier, w.held, w.citation_count
     FROM bundle_items bi
     JOIN works w ON w.id = bi.work_id
     ORDER BY bi.section_order ASC, bi.item_order ASC`,
  );
  const authorsRows = await allRows(db, "SELECT work_id, author_name FROM work_authors ORDER BY author_order ASC");
  const authMap = new Map<number, string[]>();
  for (const r of authorsRows) {
    const arr = authMap.get(r.work_id) ?? [];
    arr.push(r.author_name);
    authMap.set(r.work_id, arr);
  }

  return bundles.map((b) => {
    const items = allItems.filter((it) => it.bundle_id === b.id);
    const groupsMap = new Map<string, any[]>();
    for (const it of items) {
      const g = it.section_group || "1. Core Papers";
      const list = groupsMap.get(g) ?? [];
      list.push({
        id: it.id,
        work_id: it.work_id,
        bib_key: it.bib_key,
        title: it.title,
        authors: (authMap.get(it.work_id) ?? []).join(", "),
        year: it.year,
        venue: it.venue,
        venue_tier: it.venue_tier,
        held: Boolean(it.held),
        citation_count: it.citation_count,
        note: it.note,
      });
      groupsMap.set(g, list);
    }
    return {
      id: b.id,
      name: b.name,
      slug: b.slug,
      color: b.color,
      description: b.description,
      stale: Boolean(b.stale),
      wanted: safeJsonParse(b.wanted_json, []),
      updated_at: b.updated_at,
      items_count: items.length,
      groups: [...groupsMap.entries()].map(([name, grpItems]) => ({ name, items: grpItems })),
    };
  });
}

export async function getBootstrap(db: D1Database): Promise<any> {
  const [thinkersRaw, schoolsRaw, bundles, viewsRaw, drafts, cWorks, cHeld, cEvents, cHyp, cKilled, cMemos] =
    await Promise.all([
      allRows(
        db,
        `SELECT t.*,
                (SELECT COUNT(DISTINCT wa.work_id) FROM work_authors wa WHERE wa.thinker_id = t.id) AS local_works_count,
                (SELECT COUNT(*) FROM citation_events ce WHERE ce.cited_thinker_id = t.id) AS incoming_events_count,
                (SELECT COUNT(*) FROM citation_events ce
                 JOIN work_authors wa ON wa.work_id = ce.citing_work_id
                 WHERE wa.thinker_id = t.id) AS outgoing_events_count
         FROM thinkers t
         ORDER BY outgoing_events_count DESC, incoming_events_count DESC, t.name ASC`,
      ),
      allRows(
        db,
        `SELECT s.*, (SELECT COUNT(*) FROM school_members sm WHERE sm.school_id = s.id) AS members_count
         FROM schools s ORDER BY s.id ASC`,
      ),
      listBundles(db),
      allRows(db, "SELECT * FROM saved_views ORDER BY id ASC"),
      allRows(db, "SELECT id, title, target_venue, track, updated_at FROM iclr_drafts ORDER BY id ASC"),
      firstRow<{ c: number }>(db, "SELECT COUNT(*) AS c FROM works"),
      firstRow<{ c: number }>(db, "SELECT COUNT(*) AS c FROM works WHERE held = 1"),
      firstRow<{ c: number }>(db, "SELECT COUNT(*) AS c FROM citation_events"),
      firstRow<{ c: number }>(db, "SELECT COUNT(*) AS c FROM hypotheses"),
      firstRow<{ c: number }>(db, "SELECT COUNT(*) AS c FROM hypotheses WHERE status = 'killed'"),
      firstRow<{ c: number }>(db, "SELECT COUNT(*) AS c FROM memos_essays"),
    ]);

  return {
    counts: {
      works_total: cWorks?.c ?? 0,
      works_held: cHeld?.c ?? 0,
      citation_events: cEvents?.c ?? 0,
      thinkers: thinkersRaw.length,
      hypotheses_total: cHyp?.c ?? 0,
      hypotheses_killed: cKilled?.c ?? 0,
      bundles: bundles.length,
      memos: cMemos?.c ?? 0,
    },
    thinkers: thinkersRaw.map((t) => ({
      ...t,
      tags: safeJsonParse(t.tags_json, []),
      watching: Boolean(t.watching),
      verified_ok: Boolean(t.verified_ok),
    })),
    schools: schoolsRaw,
    bundles,
    saved_views: viewsRaw.map((v) => ({ ...v, query: safeJsonParse(v.query_json, {}) })),
    drafts,
  };
}

// =========================================================================
// 2. LIBRARY WORKS SEARCH & FACETS
// =========================================================================
export async function searchWorks(db: D1Database, sp: URLSearchParams): Promise<any> {
  const q = (sp.get("q") || "").trim().toLowerCase();
  const lookIn = sp.get("look_in") || "full_text";
  const kind = sp.get("kind") || "all";
  const author = (sp.get("author") || "").trim().toLowerCase();
  const excludeAuthor = (sp.get("exclude_author") || "").trim().toLowerCase();
  const venue = (sp.get("venue") || "").trim().toLowerCase();
  const venueTier = sp.get("venue_tier") || "";
  const workType = sp.get("work_type") || "";
  const tag = (sp.get("tag") || "").trim().toLowerCase();
  const yearFrom = sp.get("year_from") ? Number(sp.get("year_from")) : undefined;
  const yearTo = sp.get("year_to") ? Number(sp.get("year_to")) : undefined;
  const heldOnly = sp.get("held_only") === "true";
  const hideBundled = sp.get("hide_bundled") === "true";
  const sortBy = sp.get("sort_by") || "usual";

  const [worksRows, authRows] = await Promise.all([
    allRows(
      db,
      `SELECT w.*,
              (SELECT COUNT(*) FROM citation_events ce WHERE ce.citing_work_id = w.id) AS out_events,
              (SELECT COUNT(*) FROM citation_events ce WHERE ce.cited_work_id = w.id) AS in_events,
              (SELECT COUNT(DISTINCT bi.bundle_id) FROM bundle_items bi WHERE bi.work_id = w.id) AS bundle_count
       FROM works w`,
    ),
    allRows(db, "SELECT work_id, thinker_id, author_name FROM work_authors ORDER BY author_order ASC"),
  ]);

  const authorsByWork = new Map<number, { thinker_id: number | null; name: string }[]>();
  for (const r of authRows) {
    const arr = authorsByWork.get(r.work_id) ?? [];
    arr.push({ thinker_id: r.thinker_id ?? null, name: r.author_name });
    authorsByWork.set(r.work_id, arr);
  }

  const authorFacet = new Map<string, number>();
  const yearFacet = new Map<number, number>();
  const venueFacet = new Map<string, number>();
  const typeFacet = new Map<string, number>();
  const tagFacet = new Map<string, number>();
  const kindCounts: Record<string, number> = {};
  const qTerms = q ? q.split(/\s+/).filter((t) => t.length >= 2) : [];

  const items: any[] = [];
  for (const w of worksRows) {
    const wAuths = authorsByWork.get(w.id) ?? [];
    const authNames = wAuths.map((a) => a.name);
    const authStr = authNames.join(", ");
    const tags: string[] = safeJsonParse(w.tags_json, []);

    for (const a of authNames) authorFacet.set(a, (authorFacet.get(a) ?? 0) + 1);
    yearFacet.set(w.year, (yearFacet.get(w.year) ?? 0) + 1);
    if (w.venue) venueFacet.set(w.venue, (venueFacet.get(w.venue) ?? 0) + 1);
    typeFacet.set(w.work_type, (typeFacet.get(w.work_type) ?? 0) + 1);
    for (const tg of tags) tagFacet.set(tg, (tagFacet.get(tg) ?? 0) + 1);
    kindCounts[w.kind] = (kindCounts[w.kind] ?? 0) + 1;

    if (kind !== "all" && w.kind !== kind) continue;
    if (heldOnly && !w.held) continue;
    if (hideBundled && w.bundle_count > 0) continue;
    if (yearFrom && w.year < yearFrom) continue;
    if (yearTo && w.year > yearTo) continue;
    if (venueTier && w.venue_tier !== venueTier) continue;
    if (workType && w.work_type !== workType) continue;
    if (author && !authStr.toLowerCase().includes(author)) continue;
    if (excludeAuthor && authStr.toLowerCase().includes(excludeAuthor)) continue;
    if (venue && !String(w.venue || "").toLowerCase().includes(venue)) continue;
    if (tag && !tags.some((tg) => tg.toLowerCase().includes(tag))) continue;

    if (q) {
      const hay =
        lookIn === "authors"
          ? authStr.toLowerCase()
          : lookIn === "metadata"
            ? `${w.title} ${authStr} ${w.venue} ${w.bib_key} ${tags.join(" ")}`.toLowerCase()
            : `${w.title} ${authStr} ${w.venue} ${w.abstract} ${w.full_text} ${tags.join(" ")}`.toLowerCase();
      if (!hay.includes(q) && !qTerms.every((t) => hay.includes(t))) continue;
    }

    items.push({
      id: w.id,
      bib_key: w.bib_key,
      title: w.title,
      year: w.year,
      venue: w.venue,
      venue_tier: w.venue_tier,
      work_type: w.work_type,
      kind: w.kind,
      arxiv_id: w.arxiv_id,
      url: w.url,
      held: Boolean(w.held),
      read_status: w.read_status,
      opened_count: w.opened_count,
      starred: Boolean(w.starred),
      citation_count: w.citation_count,
      out_events: w.out_events,
      in_events: w.in_events,
      bundle_count: w.bundle_count,
      verification_status: w.verification_status,
      declared_ref_count: w.declared_ref_count,
      extracted_ref_count: w.extracted_ref_count,
      added_at: w.added_at,
      authors: wAuths,
      authors_display: authNames.slice(0, 3).join(", ") + (authNames.length > 3 ? " et al." : ""),
      tags,
      tldr: w.tldr,
    });
  }

  if (sortBy === "year_desc") items.sort((a, b) => b.year - a.year || b.citation_count - a.citation_count);
  else if (sortBy === "year_asc") items.sort((a, b) => a.year - b.year || b.citation_count - a.citation_count);
  else if (sortBy === "citations") items.sort((a, b) => b.citation_count - a.citation_count);
  else if (sortBy === "added") items.sort((a, b) => String(b.added_at).localeCompare(String(a.added_at)) || b.id - a.id);
  else {
    items.sort(
      (a, b) =>
        Number(b.starred) - Number(a.starred) ||
        b.opened_count - a.opened_count ||
        Number(b.held) - Number(a.held) ||
        b.citation_count - a.citation_count,
    );
  }

  const topEntries = <K,>(m: Map<K, number>, n: number) =>
    [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);

  return {
    total: items.length,
    kind_counts: kindCounts,
    items,
    facets: {
      authors: topEntries(authorFacet, 18).map(([name, count]) => ({ name, count })),
      years: [...yearFacet.entries()].sort((a, b) => a[0] - b[0]).map(([year, count]) => ({ year, count })),
      venues: topEntries(venueFacet, 15).map(([name, count]) => ({ name, count })),
      types: topEntries(typeFacet, 10).map(([name, count]) => ({ name, count })),
      tags: topEntries(tagFacet, 18).map(([name, count]) => ({ name, count })),
    },
  };
}

export async function getWorkDetail(db: D1Database, workId: number): Promise<any> {
  const w = await firstRow(db, "SELECT * FROM works WHERE id = ?1", workId);
  if (!w) return null;
  await db.prepare("UPDATE works SET opened_count = opened_count + 1 WHERE id = ?1").bind(workId).run();
  const [authors, outgoing, incoming] = await Promise.all([
    allRows(db, "SELECT thinker_id, author_name, role FROM work_authors WHERE work_id = ?1 ORDER BY author_order", workId),
    allRows(db, "SELECT * FROM citation_events WHERE citing_work_id = ?1 ORDER BY page_num ASC, id ASC", workId),
    allRows(
      db,
      `SELECT ce.*, cw.title AS citing_title, cw.year AS citing_year, cw.venue AS citing_venue, cw.bib_key AS citing_bib_key
       FROM citation_events ce JOIN works cw ON cw.id = ce.citing_work_id
       WHERE ce.cited_work_id = ?1 ORDER BY cw.year DESC`,
      workId,
    ),
  ]);
  return {
    work: { ...w, held: Boolean(w.held), starred: Boolean(w.starred), sections: safeJsonParse(w.sections_json, []), tags: safeJsonParse(w.tags_json, []) },
    authors,
    outgoing_citations: outgoing,
    incoming_citations: incoming,
  };
}

// =========================================================================
// 3. CITATION UNIVERSE, SHARED UNIVERSE (A ∩ B), LEDGER, COHORTS
// =========================================================================
export async function getCitationUniverse(db: D1Database, thinkerId: number, sp?: URLSearchParams): Promise<any> {
  const thinker = await firstRow(db, "SELECT * FROM thinkers WHERE id = ?1", thinkerId);
  if (!thinker) return null;

  const minEvents = Math.max(1, Number(sp?.get("min_events") || 1));
  const includeSelf = sp?.get("include_self") === "true";
  const topN = Math.max(10, Math.min(200, Number(sp?.get("top_n") || 60)));
  const rankBy = sp?.get("rank_by") || "engagement_importance";
  const yearFrom = sp?.get("year_from") ? Number(sp.get("year_from")) : undefined;
  const yearTo = sp?.get("year_to") ? Number(sp.get("year_to")) : undefined;
  const whereLocs = (sp?.get("where_locs") || "").split(",").map((s) => s.trim()).filter(Boolean);
  const howCited = (sp?.get("how_cited") || "").split(",").map((s) => s.trim()).filter(Boolean);
  const searchQ = (sp?.get("search_q") || "").trim().toLowerCase();

  const allWorks = await allRows(
    db,
    `SELECT DISTINCT w.* FROM works w JOIN work_authors wa ON wa.work_id = w.id
     WHERE wa.thinker_id = ?1 ORDER BY w.year DESC, w.citation_count DESC`,
    thinkerId,
  );
  const inScope = allWorks.filter((w) => (!yearFrom || w.year >= yearFrom) && (!yearTo || w.year <= yearTo));
  const inScopeIds = inScope.map((w) => w.id);

  let rawEvents: any[] = [];
  if (inScopeIds.length > 0) {
    const ph = inScopeIds.map((_, i) => `?${i + 1}`).join(",");
    rawEvents = await allRows(
      db,
      `SELECT ce.*, cw.year AS citing_year, cw.title AS citing_title, cw.venue AS citing_venue,
              tw.held AS cited_work_held
       FROM citation_events ce
       JOIN works cw ON cw.id = ce.citing_work_id
       LEFT JOIN works tw ON tw.id = ce.cited_work_id
       WHERE ce.citing_work_id IN (${ph})`,
      ...inScopeIds,
    );
  }

  const whereCounts: Record<string, number> = {};
  const howCounts: Record<string, number> = {};
  let selfExcluded = 0;
  let unresolved = 0;
  const events: any[] = [];

  for (const e of rawEvents) {
    whereCounts[e.where_loc] = (whereCounts[e.where_loc] ?? 0) + 1;
    howCounts[e.how_cited] = (howCounts[e.how_cited] ?? 0) + 1;
    if (!e.resolved) unresolved += 1;
    if (!includeSelf && e.cited_thinker_id === thinkerId) {
      selfExcluded += 1;
      continue;
    }
    if (whereLocs.length && !whereLocs.includes(e.where_loc)) continue;
    if (howCited.length && !howCited.includes(e.how_cited)) continue;
    if (searchQ && !`${e.cited_author_name} ${e.cited_title} ${e.quote_passage} ${e.citing_title}`.toLowerCase().includes(searchQ)) {
      continue;
    }
    events.push(e);
  }

  const [memoRows, heldRows, allThinkerIds, essays, memos, cohorts] = await Promise.all([
    allRows(db, "SELECT target_thinker_id FROM memos_essays WHERE source_thinker_id = ?1 AND kind = 'citation_memo'", thinkerId),
    allRows(db, "SELECT DISTINCT wa.thinker_id FROM work_authors wa JOIN works w ON w.id = wa.work_id WHERE w.held = 1 AND wa.thinker_id IS NOT NULL"),
    allRows(db, "SELECT id FROM thinkers"),
    allRows(db, "SELECT * FROM memos_essays WHERE source_thinker_id = ?1 AND kind = 'universe_essay' ORDER BY updated_at DESC", thinkerId),
    allRows(
      db,
      `SELECT m.*, t.name AS target_name FROM memos_essays m LEFT JOIN thinkers t ON t.id = m.target_thinker_id
       WHERE m.source_thinker_id = ?1 AND m.kind = 'citation_memo' ORDER BY m.updated_at DESC`,
      thinkerId,
    ),
    listCohortsForThinker(db, thinkerId),
  ]);

  const memoTargetSet = new Set(memoRows.map((r) => r.target_thinker_id));
  const heldSet = new Set(heldRows.map((r) => r.thinker_id));
  const refSet = new Set(allThinkerIds.map((r) => r.id));

  const personMap = new Map<string, any>();
  const workAgg = new Map<string, any>();
  const yearlyTotals = new Map<number, number>();
  const personYearly = new Map<string, Map<number, number>>();

  for (const e of events) {
    const pkey = e.cited_thinker_id ? String(e.cited_thinker_id) : `name:${e.cited_author_name}`;
    const cy = Number(e.citing_year || 2024);
    yearlyTotals.set(cy, (yearlyTotals.get(cy) ?? 0) + 1);
    const py = personYearly.get(pkey) ?? new Map<number, number>();
    py.set(cy, (py.get(cy) ?? 0) + 1);
    personYearly.set(pkey, py);

    const wkey = e.cited_work_id ? String(e.cited_work_id) : `${e.cited_title}:${e.cited_year}`;
    const depth = e.engagement_depth || "supporting";
    const stance = e.stance || "cites";

    if (!personMap.has(pkey)) {
      personMap.set(pkey, {
        key: pkey,
        thinker_id: e.cited_thinker_id ?? null,
        name: e.cited_author_name,
        events: 0,
        citing_work_ids: new Set<number>(),
        cited_work_keys: new Set<string>(),
        first_year: cy,
        last_year: cy,
        deepest_engagement: "undetermined",
        depth_counts: {} as Record<string, number>,
        stances: {} as Record<string, number>,
        top_work_title: e.cited_title,
        top_work_year: e.cited_year,
        sample_explanation: e.explanation,
        held: e.cited_thinker_id ? heldSet.has(e.cited_thinker_id) : false,
        referee: e.cited_thinker_id ? refSet.has(e.cited_thinker_id) : false,
        has_memo: e.cited_thinker_id ? memoTargetSet.has(e.cited_thinker_id) : false,
      });
    }
    const p = personMap.get(pkey)!;
    p.events += 1;
    p.citing_work_ids.add(e.citing_work_id);
    p.cited_work_keys.add(wkey);
    p.first_year = Math.min(p.first_year, cy);
    p.last_year = Math.max(p.last_year, cy);
    p.depth_counts[depth] = (p.depth_counts[depth] ?? 0) + 1;
    p.stances[stance] = (p.stances[stance] ?? 0) + 1;
    if ((DEPTH_RANK[depth] ?? 0) > (DEPTH_RANK[p.deepest_engagement] ?? 0)) {
      p.deepest_engagement = depth;
      p.top_work_title = e.cited_title;
      p.top_work_year = e.cited_year;
      p.sample_explanation = e.explanation;
    }

    if (!workAgg.has(wkey)) {
      workAgg.set(wkey, {
        key: wkey,
        work_id: e.cited_work_id ?? null,
        title: e.cited_title,
        year: e.cited_year,
        author_name: e.cited_author_name,
        thinker_id: e.cited_thinker_id ?? null,
        events: 0,
        citing_work_ids: new Set<number>(),
        deepest_engagement: "undetermined",
        stances: {} as Record<string, number>,
        held: Boolean(e.cited_work_held),
        rationale: e.explanation,
      });
    }
    const wk = workAgg.get(wkey)!;
    wk.events += 1;
    wk.citing_work_ids.add(e.citing_work_id);
    wk.stances[stance] = (wk.stances[stance] ?? 0) + 1;
    if ((DEPTH_RANK[depth] ?? 0) > (DEPTH_RANK[wk.deepest_engagement] ?? 0)) {
      wk.deepest_engagement = depth;
      wk.rationale = e.explanation;
    }
  }

  const nodes: any[] = [];
  for (const p of personMap.values()) {
    if (p.events < minEvents) continue;
    const textsCount = p.citing_work_ids.size;
    const worksCited = p.cited_work_keys.size;
    let engScore = (DEPTH_WEIGHT[p.deepest_engagement] ?? 1) * 4 + textsCount * 6;
    for (const [k, v] of Object.entries(p.depth_counts as Record<string, number>)) {
      engScore += (DEPTH_WEIGHT[k] ?? 1) * v;
    }
    const dominantStance =
      Object.entries(p.stances as Record<string, number>).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "cites";
    const dcParts = ["central", "substantive", "supporting", "passing"]
      .filter((l) => p.depth_counts[l])
      .map((l) => `${p.depth_counts[l]} ${l}`);
    nodes.push({
      key: p.key,
      thinker_id: p.thinker_id,
      name: p.name,
      events: p.events,
      texts_count: textsCount,
      works_cited: worksCited,
      first_year: p.first_year,
      last_year: p.last_year,
      deepest_engagement: p.deepest_engagement,
      engagement_score: Math.round(engScore * 100) / 100,
      depth_counts: p.depth_counts,
      stances: p.stances,
      dominant_stance: dominantStance,
      top_work_title: p.top_work_title,
      top_work_year: p.top_work_year,
      blurb: `Across ${worksCited} cited work${worksCited !== 1 ? "s" : ""} (${dcParts.join(", ")}): ${p.top_work_title} (${p.top_work_year}): ${p.sample_explanation}`,
      held: p.held,
      referee: p.referee,
      has_memo: p.has_memo,
    });
  }

  if (rankBy === "total_citations") nodes.sort((a, b) => b.events - a.events || b.texts_count - a.texts_count);
  else if (rankBy === "breadth_texts") nodes.sort((a, b) => b.texts_count - a.texts_count || b.events - a.events);
  else if (rankBy === "first_cited_year") nodes.sort((a, b) => a.first_year - b.first_year || b.events - a.events);
  else {
    nodes.sort(
      (a, b) =>
        (DEPTH_RANK[b.deepest_engagement] ?? 0) - (DEPTH_RANK[a.deepest_engagement] ?? 0) ||
        b.engagement_score - a.engagement_score ||
        b.events - a.events,
    );
  }

  const totalPersons = nodes.length;
  const shownNodes = nodes.slice(0, topN);

  const engCounts: Record<string, number> = { central: 0, substantive: 0, supporting: 0, passing: 0, undetermined: 0 };
  const worksList = [...workAgg.values()]
    .map((wk) => {
      engCounts[wk.deepest_engagement] = (engCounts[wk.deepest_engagement] ?? 0) + 1;
      return {
        key: wk.key,
        work_id: wk.work_id,
        title: wk.title,
        year: wk.year,
        author_name: wk.author_name,
        thinker_id: wk.thinker_id,
        events: wk.events,
        texts_count: wk.citing_work_ids.size,
        deepest_engagement: wk.deepest_engagement,
        stances: wk.stances,
        held: wk.held,
        rationale: wk.rationale,
      };
    })
    .sort((a, b) => (DEPTH_RANK[b.deepest_engagement] ?? 0) - (DEPTH_RANK[a.deepest_engagement] ?? 0) || b.events - a.events);

  const featuredCentral = worksList.filter((w) => w.deepest_engagement === "central").slice(0, 3);
  const yearsFound = [...yearlyTotals.keys()].sort((a, b) => a - b);
  const minY = yearsFound.length ? yearsFound[0] : 2020;
  const maxY = yearsFound.length ? yearsFound[yearsFound.length - 1] : 2025;
  const yearAxis: number[] = [];
  for (let y = minY; y <= maxY; y++) yearAxis.push(y);

  let maxRowPeak = 1;
  const timelineRows = [...shownNodes]
    .slice(0, 12)
    .sort((a, b) => b.events - a.events)
    .map((n) => {
      const py = personYearly.get(n.key) ?? new Map<number, number>();
      const series = yearAxis.map((y) => ({ year: y, count: py.get(y) ?? 0 }));
      const peak = series.reduce((best, pt) => (pt.count > best.count ? pt : best), { year: maxY, count: 0 });
      maxRowPeak = Math.max(maxRowPeak, peak.count);
      return {
        key: n.key,
        thinker_id: n.thinker_id,
        name: n.name,
        total: n.events,
        first_year: n.first_year,
        last_year: n.last_year,
        peak_year: peak.year,
        peak_count: peak.count,
        series,
      };
    });

  return {
    thinker: {
      id: thinker.id,
      name: thinker.name,
      slug: thinker.slug,
      years_active: thinker.years_active,
      affiliation: thinker.affiliation,
      bio: thinker.bio,
    },
    summary: {
      total_references: workAgg.size,
      total_events: events.length,
      total_persons: totalPersons,
      shown_persons: shownNodes.length,
      texts_held: allWorks.length,
      texts_read: allWorks.filter((w) => w.read_status === "parsed" || w.read_status === "verified").length,
      texts_in_scope: inScope.length,
      unresolved_citations: unresolved,
      self_citations_excluded: selfExcluded,
      memos_count: memos.length,
      year_min: minY,
      year_max: maxY,
      where_counts: whereCounts,
      how_counts: howCounts,
    },
    source_engagement: {
      total_cited_works: worksList.length,
      assessed_works: worksList.length - (engCounts.undetermined ?? 0),
      counts: engCounts,
      featured_central: featuredCentral.length >= 3 ? featuredCentral : worksList.slice(0, 3),
    },
    nodes: shownNodes,
    works: worksList,
    texts: allWorks.map((w) => ({
      id: w.id,
      bib_key: w.bib_key,
      title: w.title,
      year: w.year,
      venue: w.venue,
      venue_tier: w.venue_tier,
      held: Boolean(w.held),
      citation_events_extracted: events.filter((e) => e.citing_work_id === w.id).length,
      declared_ref_count: w.declared_ref_count,
      extracted_ref_count: w.extracted_ref_count,
      verification_status: w.verification_status,
    })),
    timeline: {
      years: yearAxis,
      totals: yearAxis.map((y) => ({ year: y, count: yearlyTotals.get(y) ?? 0 })),
      max_row_peak: maxRowPeak,
      rows: timelineRows,
    },
    essay: essays[0] ?? null,
    memos,
    cohorts,
  };
}

export async function getSharedUniverse(db: D1Database, aId: number, bId: number, sp?: URLSearchParams): Promise<any> {
  const wide = new URLSearchParams();
  wide.set("top_n", "500");
  if (sp?.get("include_self") === "true") wide.set("include_self", "true");
  if (sp?.get("search_q")) wide.set("search_q", sp.get("search_q")!);

  const [uniA, uniB] = await Promise.all([
    getCitationUniverse(db, aId, wide),
    getCitationUniverse(db, bId, wide),
  ]);
  if (!uniA || !uniB) return null;

  const directCount = async (workIds: number[], targetTid: number) => {
    if (!workIds.length) return { ev: 0, tx: 0 };
    const ph = workIds.map((_, i) => `?${i + 1}`).join(",");
    const row = await firstRow<{ ev: number; tx: number }>(
      db,
      `SELECT COUNT(*) AS ev, COUNT(DISTINCT citing_work_id) AS tx FROM citation_events
       WHERE citing_work_id IN (${ph}) AND cited_thinker_id = ?${workIds.length + 1}`,
      ...workIds,
      targetTid,
    );
    return { ev: row?.ev ?? 0, tx: row?.tx ?? 0 };
  };

  const [a2b, b2a, essay] = await Promise.all([
    directCount(uniA.texts.map((t: any) => t.id), bId),
    directCount(uniB.texts.map((t: any) => t.id), aId),
    firstRow(
      db,
      `SELECT * FROM memos_essays WHERE kind = 'shared_essay'
       AND ((source_thinker_id = ?1 AND target_thinker_id = ?2) OR (source_thinker_id = ?2 AND target_thinker_id = ?1))
       ORDER BY updated_at DESC LIMIT 1`,
      aId,
      bId,
    ),
  ]);

  const mapA = new Map<string, any>(uniA.nodes.map((n: any) => [n.key, n]));
  const mapB = new Map<string, any>(uniB.nodes.map((n: any) => [n.key, n]));
  const minEvents = Math.max(1, Number(sp?.get("min_events") || 1));
  const topN = Math.max(10, Number(sp?.get("top_n") || 60));

  const sharedPersons: any[] = [];
  const onlyA: any[] = [];
  const onlyB: any[] = [];

  for (const [k, na] of mapA.entries()) {
    const nb = mapB.get(k);
    if (!nb) {
      onlyA.push(na);
    } else if (Math.min(na.events, nb.events) >= minEvents) {
      const logRatio = Math.log((nb.events + 0.5) / (na.events + 0.5)) / Math.log(3);
      sharedPersons.push({
        key: k,
        thinker_id: na.thinker_id,
        name: na.name,
        a_events: na.events,
        a_texts: na.texts_count,
        a_depth: na.deepest_engagement,
        b_events: nb.events,
        b_texts: nb.texts_count,
        b_depth: nb.deepest_engagement,
        min_events: Math.min(na.events, nb.events),
        sum_events: na.events + nb.events,
        log_ratio: Math.round(Math.max(-2.3, Math.min(2.3, logRatio)) * 1000) / 1000,
        held: na.held || nb.held,
        referee: na.referee || nb.referee,
        has_memo: na.has_memo || nb.has_memo,
      });
    }
  }
  for (const [k, nb] of mapB.entries()) {
    if (!mapA.has(k)) onlyB.push(nb);
  }

  sharedPersons.sort((a, b) => b.min_events - a.min_events || b.sum_events - a.sum_events);
  onlyA.sort((a, b) => (DEPTH_RANK[b.deepest_engagement] ?? 0) - (DEPTH_RANK[a.deepest_engagement] ?? 0) || b.events - a.events);
  onlyB.sort((a, b) => (DEPTH_RANK[b.deepest_engagement] ?? 0) - (DEPTH_RANK[a.deepest_engagement] ?? 0) || b.events - a.events);

  const wMapA = new Map<string, any>(uniA.works.map((w: any) => [w.key, w]));
  const wMapB = new Map<string, any>(uniB.works.map((w: any) => [w.key, w]));
  const sharedWorks: any[] = [];
  for (const [k, wa] of wMapA.entries()) {
    const wb = wMapB.get(k);
    if (wb) {
      sharedWorks.push({
        key: k,
        work_id: wa.work_id,
        title: wa.title,
        author_name: wa.author_name,
        year: wa.year,
        a_events: wa.events,
        a_texts: wa.texts_count,
        a_depth: wa.deepest_engagement,
        b_events: wb.events,
        b_texts: wb.texts_count,
        b_depth: wb.deepest_engagement,
        min_events: Math.min(wa.events, wb.events),
        sum_events: wa.events + wb.events,
        held: wa.held,
      });
    }
  }
  sharedWorks.sort((a, b) => b.min_events - a.min_events || b.sum_events - a.sum_events);

  const unionPersons = new Set([...mapA.keys(), ...mapB.keys()]).size;
  const unionWorks = new Set([...wMapA.keys(), ...wMapB.keys()]).size;

  return {
    thinker_a: uniA.thinker,
    thinker_b: uniB.thinker,
    summary_a: uniA.summary,
    summary_b: uniB.summary,
    cross_citations: {
      a_cites_b_events: a2b.ev,
      a_cites_b_texts: a2b.tx,
      b_cites_a_events: b2a.ev,
      b_cites_a_texts: b2a.tx,
      a_self_excluded: uniA.summary.self_citations_excluded,
      b_self_excluded: uniB.summary.self_citations_excluded,
    },
    jaccard: {
      persons_pct: Math.round((sharedPersons.length / Math.max(1, unionPersons)) * 1000) / 10,
      works_pct: Math.round((sharedWorks.length / Math.max(1, unionWorks)) * 1000) / 10,
      shared_persons_total: sharedPersons.length,
      shared_works_total: sharedWorks.length,
    },
    only_a: onlyA.slice(0, 25),
    only_b: onlyB.slice(0, 25),
    shared_persons: sharedPersons.slice(0, topN),
    shared_works: sharedWorks,
    essay,
  };
}

export async function getCitationLedger(
  db: D1Database,
  sourceId: number,
  targetId: number | null,
  targetAuthorName: string | null,
): Promise<any> {
  const src = await firstRow(db, "SELECT id, name, slug FROM thinkers WHERE id = ?1", sourceId);
  if (!src) return null;

  const srcWorks = await allRows<{ work_id: number }>(db, "SELECT DISTINCT work_id FROM work_authors WHERE thinker_id = ?1", sourceId);
  const srcWids = srcWorks.map((r) => r.work_id);
  if (!srcWids.length) {
    return { source: src, target_thinker_id: targetId, target_name: targetAuthorName || "", total_events: 0, total_places: 0, total_texts: 0, depth_summary: {}, where_counts: {}, how_counts: {}, stance_counts: {}, works_by_importance: [], texts: [], cited_back: { checked: true, events: 0, texts: 0, sample_works: [] }, memo: null };
  }

  const ph = srcWids.map((_, i) => `?${i + 1}`).join(",");
  let tgtName = targetAuthorName || "Unknown";
  let rows: any[] = [];

  if (targetId) {
    const tgt = await firstRow(db, "SELECT id, name FROM thinkers WHERE id = ?1", targetId);
    if (tgt) tgtName = tgt.name;
    rows = await allRows(
      db,
      `SELECT ce.*, cw.title AS citing_title, cw.year AS citing_year, cw.venue AS citing_venue, cw.bib_key AS citing_bib_key
       FROM citation_events ce JOIN works cw ON cw.id = ce.citing_work_id
       WHERE ce.citing_work_id IN (${ph}) AND ce.cited_thinker_id = ?${srcWids.length + 1}
       ORDER BY cw.year ASC, ce.page_num ASC`,
      ...srcWids,
      targetId,
    );
  } else {
    rows = await allRows(
      db,
      `SELECT ce.*, cw.title AS citing_title, cw.year AS citing_year, cw.venue AS citing_venue, cw.bib_key AS citing_bib_key
       FROM citation_events ce JOIN works cw ON cw.id = ce.citing_work_id
       WHERE ce.citing_work_id IN (${ph}) AND lower(ce.cited_author_name) = lower(?${srcWids.length + 1})
       ORDER BY cw.year ASC, ce.page_num ASC`,
      ...srcWids,
      tgtName,
    );
  }

  const citedWorksMap = new Map<string, any>();
  const citingTextsMap = new Map<number, any>();
  const whereCounts: Record<string, number> = {};
  const howCounts: Record<string, number> = {};
  const stanceCounts: Record<string, number> = {};
  const depthSummary: Record<string, number> = {};

  for (const r of rows) {
    whereCounts[r.where_loc] = (whereCounts[r.where_loc] ?? 0) + 1;
    howCounts[r.how_cited] = (howCounts[r.how_cited] ?? 0) + 1;
    stanceCounts[r.stance] = (stanceCounts[r.stance] ?? 0) + 1;

    const wk = `${r.cited_work_id || r.cited_title}:${r.cited_year}`;
    if (!citedWorksMap.has(wk)) {
      citedWorksMap.set(wk, {
        work_id: r.cited_work_id,
        title: r.cited_title,
        year: r.cited_year,
        depth: r.engagement_depth,
        events_count: 0,
        citing_work_ids: new Set<number>(),
        rationale: r.explanation,
        passages: [] as any[],
      });
    }
    const cw = citedWorksMap.get(wk)!;
    cw.events_count += 1;
    cw.citing_work_ids.add(r.citing_work_id);
    if ((DEPTH_RANK[r.engagement_depth] ?? 0) > (DEPTH_RANK[cw.depth] ?? 0)) {
      cw.depth = r.engagement_depth;
      cw.rationale = r.explanation;
    }
    if (cw.passages.length < 4) {
      cw.passages.push({
        event_id: r.id,
        quote: r.quote_passage,
        citing_title: r.citing_title,
        citing_year: r.citing_year,
        page_num: r.page_num,
        section_name: r.section_name,
        stance: r.stance,
      });
    }

    if (!citingTextsMap.has(r.citing_work_id)) {
      citingTextsMap.set(r.citing_work_id, {
        work_id: r.citing_work_id,
        bib_key: r.citing_bib_key,
        title: r.citing_title,
        year: r.citing_year,
        venue: r.citing_venue,
        events: [] as any[],
      });
    }
    citingTextsMap.get(r.citing_work_id)!.events.push({
      id: r.id,
      cited_title: r.cited_title,
      cited_year: r.cited_year,
      where_loc: r.where_loc,
      how_cited: r.how_cited,
      stance: r.stance,
      engagement_depth: r.engagement_depth,
      page_num: r.page_num,
      section_name: r.section_name,
      quote_passage: r.quote_passage,
      explanation: r.explanation,
      word_count: String(r.quote_passage || "").split(/\s+/).length,
    });
  }

  const worksByImportance = [...citedWorksMap.values()]
    .map((item) => {
      depthSummary[item.depth] = (depthSummary[item.depth] ?? 0) + 1;
      return {
        work_id: item.work_id,
        title: item.title,
        year: item.year,
        depth: item.depth,
        events_count: item.events_count,
        texts_count: item.citing_work_ids.size,
        rationale: item.rationale,
        passages: item.passages,
      };
    })
    .sort((a, b) => (DEPTH_RANK[b.depth] ?? 0) - (DEPTH_RANK[a.depth] ?? 0) || b.events_count - a.events_count);

  const citedBack = { checked: true, events: 0, texts: 0, sample_works: [] as any[] };
  let memo = null;
  if (targetId) {
    const tgtWorks = await allRows<{ work_id: number }>(db, "SELECT DISTINCT work_id FROM work_authors WHERE thinker_id = ?1", targetId);
    if (tgtWorks.length) {
      const ph2 = tgtWorks.map((_, i) => `?${i + 1}`).join(",");
      const cb = await allRows(
        db,
        `SELECT cw.id, cw.title, cw.year, COUNT(*) AS cnt
         FROM citation_events ce JOIN works cw ON cw.id = ce.citing_work_id
         WHERE ce.citing_work_id IN (${ph2}) AND ce.cited_thinker_id = ?${tgtWorks.length + 1}
         GROUP BY cw.id ORDER BY cnt DESC`,
        ...tgtWorks.map((r) => r.work_id),
        sourceId,
      );
      citedBack.events = cb.reduce((s, r) => s + Number(r.cnt), 0);
      citedBack.texts = cb.length;
      citedBack.sample_works = cb.slice(0, 5).map((r) => ({ id: r.id, title: r.title, year: r.year, events: r.cnt }));
    }
    memo = await firstRow(
      db,
      "SELECT * FROM memos_essays WHERE source_thinker_id = ?1 AND target_thinker_id = ?2 AND kind = 'citation_memo' ORDER BY updated_at DESC LIMIT 1",
      sourceId,
      targetId,
    );
  }

  return {
    source: src,
    target_thinker_id: targetId,
    target_name: tgtName,
    total_events: rows.length,
    total_places: rows.length,
    total_texts: citingTextsMap.size,
    depth_summary: depthSummary,
    where_counts: whereCounts,
    how_counts: howCounts,
    stance_counts: stanceCounts,
    works_by_importance: worksByImportance,
    texts: [...citingTextsMap.values()],
    cited_back: citedBack,
    memo,
  };
}

export async function listCohortsForThinker(db: D1Database, sourceId: number): Promise<any[]> {
  const cohorts = await allRows(
    db,
    `SELECT c.*, s.name AS school_name, s.color AS school_color
     FROM cohorts c LEFT JOIN schools s ON s.id = c.school_id
     WHERE c.source_thinker_id = ?1 ORDER BY c.id ASC`,
    sourceId,
  );
  if (!cohorts.length) return [];

  const srcWorks = await allRows<{ work_id: number }>(db, "SELECT DISTINCT work_id FROM work_authors WHERE thinker_id = ?1", sourceId);
  const srcWids = srcWorks.map((r) => r.work_id);

  const out: any[] = [];
  for (const c of cohorts) {
    const membersRows = await allRows(
      db,
      `SELECT cm.*, t.name AS member_name, t.bio AS member_bio, t.works_harvested, t.citations_harvested
       FROM cohort_members cm JOIN thinkers t ON t.id = cm.member_thinker_id
       WHERE cm.cohort_id = ?1 ORDER BY cm.struck ASC, cm.id ASC`,
      c.id,
    );
    let engaged = 0;
    let neverCited = 0;
    const members: any[] = [];

    for (const m of membersRows) {
      let stats = { refs: 0, events: 0, texts: 0, y_min: null as number | null, y_max: null as number | null };
      if (srcWids.length) {
        const ph = srcWids.map((_, i) => `?${i + 1}`).join(",");
        const s = await firstRow<any>(
          db,
          `SELECT COUNT(DISTINCT COALESCE(cited_work_id, cited_title)) AS refs, COUNT(*) AS events,
                  COUNT(DISTINCT citing_work_id) AS texts, MIN(cw.year) AS y_min, MAX(cw.year) AS y_max
           FROM citation_events ce JOIN works cw ON cw.id = ce.citing_work_id
           WHERE ce.citing_work_id IN (${ph}) AND ce.cited_thinker_id = ?${srcWids.length + 1}`,
          ...srcWids,
          m.member_thinker_id,
        );
        if (s) stats = s;
      }
      const ev = Number(stats.events || 0);
      if (!m.struck) {
        if (ev > 0) engaged += 1;
        else neverCited += 1;
      }
      members.push({
        id: m.id,
        member_thinker_id: m.member_thinker_id,
        name: m.member_name,
        bio: String(m.member_bio || "").slice(0, 130),
        circle: m.circle,
        referee_status: m.referee_status,
        works_harvested: m.works_harvested,
        citations_harvested: m.citations_harvested,
        refs: Number(stats.refs || 0),
        events: ev,
        texts: Number(stats.texts || 0),
        years: stats.y_min && stats.y_max ? (stats.y_min === stats.y_max ? String(stats.y_min) : `${stats.y_min}–${stats.y_max}`) : "—",
        lens_accuracy: Boolean(m.lens_accuracy),
        lens_reception: Boolean(m.lens_reception),
        lens_baselines: Boolean(m.lens_baselines),
        executor: m.executor,
        struck: Boolean(m.struck),
        dossier_status: m.dossier_status,
        dossier_markdown: m.dossier_markdown,
      });
    }
    members.sort((a, b) => Number(a.struck) - Number(b.struck) || b.events - a.events);
    out.push({
      ...c,
      engaged_count: engaged,
      never_cited_count: neverCited,
      active_total: engaged + neverCited,
      members,
    });
  }
  return out;
}

export async function getThinkerProfile(db: D1Database, thinkerId: number): Promise<any> {
  const t = await firstRow(db, "SELECT * FROM thinkers WHERE id = ?1", thinkerId);
  if (!t) return null;
  const authored = await allRows(
    db,
    "SELECT w.* FROM works w JOIN work_authors wa ON wa.work_id = w.id WHERE wa.thinker_id = ?1 ORDER BY w.year DESC",
    thinkerId,
  );
  const wids = authored.map((w) => w.id);
  let coauthors: any[] = [];
  if (wids.length) {
    const ph = wids.map((_, i) => `?${i + 1}`).join(",");
    coauthors = await allRows(
      db,
      `SELECT wa.author_name AS name, wa.thinker_id, COUNT(DISTINCT wa.work_id) AS count
       FROM work_authors wa
       WHERE wa.work_id IN (${ph}) AND (wa.thinker_id IS NULL OR wa.thinker_id != ?${wids.length + 1})
       GROUP BY wa.author_name ORDER BY count DESC LIMIT 24`,
      ...wids,
      thinkerId,
    );
  }
  const [epRows, debRows, uni, peers] = await Promise.all([
    allRows(db, "SELECT * FROM epistemic_relations WHERE thinker_id = ?1 ORDER BY count DESC", thinkerId),
    allRows(db, "SELECT * FROM debates_positions WHERE thinker_id = ?1 ORDER BY id ASC", thinkerId),
    getCitationUniverse(db, thinkerId, new URLSearchParams("top_n=15")),
    allRows(
      db,
      `SELECT t.id, t.name, COUNT(ce.id) AS out_cnt
       FROM thinkers t JOIN work_authors wa ON wa.thinker_id = t.id JOIN citation_events ce ON ce.citing_work_id = wa.work_id
       WHERE t.id != ?1 GROUP BY t.id HAVING out_cnt > 0 ORDER BY out_cnt DESC LIMIT 8`,
      thinkerId,
    ),
  ]);

  const epistemic: Record<string, any[]> = { defines: [], criticizes: [], builds_on: [], answers: [] };
  for (const r of epRows) {
    (epistemic[r.relation_type] ??= []).push({
      id: r.id,
      label: r.target_label,
      target_thinker_id: r.target_thinker_id,
      count: r.count,
      work_ids: safeJsonParse(r.work_ids_json, []),
    });
  }
  const debates: any[] = [];
  const positionShifts: any[] = [];
  const objections: any[] = [];
  let ourDelta: any = null;
  for (const r of debRows) {
    const item = {
      ...r,
      years: safeJsonParse(r.years_json, []),
      supporting_work_ids: safeJsonParse(r.supporting_work_ids_json, []),
      refuting_work_ids: safeJsonParse(r.refuting_work_ids_json, []),
    };
    if (r.category === "position_shift") positionShifts.push(item);
    else if (r.category === "objection") objections.push(item);
    else if (r.category === "our_delta") ourDelta = item;
    else debates.push(item);
  }

  return {
    thinker: { ...t, tags: safeJsonParse(t.tags_json, []), watching: Boolean(t.watching), verified_ok: Boolean(t.verified_ok) },
    holdings: { records: authored.length, held: authored.filter((w) => w.held).length, last_audited_at: t.last_audited_at },
    coauthors,
    epistemic,
    our_delta: ourDelta,
    debates,
    position_shifts: positionShifts,
    objections,
    cites_summary: {
      summary: uni.summary,
      essay: uni.essay,
      memos: uni.memos,
      most_cited_persons: uni.nodes.slice(0, 12),
      most_cited_works: uni.works.slice(0, 10),
      cited_back: [],
      shared_peers: peers,
    },
  };
}

// =========================================================================
// 4. THE REFEREE: ENTITY HUB + MULTI-ENTITY BRIDGING + COVERAGE MATRIX + AUDIT
// =========================================================================
export async function getRefereeHub(db: D1Database, thinkerId: number): Promise<any> {
  const t = await firstRow(db, "SELECT * FROM thinkers WHERE id = ?1", thinkerId);
  if (!t) return null;

  const [schools, works, directCiting, allSchools, venues] = await Promise.all([
    allRows(db, "SELECT s.*, sm.circle FROM schools s JOIN school_members sm ON sm.school_id = s.id WHERE sm.thinker_id = ?1", thinkerId),
    allRows(db, "SELECT w.* FROM works w JOIN work_authors wa ON wa.work_id = w.id WHERE wa.thinker_id = ?1 ORDER BY w.citation_count DESC, w.year DESC", thinkerId),
    allRows<{ citing_work_id: number }>(db, "SELECT DISTINCT citing_work_id FROM citation_events WHERE cited_thinker_id = ?1", thinkerId),
    allRows(db, "SELECT * FROM schools ORDER BY id ASC"),
    allRows(db, "SELECT venue, COUNT(*) AS articles FROM works WHERE venue != '' GROUP BY venue ORDER BY articles DESC LIMIT 25"),
  ]);

  const citingSet = new Set(directCiting.map((r) => r.citing_work_id));
  const authoredIds = works.map((w) => w.id);
  if (authoredIds.length) {
    const ph = authoredIds.map((_, i) => `?${i + 1}`).join(",");
    const extra = await allRows<{ citing_work_id: number }>(
      db,
      `SELECT DISTINCT citing_work_id FROM citation_events WHERE cited_work_id IN (${ph})`,
      ...authoredIds,
    );
    for (const r of extra) citingSet.add(r.citing_work_id);
  }

  let sharedThinkers: any[] = [];
  const citingArr = [...citingSet];
  if (citingArr.length) {
    const ph = citingArr.map((_, i) => `?${i + 1}`).join(",");
    sharedThinkers = await allRows(
      db,
      `SELECT ce.cited_thinker_id AS id, t.name, t.citations_harvested AS total_citations, t.works_harvested AS works_count,
              COUNT(DISTINCT ce.citing_work_id) AS shared_papers, COUNT(*) AS shared_events
       FROM citation_events ce JOIN thinkers t ON t.id = ce.cited_thinker_id
       WHERE ce.citing_work_id IN (${ph}) AND ce.cited_thinker_id != ?${citingArr.length + 1}
       GROUP BY ce.cited_thinker_id ORDER BY shared_papers DESC, shared_events DESC LIMIT 30`,
      ...citingArr,
      thinkerId,
    );
  }

  const membersAll = await allRows<{ school_id: number; thinker_id: number }>(db, "SELECT school_id, thinker_id FROM school_members");
  const sharedSchools = [];
  for (const sc of allSchools) {
    const mIds = membersAll.filter((m) => m.school_id === sc.id).map((m) => m.thinker_id);
    let spCnt = 0;
    if (mIds.length && citingArr.length) {
      const ph1 = citingArr.map((_, i) => `?${i + 1}`).join(",");
      const ph2 = mIds.map((_, i) => `?${citingArr.length + i + 1}`).join(",");
      const row = await firstRow<{ c: number }>(
        db,
        `SELECT COUNT(DISTINCT citing_work_id) AS c FROM citation_events WHERE citing_work_id IN (${ph1}) AND cited_thinker_id IN (${ph2})`,
        ...citingArr,
        ...mIds,
      );
      spCnt = row?.c ?? 0;
    }
    sharedSchools.push({ ...sc, thinkers_count: mIds.length, shared_papers: spCnt });
  }
  sharedSchools.sort((a, b) => b.shared_papers - a.shared_papers);

  const wExp = Math.max(t.works_expected, works.length, 1);
  const wHarv = Math.max(t.works_harvested, works.length);
  const cExp = Math.max(t.citations_expected, 1);
  const cHarv = Math.max(t.citations_harvested, citingArr.length);

  return {
    thinker: {
      ...t,
      tags: safeJsonParse(t.tags_json, []),
      watching: Boolean(t.watching),
      verified_ok: Boolean(t.verified_ok),
      works_expected: wExp,
      works_harvested: wHarv,
      works_pct: Math.min(100, Math.round((wHarv / wExp) * 100)),
      citations_expected: cExp,
      citations_harvested: cHarv,
      citations_pct: Math.round((cHarv / cExp) * 100),
      local_citing_papers: citingArr.length,
    },
    schools,
    works: works.map((w) => ({ ...w, held: Boolean(w.held), tags: safeJsonParse(w.tags_json, []) })),
    shared_thinkers: sharedThinkers,
    shared_schools: sharedSchools,
    venues,
  };
}

export async function runCrossAnalysis(
  db: D1Database,
  req: {
    entity_ids?: number[];
    school_ids?: number[];
    min_entities?: number;
    mode?: string;
    db_filter?: string;
    query?: string;
    sort_by?: string;
  },
): Promise<any> {
  const entities: any[] = [];
  const entityMembers = new Map<string, Set<number>>();

  for (const tid of req.entity_ids ?? []) {
    const r = await firstRow(db, "SELECT id, name, works_harvested FROM thinkers WHERE id = ?1", tid);
    if (!r) continue;
    const key = `t:${tid}`;
    entities.push({ key, kind: "thinker", id: r.id, name: r.name, works_count: r.works_harvested, color: ENTITY_PALETTE[entities.length % ENTITY_PALETTE.length] });
    entityMembers.set(key, new Set([r.id]));
  }
  for (const sid of req.school_ids ?? []) {
    const r = await firstRow(db, "SELECT id, name, color FROM schools WHERE id = ?1", sid);
    if (!r) continue;
    const ms = await allRows<{ thinker_id: number }>(db, "SELECT thinker_id FROM school_members WHERE school_id = ?1", sid);
    const key = `s:${sid}`;
    entities.push({ key, kind: "school", id: r.id, name: r.name, works_count: ms.length, color: r.color || ENTITY_PALETTE[entities.length % ENTITY_PALETTE.length] });
    entityMembers.set(key, new Set(ms.map((m) => m.thinker_id)));
  }

  if (!entities.length) return { entities: [], total_bridging: 0, in_db_count: 0, external_count: 0, breadth_distribution: [], papers: [] };

  const allTargets = new Set<number>();
  for (const set of entityMembers.values()) for (const id of set) allTargets.add(id);

  const [authRows, allEvents, allWorksRows, allWorkAuthors] = await Promise.all([
    allRows<{ work_id: number; thinker_id: number }>(db, "SELECT work_id, thinker_id FROM work_authors WHERE thinker_id IS NOT NULL"),
    allRows(db, "SELECT citing_work_id, cited_work_id, cited_thinker_id, cited_title, cited_year, cited_author_name FROM citation_events"),
    allRows(db, "SELECT * FROM works"),
    allRows(db, "SELECT work_id, author_name FROM work_authors ORDER BY author_order ASC"),
  ]);

  const authoredMap = new Map<number, Set<number>>();
  for (const r of authRows) {
    if (!allTargets.has(r.thinker_id)) continue;
    const s = authoredMap.get(r.work_id) ?? new Set<number>();
    s.add(r.thinker_id);
    authoredMap.set(r.work_id, s);
  }
  const worksById = new Map<number, any>(allWorksRows.map((w) => [w.id, w]));
  const authorsDisplayByWork = new Map<number, string[]>();
  for (const r of allWorkAuthors) {
    const arr = authorsDisplayByWork.get(r.work_id) ?? [];
    arr.push(r.author_name);
    authorsDisplayByWork.set(r.work_id, arr);
  }

  const paperEntWorks = new Map<number, Map<string, Map<string, any>>>();
  for (const ev of allEvents) {
    const matched = new Set<number>();
    if (ev.cited_thinker_id && allTargets.has(ev.cited_thinker_id)) matched.add(ev.cited_thinker_id);
    const aw = ev.cited_work_id ? authoredMap.get(ev.cited_work_id) : undefined;
    if (aw) for (const tid of aw) matched.add(tid);
    if (!matched.size) continue;

    const wk = `${ev.cited_work_id || ev.cited_title}:${ev.cited_year}`;
    const pMap = paperEntWorks.get(ev.citing_work_id) ?? new Map();
    paperEntWorks.set(ev.citing_work_id, pMap);

    for (const ent of entities) {
      const mSet = entityMembers.get(ent.key)!;
      let hit = false;
      for (const tid of matched) {
        if (mSet.has(tid)) {
          hit = true;
          break;
        }
      }
      if (!hit) continue;
      const eMap = pMap.get(ent.key) ?? new Map();
      pMap.set(ent.key, eMap);
      const existing = eMap.get(wk) ?? { work_id: ev.cited_work_id, title: ev.cited_title, year: ev.cited_year, author: ev.cited_author_name, events: 0 };
      existing.events += 1;
      eMap.set(wk, existing);
    }
  }

  const nEnt = entities.length;
  const effMin = req.mode === "strict" ? nEnt : Math.max(1, Math.min(req.min_entities ?? 2, nEnt));
  const qLow = (req.query || "").trim().toLowerCase();
  const breadthCounter = new Map<number, number>();
  let inDbCount = 0;
  let externalCount = 0;
  const papersOut: any[] = [];

  for (const [paperId, pMap] of paperEntWorks.entries()) {
    const counts: number[] = [];
    const evCounts: number[] = [];
    const breakdown: Record<string, any> = {};
    let entitiesHit = 0;

    for (const ent of entities) {
      const wMap = pMap.get(ent.key);
      const wList = wMap ? [...wMap.values()].sort((a, b) => b.events - a.events || a.year - b.year) : [];
      const wCnt = wList.length;
      const eCnt = wList.reduce((s, x) => s + x.events, 0);
      counts.push(wCnt);
      evCounts.push(eCnt);
      if (wCnt > 0) entitiesHit += 1;
      breakdown[ent.key] = { entity_name: ent.name, color: ent.color, works_count: wCnt, events_count: eCnt, works: wList };
    }
    if (entitiesHit < effMin) continue;

    const w = worksById.get(paperId);
    if (!w) continue;
    const auths = authorsDisplayByWork.get(paperId) ?? [];
    const authStr = auths.slice(0, 4).join(", ") + (auths.length > 4 ? " et al." : "");
    if (qLow && !`${w.title} ${authStr} ${w.venue}`.toLowerCase().includes(qLow)) continue;

    const isHeld = Boolean(w.held);
    if (isHeld) inDbCount += 1;
    else externalCount += 1;
    if (req.db_filter === "in_db" && !isHeld) continue;
    if (req.db_filter === "external" && isHeld) continue;

    breadthCounter.set(entitiesHit, (breadthCounter.get(entitiesHit) ?? 0) + 1);

    const totalWorks = counts.reduce((a, b) => a + b, 0);
    const totalEvents = evCounts.reduce((a, b) => a + b, 0);
    const nonZero = counts.filter((c) => c > 0);
    const minW = entitiesHit === nEnt ? Math.min(...counts) : nonZero.length ? Math.min(...nonZero) : 0;
    const maxC = nonZero.length ? Math.max(...nonZero) : 1;

    let balancePct = 0;
    if (totalWorks > 0 && nEnt > 1) {
      const entropy = -nonZero.reduce((acc, c) => acc + (c / totalWorks) * Math.log(c / totalWorks), 0);
      const normEntropy = entropy / Math.log(nEnt);
      const minMax = Math.min(...counts) / maxC;
      balancePct = Math.round((0.55 * minMax + 0.45 * normEntropy * (entitiesHit / nEnt)) * 100);
    } else if (entitiesHit === nEnt) {
      balancePct = 100;
    }

    const relevance = Math.round((entitiesHit / nEnt) * (1.2 + minW * 1.4 + Math.log1p(totalWorks) * 1.1) * (0.45 + balancePct / 85) * 10) / 10;

    papersOut.push({
      work_id: paperId,
      bib_key: w.bib_key,
      title: w.title,
      authors: authStr || "Unknown",
      year: w.year,
      venue: w.venue,
      venue_tier: w.venue_tier,
      held: isHeld,
      citation_count: w.citation_count,
      tldr: w.tldr || String(w.abstract || "").slice(0, 180),
      entities_hit: entitiesHit,
      entities_total: nEnt,
      min_works: minW,
      total_works: totalWorks,
      total_events: totalEvents,
      balance_pct: balancePct,
      relevance,
      distribution: counts,
      events_distribution: evCounts,
      breakdown,
    });
  }

  const sortBy = req.sort_by || "relevance";
  if (sortBy === "balance") papersOut.sort((a, b) => b.entities_hit - a.entities_hit || b.balance_pct - a.balance_pct || b.total_works - a.total_works);
  else if (sortBy === "min_works") papersOut.sort((a, b) => b.entities_hit - a.entities_hit || b.min_works - a.min_works);
  else if (sortBy === "total_works") papersOut.sort((a, b) => b.entities_hit - a.entities_hit || b.total_works - a.total_works);
  else if (sortBy === "citations") papersOut.sort((a, b) => b.citation_count - a.citation_count);
  else if (sortBy === "year") papersOut.sort((a, b) => b.year - a.year || b.relevance - a.relevance);
  else papersOut.sort((a, b) => b.entities_hit - a.entities_hit || b.relevance - a.relevance || b.total_works - a.total_works);

  const breadthDistribution = [];
  for (let k = nEnt; k >= Math.max(1, effMin); k--) {
    breadthDistribution.push({ hit: k, total: nEnt, count: breadthCounter.get(k) ?? 0 });
  }

  return { entities, total_bridging: papersOut.length, in_db_count: inDbCount, external_count: externalCount, breadth_distribution: breadthDistribution, papers: papersOut };
}

export async function runVerificationAudit(db: D1Database): Promise<any> {
  const [works, cEv, cUnres, cVer] = await Promise.all([
    allRows(db, "SELECT * FROM works ORDER BY held DESC, year DESC"),
    firstRow<{ c: number }>(db, "SELECT COUNT(*) AS c FROM citation_events"),
    firstRow<{ c: number }>(db, "SELECT COUNT(*) AS c FROM citation_events WHERE resolved = 0"),
    firstRow<{ c: number }>(db, "SELECT COUNT(*) AS c FROM citation_events WHERE verified = 1"),
  ]);
  const issues: any[] = [];
  let covSum = 0;
  let covCnt = 0;
  let heldCount = 0;

  for (const w of works) {
    if (!w.held) continue;
    heldCount += 1;
    if (w.declared_ref_count > 0) {
      const r = Math.min(1, w.extracted_ref_count / w.declared_ref_count);
      covSum += r;
      covCnt += 1;
      if (r < 0.85) issues.push({ work_id: w.id, bib_key: w.bib_key, title: w.title, severity: "warning", issue: `Extracted ${w.extracted_ref_count}/${w.declared_ref_count} refs (${Math.round(r * 100)}%).` });
    }
    if (w.unresolved_ref_count > 2) issues.push({ work_id: w.id, bib_key: w.bib_key, title: w.title, severity: "warning", issue: `${w.unresolved_ref_count} unresolved references.` });
  }
  const avgPct = Math.round((covSum / Math.max(1, covCnt)) * 1000) / 10;
  return {
    overall_status: avgPct >= 85 && (cUnres?.c ?? 0) <= 5 ? "OK" : "NEEDS AUDIT",
    total_works: works.length,
    held_works: heldCount,
    external_referee_works: works.length - heldCount,
    total_citation_events: cEv?.c ?? 0,
    verified_events: cVer?.c ?? 0,
    unresolved_events: cUnres?.c ?? 0,
    avg_reference_extraction_pct: avgPct,
    issues_count: issues.length,
    issues: issues.slice(0, 25),
  };
}

// =========================================================================
// 5. HYPOTHESES, CLAIM RE-READER, AND ICLR ORAL STUDIO
// =========================================================================
export async function verifyClaimPassage(db: D1Database, passage: string, thinkerId?: number | null): Promise<any> {
  const keywords = extractKeywords(passage, 10);
  const numbers = passage.match(/\b\d+(?:\.\d+)?%?(?:x|×|k|M|B|T)?\b/g) ?? [];
  const citeKeys = [...passage.matchAll(/\\cite[pt]?\{([^}]+)\}/g)]
    .flatMap((m) => m[1].split(","))
    .map((k) => k.trim())
    .filter(Boolean);

  const [allWorks, allPassages] = await Promise.all([
    allRows(db, "SELECT * FROM works"),
    allRows(
      db,
      `SELECT ce.*, cw.title AS citing_title, cw.year AS citing_year, cw.bib_key AS citing_bib_key
       FROM citation_events ce JOIN works cw ON cw.id = ce.citing_work_id`,
    ),
  ]);

  const scoredWorks = allWorks
    .map((w) => {
      const hay = `${w.title} ${w.abstract} ${w.full_text} ${w.bib_key} ${w.tags_json}`.toLowerCase();
      let score = citeKeys.includes(w.bib_key) ? 20 : 0;
      for (const k of keywords) if (hay.includes(k)) score += 2;
      if (thinkerId && score > 0) score += 0.5;
      return { w, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6)
    .map((x) => x.w);

  const scoredPassages = allPassages
    .map((p) => {
      const hay = `${p.quote_passage} ${p.cited_author_name} ${p.cited_title} ${p.explanation}`.toLowerCase();
      let score = 0;
      for (const k of keywords) if (hay.includes(k)) score += 2;
      return { p, score };
    })
    .filter((x) => x.score >= 4)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6)
    .map((x) => x.p);

  const corpusBlob =
    scoredWorks.map((w) => `${w.abstract} ${w.full_text}`).join(" ").toLowerCase() +
    " " +
    scoredPassages.map((p) => p.quote_passage).join(" ").toLowerCase();

  const kwHits = keywords.filter((k) => corpusBlob.includes(k));
  const kwCov = kwHits.length / Math.max(1, keywords.length);
  const numMisses = numbers.filter((n) => !/^(19|20)\d{2}$/.test(n) && !corpusBlob.includes(n.toLowerCase()));
  const contradicting = scoredPassages.filter((p) => p.stance === "criticizes" || p.stance === "refutes");
  const overclaims = ["always", "proves unconditionally", "completely eliminates", "strictly dominates everywhere", "bypasses"].filter((w) =>
    passage.toLowerCase().includes(w),
  );

  const flags: string[] = [];
  const missingKeys = citeKeys.filter((k) => !allWorks.some((w) => w.bib_key === k));
  if (missingKeys.length) flags.push(`Unresolved LaTeX \\cite keys: ${missingKeys.join(", ")}`);
  if (numMisses.length) flags.push(`Unmatched numerical values in held snippets: ${numMisses.slice(0, 5).join(", ")}`);
  if (overclaims.length) flags.push(`Strong universal phrasing (${overclaims.join(", ")}): sharpen assumptions for ICLR reviewers.`);
  if (contradicting.length) flags.push(`Found ${contradicting.length} critical/refuting passage(s) in held corpus on this topic.`);

  const verdict = !scoredWorks.length && !scoredPassages.length
    ? "ungrounded"
    : contradicting.length && (overclaims.length || numMisses.length)
      ? "contested_or_overclaimed"
      : numMisses.length || overclaims.length
        ? "needs_qualification"
        : kwCov >= 0.45
          ? "supported"
          : "partial_match";
  const confidence = verdict === "supported" ? Math.min(0.95, Math.round((0.65 + kwCov * 0.3) * 100) / 100) : verdict === "ungrounded" ? 0.2 : 0.62;

  const analysis =
    `**Verdict: ${verdict.replace(/_/g, " ").toUpperCase()}** (keyword alignment ${Math.round(kwCov * 100)}% across ${scoredWorks.length} held works & ${scoredPassages.length} passages).\n\n` +
    (flags.length ? `**Audit Flags:**\n${flags.map((f) => `- ${f}`).join("\n")}\n\n` : "**Audit Flags:** None.\n\n") +
    (scoredWorks.length
      ? `**Closest Ground-Truth Sources:**\n${scoredWorks.slice(0, 4).map((w) => `- **${w.title}** (${w.year}, \`${w.bib_key}\`, ${w.venue}): ${String(w.abstract).slice(0, 200)}...`).join("\n")}`
      : "No matching held papers found — ask the Research Agent to harvest from OpenAlex or arXiv.");

  return {
    verdict,
    confidence,
    keywords,
    explicit_cite_keys: citeKeys,
    flags,
    analysis_markdown: analysis,
    model_used: "d1-citation-verifier",
    matched_works: scoredWorks.map((w) => ({ id: w.id, bib_key: w.bib_key, title: w.title, year: w.year, venue: w.venue, held: Boolean(w.held), abstract: w.abstract })),
    matched_passages: scoredPassages.map((p) => ({
      event_id: p.id,
      citing_work_id: p.citing_work_id,
      citing_title: p.citing_title,
      citing_year: p.citing_year,
      page_num: p.page_num,
      section_name: p.section_name,
      stance: p.stance,
      quote_passage: p.quote_passage,
    })),
  };
}

export async function listHypotheses(db: D1Database): Promise<any[]> {
  const [rows, works] = await Promise.all([
    allRows(db, "SELECT * FROM hypotheses ORDER BY id ASC"),
    allRows(db, "SELECT id, bib_key, title, year, venue FROM works"),
  ]);
  const wMap = new Map(works.map((w) => [w.id, w]));
  const enrich = (arr: any[]) =>
    arr.map((it) => {
      const w = it.work_id ? wMap.get(it.work_id) : null;
      return w && !it.title ? { ...it, bib_key: w.bib_key, title: w.title, year: w.year, venue: w.venue } : it;
    });

  return rows.map((r) => ({
    ...r,
    assumptions: safeJsonParse(r.assumptions_json, []),
    supporting_evidence: enrich(safeJsonParse(r.supporting_evidence_json, [])),
    contradicting_evidence: enrich(safeJsonParse(r.contradicting_evidence_json, [])),
    scoop_risk: enrich(safeJsonParse(r.scoop_risk_json, [])),
  }));
}

export async function stressTestHypothesis(db: D1Database, id: number): Promise<any> {
  const h = await firstRow(db, "SELECT * FROM hypotheses WHERE id = ?1", id);
  if (!h) return null;
  const kws = extractKeywords(`${h.title} ${h.claim} ${h.falsification_criterion}`, 10);
  const [works, passages] = await Promise.all([
    allRows(db, "SELECT * FROM works"),
    allRows(db, "SELECT ce.*, cw.title AS citing_title, cw.year AS citing_year, cw.bib_key AS citing_bib_key FROM citation_events ce JOIN works cw ON cw.id = ce.citing_work_id"),
  ]);

  const supporting: any[] = [];
  const contradicting: any[] = [];
  const scoop: any[] = [];

  for (const w of works) {
    const hay = `${w.title} ${w.abstract} ${w.tags_json}`.toLowerCase();
    const hits = kws.filter((k) => hay.includes(k)).length;
    if (hits < 2) continue;
    const tags: string[] = safeJsonParse(w.tags_json, []);
    const item = { work_id: w.id, bib_key: w.bib_key, title: w.title, year: w.year, venue: w.venue, note: w.tldr || String(w.abstract).slice(0, 180), hits };
    if (tags.includes("hypothesis-killer") || /lower bound|cannot|fail|mirage|refute|limitation|degrade/.test(hay)) {
      contradicting.push(item);
    } else {
      supporting.push(item);
    }
    if (w.year >= 2024 && (tags.includes("bridging-paper") || w.venue_tier === "oral" || w.venue_tier === "spotlight")) {
      scoop.push({ ...item, risk: `Recent ${w.venue} (${w.year}) overlap — verify novelty delta.` });
    }
  }
  for (const p of passages) {
    const hay = `${p.quote_passage} ${p.cited_title}`.toLowerCase();
    const hits = kws.filter((k) => hay.includes(k)).length;
    if (hits < 2) continue;
    if (p.stance === "criticizes" || p.stance === "refutes") {
      contradicting.push({ work_id: p.citing_work_id, bib_key: p.citing_bib_key, title: `${p.citing_title} (p. ${p.page_num}, ${p.stance})`, year: p.citing_year, note: String(p.quote_passage).slice(0, 200), hits });
    }
  }

  supporting.sort((a, b) => b.hits - a.hits);
  contradicting.sort((a, b) => b.hits - a.hits);
  scoop.sort((a, b) => b.hits - a.hits);

  const sTop = supporting.slice(0, 6);
  const cTop = contradicting.slice(0, 6);
  const rTop = scoop.slice(0, 4);
  const killRatio = cTop.length / Math.max(1, sTop.length + cTop.length);
  const rec =
    killRatio >= 0.55
      ? "STRONG KILL / NARROW SIGNAL — review contradicting bounds immediately before spending GPU hours."
      : cTop.length || rTop.length
        ? "SHARPEN SCOPE — credible support exists, but counter-evidence & recent Oral papers require tighter theoretical assumptions."
        : "GREEN LIGHT — proceed to minimal falsification ablation.";

  const now = new Date().toISOString().slice(0, 10);
  await db
    .prepare("UPDATE hypotheses SET supporting_evidence_json = ?1, contradicting_evidence_json = ?2, scoop_risk_json = ?3, updated_at = ?4 WHERE id = ?5")
    .bind(JSON.stringify(sTop), JSON.stringify(cTop), JSON.stringify(rTop), now, id)
    .run();

  return {
    hypothesis_id: id,
    recommended_action: rec,
    supporting_evidence: sTop,
    contradicting_evidence: cTop,
    scoop_risk: rTop,
    stress_brief_markdown: `### Rapid Falsification Verdict\n**Recommendation:** ${rec}\n- Supporting signals: ${sTop.length}\n- Contradicting / killer signals: ${cTop.length}\n- Recent Oral/Spotlight scoop risks: ${rTop.length}`,
    model_used: "d1-falsification-engine",
  };
}

export async function getIclrDraftWorkspace(db: D1Database, draftId: number): Promise<any> {
  const draft = await firstRow(db, "SELECT * FROM iclr_drafts WHERE id = ?1", draftId);
  if (!draft) return null;
  const sections: any[] = safeJsonParse(draft.sections_json, []);
  const targetTids: number[] = safeJsonParse(draft.target_thinker_ids_json, []);
  const repro: any[] = safeJsonParse(draft.reproducibility_json, []);

  const citeSet = new Set<string>();
  for (const s of sections) {
    for (const m of String(s.content || "").matchAll(/\\cite[pt]?\{([^}]+)\}/g)) {
      for (const k of m[1].split(",")) if (k.trim()) citeSet.add(k.trim());
    }
  }
  const citedKeys = [...citeSet];
  const [works, workAuthors, claims, reviews] = await Promise.all([
    allRows(db, "SELECT * FROM works"),
    allRows(db, "SELECT work_id, author_name FROM work_authors ORDER BY author_order ASC"),
    allRows(db, "SELECT * FROM iclr_claims WHERE draft_id = ?1 ORDER BY id ASC", draftId),
    allRows(db, "SELECT * FROM iclr_reviews WHERE draft_id = ?1 ORDER BY resolved ASC, id ASC", draftId),
  ]);
  const wByKey = new Map(works.map((w) => [w.bib_key, w]));
  const authMap = new Map<number, string[]>();
  for (const r of workAuthors) {
    const a = authMap.get(r.work_id) ?? [];
    a.push(r.author_name);
    authMap.set(r.work_id, a);
  }

  const resolved: any[] = [];
  const missingKeys: string[] = [];
  const citedIds = new Set<number>();
  for (const k of citedKeys) {
    const w = wByKey.get(k);
    if (w) {
      citedIds.add(w.id);
      resolved.push({ id: w.id, bib_key: w.bib_key, title: w.title, year: w.year, venue: w.venue, venue_tier: w.venue_tier, authors: (authMap.get(w.id) ?? []).join(", "), held: Boolean(w.held) });
    } else {
      missingKeys.push(k);
    }
  }

  const blindSpots: any[] = [];
  const seenBs = new Set<number>();
  for (const tid of targetTids.slice(0, 4)) {
    const uni = await getCitationUniverse(db, tid, new URLSearchParams("top_n=30"));
    if (!uni) continue;
    for (const wk of uni.works) {
      if (!wk.work_id || citedIds.has(wk.work_id) || seenBs.has(wk.work_id)) continue;
      if (wk.deepest_engagement === "central" || wk.deepest_engagement === "substantive") {
        seenBs.add(wk.work_id);
        const wr = works.find((x) => x.id === wk.work_id);
        blindSpots.push({
          work_id: wk.work_id,
          bib_key: wr?.bib_key ?? "",
          title: wk.title,
          author: wk.author_name,
          year: wk.year,
          venue: wr?.venue ?? "",
          reason: `${wk.deepest_engagement.toUpperCase()} in ${uni.thinker.name}'s Citation Universe (${wk.events} events).`,
          priority: wk.deepest_engagement === "central" ? "high" : "medium",
        });
      }
    }
  }
  for (const w of works) {
    if (w.year >= 2024 && (w.venue_tier === "oral" || w.venue_tier === "spotlight") && !citedIds.has(w.id) && !seenBs.has(w.id)) {
      seenBs.add(w.id);
      blindSpots.push({
        work_id: w.id,
        bib_key: w.bib_key,
        title: w.title,
        author: (authMap.get(w.id) ?? []).slice(0, 2).join(", "),
        year: w.year,
        venue: w.venue,
        reason: `Recent ${w.year} ${w.venue} (${String(w.venue_tier).toUpperCase()}) paper in target subfield.`,
        priority: w.venue_tier === "oral" ? "high" : "medium",
      });
    }
  }
  blindSpots.sort((a, b) => (a.priority === "high" ? 0 : 1) - (b.priority === "high" ? 0 : 1) || b.year - a.year);

  const citeGrounding = !missingKeys.length && resolved.length >= 8 ? 100 : Math.max(25, 100 - missingKeys.length * 20);
  const verifiedClaimsPct = Math.round((claims.filter((c) => c.evidence_status === "verified").length / Math.max(1, claims.length)) * 100);
  const killerOpen = reviews.filter((r) => r.severity === "killer" && !r.resolved).length;
  const resolvedRevPct = Math.round((reviews.filter((r) => r.resolved).length / Math.max(1, reviews.length)) * 100);
  const reproPct = Math.round((repro.filter((r) => r.done).length / Math.max(1, repro.length)) * 100);
  const bsScore = Math.max(30, 100 - blindSpots.slice(0, 12).filter((b) => b.priority === "high").length * 8);
  const overall = Math.round(0.2 * citeGrounding + 0.25 * verifiedClaimsPct + 0.25 * Math.max(0, resolvedRevPct - killerOpen * 15) + 0.15 * reproPct + 0.15 * bsScore);

  return {
    draft: { id: draft.id, title: draft.title, target_venue: draft.target_venue, track: draft.track, abstract: draft.abstract, sections, target_thinker_ids: targetTids, reproducibility: repro, updated_at: draft.updated_at },
    citations: { total_cited: citedKeys.length, resolved, missing_keys: missingKeys },
    blind_spots: blindSpots.slice(0, 12),
    claims: claims.map((c) => ({ ...c, linked_work_ids: safeJsonParse(c.linked_work_ids_json, []) })),
    reviews: reviews.map((r) => ({ ...r, linked_work_ids: safeJsonParse(r.linked_work_ids_json, []), resolved: Boolean(r.resolved) })),
    oral_readiness: {
      overall_score: overall,
      citation_grounding: citeGrounding,
      claim_verification: verifiedClaimsPct,
      reviewer_defense: resolvedRevPct,
      reproducibility: reproPct,
      blindspot_coverage: bsScore,
      killer_attacks_open: killerOpen,
    },
  };
}

export async function exportIclrDraft(db: D1Database, draftId: number): Promise<any> {
  const ws = await getIclrDraftWorkspace(db, draftId);
  if (!ws) return null;
  const bibEntries: string[] = [];
  for (const c of ws.citations.resolved) {
    const w = await firstRow(db, "SELECT * FROM works WHERE id = ?1", c.id);
    if (!w) continue;
    const etype = w.work_type === "conference" || w.work_type === "workshop" ? "inproceedings" : w.work_type === "article" ? "article" : "misc";
    const vf = etype === "inproceedings" ? "booktitle" : etype === "article" ? "journal" : "howpublished";
    const lines = [
      `@${etype}{${w.bib_key},`,
      `  title     = {{${w.title}}},`,
      `  author    = {${String(c.authors).replace(/, /g, " and ")}},`,
      `  year      = {${w.year}},`,
      `  ${vf} = {${w.venue || "arXiv preprint"}},`,
    ];
    if (w.arxiv_id) lines.push(`  eprint    = {${w.arxiv_id}},`, "  archivePrefix = {arXiv},");
    if (w.doi) lines.push(`  doi       = {${w.doi}},`);
    if (w.url) lines.push(`  url       = {${w.url}},`);
    lines.push("}");
    bibEntries.push(lines.join("\n"));
  }
  const secTex = ws.draft.sections
    .map((s: any) => `\\section{${String(s.title).replace(/^\d+\.\s*/, "")}}\n${String(s.content).replace(/\*\*([^*]+)\*\*/g, "\\textbf{$1}")}\n`)
    .join("\n");
  const latex = `\\documentclass{article}\n\\usepackage{iclr2027_conference,times}\n\\usepackage{amsmath,amssymb,amsthm}\n\\usepackage{hyperref}\n\\usepackage{booktabs}\n\n\\title{${ws.draft.title}}\n\\author{Anonymous ICLR Submission}\n\n\\begin{document}\n\\maketitle\n\n\\begin{abstract}\n${ws.draft.abstract}\n\\end{abstract}\n\n${secTex}\n\\bibliography{references}\n\\bibliographystyle{iclr2027_conference}\n\\end{document}\n`;
  return { draft_id: draftId, title: ws.draft.title, verified_bib_count: bibEntries.length, missing_keys: ws.citations.missing_keys, latex, bibtex: `% Verified by Stacks & Referee\n\n${bibEntries.join("\n\n")}` };
}

// =========================================================================
// 6. LIVE INGESTION INTO D1 (OpenAlex + arXiv + BibTeX)
// =========================================================================
export async function ensureThinker(db: D1Database, name: string, affiliation = "", openalexId = ""): Promise<number> {
  const clean = name.trim();
  const sl = slugify(clean);
  const existing = await firstRow<{ id: number }>(db, "SELECT id FROM thinkers WHERE slug = ?1 OR lower(name) = lower(?2)", sl, clean);
  if (existing) return existing.id;
  const now = new Date().toISOString().slice(0, 10);
  const res = await db
    .prepare(
      `INSERT INTO thinkers (name, slug, entity_type, years_active, affiliation, bio, tags_json, openalex_id, last_audited_at)
       VALUES (?1, ?2, 'author', ?3, ?4, ?5, '["machine learning"]', ?6, ?7)`,
    )
    .bind(clean, sl, now.slice(0, 4), affiliation, `ML Researcher indexed via OpenAlex/arXiv (${clean}).`, openalexId, now)
    .run();
  return Number(res.meta.last_row_id);
}

export async function ingestLivePaperIntoD1(db: D1Database, paper: LiveScholarPaper, tag = "live-ingested"): Promise<{ work_id: number; bib_key: string; created: boolean }> {
  const sl = slugify(`${paper.title}-${paper.year}`);
  const existing = await firstRow<{ id: number; bib_key: string }>(
    db,
    "SELECT id, bib_key FROM works WHERE slug = ?1 OR (arxiv_id != '' AND arxiv_id = ?2) OR (openalex_id != '' AND openalex_id = ?3)",
    sl,
    paper.arxiv_id || "__none__",
    paper.source === "openalex" ? paper.external_id : "__none__",
  );
  if (existing) return { work_id: existing.id, bib_key: existing.bib_key, created: false };

  let bibKey = makeBibKey(paper.authors[0] || "ml", paper.year, paper.title);
  if (await firstRow(db, "SELECT 1 FROM works WHERE bib_key = ?1", bibKey)) {
    bibKey = `${bibKey}_${Date.now().toString(36).slice(-4)}`;
  }
  const now = new Date().toISOString().slice(0, 10);
  const res = await db
    .prepare(
      `INSERT INTO works (
         bib_key, title, slug, year, venue, venue_tier, work_type, kind, arxiv_id, doi, openalex_id, url,
         abstract, full_text, sections_json, held, read_status, citation_count, declared_ref_count,
         extracted_ref_count, verification_status, added_at, tags_json, tldr
       ) VALUES (?1, ?2, ?3, ?4, ?5, 'conference', 'conference', 'primary', ?6, ?7, ?8, ?9, ?10, ?10, ?11, 1, 'parsed', ?12, ?13, 0, 'ok', ?14, ?15, ?16)`,
    )
    .bind(
      bibKey,
      paper.title,
      sl,
      paper.year,
      paper.venue,
      paper.arxiv_id,
      paper.doi,
      paper.source === "openalex" ? paper.external_id : "",
      paper.url,
      paper.abstract,
      JSON.stringify([{ heading: "Abstract", text: paper.abstract }]),
      paper.citation_count,
      paper.referenced_works_count ?? 0,
      now,
      JSON.stringify([tag, paper.source]),
      paper.abstract.slice(0, 240),
    )
    .run();
  const wid = Number(res.meta.last_row_id);
  for (let i = 0; i < Math.min(paper.authors.length, 8); i++) {
    const tid = await ensureThinker(db, paper.authors[i]);
    await db
      .prepare("INSERT INTO work_authors (work_id, thinker_id, author_name, author_order) VALUES (?1, ?2, ?3, ?4)")
      .bind(wid, tid, paper.authors[i], i)
      .run();
  }
  return { work_id: wid, bib_key: bibKey, created: true };
}

export async function harvestOpenAlexIntoD1(db: D1Database, query: string, entityType: string, maxWorks = 10): Promise<any> {
  let papers: LiveScholarPaper[] = [];
  let thinkerName = query;
  let thinkerId: number | null = null;
  if (entityType === "author") {
    const author = await searchOpenAlexAuthor(query);
    if (!author) throw new Error(`No OpenAlex author found for "${query}"`);
    thinkerName = author.name;
    thinkerId = await ensureThinker(db, author.name, author.affiliation, author.id);
    papers = await fetchOpenAlexAuthorWorks(author.id, Math.min(maxWorks, 15));
  } else {
    papers = await searchOpenAlexWorks(query, Math.min(maxWorks, 15));
  }

  let added = 0;
  const imported: any[] = [];
  for (const p of papers) {
    const r = await ingestLivePaperIntoD1(db, p, "openalex-harvested");
    if (r.created) added += 1;
    imported.push({ ...r, title: p.title, year: p.year, citations: p.citation_count });
  }
  return { thinker_id: thinkerId, thinker_name: thinkerName, works_added: added, citing_edges_added: 0, works: imported };
}

export async function ingestArxivIntoD1(db: D1Database, queryOrId: string): Promise<any> {
  const papers = await searchArxiv(queryOrId, 1);
  if (!papers.length) throw new Error(`No arXiv paper found for "${queryOrId}"`);
  const top = papers[0];
  const r = await ingestLivePaperIntoD1(db, top, "arxiv-ingested");
  return {
    work_id: r.work_id,
    bib_key: r.bib_key,
    title: top.title,
    year: top.year,
    authors: top.authors,
    venue: top.venue,
    pdf_downloaded: false,
    citation_extraction: { events_created: 0, declared_refs: 0, unresolved: 0 },
  };
}
