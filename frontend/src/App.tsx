import React, { useEffect, useMemo, useState } from 'react';
import {
  Award,
  BookOpen,
  Bot,
  Command,
  Compass,
  FileText,
  Flame,
  GitCompare,
  Plus,
  Search,
  Settings,
  X,
} from 'lucide-react';
import { api } from './api';
import { AppOverlayProvider, useAppOverlay } from './components/AppOverlayContext';
import { IngestAndSettingsModal } from './components/IngestAndSettingsModal';
import { BootstrapData, WorkRow } from './types';
import { HypothesesWorkspace } from './views/HypothesesWorkspace';
import { ICLRStudioWorkspace } from './views/ICLRStudioWorkspace';
import { LibraryWorkspace } from './views/LibraryWorkspace';
import { RefereeWorkspace } from './views/RefereeWorkspace';
import { ResearchChatWorkspace } from './views/ResearchChatWorkspace';
import { UniverseWorkspace } from './views/UniverseWorkspace';

type WorkspaceTab = 'chat' | 'universe' | 'library' | 'referee' | 'hypotheses' | 'iclr';

export function App() {
  const [reloadTick, setReloadTick] = useState(0);
  return (
    <AppOverlayProvider onSavedWork={() => setReloadTick((n) => n + 1)}>
      <AppShell reloadTick={reloadTick} />
    </AppOverlayProvider>
  );
}

