# Stacks & The Referee — Interface Grammar Specification

Written per `qqap/interface-grammar` (`SKILL.md` steps 1–9). Every layer-3 UI decision traces back to a layer-1 object, relationship, or verb in `orca.csv` and `object-action-matrix.csv`.

## Frame
- **Purpose:** Verify scholarly claims, map citation universes, cross-examine schools of thought, falsify hypotheses, and audit long-form manuscripts against held primary sources.
- **Actor:** An intermediate-to-expert researcher executing multi-hour reading, citation forensics, and manuscript-auditing sessions.
- **Sovereign over:** Held `Work` corpus, `Thinker` records, `School` hierarchies, `Bundle` shelves, `Hypothesis` falsification ledger, and `Manuscript` drafts.
- **Never surprise:** Silent loss of unsaved manuscript edits; 1-click irreversible deletions; opaque blocking LLM spinners with no progress or cancel; missing PDF previews on Works in one view when present in others.
- **Posture:** **Sovereign** primary studio (`44px` floating functional rail, maximal content viewport), with **Auxiliary** side drawers (`CitationLedger`, `PdfPreview`) and **Transient** HUDs (`ActionToast`, `LiveAnalysisProgress`, `Ctrl+K Finder`).

## Noun grammar

### Work (`obj-work`)
- **purpose:** A scholarly paper, book, or preprint tracked locally or discovered live via OpenAlex/arXiv.
- **states:** `external` (live search hit) | `cited-only` (referenced in graph, not held) | `held` (full text/record locally indexed)
- **attributes:** `title`, `authors`, `year`, `venue`, `bib_key`, `arxiv_id`, `doi`, `held`, `starred`, `pdf_preview_url`, `citation_count`
- **invariants:** Every `Work` with a `bib_key`, `work_id`, `arxiv_id`, `doi`, or resolvable title exposes the **same** 1-click `Preview Work PDF` verb regardless of which workspace renders it.
- **relationships:** authored by `Thinker` (`n:m`), linked to other `Work`s via `CitationEvent` (`n:m`), filed in `Bundle` (`n:m`), cited as evidence by `Hypothesis` (`n:m`).

### Thinker (`obj-thinker`)
- **purpose:** A researcher whose citation universe, shared canon, and corpus coverage are audited.
- **states:** `indexed` | `watching` (tracked for new works) | `audited`
- **attributes:** `name`, `affiliation`, `active_years`, `local_works_count`, `outgoing_events_count`, `incoming_events_count`, `watching`
- **invariants:** Clicking any `Thinker` in a graph or table opens their `CitationLedger` or `Universe` without dead ends.
- **relationships:** authors `Work` (`n:m`), belongs to `School` (`n:m`), tested by `Cohort` (`n:m`).

### CitationEvent (`obj-citation-event`)
- **purpose:** An atomic quote-level citation passage connecting one citing `Work` to one cited `Work`.
- **states:** `indexed` | `streaming_analysis` | `analyzed`
- **attributes:** `quote_passage`, `section_name`, `page_num`, `where_loc`, `how_cited`, `stance`, `engagement_depth`, `explanation` (Markdown + KaTeX)
- **invariants:** `explanation` always renders through `RichMarkdown` (never raw `**` or unrendered LaTeX); analysis runs via `AnalysisRun` with live progress and `Cancel`.
- **relationships:** belongs to citing `Work` (`n:1`), points to cited `Work` (`n:1`) and cited `Thinker` (`n:1`).

### School (`obj-school`)
- **purpose:** A named intellectual tradition grouping `Thinker`s and nested child `School`s (`+N sub` cones).
- **states:** `standalone` | `umbrella` (has child schools) | `sub-school` (has `parent_id`)
- **attributes:** `name`, `discipline`, `tradition`, `color`, `parent_id`, `members_count`, `descendant_cone_count`
- **invariants:** No cyclic parent chains; toggling `+N sub` deterministically deduplicates descendant `Thinker`s.
- **relationships:** contains child `School` (`1:n`), groups `Thinker` (`n:m` via `school_members`).

### Hypothesis (`obj-hypothesis`)
- **purpose:** A falsifiable research claim tracked with explicit kill criteria and empirical counter-evidence.
- **states:** `active` | `sharpened` | `contested` | `killed` | `proven`
- **attributes:** `code`, `title`, `claim`, `falsification_criterion`, `status`, `kill_reason`, `confidence`, `supporting_evidence`, `contradicting_evidence`, `scoop_risk`
- **invariants:** Killing a hypothesis requires an explicit `kill_reason` and is reversible via Undo toast or status transition; permanent deletion requires a 2-step inline lockout naming the hypothesis code.
- **relationships:** evidenced by `Work` (`n:m`).

