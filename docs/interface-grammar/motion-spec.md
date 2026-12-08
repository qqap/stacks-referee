# Motion spec — Stacks & The Referee

One block per animated verb per `interface-grammar` Step 5 (`references/06-fluid-interfaces.md`).
Rules: every transition is interruptible, has a symmetric reverse path, stays <= 240 ms (no transition > 400 ms), and degrades cleanly under `prefers-reduced-motion: reduce`.

```
verb:            open/close CitationLedger (Thinker)
trigger:         click Thinker node or ledger close / Esc / scrim click
responds:        transform (translateX 100% <-> 0%), opacity (0 <-> 1) on panel; backdrop opacity (0 <-> 1)
interruptible:   yes - pressing Esc, clicking scrim, or clicking another Thinker mid-flight retargets immediately
redirectable:    yes - clicking a different Thinker updates ledger content in place without double-sliding
settle state:    docked right edge (Z3, 540px max-width) or unmounted right edge
reverse:         symmetric translateX(0% -> 100%) back into right edge (190ms cubic-bezier(0.22, 1, 0.36, 1))
reduce-motion:   instant opacity swap, zero horizontal travel
```

```
verb:            preview/close Work PDF (Work)
trigger:         click any PDF pill, inline \cite/arXiv/DOI pill, or close / Esc / scrim click
responds:        transform (translateX 100% <-> 0%), opacity (0 <-> 1) on Z4 PDF sheet
interruptible:   yes - Esc, close button, or selecting another citation cancels/retargets fetch immediately
redirectable:    yes - new CitationPreviewRequest replaces in-flight resolution via cancellation flag
settle state:    docked right edge (Z4, 900px max-width, above Z3 CitationLedger)
reverse:         symmetric translateX(0% -> 100%) back into right edge (190ms cubic-bezier(0.22, 1, 0.36, 1))
reduce-motion:   instant opacity swap, zero horizontal travel
```

```
verb:            open/close Ctrl+K Universal Object Finder
trigger:         Ctrl+K / Cmd+K / Go to button; Esc or backdrop click to dismiss
responds:        opacity (0 <-> 1), transform (translateY -8px scale 0.985 <-> identity)
interruptible:   yes - typing immediately filters; Esc closes at any frame; ArrowUp/ArrowDown/Enter acts immediately
redirectable:    yes - arrow navigation retargets active row synchronously at 0ms latency
settle state:    centered Z4 command palette (max-w-xl)
reverse:         symmetric translateY(0 -> -8px) & opacity(1 -> 0) (150ms ease-out)
reduce-motion:   instant show/hide
```

```
verb:            stream/cancel AnalysisRun (CitationEvent / Memo / Hypothesis / Claim)
trigger:         click Explain / Synthesize / Stress-Test / Verify; Cancel button to abort
responds:        continuous shimmer progress rail while running; color morph to emerald (done) / rose (error) / slate (cancelled)
interruptible:   yes - Cancel aborts fetch via AbortController and terminates backend agy subprocess
redirectable:    yes - clicking Retry or another event restarts cleanly
settle state:    solid completion bar + rendered RichMarkdown card
reverse:         Abort immediately halts rail and restores Retry affordance
reduce-motion:   static solid cobalt progress bar (shimmer animation disabled)
```

```
verb:            show/undo ActionToast (reversible mutations)
trigger:         reversible action completes (Kill Hypothesis, Sign off Person, Remove from Bundle/School)
responds:        transform (translateY 12px -> 0), opacity (0 -> 1)
interruptible:   yes - clicking Undo immediately runs inverse mutation and dismisses toast; X dismisses early
redirectable:    yes - new toast cleanly replaces or stacks without locking input
settle state:    bottom-right Z5 transient HUD pill (auto-dismiss 6000ms)
reverse:         symmetric translateY(0 -> 12px) & opacity(1 -> 0) (160ms)
reduce-motion:   instant show/hide
```
