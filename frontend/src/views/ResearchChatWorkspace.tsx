import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Bot,
  Brain,
  Check,
  CheckCircle2,
  Circle,
  Clock,
  Compass,
  ExternalLink,
  FileText,
  Flame,
  GitCompare,
  Globe,
  KeyRound,
  ListChecks,
  Loader2,
  Plus,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import { api } from '../api';
import { CitationPreviewRequest, PaperPdfPreviewDrawer } from '../components/PaperPdfPreviewDrawer';
import { RichMarkdown } from '../components/RichMarkdown';

interface Props {
  onOpenUniverse: (thinkerId: number, compareWithId?: number | null) => void;
  onRefreshBootstrap: () => void;
  onOpenSettings?: () => void;
}

interface LiveStep {
  id: string;
  title: string;
  status: 'pending' | 'running' | 'done' | 'skipped' | 'error';
  detail?: string;
  elapsed_ms?: number;
}

const STARTER_PROMPTS = [
  {
    mode: 'bridging',
    label: 'Bridging Papers (5-Entity)',
    prompt:
      'Find bridging papers that cite Tri Dao, Albert Gu, and Songlin Yang at once — what architectural synthesis do they converge on, and what open gap remains?',
  },
  {
    mode: 'compare',
    label: 'Shared Universe A ∩ B',
    prompt:
      'Compare the shared citation universe of Tri Dao and Albert Gu. Where do their citation flanks diverge, and what does that reveal about hardware co-design vs continuous-time SSM theory?',
  },
  {
    mode: 'falsify',
    label: 'Kill-Test Hypothesis',
    prompt:
      'Kill-test this hypothesis against the citation graph: "Scaling pure scalar-decay Mamba-2 state dimension to N=512 eliminates the copying and associative recall gap against Transformers without attention layers."',
  },
  {
    mode: 'iclr',
    label: 'Citation Blind-Spot Audit',
    prompt:
      'Audit my working draft for missing Central Related Work blind spots and summarize the top two critical reviewer objections to address.',
  },
  {
    mode: 'scholar',
    label: 'Live OpenAlex + arXiv',
    prompt:
      'Search live OpenAlex and arXiv for recent 2025-2026 papers on test-time compute scaling with sub-quadratic memory or linear attention architectures.',
  },
];

function computeProgressPct(steps: LiveStep[], hasStreamedTokens: boolean): number {
  if (!steps.length) return 8;
  const total = Math.max(steps.length, 4);
  const doneCount = steps.filter((s) => s.status === 'done' || s.status === 'skipped').length;
  const running = steps.some((s) => s.status === 'running');
  let pct = Math.round((doneCount / total) * 85);
  if (running) pct = Math.min(92, pct + (hasStreamedTokens ? 12 : 6));
  if (doneCount >= total && !running) pct = 100;
  return Math.max(8, Math.min(100, pct));
}

function formatSec(ms?: number): string {
  if (!ms || ms < 0) return '0.0s';
  return `${(ms / 1000).toFixed(1)}s`;
}

