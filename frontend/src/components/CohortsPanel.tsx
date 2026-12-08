import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, FileText, Plus, Sparkles } from 'lucide-react';
import { api } from '../api';
import { useAppOverlay } from './AppOverlayContext';
import {
  AnalysisRunState,
  LiveAnalysisProgress,
  applyAnalysisStreamEvent,
  createInitialAnalysisState,
} from './LiveAnalysisProgress';
import { RichMarkdown } from './RichMarkdown';
import { SchoolSummary, ThinkerSummary } from '../types';

interface Props {
  sourceThinkerId: number;
  sourceThinkerName: string;
  cohorts: any[];
  schools: SchoolSummary[];
  thinkers: ThinkerSummary[];
  onRefresh: () => void;
  onOpenLedger: (targetThinkerId: number, targetName: string) => void;
}

export const CohortsPanel: React.FC<Props> = ({
  sourceThinkerId,
  sourceThinkerName,
  cohorts,
  schools,
  onRefresh,
  onOpenLedger,
}) => {
  const { openInlineCitation } = useAppOverlay();
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [showPlan, setShowPlan] = useState(false);
  const [showMemo, setShowMemo] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newPhrase, setNewPhrase] = useState('');
  const [newSchoolId, setNewSchoolId] = useState<number>(schools[0]?.id || 1);
  const [busyMemberId, setBusyMemberId] = useState<number | null>(null);
  const [dossierRun, setDossierRun] = useState<AnalysisRunState | null>(null);
  const [openDossier, setOpenDossier] = useState<{ memberId?: number; name: string; markdown: string; modelUsed?: string } | null>(null);
  const dossierCtrl = useRef<AbortController | null>(null);

  useEffect(() => () => dossierCtrl.current?.abort(), []);

  const cohort = cohorts[selectedIdx] || cohorts[0] || null;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !newPhrase.trim()) return;
    await api.createCohort({
      source_thinker_id: sourceThinkerId,
      school_id: newSchoolId,
      title: newTitle.trim(),
      phrase: newPhrase.trim(),
    });
    setNewTitle('');
    setNewPhrase('');
    setShowCreate(false);
    onRefresh();
  };

  const patchMember = async (memberId: number, patch: any) => {
    if (!cohort) return;
    await api.patchCohortMember(cohort.id, memberId, patch);
    onRefresh();
  };

  const cancelDossier = () => {
    dossierCtrl.current?.abort();
    dossierCtrl.current = null;
    setBusyMemberId(null);
    setDossierRun((prev) =>
      prev ? { ...prev, status: 'cancelled', phase: 'cancelled', elapsedMs: Date.now() - prev.startedAt } : null
    );
  };

  const runDossier = async (memberId: number, name: string) => {
    if (!cohort) return;
    dossierCtrl.current?.abort();
    const ctrl = new AbortController();
    dossierCtrl.current = ctrl;
    setBusyMemberId(memberId);
    setOpenDossier({ memberId, name, markdown: '' });
    setDossierRun(
      createInitialAnalysisState([
        { id: 'context', title: 'Compile cohort citation ledger & lenses', status: 'running' },
        { id: 'llm', title: `Synthesize pair dossier · ${name}`, status: 'pending' },
      ])
    );
    try {
      await api.streamCohortDossier(
        cohort.id,
        memberId,
        (ev) => {
          setDossierRun((prev) => (prev ? applyAnalysisStreamEvent(prev, ev) : prev));
          if (ev.type === 'text_delta' && ev.delta) {
            setOpenDossier((prev) => (prev ? { ...prev, markdown: prev.markdown + String(ev.delta) } : prev));
          } else if (ev.type === 'done') {
            setOpenDossier({
              memberId,
              name,
              markdown: ev.dossier_markdown || ev.memo?.content_markdown || '',
              modelUsed: ev.model_used,
            });
            onRefresh();
          }
        },
        ctrl.signal
      );
    } catch (e: any) {
      if (e?.name === 'AbortError' || ctrl.signal.aborted) return;
      setDossierRun((prev) =>
        prev
          ? { ...prev, status: 'error', phase: 'error', error: e?.message || 'Failed to synthesize dossier', elapsedMs: Date.now() - prev.startedAt }
          : null
      );
    } finally {
      if (dossierCtrl.current === ctrl) dossierCtrl.current = null;
      setBusyMemberId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[#8b94a6]">
        <p className="max-w-4xl leading-relaxed">
          A cohort is a school, paradigm, or debate named by a phrase tested against <strong className="text-[#dce2ed]">{sourceThinkerName}</strong>: a plan, the members of that school, every member checked against the citation ledger — engaged or never cited — then one dossier per engaged member, and one synthesis memo across.
        </p>
        <button
          onClick={() => setShowCreate((v) => !v)}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#1b2232] border border-[#2f3b54] text-[#9ec2ff] hover:bg-[#232c42] text-[11.5px]"
        >
          <Plus className="w-3.5 h-3.5" /> New Cohort Test
        </button>
      </div>

      {showCreate && (
        <form onSubmit={handleCreate} className="bg-[#141821] border border-[#2a3245] rounded-lg p-3.5 grid grid-cols-1 md:grid-cols-4 gap-3">
          <input
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="Cohort hypothesis title (e.g. Dao adopts Delta-Rule without...)"
            className="md:col-span-2 bg-[#0f1218] border border-[#2a3140] rounded px-2.5 py-1.5 text-[12px] text-white"
          />
          <input
            value={newPhrase}
            onChange={(e) => setNewPhrase(e.target.value)}
            placeholder="Debate phrase (e.g. Dao & Expressivity Theory)"
            className="bg-[#0f1218] border border-[#2a3140] rounded px-2.5 py-1.5 text-[12px] text-white"
          />
          <div className="flex gap-2">
            <select
              value={newSchoolId}
              onChange={(e) => setNewSchoolId(Number(e.target.value))}
              className="flex-1 bg-[#0f1218] border border-[#2a3140] rounded px-2 py-1.5 text-[12px] text-[#dce2ed]"
            >
              {schools.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
            <button type="submit" className="px-3 py-1.5 rounded bg-[#4f95ff] text-white font-medium text-[12px]">
              Create
            </button>
          </div>
        </form>
      )}

      {cohorts.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {cohorts.map((c, idx) => (
            <button
              key={c.id}
              onClick={() => setSelectedIdx(idx)}
              className={`px-3 py-1 rounded text-[11.5px] border ${
                idx === selectedIdx
                  ? 'bg-[#1c2333] border-[#4f95ff] text-white'
                  : 'bg-[#13161d] border-[#242a38] text-[#8b94a6] hover:text-white'
              }`}
            >
              {c.phrase}
            </button>
          ))}
        </div>
      )}

      {!cohort ? (
        <div className="bg-[#11141a] border border-[#232834] rounded-lg p-6 text-center text-[#7c8599]">
          No cohorts configured for {sourceThinkerName} yet. Click <strong>New Cohort Test</strong> above to test any ML paradigm against their citation ledger.
        </div>
      ) : (
        <div className="space-y-3">
          {/* Header card matching media_12.jpg */}
          <div>
            <h3 className="text-[16px] font-semibold text-[#f1f4f9]">{cohort.title}</h3>
            <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-[#8b94a6] mt-1">
              <span>{cohort.phrase}</span>
              <span className="px-1.5 py-0.5 rounded bg-[#182825] border border-[#234d44] text-[#4ade80] text-[10.5px]">
                {cohort.status}
              </span>
              <span>· {cohort.engaged_count} of {cohort.active_total} active members engaged · {cohort.never_cited_count} never cited</span>
              {cohort.school_name && (
                <span>
                  · School on the Referee: <span className="text-[#7ab3ff] underline">{cohort.school_name}</span>
                </span>
              )}
            </div>
          </div>

          {/* Collapsible Cohort Memo & Plan */}
          {cohort.cohort_memo_markdown && (
            <div className="bg-[#131720] border border-[#242b3a] rounded-md">
              <button
                onClick={() => setShowMemo((v) => !v)}
                className="w-full flex items-center gap-2 px-3.5 py-2 text-left text-[12px] font-medium text-[#dce2ed]"
              >
                {showMemo ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                Cohort Synthesis Memo (Related Work ready)
              </button>
              {showMemo && (
                <div className="px-4 pb-3 border-t border-[#1e2330] pt-2.5">
                  <RichMarkdown content={cohort.cohort_memo_markdown} compact />
                </div>
              )}
            </div>
          )}

          <div className="bg-[#131720] border border-[#242b3a] rounded-md">
            <button
              onClick={() => setShowPlan((v) => !v)}
              className="w-full flex items-center gap-2 px-3.5 py-2 text-left text-[12px] font-medium text-[#dce2ed]"
            >
              {showPlan ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
              The plan · audit protocol
            </button>
            {showPlan && (
              <div className="px-4 pb-3 border-t border-[#1e2330] pt-2.5">
                <RichMarkdown content={cohort.plan_markdown} compact />
              </div>
            )}
          </div>

          {/* Cohort Member Verification Matrix (exact media_12.jpg table!) */}
          <div className="bg-[#11141a] border border-[#232834] rounded-lg overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#232834] text-[10.5px] uppercase tracking-wider text-[#7c8599] bg-[#141821]">
                  <th className="py-2 px-3">Member</th>
                  <th className="py-2 px-2">Circle</th>
                  <th className="py-2 px-3">Referee</th>
                  <th className="py-2 px-2 text-right">Refs</th>
                  <th className="py-2 px-2 text-right">Events</th>
                  <th className="py-2 px-2 text-right">Texts</th>
                  <th className="py-2 px-2">Years</th>
                  <th className="py-2 px-2">Lenses</th>
                  <th className="py-2 px-2">Executor</th>
                  <th className="py-2 px-3">Pair Dossier</th>
                  <th className="py-2 px-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1c212c] text-[12px]">
                {cohort.members.map((m: any) => (
                  <tr key={m.id} className={m.struck ? 'opacity-45 bg-[#0f1116]' : 'hover:bg-[#151a24]'}>
                    <td className="py-2.5 px-3 font-medium">
                      <button
                        onClick={() => onOpenLedger(m.member_thinker_id, m.name)}
                        className={`text-left hover:text-[#7ab3ff] ${m.struck ? 'line-through text-[#7c8599]' : 'text-[#eef1f7] underline decoration-[#313b4f] underline-offset-2'}`}
                      >
                        {m.name}
                      </button>
                    </td>
                    <td className="py-2.5 px-2 text-[11px] text-[#9aa3b5]">{m.circle}</td>
                    <td className="py-2.5 px-3 max-w-[230px]">
                      <span
                        className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-medium ${
                          m.referee_status.includes('outside')
                            ? 'bg-[#20242e] text-[#8b94a6]'
                            : 'bg-[#1a2742] text-[#7ab3ff] border border-[#2a4270]'
                        }`}
                      >
                        {m.referee_status}
                      </span>
                      <div className="text-[10.5px] text-[#6d7688] mt-1 line-clamp-2">
                        {m.works_harvested} works · {m.citations_harvested.toLocaleString()} cit. · {m.bio}
                      </div>
                    </td>
                    <td className={`py-2.5 px-2 text-right tabular-nums ${m.struck ? 'line-through' : 'text-[#dce2ed]'}`}>{m.refs}</td>
                    <td className={`py-2.5 px-2 text-right tabular-nums font-semibold ${m.struck ? 'line-through' : 'text-[#eef1f7]'}`}>{m.events}</td>
                    <td className={`py-2.5 px-2 text-right tabular-nums ${m.struck ? 'line-through' : 'text-[#b4bccb]'}`}>{m.texts}</td>
                    <td className="py-2.5 px-2 text-[11px] text-[#8b94a6] tabular-nums whitespace-nowrap">{m.years}</td>
                    <td className="py-2.5 px-2">
                      <div className="flex items-center gap-2 text-[10.5px] text-[#9aa3b5]">
                        <label className="flex items-center gap-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={m.lens_accuracy}
                            onChange={(e) => patchMember(m.id, { lens_accuracy: e.target.checked })}
                            className="accent-[#4f95ff]"
                          />
                          acc
                        </label>
                        <label className="flex items-center gap-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={m.lens_baselines}
                            onChange={(e) => patchMember(m.id, { lens_baselines: e.target.checked })}
                            className="accent-[#4f95ff]"
                          />
                          base
                        </label>
                      </div>
                    </td>
                    <td className="py-2.5 px-2">
                      <select
                        value={m.executor}
                        onChange={(e) => patchMember(m.id, { executor: e.target.value })}
                        className="bg-[#181d27] border border-[#2a3244] rounded px-1.5 py-0.5 text-[11px] text-[#c7cedc]"
                      >
                        <option value="memo lane">memo lane</option>
                        <option value="the-analyst">the-analyst</option>
                      </select>
                    </td>
                    <td className="py-2.5 px-3 text-[11px]">
                      {m.dossier_status === 'done' ? (
                        <div className="space-y-1">
                          <div className="text-[#4ade80] font-medium">done</div>
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => setOpenDossier({ name: m.name, markdown: m.dossier_markdown || 'Dossier synthesized.' })}
                              className="text-[#7ab3ff] hover:underline inline-flex items-center gap-0.5"
                            >
                              <FileText className="w-3 h-3" /> Full report
                            </button>
                            <button
                              onClick={() => runDossier(m.id, m.name)}
                              disabled={busyMemberId === m.id}
                              className="text-[#8b94a6] hover:text-white"
                            >
                              again
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          onClick={() => runDossier(m.id, m.name)}
                          disabled={busyMemberId === m.id || m.struck}
                          className="inline-flex items-center gap-1 text-[#9aa3b5] hover:text-[#7ab3ff] disabled:opacity-40"
                        >
                          <Sparkles className="w-3 h-3" />
                          {busyMemberId === m.id ? 'running…' : 'run dossier'}
                        </button>
                      )}
                    </td>
                    <td className="py-2.5 px-2 text-right">
                      <button
                        onClick={() => patchMember(m.id, { struck: !m.struck })}
                        className="px-2 py-0.5 rounded border border-[#2d3444] bg-[#181c26] hover:bg-[#232938] text-[11px] text-[#c7cedc]"
                      >
                        {m.struck ? 'keep' : 'strike'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {openDossier && (
            <div className="bg-[#141824] border border-[#344061] rounded-lg p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="font-semibold text-[#eef1f7] text-[13px]">
                  Cohort Pair Dossier: {sourceThinkerName} ↔ {openDossier.name}
                  {openDossier.modelUsed && (
                    <span className="ml-2 text-[10.5px] font-mono font-normal text-[#7c88a1]">{openDossier.modelUsed}</span>
                  )}
                </div>
                <button
                  onClick={() => {
                    cancelDossier();
                    setOpenDossier(null);
                  }}
                  className="text-[11px] text-[#8b94a6] hover:text-white"
                >
                  Close
                </button>
              </div>
              {dossierRun && (dossierRun.status === 'running' || dossierRun.status === 'error' || dossierRun.status === 'cancelled') && (
                <LiveAnalysisProgress
                  state={dossierRun}
                  title={`Pair Dossier · ${openDossier.name}`}
                  compact
                  onCancel={cancelDossier}
                  onRetry={openDossier.memberId ? () => runDossier(openDossier.memberId!, openDossier.name) : undefined}
                />
              )}
              {openDossier.markdown && <RichMarkdown content={openDossier.markdown} compact onPreviewCitation={openInlineCitation} />}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
