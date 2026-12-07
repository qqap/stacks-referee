import React, { useEffect, useState } from 'react';
import {
  Award,
  BookOpen,
  Bot,
  Command,
  Compass,
  Flame,
  GitCompare,
  Plus,
  Search,
  Settings,
  X,
} from 'lucide-react';
import { api } from './api';
import { IngestAndSettingsModal } from './components/IngestAndSettingsModal';
import { BootstrapData } from './types';
import { HypothesesWorkspace } from './views/HypothesesWorkspace';
import { ICLRStudioWorkspace } from './views/ICLRStudioWorkspace';
import { LibraryWorkspace } from './views/LibraryWorkspace';
import { RefereeWorkspace } from './views/RefereeWorkspace';
import { ResearchChatWorkspace } from './views/ResearchChatWorkspace';
import { UniverseWorkspace } from './views/UniverseWorkspace';

type WorkspaceTab = 'chat' | 'universe' | 'library' | 'referee' | 'hypotheses' | 'iclr';

export function App() {
  const [bootstrap, setBootstrap] = useState<BootstrapData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('chat');

  // Shared entity navigation state across Stacks, Universe, and Referee
  const [universeThinkerId, setUniverseThinkerId] = useState<number>(1);
  const [compareWithId, setCompareWithId] = useState<number | null>(null);
  const [profileThinkerId, setProfileThinkerId] = useState<number | null>(null);
  const [refereeThinkerId, setRefereeThinkerId] = useState<number>(1);

  // Modals & Cmd+K command palette
  const [ingestOpen, setIngestOpen] = useState(false);
  const [ingestTab, setIngestTab] = useState<'arxiv' | 'pdf' | 'openalex' | 'bibtex' | 'settings'>('arxiv');
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState('');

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
  }, []);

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

        {activeTab === 'iclr' && <ICLRStudioWorkspace bootstrap={bootstrap} />}
      </div>

      {/* ================= INGESTION & SETTINGS MODAL ================= */}
      <IngestAndSettingsModal
        open={ingestOpen}
        initialTab={ingestTab}
        onClose={() => setIngestOpen(false)}
        onIngested={loadBootstrap}
      />

      {/* ================= CMD+K QUICK JUMP PALETTE ================= */}
      {cmdOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-start justify-center pt-20 p-4" onClick={() => setCmdOpen(false)}>
          <div className="bg-[#12161f] border border-[#2d364d] rounded-xl w-full max-w-lg overflow-hidden shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-2 px-3.5 py-2.5 border-b border-[#202736]">
              <Command className="w-4 h-4 text-[#5aa0ff]" />
              <input
                autoFocus
                value={cmdQuery}
                onChange={(e) => setCmdQuery(e.target.value)}
                placeholder="Jump to researcher universe, profile, Referee, or workspace…"
                className="flex-1 bg-transparent text-[13px] text-white focus:outline-none"
              />
              <button onClick={() => setCmdOpen(false)} className="text-[#7c8599] hover:text-white"><X className="w-4 h-4" /></button>
            </div>
            <div className="max-h-80 overflow-y-auto divide-y divide-[#1a202d] p-2 space-y-1">
              {bootstrap.thinkers
                .filter((t) => !cmdQuery || t.name.toLowerCase().includes(cmdQuery.toLowerCase()))
                .slice(0, 10)
                .map((t) => (
                  <div key={t.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded hover:bg-[#192030] text-[12px]">
                    <span className="text-[#eef1f7] font-medium">{t.name}</span>
                    <div className="flex items-center gap-1.5 text-[11px]">
                      <button
                        onClick={() => {
                          openUniverseFor(t.id, null);
                          setCmdOpen(false);
                        }}
                        className="px-2 py-0.5 rounded bg-[#1b2740] text-[#8cc0ff] hover:text-white"
                      >
                        Universe
                      </button>
                      <button
                        onClick={() => {
                          setProfileThinkerId(t.id);
                          setActiveTab('library');
                          setCmdOpen(false);
                        }}
                        className="px-2 py-0.5 rounded bg-[#1c2130] text-[#cfd5e2] hover:text-white"
                      >
                        Profile
                      </button>
                      <button
                        onClick={() => {
                          openRefereeFor(t.id);
                          setCmdOpen(false);
                        }}
                        className="px-2 py-0.5 rounded bg-[#221d38] text-[#c084fc] hover:text-white"
                      >
                        Referee
                      </button>
                    </div>
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