### Manuscript (`obj-manuscript`) & ManuscriptUnit (`obj-manuscript-unit`) & ManuscriptPerson (`obj-manuscript-person`)
- **purpose:** A multi-unit scholarly draft audited for live `\cite{}` grounding, person introductions, footnote presence, and editorial sign-off.
- **states:** `clean` | `dirty` (unsaved local edits) | `saving`; per `ManuscriptPerson`: `open_findings` | `signed_off` | `clean`
- **attributes:** `title`, `target_venue`, `sections[]`, `dirty`; per unit: `part`, `short_label`, `word_count`, `names_per_1k`, `density_alarm`; per person: `text_mentions`, `notes_mentions`, `intro_unit_idx`, `missing_intro_unit_idx`, `findings[]`, `signed_off`
- **invariants:** Switching drafts while `dirty==true` warns/guards against silent edit loss; `Ctrl+S` commits and immediately recounts the Citations Map; signing off a `ManuscriptPerson` decrements `need_work` and offers 1-click Undo.
- **relationships:** `Manuscript` contains `ManuscriptUnit` (`1:n`) and tracks `ManuscriptPerson` (`1:n`).

### AnalysisRun (`obj-analysis-run`)
- **purpose:** A transparent, interruptible streaming LLM execution attached to any scholarly analysis verb.
- **states:** `running` (`starting` → `connecting` → `thinking` → `streaming`) | `done` | `error` | `cancelled`
- **attributes:** `phase`, `elapsedMs`, `steps[]`, `thoughts`, `streamText`, `modelUsed`, `error`
- **invariants:** Never holds an open SQLite transaction while streaming; `Cancel` aborts the HTTP stream and kills the backend subprocess; every non-running terminal state exposes `Retry` or completion provenance.

## Verb grammar
All 22 verbs are enumerated with preconditions, result states, reversibility, signifiers, and discovery paths in [`object-action-matrix.csv`](./object-action-matrix.csv).

## Z-axis stations
Fixed overhead light source (top hairline specular highlight `inset 0 1px 0 rgba(255,255,255,0.04..0.06)`). No glass-on-glass stacking: backdrop scrims use pure dimming (`bg-black/50`, zero competing blur) so translucent Liquid Glass belongs strictly to the floating functional plane.

| object / layer | station (z) | thickness | surface & light |
|---|---|---|---|
| Primary Canvas (Workspaces, Polar Universe, Citations Map) | `Z0` (`z-0`) | base plane | Matte `#18191d` (Stacks) / `#1d1d1f` (Citations Map) / `#121212` (Referee) |
| Content Cards & Tables (Works, Hypotheses, Quotes, Cells) | `Z1` (`z-10`) | 1dp card | Matte `#1d2027` (`#272729` cells), hairline border `#2b2f3a`, subtle top highlight |
| Floating Functional Chrome (Top Nav Bar, Sticky Drawer Header) | `Z2` (`z-30`) | floating glass | `.surface-glass` (`rgba(24,25,29,0.86)`, `blur(18px)`), floats strictly above content |
| Auxiliary Inspection Drawer (`CitationLedgerDrawer`) | `Z3` (`z-40`) | sheet (540px) | `.surface-drawer` (`#18191d`), deep left shadow, pure dim scrim (`z-30`) |
| Primary Document Preview (`PaperPdfPreviewDrawer`) & `Ctrl+K` Finder | `Z4` (`z-50`) | sheet (900px) / palette | Stacks cleanly above `Z3` CitationLedger; pure dim scrim, symmetric slide |
| Transient Undo / Feedback HUD (`ActionToast`) | `Z5` (`z-[60]`) | thin HUD pill | Compact bottom-right toast, self-dismissing (6s), never blocks pointer input |

## Meaning of elevation
Higher z means **more temporary, more global, or deeper drill-down without losing parent context**. Content never floats above the functional layer (`Z2`). Selecting an inline citation inside a `Z3` ledger opens its `Work` PDF at `Z4` and returns symmetrically to `Z3` on `Esc`.

## Synchronization rules
1. **Work PDF Preview:** One global `AppOverlayContext` owns `PaperPdfPreviewDrawer` (`Z4`). Any view triggering `openPdfPreview(req)` updates the single station; saving a Work inside the drawer triggers `onRefreshBootstrap()` so Library/Chat counts stay synchronized.
2. **Manuscript Save → Citations Map Recount:** Saving (`Save & Audit manuscript` or `Ctrl+S`) clears `isDirty` and increments `mapRefreshToken`, triggering an automatic recount of `ManuscriptCitationsMap`.
3. **Reversible Mutations → ActionToast:** Killing a Hypothesis, signing off a ManuscriptPerson, removing a Work from a Bundle, or removing a Thinker from a School emits a transient `ActionToast` carrying an exact inverse closure (`onUndo`) that restores prior DB state and refreshes the view.

