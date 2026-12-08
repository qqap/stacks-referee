import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Compass,
  Edit3,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import { api } from '../api';
import { useAppOverlay } from './AppOverlayContext';

interface UnitMeta {
  id: string;
  index: number;
  part: string;
  short_label: string;
  title: string;
  word_count: number;
  persons_in_text: number;
  new_persons_here: number;
  introduced_here: number;
  missing_intro_here: number;
  notes_only_here: number;
  names_per_1k: number;
  density_alarm: boolean;
  unresolved_cites: string[];
}

interface PersonFinding {
  id: string;
  kind: string;
  severity: 'alarm' | 'finding';
  unit_idx: number;
  unit_label: string;
  message: string;
  quote: string;
}

interface PersonCell {
  text: number;
  notes: number;
  introduced: boolean;
  missing_intro: boolean;
  quotes: { where: 'text' | 'note'; is_full_name: boolean; excerpt: string }[];
}

interface PersonRow {
  key: string;
  thinker_id: number | null;
  name: string;
  kind: 'thinker' | 'figure' | 'critic';
  affiliation: string;
  text_mentions: number;
  notes_mentions: number;
  units_count: number;
  text_units_count: number;
  first_text_unit_idx: number | null;
  first_text_unit_title: string;
  intro_unit_idx: number | null;
  intro_unit_title: string;
  missing_intro_unit_idx: number | null;
  main_cast: boolean;
  findings: PersonFinding[];
  findings_count: number;
  total_findings_count: number;
  has_alarm: boolean;
  signed_off: boolean;
  signed_off_at: string;
  review_note: string;
  cells: Record<string, PersonCell>;
}

interface CitationsMapPayload {
  draft: {
    id: number;
    title: string;
    target_venue: string;
    total_words: number;
    units_total: number;
  };
  summary: {
    persons_named: number;
    in_text: number;
    in_notes_only: number;
    need_work: number;
    main_cast_count: number;
    kinds: { all: number; thinker: number; figure: number; critic: number };
    counted_at: string;
    read_at: string;
    signed_off_at: string;
  };
  units: UnitMeta[];
  persons: PersonRow[];
}

interface Props {
  draftId: number;
  refreshToken?: number;
  onEditChapter?: (unitIndex: number) => void;
  onOpenUniverse?: (thinkerId: number) => void;
}

function heatClassFor(mentions: number): string {
  if (mentions <= 0) return 'cite-heat-0';
  if (mentions === 1) return 'cite-heat-1';
  if (mentions <= 3) return 'cite-heat-2';
  if (mentions <= 7) return 'cite-heat-3';
  if (mentions <= 15) return 'cite-heat-4';
  if (mentions <= 31) return 'cite-heat-5';
  return 'cite-heat-6';
}

function nameFontSize(mentions: number, maxMentions: number): string {
  if (mentions <= 0 || maxMentions <= 1) return '12px';
  const ratio = Math.min(1, Math.log1p(mentions) / Math.log1p(Math.max(maxMentions, 10)));
  const px = 11.5 + ratio * 4.5; // 11.5px -> 16px, mirroring Morozov's proportional cast typography
  return `${px.toFixed(1)}px`;
}

