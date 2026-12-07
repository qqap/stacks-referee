import { type AgentMode, clearChatHistory, getNeuronUsage, listChatHistory, runGraphResearchChat } from "./agent";
import {
  exportIclrDraft,
  extractKeywords,
  getBootstrap,
  getCitationLedger,
  getCitationUniverse,
  getIclrDraftWorkspace,
  getRefereeHub,
  getSharedUniverse,
  getThinkerProfile,
  getWorkDetail,
  harvestOpenAlexIntoD1,
  ingestArxivIntoD1,
  ingestLivePaperIntoD1,
  listBundles,
  listCohortsForThinker,
  listHypotheses,
  runCrossAnalysis,
  runVerificationAudit,
  searchWorks,
  stressTestHypothesis,
  verifyClaimPassage,
} from "./graph";
import {
  type AccessPolicy,
  enforceSameOrigin,
  extractAssertion,
  isLocalDevBypassAllowed,
  type JwksFetcher,
  MAX_MUTATION_BYTES,
  secureError,
  secureJson,
  verifyAccessJwt,
  withSecurityHeaders,
} from "./security";
import { type Env, safeJsonParse, slugify } from "./types";

const MOUNT = "/research";

export function policyFromEnv(env: Env): AccessPolicy {
  return {
    teamDomain: (env.ACCESS_TEAM_DOMAIN || "").trim(),
    audience: (env.ACCESS_AUD || "").trim(),
    email: (env.ALLOWED_EMAIL || "").trim(),
    allowedOrigin: (env.ALLOWED_ORIGIN || "").trim().replace(/\/+$/, ""),
  };
}

async function readBoundedJson(request: Request): Promise<any> {
  const lenHeader = Number(request.headers.get("content-length") || "0");
  if (lenHeader > MAX_MUTATION_BYTES) {
    throw Object.assign(new Error("Payload too large"), { status: 413 });
  }
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > MAX_MUTATION_BYTES) {
    throw Object.assign(new Error("Payload too large"), { status: 413 });
  }
  if (!raw.trim()) return {};
  return JSON.parse(raw);
}

function stripMount(pathname: string): string {
  if (pathname === MOUNT || pathname === `${MOUNT}/`) return "/";
  if (pathname.startsWith(`${MOUNT}/`)) return pathname.slice(MOUNT.length);
  return pathname;
}

export async function handleRequest(
  request: Request,
  env: Env,
  options?: { nowMs?: number; jwksFetcher?: JwksFetcher },
): Promise<Response> {
  const url = new URL(request.url);
  const policy = policyFromEnv(env);
  const nowMs = options?.nowMs ?? Date.now();
  const isLocalDev = isLocalDevBypassAllowed(request, env.LOCAL_DEV_BYPASS);

  // -----------------------------------------------------------------------
  // LAYER 1+2 SECURITY GATE: FAIL-CLOSED CLOUDFLARE ACCESS JWT ON *EVERY* ROUTE
  // (Blocks HTML, JS/CSS static assets, AND all /api/* routes unless cryptographically verified!)
  // -----------------------------------------------------------------------
  if (!isLocalDev) {
    const verdict = await verifyAccessJwt(extractAssertion(request), policy, nowMs, options?.jwksFetcher);
    if (!verdict.ok) {
      return secureError(
        verdict.status,
        verdict.reason,
        verdict.status === 503
          ? "Cloudflare Access AUD is not configured yet; failing closed for safety."
          : "Google Sign-In via Cloudflare Access is required.",
      );
    }
  }

  // -----------------------------------------------------------------------
  // LAYER 3 SECURITY GATE: STRICT SAME-ORIGIN CSRF CHECK ON ALL MUTATIONS
  // -----------------------------------------------------------------------
  const expectedOrigin = isLocalDev ? url.origin : policy.allowedOrigin;
  if (!enforceSameOrigin(request, expectedOrigin)) {
    return secureError(403, "csrf_origin_rejected", "Cross-origin state-mutating request rejected.");
  }

  const subPath = stripMount(url.pathname);
  const method = request.method.toUpperCase();

  // -----------------------------------------------------------------------
  // API ROUTER (/research/api/*)
  // -----------------------------------------------------------------------
  if (subPath.startsWith("/api/")) {
    try {
      return await routeApi(subPath, method, url, request, env);
    } catch (err: any) {
      const status = typeof err?.status === "number" ? err.status : 400;
      return secureError(status, "api_error", err?.message || "Request failed");
    }
  }

  // -----------------------------------------------------------------------
  // AUTHENTICATED STATIC SPA ASSETS (/research, /research/assets/*)
  // -----------------------------------------------------------------------
  if (method !== "GET" && method !== "HEAD") {
    return secureError(405, "method_not_allowed");
  }

  // Ensure canonical trailing slash on /research so relative assets resolve predictably
  if (url.pathname === MOUNT) {
    const htmlReq = new Request(new URL("/index.html", url.origin), { method: "GET" });
    const assetRes = await env.ASSETS.fetch(htmlReq);
    return withSecurityHeaders(assetRes, true);
  }

  const assetTarget = subPath === "/" ? "/index.html" : subPath;
  let assetRes = await env.ASSETS.fetch(new Request(new URL(assetTarget, url.origin), { method }));
  if (assetRes.status === 404 && !subPath.includes(".")) {
    assetRes = await env.ASSETS.fetch(new Request(new URL("/index.html", url.origin), { method: "GET" }));
  }
  const isHtml = (assetRes.headers.get("content-type") || "").includes("text/html");
  return withSecurityHeaders(assetRes, isHtml);
}

