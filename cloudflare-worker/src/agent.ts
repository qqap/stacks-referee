import {
  extractKeywords,
  getCitationUniverse,
  getIclrDraftWorkspace,
  getSharedUniverse,
  listHypotheses,
  runCrossAnalysis,
  searchWorks,
  verifyClaimPassage,
} from "./graph";
import { liveOpenAlexBridging, searchArxiv, searchOpenAlexWorks, type LiveScholarPaper } from "./scholar";
import { type Env, safeJsonParse } from "./types";

export const DAILY_NEURONS = 10_000;
const AGENT_MODEL = "@cf/qwen/qwen3.8-27b";
const INPUT_NEURONS_PER_M = 40_909;
const OUTPUT_NEURONS_PER_M = 290_909;
const NEURON_HOLD = 300;

export type AgentMode = "auto" | "bridging" | "compare" | "falsify" | "scholar" | "verify" | "iclr";

function calcNeurons(inputTokens: number, outputTokens: number): number {
  if (inputTokens <= 0 && outputTokens <= 0) return 0;
  return Math.ceil((inputTokens * INPUT_NEURONS_PER_M + outputTokens * OUTPUT_NEURONS_PER_M) / 1_000_000);
}

export async function getNeuronUsage(db: D1Database): Promise<{ day: string; calls: number; used: number; left: number; limit: number }> {
  const day = new Date().toISOString().slice(0, 10);
  const row = await db.prepare("SELECT calls, neurons FROM ai_usage_day WHERE day = ?1").bind(day).first<{ calls: number; neurons: number }>();
  const used = Math.max(0, Math.round(row?.neurons ?? 0));
  return { day, calls: row?.calls ?? 0, used, left: Math.max(0, DAILY_NEURONS - used), limit: DAILY_NEURONS };
}

async function reserveNeurons(db: D1Database): Promise<boolean> {
  const day = new Date().toISOString().slice(0, 10);
  const res = await db
    .prepare(
      `INSERT INTO ai_usage_day (day, calls, neurons) VALUES (?1, 1, ?2)
       ON CONFLICT(day) DO UPDATE SET calls = calls + 1, neurons = neurons + ?2
       WHERE neurons + ?2 <= ?3`,
    )
    .bind(day, NEURON_HOLD, DAILY_NEURONS)
    .run();
  return (res.meta.changes ?? 0) === 1;
}

async function settleNeurons(db: D1Database, actual: number): Promise<void> {
  const day = new Date().toISOString().slice(0, 10);
  await db
    .prepare("UPDATE ai_usage_day SET neurons = MAX(0, neurons - ?1 + ?2) WHERE day = ?3")
    .bind(NEURON_HOLD, actual, day)
    .run();
}

function extractAiResponse(raw: unknown): { text: string; inputTokens: number; outputTokens: number } {
  if (!raw || typeof raw !== "object") return { text: "", inputTokens: 0, outputTokens: 0 };
  const r = raw as any;
  const text =
    r?.choices?.[0]?.message?.content ??
    r?.response ??
    "";
  const usage = r?.usage ?? {};
  return {
    text: typeof text === "string" ? text.trim() : "",
    inputTokens: Number(usage.prompt_tokens ?? usage.input_tokens ?? 0),
    outputTokens: Number(usage.completion_tokens ?? usage.output_tokens ?? 0),
  };
}

export async function listChatHistory(db: D1Database, sessionId = "default"): Promise<any[]> {
  const res = await db
    .prepare("SELECT * FROM chat_messages WHERE session_id = ?1 ORDER BY id ASC LIMIT 60")
    .bind(sessionId)
    .all<any>();
  return (res.results ?? []).map((m) => ({
    id: m.id,
    role: m.role,
    content: m.content,
    tools_used: safeJsonParse(m.tools_used_json, []),
    evidence: safeJsonParse(m.evidence_json, {}),
    model_used: m.model_used,
    neurons_used: m.neurons_used,
    created_at: m.created_at,
  }));
}

export async function clearChatHistory(db: D1Database, sessionId = "default"): Promise<void> {
  await db.prepare("DELETE FROM chat_messages WHERE session_id = ?1").bind(sessionId).run();
}

/**
 * Graph-Grounded ML Research Chatbot:
 * Dispatches structured graph tools across BOTH the D1 Stacks/Referee database AND
 * live OpenAlex (250M+ works) + arXiv APIs, then synthesizes an ICLR Oral-level
 * grounded answer via Cloudflare Workers AI (with deterministic fallback if offline/capped).
 */
