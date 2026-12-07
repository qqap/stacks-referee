import React, { useState } from 'react';
import { ArrowLeftRight, ChevronDown, ChevronRight, FileText, PenLine, Sparkles, X } from 'lucide-react';
import { api } from '../api';
import { CitationLedgerData } from '../types';

interface Props {
  ledger: CitationLedgerData | null;
  secondaryLedger?: CitationLedgerData | null;
  loading?: boolean;
  onClose: () => void;
  onMemoCreated?: (memo: any) => void;
}

const SingleLedgerBody: React.FC<{
  data: CitationLedgerData;
  onMemoCreated?: (memo: any) => void;
}> = ({ data, onMemoCreated }) => {
  const [expandedWhy, setExpandedWhy] = useState<Record<number, boolean>>({ 0: true });
  const [expandedTexts, setExpandedTexts] = useState<Record<number, boolean>>({});
  const [showCitedBack, setShowCitedBack] = useState(false);
  const [explainingId, setExplainingId] = useState<number | null>(null);
  const [explanations, setExplanations] = useState<Record<number, string>>({});
  const [memoBusy, setMemoBusy] = useState(false);
  const [activeMemo, setActiveMemo] = useState<any | null>(data.memo);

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

  const handleExplain = async (eventId: number) => {
    setExplainingId(eventId);
    try {
      const res = await api.explainEvent(eventId);
      setExplanations((prev) => ({ ...prev, [eventId]: res.explanation }));
    } finally {
      setExplainingId(null);
    }
  };

  const handleGenerateMemo = async () => {
    if (!data.target_thinker_id) return;
    setMemoBusy(true);
    try {
      const res = await api.generateMemo({
        kind: 'citation_memo',
        source_thinker_id: data.source.id,
        target_thinker_id: data.target_thinker_id,
      });
      setActiveMemo(res);
      onMemoCreated?.(res);
    } finally {
      setMemoBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <div className="text-[12.5px] text-[#c7cedc]">
          <span className="font-semibold text-[#eef1f7] underline decoration-[#3d475c] underline-offset-2">{data.source.name}</span>
          {' '}cites <span className="font-semibold text-[#eef1f7]">{data.target_name}</span>:{' '}
          <span className="tabular-nums text-[#9eb1d4]">{data.total_events} events in {data.total_places} places · {data.total_texts} texts</span>
        </div>
      </div>

      {/* Cited works by importance (media_6.jpg & media_9.jpg) */}
      <div className="space-y-2.5">
        <div className="flex items-baseline justify-between">
          <div className="text-[12px] font-semibold text-[#e4e7ec]">Cited works by importance</div>
          <div className="text-[10.5px] text-[#7c8599]">
            {Object.entries(data.depth_summary)
              .map(([k, v]) => `${v} ${k}`)
              .join(' · ')}
          </div>
        </div>

        {data.works_by_importance.map((wk, idx) => (
          <div key={idx} className="bg-[#151922] border border-[#242a38] rounded-md p-3 space-y-1.5">
            <div className="flex items-center gap-2 text-[11px]">
              <span className={`px-1.5 py-0.5 rounded font-medium capitalize depth-${wk.depth}`}>{wk.depth}</span>
              <span className="text-[#8b94a6] tabular-nums">
                {wk.events_count} events · {wk.texts_count} {wk.texts_count === 1 ? 'text' : 'texts'}
              </span>
            </div>
            <div className="text-[13px] font-medium text-[#eef1f7] leading-snug">
              {wk.title} <span className="text-[#7c8599] font-normal tabular-nums">{wk.year}</span>
            </div>
            <p className="text-[12px] text-[#b4bccb] leading-relaxed">{wk.rationale}</p>

            {/* Why this rank expandable */}
            <button
              onClick={() => setExpandedWhy((p) => ({ ...p, [idx]: !p[idx] }))}
              className="flex items-center gap-1 text-[11px] text-[#8b94a6] hover:text-[#e4e7ec] pt-0.5"
            >
              {expandedWhy[idx] ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
              <span>Why this rank · {wk.passages.length} {wk.passages.length === 1 ? 'passage' : 'passages'}</span>
            </button>

            {expandedWhy[idx] && (
              <div className="space-y-2 pt-1">
                {wk.passages.map((p) => (
                  <div key={p.event_id} className="border-l-2 border-[#39455e] pl-2.5 py-0.5 space-y-1">
                    <p className="text-[11.5px] text-[#d5dce8] leading-relaxed">“{p.quote}”</p>
                    <div className="text-[10.5px] text-[#7c8599]">
                      <span className="underline decoration-[#323a4c]">{p.citing_title}</span> · {p.citing_year} · {p.section_name} · PDF p. {p.page_num}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Action buttons: cited back? + memo */}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button
          onClick={() => setShowCitedBack((v) => !v)}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-[#2d3546] bg-[#181c26] hover:bg-[#202634] text-[11.5px] text-[#dce2ed]"
        >
          <ArrowLeftRight className="w-3.5 h-3.5 text-[#5aa0ff]" />
          cited back? ({data.cited_back.events}×)
        </button>
        <button
          onClick={handleGenerateMemo}
          disabled={memoBusy || !data.target_thinker_id}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-[#2d3546] bg-[#181c26] hover:bg-[#202634] text-[11.5px] text-[#dce2ed] disabled:opacity-45"
        >
          <PenLine className="w-3.5 h-3.5 text-[#a78bfa]" />
          {memoBusy ? 'synthesizing memo…' : activeMemo ? 'regenerate memo' : 'memo'}
        </button>
      </div>

      {showCitedBack && (
        <div className="bg-[#141925] border border-[#283652] rounded-md p-2.5 text-[11.5px] space-y-1">
          <div className="font-medium text-[#9ec2ff]">
            Reciprocity Check: {data.target_name} → {data.source.name}
          </div>
          {data.cited_back.events === 0 ? (
            <div className="text-[#8b94a6]">No citations back found in held texts (one-way influence / asymmetric reception).</div>
          ) : (
            <>
              <div className="text-[#c7cedc]">
                {data.target_name} cites {data.source.name} <strong>{data.cited_back.events}×</strong> across{' '}
                <strong>{data.cited_back.texts}</strong> held paper(s):
              </div>
              <ul className="list-disc pl-4 text-[#9ea7ba] space-y-0.5">
                {data.cited_back.sample_works.map((w) => (
                  <li key={w.id}>{w.title} ({w.year}) — {w.events} events</li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      {activeMemo && (
        <div className="bg-[#171826] border border-[#353759] rounded-md p-3 space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-[#c4b5fd]">Citation Memo · {activeMemo.title}</span>
            <span className="text-[#7c8599]">{activeMemo.updated_at}</span>
          </div>
          <div className="text-[11.5px] text-[#cfd5e2] whitespace-pre-wrap leading-relaxed max-h-52 overflow-y-auto">
            {activeMemo.content_markdown}
          </div>
        </div>
      )}

      {/* Breakdown pills (where & how) */}
      <div className="flex flex-wrap gap-1.5">
        {Object.entries(data.where_counts).map(([k, v]) => (
          <span key={k} className="px-2 py-0.5 rounded-full bg-[#191e29] border border-[#283040] text-[10.5px] text-[#9aa4b8] tabular-nums">
            {k.replace('_', ' ')} {v}
          </span>
        ))}
        {Object.entries(data.how_counts).map(([k, v]) => (
          <span key={k} className="px-2 py-0.5 rounded-full bg-[#191e29] border border-[#283040] text-[10.5px] text-[#7e95bd] tabular-nums">
            {k.replace('_', ' ')} {v}
          </span>
        ))}
      </div>

      {/* Furled / unfurled per-paper citation passages */}
      <div className="space-y-2 pt-1">
        <div className="flex items-center justify-between text-[11px] text-[#8b94a6]">
          <span>{data.texts.length} texts in ledger</span>
          <button onClick={toggleAll} className="text-[#d96b52] hover:underline">
            {allUnfurled ? 'furl all' : 'unfurl all'}
          </button>
        </div>

        <div className="divide-y divide-[#1f2430] border-t border-[#1f2430]">
          {data.texts.map((txt) => {
            const open = !!expandedTexts[txt.work_id];
            const firstEv = txt.events[0];
            return (
              <div key={txt.work_id} className="py-2">
                <button
                  onClick={() => setExpandedTexts((p) => ({ ...p, [txt.work_id]: !p[txt.work_id] }))}
                  className="w-full flex items-start gap-2 text-left group"
                >
                  {open ? (
                    <ChevronDown className="w-3.5 h-3.5 mt-0.5 text-[#7c8599] shrink-0" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 mt-0.5 text-[#7c8599] shrink-0" />
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12.5px] font-medium text-[#e4e7ec] group-hover:text-white leading-snug">
                        {txt.title}{' '}
                        <span className="text-[#7c8599] font-normal tabular-nums">{txt.year}</span>
                      </span>
                      <span className="text-[11px] text-[#7c8599] tabular-nums shrink-0">{txt.events.length}</span>
                    </div>
                    {!open && firstEv && (
                      <div className="text-[11px] text-[#788296] truncate mt-0.5">
                        {firstEv.quote_passage}
                      </div>
                    )}
                  </div>
                </button>

                {open && (
                  <div className="mt-2.5 ml-5 space-y-3">
                    {txt.events.map((ev) => (
                      <div key={ev.id} className="space-y-1.5 text-[11.5px]">
                        <div className="text-[#e4e7ec] font-medium">
                          {ev.cited_title} <span className="text-[#7c8599] font-normal">{ev.cited_year}</span>
                        </div>
                        <div className="text-[10.5px] text-[#8b94a6]">
                          {ev.where_loc.replace('_', ' ')} · <strong className="text-[#c7cedc]">{ev.how_cited}</strong> ·{' '}
                          <span className="text-[#7ab3ff]">{ev.stance.replace('_', '-')}</span> · {ev.section_name} · PDF p. {ev.page_num}
                        </div>
                        <blockquote className="border-l-2 border-[#39455e] pl-2.5 text-[#d5dce8] leading-relaxed">
                          {ev.quote_passage}
                        </blockquote>
                        <div className="text-[11px] text-[#9aa3b5] leading-relaxed">
                          {explanations[ev.id] || ev.explanation}
                        </div>
                        <button
                          onClick={() => handleExplain(ev.id)}
                          disabled={explainingId === ev.id}
                          className="inline-flex items-center gap-1 text-[11px] text-[#d96b52] hover:underline disabled:opacity-50"
                        >
                          <Sparkles className="w-3 h-3" />
                          {explainingId === ev.id ? 'analyzing citation…' : 'explain this citation'}
                        </button>
                      </div>
                    ))}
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

export const CitationLedgerDrawer: React.FC<Props> = ({ ledger, secondaryLedger, loading, onClose, onMemoCreated }) => {
  const [activeSide, setActiveSide] = useState<'primary' | 'secondary'>('primary');

  if (!ledger && !loading) return null;

  const shown = secondaryLedger && activeSide === 'secondary' ? secondaryLedger : ledger;

  return (
    <div className="fixed inset-y-0 right-0 z-40 w-full max-w-[440px] bg-[#101319] border-l border-[#262c3a] shadow-2xl flex flex-col">
      <div className="flex items-start justify-between px-4 py-3 border-b border-[#1f2430] bg-[#13161d]">
        <div>
          <div className="text-[10px] uppercase tracking-wider text-[#7c8599] font-semibold flex items-center gap-1.5">
            <FileText className="w-3 h-3 text-[#5aa0ff]" />
            CITATION LEDGER
          </div>
          <h2 className="text-[17px] font-semibold text-[#f1f4f9] mt-0.5">
            {shown?.target_name || 'Loading…'}
          </h2>
        </div>
        <button onClick={onClose} className="p-1 rounded hover:bg-[#1f2533] text-[#8b94a6] hover:text-white">
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Dual-ledger toggle when opened from A ∩ B Shared Universe */}
      {ledger && secondaryLedger && (
        <div className="grid grid-cols-2 border-b border-[#1f2430] bg-[#12151c] text-[11.5px]">
          <button
            onClick={() => setActiveSide('primary')}
            className={`py-2 px-3 border-b-2 font-medium ${activeSide === 'primary' ? 'border-[#5aa0ff] text-white' : 'border-transparent text-[#8b94a6] hover:text-[#d0d6e2]'}`}
          >
            {ledger.source.name.split(' ').slice(-1)[0]} ({ledger.total_events}×)
          </button>
          <button
            onClick={() => setActiveSide('secondary')}
            className={`py-2 px-3 border-b-2 font-medium ${activeSide === 'secondary' ? 'border-[#5aa0ff] text-white' : 'border-transparent text-[#8b94a6] hover:text-[#d0d6e2]'}`}
          >
            {secondaryLedger.source.name.split(' ').slice(-1)[0]} ({secondaryLedger.total_events}×)
          </button>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-4">
        {loading && <div className="text-[#8b94a6] text-[12px]">Loading exact citation ledger…</div>}
        {!loading && shown && <SingleLedgerBody data={shown} onMemoCreated={onMemoCreated} />}
      </div>
    </div>
  );
};