async function routeApi(
  subPath: string,
  method: string,
  url: URL,
  request: Request,
  env: Env,
): Promise<Response> {
  const db = env.DB;

  if (subPath === "/api/health" && method === "GET") {
    const neurons = await getNeuronUsage(db);
    return secureJson({ status: "ok", service: "stacks-research-cloudflare", account: env.ALLOWED_EMAIL, neurons });
  }

  if (subPath === "/api/bootstrap" && method === "GET") {
    return secureJson(await getBootstrap(db));
  }

  // ---- Graph-Grounded ML Research Chatbot ----
  if (subPath === "/api/chat/history" && method === "GET") {
    const sid = url.searchParams.get("session_id") || "default";
    const [messages, neurons] = await Promise.all([listChatHistory(db, sid), getNeuronUsage(db)]);
    return secureJson({ messages, neurons });
  }
  if (subPath === "/api/chat" && method === "POST") {
    const body = await readBoundedJson(request);
    const res = await runGraphResearchChat(
      env,
      String(body.message || ""),
      (body.mode || "auto") as AgentMode,
      String(body.session_id || "default"),
      body.include_live_scholar !== false,
    );
    return secureJson(res);
  }
  if (subPath === "/api/chat/history" && method === "DELETE") {
    const sid = url.searchParams.get("session_id") || "default";
    await clearChatHistory(db, sid);
    return secureJson({ cleared: true });
  }

  // ---- Works / Library ----
  if (subPath === "/api/works" && method === "GET") {
    return secureJson(await searchWorks(db, url.searchParams));
  }
  let m = /^\/api\/works\/(\d+)$/.exec(subPath);
  if (m && method === "GET") {
    const detail = await getWorkDetail(db, Number(m[1]));
    return detail ? secureJson(detail) : secureError(404, "not_found");
  }
  m = /^\/api\/works\/(\d+)\/star$/.exec(subPath);
  if (m && method === "POST") {
    const wid = Number(m[1]);
    const row = await db.prepare("SELECT starred FROM works WHERE id = ?1").bind(wid).first<{ starred: number }>();
    if (!row) return secureError(404, "not_found");
    const nv = row.starred ? 0 : 1;
    await db.prepare("UPDATE works SET starred = ?1 WHERE id = ?2").bind(nv, wid).run();
    return secureJson({ work_id: wid, starred: Boolean(nv) });
  }

  // ---- Thinker Profile ----
  m = /^\/api\/thinkers\/(\d+)\/profile$/.exec(subPath);
  if (m && method === "GET") {
    const prof = await getThinkerProfile(db, Number(m[1]));
    return prof ? secureJson(prof) : secureError(404, "not_found");
  }

  // ---- Citation Universe, Shared Universe, Ledger ----
  m = /^\/api\/universe\/(\d+)$/.exec(subPath);
  if (m && method === "GET") {
    const uni = await getCitationUniverse(db, Number(m[1]), url.searchParams);
    return uni ? secureJson(uni) : secureError(404, "not_found");
  }
  m = /^\/api\/universe\/(\d+)\/shared\/(\d+)$/.exec(subPath);
  if (m && method === "GET") {
    const sh = await getSharedUniverse(db, Number(m[1]), Number(m[2]), url.searchParams);
    return sh ? secureJson(sh) : secureError(404, "not_found");
  }
  m = /^\/api\/ledger\/(\d+)$/.exec(subPath);
  if (m && method === "GET") {
    const tid = url.searchParams.get("target_thinker_id") ? Number(url.searchParams.get("target_thinker_id")) : null;
    const tname = url.searchParams.get("target_author_name");
    const led = await getCitationLedger(db, Number(m[1]), tid, tname);
    return led ? secureJson(led) : secureError(404, "not_found");
  }

  // ---- Explain citation event & generate memos ----
  m = /^\/api\/events\/(\d+)\/explain$/.exec(subPath);
  if (m && method === "POST") {
    const eid = Number(m[1]);
    const row = await db
      .prepare("SELECT ce.*, cw.title AS citing_title, cw.year AS citing_year FROM citation_events ce JOIN works cw ON cw.id = ce.citing_work_id WHERE ce.id = ?1")
      .bind(eid)
      .first<any>();
    if (!row) return secureError(404, "not_found");
    const exp = `**${String(row.stance).replace(/_/g, " ").toUpperCase()} (${row.engagement_depth})**: In *${row.citing_title}* (${row.citing_year}, ${row.section_name}, p. ${row.page_num}), the authors cite *${row.cited_title}* (${row.cited_year}). ${row.explanation}`;
    await db.prepare("UPDATE citation_events SET explanation = ?1 WHERE id = ?2").bind(exp, eid).run();
    return secureJson({ event_id: eid, explanation: exp, model_used: "d1-citation-analyzer" });
  }
  if (subPath === "/api/memos" && method === "POST") {
    const body = await readBoundedJson(request);
    const srcId = Number(body.source_thinker_id);
    const tgtId = body.target_thinker_id ? Number(body.target_thinker_id) : null;
    const kind = String(body.kind || "citation_memo");
    const src = await db.prepare("SELECT name FROM thinkers WHERE id = ?1").bind(srcId).first<{ name: string }>();
    if (!src) return secureError(404, "thinker_not_found");

    let title = String(body.title || "").trim();
    let content = "";
    if (kind === "citation_memo" && tgtId) {
      const led = await getCitationLedger(db, srcId, tgtId, null);
      title = title || `${src.name} ↔ ${led.target_name}: Engagement & Methodological Fault Line`;
      content =
        `### Overview\nAcross **${led.total_texts} held papers** (${led.total_events} citation events), **${src.name}** engages **${led.target_name}**.\n\n` +
        `### Key Cited Works\n` +
        led.works_by_importance.slice(0, 5).map((w: any) => `- **${w.title} (${w.year})** [${w.depth.toUpperCase()}]: ${w.rationale}`).join("\n") +
        `\n\n### Reciprocity\n${led.target_name} cites ${src.name} **${led.cited_back.events}×** across ${led.cited_back.texts} papers.`;
    } else if (kind === "shared_essay" && tgtId) {
      const sh = await getSharedUniverse(db, srcId, tgtId);
      title = title || `Shared Universe: ${sh.thinker_a.name} ∩ ${sh.thinker_b.name}`;
      content = `- **Jaccard Overlap**: ${sh.jaccard.persons_pct}% researchers (${sh.jaccard.shared_persons_total} shared) · ${sh.jaccard.works_pct}% works.\n- **Top Common Anchors**: ${sh.shared_persons.slice(0, 8).map((p: any) => `${p.name} (${p.a_events}|${p.b_events})`).join(", ")}.`;
    } else {
      const uni = await getCitationUniverse(db, srcId);
      title = title || `${src.name}'s Citation Universe Synthesis`;
      content = uni.nodes.slice(0, 8).map((n: any) => `- **${n.name}** (${n.events}× in ${n.texts_count} texts, ${n.deepest_engagement.toUpperCase()}): ${n.top_work_title}`).join("\n");
    }
    const now = new Date().toISOString().slice(0, 10);
    const ins = await db
      .prepare("INSERT INTO memos_essays (kind, source_thinker_id, target_thinker_id, title, content_markdown, versions_count, model_used, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, 1, 'd1-synthesizer', ?6)")
      .bind(kind, srcId, tgtId, title, content, now)
      .run();
    return secureJson({ id: Number(ins.meta.last_row_id), kind, source_thinker_id: srcId, target_thinker_id: tgtId, title, content_markdown: content, updated_at: now });
  }

  // ---- Cohorts ----
  m = /^\/api\/cohorts\/(\d+)$/.exec(subPath);
  if (m && method === "GET") {
    return secureJson(await listCohortsForThinker(db, Number(m[1])));
  }
  if (subPath === "/api/cohorts" && method === "POST") {
    const body = await readBoundedJson(request);
    const now = new Date().toISOString().slice(0, 10);
    const ins = await db
      .prepare("INSERT INTO cohorts (source_thinker_id, school_id, title, phrase, plan_markdown, cohort_memo_markdown, status, created_at) VALUES (?1, ?2, ?3, ?4, ?5, '', 'active', ?6)")
      .bind(body.source_thinker_id, body.school_id ?? null, body.title, body.phrase, `### Cohort Plan\nAudit ${body.phrase} against held citation ledger.`, now)
      .run();
    const cid = Number(ins.meta.last_row_id);
    if (body.school_id) {
      const ms = await db.prepare("SELECT thinker_id FROM school_members WHERE school_id = ?1").bind(body.school_id).all<{ thinker_id: number }>();
      for (const r of ms.results ?? []) {
        if (r.thinker_id === body.source_thinker_id) continue;
        await db
          .prepare("INSERT INTO cohort_members (cohort_id, member_thinker_id, circle, referee_status, lens_accuracy, lens_baselines, executor, struck, dossier_status) VALUES (?1, ?2, 'member', 'in cohort school · core', 1, 1, 'memo lane', 0, 'waiting')")
          .bind(cid, r.thinker_id)
          .run();
      }
    }
    const all = await listCohortsForThinker(db, Number(body.source_thinker_id));
    return secureJson(all.find((c) => c.id === cid) ?? all[0]);
  }
  m = /^\/api\/cohorts\/(\d+)\/members\/(\d+)$/.exec(subPath);
  if (m && method === "PATCH") {
    const cid = Number(m[1]);
    const mid = Number(m[2]);
    const body = await readBoundedJson(request);
    const updates: string[] = [];
    const vals: unknown[] = [];
    if (body.struck !== undefined) { updates.push(`struck = ?${vals.length + 1}`); vals.push(body.struck ? 1 : 0); }
    if (body.lens_accuracy !== undefined) { updates.push(`lens_accuracy = ?${vals.length + 1}`); vals.push(body.lens_accuracy ? 1 : 0); }
    if (body.lens_baselines !== undefined) { updates.push(`lens_baselines = ?${vals.length + 1}`); vals.push(body.lens_baselines ? 1 : 0); }
    if (body.executor !== undefined) { updates.push(`executor = ?${vals.length + 1}`); vals.push(String(body.executor)); }
    if (updates.length) {
      await db.prepare(`UPDATE cohort_members SET ${updates.join(", ")} WHERE id = ?${vals.length + 1} AND cohort_id = ?${vals.length + 2}`).bind(...vals, mid, cid).run();
    }
    const coh = await db.prepare("SELECT source_thinker_id FROM cohorts WHERE id = ?1").bind(cid).first<{ source_thinker_id: number }>();
    const all = await listCohortsForThinker(db, coh!.source_thinker_id);
    return secureJson(all.find((c) => c.id === cid));
  }
  m = /^\/api\/cohorts\/(\d+)\/members\/(\d+)\/dossier$/.exec(subPath);
  if (m && method === "POST") {
    const cid = Number(m[1]);
    const mid = Number(m[2]);
    const row = await db
      .prepare("SELECT cm.member_thinker_id, c.source_thinker_id FROM cohort_members cm JOIN cohorts c ON c.id = cm.cohort_id WHERE cm.id = ?1 AND cm.cohort_id = ?2")
      .bind(mid, cid)
      .first<{ member_thinker_id: number; source_thinker_id: number }>();
    if (!row) return secureError(404, "not_found");
    const led = await getCitationLedger(db, row.source_thinker_id, row.member_thinker_id, null);
    const md = `### Pair Dossier: ${led.source.name} ↔ ${led.target_name}\n${led.total_events} citation events across ${led.total_texts} held texts. Reciprocity: ${led.cited_back.events}× back.\n\n` +
      led.works_by_importance.slice(0, 4).map((w: any) => `- **${w.title} (${w.year})** [${w.depth}]: ${w.rationale}`).join("\n");
    await db.prepare("UPDATE cohort_members SET dossier_status = 'done', dossier_markdown = ?1 WHERE id = ?2").bind(md, mid).run();
    return secureJson({ member_id: mid, dossier_status: "done", dossier_markdown: md });
  }

  // ---- Bundles ----
  if (subPath === "/api/bundles" && method === "GET") return secureJson(await listBundles(db));
  if (subPath === "/api/bundles" && method === "POST") {
    const body = await readBoundedJson(request);
    const sl = `${slugify(body.name)}-${Date.now().toString(36).slice(-3)}`;
    const now = new Date().toISOString().slice(0, 10);
    const ins = await db
      .prepare("INSERT INTO bundles (name, slug, color, description, stale, wanted_json, updated_at) VALUES (?1, ?2, ?3, ?4, 0, '[]', ?5)")
      .bind(body.name, sl, body.color || "#5aa0ff", body.description || "", now)
      .run();
    const bid = Number(ins.meta.last_row_id);
    return secureJson((await listBundles(db)).find((b) => b.id === bid));
  }
  m = /^\/api\/bundles\/(\d+)\/items$/.exec(subPath);
  if (m && method === "POST") {
    const bid = Number(m[1]);
    const body = await readBoundedJson(request);
    const ex = await db.prepare("SELECT 1 FROM bundle_items WHERE bundle_id = ?1 AND work_id = ?2").bind(bid, body.work_id).first();
    if (!ex) {
      await db
        .prepare("INSERT INTO bundle_items (bundle_id, work_id, section_group, section_order, item_order, note) VALUES (?1, ?2, ?3, 5, 1, ?4)")
        .bind(bid, body.work_id, body.section_group || "1. Core Papers", body.note || "")
        .run();
    }
    return secureJson((await listBundles(db)).find((b) => b.id === bid));
  }
  m = /^\/api\/bundles\/(\d+)\/items\/(\d+)$/.exec(subPath);
  if (m && method === "DELETE") {
    const bid = Number(m[1]);
    const itemId = Number(m[2]);
    await db.prepare("DELETE FROM bundle_items WHERE id = ?1 AND bundle_id = ?2").bind(itemId, bid).run();
    return secureJson((await listBundles(db)).find((b) => b.id === bid));
  }
  m = /^\/api\/bundles\/(\d+)\/export$/.exec(subPath);
  if (m && method === "GET") {
    const bid = Number(m[1]);
    const b = (await listBundles(db)).find((x) => x.id === bid);
    if (!b) return secureError(404, "not_found");
    const md: string[] = [`# Bundle: ${b.name}`, `*${b.description}*\n`];
    const bib: string[] = [];
    for (const g of b.groups) {
      md.push(`## ${g.name}`);
      for (const it of g.items) {
        md.push(`- **${it.title}** (${it.year}, ${it.venue}) [\`\\cite{${it.bib_key}}\`] — ${it.authors}`);
        bib.push(`@inproceedings{${it.bib_key},\n  title = {{${it.title}}},\n  author = {${String(it.authors).replace(/, /g, " and ")}},\n  year = {${it.year}},\n  booktitle = {${it.venue || "arXiv"}}\n}`);
      }
    }
    return secureJson({ bundle_id: b.id, name: b.name, markdown: md.join("\n"), bibtex: bib.join("\n\n") });
  }

  // ---- Referee ----
  m = /^\/api\/referee\/thinkers\/(\d+)$/.exec(subPath);
  if (m && method === "GET") {
    const hub = await getRefereeHub(db, Number(m[1]));
    return hub ? secureJson(hub) : secureError(404, "not_found");
  }
  m = /^\/api\/referee\/thinkers\/(\d+)\/watch$/.exec(subPath);
  if (m && method === "POST") {
    const tid = Number(m[1]);
    const row = await db.prepare("SELECT watching FROM thinkers WHERE id = ?1").bind(tid).first<{ watching: number }>();
    if (!row) return secureError(404, "not_found");
    const nv = row.watching ? 0 : 1;
    await db.prepare("UPDATE thinkers SET watching = ?1 WHERE id = ?2").bind(nv, tid).run();
    return secureJson({ thinker_id: tid, watching: Boolean(nv) });
  }
  if (subPath === "/api/referee/cross-analysis" && method === "POST") {
    return secureJson(await runCrossAnalysis(db, await readBoundedJson(request)));
  }
  if (subPath === "/api/referee/triage" && method === "POST") {
    const body = await readBoundedJson(request);
    const q = String(body.research_question || "");
    const kws = extractKeywords(q, 10);
    const workIds: number[] = Array.isArray(body.work_ids) ? body.work_ids.slice(0, 30) : [];
    const results: any[] = [];
    for (const wid of workIds) {
      const w = await db.prepare("SELECT * FROM works WHERE id = ?1").bind(wid).first<any>();
      if (!w) continue;
      const hay = `${w.title} ${w.abstract} ${w.tags_json}`.toLowerCase();
      const hits = kws.filter((k) => hay.includes(k));
      const score = Math.round(Math.min(10, (hits.length / Math.max(1, kws.length)) * 8.5 + (w.venue_tier === "oral" ? 1 : 0.3)) * 10) / 10;
      const status = score >= 5.5 ? "essential" : score >= 3 ? "parked" : "rejected";
      results.push({ work_id: wid, bib_key: w.bib_key, title: w.title, year: w.year, venue: w.venue, score, status, rationale: `Matched ${hits.length}/${kws.length} terms.` });
    }
    results.sort((a, b) => b.score - a.score);
    const parked = results.filter((r) => r.status !== "rejected").slice(0, 10);
    if (body.bundle_id) {
      for (const p of parked) {
        const ex = await db.prepare("SELECT 1 FROM bundle_items WHERE bundle_id = ?1 AND work_id = ?2").bind(body.bundle_id, p.work_id).first();
        if (!ex) {
          await db.prepare("INSERT INTO bundle_items (bundle_id, work_id, section_group, section_order, item_order, note) VALUES (?1, ?2, 'Triage · Auto-Parked', 9, 1, ?3)").bind(body.bundle_id, p.work_id, `Score ${p.score}`).run();
        }
      }
    }
    return secureJson({ research_question: q, evaluated: results.length, parked_count: parked.length, results });
  }
  if (subPath === "/api/referee/verification" && method === "GET") {
    return secureJson(await runVerificationAudit(db));
  }

  // ---- Hypotheses & Claim Verifier ----
  if (subPath === "/api/hypotheses" && method === "GET") return secureJson(await listHypotheses(db));
  if (subPath === "/api/hypotheses" && method === "POST") {
    const body = await readBoundedJson(request);
    const cnt = (await db.prepare("SELECT COUNT(*) AS c FROM hypotheses").first<{ c: number }>())?.c ?? 0;
    const code = String(body.code || `H${cnt + 1}-${Date.now().toString(36).slice(-2).toUpperCase()}`);
    const now = new Date().toISOString().slice(0, 10);
    const ins = await db
      .prepare(
        `INSERT INTO hypotheses (code, title, claim, falsification_criterion, assumptions_json, competing_explanations, status, kill_reason, confidence, supporting_evidence_json, contradicting_evidence_json, scoop_risk_json, linked_draft_section, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'active', '', 0.5, '[]', '[]', '[]', ?7, ?8, ?8)`,
      )
      .bind(code, body.title, body.claim, body.falsification_criterion, JSON.stringify(body.assumptions || []), body.competing_explanations || "", body.linked_draft_section || "", now)
      .run();
    const all = await listHypotheses(db);
    return secureJson(all.find((h) => h.id === Number(ins.meta.last_row_id)));
  }
  m = /^\/api\/hypotheses\/(\d+)$/.exec(subPath);
  if (m && method === "PATCH") {
    const hid = Number(m[1]);
    const body = await readBoundedJson(request);
    const fields: string[] = [];
    const vals: unknown[] = [];
    for (const k of ["title", "claim", "falsification_criterion", "competing_explanations", "status", "kill_reason", "confidence", "linked_draft_section"]) {
      if (body[k] !== undefined) { fields.push(`${k} = ?${vals.length + 1}`); vals.push(body[k]); }
    }
    if (body.assumptions !== undefined) { fields.push(`assumptions_json = ?${vals.length + 1}`); vals.push(JSON.stringify(body.assumptions)); }
    fields.push(`updated_at = ?${vals.length + 1}`);
    vals.push(new Date().toISOString().slice(0, 10));
    await db.prepare(`UPDATE hypotheses SET ${fields.join(", ")} WHERE id = ?${vals.length + 1}`).bind(...vals, hid).run();
    return secureJson((await listHypotheses(db)).find((h) => h.id === hid));
  }
  if (m && method === "DELETE") {
    await db.prepare("DELETE FROM hypotheses WHERE id = ?1").bind(Number(m[1])).run();
    return secureJson({ deleted: Number(m[1]) });
  }
  m = /^\/api\/hypotheses\/(\d+)\/stress-test$/.exec(subPath);
  if (m && method === "POST") {
    const res = await stressTestHypothesis(db, Number(m[1]));
    return res ? secureJson(res) : secureError(404, "not_found");
  }
  if (subPath === "/api/claims/verify" && method === "POST") {
    const body = await readBoundedJson(request);
    return secureJson(await verifyClaimPassage(db, String(body.passage || ""), body.thinker_id ?? null));
  }

  // ---- ICLR Oral Studio ----
  if (subPath === "/api/iclr/drafts" && method === "GET") {
    const r = await db.prepare("SELECT id, title, target_venue, track, updated_at FROM iclr_drafts ORDER BY id ASC").all();
    return secureJson(r.results ?? []);
  }
  m = /^\/api\/iclr\/drafts\/(\d+)$/.exec(subPath);
  if (m && method === "GET") {
    const ws = await getIclrDraftWorkspace(db, Number(m[1]));
    return ws ? secureJson(ws) : secureError(404, "not_found");
  }
  if (m && method === "PATCH") {
    const did = Number(m[1]);
    const body = await readBoundedJson(request);
    const fields: string[] = [];
    const vals: unknown[] = [];
    if (body.title !== undefined) { fields.push(`title = ?${vals.length + 1}`); vals.push(body.title); }
    if (body.abstract !== undefined) { fields.push(`abstract = ?${vals.length + 1}`); vals.push(body.abstract); }
    if (body.sections !== undefined) { fields.push(`sections_json = ?${vals.length + 1}`); vals.push(JSON.stringify(body.sections)); }
    if (body.reproducibility !== undefined) { fields.push(`reproducibility_json = ?${vals.length + 1}`); vals.push(JSON.stringify(body.reproducibility)); }
    fields.push(`updated_at = ?${vals.length + 1}`);
    vals.push(new Date().toISOString().slice(0, 10));
    await db.prepare(`UPDATE iclr_drafts SET ${fields.join(", ")} WHERE id = ?${vals.length + 1}`).bind(...vals, did).run();
    return secureJson(await getIclrDraftWorkspace(db, did));
  }
  m = /^\/api\/iclr\/drafts\/(\d+)\/claims$/.exec(subPath);
  if (m && method === "POST") {
    const did = Number(m[1]);
    const body = await readBoundedJson(request);
    await db
      .prepare("INSERT INTO iclr_claims (draft_id, section, claim_text, claim_type, evidence_status, linked_work_ids_json, proof_or_exp_ref, verification_note) VALUES (?1, ?2, ?3, ?4, ?5, '[]', ?6, ?7)")
      .bind(did, body.section, body.claim_text, body.claim_type || "empirical", body.evidence_status || "unverified", body.proof_or_exp_ref || "", body.verification_note || "")
      .run();
    return secureJson(await getIclrDraftWorkspace(db, did));
  }
  m = /^\/api\/iclr\/claims\/(\d+)$/.exec(subPath);
  if (m && method === "PATCH") {
    const cid = Number(m[1]);
    const row = await db.prepare("SELECT draft_id FROM iclr_claims WHERE id = ?1").bind(cid).first<{ draft_id: number }>();
    if (!row) return secureError(404, "not_found");
    const body = await readBoundedJson(request);
    if (body.evidence_status) await db.prepare("UPDATE iclr_claims SET evidence_status = ?1 WHERE id = ?2").bind(body.evidence_status, cid).run();
    return secureJson(await getIclrDraftWorkspace(db, row.draft_id));
  }
  if (m && method === "DELETE") {
    const cid = Number(m[1]);
    const row = await db.prepare("SELECT draft_id FROM iclr_claims WHERE id = ?1").bind(cid).first<{ draft_id: number }>();
    if (!row) return secureError(404, "not_found");
    await db.prepare("DELETE FROM iclr_claims WHERE id = ?1").bind(cid).run();
    return secureJson(await getIclrDraftWorkspace(db, row.draft_id));
  }
  m = /^\/api\/iclr\/drafts\/(\d+)\/adversarial-review$/.exec(subPath);
  if (m && method === "POST") {
    const did = Number(m[1]);
    const ws = await getIclrDraftWorkspace(db, did);
    const highBs = ws.blind_spots.filter((b: any) => b.priority === "high").slice(0, 3);
    const attack = highBs.length
      ? `Related Work Blind Spot: Missing high-engagement Oral/Central works (${highBs.map((b: any) => `${b.title} (${b.year})`).join("; ")}). Add head-to-head latency/recall contrast.`
      : "Scaling & Variance Audit: Ensure 3-seed confidence intervals and H100 wall-clock latency comparisons against Hymba and Gated DeltaNet at 1.3B+ scale.";
    await db
      .prepare("INSERT INTO iclr_reviews (draft_id, dimension, severity, attack_text, defense_text, linked_work_ids_json, resolved) VALUES (?1, 'baselines', 'major', ?2, 'Add controlled matched-latency baseline rows and Related Work contrast.', '[]', 0)")
      .bind(did, attack)
      .run();
    return secureJson({ added_count: 1, workspace: await getIclrDraftWorkspace(db, did) });
  }
  m = /^\/api\/iclr\/reviews\/(\d+)$/.exec(subPath);
  if (m && method === "PATCH") {
    const rid = Number(m[1]);
    const row = await db.prepare("SELECT draft_id FROM iclr_reviews WHERE id = ?1").bind(rid).first<{ draft_id: number }>();
    if (!row) return secureError(404, "not_found");
    const body = await readBoundedJson(request);
    if (body.resolved !== undefined) await db.prepare("UPDATE iclr_reviews SET resolved = ?1 WHERE id = ?2").bind(body.resolved ? 1 : 0, rid).run();
    if (body.defense_text !== undefined) await db.prepare("UPDATE iclr_reviews SET defense_text = ?1 WHERE id = ?2").bind(String(body.defense_text), rid).run();
    return secureJson(await getIclrDraftWorkspace(db, row.draft_id));
  }
  m = /^\/api\/iclr\/drafts\/(\d+)\/export$/.exec(subPath);
  if (m && method === "GET") {
    const exp = await exportIclrDraft(db, Number(m[1]));
    return exp ? secureJson(exp) : secureError(404, "not_found");
  }

  // ---- Live Academic Ingestion (OpenAlex + arXiv + 1-click Save from Chat) ----
  if (subPath === "/api/ingest/openalex" && method === "POST") {
    const body = await readBoundedJson(request);
    return secureJson(await harvestOpenAlexIntoD1(db, String(body.query || ""), String(body.entity_type || "author"), Number(body.max_works || 10)));
  }
  if (subPath === "/api/ingest/arxiv" && method === "POST") {
    const body = await readBoundedJson(request);
    return secureJson(await ingestArxivIntoD1(db, String(body.arxiv_id_or_url || "")));
  }
  if (subPath === "/api/ingest/live-paper" && method === "POST") {
    const body = await readBoundedJson(request);
    const res = await ingestLivePaperIntoD1(db, body, "agent-saved");
    return secureJson(res);
  }
  if (subPath === "/api/settings" && method === "GET") {
    const neurons = await getNeuronUsage(db);
    return secureJson({
      llm_provider: "cloudflare-workers-ai",
      llm_model: "@cf/qwen/qwen3.8-27b",
      llm_api_key_set: true,
      openalex_email: env.ALLOWED_EMAIL,
      neurons,
    });
  }

  return secureError(404, "api_not_found");
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return handleRequest(request, env);
  },
} satisfies ExportedHandler<Env>;
