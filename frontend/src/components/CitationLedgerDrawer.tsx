import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronRight,
  FileText,
  PenLine,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import { api } from '../api';
import { CitationLedgerData } from '../types';
import {
  AnalysisRunState,
  LiveAnalysisProgress,
  applyAnalysisStreamEvent,
  createInitialAnalysisState,
} from './LiveAnalysisProgress';
import { CitationPreviewRequest, PaperPdfPreviewDrawer } from './PaperPdfPreviewDrawer';
import { InlineCitationRef, RichMarkdown } from './RichMarkdown';

interface Props {
  ledger: CitationLedgerData | null;
  secondaryLedger?: CitationLedgerData | null;
  loading?: boolean;
  onClose: () => void;
  onMemoCreated?: (memo: any) => void;
}

function stanceClass(stance: string): string {
  const s = (stance || '').toLowerCase();
  if (['answers', 'builds_on', 'ally', 'theorem', 'evidence'].includes(s)) return `stance-pill stance-${s}`;
  if (['criticizes', 'refutes', 'foil'].includes(s)) return `stance-pill stance-${s}`;
  if (['uses_method', 'baseline', 'benchmarks'].includes(s)) return `stance-pill stance-${s}`;
  return 'stance-pill stance-default';
}

const SingleLedgerBody: React.FC<{
  data: CitationLedgerData;
  onMemoCreated?: (memo: any) => void;
  onPreviewCitation: (req: CitationPreviewRequest) => void;
}> = ({ data, onMemoCreated, onPreviewCitation }) => {
  const [expandedWhy, setExpandedWhy] = useState<Record<number, boolean>>({ 0: true });
  const [expandedTexts, setExpandedTexts] = useState<Record<number, boolean>>({});
  const [showCitedBack, setShowCitedBack] = useState(false);

  // Per-citation-event streaming analysis state (Daniel Jackson concept + WWDC18 interruptible streams)
  const [eventRuns, setEventRuns] = useState<Record<number, AnalysisRunState>>({});
  const [explanations, setExplanations] = useState<Record<number, { text: string; model?: string; elapsedMs?: number }>>({});
  const eventControllers = useRef<Record<number, AbortController>>({});

  // Memo streaming state
  const [memoRun, setMemoRun] = useState<AnalysisRunState | null>(null);
  const [activeMemo, setActiveMemo] = useState<any | null>(data.memo);
  const memoController = useRef<AbortController | null>(null);

  useEffect(() => {
    setActiveMemo(data.memo);
    setMemoRun(null);
  }, [data.source.id, data.target_thinker_id, data.target_name, data.memo]);

  // Cleanly cancel any in-flight streams when switching ledger or closing drawer
  useEffect(() => {
    return () => {
      Object.values(eventControllers.current).forEach((c) => c.abort());
      eventControllers.current = {};
      memoController.current?.abort();
    };
  }, []);

  const allUnfurled = data.texts.length > 0 && data.texts.every((t) => expandedTexts[t.work_id]);
  const toggleAll = () => {
    if (allUnfurled) {
      setExpandedTexts({});
    } else {
      const next: Record<number, boolean> = {};
      data.texts.forEach((t) => (next[t.work_id] = true));
      setExpandedTexts(next);
    }
  };

  const handleInlineRef = (ref: InlineCitationRef) => {
    onPreviewCitation({ kind: ref.kind, value: ref.value });
  };

  const handleCancelExplain = (eventId: number) => {
    eventControllers.current[eventId]?.abort();
    delete eventControllers.current[eventId];
    setEventRuns((prev) => {
      const cur = prev[eventId];
      if (!cur) return prev;
      return {
        ...prev,
        [eventId]: {
          ...cur,
          status: 'cancelled',
          phase: 'cancelled',
          elapsedMs: Date.now() - cur.startedAt,
          steps: cur.steps.map((s) => (s.status === 'running' ? { ...s, status: 'pending', detail: 'Cancelled' } : s)),
        },
      };
    });
  };

  const handleExplain = async (eventId: number) => {
    eventControllers.current[eventId]?.abort();
    const ctrl = new AbortController();
    eventControllers.current[eventId] = ctrl;

    setEventRuns((prev) => ({
      ...prev,
      [eventId]: createInitialAnalysisState([
        { id: 'context', title: 'Load citation passage & source abstract', status: 'running' },
        { id: 'llm', title: 'Analyze citation forensics', status: 'pending' },
      ]),
    }));

    try {
      await api.streamExplainEvent(
        eventId,
        (ev) => {
          setEventRuns((prev) => {
            const cur = prev[eventId];
            if (!cur) return prev;
            return { ...prev, [eventId]: applyAnalysisStreamEvent(cur, ev) };
          });
          if (ev.type === 'done' && ev.explanation) {
            setExplanations((prev) => ({
              ...prev,
              [eventId]: {
                text: String(ev.explanation),
                model: ev.model_used,
                elapsedMs: ev.elapsed_ms,
              },
            }));
          }
        },
        ctrl.signal
      );
    } catch (e: any) {
      if (e?.name === 'AbortError' || ctrl.signal.aborted) return;
      setEventRuns((prev) => {
        const cur = prev[eventId];
        if (!cur) return prev;
        return {
          ...prev,
          [eventId]: {
            ...cur,
            status: 'error',
            phase: 'error',
            error: e?.message || 'Failed to analyze citation',
            elapsedMs: Date.now() - cur.startedAt,
            steps: cur.steps.map((s) => (s.status === 'running' ? { ...s, status: 'error' } : s)),
          },
        };
      });
    } finally {
      if (eventControllers.current[eventId] === ctrl) {
        delete eventControllers.current[eventId];
      }
    }
  };

  const handleCancelMemo = () => {
    memoController.current?.abort();
    memoController.current = null;
    setMemoRun((prev) =>
      prev
        ? {
            ...prev,
            status: 'cancelled',
            phase: 'cancelled',
            elapsedMs: Date.now() - prev.startedAt,
            steps: prev.steps.map((s) => (s.status === 'running' ? { ...s, status: 'pending', detail: 'Cancelled' } : s)),
          }
        : null
    );
  };

  const handleGenerateMemo = async () => {
    if (!data.target_thinker_id) return;
    memoController.current?.abort();
    const ctrl = new AbortController();
    memoController.current = ctrl;

    setMemoRun(
      createInitialAnalysisState([
        { id: 'context', title: 'Compile citation-graph ledger & metrics', status: 'running' },
        { id: 'llm', title: 'Synthesize citation memo', status: 'pending' },
      ])
    );

    try {
      await api.streamGenerateMemo(
        {
          kind: 'citation_memo',
          source_thinker_id: data.source.id,
          target_thinker_id: data.target_thinker_id,
        },
        (ev) => {
          setMemoRun((prev) => (prev ? applyAnalysisStreamEvent(prev, ev) : prev));
          if (ev.type === 'done' && ev.memo) {
            setActiveMemo(ev.memo);
            onMemoCreated?.(ev.memo);
          }
        },
        ctrl.signal
      );
    } catch (e: any) {
      if (e?.name === 'AbortError' || ctrl.signal.aborted) return;
      setMemoRun((prev) =>
        prev
          ? {
              ...prev,
              status: 'error',
              phase: 'error',
              error: e?.message || 'Failed to synthesize memo',
              elapsedMs: Date.now() - prev.startedAt,
              steps: prev.steps.map((s) => (s.status === 'running' ? { ...s, status: 'error' } : s)),
            }
          : null
      );
    } finally {
      if (memoController.current === ctrl) {
        memoController.current = null;
      }
    }
  };

  const memoBusy = memoRun?.status === 'running';

  return (
    <div className="space-y-4">
      {/* Relationship summary bar */}
      <div className="text-[12.5px] text-[#c7cedc] leading-relaxed">
        <span className="font-semibold text-[#f1f5fb] underline decoration-[#3d475c] underline-offset-4">
          {data.source.name}
        </span>{' '}
        cites <span className="font-semibold text-[#f1f5fb]">{data.target_name}</span>:{' '}
        <span className="tabular-nums text-[#9eb8e2]">
          {data.total_events} events in {data.total_places} places · {data.total_texts} texts
        </span>
      </div>

      {/* Cited works by importance (OOUX Work objects with consistent PDF action) */}
      <div className="space-y-2.5">
        <div className="flex items-baseline justify-between">
          <div className="text-[11.5px] uppercase tracking-wider font-semibold text-[#9aa6be]">
            Cited works by importance
          </div>
          <div className="text-[10.5px] text-[#7c8599]">
            {Object.entries(data.depth_summary)
              .map(([k, v]) => `${v} ${k}`)
              .join(' · ')}
          </div>
        </div>

        {data.works_by_importance.map((wk, idx) => (
          <div key={idx} className="surface-z1 rounded-lg p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-2">
                <span className={`px-1.5 py-0.5 rounded font-medium capitalize depth-${wk.depth}`}>{wk.depth}</span>
                <span className="text-[#8b94a6] tabular-nums">
                  {wk.events_count} events · {wk.texts_count} {wk.texts_count === 1 ? 'text' : 'texts'}
                </span>
              </div>
              <button
                type="button"
                onClick={() =>
                  onPreviewCitation({
                    kind: 'paper',
                    value: wk.title,
                    title: wk.title,
                    paper: { work_id: wk.work_id ?? undefined, title: wk.title, year: wk.year },
                  })
                }
                title="1-click PDF & metadata preview"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#182338] hover:bg-[#223252] border border-[#2d4470] text-[10.5px] text-[#93c5fd] hover:text-white transition-colors"
              >
                <FileText className="w-3 h-3" />
                PDF
              </button>
            </div>

            <div className="text-[13.5px] font-semibold text-[#f1f5fb] leading-snug">
              {wk.title} <span className="text-[#7e8a9f] font-normal tabular-nums">{wk.year}</span>
            </div>

            <div className="text-[12px] text-[#b8c2d4]">
              <RichMarkdown content={wk.rationale} compact onPreviewCitation={handleInlineRef} />
            </div>

            {/* Why this rank expandable */}
            <button
              type="button"
              onClick={() => setExpandedWhy((p) => ({ ...p, [idx]: !p[idx] }))}
              className="flex items-center gap-1 text-[11px] text-[#8b96ad] hover:text-white pt-0.5 transition-colors"
            >
              {expandedWhy[idx] ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
              <span>
                Why this rank · {wk.passages.length} {wk.passages.length === 1 ? 'passage' : 'passages'}
              </span>
            </button>

            {expandedWhy[idx] && (
              <div className="space-y-2 pt-1">
                {wk.passages.map((p) => (
                  <div
                    key={p.event_id}
                    className="border-l-2 border-[#466396] bg-[#0c1018]/80 rounded-r-md pl-3 pr-2.5 py-2 space-y-1"
                  >
                    <p className="text-[12px] text-[#dce3f0] leading-relaxed">“{p.quote}”</p>
                    <div className="text-[10.5px] text-[#838fa6]">
                      <span className="underline decoration-[#323d52] underline-offset-2">{p.citing_title}</span> ·{' '}
                      {p.citing_year} · {p.section_name} · PDF p. {p.page_num}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Primary Action Strip: cited back? + memo */}
      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        <button
          type="button"
          onClick={() => setShowCitedBack((v) => !v)}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-[11.5px] font-medium transition-colors ${
            showCitedBack
              ? 'bg-[#1a263e] border-[#395b94] text-white'
              : 'bg-[#151a25] border-[#293245] hover:border-[#3c4a66] text-[#dce2ed]'
          }`}
        >
          <ArrowLeftRight className="w-3.5 h-3.5 text-[#5aa0ff]" />
          cited back? ({data.cited_back.events}×)
        </button>
        <button
          type="button"
          onClick={handleGenerateMemo}
          disabled={memoBusy || !data.target_thinker_id}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#3a335e] bg-[#1b182c] hover:bg-[#24203b] text-[11.5px] font-medium text-[#d8ccff] disabled:opacity-45 transition-colors"
        >
          <PenLine className="w-3.5 h-3.5 text-[#a78bfa]" />
          {memoBusy ? 'Synthesizing memo…' : activeMemo ? 'Regenerate memo' : 'Synthesize memo'}
        </button>
      </div>

      {showCitedBack && (
        <div className="bg-[#121826] border border-[#2a3b5c] rounded-lg p-3 text-[11.5px] space-y-1.5">
          <div className="font-semibold text-[#9ec2ff]">
            Reciprocity Check: {data.target_name} → {data.source.name}
          </div>
          {data.cited_back.events === 0 ? (
            <div className="text-[#8b94a6]">
              No citations back found in held texts (one-way influence / asymmetric reception).
            </div>
          ) : (
            <>
              <div className="text-[#cfd6e3]">
                {data.target_name} cites {data.source.name} <strong>{data.cited_back.events}×</strong> across{' '}
                <strong>{data.cited_back.texts}</strong> held paper(s):
              </div>
              <ul className="list-disc pl-4 text-[#a3adc2] space-y-0.5">
                {data.cited_back.sample_works.map((w) => (
                  <li key={w.id}>
                    {w.title} ({w.year}) — {w.events} events
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      {/* Live Memo Progress + Streaming / Rendered Memo Card */}
      {memoRun && (memoRun.status === 'running' || memoRun.status === 'error' || memoRun.status === 'cancelled') && (
        <LiveAnalysisProgress
          state={memoRun}
          title="Synthesizing Citation Memo"
          compact
          onCancel={handleCancelMemo}
          onRetry={handleGenerateMemo}
        />
      )}

      {(activeMemo || (memoRun && memoRun.streamText)) && (
        <div className="bg-[#141524] border border-[#35375c] rounded-lg p-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2 text-[11px] border-b border-[#252745] pb-1.5">
            <span className="font-semibold text-[#c4b5fd] truncate">
              Citation Memo · {activeMemo?.title || `${data.source.name} ↔ ${data.target_name}`}
            </span>
            <span className="text-[#7c8599] shrink-0 tabular-nums">
              {memoBusy ? 'streaming…' : activeMemo?.model_used || activeMemo?.updated_at}
            </span>
          </div>
          <div className="max-h-72 overflow-y-auto pr-1">
            <RichMarkdown
              content={memoBusy && memoRun?.streamText ? memoRun.streamText : activeMemo?.content_markdown || memoRun?.streamText || ''}
              compact
              onPreviewCitation={handleInlineRef}
            />
          </div>
        </div>
      )}

      {/* Breakdown pills (where & how) */}
      <div className="flex flex-wrap gap-1.5">
        {Object.entries(data.where_counts).map(([k, v]) => (
          <span
            key={k}
            className="px-2 py-0.5 rounded-full bg-[#161b26] border border-[#262f42] text-[10.5px] text-[#9aa6be] tabular-nums"
          >
            {k.replace(/_/g, ' ')} {v}
          </span>
        ))}
        {Object.entries(data.how_counts).map(([k, v]) => (
          <span
            key={k}
            className="px-2 py-0.5 rounded-full bg-[#141c2c] border border-[#263654] text-[10.5px] text-[#83a6d8] tabular-nums"
          >
            {k.replace(/_/g, ' ')} {v}
          </span>
        ))}
      </div>

      {/* Furled / unfurled per-paper citation passages */}
      <div className="space-y-2.5 pt-1">
        <div className="flex items-center justify-between text-[11px] text-[#8b94a6]">
          <span className="font-medium text-[#aeb8cb]">{data.texts.length} texts in ledger</span>
          <button type="button" onClick={toggleAll} className="text-[#e07a5f] hover:text-[#f2967d] hover:underline font-medium">
            {allUnfurled ? 'furl all' : 'unfurl all'}
          </button>
        </div>

        <div className="space-y-2">
          {data.texts.map((txt) => {
            const open = !!expandedTexts[txt.work_id];
            const firstEv = txt.events[0];
            return (
              <div key={txt.work_id} className="surface-z1 rounded-lg overflow-hidden">
                <div className="flex items-start gap-2 px-3 py-2.5 hover:bg-[#192030]/60 transition-colors">
                  <button
                    type="button"
                    onClick={() => setExpandedTexts((p) => ({ ...p, [txt.work_id]: !p[txt.work_id] }))}
                    className="flex-1 flex items-start gap-2 text-left min-w-0 group"
                  >
                    {open ? (
                      <ChevronDown className="w-3.5 h-3.5 mt-0.5 text-[#7ab3ff] shrink-0" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 mt-0.5 text-[#7c8599] group-hover:text-white shrink-0" />
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13px] font-semibold text-[#edf1f8] group-hover:text-white leading-snug">
                          {txt.title}{' '}
                          <span className="text-[#7e8a9f] font-normal tabular-nums">{txt.year}</span>
                        </span>
                      </div>
                      {!open && firstEv && (
                        <div className="text-[11px] text-[#7c879d] truncate mt-0.5">
                          {firstEv.quote_passage}
                        </div>
                      )}
                    </div>
                  </button>

                  <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
                    <button
                      type="button"
                      onClick={() =>
                        onPreviewCitation({
                          kind: 'paper',
                          value: txt.bib_key || txt.title,
                          title: txt.title,
                          paper: { work_id: txt.work_id, bib_key: txt.bib_key, title: txt.title, year: txt.year, venue: txt.venue },
                        })
                      }
                      title="Preview citing paper PDF"
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#182236] hover:bg-[#223252] border border-[#2c4069] text-[10px] text-[#93c5fd] hover:text-white transition-colors"
                    >
                      <FileText className="w-2.5 h-2.5" />
                      PDF
                    </button>
                    <span className="px-1.5 py-0.5 rounded bg-[#181e2c] text-[10.5px] text-[#9aa6be] tabular-nums font-medium">
                      {txt.events.length}
                    </span>
                  </div>
                </div>

                {open && (
                  <div className="px-3 pb-3 pt-1 space-y-3 border-t border-[#202737] bg-[#0d1119]/75">
                    {txt.events.map((ev) => {
                      const run = eventRuns[ev.id];
                      const isRunning = run?.status === 'running';
                      const saved = explanations[ev.id];
                      const displayMarkdown =
                        isRunning && run?.streamText
                          ? run.streamText
                          : saved?.text || ev.explanation;
                      const isAnalyzed = Boolean(saved) || (displayMarkdown || '').includes('**');

                      return (
                        <div
                          key={ev.id}
                          className="rounded-lg bg-[#121722] border border-[#232c3f] p-3 space-y-2.5"
                        >
                          {/* Cited Work Object Header + 1-click PDF */}
                          <div className="flex items-start justify-between gap-2">
                            <div className="text-[12.5px] font-semibold text-[#eef2f9] leading-snug">
                              {ev.cited_title}{' '}
                              <span className="text-[#7e8a9f] font-normal tabular-nums">{ev.cited_year}</span>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                onPreviewCitation({
                                  kind: 'paper',
                                  value: ev.cited_title,
                                  title: ev.cited_title,
                                  paper: {
                                    work_id: ev.cited_work_id ?? undefined,
                                    title: ev.cited_title,
                                    year: ev.cited_year,
                                  },
                                })
                              }
                              title="1-click PDF preview of cited work"
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#172236] hover:bg-[#223252] border border-[#2c4069] text-[10px] text-[#93c5fd] hover:text-white shrink-0 transition-colors"
                            >
                              <FileText className="w-2.5 h-2.5" />
                              PDF
                            </button>
                          </div>

                          {/* OOUX Attribute Pills: depth, stance, how, where, page */}
                          <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                            <span className={`px-1.5 py-0.5 rounded font-medium capitalize depth-${ev.engagement_depth}`}>
                              {ev.engagement_depth}
                            </span>
                            <span className={stanceClass(ev.stance)}>
                              {ev.stance.replace(/_/g, '-')}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-[#192030] border border-[#2a3449] text-[#c7d0e0] font-medium">
                              {ev.how_cited}
                            </span>
                            <span className="text-[#8a96ad]">
                              {ev.where_loc.replace(/_/g, ' ')} · {ev.section_name} ·{' '}
                              <span className="font-mono text-[#aeb9ce]">PDF p. {ev.page_num}</span>
                            </span>
                          </div>

                          {/* Primary Quoted Passage */}
                          <blockquote className="border-l-2 border-[#4f95ff]/85 bg-[#0b0f17] rounded-r-md px-3 py-2 text-[12px] text-[#e3e9f4] leading-relaxed">
                            “{ev.quote_passage}”
                          </blockquote>

                          {/* Live Streaming Progress Card (visible while running, on error, or on cancel) */}
                          {run && (run.status === 'running' || run.status === 'error' || run.status === 'cancelled') && (
                            <LiveAnalysisProgress
                              state={run}
                              title="Citation Forensics Analysis"
                              compact
                              onCancel={() => handleCancelExplain(ev.id)}
                              onRetry={() => handleExplain(ev.id)}
                            />
                          )}

                          {/* Rendered RichMarkdown Explanation (with real KaTeX + inline PDF pills!) */}
                          {displayMarkdown && (
                            <div
                              className={`rounded-md px-3 py-2.5 border transition-colors ${
                                isRunning
                                  ? 'bg-[#0e1524] border-[#2b4575]'
                                  : isAnalyzed
                                  ? 'bg-[#0e131e] border-[#253048]'
                                  : 'bg-[#0f131b]/70 border-[#1e2536]'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 mb-1.5">
                                <span className="text-[10px] uppercase tracking-wider font-semibold text-[#7f93b8]">
                                  {isRunning
                                    ? 'Live streaming analysis…'
                                    : isAnalyzed
                                    ? 'Forensic Citation Analysis'
                                    : 'Indexed Context Note'}
                                </span>
                                {saved?.model && !isRunning && (
                                  <span className="text-[10px] font-mono text-[#7c88a1] truncate max-w-[230px]">
                                    {saved.model.replace(/^agy-credits:/, '').replace(/\s*\([^)]*s\)$/, '')}
                                    {saved.elapsedMs ? ` · ${(saved.elapsedMs / 1000).toFixed(1)}s` : ''}
                                  </span>
                                )}
                              </div>
                              <RichMarkdown
                                content={displayMarkdown}
                                compact
                                onPreviewCitation={handleInlineRef}
                              />
                              {isRunning && (
                                <span className="inline-block w-1.5 h-3.5 bg-[#60a5fa] animate-pulse ml-1 align-middle rounded-sm" />
                              )}
                            </div>
                          )}

                          {/* Clear Norman Signifier CTA Button */}
                          <div className="flex items-center justify-between gap-2 pt-0.5">
                            <button
                              type="button"
                              onClick={() => handleExplain(ev.id)}
                              disabled={isRunning}
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors ${
                                isRunning
                                  ? 'bg-[#162238] border-[#2d4878] text-[#93c5fd] cursor-wait'
                                  : 'bg-[#1b1920] hover:bg-[#292028] border-[#453139] hover:border-[#6e4652] text-[#f09a82] hover:text-[#ffb49e]'
                              }`}
                            >
                              {isAnalyzed && !isRunning ? (
                                <RefreshCw className="w-3 h-3" />
                              ) : (
                                <Sparkles className="w-3 h-3" />
                              )}
                              {isRunning
                                ? 'Analyzing live…'
                                : isAnalyzed
                                ? 'Re-analyze citation'
                                : 'Explain this citation'}
                            </button>

                            {run?.status === 'done' && !isRunning && (
                              <span className="text-[10px] text-[#34d399] font-medium">
                                Saved to ledger
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export const CitationLedgerDrawer: React.FC<Props> = ({
  ledger,
  secondaryLedger,
  loading,
  onClose,
  onMemoCreated,
}) => {
  const [activeSide, setActiveSide] = useState<'primary' | 'secondary'>('primary');
  const [pdfPreview, setPdfPreview] = useState<CitationPreviewRequest | null>(null);
  const [cachedLedger, setCachedLedger] = useState<CitationLedgerData | null>(ledger);
  const [cachedSecondary, setCachedSecondary] = useState<CitationLedgerData | null | undefined>(secondaryLedger);
  const [closing, setClosing] = useState(false);

  const isOpen = Boolean(ledger || loading);

  useEffect(() => {
    if (isOpen) {
      setCachedLedger(ledger);
      setCachedSecondary(secondaryLedger);
      setClosing(false);
      return;
    }
    if (cachedLedger) {
      setClosing(true);
      const t = window.setTimeout(() => {
        setCachedLedger(null);
        setCachedSecondary(null);
        setClosing(false);
      }, 180);
      return () => window.clearTimeout(t);
    }
  }, [isOpen, ledger, secondaryLedger]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (pdfPreview) setPdfPreview(null);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, pdfPreview, onClose]);

  const activePrimary = ledger ?? cachedLedger;
  const activeSec = secondaryLedger ?? cachedSecondary;
  if (!activePrimary && !loading) return null;

  const shown = activeSec && activeSide === 'secondary' ? activeSec : activePrimary;

  return (
    <>
      {/* Pure dimming backdrop scrim (zero glass-on-glass blur collision) */}
      <div
        className={`fixed inset-0 z-30 transition-opacity duration-150 ${
          closing ? 'bg-black/0 pointer-events-none' : 'bg-black/50'
        }`}
        onClick={onClose}
      />

      <aside
        className={`fixed inset-y-0 right-0 z-40 w-full max-w-[540px] surface-drawer flex flex-col ${
          closing ? 'animate-drawer-out' : 'animate-drawer-in'
        }`}
      >
        {/* Liquid Glass Floating Header Layer */}
        <div className="sticky top-0 z-10 surface-glass border-b px-4 py-3 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[10px] uppercase tracking-[0.12em] text-[#8e929e] font-semibold flex items-center gap-1.5">
              <FileText className="w-3 h-3 text-[#5aa0ff]" />
              CITATION LEDGER
            </div>
            <h2 className="text-[17px] font-semibold text-[#f3f6fb] mt-0.5 truncate">
              {shown?.target_name || 'Loading…'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            title="Close citation ledger (Esc)"
            className="p-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[#9aa6be] hover:text-white transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Dual-ledger toggle when opened from A ∩ B Shared Universe */}
        {activePrimary && activeSec && (
          <div className="grid grid-cols-2 border-b border-white/10 bg-[#1d2027] text-[11.5px]">
            <button
              type="button"
              onClick={() => setActiveSide('primary')}
              className={`py-2 px-3 border-b-2 font-medium transition-colors ${
                activeSide === 'primary'
                  ? 'border-[#5aa0ff] text-white bg-[#232833]'
                  : 'border-transparent text-[#8b94a6] hover:text-[#d0d6e2]'
              }`}
            >
              {activePrimary.source.name.split(' ').slice(-1)[0]} ({activePrimary.total_events}×)
            </button>
            <button
              type="button"
              onClick={() => setActiveSide('secondary')}
              className={`py-2 px-3 border-b-2 font-medium transition-colors ${
                activeSide === 'secondary'
                  ? 'border-[#5aa0ff] text-white bg-[#232833]'
                  : 'border-transparent text-[#8b94a6] hover:text-[#d0d6e2]'
              }`}
            >
              {activeSec.source.name.split(' ').slice(-1)[0]} ({activeSec.total_events}×)
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4">
          {loading && (
            <div className="space-y-3 py-4">
              <div className="h-4 w-2/3 rounded bg-[#181e2c] animate-pulse" />
              <div className="h-24 rounded-lg bg-[#141925] border border-[#222a3c] animate-pulse" />
              <div className="h-24 rounded-lg bg-[#141925] border border-[#222a3c] animate-pulse" />
            </div>
          )}
          {!loading && shown && (
            <SingleLedgerBody
              data={shown}
              onMemoCreated={onMemoCreated}
              onPreviewCitation={(req) => setPdfPreview(req)}
            />
          )}
        </div>
      </aside>

      {/* Stacked Z4 1-Click PDF Preview Drawer (accessible from any paper or inline citation inside the ledger) */}
      <PaperPdfPreviewDrawer request={pdfPreview} onClose={() => setPdfPreview(null)} />
    </>
  );
};
