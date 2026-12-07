import React, { useEffect, useState } from 'react';
import { BookPlus, DownloadCloud, FileUp, Settings, Sparkles, X } from 'lucide-react';
import { api } from '../api';

interface Props {
  open: boolean;
  initialTab?: 'arxiv' | 'pdf' | 'openalex' | 'bibtex' | 'settings';
  onClose: () => void;
  onIngested: () => void;
}

export const IngestAndSettingsModal: React.FC<Props> = ({ open, initialTab = 'arxiv', onClose, onIngested }) => {
  const [tab, setTab] = useState<'arxiv' | 'pdf' | 'openalex' | 'bibtex' | 'settings'>(initialTab);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // arXiv
  const [arxivInput, setArxivInput] = useState('');
  const [downloadPdf, setDownloadPdf] = useState(true);

  // PDF upload
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pdfTitle, setPdfTitle] = useState('');
  const [pdfAuthors, setPdfAuthors] = useState('');
  const [pdfYear, setPdfYear] = useState('2026');
  const [pdfVenue, setPdfVenue] = useState('Preprint / Journal');

  // OpenAlex Harvest
  const [oaQuery, setOaQuery] = useState('');
  const [oaType, setOaType] = useState<'author' | 'topic'>('author');
  const [oaMax, setOaMax] = useState(12);

  // BibTeX
  const [bibtex, setBibtex] = useState('');

  // Settings
  const [llmProvider, setLlmProvider] = useState('agy-sdk');
  const [llmModel, setLlmModel] = useState('gemini-4-neon');
  const [llmApiKey, setLlmApiKey] = useState('');
  const [ollamaUrl, setOllamaUrl] = useState('http://localhost:11434');
  const [oaEmail, setOaEmail] = useState('');

  useEffect(() => {
    setTab(initialTab);
    setStatusMsg(null);
  }, [initialTab, open]);

  useEffect(() => {
    if (open && tab === 'settings') {
      api.getSettings().then((s) => {
        setLlmProvider(s.llm_provider || 'agy-sdk');
        setLlmModel(s.llm_model || 'gemini-4-neon');
        setLlmApiKey(s.llm_api_key || '');
        setOllamaUrl(s.ollama_base_url || 'http://localhost:11434');
        setOaEmail(s.openalex_email || '');
      });
    }
  }, [open, tab]);

  if (!open) return null;

  const runArxiv = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!arxivInput.trim()) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await api.ingestArxiv(arxivInput.trim(), downloadPdf);
      setStatusMsg({
        kind: 'ok',
        text: `Ingested "${res.title}" (${res.year}) [${res.bib_key}] · PDF=${res.pdf_downloaded ? 'parsed' : 'abstract'} · ${res.citation_extraction.events_created} citation events extracted!`,
      });
      setArxivInput('');
      onIngested();
    } catch (err: any) {
      setStatusMsg({ kind: 'err', text: err.message });
    } finally {
      setBusy(false);
    }
  };

  const runPdf = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pdfFile) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await api.ingestPdf(pdfFile, { title: pdfTitle, authors: pdfAuthors, year: pdfYear, venue: pdfVenue });
      setStatusMsg({
        kind: 'ok',
        text: `Parsed "${res.title}" (${res.page_count} pages, ${res.sections_detected} sections, ${res.citation_extraction.events_created} citations extracted)!`,
      });
      setPdfFile(null);
      onIngested();
    } catch (err: any) {
      setStatusMsg({ kind: 'err', text: err.message });
    } finally {
      setBusy(false);
    }
  };

  const runOpenAlex = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!oaQuery.trim()) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await api.harvestOpenAlex({
        query: oaQuery.trim(),
        entity_type: oaType,
        max_works: oaMax,
        harvest_citations: true,
      });
      setStatusMsg({
        kind: 'ok',
        text: `OpenAlex harvest complete for "${res.thinker_name}": added ${res.works_added} works and ${res.citing_edges_added} citation edges!`,
      });
      setOaQuery('');
      onIngested();
    } catch (err: any) {
      setStatusMsg({ kind: 'err', text: err.message });
    } finally {
      setBusy(false);
    }
  };

  const runBibtex = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bibtex.trim()) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await api.ingestBibtex(bibtex);
      setStatusMsg({ kind: 'ok', text: `Imported ${res.imported_count} BibTeX entries into Stacks!` });
      setBibtex('');
      onIngested();
    } catch (err: any) {
      setStatusMsg({ kind: 'err', text: err.message });
    } finally {
      setBusy(false);
    }
  };

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatusMsg(null);
    try {
      await api.saveSettings({
        llm_provider: llmProvider,
        llm_model: llmModel,
        llm_api_key: llmApiKey,
        ollama_base_url: ollamaUrl,
        openalex_email: oaEmail,
      });
      setStatusMsg({ kind: 'ok', text: 'Settings saved cleanly!' });
    } catch (err: any) {
      setStatusMsg({ kind: 'err', text: err.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-[#11141c] border border-[#2a3347] rounded-xl w-full max-w-2xl overflow-hidden shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="px-5 py-3.5 border-b border-[#1f2533] flex items-center justify-between bg-[#141822]">
          <div className="flex items-center gap-2 font-semibold text-[#eef1f7] text-[14px]">
            <BookPlus className="w-4 h-4 text-[#5aa0ff]" />
            Ingest ML Papers · Live Referee Harvester · AI Settings
          </div>
          <button onClick={onClose} className="text-[#8b94a6] hover:text-white"><X className="w-4 h-4" /></button>
        </div>

        <div className="flex border-b border-[#1f2533] bg-[#12161f] text-[12px]">
          {(
            [
              ['arxiv', 'arXiv + PDF'],
              ['pdf', 'Upload PDF'],
              ['openalex', 'OpenAlex Harvest'],
              ['bibtex', 'BibTeX'],
              ['settings', 'AI & API Settings'],
            ] as const
          ).map(([id, lbl]) => (
            <button
              key={id}
              onClick={() => {
                setTab(id);
                setStatusMsg(null);
              }}
              className={`px-3.5 py-2.5 font-medium border-b-2 ${
                tab === id ? 'border-[#5aa0ff] text-white' : 'border-transparent text-[#8b94a6] hover:text-white'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>

        <div className="p-5 space-y-4">
          {statusMsg && (
            <div
              className={`rounded-md p-3 text-[12px] border ${
                statusMsg.kind === 'ok'
                  ? 'bg-[#122a20] border-[#1f563e] text-[#4ade80]'
                  : 'bg-[#2c1419] border-[#612330] text-[#fda4af]'
              }`}
            >
              {statusMsg.text}
            </div>
          )}

          {tab === 'arxiv' && (
            <form onSubmit={runArxiv} className="space-y-3">
              <p className="text-[12px] text-[#9aa3b5]">
                Enter any arXiv ID or URL (e.g., <code className="text-[#7ab3ff]">2405.21060</code> or <code className="text-[#7ab3ff]">https://arxiv.org/abs/2501.12948</code>). Stacks fetches metadata, downloads the real PDF, splits sections with PyMuPDF, extracts in-text citations with page coordinates, and updates SQLite FTS5!
              </p>
              <input
                value={arxivInput}
                onChange={(e) => setArxivInput(e.target.value)}
                placeholder="2405.21060 or https://arxiv.org/abs/..."
                className="w-full bg-[#0c0f15] border border-[#2a3347] rounded px-3 py-2 text-[12.5px] text-white"
              />
              <label className="flex items-center gap-2 text-[12px] text-[#c7cedc] cursor-pointer">
                <input type="checkbox" checked={downloadPdf} onChange={(e) => setDownloadPdf(e.target.checked)} className="accent-[#4f95ff]" />
                Download full PDF & extract in-text citations + page numbers (recommended)
              </label>
              <button
                type="submit"
                disabled={busy || !arxivInput.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-[#4f95ff] hover:bg-[#3f85ee] text-white text-[12px] font-medium disabled:opacity-50"
              >
                <DownloadCloud className="w-4 h-4" /> {busy ? 'Downloading & parsing PDF…' : 'Ingest from arXiv'}
              </button>
            </form>
          )}

          {tab === 'pdf' && (
            <form onSubmit={runPdf} className="space-y-3">
              <p className="text-[12px] text-[#9aa3b5]">
                Upload any local research PDF. PyMuPDF extracts full text, sections, references, and links in-text citations automatically.
              </p>
              <input
                type="file"
                accept=".pdf"
                onChange={(e) => setPdfFile(e.target.files?.[0] || null)}
                className="w-full text-[12px] text-[#c7cedc] file:mr-3 file:px-3 file:py-1.5 file:rounded file:border-0 file:bg-[#1e2638] file:text-[#9ec2ff]"
              />
              <div className="grid grid-cols-2 gap-2.5">
                <input value={pdfTitle} onChange={(e) => setPdfTitle(e.target.value)} placeholder="Title override (optional)" className="bg-[#0c0f15] border border-[#283042] rounded px-2.5 py-1.5 text-[12px] text-white" />
                <input value={pdfAuthors} onChange={(e) => setPdfAuthors(e.target.value)} placeholder="Authors comma-separated" className="bg-[#0c0f15] border border-[#283042] rounded px-2.5 py-1.5 text-[12px] text-white" />
                <input value={pdfYear} onChange={(e) => setPdfYear(e.target.value)} placeholder="Year" className="bg-[#0c0f15] border border-[#283042] rounded px-2.5 py-1.5 text-[12px] text-white" />
                <input value={pdfVenue} onChange={(e) => setPdfVenue(e.target.value)} placeholder="Venue (e.g. Preprint / Journal / Conference)" className="bg-[#0c0f15] border border-[#283042] rounded px-2.5 py-1.5 text-[12px] text-white" />
              </div>
              <button
                type="submit"
                disabled={busy || !pdfFile}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-[#4f95ff] text-white text-[12px] font-medium disabled:opacity-50"
              >
                <FileUp className="w-4 h-4" /> {busy ? 'Parsing PDF…' : 'Upload & Extract Citations'}
              </button>
            </form>
          )}

          {tab === 'openalex' && (
            <form onSubmit={runOpenAlex} className="space-y-3">
              <p className="text-[12px] text-[#9aa3b5]">
                Live Referee Harvester powered by the open <strong>OpenAlex API</strong> (no API key required): harvest any ML researcher's top papers + citing graph directly into your local Referee database!
              </p>
              <div className="flex gap-2">
                <select value={oaType} onChange={(e) => setOaType(e.target.value as any)} className="bg-[#0c0f15] border border-[#283042] rounded px-2.5 py-2 text-[12px] text-white">
                  <option value="author">ML Researcher</option>
                  <option value="topic">Topic / Keyword</option>
                </select>
                <input
                  value={oaQuery}
                  onChange={(e) => setOaQuery(e.target.value)}
                  placeholder={oaType === 'author' ? 'e.g. Tri Dao, Albert Gu, Kaiming He, Percy Liang…' : 'e.g. test-time compute scaling, state space duality…'}
                  className="flex-1 bg-[#0c0f15] border border-[#2a3347] rounded px-3 py-2 text-[12.5px] text-white"
                />
                <input
                  type="number"
                  min={5}
                  max={30}
                  value={oaMax}
                  onChange={(e) => setOaMax(Number(e.target.value) || 12)}
                  className="w-16 bg-[#0c0f15] border border-[#283042] rounded px-2 py-2 text-[12px] text-white tabular-nums"
                />
              </div>
              <button
                type="submit"
                disabled={busy || !oaQuery.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-[#5b64f1] text-white text-[12px] font-medium disabled:opacity-50"
              >
                <DownloadCloud className="w-4 h-4" /> {busy ? 'Harvesting from OpenAlex…' : 'Harvest Live Citation Graph'}
              </button>
            </form>
          )}

          {tab === 'bibtex' && (
            <form onSubmit={runBibtex} className="space-y-3">
              <textarea
                rows={7}
                value={bibtex}
                onChange={(e) => setBibtex(e.target.value)}
                placeholder="@inproceedings{dao2024mamba2, title={...}, author={...}, year={2024}, booktitle={ICML}}"
                className="w-full bg-[#0c0f15] border border-[#283042] rounded p-3 font-mono text-[11.5px] text-white"
              />
              <button type="submit" disabled={busy || !bibtex.trim()} className="px-4 py-2 rounded bg-[#4f95ff] text-white text-[12px] font-medium disabled:opacity-50">
                {busy ? 'Importing…' : 'Import BibTeX Entries'}
              </button>
            </form>
          )}

          {tab === 'settings' && (
            <form onSubmit={saveSettings} className="space-y-3">
              <div className="bg-[#151a25] border border-[#253048] rounded p-3 text-[11.5px] text-[#9ec2ff] flex items-start gap-2">
                <Sparkles className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Every Stacks & Referee engine works <strong>100% locally without any API key</strong> via deterministic FTS5 + citation-graph analysis. Optionally connect Gemini, OpenAI, Anthropic, or local Ollama below to supercharge Citation Memos, Claim Re-Reading, Hypothesis Stress-Testing, and Adversarial Reviews!
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3 text-[12px]">
                <label className="space-y-1">
                  <span className="text-[#8b94a6]">AI Provider</span>
                  <select value={llmProvider} onChange={(e) => setLlmProvider(e.target.value)} className="w-full bg-[#0c0f15] border border-[#283042] rounded px-2.5 py-1.5 text-white">
                    <option value="agy-cli">Antigravity Credits (Unmodified agy CLI · Gemini 4 Neon / Opus 5.5)</option>
                    <option value="agy-sdk">Google Antigravity SDK (BYOK GEMINI_API_KEY)</option>
                    <option value="gemini">Google Gemini REST API</option>
                    <option value="openai">OpenAI</option>
                    <option value="anthropic">Anthropic Claude</option>
                    <option value="ollama">Local Ollama (localhost only)</option>
                    <option value="none">Deterministic Local Engine (No LLM)</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-[#8b94a6]">Model Name</span>
                  <input value={llmModel} onChange={(e) => setLlmModel(e.target.value)} className="w-full bg-[#0c0f15] border border-[#283042] rounded px-2.5 py-1.5 text-white" />
                </label>
                <label className="space-y-1 col-span-2">
                  <span className="text-[#8b94a6]">API Key (stored locally in SQLite)</span>
                  <input type="password" value={llmApiKey} onChange={(e) => setLlmApiKey(e.target.value)} placeholder="Leave blank for deterministic mode" className="w-full bg-[#0c0f15] border border-[#283042] rounded px-2.5 py-1.5 text-white" />
                </label>
                <label className="space-y-1">
                  <span className="text-[#8b94a6]">Ollama Base URL</span>
                  <input value={ollamaUrl} onChange={(e) => setOllamaUrl(e.target.value)} className="w-full bg-[#0c0f15] border border-[#283042] rounded px-2.5 py-1.5 text-white" />
                </label>
                <label className="space-y-1">
                  <span className="text-[#8b94a6]">OpenAlex Polite Pool Email</span>
                  <input value={oaEmail} onChange={(e) => setOaEmail(e.target.value)} className="w-full bg-[#0c0f15] border border-[#283042] rounded px-2.5 py-1.5 text-white" />
                </label>
              </div>
              <button type="submit" disabled={busy} className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-[#4f95ff] text-white text-[12px] font-medium">
                <Settings className="w-3.5 h-3.5" /> Save Settings
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
