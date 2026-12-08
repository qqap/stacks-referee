import React, { useEffect, useRef, useState } from 'react';
import { AlertOctagon, CheckCircle2, Flame, Plus, ShieldAlert, Skull, Sparkles, Trash2 } from 'lucide-react';
import { api } from '../api';
import { useAppOverlay } from '../components/AppOverlayContext';
import {
  AnalysisRunState,
  LiveAnalysisProgress,
  applyAnalysisStreamEvent,
  createInitialAnalysisState,
} from '../components/LiveAnalysisProgress';
import { RichMarkdown } from '../components/RichMarkdown';
import { Hypothesis } from '../types';

interface Props {
  onRefreshBootstrap: () => void;
}

const STATUS_STYLE: Record<string, string> = {
  active: 'bg-[#17253d] border-[#2e4c7d] text-[#7ab3ff]',
  sharpened: 'bg-[#2e2314] border-[#594222] text-[#fbbf24]',
  contested: 'bg-[#331a23] border-[#612c3e] text-[#fda4af]',
  killed: 'bg-[#2a1317] border-[#7f1d1d] text-[#f87171]',
  proven: 'bg-[#122b21] border-[#1f5940] text-[#4ade80]',
};

export const HypothesesWorkspace: React.FC<Props> = ({ onRefreshBootstrap }) => {
  const { openInlineCitation, showToast } = useAppOverlay();
  const [hypotheses, setHypotheses] = useState<Hypothesis[]>([]);
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [showCreate, setShowCreate] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  // Create form
  const [title, setTitle] = useState('');
  const [claim, setClaim] = useState('');
  const [falsification, setFalsification] = useState('');
  const [assumptions, setAssumptions] = useState('');
  const [competing, setCompeting] = useState('');

  // Stress-test & Kill-switch state
  const [busyId, setBusyId] = useState<number | null>(null);
  const [stressRuns, setStressRuns] = useState<Record<number, AnalysisRunState>>({});
  const [stressBriefs, setStressBriefs] = useState<Record<number, any>>({});
  const [killingId, setKillingId] = useState<number | null>(null);
  const [killReasonInput, setKillReasonInput] = useState('');
  const stressControllers = useRef<Record<number, AbortController>>({});

  // Standalone Claim Re-Reader
  const [passage, setPassage] = useState('');
  const [claimCheck, setClaimCheck] = useState<any | null>(null);
  const [claimRun, setClaimRun] = useState<AnalysisRunState | null>(null);
  const claimCtrl = useRef<AbortController | null>(null);
  const claimBusy = claimRun?.status === 'running';

  useEffect(() => {
    return () => {
      Object.values(stressControllers.current).forEach((c) => c.abort());
      claimCtrl.current?.abort();
    };
  }, []);

  const load = async () => {
    const data = await api.listHypotheses();
    setHypotheses(data);
  };

  useEffect(() => {
    load();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !claim.trim() || !falsification.trim()) return;
    await api.createHypothesis({
      title: title.trim(),
      claim: claim.trim(),
      falsification_criterion: falsification.trim(),
      assumptions: assumptions
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      competing_explanations: competing.trim(),
    });
    setTitle('');
    setClaim('');
    setFalsification('');
    setAssumptions('');
    setCompeting('');
    setShowCreate(false);
    await load();
    onRefreshBootstrap();
  };

  const cancelStressTest = (id: number) => {
    stressControllers.current[id]?.abort();
    delete stressControllers.current[id];
    setBusyId((cur) => (cur === id ? null : cur));
    setStressRuns((p) => {
      const cur = p[id];
      return cur ? { ...p, [id]: { ...cur, status: 'cancelled', phase: 'cancelled', elapsedMs: Date.now() - cur.startedAt } } : p;
    });
  };

  const handleStressTest = async (id: number) => {
    stressControllers.current[id]?.abort();
    const ctrl = new AbortController();
    stressControllers.current[id] = ctrl;
    setBusyId(id);
    setStressRuns((p) => ({
      ...p,
      [id]: createInitialAnalysisState([
        { id: 'corpus', title: 'Scan corpus for counter-evidence & scoop risk', status: 'running' },
        { id: 'llm', title: 'Synthesize falsification verdict', status: 'pending' },
      ]),
    }));
    try {
      await api.streamStressTestHypothesis(
        id,
        (ev) => {
          setStressRuns((p) => (p[id] ? { ...p, [id]: applyAnalysisStreamEvent(p[id], ev) } : p));
          if (ev.type === 'done' && ev.result) {
            setStressBriefs((p) => ({ ...p, [id]: ev.result }));
            load();
          }
        },
        ctrl.signal
      );
    } catch (e: any) {
      if (e?.name === 'AbortError' || ctrl.signal.aborted) return;
      setStressRuns((p) =>
        p[id] ? { ...p, [id]: { ...p[id], status: 'error', phase: 'error', error: e?.message || 'Stress test failed', elapsedMs: Date.now() - p[id].startedAt } } : p
      );
    } finally {
      if (stressControllers.current[id] === ctrl) delete stressControllers.current[id];
      setBusyId((cur) => (cur === id ? null : cur));
    }
  };

  const handleKill = async (id: number) => {
    if (!killReasonInput.trim()) return;
    const prev = hypotheses.find((x) => x.id === id);
    const prevStatus = prev?.status || 'active';
    const prevConf = prev?.confidence ?? 0.5;
    await api.updateHypothesis(id, {
      status: 'killed',
      kill_reason: killReasonInput.trim(),
      confidence: 0.05,
    });
    setKillingId(null);
    setKillReasonInput('');
    await load();
    onRefreshBootstrap();
    showToast({
      message: `Killed hypothesis ${prev?.code || `#${id}`}`,
      tone: 'warning',
      undoLabel: 'Restore',
      onUndo: async () => {
        await api.updateHypothesis(id, { status: prevStatus, kill_reason: '', confidence: prevConf });
        await load();
        onRefreshBootstrap();
      },
    });
  };

  const handleStatusChange = async (id: number, status: string) => {
    await api.updateHypothesis(id, { status });
    await load();
    onRefreshBootstrap();
  };

  const cancelVerifyPassage = () => {
    claimCtrl.current?.abort();
    claimCtrl.current = null;
    setClaimRun((p) => (p ? { ...p, status: 'cancelled', phase: 'cancelled', elapsedMs: Date.now() - p.startedAt } : null));
  };

  const handleVerifyPassage = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!passage.trim()) return;
    claimCtrl.current?.abort();
    const ctrl = new AbortController();
    claimCtrl.current = ctrl;
    setClaimRun(
      createInitialAnalysisState([
        { id: 'corpus', title: 'Scan held corpus & citation passages (FTS5)', status: 'running' },
        { id: 'llm', title: 'Verify claim against held copies', status: 'pending' },
      ])
    );
    try {
      await api.streamVerifyClaim(
        { passage: passage.trim() },
        (ev) => {
          setClaimRun((p) => (p ? applyAnalysisStreamEvent(p, ev) : p));
          if (ev.type === 'done' && ev.result) {
            setClaimCheck(ev.result);
          }
        },
        ctrl.signal
      );
    } catch (err: any) {
      if (err?.name === 'AbortError' || ctrl.signal.aborted) return;
      setClaimRun((p) =>
        p ? { ...p, status: 'error', phase: 'error', error: err?.message || 'Verification failed', elapsedMs: Date.now() - p.startedAt } : null
      );
    } finally {
      if (claimCtrl.current === ctrl) claimCtrl.current = null;
    }
  };

  const shown = hypotheses.filter((h) => filterStatus === 'all' || h.status === filterStatus);
  const killedCount = hypotheses.filter((h) => h.status === 'killed').length;

  return (
    <div className="max-w-[1400px] mx-auto px-5 py-5 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#1f2430] pb-4">
        <div>
          <div className="text-[10px] uppercase tracking-[0.12em] text-[#d96b52] font-semibold">
            RAPID HYPOTHESIS REJECTION ENGINE
          </div>
          <h1 className="text-[22px] font-semibold text-[#f1f4f9] mt-0.5">
            Hypothesis Falsification Lab & Kill-Switch Archive
          </h1>
          <p className="text-[12px] text-[#8b94a6] mt-0.5 max-w-3xl">
            Morozov's core research discipline: stress-test and reject weak or already-refuted hypotheses early via full-text corpus audits before committing major time or compute.
          </p>
        </div>
        <button
          onClick={() => setShowCreate((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[#4f95ff] hover:bg-[#3e85f0] text-white text-[12px] font-medium"
        >
          <Plus className="w-4 h-4" /> New Falsifiable Hypothesis
        </button>
      </div>

      {/* Filter pills & telemetry */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
          {[
            ['all', `All (${hypotheses.length})`],
            ['active', 'Active'],
            ['sharpened', 'Sharpened'],
            ['contested', 'Contested'],
            ['killed', `Killed / Rejected (${killedCount})`],
            ['proven', 'Corroborated'],
          ].map(([val, lbl]) => (
            <button
              key={val}
              onClick={() => setFilterStatus(val)}
              className={`px-2.5 py-1 rounded border ${
                filterStatus === val ? 'bg-[#1f293d] border-[#4f95ff] text-white' : 'bg-[#12151d] border-[#232938] text-[#8b94a6] hover:text-white'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
        <div className="text-[11.5px] text-[#8b94a6]">
          <strong className="text-[#f87171]">{killedCount}</strong> hypotheses killed fast · zero wasted pretraining runs
        </div>
      </div>

      {/* Create Hypothesis Form */}
      {showCreate && (
        <form onSubmit={handleCreate} className="bg-[#12161f] border border-[#2a3348] rounded-lg p-4 space-y-3">
          <div className="text-[13px] font-semibold text-[#eef1f7]">Define a Falsifiable ML Hypothesis</div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Short hypothesis title…"
              className="bg-[#0d1016] border border-[#283042] rounded px-3 py-1.5 text-[12px] text-white"
              required
            />
            <input
              value={competing}
              onChange={(e) => setCompeting(e.target.value)}
              placeholder="Competing / simpler explanation that could explain the same gains…"
              className="bg-[#0d1016] border border-[#283042] rounded px-3 py-1.5 text-[12px] text-white"
            />
          </div>
          <textarea
            rows={2}
            value={claim}
            onChange={(e) => setClaim(e.target.value)}
            placeholder="Precise empirical or theoretical claim…"
            className="w-full bg-[#0d1016] border border-[#283042] rounded px-3 py-1.5 text-[12px] text-white"
            required
          />
          <textarea
            rows={2}
            value={falsification}
            onChange={(e) => setFalsification(e.target.value)}
            placeholder="EXPLICIT KILL CRITERION: What exact proof, negative result, or ablation immediately kills this hypothesis?"
            className="w-full bg-[#0d1016] border border-[#4a262c] rounded px-3 py-1.5 text-[12px] text-white"
            required
          />
          <textarea
            rows={2}
            value={assumptions}
            onChange={(e) => setAssumptions(e.target.value)}
            placeholder="Hidden assumptions (one per line)…"
            className="w-full bg-[#0d1016] border border-[#283042] rounded px-3 py-1.5 text-[12px] text-white"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowCreate(false)} className="px-3 py-1.5 text-[12px] text-[#8b94a6]">
              Cancel
            </button>
            <button type="submit" className="px-4 py-1.5 rounded bg-[#4f95ff] text-white text-[12px] font-medium">
              Add Hypothesis
            </button>
          </div>
        </form>
      )}

      {/* Hypothesis Cards */}
      <div className="space-y-4">
        {shown.map((h) => {
          const brief = stressBriefs[h.id];
          const isKilled = h.status === 'killed';
          return (
            <div
              key={h.id}
              className={`bg-[#11141c] border rounded-lg p-4 space-y-3 ${
                isKilled ? 'border-[#542228] bg-[#131014]' : 'border-[#242b3a]'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1 max-w-3xl">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[12px] font-bold text-[#9ec2ff] bg-[#192338] px-2 py-0.5 rounded">
                      {h.code}
                    </span>
                    <span className={`px-2 py-0.5 rounded border text-[10.5px] font-semibold uppercase ${STATUS_STYLE[h.status] || ''}`}>
                      {h.status}
                    </span>
                    <span className="text-[11px] text-[#7c8599] tabular-nums">
                      Confidence: <strong className="text-[#dce2ed]">{Math.round(h.confidence * 100)}%</strong>
                    </span>
                    {h.linked_draft_section && (
                      <span className="text-[11px] text-[#8b94a6]">· Draft: {h.linked_draft_section}</span>
                    )}
                  </div>
                  <h2 className={`text-[16px] font-semibold ${isKilled ? 'line-through text-[#a38b90]' : 'text-[#f1f4f9]'}`}>
                    {h.title}
                  </h2>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    onClick={() => handleStressTest(h.id)}
                    disabled={busyId === h.id}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#1d2740] border border-[#344d82] text-[#8cc0ff] hover:bg-[#243254] text-[11.5px] font-medium disabled:opacity-50"
                  >
                    <Flame className="w-3.5 h-3.5 text-[#f97316]" />
                    {busyId === h.id ? 'Scanning corpus…' : 'Corpus Falsification Stress-Test'}
                  </button>
                  {!isKilled && (
                    <button
                      onClick={() => setKillingId(killingId === h.id ? null : h.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#2d151a] border border-[#612832] text-[#fda4af] hover:bg-[#3d1c23] text-[11.5px]"
                    >
                      <Skull className="w-3.5 h-3.5" /> Kill / Reject
                    </button>
                  )}
                  <select
                    value={h.status}
                    onChange={(e) => handleStatusChange(h.id, e.target.value)}
                    aria-label={`Status for ${h.code}`}
                    className="bg-[#1d2027] border border-[#323642] rounded px-2 py-1.5 text-[11px] text-[#d6d8e0]"
                  >
                    <option value="active">active</option>
                    <option value="sharpened">sharpened</option>
                    <option value="contested">contested</option>
                    <option value="proven">proven</option>
                    <option value="killed">killed</option>
                  </select>
                  <span className="w-px h-5 bg-[#2e323d] mx-0.5" />
                  {confirmDeleteId === h.id ? (
                    <span className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#2d151a] border border-[#7f2b36] text-[11px]">
                      <span className="text-[#fecdd3]">Delete {h.code}?</span>
                      <button
                        type="button"
                        onClick={async () => {
                          await api.deleteHypothesis(h.id);
                          setConfirmDeleteId(null);
                          load();
                          onRefreshBootstrap();
                          showToast({ message: `Deleted hypothesis ${h.code}`, tone: 'info' });
                        }}
                        className="px-1.5 py-0.5 rounded bg-[#b91c1c] hover:bg-[#dc2626] text-white font-medium"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-1.5 py-0.5 rounded bg-[#23262f] text-[#c8cad2] hover:text-white"
                      >
                        Cancel
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(h.id)}
                      title={`Delete hypothesis ${h.code}`}
                      className="inline-flex items-center gap-1 px-2 py-1.5 rounded border border-transparent hover:border-[#5e2730] hover:bg-[#261519] text-[11px] text-[#848894] hover:text-[#fda4af] transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete {h.code}</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-[12px]">
                <div className="bg-[#151923] border border-[#222836] rounded p-3 space-y-1.5">
                  <div className="text-[10.5px] uppercase tracking-wider text-[#7c8599] font-semibold">Core Claim</div>
                  <p className="text-[#dce2ed] leading-relaxed">{h.claim}</p>
                  {h.assumptions.length > 0 && (
                    <div className="pt-1.5">
                      <div className="text-[10px] uppercase tracking-wider text-[#7c8599]">Key Assumptions</div>
                      <ul className="list-disc pl-4 text-[11.5px] text-[#aeb6c7] space-y-0.5 mt-0.5">
                        {h.assumptions.map((a, i) => <li key={i}>{a}</li>)}
                      </ul>
                    </div>
                  )}
                </div>

                <div className="bg-[#171419] border border-[#3a252a] rounded p-3 space-y-1.5">
                  <div className="text-[10.5px] uppercase tracking-wider text-[#fda4af] font-semibold">
                    Falsification / Kill Criterion
                  </div>
                  <p className="text-[#e2cfd3] leading-relaxed">{h.falsification_criterion}</p>
                  {h.competing_explanations && (
                    <div className="text-[11.5px] text-[#b49ea3] pt-1">
                      <strong>Competing explanation:</strong> {h.competing_explanations}
                    </div>
                  )}
                </div>
              </div>

              {/* Kill-Switch Reason Banner */}
              {isKilled && h.kill_reason && (
                <div className="bg-[#241115] border border-[#6e242e] rounded-md p-3 text-[12px] text-[#fecdd3] flex items-start gap-2.5">
                  <AlertOctagon className="w-4 h-4 text-[#f87171] shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-[#fca5a5] text-[11px] uppercase tracking-wider">Post-Mortem Kill Log</div>
                    <p className="mt-0.5 leading-relaxed">{h.kill_reason}</p>
                  </div>
                </div>
              )}

              {killingId === h.id && (
                <div className="bg-[#211216] border border-[#6e242e] rounded-md p-3 flex flex-wrap gap-2 items-center">
                  <input
                    value={killReasonInput}
                    onChange={(e) => setKillReasonInput(e.target.value)}
                    placeholder="Document exact theorem/paper/ablation killing this hypothesis so you never re-test it…"
                    className="flex-1 min-w-[260px] bg-[#0e0b0d] border border-[#52242c] rounded px-3 py-1.5 text-[12px] text-white"
                  />
                  <button
                    onClick={() => handleKill(h.id)}
                    className="px-3 py-1.5 rounded bg-[#dc2626] text-white text-[12px] font-medium"
                  >
                    Confirm Kill
                  </button>
                </div>
              )}

              {/* Evidence Triad: Supporting | Contradicting (Killers) | Scoop Risk */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[11.5px]">
                <div className="bg-[#11171a] border border-[#1f3632] rounded p-2.5 space-y-1.5">
                  <div className="text-[10.5px] uppercase tracking-wider text-[#4ade80] font-semibold flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Supporting ({h.supporting_evidence.length})
                  </div>
                  {h.supporting_evidence.map((ev: any, i: number) => (
                    <div key={i} className="text-[#c7cedc] leading-snug">
                      <strong className="text-[#eef1f7]">{ev.title || ev.bib_key}</strong>
                      {ev.year ? ` (${ev.year})` : ''}: <span className="text-[#9aa3b5]">{ev.note}</span>
                    </div>
                  ))}
                  {h.supporting_evidence.length === 0 && <div className="text-[#5c6577] italic">Run stress-test to populate</div>}
                </div>

                <div className="bg-[#181216] border border-[#42222c] rounded p-2.5 space-y-1.5">
                  <div className="text-[10.5px] uppercase tracking-wider text-[#fda4af] font-semibold flex items-center gap-1">
                    <ShieldAlert className="w-3.5 h-3.5" /> Contradicting / Killers ({h.contradicting_evidence.length})
                  </div>
                  {h.contradicting_evidence.map((ev: any, i: number) => (
                    <div key={i} className="text-[#e2cfd3] leading-snug">
                      <strong className="text-[#fecdd3]">{ev.title || ev.bib_key}</strong>
                      {ev.year ? ` (${ev.year})` : ''}: <span className="text-[#c2a4aa]">{ev.note}</span>
                    </div>
                  ))}
                  {h.contradicting_evidence.length === 0 && <div className="text-[#5c6577] italic">None detected yet</div>}
                </div>

                <div className="bg-[#171612] border border-[#40361e] rounded p-2.5 space-y-1.5">
                  <div className="text-[10.5px] uppercase tracking-wider text-[#fbbf24] font-semibold">
                    Prior-Art / Scoop Risk ({h.scoop_risk.length})
                  </div>
                  {h.scoop_risk.map((ev: any, i: number) => (
                    <div key={i} className="text-[#e5dcc5] leading-snug">
                      <strong className="text-[#fde68a]">{ev.title || ev.bib_key}</strong>: <span className="text-[#c7bca0]">{ev.risk || ev.note}</span>
                    </div>
                  ))}
                  {h.scoop_risk.length === 0 && <div className="text-[#5c6577] italic">Low immediate overlap</div>}
                </div>
              </div>

              {stressRuns[h.id] && (stressRuns[h.id].status === 'running' || stressRuns[h.id].status === 'error' || stressRuns[h.id].status === 'cancelled') && (
                <LiveAnalysisProgress
                  state={stressRuns[h.id]}
                  title={`Corpus Falsification Audit · ${h.code}`}
                  onCancel={() => cancelStressTest(h.id)}
                  onRetry={() => handleStressTest(h.id)}
                />
              )}

              {(brief || stressRuns[h.id]?.streamText) && (
                <div className="bg-[#131826] border border-[#2f406b] rounded-lg p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-[11px] text-[#9ec2ff] border-b border-[#222d4a] pb-1.5">
                    <span className="font-semibold">Live Stress-Test Verdict</span>
                    <span className="text-[#7c88a1] font-mono">{brief?.model_used || (busyId === h.id ? 'streaming…' : '')}</span>
                  </div>
                  <RichMarkdown
                    content={
                      busyId === h.id && stressRuns[h.id]?.streamText
                        ? stressRuns[h.id].streamText
                        : brief?.stress_brief_markdown || stressRuns[h.id]?.streamText || ''
                    }
                    compact
                    onPreviewCitation={openInlineCitation}
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Standalone Morozov Claim Re-Reader ("Re-read any claim across the corpus") */}
      <div className="bg-[#12151d] border border-[#262f42] rounded-lg p-4 space-y-3">
        <div>
          <h3 className="text-[14px] font-semibold text-[#eef1f7]">Re-read & Verify Any Claim Across Held Papers</h3>
          <p className="text-[11.5px] text-[#8b94a6]">
            Paste any claim from a draft, Related Work paragraph, or reviewer rebuttal — Stacks locates ground-truth passages, checks numbers and `\cite` keys, and flags overclaiming or counter-evidence.
          </p>
        </div>
        <form onSubmit={handleVerifyPassage} className="space-y-2">
          <textarea
            rows={2}
            value={passage}
            onChange={(e) => setPassage(e.target.value)}
            placeholder='e.g. "Step-level PRMs always strictly dominate rule-based outcome RL at scale (\cite{lightman2024prm})."'
            className="w-full bg-[#0d1016] border border-[#283042] rounded p-2.5 text-[12px] text-white"
          />
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={claimBusy || !passage.trim()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-[#4f95ff] text-white text-[12px] font-medium disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {claimBusy ? 'Verifying…' : 'Verify Claim'}
            </button>
          </div>
        </form>
        {claimRun && (claimRun.status === 'running' || claimRun.status === 'error' || claimRun.status === 'cancelled') && (
          <LiveAnalysisProgress
            state={claimRun}
            title="Claim Re-Reader Verification"
            onCancel={cancelVerifyPassage}
            onRetry={() => handleVerifyPassage()}
          />
        )}
        {(claimCheck || claimRun?.streamText) && (
          <div className="bg-[#0d111a] border border-[#2a344a] rounded-lg p-3.5 space-y-2">
            {claimCheck && (
              <div className="flex items-center justify-between text-[11px] border-b border-[#1f2637] pb-1.5">
                <span className="font-semibold uppercase text-[#93c5fd]">
                  {claimCheck.verdict.replace(/_/g, ' ')} · {Math.round(claimCheck.confidence * 100)}% confidence
                </span>
                <span className="font-mono text-[#7c88a1]">{claimCheck.model_used}</span>
              </div>
            )}
            <RichMarkdown
              content={claimBusy && claimRun?.streamText ? claimRun.streamText : claimCheck?.analysis_markdown || claimRun?.streamText || ''}
              compact
              onPreviewCitation={openInlineCitation}
            />
          </div>
        )}
      </div>
    </div>
  );
};