export async function runGraphResearchChat(
  env: Env,
  message: string,
  mode: AgentMode = "auto",
  sessionId = "default",
  includeLiveScholar = true,
): Promise<any> {
  const prompt = message.trim().slice(0, 1500);
  if (!prompt) throw new Error("Empty prompt");

  const nowIso = new Date().toISOString();
  await env.DB.prepare(
    "INSERT INTO chat_messages (session_id, role, content, created_at) VALUES (?1, 'user', ?2, ?3)",
  )
    .bind(sessionId, prompt, nowIso)
    .run();

  // 1. Detect thinkers & schools referenced in the prompt
  const thinkersRes = await env.DB.prepare("SELECT id, name, slug FROM thinkers ORDER BY id ASC").all<{ id: number; name: string; slug: string }>();
  const thinkers = thinkersRes.results ?? [];
  const low = prompt.toLowerCase();

  const matchedThinkers = thinkers.filter((t) => {
    const full = t.name.toLowerCase();
    const parts = full.split(/\s+/);
    const last = parts[parts.length - 1];
    return low.includes(full) || (last.length >= 4 && new RegExp(`\\b${last.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(prompt));
  });

  // 2. Plan graph tools cleanly based on mode + detected intent
  const toolsUsed: { tool: string; label: string; summary: string }[] = [];
  const evidence: {
    local_papers: any[];
    bridging_papers: any[];
    shared_universe: any | null;
    universe_summary: any | null;
    claim_audit: any | null;
    blind_spots: any[];
    hypotheses: any[];
    live_scholar_papers: LiveScholarPaper[];
    live_bridging_papers: LiveScholarPaper[];
  } = {
    local_papers: [],
    bridging_papers: [],
    shared_universe: null,
    universe_summary: null,
    claim_audit: null,
    blind_spots: [],
    hypotheses: [],
    live_scholar_papers: [],
    live_bridging_papers: [],
  };

  const wantsBridge =
    mode === "bridging" ||
    (mode === "auto" && (matchedThinkers.length >= 2 && /bridg|at once|both cite|all of|together|intersect|secondary|overlap/i.test(prompt)));
  const wantsCompare =
    mode === "compare" ||
    (mode === "auto" && matchedThinkers.length >= 2 && /compar|vs\.?|versus|shared|differ|diverge|∩/i.test(prompt));
  const wantsFalsify =
    mode === "falsify" ||
    (mode === "auto" && /hypothes|kill|reject|falsif|refut|counter|flaw|weakness|fail|critiqu|limit/i.test(prompt));
  const wantsVerify =
    mode === "verify" ||
    (mode === "auto" && (/verify|re-read|fact.?check|cite\{|misquot|accurate|true that/i.test(prompt)));
  const wantsIclr =
    mode === "iclr" ||
    (mode === "auto" && /iclr|oral|blind.?spot|related work|reviewer|rebuttal|draft|novelty|scoop/i.test(prompt));
  const wantsLive =
    includeLiveScholar &&
    (mode === "scholar" || mode === "bridging" || mode === "auto");

  // Always run fast local corpus search on top keywords
  const kws = extractKeywords(prompt, 5);
  if (kws.length) {
    const sp = new URLSearchParams();
    sp.set("q", kws.slice(0, 3).join(" "));
    const found = await searchWorks(env.DB, sp);
    evidence.local_papers = (found.items ?? []).slice(0, 6);
    if (evidence.local_papers.length) {
      toolsUsed.push({
        tool: "d1_corpus_search",
        label: "D1 Stacks Corpus",
        summary: `Matched ${evidence.local_papers.length} held papers on "${kws.slice(0, 3).join(" ")}"`,
      });
    }
  }

  // Tool: Shared Citation Universe A ∩ B
  if (wantsCompare && matchedThinkers.length >= 2) {
    const sh = await getSharedUniverse(env.DB, matchedThinkers[0].id, matchedThinkers[1].id);
    if (sh) {
      evidence.shared_universe = {
        thinker_a: sh.thinker_a.name,
        thinker_b: sh.thinker_b.name,
        thinker_a_id: sh.thinker_a.id,
        thinker_b_id: sh.thinker_b.id,
        jaccard: sh.jaccard,
        cross_citations: sh.cross_citations,
        top_shared: sh.shared_persons.slice(0, 6),
        only_a: sh.only_a.slice(0, 4).map((x: any) => ({ name: x.name, events: x.events })),
        only_b: sh.only_b.slice(0, 4).map((x: any) => ({ name: x.name, events: x.events })),
      };
      toolsUsed.push({
        tool: "shared_universe",
        label: `${sh.thinker_a.name} ∩ ${sh.thinker_b.name}`,
        summary: `Jaccard ${sh.jaccard.persons_pct}% researchers · ${sh.jaccard.shared_works_total} shared works`,
      });
    }
  } else if (matchedThinkers.length === 1) {
    const uni = await getCitationUniverse(env.DB, matchedThinkers[0].id, new URLSearchParams("top_n=12"));
    if (uni) {
      evidence.universe_summary = {
        thinker_id: uni.thinker.id,
        thinker_name: uni.thinker.name,
        total_events: uni.summary.total_events,
        total_persons: uni.summary.total_persons,
        top_nodes: uni.nodes.slice(0, 6).map((n: any) => ({ name: n.name, events: n.events, depth: n.deepest_engagement, stance: n.dominant_stance })),
        central_works: uni.source_engagement.featured_central.map((w: any) => ({ title: w.title, year: w.year, author: w.author_name, events: w.events })),
      };
      toolsUsed.push({
        tool: "citation_universe",
        label: `${uni.thinker.name} Universe`,
        summary: `${uni.summary.total_events} events across ${uni.summary.total_persons} cited researchers`,
      });
    }
  }

  // Tool: Referee Cross-Entity Bridging (D1 + Live OpenAlex!)
  if (wantsBridge) {
    const targetIds = matchedThinkers.length >= 2
      ? matchedThinkers.slice(0, 5).map((t) => t.id)
      : thinkers.slice(0, 5).map((t) => t.id);
    const ca = await runCrossAnalysis(env.DB, { entity_ids: targetIds, min_entities: 2, sort_by: "relevance" });
    evidence.bridging_papers = (ca.papers ?? []).slice(0, 6).map((p: any) => ({
      work_id: p.work_id,
      bib_key: p.bib_key,
      title: p.title,
      authors: p.authors,
      year: p.year,
      venue: p.venue,
      entities_hit: p.entities_hit,
      entities_total: p.entities_total,
      balance_pct: p.balance_pct,
      relevance: p.relevance,
      distribution: p.distribution,
      entities: ca.entities.map((e: any) => ({ name: e.name, color: e.color })),
    }));
    toolsUsed.push({
      tool: "referee_bridging",
      label: "Referee Bridging Matrix",
      summary: `${ca.total_bridging} bridging papers across ${ca.entities.length} researchers`,
    });

    if (wantsLive && matchedThinkers.length >= 2) {
      try {
        const liveB = await liveOpenAlexBridging(matchedThinkers.slice(0, 3).map((t) => t.name));
        evidence.live_bridging_papers = liveB.bridging_papers.slice(0, 6);
        if (liveB.bridging_papers.length) {
          toolsUsed.push({
            tool: "openalex_live_bridging",
            label: "OpenAlex 250M+ Live Bridging",
            summary: `Found ${liveB.bridging_papers.length} global papers citing ${liveB.resolved_authors.map((a) => a.name).join(" + ")} simultaneously`,
          });
        }
      } catch {
        // graceful degradation if OpenAlex times out
      }
    }
  }

  // Tool: Claim Verification & Hypothesis Falsification
  if (wantsVerify || wantsFalsify) {
    const audit = await verifyClaimPassage(env.DB, prompt, matchedThinkers[0]?.id ?? null);
    evidence.claim_audit = {
      verdict: audit.verdict,
      confidence: audit.confidence,
      flags: audit.flags,
      matched_passages: audit.matched_passages.slice(0, 4),
    };
    toolsUsed.push({
      tool: "claim_verifier",
      label: "Claim & Passage Auditor",
      summary: `Verdict: ${audit.verdict} (${audit.flags.length} flags, ${audit.matched_passages.length} passages)`,
    });
  }

  if (wantsFalsify) {
    const hyps = await listHypotheses(env.DB);
    evidence.hypotheses = hyps.slice(0, 4).map((h) => ({
      code: h.code,
      title: h.title,
      status: h.status,
      kill_reason: h.kill_reason,
      contradicting_count: h.contradicting_evidence.length,
    }));
    toolsUsed.push({
      tool: "hypothesis_ledger",
      label: "Hypothesis Kill-Log",
      summary: `Checked ${hyps.length} tracked hypotheses (${hyps.filter((h) => h.status === "killed").length} previously killed)`,
    });
  }

  // Tool: ICLR Oral Draft Blind-Spot Audit
  if (wantsIclr) {
    const ws = await getIclrDraftWorkspace(env.DB, 1);
    if (ws) {
      evidence.blind_spots = ws.blind_spots.slice(0, 6);
      toolsUsed.push({
        tool: "iclr_blindspots",
        label: "ICLR Oral Studio Audit",
        summary: `Oral Readiness ${ws.oral_readiness.overall_score}/100 · ${ws.blind_spots.length} uncited key works · ${ws.oral_readiness.killer_attacks_open} killer attacks open`,
      });
    }
  }

  // Tool: Live OpenAlex + arXiv Global Academic Search (Google-Scholar-grade open graph!)
  if (wantsLive) {
    const cleanQuery = prompt
      .replace(/find papers|compare|bridging|kill.?test|hypothesis|iclr|oral|verify|please|tell me|what are/gi, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 140) || kws.join(" ");
    if (cleanQuery.length >= 3) {
      const [oaRes, axRes] = await Promise.all([
        searchOpenAlexWorks(cleanQuery, 5).catch(() => []),
        searchArxiv(cleanQuery, 4).catch(() => []),
      ]);
      const merged = [...oaRes, ...axRes];
      const seen = new Set<string>();
      for (const p of merged) {
        const key = p.title.toLowerCase().slice(0, 48);
        if (seen.has(key)) continue;
        seen.add(key);
        evidence.live_scholar_papers.push(p);
      }
      evidence.live_scholar_papers = evidence.live_scholar_papers.slice(0, 7);
      if (evidence.live_scholar_papers.length) {
        toolsUsed.push({
          tool: "live_scholar_graph",
          label: "Live OpenAlex + arXiv",
          summary: `Retrieved ${oaRes.length} OpenAlex + ${axRes.length} arXiv live papers`,
        });
      }
    }
  }

  // 3. Build compact grounded context for Cloudflare Workers AI
  const contextBlocks: string[] = [];
  if (evidence.shared_universe) {
    contextBlocks.push(`SHARED UNIVERSE (${evidence.shared_universe.thinker_a} ∩ ${evidence.shared_universe.thinker_b}): ${JSON.stringify(evidence.shared_universe)}`);
  }
  if (evidence.universe_summary) {
    contextBlocks.push(`CITATION UNIVERSE (${evidence.universe_summary.thinker_name}): ${JSON.stringify(evidence.universe_summary)}`);
  }
  if (evidence.bridging_papers.length) {
    contextBlocks.push(`D1 BRIDGING PAPERS: ${JSON.stringify(evidence.bridging_papers.map((p) => ({ title: p.title, year: p.year, hit: `${p.entities_hit}/${p.entities_total}`, bal: `${p.balance_pct}%`, dist: p.distribution, bib: p.bib_key })))}`);
  }
  if (evidence.live_bridging_papers.length) {
    contextBlocks.push(`OPENALEX 250M+ LIVE BRIDGING PAPERS: ${JSON.stringify(evidence.live_bridging_papers.map((p) => ({ title: p.title, year: p.year, cites: p.citation_count, authors: p.authors.slice(0, 3), venue: p.venue })))}`);
  }
  if (evidence.claim_audit) {
    contextBlocks.push(`CLAIM / FALSIFICATION AUDIT: ${JSON.stringify(evidence.claim_audit)}`);
  }
  if (evidence.hypotheses.length) {
    contextBlocks.push(`TRACKED HYPOTHESES & KILL LOG: ${JSON.stringify(evidence.hypotheses)}`);
  }
  if (evidence.blind_spots.length) {
    contextBlocks.push(`ICLR DRAFT BLIND SPOTS: ${JSON.stringify(evidence.blind_spots)}`);
  }
  if (evidence.local_papers.length) {
    contextBlocks.push(`HELD D1 PAPERS: ${JSON.stringify(evidence.local_papers.map((p) => ({ bib: p.bib_key, title: p.title, year: p.year, venue: p.venue, tldr: p.tldr })))}`);
  }
  if (evidence.live_scholar_papers.length) {
    contextBlocks.push(`LIVE OPENALEX / ARXIV PAPERS: ${JSON.stringify(evidence.live_scholar_papers.map((p) => ({ source: p.source, title: p.title, year: p.year, cites: p.citation_count, authors: p.authors.slice(0, 3), venue: p.venue, abstract: p.abstract.slice(0, 260) })))}`);
  }

  // Deterministic grounded fallback (used when Workers AI is unavailable in unit tests or if daily 10k neuron cap is reached)
  const fallbackLines: string[] = [
    `### Graph-Grounded Research Synthesis`,
    `Executed **${toolsUsed.length} citation-graph tools** across your D1 Stacks/Referee corpus and live OpenAlex/arXiv indices.`,
  ];
  if (evidence.shared_universe) {
    fallbackLines.push(
      `\n**Shared Citation Universe (${evidence.shared_universe.thinker_a} ∩ ${evidence.shared_universe.thinker_b})**: Jaccard overlap is **${evidence.shared_universe.jaccard.persons_pct}%** across researchers (${evidence.shared_universe.jaccard.shared_works_total} shared papers). Top common anchors: ${evidence.shared_universe.top_shared.map((x: any) => `${x.name} (${x.a_events}|${x.b_events})`).join(", ")}.`,
    );
  }
  if (evidence.bridging_papers.length) {
    fallbackLines.push(
      `\n**Top Bridging Papers (citing multiple entities simultaneously):**\n` +
        evidence.bridging_papers.slice(0, 4).map((p) => `- **${p.title}** (${p.year}, \`\\cite{${p.bib_key}}\`) — ${p.entities_hit}/${p.entities_total} entities · Balance ${p.balance_pct}% · Relev. ${p.relevance}`).join("\n"),
    );
  }
  if (evidence.claim_audit?.flags?.length) {
    fallbackLines.push(`\n**Falsification / Verification Flags:**\n` + evidence.claim_audit.flags.map((f: string) => `- ${f}`).join("\n"));
  }
  if (evidence.live_scholar_papers.length) {
    fallbackLines.push(
      `\n**Live OpenAlex / arXiv Literature Hits (click "+ Save to Graph" below to ingest):**\n` +
        evidence.live_scholar_papers.slice(0, 4).map((p) => `- **${p.title}** (${p.year}, ${p.venue}, ${p.citation_count} cites)`).join("\n"),
    );
  }

  let answerText = fallbackLines.join("\n");
  let modelUsed = "graph-deterministic-engine";
  let neuronsSpent = 0;

  if (env.AI) {
    const canSpend = await reserveNeurons(env.DB);
    if (canSpend) {
      try {
        const aiRaw = await env.AI.run(AGENT_MODEL, {
          messages: [
            {
              role: "system",
              content:
                "You are an elite ICLR Area Chair and ML Research Agent connected to Evgeny Morozov-style Stacks & Referee citation graphs plus live OpenAlex/arXiv data. " +
                "Rules: (1) Ground EVERY citation, number, and claim strictly in the provided RETRIEVED GRAPH EVIDENCE — never hallucinate papers or fake metrics. " +
                "(2) Help the researcher rapidly reject weak hypotheses, identify Oral-level novelty gaps, spot Related Work blind spots, and compare citation universes. " +
                "(3) Keep answers sharp, structured with concise markdown headers and bullet points, citing exact \\cite{bib_key} or (Author, Year) from the evidence.",
            },
            {
              role: "user",
              content: `RESEARCH QUESTION:\n${prompt}\n\nRETRIEVED GRAPH EVIDENCE:\n${contextBlocks.join("\n\n").slice(0, 12000)}`,
            },
          ],
          reasoning_effort: "low",
          max_completion_tokens: 900,
        });
        const parsed = extractAiResponse(aiRaw);
        neuronsSpent = calcNeurons(parsed.inputTokens, parsed.outputTokens);
        await settleNeurons(env.DB, neuronsSpent);
        if (parsed.text) {
          answerText = parsed.text;
          modelUsed = AGENT_MODEL;
        }
      } catch {
        await settleNeurons(env.DB, 0);
      }
    } else {
      answerText += "\n\n*(Daily 10,000 Workers AI neuron cap reached — showing pure deterministic graph evidence until 00:00 UTC.)*";
    }
  }

  const savedAt = new Date().toISOString();
  const ins = await env.DB.prepare(
    `INSERT INTO chat_messages (session_id, role, content, tools_used_json, evidence_json, model_used, neurons_used, created_at)
     VALUES (?1, 'assistant', ?2, ?3, ?4, ?5, ?6, ?7)`,
  )
    .bind(sessionId, answerText, JSON.stringify(toolsUsed), JSON.stringify(evidence), modelUsed, neuronsSpent, savedAt)
    .run();

  const neurons = await getNeuronUsage(env.DB);
  return {
    message: {
      id: Number(ins.meta.last_row_id),
      role: "assistant",
      content: answerText,
      tools_used: toolsUsed,
      evidence,
      model_used: modelUsed,
      neurons_used: neuronsSpent,
      created_at: savedAt,
    },
    neurons,
  };
}