export const ResearchChatWorkspace: React.FC<Props> = ({
  onOpenUniverse,
  onRefreshBootstrap,
  onOpenSettings,
}) => {
  const [messages, setMessages] = useState<any[]>([]);
  const [agyStatus, setAgyStatus] = useState<any>(null);
  const [accessEmail, setAccessEmail] = useState<string>('');
  const [input, setInput] = useState('');
  const [confirmClearChat, setConfirmClearChat] = useState(false);
  const [mode, setMode] = useState<'auto' | 'bridging' | 'compare' | 'falsify' | 'scholar' | 'verify' | 'iclr'>('auto');
  const [model, setModel] = useState<'gemini-4-neon' | 'gemini-4-carbon' | 'gemini-4-hydrogen' | 'claude-opus-5-5' | 'claude-sonnet-5-5'>('gemini-4-neon');
  const [thinkingLevel, setThinkingLevel] = useState<'low' | 'medium' | 'high' | 'xhigh'>('high');
  const [liveScholar, setLiveScholar] = useState(true);
  const [busy, setBusy] = useState(false);
  const [savedKeys, setSavedKeys] = useState<Record<string, string>>({});
  const [pdfPreview, setPdfPreview] = useState<CitationPreviewRequest | null>(null);
  const [err, setErr] = useState('');

  // Real-time streaming & step progress state
  const [liveSteps, setLiveSteps] = useState<LiveStep[]>([]);
  const [liveEvidence, setLiveEvidence] = useState<any>(null);
  const [liveTools, setLiveTools] = useState<any[]>([]);
  const [liveText, setLiveText] = useState('');
  const [liveThoughts, setLiveThoughts] = useState('');
  const [liveElapsedMs, setLiveElapsedMs] = useState(0);
  const [livePhase, setLivePhase] = useState<'routing' | 'thinking' | 'streaming'>('routing');
  const startTimeRef = useRef<number>(0);
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  const loadHistory = async () => {
    try {
      const res = await api.getChatHistory();
      setMessages(res.messages || []);
      if (res.agy_status) setAgyStatus(res.agy_status);
      if (res.access_email) setAccessEmail(res.access_email);
    } catch {
      // ignore initial offline load
    }
  };

  useEffect(() => {
    loadHistory();
  }, []);

  // Smooth 200ms elapsed timer while query is active
  useEffect(() => {
    if (!busy) return;
    const id = window.setInterval(() => {
      if (startTimeRef.current > 0) {
        setLiveElapsedMs(Date.now() - startTimeRef.current);
      }
    }, 200);
    return () => window.clearInterval(id);
  }, [busy]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, busy, liveSteps, liveText]);

  const stopGeneration = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
  };

  const sendMessage = async (textOverride?: string, modeOverride?: typeof mode) => {
    const q = (textOverride ?? input).trim();
    if (!q || busy) return;
    const chosenMode = modeOverride ?? mode;
    setErr('');
    setInput('');
    const optimisticUser = { id: Date.now(), role: 'user', content: q, created_at: new Date().toISOString() };
    setMessages((prev) => [...prev, optimisticUser]);

    // Initialize live step checklist immediately
    startTimeRef.current = Date.now();
    setLiveElapsedMs(0);
    setLivePhase('routing');
    setLiveText('');
    setLiveThoughts('');
    setLiveEvidence(null);
    setLiveTools([]);
    setLiveSteps([
      { id: 'route', title: 'Plan citation-graph & scholar queries', status: 'running', detail: 'Starting…' },
      { id: 'graph', title: 'Query SQLite Stacks & Referee citation graph', status: 'pending' },
      { id: 'scholar', title: 'Search live OpenAlex (250M+ works) & arXiv', status: liveScholar ? 'pending' : 'skipped' },
      { id: 'llm', title: `Synthesize with ${model} (${thinkingLevel.toUpperCase()})`, status: 'pending' },
    ]);
    setBusy(true);

    const ac = new AbortController();
    abortRef.current = ac;
    let completedMessage: any = null;

    try {
      await api.streamChat(
        {
          message: q,
          mode: chosenMode,
          model,
          thinking_level: thinkingLevel,
          include_live_scholar: liveScholar,
          session_id: 'default',
        },
        (ev) => {
          if (ev.type === 'step') {
            setLiveSteps((prev) => {
              const idx = prev.findIndex((s) => s.id === ev.id);
              const nextItem: LiveStep = {
                id: ev.id,
                title: ev.title,
                status: ev.status,
                detail: ev.detail,
                elapsed_ms: ev.elapsed_ms,
              };
              if (idx >= 0) {
                const copy = [...prev];
                copy[idx] = nextItem;
                return copy;
              }
              return [...prev, nextItem];
            });
            if (ev.id === 'llm' && ev.status === 'running') {
              setLivePhase('thinking');
            }
          } else if (ev.type === 'evidence') {
            setLiveEvidence(ev.evidence);
            setLiveTools(ev.tools_used || []);
          } else if (ev.type === 'thought_delta') {
            setLiveThoughts((prev) => prev + (ev.delta || ''));
          } else if (ev.type === 'text_delta') {
            setLivePhase('streaming');
            setLiveText((prev) => prev + (ev.delta || ''));
          } else if (ev.type === 'heartbeat') {
            if (ev.phase) setLivePhase(ev.phase);
          } else if (ev.type === 'done') {
            completedMessage = ev.message;
            if (ev.agy_status) setAgyStatus(ev.agy_status);
          } else if (ev.type === 'error') {
            setErr(ev.detail || 'Streaming request failed');
          }
        },
        ac.signal
      );

      if (completedMessage) {
        // Normalize any legacy persisted steps so zero completed messages ever render a spinning loader
        if (completedMessage.evidence?.steps) {
          completedMessage.evidence.steps = completedMessage.evidence.steps.map((s: LiveStep) =>
            s.status === 'running' ? { ...s, status: 'done' } : s
          );
        }
        setMessages((prev) => [...prev, completedMessage]);
      }
    } catch (e: any) {
      if (e?.name !== 'AbortError') {
        setErr(e.message || 'Chat request failed');
      }
    } finally {
      abortRef.current = null;
      setBusy(false);
      setLiveSteps([]);
      setLiveText('');
      setLiveThoughts('');
      setLiveEvidence(null);
      setLiveTools([]);
    }
  };

  const handleSaveLivePaper = async (paper: any) => {
    try {
      const res = await api.saveLivePaper(paper);
      setSavedKeys((p) => ({ ...p, [paper.external_id || paper.title]: res.bib_key }));
      onRefreshBootstrap();
    } catch (e: any) {
      setErr(e.message || 'Could not save paper');
    }
  };

  const renderEvidenceCards = (ev: any) => {
    if (!ev) return null;
    const hasAny =
      ev.shared_universe ||
      ev.bridging_papers?.length > 0 ||
      ev.claim_audit?.flags?.length > 0 ||
      ev.live_bridging_papers?.length > 0 ||
      ev.live_scholar_papers?.length > 0;
    if (!hasAny) return null;

    return (
      <div className="space-y-2.5 pt-2 border-t border-[#1d2331]">
        {ev.shared_universe && (
          <div className="bg-[#151a26] border border-[#2a3854] rounded-lg p-3 flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
            <div>
              <div className="font-semibold text-[#eef1f7]">
                Shared Universe: {ev.shared_universe.thinker_a} ∩ {ev.shared_universe.thinker_b}
              </div>
              <div className="text-[#8b94a6] mt-0.5">
                Jaccard {ev.shared_universe.jaccard.persons_pct}% researchers · {ev.shared_universe.jaccard.shared_works_total} shared papers
              </div>
            </div>
            <button
              onClick={() => onOpenUniverse(ev.shared_universe.thinker_a_id, ev.shared_universe.thinker_b_id)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#1d2b48] text-[#8cc0ff] hover:text-white"
            >
              <Compass className="w-3.5 h-3.5" /> Open Split-Circle Diagram ↗
            </button>
          </div>
        )}

        {ev.bridging_papers?.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[10.5px] uppercase tracking-wider text-[#a5b4fc] font-semibold flex items-center gap-1">
              <GitCompare className="w-3 h-3" /> Referee Bridging Papers (Local Graph)
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {ev.bridging_papers.slice(0, 4).map((p: any) => (
                <div key={p.work_id} className="bg-[#141822] border border-[#242c3e] rounded-md p-2.5 text-[11.5px] space-y-1">
                  <div className="font-medium text-[#eef1f7] leading-snug">
                    {p.title} <span className="text-[#7c8599]">({p.year})</span>
                  </div>
                  <div className="flex items-center justify-between text-[10.5px] text-[#8b94a6]">
                    <button
                      type="button"
                      onClick={() => setPdfPreview({ kind: 'bib_key', value: p.bib_key, title: p.title, paper: p })}
                      className="inline-flex items-center gap-1 font-mono text-[#7ab3ff] hover:text-white"
                      title="Click for 1-click PDF preview"
                    >
                      <FileText className="w-3 h-3" /> \cite{"{"}{p.bib_key}{"}"}
                    </button>
                    <span className="tabular-nums">
                      <strong className="text-[#4ade80]">{p.entities_hit}/{p.entities_total}</strong> · Bal {p.balance_pct}% · Rel {p.relevance}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {ev.claim_audit?.flags?.length > 0 && (
          <div className="bg-[#1b1216] border border-[#4f2431] rounded-md p-2.5 text-[11.5px] space-y-1">
            <div className="text-[10.5px] uppercase tracking-wider text-[#fda4af] font-semibold flex items-center gap-1">
              <Flame className="w-3 h-3" /> Falsification / Verification Flags ({ev.claim_audit.verdict})
            </div>
            {ev.claim_audit.flags.map((f: string, fi: number) => (
              <div key={fi} className="text-[#fecdd3]">• {f}</div>
            ))}
          </div>
        )}

        {(ev.live_bridging_papers?.length > 0 || ev.live_scholar_papers?.length > 0) && (
          <div className="space-y-1.5">
            <div className="text-[10.5px] uppercase tracking-wider text-[#4ade80] font-semibold flex items-center gap-1">
              <Globe className="w-3 h-3" /> Live OpenAlex / arXiv Results (1-click ingest into Local Graph)
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {[...(ev.live_bridging_papers || []), ...(ev.live_scholar_papers || [])]
                .slice(0, 10)
                .map((lp: any, li: number) => {
                  const k = lp.external_id || lp.title;
                  const savedBib = savedKeys[k];
                  return (
                    <div key={li} className="bg-[#131720] border border-[#232b3b] rounded-md p-2.5 text-[11.5px] flex flex-col justify-between gap-1.5">
                      <div>
                        <div className="font-medium text-[#dce2ed] leading-snug">
                          {lp.title} <span className="text-[#7c8599]">({lp.year})</span>
                        </div>
                        <div className="text-[10.5px] text-[#7c8599] mt-0.5 truncate">
                          {(lp.authors || []).slice(0, 3).join(', ')} · {lp.venue} · {lp.citation_count?.toLocaleString() || 0} cites
                        </div>
                      </div>
                      <div className="flex items-center justify-between pt-1 gap-2">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setPdfPreview({
                                kind: lp.arxiv_id ? 'arxiv' : lp.doi ? 'doi' : 'paper',
                                value: lp.arxiv_id || lp.doi || lp.title,
                                title: lp.title,
                                paper: lp,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#18243b] border border-[#2d4575] text-[#93c5fd] hover:text-white text-[10.5px] font-medium"
                          >
                            <FileText className="w-3 h-3" /> Preview PDF
                          </button>
                          {lp.url && (
                            <a href={lp.url} target="_blank" rel="noreferrer" className="text-[10.5px] text-[#7ab3ff] hover:underline inline-flex items-center gap-0.5">
                              {lp.source} <ExternalLink className="w-2.5 h-2.5" />
                            </a>
                          )}
                        </div>
                        {savedBib ? (
                          <span className="inline-flex items-center gap-1 text-[10.5px] text-[#4ade80] font-mono">
                            <Check className="w-3 h-3" /> saved ({savedBib})
                          </span>
                        ) : (
                          <button
                            onClick={() => handleSaveLivePaper(lp)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#1a243a] border border-[#2f4570] text-[#9ec2ff] hover:text-white text-[10.5px]"
                          >
                            <Plus className="w-3 h-3" /> Save to Graph
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderStepIcon = (status: LiveStep['status']) => {
    if (status === 'done') return <CheckCircle2 className="w-3.5 h-3.5 text-[#4ade80] shrink-0" />;
    if (status === 'running') return <Loader2 className="w-3.5 h-3.5 text-[#5aa0ff] animate-spin shrink-0" />;
    if (status === 'error') return <AlertCircle className="w-3.5 h-3.5 text-[#fda4af] shrink-0" />;
    return <Circle className="w-3.5 h-3.5 text-[#495266] shrink-0" />;
  };

  const progressPct = computeProgressPct(liveSteps, liveText.length > 0);

  return (
    <div className="max-w-[1280px] mx-auto px-5 py-4 flex flex-col h-[calc(100vh-48px)]">
      {/* Header strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1f2430] pb-3 shrink-0">
        <div>
          <div className="flex items-center gap-2 text-[10px] uppercase tracking-[0.12em] text-[#7ab3ff] font-semibold">
            <Sparkles className="w-3.5 h-3.5" /> GRAPH-GROUNDED RESEARCH AGENT · OPENALEX + ARXIV + SQLITE CITATION GRAPH
          </div>
          <h1 className="text-[19px] font-semibold text-[#f1f4f9] mt-0.5">
            Conversational Citation Graph, Bridging &amp; Hypothesis Falsification
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          {agyStatus && (
            <button
              onClick={() => onOpenSettings?.()}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border ${
                agyStatus.agy_credits_mode || agyStatus.gemini_api_key_set
                  ? 'bg-[#14233b] border-[#2d4e80] text-[#9ec2ff]'
                  : 'bg-[#261d12] border-[#59411f] text-[#fcd34d]'
              }`}
              title="Antigravity Engine Status & Settings"
            >
              <KeyRound className="w-3 h-3" />
              {agyStatus.agy_credits_mode
                ? 'Antigravity Credits Active (Zero API Key)'
                : agyStatus.gemini_api_key_set
                ? `agy SDK v${agyStatus.sdk_version || '0.1'} · Gemini 4 Active`
                : 'Deterministic Graph Mode'}
            </button>
          )}
          <div className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#12261e] border border-[#1f4d3a] text-[#4ade80]">
            <ShieldCheck className="w-3.5 h-3.5" />{' '}
            {accessEmail && accessEmail !== 'local-dev-loopback'
              ? `Access Verified (${accessEmail})`
              : 'Sandboxed · Zero Shell/FS'}
          </div>
          {messages.length > 0 &&
            (confirmClearChat ? (
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-[#2d151a] border border-[#7f2b36] text-[11px]">
                <span className="text-[#fecdd3]">Clear session?</span>
                <button
                  type="button"
                  onClick={async () => {
                    await api.clearChatHistory();
                    setMessages([]);
                    setConfirmClearChat(false);
                  }}
                  className="px-1.5 py-0.5 rounded bg-[#b91c1c] hover:bg-[#dc2626] text-white font-medium"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearChat(false)}
                  className="px-1.5 py-0.5 rounded bg-[#23262f] text-[#c8cad2] hover:text-white"
                >
                  Cancel
                </button>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClearChat(true)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#1d2027] border border-[#2f3340] text-[#9a9da8] hover:text-[#fda4af] hover:border-[#632a34] transition-colors"
              >
                <Trash2 className="w-3 h-3" /> Clear chat
              </button>
            ))}
        </div>
      </div>

      {/* Mode chips + model & thinking controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 py-2.5 border-b border-[#1a1f2b] shrink-0 text-[11.5px]">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['auto', 'Auto Graph Router'],
              ['bridging', 'Bridging Papers'],
              ['compare', 'Compare A ∩ B'],
              ['falsify', 'Kill-Test Hypothesis'],
              ['scholar', 'Live OpenAlex + arXiv'],
              ['verify', 'Verify Claim'],
              ['iclr', 'Blind Spots'],
            ] as const
          ).map(([id, lbl]) => (
            <button
              key={id}
              onClick={() => setMode(id)}
              className={`px-2.5 py-1.5 rounded-md border text-[12px] transition-colors ${
                mode === id
                  ? 'bg-[#1d3158] border-[#4f95ff] text-white font-semibold shadow-sm'
                  : 'bg-[#161b26] border-[#2e374b] text-[#cfd8e8] hover:text-white hover:border-[#4b5b7d] hover:bg-[#1c2333]'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={model}
            onChange={(e) => setModel(e.target.value as any)}
            aria-label="Antigravity model"
            className="bg-[#161b26] border border-[#323d54] rounded-md px-2.5 py-1.5 text-[11.5px] text-[#edf2fa] font-medium"
          >
            <option value="gemini-4-neon">Gemini 4 Neon (Frontier)</option>
            <option value="gemini-4-carbon">Gemini 4 Carbon (Deep Horizon)</option>
            <option value="gemini-4-hydrogen">Gemini 4 Hydrogen (Fast)</option>
            <option value="claude-opus-5-5">Claude Opus 5.5</option>
            <option value="claude-sonnet-5-5">Claude Sonnet 5.5</option>
          </select>
          <select
            value={thinkingLevel}
            onChange={(e) => setThinkingLevel(e.target.value as any)}
            aria-label="Thinking depth"
            className="bg-[#161b26] border border-[#323d54] rounded-md px-2.5 py-1.5 text-[11.5px] text-[#edf2fa] font-medium"
          >
            <option value="low">Thinking: LOW</option>
            <option value="medium">Thinking: MEDIUM</option>
            <option value="high">Thinking: HIGH</option>
            <option value="xhigh">Thinking: XHIGH</option>
          </select>
          <label className="flex items-center gap-1.5 text-[#cfd8e8] cursor-pointer px-2 py-1 rounded-md bg-[#141923] border border-[#293246]">
            <input
              type="checkbox"
              checked={liveScholar}
              onChange={(e) => setLiveScholar(e.target.checked)}
              className="accent-[#4f95ff]"
            />
            <Globe className="w-3.5 h-3.5 text-[#6aaaff]" />
            <span className="text-[11.5px]">OpenAlex &amp; arXiv</span>
          </label>
        </div>
      </div>

      {/* Messages scroll area */}
      <div className="flex-1 overflow-y-auto py-4 space-y-4">
        {messages.length === 0 && !busy && (
          <div className="max-w-4xl mx-auto py-6 space-y-5">
            <div className="text-center space-y-1.5">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#5aa0ff]/25 to-[#6366f1]/25 border border-[#3a4d7d] mx-auto flex items-center justify-center">
                <Bot className="w-5 h-5 text-[#7ab3ff]" />
              </div>
              <h2 className="text-[16px] font-semibold text-[#eef1f7]">
                Ask anything across your Stacks Citation Graph + Live Global Academic Graph
              </h2>
              <p className="text-[12px] text-[#8b94a6] max-w-xl mx-auto">
                Powered by your <strong>Antigravity Credits</strong> (sandboxed unmodified <code className="text-[#9ec2ff]">agy</code> headless runtime, zero shell/file write permissions) with live step-by-step progress &amp; token streaming across SQLite + live OpenAlex (250M+ works) &amp; arXiv.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {STARTER_PROMPTS.map((sp, i) => (
                <button
                  key={i}
                  onClick={() => sendMessage(sp.prompt, sp.mode as any)}
                  className="text-left p-3 rounded-lg bg-[#12161f] border border-[#242b3c] hover:border-[#4f95ff] transition-colors space-y-1"
                >
                  <div className="text-[10.5px] uppercase tracking-wider font-semibold text-[#7ab3ff]">{sp.label}</div>
                  <div className="text-[12px] text-[#dce2ed] leading-snug">{sp.prompt}</div>
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m) => {
          const savedSteps: LiveStep[] = m.steps || m.evidence?.steps || [];
          return (
            <div key={m.id} className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
              {m.role === 'user' ? (
                <div className="max-w-2xl bg-[#1b2740] border border-[#324a7a] rounded-xl px-4 py-2.5 text-[13px] text-[#f1f4f9] leading-relaxed">
                  {m.content}
                </div>
              ) : (
                <div className="w-full max-w-4xl bg-[#12151e] border border-[#232a3b] rounded-xl p-4 space-y-3">
                  {/* Collapsible Completed Step Timeline */}
                  {savedSteps.length > 0 && (
                    <details className="bg-[#0e121a] border border-[#1f2636] rounded-lg px-3 py-2 text-[11.5px]">
                      <summary className="cursor-pointer text-[#9ec2ff] font-medium flex items-center justify-between gap-2 select-none">
                        <span className="inline-flex items-center gap-1.5">
                          <ListChecks className="w-3.5 h-3.5 text-[#4ade80]" />
                          Completed {savedSteps.filter((s) => s.status === 'done').length} research steps
                        </span>
                        <span className="text-[10.5px] text-[#7c8599] tabular-nums">
                          {formatSec(savedSteps[savedSteps.length - 1]?.elapsed_ms)}
                        </span>
                      </summary>
                      <div className="mt-2 pt-2 border-t border-[#1a202d] space-y-1.5">
                        {savedSteps.map((s) => (
                          <div key={s.id} className="flex items-start justify-between gap-3 text-[11px]">
                            <div className="flex items-start gap-2 min-w-0">
                              <span className="mt-0.5">{renderStepIcon(s.status)}</span>
                              <div className="min-w-0">
                                <span className="text-[#dce2ed] font-medium">{s.title}</span>
                                {s.detail && <span className="text-[#7c8599] ml-1.5">— {s.detail}</span>}
                              </div>
                            </div>
                            <span className="text-[10px] text-[#6d7688] tabular-nums shrink-0">{formatSec(s.elapsed_ms)}</span>
                          </div>
                        ))}
                      </div>
                    </details>
                  )}

                  {/* Executed graph tools ribbon */}
                  {m.tools_used?.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pb-2 border-b border-[#1d2331]">
                      {m.tools_used.map((t: any, idx: number) => (
                        <span
                          key={idx}
                          title={t.summary}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#171d2c] border border-[#2c3752] text-[10.5px] text-[#9ec2ff]"
                        >
                          <Sparkles className="w-2.5 h-2.5" />
                          <strong>{t.label}:</strong> <span className="text-[#aeb8cc]">{t.summary}</span>
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Collapsible Thinking Trace */}
                  {m.thoughts && (
                    <details className="bg-[#0f131b] border border-[#222a3a] rounded-lg px-3 py-2 text-[11.5px]">
                      <summary className="cursor-pointer text-[#8cc0ff] font-medium inline-flex items-center gap-1.5">
                        <Brain className="w-3.5 h-3.5" /> Reasoning Trace
                      </summary>
                      <div className="mt-2 text-[#9aa3b5] whitespace-pre-wrap leading-relaxed font-mono text-[11px]">
                        {m.thoughts}
                      </div>
                    </details>
                  )}

                  {/* Grounded AI / Graph answer (Rich Markdown + KaTeX + 1-click PDF citation pills) */}
                  <RichMarkdown
                    content={m.content}
                    onPreviewCitation={(ref) => setPdfPreview({ kind: ref.kind, value: ref.value })}
                  />

                  {/* Interactive Graph Evidence Cards */}
                  {renderEvidenceCards(m.evidence)}

                  <div className="flex items-center justify-between text-[10px] text-[#6d7688] pt-1">
                    <span>Engine: {m.model_used || 'graph-agent'}</span>
                    <span>Sandboxed · Read-Only Graph Tools</span>
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {/* ================= LIVE STEP-BY-STEP PROGRESS & STREAMING CARD ================= */}
        {busy && (
          <div className="w-full max-w-4xl bg-[#12151e] border border-[#2b3b5c] rounded-xl p-4 space-y-3 shadow-lg">
            {/* Top status bar + progress % + elapsed timer + Stop button */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[12px] font-medium text-[#9ec2ff]">
                <Loader2 className="w-4 h-4 animate-spin text-[#5aa0ff]" />
                <span>
                  {livePhase === 'streaming'
                    ? `Streaming response from ${model}…`
                    : livePhase === 'thinking'
                    ? `${model} (${thinkingLevel.toUpperCase()}) reasoning over evidence…`
                    : 'Running citation-graph & live scholar pipeline…'}
                </span>
              </div>
              <div className="flex items-center gap-2.5 text-[11px]">
                <span className="inline-flex items-center gap-1 text-[#8b94a6] tabular-nums">
                  <Clock className="w-3 h-3" /> {formatSec(liveElapsedMs)}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-[#182236] text-[#8cc0ff] font-mono text-[10.5px] tabular-nums">
                  {progressPct}%
                </span>
                <button
                  type="button"
                  onClick={stopGeneration}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#2a171c] border border-[#5e2431] text-[#fda4af] hover:text-white text-[10.5px]"
                >
                  <Square className="w-2.5 h-2.5 fill-current" /> Stop
                </button>
              </div>
            </div>

            {/* Smooth animated progress bar */}
            <div className="w-full h-1.5 bg-[#1a202e] rounded-full overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-[#4f95ff] via-[#6366f1] to-[#4ade80] transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>

            {/* Live Step Checklist */}
            <div className="bg-[#0d1118] border border-[#1d2434] rounded-lg p-3 space-y-2">
              {liveSteps.map((s) => (
                <div key={s.id} className="flex items-start justify-between gap-3 text-[11.5px]">
                  <div className="flex items-start gap-2 min-w-0">
                    <span className="mt-0.5">{renderStepIcon(s.status)}</span>
                    <div className="min-w-0">
                      <span
                        className={
                          s.status === 'running'
                            ? 'text-white font-medium'
                            : s.status === 'done'
                            ? 'text-[#cfd6e4]'
                            : 'text-[#6d7688]'
                        }
                      >
                        {s.title}
                      </span>
                      {s.detail && (
                        <div className="text-[10.5px] text-[#7f8aa1] mt-0.5 break-words">{s.detail}</div>
                      )}
                    </div>
                  </div>
                  <span className="text-[10.5px] text-[#6d7688] tabular-nums shrink-0">
                    {s.elapsed_ms !== undefined ? formatSec(s.elapsed_ms) : s.status === 'running' ? formatSec(liveElapsedMs) : ''}
                  </span>
                </div>
              ))}
            </div>

            {/* Early executed tools badges */}
            {liveTools.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {liveTools.map((t: any, idx: number) => (
                  <span
                    key={idx}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#171d2c] border border-[#2c3752] text-[10.5px] text-[#9ec2ff]"
                  >
                    <Sparkles className="w-2.5 h-2.5" />
                    <strong>{t.label}:</strong> <span className="text-[#aeb8cc]">{t.summary}</span>
                  </span>
                ))}
              </div>
            )}

            {/* Live streamed reasoning trace if emitted */}
            {liveThoughts && (
              <div className="bg-[#0f131b] border border-[#222a3a] rounded-lg p-2.5 text-[11px] font-mono text-[#9aa3b5] whitespace-pre-wrap max-h-36 overflow-y-auto">
                {liveThoughts}
              </div>
            )}

            {/* Live token-by-token streaming response (Rich Markdown + KaTeX!) */}
            {liveText && (
              <div className="pt-2 border-t border-[#1d2331]">
                <RichMarkdown
                  content={liveText}
                  onPreviewCitation={(ref) => setPdfPreview({ kind: ref.kind, value: ref.value })}
                />
                <span className="inline-block w-1.5 h-3.5 bg-[#5aa0ff] ml-0.5 mt-1 animate-pulse align-middle" />
              </div>
            )}

            {/* Early interactive evidence cards while Gemini 4 Neon is still reasoning! */}
            {renderEvidenceCards(liveEvidence)}
          </div>
        )}

        {err && (
          <div className="max-w-xl bg-[#291418] border border-[#5e242f] rounded-lg px-3.5 py-2 text-[12px] text-[#fda4af]">{err}</div>
        )}
        <div ref={endRef} />
      </div>

      {/* Input composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendMessage();
        }}
        className="pt-3 border-t border-[#1f2430] flex items-center gap-2 shrink-0"
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about citation universes, A ∩ B comparisons, 5-entity bridging papers, hypothesis kill-tests, or live OpenAlex/arXiv…"
          className="flex-1 bg-[#12151e] border border-[#2a3347] rounded-lg px-3.5 py-2.5 text-[13px] text-white focus:outline-none focus:border-[#4f95ff]"
        />
        <button
          type="submit"
          disabled={busy || !input.trim()}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#4f95ff] hover:bg-[#3f85ee] text-white text-[13px] font-medium disabled:opacity-45"
        >
          <Send className="w-4 h-4" /> Ask Graph
        </button>
      </form>

      <PaperPdfPreviewDrawer
        request={pdfPreview}
        onClose={() => setPdfPreview(null)}
        onSaved={onRefreshBootstrap}
      />
    </div>
  );
};
