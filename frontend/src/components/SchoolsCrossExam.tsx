import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileText,
  FolderPlus,
  GitCompare,
  Globe,
  Loader2,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { api } from '../api';
import { useAppOverlay } from './AppOverlayContext';
import { CitationPreviewRequest, PaperPdfPreviewDrawer } from './PaperPdfPreviewDrawer';
import { BootstrapData } from '../types';

interface Props {
  bootstrap: BootstrapData;
  onSelectThinker: (thinkerId: number) => void;
  onRefreshBootstrap: () => void;
}

interface SchoolNode {
  id: number;
  name: string;
  slug: string;
  color: string;
  discipline: string;
  tradition: string;
  description: string;
  parent_id: number | null;
  depth: number;
  is_overview: boolean;
  direct_thinkers_count: number;
  cone_thinkers_count: number;
  effective_thinkers_count: number;
  subschools_count: number;
  works_count: number;
  citations_total: number;
  coverage_pct: number;
  children: SchoolNode[];
}

const COLOR_SWATCHES = ['#6366f1', '#10b981', '#e11d48', '#eab308', '#0ea5e9', '#a855f7', '#14b8a6', '#f97316'];

function hexToRgba(hex: string, alpha: number): string {
  const clean = (hex || '#6366f1').replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) || 99;
  const g = parseInt(clean.slice(2, 4), 16) || 102;
  const b = parseInt(clean.slice(4, 6), 16) || 241;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export const SchoolsCrossExam: React.FC<Props> = ({ bootstrap, onSelectThinker, onRefreshBootstrap }) => {
  const [forest, setForest] = useState<any | null>(null);
  const [loadingForest, setLoadingForest] = useState(true);

  // Tree view state (schools_3.jpg)
  const [searchForest, setSearchForest] = useState('');
  const [sortForest, setSortForest] = useState<'alpha' | 'thinkers'>('alpha');
  const [expandedTrees, setExpandedTrees] = useState<Record<number, boolean>>({});
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newDiscipline, setNewDiscipline] = useState('');
  const [newColor, setNewColor] = useState('#6366f1');
  const [newParentId, setNewParentId] = useState<number | ''>('');
  const [newThinkerIds, setNewThinkerIds] = useState<number[]>([]);
  const [creating, setCreating] = useState(false);

  // Active School Detail Hub state (schools_2.jpg, schools_1.jpg, schools_0.jpg)
  const [activeSchoolId, setActiveSchoolId] = useState<number | null>(null);
  const [schoolDetail, setSchoolDetail] = useState<any | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailTab, setDetailTab] = useState<'thinkers' | 'citations' | 'growth'>('citations');
  const [citSubTab, setCitSubTab] = useState<'papers' | 'authors' | 'venues' | 'cross'>('cross');
  const [thinkerFilter, setThinkerFilter] = useState<'all' | 'complete' | 'gaps'>('all');
  const [addThinkerId, setAddThinkerId] = useState<number | ''>('');
  const [editingMeta, setEditingMeta] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');

  // Cross-Entity School × School Selector & Results state (schools_1.jpg & schools_0.jpg)
  const [crossModeView, setCrossModeView] = useState<'picker' | 'results'>('results');
  const [seedUseCone, setSeedUseCone] = useState(true);
  const [peerSchoolDirectIds, setPeerSchoolDirectIds] = useState<number[]>([]);
  const [peerSchoolConeIds, setPeerSchoolConeIds] = useState<number[]>([]);
  const [peerThinkerIds, setPeerThinkerIds] = useState<number[]>([]);
  const [peerVenues, setPeerVenues] = useState<string[]>([]);
  const [peerTopics, setPeerTopics] = useState<string[]>([]);

  const [pickerSchoolSearch, setPickerSchoolSearch] = useState('');
  const [pickerThinkerSearch, setPickerThinkerSearch] = useState('');
  const [pickerVenueSearch, setPickerVenueSearch] = useState('');
  const [pickerTopicSearch, setPickerTopicSearch] = useState('');
  const [pickerExpanded, setPickerExpanded] = useState<Record<number, boolean>>({});

  // Results controls (exact schools_0.jpg!)
  const [resultView, setResultView] = useState<'list' | 'matrix' | 'external'>('list');
  const [minEntities, setMinEntities] = useState(2);
  const [strictMode, setStrictMode] = useState<'all' | 'strict'>('all');
  const [dbFilter, setDbFilter] = useState<'all' | 'in_db' | 'external'>('all');
  const [titleQuery, setTitleQuery] = useState('');
  const [sortBy, setSortBy] = useState('balance');
  const [crossData, setCrossData] = useState<any | null>(null);
  const [loadingCross, setLoadingCross] = useState(false);
  const [expandedRowId, setExpandedRowId] = useState<number | null>(null);

  // Triage bar (schools_0.jpg)
  const [showTriage, setShowTriage] = useState(false);
  const [triageQ, setTriageQ] = useState('');
  const [triageBundleId, setTriageBundleId] = useState<number>(bootstrap.bundles[0]?.id || 0);
  const [triageBusy, setTriageBusy] = useState(false);
  const [triageResult, setTriageResult] = useState<any | null>(null);

  // Live OpenAlex External School × School bridging
  const [liveExternal, setLiveExternal] = useState<any | null>(null);
  const [loadingExternal, setLoadingExternal] = useState(false);
  const [savedLiveKeys, setSavedLiveKeys] = useState<Record<string, string>>({});
  const [pdfPreview, setPdfPreview] = useState<CitationPreviewRequest | null>(null);

  const loadForest = async () => {
    setLoadingForest(true);
    try {
      const res = await api.listSchoolsForest();
      setForest(res);
      const initExp: Record<number, boolean> = {};
      for (const n of res.tree || []) {
        initExp[n.id] = true;
      }
      setExpandedTrees((prev) => (Object.keys(prev).length ? prev : initExp));
      setPickerExpanded((prev) => (Object.keys(prev).length ? prev : initExp));
    } finally {
      setLoadingForest(false);
    }
  };

  useEffect(() => {
    loadForest();
  }, []);

  const openSchool = async (
    schoolId: number,
    initialTab: 'thinkers' | 'citations' | 'growth' = 'thinkers',
    autoRunPeer = false
  ) => {
    setActiveSchoolId(schoolId);
    setDetailTab(initialTab);
    setLoadingDetail(true);
    setCrossData(null);
    setLiveExternal(null);
    setExpandedRowId(null);
    try {
      const res = await api.getSchoolDetail(schoolId, true);
      setSchoolDetail(res);
      setEditName(res.school.name);
      setEditDesc(res.school.description || '');
      const hasSubs = res.school.subschools_count > 0;
      setSeedUseCone(hasSubs);

      // Auto-pick the strongest co-cited peer school so "Cross-Examine" immediately demonstrates School A × School B!
      const topPeer = (res.co_cited_schools || []).find(
        (cs: any) => cs.id !== schoolId && cs.id !== res.school.parent_id
      );
      if (autoRunPeer && topPeer) {
        if (topPeer.subschools_count > 0) {
          setPeerSchoolConeIds([topPeer.id]);
          setPeerSchoolDirectIds([]);
        } else {
          setPeerSchoolDirectIds([topPeer.id]);
          setPeerSchoolConeIds([]);
        }
        setPeerThinkerIds([]);
        setPeerVenues([]);
        setPeerTopics([]);
        setCitSubTab('cross');
        setCrossModeView('results');
      } else {
        setPeerSchoolDirectIds(topPeer && topPeer.subschools_count === 0 ? [topPeer.id] : []);
        setPeerSchoolConeIds(topPeer && topPeer.subschools_count > 0 ? [topPeer.id] : []);
        setPeerThinkerIds([]);
        setPeerVenues([]);
        setPeerTopics([]);
        setCrossModeView(initialTab === 'citations' ? 'picker' : 'results');
      }
    } finally {
      setLoadingDetail(false);
    }
  };

  // Compute combined cross-entity school arguments
  const buildCrossPayload = () => {
    if (!activeSchoolId) return null;
    const directSchools = new Set<number>(peerSchoolDirectIds);
    const coneSchools = new Set<number>(peerSchoolConeIds);
    if (seedUseCone && (schoolDetail?.school?.subschools_count || 0) > 0) {
      coneSchools.add(activeSchoolId);
      directSchools.delete(activeSchoolId);
    } else {
      directSchools.add(activeSchoolId);
      coneSchools.delete(activeSchoolId);
    }
    return {
      school_ids: Array.from(directSchools),
      school_cone_ids: Array.from(coneSchools),
      entity_ids: peerThinkerIds,
      venues: peerVenues,
      topic_tags: peerTopics,
      min_entities: minEntities,
      mode: strictMode,
      db_filter: dbFilter,
      query: titleQuery,
      sort_by: sortBy,
    };
  };

  const runCrossComparison = async () => {
    const payload = buildCrossPayload();
    if (!payload) return;
    const totalSelected =
      payload.school_ids.length +
      payload.school_cone_ids.length +
      payload.entity_ids.length +
      payload.venues.length +
      payload.topic_tags.length;
    if (totalSelected < 2) return;
    setLoadingCross(true);
    try {
      const res = await api.crossAnalysis(payload);
      setCrossData(res);
      if (res.papers?.length > 0 && expandedRowId === null) {
        setExpandedRowId(res.papers[0].work_id);
      }
    } finally {
      setLoadingCross(false);
    }
  };

  useEffect(() => {
    if (activeSchoolId && detailTab === 'citations' && citSubTab === 'cross' && crossModeView === 'results') {
      runCrossComparison();
    }
  }, [
    activeSchoolId,
    detailTab,
    citSubTab,
    crossModeView,
    seedUseCone,
    peerSchoolDirectIds,
    peerSchoolConeIds,
    peerThinkerIds,
    peerVenues,
    peerTopics,
    minEntities,
    strictMode,
    dbFilter,
    titleQuery,
    sortBy,
  ]);

  const handleFetchExternalLive = async () => {
    const payload = buildCrossPayload();
    if (!payload) return;
    setLoadingExternal(true);
    try {
      const res = await api.liveSchoolCross({
        school_ids: payload.school_ids,
        school_cone_ids: payload.school_cone_ids,
        entity_ids: payload.entity_ids,
      });
      setLiveExternal(res);
    } finally {
      setLoadingExternal(false);
    }
  };

  const handleSaveExternal = async (paper: any) => {
    const res = await api.saveLivePaper(paper);
    setSavedLiveKeys((prev) => ({ ...prev, [paper.external_id || paper.title]: res.bib_key }));
    onRefreshBootstrap();
  };

  const handleCreateSchool = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setCreating(true);
    try {
      const created = await api.createSchool({
        name: newName.trim(),
        description: newDesc.trim(),
        discipline: newDiscipline.trim() || 'Interdisciplinary',
        color: newColor,
        parent_id: newParentId === '' ? null : Number(newParentId),
        thinker_ids: newThinkerIds,
      });
      setNewName('');
      setNewDesc('');
      setNewDiscipline('');
      setNewParentId('');
      setNewThinkerIds([]);
      setShowCreateModal(false);
      await loadForest();
      onRefreshBootstrap();
      setActiveSchoolId(created.school.id);
      setSchoolDetail(created);
      setDetailTab('thinkers');
    } finally {
      setCreating(false);
    }
  };

  const handleSaveMeta = async () => {
    if (!activeSchoolId || !editName.trim()) return;
    const updated = await api.updateSchool(activeSchoolId, { name: editName.trim(), description: editDesc.trim() });
    setSchoolDetail(updated);
    setEditingMeta(false);
    loadForest();
    onRefreshBootstrap();
  };

  const { showToast } = useAppOverlay();
  const handleMemberChange = async (thinkerId: number, action: 'add' | 'remove', thinkerName?: string) => {
    if (!activeSchoolId) return;
    const sid = activeSchoolId;
    const sname = schoolDetail?.school?.name || 'school';
    const updated = await api.patchSchoolMember(sid, { thinker_id: thinkerId, action });
    setSchoolDetail(updated);
    if (action === 'add') setAddThinkerId('');
    loadForest();
    onRefreshBootstrap();
    if (action === 'remove') {
      showToast({
        message: `Removed ${thinkerName || 'thinker'} from ${sname}`,
        undoLabel: 'Undo',
        onUndo: async () => {
          const restored = await api.patchSchoolMember(sid, { thinker_id: thinkerId, action: 'add' });
          setSchoolDetail(restored);
          loadForest();
          onRefreshBootstrap();
        },
      });
    }
  };

  const handleRunTriage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!triageQ.trim() || !crossData?.papers?.length) return;
    setTriageBusy(true);
    try {
      const res = await api.researchTriage({
        research_question: triageQ.trim(),
        work_ids: crossData.papers.slice(0, 30).map((p: any) => p.work_id),
        bundle_id: triageBundleId || null,
      });
      setTriageResult(res);
      onRefreshBootstrap();
    } finally {
      setTriageBusy(false);
    }
  };

  const togglePeerDirect = (sid: number) => {
    if (sid === activeSchoolId) return;
    setPeerSchoolConeIds((prev) => prev.filter((x) => x !== sid));
    setPeerSchoolDirectIds((prev) => (prev.includes(sid) ? prev.filter((x) => x !== sid) : [...prev, sid]));
  };

  const togglePeerCone = (sid: number) => {
    if (sid === activeSchoolId) {
      setSeedUseCone((v) => !v);
      return;
    }
    setPeerSchoolDirectIds((prev) => prev.filter((x) => x !== sid));
    setPeerSchoolConeIds((prev) => (prev.includes(sid) ? prev.filter((x) => x !== sid) : [...prev, sid]));
  };

  const allFlatSchools: SchoolNode[] = forest?.flat || [];
  const schoolById = useMemo(() => {
    const m = new Map<number, SchoolNode>();
    for (const s of allFlatSchools) m.set(s.id, s);
    return m;
  }, [allFlatSchools]);

  const totalSelectedForCross =
    (activeSchoolId ? 1 : 0) +
    peerSchoolDirectIds.length +
    peerSchoolConeIds.length +
    peerThinkerIds.length +
    peerVenues.length +
    peerTopics.length;

  // Recursive forest renderer (exact schools_3.jpg visual grammar!)
  const renderForestNode = (node: SchoolNode, depth = 0): React.ReactNode => {
    const q = searchForest.trim().toLowerCase();
    const matchesSelf = !q || node.name.toLowerCase().includes(q) || node.description.toLowerCase().includes(q);
    const matchingChildren = (node.children || [])
      .slice()
      .sort((a, b) => (sortForest === 'thinkers' ? b.cone_thinkers_count - a.cone_thinkers_count : a.name.localeCompare(b.name)));
    const renderedKids = matchingChildren.map((c) => renderForestNode(c, depth + 1)).filter(Boolean);
    if (!matchesSelf && renderedKids.length === 0) return null;

    const hasKids = node.children && node.children.length > 0;
    const isExp = q ? true : !!expandedTrees[node.id];

    return (
      <div key={node.id}>
        <div
          className="group flex items-center justify-between gap-2 py-2 px-3 rounded-md hover:bg-[#171c28] transition-colors cursor-pointer"
          style={{ paddingLeft: `${12 + depth * 22}px` }}
          onClick={() => openSchool(node.id, 'thinkers', false)}
        >
          <div className="flex items-center gap-2 min-w-0">
            {hasKids ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setExpandedTrees((prev) => ({ ...prev, [node.id]: !prev[node.id] }));
                }}
                className="text-[#6d7688] hover:text-white p-0.5"
                aria-label="Toggle sub-schools"
              >
                {isExp ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
              </button>
            ) : (
              <span className="w-4 inline-block shrink-0" />
            )}
            <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: node.color }} />
            <span
              className={`truncate ${
                depth === 0 ? 'text-[14px] font-semibold text-[#eef1f7]' : 'text-[13px] font-medium text-[#cfd7e6]'
              } group-hover:text-white`}
            >
              {node.name}
            </span>
            {node.is_overview && (
              <span className="px-1.5 py-0.2 rounded bg-[#1d2233] border border-[#2f3852] text-[10px] text-[#9aa8c7]">
                overview
              </span>
            )}
          </div>

          <div className="flex items-center gap-3 shrink-0 text-[11.5px] tabular-nums">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                openSchool(node.id, 'citations', true);
              }}
              className="opacity-0 group-hover:opacity-100 px-2 py-0.5 rounded bg-[#25234a] border border-[#4f46e5]/60 text-[#c4b5fd] hover:bg-[#312e63] text-[11px] transition-opacity"
            >
              Cross-Examine →
            </button>
            <span className="text-[#9aa6be] w-14 text-right">
              {node.is_overview ? `${node.cone_thinkers_count}t` : `${node.direct_thinkers_count}t`}
            </span>
            <span className="text-[#6d7688] w-14 text-right">
              {node.subschools_count > 0 ? `${node.subschools_count} sub` : ''}
            </span>
          </div>
        </div>
        {hasKids && isExp && <div className="border-l border-[#1f2636] ml-6">{renderedKids}</div>}
      </div>
    );
  };

  // Recursive Cross-Entity Tree Picker renderer (exact schools_1.jpg!)
  const renderPickerSchoolNode = (node: SchoolNode, depth = 0): React.ReactNode => {
    const q = pickerSchoolSearch.trim().toLowerCase();
    const matchesSelf = !q || node.name.toLowerCase().includes(q);
    const renderedKids = (node.children || []).map((c) => renderPickerSchoolNode(c, depth + 1)).filter(Boolean);
    if (!matchesSelf && renderedKids.length === 0) return null;

    const hasKids = node.children && node.children.length > 0;
    const isExp = q ? true : !!pickerExpanded[node.id];
    const isSeed = node.id === activeSchoolId;
    const isDirectSelected = isSeed ? !seedUseCone : peerSchoolDirectIds.includes(node.id);
    const isConeSelected = isSeed ? seedUseCone && node.subschools_count > 0 : peerSchoolConeIds.includes(node.id);

    return (
      <div key={node.id}>
        <div
          className={`flex items-center justify-between gap-2 py-1.5 px-2 rounded text-[12.5px] ${
            isDirectSelected || isConeSelected ? 'bg-[#1a1f36]' : 'hover:bg-[#151926]'
          }`}
          style={{ paddingLeft: `${8 + depth * 20}px` }}
        >
          <div className="flex items-center gap-2 min-w-0">
            {hasKids ? (
              <button
                type="button"
                onClick={() => setPickerExpanded((p) => ({ ...p, [node.id]: !p[node.id] }))}
                className="text-[#6d7688] hover:text-white"
              >
                {isExp ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
              </button>
            ) : (
              <span className="w-3.5 inline-block shrink-0" />
            )}
            <input
              type="checkbox"
              checked={isDirectSelected || isConeSelected}
              disabled={isSeed}
              onChange={() => {
                if (node.is_overview && node.subschools_count > 0) {
                  togglePeerCone(node.id);
                } else {
                  togglePeerDirect(node.id);
                }
              }}
              className="accent-[#6366f1] cursor-pointer"
            />
            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: node.color }} />
            <span className={`truncate ${isSeed ? 'text-[#a5b4fc] font-semibold' : 'text-[#dce2ee]'}`}>
              {node.name} {isSeed && <span className="text-[10.5px] font-normal text-[#818cf8]">(seed)</span>}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0 text-[11px] tabular-nums">
            <span className="text-[#7c8599]">
              {node.is_overview ? 'overview' : `${node.direct_thinkers_count}t`}
            </span>
            {node.subschools_count > 0 && (
              <button
                type="button"
                onClick={() => togglePeerCone(node.id)}
                title="Select this school together with its entire descendant sub-school cone as one deduplicated entity"
                className={`px-2 py-0.5 rounded-full border text-[10.5px] font-medium transition-colors ${
                  isConeSelected
                    ? 'bg-[#4f46e5] border-[#818cf8] text-white shadow-sm'
                    : 'bg-[#141824] border-[#2d354c] text-[#9aa8c7] hover:border-[#6366f1] hover:text-white'
                }`}
              >
                +{node.subschools_count} sub ({node.cone_thinkers_count}t)
              </button>
            )}
          </div>
        </div>
        {hasKids && isExp && <div>{renderedKids}</div>}
      </div>
    );
  };

  if (loadingForest && !forest) {
    return <div className="py-12 text-center text-[#8b94a6]">Loading Schools of Thought forest…</div>;
  }

  // =========================================================================
  // VIEW 1: SCHOOLS OF THOUGHT FOREST (exact schools_3.jpg!)
  // =========================================================================
  if (activeSchoolId === null) {
    const sortedRoots = [...(forest?.tree || [])].sort((a: SchoolNode, b: SchoolNode) =>
      sortForest === 'thinkers' ? b.cone_thinkers_count - a.cone_thinkers_count : a.name.localeCompare(b.name)
    );

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-3xl">
            <h1 className="text-[24px] font-semibold text-[#f1f4f9] tracking-tight">Schools of Thought</h1>
            <p className="text-[12.5px] text-[#9aa3b5] leading-relaxed">
              Intellectual traditions, debates, and research programs — each collects the thinkers who shaped it. Open any
              school for its thinker coverage audit, citation analysis, or{' '}
              <strong className="text-[#dce2ed]">School × School</strong> cross-examination to discover bridging literature
              at their intersection.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowCreateModal((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#4f46e5] hover:bg-[#4338ca] text-white text-[12px] font-medium shadow-sm"
            >
              <FolderPlus className="w-3.5 h-3.5" /> New School / Sub-School
            </button>
            {allFlatSchools.length >= 2 && (
              <button
                type="button"
                onClick={() => openSchool(allFlatSchools[0].id, 'citations', true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#181d2c] border border-[#343f63] hover:border-[#6366f1] text-[#c7d2fe] text-[12px] font-medium"
              >
                <GitCompare className="w-3.5 h-3.5" /> Quick School × School Intersection
              </button>
            )}
          </div>
        </div>

        {/* Inline School / Sub-School Creator */}
        {showCreateModal && (
          <form
            onSubmit={handleCreateSchool}
            className="bg-[#131722] border border-[#323d59] rounded-lg p-4 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[14px] font-semibold text-white">Create School of Thought or Sub-School</h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="text-[11.5px] text-[#8b94a6] hover:text-white"
              >
                Cancel
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="School name (e.g. Anthropology of Skill and Making)"
                required
                className="bg-[#0d1017] border border-[#2a3348] rounded px-3 py-1.5 text-[12.5px] text-white"
              />
              <input
                value={newDiscipline}
                onChange={(e) => setNewDiscipline(e.target.value)}
                placeholder="Discipline / Tradition"
                className="bg-[#0d1017] border border-[#2a3348] rounded px-3 py-1.5 text-[12.5px] text-white"
              />
              <select
                value={newParentId}
                onChange={(e) => setNewParentId(e.target.value ? Number(e.target.value) : '')}
                className="bg-[#0d1017] border border-[#2a3348] rounded px-3 py-1.5 text-[12.5px] text-[#dce2ed]"
              >
                <option value="">Top-level school (no parent)</option>
                {allFlatSchools.map((s) => (
                  <option key={s.id} value={s.id}>
                    Sub-school under: {s.name}
                  </option>
                ))}
              </select>
            </div>
            <textarea
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              rows={2}
              placeholder="Short scope statement describing the tradition, questions, and debates…"
              className="w-full bg-[#0d1017] border border-[#2a3348] rounded px-3 py-1.5 text-[12.5px] text-white"
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5">
                <span className="text-[11.5px] text-[#8b94a6] mr-1">Color:</span>
                {COLOR_SWATCHES.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setNewColor(c)}
                    className={`w-5 h-5 rounded-full border-2 ${newColor === c ? 'border-white scale-110' : 'border-transparent'}`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
              <button
                type="submit"
                disabled={creating || !newName.trim()}
                className="px-4 py-1.5 rounded bg-[#4f46e5] hover:bg-[#4338ca] text-white text-[12px] font-medium disabled:opacity-50"
              >
                {creating ? 'Creating…' : 'Create School'}
              </button>
            </div>
            <div>
              <div className="text-[11px] text-[#8b94a6] mb-1.5">
                Initial member thinkers ({newThinkerIds.length} selected — optional):
              </div>
              <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                {(forest?.thinkers || []).map((t: any) => {
                  const sel = newThinkerIds.includes(t.id);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() =>
                        setNewThinkerIds((prev) => (sel ? prev.filter((x) => x !== t.id) : [...prev, t.id]))
                      }
                      className={`px-2 py-0.5 rounded-full text-[11px] border ${
                        sel
                          ? 'bg-[#262b52] border-[#6366f1] text-white'
                          : 'bg-[#10131b] border-[#252c3c] text-[#9aa3b5] hover:text-white'
                      }`}
                    >
                      {t.name}
                    </button>
                  );
                })}
              </div>
            </div>
          </form>
        )}

        {/* Search, Sort & Expand/Collapse Bar (schools_3.jpg) */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 flex-1 min-w-[260px]">
            <div className="relative flex-1 max-w-md">
              <Search className="w-3.5 h-3.5 text-[#6d7688] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={searchForest}
                onChange={(e) => setSearchForest(e.target.value)}
                placeholder="Search schools of thought…"
                className="w-full bg-[#11141c] border border-[#252c3d] rounded-md pl-8 pr-3 py-1.5 text-[12.5px] text-[#eef1f7]"
              />
            </div>
            <select
              value={sortForest}
              onChange={(e) => setSortForest(e.target.value as any)}
              className="bg-[#11141c] border border-[#252c3d] rounded-md px-2.5 py-1.5 text-[12px] text-[#dce2ed]"
            >
              <option value="alpha">Name A–Z</option>
              <option value="thinkers">Thinkers ↓</option>
            </select>
          </div>
          <div className="text-[12px] text-[#8b94a6] tabular-nums">
            {forest?.summary?.total_schools || 0} schools · {forest?.summary?.total_thinkers || 0} thinkers
          </div>
        </div>

        {/* Forest Tree Panel (exact schools_3.jpg layout!) */}
        <div className="bg-[#11141b] border border-[#222836] rounded-lg overflow-hidden">
          <div className="flex items-center justify-between px-4 py-2.5 border-b border-[#1d2331] bg-[#131720] text-[11.5px] text-[#8b94a6]">
            <span>
              {forest?.summary?.tree_roots || 0} school trees · {forest?.summary?.standalone || 0} standalone ·{' '}
              {forest?.summary?.edges || 0} sub-school edges
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const all: Record<number, boolean> = {};
                  for (const s of allFlatSchools) all[s.id] = true;
                  setExpandedTrees(all);
                }}
                className="px-2 py-0.5 rounded bg-[#181d29] border border-[#2a3245] text-[#cbd5e1] hover:text-white text-[11px]"
              >
                Expand all
              </button>
              <button
                type="button"
                onClick={() => setExpandedTrees({})}
                className="px-2 py-0.5 rounded bg-[#181d29] border border-[#2a3245] text-[#cbd5e1] hover:text-white text-[11px]"
              >
                Collapse all
              </button>
            </div>
          </div>

          <div className="p-2 divide-y divide-[#171c26]">
            {sortedRoots.map((root: SchoolNode) => renderForestNode(root, 0))}
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // VIEW 2: SCHOOL DETAIL HUB + SCHOOL × SCHOOL CROSS-EXAMINATION
  // (schools_2.jpg, schools_1.jpg, schools_0.jpg)
  // =========================================================================
  const sch = schoolDetail?.school;
  const filteredThinkers = (schoolDetail?.thinkers || []).filter((t: any) => {
    if (thinkerFilter === 'complete') return t.status !== 'Gaps';
    if (thinkerFilter === 'gaps') return t.status === 'Gaps';
    return true;
  });
  const memberIdSet = new Set<number>((schoolDetail?.thinkers || []).map((t: any) => t.id));
  const nonMembers = (forest?.thinkers || []).filter((t: any) => !memberIdSet.has(t.id));

  return (
    <div className="space-y-4">
      {/* Breadcrumb back to Schools forest */}
      <div className="flex items-center gap-2 text-[12px] text-[#818cf8]">
        <button
          type="button"
          onClick={() => setActiveSchoolId(null)}
          className="inline-flex items-center gap-1 hover:text-white"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Schools of Thought
        </button>
        {(sch?.breadcrumb || []).map((b: any) => (
          <React.Fragment key={b.id}>
            <span className="text-[#525c70]">/</span>
            <button type="button" onClick={() => openSchool(b.id, 'thinkers')} className="hover:text-white">
              {b.name}
            </button>
          </React.Fragment>
        ))}
      </div>

      {loadingDetail || !sch ? (
        <div className="py-12 text-center text-[#8b94a6]">Loading school hub…</div>
      ) : (
        <>
          {/* School Serif Header Box (exact schools_0/1/2.jpg!) */}
          <div className="bg-[#121620] border border-[#242b3c] rounded-lg p-5 space-y-2.5">
            {editingMeta ? (
              <div className="space-y-2">
                <input
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full bg-[#0c0f16] border border-[#323d59] rounded px-3 py-1.5 text-[18px] font-serif-title text-white"
                />
                <textarea
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  rows={2}
                  className="w-full bg-[#0c0f16] border border-[#323d59] rounded px-3 py-1.5 text-[12.5px] text-[#dce2ed]"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={handleSaveMeta}
                    className="px-3 py-1 rounded bg-[#4f46e5] text-white text-[12px]"
                  >
                    Save school
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingMeta(false)}
                    className="px-3 py-1 rounded bg-[#1b202d] text-[#9aa3b5] text-[12px]"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-3">
                  <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: sch.color }} />
                  <h2 className="text-[24px] font-semibold font-serif-title text-[#f3f6fb]">{sch.name}</h2>
                  <button
                    type="button"
                    onClick={() => setEditingMeta(true)}
                    className="inline-flex items-center gap-1 text-[11.5px] text-[#8b94a6] hover:text-white"
                  >
                    <Pencil className="w-3 h-3" /> Edit
                  </button>
                </div>
                {sch.description && <p className="text-[13px] text-[#a9b4c7] max-w-4xl leading-relaxed">{sch.description}</p>}
                <div className="flex flex-wrap items-center gap-3 text-[12px] text-[#8b94a6] tabular-nums pt-0.5">
                  <span>
                    <strong className="text-[#dce2ed]">{sch.cone_thinkers_count}</strong> thinkers
                    {sch.subschools_count > 0 && ` (${sch.direct_thinkers_count} direct · +${sch.subschools_count} sub-schools)`}
                  </span>
                  <span>·</span>
                  <span>{sch.total_works.toLocaleString()} harvested works</span>
                  <span>·</span>
                  <span>Coverage <strong className="text-[#4ade80]">{sch.coverage_pct}%</strong></span>
                </div>
              </>
            )}
          </div>

          {/* Primary Pill Tabs matching schools_0/1/2.jpg: Thinkers (N) | Citation Analysis | Growth */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5">
              {(
                [
                  ['thinkers', `Thinkers (${sch.cone_thinkers_count})`],
                  ['citations', 'Citation Analysis'],
                  ['growth', 'Growth'],
                ] as const
              ).map(([id, lbl]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setDetailTab(id)}
                  className={`px-3.5 py-1.5 rounded-md text-[12.5px] font-medium transition-colors ${
                    detailTab === id
                      ? 'bg-[#4f46e5] text-white shadow-sm'
                      : 'bg-[#141822] border border-[#252c3d] text-[#a9b4c7] hover:text-white'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            {sch.subschools?.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="text-[#6d7688]">Sub-schools:</span>
                {sch.subschools.map((sub: any) => (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => openSchool(sub.id, detailTab)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#151926] border border-[#283148] text-[#cbd5e1] hover:border-[#6366f1]"
                  >
                    <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: sub.color }} />
                    {sub.name}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* ================= TAB A: THINKERS COVERAGE AUDIT (exact schools_2.jpg!) ================= */}
          {detailTab === 'thinkers' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1.5 text-[12px]">
                  <span className="text-[#7c8599] mr-1">Show:</span>
                  {(
                    [
                      ['all', `All (${schoolDetail.thinkers.length})`],
                      ['complete', `Complete (${sch.complete_count})`],
                      ['gaps', `Incomplete (${sch.incomplete_count})`],
                    ] as const
                  ).map(([id, lbl]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setThinkerFilter(id)}
                      className={`px-2.5 py-1 rounded-md text-[11.5px] ${
                        thinkerFilter === id
                          ? 'bg-[#4f46e5] text-white font-medium'
                          : 'bg-[#141822] border border-[#252c3d] text-[#a9b4c7] hover:text-white'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>

                {/* Add Thinker to School */}
                {nonMembers.length > 0 && (
                  <div className="flex items-center gap-2">
                    <select
                      value={addThinkerId}
                      onChange={(e) => setAddThinkerId(e.target.value ? Number(e.target.value) : '')}
                      className="bg-[#11141c] border border-[#2a3348] rounded px-2.5 py-1 text-[12px] text-[#dce2ed]"
                    >
                      <option value="">+ Add thinker to school…</option>
                      {nonMembers.map((t: any) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                    {addThinkerId !== '' && (
                      <button
                        type="button"
                        onClick={() => handleMemberChange(Number(addThinkerId), 'add')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#4f46e5] text-white text-[11.5px]"
                      >
                        <Plus className="w-3 h-3" /> Add
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="bg-[#11141b] border border-[#222836] rounded-lg overflow-x-auto">
                <table className="w-full text-left border-collapse text-[12.5px]">
                  <thead>
                    <tr className="border-b border-[#202635] text-[10.5px] uppercase tracking-wider text-[#7c8599] bg-[#141822]">
                      <th className="py-2.5 px-4">Name ▲</th>
                      <th className="py-2.5 px-3">Role / Sub-school</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3 text-right">Works</th>
                      <th className="py-2.5 px-3 w-32">Works %</th>
                      <th className="py-2.5 px-3 text-right">Citations</th>
                      <th className="py-2.5 px-3 w-32">Citations %</th>
                      <th className="py-2.5 px-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1a202d]">
                    {filteredThinkers.map((t: any) => (
                      <tr key={t.id} className="hover:bg-[#161b28]">
                        <td className="py-2.5 px-4">
                          <button
                            type="button"
                            onClick={() => onSelectThinker(t.id)}
                            className="font-semibold text-[#eef1f7] hover:text-[#818cf8] text-left"
                          >
                            {t.name}
                          </button>
                          {t.years_active && <span className="text-[11px] text-[#6d7688] ml-1.5">({t.years_active})</span>}
                        </td>
                        <td className="py-2.5 px-3 text-[11.5px] text-[#9aa3b5]">
                          {t.is_direct ? (
                            <span className="capitalize px-2 py-0.5 rounded bg-[#181e2c] border border-[#283248] text-[#cbd5e1] text-[10.5px]">
                              {t.circle}
                            </span>
                          ) : (
                            <span className="text-[11px] text-[#818cf8]">via {t.via_school}</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10.5px] font-medium ${
                              t.status === 'Gaps'
                                ? 'bg-[#2e2313] border border-[#5c441e] text-[#fbbf24]'
                                : 'bg-[#122b21] border border-[#1f563f] text-[#4ade80]'
                            }`}
                          >
                            {t.status}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-[#cfd7e6]">
                          <span className="text-[#4ade80] font-medium">{t.works_held}</span>{' '}
                          <span className="text-[#6d7688]">/ {t.works_expected}</span>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="space-y-1">
                            <div className="text-[11px] tabular-nums text-[#4ade80] font-medium">{t.works_pct}%</div>
                            <div className="h-1.5 rounded-full bg-[#1e2536] overflow-hidden">
                              <div
                                className="h-full rounded-full"
                                style={{
                                  width: `${Math.min(100, t.works_pct)}%`,
                                  backgroundColor: t.works_pct >= 90 ? '#22c55e' : '#eab308',
                                }}
                              />
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-[#cfd7e6]">
                          <span className="text-[#4ade80] font-medium">{t.citations_harvested.toLocaleString()}</span>{' '}
                          <span className="text-[#6d7688]">/ {t.citations_expected.toLocaleString()}</span>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="space-y-1">
                            <div className="text-[11px] tabular-nums text-[#4ade80] font-medium">{t.citations_pct}%</div>
                            <div className="h-1.5 rounded-full bg-[#1e2536] overflow-hidden">
                              <div
                                className="h-full rounded-full"
                                style={{
                                  width: `${Math.min(100, t.citations_pct)}%`,
                                  backgroundColor: t.citations_pct >= 90 ? '#22c55e' : '#eab308',
                                }}
                              />
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {t.is_direct && (
                            <button
                              type="button"
                              onClick={() => handleMemberChange(t.id, 'remove', t.name)}
                              title={`Remove ${t.name} from ${sch.name}`}
                              className="p-1 text-[#6d7688] hover:text-[#fda4af]"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ================= TAB B: CITATION ANALYSIS (schools_1.jpg & schools_0.jpg!) ================= */}
          {detailTab === 'citations' && (
            <div className="space-y-4">
              {/* Inner pill bar matching schools_0.jpg & schools_1.jpg */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      ['papers', `Citing Papers (${schoolDetail.citing_papers.length})`],
                      ['authors', `Citing Authors (${schoolDetail.citing_authors.length})`],
                      ['venues', `Citing Venues (${schoolDetail.citing_venues.length})`],
                      ['cross', 'Cross-Entity'],
                    ] as const
                  ).map(([id, lbl]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setCitSubTab(id)}
                      className={`px-3 py-1 rounded-md text-[12px] font-medium ${
                        citSubTab === id
                          ? 'bg-[#4f46e5] text-white'
                          : 'bg-[#141822] border border-[#252c3d] text-[#a9b4c7] hover:text-white'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>

              {citSubTab === 'papers' && (
                <div className="bg-[#11141b] border border-[#222836] rounded-lg overflow-x-auto">
                  <table className="w-full text-left border-collapse text-[12px]">
                    <thead>
                      <tr className="border-b border-[#202635] text-[10.5px] uppercase text-[#7c8599] bg-[#141822]">
                        <th className="py-2.5 px-4">Paper Citing {sch.name}</th>
                        <th className="py-2.5 px-3">Authors</th>
                        <th className="py-2.5 px-2">Yr</th>
                        <th className="py-2.5 px-3 text-right">Thinkers Cited</th>
                        <th className="py-2.5 px-3 text-right">Works Cited</th>
                        <th className="py-2.5 px-3 text-right">Events</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1a202d]">
                      {schoolDetail.citing_papers.map((p: any) => (
                        <tr key={p.work_id} className="hover:bg-[#161b28]">
                          <td className="py-2.5 px-4 font-medium text-[#7ab3ff]">{p.title}</td>
                          <td className="py-2.5 px-3 text-[#a9b4c7]">{p.authors}</td>
                          <td className="py-2.5 px-2 tabular-nums text-[#8b94a6]">{p.year}</td>
                          <td className="py-2.5 px-3 text-right tabular-nums text-[#c4b5fd] font-semibold">{p.thinkers_cited}</td>
                          <td className="py-2.5 px-3 text-right tabular-nums text-[#93c5fd] font-semibold">{p.works_cited}</td>
                          <td className="py-2.5 px-3 text-right tabular-nums text-[#dce2ed]">{p.events_count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {citSubTab === 'authors' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {schoolDetail.citing_authors.map((a: any) => (
                    <div
                      key={a.author}
                      className="flex items-center justify-between bg-[#121620] border border-[#232a3b] rounded-md px-3.5 py-2.5 text-[12.5px]"
                    >
                      <span className="text-[#e6ebf4] font-medium truncate">{a.author}</span>
                      <span className="text-[#818cf8] font-mono text-[11.5px] tabular-nums">{a.papers} papers</span>
                    </div>
                  ))}
                </div>
              )}

              {citSubTab === 'venues' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {schoolDetail.citing_venues.map((v: any) => (
                    <div
                      key={v.venue}
                      className="flex items-center justify-between bg-[#121620] border border-[#232a3b] rounded-md px-3.5 py-2.5 text-[12.5px]"
                    >
                      <span className="text-[#e6ebf4] truncate">{v.venue}</span>
                      <span className="text-[#4ade80] font-mono text-[11.5px] tabular-nums">{v.papers} papers</span>
                    </div>
                  ))}
                </div>
              )}

              {/* ================= CROSS-ENTITY: PICKER (schools_1.jpg) ================= */}
              {citSubTab === 'cross' && crossModeView === 'picker' && (
                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <h3 className="text-[17px] font-semibold text-[#f1f4f9]">Cross-Entity Citation Analysis</h3>
                    <p className="text-[12px] text-[#8b94a6]">
                      Compare this school of thought against other schools of thought, thinkers, venues, and topics to discover
                      literature at their intersection.
                    </p>
                    <div className="flex flex-wrap items-center gap-2 pt-1 text-[12px]">
                      <span className="text-[#8b94a6]">Analyzing from:</span>
                      <span className="inline-flex items-center gap-2 px-3 py-1 rounded bg-[#181d2c] border border-[#3a4670] text-white font-medium">
                        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: sch.color }} />
                        {sch.name}
                        <span className="text-[11px] text-[#9aa8c7] font-normal">
                          {seedUseCone ? sch.cone_thinkers_count : sch.direct_thinkers_count} thinkers
                        </span>
                        {sch.subschools_count > 0 && (
                          <button
                            type="button"
                            onClick={() => setSeedUseCone((v) => !v)}
                            className={`px-1.5 py-0.2 rounded-full text-[10px] border ${
                              seedUseCone
                                ? 'bg-[#4f46e5] border-[#818cf8] text-white'
                                : 'bg-[#10131b] border-[#2d354c] text-[#9aa8c7]'
                            }`}
                          >
                            +{sch.subschools_count} sub
                          </button>
                        )}
                      </span>
                    </div>
                  </div>

                  {/* Explainer callout matching schools_1.jpg */}
                  <div className="bg-[#131722] border border-[#252d42] rounded-lg px-4 py-2.5 text-[12px] text-[#a9b4c7]">
                    School-vs-school analysis starts here: pick one or more entries under{' '}
                    <strong className="text-white">Schools of Thought</strong>, then run the comparison. Schools with
                    sub-schools can be selected as <strong className="text-white">direct members</strong> (checkbox) or as the{' '}
                    <strong className="text-white">whole sub-school cone</strong> (the{' '}
                    <code className="px-1 py-0.2 rounded bg-[#1d2336] text-[#a5b4fc]">+N sub</code> chip).
                  </div>

                  {/* Schools of Thought Nested Picker Box */}
                  <div className="bg-[#11141c] border border-[#242b3c] rounded-lg p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-[13px] font-semibold text-white">Schools of Thought</span>
                        <span className="ml-2 px-1.5 py-0.2 rounded bg-[#1e2438] text-[#818cf8] text-[11px] font-mono">
                          {allFlatSchools.length}
                        </span>
                      </div>
                      <span className="text-[11px] text-[#6d7688]">
                        Expand a parent to reach sub-schools · &quot;+N sub&quot; selects a school with its descendant cone as one entity
                      </span>
                    </div>

                    <input
                      value={pickerSchoolSearch}
                      onChange={(e) => setPickerSchoolSearch(e.target.value)}
                      placeholder="Search schools…"
                      className="w-full bg-[#0c0f16] border border-[#262e42] rounded px-3 py-1.5 text-[12px] text-white"
                    />

                    {/* Selected chips */}
                    {(peerSchoolDirectIds.length > 0 || peerSchoolConeIds.length > 0) && (
                      <div className="flex flex-wrap gap-1.5">
                        {peerSchoolConeIds.map((sid) => {
                          const s = schoolById.get(sid);
                          if (!s) return null;
                          return (
                            <span
                              key={`c-${sid}`}
                              className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#24214d] border border-[#6366f1] text-[#e0e7ff] text-[11.5px]"
                            >
                              {s.name} <span className="text-[10px] text-[#a5b4fc]">+{s.subschools_count} sub</span>
                              <button type="button" onClick={() => togglePeerCone(sid)} className="hover:text-white">
                                ×
                              </button>
                            </span>
                          );
                        })}
                        {peerSchoolDirectIds.map((sid) => {
                          const s = schoolById.get(sid);
                          if (!s) return null;
                          return (
                            <span
                              key={`d-${sid}`}
                              className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#1a2238] border border-[#3c5080] text-[#dce2ed] text-[11.5px]"
                            >
                              {s.name}
                              <button type="button" onClick={() => togglePeerDirect(sid)} className="hover:text-white">
                                ×
                              </button>
                            </span>
                          );
                        })}
                      </div>
                    )}

                    <div className="max-h-72 overflow-y-auto border-t border-[#1c2230] pt-2 space-y-0.5">
                      {(forest?.tree || []).map((root: SchoolNode) => renderPickerSchoolNode(root, 0))}
                    </div>
                  </div>

                  {/* Bottom 3-Column Entity Picker Shelf: Thinkers | Venues | Topics (schools_1.jpg!) */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {/* Thinkers */}
                    <div className="bg-[#11141c] border border-[#242b3c] rounded-lg p-3 space-y-2">
                      <div className="flex items-center justify-between text-[12.5px]">
                        <span className="font-semibold text-white">Thinkers</span>
                        <span className="text-[11px] text-[#818cf8] font-mono">{forest?.thinkers?.length || 0}</span>
                      </div>
                      <input
                        value={pickerThinkerSearch}
                        onChange={(e) => setPickerThinkerSearch(e.target.value)}
                        placeholder="Search thinkers…"
                        className="w-full bg-[#0c0f16] border border-[#252d40] rounded px-2.5 py-1 text-[11.5px] text-white"
                      />
                      <div className="max-h-48 overflow-y-auto space-y-1 text-[12px]">
                        {(forest?.thinkers || [])
                          .filter((t: any) => !pickerThinkerSearch || t.name.toLowerCase().includes(pickerThinkerSearch.toLowerCase()))
                          .map((t: any) => {
                            const sel = peerThinkerIds.includes(t.id);
                            return (
                              <label
                                key={t.id}
                                className="flex items-center justify-between gap-2 px-1.5 py-1 rounded hover:bg-[#171c29] cursor-pointer"
                              >
                                <span className="flex items-center gap-2 truncate">
                                  <input
                                    type="checkbox"
                                    checked={sel}
                                    onChange={() =>
                                      setPeerThinkerIds((prev) => (sel ? prev.filter((x) => x !== t.id) : [...prev, t.id]))
                                    }
                                    className="accent-[#6366f1]"
                                  />
                                  <span className="text-[#dce2ed] truncate">{t.name}</span>
                                </span>
                                <span className="text-[10.5px] text-[#6d7688] tabular-nums">
                                  {t.citations_harvested.toLocaleString()}
                                </span>
                              </label>
                            );
                          })}
                      </div>
                    </div>

                    {/* Venues / Journals */}
                    <div className="bg-[#11141c] border border-[#242b3c] rounded-lg p-3 space-y-2">
                      <div className="flex items-center justify-between text-[12.5px]">
                        <span className="font-semibold text-white">Journals / Venues</span>
                        <span className="text-[11px] text-[#818cf8] font-mono">{forest?.venues?.length || 0}</span>
                      </div>
                      <input
                        value={pickerVenueSearch}
                        onChange={(e) => setPickerVenueSearch(e.target.value)}
                        placeholder="Search venues…"
                        className="w-full bg-[#0c0f16] border border-[#252d40] rounded px-2.5 py-1 text-[11.5px] text-white"
                      />
                      <div className="max-h-48 overflow-y-auto space-y-1 text-[12px]">
                        {(forest?.venues || [])
                          .filter((v: any) => !pickerVenueSearch || v.venue.toLowerCase().includes(pickerVenueSearch.toLowerCase()))
                          .map((v: any) => {
                            const sel = peerVenues.includes(v.venue);
                            return (
                              <label
                                key={v.venue}
                                className="flex items-center justify-between gap-2 px-1.5 py-1 rounded hover:bg-[#171c29] cursor-pointer"
                              >
                                <span className="flex items-center gap-2 truncate">
                                  <input
                                    type="checkbox"
                                    checked={sel}
                                    onChange={() =>
                                      setPeerVenues((prev) => (sel ? prev.filter((x) => x !== v.venue) : [...prev, v.venue]))
                                    }
                                    className="accent-[#6366f1]"
                                  />
                                  <span className="text-[#dce2ed] truncate">{v.venue}</span>
                                </span>
                                <span className="text-[10.5px] text-[#6d7688] tabular-nums">{v.papers_count}</span>
                              </label>
                            );
                          })}
                      </div>
                    </div>

                    {/* Topics */}
                    <div className="bg-[#11141c] border border-[#242b3c] rounded-lg p-3 space-y-2">
                      <div className="flex items-center justify-between text-[12.5px]">
                        <span className="font-semibold text-white">Topics</span>
                        <span className="text-[11px] text-[#818cf8] font-mono">{forest?.topics?.length || 0}</span>
                      </div>
                      <input
                        value={pickerTopicSearch}
                        onChange={(e) => setPickerTopicSearch(e.target.value)}
                        placeholder="Search topics…"
                        className="w-full bg-[#0c0f16] border border-[#252d40] rounded px-2.5 py-1 text-[11.5px] text-white"
                      />
                      <div className="max-h-48 overflow-y-auto space-y-1 text-[12px]">
                        {(forest?.topics || [])
                          .filter((t: any) => !pickerTopicSearch || t.topic.toLowerCase().includes(pickerTopicSearch.toLowerCase()))
                          .map((t: any) => {
                            const sel = peerTopics.includes(t.topic);
                            return (
                              <label
                                key={t.topic}
                                className="flex items-center justify-between gap-2 px-1.5 py-1 rounded hover:bg-[#171c29] cursor-pointer"
                              >
                                <span className="flex items-center gap-2 truncate">
                                  <input
                                    type="checkbox"
                                    checked={sel}
                                    onChange={() =>
                                      setPeerTopics((prev) => (sel ? prev.filter((x) => x !== t.topic) : [...prev, t.topic]))
                                    }
                                    className="accent-[#6366f1]"
                                  />
                                  <span className="text-[#dce2ed] truncate">{t.topic}</span>
                                </span>
                                <span className="text-[10.5px] text-[#6d7688] tabular-nums">{t.papers_count}p</span>
                              </label>
                            );
                          })}
                      </div>
                    </div>
                  </div>

                  {/* Primary Action CTA matching schools_1.jpg bottom-left */}
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      disabled={totalSelectedForCross < 2}
                      onClick={() => {
                        setExpandedRowId(null);
                        setCrossModeView('results');
                      }}
                      className="px-4 py-2 rounded-md bg-[#4f46e5] hover:bg-[#4338ca] text-white text-[13px] font-semibold shadow-sm disabled:opacity-40"
                    >
                      Compare Schools of Thought ({totalSelectedForCross}{' '}
                      {totalSelectedForCross === 1 ? 'entity' : 'entities'})
                    </button>
                    {totalSelectedForCross < 2 && (
                      <span className="text-[12px] text-[#8b94a6]">Select at least one peer school or entity above.</span>
                    )}
                  </div>
                </div>
              )}

              {/* ================= CROSS-ENTITY: RESULTS + EXPANDABLE SCHOOL ATTRIBUTION (exact schools_0.jpg!) ================= */}
              {citSubTab === 'cross' && crossModeView === 'results' && (
                <div className="space-y-3">
                  {/* Top Metric Strip: Bridging Papers | School A | School B ... (exact schools_0.jpg!) */}
                  {crossData && (
                    <div
                      className="grid gap-2.5 bg-[#11141c] border border-[#232a3c] rounded-lg p-3"
                      style={{
                        gridTemplateColumns: `170px repeat(${Math.max(1, crossData.entities.length)}, minmax(0, 1fr))`,
                      }}
                    >
                      <div className="flex flex-col items-center justify-center border-r border-[#1f2636] pr-3">
                        <div className="text-[24px] font-bold text-[#60a5fa] tabular-nums leading-tight">
                          {crossData.total_bridging.toLocaleString()}
                        </div>
                        <div className="text-[11px] text-[#8b94a6]">Bridging Papers</div>
                      </div>
                      {crossData.entities.map((ent: any) => (
                        <div
                          key={ent.key}
                          className="flex flex-col items-center justify-center px-3 py-1 rounded bg-[#141824]/60 border border-[#1f2638]"
                        >
                          <div className="text-[22px] font-bold tabular-nums leading-tight" style={{ color: ent.color }}>
                            {ent.kind === 'school' ? ent.bridging_thinkers_cited : ent.works_count}
                          </div>
                          <div className="flex items-center gap-1.5 mt-0.5 text-[11.5px] text-[#dce2ed] font-medium text-center">
                            <span
                              className="px-1 rounded text-[9.5px] font-bold"
                              style={{ backgroundColor: hexToRgba(ent.color, 0.22), color: ent.color }}
                            >
                              {ent.kind === 'school' ? 'F' : ent.kind[0].toUpperCase()}
                            </span>
                            <span className="truncate max-w-[260px]">{ent.name}</span>
                            {ent.include_subschools && ent.subschools_count > 0 && (
                              <span className="px-1.5 py-0.2 rounded-full bg-[#24214d] text-[#a5b4fc] text-[9.5px]">
                                +{ent.subschools_count} sub
                              </span>
                            )}
                          </div>
                          <div className="text-[10.5px] text-[#6d7688] tabular-nums">
                            {ent.kind === 'school'
                              ? `${ent.thinkers_count} thinkers · ${ent.works_count.toLocaleString()} works`
                              : `${ent.works_count.toLocaleString()} works`}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* View Switcher + Filter Toolbar (exact schools_0.jpg!) */}
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="inline-flex rounded-md border border-[#283044] overflow-hidden text-[12px]">
                      {(
                        [
                          ['list', 'List View'],
                          ['matrix', 'Coverage Matrix'],
                          ['external', 'External OpenAlex (250M+)'],
                        ] as const
                      ).map(([id, lbl]) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => {
                            setResultView(id);
                            if (id === 'external' && !liveExternal) handleFetchExternalLive();
                          }}
                          className={`px-3 py-1.5 font-medium ${
                            resultView === id
                              ? 'bg-[#212942] text-white'
                              : 'bg-[#121620] text-[#9aa3b5] hover:text-white'
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
                      <label className="flex items-center gap-1 text-[#8b94a6]">
                        Min Entities:
                        <select
                          value={minEntities}
                          onChange={(e) => setMinEntities(Number(e.target.value))}
                          className="bg-[#121620] border border-[#283146] rounded px-2 py-1 text-white"
                        >
                          {[2, 3, 4].map((n) => (
                            <option key={n} value={n}>
                              {n}+
                            </option>
                          ))}
                        </select>
                      </label>
                      <div className="inline-flex rounded border border-[#283146] overflow-hidden">
                        <button
                          type="button"
                          onClick={() => setStrictMode('all')}
                          className={`px-2 py-1 ${strictMode === 'all' ? 'bg-[#4f46e5] text-white' : 'bg-[#121620] text-[#9aa3b5]'}`}
                        >
                          Show All
                        </button>
                        <button
                          type="button"
                          onClick={() => setStrictMode('strict')}
                          className={`px-2 py-1 ${strictMode === 'strict' ? 'bg-[#4f46e5] text-white' : 'bg-[#121620] text-[#9aa3b5]'}`}
                        >
                          Strict
                        </button>
                      </div>
                      <div className="inline-flex rounded border border-[#283146] overflow-hidden">
                        {(
                          [
                            ['all', 'All'],
                            ['in_db', `In DB (${crossData?.in_db_count || 0})`],
                            ['external', `External (${crossData?.external_count || 0})`],
                          ] as const
                        ).map(([id, lbl]) => (
                          <button
                            key={id}
                            type="button"
                            onClick={() => setDbFilter(id)}
                            className={`px-2 py-1 ${dbFilter === id ? 'bg-[#4f46e5] text-white' : 'bg-[#121620] text-[#9aa3b5]'}`}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                      <input
                        value={titleQuery}
                        onChange={(e) => setTitleQuery(e.target.value)}
                        placeholder="Search titles…"
                        className="w-44 bg-[#11141c] border border-[#283146] rounded px-2.5 py-1 text-white"
                      />
                      <button
                        type="button"
                        onClick={() => setCrossModeView('picker')}
                        className="px-2.5 py-1 rounded bg-[#181e2c] border border-[#323d59] text-[#dce2ed] hover:border-[#6366f1]"
                      >
                        Change Entities
                      </button>
                    </div>
                  </div>

                  {/* Collapsible Research Triage Strip (exact schools_0.jpg!) */}
                  <div className="bg-[#12151f] border border-[#232a3c] rounded-lg">
                    <button
                      type="button"
                      onClick={() => setShowTriage((v) => !v)}
                      className="w-full flex items-center gap-2 px-3.5 py-2 text-left text-[12px]"
                    >
                      {showTriage ? (
                        <ChevronDown className="w-3.5 h-3.5 text-[#8b94a6]" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-[#8b94a6]" />
                      )}
                      <Sparkles className="w-3.5 h-3.5 text-[#818cf8]" />
                      <strong className="text-[#eef1f7]">Research triage</strong>
                      <span className="text-[#8b94a6]">
                        judge the ranked bridging papers against your research question and auto-park the relevant ones
                      </span>
                    </button>
                    {showTriage && (
                      <form onSubmit={handleRunTriage} className="px-4 pb-3 pt-1 border-t border-[#1e2433] space-y-2.5">
                        <div className="flex flex-wrap gap-2">
                          <input
                            value={triageQ}
                            onChange={(e) => setTriageQ(e.target.value)}
                            placeholder="Enter your research question or hypothesis to score these bridging papers…"
                            className="flex-1 min-w-[260px] bg-[#0c0f16] border border-[#2a3348] rounded px-3 py-1.5 text-[12px] text-white"
                          />
                          <select
                            value={triageBundleId}
                            onChange={(e) => setTriageBundleId(Number(e.target.value))}
                            className="bg-[#0c0f16] border border-[#2a3348] rounded px-2.5 py-1.5 text-[12px] text-[#dce2ed]"
                          >
                            <option value={0}>Score only (no bundle)</option>
                            {bootstrap.bundles.map((b) => (
                              <option key={b.id} value={b.id}>
                                Auto-park into: {b.name}
                              </option>
                            ))}
                          </select>
                          <button
                            type="submit"
                            disabled={triageBusy || !triageQ.trim()}
                            className="px-3.5 py-1.5 rounded bg-[#4f46e5] text-white text-[12px] font-medium disabled:opacity-40"
                          >
                            {triageBusy ? 'Triaging…' : 'Run Triage'}
                          </button>
                        </div>
                        {triageResult && (
                          <div className="text-[11.5px] text-[#4ade80]">
                            Evaluated {triageResult.evaluated} papers · parked {triageResult.parked_count} high-signal matches.
                          </div>
                        )}
                      </form>
                    )}
                  </div>

                  {/* LIST VIEW TABLE WITH EXPANDABLE SIDE-BY-SIDE SCHOOL ATTRIBUTION CARDS (schools_0.jpg!) */}
                  {resultView === 'list' && (
                    <div className="bg-[#10131a] border border-[#222836] rounded-lg overflow-x-auto">
                      {loadingCross ? (
                        <div className="py-10 text-center text-[#8b94a6] inline-flex w-full justify-center items-center gap-2">
                          <Loader2 className="w-4 h-4 animate-spin text-[#6366f1]" /> Computing School × School intersection…
                        </div>
                      ) : !crossData?.papers?.length ? (
                        <div className="py-10 text-center text-[#8b94a6] space-y-2">
                          <div>No local papers bridge these exact schools under the current filter.</div>
                          <button
                            type="button"
                            onClick={() => {
                              setResultView('external');
                              handleFetchExternalLive();
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#1b2440] border border-[#3a4e85] text-[#9ec2ff] text-[12px]"
                          >
                            <Globe className="w-3.5 h-3.5" /> Search OpenAlex 250M+ for External Bridging Papers
                          </button>
                        </div>
                      ) : (
                        <table className="w-full text-left border-collapse text-[12px]">
                          <thead>
                            <tr className="border-b border-[#202635] text-[10.5px] uppercase tracking-wider text-[#7c8599] bg-[#141822]">
                              <th className="py-2.5 px-3 w-8">#</th>
                              <th className="py-2.5 px-3">Title</th>
                              <th className="py-2.5 px-3">Authors</th>
                              <th className="py-2.5 px-2 cursor-pointer hover:text-white" onClick={() => setSortBy('year')}>
                                Yr {sortBy === 'year' && '↓'}
                              </th>
                              <th className="py-2.5 px-3 w-36">Distribution</th>
                              <th className="py-2.5 px-3 cursor-pointer hover:text-white" onClick={() => setSortBy('balance')}>
                                Balance {sortBy === 'balance' && '↓'}
                              </th>
                              <th className="py-2.5 px-2 text-center cursor-pointer hover:text-white" onClick={() => setSortBy('relevance')}>
                                Relev. {sortBy === 'relevance' && '↓'}
                              </th>
                              <th className="py-2.5 px-2 text-center cursor-pointer hover:text-white" onClick={() => setSortBy('min_works')}>
                                MinW {sortBy === 'min_works' && '↓'}
                              </th>
                              <th className="py-2.5 px-2 text-center cursor-pointer hover:text-white" onClick={() => setSortBy('thinkers_hit')}>
                                Think. {sortBy === 'thinkers_hit' && '↓'}
                              </th>
                              <th className="py-2.5 px-2 text-center cursor-pointer hover:text-white" onClick={() => setSortBy('total_works')}>
                                Wrks {sortBy === 'total_works' && '↓'}
                              </th>
                              <th className="py-2.5 px-3 text-right cursor-pointer hover:text-white" onClick={() => setSortBy('citations')}>
                                Cites {sortBy === 'citations' && '↓'}
                              </th>
                              <th className="py-2.5 px-2 text-center">DB</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#1a202d]">
                            {crossData.papers.map((p: any, idx: number) => {
                              const isOpen = expandedRowId === p.work_id;
                              const maxD = Math.max(1, ...(p.distribution || [1]));
                              return (
                                <React.Fragment key={p.work_id}>
                                  <tr
                                    onClick={() => setExpandedRowId(isOpen ? null : p.work_id)}
                                    className={`cursor-pointer transition-colors ${
                                      isOpen ? 'bg-[#171d2c]' : 'hover:bg-[#141824]'
                                    }`}
                                  >
                                    <td className="py-2.5 px-3 text-[#6d7688] tabular-nums">{idx + 1}</td>
                                    <td className="py-2.5 px-3 max-w-md">
                                      <div className="flex items-start gap-1.5">
                                        {isOpen ? (
                                          <ChevronDown className="w-3.5 h-3.5 text-[#818cf8] mt-0.5 shrink-0" />
                                        ) : (
                                          <ChevronRight className="w-3.5 h-3.5 text-[#525c70] mt-0.5 shrink-0" />
                                        )}
                                        <span className="font-medium text-[#7ab3ff] leading-snug">{p.title}</span>
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setPdfPreview({ kind: 'bib_key', value: p.bib_key, title: p.title, paper: p });
                                          }}
                                          title="1-click PDF preview"
                                          className="ml-1 px-1.5 py-0.2 rounded bg-[#18243b] border border-[#2d4575] text-[#93c5fd] hover:text-white text-[10px] inline-flex items-center gap-0.5 shrink-0"
                                        >
                                          <FileText className="w-2.5 h-2.5" /> PDF
                                        </button>
                                      </div>
                                    </td>
                                    <td className="py-2.5 px-3 text-[#b4bece] truncate max-w-[170px]">{p.authors}</td>
                                    <td className="py-2.5 px-2 tabular-nums text-[#9aa3b5]">{p.year}</td>
                                    <td className="py-2.5 px-3">
                                      <div className="space-y-1">
                                        <div className="flex h-2 rounded overflow-hidden bg-[#1b2232] gap-px">
                                          {crossData.entities.map((ent: any, ei: number) => {
                                            const cnt = p.distribution?.[ei] || 0;
                                            const pct = (cnt / Math.max(1, p.total_works)) * 100;
                                            return cnt > 0 ? (
                                              <div
                                                key={ent.key}
                                                style={{ width: `${pct}%`, backgroundColor: ent.color }}
                                                title={`${ent.name}: ${cnt} cited works`}
                                              />
                                            ) : null;
                                          })}
                                        </div>
                                        <div className="flex items-center gap-1.5 text-[10px] font-mono tabular-nums">
                                          {crossData.entities.map((ent: any, ei: number) => (
                                            <span key={ent.key} style={{ color: ent.color }}>
                                              {p.distribution?.[ei] || 0}
                                            </span>
                                          ))}
                                          <span className="text-[#4a5568]">/{maxD}</span>
                                        </div>
                                      </div>
                                    </td>
                                    <td className="py-2.5 px-3">
                                      <div className="space-y-1 w-14">
                                        <div className="h-1.5 rounded-full bg-[#1b2232] overflow-hidden">
                                          <div
                                            className="h-full rounded-full"
                                            style={{
                                              width: `${p.balance_pct}%`,
                                              backgroundColor: p.balance_pct >= 75 ? '#22c55e' : p.balance_pct >= 45 ? '#eab308' : '#64748b',
                                            }}
                                          />
                                        </div>
                                        <div className="text-[11px] font-semibold tabular-nums text-[#4ade80]">
                                          {p.balance_pct}%
                                        </div>
                                      </div>
                                    </td>
                                    <td className="py-2.5 px-2 text-center font-semibold tabular-nums text-[#4ade80]">
                                      {p.relevance}
                                    </td>
                                    <td className="py-2.5 px-2 text-center">
                                      <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-[#132b20] border border-[#1f563e] text-[#4ade80] text-[11px] font-semibold tabular-nums">
                                        {p.min_works}
                                      </span>
                                    </td>
                                    <td className="py-2.5 px-2 text-center">
                                      <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-[#221a38] border border-[#493280] text-[#c4b5fd] text-[11px] font-semibold tabular-nums">
                                        {p.thinkers_hit}
                                      </span>
                                    </td>
                                    <td className="py-2.5 px-2 text-center">
                                      <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-[#15233d] border border-[#2c4b85] text-[#93c5fd] text-[11px] font-semibold tabular-nums">
                                        {p.works_hit}
                                      </span>
                                    </td>
                                    <td className="py-2.5 px-3 text-right tabular-nums text-[#dce2ed]">
                                      {p.citation_count?.toLocaleString() || 0}
                                    </td>
                                    <td className="py-2.5 px-2 text-center">
                                      <span
                                        className={`px-1.5 py-0.5 rounded text-[9.5px] font-medium ${
                                          p.held
                                            ? 'bg-[#122b21] text-[#4ade80]'
                                            : 'bg-[#1b202d] text-[#8b94a6]'
                                        }`}
                                      >
                                        {p.held ? 'Held' : 'Ref'}
                                      </span>
                                    </td>
                                  </tr>

                                  {/* EXACT schools_0.jpg SIDE-BY-SIDE SCHOOL ATTRIBUTION CARDS! */}
                                  {isOpen && (
                                    <tr className="bg-[#0d1017]">
                                      <td colSpan={12} className="p-3.5">
                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                          {crossData.entities.map((ent: any) => {
                                            const bd = p.breakdown?.[ent.key];
                                            const thinkersList = bd?.thinkers || [];
                                            return (
                                              <div
                                                key={ent.key}
                                                className="bg-[#121621] border rounded-lg p-3.5 space-y-2.5"
                                                style={{ borderColor: hexToRgba(ent.color, 0.35) }}
                                              >
                                                <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#1e2536]">
                                                  <div className="flex items-center gap-2 min-w-0">
                                                    <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: ent.color }} />
                                                    <span
                                                      className="px-1 rounded text-[10px] font-bold"
                                                      style={{ backgroundColor: hexToRgba(ent.color, 0.2), color: ent.color }}
                                                    >
                                                      {ent.kind === 'school' ? 'F' : ent.kind[0].toUpperCase()}
                                                    </span>
                                                    <span className="font-semibold text-[12.5px] text-[#eef1f7] truncate">
                                                      {ent.name}
                                                    </span>
                                                  </div>
                                                  <span className="text-[11px] font-mono text-[#8b94a6] tabular-nums shrink-0">
                                                    {bd?.thinkers_count || 0}t · {bd?.works_count || 0}w
                                                  </span>
                                                </div>

                                                {thinkersList.length === 0 ? (
                                                  <div className="text-[11.5px] text-[#5c6577] italic">
                                                    No cited works in this school
                                                  </div>
                                                ) : (
                                                  <div className="space-y-2.5">
                                                    {thinkersList.map((th: any, ti: number) => (
                                                      <div key={ti} className="space-y-0.5">
                                                        <button
                                                          type="button"
                                                          onClick={(e) => {
                                                            e.stopPropagation();
                                                            if (th.id) onSelectThinker(th.id);
                                                          }}
                                                          className="text-[12px] font-semibold text-[#60a5fa] hover:text-[#93c5fd] text-left"
                                                        >
                                                          {th.name}
                                                        </button>
                                                        <ul className="space-y-0.5 pl-3">
                                                          {(th.works || []).map((w: any, wi: number) => (
                                                            <li key={wi} className="text-[11.5px] text-[#cfd7e6] list-disc leading-snug">
                                                              {w.title}{' '}
                                                              <span className="text-[#6d7688]">
                                                                ({w.year}) · {w.events}×
                                                              </span>
                                                            </li>
                                                          ))}
                                                        </ul>
                                                      </div>
                                                    ))}
                                                  </div>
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
                      )}
                    </div>
                  )}

                  {/* COVERAGE MATRIX VIEW (exact schools_0.jpg tab #2!) */}
                  {resultView === 'matrix' && crossData && (
                    <div className="bg-[#10131a] border border-[#222836] rounded-lg overflow-x-auto p-3 space-y-2">
                      <div className="text-[12px] text-[#9aa3b5]">
                        Thinker-level bridge matrix: rows are top bridging papers, columns are the most frequently bridged
                        thinkers from each selected school.
                      </div>
                      <table className="w-full text-left border-collapse text-[11px]">
                        <thead>
                          <tr className="border-b border-[#202635]">
                            <th className="py-2 px-3 text-[#8b94a6] min-w-[240px]">Bridging Paper</th>
                            {(crossData.coverage_columns || []).map((col: any, ci: number) => (
                              <th key={ci} className="py-2 px-2 text-center align-bottom">
                                <div className="text-[9.5px] truncate max-w-[90px] mx-auto" style={{ color: col.color }}>
                                  {col.entity_name.split(' ')[0]}
                                </div>
                                <div className="text-[#dce2ed] font-medium truncate max-w-[95px] mx-auto">
                                  {col.thinker_name.split(' ').slice(-1)[0]}
                                </div>
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#1a202d]">
                          {(crossData.papers || []).slice(0, 20).map((p: any) => (
                            <tr key={p.work_id} className="hover:bg-[#151a26]">
                              <td className="py-2 px-3 text-[#cbd5e1] truncate max-w-[280px]" title={p.title}>
                                <span className="text-[#7ab3ff] font-medium">{p.title}</span>{' '}
                                <span className="text-[#6d7688]">({p.year})</span>
                              </td>
                              {(crossData.coverage_columns || []).map((col: any, ci: number) => {
                                const bd = p.breakdown?.[col.entity_key];
                                const tHit = (bd?.thinkers || []).find((t: any) => t.name === col.thinker_name);
                                const wCnt = tHit ? tHit.works.length : 0;
                                return (
                                  <td key={ci} className="py-1.5 px-1.5 text-center">
                                    {wCnt > 0 ? (
                                      <span
                                        className="inline-flex items-center justify-center w-7 h-6 rounded text-[11px] font-semibold tabular-nums text-white"
                                        style={{
                                          backgroundColor: hexToRgba(col.color, Math.min(0.85, 0.28 + wCnt * 0.18)),
                                          border: `1px solid ${hexToRgba(col.color, 0.65)}`,
                                        }}
                                        title={`${p.title} cites ${wCnt} work(s) by ${col.thinker_name}`}
                                      >
                                        {wCnt}
                                      </span>
                                    ) : (
                                      <span className="text-[#2c3445]">·</span>
                                    )}
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* LIVE OPENALEX 250M+ EXTERNAL SCHOOL × SCHOOL DISCOVERY */}
                  {resultView === 'external' && (
                    <div className="bg-[#10131a] border border-[#222836] rounded-lg p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-[13px] font-semibold text-white">
                            Live OpenAlex 250M+ External Bridging Literature
                          </div>
                          <div className="text-[11.5px] text-[#8b94a6]">
                            Queries OpenAlex directly for external papers citing flagship works from all selected schools simultaneously.
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={handleFetchExternalLive}
                          disabled={loadingExternal}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#4f46e5] text-white text-[12px] font-medium disabled:opacity-50"
                        >
                          {loadingExternal ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Globe className="w-3.5 h-3.5" />}
                          {loadingExternal ? 'Querying OpenAlex…' : 'Refresh Live OpenAlex'}
                        </button>
                      </div>

                      {liveExternal?.bridging_papers?.length > 0 ? (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                          {liveExternal.bridging_papers.map((lp: any, li: number) => {
                            const k = lp.external_id || lp.title;
                            const saved = savedLiveKeys[k];
                            return (
                              <div
                                key={li}
                                className="bg-[#141824] border border-[#263046] rounded-lg p-3 flex flex-col justify-between gap-2 text-[12px]"
                              >
                                <div>
                                  <div className="font-medium text-[#eef1f7] leading-snug">
                                    {lp.title} <span className="text-[#7c8599]">({lp.year})</span>
                                  </div>
                                  <div className="text-[11px] text-[#8b94a6] mt-0.5 truncate">
                                    {(lp.authors || []).slice(0, 3).join(', ')} · {lp.venue} ·{' '}
                                    {lp.citation_count?.toLocaleString() || 0} cites
                                  </div>
                                </div>
                                <div className="flex items-center justify-between pt-1">
                                  {lp.url ? (
                                    <a
                                      href={lp.url}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="text-[11px] text-[#7ab3ff] hover:underline inline-flex items-center gap-1"
                                    >
                                      OpenAlex <ExternalLink className="w-3 h-3" />
                                    </a>
                                  ) : (
                                    <span />
                                  )}
                                  {saved ? (
                                    <span className="inline-flex items-center gap-1 text-[11px] text-[#4ade80] font-mono">
                                      <Check className="w-3 h-3" /> saved ({saved})
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => handleSaveExternal(lp)}
                                      className="px-2.5 py-0.5 rounded bg-[#1b2944] border border-[#345088] text-[#9ec2ff] hover:text-white text-[11px]"
                                    >
                                      + Save to Graph
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : !loadingExternal ? (
                        <div className="text-[12px] text-[#8b94a6] py-6 text-center">
                          No external multi-school hits returned yet — click Refresh Live OpenAlex above to query.
                        </div>
                      ) : null}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ================= TAB C: CHRONOLOGICAL GROWTH ================= */}
          {detailTab === 'growth' && (
            <div className="bg-[#11141c] border border-[#222836] rounded-lg p-5 space-y-4">
              <div>
                <h3 className="text-[15px] font-semibold text-white">Citation Growth Over Time — {sch.name}</h3>
                <p className="text-[11.5px] text-[#8b94a6]">
                  Chronological distribution of citing papers and citation events directed at thinkers in this school.
                </p>
              </div>
              {schoolDetail.growth?.length > 0 ? (
                <div className="space-y-2">
                  {(() => {
                    const maxEv = Math.max(1, ...schoolDetail.growth.map((g: any) => g.events));
                    return schoolDetail.growth.map((g: any) => (
                      <div key={g.year} className="grid grid-cols-[54px_1fr_130px] items-center gap-3 text-[12px]">
                        <span className="font-mono text-[#9aa3b5] tabular-nums">{g.year}</span>
                        <div className="h-5 rounded bg-[#181d2b] overflow-hidden">
                          <div
                            className="h-full rounded transition-all"
                            style={{
                              width: `${Math.max(4, (g.events / maxEv) * 100)}%`,
                              backgroundColor: sch.color,
                            }}
                          />
                        </div>
                        <span className="text-right tabular-nums text-[#cfd7e6] text-[11.5px]">
                          {g.papers} papers · <strong>{g.events}</strong> ev.
                        </span>
                      </div>
                    ));
                  })()}
                </div>
              ) : (
                <div className="text-[12px] text-[#7c8599]">No chronological citation events indexed for this school yet.</div>
              )}
            </div>
          )}
        </>
      )}

      <PaperPdfPreviewDrawer
        request={pdfPreview}
        onClose={() => setPdfPreview(null)}
        onSaved={onRefreshBootstrap}
      />
    </div>
  );
};
