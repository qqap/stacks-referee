import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  RotateCcw,
  Square,
} from 'lucide-react';

export interface AnalysisStep {
  id: string;
  title: string;
  status: 'pending' | 'running' | 'done' | 'error';
  detail?: string;
  elapsed_ms?: number;
}

export interface AnalysisRunState {
  status: 'running' | 'done' | 'error' | 'cancelled';
  phase: 'starting' | 'connecting' | 'thinking' | 'streaming' | 'done' | 'error' | 'cancelled';
  startedAt: number;
  elapsedMs: number;
  steps: AnalysisStep[];
  thoughts: string;
  streamText: string;
  modelUsed?: string;
  error?: string;
}

export function createInitialAnalysisState(initialSteps: AnalysisStep[]): AnalysisRunState {
  return {
    status: 'running',
    phase: 'starting',
    startedAt: Date.now(),
    elapsedMs: 0,
    steps: initialSteps,
    thoughts: '',
    streamText: '',
  };
}

export function applyAnalysisStreamEvent(prev: AnalysisRunState, ev: any): AnalysisRunState {
  if (!ev || typeof ev !== 'object') return prev;
  if (ev.type === 'step') {
    const nextSteps = [...prev.steps];
    const idx = nextSteps.findIndex((s) => s.id === ev.id);
    const updated: AnalysisStep = {
      id: String(ev.id || 'step'),
      title: String(ev.title || ev.id || 'Step'),
      status: ev.status || 'running',
      detail: ev.detail ? String(ev.detail) : undefined,
      elapsed_ms: typeof ev.elapsed_ms === 'number' ? ev.elapsed_ms : prev.elapsedMs,
    };
    if (idx >= 0) nextSteps[idx] = updated;
    else nextSteps.push(updated);
    const nextPhase =
      ev.id === 'llm' && ev.status === 'running'
        ? ev.detail?.toLowerCase().includes('stream')
          ? 'streaming'
          : ev.detail?.toLowerCase().includes('reason')
          ? 'thinking'
          : 'connecting'
        : prev.phase;
    return {
      ...prev,
      steps: nextSteps,
      phase: nextPhase,
      elapsedMs: typeof ev.elapsed_ms === 'number' ? ev.elapsed_ms : Date.now() - prev.startedAt,
    };
  }
  if (ev.type === 'heartbeat') {
    return {
      ...prev,
      phase: ev.phase || prev.phase,
      elapsedMs: typeof ev.elapsed_ms === 'number' ? ev.elapsed_ms : Date.now() - prev.startedAt,
    };
  }
  if (ev.type === 'thought_delta') {
    return {
      ...prev,
      phase: prev.streamText ? 'streaming' : 'thinking',
      thoughts: (prev.thoughts + String(ev.delta || '')).slice(-3500),
      elapsedMs: Date.now() - prev.startedAt,
    };
  }
  if (ev.type === 'text_delta') {
    return {
      ...prev,
      phase: 'streaming',
      streamText: prev.streamText + String(ev.delta || ''),
      elapsedMs: Date.now() - prev.startedAt,
    };
  }
  if (ev.type === 'error') {
    return {
      ...prev,
      status: 'error',
      phase: 'error',
      error: String(ev.detail || ev.error || 'Analysis failed'),
      elapsedMs: Date.now() - prev.startedAt,
      steps: prev.steps.map((s) => (s.status === 'running' ? { ...s, status: 'error' } : s)),
    };
  }
  if (ev.type === 'done') {
    const finalText =
      ev.explanation ||
      ev.dossier_markdown ||
      ev.memo?.content_markdown ||
      ev.result?.stress_brief_markdown ||
      ev.result?.analysis_markdown ||
      prev.streamText;
    const modelUsed =
      ev.model_used || ev.memo?.model_used || ev.result?.model_used || prev.modelUsed;
    return {
      ...prev,
      status: 'done',
      phase: 'done',
      streamText: finalText || prev.streamText,
      modelUsed,
      thoughts: ev.thoughts || prev.thoughts,
      elapsedMs: typeof ev.elapsed_ms === 'number' ? ev.elapsed_ms : Date.now() - prev.startedAt,
      steps: prev.steps.map((s) => (s.status === 'running' || s.status === 'pending' ? { ...s, status: 'done' } : s)),
    };
  }
  return prev;
}

const PHASE_LABEL: Record<AnalysisRunState['phase'], string> = {
  starting: 'Preparing context…',
  connecting: 'Connecting to model…',
  thinking: 'Reasoning over passage…',
  streaming: 'Streaming analysis…',
  done: 'Complete',
  error: 'Failed',
  cancelled: 'Cancelled',
};

interface Props {
  state: AnalysisRunState;
  title?: string;
  compact?: boolean;
  onCancel?: () => void;
  onRetry?: () => void;
}

/**
 * Unified Live Analysis Progress card (Daniel Jackson Concept Design + Shneiderman Direct Manipulation
 * + Apple WWDC18 interruptible cancel + Norman clear state signifiers).
 */