function AppShell({ reloadTick }: { reloadTick: number }) {
  const { openPdfPreview } = useAppOverlay();
  const [bootstrap, setBootstrap] = useState<BootstrapData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('chat');

  // Shared entity navigation state across Stacks, Universe, and Referee
  const [universeThinkerId, setUniverseThinkerId] = useState<number>(1);
  const [compareWithId, setCompareWithId] = useState<number | null>(null);
  const [profileThinkerId, setProfileThinkerId] = useState<number | null>(null);
  const [refereeThinkerId, setRefereeThinkerId] = useState<number>(1);

  // Modals & Cmd+K Universal Object Finder
  const [ingestOpen, setIngestOpen] = useState(false);
  const [ingestTab, setIngestTab] = useState<'arxiv' | 'pdf' | 'openalex' | 'bibtex' | 'settings'>('arxiv');
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState('');
  const [cmdWorks, setCmdWorks] = useState<WorkRow[]>([]);
  const [cmdSelectedIdx, setCmdSelectedIdx] = useState(0);

  // Ctrl K universal object finder: Works are searched server-side (debounced)
  useEffect(() => {
    if (!cmdOpen || cmdQuery.trim().length < 2) {
      setCmdWorks([]);
      return;
    }
    let cancelled = false;
    const t = window.setTimeout(() => {
      api
        .searchWorks({ q: cmdQuery.trim() })
        .then((res: any) => {
          if (!cancelled) setCmdWorks((res?.items || []).slice(0, 6));
        })
        .catch(() => {
          if (!cancelled) setCmdWorks([]);
        });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [cmdQuery, cmdOpen]);

  const loadBootstrap = async () => {
    try {
      const data: BootstrapData = await api.bootstrap();
      setBootstrap(data);
      setError(null);
      if (data.thinkers.length > 0 && universeThinkerId === 1) {
        const dao = data.thinkers.find((t) => t.slug === 'tri-dao') || data.thinkers[0];
        setUniverseThinkerId(dao.id);
        setRefereeThinkerId(dao.id);
      }
    } catch (e: any) {
      setError(e.message || 'Failed to connect to Stacks & Referee backend');
    }
  };

  useEffect(() => {
    loadBootstrap();
  }, [reloadTick]);

  // Flat keyboard-navigable object list for Ctrl+K (Direct Manipulation + Sovereign fluency)
  const cmdItems = useMemo(() => {
    if (!bootstrap) return [];
    const q = cmdQuery.trim().toLowerCase();
    const thinkers = bootstrap.thinkers
      .filter((t) => !q || t.name.toLowerCase().includes(q))
      .slice(0, q ? 6 : 8)
      .map((t) => ({ kind: 'thinker' as const, key: `t-${t.id}`, item: t }));
    const works = cmdWorks.map((w) => ({ kind: 'work' as const, key: `w-${w.id}`, item: w }));
    const schools = (bootstrap.schools || [])
      .filter((s: any) => q && String(s.name || '').toLowerCase().includes(q))
      .slice(0, 5)
      .map((s: any) => ({ kind: 'school' as const, key: `s-${s.id}`, item: s }));
    return [...thinkers, ...works, ...schools];
  }, [bootstrap, cmdQuery, cmdWorks]);

  useEffect(() => {
    setCmdSelectedIdx(0);
  }, [cmdQuery, cmdOpen, cmdWorks.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((v) => !v);
      } else if (e.key === 'Escape') {
        setCmdOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="bg-[#141822] border border-[#4a232b] rounded-xl p-6 max-w-md space-y-2 text-center">
          <div className="text-[16px] font-semibold text-[#fda4af]">Backend Connection Issue</div>
          <p className="text-[12.5px] text-[#9aa3b5]">{error}</p>
          <button onClick={loadBootstrap} className="mt-2 px-4 py-1.5 rounded bg-[#4f95ff] text-white text-[12px]">
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!bootstrap) {
    return (
      <div className="min-h-screen flex items-center justify-center text-[#8b94a6] text-[13px]">
        Initializing Stacks & Referee ML Research OS…
      </div>
    );
  }

  const openUniverseFor = (tid: number, cmpId: number | null = null) => {
    setUniverseThinkerId(tid);
    setCompareWithId(cmpId);
    setActiveTab('universe');
  };

  const openRefereeFor = (tid: number) => {
    setRefereeThinkerId(tid);
    setActiveTab('referee');
  };

  return (
    <div className="min-h-screen surface-z0 text-[#e6ebf3] flex flex-col">
      {/* ================= LIQUID GLASS SOVEREIGN TOP NAV BAR ================= */}
      <header className="sticky top-0 z-30 h-11 surface-glass border-b px-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-4 min-w-0">
          {/* Brand mark */}
          <button
            onClick={() => setActiveTab('universe')}
            className="flex items-center gap-2 shrink-0 group"
          >
            <span className="w-5 h-5 rounded-md bg-gradient-to-br from-[#5aa0ff] to-[#6366f1] flex items-center justify-center text-[11px] font-bold text-white shadow-sm">
              S
            </span>
            <span className="font-semibold text-[13.5px] text-[#f3f6fb] tracking-tight">
              Stacks <span className="text-[#6d7688] font-normal">&amp;</span>{' '}
              <span className="text-[#8cc0ff]">Referee</span>
            </span>
          </button>

          {/* Primary Workspaces */}
          <nav className="flex items-center gap-1 overflow-x-auto">
            {(
              [
                ['chat', 'Research Agent', Bot, null],
                ['universe', 'Citation Universe', Compass, null],
                ['library', 'Library & Profiles', BookOpen, bootstrap.counts.works_total],
                ['referee', 'The Referee · Bridging', GitCompare, null],
                ['hypotheses', 'Hypothesis Lab', Flame, bootstrap.counts.hypotheses_total],
                ['iclr', 'Manuscript Studio', Award, null],
              ] as const
            ).map(([id, label, Icon, badge]) => (
              <button
                key={id}
                onClick={() => setActiveTab(id)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12px] font-medium whitespace-nowrap transition-all ${
                  activeTab === id
                    ? 'bg-[#1d2840]/90 text-white border border-[#3a548a] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                    : 'text-[#9aa6be] hover:text-white hover:bg-white/[0.05] border border-transparent'
                }`}
              >
                <Icon className="w-3.5 h-3.5 opacity-85" />
                <span>{label}</span>
                {badge !== null && (
                  <span className="px-1.5 py-0.2 rounded-full bg-[#121826] text-[#85b8ff] text-[10px] tabular-nums">
                    {badge}
                  </span>
                )}
              </button>
            ))}
          </nav>
        </div>

        {/* Right utilities: Go to (Cmd+K), Ingest, Settings */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => setCmdOpen(true)}
            className="hidden md:inline-flex items-center gap-2 px-2.5 py-1 rounded-md bg-white/[0.04] border border-white/10 hover:border-white/20 text-[11.5px] text-[#98a4bc] hover:text-white transition-colors"
          >
            <Search className="w-3 h-3" />
            <span>Go to…</span>
            <kbd className="px-1 rounded bg-[#1a2030] text-[10px] text-[#b8c2d4] font-mono">Ctrl K</kbd>
          </button>

          <button
            onClick={() => {
              setIngestTab('arxiv');
              setIngestOpen(true);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#1a2946] border border-[#34548c] hover:bg-[#23375e] text-[#a6ccff] hover:text-white text-[11.5px] font-medium transition-colors"
          >
            <Plus className="w-3.5 h-3.5" /> Ingest / Harvest
          </button>

          <button
            onClick={() => {
              setIngestTab('settings');
              setIngestOpen(true);
            }}
            title="AI Provider & Harvester Settings"
            className="p-1.5 rounded-md bg-white/[0.04] border border-white/10 text-[#98a4bc] hover:text-white hover:border-white/20 transition-colors"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* ================= ACTIVE WORKSPACE ================= */}
      <div className="flex-1">
        {activeTab === 'chat' && (
          <ResearchChatWorkspace
            onOpenUniverse={openUniverseFor}
            onRefreshBootstrap={loadBootstrap}
            onOpenSettings={() => {
              setIngestTab('settings');
              setIngestOpen(true);
            }}
          />
        )}

        {activeTab === 'universe' && (
          <UniverseWorkspace
            bootstrap={bootstrap}
            thinkerId={universeThinkerId}
            compareWithId={compareWithId}
            onChangeThinker={(id) => setUniverseThinkerId(id)}
            onChangeCompareWith={(id) => setCompareWithId(id)}
            onPushToReferee={openRefereeFor}
          />
        )}

        {activeTab === 'library' && (
          <LibraryWorkspace
            bootstrap={bootstrap}
            selectedThinkerId={profileThinkerId}
            onSelectThinkerProfile={setProfileThinkerId}
            onOpenUniverse={openUniverseFor}
            onOpenReferee={openRefereeFor}
            onRefreshBootstrap={loadBootstrap}
          />
        )}

        {activeTab === 'referee' && (
          <RefereeWorkspace
            bootstrap={bootstrap}
            thinkerId={refereeThinkerId}
            onChangeThinker={setRefereeThinkerId}
            onRefreshBootstrap={loadBootstrap}
          />
        )}

        {activeTab === 'hypotheses' && <HypothesesWorkspace onRefreshBootstrap={loadBootstrap} />}

        {activeTab === 'iclr' && (
          <ICLRStudioWorkspace
            bootstrap={bootstrap}
            onOpenUniverse={(tid) => openUniverseFor(tid, null)}
          />
        )}
      </div>

      {/* ================= INGESTION & SETTINGS MODAL ================= */}
      <IngestAndSettingsModal
        open={ingestOpen}
        initialTab={ingestTab}
        onClose={() => setIngestOpen(false)}
        onIngested={loadBootstrap}
      />

      {/* ================= CMD+K UNIVERSAL OBJECT FINDER (Thinkers · Works · Schools) ================= */}
      {cmdOpen && (
        <div className="fixed inset-0 z-50 bg-black/55 flex items-start justify-center pt-20 p-4" onClick={() => setCmdOpen(false)}>
          <div className="surface-glass border rounded-xl w-full max-w-xl overflow-hidden animate-palette-in" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-2 px-3.5 py-2.5 border-b border-white/10">
              <Command className="w-4 h-4 text-[#5aa0ff]" />
              <input
                autoFocus
                value={cmdQuery}
                onChange={(e) => setCmdQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setCmdSelectedIdx((i) => (cmdItems.length ? (i + 1) % cmdItems.length : 0));
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setCmdSelectedIdx((i) => (cmdItems.length ? (i - 1 + cmdItems.length) % cmdItems.length : 0));
                  } else if (e.key === 'Enter' && cmdItems[cmdSelectedIdx]) {
                    e.preventDefault();
                    const sel = cmdItems[cmdSelectedIdx];
                    if (sel.kind === 'thinker') {
                      openUniverseFor(sel.item.id, null);
                    } else if (sel.kind === 'work') {
                      const w = sel.item;
                      openPdfPreview({
                        kind: 'paper',
                        value: w.bib_key || w.title,
                        title: w.title,
                        paper: { work_id: w.id, bib_key: w.bib_key, arxiv_id: w.arxiv_id, title: w.title, year: w.year, venue: w.venue },
                      });
                    } else if (sel.kind === 'school') {
                      setActiveTab('referee');
                    }
                    setCmdOpen(false);
                  }
                }}
                placeholder="Find a researcher, paper, or school of thought…"
                className="flex-1 bg-transparent text-[13px] text-white focus:outline-none placeholder:text-[#7a7e8a]"
              />
              <button onClick={() => setCmdOpen(false)} aria-label="Close finder" className="text-[#8e929e] hover:text-white"><X className="w-4 h-4" /></button>
            </div>
            <div className="max-h-[58vh] overflow-y-auto p-2 space-y-2.5">
              {(() => {
                const thinkers = cmdItems.filter((x) => x.kind === 'thinker');
                const works = cmdItems.filter((x) => x.kind === 'work');
                const schools = cmdItems.filter((x) => x.kind === 'school');
                const actionBtn = 'px-2 py-0.5 rounded text-[11px] transition-colors';
                return (
                  <>
                    {thinkers.length > 0 && (
                      <div>
                        <div className="px-2 pb-1 text-[10px] uppercase tracking-wider font-semibold text-[#848894]">Researchers</div>
                        {thinkers.map((entry) => {
                          const flatIdx = cmdItems.indexOf(entry);
                          const active = flatIdx === cmdSelectedIdx;
                          const t = entry.item;
                          return (
                            <div
                              key={entry.key}
                              onMouseEnter={() => setCmdSelectedIdx(flatIdx)}
                              onClick={() => { openUniverseFor(t.id, null); setCmdOpen(false); }}
                              className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded text-[12px] cursor-pointer transition-colors ${
                                active ? 'bg-[#2a3142] ring-1 ring-[#5b9cf5]/40' : 'hover:bg-white/[0.05]'
                              }`}
                            >
                              <span className="text-[#f1f1f4] font-medium truncate">{t.name}</span>
                              <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                                <button onClick={() => { openUniverseFor(t.id, null); setCmdOpen(false); }} className={`${actionBtn} bg-[#1f2c46] text-[#93c5fd] hover:text-white`}>Universe</button>
                                <button onClick={() => { setProfileThinkerId(t.id); setActiveTab('library'); setCmdOpen(false); }} className={`${actionBtn} bg-[#23262f] text-[#d4d6de] hover:text-white`}>Profile</button>
                                <button onClick={() => { openRefereeFor(t.id); setCmdOpen(false); }} className={`${actionBtn} bg-[#2b2038] text-[#d5a6f0] hover:text-white`}>Referee</button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {works.length > 0 && (
                      <div>
                        <div className="px-2 pb-1 text-[10px] uppercase tracking-wider font-semibold text-[#848894]">Papers</div>
                        {works.map((entry) => {
                          const flatIdx = cmdItems.indexOf(entry);
                          const active = flatIdx === cmdSelectedIdx;
                          const w = entry.item;
                          const openThisPdf = () => {
                            openPdfPreview({
                              kind: 'paper',
                              value: w.bib_key || w.title,
                              title: w.title,
                              paper: { work_id: w.id, bib_key: w.bib_key, arxiv_id: w.arxiv_id, title: w.title, year: w.year, venue: w.venue },
                            });
                            setCmdOpen(false);
                          };
                          return (
                            <div
                              key={entry.key}
                              onMouseEnter={() => setCmdSelectedIdx(flatIdx)}
                              onClick={openThisPdf}
                              className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded text-[12px] cursor-pointer transition-colors ${
                                active ? 'bg-[#2a3142] ring-1 ring-[#5b9cf5]/40' : 'hover:bg-white/[0.05]'
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="text-[#f1f1f4] font-medium truncate">{w.title}</div>
                                <div className="text-[10.5px] text-[#8a8e99] truncate">{w.authors_display} · {w.year}{w.venue ? ` · ${w.venue}` : ''}</div>
                              </div>
                              <button
                                onClick={(e) => { e.stopPropagation(); openThisPdf(); }}
                                className={`${actionBtn} shrink-0 inline-flex items-center gap-1 bg-[#1e2940] border border-[#324a78] text-[#93c5fd] hover:text-white`}
                              >
                                <FileText className="w-3 h-3" /> PDF
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {schools.length > 0 && (
                      <div>
                        <div className="px-2 pb-1 text-[10px] uppercase tracking-wider font-semibold text-[#848894]">Schools of thought</div>
                        {schools.map((entry) => {
                          const flatIdx = cmdItems.indexOf(entry);
                          const active = flatIdx === cmdSelectedIdx;
                          const s = entry.item;
                          return (
                            <div
                              key={entry.key}
                              onMouseEnter={() => setCmdSelectedIdx(flatIdx)}
                              onClick={() => { setActiveTab('referee'); setCmdOpen(false); }}
                              className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded text-[12px] cursor-pointer transition-colors ${
                                active ? 'bg-[#2a3142] ring-1 ring-[#933bb5]/60' : 'hover:bg-white/[0.05]'
                              }`}
                            >
                              <span className="text-[#f1f1f4] font-medium truncate">{s.name}</span>
                              <button onClick={(e) => { e.stopPropagation(); setActiveTab('referee'); setCmdOpen(false); }} className={`${actionBtn} shrink-0 bg-[#2b2038] text-[#d5a6f0] hover:text-white`}>Open in Referee</button>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {cmdQuery.trim() && cmdItems.length === 0 && (
                      <div className="px-3 py-6 text-center text-[12px] text-[#848894]">No researchers, papers, or schools match “{cmdQuery}”.</div>
                    )}
                  </>
                );
              })()}
            </div>
            <div className="px-3.5 py-1.5 border-t border-white/10 bg-black/20 flex items-center justify-between text-[10.5px] text-[#808490]">
              <div className="flex items-center gap-3">
                <span><kbd className="px-1 rounded bg-white/10 text-[#d0d3dc] font-mono">↑↓</kbd> select</span>
                <span><kbd className="px-1 rounded bg-white/10 text-[#d0d3dc] font-mono">↵</kbd> open</span>
                <span><kbd className="px-1 rounded bg-white/10 text-[#d0d3dc] font-mono">Esc</kbd> close</span>
              </div>
              <span className="tabular-nums">{cmdItems.length} shown</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
