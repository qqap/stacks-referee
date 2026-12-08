import React, { useEffect, useRef, useState } from 'react';
import { PenLine, RotateCcw, Sparkles, Star } from 'lucide-react';
import { api } from '../api';
import { useAppOverlay } from '../components/AppOverlayContext';
import { CitationLedgerDrawer } from '../components/CitationLedgerDrawer';
import { CohortsPanel } from '../components/CohortsPanel';
import {
  AnalysisRunState,
  LiveAnalysisProgress,
  applyAnalysisStreamEvent,
  createInitialAnalysisState,
} from '../components/LiveAnalysisProgress';
import { PolarUniverseChart } from '../components/PolarUniverseChart';
import { RichMarkdown } from '../components/RichMarkdown';
import { SharedUniverseChart } from '../components/SharedUniverseChart';
import { TimelineChart } from '../components/TimelineChart';
import { BootstrapData, CitationLedgerData, SharedPerson, UniverseNode } from '../types';

interface Props {
  bootstrap: BootstrapData;
  thinkerId: number;
  compareWithId: number | null;
  onChangeThinker: (id: number) => void;
  onChangeCompareWith: (id: number | null) => void;
  onPushToReferee: (thinkerId: number) => void;
}

export const UniverseWorkspace: React.FC<Props> = ({
  bootstrap,
  thinkerId,
  compareWithId,
  onChangeThinker,
  onChangeCompareWith,
  onPushToReferee,
}) => {
  const { openInlineCitation } = useAppOverlay();
  const [subTab, setSubTab] = useState<'universe' | 'people' | 'works' | 'timeline' | 'texts' | 'essay' | 'memos' | 'cohorts'>('universe');
  const [sharedTab, setSharedTab] = useState<'shared' | 'works' | 'essay'>('shared');

  // Filter bar state (exact media_0.jpg controls)
  const [minEvents, setMinEvents] = useState(1);
  const [includeSelf, setIncludeSelf] = useState(false);
  const [topN, setTopN] = useState(60);
  const [rankBy, setRankBy] = useState('engagement_importance');
  const [yearFrom, setYearFrom] = useState('');
  const [yearTo, setYearTo] = useState('');
  const [whereLocs, setWhereLocs] = useState<string[]>([]);
  const [howCited, setHowCited] = useState<string[]>([]);
  const [searchQ, setSearchQ] = useState('');

  const [universeData, setUniverseData] = useState<any | null>(null);
  const [sharedData, setSharedData] = useState<any | null>(null);
  const [loading, setLoading] = useState(false);

  // Citation Ledger Drawer state
  const [ledgerPrimary, setLedgerPrimary] = useState<CitationLedgerData | null>(null);
  const [ledgerSecondary, setLedgerSecondary] = useState<CitationLedgerData | null>(null);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [selectedNodeKey, setSelectedNodeKey] = useState<string | null>(null);
  const [pinnedKeys, setPinnedKeys] = useState<Record<string, boolean>>({});
  const [synthRun, setSynthRun] = useState<AnalysisRunState | null>(null);
  const [synthKind, setSynthKind] = useState<'universe_essay' | 'shared_essay' | null>(null);
  const synthCtrl = useRef<AbortController | null>(null);
  const synthBusy = synthRun?.status === 'running';

  useEffect(() => () => synthCtrl.current?.abort(), []);

  const loadUniverse = async () => {
    setLoading(true);
    try {
      if (compareWithId) {
        const res = await api.getSharedUniverse(thinkerId, compareWithId, {
          min_events: minEvents,
          include_self: includeSelf,
          top_n: topN,
          search_q: searchQ,
        });
        setSharedData(res);
      } else {
        const res = await api.getUniverse(thinkerId, {
          min_events: minEvents,
          include_self: includeSelf,
          top_n: topN,
          rank_by: rankBy,
          year_from: yearFrom || undefined,
          year_to: yearTo || undefined,
          where_locs: whereLocs.join(','),
          how_cited: howCited.join(','),
          search_q: searchQ,
        });
        setUniverseData(res);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadUniverse();
  }, [thinkerId, compareWithId, minEvents, includeSelf, topN, rankBy, yearFrom, yearTo, whereLocs, howCited, searchQ]);

  const toggleArr = (arr: string[], setter: React.Dispatch<React.SetStateAction<string[]>>, val: string) => {
    setter(arr.includes(val) ? arr.filter((x) => x !== val) : [...arr, val]);
  };

  const resetFilters = () => {
    setMinEvents(1);
    setIncludeSelf(false);
    setTopN(60);
    setRankBy('engagement_importance');
    setYearFrom('');
    setYearTo('');
    setWhereLocs([]);
    setHowCited([]);
    setSearchQ('');
  };

  const openSingleLedger = async (srcId: number, targetId: number | null, targetName: string, key?: string) => {
    setSelectedNodeKey(key || null);
    setLedgerSecondary(null);
    setLedgerLoading(true);
    try {
      const res = await api.getLedger(srcId, targetId, targetName);
      setLedgerPrimary(res);
    } finally {
      setLedgerLoading(false);
    }
  };

  const openDualLedger = async (person: SharedPerson) => {
    if (!compareWithId) return;
    setSelectedNodeKey(person.key);
    setLedgerLoading(true);
    try {
      const [lA, lB] = await Promise.all([
        api.getLedger(thinkerId, person.thinker_id, person.name),
        api.getLedger(compareWithId, person.thinker_id, person.name),
      ]);
      setLedgerPrimary(lA);
      setLedgerSecondary(lB);
    } finally {
      setLedgerLoading(false);
    }
  };

  const cancelEssay = () => {
    synthCtrl.current?.abort();
    synthCtrl.current = null;
    setSynthRun((prev) =>
      prev ? { ...prev, status: 'cancelled', phase: 'cancelled', elapsedMs: Date.now() - prev.startedAt } : null
    );
  };

  const synthesizeEssay = async (kind: 'universe_essay' | 'shared_essay') => {
    synthCtrl.current?.abort();
    const ctrl = new AbortController();
    synthCtrl.current = ctrl;
    setSynthKind(kind);
    setSynthRun(
      createInitialAnalysisState([
        { id: 'context', title: 'Compile citation-universe metrics & flanks', status: 'running' },
        { id: 'llm', title: kind === 'shared_essay' ? 'Synthesize shared universe essay' : 'Synthesize citation universe essay', status: 'pending' },
      ])
    );
    try {
      await api.streamGenerateMemo(
        {
          kind,
          source_thinker_id: thinkerId,
          target_thinker_id: kind === 'shared_essay' ? compareWithId : null,
        },
        (ev) => {
          setSynthRun((prev) => (prev ? applyAnalysisStreamEvent(prev, ev) : prev));
          if (ev.type === 'done') {
            loadUniverse();
          }
        },
        ctrl.signal
      );
    } catch (e: any) {
      if (e?.name === 'AbortError' || ctrl.signal.aborted) return;
      setSynthRun((prev) =>
        prev
          ? { ...prev, status: 'error', phase: 'error', error: e?.message || 'Failed to synthesize essay', elapsedMs: Date.now() - prev.startedAt }
          : null
      );
    } finally {
      if (synthCtrl.current === ctrl) synthCtrl.current = null;
    }
  };

  const eligibleThinkers = bootstrap.thinkers.filter((t) => t.outgoing_events_count > 0 || t.local_works_count > 0);

  return (
    <div className="max-w-[1440px] mx-auto px-5 py-4 space-y-4">
      {/* ================= HEADER: OUTWARD FROM THE TEXTS WE HOLD (media_0 & media_4) ================= */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="text-[10px] uppercase tracking-[0.12em] text-[#7c8599] font-semibold">
            OUTWARD FROM THE TEXTS WE HOLD
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={thinkerId}
              onChange={(e) => {
                onChangeThinker(Number(e.target.value));
                setLedgerPrimary(null);
                setLedgerSecondary(null);
              }}
              className="bg-transparent text-[22px] font-semibold text-[#f1f4f9] focus:outline-none cursor-pointer pr-2 border-b border-transparent hover:border-[#354059]"
            >
              {eligibleThinkers.map((t) => (
                <option key={t.id} value={t.id} className="bg-[#141821] text-[13px]">
                  {t.name} ({t.outgoing_events_count} events)
                </option>
              ))}
            </select>

            {compareWithId && sharedData && (
              <>
                <span className="text-[20px] text-[#5aa0ff] font-light">∩</span>
                <span className="text-[22px] font-semibold text-[#f1f4f9]">{sharedData.thinker_b.name}</span>
                <button
                  onClick={() => onChangeCompareWith(null)}
                  className="text-[11px] px-2 py-0.5 rounded bg-[#1c2230] border border-[#2d3548] text-[#9aa3b5] hover:text-white"
                >
                  Exit A ∩ B
                </button>
              </>
            )}
          </div>

          {!compareWithId && universeData && (
            <div className="text-[11.5px] text-[#8b94a6] tabular-nums">
              {universeData.summary.total_references.toLocaleString()} references ·{' '}
              {universeData.summary.total_events.toLocaleString()} citation events ·{' '}
              {universeData.summary.total_persons} researchers ·{' '}
              {universeData.summary.texts_read} of {universeData.summary.texts_held} held papers parsed ·{' '}
              {universeData.summary.texts_in_scope} in scope ·{' '}
              {universeData.summary.unresolved_citations} unresolved ·{' '}
              <span className="text-[#c7cedc] font-medium">{universeData.summary.memos_count} citation memos</span>
            </div>
          )}

          {compareWithId && sharedData && (
            <div className="text-[11.5px] text-[#8b94a6] tabular-nums">
              Jaccard overlap: <strong className="text-[#dce2ed]">researchers {sharedData.jaccard.persons_pct}%</strong> ·{' '}
              <strong className="text-[#dce2ed]">works {sharedData.jaccard.works_pct}%</strong> ·{' '}
              {sharedData.jaccard.shared_persons_total} shared researchers · {sharedData.jaccard.shared_works_total} shared papers
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => onPushToReferee(thinkerId)}
            className="px-3 py-1.5 rounded bg-[#171c26] border border-[#2c3547] hover:bg-[#1f2634] text-[12px] text-[#dce2ed]"
          >
            Push to the Referee ↗
          </button>
        </div>
      </div>

      {/* ================= PRECISION FILTER BAR (exact media_0.jpg) ================= */}
      <div className="bg-[#12151d] border border-[#222836] rounded-lg px-3.5 py-2.5 space-y-2 text-[11.5px]">
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-1.5 text-[#8b94a6]">
            At least
            <input
              type="number"
              min={1}
              max={50}
              value={minEvents}
              onChange={(e) => setMinEvents(Math.max(1, Number(e.target.value) || 1))}
              className="w-12 bg-[#0d1016] border border-[#283042] rounded px-1.5 py-0.5 text-[#eef1f7] tabular-nums"
            />
            events
          </label>
          <label className="flex items-center gap-1.5 text-[#aeb6c7] cursor-pointer">
            <input type="checkbox" checked={includeSelf} onChange={(e) => setIncludeSelf(e.target.checked)} className="accent-[#4f95ff]" />
            Self-citations
          </label>
          <label className="flex items-center gap-1.5 text-[#8b94a6]">
            Top
            <input
              type="number"
              min={10}
              max={200}
              value={topN}
              onChange={(e) => setTopN(Math.max(10, Number(e.target.value) || 60))}
              className="w-14 bg-[#0d1016] border border-[#283042] rounded px-1.5 py-0.5 text-[#eef1f7] tabular-nums"
            />
          </label>
          {!compareWithId && (
            <>
              <label className="flex items-center gap-1.5 text-[#8b94a6]">
                Rank by
                <select
                  value={rankBy}
                  onChange={(e) => setRankBy(e.target.value)}
                  className="bg-[#0d1016] border border-[#283042] rounded px-2 py-0.5 text-[#eef1f7]"
                >
                  <option value="engagement_importance">Engagement importance</option>
                  <option value="total_citations">Total citations</option>
                  <option value="breadth_texts">Breadth (texts citing)</option>
                  <option value="first_cited_year">First cited year</option>
                </select>
              </label>
              <label className="flex items-center gap-1.5 text-[#8b94a6]">
                Years
                <input
                  value={yearFrom}
                  onChange={(e) => setYearFrom(e.target.value)}
                  placeholder="from"
                  className="w-14 bg-[#0d1016] border border-[#283042] rounded px-1.5 py-0.5 text-[#eef1f7] tabular-nums"
                />
                –
                <input
                  value={yearTo}
                  onChange={(e) => setYearTo(e.target.value)}
                  placeholder="to"
                  className="w-14 bg-[#0d1016] border border-[#283042] rounded px-1.5 py-0.5 text-[#eef1f7] tabular-nums"
                />
              </label>
            </>
          )}
          <button onClick={resetFilters} className="inline-flex items-center gap-1 text-[#8b94a6] hover:text-white ml-auto">
            <RotateCcw className="w-3 h-3" /> Reset
          </button>
        </div>

        {!compareWithId && universeData && (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[11px] pt-1 border-t border-[#1c212e]">
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-[#6d7688] mr-1">Where</span>
              {['in_text', 'related_work', 'method', 'experiments', 'proofs', 'footnotes'].map((loc) => {
                const cnt = universeData.summary.where_counts?.[loc] || 0;
                const active = whereLocs.includes(loc);
                return (
                  <button
                    key={loc}
                    onClick={() => toggleArr(whereLocs, setWhereLocs, loc)}
                    className={`px-2 py-0.5 rounded border tabular-nums ${
                      active
                        ? 'bg-[#1f2e4a] border-[#4f95ff] text-[#9ec2ff]'
                        : 'bg-[#151923] border-[#242a38] text-[#9aa3b5] hover:text-white'
                    }`}
                  >
                    {loc.replace('_', ' ')} <span className="opacity-65">{cnt}</span>
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-[#6d7688] mr-1">How</span>
              {['explicit', 'parenthetical', 'baseline_table', 'not_named'].map((how) => {
                const cnt = universeData.summary.how_counts?.[how] || 0;
                const active = howCited.includes(how);
                return (
                  <button
                    key={how}
                    onClick={() => toggleArr(howCited, setHowCited, how)}
                    className={`px-2 py-0.5 rounded border tabular-nums ${
                      active
                        ? 'bg-[#1f2e4a] border-[#4f95ff] text-[#9ec2ff]'
                        : 'bg-[#151923] border-[#242a38] text-[#9aa3b5] hover:text-white'
                    }`}
                  >
                    {how.replace('_', ' ')} <span className="opacity-65">{cnt}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* ================= SUB-TABS + COMPARE WITH... + SEARCH ================= */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1f2430] pb-2">
        {!compareWithId ? (
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                ['universe', 'Universe'],
                ['people', 'People'],
                ['works', 'Works'],
                ['timeline', 'Timeline'],
                ['texts', 'Texts'],
                ['essay', 'Essay'],
                ['memos', `Memos (${universeData?.memos?.length || 0})`],
                ['cohorts', `Cohorts (${universeData?.cohorts?.length || 0})`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                onClick={() => setSubTab(id)}
                className={`px-3 py-1.5 text-[12.5px] font-medium border-b-2 transition-colors ${
                  subTab === id ? 'border-[#5aa0ff] text-white' : 'border-transparent text-[#8b94a6] hover:text-[#dce2ed]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        ) : (
          <div className="flex items-center gap-1">
            {(
              [
                ['shared', 'Shared universe'],
                ['works', `Shared works (${sharedData?.shared_works?.length || 0})`],
                ['essay', 'Essay'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                onClick={() => setSharedTab(id)}
                className={`px-3 py-1.5 text-[12.5px] font-medium border-b-2 ${
                  sharedTab === id ? 'border-[#5aa0ff] text-white' : 'border-transparent text-[#8b94a6] hover:text-[#dce2ed]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        <div className="flex items-center gap-2.5">
          <select
            value={compareWithId || ''}
            onChange={(e) => onChangeCompareWith(e.target.value ? Number(e.target.value) : null)}
            className="bg-[#141822] border border-[#2a3245] rounded px-2.5 py-1 text-[12px] text-[#dce2ed]"
          >
            <option value="">Compare with… (A ∩ B)</option>
            {eligibleThinkers
              .filter((t) => t.id !== thinkerId)
              .map((t) => (
                <option key={t.id} value={t.id}>
                  ∩ {t.name} ({t.outgoing_events_count} events)
                </option>
              ))}
          </select>

          <input
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
            placeholder="Search persons, works, texts…"
            className="w-56 bg-[#11141c] border border-[#242a38] rounded px-2.5 py-1 text-[12px] text-[#eef1f7]"
          />
        </div>
      </div>

      {loading && <div className="py-12 text-center text-[#8b94a6]">Computing citation universe…</div>}

      {/* ================= SHARED UNIVERSE MODE (A ∩ B) ================= */}
      {!loading && compareWithId && sharedData && (
        <div className="space-y-4">
          {sharedTab === 'shared' && (
            <>
              <SharedUniverseChart
                thinkerA={sharedData.thinker_a}
                thinkerB={sharedData.thinker_b}
                textsA={sharedData.summary_a.texts_in_scope}
                textsB={sharedData.summary_b.texts_in_scope}
                crossCitations={sharedData.cross_citations}
                onlyA={sharedData.only_a}
                onlyB={sharedData.only_b}
                sharedPersons={sharedData.shared_persons}
                onSelectShared={(p) => openDualLedger(p)}
                onSelectOnly={(side, node) =>
                  openSingleLedger(side === 'a' ? thinkerId : compareWithId, node.thinker_id, node.name, node.key)
                }
              />

              {/* Shared Persons Table matching bottom of media_4,5,10,11 */}
              <div className="bg-[#11141a] border border-[#232834] rounded-lg overflow-x-auto">
                <div className="px-4 py-2.5 border-b border-[#1f2430] text-[12px] text-[#dce2ed] font-medium">
                  Shared researchers ({sharedData.shared_persons.length}) · events / texts per researcher
                </div>
                <table className="w-full text-left border-collapse text-[12px]">
                  <thead>
                    <tr className="border-b border-[#1f2430] text-[10.5px] uppercase text-[#7c8599] bg-[#131720]">
                      <th className="py-2 px-4">Researcher</th>
                      <th className="py-2 px-3 text-right">{sharedData.thinker_a.name.split(' ').slice(-1)[0]} events</th>
                      <th className="py-2 px-3 text-right">{sharedData.thinker_b.name.split(' ').slice(-1)[0]} events</th>
                      <th className="py-2 px-3 text-right">Min ↓</th>
                      <th className="py-2 px-3 text-right">Sum</th>
                      <th className="py-2 px-3 text-center">Held</th>
                      <th className="py-2 px-3 text-center">Referee</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1b202b]">
                    {sharedData.shared_persons.map((p: SharedPerson) => (
                      <tr key={p.key} onClick={() => openDualLedger(p)} className="hover:bg-[#161b26] cursor-pointer">
                        <td className="py-2 px-4 font-medium text-[#eef1f7]">{p.name}</td>
                        <td className="py-2 px-3 text-right tabular-nums text-[#cfd5e2]">
                          {p.a_events} <span className="text-[#6d7688]">/ {p.a_texts}</span>
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums text-[#cfd5e2]">
                          {p.b_events} <span className="text-[#6d7688]">/ {p.b_texts}</span>
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums font-semibold text-white">{p.min_events}</td>
                        <td className="py-2 px-3 text-right tabular-nums text-[#aeb6c7]">{p.sum_events}</td>
                        <td className="py-2 px-3 text-center text-[11px] text-[#d96b52]">{p.held ? 'Yes ↗' : '—'}</td>
                        <td className="py-2 px-3 text-center text-[11px] text-[#7ab3ff]">{p.referee ? 'Yes' : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {sharedTab === 'works' && (
            /* Exact Shared Works Table from media_8.jpg! */
            <div className="bg-[#11141a] border border-[#232834] rounded-lg overflow-x-auto">
              <table className="w-full text-left border-collapse text-[12px]">
                <thead>
                  <tr className="border-b border-[#1f2430] text-[10.5px] uppercase text-[#7c8599] bg-[#131720]">
                    <th className="py-2.5 px-4">Work</th>
                    <th className="py-2.5 px-3">Year</th>
                    <th className="py-2.5 px-3 text-right">{sharedData.thinker_a.name.split(' ').slice(-1)[0]} events</th>
                    <th className="py-2.5 px-3 text-right">{sharedData.thinker_b.name.split(' ').slice(-1)[0]} events</th>
                    <th className="py-2.5 px-3 text-right">Min ↓</th>
                    <th className="py-2.5 px-3 text-right">Sum</th>
                    <th className="py-2.5 px-3 text-center">Held</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1b202b]">
                  {sharedData.shared_works.map((w: any) => (
                    <tr key={w.key} className="hover:bg-[#161b26]">
                      <td className="py-2.5 px-4">
                        <div className="text-[#eef1f7] font-medium">{w.title}</div>
                        <div className="text-[11px] text-[#7c8599]">{w.author_name}</div>
                      </td>
                      <td className="py-2.5 px-3 text-[#9aa3b5] tabular-nums">{w.year}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-[#cfd5e2]">{w.a_events} / {w.a_texts}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-[#cfd5e2]">{w.b_events} / {w.b_texts}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums font-semibold text-white">{w.min_events}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-[#aeb6c7]">{w.sum_events}</td>
                      <td className="py-2.5 px-3 text-center text-[11px] text-[#7ab3ff]">{w.held ? 'Held ↗' : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {sharedTab === 'essay' && (
            <div className="bg-[#12151d] border border-[#232834] rounded-lg p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-[16px] font-semibold text-[#eef1f7]">
                  {sharedData.essay?.title || `Shared Canon Analysis: ${sharedData.thinker_a.name} ∩ ${sharedData.thinker_b.name}`}
                </h3>
                <button
                  onClick={() => synthesizeEssay('shared_essay')}
                  disabled={synthBusy}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded bg-[#1d2840] border border-[#344e80] text-[#8bc0ff] text-[11.5px] disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5" /> {synthBusy ? 'Synthesizing…' : 'Synthesize / Refresh Essay'}
                </button>
              </div>
              {synthKind === 'shared_essay' && synthRun && (synthRun.status === 'running' || synthRun.status === 'error' || synthRun.status === 'cancelled') && (
                <LiveAnalysisProgress
                  state={synthRun}
                  title="Shared Citation Universe Essay"
                  onCancel={cancelEssay}
                  onRetry={() => synthesizeEssay('shared_essay')}
                />
              )}
              <RichMarkdown
                content={
                  (synthKind === 'shared_essay' && synthRun?.streamText) ||
                  sharedData.essay?.content_markdown ||
                  'Click **Synthesize / Refresh Essay** to generate a comparative synthesis of the shared canon and exclusive flanks.'
                }
                onPreviewCitation={openInlineCitation}
              />
            </div>
          )}
        </div>
      )}

      {/* ================= SINGLE THINKER UNIVERSE TABS ================= */}
      {!loading && !compareWithId && universeData && (
        <>
          {/* Source Engagement Ribbon (exact media_0.jpg & media_14.jpg!) */}
          {(subTab === 'universe' || subTab === 'people') && (
            <div className="bg-[#12151d] border border-[#232834] rounded-lg p-3.5 space-y-2.5">
              <div className="flex items-center justify-between text-[11.5px]">
                <div>
                  <span className="font-semibold text-[#eef1f7]">Source engagement</span>
                  <span className="text-[#8b94a6] ml-2 tabular-nums">
                    {universeData.source_engagement.assessed_works} of {universeData.source_engagement.total_cited_works} cited works assessed
                  </span>
                </div>
                <button onClick={() => setSubTab('works')} className="text-[#7ab3ff] hover:underline text-[11.5px]">
                  Explore cited works →
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                {universeData.source_engagement.featured_central.map((fw: any) => (
                  <div
                    key={fw.key}
                    onClick={() => openSingleLedger(thinkerId, fw.thinker_id, fw.author_name)}
                    className="bg-[#161a24] border border-[#252c3c] hover:border-[#4f95ff]/60 rounded-md p-2.5 cursor-pointer transition-colors"
                  >
                    <span className={`inline-block px-1.5 py-0.2 rounded text-[10px] font-medium capitalize depth-${fw.deepest_engagement}`}>
                      {fw.deepest_engagement}
                    </span>
                    <div className="text-[12px] font-medium text-[#eef1f7] mt-1 line-clamp-2">{fw.title}</div>
                    <div className="text-[10.5px] text-[#8b94a6] mt-0.5">{fw.author_name} ({fw.year}) · {fw.events} events</div>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-4 text-[11px] text-[#8b94a6] tabular-nums">
                {[
                  ['Central', universeData.source_engagement.counts.central, '#5aa0ff'],
                  ['Substantive', universeData.source_engagement.counts.substantive, '#3d72c7'],
                  ['Supporting', universeData.source_engagement.counts.supporting, '#385587'],
                  ['Passing mention', universeData.source_engagement.counts.passing, '#2a3954'],
                ].map(([lbl, cnt, col]) => (
                  <span key={String(lbl)} className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: String(col) }} />
                    {lbl} <strong className="text-[#dce2ed]">{cnt}</strong>
                  </span>
                ))}
              </div>
            </div>
          )}

          {subTab === 'universe' && (
            <PolarUniverseChart
              thinkerName={universeData.thinker.name}
              textsInScope={universeData.summary.texts_in_scope}
              totalPersons={universeData.summary.total_persons}
              yearMin={universeData.summary.year_min}
              yearMax={universeData.summary.year_max}
              nodes={universeData.nodes}
              selectedKey={selectedNodeKey}
              onSelectNode={(n) => openSingleLedger(thinkerId, n.thinker_id, n.name, n.key)}
            />
          )}

          {subTab === 'people' && (
            /* Exact People Table from media_14.jpg with Depth blurbs & How Cited stance pills! */
            <div className="bg-[#11141a] border border-[#232834] rounded-lg overflow-x-auto">
              <table className="w-full text-left border-collapse text-[12px]">
                <thead>
                  <tr className="border-b border-[#222836] text-[10.5px] uppercase text-[#7c8599] bg-[#141821]">
                    <th className="py-2.5 px-3 w-48">Researcher</th>
                    <th className="py-2.5 px-3">Depth of engagement ↓</th>
                    <th className="py-2.5 px-2 text-right">Citations</th>
                    <th className="py-2.5 px-2 text-right">In texts</th>
                    <th className="py-2.5 px-2 text-right">Works</th>
                    <th className="py-2.5 px-2">First–last</th>
                    <th className="py-2.5 px-2 text-center">Held</th>
                    <th className="py-2.5 px-3">How cited</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1c212c]">
                  {[...universeData.nodes]
                    .sort((a: UniverseNode, b: UniverseNode) => Number(!!pinnedKeys[b.key]) - Number(!!pinnedKeys[a.key]))
                    .map((n: UniverseNode) => (
                      <tr
                        key={n.key}
                        onClick={() => openSingleLedger(thinkerId, n.thinker_id, n.name, n.key)}
                        className="hover:bg-[#161b26] cursor-pointer align-top"
                      >
                        <td className="py-3 px-3">
                          <div className="flex items-center gap-1.5">
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setPinnedKeys((p) => ({ ...p, [n.key]: !p[n.key] }));
                              }}
                              className="text-[#647084] hover:text-[#fbbf24]"
                            >
                              <Star className={`w-3.5 h-3.5 ${pinnedKeys[n.key] ? 'fill-[#fbbf24] text-[#fbbf24]' : ''}`} />
                            </button>
                            <span className="font-medium text-[#eef1f7]">{n.name}</span>
                            {n.has_memo && <PenLine className="w-3 h-3 text-[#a78bfa]" />}
                          </div>
                        </td>
                        <td className="py-3 px-3 max-w-md space-y-1">
                          <span className={`inline-block px-1.5 py-0.2 rounded text-[10.5px] font-medium capitalize depth-${n.deepest_engagement}`}>
                            {n.deepest_engagement}
                          </span>
                          <p className="text-[11.5px] text-[#a9b2c4] leading-relaxed">{n.blurb}</p>
                        </td>
                        <td className="py-3 px-2 text-right tabular-nums font-semibold text-[#eef1f7]">{n.events}</td>
                        <td className="py-3 px-2 text-right tabular-nums text-[#c7cedc]">{n.texts_count}</td>
                        <td className="py-3 px-2 text-right tabular-nums text-[#c7cedc]">{n.works_cited}</td>
                        <td className="py-3 px-2 text-[11px] text-[#8b94a6] tabular-nums whitespace-nowrap">
                          {n.first_year === n.last_year ? n.first_year : `${n.first_year}–${n.last_year}`}
                        </td>
                        <td className="py-3 px-2 text-center text-[11px] text-[#d96b52]">{n.held ? 'Yes ↗' : '—'}</td>
                        <td className="py-3 px-3">
                          <div className="flex flex-wrap gap-1">
                            {Object.entries(n.stances).map(([st, cnt]) => (
                              <span key={st} className="px-1.5 py-0.5 rounded bg-[#1b202c] border border-[#2a3142] text-[10.5px] text-[#b4bccb] tabular-nums">
                                {st.replace('_', '-')} {cnt}
                              </span>
                            ))}
                          </div>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}

          {subTab === 'works' && (
            <div className="bg-[#11141a] border border-[#232834] rounded-lg overflow-x-auto">
              <table className="w-full text-left border-collapse text-[12px]">
                <thead>
                  <tr className="border-b border-[#222836] text-[10.5px] uppercase text-[#7c8599] bg-[#141821]">
                    <th className="py-2.5 px-4">Cited Work</th>
                    <th className="py-2.5 px-3">Depth</th>
                    <th className="py-2.5 px-3">Year</th>
                    <th className="py-2.5 px-3 text-right">Events</th>
                    <th className="py-2.5 px-3 text-right">In Texts</th>
                    <th className="py-2.5 px-3">Rationale</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1c212c]">
                  {universeData.works.map((w: any) => (
                    <tr
                      key={w.key}
                      onClick={() => openSingleLedger(thinkerId, w.thinker_id, w.author_name)}
                      className="hover:bg-[#161b26] cursor-pointer"
                    >
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-[#eef1f7]">{w.title}</div>
                        <div className="text-[11px] text-[#7c8599]">{w.author_name}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <span className={`px-1.5 py-0.5 rounded text-[10.5px] capitalize depth-${w.deepest_engagement}`}>{w.deepest_engagement}</span>
                      </td>
                      <td className="py-2.5 px-3 text-[#9aa3b5] tabular-nums">{w.year}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums font-semibold text-white">{w.events}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-[#aeb6c7]">{w.texts_count}</td>
                      <td className="py-2.5 px-3 text-[11.5px] text-[#9aa3b5] max-w-md">{w.rationale}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {subTab === 'timeline' && (
            <TimelineChart
              thinkerName={universeData.thinker.name}
              timeline={universeData.timeline}
              onSelectPerson={(row) => openSingleLedger(thinkerId, row.thinker_id, row.name)}
            />
          )}

          {subTab === 'texts' && (
            <div className="bg-[#11141a] border border-[#232834] rounded-lg overflow-x-auto">
              <table className="w-full text-left border-collapse text-[12px]">
                <thead>
                  <tr className="border-b border-[#222836] text-[10.5px] uppercase text-[#7c8599] bg-[#141821]">
                    <th className="py-2.5 px-4">Held Source Paper</th>
                    <th className="py-2.5 px-3">Year</th>
                    <th className="py-2.5 px-3">Venue</th>
                    <th className="py-2.5 px-3 text-right">Events Extracted</th>
                    <th className="py-2.5 px-3 text-right">Ref Coverage</th>
                    <th className="py-2.5 px-3">Audit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1c212c]">
                  {universeData.texts.map((t: any) => (
                    <tr key={t.id} className="hover:bg-[#161b26]">
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-[#eef1f7]">{t.title}</div>
                        <div className="text-[10.5px] font-mono text-[#7c8ca8]">{t.bib_key}</div>
                      </td>
                      <td className="py-2.5 px-3 tabular-nums text-[#9aa3b5]">{t.year}</td>
                      <td className="py-2.5 px-3 text-[#8b94a6]">{t.venue}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-white font-semibold">{t.citation_events_extracted}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-[#aeb6c7]">
                        {t.extracted_ref_count}/{t.declared_ref_count}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className={`px-1.5 py-0.5 rounded text-[10px] ${t.verification_status === 'ok' ? 'bg-[#122b22] text-[#4ade80]' : 'bg-[#2b2216] text-[#fbbf24]'}`}>
                          {t.verification_status.toUpperCase()}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {subTab === 'essay' && (
            <div className="bg-[#12151d] border border-[#232834] rounded-lg p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-[16px] font-semibold text-[#eef1f7]">
                  {universeData.essay?.title || `${universeData.thinker.name}'s Citation Universe Essay`}
                </h3>
                <button
                  onClick={() => synthesizeEssay('universe_essay')}
                  disabled={synthBusy}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded bg-[#1d2840] border border-[#344e80] text-[#8bc0ff] text-[11.5px] disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5" /> {synthBusy ? 'Synthesizing…' : 'Synthesize / Update Essay'}
                </button>
              </div>
              {synthKind === 'universe_essay' && synthRun && (synthRun.status === 'running' || synthRun.status === 'error' || synthRun.status === 'cancelled') && (
                <LiveAnalysisProgress
                  state={synthRun}
                  title="Citation Universe Essay"
                  onCancel={cancelEssay}
                  onRetry={() => synthesizeEssay('universe_essay')}
                />
              )}
              <RichMarkdown
                content={
                  (synthKind === 'universe_essay' && synthRun?.streamText) ||
                  universeData.essay?.content_markdown ||
                  'Click **Synthesize / Update Essay** to build an analytical synthesis of this citation universe.'
                }
                onPreviewCitation={openInlineCitation}
              />
            </div>
          )}

          {subTab === 'memos' && (
            <div className="space-y-3">
              <div className="text-[12px] text-[#8b94a6]">
                Click any researcher circle in the Universe or People tab and press <strong>memo</strong> inside the Citation Ledger to generate a deep pair memo.
              </div>
              {universeData.memos.length === 0 && (
                <div className="bg-[#11141a] border border-[#232834] rounded-lg p-6 text-center text-[#7c8599]">
                  No citation memos filed yet for {universeData.thinker.name}.
                </div>
              )}
              {universeData.memos.map((m: any) => (
                <div key={m.id} className="bg-[#12151d] border border-[#242b3a] rounded-lg p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="font-semibold text-[#eef1f7] text-[14px]">{m.title}</div>
                    <span className="text-[11px] text-[#7c8599]">{m.updated_at} · {m.model_used}</span>
                  </div>
                  <RichMarkdown content={m.content_markdown} compact onPreviewCitation={openInlineCitation} />
                </div>
              ))}
            </div>
          )}

          {subTab === 'cohorts' && (
            <CohortsPanel
              sourceThinkerId={thinkerId}
              sourceThinkerName={universeData.thinker.name}
              cohorts={universeData.cohorts || []}
              schools={bootstrap.schools}
              thinkers={bootstrap.thinkers}
              onRefresh={loadUniverse}
              onOpenLedger={(tid, name) => openSingleLedger(thinkerId, tid, name)}
            />
          )}
        </>
      )}

      {/* ================= SLIDE-OVER CITATION LEDGER DRAWER ================= */}
      <CitationLedgerDrawer
        ledger={ledgerPrimary}
        secondaryLedger={ledgerSecondary}
        loading={ledgerLoading}
        onClose={() => {
          setLedgerPrimary(null);
          setLedgerSecondary(null);
          setSelectedNodeKey(null);
        }}
        onMemoCreated={() => loadUniverse()}
      />
    </div>
  );
};