export const ManuscriptCitationsMap: React.FC<Props> = ({
  draftId,
  refreshToken = 0,
  onEditChapter,
  onOpenUniverse,
}) => {
  const { showToast } = useAppOverlay();
  const [data, setData] = useState<CitationsMapPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [viewMode, setViewMode] = useState<'map' | 'person' | 'chapter'>('map');

  // Filter & sort controls mirroring Evgeny Morozov's Citations Map
  const [search, setSearch] = useState('');
  const [kindFilter, setKindFilter] = useState<'all' | 'thinker' | 'figure' | 'critic'>('all');
  const [gridScope, setGridScope] = useState<'main_cast' | 'in_text' | 'all' | 'need_work'>('main_cast');
  const [orderBy, setOrderBy] = useState<'mentions' | 'entrance'>('mentions');

  // Interactive hover & selection
  const [hoveredPersonKey, setHoveredPersonKey] = useState<string | null>(null);
  const [hoveredUnitIdx, setHoveredUnitIdx] = useState<number | null>(null);
  const [selectedPersonKey, setSelectedPersonKey] = useState<string | null>(null);
  const [selectedUnitIdx, setSelectedUnitIdx] = useState<number>(0);
  const [signoffBusyKey, setSignoffBusyKey] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const res: CitationsMapPayload = await api.getCitationsMap(draftId);
      setData(res);
      if (res.persons.length > 0 && !selectedPersonKey) {
        setSelectedPersonKey(res.persons[0].key);
      }
      if (res.summary.main_cast_count === 0 && gridScope === 'main_cast') {
        setGridScope('all');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setSelectedPersonKey(null);
    setSelectedUnitIdx(0);
    setGridScope('main_cast');
    load();
  }, [draftId, refreshToken]);

  const handleToggleSignoff = async (person: PersonRow) => {
    setSignoffBusyKey(person.key);
    const nextState = !person.signed_off;
    try {
      const next = await api.signoffCitationPerson(draftId, {
        person_key: person.key,
        signed_off: nextState,
      });
      setData(next);
      showToast({
        message: nextState ? `Signed off ${person.name}` : `Reopened review for ${person.name}`,
        tone: nextState ? 'success' : 'info',
        undoLabel: 'Undo',
        onUndo: async () => {
          const reverted = await api.signoffCitationPerson(draftId, {
            person_key: person.key,
            signed_off: !nextState,
          });
          setData(reverted);
        },
      });
    } finally {
      setSignoffBusyKey(null);
    }
  };

  const filteredPersons = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.persons.filter((p) => {
      if (kindFilter !== 'all' && p.kind !== kindFilter) return false;
      if (gridScope === 'main_cast' && !p.main_cast) return false;
      if (gridScope === 'in_text' && p.text_mentions === 0) return false;
      if (gridScope === 'need_work' && p.findings_count === 0) return false;
      if (q && !p.name.toLowerCase().includes(q) && !p.affiliation.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [data, search, kindFilter, gridScope]);

  const entranceGroups = useMemo(() => {
    if (!data || orderBy !== 'entrance') return [];
    const groups: { unitIdx: number; label: string; rows: PersonRow[] }[] = [];
    const byUnit = new Map<number, PersonRow[]>();
    const notesOnly: PersonRow[] = [];

    for (const p of filteredPersons) {
      if (p.first_text_unit_idx === null) {
        notesOnly.push(p);
      } else {
        const list = byUnit.get(p.first_text_unit_idx) || [];
        list.push(p);
        byUnit.set(p.first_text_unit_idx, list);
      }
    }

    for (const u of data.units) {
      const list = byUnit.get(u.index);
      if (list && list.length > 0) {
        list.sort((a, b) => b.text_mentions - a.text_mentions || b.notes_mentions - a.notes_mentions);
        groups.push({
          unitIdx: u.index,
          label: `FIRST NAMED IN THE TEXT OF ${u.title.toUpperCase()}`,
          rows: list,
        });
      }
    }
    if (notesOnly.length > 0) {
      groups.push({
        unitIdx: -1,
        label: 'IN THE FOOTNOTES / NOTES ONLY',
        rows: notesOnly,
      });
    }
    return groups;
  }, [data, filteredPersons, orderBy]);

  // Group units into Part headers (PART I, PART II, ...)
  const partSpans = useMemo(() => {
    if (!data) return [];
    const spans: { part: string; count: number; startIdx: number }[] = [];
    for (const u of data.units) {
      const last = spans[spans.length - 1];
      if (last && last.part === u.part) {
        last.count += 1;
      } else {
        spans.push({ part: u.part, count: 1, startIdx: u.index });
      }
    }
    return spans;
  }, [data]);

  const maxMentions = useMemo(
    () => Math.max(1, ...(data?.persons.map((p) => p.text_mentions) || [1])),
    [data]
  );

  const maxNamesPer1k = useMemo(
    () => Math.max(1, ...(data?.units.map((u) => u.names_per_1k) || [1])),
    [data]
  );

  if (loading && !data) {
    return (
      <div className="citations-canvas border border-[#2d2d31] rounded-lg p-8 text-[#9e9ea5] text-[13px]">
        Counting persons, introductions, and footnotes across manuscript units…
      </div>
    );
  }
  if (!data) return null;

  const { summary, units } = data;
  const othersBelow = Math.max(0, summary.persons_named - filteredPersons.length);

  const inspectedPerson =
    (hoveredPersonKey && data.persons.find((p) => p.key === hoveredPersonKey)) ||
    (selectedPersonKey && data.persons.find((p) => p.key === selectedPersonKey)) ||
    filteredPersons[0] ||
    data.persons[0] ||
    null;

  const activePerson =
    (selectedPersonKey && data.persons.find((p) => p.key === selectedPersonKey)) || data.persons[0] || null;
  const activeUnit = units[selectedUnitIdx] || units[0] || null;

  const openPerson = (pkey: string) => {
    setSelectedPersonKey(pkey);
    setViewMode('person');
  };

  const openChapter = (uidx: number) => {
    setSelectedUnitIdx(uidx);
    setViewMode('chapter');
  };

  const renderMatrixRow = (p: PersonRow) => {
    const isHovered = hoveredPersonKey === p.key;
    return (
      <tr
        key={p.key}
        onMouseEnter={() => setHoveredPersonKey(p.key)}
        onMouseLeave={() => setHoveredPersonKey(null)}
        onClick={() => openPerson(p.key)}
        className={`cursor-pointer transition-colors ${isHovered ? 'bg-[#252529]' : 'hover:bg-[#222226]'}`}
      >
        {/* Person name (font size scales with mentions) + role tag */}
        <td className="py-[2.5px] pr-2 pl-2 whitespace-nowrap align-middle sticky left-0 z-10 bg-inherit">
          <div className="flex items-baseline gap-1.5 max-w-[235px]">
            <span
              style={{ fontSize: nameFontSize(p.text_mentions, maxMentions) }}
              className={`truncate leading-tight ${
                p.text_mentions >= 5
                  ? 'font-semibold text-[#f3f3f5]'
                  : p.text_mentions > 0
                  ? 'font-medium text-[#e0e0e4]'
                  : 'font-normal text-[#9e9ea6]'
              } ${isHovered ? 'underline decoration-[#933bb5] underline-offset-2' : ''}`}
            >
              {p.name}
            </span>
            {p.kind !== 'thinker' && (
              <span className="text-[10px] text-[#7c7c84] font-normal shrink-0">{p.kind}</span>
            )}
          </div>
        </td>

        {/* TEXT mentions total */}
        <td className="py-[2.5px] px-2 text-right font-mono tabular-nums text-[12px] font-semibold text-[#e6e6ea] whitespace-nowrap">
          {p.text_mentions > 0 ? p.text_mentions : <span className="text-[#56565c]">·</span>}
        </td>

        {/* Per-chapter heatmap cells */}
        {units.map((u) => {
          const cell = p.cells[String(u.index)];
          const txt = cell?.text || 0;
          const nts = cell?.notes || 0;
          const isIntro = Boolean(cell?.introduced);
          const isMiss = Boolean(cell?.missing_intro);
          const colHot = hoveredUnitIdx === u.index;

          return (
            <td
              key={u.index}
              onMouseEnter={() => {
                setHoveredPersonKey(p.key);
                setHoveredUnitIdx(u.index);
              }}
              onMouseLeave={() => setHoveredUnitIdx(null)}
              className="p-[1.5px] align-middle"
            >
              <div
                className={`h-[22px] min-w-[34px] rounded-[2px] flex items-center justify-center text-[11px] font-medium tabular-nums select-none transition-transform ${heatClassFor(
                  txt
                )} ${isIntro ? 'cite-cell-intro' : ''} ${isMiss ? 'cite-cell-missing-intro' : ''} ${
                  colHot && isHovered ? 'ring-1 ring-white/70 scale-[1.04]' : ''
                }`}
                title={`${p.name} in ${u.title}: ${txt} in text, ${nts} in notes${
                  isIntro ? ' · introduced here' : isMiss ? ' · first named here, no word of who they are!' : ''
                }`}
              >
                {txt > 0 ? (
                  <span>{txt}</span>
                ) : nts > 0 ? (
                  <span className="text-[10px] text-[#9e9ea4] leading-none">○</span>
                ) : null}
              </div>
            </td>
          );
        })}

        {/* NOTES / UNITS / REVIEW */}
        <td className="py-[2.5px] pl-3 pr-2 text-right font-mono tabular-nums text-[11.5px] text-[#a2a2aa]">
          {p.notes_mentions > 0 ? p.notes_mentions : ''}
        </td>
        <td className="py-[2.5px] px-2 text-right font-mono tabular-nums text-[11.5px] text-[#a2a2aa]">
          {p.units_count}
        </td>
        <td className="py-[2.5px] pl-2 pr-2 text-right font-mono tabular-nums text-[11.5px] whitespace-nowrap">
          {p.signed_off ? (
            <span className="text-[#30b860] text-[10.5px]" title={`Signed off at ${p.signed_off_at}`}>
              ✓
            </span>
          ) : p.findings_count > 0 ? (
            <span className="inline-flex items-center justify-end gap-1">
              <span className="text-[#e5a93c] font-semibold">{p.findings_count}</span>
              {p.has_alarm && (
                <span className="text-[#e05a4f] text-[10px] leading-none" title="Alarm still up">
                  ▲
                </span>
              )}
            </span>
          ) : null}
        </td>
      </tr>
    );
  };

  return (
    <div className="citations-canvas border border-[#2f2f34] rounded-lg overflow-hidden shadow-xl">
      {/* ================= TOP MOROZOV HEADER BAR ================= */}
      <div className="px-4 py-2.5 border-b border-[#2c2c30] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <span className="text-[11px] font-semibold tracking-[0.14em] uppercase text-[#a6a6ae]">
            CITATIONS
          </span>
          <div className="inline-flex items-center rounded bg-[#252528] p-0.5 border border-[#34343a]">
            {(
              [
                ['map', 'Map'],
                ['person', 'By person'],
                ['chapter', 'By chapter'],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                onClick={() => setViewMode(m)}
                className={`px-2.5 py-0.5 rounded-[3px] text-[11.5px] font-medium transition-colors ${
                  viewMode === m
                    ? 'bg-[#312338] text-[#f3e6fa] border border-[#8e46ad]'
                    : 'text-[#9e9ea6] hover:text-white border border-transparent'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <span className="text-[11.5px] text-[#8e8e96] truncate hidden lg:inline">
            how each person the essay names is introduced and kept up: in the text and in the footnotes, chapter by chapter
          </span>
        </div>

        <div className="flex items-center gap-3 text-[11px] text-[#8e8e96] shrink-0">
          <span className="tabular-nums">
            {summary.need_work === 0
              ? `all signed off at ${summary.signed_off_at}`
              : `${summary.need_work} still open`}
            {' · '}as read at {summary.read_at}
          </span>
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#27272b] hover:bg-[#323238] border border-[#3a3a40] text-[#dcdce0] text-[11px]"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            Recount
          </button>
        </div>
      </div>

      {/* ================= HERO KPI STRIP (EXACT MOROZOV PROPORTIONS) ================= */}
      <div className="px-5 pt-4 pb-3 flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-wrap items-baseline gap-7">
          <button
            type="button"
            onClick={() => {
              setGridScope('all');
              setViewMode('map');
            }}
            className="text-left group"
          >
            <div className="text-[24px] font-semibold tabular-nums leading-none text-[#f4f4f6] group-hover:text-white">
              {summary.persons_named}
            </div>
            <div className="text-[11.5px] text-[#8e8e96] mt-1">persons named</div>
          </button>

          <button
            type="button"
            onClick={() => {
              setGridScope('in_text');
              setViewMode('map');
            }}
            className="text-left group"
          >
            <div className="text-[24px] font-semibold tabular-nums leading-none text-[#f4f4f6] group-hover:text-white">
              {summary.in_text}
            </div>
            <div className="text-[11.5px] text-[#8e8e96] mt-1">in the text</div>
          </button>

          <div className="text-left">
            <div className="text-[24px] font-semibold tabular-nums leading-none text-[#f4f4f6]">
              {summary.in_notes_only}
            </div>
            <div className="text-[11.5px] text-[#8e8e96] mt-1">in the notes only</div>
          </div>

          <button
            type="button"
            onClick={() => {
              setGridScope(gridScope === 'need_work' ? 'main_cast' : 'need_work');
              setViewMode('map');
            }}
            className="text-left group"
          >
            <div
              className={`text-[24px] font-semibold tabular-nums leading-none ${
                summary.need_work > 0 ? 'text-[#f4f4f6] group-hover:text-[#e5a93c]' : 'text-[#30b860]'
              }`}
            >
              {summary.need_work}
            </div>
            <div className="text-[11.5px] text-[#8e8e96] mt-1">
              need work{gridScope === 'need_work' ? ' · filtered' : ''}
            </div>
          </button>
        </div>

        <div className="text-[11px] text-[#7e7e86] tabular-nums">
          Counted on the text as it stood on {summary.counted_at} ({data.draft.total_words.toLocaleString()} words · {units.length} units)
        </div>
      </div>

      {/* ================= FILTER & ORDERING CONTROLS (MAP VIEW) ================= */}
      {viewMode === 'map' && (
        <>
          <div className="px-5 pb-2.5 flex flex-wrap items-center gap-2 text-[11.5px]">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="find a name"
              className="w-40 bg-[#18181a] border border-[#34343a] rounded px-2.5 py-1 text-[11.5px] text-[#ededef] placeholder:text-[#6e6e76] focus:outline-none focus:border-[#933bb5]"
            />

            {/* Kind pills */}
            <div className="inline-flex items-center gap-1 ml-1">
              {(
                [
                  ['all', `All kinds ${summary.kinds.all}`],
                  ['thinker', `Thinkers ${summary.kinds.thinker}`],
                  ['figure', `Figures ${summary.kinds.figure}`],
                  ['critic', `Critics ${summary.kinds.critic}`],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setKindFilter(k)}
                  className={`px-2.5 py-0.5 rounded-full text-[11px] border transition-colors ${
                    kindFilter === k
                      ? 'bg-[#2e2036] border-[#8e46ad] text-[#f3e6fa] font-medium'
                      : 'bg-transparent border-transparent text-[#96969e] hover:text-white'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            {/* Scope pills */}
            <span className="text-[#6f6f77] ml-2">in the grid</span>
            <div className="inline-flex items-center gap-1">
              {(
                [
                  ['main_cast', `The main cast ${summary.main_cast_count}`],
                  ['in_text', `All in the text ${summary.in_text}`],
                  ['all', `All ${summary.persons_named}`],
                ] as const
              ).map(([sc, lbl]) => (
                <button
                  key={sc}
                  type="button"
                  onClick={() => setGridScope(sc)}
                  className={`px-2.5 py-0.5 rounded-full text-[11px] border transition-colors ${
                    gridScope === sc
                      ? 'bg-[#2e2036] border-[#8e46ad] text-[#f3e6fa] font-medium'
                      : 'bg-transparent border-transparent text-[#96969e] hover:text-white'
                  }`}
                >
                  {lbl}
                </button>
              ))}
              {othersBelow > 0 && (
                <button
                  type="button"
                  onClick={() => setGridScope('all')}
                  className="text-[11px] text-[#8c8c96] hover:text-white underline decoration-[#484852] underline-offset-2 ml-1"
                >
                  {othersBelow} others below ↓
                </button>
              )}
            </div>

            {/* Ordering toggle: mentions in the text | entrance */}
            <span className="text-[#6f6f77] ml-2">ordered by</span>
            <div className="inline-flex items-center gap-1">
              {(
                [
                  ['mentions', 'mentions in the text'],
                  ['entrance', 'entrance'],
                ] as const
              ).map(([ord, lbl]) => (
                <button
                  key={ord}
                  type="button"
                  onClick={() => setOrderBy(ord)}
                  className={`px-2.5 py-0.5 rounded-full text-[11px] border transition-colors ${
                    orderBy === ord
                      ? 'bg-[#2e2036] border-[#8e46ad] text-[#f3e6fa] font-medium'
                      : 'bg-transparent border-transparent text-[#96969e] hover:text-white'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          {/* ================= EXACT MICRO-LEGEND BAR ================= */}
          <div className="px-5 pb-2.5 text-[11px] text-[#8d8d95] space-y-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>in a cell, mentions in the text of that unit</span>
              <span className="inline-flex items-center gap-[2px] font-mono text-[10px]">
                <span className="px-1.5 py-[1px] rounded-[2px] cite-heat-1">1</span>
                <span className="px-1.5 py-[1px] rounded-[2px] cite-heat-2">2-3</span>
                <span className="px-1.5 py-[1px] rounded-[2px] cite-heat-3">4-7</span>
                <span className="px-1.5 py-[1px] rounded-[2px] cite-heat-4">8-15</span>
                <span className="px-1.5 py-[1px] rounded-[2px] cite-heat-5">16-31</span>
                <span className="px-1.5 py-[1px] rounded-[2px] cite-heat-6 font-semibold">32+</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="text-[#a4a4ac]">○</span> in the notes only
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block w-3.5 h-2.5 rounded-[2px] bg-[#272729] cite-cell-intro" />
                introduced here
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block w-3.5 h-2.5 rounded-[2px] bg-[#272729] cite-cell-missing-intro" />
                first named here, no word of who they are
              </span>
              <span>
                review: <strong className="text-[#e5a93c]">6</strong> findings on a person who needs work
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="text-[#e05a4f] text-[10px]">▲</span> an alarm still up
              </span>
            </div>
            <div className="text-[10.5px] text-[#73737b]">
              The size of a name follows its mentions in the text. The main cast: named three times or more in the text, or in the text of two units or more.
            </div>
          </div>

          {/* ================= LIVE HOVER / INSPECTOR READOUT STRIP ================= */}
          <div className="px-5 py-2 border-y border-[#2a2a2f] bg-[#1a1a1c] text-[12px] min-h-[34px] flex items-center">
            {inspectedPerson ? (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[#a4a4ac]">
                <span className="font-semibold text-[#f3f3f5]">{inspectedPerson.name}</span>
                <span className="text-[#7c7c85]">{inspectedPerson.kind}</span>
                <span>·</span>
                <span className="tabular-nums text-[#dcdce2]">{inspectedPerson.text_mentions} in the text</span>
                <span>·</span>
                <span className="tabular-nums">{inspectedPerson.notes_mentions} in the notes</span>
                <span>·</span>
                <span className="tabular-nums">
                  {inspectedPerson.units_count} of {units.length} units
                </span>
                {inspectedPerson.first_text_unit_title && (
                  <>
                    <span>·</span>
                    <span>first named in the text: {inspectedPerson.first_text_unit_title}</span>
                  </>
                )}
                {inspectedPerson.intro_unit_title ? (
                  <>
                    <span>·</span>
                    <span className="text-[#30b860]">introduced: {inspectedPerson.intro_unit_title}</span>
                  </>
                ) : inspectedPerson.missing_intro_unit_idx !== null ? (
                  <>
                    <span>·</span>
                    <span className="text-[#e5a93c]">missing introduction on first mention</span>
                  </>
                ) : null}
                {inspectedPerson.findings_count > 0 && (
                  <>
                    <span>·</span>
                    <span className="text-[#e5a93c]">
                      needs work: {inspectedPerson.findings_count}{' '}
                      {inspectedPerson.findings_count === 1 ? 'finding' : 'findings'}
                    </span>
                  </>
                )}
              </div>
            ) : (
              <span className="text-[#7e7e86]">
                Move over a cell, a name or a unit's head to read it here. A click on a row opens the person; on a unit's head, the chapter.
              </span>
            )}
          </div>

          {/* ================= HEATMAP MATRIX TABLE ================= */}
          <div className="overflow-x-auto px-3 pb-4 pt-2">
            <table className="w-full border-collapse">
              <thead>
                {/* Part headers */}
                <tr className="text-[10px] uppercase tracking-[0.09em] text-[#7c7c84]">
                  <th className="text-left pb-1 pl-2 font-normal" />
                  <th className="pb-1 font-normal" />
                  {partSpans.map((sp, i) => (
                    <th
                      key={`${sp.part}-${i}`}
                      colSpan={sp.count}
                      className="text-left pb-1 pl-1 font-medium text-[#8a8a93]"
                    >
                      {sp.part}
                    </th>
                  ))}
                  <th colSpan={3} />
                </tr>

                {/* Chapter short labels (clickable -> By chapter) */}
                <tr className="text-[11px] text-[#c8c8ce]">
                  <th />
                  <th />
                  {units.map((u) => (
                    <th key={u.index} className="pb-1.5 px-0.5 font-normal text-center">
                      <button
                        type="button"
                        onClick={() => openChapter(u.index)}
                        onMouseEnter={() => setHoveredUnitIdx(u.index)}
                        onMouseLeave={() => setHoveredUnitIdx(null)}
                        title={`${u.title} (${u.word_count} words) — click for chapter audit`}
                        className="hover:text-white hover:underline decoration-[#933bb5] underline-offset-2 whitespace-nowrap"
                      >
                        {u.short_label}
                      </button>
                    </th>
                  ))}
                  <th colSpan={3} />
                </tr>

                {/* Vertical density sparkbars: names per 1,000 words */}
                <tr>
                  <th className="text-right pr-2 align-bottom pb-1 text-[10px] font-normal text-[#7e7e86] whitespace-nowrap">
                    names per 1,000 words
                  </th>
                  <th />
                  {units.map((u) => {
                    const barPct = Math.max(12, Math.round((u.names_per_1k / maxNamesPer1k) * 100));
                    const isPeak = u.names_per_1k >= maxNamesPer1k * 0.85 && u.names_per_1k > 0;
                    return (
                      <th key={u.index} className="px-0.5 pb-1 align-bottom">
                        <button
                          type="button"
                          onClick={() => openChapter(u.index)}
                          className="w-full flex flex-col items-center justify-end h-[46px] group"
                          title={`${u.title}: ${u.names_per_1k} names per 1,000 words`}
                        >
                          <span className="text-[9.5px] font-mono tabular-nums text-[#a4a4ac] group-hover:text-white leading-none mb-1 flex items-center gap-0.5">
                            {u.names_per_1k.toFixed(1)}
                            {u.density_alarm && <span className="text-[#e05a4f] text-[8px]">▲</span>}
                          </span>
                          <div className="w-[14px] h-[28px] flex items-end justify-center">
                            <div
                              style={{ height: `${barPct}%` }}
                              className={`w-full rounded-t-[2px] transition-colors ${
                                isPeak
                                  ? 'bg-[#c98b55]'
                                  : u.density_alarm
                                  ? 'bg-[#7d7d86]'
                                  : 'bg-[#5c5c64] group-hover:bg-[#8a8a94]'
                              }`}
                            />
                          </div>
                        </button>
                      </th>
                    );
                  })}
                  <th colSpan={3} />
                </tr>

                {/* persons named in the text */}
                <tr className="text-[10.5px]">
                  <th className="text-right pr-2 py-0.5 font-normal text-[#808088] whitespace-nowrap">
                    persons named in the text
                  </th>
                  <th />
                  {units.map((u) => (
                    <th key={u.index} className="py-0.5 text-center font-mono font-semibold tabular-nums text-[#e4e4e8]">
                      {u.persons_in_text}
                    </th>
                  ))}
                  <th colSpan={3} />
                </tr>

                {/* of them, new there + TEXT / NOTES / UNITS / REVIEW column headers */}
                <tr className="text-[10px] border-b border-[#2c2c31]">
                  <th className="text-right pr-2 pb-2 font-normal text-[#74747c] whitespace-nowrap">
                    of them, new there
                  </th>
                  <th className="pb-2 px-2 text-right uppercase tracking-wider font-medium text-[#7e7e86]">TEXT</th>
                  {units.map((u) => (
                    <th key={u.index} className="pb-2 text-center font-mono font-normal tabular-nums text-[#8a8a92]">
                      {u.new_persons_here}
                    </th>
                  ))}
                  <th className="pb-2 pl-3 pr-2 text-right uppercase tracking-wider font-medium text-[#7e7e86]">NOTES</th>
                  <th className="pb-2 px-2 text-right uppercase tracking-wider font-medium text-[#7e7e86]">UNITS</th>
                  <th className="pb-2 pl-2 pr-2 text-right uppercase tracking-wider font-medium text-[#7e7e86]">REVIEW</th>
                </tr>
              </thead>

              <tbody>
                {orderBy === 'mentions' ? (
                  filteredPersons.map(renderMatrixRow)
                ) : (
                  entranceGroups.map((grp) => (
                    <React.Fragment key={grp.label}>
                      <tr>
                        <td
                          colSpan={units.length + 5}
                          className="pt-3.5 pb-1.5 pl-2 text-[10px] uppercase tracking-[0.09em] font-semibold text-[#8c8c94] border-b border-[#28282d]"
                        >
                          {grp.label}{' '}
                          <span className="text-[#c6c6ce] ml-1 tabular-nums">{grp.rows.length}</span>
                        </td>
                      </tr>
                      {grp.rows.map(renderMatrixRow)}
                    </React.Fragment>
                  ))
                )}

                {filteredPersons.length === 0 && (
                  <tr>
                    <td colSpan={units.length + 5} className="py-10 text-center text-[#84848c] text-[12.5px]">
                      No persons match the active filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* ================= BY PERSON VIEW ================= */}
      {viewMode === 'person' && (
        <div className="grid grid-cols-1 lg:grid-cols-[270px_1fr] border-t border-[#2c2c30] min-h-[520px]">
          <div className="border-r border-[#2c2c30] bg-[#19191b] p-2.5 space-y-2 max-h-[680px] overflow-y-auto">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter persons…"
              className="w-full bg-[#131315] border border-[#323238] rounded px-2.5 py-1.5 text-[11.5px] text-white"
            />
            <div className="space-y-0.5">
              {data.persons
                .filter((p) => !search.trim() || p.name.toLowerCase().includes(search.toLowerCase()))
                .map((p) => (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => setSelectedPersonKey(p.key)}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded text-left text-[12px] transition-colors ${
                      activePerson?.key === p.key
                        ? 'bg-[#2e2036] text-white border border-[#8e46ad]'
                        : 'text-[#c8c8ce] hover:bg-[#232327] border border-transparent'
                    }`}
                  >
                    <span className="truncate font-medium">{p.name}</span>
                    <span className="flex items-center gap-1.5 shrink-0 font-mono text-[10.5px] tabular-nums">
                      <span className="text-[#9e9ea6]">{p.text_mentions}/{p.notes_mentions}</span>
                      {p.signed_off ? (
                        <span className="text-[#30b860]">✓</span>
                      ) : p.has_alarm ? (
                        <span className="text-[#e05a4f]">▲</span>
                      ) : p.findings_count > 0 ? (
                        <span className="text-[#e5a93c]">{p.findings_count}</span>
                      ) : null}
                    </span>
                  </button>
                ))}
            </div>
          </div>

          <div className="p-5 space-y-4 overflow-y-auto max-h-[680px]">
            {activePerson ? (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#2c2c30] pb-3.5">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-[19px] font-semibold text-white">{activePerson.name}</h3>
                      <span className="px-2 py-0.5 rounded-full bg-[#27272b] border border-[#38383f] text-[10.5px] text-[#b4b4bc] capitalize">
                        {activePerson.kind}
                      </span>
                      {activePerson.signed_off && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#173022] border border-[#2c7a4b] text-[10.5px] text-[#4ade80]">
                          <CheckCircle2 className="w-3 h-3" /> Signed off {activePerson.signed_off_at}
                        </span>
                      )}
                    </div>
                    <div className="text-[12px] text-[#96969e] mt-1 tabular-nums">
                      {activePerson.text_mentions} mentions in text · {activePerson.notes_mentions} in footnotes ·{' '}
                      {activePerson.units_count} of {units.length} units
                      {activePerson.affiliation ? ` · ${activePerson.affiliation}` : ''}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {activePerson.thinker_id && onOpenUniverse && (
                      <button
                        type="button"
                        onClick={() => onOpenUniverse(activePerson.thinker_id!)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[#252529] hover:bg-[#303036] border border-[#3a3a42] text-[11.5px] text-[#dcdce2]"
                      >
                        <Compass className="w-3.5 h-3.5 text-[#5b9cf5]" />
                        Citation Universe
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={signoffBusyKey === activePerson.key}
                      onClick={() => handleToggleSignoff(activePerson)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-[11.5px] font-medium border transition-colors ${
                        activePerson.signed_off
                          ? 'bg-[#26262a] hover:bg-[#323238] border-[#3d3d45] text-[#c8c8ce]'
                          : 'bg-[#1a3325] hover:bg-[#224230] border-[#30b860]/60 text-[#6ee7b7]'
                      }`}
                    >
                      {activePerson.signed_off ? (
                        <>
                          <RotateCcw className="w-3.5 h-3.5" /> Reopen review
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" /> Sign off person
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Editorial Findings & Alarms */}
                {activePerson.findings.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-[10.5px] uppercase tracking-wider font-semibold text-[#9a9aa2]">
                      Editorial Findings &amp; Alarms ({activePerson.findings.length})
                    </div>
                    {activePerson.findings.map((f) => (
                      <div
                        key={f.id}
                        className={`rounded-md p-3 border space-y-1.5 ${
                          activePerson.signed_off
                            ? 'bg-[#1a1c1b] border-[#2d3430] opacity-70'
                            : f.severity === 'alarm'
                            ? 'bg-[#271b1c] border-[#6b2e2c]'
                            : 'bg-[#252119] border-[#5c4824]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[11.5px]">
                          <span
                            className={`inline-flex items-center gap-1.5 font-semibold ${
                              f.severity === 'alarm' ? 'text-[#f07d73]' : 'text-[#e5a93c]'
                            }`}
                          >
                            <AlertTriangle className="w-3.5 h-3.5" />
                            {f.message}
                          </span>
                          {onEditChapter && (
                            <button
                              type="button"
                              onClick={() => onEditChapter(f.unit_idx)}
                              className="inline-flex items-center gap-1 text-[11px] text-[#b4b4bc] hover:text-white shrink-0"
                            >
                              <Edit3 className="w-3 h-3" /> Edit {f.unit_label}
                            </button>
                          )}
                        </div>
                        {f.quote && (
                          <div className="text-[11.5px] text-[#d4d4da] border-l-2 border-[#4d4d56] pl-2.5 leading-relaxed">
                            “{f.quote}”
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Chapter-by-Chapter Presence & Excerpts */}
                <div className="space-y-2.5">
                  <div className="text-[10.5px] uppercase tracking-wider font-semibold text-[#9a9aa2]">
                    Chapter-by-Chapter Presence
                  </div>
                  {units
                    .filter((u) => Boolean(activePerson.cells[String(u.index)]))
                    .map((u) => {
                      const c = activePerson.cells[String(u.index)];
                      return (
                        <div key={u.index} className="bg-[#232326] border border-[#323238] rounded-md p-3 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="text-[12.5px] font-semibold text-[#f1f1f4]">{u.title}</span>
                              {c.introduced && (
                                <span className="px-1.5 py-0.5 rounded bg-[#183324] border border-[#30b860] text-[10px] text-[#6ee7b7] font-medium">
                                  introduced here
                                </span>
                              )}
                              {c.missing_intro && (
                                <span className="px-1.5 py-0.5 rounded bg-[#2d2316] border border-dashed border-[#d99b38] text-[10px] text-[#f3c36b] font-medium">
                                  first named, no intro
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums">
                              <span className={`px-1.5 py-0.5 rounded ${heatClassFor(c.text)}`}>
                                {c.text} text
                              </span>
                              <span className="text-[#9a9aa2]">{c.notes} notes</span>
                              {onEditChapter && (
                                <button
                                  type="button"
                                  onClick={() => onEditChapter(u.index)}
                                  className="text-[#b682d6] hover:text-white font-sans"
                                >
                                  Edit ↗
                                </button>
                              )}
                            </div>
                          </div>
                          {c.quotes.map((q, qi) => (
                            <div
                              key={qi}
                              className="text-[11.5px] text-[#d6d6dc] border-l-2 border-[#6f3389] pl-2.5 leading-relaxed"
                            >
                              <span className="text-[10px] uppercase tracking-wider text-[#909098] mr-1.5">
                                [{q.where}]
                              </span>
                              “{q.excerpt}”
                            </div>
                          ))}
                        </div>
                      );
                    })}
                </div>
              </>
            ) : (
              <div className="text-[#8a8a92]">Select a person from the left list.</div>
            )}
          </div>
        </div>
      )}

      {/* ================= BY CHAPTER VIEW ================= */}
      {viewMode === 'chapter' && (
        <div className="grid grid-cols-1 lg:grid-cols-[270px_1fr] border-t border-[#2c2c30] min-h-[520px]">
          <div className="border-r border-[#2c2c30] bg-[#19191b] p-2.5 space-y-1 max-h-[680px] overflow-y-auto">
            {units.map((u) => (
              <button
                key={u.index}
                type="button"
                onClick={() => setSelectedUnitIdx(u.index)}
                className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded text-left text-[12px] transition-colors ${
                  activeUnit?.index === u.index
                    ? 'bg-[#2e2036] text-white border border-[#8e46ad]'
                    : 'text-[#c8c8ce] hover:bg-[#232327] border border-transparent'
                }`}
              >
                <div className="min-w-0">
                  <div className="font-medium truncate">{u.short_label} · {u.title}</div>
                  <div className="text-[10.5px] text-[#84848c] tabular-nums">
                    {u.persons_in_text} in text · {u.new_persons_here} new · {u.names_per_1k}/1k
                  </div>
                </div>
                {u.density_alarm && <span className="text-[#e05a4f] text-[10px] shrink-0">▲</span>}
              </button>
            ))}
          </div>

          <div className="p-5 space-y-4 overflow-y-auto max-h-[680px]">
            {activeUnit && (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#2c2c30] pb-3.5">
                  <div>
                    <div className="text-[10.5px] uppercase tracking-wider text-[#8e8e96]">
                      {activeUnit.part} · {activeUnit.short_label}
                    </div>
                    <h3 className="text-[18px] font-semibold text-white mt-0.5">{activeUnit.title}</h3>
                    <div className="text-[12px] text-[#9a9aa2] mt-1 tabular-nums">
                      {activeUnit.word_count.toLocaleString()} words · {activeUnit.names_per_1k} names per 1,000 words
                      {activeUnit.density_alarm ? ' ▲' : ''} · {activeUnit.persons_in_text} persons in text ({activeUnit.new_persons_here} new)
                    </div>
                  </div>
                  {onEditChapter && (
                    <button
                      type="button"
                      onClick={() => onEditChapter(activeUnit.index)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#2e2036] hover:bg-[#3c2947] border border-[#8e46ad] text-[12px] text-[#f3e6fa] font-medium"
                    >
                      <Edit3 className="w-3.5 h-3.5" /> Edit section in Manuscript
                    </button>
                  )}
                </div>

                {(
                  [
                    [
                      'First named here — missing introduction',
                      data.persons.filter((p) => p.cells[String(activeUnit.index)]?.missing_intro),
                      'border-dashed border-[#d99b38] bg-[#252017]',
                    ],
                    [
                      'Introduced here',
                      data.persons.filter((p) => p.cells[String(activeUnit.index)]?.introduced),
                      'border-[#30b860]/60 bg-[#19261e]',
                    ],
                    [
                      'Continuing cast in text',
                      data.persons.filter((p) => {
                        const c = p.cells[String(activeUnit.index)];
                        return c && c.text > 0 && !c.introduced && !c.missing_intro;
                      }),
                      'border-[#323238] bg-[#232326]',
                    ],
                    [
                      'In the footnotes only (○)',
                      data.persons.filter((p) => {
                        const c = p.cells[String(activeUnit.index)];
                        return c && c.text === 0 && c.notes > 0;
                      }),
                      'border-[#2b2b30] bg-[#1e1e21]',
                    ],
                  ] as const
                ).map(([heading, rows, cls]) =>
                  rows.length > 0 ? (
                    <div key={heading} className="space-y-2">
                      <div className="text-[11px] uppercase tracking-wider font-semibold text-[#96969e]">
                        {heading} ({rows.length})
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        {rows.map((p) => {
                          const c = p.cells[String(activeUnit.index)];
                          return (
                            <button
                              key={p.key}
                              type="button"
                              onClick={() => openPerson(p.key)}
                              className={`text-left rounded-md border p-2.5 space-y-1 hover:brightness-110 transition-all ${cls}`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[12.5px] font-semibold text-[#f1f1f4]">
                                  {p.name}{' '}
                                  {p.kind !== 'thinker' && (
                                    <span className="text-[10px] font-normal text-[#8e8e96]">{p.kind}</span>
                                  )}
                                </span>
                                <span className="font-mono text-[10.5px] tabular-nums text-[#c4c4cc]">
                                  {c.text} text · {c.notes} notes
                                </span>
                              </div>
                              {c.quotes[0] && (
                                <div className="text-[11px] text-[#b4b4bc] line-clamp-2 leading-relaxed">
                                  “{c.quotes[0].excerpt}”
                                </div>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : null
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
