import React, { useEffect, useState } from 'react';
import { BookOpen, Check, ChevronDown, ChevronRight, ExternalLink, FileText, Loader2, Plus, X } from 'lucide-react';
import { api } from '../api';

export interface CitationPreviewRequest {
  kind: 'bib_key' | 'arxiv' | 'doi' | 'paper';
  value: string;
  title?: string;
  paper?: any;
}

interface Props {
  request: CitationPreviewRequest | null;
  onClose: () => void;
  onSaved?: () => void;
}

export const PaperPdfPreviewDrawer: React.FC<Props> = ({ request, onClose, onSaved }) => {
  const [renderedReq, setRenderedReq] = useState<CitationPreviewRequest | null>(request);
  const [closing, setClosing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [meta, setMeta] = useState<any | null>(null);
  const [err, setErr] = useState('');
  const [showAbstract, setShowAbstract] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedBib, setSavedBib] = useState('');

  // Interruptible symmetric enter/exit (WWDC18): reopening mid-exit cancels exit immediately
  useEffect(() => {
    if (request) {
      setRenderedReq(request);
      setClosing(false);
      return;
    }
    if (renderedReq) {
      setClosing(true);
      const t = window.setTimeout(() => {
        setRenderedReq(null);
        setClosing(false);
      }, 180);
      return () => window.clearTimeout(t);
    }
  }, [request]);

  useEffect(() => {
    if (!renderedReq) {
      setMeta(null);
      setErr('');
      setSavedBib('');
      return;
    }
    let cancelled = false;
    setLoading(true);
    setErr('');
    setSavedBib('');
    setShowAbstract(false);

    const params: any = {};
    if (renderedReq.kind === 'bib_key') params.bib_key = renderedReq.value;
    else if (renderedReq.kind === 'arxiv') params.arxiv_id = renderedReq.value;
    else if (renderedReq.kind === 'doi') params.doi = renderedReq.value;
    else if (renderedReq.paper) {
      if (renderedReq.paper.work_id) params.work_id = renderedReq.paper.work_id;
      if (renderedReq.paper.bib_key) params.bib_key = renderedReq.paper.bib_key;
      if (renderedReq.paper.arxiv_id) params.arxiv_id = renderedReq.paper.arxiv_id;
      if (renderedReq.paper.doi) params.doi = renderedReq.paper.doi;
      if (renderedReq.paper.title) params.title = renderedReq.paper.title;
    } else if (renderedReq.title) {
      params.title = renderedReq.title;
    }

    api
      .resolveCitation(params)
      .then((res) => {
        if (!cancelled) {
          if (!res.abstract && renderedReq.paper?.abstract) res.abstract = renderedReq.paper.abstract;
          if (!res.authors?.length && renderedReq.paper?.authors?.length) res.authors = renderedReq.paper.authors;
          if (!res.venue && renderedReq.paper?.venue) res.venue = renderedReq.paper.venue;
          setMeta(res);
          if (!res.pdf_available) setShowAbstract(true);
        }
      })
      .catch((e: any) => {
        if (!cancelled) setErr(e?.message || 'Could not resolve citation preview');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [renderedReq]);

  useEffect(() => {
    if (!renderedReq) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [renderedReq, onClose]);

  if (!renderedReq) return null;

  const handleSaveToGraph = async () => {
    if (!meta || saving) return;
    setSaving(true);
    try {
      const res = await api.saveLivePaper({
        source: meta.arxiv_id ? 'arxiv' : 'openalex',
        external_id: meta.arxiv_id || meta.doi || meta.title,
        title: meta.title,
        year: meta.year || 2025,
        authors: meta.authors || [],
        venue: meta.venue || 'Preprint',
        citation_count: meta.citation_count || 0,
        url: meta.external_url || '',
        doi: meta.doi || '',
        arxiv_id: meta.arxiv_id || '',
        abstract: meta.abstract || '',
      });
      setSavedBib(res.bib_key);
      onSaved?.();
    } catch (e: any) {
      setErr(e?.message || 'Failed to save paper');
    } finally {
      setSaving(false);
    }
  };

  const fullPdfSrc = meta?.pdf_preview_url ? api.withBase(meta.pdf_preview_url) : '';

  return (
    <div
      className={`fixed inset-0 z-50 flex justify-end transition-opacity duration-150 ${
        closing ? 'bg-black/0 pointer-events-none' : 'bg-black/55'
      }`}
      onClick={onClose}
    >
      <div
        className={`w-full max-w-4xl h-full surface-drawer flex flex-col ${
          closing ? 'animate-drawer-out' : 'animate-drawer-in'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drawer Header */}
        <div className="px-5 py-3.5 border-b border-[#2b2f3a] bg-[#1d2027] flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-mono">
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#232b3d] border border-[#364970] text-[#93c5fd]">
                <FileText className="w-3 h-3" /> {renderedReq.kind === 'bib_key' ? `\\cite{${renderedReq.value}}` : renderedReq.value}
              </span>
              {meta?.held && (
                <span className="px-1.5 py-0.5 rounded bg-[#173022] border border-[#2c7a4b] text-[#4ade80]">
                  Held in Graph
                </span>
              )}
              {meta?.arxiv_id && (
                <span className="px-1.5 py-0.5 rounded bg-[#23262f] border border-[#363a47] text-[#dcdce2]">
                  arXiv:{meta.arxiv_id}
                </span>
              )}
              {meta?.year > 0 && <span className="text-[#8e929e]">{meta.year}</span>}
              {meta?.venue && <span className="text-[#8e929e] truncate max-w-xs">· {meta.venue}</span>}
            </div>
            <h2 className="text-[15.5px] font-semibold text-white leading-snug">
              {loading ? 'Resolving paper & PDF…' : meta?.title || renderedReq.title || renderedReq.value}
            </h2>
            {meta?.authors?.length > 0 && (
              <div className="text-[11.5px] text-[#9aa6be] truncate">
                {meta.authors.slice(0, 6).join(', ')}
                {meta.authors.length > 6 ? ' et al.' : ''}
                {meta.citation_count > 0 && ` · ${meta.citation_count.toLocaleString()} citations`}
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {meta && !meta.held && !savedBib && (
              <button
                type="button"
                onClick={handleSaveToGraph}
                disabled={saving}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#1a2946] border border-[#345491] text-[#9ec2ff] hover:text-white text-[11.5px] font-medium disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" /> {saving ? 'Saving…' : 'Save to Graph'}
              </button>
            )}
            {savedBib && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#122b21] border border-[#1f563f] text-[#4ade80] text-[11.5px] font-mono">
                <Check className="w-3.5 h-3.5" /> {savedBib}
              </span>
            )}
            {(fullPdfSrc || meta?.pdf_external_url) && (
              <a
                href={fullPdfSrc || meta?.pdf_external_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#181e2c] border border-[#2d364d] text-[#dce2ed] hover:text-white text-[11.5px]"
              >
                Open PDF <ExternalLink className="w-3 h-3" />
              </a>
            )}
            {meta?.external_url && (
              <a
                href={meta.external_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#181e2c] border border-[#2d364d] text-[#9aa6be] hover:text-white text-[11.5px]"
              >
                Source <ExternalLink className="w-3 h-3" />
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded bg-[#181e2c] border border-[#2a3347] text-[#9aa6be] hover:text-white"
              aria-label="Close PDF preview"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Collapsible Abstract Bar */}
        {meta?.abstract && (
          <div className="border-b border-[#1f2536] bg-[#111520] shrink-0">
            <button
              type="button"
              onClick={() => setShowAbstract((v) => !v)}
              className="w-full flex items-center gap-1.5 px-5 py-2 text-left text-[11.5px] text-[#9aa8c7] hover:text-white"
            >
              {showAbstract ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
              <BookOpen className="w-3.5 h-3.5 text-[#60a5fa]" />
              <span>Abstract &amp; Citation Summary</span>
            </button>
            {showAbstract && (
              <div className="px-5 pb-3 text-[12.5px] text-[#d0d8e8] leading-relaxed max-h-44 overflow-y-auto">
                {meta.abstract}
              </div>
            )}
          </div>
        )}

        {/* Main Embedded PDF Viewer Area */}
        <div className="flex-1 min-h-0 bg-[#0b0d13] relative">
          {loading ? (
            <div className="h-full flex flex-col items-center justify-center gap-2 text-[#8b94a6] text-[13px]">
              <Loader2 className="w-6 h-6 animate-spin text-[#5aa0ff]" />
              <span>Fetching verified paper metadata &amp; PDF…</span>
            </div>
          ) : err ? (
            <div className="p-6 text-[13px] text-[#fda4af]">{err}</div>
          ) : fullPdfSrc ? (
            <iframe
              src={fullPdfSrc}
              title={meta?.title || 'Paper PDF Preview'}
              className="w-full h-full border-0 bg-[#1a1d24]"
            />
          ) : (
            <div className="h-full flex flex-col items-center justify-center p-8 text-center space-y-3 max-w-lg mx-auto">
              <FileText className="w-10 h-10 text-[#4c5875]" />
              <div className="text-[14px] font-semibold text-[#eef1f7]">
                Inline PDF not directly hosted on an open-access PDF mirror
              </div>
              <p className="text-[12.5px] text-[#9aa3b5] leading-relaxed">
                This publisher does not expose a direct unauthenticated PDF file on our allowlisted academic PDF mirrors,
                but you can inspect the full abstract above or open the publisher / OpenAlex page directly.
              </p>
              <div className="flex items-center gap-2 pt-1">
                {meta?.pdf_external_url && (
                  <a
                    href={meta.pdf_external_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-[#4f46e5] text-white text-[12px] font-medium"
                  >
                    Open Publisher PDF <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
                {meta?.external_url && (
                  <a
                    href={meta.external_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-[#182032] border border-[#2f4269] text-[#9ec2ff] text-[12px]"
                  >
                    Open Paper Record <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