export const LiveAnalysisProgress: React.FC<Props> = ({
  state,
  title,
  compact = false,
  onCancel,
  onRetry,
}) => {
  const [liveMs, setLiveMs] = useState(state.elapsedMs);
  const [showThoughts, setShowThoughts] = useState(false);

  useEffect(() => {
    if (state.status !== 'running') {
      setLiveMs(state.elapsedMs);
      return;
    }
    const id = window.setInterval(() => {
      setLiveMs(Date.now() - state.startedAt);
    }, 100);
    return () => window.clearInterval(id);
  }, [state.status, state.startedAt, state.elapsedMs]);

  const secs = (Math.max(0, liveMs) / 1000).toFixed(1);
  const isRunning = state.status === 'running';
  const isError = state.status === 'error';
  const isCancelled = state.status === 'cancelled';

  const railColor = isRunning
    ? 'bg-gradient-to-r from-[#3b82f6] via-[#60a5fa] to-[#818cf8]'
    : isError
    ? 'bg-[#f43f5e]'
    : isCancelled
    ? 'bg-[#64748b]'
    : 'bg-[#34d399]';

  return (
    <div
      className={`rounded-lg border overflow-hidden transition-colors ${
        isError
          ? 'bg-[#1a1116] border-[#5b2434]'
          : isRunning
          ? 'bg-[#111725] border-[#29406b]'
          : 'bg-[#111621] border-[#243045]'
      }`}
    >
      {/* Continuous progress rail */}
      <div className="h-[2.5px] w-full bg-[#1a2233] relative overflow-hidden">
        {isRunning ? (
          <div className={`absolute inset-y-0 w-2/5 rounded-full animate-progress-shimmer ${railColor}`} />
        ) : (
          <div className={`h-full w-full transition-all duration-300 ${railColor}`} />
        )}
      </div>

      <div className={`${compact ? 'px-2.5 py-2 space-y-1.5' : 'px-3.5 py-2.5 space-y-2'}`}>
        {/* Header row: status icon, phase, elapsed timer, interrupt/retry control */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {isRunning ? (
              <Loader2 className="w-3.5 h-3.5 text-[#60a5fa] animate-spin shrink-0" />
            ) : isError ? (
              <AlertCircle className="w-3.5 h-3.5 text-[#fb7185] shrink-0" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 text-[#34d399] shrink-0" />
            )}
            <span className="text-[11.5px] font-medium text-[#e7ecf5] truncate">
              {title || PHASE_LABEL[state.phase]}
            </span>
            {isRunning && title && (
              <span className="hidden sm:inline-flex items-center px-1.5 py-0.2 rounded bg-[#18243b] border border-[#2c4470] text-[10px] text-[#93c5fd] shrink-0">
                {PHASE_LABEL[state.phase]}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="text-[10.5px] font-mono tabular-nums text-[#8fa0be]">
              {secs}s
            </span>
            {isRunning && onCancel && (
              <button
                type="button"
                onClick={onCancel}
                title="Cancel running analysis"
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#1d2332] hover:bg-[#331a24] border border-[#2f384d] hover:border-[#6e2d3f] text-[10px] text-[#b4bfd3] hover:text-[#fda4af] transition-colors"
              >
                <Square className="w-2.5 h-2.5 fill-current" />
                Cancel
              </button>
            )}
            {(isError || isCancelled) && onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#1a263d] hover:bg-[#243554] border border-[#324d80] text-[10px] text-[#93c5fd] hover:text-white transition-colors"
              >
                <RotateCcw className="w-2.5 h-2.5" />
                Retry
              </button>
            )}
          </div>
        </div>

        {/* Step timeline */}
        {state.steps.length > 0 && (
          <div className="space-y-1 pl-0.5">
            {state.steps.map((s) => (
              <div key={s.id} className="flex items-start gap-2 text-[11px]">
                <span className="mt-[2px] shrink-0">
                  {s.status === 'done' ? (
                    <CheckCircle2 className="w-3 h-3 text-[#34d399]" />
                  ) : s.status === 'running' ? (
                    <Loader2 className="w-3 h-3 text-[#60a5fa] animate-spin" />
                  ) : s.status === 'error' ? (
                    <AlertCircle className="w-3 h-3 text-[#fb7185]" />
                  ) : (
                    <span className="inline-block w-2.5 h-2.5 rounded-full border border-[#3b465e] mt-[1px]" />
                  )}
                </span>
                <div className="min-w-0 flex-1 leading-snug">
                  <span
                    className={
                      s.status === 'running'
                        ? 'text-[#eef2fa] font-medium'
                        : s.status === 'done'
                        ? 'text-[#aeb8ca]'
                        : s.status === 'error'
                        ? 'text-[#fda4af]'
                        : 'text-[#6c768a]'
                    }
                  >
                    {s.title}
                  </span>
                  {s.detail && (
                    <span className="text-[#7c88a1] ml-1.5 break-words">— {s.detail}</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Collapsible live reasoning trace */}
        {state.thoughts && (
          <div className="pt-0.5">
            <button
              type="button"
              onClick={() => setShowThoughts((v) => !v)}
              className="inline-flex items-center gap-1 text-[10.5px] text-[#8ba4cc] hover:text-[#bed6ff]"
            >
              {showThoughts ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
              <Brain className="w-3 h-3" />
              <span>Reasoning trace ({state.thoughts.length} chars)</span>
            </button>
            {showThoughts && (
              <div className="mt-1.5 rounded bg-[#0a0d14] border border-[#20283a] p-2 text-[10.5px] font-mono text-[#96a3ba] whitespace-pre-wrap max-h-28 overflow-y-auto leading-relaxed">
                {state.thoughts}
              </div>
            )}
          </div>
        )}

        {isError && state.error && (
          <div className="text-[11px] text-[#fda4af] bg-[#24131a] border border-[#522334] rounded px-2 py-1">
            {state.error}
          </div>
        )}
      </div>
    </div>
  );
};
