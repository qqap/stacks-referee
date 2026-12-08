import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  FolderPlus,
  Plus,
  Search,
  Sparkles,
  Star,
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
import { RichMarkdown } from '../components/RichMarkdown';
import { BootstrapData, Bundle, WorkRow } from '../types';

interface Props {
  bootstrap: BootstrapData;
  selectedThinkerId: number | null;
  onSelectThinkerProfile: (id: number | null) => void;
  onOpenUniverse: (thinkerId: number, compareWithId?: number | null) => void;
  onOpenReferee: (thinkerId: number) => void;
  onRefreshBootstrap: () => void;
}

export const LibraryWorkspace: React.FC<Props> = ({
  bootstrap,
  selectedThinkerId,
  onSelectThinkerProfile,
  onOpenUniverse,
  onOpenReferee,
  onRefreshBootstrap,
}) => {
  const { openPdfPreview, openInlineCitation, showToast } = useAppOverlay();
  // Search & faceted filter state
  const [q, setQ] = useState('');
  const [lookIn, setLookIn] = useState<'full_text' | 'metadata' | 'authors'>('full_text');
  const [kind, setKind] = useState('all');
  const [authorFilter, setAuthorFilter] = useState('');
  const [excludeAuthor, setExcludeAuthor] = useState('');
  const [venueFilter, setVenueFilter] = useState('');
  const [venueTier, setVenueTier] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [yearFrom, setYearFrom] = useState<number | undefined>();
  const [yearTo, setYearTo] = useState<number | undefined>();
  const [hideBundled, setHideBundled] = useState(false);
  const [sortBy, setSortBy] = useState('usual');

  const [worksData, setWorksData] = useState<{ total: number; kind_counts: Record<string, number>; items: WorkRow[]; facets: any } | null>(null);
  const [loadingWorks, setLoadingWorks] = useState(false);

  // Thinker profile view (media_1.jpg & media_2.jpg)
  const [profile, setProfile] = useState<any | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [showShifts, setShowShifts] = useState(true);
  const [showObjections, setShowObjections] = useState(true);

  // Claim Re-Reader ("Re-read a claim about [Entity]", bottom of media_1.jpg)
  const [claimText, setClaimText] = useState('');
  const [claimResult, setClaimResult] = useState<any | null>(null);
  const [claimBusy, setClaimBusy] = useState(false);

  // Selected paper reader drawer
  const [openWork, setOpenWork] = useState<any | null>(null);

  // Right-rail Bundles
  const [selectedBundleId, setSelectedBundleId] = useState<number>(bootstrap.bundles[0]?.id || 0);
  const [bundleSearch, setBundleSearch] = useState('');
  const [bundleInnerFilter, setBundleInnerFilter] = useState('');
  const [showNewBundle, setShowNewBundle] = useState(false);
  const [newBundleName, setNewBundleName] = useState('');
  const [bundleExport, setBundleExport] = useState<{ name: string; markdown: string; bibtex: string } | null>(null);

  const activeBundle: Bundle | undefined =
    bootstrap.bundles.find((b) => b.id === selectedBundleId) || bootstrap.bundles[0];

  const fetchWorks = async () => {
    setLoadingWorks(true);
    try {
      const data = await api.searchWorks({
        q,
        look_in: lookIn,
        kind,
        author: authorFilter,
        exclude_author: excludeAuthor,
        venue: venueFilter,
        venue_tier: venueTier,
        tag: tagFilter,
        year_from: yearFrom,
        year_to: yearTo,
        hide_bundled: hideBundled,
        sort_by: sortBy,
      });
      setWorksData(data);
    } finally {
      setLoadingWorks(false);
    }
  };

  useEffect(() => {
    fetchWorks();
  }, [q, lookIn, kind, authorFilter, excludeAuthor, venueFilter, venueTier, tagFilter, yearFrom, yearTo, hideBundled, sortBy]);

  useEffect(() => {
    if (!selectedThinkerId) {
      setProfile(null);
      return;
    }
    setLoadingProfile(true);
    api
      .getThinkerProfile(selectedThinkerId)
      .then((res) => setProfile(res))
      .finally(() => setLoadingProfile(false));
  }, [selectedThinkerId]);

  const clearFilters = () => {
    setQ('');
    setAuthorFilter('');
    setExcludeAuthor('');
    setVenueFilter('');
    setVenueTier('');
    setTagFilter('');
    setYearFrom(undefined);
    setYearTo(undefined);
    setKind('all');
    setHideBundled(false);
  };

  const applySavedView = (query: Record<string, any>) => {
    onSelectThinkerProfile(null);
    clearFilters();
    if (query.q) setQ(query.q);
    if (query.author) setAuthorFilter(query.author);
    if (query.exclude_author) setExcludeAuthor(query.exclude_author);
    if (query.venue_tier) setVenueTier(query.venue_tier);
    if (query.tag) setTagFilter(query.tag);
    if (query.year_from) setYearFrom(query.year_from);
  };

  const handleOpenWork = async (id: number) => {
    const res = await api.getWork(id);
    setOpenWork(res);
    fetchWorks();
  };

  const handleToggleStar = async (e: React.MouseEvent, id: number) => {
    e.stopPropagation();
    await api.toggleStar(id);
    fetchWorks();
  };

  const handleAddToBundle = async (e: React.MouseEvent, workId: number) => {
    e.stopPropagation();
    if (!activeBundle) return;
    await api.addBundleItem(activeBundle.id, workId);
    onRefreshBootstrap();
    fetchWorks();
  };

  const handleCreateBundle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBundleName.trim()) return;
    const b = await api.createBundle({ name: newBundleName.trim(), color: '#5aa0ff' });
    setNewBundleName('');
    setShowNewBundle(false);
    setSelectedBundleId(b.id);
    onRefreshBootstrap();
  };

  const [claimRun, setClaimRun] = useState<AnalysisRunState | null>(null);
  const claimCtrl = useRef<AbortController | null>(null);

  useEffect(() => () => claimCtrl.current?.abort(), []);

  const cancelVerifyClaim = () => {
    claimCtrl.current?.abort();
    claimCtrl.current = null;
    setClaimBusy(false);
    setClaimRun((p) => (p ? { ...p, status: 'cancelled', phase: 'cancelled', elapsedMs: Date.now() - p.startedAt } : null));
  };

  const handleVerifyClaim = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!claimText.trim()) return;
    claimCtrl.current?.abort();
    const ctrl = new AbortController();
    claimCtrl.current = ctrl;
    setClaimBusy(true);
    setClaimRun(
      createInitialAnalysisState([
        { id: 'corpus', title: 'Scan held corpus & citation passages (FTS5)', status: 'running' },
        { id: 'llm', title: 'Verify claim against held copies', status: 'pending' },
      ])
    );
    try {
      await api.streamVerifyClaim(
        { passage: claimText.trim(), thinker_id: selectedThinkerId },
        (ev) => {
          setClaimRun((p) => (p ? applyAnalysisStreamEvent(p, ev) : p));
          if (ev.type === 'done' && ev.result) {
            setClaimResult(ev.result);
          }
        },
        ctrl.signal
      );
    } catch (err: any) {
      if (err?.name === 'AbortError' || ctrl.signal.aborted) return;
      setClaimRun((p) =>
        p ? { ...p, status: 'error', phase: 'error', error: err?.message || 'Claim verification failed', elapsedMs: Date.now() - p.startedAt } : null
      );
    } finally {
      if (claimCtrl.current === ctrl) claimCtrl.current = null;
      setClaimBusy(false);
    }
  };

  const facets = worksData?.facets;
  const maxYearCount = Math.max(1, ...(facets?.years?.map((y: any) => y.count) || [1]));
  const activeFilterCount = [authorFilter, excludeAuthor, venueFilter, venueTier, tagFilter, yearFrom, yearTo].filter(Boolean).length;

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[240px_1fr_300px] min-h-[calc(100vh-48px)] divide-x divide-[#1f2430]">
      {/* ================= LEFT RAIL: FILTERS, YEAR HISTOGRAM, VIEWS, AUTHORS ================= */}
      <aside className="bg-[#0f1218] p-3 space-y-4 overflow-y-auto max-h-[calc(100vh-48px)]">
        <div className="flex items-center justify-between">
          <span className="text-[12px] font-semibold text-[#dce2ed]">Filters</span>
          {activeFilterCount > 0 && (
            <button onClick={clearFilters} className="text-[10.5px] px-1.5 py-0.5 rounded bg-[#1d2433] text-[#7ab3ff] hover:text-white">
              {activeFilterCount} on · clear
            </button>
          )}
        </div>

        {/* Look in */}
        <div className="flex items-center gap-1 text-[10.5px]">
          <span className="text-[#6b7487] mr-1">LOOK IN</span>
          {(['full_text', 'metadata', 'authors'] as const).map((mode) => (
            <button
              key={mode}
              onClick={() => setLookIn(mode)}
              className={`px-1.5 py-0.5 rounded ${lookIn === mode ? 'bg-[#1f293d] text-[#7ab3ff]' : 'text-[#8b94a6] hover:text-white'}`}
            >
              {mode.replace('_', ' ')}
            </button>
          ))}
        </div>

        {/* Interactive YEAR Histogram (exact media_3.jpg!) */}
        {facets?.years && facets.years.length > 0 && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-[#6e778a] font-semibold">
              <span>Year</span>
              {(yearFrom || yearTo) && (
                <button onClick={() => { setYearFrom(undefined); setYearTo(undefined); }} className="text-[#7ab3ff] normal-case">
                  {yearFrom || '…'}–{yearTo || '…'} ×
                </button>
              )}
            </div>
            <div className="flex items-end gap-[2px] h-11 px-1 pt-1 bg-[#131720] rounded border border-[#1f2430]">
              {facets.years.map((pt: { year: number; count: number }) => {
                const h = Math.max(12, Math.round((pt.count / maxYearCount) * 100));
                const inRange = (!yearFrom || pt.year >= yearFrom) && (!yearTo || pt.year <= yearTo);
                return (
                  <button
                    key={pt.year}
                    onClick={(e) => {
                      onSelectThinkerProfile(null);
                      if (e.shiftKey && yearFrom) {
                        setYearTo(Math.max(yearFrom, pt.year));
                        setYearFrom(Math.min(yearFrom, pt.year));
                      } else if (yearFrom === pt.year && yearTo === pt.year) {
                        setYearFrom(undefined);
                        setYearTo(undefined);
                      } else {
                        setYearFrom(pt.year);
                        setYearTo(pt.year);
                      }
                    }}
                    title={`${pt.year}: ${pt.count} papers (click or Shift-click range)`}
                    className="flex-1 h-full flex items-end group"
                  >
                    <span
                      className={`w-full rounded-t-[1px] transition-colors ${
                        inRange ? 'bg-[#5c78a8] group-hover:bg-[#7ab3ff]' : 'bg-[#262c3a]'
                      }`}
                      style={{ height: `${h}%` }}
                    />
                  </button>
                );
              })}
            </div>
            <div className="flex justify-between text-[9.5px] text-[#6b7487] tabular-nums">
              <span>{facets.years[0]?.year}</span>
              <span>click or Shift-click</span>
              <span>{facets.years[facets.years.length - 1]?.year}</span>
            </div>
          </div>
        )}

        {/* AUTHORS YOU LOOK UP (opens Morozov Thinker Profile!) */}
        <div className="space-y-1">
          <div className="text-[10px] uppercase tracking-wider text-[#6e778a] font-semibold">Researchers You Look Up</div>
          <div className="space-y-0.5">
            {bootstrap.thinkers.slice(0, 10).map((t) => (
              <button
                key={t.id}
                onClick={() => onSelectThinkerProfile(selectedThinkerId === t.id ? null : t.id)}
                className={`w-full flex items-center justify-between px-1.5 py-1 rounded text-[11.5px] ${
                  selectedThinkerId === t.id
                    ? 'bg-[#1c263b] text-[#8bc0ff] font-medium'
                    : 'text-[#b8c0d0] hover:bg-[#161a24] hover:text-white'
                }`}
              >
                <span className="truncate">{t.name}</span>
                <span className="text-[10.5px] text-[#6d7688] tabular-nums">{t.local_works_count}</span>
              </button>
            ))}
          </div>
        </div>

        {/* PROJECTS & SAVED VIEWS */}
        <div className="space-y-1">
          <div className="text-[10px] uppercase tracking-wider text-[#6e778a] font-semibold">Projects & Views</div>
          <div className="space-y-0.5">
            {bootstrap.saved_views
              .filter((v) => v.kind === 'project' || v.kind === 'view')
              .map((v) => (
                <button
                  key={v.id}
                  onClick={() => applySavedView(v.query)}
                  className="w-full flex items-center justify-between gap-2 px-1.5 py-1 rounded text-[11.5px] text-[#adb5c6] hover:bg-[#161a24] hover:text-white text-left"
                >
                  <span className="truncate">{v.name}</span>
                  <span className="text-[10.5px] text-[#6b7487] tabular-nums">{v.result_count}</span>
                </button>
              ))}
          </div>
        </div>

        {/* VENUE FACET */}
        {facets?.venues && (
          <div className="space-y-1">
            <div className="text-[10px] uppercase tracking-wider text-[#6e778a] font-semibold">Venue / Publication</div>
            <div className="space-y-0.5">
              {facets.venues.slice(0, 8).map((v: { name: string; count: number }) => (
                <button
                  key={v.name}
                  onClick={() => {
                    onSelectThinkerProfile(null);
                    setVenueFilter(venueFilter === v.name ? '' : v.name);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-1.5 py-0.5 rounded text-[11px] ${
                    venueFilter === v.name ? 'bg-[#1c263b] text-[#7ab3ff]' : 'text-[#9aa3b5] hover:bg-[#161a24] hover:text-white'
                  }`}
                >
                  <span className="truncate">{v.name}</span>
                  <span className="text-[10px] text-[#667084] tabular-nums">{v.count}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* TOP CONCEPTS / TAGS */}
        {facets?.tags && (
          <div className="space-y-1">
            <div className="text-[10px] uppercase tracking-wider text-[#6e778a] font-semibold">Top Concepts</div>
            <div className="space-y-0.5">
              {facets.tags.slice(0, 8).map((tg: { name: string; count: number }) => (
                <button
                  key={tg.name}
                  onClick={() => {
                    onSelectThinkerProfile(null);
                    setTagFilter(tagFilter === tg.name ? '' : tg.name);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-1.5 py-0.5 rounded text-[11px] ${
                    tagFilter === tg.name ? 'bg-[#1c263b] text-[#7ab3ff]' : 'text-[#9aa3b5] hover:bg-[#161a24] hover:text-white'
                  }`}
                >
                  <span className="underline decoration-[#2e3547] underline-offset-2 truncate">{tg.name}</span>
                  <span className="text-[10px] text-[#667084] tabular-nums">{tg.count}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </aside>

      {/* ================= CENTER PANE: CORPUS TABLE OR THINKER PROFILE (media_1,2,3) ================= */}
      <main className="bg-[#0e1014] flex flex-col max-h-[calc(100vh-48px)] overflow-y-auto">
        {selectedThinkerId && profile ? (
          /* ---------- MOROZOV THINKER PROFILE (media_1.jpg & media_2.jpg) ---------- */
          <div className="p-5 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#1f2430] pb-4">
              <div>
                <button
                  onClick={() => onSelectThinkerProfile(null)}
                  className="text-[11px] text-[#7ab3ff] hover:underline mb-1 inline-block"
                >
                  ← Back to Corpus Table
                </button>
                <h1 className="text-[22px] font-semibold text-[#f1f4f9] leading-tight">{profile.thinker.name}</h1>
                <div className="text-[11.5px] text-[#8b94a6] mt-0.5">
                  {profile.holdings.records} local works ({profile.holdings.held} full-text held) · {profile.thinker.years_active} · {profile.thinker.affiliation}
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  onClick={() => onOpenUniverse(profile.thinker.id)}
                  className="px-2.5 py-1.5 rounded bg-[#1b2740] border border-[#35548a] text-[#8cc0ff] hover:bg-[#233457] text-[11.5px] font-medium"
                >
                  Open Citation Universe ↗
                </button>
                <button
                  onClick={() => onOpenReferee(profile.thinker.id)}
                  className="px-2.5 py-1.5 rounded bg-[#1a1f2b] border border-[#2c3447] text-[#d5dce8] hover:bg-[#232a3b] text-[11.5px]"
                >
                  Open in Referee ↗
                </button>
                <button
                  onClick={() => {
                    onSelectThinkerProfile(null);
                    setAuthorFilter(profile.thinker.name);
                  }}
                  className="px-2.5 py-1.5 rounded bg-[#151922] border border-[#262d3d] text-[#aeb6c7] hover:text-white text-[11.5px]"
                >
                  Filter Works ({profile.holdings.records})
                </button>
              </div>
            </div>

            {/* Co-authors */}
            {profile.coauthors?.length > 0 && (
              <div className="grid grid-cols-[100px_1fr] gap-2 text-[11.5px]">
                <span className="text-[#7c8599]">Co-authors</span>
                <div className="flex flex-wrap gap-x-2.5 gap-y-1 text-[#c7cedc]">
                  {profile.coauthors.map((c: any) => (
                    <button
                      key={c.name}
                      onClick={() => c.thinker_id && onSelectThinkerProfile(c.thinker_id)}
                      className="underline decoration-[#333c4f] hover:text-[#7ab3ff]"
                    >
                      {c.name} ({c.count})
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Epistemic Relations Box (IN [ENTITY]'S OWN WORKS — exact media_2.jpg!) */}
            <div className="bg-[#12151d] border border-[#232936] rounded-lg p-4 space-y-3">
              <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-[#7c8599] font-semibold border-b border-[#1e2330] pb-2">
                <span>▼ IN {profile.thinker.name.toUpperCase()}'S OWN WORKS</span>
                <span className="normal-case font-normal">
                  defines {profile.epistemic.defines.length} · criticizes {profile.epistemic.criticizes.length} · builds on {profile.epistemic.builds_on.length} · answers {profile.epistemic.answers.length}
                </span>
              </div>

              {(
                [
                  ['Defines', profile.epistemic.defines, 'text-[#a5c8ff] bg-[#182235] border-[#293c5f]'],
                  ['Criticizes', profile.epistemic.criticizes, 'text-[#fda4af] bg-[#291720] border-[#4f2435]'],
                  ['Builds on', profile.epistemic.builds_on, 'text-[#93c5fd] bg-[#162030] border-[#263854]'],
                  ['Answers', profile.epistemic.answers, 'text-[#6ee7b7] bg-[#142622] border-[#22473e]'],
                ] as const
              ).map(
                ([label, list, cls]) =>
                  list.length > 0 && (
                    <div key={label} className="grid grid-cols-[90px_1fr] gap-2 items-start text-[11.5px]">
                      <span className="text-[#7c8599] pt-0.5">{label}</span>
                      <div className="flex flex-wrap gap-1.5">
                        {list.map((item: any) => (
                          <button
                            key={item.id}
                            onClick={() => item.target_thinker_id && onSelectThinkerProfile(item.target_thinker_id)}
                            className={`px-2 py-0.5 rounded border text-[11px] ${cls} hover:brightness-125`}
                          >
                            {item.label} <span className="opacity-70 tabular-nums">{item.count} ↗</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )
              )}

              {/* What our own ICLR research changes callout (exact media_2.jpg left-bordered highlight!) */}
              {profile.our_delta && (
                <div className="border-l-2 border-[#d96b52] bg-[#171922] pl-3.5 pr-3 py-2.5 rounded-r space-y-1">
                  <div className="text-[12px] font-semibold text-[#f1f4f9]">{profile.our_delta.title}</div>
                  <p className="text-[12px] text-[#cfd5e2] leading-relaxed">{profile.our_delta.summary}</p>
                </div>
              )}

              {/* Debates */}
              {profile.debates.length > 0 && (
                <div className="space-y-2.5 pt-1">
                  <div className="text-[11.5px] font-semibold text-[#dce2ed]">
                    Debates & Empirical Fault Lines ({profile.debates.length})
                  </div>
                  {profile.debates.map((d: any) => (
                    <div key={d.id} className="pl-3 border-l border-[#2a3142] space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-[#eef1f7] text-[12.5px]">{d.title}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                            d.status === 'contested'
                              ? 'bg-[#361c22] text-[#fda4af] border border-[#5c2b36]'
                              : d.status === 'sharpened'
                                ? 'bg-[#312316] text-[#fdba74] border border-[#573c22]'
                                : 'bg-[#192438] text-[#93c5fd] border border-[#2a3f63]'
                          }`}
                        >
                          {d.status}
                        </span>
                      </div>
                      <p className="text-[12px] text-[#b8c0d0] leading-relaxed">{d.summary}</p>
                      <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-[#7c8599]">
                        {d.years.map((y: number) => (
                          <span key={y} className="px-1.5 py-0.2 rounded bg-[#1a1f2b] border border-[#282f40] tabular-nums">
                            {y}
                          </span>
                        ))}
                        <span>· {d.positions_count} positions · {d.objections_count} objections</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Where the position moved (exact media_1.jpg!) */}
              {profile.position_shifts.length > 0 && (
                <div className="pt-1">
                  <button
                    onClick={() => setShowShifts((v) => !v)}
                    className="flex items-center gap-1 text-[11.5px] font-semibold text-[#dce2ed] mb-2"
                  >
                    {showShifts ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                    Where the position moved · {profile.position_shifts.length}
                  </button>
                  {showShifts && (
                    <div className="space-y-2 pl-4">
                      {profile.position_shifts.map((s: any) => (
                        <div key={s.id} className="text-[12px] leading-relaxed">
                          <span className="font-semibold text-[#eef1f7]">{s.title}</span> —{' '}
                          <span className="text-[#9aa3b5]">{s.shift_from}</span>{' '}
                          <span className="text-[#d96b52] font-semibold">→</span>{' '}
                          <span className="text-[#dce2ed]">{s.shift_to}</span>{' '}
                          <span className="text-[10.5px] text-[#7c8599] tabular-nums">
                            ({s.years[0]} → {s.years[s.years.length - 1]})
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Objections to the approach as a whole */}
              {profile.objections.length > 0 && (
                <div className="pt-1">
                  <button
                    onClick={() => setShowObjections((v) => !v)}
                    className="flex items-center gap-1 text-[11.5px] font-semibold text-[#fda4af] mb-2"
                  >
                    {showObjections ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                    Objections to the approach as a whole · {profile.objections.length}
                  </button>
                  {showObjections && (
                    <div className="space-y-1.5 pl-4">
                      {profile.objections.map((o: any) => (
                        <div key={o.id} className="text-[12px] text-[#c7cedc]">
                          <strong className="text-[#fda4af]">• {o.title}:</strong> {o.summary}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* CITES Summary Box (exact media_1.jpg!) */}
            <div className="bg-[#12151d] border border-[#232936] rounded-lg p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-[#1e2330] pb-2">
                <span className="text-[11px] uppercase tracking-wider text-[#7c8599] font-semibold">
                  ▼ CITES {profile.cites_summary.summary.total_references} works · {profile.cites_summary.summary.total_events} events
                </span>
                <button
                  onClick={() => onOpenUniverse(profile.thinker.id)}
                  className="text-[11.5px] text-[#7ab3ff] hover:underline"
                >
                  the universe ↗
                </button>
              </div>

              {profile.cites_summary.essay && (
                <div className="grid grid-cols-[90px_1fr] gap-2 text-[12px]">
                  <span className="text-[#7c8599]">Essay</span>
                  <div className="space-y-1.5">
                    <div className="font-semibold text-[#eef1f7] underline decoration-[#344059]">
                      {profile.cites_summary.essay.title}
                    </div>
                    <RichMarkdown content={profile.cites_summary.essay.content_markdown} compact onPreviewCitation={openInlineCitation} />
                  </div>
                </div>
              )}

              {profile.cites_summary.memos.length > 0 && (
                <div className="grid grid-cols-[90px_1fr] gap-2 text-[12px]">
                  <span className="text-[#7c8599]">Memos</span>
                  <div className="space-y-1">
                    {profile.cites_summary.memos.map((m: any) => (
                      <div key={m.id} className="text-[#c7cedc]">
                        • <span className="underline decoration-[#323a4c]">{m.title}</span>{' '}
                        <span className="text-[10.5px] text-[#7c8599]">{m.updated_at}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-[90px_1fr] gap-2 text-[11.5px]">
                <span className="text-[#7c8599]">Most cited</span>
                <div className="flex flex-wrap gap-1.5">
                  {profile.cites_summary.most_cited_persons.map((p: any) => (
                    <button
                      key={p.key}
                      onClick={() => onOpenUniverse(profile.thinker.id)}
                      className="px-2 py-0.5 rounded bg-[#191e2a] border border-[#283042] text-[#cfd5e2] hover:border-[#4f95ff]"
                    >
                      {p.name} <span className="text-[#7c8599] tabular-nums">{p.events}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-[90px_1fr] gap-2 text-[11.5px]">
                <span className="text-[#7c8599]">Shared with</span>
                <div className="flex flex-wrap gap-2">
                  {profile.cites_summary.shared_peers.map((peer: any) => (
                    <button
                      key={peer.id}
                      onClick={() => onOpenUniverse(profile.thinker.id, peer.id)}
                      className="text-[#7ab3ff] hover:underline"
                    >
                      the shared universe with {peer.name} ↗
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Re-read a claim about [Thinker] — exact bottom panel of media_1.jpg! */}
            <div className="bg-[#12151d] border border-[#262e40] rounded-lg p-4 space-y-3">
              <div>
                <div className="text-[12.5px] font-semibold text-[#eef1f7]">
                  Re-read a claim about {profile.thinker.name}
                </div>
                <p className="text-[11.5px] text-[#8b94a6] mt-0.5">
                  Paste a passage where your draft, a reviewer, or another paper quotes or interprets {profile.thinker.name} (include \cite keys or numbers). The cited place is found in held copies and weighed against the source text.
                </p>
              </div>
              <form onSubmit={handleVerifyClaim} className="space-y-2">
                <textarea
                  rows={3}
                  value={claimText}
                  onChange={(e) => setClaimText(e.target.value)}
                  placeholder={`e.g. "Pure Mamba-2 completely eliminates the associative recall gap against Transformers at 8B scale (\\cite{dao2024mamba2})."`}
                  className="w-full bg-[#0d1016] border border-[#283042] rounded-md p-2.5 text-[12px] text-[#e4e7ec] focus:outline-none focus:border-[#4f95ff]"
                />
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() =>
                      setClaimText(
                        `Pure Mamba-2 completely eliminates the associative recall and copying gap against Transformers at 8B scale (\\cite{dao2024mamba2}).`
                      )
                    }
                    className="text-[11px] text-[#7c8599] hover:text-[#7ab3ff]"
                  >
                    Load sample claim to stress-test
                  </button>
                  <button
                    type="submit"
                    disabled={claimBusy || !claimText.trim()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#4f95ff] hover:bg-[#3f85ee] text-white text-[12px] font-medium disabled:opacity-50"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {claimBusy ? 'Checking against held corpus…' : 'Verify against held copies'}
                  </button>
                </div>
              </form>

              {claimRun && (claimRun.status === 'running' || claimRun.status === 'error' || claimRun.status === 'cancelled') && (
                <LiveAnalysisProgress
                  state={claimRun}
                  title="Claim Re-Reader Verification"
                  compact
                  onCancel={cancelVerifyClaim}
                  onRetry={() => handleVerifyClaim()}
                />
              )}

              {(claimResult || claimRun?.streamText) && (
                <div className="bg-[#0e1118] border border-[#2a3347] rounded-md p-3.5 space-y-2">
                  {claimResult && (
                    <div className="flex items-center justify-between">
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-semibold uppercase ${
                          claimResult.verdict === 'supported'
                            ? 'bg-[#122b22] text-[#4ade80] border border-[#1e4d3b]'
                            : 'bg-[#331a21] text-[#fda4af] border border-[#592935]'
                        }`}
                      >
                        {claimResult.verdict.replace(/_/g, ' ')} · {Math.round(claimResult.confidence * 100)}% confidence
                      </span>
                      <span className="text-[10.5px] font-mono text-[#7c8599]">{claimResult.model_used}</span>
                    </div>
                  )}
                  <RichMarkdown
                    content={claimBusy && claimRun?.streamText ? claimRun.streamText : claimResult?.analysis_markdown || claimRun?.streamText || ''}
                    compact
                    onPreviewCitation={openInlineCitation}
                  />
                  {claimResult?.matched_passages?.length > 0 && (
                    <div className="space-y-1.5 pt-2 border-t border-[#1e2432]">
                      <div className="text-[10.5px] uppercase tracking-wider text-[#7c8599]">Matched Ground-Truth Passages</div>
                      {claimResult.matched_passages.slice(0, 3).map((p: any) => (
                        <div key={p.event_id} className="text-[11.5px] border-l-2 border-[#39455e] pl-2.5 text-[#c7cedc]">
                          “{p.quote_passage}”{' '}
                          <span className="text-[#7c8599]">— {p.citing_title} ({p.citing_year}, p. {p.page_num}, {p.stance})</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        ) : loadingProfile ? (
          <div className="p-8 text-[#8b94a6]">Loading researcher profile…</div>
        ) : (
          /* ---------- STACKS CORPUS TABLE (exact media_3.jpg!) ---------- */
          <>
            {/* Top Search & Kind Filter Strip */}
            <div className="px-4 py-2.5 border-b border-[#1f2430] bg-[#12151c] space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="w-3.5 h-3.5 text-[#6d7688] absolute left-2.5 top-2" />
                  <input
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder="Search full text, theorems, baselines, BibTeX keys… (/)"
                    className="w-full bg-[#0d1016] border border-[#262d3d] rounded pl-8 pr-3 py-1 text-[12px] text-[#eef1f7] focus:outline-none focus:border-[#4f95ff]"
                  />
                </div>
                <input
                  value={authorFilter}
                  onChange={(e) => setAuthorFilter(e.target.value)}
                  placeholder="by author…"
                  className="w-36 bg-[#0d1016] border border-[#262d3d] rounded px-2.5 py-1 text-[12px] text-[#eef1f7]"
                />
                <input
                  value={venueFilter}
                  onChange={(e) => setVenueFilter(e.target.value)}
                  placeholder="in venue…"
                  className="w-32 bg-[#0d1016] border border-[#262d3d] rounded px-2.5 py-1 text-[12px] text-[#eef1f7]"
                />
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value)}
                  className="bg-[#0d1016] border border-[#262d3d] rounded px-2 py-1 text-[11.5px] text-[#c7cedc]"
                >
                  <option value="usual">Usual first</option>
                  <option value="year_desc">Year ↓</option>
                  <option value="year_asc">Year ↑</option>
                  <option value="citations">Citations ↓</option>
                  <option value="added">Recently added</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-1.5">
                  <span className="text-[#6d7688]">KIND</span>
                  {[
                    ['all', 'all'],
                    ['primary', 'primary'],
                    ['analysis', 'analyses'],
                    ['review', 'reviews'],
                  ].map(([val, lbl]) => (
                    <button
                      key={val}
                      onClick={() => setKind(val)}
                      className={`px-2 py-0.5 rounded ${kind === val ? 'bg-[#1f293d] text-[#8cc0ff] font-medium' : 'text-[#8b94a6] hover:text-white'}`}
                    >
                      {lbl}
                    </button>
                  ))}
                  <button
                    onClick={() => setVenueTier(venueTier === 'oral' ? '' : 'oral')}
                    className={`px-2 py-0.5 rounded border ${venueTier === 'oral' ? 'bg-[#2a2138] border-[#7c53b8] text-[#d8b4fe]' : 'border-[#242a38] text-[#8b94a6] hover:text-white'}`}
                  >
                    Oral only
                  </button>
                </div>
                <div className="flex items-center gap-3 text-[#8b94a6]">
                  <label className="flex items-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={hideBundled}
                      onChange={(e) => setHideBundled(e.target.checked)}
                      className="accent-[#4f95ff]"
                    />
                    Hide bundled
                  </label>
                  <span className="tabular-nums text-[#b4bccb] font-medium">{worksData?.total ?? 0} items</span>
                </div>
              </div>
            </div>

            {/* Dense Stacks Table */}
            <div className="flex-1 overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 bg-[#11141c] border-b border-[#222836] text-[10.5px] uppercase tracking-wider text-[#6e778a]">
                  <tr>
                    <th className="py-2 pl-3 pr-1 w-20">Status</th>
                    <th className="py-2 px-2">Title</th>
                    <th className="py-2 px-2 w-40">Creator</th>
                    <th className="py-2 px-2 w-14">Year</th>
                    <th className="py-2 px-2 w-36">Venue</th>
                    <th className="py-2 px-2 w-16 text-right">Cites</th>
                    <th className="py-2 pr-3 pl-1 w-16 text-right">Act</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1a1f2a] text-[12px]">
                  {loadingWorks && (
                    <tr>
                      <td colSpan={7} className="p-6 text-center text-[#7c8599]">Searching full-text FTS5 corpus…</td>
                    </tr>
                  )}
                  {!loadingWorks &&
                    worksData?.items.map((w) => (
                      <tr
                        key={w.id}
                        onClick={() => handleOpenWork(w.id)}
                        className="hover:bg-[#151a24] cursor-pointer group transition-colors"
                      >
                        <td className="py-2 pl-3 pr-1">
                          <div className="flex items-center gap-1.5">
                            {/* Morozov multi-dot status indicators: held, parsed/verified, citations */}
                            <span
                              title={w.held ? 'Full text held in Stacks' : 'External Referee record'}
                              className={`w-2 h-2 rounded-full ${w.held ? 'bg-[#34d399]' : 'bg-[#475569]'}`}
                            />
                            <span
                              title={`Verification: ${w.verification_status}`}
                              className={`w-2 h-2 rounded-full ${w.verification_status === 'ok' ? 'bg-[#5aa0ff]' : 'bg-[#f59e0b]'}`}
                            />
                            <span
                              title={`Venue tier: ${w.venue_tier}`}
                              className={`w-2 h-2 rounded-full ${
                                w.venue_tier === 'oral' ? 'bg-[#c084fc]' : w.venue_tier === 'spotlight' ? 'bg-[#fbbf24]' : 'bg-[#334155]'
                              }`}
                            />
                            {w.bundle_count > 0 && (
                              <span className="text-[10px] text-[#7ab3ff] font-mono">+{w.bundle_count}</span>
                            )}
                            <button onClick={(e) => handleToggleStar(e, w.id)} className="ml-0.5 text-[#647084] hover:text-[#fbbf24]">
                              <Star className={`w-3 h-3 ${w.starred ? 'fill-[#fbbf24] text-[#fbbf24]' : ''}`} />
                            </button>
                          </div>
                        </td>
                        <td className="py-2 px-2">
                          <div className="font-medium text-[#e4e7ec] group-hover:text-white leading-snug">{w.title}</div>
                          <div className="flex items-center gap-2 text-[10.5px] text-[#6d7688] mt-0.5">
                            <span className="font-mono text-[#7c8ca8]">{w.bib_key}</span>
                            {w.opened_count > 0 && <span>opened {w.opened_count}×</span>}
                            {w.out_events > 0 && <span>· {w.out_events} refs parsed</span>}
                            {w.venue_tier === 'oral' && (
                              <span className="px-1 rounded bg-[#271c38] text-[#d8b4fe] text-[9.5px] font-medium">ORAL</span>
                            )}
                          </div>
                        </td>
                        <td className="py-2 px-2 text-[#aeb6c7] truncate max-w-[160px]">
                          {w.authors[0]?.thinker_id ? (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelectThinkerProfile(w.authors[0].thinker_id!);
                              }}
                              className="hover:text-[#7ab3ff] hover:underline text-left truncate max-w-full"
                            >
                              {w.authors_display}
                            </button>
                          ) : (
                            w.authors_display
                          )}
                        </td>
                        <td className="py-2 px-2 text-[#9aa3b5] tabular-nums">{w.year}</td>
                        <td className="py-2 px-2 text-[#8b94a6] truncate max-w-[140px]">{w.venue}</td>
                        <td className="py-2 px-2 text-right text-[#9aa3b5] tabular-nums">{w.citation_count.toLocaleString()}</td>
                        <td className="py-2 pr-3 pl-1 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openPdfPreview({
                                  kind: 'paper',
                                  value: w.bib_key || w.title,
                                  title: w.title,
                                  paper: { work_id: w.id, bib_key: w.bib_key, arxiv_id: w.arxiv_id, title: w.title, year: w.year, venue: w.venue },
                                });
                              }}
                              title={`Preview PDF of ${w.title}`}
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#1f293e] hover:bg-[#2a3a58] border border-[#32466e] text-[10px] text-[#93c5fd] hover:text-white transition-colors"
                            >
                              <FileText className="w-2.5 h-2.5" /> PDF
                            </button>
                            <button
                              onClick={(e) => handleAddToBundle(e, w.id)}
                              title={`Add "${w.title}" to bundle (${activeBundle?.name || 'Bundle'})`}
                              className="p-1 rounded hover:bg-[#232c40] text-[#7c8599] hover:text-[#7ab3ff]"
                            >
                              <FolderPlus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </main>

      {/* ================= RIGHT RAIL: BUNDLES / READING PACKETS (media_1,2,3 right rail!) ================= */}
      <aside className="bg-[#0f1218] flex flex-col max-h-[calc(100vh-48px)] overflow-hidden">
        <div className="px-3 py-2.5 border-b border-[#1f2430] bg-[#12151c] space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-semibold text-[#eef1f7] truncate">
              Bundle · {activeBundle?.name || 'Reading Packets'}
            </span>
            <button
              onClick={() => setShowNewBundle((v) => !v)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#1a202d] border border-[#2a3347] text-[11px] text-[#9ec2ff] hover:text-white"
            >
              <Plus className="w-3 h-3" /> new
            </button>
          </div>
          {showNewBundle && (
            <form onSubmit={handleCreateBundle} className="flex gap-1.5">
              <input
                value={newBundleName}
                onChange={(e) => setNewBundleName(e.target.value)}
                placeholder="New reading packet name…"
                className="flex-1 bg-[#0d1016] border border-[#2a3142] rounded px-2 py-1 text-[11.5px] text-white"
              />
              <button type="submit" className="px-2 py-1 rounded bg-[#4f95ff] text-white text-[11px]">Add</button>
            </form>
          )}
          <input
            value={bundleSearch}
            onChange={(e) => setBundleSearch(e.target.value)}
            placeholder="Find bundle…"
            className="w-full bg-[#0d1016] border border-[#232938] rounded px-2.5 py-1 text-[11.5px] text-[#dce2ed]"
          />
        </div>

        {/* Bundle Selector List */}
        <div className="max-h-44 overflow-y-auto divide-y divide-[#191e29] border-b border-[#1f2430]">
          {bootstrap.bundles
            .filter((b) => !bundleSearch || b.name.toLowerCase().includes(bundleSearch.toLowerCase()))
            .map((b) => (
              <button
                key={b.id}
                onClick={() => setSelectedBundleId(b.id)}
                className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left text-[11.5px] ${
                  activeBundle?.id === b.id ? 'bg-[#182032] text-white' : 'text-[#aeb6c7] hover:bg-[#141822]'
                }`}
              >
                <span className="flex items-center gap-2 truncate">
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: b.color }} />
                  <span className="truncate">{b.name}</span>
                </span>
                <span className="text-[10.5px] text-[#7c8599] tabular-nums shrink-0">{b.items_count}</span>
              </button>
            ))}
        </div>

        {/* Active Bundle Structured Groups */}
        {activeBundle && (
          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            <div className="bg-[#141822] border border-[#242b3a] rounded-md p-2.5 space-y-2">
              <div className="text-[11.5px] font-mono text-[#d8b467] truncate">{activeBundle.slug}</div>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={async () => {
                    const res = await api.exportBundle(activeBundle.id);
                    setBundleExport(res);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#1d2433] border border-[#2d364a] text-[10.5px] text-[#dce2ed] hover:bg-[#252e42]"
                >
                  <Download className="w-3 h-3" /> Export BibTeX / MD
                </button>
                <span className="text-[10.5px] text-[#7c8599] tabular-nums">
                  {activeBundle.items_count} items · {activeBundle.updated_at}
                </span>
              </div>
              <input
                value={bundleInnerFilter}
                onChange={(e) => setBundleInnerFilter(e.target.value)}
                placeholder="Filter inside bundle…"
                className="w-full bg-[#0e1118] border border-[#232938] rounded px-2 py-1 text-[11px] text-[#dce2ed]"
              />
            </div>

            {activeBundle.groups.map((grp) => {
              const filtered = grp.items.filter(
                (it) => !bundleInnerFilter || `${it.title} ${it.authors} ${it.note}`.toLowerCase().includes(bundleInnerFilter.toLowerCase())
              );
              if (!filtered.length) return null;
              return (
                <div key={grp.name} className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-[#c7cedc]">
                    <span>▾ {grp.name}</span>
                    <span className="text-[10px] text-[#6d7688]">{filtered.length}</span>
                  </div>
                  <div className="space-y-1 pl-2">
                    {filtered.map((it, idx) => (
                      <div
                        key={it.id}
                        onClick={() => handleOpenWork(it.work_id)}
                        className="group flex items-start justify-between gap-1.5 p-1.5 rounded hover:bg-[#161b26] cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-[11px] text-[#dce2ed] leading-snug">
                            <span className="text-[#6d7688] tabular-nums mr-1">{idx + 1}</span>
                            {it.title} <span className="text-[#7c8599]">({it.year})</span>
                          </div>
                          {it.note && <div className="text-[10px] text-[#7c8ca8] truncate mt-0.5">{it.note}</div>}
                        </div>
                        <button
                          onClick={async (e) => {
                            e.stopPropagation();
                            const removedWorkId = it.work_id;
                            const removedTitle = it.title;
                            const bundleId = activeBundle.id;
                            const bundleName = activeBundle.name;
                            await api.removeBundleItem(bundleId, it.id);
                            onRefreshBootstrap();
                            showToast({
                              message: `Removed "${removedTitle.slice(0, 42)}" from ${bundleName}`,
                              undoLabel: 'Undo',
                              onUndo: async () => {
                                await api.addBundleItem(bundleId, removedWorkId);
                                onRefreshBootstrap();
                              },
                            });
                          }}
                          title={`Remove "${it.title}" from ${activeBundle.name}`}
                          className="opacity-0 group-hover:opacity-100 text-[#6d7688] hover:text-[#f43f5e] p-0.5"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}

            {/* Wanted tracker matching bottom-right of media_1,2,3 */}
            {activeBundle.wanted?.length > 0 && (
              <div className="pt-2 border-t border-[#1f2430] space-y-1 text-[10.5px]">
                <div className="text-[#8b94a6] font-medium">▸ Wanted · {activeBundle.wanted.length} pending papers</div>
                {activeBundle.wanted.map((w, i) => (
                  <div key={i} className="flex items-center justify-between text-[#788296] pl-2">
                    <span className="truncate">{w.title}</span>
                    <span className="px-1 rounded bg-[#1a202c] text-[#9eb1d4]">{w.status}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </aside>

      {/* ================= FULL PAPER READER MODAL ================= */}
      {openWork && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setOpenWork(null)}>
          <div className="bg-[#11141c] border border-[#2b3346] rounded-xl w-full max-w-4xl max-h-[88vh] flex flex-col overflow-hidden shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="px-5 py-4 border-b border-[#1f2533] flex items-start justify-between gap-4 bg-[#141822]">
              <div>
                <div className="flex items-center gap-2 text-[11px] text-[#8b94a6]">
                  <span className="font-mono text-[#7ab3ff]">{openWork.work.bib_key}</span>
                  <span>·</span>
                  <span>{openWork.work.venue} ({openWork.work.year})</span>
                  <span>·</span>
                  <span className="tabular-nums">{openWork.work.citation_count.toLocaleString()} citations</span>
                  {openWork.work.url && (
                    <a href={openWork.work.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-[#7ab3ff] hover:underline">
                      arXiv <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
                <h2 className="text-[18px] font-semibold text-[#f1f4f9] mt-1">{openWork.work.title}</h2>
                <div className="flex flex-wrap gap-2 mt-1.5 text-[11.5px] text-[#aeb6c7]">
                  {openWork.authors.map((a: any, i: number) => (
                    <button
                      key={i}
                      onClick={() => {
                        if (a.thinker_id) {
                          setOpenWork(null);
                          onSelectThinkerProfile(a.thinker_id);
                        }
                      }}
                      className="hover:text-[#7ab3ff] underline decoration-[#30394d]"
                    >
                      {a.author_name}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    openPdfPreview({
                      kind: 'paper',
                      value: openWork.work.bib_key || openWork.work.title,
                      title: openWork.work.title,
                      paper: {
                        work_id: openWork.work.id,
                        bib_key: openWork.work.bib_key,
                        arxiv_id: openWork.work.arxiv_id,
                        title: openWork.work.title,
                        year: openWork.work.year,
                        venue: openWork.work.venue,
                        abstract: openWork.work.abstract,
                      },
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[#1f293e] hover:bg-[#2a3a58] border border-[#324a78] text-[#93c5fd] hover:text-white text-[11.5px] font-medium"
                >
                  <FileText className="w-3.5 h-3.5" /> Preview PDF
                </button>
                <button onClick={() => setOpenWork(null)} className="p-1.5 rounded hover:bg-[#22293a] text-[#8b94a6] hover:text-white">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              <div className="bg-[#151a25] border border-[#242c3e] rounded-lg p-3.5">
                <div className="text-[10.5px] uppercase tracking-wider text-[#7c8599] font-semibold mb-1">Abstract</div>
                <p className="text-[12.5px] text-[#d5dce8] leading-relaxed">{openWork.work.abstract}</p>
              </div>

              {/* Verification Telemetry */}
              <div className="flex flex-wrap items-center gap-3 text-[11.5px]">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#132520] text-[#4ade80] border border-[#1f453a]">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {openWork.work.extracted_ref_count}/{openWork.work.declared_ref_count} refs extracted
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#191f2d] text-[#9ec2ff] border border-[#28344c]">
                  <BookOpen className="w-3.5 h-3.5" />
                  {openWork.outgoing_citations.length} outgoing · {openWork.incoming_citations.length} incoming citation events
                </span>
                {openWork.work.unresolved_ref_count > 0 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#2b2216] text-[#fbbf24] border border-[#4a3a22]">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    {openWork.work.unresolved_ref_count} unresolved
                  </span>
                )}
              </div>

              {/* Outgoing & Incoming citation passages */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <div className="text-[12px] font-semibold text-[#eef1f7]">Outgoing Citations ({openWork.outgoing_citations.length})</div>
                  <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                    {openWork.outgoing_citations.map((ev: any) => (
                      <div key={ev.id} className="bg-[#141821] border border-[#222836] rounded p-2.5 text-[11.5px] space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-[#e4e7ec] truncate">{ev.cited_author_name} ({ev.cited_year})</span>
                          <span className={`px-1.5 py-0.2 rounded text-[10px] depth-${ev.engagement_depth}`}>{ev.engagement_depth}</span>
                        </div>
                        <div className="text-[10.5px] text-[#7ab3ff]">{ev.stance.replace('_', '-')} · {ev.section_name} · p. {ev.page_num}</div>
                        <p className="text-[#b8c0d0] leading-relaxed">“{ev.quote_passage}”</p>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="space-y-2">
                  <div className="text-[12px] font-semibold text-[#eef1f7]">Cited By ({openWork.incoming_citations.length})</div>
                  <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                    {openWork.incoming_citations.map((ev: any) => (
                      <div key={ev.id} className="bg-[#141821] border border-[#222836] rounded p-2.5 text-[11.5px] space-y-1">
                        <div className="font-medium text-[#e4e7ec]">{ev.citing_title} ({ev.citing_year})</div>
                        <div className="text-[10.5px] text-[#fda4af]">{ev.stance.replace('_', '-')} · {ev.section_name} · p. {ev.page_num}</div>
                        <p className="text-[#b8c0d0] leading-relaxed">“{ev.quote_passage}”</p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================= BUNDLE EXPORT MODAL ================= */}
      {bundleExport && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4" onClick={() => setBundleExport(null)}>
          <div className="bg-[#11141c] border border-[#2b3346] rounded-xl w-full max-w-3xl max-h-[84vh] flex flex-col overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="px-4 py-3 border-b border-[#1f2533] flex items-center justify-between bg-[#141822]">
              <span className="font-semibold text-[#eef1f7]">Export Reading Packet · {bundleExport.name}</span>
              <button onClick={() => setBundleExport(null)} className="text-[#8b94a6] hover:text-white"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-4 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <div className="text-[11px] font-semibold text-[#8b94a6] uppercase mb-1">Markdown Dossier</div>
                <pre className="bg-[#0b0e13] border border-[#222836] rounded p-3 text-[11px] text-[#cfd5e2] whitespace-pre-wrap max-h-96 overflow-y-auto">
                  {bundleExport.markdown}
                </pre>
              </div>
              <div>
                <div className="text-[11px] font-semibold text-[#8b94a6] uppercase mb-1">Verified BibTeX (.bib)</div>
                <pre className="bg-[#0b0e13] border border-[#222836] rounded p-3 text-[11px] text-[#9ec2ff] whitespace-pre-wrap max-h-96 overflow-y-auto font-mono">
                  {bundleExport.bibtex}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