## Operational principles
- **Inspecting a citation:** Click a `Thinker` in the Citation Universe → `Z3` CitationLedger slides in → click `Explain this citation` → `AnalysisRun` streams live steps, thoughts, and KaTeX Markdown (cancelable at any frame) → click any `\cite{}` pill or `PDF` button → `Z4` PDF drawer slides over `Z3` → press `Esc` twice to return cleanly to the exact Universe viewport.
- **Auditing a manuscript's cast:** Open `Manuscript Studio` → inspect `Citations Map` ordered by `entrance` → spot amber-dashed `missing_intro` cells and `▲` alarms → click row to open `By person` → inspect exact quote → click `Edit Ch N` to add introduction → press `Ctrl+S` → `Citations Map` automatically flips the cell from amber dashed to emerald solid `introduced here`.

## Audit table (`references/11-review-checklist.md`)

| # | Defect | Layer | Rule violated | Fix applied |
|---|---|---|---|---|
| D1 | 1-click irreversible `Trash2` delete on Hypotheses, bare `Clear` on Chat, and Claim delete with no target name or guard | Layer 1 & 3 | Hard Rule 2, 9; Checklist #4, #27, #32 | Added 2-step inline lockouts naming the exact target (`Delete H1?`, `Clear session?`), physically separated from safe controls; added global `Z5` `ActionToast` with 6s `Undo` for reversible mutations (`Kill hypothesis`, `Sign off person`, `Remove work from bundle`, `Remove thinker from school`). |
| D2 | `Work` had `Preview PDF` in Chat, Ledger, Referee, and `Ctrl+K` — but NOT in `LibraryWorkspace` (table rows or detail modal), nor on Hypothesis/Manuscript `<RichMarkdown>` citations | Layer 1 | Hard Rule 5; `00-grammar-to-patterns.md` (sparse grid / diagonal run); Checklist #7, #28 | Extracted single global `AppOverlayContext` (`Z4` `PaperPdfPreviewDrawer` + `Z5` `ActionToast`) at App root and wired 1-click `PDF` buttons + `onPreviewCitation` uniformly into Library, Hypotheses, Manuscript Studio, Cohorts, and Universe. |
| D3 | `Ctrl+K` Universal Object Finder lacked keyboard navigation (`ArrowDown` / `ArrowUp` / `Enter`), forcing mouse reach in a sovereign app | Layer 3 | `08-direct-manipulation.md`; `10-application-posture.md`; Checklist #26, #33 | Added full `ArrowUp` / `ArrowDown` / `Enter` keyboard navigation across Researchers, Papers, and Schools with active highlight ring and compact key-hint footer. |
| D4 | Drawers animated IN (`animate-drawer-in`) but teleported OUT on dismiss; backdrop scrims used `backdrop-blur` underneath `surface-glass` (glass-on-glass) | Layer 3 | Hard Rule 7; `06-fluid-interfaces.md` #6; `07-liquid-glass.md` #1; Checklist #20, #21, #22 | Added symmetric exit animation (`190ms` slide back to right edge, interruptible on reopen, instant under `prefers-reduced-motion`) and replaced blurred scrims with pure dimming (`bg-black/55`) to eliminate glass-on-glass. |
| D5 | Manuscript Studio had no `isDirty` unsaved-changes signifier, no `Ctrl+S` shortcut, and silently discarded edits on draft switch | Layer 2.5 & 3 | `09-affordances-and-signifiers.md` (lock-in); Checklist #8, #29 | Added live `Unsaved changes` amber indicator, `Ctrl+S` save-and-audit shortcut, and inline guard before switching drafts with unsaved edits. |
| D6 | Bare verbs missing target objects (`Save` in `SchoolsCrossExam`, `Clear` in `ResearchChatWorkspace`, icon-only delete) | Layer 1 & 3 | Hard Rule 2; Checklist #4, #27 | Renamed bare verbs to name their objects (`Save school`, `Clear chat`, `Save & audit manuscript`, `Delete <code/claim>`). |

## Known debt
| Debt | Closure trigger |
|---|---|
| Main Vite JS bundle is ~1.08 MB (D3 + KaTeX + ReactMarkdown in one chunk) | Split KaTeX and D3 chart workspaces via `React.lazy()` once bundle exceeds 1.2 MB or first-load LCP regresses. |
| `SchoolsCrossExam.tsx` & `CitationLedgerDrawer.tsx` still keep local fallback state alongside `AppOverlayContext` | Consolidate after verifying zero regressions across nested drawer stacking. |
