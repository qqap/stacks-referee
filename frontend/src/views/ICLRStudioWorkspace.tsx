import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Download,
  FileCode2,
  FileText,
  Plus,
  Save,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import { useAppOverlay } from '../components/AppOverlayContext';
import {
  AnalysisRunState,
  LiveAnalysisProgress,
  applyAnalysisStreamEvent,
  createInitialAnalysisState,
} from '../components/LiveAnalysisProgress';
import { ManuscriptCitationsMap } from '../components/ManuscriptCitationsMap';
import { RichMarkdown } from '../components/RichMarkdown';
import { BootstrapData } from '../types';

interface Props {
  bootstrap: BootstrapData;
  onOpenUniverse?: (thinkerId: number) => void;
}

export const ICLRStudioWorkspace: React.FC<Props> = ({ bootstrap, onOpenUniverse }) => {
  const { openPdfPreview, openInlineCitation, showToast } = useAppOverlay();
  const defaultDraftId =
    bootstrap.drafts.find((d) => d.title.toLowerCase().includes('state, memory'))?.id ||
    bootstrap.drafts[0]?.id ||
    1;
  const [draftId, setDraftId] = useState<number>(defaultDraftId);
  const [pendingDraftId, setPendingDraftId] = useState<number | null>(null);
  const [ws, setWs] = useState<any | null>(null);
  const [tab, setTab] = useState<'citations_map' | 'manuscript' | 'claims' | 'blindspots' | 'reviewer'>('citations_map');
  const [mapRefreshToken, setMapRefreshToken] = useState(0);
  const [isDirty, setIsDirty] = useState(false);

  // Editable draft fields
  const [title, setTitle] = useState('');
  const [abstract, setAbstract] = useState('');
  const [sections, setSections] = useState<{ id: string; title: string; content: string }[]>([]);
  const [activeSecIdx, setActiveSecIdx] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveToast, setSaveToast] = useState('');

  // Quick \cite{} search picker
  const [citeSearch, setCiteSearch] = useState('');
  const [citeResults, setCiteResults] = useState<any[]>([]);

  // Inline passage verifier inside manuscript
  const [verifyRes, setVerifyRes] = useState<any | null>(null);
  const [verifyRun, setVerifyRun] = useState<AnalysisRunState | null>(null);
  const verifyCtrl = useRef<AbortController | null>(null);
  const verifyBusy = verifyRun?.status === 'running';

  useEffect(() => () => verifyCtrl.current?.abort(), []);

  // Add Claim form
  const [newClaimText, setNewClaimText] = useState('');
  const [newClaimType, setNewClaimType] = useState('empirical');
  const [newClaimRef, setNewClaimRef] = useState('');

  // Adversarial review & LaTeX Export
  const [reviewBusy, setReviewBusy] = useState(false);
  const [exportModal, setExportModal] = useState<{ latex: string; bibtex: string; verified_bib_count: number; missing_keys: string[] } | null>(null);
  const [copiedWhich, setCopiedWhich] = useState('');

  const load = async () => {
    const data = await api.getDraft(draftId);
    setWs(data);
    setTitle(data.draft.title);
    setAbstract(data.draft.abstract);
    setSections(data.draft.sections);
    setIsDirty(false);
    setPendingDraftId(null);
  };

  useEffect(() => {
    load();
  }, [draftId]);

  // Ctrl+S / Cmd+S keyboard shortcut for sovereign manuscript saving
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (ws && !saving) handleSaveDraft();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ws, saving, title, abstract, sections, draftId]);

  useEffect(() => {
    if (!citeSearch.trim()) {
      setCiteResults([]);
      return;
    }
    const t = setTimeout(() => {
      api.searchWorks({ q: citeSearch, look_in: 'metadata' }).then((r) => setCiteResults(r.items.slice(0, 6)));
    }, 180);
    return () => clearTimeout(t);
  }, [citeSearch]);

  const handleSaveDraft = async (updatedSections = sections, updatedRepro?: any[]) => {
    setSaving(true);
    try {
      const res = await api.updateDraft(draftId, {
        title,
        abstract,
        sections: updatedSections,
        reproducibility: updatedRepro ?? ws?.draft?.reproducibility,
      });
      setWs(res);
      setIsDirty(false);
      setMapRefreshToken((t) => t + 1);
      setSaveToast('Saved & citations re-verified');
      showToast({ message: 'Saved manuscript & recounted Citations Map', tone: 'success' });
      setTimeout(() => setSaveToast(''), 2200);
    } finally {
      setSaving(false);
    }
  };

  const insertCiteIntoActiveSection = (bibKey: string) => {
    const next = sections.map((s, idx) =>
      idx === activeSecIdx ? { ...s, content: `${s.content} \\cite{${bibKey}}` } : s
    );
    setSections(next);
    handleSaveDraft(next);
  };

  const insertBlindSpotIntoRelatedWork = (bibKey: string, paperTitle: string) => {
    const rwIdx = sections.findIndex((s) => s.title.toLowerCase().includes('related'));
    const targetIdx = rwIdx >= 0 ? rwIdx : 0;
    const next = sections.map((s, idx) =>
      idx === targetIdx
        ? { ...s, content: `${s.content}\n\nAdditionally, ${paperTitle} (\\cite{${bibKey}}) addresses a closely related trade-off that we contrast in Section 4.` }
        : s
    );
    setSections(next);
    setActiveSecIdx(targetIdx);
    setTab('manuscript');
    handleSaveDraft(next);
  };

  const cancelVerifyActiveSection = () => {
    verifyCtrl.current?.abort();
    verifyCtrl.current = null;
    setVerifyRun((p) => (p ? { ...p, status: 'cancelled', phase: 'cancelled', elapsedMs: Date.now() - p.startedAt } : null));
  };

  const handleVerifyActiveSection = async () => {
    const sec = sections[activeSecIdx];
    if (!sec) return;
    verifyCtrl.current?.abort();
    const ctrl = new AbortController();
    verifyCtrl.current = ctrl;
    setVerifyRun(
      createInitialAnalysisState([
        { id: 'corpus', title: 'Scan held corpus & citation passages (FTS5)', status: 'running' },
        { id: 'llm', title: `Audit claims · ${sec.title}`, status: 'pending' },
      ])
    );
    try {
      await api.streamVerifyClaim(
        { passage: sec.content },
        (ev) => {
          setVerifyRun((p) => (p ? applyAnalysisStreamEvent(p, ev) : p));
          if (ev.type === 'done' && ev.result) {
            setVerifyRes(ev.result);
          }
        },
        ctrl.signal
      );
    } catch (err: any) {
      if (err?.name === 'AbortError' || ctrl.signal.aborted) return;
      setVerifyRun((p) =>
        p ? { ...p, status: 'error', phase: 'error', error: err?.message || 'Section verification failed', elapsedMs: Date.now() - p.startedAt } : null
      );
    } finally {
      if (verifyCtrl.current === ctrl) verifyCtrl.current = null;
    }
  };

  const handleAddClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newClaimText.trim()) return;
    const res = await api.addClaim(draftId, {
      section: sections[activeSecIdx]?.title || '1. Introduction',
      claim_text: newClaimText.trim(),
      claim_type: newClaimType,
      evidence_status: 'unverified',
      proof_or_exp_ref: newClaimRef.trim(),
    });
    setWs(res);
    setNewClaimText('');
    setNewClaimRef('');
  };

  const handleRunAdversarialReview = async () => {
    setReviewBusy(true);
    try {
      const res = await api.runAdversarialReview(draftId);
      setWs(res.workspace);
    } finally {
      setReviewBusy(false);
    }
  };

  const handleExport = async () => {
    const res = await api.exportDraft(draftId);
    setExportModal(res);
  };

  const copyText = (text: string, label: string) => {
    navigator.clipboard.writeText(text);
    setCopiedWhich(label);
    setTimeout(() => setCopiedWhich(''), 1800);
  };

  const downloadFile = (filename: string, content: string) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!ws) return <div className="p-8 text-[#8b94a6]">Loading Manuscript Studio…</div>;

  const score = ws.oral_readiness;

  return (
    <div className="max-w-[1440px] mx-auto px-5 py-4 space-y-4">
      {/* ================= TOP ORAL READINESS HEADER ================= */}
      <div className="bg-[#12151e] border border-[#242b3c] rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 flex-1 min-w-[280px]">
            <div className="flex flex-wrap items-center gap-2 text-[10.5px] uppercase tracking-wider font-semibold">
              {bootstrap.drafts.length > 1 && (
                <select
                  value={draftId}
                  onChange={(e) => {
                    const nextId = Number(e.target.value);
                    if (isDirty) {
                      setPendingDraftId(nextId);
                    } else {
                      setDraftId(nextId);
                      setActiveSecIdx(0);
                    }
                  }}
                  className="bg-[#23262f] border border-[#363a47] rounded px-2 py-0.5 text-[11px] normal-case tracking-normal text-[#ededef] focus:outline-none focus:border-[#933bb5]"
                >
                  {bootstrap.drafts.map((d) => (
                    <option key={d.id} value={d.id} className="bg-[#1d2027]">
                      {d.target_venue} — {d.title.slice(0, 52)}
                    </option>
                  ))}
                </select>
              )}
              {isDirty && (
                <span className="px-2 py-0.5 rounded-full bg-[#2b2215] border border-[#d99b38]/60 text-[10px] normal-case tracking-normal text-[#f3c36b] font-medium">
                  Unsaved changes · Ctrl+S
                </span>
              )}
              <span className="text-[#c084fc] inline-flex items-center gap-1">
                <Award className="w-3.5 h-3.5" /> {ws.draft.target_venue}
              </span>
              <span className="text-[#6d7688]">·</span>
              <span className="text-[#8b94a6]">{ws.draft.track}</span>
            </div>
            <input
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                setIsDirty(true);
              }}
              className="w-full bg-transparent text-[19px] font-semibold text-[#f1f4f9] focus:outline-none border-b border-transparent focus:border-[#4f95ff]"
            />
            {pendingDraftId !== null && (
              <div className="mt-2 flex flex-wrap items-center gap-2 px-3 py-1.5 rounded bg-[#272015] border border-[#6e5225] text-[11.5px] text-[#f5d38c]">
                <span>You have unsaved edits on this manuscript.</span>
                <button
                  type="button"
                  onClick={async () => {
                    await handleSaveDraft();
                    setDraftId(pendingDraftId);
                    setActiveSecIdx(0);
                    setPendingDraftId(null);
                  }}
                  className="px-2 py-0.5 rounded bg-[#30b860] text-[#0b1910] font-semibold"
                >
                  Save &amp; switch
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsDirty(false);
                    setDraftId(pendingDraftId);
                    setActiveSecIdx(0);
                    setPendingDraftId(null);
                  }}
                  className="px-2 py-0.5 rounded bg-[#362024] border border-[#73323d] text-[#fda4af]"
                >
                  Discard &amp; switch
                </button>
                <button
                  type="button"
                  onClick={() => setPendingDraftId(null)}
                  className="px-2 py-0.5 rounded bg-[#23262f] text-[#c8cad2]"
                >
                  Stay
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {saveToast && <span className="text-[11.5px] text-[#4ade80]">{saveToast}</span>}
            <button
              onClick={() => handleSaveDraft()}
              disabled={saving}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-[12px] font-medium border transition-colors ${
                isDirty
                  ? 'bg-[#2e2036] border-[#933bb5] text-[#f3e6fa] hover:bg-[#3c2947]'
                  : 'bg-[#23262f] border-[#363a47] text-[#dcdce2] hover:text-white'
              }`}
            >
              <Save className="w-3.5 h-3.5" /> {saving ? 'Saving…' : 'Save & Audit manuscript'}
            </button>
            <button
              onClick={handleExport}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-[#5b64f1] hover:bg-[#4b54e0] text-white text-[12px] font-medium"
            >
              <FileCode2 className="w-3.5 h-3.5" /> Export LaTeX + .bib
            </button>
          </div>
        </div>

        {/* Oral Readiness Gauges */}
        <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 pt-2 border-t border-[#1e2432]">
          <div className="bg-[#161a26] border border-[#2b344b] rounded p-2.5">
            <div className="text-[10px] uppercase text-[#8b94a6]">Draft Readiness</div>
            <div className={`text-[22px] font-bold tabular-nums leading-tight mt-0.5 ${score.overall_score >= 75 ? 'text-[#4ade80]' : score.overall_score >= 50 ? 'text-[#fbbf24]' : 'text-[#fda4af]'}`}>
              {score.overall_score}<span className="text-[12px] text-[#6d7688]">/100</span>
            </div>
          </div>
          {[
            ['Citation Grounding', `${score.citation_grounding}%`, `${ws.citations.total_cited} verified, ${ws.citations.missing_keys.length} missing`],
            ['Claim Verification', `${score.claim_verification}%`, `${ws.claims.filter((c: any) => c.evidence_status === 'verified').length}/${ws.claims.length} claims verified`],
            ['Reviewer Defense', `${score.reviewer_defense}%`, `${score.killer_attacks_open} killer attacks open`],
            ['Blind-Spot Coverage', `${score.blindspot_coverage}%`, `${ws.blind_spots.length} uncited key works`],
            ['Reproducibility', `${score.reproducibility}%`, `${ws.draft.reproducibility.filter((r: any) => r.done).length}/${ws.draft.reproducibility.length} checked`],
          ].map(([lbl, pct, sub]) => (
            <div key={String(lbl)} className="bg-[#11141c] border border-[#202635] rounded p-2.5">
              <div className="text-[10px] uppercase text-[#7c8599]">{lbl}</div>
              <div className="text-[16px] font-semibold text-[#eef1f7] tabular-nums mt-0.5">{pct}</div>
              <div className="text-[10px] text-[#6d7688] truncate">{sub}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="flex flex-wrap items-center gap-1 border-b border-[#2b2f3a] pb-1">
        {(
          [
            ['citations_map', `Citations Map (${sections.length} units)`],
            ['manuscript', `Manuscript & Live \\cite{} (${ws.citations.total_cited})`],
            ['claims', `Claim–Evidence Matrix (${ws.claims.length})`],
            ['blindspots', `Related Work Blind Spots (${ws.blind_spots.length})`],
            ['reviewer', `Adversarial Reviewer & Checklist (${ws.reviews.length})`],
          ] as const
        ).map(([id, lbl]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`px-3.5 py-2 text-[12.5px] font-medium border-b-2 transition-colors ${
              tab === id ? 'border-[#933bb5] text-white' : 'border-transparent text-[#9497a1] hover:text-white'
            }`}
          >
            {lbl}
          </button>
        ))}
      </div>

      {/* ================= TAB 0: MOROZOV MANUSCRIPT CITATIONS MAP ================= */}
      {tab === 'citations_map' && (
        <ManuscriptCitationsMap
          draftId={draftId}
          refreshToken={mapRefreshToken}
          onEditChapter={(unitIdx) => {
            setActiveSecIdx(unitIdx);
            setTab('manuscript');
          }}
          onOpenUniverse={onOpenUniverse}
        />
      )}

      {/* ================= TAB 1: MANUSCRIPT EDITOR + LIVE \CITE AUTOCOMPLETE ================= */}
      {tab === 'manuscript' && (
        <div className="grid grid-cols-1 lg:grid-cols-[240px_1fr_320px] gap-4">
          {/* Section Nav */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="text-[10.5px] uppercase tracking-wider text-[#8c8f99] font-semibold">Draft Sections</div>
              <button
                type="button"
                onClick={() => {
                  const n = sections.length + 1;
                  const next = [
                    ...sections,
                    { id: `ch${n}`, title: `Chapter ${n}: New Unit`, content: '' },
                  ];
                  setSections(next);
                  setActiveSecIdx(next.length - 1);
                }}
                className="inline-flex items-center gap-0.5 text-[10.5px] text-[#c084fc] hover:text-white"
              >
                <Plus className="w-3 h-3" /> Add unit
              </button>
            </div>
            <div className="space-y-1">
              {sections.map((s, idx) => (
                <button
                  key={s.id}
                  onClick={() => {
                    setActiveSecIdx(idx);
                    setVerifyRes(null);
                  }}
                  className={`w-full text-left px-3 py-2 rounded text-[12px] border ${
                    idx === activeSecIdx
                      ? 'bg-[#1a2236] border-[#4f95ff] text-white font-medium'
                      : 'bg-[#11141c] border-[#202635] text-[#9aa3b5] hover:text-white'
                  }`}
                >
                  {s.title}
                </button>
              ))}
            </div>
            <div className="bg-[#11141c] border border-[#222836] rounded p-2.5 space-y-1.5 mt-3">
              <div className="text-[10.5px] uppercase text-[#7c8599] font-semibold">Abstract</div>
              <textarea
                rows={5}
                value={abstract}
                onChange={(e) => {
                  setAbstract(e.target.value);
                  setIsDirty(true);
                }}
                className="w-full bg-[#0c0f15] border border-[#222836] rounded p-2 text-[11px] text-[#cfd5e2] leading-relaxed"
              />
            </div>
          </div>

          {/* Active Section LaTeX Editor */}
          <div className="bg-[#11141c] border border-[#232938] rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[15px] font-semibold text-[#eef1f7]">{sections[activeSecIdx]?.title}</h3>
              <button
                onClick={handleVerifyActiveSection}
                disabled={verifyBusy}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#1b2740] border border-[#344d82] text-[#8cc0ff] text-[11.5px]"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {verifyBusy ? 'Re-reading claims…' : 'Verify Section Claims Against Corpus'}
              </button>
            </div>
            <textarea
              rows={15}
              value={sections[activeSecIdx]?.content || ''}
              onChange={(e) => {
                const val = e.target.value;
                setSections((prev) => prev.map((s, i) => (i === activeSecIdx ? { ...s, content: val } : s)));
                setIsDirty(true);
              }}
              className="w-full bg-[#0b0d13] border border-[#252d3e] rounded-md p-3.5 font-mono text-[12px] text-[#e4e7ec] leading-relaxed focus:outline-none focus:border-[#4f95ff]"
            />

            {verifyRun && (verifyRun.status === 'running' || verifyRun.status === 'error' || verifyRun.status === 'cancelled') && (
              <LiveAnalysisProgress
                state={verifyRun}
                title="Manuscript Section Claim Audit"
                compact
                onCancel={cancelVerifyActiveSection}
                onRetry={handleVerifyActiveSection}
              />
            )}

            {(verifyRes || verifyRun?.streamText) && (
              <div className="bg-[#0e121a] border border-[#2d3852] rounded-md p-3.5 space-y-2">
                <div className="flex items-center justify-between text-[11px] border-b border-[#1f2739] pb-1.5">
                  <span className="font-semibold text-[#9ec2ff] uppercase">
                    {verifyRes
                      ? `Section Claim Audit · ${verifyRes.verdict.replace(/_/g, ' ')} (${Math.round(verifyRes.confidence * 100)}%)`
                      : 'Streaming Section Claim Audit…'}
                  </span>
                  <button
                    onClick={() => {
                      cancelVerifyActiveSection();
                      setVerifyRes(null);
                      setVerifyRun(null);
                    }}
                    className="text-[#7c8599] hover:text-white"
                  >
                    ×
                  </button>
                </div>
                <RichMarkdown
                  content={verifyBusy && verifyRun?.streamText ? verifyRun.streamText : verifyRes?.analysis_markdown || verifyRun?.streamText || ''}
                  compact
                  onPreviewCitation={openInlineCitation}
                />
              </div>
            )}
          </div>

          {/* Right: Live \cite{} Picker & Resolved BibTeX Status */}
          <div className="bg-[#11141c] border border-[#232938] rounded-lg p-3.5 space-y-3 max-h-[600px] overflow-y-auto">
            <div className="space-y-1.5">
              <div className="text-[11px] uppercase tracking-wider text-[#7c8599] font-semibold">Insert Verified \cite{"{}"}</div>
              <input
                value={citeSearch}
                onChange={(e) => setCiteSearch(e.target.value)}
                placeholder="Search Stacks papers to cite…"
                className="w-full bg-[#0c0f15] border border-[#262e40] rounded px-2.5 py-1.5 text-[11.5px] text-white"
              />
              {citeResults.length > 0 && (
                <div className="bg-[#0e1118] border border-[#283146] rounded divide-y divide-[#1c212e]">
                  {citeResults.map((r) => (
                    <button
                      key={r.id}
                      onClick={() => {
                        insertCiteIntoActiveSection(r.bib_key);
                        setCiteSearch('');
                      }}
                      className="w-full text-left p-2 hover:bg-[#182032] text-[11px]"
                    >
                      <div className="font-mono text-[#7ab3ff]">\cite{"{"}{r.bib_key}{"}"}</div>
                      <div className="text-[#dce2ed] truncate">{r.title} ({r.year})</div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {ws.citations.missing_keys.length > 0 && (
              <div className="bg-[#291418] border border-[#5e242f] rounded p-2.5 text-[11.5px] text-[#fda4af]">
                <strong>Unresolved \cite keys:</strong> {ws.citations.missing_keys.join(', ')}
              </div>
            )}

            <div className="space-y-1.5 pt-2 border-t border-[#1e2432]">
              <div className="text-[11px] font-semibold text-[#dce2ed]">
                Verified Citations in Draft ({ws.citations.resolved.length})
              </div>
              <div className="space-y-1">
                {ws.citations.resolved.map((c: any) => (
                  <div key={c.bib_key} className="bg-[#1d2027] border border-[#2d313d] rounded p-2 text-[11px]">
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-mono text-[#7ab3ff]">{c.bib_key}</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openPdfPreview({ kind: 'bib_key', value: c.bib_key, title: c.title })}
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-[#232b3d] hover:bg-[#2d3a55] border border-[#364970] text-[10px] text-[#93c5fd] hover:text-white"
                        >
                          <FileText className="w-2.5 h-2.5" /> PDF
                        </button>
                        <span className="text-[10px] text-[#4ade80]">verified</span>
                      </div>
                    </div>
                    <div className="text-[#cfd5e2] truncate mt-0.5">{c.title} ({c.year})</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================= TAB 2: CLAIM–EVIDENCE PROVENANCE MATRIX ================= */}
      {tab === 'claims' && (
        <div className="space-y-4">
          <form onSubmit={handleAddClaim} className="bg-[#12161f] border border-[#252d3e] rounded-lg p-3.5 grid grid-cols-1 md:grid-cols-12 gap-2.5">
            <input
              value={newClaimText}
              onChange={(e) => setNewClaimText(e.target.value)}
              placeholder="Add headline claim from your draft (theorem, empirical result, or related-work contrast)…"
              className="md:col-span-6 bg-[#0c0f15] border border-[#283042] rounded px-3 py-1.5 text-[12px] text-white"
            />
            <select
              value={newClaimType}
              onChange={(e) => setNewClaimType(e.target.value)}
              className="md:col-span-2 bg-[#0c0f15] border border-[#283042] rounded px-2 py-1.5 text-[12px] text-[#dce2ed]"
            >
              <option value="empirical">Empirical</option>
              <option value="theoretical">Theoretical</option>
              <option value="novelty">Novelty</option>
              <option value="related_work">Related Work</option>
            </select>
            <input
              value={newClaimRef}
              onChange={(e) => setNewClaimRef(e.target.value)}
              placeholder="Proof / Table / Fig ref…"
              className="md:col-span-2 bg-[#0c0f15] border border-[#283042] rounded px-2.5 py-1.5 text-[12px] text-white"
            />
            <button type="submit" className="md:col-span-2 inline-flex items-center justify-center gap-1 rounded bg-[#4f95ff] text-white text-[12px] font-medium">
              <Plus className="w-3.5 h-3.5" /> Add Claim
            </button>
          </form>

          <div className="bg-[#11141c] border border-[#232938] rounded-lg overflow-x-auto">
            <table className="w-full text-left border-collapse text-[12px]">
              <thead>
                <tr className="border-b border-[#222836] text-[10.5px] uppercase text-[#7c8599] bg-[#141822]">
                  <th className="py-2.5 px-4">Section & Claim</th>
                  <th className="py-2.5 px-3 w-28">Type</th>
                  <th className="py-2.5 px-3 w-40">Evidence Ref</th>
                  <th className="py-2.5 px-3 w-36">Status</th>
                  <th className="py-2.5 px-3">Verification Note</th>
                  <th className="py-2.5 px-2 w-10"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1c212e]">
                {ws.claims.map((c: any) => (
                  <tr key={c.id} className="hover:bg-[#151a25] align-top">
                    <td className="py-3 px-4 max-w-md">
                      <div className="text-[10.5px] text-[#7c8599]">{c.section}</div>
                      <div className="text-[#eef1f7] font-medium mt-0.5 leading-snug">{c.claim_text}</div>
                    </td>
                    <td className="py-3 px-3 text-[11px] uppercase text-[#9ec2ff]">{c.claim_type.replace('_', ' ')}</td>
                    <td className="py-3 px-3 text-[11.5px] font-mono text-[#aeb6c7]">{c.proof_or_exp_ref || '—'}</td>
                    <td className="py-3 px-3">
                      <select
                        value={c.evidence_status}
                        onChange={async (e) => {
                          setWs(await api.patchClaim(c.id, { evidence_status: e.target.value }));
                        }}
                        className={`rounded px-2 py-1 text-[11px] font-medium border ${
                          c.evidence_status === 'verified'
                            ? 'bg-[#122b21] border-[#215941] text-[#4ade80]'
                            : c.evidence_status === 'contested'
                              ? 'bg-[#331a22] border-[#612c3c] text-[#fda4af]'
                              : 'bg-[#2b2214] border-[#574122] text-[#fbbf24]'
                        }`}
                      >
                        <option value="verified">verified</option>
                        <option value="needs_ablation">needs_ablation</option>
                        <option value="needs_proof">needs_proof</option>
                        <option value="contested">contested</option>
                        <option value="unverified">unverified</option>
                      </select>
                    </td>
                    <td className="py-3 px-3 text-[11.5px] text-[#aeb6c7] max-w-xs">{c.verification_note || '—'}</td>
                    <td className="py-3 px-2">
                      <button
                        onClick={async () => setWs(await api.deleteClaim(c.id))}
                        className="text-[#6d7688] hover:text-[#f43f5e]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ================= TAB 3: RELATED WORK BLIND-SPOT DETECTOR ================= */}
      {tab === 'blindspots' && (
        <div className="space-y-3">
          <div className="bg-[#12161f] border border-[#242c3e] rounded-lg p-3.5 text-[12px] text-[#a9b2c4]">
            Diffed your draft's <strong className="text-white">{ws.citations.total_cited} citations</strong> against the Central/Substantive citation universes of your target researchers and recent bridging papers. High-priority misses below highlight potential <em>"Missing related work / baseline"</em> blind spots.
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {ws.blind_spots.map((b: any) => (
              <div key={b.work_id} className="bg-[#11141c] border border-[#242b3a] rounded-lg p-3.5 flex flex-col justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${b.priority === 'high' ? 'bg-[#331a21] text-[#fda4af] border border-[#5e2935]' : 'bg-[#2a2315] text-[#fbbf24] border border-[#4f4022]'}`}>
                      {b.priority} blind spot
                    </span>
                    <span className="font-mono text-[11px] text-[#7c8ca8]">{b.bib_key}</span>
                  </div>
                  <div className="font-semibold text-[#eef1f7] text-[13.5px] leading-snug">
                    {b.title} <span className="text-[#7c8599] font-normal">({b.year})</span>
                  </div>
                  <div className="text-[11.5px] text-[#8b94a6]">{b.author} · {b.venue}</div>
                  <p className="text-[11.5px] text-[#b8c0d0] pt-1">{b.reason}</p>
                </div>
                <div className="pt-2 border-t border-[#1e2432] flex justify-end">
                  <button
                    onClick={() => insertBlindSpotIntoRelatedWork(b.bib_key, b.title)}
                    className="px-2.5 py-1 rounded bg-[#1b2740] border border-[#344d82] text-[#8cc0ff] hover:bg-[#233457] text-[11.5px]"
                  >
                    + Insert \cite{"{"}{b.bib_key}{"}"} into Related Work
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ================= TAB 4: ADVERSARIAL ICLR REVIEWER & REPRODUCIBILITY ================= */}
      {tab === 'reviewer' && (
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_340px] gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-[15px] font-semibold text-[#eef1f7]">Adversarial Reviewer Attack Surface</h3>
                <p className="text-[11.5px] text-[#8b94a6]">Resolve every "killer" objection with concrete proofs or matched-latency ablations before submission.</p>
              </div>
              <button
                onClick={handleRunAdversarialReview}
                disabled={reviewBusy}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#2d1a38] border border-[#61347c] text-[#e9d5ff] hover:bg-[#3a2248] text-[12px] font-medium disabled:opacity-50"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                {reviewBusy ? 'Running Review Audit…' : 'Run Adversarial Review'}
              </button>
            </div>

            {ws.reviews.map((rv: any) => (
              <div
                key={rv.id}
                className={`border rounded-lg p-4 space-y-2.5 ${
                  rv.resolved
                    ? 'bg-[#101614] border-[#1f3d30] opacity-80'
                    : rv.severity === 'killer'
                      ? 'bg-[#171115] border-[#592431]'
                      : 'bg-[#12151e] border-[#262e40]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                        rv.severity === 'killer'
                          ? 'bg-[#3b151e] text-[#fda4af] border border-[#732334]'
                          : 'bg-[#2c2315] text-[#fbbf24] border border-[#544222]'
                      }`}
                    >
                      {rv.severity}
                    </span>
                    <span className="text-[11px] uppercase tracking-wider text-[#9ec2ff] font-semibold">{rv.dimension}</span>
                  </div>
                  <button
                    onClick={async () => setWs(await api.patchReview(rv.id, { resolved: !rv.resolved }))}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium border ${
                      rv.resolved
                        ? 'bg-[#132e22] border-[#215941] text-[#4ade80]'
                        : 'bg-[#1a202e] border-[#2d364a] text-[#c7cedc] hover:text-white'
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {rv.resolved ? 'Resolved' : 'Mark Resolved'}
                  </button>
                </div>

                <div className="text-[12.5px] text-[#f1f4f9] leading-relaxed flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-[#fb923c] shrink-0 mt-0.5" />
                  <span>{rv.attack_text}</span>
                </div>

                <div className="bg-[#0e1118] border border-[#222836] rounded p-2.5 space-y-1">
                  <div className="text-[10.5px] uppercase text-[#4ade80] font-semibold">Defense / Rebuttal & Experiment Plan</div>
                  <textarea
                    rows={2}
                    defaultValue={rv.defense_text}
                    onBlur={async (e) => {
                      if (e.target.value !== rv.defense_text) {
                        setWs(await api.patchReview(rv.id, { defense_text: e.target.value }));
                      }
                    }}
                    className="w-full bg-transparent text-[12px] text-[#cfd5e2] focus:outline-none leading-relaxed"
                  />
                </div>
              </div>
            ))}
          </div>

          {/* Right: ICLR Oral Reproducibility Checklist */}
          <div className="bg-[#11141c] border border-[#232938] rounded-lg p-4 space-y-3 h-fit">
            <div className="flex items-center gap-2 text-[13px] font-semibold text-[#eef1f7]">
              <ClipboardCheck className="w-4 h-4 text-[#4ade80]" />
              ICLR Oral Reproducibility Checklist
            </div>
            <div className="space-y-2">
              {ws.draft.reproducibility.map((item: any, idx: number) => (
                <label
                  key={item.id}
                  className="flex items-start gap-2.5 p-2 rounded bg-[#151923] border border-[#212736] cursor-pointer hover:border-[#34405c]"
                >
                  <input
                    type="checkbox"
                    checked={!!item.done}
                    onChange={(e) => {
                      const next = ws.draft.reproducibility.map((it: any, i: number) =>
                        i === idx ? { ...it, done: e.target.checked } : it
                      );
                      handleSaveDraft(sections, next);
                    }}
                    className="mt-0.5 accent-[#4ade80]"
                  />
                  <span className={`text-[11.5px] leading-snug ${item.done ? 'line-through text-[#6d7688]' : 'text-[#dce2ed]'}`}>
                    {item.item}
                  </span>
                </label>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ================= EXPORT LATEX + VERIFIED BIBTEX MODAL ================= */}
      {exportModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4" onClick={() => setExportModal(null)}>
          <div className="bg-[#11141c] border border-[#2c3549] rounded-xl w-full max-w-5xl max-h-[88vh] flex flex-col overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="px-5 py-3.5 border-b border-[#1f2533] flex items-center justify-between bg-[#141822]">
              <div>
                <div className="font-semibold text-[#eef1f7] text-[15px]">ICLR Camera-Ready Export · Zero Hallucinated Citations</div>
                <div className="text-[11.5px] text-[#4ade80]">
                  {exportModal.verified_bib_count} verified BibTeX entries generated from SQLite corpus · {exportModal.missing_keys.length} missing keys
                </div>
              </div>
              <button onClick={() => setExportModal(null)} className="p-1 text-[#8b94a6] hover:text-white"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-5 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11.5px] font-semibold text-[#dce2ed] font-mono">iclr2027_submission.tex</span>
                  <div className="flex gap-1.5">
                    <button onClick={() => copyText(exportModal.latex, 'tex')} className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#1c2334] text-[11px] text-[#9ec2ff]">
                      <Copy className="w-3 h-3" /> {copiedWhich === 'tex' ? 'Copied!' : 'Copy'}
                    </button>
                    <button onClick={() => downloadFile('iclr2027_submission.tex', exportModal.latex)} className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#1c2334] text-[11px] text-[#4ade80]">
                      <Download className="w-3 h-3" /> Download
                    </button>
                  </div>
                </div>
                <pre className="bg-[#0a0c11] border border-[#222836] rounded p-3 text-[11px] text-[#cfd5e2] font-mono whitespace-pre-wrap max-h-[58vh] overflow-y-auto">
                  {exportModal.latex}
                </pre>
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11.5px] font-semibold text-[#dce2ed] font-mono">references.bib</span>
                  <div className="flex gap-1.5">
                    <button onClick={() => copyText(exportModal.bibtex, 'bib')} className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#1c2334] text-[11px] text-[#9ec2ff]">
                      <Copy className="w-3 h-3" /> {copiedWhich === 'bib' ? 'Copied!' : 'Copy'}
                    </button>
                    <button onClick={() => downloadFile('references.bib', exportModal.bibtex)} className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#1c2334] text-[11px] text-[#4ade80]">
                      <Download className="w-3 h-3" /> Download
                    </button>
                  </div>
                </div>
                <pre className="bg-[#0a0c11] border border-[#222836] rounded p-3 text-[11px] text-[#9ec2ff] font-mono whitespace-pre-wrap max-h-[58vh] overflow-y-auto">
                  {exportModal.bibtex}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
