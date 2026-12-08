import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, RotateCcw, X } from 'lucide-react';
import { CitationPreviewRequest, PaperPdfPreviewDrawer } from './PaperPdfPreviewDrawer';
import { InlineCitationRef } from './RichMarkdown';

export interface ToastPayload {
  message: string;
  tone?: 'info' | 'success' | 'warning';
  undoLabel?: string;
  onUndo?: () => Promise<void> | void;
  durationMs?: number;
}

interface ActiveToast extends ToastPayload {
  id: number;
}

interface AppOverlayContextValue {
  openPdfPreview: (req: CitationPreviewRequest) => void;
  openInlineCitation: (ref: InlineCitationRef) => void;
  showToast: (toast: ToastPayload) => void;
}

const noop = () => {};

const AppOverlayContext = createContext<AppOverlayContextValue>({
  openPdfPreview: noop,
  openInlineCitation: noop,
  showToast: noop,
});

export function useAppOverlay(): AppOverlayContextValue {
  return useContext(AppOverlayContext);
}

/**
 * Single system-level overlay station (`docs/interface-grammar/spec.md`):
 *   - Z4: Unified PaperPdfPreviewDrawer (so every Work & inline citation across all 6 workspaces
 *         exposes the exact same 1-click PDF verb — zero sparse-grid holes).
 *   - Z5: Transient ActionToast HUD (6s Undo window for reversible mutations instead of blocking modals).
 */
export const AppOverlayProvider: React.FC<{
  children: React.ReactNode;
  onSavedWork?: () => void;
}> = ({ children, onSavedWork }) => {
  const [pdfRequest, setPdfRequest] = useState<CitationPreviewRequest | null>(null);
  const [toast, setToast] = useState<ActiveToast | null>(null);
  const [undoBusy, setUndoBusy] = useState(false);
  const toastTimer = useRef<number | null>(null);
  const nextId = useRef(1);

  const dismissToast = useCallback(() => {
    if (toastTimer.current !== null) {
      window.clearTimeout(toastTimer.current);
      toastTimer.current = null;
    }
    setToast(null);
  }, []);

  const showToast = useCallback(
    (payload: ToastPayload) => {
      if (toastTimer.current !== null) {
        window.clearTimeout(toastTimer.current);
        toastTimer.current = null;
      }
      const id = nextId.current++;
      setToast({ ...payload, id });
      setUndoBusy(false);
      const ms = payload.durationMs ?? (payload.onUndo ? 6500 : 3800);
      toastTimer.current = window.setTimeout(() => {
        setToast((cur) => (cur?.id === id ? null : cur));
        toastTimer.current = null;
      }, ms);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    };
  }, []);

  const openPdfPreview = useCallback((req: CitationPreviewRequest) => {
    setPdfRequest(req);
  }, []);

  const openInlineCitation = useCallback((ref: InlineCitationRef) => {
    setPdfRequest({ kind: ref.kind, value: ref.value });
  }, []);

  const handleUndo = async () => {
    if (!toast?.onUndo || undoBusy) return;
    setUndoBusy(true);
    try {
      await toast.onUndo();
      dismissToast();
    } finally {
      setUndoBusy(false);
    }
  };

  return (
    <AppOverlayContext.Provider value={{ openPdfPreview, openInlineCitation, showToast }}>
      {children}

      {/* Z4: Unified Global Paper PDF Preview Drawer */}
      <PaperPdfPreviewDrawer
        request={pdfRequest}
        onClose={() => setPdfRequest(null)}
        onSaved={() => {
          onSavedWork?.();
          showToast({ message: 'Saved work to local graph', tone: 'success' });
        }}
      />

      {/* Z5: Transient Action & Undo HUD (thinnest station, self-dismissing, never blocks viewport) */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 right-4 z-[60] max-w-md pointer-events-auto animate-toast-in"
        >
          <div
            className={`flex items-center gap-2.5 px-3.5 py-2 rounded-lg border text-[12px] shadow-xl ${
              toast.tone === 'warning'
                ? 'bg-[#261e17] border-[#664b24] text-[#f5d38c]'
                : toast.tone === 'success'
                ? 'bg-[#17261e] border-[#296344] text-[#86efac]'
                : 'bg-[#1f2128] border-[#383d4c] text-[#ededef]'
            }`}
          >
            {toast.tone === 'warning' ? (
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-[#e5a93c]" />
            ) : toast.tone === 'success' ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-[#30b860]" />
            ) : (
              <Info className="w-3.5 h-3.5 shrink-0 text-[#5b9cf5]" />
            )}
            <span className="leading-snug flex-1">{toast.message}</span>
            {toast.onUndo && (
              <button
                type="button"
                disabled={undoBusy}
                onClick={handleUndo}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-white font-medium text-[11px] shrink-0 transition-colors disabled:opacity-50"
              >
                <RotateCcw className="w-3 h-3" />
                {undoBusy ? 'Undoing…' : toast.undoLabel || 'Undo'}
              </button>
            )}
            <button
              type="button"
              onClick={dismissToast}
              aria-label="Dismiss notification"
              className="p-0.5 text-white/55 hover:text-white shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </AppOverlayContext.Provider>
  );
};
