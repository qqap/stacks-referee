# Posture sheet — Stacks & The Referee

Filled before pattern changes per `interface-grammar` Step 1 (`references/10-application-posture.md`).

| Field | Answer |
|---|---|
| Purpose of the tool | Verify claims, map citation lineages, cross-examine schools of thought, falsify hypotheses, and audit long-form manuscripts against a locally held scholarly corpus. |
| Primary actor | An intermediate-to-expert researcher conducting multi-hour literature, citation, and manuscript audits. |
| What the actor is sovereign over | Their held Corpus (`Work`s), `Thinker`s, `School`s, `Bundle`s, `Hypothesis` ledger, and `Manuscript` drafts — every citation claim, PDF, and sign-off state. |
| What must never surprise them | Silent loss of unsaved manuscript edits; unannounced 1-click destructive deletion; black-box 60-second LLM waits with no progress or cancel; inconsistent PDF availability on the same `Work` across views. |
| Posture (sovereign / transient / auxiliary / daemonic) | **Sovereign** (primary research studio), with **Auxiliary** slide-over drawers (`CitationLedger`, `PdfPreview`) and **Transient** HUD elements (`ActionToast`, `LiveAnalysisProgress`, `Ctrl+K Finder`). |
| Why not the neighbour posture | Not **transient**: sessions last hours across deep citation graphs, dense matrices, and multi-chapter drafts, so expert shortcuts (`Ctrl+K`, `Ctrl+S`, `Esc`), persistent tabular density, and high viewport allocation beat wizard chrome. |
| Chrome budget (persistent regions allowed) | Exactly **one** slim floating navigation rail (`44px` height, Liquid Glass functional layer) + active workspace's single context/filter bar. Maximum viewport area reserved for content canvases. |
| Modal budget (which actions may interrupt) | Strictly **two** cases: (1) explicit multi-source ingestion/settings (`IngestModal`), (2) quick-jump finder (`Ctrl+K`). Reversible actions NEVER spawn modals — they execute inline with a transient Undo toast. Irreversible deletions use an inline 2-step lockout naming the target object rather than blocking confirmation dialogs. |
