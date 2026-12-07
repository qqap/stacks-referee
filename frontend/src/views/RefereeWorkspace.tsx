import React, { useEffect, useState } from 'react';
import {
  BookMarked,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  DownloadCloud,
  Eye,
  Filter,
  FolderPlus,
  Layers,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react';
import { api } from '../api';
import { SchoolsCrossExam } from '../components/SchoolsCrossExam';
import { BootstrapData } from '../types';

interface Props {
  bootstrap: BootstrapData;
  thinkerId: number;
  onChangeThinker: (id: number) => void;
  onRefreshBootstrap: () => void;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) || 99;
  const g = parseInt(clean.slice(2, 4), 16) || 102;
  const b = parseInt(clean.slice(4, 6), 16) || 241;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export const RefereeWorkspace: React.FC<Props> = ({
  bootstrap,
  thinkerId,
  onChangeThinker,
  onRefreshBootstrap,
}) => {
  const [section, setSection] = useState<'schools' | 'thinkers'>('schools');
  const [hub, setHub] = useState<any | null>(null);
  const [tab, setTab] = useState<'cross' | 'works' | 'verification'>('cross');
  const [crossView, setCrossView] = useState<'setup' | 'list' | 'matrix'>('list');

  // Selected entities for Cross-Entity Bridging Analysis (default 5 ML pillars!)
  const [selectedThinkerIds, setSelectedThinkerIds] = useState<number[]>([]);
  const [selectedSchoolIds, setSelectedSchoolIds] = useState<number[]>([]);
  const [minEntities, setMinEntities] = useState(2);
  const [mode, setMode] = useState<'all' | 'strict'>('all');
  const [dbFilter, setDbFilter] = useState<'all' | 'in_db' | 'external'>('all');
  const [titleQuery, setTitleQuery] = useState('');
  const [sortBy, setSortBy] = useState('relevance');

  const [crossData, setCrossData] = useState<any | null>(null);
  const [loadingCross, setLoadingCross] = useState(false);
  const [expandedRowId, setExpandedRowId] = useState<number | null>(null);

  // Research triage bar (media_15 & media_19)
  const [showTriage, setShowTriage] = useState(false);
  const [triageQuestion, setTriageQuestion] = useState(
    'How can hybrid state-space and sparse attention architectures close the associative recall and copying gap at 128k context?'
  );
  const [triageBundleId, setTriageBundleId] = useState<number>(bootstrap.bundles[0]?.id || 0);
  const [triageResult, setTriageResult] = useState<any | null>(null);
  const [triageBusy, setTriageBusy] = useState(false);

  // Works filter + Verification audit + Live OpenAlex Harvest
  const [worksStatusFilter, setWorksStatusFilter] = useState<'all' | 'accepted' | 'uncertain' | 'rejected'>('all');
  const [verification, setVerification] = useState<any | null>(null);
  const [harvestBusy, setHarvestBusy] = useState(false);
  const [harvestMsg, setHarvestMsg] = useState('');

  // Load Referee Hub when thinker changes
  useEffect(() => {
    api.getRefereeHub(thinkerId).then((res) => {
      setHub(res);
      // Seed default 5-entity comparison on initial load so user sees Morozov's full 5-color Bridging Matrix immediately!
      if (selectedThinkerIds.length === 0) {
        const defaultSlugs = ['tri-dao', 'albert-gu', 'noam-shazeer', 'simran-arora', 'songlin-yang'];
        const ids = defaultSlugs
          .map((sl) => bootstrap.thinkers.find((t) => t.slug === sl)?.id)
          .filter((x): x is number => typeof x === 'number');
        const initial = ids.length >= 2 ? ids : [thinkerId, ...res.shared_thinkers.slice(0, 4).map((x: any) => x.id)];
        setSelectedThinkerIds(Array.from(new Set(initial)).slice(0, 5));
      }
    });
  }, [thinkerId]);

  // Run Cross-Entity Analysis whenever selection or filters change
  const runCross = async (tids = selectedThinkerIds, sids = selectedSchoolIds) => {
    if (!tids.length && !sids.length) return;
    setLoadingCross(true);
    try {
      const res = await api.crossAnalysis({
        entity_ids: tids,
        school_ids: sids,
        min_entities: minEntities,
        mode,
        db_filter: dbFilter,
        query: titleQuery,
        sort_by: sortBy,
      });
      setCrossData(res);
    } finally {
      setLoadingCross(false);
    }
  };

  useEffect(() => {
    if (selectedThinkerIds.length > 0 || selectedSchoolIds.length > 0) {
      runCross();
    }
  }, [selectedThinkerIds, selectedSchoolIds, minEntities, mode, dbFilter, titleQuery, sortBy]);

  useEffect(() => {
    if (tab === 'verification') {
      api.verificationAudit().then(setVerification);
    }
  }, [tab]);

  const toggleThinker = (id: number) => {
    setSelectedThinkerIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : prev.length < 6 ? [...prev, id] : prev
    );
  };

  const toggleSchool = (id: number) => {
    setSelectedSchoolIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : prev.length < 4 ? [...prev, id] : prev
    );
  };

  const handleHarvestOpenAlex = async () => {
    if (!hub) return;
    setHarvestBusy(true);
    setHarvestMsg('');
    try {
      const res = await api.harvestOpenAlex({
        query: hub.thinker.name,
        entity_type: 'author',
        thinker_id: hub.thinker.id,
        max_works: 12,
        harvest_citations: true,
      });
      setHarvestMsg(`Harvested ${res.works_added} new works & ${res.citing_edges_added} citation edges from OpenAlex!`);
      const fresh = await api.getRefereeHub(thinkerId);
      setHub(fresh);
      onRefreshBootstrap();
      runCross();
    } catch (err: any) {
      setHarvestMsg(`Harvest note: ${err.message}`);
    } finally {
      setHarvestBusy(false);
    }
  };

  const handleRunTriage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!triageQuestion.trim() || !crossData) return;
    setTriageBusy(true);
    try {
      const res = await api.researchTriage({
        research_question: triageQuestion.trim(),
        work_ids: crossData.papers.slice(0, 30).map((p: any) => p.work_id),
        bundle_id: triageBundleId || null,
      });
      setTriageResult(res);
      onRefreshBootstrap();
    } finally {
      setTriageBusy(false);
    }
  };

  // Group papers by entities_hit for Coverage Matrix (media_19 & media_20)
  const groupedByBreadth: { hit: number; total: number; papers: any[] }[] = [];
  if (crossData?.papers) {
    const map = new Map<number, any[]>();
    for (const p of crossData.papers) {
      if (!map.has(p.entities_hit)) map.set(p.entities_hit, []);
      map.get(p.entities_hit)!.push(p);
    }
    Array.from(map.entries())
      .sort((a, b) => b[0] - a[0])
      .forEach(([hit, papers]) => groupedByBreadth.push({ hit, total: crossData.entities.length, papers }));
  }

  return (
    <div className="max-w-[1440px] mx-auto px-5 py-4 space-y-4">
      {/* Morozov Referee Sub-Nav: Schools of Thought | Thinkers (exact schools_3.jpg top bar!) */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1f2430] pb-2.5">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSection('schools')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12.5px] font-medium transition-colors ${
              section === 'schools'
                ? 'bg-[#1f243d] border border-[#434e8c] text-white'
                : 'text-[#9aa3b5] hover:text-white hover:bg-[#151923]'
            }`}
          >
            <BookMarked className="w-3.5 h-3.5 text-[#818cf8]" />
            Schools of Thought
            <span className="px-1.5 py-0.2 rounded bg-[#141826] text-[10.5px] text-[#a5b4fc] tabular-nums">
              {bootstrap.schools.length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setSection('thinkers')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12.5px] font-medium transition-colors ${
              section === 'thinkers'
                ? 'bg-[#1f243d] border border-[#434e8c] text-white'
                : 'text-[#9aa3b5] hover:text-white hover:bg-[#151923]'
            }`}
          >
            <Users className="w-3.5 h-3.5 text-[#60a5fa]" />
            Thinkers
            <span className="px-1.5 py-0.2 rounded bg-[#141826] text-[10.5px] text-[#93c5fd] tabular-nums">
              {bootstrap.thinkers.length}
            </span>
          </button>
        </div>
        <div className="text-[11.5px] text-[#7c8599]">
          Cross-examine citations across multi-thinker traditions (<strong className="text-[#cbd5e1]">School × School</strong>) or individual scholars
        </div>
      </div>

      {section === 'schools' ? (
        <SchoolsCrossExam
          bootstrap={bootstrap}
          onSelectThinker={(tid) => {
            onChangeThinker(tid);
            setSection('thinkers');
          }}
          onRefreshBootstrap={onRefreshBootstrap}
        />
      ) : (
        <>
      {/* ================= REFEREE ENTITY HEADER (exact media_15–18!) ================= */}
      {hub && (
        <div className="space-y-3 border-b border-[#1f2430] pb-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1.5 max-w-3xl">
              <div className="flex flex-wrap items-center gap-2.5">
                <select
                  value={thinkerId}
                  onChange={(e) => onChangeThinker(Number(e.target.value))}
                  className="bg-transparent text-[26px] font-semibold font-serif-title text-[#f1f4f9] focus:outline-none cursor-pointer"
                >
                  {bootstrap.thinkers.map((t) => (
                    <option key={t.id} value={t.id} className="bg-[#141821] text-[13px] font-sans">
                      {t.name}
                    </option>
                  ))}
                </select>
                <span className="text-[13px] text-[#7c8599]">({hub.thinker.years_active})</span>
                <span className="px-2 py-0.5 rounded-full bg-[#132920] border border-[#1f513c] text-[#4ade80] text-[10.5px] font-medium">
                  {hub.thinker.verified_ok ? 'Verified' : 'Needs audit'}
                </span>
              </div>
              <p className="text-[12.5px] text-[#a9b2c4] leading-relaxed">{hub.thinker.bio}</p>
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {hub.thinker.tags.map((tg: string) => (
                  <span key={tg} className="px-2 py-0.5 rounded bg-[#161a24] border border-[#252c3c] text-[10.5px] text-[#9aa3b5]">
                    {tg}
                  </span>
                ))}
              </div>
              {/* School pills matching media_15–18! */}
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <button
                  onClick={() => {
                    setSelectedThinkerIds([thinkerId]);
                    setSelectedSchoolIds(hub.schools.slice(0, 3).map((s: any) => s.id));
                    setTab('cross');
                    setCrossView('list');
                  }}
                  className="px-2.5 py-0.5 rounded-full bg-[#1e2340] border border-[#434e8c] text-[#a5b4fc] text-[11px] hover:bg-[#272e54]"
                >
                  ⚡ Compare with all {hub.schools.length} schools
                </button>
                {hub.schools.map((s: any) => (
                  <button
                    key={s.id}
                    onClick={() => {
                      toggleSchool(s.id);
                      setTab('cross');
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#141821] border border-[#252c3b] text-[11px] text-[#c7cedc] hover:border-[#4f95ff]"
                  >
                    <span className="w-2 h-2 rounded-full" style={{ backgroundColor: s.color }} />
                    {s.name}
                  </button>
                ))}
              </div>
            </div>

            {/* Right action buttons: Watching + Harvest Citations (live OpenAlex!) */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={async () => {
                  await api.toggleWatch(thinkerId);
                  setHub(await api.getRefereeHub(thinkerId));
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-[12px] font-medium ${
                  hub.thinker.watching
                    ? 'bg-[#122a20] border-[#215941] text-[#4ade80]'
                    : 'bg-[#161a24] border-[#2a3245] text-[#c7cedc]'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                {hub.thinker.watching ? 'Watching (Quarterly)' : 'Watch'}
              </button>
              <button
                onClick={handleHarvestOpenAlex}
                disabled={harvestBusy}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[#5b64f1] hover:bg-[#4c55e0] text-white text-[12px] font-medium disabled:opacity-50"
              >
                <DownloadCloud className="w-3.5 h-3.5" />
                {harvestBusy ? 'Harvesting OpenAlex…' : 'Harvest Citations'}
              </button>
            </div>
          </div>

          {harvestMsg && (
            <div className="px-3 py-1.5 rounded bg-[#142338] border border-[#2a4a75] text-[12px] text-[#9ec2ff]">{harvestMsg}</div>
          )}

          {/* Green & Cobalt Harvest Progress Bars (exact media_15–18!) */}
          <div className="flex flex-wrap items-center gap-6 pt-1">
            <div className="w-56 space-y-1">
              <div className="flex items-baseline justify-between text-[11px] tabular-nums">
                <span>
                  <strong className="text-[15px] text-white">{hub.thinker.works_harvested}</strong>
                  <span className="text-[#7c8599]">/{hub.thinker.works_expected} WORKS HARVESTED</span>
                </span>
                <span className="text-[#4ade80] font-semibold">{hub.thinker.works_pct}%</span>
              </div>
              <div className="h-1 bg-[#1e2432] rounded-full overflow-hidden">
                <div className="h-full bg-[#34d399]" style={{ width: `${Math.min(100, hub.thinker.works_pct)}%` }} />
              </div>
            </div>

            <div className="w-64 space-y-1">
              <div className="flex items-baseline justify-between text-[11px] tabular-nums">
                <span>
                  <strong className="text-[15px] text-white">{hub.thinker.citations_harvested.toLocaleString()}</strong>
                  <span className="text-[#7c8599]">/{hub.thinker.citations_expected.toLocaleString()} CITATIONS</span>
                </span>
                <span className="text-[#4ade80] font-semibold">{hub.thinker.citations_pct}%</span>
              </div>
              <div className="h-1 bg-[#1e2432] rounded-full overflow-hidden">
                <div className="h-full bg-[#34d399]" style={{ width: `${Math.min(100, hub.thinker.citations_pct)}%` }} />
              </div>
            </div>

            <div className="text-[11px] text-[#8b94a6] bg-[#141822] border border-[#242b3a] rounded-full px-3 py-1">
              ● Live OpenAlex & arXiv Harvester ready · {hub.thinker.local_citing_papers} citing papers indexed locally
            </div>
          </div>

          {/* Sub-navigation matching media_15–18 */}
          <div className="flex items-center justify-between pt-2">
            <div className="flex items-center gap-1">
              <button
                onClick={() => setTab('cross')}
                className={`px-3 py-1.5 text-[12.5px] font-medium border-b-2 ${
                  tab === 'cross' ? 'border-[#6366f1] text-white' : 'border-transparent text-[#8b94a6] hover:text-white'
                }`}
              >
                Cross-Analysis (Bridging Papers)
              </button>
              <button
                onClick={() => setTab('works')}
                className={`px-3 py-1.5 text-[12.5px] font-medium border-b-2 ${
                  tab === 'works' ? 'border-[#6366f1] text-white' : 'border-transparent text-[#8b94a6] hover:text-white'
                }`}
              >
                Works <span className="ml-1 px-1.5 py-0.2 rounded bg-[#1b202c] text-[10.5px]">{hub.works.length}</span>
              </button>
            </div>
            <button
              onClick={() => setTab('verification')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-[12px] ${
                tab === 'verification' ? 'bg-[#152d24] text-[#4ade80] border border-[#235643]' : 'text-[#8b94a6] hover:text-white'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#4ade80]" />
              Verification <span className="px-1.5 py-0.2 rounded bg-[#153528] text-[#4ade80] text-[10px] font-semibold">OK</span>
            </button>
          </div>
        </div>
      )}

      {/* ================= TAB 1: CROSS-ENTITY CITATION ANALYSIS (media_15,16,17,19,20,21) ================= */}
      {tab === 'cross' && (
        <div className="space-y-4">
          {/* Switch between Entity Picker Setup vs Bridging Results */}
          {crossView === 'setup' && hub ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-[16px] font-semibold text-[#eef1f7]">Cross-Entity Citation Analysis</h2>
                  <p className="text-[12px] text-[#8b94a6]">
                    Find papers that cite works from multiple ML researchers or research schools AT ONCE — revealing intellectual bridges and scoop risks.
                  </p>
                </div>
                <button
                  onClick={() => setCrossView('list')}
                  disabled={selectedThinkerIds.length + selectedSchoolIds.length < 2}
                  className="px-4 py-1.5 rounded bg-[#5b64f1] hover:bg-[#4c55e0] text-white font-medium text-[12px] disabled:opacity-40"
                >
                  Run Bridging Analysis ({selectedThinkerIds.length + selectedSchoolIds.length} entities) →
                </button>
              </div>

              {/* Selected chips */}
              <div className="flex flex-wrap items-center gap-2 bg-[#12151d] border border-[#232938] rounded-lg p-3 text-[12px]">
                <span className="text-[#8b94a6]">Comparing:</span>
                {selectedThinkerIds.map((id) => {
                  const t = bootstrap.thinkers.find((x) => x.id === id);
                  return (
                    <span key={`t-${id}`} className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded bg-[#1c233a] border border-[#3a4a82] text-[#a5b4fc]">
                      {t?.name}
                      <button onClick={() => toggleThinker(id)} className="hover:text-white">×</button>
                    </span>
                  );
                })}
                {selectedSchoolIds.map((id) => {
                  const s = bootstrap.schools.find((x) => x.id === id);
                  return (
                    <span key={`s-${id}`} className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded bg-[#231d38] border border-[#513d87] text-[#d8b4fe]">
                      School: {s?.name}
                      <button onClick={() => toggleSchool(id)} className="hover:text-white">×</button>
                    </span>
                  );
                })}
              </div>

              {/* Thinkers with shared citations (exact media_16.jpg proportional bars!) */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="bg-[#11141a] border border-[#232834] rounded-lg overflow-hidden">
                  <div className="px-3.5 py-2.5 border-b border-[#1f2430] text-[12.5px] font-semibold text-[#eef1f7]">
                    Researchers with shared citations{' '}
                    <span className="ml-1 px-1.5 py-0.2 rounded bg-[#1c243a] text-[#7ab3ff] text-[10.5px]">{hub.shared_thinkers.length}</span>
                  </div>
                  <div className="divide-y divide-[#1a1f2a] max-h-96 overflow-y-auto">
                    {hub.shared_thinkers.map((st: any, idx: number) => {
                      const maxP = Math.max(1, hub.shared_thinkers[0]?.shared_papers || 1);
                      const checked = selectedThinkerIds.includes(st.id);
                      return (
                        <label
                          key={st.id}
                          className={`flex items-center gap-3 px-3.5 py-2 cursor-pointer text-[12px] ${checked ? 'bg-[#171d2e]' : 'hover:bg-[#151a24]'}`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleThinker(st.id)}
                            className="accent-[#6366f1]"
                          />
                          <span className="w-5 text-[#6d7688] tabular-nums">{idx + 1}</span>
                          <span className="flex-1 text-[#dce2ed] font-medium truncate">{st.name}</span>
                          <div className="w-28 h-2.5 bg-[#1b202d] rounded-sm overflow-hidden">
                            <div className="h-full bg-[#6366f1]" style={{ width: `${Math.round((st.shared_papers / maxP) * 100)}%` }} />
                          </div>
                          <span className="w-10 text-right tabular-nums text-[#c7cedc]">{st.shared_papers}</span>
                          <span className="w-16 text-right tabular-nums text-[#6d7688] text-[11px]">{st.total_citations.toLocaleString()}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                {/* Schools of thought with shared citations (exact media_16.jpg purple bars!) */}
                <div className="bg-[#11141a] border border-[#232834] rounded-lg overflow-hidden">
                  <div className="px-3.5 py-2.5 border-b border-[#1f2430] text-[12.5px] font-semibold text-[#eef1f7]">
                    ML Paradigms / Schools of thought{' '}
                    <span className="ml-1 px-1.5 py-0.2 rounded bg-[#221d38] text-[#c084fc] text-[10.5px]">{hub.shared_schools.length}</span>
                  </div>
                  <div className="divide-y divide-[#1a1f2a] max-h-96 overflow-y-auto">
                    {hub.shared_schools.map((sc: any, idx: number) => {
                      const maxP = Math.max(1, hub.shared_schools[0]?.shared_papers || 1);
                      const checked = selectedSchoolIds.includes(sc.id);
                      return (
                        <label
                          key={sc.id}
                          className={`flex items-center gap-3 px-3.5 py-2 cursor-pointer text-[12px] ${checked ? 'bg-[#1d1930]' : 'hover:bg-[#151a24]'}`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleSchool(sc.id)}
                            className="accent-[#a855f7]"
                          />
                          <span className="w-5 text-[#6d7688] tabular-nums">{idx + 1}</span>
                          <span className="flex-1 text-[#dce2ed] truncate">{sc.name}</span>
                          <div className="w-24 h-2.5 bg-[#1b202d] rounded-sm overflow-hidden">
                            <div className="h-full" style={{ width: `${Math.round((sc.shared_papers / maxP) * 100)}%`, backgroundColor: sc.color }} />
                          </div>
                          <span className="w-8 text-right tabular-nums text-[#c7cedc]">{sc.shared_papers}</span>
                          <span className="w-8 text-right tabular-nums text-[#6d7688] text-[11px]">{sc.thinkers_count}t</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            /* ================= BRIDGING PAPERS RESULTS (LIST VIEW + COVERAGE MATRIX HEATMAP!) ================= */
            <div className="space-y-3.5">
              {/* Top Entity Color-Legend Strip matching media_15 & media_19! */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  onClick={() => setCrossView('setup')}
                  className="px-2.5 py-1 rounded bg-[#161a24] border border-[#2a3142] text-[12px] text-[#c7cedc] hover:text-white"
                >
                  ← Change comparison ({selectedThinkerIds.length + selectedSchoolIds.length} entities)
                </button>
                <div className="flex items-center gap-2 text-[11.5px] text-[#8b94a6]">
                  <span>Find papers citing multiple ML researchers / paradigms simultaneously</span>
                </div>
              </div>

              {crossData && (
                <>
                  <div className="bg-[#12151d] border border-[#232938] rounded-lg px-4 py-3 flex flex-wrap items-center gap-6">
                    <div>
                      <div className="text-[22px] font-bold text-white tabular-nums leading-none">
                        {crossData.total_bridging.toLocaleString()}
                      </div>
                      <div className="text-[10px] uppercase tracking-wider text-[#7c8599] mt-1">BRIDGING PAPERS</div>
                    </div>
                    <div className="h-8 w-px bg-[#242a38] hidden sm:block" />
                    <div className="flex flex-wrap items-center gap-5 flex-1">
                      {crossData.entities.map((ent: any) => (
                        <div key={ent.key} className="space-y-0.5">
                          <div className="flex items-center gap-1.5 text-[12.5px] font-semibold" style={{ color: ent.color }}>
                            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: ent.color }} />
                            {ent.name}
                          </div>
                          <div className="text-[10.5px] text-[#7c8599]">
                            {ent.kind === 'school' ? `School · ${ent.works_count} thinkers` : `Thinker · ${ent.works_count} works`}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Research Triage Bar (exact media_15 & media_19!) */}
                  <div className="bg-[#12151d] border border-[#252c3d] rounded-lg overflow-hidden">
                    <button
                      onClick={() => setShowTriage((v) => !v)}
                      className="w-full flex items-center justify-between px-4 py-2.5 text-left hover:bg-[#161a25]"
                    >
                      <div className="flex items-center gap-2 text-[12px]">
                        {showTriage ? <ChevronDown className="w-4 h-4 text-[#7c8599]" /> : <ChevronRight className="w-4 h-4 text-[#7c8599]" />}
                        <Sparkles className="w-3.5 h-3.5 text-[#a78bfa]" />
                        <strong className="text-[#eef1f7]">Research triage</strong>
                        <span className="text-[#8b94a6]">judge the ranked bridging papers against your research question and auto-park relevant ones into a Bundle</span>
                      </div>
                    </button>
                    {showTriage && (
                      <form onSubmit={handleRunTriage} className="px-4 pb-3.5 pt-2 border-t border-[#1e2432] space-y-2.5">
                        <div className="flex flex-wrap gap-2">
                          <input
                            value={triageQuestion}
                            onChange={(e) => setTriageQuestion(e.target.value)}
                            placeholder="Enter your research question or hypothesis…"
                            className="flex-1 min-w-[260px] bg-[#0d1016] border border-[#2b3346] rounded px-3 py-1.5 text-[12px] text-white"
                          />
                          <select
                            value={triageBundleId}
                            onChange={(e) => setTriageBundleId(Number(e.target.value))}
                            className="bg-[#0d1016] border border-[#2b3346] rounded px-2.5 py-1.5 text-[12px] text-[#dce2ed]"
                          >
                            <option value={0}>Do not auto-park in bundle</option>
                            {bootstrap.bundles.map((b) => (
                              <option key={b.id} value={b.id}>Auto-park → {b.name}</option>
                            ))}
                          </select>
                          <button
                            type="submit"
                            disabled={triageBusy}
                            className="px-3.5 py-1.5 rounded bg-[#6366f1] hover:bg-[#5255e0] text-white text-[12px] font-medium"
                          >
                            {triageBusy ? 'Triaging…' : 'Score & Auto-Park'}
                          </button>
                        </div>
                        {triageResult && (
                          <div className="bg-[#0d1016] border border-[#242c3e] rounded p-3 space-y-1.5">
                            <div className="text-[11.5px] text-[#4ade80] font-medium">
                              Evaluated {triageResult.evaluated} bridging papers · parked {triageResult.parked_count} high-relevance papers!
                            </div>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
                              {triageResult.results.slice(0, 6).map((r: any) => (
                                <div key={r.work_id} className="text-[11px] bg-[#141822] rounded px-2.5 py-1.5 flex items-center justify-between gap-2">
                                  <span className="text-[#dce2ed] truncate">{r.title} ({r.year})</span>
                                  <span className={`px-1.5 py-0.2 rounded font-mono text-[10px] shrink-0 ${r.status === 'essential' ? 'bg-[#132b20] text-[#4ade80]' : 'bg-[#1c2336] text-[#9ec2ff]'}`}>
                                    {r.score} · {r.status}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </form>
                    )}
                  </div>

                  {/* Controls strip: List View | Coverage Matrix + Filters */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
                      <div className="inline-flex rounded border border-[#2a3245] overflow-hidden bg-[#12151d]">
                        <button
                          onClick={() => setCrossView('list')}
                          className={`px-3 py-1 font-medium ${crossView === 'list' ? 'bg-[#222a3e] text-white' : 'text-[#8b94a6] hover:text-white'}`}
                        >
                          List View
                        </button>
                        <button
                          onClick={() => setCrossView('matrix')}
                          className={`px-3 py-1 font-medium border-l border-[#2a3245] ${crossView === 'matrix' ? 'bg-[#222a3e] text-white' : 'text-[#8b94a6] hover:text-white'}`}
                        >
                          Coverage Matrix
                        </button>
                      </div>

                      <label className="flex items-center gap-1 text-[#8b94a6]">
                        Min Entities
                        <select
                          value={minEntities}
                          onChange={(e) => setMinEntities(Number(e.target.value))}
                          className="bg-[#12151d] border border-[#283042] rounded px-1.5 py-1 text-[#eef1f7]"
                        >
                          {[2, 3, 4, 5].filter((v) => v <= Math.max(2, crossData.entities.length)).map((v) => (
                            <option key={v} value={v}>{v}+</option>
                          ))}
                        </select>
                      </label>

                      <div className="inline-flex rounded border border-[#283042] overflow-hidden bg-[#12151d]">
                        <button onClick={() => setMode('all')} className={`px-2 py-1 ${mode === 'all' ? 'bg-[#222a3e] text-white' : 'text-[#8b94a6]'}`}>
                          Show All
                        </button>
                        <button onClick={() => setMode('strict')} className={`px-2 py-1 border-l border-[#283042] ${mode === 'strict' ? 'bg-[#222a3e] text-white' : 'text-[#8b94a6]'}`}>
                          Strict ({crossData.entities.length}/{crossData.entities.length})
                        </button>
                      </div>

                      <div className="inline-flex rounded border border-[#283042] overflow-hidden bg-[#12151d]">
                        <button onClick={() => setDbFilter('all')} className={`px-2 py-1 ${dbFilter === 'all' ? 'bg-[#222a3e] text-white' : 'text-[#8b94a6]'}`}>
                          All
                        </button>
                        <button onClick={() => setDbFilter('in_db')} className={`px-2 py-1 border-l border-[#283042] ${dbFilter === 'in_db' ? 'bg-[#222a3e] text-white' : 'text-[#8b94a6]'}`}>
                          In DB ({crossData.in_db_count})
                        </button>
                        <button onClick={() => setDbFilter('external')} className={`px-2 py-1 border-l border-[#283042] ${dbFilter === 'external' ? 'bg-[#222a3e] text-white' : 'text-[#8b94a6]'}`}>
                          External ({crossData.external_count})
                        </button>
                      </div>

                      <select
                        value={sortBy}
                        onChange={(e) => setSortBy(e.target.value)}
                        className="bg-[#12151d] border border-[#283042] rounded px-2 py-1 text-[#dce2ed]"
                      >
                        <option value="relevance">Sort: Relevance</option>
                        <option value="balance">Sort: Balance %</option>
                        <option value="min_works">Sort: MinW</option>
                        <option value="total_works">Sort: Seed Works</option>
                        <option value="citations">Sort: Citations</option>
                        <option value="year">Sort: Year</option>
                      </select>
                    </div>

                    <input
                      value={titleQuery}
                      onChange={(e) => setTitleQuery(e.target.value)}
                      placeholder="Search bridging titles…"
                      className="w-56 bg-[#11141c] border border-[#262d3d] rounded px-2.5 py-1 text-[12px] text-[#eef1f7]"
                    />
                  </div>

                  {loadingCross && <div className="py-8 text-center text-[#8b94a6]">Computing cross-entity intersections…</div>}

                  {/* ---------- LIST VIEW (exact media_15.jpg & media_21.jpg!) ---------- */}
                  {!loadingCross && crossView === 'list' && (
                    <div className="bg-[#11141a] border border-[#232834] rounded-lg overflow-x-auto">
                      <table className="w-full text-left border-collapse text-[12px]">
                        <thead>
                          <tr className="border-b border-[#222836] text-[10.5px] uppercase text-[#7c8599] bg-[#141821]">
                            <th className="py-2.5 px-3 w-8">#</th>
                            <th className="py-2.5 px-2">Title</th>
                            <th className="py-2.5 px-2 w-40">Authors</th>
                            <th className="py-2.5 px-2 w-12">Yr</th>
                            <th className="py-2.5 px-2 w-36">Distribution</th>
                            <th className="py-2.5 px-2 w-20">Balance</th>
                            <th className="py-2.5 px-2 text-right">Relev.</th>
                            <th className="py-2.5 px-2 text-center">MinW</th>
                            <th className="py-2.5 px-2 text-center">Ent.</th>
                            <th className="py-2.5 px-2 text-right">Wrks</th>
                            <th className="py-2.5 px-2 text-right">Cites</th>
                            <th className="py-2.5 px-2 text-center">DB</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#1b202b]">
                          {crossData.papers.map((p: any, idx: number) => {
                            const open = expandedRowId === p.work_id;
                            const totalD = Math.max(1, p.total_works);
                            return (
                              <React.Fragment key={p.work_id}>
                                <tr
                                  onClick={() => setExpandedRowId(open ? null : p.work_id)}
                                  className={`cursor-pointer ${open ? 'bg-[#171c28]' : 'hover:bg-[#151a24]'}`}
                                >
                                  <td className="py-2.5 px-3 text-[#6d7688] tabular-nums">{idx + 1}</td>
                                  <td className="py-2.5 px-2">
                                    <div className="flex items-start gap-1.5">
                                      {open ? <ChevronDown className="w-3.5 h-3.5 mt-0.5 text-[#7c8599] shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 mt-0.5 text-[#7c8599] shrink-0" />}
                                      <div>
                                        <span className="font-medium text-[#7ab3ff] hover:underline">{p.title}</span>
                                        <div className="text-[10.5px] text-[#6d7688]">{p.venue}</div>
                                      </div>
                                    </div>
                                  </td>
                                  <td className="py-2.5 px-2 text-[#aeb6c7] truncate max-w-[160px]">{p.authors}</td>
                                  <td className="py-2.5 px-2 text-[#9aa3b5] tabular-nums">{p.year}</td>
                                  {/* 5-Color Stacked Distribution Bar + exact numbers (exact media_15.jpg!) */}
                                  <td className="py-2.5 px-2">
                                    <div className="w-32 space-y-0.5">
                                      <div className="h-1.5 rounded-full overflow-hidden flex bg-[#1e2432]">
                                        {p.distribution.map((cnt: number, ei: number) =>
                                          cnt > 0 ? (
                                            <div
                                              key={ei}
                                              style={{
                                                width: `${(cnt / totalD) * 100}%`,
                                                backgroundColor: crossData.entities[ei]?.color || '#6366f1',
                                              }}
                                            />
                                          ) : null
                                        )}
                                      </div>
                                      <div className="flex items-center gap-1.5 text-[10px] font-mono tabular-nums">
                                        {p.distribution.map((cnt: number, ei: number) => (
                                          <span key={ei} style={{ color: cnt > 0 ? crossData.entities[ei]?.color : '#4b5563' }}>
                                            {cnt}
                                          </span>
                                        ))}
                                      </div>
                                    </div>
                                  </td>
                                  {/* Balance % bar */}
                                  <td className="py-2.5 px-2">
                                    <div className="w-16 space-y-0.5">
                                      <div className="h-1.5 bg-[#1e2432] rounded-full overflow-hidden">
                                        <div
                                          className="h-full"
                                          style={{
                                            width: `${p.balance_pct}%`,
                                            backgroundColor: p.balance_pct >= 50 ? '#10b981' : p.balance_pct >= 25 ? '#eab308' : '#e11d48',
                                          }}
                                        />
                                      </div>
                                      <div className="text-[10px] tabular-nums text-[#aeb6c7]">{p.balance_pct}%</div>
                                    </div>
                                  </td>
                                  <td className="py-2.5 px-2 text-right font-semibold tabular-nums text-[#fb923c]">{p.relevance}</td>
                                  <td className="py-2.5 px-2 text-center">
                                    <span className={`inline-flex items-center justify-center w-5 h-5 rounded-full text-[10.5px] font-bold tabular-nums ${p.min_works >= 2 ? 'bg-[#123326] text-[#4ade80]' : 'bg-[#331b21] text-[#fda4af]'}`}>
                                      {p.min_works}
                                    </span>
                                  </td>
                                  <td className="py-2.5 px-2 text-center">
                                    <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-[#1e2645] text-[#818cf8] text-[10.5px] font-bold tabular-nums">
                                      {p.entities_hit}
                                    </span>
                                  </td>
                                  <td className="py-2.5 px-2 text-right tabular-nums text-[#818cf8] font-semibold">{p.total_works}</td>
                                  <td className="py-2.5 px-2 text-right tabular-nums text-[#9aa3b5]">{p.citation_count.toLocaleString()}</td>
                                  <td className="py-2.5 px-2 text-center">
                                    {p.held ? (
                                      <span className="px-1.5 py-0.5 rounded bg-[#132b20] text-[#4ade80] text-[10px] font-semibold">DB</span>
                                    ) : (
                                      <span className="text-[#4b5563]">—</span>
                                    )}
                                  </td>
                                </tr>
                                {/* Expanded Color-Coded Per-Entity Seed Works Cards (exact media_21.jpg!) */}
                                {open && (
                                  <tr className="bg-[#0e1117]">
                                    <td colSpan={12} className="p-4">
                                      <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-3">
                                        {crossData.entities.map((ent: any) => {
                                          const b = p.breakdown[ent.key];
                                          return (
                                            <div
                                              key={ent.key}
                                              className="bg-[#141822] border border-[#232938] rounded-md p-3 space-y-2"
                                              style={{ borderTopWidth: '3px', borderTopColor: ent.color }}
                                            >
                                              <div className="flex items-center justify-between text-[11.5px]">
                                                <span className="font-semibold" style={{ color: ent.color }}>{ent.name}</span>
                                                <span className="text-[10.5px] text-[#7c8599] tabular-nums">{b?.works_count || 0}w · {b?.events_count || 0}e</span>
                                              </div>
                                              {b?.works?.length > 0 ? (
                                                <ul className="space-y-1 text-[11px] text-[#c7cedc]">
                                                  {b.works.map((wk: any, wi: number) => (
                                                    <li key={wi} className="leading-snug">
                                                      • {wk.title} <span className="text-[#7c8599]">({wk.year})</span>
                                                    </li>
                                                  ))}
                                                </ul>
                                              ) : (
                                                <div className="text-[11px] text-[#5c6577] italic">Not cited by this paper</div>
                                              )}
                                            </div>
                                          );
                                        })}
                                      </div>
                                    </td>
                                  </tr>
                                )}
                              </React.Fragment>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* ---------- COVERAGE MATRIX HEATMAP VIEW (exact media_19.jpg & media_20.jpg!) ---------- */}
                  {!loadingCross && crossView === 'matrix' && (
                    <div className="space-y-4">
                      {/* Breadth Distribution Bars */}
                      <div className="bg-[#12151d] border border-[#232834] rounded-lg p-3.5 space-y-2">
                        <div className="text-[11px] font-semibold text-[#8b94a6]">Breadth Distribution</div>
                        {crossData.breadth_distribution.map((bd: any) => {
                          const pct = Math.round((bd.count / Math.max(1, crossData.total_bridging)) * 100);
                          const barCol = bd.hit === bd.total ? '#22c55e' : bd.hit === bd.total - 1 ? '#84cc16' : '#6366f1';
                          return (
                            <div key={bd.hit} className="flex items-center gap-3 text-[11.5px]">
                              <span className="w-10 font-mono text-[#dce2ed] tabular-nums">
                                {bd.hit}<span className="text-[#6d7688]">/{bd.total}</span>
                              </span>
                              <div className="flex-1 h-2 bg-[#1b202d] rounded-full overflow-hidden">
                                <div className="h-full rounded-full" style={{ width: `${Math.max(2, pct)}%`, backgroundColor: barCol }} />
                              </div>
                              <span className="w-24 text-right text-[#9aa3b5] tabular-nums">{bd.count} total</span>
                            </div>
                          );
                        })}
                      </div>

                      {/* Grouped Heatmap Tables */}
                      {groupedByBreadth.map((grp) => (
                        <div key={grp.hit} className="bg-[#11141a] border border-[#232834] rounded-lg overflow-x-auto">
                          <div className="px-4 py-2 bg-[#141923] border-b border-[#222836] flex items-center justify-between text-[12px]">
                            <div className="flex items-center gap-2">
                              <span className="px-2 py-0.5 rounded bg-[#143022] text-[#4ade80] font-mono text-[11px] font-semibold">
                                {grp.hit}/{grp.total}
                              </span>
                              <span className="font-semibold text-[#eef1f7]">
                                {grp.hit === grp.total ? `Citing ALL of ${grp.total} entities` : `Citing ${grp.hit} of ${grp.total} entities`}
                              </span>
                            </div>
                            <span className="text-[11px] text-[#7c8599] tabular-nums">{grp.papers.length} papers</span>
                          </div>

                          <table className="w-full text-left border-collapse text-[12px]">
                            <thead>
                              <tr className="border-b border-[#222836] text-[10.5px] uppercase text-[#7c8599] bg-[#12161f]">
                                <th className="py-2 px-4">Paper</th>
                                <th className="py-2 px-2 w-12">Yr</th>
                                {crossData.entities.map((ent: any) => (
                                  <th
                                    key={ent.key}
                                    className="py-2 px-2 text-center w-24 border-b-2"
                                    style={{ borderBottomColor: ent.color, color: '#dce2ed' }}
                                  >
                                    {ent.name.split(' ').slice(-1)[0]}
                                  </th>
                                ))}
                                <th className="py-2 px-2 text-right w-16">Seeds</th>
                                <th className="py-2 px-3 text-right w-16">Cites</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#1b202b]">
                              {grp.papers.map((p: any) => {
                                const open = expandedRowId === p.work_id;
                                const maxCell = Math.max(1, ...p.distribution);
                                return (
                                  <React.Fragment key={p.work_id}>
                                    <tr
                                      onClick={() => setExpandedRowId(open ? null : p.work_id)}
                                      className="hover:bg-[#151a24] cursor-pointer"
                                    >
                                      <td className="py-2.5 px-4">
                                        <div className="flex items-start gap-1.5">
                                          {open ? <ChevronDown className="w-3.5 h-3.5 mt-0.5 text-[#7c8599] shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 mt-0.5 text-[#7c8599] shrink-0" />}
                                          <div>
                                            <div className="text-[#7ab3ff] font-medium">{p.title}</div>
                                            <div className="text-[10.5px] text-[#6d7688]">{p.authors} · {p.venue}</div>
                                          </div>
                                        </div>
                                      </td>
                                      <td className="py-2.5 px-2 text-[#9aa3b5] tabular-nums">{p.year}</td>
                                      {crossData.entities.map((ent: any, ei: number) => {
                                        const val = p.distribution[ei] || 0;
                                        const alpha = val === 0 ? 0.04 : 0.16 + (val / maxCell) * 0.44;
                                        return (
                                          <td
                                            key={ent.key}
                                            className="py-2.5 px-2 text-center font-semibold tabular-nums border-x border-[#161a23]"
                                            style={{
                                              backgroundColor: hexToRgba(ent.color, alpha),
                                              color: val > 0 ? '#ffffff' : '#475569',
                                            }}
                                          >
                                            {val}
                                          </td>
                                        );
                                      })}
                                      <td className="py-2.5 px-2 text-right font-semibold tabular-nums text-[#eef1f7]">{p.total_works}</td>
                                      <td className="py-2.5 px-3 text-right tabular-nums text-[#9aa3b5]">{p.citation_count.toLocaleString()}</td>
                                    </tr>
                                    {open && (
                                      <tr className="bg-[#0e1117]">
                                        <td colSpan={4 + crossData.entities.length} className="p-4">
                                          <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-3">
                                            {crossData.entities.map((ent: any) => {
                                              const b = p.breakdown[ent.key];
                                              return (
                                                <div
                                                  key={ent.key}
                                                  className="bg-[#141822] border border-[#232938] rounded-md p-3 space-y-1.5"
                                                  style={{ borderTopWidth: '3px', borderTopColor: ent.color }}
                                                >
                                                  <div className="flex items-center justify-between text-[11.5px]">
                                                    <span className="font-semibold" style={{ color: ent.color }}>{ent.name}</span>
                                                    <span className="text-[10.5px] text-[#7c8599]">{b?.works_count || 0}w</span>
                                                  </div>
                                                  {b?.works?.map((wk: any, wi: number) => (
                                                    <div key={wi} className="text-[11px] text-[#c7cedc]">• {wk.title} ({wk.year})</div>
                                                  ))}
                                                </div>
                                              );
                                            })}
                                          </div>
                                        </td>
                                      </tr>
                                    )}
                                  </React.Fragment>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* ================= TAB 2: REFEREE WORKS LIST (media_18.jpg) ================= */}
      {tab === 'works' && hub && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-[11.5px]">
              {(['all', 'accepted', 'uncertain', 'rejected'] as const).map((st) => (
                <button
                  key={st}
                  onClick={() => setWorksStatusFilter(st)}
                  className={`px-2.5 py-1 rounded capitalize ${worksStatusFilter === st ? 'bg-[#222a3e] text-white font-medium' : 'text-[#8b94a6] hover:text-white'}`}
                >
                  {st}
                </button>
              ))}
            </div>
            <span className="text-[11.5px] text-[#8b94a6] tabular-nums">{hub.works.length} indexed works</span>
          </div>

          <div className="bg-[#11141a] border border-[#232834] rounded-lg divide-y divide-[#1b202b]">
            {hub.works
              .filter((w: any) => worksStatusFilter === 'all' || w.referee_status === worksStatusFilter)
              .map((w: any) => (
                <div key={w.id} className="px-4 py-3 flex items-center justify-between gap-4 hover:bg-[#151a24]">
                  <div className="flex items-start gap-4 min-w-0">
                    <span className="w-16 text-right font-semibold tabular-nums text-[#7ab3ff] text-[14px] shrink-0">
                      {w.citation_count.toLocaleString()}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[#eef1f7] font-medium text-[13px]">{w.title}</span>
                        <span className="text-[11.5px] text-[#7c8599] tabular-nums">{w.year}</span>
                        {w.held && <span className="px-1.5 py-0.2 rounded bg-[#1d2b48] text-[#7ab3ff] text-[10px] font-semibold">Z</span>}
                        {w.venue_tier === 'oral' && <span className="px-1.5 py-0.2 rounded bg-[#271b3b] text-[#d8b4fe] text-[10px] font-semibold">ORAL</span>}
                      </div>
                      <div className="text-[11px] text-[#4ade80] mt-0.5">
                        {w.editions_count} edition{w.editions_count !== 1 ? 's' : ''} · {w.venue} · harvested
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 text-[11px] text-[#7c8599]">
                    <span className="px-1.5 py-0.5 rounded border border-[#283042] font-mono text-[10px]">{w.language}</span>
                    <span className="w-2 h-2 rounded-full bg-[#34d399]" />
                  </div>
                </div>
              ))}
          </div>
        </div>
      )}

      {/* ================= TAB 3: MECHANICAL EXTRACTION VERIFICATION AUDIT (Tweet 6!) ================= */}
      {tab === 'verification' && verification && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            {[
              ['Audit Status', verification.overall_status, verification.overall_status === 'OK' ? 'text-[#4ade80]' : 'text-[#fbbf24]'],
              ['Ref Extraction', `${verification.avg_reference_extraction_pct}%`, 'text-[#7ab3ff]'],
              ['Held Full-Text', `${verification.held_works} / ${verification.total_works}`, 'text-white'],
              ['Citation Events', `${verification.verified_events} / ${verification.total_citation_events}`, 'text-white'],
              ['Unresolved Refs', String(verification.unresolved_events), verification.unresolved_events === 0 ? 'text-[#4ade80]' : 'text-[#fbbf24]'],
            ].map(([lbl, val, col]) => (
              <div key={String(lbl)} className="bg-[#12151d] border border-[#232938] rounded-lg p-3.5">
                <div className="text-[10.5px] uppercase tracking-wider text-[#7c8599]">{lbl}</div>
                <div className={`text-[20px] font-bold tabular-nums mt-1 ${col}`}>{val}</div>
              </div>
            ))}
          </div>

          <div className="bg-[#11141a] border border-[#232834] rounded-lg p-4 space-y-2">
            <div className="flex items-center gap-2 text-[13px] font-semibold text-[#eef1f7]">
              <CheckCircle2 className="w-4 h-4 text-[#4ade80]" />
              Mechanical Citation Extraction Audit ({verification.issues_count} flags)
            </div>
            {verification.issues.length === 0 ? (
              <div className="text-[12px] text-[#4ade80]">
                All held papers pass declared-vs-extracted bibliography verification cleanly!
              </div>
            ) : (
              <div className="divide-y divide-[#1c212e]">
                {verification.issues.map((iss: any, i: number) => (
                  <div key={i} className="py-2 flex items-center justify-between gap-3 text-[12px]">
                    <div>
                      <span className="font-medium text-[#eef1f7]">{iss.title}</span>{' '}
                      <span className="font-mono text-[11px] text-[#7c8ca8]">({iss.bib_key})</span>
                      <div className="text-[11.5px] text-[#fbbf24] mt-0.5">{iss.issue}</div>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-[#2b2216] text-[#fbbf24] text-[10.5px] uppercase">{iss.severity}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
        </>
      )}
    </div>
  );
};
