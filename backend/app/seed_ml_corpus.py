import json
import sqlite3
from typing import Any, Dict, List, Tuple

from app.db import rebuild_fts


def ensure_school_hierarchy(conn: sqlite3.Connection) -> None:
    """
    Idempotently establishes nested parent-child Schools of Thought trees
    (supporting Morozov's hierarchical forest and `+N sub` descendant cones).
    """
    existing = {
        r["slug"]: int(r["id"])
        for r in conn.execute("SELECT id, slug FROM schools").fetchall()
    }
    if not existing:
        return

    umbrellas = [
        (
            "Sequence Architectures & Memory",
            "sequence-architectures-memory",
            "#6366f1",
            "Sequence Modeling",
            "Attention, State Spaces & Fast Weights",
            "Umbrella tradition uniting structured state-space models, IO-aware attention, linear attention/fast-weight RNNs, and formal recall-expressivity theory.",
            ["sub-quadratic-ssms", "io-aware-attention", "linear-attention-rnns", "recall-expressivity"],
        ),
        (
            "Scaling, Routing & Deliberative Reasoning",
            "scaling-routing-reasoning",
            "#10b981",
            "Scaling & Reasoning",
            "Compute Allocation, Sparsity & Inference Search",
            "Umbrella tradition spanning compute-optimal scaling laws, sparse conditional computation (MoE), and test-time deliberative reasoning.",
            ["test-time-compute", "scaling-laws", "sparse-moe"],
        ),
    ]
    for name, slug, color, disc, trad, desc, child_slugs in umbrellas:
        if slug not in existing:
            cur = conn.execute(
                "INSERT INTO schools (name, slug, color, discipline, tradition, description, parent_id) VALUES (?, ?, ?, ?, ?, ?, NULL)",
                (name, slug, color, disc, trad, desc),
            )
            parent_id = int(cur.lastrowid)
            existing[slug] = parent_id
        else:
            parent_id = existing[slug]
        for cs in child_slugs:
            if cs in existing:
                conn.execute(
                    "UPDATE schools SET parent_id = ? WHERE id = ? AND parent_id IS NULL",
                    (parent_id, existing[cs]),
                )


def ensure_monograph_draft(conn: sqlite3.Connection) -> None:
    """
    Idempotently seeds a rich 12-chapter scholarly monograph draft (across Parts I–IV,
    with inline prose mentions, proper introductions, intentional unintroduced names,
    and LaTeX footnotes) so the Manuscript Citations Map (`Map / By person / By chapter`)
    demonstrates real multi-chapter auditing immediately.
    """
    title = "State, Memory, and Computation: Sequence Architectures, Scaling & Deliberative Reasoning"
    exists = conn.execute("SELECT id FROM iclr_drafts WHERE title = ?", (title,)).fetchone()
    if exists:
        return

    sections = [
        {
            "id": "ch1",
            "part": "PART I",
            "short_label": "Intro·1",
            "title": "Introduction and Chapter 1: The Memory Bottleneck",
            "content": (
                "Modern sequence modeling sits atop a fault line between exact non-parametric retrieval and fixed-size compressed state. "
                "Tri Dao, a computer scientist at Princeton and Together AI, reshaped the systems frontier with FlashAttention (2022), proving that IO-aware SRAM tiling eliminates quadratic HBM reads without sacrificing exact softmax attention \\cite{dao2022flashattention}. "
                "In parallel, Albert Gu, a researcher at Carnegie Mellon University, pioneered continuous-time structured state-space models from HiPPO through S4 and Mamba (2023) \\cite{gu2022s4,gu2023mamba}. "
                "When Tri Dao and Albert Gu later unified both lineages through State-Space Duality in Mamba-2 (2024), the debate shifted from raw FLOPs to what fixed-dimensional recurrent states can remember \\cite{dao2024mamba2}. "
                "Meanwhile, Christopher Ré, a Stanford professor leading Hazy Research, framed architecture design as systems-plus-theory co-design. "
                "Even industry executives noticed: Jensen Huang, the CEO of Nvidia, repeatedly tied datacenter memory bandwidth to long-context inference economics, while Sam Altman claimed context lengths would soon reach millions of tokens. "
                "Dao returns to the memory hierarchy throughout this monograph, whereas Gu focuses on continuous-time discretization and selective gating. "
                "Early critiques from Gary Marcus, a cognitive scientist and AI skeptic, argued that neither attention nor recurrence resolves systematic generalization.\\footnote{See also Ashish Vaswani et al. (2017) \\cite{vaswani2017attention} and Yoshua Bengio's foundational 2015 alignment formulation \\cite{bahdanau2015nmt}. Early cybernetic framing traces back to Norbert Wiener and Claude Shannon's 1948 channel capacity bounds.}"
            ),
        },
        {
            "id": "ch2",
            "part": "PART I",
            "short_label": "Ch 2",
            "title": "Chapter 2: Attention, IO Complexity & Hardware Co-Design",
            "content": (
                "Attention's dominance was never purely representational; it was also hardware-aligned. "
                "Noam Shazeer, co-inventor of the Transformer and Multi-Query Attention at Google, demonstrated that KV-cache memory bandwidth dominates autoregressive decoding latency \\cite{shazeer2019mqa}. "
                "Tri Dao extended this observation across FlashAttention-2 and FlashAttention-3, exploiting Hopper WarpGroup asynchronous pipelines \\cite{dao2023flashattention2}. "
                "Markus Rabe, a researcher at Google, had earlier proved in Self-Attention Does Not Need O(n^2) Memory (2021) that lazy softmax chunking bounds memory usage \\cite{rabe2021selfattention}. "
                "Schmidhuber nonetheless insisted that linear fast-weight programmers anticipated attention decades earlier. "
                "Dao and Shazeer converge on hardware utilization as the decisive constraint, while Christopher Ré emphasizes co-designing operators with compilers.\\footnote{For early memory-chunking analysis see Markus Rabe and Charles Staats (2021); compare Jensen Huang's H100/B200 keynote disclosures on HBM3e bandwidth and Dylan Patel's hardware utilization teardowns.}"
            ),
        },
        {
            "id": "ch3",
            "part": "PART I",
            "short_label": "Ch 3",
            "title": "Chapter 3: State-Space Duality & Selective Recurrence",
            "content": (
                "If FlashAttention rescued quadratic attention on GPUs, Albert Gu's structured state spaces questioned whether quadratic mixing was necessary at all. "
                "Starting from HiPPO polynomial projections, Albert Gu and Tri Dao showed in Mamba (2023) that input-dependent selection unlocks language modeling parity with Transformers on perplexity \\cite{gu2023mamba}. "
                "In Mamba-2 (2024), Tri Dao and Albert Gu established that semi-separable structured matrices are mathematically dual to masked linear attention \\cite{dao2024mamba2}. "
                "Yet Yoshua Bengio, a pioneer of neural sequence alignment, had long warned that fixed-size bottlenecks lose sharp long-range dependencies. "
                "Dao's SSD kernel turns recurrence into matrix multiplications on Tensor Cores, while Gu analyzes eigenvalue stability across long horizons. "
                "LeCun argued in public talks that autoregressive token prediction itself misses world-model state.\\footnote{See Sepp Hochreiter (1997) on vanishing gradients and Albert Gu's doctoral dissertation on continuous-time state spaces; see also Christopher Ré and Tri Dao's H3 precursor.}"
            ),
        },
        {
            "id": "ch4",
            "part": "PART II",
            "short_label": "Ch 4",
            "title": "Chapter 4: Fast Weights, Linear Attention & The Delta Rule",
            "content": (
                "Parallel to state spaces, a second tradition revived associative fast-weight memories. "
                "Imanol Schlag, a researcher studying fast-weight programmers, showed in Linear Transformers Are Secretly Fast Weight Programmers (2021) that additive linear attention saturates its associative matrix and needs delta-rule error correction \\cite{schlag2021linear}. "
                "Building directly on Schlag's insight, Songlin Yang, a researcher at MIT working on hardware-efficient linear transformers, introduced Gated Linear Attention (2024) and Gated Delta Networks (2025) \\cite{yang2024gla,yang2025gateddeltanet}. "
                "Songlin Yang combined Albert Gu and Tri Dao's Mamba-2 decay gate with Imanol Schlag's Householder delta update, achieving sharper memory overwrite. "
                "Riccardo Grazzi, a theorist studying state-tracking expressivity, proved in 2025 that permitting negative eigenvalues in diagonal recurrences unlocks parity and regular-language tracking \\cite{grazzi2025negative}. "
                "Yang's kernels run in chunkwise parallel form, while Schlag's memory capacity analysis clarifies why un-gated sums blur keys.\\footnote{For historical lineage see Jürgen Schmidhuber (1992) on fast weight controllers and Frank Rosenblatt's early associative memory models; see also Tri Dao's comparison in Mamba-2 Section 7.}"
            ),
        },
        {
            "id": "ch5",
            "part": "PART II",
            "short_label": "Ch 5",
            "title": "Chapter 5: The Copying Bound & Recall-Throughput Tradeoffs",
            "content": (
                "The honeymoon for pure linear-time architectures ended when formal lower bounds met real retrieval benchmarks. "
                "Samy Jelassi, a theorist at Harvard, proved in Repeat After Me (2024) an information-theoretic Omega(L) state-size lower bound for arbitrary string copying in fixed-state models \\cite{jelassi2024repeat}. "
                "Simultaneously, Simran Arora, a Stanford researcher in Christopher Ré's Hazy Research group, published Zoology (2024) and Based (2024), demonstrating a sharp 22 to 38 point associative recall gap between pure SSMs and attention \\cite{arora2024zoology,arora2024based}. "
                "Roger Waleffe, an engineer at Nvidia, corroborated Simran Arora and Samy Jelassi at 8B scale: pure Mamba-2 drops over 15 percent on extractive QA while a 1:7 Mamba-2-Hybrid recovers full Transformer quality \\cite{waleffe2024empirical}. "
                "Dao and Gu subsequently endorsed hybrid attention-SSM mixtures, while Songlin Yang showed that Gated DeltaNet narrows but does not eliminate Jelassi's worst-case bound.\\footnote{Compare Claude Shannon's source-coding lower bound with Samy Jelassi's communication-complexity reduction; see also Simran Arora's multi-query associative recall (MQAR) synthetic suite and Christopher Ré's Pareto analysis.}"
            ),
        },
        {
            "id": "ch6",
            "part": "PART II",
            "short_label": "Ch 6",
            "title": "Chapter 6: Test-Time Memorization & Hybrid Compression",
            "content": (
                "If fixed linear states hit Samy Jelassi's copying wall and full KV-caches explode memory, can models learn to memorize selectively at test time? "
                "Ali Behrouz, a researcher at Google Research, proposed Titans (2025), updating a deep neural long-term memory module via a gradient-based surprise metric \\cite{behrouz2024titans}. "
                "In parallel, Xin Dong, an Nvidia researcher, introduced Hymba (2025), fusing attention and SSM heads in parallel within each layer alongside static cross-layer KV sharing \\cite{dong2025hymba}. "
                "Ali Behrouz draws explicitly on Imanol Schlag's fast weights and Albert Gu's selective gating, while Xin Dong extends Roger Waleffe's empirical hybrid recipe. "
                "Simran Arora's recall-throughput Pareto frontier provides the yardstick for both Titans and Hymba. "
                "Bender and Gebru questioned whether scaling context windows merely amplifies ungrounded regurgitation.\\footnote{See also Tri Dao and Albert Gu's discussion of hybrid architectures; compare Songlin Yang's Gated DeltaNet-H1 hybrid against Xin Dong's Hymba-1.5B ablations.}"
            ),
        },
        {
            "id": "ch7",
            "part": "PART III",
            "short_label": "Ch 7",
            "title": "Chapter 7: Scaling Laws & Compute-Optimal Frontiers",
            "content": (
                "Architectural debates unfold inside the broader political economy of pretraining scaling laws. "
                "Jared Kaplan, a physicist and co-founder of Anthropic, established power-law scaling relations across parameters, data, and compute in 2020 \\cite{kaplan2020scaling}. "
                "Two years later, Jordan Hoffmann, a researcher at DeepMind, revised Jared Kaplan's allocation in the Chinchilla scaling study (2022), proving that tokens must scale equally with parameter count \\cite{hoffmann2022chinchilla}. "
                "Dario Amodei, co-founder and CEO of Anthropic, treated these smooth power laws as strategic planning instruments for frontier clusters. "
                "Both Tri Dao and Albert Gu benchmarked Mamba against Chinchilla-optimal Transformers from Jordan Hoffmann's regime. "
                "Meanwhile, Rylan Schaeffer, a Stanford researcher, challenged the narrative of sudden capability jumps in Are Emergent Abilities of Large Language Models a Mirage? (2023), showing sharp metric artifacts \\cite{schaeffer2023mirage}.\\footnote{See Jared Kaplan et al. (2020), Jordan Hoffmann et al. (2022), and Geoffrey Hinton's historical reflections on scale; compare Sam Altman and Dario Amodei's public essays on compute scaling.}"
            ),
        },
        {
            "id": "ch8",
            "part": "PART III",
            "short_label": "Ch 8",
            "title": "Chapter 8: Sparse Routing & Conditional Computation",
            "content": (
                "When dense pretraining hits power and memory walls, sparse Mixture-of-Experts decouples parameter capacity from per-token FLOPs. "
                "Noam Shazeer pioneered Sparsely-Gated MoE (2017), showing that top-k routing scales model capacity by orders of magnitude \\cite{shazeer2017moe}. "
                "William Fedus, a researcher at Google Brain, simplified Noam Shazeer's routing into Switch Transformers (2022) with top-1 dispatch and load-balancing losses \\cite{fedus2022switch}. "
                "More recently, Damai Dai, a researcher at DeepSeek-AI, introduced DeepSeekMoE (2024), combining fine-grained expert segmentation with always-active shared experts \\cite{dai2024deepseekmoe}. "
                "William Fedus and Noam Shazeer focused on all-to-all communication bottlenecks, whereas Damai Dai emphasized expert specialization and knowledge deduplication. "
                "Hassabis praised sparse conditional routing as closer to modular biological specialization.\\footnote{Compare Noam Shazeer's Switch/GShard routing with Damai Dai's DeepSeek-V3 auxiliary-loss-free load balancing and Tri Dao's fused MoE kernels.}"
            ),
        },
        {
            "id": "ch9",
            "part": "PART III",
            "short_label": "Ch 9",
            "title": "Chapter 9: Test-Time Compute & Deliberative Reasoning",
            "content": (
                "As pretraining data exhausts high-quality corpora, the frontier has pivoted toward inference-time search and verification. "
                "Jason Wei, a researcher at Google Brain and OpenAI, catalyzed this shift by demonstrating Chain-of-Thought prompting (2022) \\cite{wei2022cot}. "
                "Hunter Lightman, a researcher at OpenAI, followed with Let's Verify Step by Step (2024), arguing that process reward models outperform outcome supervision on multi-step mathematics \\cite{lightman2024prm}. "
                "Charlie Snell, a researcher at UC Berkeley, quantified the trade-off in Scaling LLM Test-Time Compute Optimally (2025), proving that test-time search can beat a 14x larger model on hard reasoning tasks \\cite{snell2025testtime}. "
                "Yet Daya Guo, a lead researcher at DeepSeek-AI, demonstrated in DeepSeek-R1 (2025) that pure rule-based outcome RL (GRPO) induces emergent self-verification without fragile step-level PRMs \\cite{guo2025r1}. "
                "Charlie Snell and Hunter Lightman therefore represent verifier-guided search, while Daya Guo and Jason Wei frame long-horizon latent reasoning traces.\\footnote{See also Rylan Schaeffer on evaluation metrics in reasoning benchmarks and Jared Kaplan's scaling analogies for inference compute.}"
            ),
        },
        {
            "id": "ch10",
            "part": "PART IV",
            "short_label": "Ch 10",
            "title": "Chapter 10: Mechanistic Interpretability & Induction Circuits",
            "content": (
                "How do attention layers, state spaces, and reasoning models actually implement retrieval inside their weights? "
                "Chris Olah, co-founder of Anthropic's interpretability team, identified induction heads (2022) as the core two-layer attention circuit driving in-context learning \\cite{olsson2022induction}. "
                "Neel Nanda, a researcher leading mechanistic interpretability work at Google DeepMind, developed progress measures for grokking (2023), tracking discrete Fourier circuits emerging smoothly beneath flat test loss \\cite{nanda2023grokking}. "
                "Applying Chris Olah and Neel Nanda's causal patching toolkit to hybrid architectures, researchers uncovered that induction circuits split into local convolutional prefix matchers and sparse exact copy heads \\cite{liu2025hybridcircuits}. "
                "Simran Arora's Zoology diagnostics directly mirror Chris Olah's induction-head hypothesis, while Rylan Schaeffer's smooth-progress critique echoes Neel Nanda's continuous circuit metrics.\\footnote{See Chris Olah on superposition and sparse autoencoders; compare Samy Jelassi's two-layer Transformer copying construction with induction heads.}"
            ),
        },
        {
            "id": "ch11",
            "part": "PART IV",
            "short_label": "Ch 11",
            "title": "Chapter 11: Synthesis — Hybrids, Verification & Limits",
            "content": (
                "Bringing the four strands together reveals an architectural convergence. "
                "Tri Dao and Albert Gu's State-Space Duality, Songlin Yang's Gated DeltaNet, and Ali Behrouz's surprise-gated Titans all accept Samy Jelassi's copying bound as a physical law rather than a temporary engineering defect. "
                "Similarly, Charlie Snell and Daya Guo's test-time scaling generates 64k to 128k reasoning rollouts that make Noam Shazeer's KV-cache bottleneck acute again. "
                "On these long reasoning trajectories, Roger Waleffe and Xin Dong's hybrid ratios pair naturally with Damai Dai's fine-grained MoE routing. "
                "Sutskever remarked that test-time compute changes the optimal ratio between parametric memorization and dynamic search. "
                "Yet Chris Olah and Neel Nanda remind us that scaling search over opaque circuits still demands mechanistic verification.\\footnote{See also Jordan Hoffmann on inference-adjusted Chinchilla optimality and Hunter Lightman on verifier reward hacking under long RL rollouts.}"
            ),
        },
        {
            "id": "ch12",
            "part": "PART IV",
            "short_label": "Concl.",
            "title": "Conclusion: Toward Falsifiable Sequence Theory",
            "content": (
                "Across twelve chapters, every breakthrough emerged when theoretical lower bounds confronted hardware reality. "
                "Tri Dao, Albert Gu, Christopher Ré, Simran Arora, Songlin Yang, and Samy Jelassi turned vague claims about long context into sharp recall-throughput Pareto curves. "
                "Noam Shazeer, William Fedus, and Damai Dai reshaped conditional compute; Jared Kaplan, Jordan Hoffmann, and Rylan Schaeffer disciplined scaling claims; Jason Wei, Hunter Lightman, Charlie Snell, and Daya Guo opened test-time compute; and Chris Olah and Neel Nanda supplied causal probes inside the black box. "
                "At the industrial layer, Jensen Huang, Sam Altman, Dario Amodei, and Demis Hassabis turn these architectural choices into multi-billion-dollar hardware bets, while critics like Gary Marcus and Karen Hao keep external scrutiny alive. "
                "Turing and Shannon's foundational questions about state, memory, and finite communication remain alive in every forward pass.\\footnote{For historical context on cybernetic and connectionist debates see Marvin Minsky, Frank Rosenblatt, Norbert Wiener, John von Neumann, and Yoshua Bengio.}"
            ),
        },
    ]

    repro_checklist = [
        {"id": "intro_audit", "item": "Audit all first mentions across Chapters 1–12 in Citations Map", "done": False},
        {"id": "notes_check", "item": "Verify every footnote citation resolves to a held primary source", "done": False},
        {"id": "density_check", "item": "Review chapters flagged with high name-density alarms", "done": False},
    ]

    conn.execute(
        """INSERT INTO iclr_drafts (title, target_venue, track, abstract, sections_json, target_thinker_ids_json, reproducibility_json, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, '2026-12-07')""",
        (
            title,
            "Monograph Draft (12 Chapters)",
            "Sequence Architectures, Scaling & Deliberative Reasoning",
            "A 12-chapter scholarly monograph tracing the interplay of IO-aware attention, structured state spaces, associative fast weights, scaling laws, sparse MoE routing, test-time compute, and mechanistic interpretability.",
            json.dumps(sections),
            json.dumps([]),
            json.dumps(repro_checklist),
        ),
    )


def seed_if_empty(conn: sqlite3.Connection) -> bool:
    cnt = conn.execute("SELECT COUNT(*) AS c FROM thinkers").fetchone()["c"]
    if cnt > 0:
        ensure_school_hierarchy(conn)
        ensure_monograph_draft(conn)
        return False
    seed_ml_corpus(conn)
    ensure_school_hierarchy(conn)
    ensure_monograph_draft(conn)
    return True


def seed_ml_corpus(conn: sqlite3.Connection) -> None:
    # ------------------------------------------------------------------
    # 1. SCHOOLS OF THOUGHT / ML PARADIGMS (8 schools matching Referee UI)
    # ------------------------------------------------------------------
    schools_data = [
        ("Sub-Quadratic Sequence Models & SSMs", "sub-quadratic-ssms", "#6366f1", "Sequence Modeling", "State-Space & Continuous-Time Models", "Structured state-space models (HiPPO, S4, Mamba, SSD) pursuing linear-time sequence modeling."),
        ("IO-Aware Attention & Hardware Co-Design", "io-aware-attention", "#e11d48", "Systems & ML", "GPU Memory-Hierarchy Co-Design", "Exact and fused attention algorithms optimizing HBM/SRAM IO complexity (FlashAttention 1/2/3)."),
        ("Linear Attention & Associative Memory RNNs", "linear-attention-rnns", "#eab308", "Sequence Modeling", "Fast-Weight Programmers & Gated RNNs", "Kernelized linear attention, gated delta rules, RWKV, and associative fast-weight memory models."),
        ("Test-Time Compute & Deliberative Reasoning", "test-time-compute", "#10b981", "Reasoning & Search", "System-2 Inference Scaling", "Chain-of-thought, process reward models, search/verification, and RL-trained reasoning traces."),
        ("Scaling Laws & Compute-Optimal Training", "scaling-laws", "#0ea5e9", "Foundations", "Empirical & Theoretical Scaling", "Power-law loss scaling, Chinchilla compute-optimality, emergent abilities debates, and data-constrained scaling."),
        ("Mechanistic Interpretability & Circuits", "mech-interp", "#a855f7", "Interpretability", "Reverse-Engineering Neural Circuits", "Induction heads, superposition, sparse autoencoders, and progress measures for grokking."),
        ("Recall-Throughput & Expressivity Theory", "recall-expressivity", "#14b8a6", "Theory & Evaluation", "Formal Languages & Associative Recall", "Theoretical separation between Transformers and fixed-state RNNs/SSMs on copying, retrieval, and state tracking."),
        ("Sparse MoE & Conditional Computation", "sparse-moe", "#f97316", "Architecture Scaling", "Mixture-of-Experts & Routing", "Sparsely-gated MoE, Switch routing, load-balancing losses, and fine-grained expert specialization."),
    ]
    school_ids: Dict[str, int] = {}
    for name, slug, color, disc, trad, desc in schools_data:
        cur = conn.execute(
            "INSERT INTO schools (name, slug, color, discipline, tradition, description) VALUES (?, ?, ?, ?, ?, ?)",
            (name, slug, color, disc, trad, desc),
        )
        school_ids[slug] = int(cur.lastrowid)

    # ------------------------------------------------------------------
    # 2. THINKERS (ML Researchers & Core Entities)
    # ------------------------------------------------------------------
    thinkers_data = [
        # Core protagonisti (deep held corpora)
        ("Tri Dao", "tri-dao", "2019–2026", "Princeton University / Together AI",
         "Assistant Professor at Princeton and Chief Scientist at Together AI. Creator of FlashAttention (1/2/3) and co-creator of Mamba & Mamba-2, bridging GPU memory-hierarchy co-design with structured state-space duality.",
         ["IO-aware attention", "state-space models", "hardware-aware ML", "sequence modeling"], 48, 46, 28400, 29120, 1),
        ("Albert Gu", "albert-gu", "2020–2026", "Carnegie Mellon University / Cartesia",
         "Assistant Professor at CMU and co-founder of Cartesia. Pioneer of continuous-time memorization (HiPPO), Structured State Spaces (S4), Selective SSMs (Mamba), and State-Space Duality (Mamba-2).",
         ["state-space models", "HiPPO", "S4", "Mamba", "long-range dependencies"], 42, 41, 24100, 24680, 1),
        ("Noam Shazeer", "noam-shazeer", "2017–2026", "Google DeepMind",
         "Co-inventor of the Transformer, Sparsely-Gated Mixture of Experts, Switch Transformers, Multi-Query Attention, and SwiGLU. Central architect of modern scalable attention and sparse routing.",
         ["Transformers", "MoE", "MQA", "SwiGLU", "scaling"], 39, 37, 198000, 201450, 1),
        ("Christopher Ré", "christopher-re", "2016–2026", "Stanford University",
         "Professor at Stanford (Hazy Research). Co-author of FlashAttention, S4, H3, Hyena, Monarch, Based, and Zoology; drives systems-plus-theory co-design of foundation model architectures.",
         ["systems ML", "sub-quadratic architectures", "recall-throughput", "hardware co-design"], 94, 88, 61200, 62800, 1),
        ("Simran Arora", "simran-arora", "2022–2026", "Stanford University",
         "Researcher in Hazy Research (Stanford). Lead author of Zoology, Based, and Just Read Twice; established the empirical recall-throughput Pareto frontier separating Attention, Linear Attention, and SSMs.",
         ["associative recall", "linear attention", "Pareto frontier", "SSM evaluation"], 19, 19, 3850, 4120, 1),
        ("Songlin Yang", "songlin-yang", "2022–2026", "MIT CSAIL",
         "Lead researcher on Gated Linear Attention (GLA), Parallelizing Linear Transformers with the Delta Rule (DeltaNet), and Gated DeltaNet, unifying chunkwise hardware-efficient linear RNNs with associative memory.",
         ["gated linear attention", "DeltaNet", "chunkwise parallelism", "fast weights"], 21, 20, 3200, 3490, 1),
        ("Jason Wei", "jason-wei", "2021–2026", "OpenAI / ex-Google Brain",
         "Lead author of Chain-of-Thought Prompting, Emergent Abilities of Large Language Models, and FLAN; shaped modern test-time reasoning and reinforcement learning over reasoning chains.",
         ["chain-of-thought", "emergent abilities", "test-time compute", "instruction tuning"], 34, 33, 52400, 54100, 1),
        ("Yoshua Bengio", "yoshua-bengio", "1994–2026", "Mila / Université de Montréal",
         "Turing Award laureate. Foundational work on neural attention (Bahdanau), long-term dependency vanishing gradients, GFlowNets, and System-2 deliberative neural reasoning.",
         ["attention", "long-term dependencies", "GFlowNets", "System-2 reasoning"], 180, 162, 640000, 651200, 1),
        ("Neel Nanda", "neel-nanda", "2022–2026", "Google DeepMind",
         "Mechanistic interpretability lead. Authored Progress Measures for Grokking and pioneering circuit-level analyses of induction heads, superposition, and sparse autoencoders.",
         ["mechanistic interpretability", "grokking", "circuits", "sparse autoencoders"], 28, 27, 6800, 7120, 1),
        ("Chris Olah", "chris-olah", "2015–2026", "Anthropic",
         "Co-founder of Anthropic and leader of Interpretability. Authored Toy Models of Superposition, In-Context Learning and Induction Heads, and Scaling Monosemanticity.",
         ["superposition", "induction heads", "monosemanticity", "mechanistic interpretability"], 31, 30, 19500, 20340, 1),
        # Major cited interlocutors / foundations / critics
        ("Ashish Vaswani", "ashish-vaswani", "2017–2025", "Essential AI / ex-Google Brain",
         "First author of 'Attention Is All You Need' (2017), establishing scaled dot-product self-attention as the universal sequence modeling backbone.",
         ["Transformers", "self-attention", "sequence modeling"], 22, 22, 165000, 168200, 0),
        ("Samy Jelassi", "samy-jelassi", "2021–2026", "Harvard / Princeton",
         "Theorist who proved formal memory-size lower bounds showing fixed-state SSMs cannot solve arbitrary string copying without super-linear state, contrasting with Transformers.",
         ["expressivity theory", "copying lower bounds", "Transformers vs SSMs"], 18, 17, 2900, 3150, 0),
        ("William Merrill", "william-merrill", "2020–2026", "NYU / AllenAI",
         "Formal language theorist analyzing circuit complexity (TC0 / NC1) of Transformers, Chain-of-Thought, and State-Space Models on state-tracking problems.",
         ["formal languages", "state tracking", "circuit complexity", "TC0"], 32, 30, 4100, 4390, 0),
        ("Angelos Katharopoulos", "angelos-katharopoulos", "2019–2024", "Apple / Idiap",
         "First author of 'Transformers are RNNs: Fast Autoregressive Transformers with Linear Attention' (ICML 2020), establishing the kernelized attention-RNN duality.",
         ["linear attention", "kernel attention", "fast transformers"], 19, 19, 8400, 8620, 0),
        ("Imanol Schlag", "imanol-schlag", "2019–2025", "ETH Zürich / IDSIA",
         "Author of 'Linear Transformers Are Secretly Fast Weight Programmers' (ICML 2021), introducing the delta-rule associative memory update for linear attention.",
         ["fast weight programmers", "delta rule", "linear transformers"], 17, 17, 3600, 3810, 0),
        ("Jürgen Schmidhuber", "jurgen-schmidhuber", "1991–2026", "KAUST / IDSIA",
         "Co-creator of LSTM and inventor of Fast Weight Programmers (1992), foundational precursor to modern linear attention and associative-memory sequence models.",
         ["LSTM", "fast weight programmers", "recurrent networks"], 140, 128, 225000, 228900, 0),
        ("Sepp Hochreiter", "sepp-hochreiter", "1997–2026", "JKU Linz",
         "Creator of Long Short-Term Memory (LSTM) and xLSTM (2024), pioneering exponential gating and matrix memory in recurrent architectures.",
         ["LSTM", "xLSTM", "vanishing gradients", "recurrent models"], 95, 89, 178000, 181000, 0),
        ("Michael Poli", "michael-poli", "2021–2026", "Liquid AI / Stanford",
         "Lead author of Hyena Hierarchy, StripedHyena, and Mechanistic Architecture Design (MAD), exploring long-convolution and hybrid sequence architectures.",
         ["long convolutions", "Hyena", "hybrid models", "MAD"], 24, 23, 3900, 4210, 0),
        ("Bo Peng", "bo-peng", "2023–2026", "RWKV Foundation",
         "Creator of RWKV (Receptance Weighted Key Value), demonstrating competitive large-scale linear-time RNN pretraining.",
         ["RWKV", "linear RNNs", "efficient LLMs"], 11, 11, 2700, 2940, 0),
        ("Markus Rabe", "markus-rabe", "2021–2025", "Google Research",
         "Co-author of 'Self-Attention Does Not Need O(n^2) Memory' (2021), the online-softmax memory-reduction precursor to FlashAttention.",
         ["online softmax", "memory-efficient attention"], 15, 15, 3100, 3260, 0),
        ("Jared Kaplan", "jared-kaplan", "2020–2026", "Anthropic / Johns Hopkins",
         "Lead author of 'Scaling Laws for Neural Language Models' (2020), establishing empirical power-law scaling in parameters, data, and compute.",
         ["scaling laws", "compute scaling", "LLMs"], 38, 36, 36000, 37200, 0),
        ("Jordan Hoffmann", "jordan-hoffmann", "2020–2025", "Google DeepMind",
         "First author of 'Training Compute-Optimal Large Language Models' (Chinchilla, NeurIPS 2022), revising Kaplan's token-to-parameter ratio.",
         ["Chinchilla", "compute-optimal scaling", "scaling laws"], 16, 16, 14800, 15300, 0),
        ("Rylan Schaeffer", "rylan-schaeffer", "2022–2026", "Stanford University",
         "Lead author of 'Are Emergent Abilities of Large Language Models a Mirage?' (NeurIPS 2023 Oral), demonstrating metric-discontinuity artifacts in emergence claims.",
         ["emergent abilities critique", "evaluation metrics", "scaling laws"], 22, 21, 3400, 3780, 0),
        ("Charlie Snell", "charlie-snell", "2022–2026", "UC Berkeley",
         "First author of 'Scaling LLM Test-Time Compute Optimally Can Be More Effective Than Scaling Model Parameters' (ICLR 2025 Oral).",
         ["test-time compute", "verifier search", "compute-optimal inference"], 14, 14, 2950, 3310, 0),
        ("Hunter Lightman", "hunter-lightman", "2022–2025", "OpenAI",
         "Lead author of 'Let's Verify Step by Step' (ICLR 2024), proving Process Reward Models outperform Outcome Reward Models on mathematical reasoning.",
         ["PRM", "process supervision", "math verification"], 12, 12, 4100, 4420, 0),
        ("Eric Zelikman", "eric-zelikman", "2022–2026", "Stanford / xAI",
         "Author of STaR (Self-Taught Reasoner) and Quiet-STaR, bootstrapping latent reasoning chains via self-generated rationales.",
         ["STaR", "self-taught reasoning", "bootstrapping"], 18, 18, 3900, 4180, 0),
        ("Percy Liang", "percy-liang", "2012–2026", "Stanford University",
         "Director of Stanford CRFM. Co-author of HELM, Foundation Models report, and theoretical analyses of in-context learning and robustness.",
         ["HELM", "foundation models", "evaluation", "in-context learning"], 145, 134, 98000, 100400, 0),
        ("Kaiming He", "kaiming-he", "2014–2026", "MIT CSAIL",
         "Creator of ResNet, Mask R-CNN, MoCo, and Masked Autoencoders; foundational residual connection and representation-learning architectures.",
         ["ResNet", "residual connections", "representation learning", "generative models"], 74, 72, 620000, 629000, 0),
        ("Ilya Sutskever", "ilya-sutskever", "2012–2026", "SSI / ex-OpenAI",
         "Co-creator of AlexNet, Seq2Seq, and GPT series; foundational scaling and autoregressive compression insights.",
         ["Seq2Seq", "GPT", "compression", "scaling"], 65, 63, 540000, 548000, 0),
        ("Dan Hendrycks", "dan-hendrycks", "2016–2026", "CAIS / UC Berkeley",
         "Creator of GELU, MMLU, MATH, and key ML evaluation benchmarks and safety analyses.",
         ["GELU", "MMLU", "MATH", "benchmarks"], 58, 56, 78000, 81200, 0),
        ("Alec Radford", "alec-radford", "2015–2025", "OpenAI",
         "Lead author of GPT-1, GPT-2, CLIP, and Whisper, establishing autoregressive pretraining and zero-shot transfer.",
         ["GPT", "autoregressive pretraining", "multimodal"], 34, 34, 290000, 295000, 0),
        ("Dzmitry Bahdanau", "dzmitry-bahdanau", "2014–2025", "ServiceNow / Mila",
         "First author of 'Neural Machine Translation by Jointly Learning to Align and Translate' (ICLR 2015), introducing soft neural attention.",
         ["soft attention", "NMT", "alignment"], 36, 35, 92000, 93800, 0),
    ]

    thinker_ids: Dict[str, int] = {}
    for name, slug, yrs, aff, bio, tags, w_exp, w_harv, c_exp, c_harv, watch in thinkers_data:
        cur = conn.execute(
            """INSERT INTO thinkers (
                 name, slug, entity_type, years_active, affiliation, bio, aliases_json, tags_json,
                 works_expected, works_harvested, citations_expected, citations_harvested,
                 watching, verified_ok, last_audited_at
               ) VALUES (?, ?, 'author', ?, ?, ?, '[]', ?, ?, ?, ?, ?, ?, 1, '2026-12-06')""",
            (name, slug, yrs, aff, bio, json.dumps(tags), w_exp, w_harv, c_exp, c_harv, watch),
        )
        thinker_ids[slug] = int(cur.lastrowid)

    # School memberships
    memberships = [
        ("sub-quadratic-ssms", "albert-gu", "founder"),
        ("sub-quadratic-ssms", "tri-dao", "founder"),
        ("sub-quadratic-ssms", "christopher-re", "core"),
        ("sub-quadratic-ssms", "michael-poli", "major"),
        ("sub-quadratic-ssms", "simran-arora", "member"),
        ("sub-quadratic-ssms", "songlin-yang", "major"),
        ("io-aware-attention", "tri-dao", "founder"),
        ("io-aware-attention", "christopher-re", "core"),
        ("io-aware-attention", "markus-rabe", "major"),
        ("io-aware-attention", "noam-shazeer", "major"),
        ("io-aware-attention", "ashish-vaswani", "associate"),
        ("linear-attention-rnns", "angelos-katharopoulos", "founder"),
        ("linear-attention-rnns", "imanol-schlag", "founder"),
        ("linear-attention-rnns", "jurgen-schmidhuber", "founder"),
        ("linear-attention-rnns", "songlin-yang", "core"),
        ("linear-attention-rnns", "sepp-hochreiter", "core"),
        ("linear-attention-rnns", "bo-peng", "member"),
        ("linear-attention-rnns", "simran-arora", "major"),
        ("linear-attention-rnns", "tri-dao", "major"),
        ("linear-attention-rnns", "albert-gu", "major"),
        ("test-time-compute", "jason-wei", "founder"),
        ("test-time-compute", "charlie-snell", "core"),
        ("test-time-compute", "hunter-lightman", "core"),
        ("test-time-compute", "eric-zelikman", "major"),
        ("test-time-compute", "yoshua-bengio", "major"),
        ("test-time-compute", "dan-hendrycks", "associate"),
        ("scaling-laws", "jared-kaplan", "founder"),
        ("scaling-laws", "jordan-hoffmann", "founder"),
        ("scaling-laws", "ilya-sutskever", "core"),
        ("scaling-laws", "alec-radford", "core"),
        ("scaling-laws", "jason-wei", "major"),
        ("scaling-laws", "rylan-schaeffer", "major"),
        ("scaling-laws", "percy-liang", "member"),
        ("mech-interp", "chris-olah", "founder"),
        ("mech-interp", "neel-nanda", "founder"),
        ("mech-interp", "percy-liang", "associate"),
        ("recall-expressivity", "samy-jelassi", "founder"),
        ("recall-expressivity", "william-merrill", "founder"),
        ("recall-expressivity", "simran-arora", "core"),
        ("recall-expressivity", "tri-dao", "major"),
        ("recall-expressivity", "albert-gu", "major"),
        ("sparse-moe", "noam-shazeer", "founder"),
        ("sparse-moe", "ashish-vaswani", "major"),
        ("sparse-moe", "yoshua-bengio", "associate"),
    ]
    for s_slug, t_slug, circle in memberships:
        conn.execute(
            "INSERT OR IGNORE INTO school_members (school_id, thinker_id, circle) VALUES (?, ?, ?)",
            (school_ids[s_slug], thinker_ids[t_slug], circle),
        )

    # ------------------------------------------------------------------
    # 3. LANDMARK ML & ICLR PAPERS + BRIDGING WORKS (56 works)
    # ------------------------------------------------------------------
    # Tuple: (bib_key, title, year, venue, venue_tier, work_type, kind, arxiv_id, held, citations,
    #         declared_refs, extracted_refs, unresolved, opened, starred, authors_slugs_or_names, tags, abstract)
    works_data = [
        # --- Tri Dao & Albert Gu & Chris Ré Core Corpus ---
        ("dao2022flashattention", "FlashAttention: Fast and Memory-Efficient Exact Attention with IO-Awareness", 2022, "NeurIPS 2022", "oral", "conference", "primary", "2205.14135", 1, 8920, 62, 60, 2, 7, 1,
         ["tri-dao", "christopher-re"], ["io-aware", "flashattention", "attention", "gpu-sram"],
         "Transformers are slow and memory-hungry on long sequences due to quadratic attention complexity. We argue that making attention algorithms IO-aware—accounting for reads and writes between GPU HBM and on-chip SRAM—yields exact attention with sub-quadratic HBM accesses via tiling and online softmax recomputation."),
        ("dao2023flashattention2", "FlashAttention-2: Faster Attention with Better Parallelism and Work Partitioning", 2024, "ICLR 2024", "oral", "conference", "primary", "2307.08691", 1, 5140, 48, 47, 1, 5, 1,
         ["tri-dao"], ["io-aware", "flashattention", "iclr-oral", "parallelism"],
         "We improve FlashAttention by reducing non-matmul FLOPs, parallelizing across the sequence length dimension in addition to batch and heads, and partitioning work across warps within a thread block to reduce shared-memory synchronization, reaching 2x speedup and 73% theoretical peak FLOPs on A100."),
        ("shah2024flashattention3", "FlashAttention-3: Fast and Accurate Attention with Asynchrony and Low-precision", 2024, "NeurIPS 2024", "spotlight", "conference", "primary", "2407.08608", 1, 1420, 54, 52, 2, 4, 1,
         ["tri-dao", "christopher-re"], ["io-aware", "fp8", "hopper", "flashattention"],
         "Exploits Hopper GPU WGMMA and TMA asynchronous instructions with producer-consumer warp specialization and incoherent FP8 block quantization to achieve 75% H100 utilization while reducing quantization error by 2.6x."),
        ("gu2020hippo", "HiPPO: Recurrent Memory with Optimal Polynomial Projections", 2020, "NeurIPS 2020", "oral", "conference", "primary", "2008.07669", 1, 1890, 58, 56, 2, 4, 0,
         ["albert-gu", "tri-dao", "christopher-re"], ["hippo", "ssm", "polynomial-projection", "memory"],
         "Formalizes continuous-time online function approximation via orthogonal polynomial projections, deriving exact linear ODE dynamics whose discretization yields provably optimal long-range memory compression."),
        ("gu2022s4", "Efficiently Modeling Long Sequences with Structured State Spaces", 2022, "ICLR 2022", "oral", "conference", "primary", "2111.00396", 1, 4680, 74, 72, 2, 6, 1,
         ["albert-gu", "christopher-re"], ["s4", "ssm", "iclr-oral", "long-range-arena"],
         "Introduces the Structured State Space sequence model (S4) parameterized as Diagonal Plus Low-Rank (DPLR), resolving computational bottlenecks of HiPPO-initialized LSSL and leaping from ~59% to 86% on Long Range Arena including Path-X."),
        ("gu2022s4d", "On the Parameterization and Initialization of Diagonal State Space Models", 2022, "NeurIPS 2022", "poster", "conference", "primary", "2206.11893", 1, 1340, 46, 45, 1, 2, 0,
         ["albert-gu", "christopher-re"], ["s4d", "diagonal-ssm", "initialization"],
         "Simplifies S4 to purely diagonal state matrices (S4D) and explains theoretically why HiPPO-LegS diagonal approximations retain long-range memorization while dramatically simplifying implementation."),
        ("fu2023h3", "Hungry Hungry Hippos: Towards Language Modeling with State Space Models", 2023, "ICLR 2023", "spotlight", "conference", "primary", "2212.14052", 1, 1520, 64, 62, 2, 4, 0,
         ["tri-dao", "albert-gu", "christopher-re"], ["h3", "induction-heads", "associative-recall", "ssm"],
         "Diagnoses why prior SSMs (S4) lag Transformers on language modeling using two synthetic diagnostic tasks—Induction Heads and Associative Recall—and introduces H3 plus FlashConv, closing the gap via multiplicative gating and two hybrid attention layers."),
        ("gu2023mamba", "Mamba: Linear-Time Sequence Modeling with Selective State Spaces", 2024, "COLM 2024", "oral", "conference", "primary", "2312.00752", 1, 6940, 88, 86, 2, 9, 1,
         ["albert-gu", "tri-dao"], ["mamba", "selective-ssm", "hardware-aware-scan", "sub-quadratic"],
         "Identifies time-invariance as the fundamental bottleneck preventing linear SSMs from performing content-based reasoning (selective copying, induction heads). Makes SSM parameters input-dependent and designs a hardware-aware parallel selective scan kernel matching Transformers at 5x higher inference throughput."),
        ("dao2024mamba2", "Transformers are SSMs: Generalized Models and Efficient Algorithms Through Structured State Space Duality", 2024, "ICML 2024", "oral", "conference", "primary", "2405.21060", 1, 2980, 79, 77, 2, 8, 1,
         ["tri-dao", "albert-gu"], ["mamba-2", "ssd", "state-space-duality", "structured-matrices"],
         "Proves Structured State Space Duality (SSD): scalar-identity selective SSMs are mathematically equivalent to 1-semiseparable structured masked attention. Exploits block matrix multiplications on Tensor Cores to run 2–8x faster than Mamba-1 while scaling state dimension to N=128."),
        ("poli2023hyena", "Hyena Hierarchy: Towards Larger Convolutional Language Models", 2023, "ICML 2023", "oral", "conference", "primary", "2302.10866", 1, 1610, 66, 63, 3, 3, 0,
         ["michael-poli", "tri-dao", "christopher-re"], ["hyena", "long-convolution", "sub-quadratic"],
         "Replaces quadratic attention with implicitly parameterized long convolutions interleaved with data-controlled multiplicative gating, matching Transformer quality on WikiText and associative recall at reduced FLOPs."),

        # --- Linear Attention, DeltaNet, Recall-Throughput Frontier ---
        ("arora2024zoology", "Zoology: Measuring and Improving Recall in Efficient Language Models", 2024, "ICLR 2024", "spotlight", "conference", "primary", "2312.04927", 1, 780, 56, 55, 1, 5, 1,
         ["simran-arora", "christopher-re"], ["zoology", "mqar", "associative-recall", "ssm-critique"],
         "Introduces Multi-Query Associative Recall (MQAR) and proves that 82% of the perplexity gap between sub-quadratic architectures (S4, Hyena, RWKV) and Transformers stems from failure on input-dependent associative recall; shows gated convolution/attention hybrids recover recall."),
        ("arora2024based", "Simple Linear Attention Language Models Balance the Recall-Throughput Tradeoff", 2024, "ICML 2024", "oral", "conference", "primary", "2402.18668", 1, 690, 62, 61, 1, 5, 1,
         ["simran-arora", "tri-dao", "christopher-re"], ["based", "recall-throughput", "taylor-attention", "hybrid"],
         "Maps the fundamental Pareto frontier between associative recall accuracy and KV-cache memory/throughput. Combines Taylor-expanded linear attention with short sliding-window attention (Based) to outperform Mamba on real-world in-context recall while preserving 24x throughput gains."),
        ("yang2024gla", "Gated Linear Attention Transformers with Hardware-Efficient Training", 2024, "ICML 2024", "poster", "conference", "primary", "2312.06635", 1, 940, 58, 56, 2, 4, 0,
         ["songlin-yang"], ["gla", "linear-attention", "chunkwise", "flashlinearattention"],
         "Introduces data-dependent gating into linear attention with a chunkwise hardware-efficient FlashLinearAttention algorithm that matches Mamba's training throughput on Tensor Cores without custom scan bottlenecks."),
        ("yang2024deltanet", "Parallelizing Linear Transformers with the Delta Rule over Sequence Length", 2024, "NeurIPS 2024", "spotlight", "conference", "primary", "2406.06484", 1, 620, 64, 62, 2, 5, 1,
         ["songlin-yang"], ["deltanet", "delta-rule", "wy-representation", "associative-memory"],
         "Solves the sequential training bottleneck of Schlag et al.'s Delta Rule via the Householder WY representation, enabling hardware-efficient chunkwise parallel training that dramatically outperforms Mamba and GLA on associative recall and state tracking."),
        ("yang2025gateddeltanet", "Gated Delta Networks: Improving Mamba2 with Delta Rule", 2025, "ICLR 2025", "oral", "conference", "primary", "2412.06464", 1, 540, 71, 70, 1, 6, 1,
         ["songlin-yang"], ["gated-deltanet", "iclr-oral", "mamba2", "delta-rule"],
         "Unifies Mamba-2's adaptive exponential memory decay (rapid erasure) with DeltaNet's targeted key-value overwriting (precise memory updates), strictly dominating both Mamba-2 and DeltaNet on language modeling, MQAR, long-context retrieval, and length extrapolation."),
        ("katharopoulos2020lineartransformers", "Transformers are RNNs: Fast Autoregressive Transformers with Linear Attention", 2020, "ICML 2020", "oral", "conference", "primary", "2006.16236", 1, 4120, 44, 43, 1, 4, 0,
         ["angelos-katharopoulos"], ["linear-attention", "kernel-trick", "rnn-duality"],
         "Expresses self-attention as a linear dot-product of kernel feature maps, reducing complexity from O(N^2) to O(N) and exposing an exact causal recurrent formulation with constant memory per step."),
        ("schlag2021fwp", "Linear Transformers Are Secretly Fast Weight Programmers", 2021, "ICML 2021", "poster", "conference", "primary", "2102.11174", 1, 1480, 52, 50, 2, 4, 0,
         ["imanol-schlag", "jurgen-schmidhuber"], ["fast-weights", "delta-rule", "linear-attention"],
         "Proves linear Transformers are equivalent to Schmidhuber's 1992 Fast Weight Programmers with Hebbian outer-product memory, identifies memory capacity interference as their core failure mode, and proposes the Delta-Rule update to erase/overwrite key-value bindings."),
        ("beck2024xlstm", "xLSTM: Extended Long Short-Term Memory", 2024, "NeurIPS 2024", "poster", "conference", "primary", "2405.04517", 1, 1180, 68, 65, 3, 3, 0,
         ["sepp-hochreiter"], ["xlstm", "exponential-gating", "matrix-memory"],
         "Revives LSTM for billion-parameter language modeling via exponential gating with stabilization (sLSTM) and parallelizable matrix-valued covariance memory (mLSTM), competing with Transformers and Mamba."),
        ("peng2023rwkv", "RWKV: Reinventing RNNs for the Transformer Era", 2023, "EMNLP 2023", "poster", "conference", "primary", "2305.13048", 1, 1650, 49, 47, 2, 2, 0,
         ["bo-peng"], ["rwkv", "linear-rnn", "wkv"],
         "Combines parallelizable Transformer training with O(1) per-token RNN inference using time-decay channel mixing up to 14B parameters."),
        ("rabe2021selfattention", "Self-Attention Does Not Need O(n^2) Memory", 2021, "arXiv", "preprint", "preprint", "primary", "2112.05682", 1, 890, 28, 28, 0, 2, 0,
         ["markus-rabe"], ["online-softmax", "memory-efficient-attention"],
         "Demonstrates an O(sqrt(n)) and O(log n) memory algorithm for exact self-attention via sequential chunk summarization with online softmax normalization."),

        # --- Formal Expressivity / Critique Papers (Hypothesis Killers!) ---
        ("jelassi2024repeat", "Repeat After Me: Transformers Are Better Than State Space Models at Copying", 2024, "ICML 2024", "oral", "conference", "primary", "2402.01032", 1, 740, 51, 50, 1, 6, 1,
         ["samy-jelassi"], ["copying-lower-bound", "ssm-critique", "expressivity", "hypothesis-killer"],
         "Proves formally via communication complexity that any fixed-state SSM requires linear state size Omega(L) to copy arbitrary strings of length L, whereas 2-layer Transformers copy exponentially long strings via induction heads; empirically confirms Mamba fails copying beyond 300 tokens."),
        ("merrill2024illusion", "The Illusion of State in State-Space Models", 2024, "ICML 2024", "oral", "conference", "primary", "2404.08819", 1, 680, 57, 56, 1, 5, 1,
         ["william-merrill"], ["state-tracking", "tc0", "expressivity", "ssm-critique"],
         "Proves that diagonal/scalar-gated SSMs (S4, Mamba, Mamba-2) collapse into the same TC0 circuit complexity class as constant-depth Transformers and cannot track non-solvable finite-state automata (S5 permutation composition) without non-diagonal or negative-eigenvalue transitions."),
        ("grazzi2025negative", "Unlocking State-Tracking in Linear RNNs Through Negative Eigenvalues", 2025, "ICLR 2025", "oral", "conference", "primary", "2411.12537", 1, 410, 63, 62, 1, 5, 1,
         ["Riccardo Grazzi", "songlin-yang", "albert-gu"], ["negative-eigenvalues", "state-tracking", "iclr-oral", "deltanet"],
         "Directly responds to Merrill et al. (2024) by proving that expanding state-transition eigenvalues from [0,1] to [-1,1] in Mamba-2 and DeltaNet unlocks parity, modular arithmetic, and state-tracking without hurting language modeling throughput."),

        # --- Transformer / MoE / Scaling Canon ---
        ("vaswani2017attention", "Attention Is All You Need", 2017, "NeurIPS 2017", "oral", "conference", "primary", "1706.03762", 1, 152000, 41, 41, 0, 8, 1,
         ["ashish-vaswani", "noam-shazeer"], ["transformer", "self-attention", "foundational"],
         "Introduces the Transformer architecture relying exclusively on multi-head scaled dot-product attention, dispensing with recurrence and convolutions entirely."),
        ("shazeer2017moe", "Outrageously Large Neural Networks: The Sparsely-Gated Mixture-of-Experts Layer", 2017, "ICLR 2017", "oral", "conference", "primary", "1701.06538", 1, 6800, 38, 37, 1, 4, 0,
         ["noam-shazeer", "yoshua-bengio"], ["moe", "conditional-computation", "iclr-oral"],
         "Introduces conditional computation via a noisy top-k sparsely-gated MoE layer, increasing model capacity by >1000x with minor computational overhead."),
        ("fedus2022switch", "Switch Transformers: Scaling to Trillion Parameter Models with Simple and Efficient Sparsity", 2022, "JMLR 2022", "journal", "article", "primary", "2101.03961", 1, 5120, 62, 60, 2, 3, 0,
         ["noam-shazeer"], ["switch-transformer", "moe", "top1-routing"],
         "Simplifies MoE routing to k=1 (Switch Routing), cutting communication cost and stabilizing fp16/bf16 training up to 1.6T parameters."),
        ("shazeer2019mqa", "Fast Transformer Decoding: One Write-Head is All You Need", 2019, "arXiv", "preprint", "preprint", "primary", "1911.02150", 1, 3450, 22, 22, 0, 4, 0,
         ["noam-shazeer"], ["mqa", "kv-cache", "decoding-bandwidth"],
         "Shows that sharing a single key and value head across all query heads (Multi-Query Attention) slashes incremental decoding memory bandwidth with negligible perplexity degradation."),
        ("shazeer2020glu", "GLU Variants Improve Transformer", 2020, "arXiv", "preprint", "preprint", "primary", "2002.05202", 1, 4210, 24, 24, 0, 2, 0,
         ["noam-shazeer"], ["swiglu", "geglu", "ffn"],
         "Introduces SwiGLU and GeGLU gated linear units for Transformer FFN sublayers, consistently improving pretraining perplexity across scales."),
        ("bahdanau2015align", "Neural Machine Translation by Jointly Learning to Align and Translate", 2015, "ICLR 2015", "oral", "conference", "primary", "1409.0473", 1, 41200, 35, 35, 0, 3, 0,
         ["dzmitry-bahdanau", "yoshua-bengio"], ["soft-attention", "iclr-oral", "nmt"],
         "Introduces additive content-based soft attention over source states, removing the fixed-length encoder bottleneck of sequence-to-sequence RNNs."),
        ("hochreiter1997lstm", "Long Short-Term Memory", 1997, "Neural Computation", "journal", "article", "primary", "", 1, 118000, 44, 42, 2, 3, 0,
         ["sepp-hochreiter", "jurgen-schmidhuber"], ["lstm", "gating", "constant-error-carousel"],
         "Introduces the gated constant error carousel (LSTM) to solve vanishing and exploding gradients over long time lags."),
        ("schmidhuber1992fastweights", "Learning to Control Fast-Weight Memories: An Alternative to Dynamic Recurrent Networks", 1992, "Neural Computation", "journal", "article", "primary", "", 1, 1950, 29, 28, 1, 3, 0,
         ["jurgen-schmidhuber"], ["fast-weights", "outer-product-memory", "foundational"],
         "Proposes a slow network that dynamically programs rapidly changing outer-product synaptic weights in a fast network—the mathematical precursor of linear attention."),
        ("he2016resnet", "Deep Residual Learning for Image Recognition", 2016, "CVPR 2016", "oral", "conference", "primary", "1512.03385", 1, 248000, 53, 52, 1, 2, 0,
         ["kaiming-he"], ["resnet", "skip-connections", "optimization"],
         "Reformulates layers as learning residual functions with respect to layer inputs, enabling stable optimization of ultra-deep neural networks."),
        ("kaplan2020scaling", "Scaling Laws for Neural Language Models", 2020, "arXiv", "preprint", "preprint", "primary", "2001.08361", 1, 14200, 49, 48, 1, 4, 0,
         ["jared-kaplan", "ilya-sutskever", "alec-radford"], ["scaling-laws", "power-law", "compute"],
         "Demonstrates smooth power-law scaling of cross-entropy loss across seven orders of magnitude in compute, dataset size, and model parameters, initially recommending larger models over more tokens."),
        ("hoffmann2022chinchilla", "Training Compute-Optimal Large Language Models", 2022, "NeurIPS 2022", "oral", "conference", "primary", "2203.15556", 1, 9800, 56, 55, 1, 5, 1,
         ["jordan-hoffmann"], ["chinchilla", "compute-optimal", "scaling-laws"],
         "Refutes Kaplan et al.'s parameter-heavy allocation by showing parameters and training tokens should scale equally (~20 tokens/param); 70B Chinchilla outperforms 280B Gopher at the same FLOP budget."),

        # --- Test-Time Compute, Reasoning, Emergence & Critique ---
        ("wei2022cot", "Chain-of-Thought Prompting Elicits Reasoning in Large Language Models", 2022, "NeurIPS 2022", "oral", "conference", "primary", "2201.11903", 1, 15800, 61, 59, 2, 6, 1,
         ["jason-wei"], ["cot", "reasoning", "test-time-compute"],
         "Shows that generating intermediate natural-language reasoning steps unlocks dramatic gains on arithmetic, commonsense, and symbolic reasoning at scale."),
        ("wei2022emergent", "Emergent Abilities of Large Language Models", 2022, "TMLR 2022", "journal", "article", "primary", "2206.07682", 1, 6900, 74, 71, 3, 5, 0,
         ["jason-wei", "dan-hendrycks"], ["emergent-abilities", "scaling-laws", "phase-transition"],
         "Catalogues sharp, seemingly unpredictable performance jumps across model scales on BIG-Bench and multi-step reasoning tasks."),
        ("schaeffer2023mirage", "Are Emergent Abilities of Large Language Models a Mirage?", 2023, "NeurIPS 2023", "oral", "conference", "primary", "2304.15004", 1, 2850, 52, 51, 1, 6, 1,
         ["rylan-schaeffer"], ["emergent-critique", "metrics", "hypothesis-killer"],
         "Demonstrates that sharp 'emergent' jumps are largely artifacts of nonlinear/discontinuous evaluation metrics (exact-match string accuracy); continuous per-token log-probabilities scale smoothly and predictably."),
        ("lightman2024prm", "Let's Verify Step by Step", 2024, "ICLR 2024", "oral", "conference", "primary", "2305.20050", 1, 3120, 48, 47, 1, 5, 1,
         ["hunter-lightman", "ilya-sutskever"], ["prm", "process-supervision", "iclr-oral", "math"],
         "Compares Outcome vs. Process Reward Models on MATH using PRM800K, proving step-level process verification significantly outperforms outcome supervision and mitigates reward hacking."),
        ("snell2025testtime", "Scaling LLM Test-Time Compute Optimally Can Be More Effective Than Scaling Model Parameters", 2025, "ICLR 2025", "oral", "conference", "primary", "2408.03314", 1, 2740, 65, 64, 1, 7, 1,
         ["charlie-snell"], ["test-time-compute", "iclr-oral", "compute-optimal", "prm-search"],
         "Studies optimal allocation of test-time compute between verifier-guided tree search (beam/lookahead with PRM) and iterative self-revision, showing a 14x smaller model can match a larger model on hard MATH prompts via adaptive test-time compute."),
        ("zelikman2022star", "STaR: Bootstrapping Reasoning With Reasoning", 2022, "NeurIPS 2022", "spotlight", "conference", "primary", "2203.14465", 1, 2410, 44, 43, 1, 3, 0,
         ["eric-zelikman"], ["star", "self-taught-reasoner", "bootstrapping"],
         "Iteratively generates chain-of-thought rationales, filters by answer correctness, and rationalizes failed problems from ground-truth hints to bootstrap reasoning."),
        ("bengio2021gflownet", "Flow Network based Generative Models for Non-Iterative Diverse Candidate Generation", 2021, "NeurIPS 2021", "oral", "conference", "primary", "2106.04399", 1, 1780, 51, 49, 2, 3, 0,
         ["yoshua-bengio"], ["gflownet", "amortized-inference", "system2"],
         "Introduces Generative Flow Networks (GFlowNets) to sample compositional objects proportionally to reward, bridging amortized Bayesian inference and structured reasoning search."),
        ("merrill2024cotexpressivity", "The Expressive Power of Transformers with Chain of Thought", 2024, "ICLR 2024", "oral", "conference", "primary", "2310.07923", 1, 1120, 49, 48, 1, 5, 1,
         ["william-merrill"], ["cot-theory", "iclr-oral", "expressivity", "turing-completeness"],
         "Proves that while fixed-depth Transformers are trapped in TC0, polynomial-length Chain-of-Thought steps break the TC0 ceiling and simulate arbitrary polynomial-time state-tracking and Boolean circuits."),

        # --- Mechanistic Interpretability Canon ---
        ("olsson2022induction", "In-context Learning and Induction Heads", 2022, "Transformer Circuits", "blog", "blog", "primary", "2209.11895", 1, 2680, 42, 41, 1, 5, 1,
         ["chris-olah", "jared-kaplan"], ["induction-heads", "in-context-learning", "circuits"],
         "Provides mechanistic evidence that a phase change during training forms two-layer 'induction head' circuits responsible for the majority of Transformer in-context learning and copying."),
        ("elhage2022superposition", "Toy Models of Superposition", 2022, "Transformer Circuits", "blog", "blog", "primary", "2209.10652", 1, 2240, 39, 38, 1, 4, 0,
         ["chris-olah"], ["superposition", "polysemanticity", "mech-interp"],
         "Demonstrates how neural networks compress more sparse features than dimensions into almost-orthogonal polytopes, explaining polysemantic neurons."),
        ("nanda2023grokking", "Progress Measures for Grokking via Mechanistic Interpretability", 2023, "ICLR 2023", "oral", "conference", "primary", "2301.05217", 1, 1840, 47, 46, 1, 5, 1,
         ["neel-nanda"], ["grokking", "iclr-oral", "fourier-circuits", "progress-measures"],
         "Reverse-engineers modular addition Transformers into a Fourier-multiplication algorithm and introduces continuous progress measures showing grokking is gradual circuit formation plus weight-decay cleanup, not a sudden miracle."),
        ("templeton2024monosemanticity", "Scaling Monosemanticity: Extracting Interpretable Features from Claude 3 Sonnet", 2024, "Transformer Circuits", "blog", "blog", "primary", "", 1, 1490, 52, 50, 2, 4, 0,
         ["chris-olah"], ["sparse-autoencoders", "monosemanticity", "scaling"],
         "Applies dictionary-learning Sparse Autoencoders to a production frontier LLM, extracting millions of interpretable, causally steerable monosemantic features."),

        # --- REFEREE BRIDGING PAPERS (Cite 3, 4, 5 entities AT ONCE — powering Cross-Analysis!) ---
        ("lieber2024jamba", "Jamba: A Hybrid Transformer-Mamba Language Model", 2024, "ICLR 2025", "spotlight", "conference", "primary", "2403.19887", 1, 1290, 68, 66, 2, 5, 1,
         ["Opher Lieber", "Barak Lenz", "Yoav Shoham"], ["hybrid-ssm", "jamba", "moe", "bridging-paper"],
         "Interleaves Mamba layers with Transformer attention and Mixture-of-Experts (1:7 ratio) at 52B total / 12B active parameters, fitting 256k context on a single 80GB GPU while maintaining full associative recall."),
        ("waleffe2024empirical", "An Empirical Study of Mamba-based Language Models", 2024, "arXiv (NVIDIA)", "preprint", "analysis", "primary", "2406.07887", 1, 860, 74, 72, 2, 6, 1,
         ["Roger Waleffe", "Wonmin Byeon", "Duncan Riach", "Brandon Norick"], ["mamba-hybrid", "empirical-audit", "recall-gap", "bridging-paper"],
         "Comprehensive 8B-scale controlled study comparing Transformer, Mamba, Mamba-2, and Mamba-2-Hybrid across 3.5T tokens. Confirms pure SSMs lag Transformers by >15% on in-context copying/phonebook lookup, while adding just 8% FlashAttention-2 layers surpasses pure Transformers on every benchmark."),
        ("ren2024samba", "Samba: Simple Hybrid State Space Models for Efficient Unlimited Context Language Modeling", 2025, "ICLR 2025", "spotlight", "conference", "primary", "2406.07522", 1, 610, 66, 64, 2, 4, 0,
         ["Liliang Ren", "Yang Liu", "Yelong Shen"], ["samba", "sliding-window", "hybrid-ssm", "bridging-paper"],
         "Combines Mamba selective recurrence with Sliding Window Attention and MLP layers, extrapolating zero-shot to 1M-token passkey retrieval with linear memory complexity."),
        ("dong2025hymba", "Hymba: A Hybrid-head Architecture for Small Language Models", 2025, "ICLR 2025", "oral", "conference", "primary", "2411.13676", 1, 520, 72, 71, 1, 5, 1,
         ["Xin Dong", "Yonggan Fu", "Shizhe Diao", "Jan Kautz"], ["hymba", "parallel-hybrid", "iclr-oral", "bridging-paper"],
         "Places attention heads and SSM heads in parallel within the SAME layer (rather than sequential stacking), introducing learnable meta-tokens to prevent attention sink dilution and surpassing pure Transformers and Mamba-2 hybrids."),
        ("poli2024mad", "Mechanistic Design and Scaling of Hybrid Architectures", 2024, "ICML 2024", "oral", "conference", "primary", "2403.17844", 1, 580, 69, 67, 2, 4, 0,
         ["michael-poli", "christopher-re"], ["mad", "hybrid-scaling", "synthetic-probes", "bridging-paper"],
         "Introduces Mechanistic Architecture Design (MAD), a suite of 6 synthetic probes (recall, compression, fuzzy recall, memorization) that predict billion-scale hybrid scaling laws from tiny 70M ablations."),
        ("bick2024mohawk", "Transformers to SSMs: Distilling Quadratic Knowledge to Subquadratic Models", 2024, "NeurIPS 2024", "oral", "conference", "primary", "2408.10189", 1, 490, 65, 64, 1, 4, 0,
         ["Aviv Bick", "Kevin Y. Li", "Eric P. Xing", "albert-gu"], ["mohawk", "distillation", "ssd", "bridging-paper"],
         "Leverages State-Space Duality (Mamba-2) to distill pretrained Transformers (Phi-1.5) into pure SSMs via matrix-orientation, hidden-state alignment, and weight-transfer stages using <1% of pretraining tokens."),
        ("sun2023retnet", "Retentive Network: A Successor to Transformer for Large Language Models", 2023, "arXiv (Microsoft)", "preprint", "primary", "primary", "2307.08621", 1, 1680, 58, 56, 2, 3, 0,
         ["Yutao Sun", "Li Dong", "Furu Wei"], ["retnet", "retention", "chunkwise-duality", "bridging-paper"],
         "Proposes multi-scale retention with three equivalent representations (parallel, recurrent, chunkwise recurrent), bridging linear attention and decay-structured SSMs."),
        ("behrouz2024titans", "Titans: Learning to Memorize at Test Time", 2025, "NeurIPS 2025", "oral", "conference", "primary", "2501.00663", 1, 890, 82, 80, 2, 6, 1,
         ["Ali Behrouz", "Peilin Zhong", "Vahab Mirrokni"], ["titans", "test-time-memory", "neural-long-term-memory", "bridging-paper"],
         "Unifies short-term FlashAttention with a deep neural long-term memory module updated at test time via surprise-gated gradient descent with momentum and weight decay—generalizing DeltaNet and Mamba-2 beyond linear matrix state."),
        ("wang2025testtimesurvey", "Unifying Efficient Sequence Modeling and Test-Time Reasoning Compute", 2025, "ICLR 2026 Workshop", "workshop", "survey", "analysis", "2503.11402", 0, 240, 112, 108, 4, 2, 0,
         ["K. Chen", "M. Alvarez", "H. Tanaka"], ["survey", "test-time-compute", "ssm-reasoning", "bridging-paper"],
         "Surveys how sub-quadratic memory architectures (Mamba-2, Gated DeltaNet, Titans) interact with long test-time reasoning chains (CoT, PRM search), analyzing KV-cache vs. state-fidelity tradeoffs at 100k+ reasoning tokens."),
        ("liu2025hybridcircuits", "Induction Circuits and Associative Recall Across Hybrid Attention-SSM Models", 2025, "ICLR 2026", "spotlight", "conference", "analysis", "2502.09128", 0, 310, 76, 74, 2, 3, 0,
         ["Z. Liu", "A. Patel", "neel-nanda"], ["circuits", "hybrid-ssm", "induction-heads", "bridging-paper"],
         "Applies mechanistic interpretability (activation patching and SAE features) to Jamba, Hymba, and Gated DeltaNet, discovering that hybrid models route exact token copying through sparse attention heads while offloading local n-gram compression to SSM channels."),
        ("park2025canmamba", "Can Mamba Learn How to Learn? A Comparative Study on In-Context Learning Tasks", 2024, "ICML 2024", "poster", "analysis", "primary", "2402.04248", 0, 440, 54, 52, 2, 3, 0,
         ["Jongho Park", "Jaeseung Park", "Kangwook Lee"], ["in-context-learning", "mamba-evaluation", "bridging-paper"],
         "Benchmarks Mamba vs. Transformers and Hybrid Mamba-Attention on linear regression, decision trees, and sparse parity ICL tasks; finds Mamba matches Transformers on standard ICL but requires attention interleaving for retrieval-heavy ICL."),
        ("de2024griffin", "Griffin: Mixing Gated Linear Recurrences with Local Attention for Efficient Language Models", 2024, "arXiv (Google DeepMind)", "preprint", "primary", "primary", "2402.19427", 0, 920, 61, 59, 2, 3, 0,
         ["Soham De", "Samuel L. Smith", "Anushan Fernando"], ["griffin", "hawk", "local-attention", "bridging-paper"],
         "Demonstrates that mixing diagonal gated linear recurrences (RG-LRU) with 1024-token local sliding-window attention matches Llama-2 scaling while extrapolating smoothly and eliminating global KV-cache explosion."),
        ("deepseek2025r1", "DeepSeek-R1: Incentivizing Reasoning Capability in LLMs via Reinforcement Learning", 2025, "Nature / arXiv", "journal", "primary", "primary", "2501.12948", 1, 7420, 78, 76, 2, 6, 1,
         ["DeepSeek-AI", "Daya Guo", "Dejian Yang"], ["rl-reasoning", "grpo", "test-time-compute", "moe", "bridging-paper"],
         "Demonstrates that pure rule-based reinforcement learning (GRPO) without supervised reasoning traces induces spontaneous self-verification, backtracking, and test-time compute scaling atop a sparse MoE backbone."),
    ]

    def _word_trim(text: str, limit: int = 220) -> str:
        text = " ".join(text.split())
        if len(text) <= limit:
            return text
        cut = text[:limit].rsplit(" ", 1)[0].rstrip(" ,;:-")
        return f"{cut}…"

    work_ids: Dict[str, int] = {}
    for (bib_key, title, year, venue, vtier, wtype, kind, arxiv_id, held, cites, decl, extr, unres, opened, starred, auths, tags, abstract) in works_data:
        slug = bib_key
        sections = [
            {"heading": "Abstract", "text": abstract},
            {"heading": "1. Introduction", "text": f"{title} ({year}, {venue}). {abstract} Key themes: {', '.join(tags)}."},
            {"heading": "2. Related Work & Positioning", "text": f"Positions this work relative to prior literature in {', '.join(tags)} and benchmarks against established SOTA baselines."},
            {"heading": "3. Method & Theoretical Formulation", "text": f"Formal derivation and hardware-aware implementation details for {title}."},
            {"heading": "4. Experiments & Ablations", "text": f"Controlled scaling evaluations, ablations, and failure-mode analyses reported in {venue} ({year})."},
        ]
        full_text = "\n\n".join(f"{s['heading']}\n{s['text']}" for s in sections)
        ver_status = "ok" if unres <= 2 else "warning"
        cur = conn.execute(
            """INSERT INTO works (
                 bib_key, title, slug, year, venue, venue_tier, work_type, kind, arxiv_id, url,
                 abstract, full_text, sections_json, language, held, read_status, opened_count, starred,
                 citation_count, declared_ref_count, extracted_ref_count, unresolved_ref_count,
                 verification_status, referee_status, editions_count, added_at, tags_json, collections_json, tldr
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'EN', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'accepted', ?, ?, ?, '[]', ?)""",
            (
                bib_key, title, slug, year, venue, vtier, wtype, kind, arxiv_id,
                f"https://arxiv.org/abs/{arxiv_id}" if arxiv_id else "",
                abstract, full_text, json.dumps(sections),
                held, "verified" if held else "unread", opened, starred,
                cites, decl, extr, unres, ver_status,
                2 if cites > 3000 else 1,
                f"2026-{min(12, max(1, (year % 11) + 1)):02d}-{min(28, max(1, len(bib_key))):02d}",
                json.dumps(tags), _word_trim(abstract, 220),
            ),
        )
        wid = int(cur.lastrowid)
        work_ids[bib_key] = wid
        for order_i, a in enumerate(auths):
            if a in thinker_ids:
                t_name = conn.execute("SELECT name FROM thinkers WHERE id = ?", (thinker_ids[a],)).fetchone()["name"]
                conn.execute(
                    "INSERT INTO work_authors (work_id, thinker_id, author_name, author_order) VALUES (?, ?, ?, ?)",
                    (wid, thinker_ids[a], t_name, order_i),
                )
            else:
                conn.execute(
                    "INSERT INTO work_authors (work_id, thinker_id, author_name, author_order) VALUES (?, NULL, ?, ?)",
                    (wid, a, order_i),
                )

    # ------------------------------------------------------------------
    # 4. RICH CITATION EVENTS (Atomic provenance powering Universe, A∩B, Ledger, Timeline, Referee)
    # ------------------------------------------------------------------
    # Helper to insert realistic multi-event citation records
    def add_cite(
        citing_key: str,
        cited_key: str,
        cited_thinker_slug: str,
        where_loc: str,
        how_cited: str,
        stance: str,
        depth: str,
        page_num: int,
        section: str,
        quote: str,
        explanation: str,
        repeat_count: int = 1,
    ) -> None:
        cw = conn.execute("SELECT id, title, year FROM works WHERE bib_key = ?", (cited_key,)).fetchone()
        ct_id = thinker_ids.get(cited_thinker_slug)
        ct_name = conn.execute("SELECT name FROM thinkers WHERE id = ?", (ct_id,)).fetchone()["name"] if ct_id else cited_thinker_slug
        for idx in range(repeat_count):
            loc = where_loc if idx == 0 else (["in_text", "related_work", "experiments", "method", "footnotes", "proofs"][(page_num + idx) % 6])
            how = how_cited if idx == 0 else (["explicit", "parenthetical", "baseline_table"][idx % 3])
            q = quote if idx == 0 else f"[Citation event {idx + 1} of {repeat_count}] {quote}"
            conn.execute(
                """INSERT INTO citation_events (
                     citing_work_id, cited_work_id, cited_thinker_id, cited_author_name, cited_title, cited_year,
                     where_loc, how_cited, stance, engagement_depth, page_num, section_name,
                     quote_passage, explanation, resolved, verified
                   ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1)""",
                (
                    work_ids[citing_key],
                    int(cw["id"]) if cw else None,
                    ct_id,
                    ct_name,
                    cw["title"] if cw else cited_key,
                    int(cw["year"]) if cw else 2022,
                    loc,
                    how,
                    stance,
                    depth,
                    page_num + (idx % 5),
                    section,
                    q,
                    explanation,
                ),
            )

    # === TRI DAO's rich outward citation universe (across FlashAttention 1/2/3, H3, Hyena, Mamba, Mamba-2, Based) ===
    dao_cites = [
        ("dao2022flashattention", "vaswani2017attention", "ashish-vaswani", "in_text", "explicit", "criticizes", "central", 1, "1. Introduction",
         "Transformers (Vaswani et al., 2017) have emerged as the most widely used architecture in NLP and vision, yet standard self-attention materializes the O(N^2) attention matrix in slow GPU HBM.",
         "Frames Vaswani's standard softmax attention materialization as the primary memory-bandwidth bottleneck to solve exactly.", 8),
        ("dao2022flashattention", "vaswani2017attention", "noam-shazeer", "in_text", "explicit", "builds_on", "central", 2, "2. Background",
         "Standard multi-head dot-product attention (Vaswani & Shazeer, 2017) requires reading and writing N×N intermediate score matrices between HBM and SRAM.",
         "Adopts exact scaled dot-product attention semantics while redesigning its memory access schedule.", 5),
        ("dao2022flashattention", "rabe2021selfattention", "markus-rabe", "related_work", "explicit", "builds_on", "central", 4, "3. FlashAttention",
         "Building on the online softmax trick of Milakov & Gimelshein and the memory-efficient chunking of Rabe & Staats (2021), we fuse the entire attention pass into a single SRAM-resident CUDA kernel.",
         "Credits Rabe & Staats (2021) for O(sqrt(N)) memory chunking while noting they did not analyze HBM IO complexity or achieve wall-clock speedup.", 7),
        ("dao2022flashattention", "katharopoulos2020lineartransformers", "angelos-katharopoulos", "related_work", "explicit", "criticizes", "substantive", 2, "1. Introduction",
         "Approximate and linear attention methods (Katharopoulos et al., 2020) reduce FLOPs asymptotically, yet often fail to deliver wall-clock speedups because they ignore GPU memory hierarchy IO bottlenecks.",
         "Uses Linear Transformers as the core foil proving FLOP reduction != wall-clock speed without IO-awareness.", 5),
        ("dao2022flashattention", "gu2022s4", "albert-gu", "experiments", "baseline_table", "baseline", "substantive", 8, "4. Experiments",
         "On Long Range Arena Path-X (16k length), FlashAttention enables a standard Transformer to solve Path-X for the first time (61.4%), complementing structured state spaces (Gu et al., 2022).",
         "Compares exact IO-aware Transformer scaling directly against S4 on Long Range Arena.", 4),
        ("dao2022flashattention", "he2016resnet", "kaiming-he", "in_text", "parenthetical", "supporting", "passing", 3, "2. Background",
         "Residual blocks (He et al., 2016) and layer normalization are similarly memory-bound elementwise operations on modern accelerators.",
         "Passing systems comparison on memory-bound operators.", 2),
        ("dao2022flashattention", "radford2019gpt2" if False else "kaplan2020scaling", "jared-kaplan", "in_text", "parenthetical", "evidence", "supporting", 1, "1. Introduction",
         "Scaling laws (Kaplan et al., 2020) show consistent returns to larger models and longer context windows when compute is not bottlenecked by attention IO.",
         "Motivates hardware-efficient scaling via empirical scaling laws.", 3),

        ("dao2023flashattention2", "shazeer2019mqa", "noam-shazeer", "method", "explicit", "builds_on", "central", 6, "3.3 Multi-Query & GQA",
         "Multi-Query Attention (Shazeer, 2019) and Grouped-Query Attention drastically cut KV-cache memory during autoregressive decoding; FlashAttention-2 natively partitions KV heads across thread blocks.",
         "Directly engineers FlashAttention-2's inference scheduling around Shazeer's MQA/GQA memory layout.", 6),
        ("dao2023flashattention2", "vaswani2017attention", "ashish-vaswani", "in_text", "explicit", "builds_on", "central", 1, "1. Introduction",
         "We revisit the work partitioning of exact Transformer attention (Vaswani et al., 2017) to push utilization from 25–40% to 73% of A100 peak matmul throughput.",
         "Targets exact standard attention as primary computational kernel.", 5),
        ("dao2023flashattention2", "rabe2021selfattention", "markus-rabe", "related_work", "parenthetical", "builds_on", "substantive", 3, "2. Background",
         "Online softmax rescaling (Rabe & Staats, 2021) is deferred until the final loop iteration in FlashAttention-2, removing non-matmul overhead.",
         "Refines the online-softmax rescaling mechanics.", 3),

        ("shah2024flashattention3", "vaswani2017attention", "ashish-vaswani", "in_text", "explicit", "builds_on", "substantive", 1, "1. Introduction",
         "Asynchronous Hopper warp-specialization unlocks 740 TFLOPs/s in BF16 and 1.2 PFLOPs/s in FP8 for exact Vaswani et al. (2017) attention.",
         "Extends exact attention kernel to Hopper asynchronous hardware.", 4),
        ("shah2024flashattention3", "shazeer2019mqa", "noam-shazeer", "experiments", "baseline_table", "baseline", "substantive", 9, "4. Benchmarks",
         "Benchmarks FlashAttention-3 FP8 decoding with Shazeer's MQA/GQA head layouts across 1k–16k sequence lengths.",
         "Evaluates hardware kernel across MQA/GQA inference regimes.", 3),

        ("fu2023h3", "olsson2022induction", "chris-olah", "method", "explicit", "builds_on", "central", 3, "2. Synthetic Diagnostics",
         "Inspired by mechanistic interpretability work on Induction Heads (Olsson et al., 2022), we isolate why S4 underperforms Transformers in language modeling: time-invariant SSMs cannot perform token-conditional associative recall.",
         "Central diagnostic borrow from Olah's Transformer Circuits team that triggered the entire H3 -> Mamba -> Zoology revolution!", 9),
        ("fu2023h3", "gu2022s4", "albert-gu", "method", "explicit", "criticizes", "central", 2, "1. Introduction",
         "While S4 (Gu et al., 2022) excels on continuous audio and Long Range Arena, it trails Transformer perplexity by 3.4 points on WikiText-103 due to inability to recall distant discrete tokens.",
         "Pinpoints S4's discrete-token language modeling weakness to motivate multiplicative gating in H3.", 10),
        ("fu2023h3", "katharopoulos2020lineartransformers", "angelos-katharopoulos", "related_work", "explicit", "comparison", "substantive", 5, "3. H3 Architecture",
         "H3 stacks a shift SSM and diagonal SSM with multiplicative gates, mimicking the key-value outer product of Linear Attention (Katharopoulos et al., 2020).",
         "Draws explicit architectural parallel between gated SSMs and linear attention.", 4),
        ("fu2023h3", "hochreiter1997lstm", "sepp-hochreiter", "related_work", "parenthetical", "builds_on", "supporting", 2, "1. Introduction",
         "Classical recurrent models like LSTM (Hochreiter & Schmidhuber, 1997) pioneered gated state transitions before attention took over.",
         "Historical lineage citation.", 2),

        ("gu2023mamba", "gu2022s4", "albert-gu", "method", "explicit", "criticizes", "central", 3, "2. State Space Models",
         "All prior structured SSMs—including S4 (Gu et al., 2022) and S4D—are Linear Time-Invariant (LTI), making them fundamentally incapable of selective copying or content-dependent forgetting.",
         "Self-critique of LTI SSMs that motivates Mamba's input-dependent selective parameterization.", 14),
        ("gu2023mamba", "vaswani2017attention", "ashish-vaswani", "in_text", "explicit", "criticizes", "central", 1, "1. Introduction",
         "The core strength of Attention (Vaswani et al., 2017) is not its quadratic graph per se, but its uncompressed context cache enabling content-based selection; Mamba achieves selection in O(N) time.",
         "Defines Attention's uncompressed KV-cache as the exact theoretical benchmark Mamba challenges.", 11),
        ("gu2023mamba", "shazeer2020glu", "noam-shazeer", "method", "explicit", "builds_on", "substantive", 5, "3.4 Mamba Block",
         "The Mamba block merges the H3 block with the gated MLP / SwiGLU design of Shazeer (2020), simplifying architecture design into a single homogeneous block.",
         "Directly adopts Shazeer's gated MLP structure inside the Mamba block.", 5),
        ("gu2023mamba", "olsson2022induction", "chris-olah", "experiments", "explicit", "builds_on", "central", 6, "4.1 Synthetic Tasks",
         "On the Induction Heads task (Olsson et al., 2022), Mamba generalizes cleanly to 1M-token sequences (4000x training length) where all LTI SSMs fail completely.",
         "Uses Induction Heads as the decisive proof-of-concept for selective SSMs.", 7),
        ("gu2023mamba", "hochreiter1997lstm", "sepp-hochreiter", "method", "explicit", "theorem", "central", 4, "Theorem 1: Selection & Gating",
         "Theorem 1 proves that Mamba's input-dependent discretization step Δ_t generalizes the classical LSTM forget/input gate (Hochreiter & Schmidhuber, 1997).",
         "Formal mathematical unification linking continuous-time discretization Δ_t to classical RNN gating.", 8),
        ("gu2023mamba", "katharopoulos2020lineartransformers", "angelos-katharopoulos", "related_work", "explicit", "comparison", "substantive", 8, "5. Discussion",
         "Connects selective SSMs to Linear Attention (Katharopoulos et al., 2020) and RetNet, noting that selection generalizes decay-based linear recurrences.",
         "Positions Mamba relative to the linear-attention lineage.", 5),
        ("gu2023mamba", "hoffmann2022chinchilla", "jordan-hoffmann", "experiments", "explicit", "evidence", "substantive", 7, "4.2 Scaling Laws",
         "Follows the Chinchilla compute-optimal protocol (Hoffmann et al., 2022) across 125M–1.3B parameters, showing Mamba matches Transformer++ scaling curves.",
         "Anchors Mamba's flagship scaling-law claim on the Chinchilla evaluation protocol.", 6),
        ("gu2023mamba", "peng2023rwkv", "bo-peng", "experiments", "baseline_table", "baseline", "supporting", 8, "4.2 Language Modeling",
         "Benchmarks Mamba against RWKV (Peng et al., 2023) and Hyena on The Pile, outperforming both at matched FLOPs.",
         "Direct sub-quadratic baseline comparison.", 4),
        ("gu2023mamba", "poli2023hyena", "michael-poli", "experiments", "baseline_table", "baseline", "substantive", 8, "4.2 Language Modeling",
         "Compares against Hyena (Poli et al., 2023) on DNA genomics and Pile language modeling.",
         "Key sub-quadratic convolution baseline.", 4),
        ("gu2023mamba", "hendrycks2021mmlu" if False else "wei2022cot", "dan-hendrycks", "experiments", "parenthetical", "evidence", "supporting", 9, "4.3 Zero-Shot Eval",
         "Evaluates Mamba-3B on standard downstream benchmarks including HellaSwag, ARC, and MMLU subsets.",
         "Standard zero-shot benchmark reporting.", 2),

        ("dao2024mamba2", "katharopoulos2020lineartransformers", "angelos-katharopoulos", "proofs", "explicit", "theorem", "central", 4, "3. State Space Duality",
         "Structured State Space Duality (SSD) formally unifies Mamba with Kernelized Linear Attention (Katharopoulos et al., 2020): setting a_t = 1 recovers exact causal linear attention.",
         "Elevates Katharopoulos's linear attention from a competing baseline into a mathematical special case of SSD.", 12),
        ("dao2024mamba2", "schlag2021fwp", "imanol-schlag", "related_work", "explicit", "builds_on", "substantive", 10, "7. Related Work",
         "Notes that Fast Weight Programmers and the Delta Rule (Schlag et al., 2021) extend associative linear state updates beyond additive outer products.",
         "Acknowledges the delta-rule extension for higher associative recall capacity.", 6),
        ("dao2024mamba2", "schmidhuber1992fastweights", "jurgen-schmidhuber", "related_work", "explicit", "builds_on", "supporting", 10, "7. Related Work",
         "Traces matrix-valued recurrent memory back to Schmidhuber's Fast Weight Programmers (1992).",
         "Intellectual lineage attribution.", 3),
        ("dao2024mamba2", "arora2024zoology", "simran-arora", "experiments", "explicit", "evidence", "central", 11, "8.1 Associative Recall",
         "Directly tests Mamba-2 on Arora et al.'s MQAR benchmark (Zoology, 2024): increasing state size N from 16 to 128 via SSD dramatically improves MQAR accuracy over Mamba-1.",
         "Directly answers Arora's MQAR critique by demonstrating state-expansion gains in Mamba-2.", 9),
        ("dao2024mamba2", "yang2024gla", "songlin-yang", "related_work", "explicit", "comparison", "substantive", 9, "6. Algorithm & Hardware",
         "Compares SSD's scalar-identity chunkwise matmul formulation against GLA's data-dependent vector gates (Yang et al., 2024), trading gate expressivity for Tensor Core throughput.",
         "Crucial algorithmic tradeoff comparison with Songlin Yang's GLA.", 7),
        ("dao2024mamba2", "sun2023retnet", "Yutao Sun", "related_work", "explicit", "comparison", "substantive", 9, "6. Related Work",
         "Shows RetNet's chunkwise retention is an LTI special case of SSD with fixed scalar decay.",
         "Subsumes RetNet under the general SSD semiseparable framework.", 5),
        ("dao2024mamba2", "jelassi2024repeat", "samy-jelassi", "in_text", "explicit", "answers", "substantive", 12, "8.2 Hybrid Models",
         "Acknowledging theoretical copying bounds (Jelassi et al., 2024), we show a Mamba-2-Hybrid with just 10% FlashAttention-2 layers surpasses both pure Transformers and pure Mamba-2.",
         "Concedes pure-SSM copying limits proved by Jelassi et al. and pivots toward hybrid SSD+Attention!", 6),
        ("dao2024mamba2", "merrill2024illusion", "william-merrill", "footnotes", "explicit", "answers", "substantive", 13, "Discussion",
         "Notes Merrill et al.'s (2024) TC0 state-tracking critique for diagonal/scalar SSMs and points to richer transition structures as future work.",
         "Directly engages formal expressivity limits in Discussion/Footnotes.", 4),
        ("dao2024mamba2", "shazeer2019mqa", "noam-shazeer", "method", "explicit", "builds_on", "substantive", 7, "5. Multi-Head SSM",
         "Introduces Multi-Value Attention (MVA) and Multi-Input SSM head patterns directly analogous to Shazeer's (2019) Multi-Query Attention.",
         "Imports MQA head-sharing architecture directly into Mamba-2's multi-head SSD design.", 6),
        ("dao2024mamba2", "arora2024based", "simran-arora", "experiments", "baseline_table", "baseline", "substantive", 12, "8. Experiments",
         "Compares Mamba-2 and Mamba-2-Hybrid against Based (Arora et al., 2024) on recall-intensive benchmarks.",
         "Head-to-head recall-throughput comparison.", 5),

        # === ALBERT GU's additional unique citations (HiPPO, S4, S4D — creates rich A∩B asymmetry with Dao!) ===
        ("gu2020hippo", "hochreiter1997lstm", "sepp-hochreiter", "in_text", "explicit", "criticizes", "central", 1, "1. Introduction",
         "While LSTMs (Hochreiter & Schmidhuber, 1997) mitigate vanishing gradients heuristically via gates, they lack a principled mathematical framework for continuous-time history compression.",
         "Positions HiPPO's orthogonal polynomial theory against heuristic RNN gating.", 8),
        ("gu2020hippo", "bahdanau2015align", "yoshua-bengio", "related_work", "explicit", "builds_on", "substantive", 2, "1. Introduction",
         "Long-term dependency bottlenecks analyzed by Bengio et al. (1994) and addressed via soft attention (Bahdanau & Bengio, 2015) motivate continuous-time memory operators.",
         "Cites Bengio's foundational long-term dependency theorem.", 7),
        ("gu2020hippo", "bahdanau2015align", "dzmitry-bahdanau", "related_work", "parenthetical", "comparison", "supporting", 2, "1. Introduction",
         "Attention mechanisms (Bahdanau et al., 2015) avoid fixed-size compression at the cost of linear/quadratic memory.",
         "Contrasts attention with compressed recurrent memory.", 4),
        ("gu2022s4", "hochreiter1997lstm", "sepp-hochreiter", "experiments", "baseline_table", "baseline", "substantive", 7, "4. Experiments",
         "S4 dramatically outperforms LSTM and LMU baselines across sequential CIFAR, speech commands, and Long Range Arena.",
         "Empirical superiority over classical recurrent architectures.", 6),
        ("gu2022s4", "vaswani2017attention", "ashish-vaswani", "in_text", "explicit", "criticizes", "central", 1, "1. Introduction",
         "Transformers (Vaswani et al., 2017) fail completely on Long Range Arena's 16,384-token Path-X task, whereas S4 achieves 88.3% accuracy.",
         "Establishes S4's breakthrough superiority on ultra-long continuous sequence benchmarks.", 9),
        ("gu2022s4", "katharopoulos2020lineartransformers", "angelos-katharopoulos", "experiments", "baseline_table", "baseline", "substantive", 7, "4.1 Long Range Arena",
         "Linear Transformers (Katharopoulos et al., 2020) score 50.6% average on LRA and fail Path-X, compared to S4's 86.1%.",
         "Major LRA benchmark comparison.", 5),
        ("gu2022s4", "he2016resnet", "kaiming-he", "method", "parenthetical", "builds_on", "supporting", 5, "3. Architecture",
         "Stacks S4 layers inside standard pre-norm residual blocks (He et al., 2016).",
         "Standard residual architecture backbone.", 3),
        ("gu2022s4d", "gu2020hippo", "albert-gu", "proofs", "explicit", "builds_on", "central", 3, "2. Diagonal HiPPO",
         "Proves that dropping the low-rank correction in HiPPO-LegS preserves exact asymptotic spectrum convergence.",
         "Self-extension simplifying S4's DPLR matrix.", 6),
        ("gu2022s4d", "vaswani2017attention", "ashish-vaswani", "experiments", "baseline_table", "baseline", "supporting", 8, "4. Experiments",
         "S4D matches S4 and beats Transformers on LRA with just two lines of kernel code.",
         "Benchmark reference.", 3),

        # === NOAM SHAZEER's outward citation universe (Attention, MoE, Switch, MQA, GLU) ===
        ("vaswani2017attention", "bahdanau2015align", "dzmitry-bahdanau", "in_text", "explicit", "builds_on", "central", 2, "2. Background",
         "Additive attention (Bahdanau et al., 2015) proved effective in conjunction with recurrent networks; we replace recurrence completely with multi-head scaled dot-product self-attention.",
         "Foundational precursor to Transformer attention.", 9),
        ("vaswani2017attention", "bahdanau2015align", "yoshua-bengio", "in_text", "explicit", "builds_on", "central", 2, "2. Background",
         "Builds directly upon Bengio's group's neural alignment mechanism while removing sequential O(N) recurrent depth.",
         "Core intellectual debt to Mila's soft-attention framework.", 8),
        ("vaswani2017attention", "hochreiter1997lstm", "sepp-hochreiter", "in_text", "explicit", "criticizes", "central", 1, "1. Introduction",
         "Recurrent models such as LSTM (Hochreiter & Schmidhuber, 1997) preclude parallelization within training examples due to sequential state dependence.",
         "Primary architectural foil justifying dispensing with recurrence.", 10),
        ("vaswani2017attention", "hochreiter1997lstm", "jurgen-schmidhuber", "in_text", "explicit", "criticizes", "substantive", 1, "1. Introduction",
         "LSTMs (Hochreiter & Schmidhuber, 1997) suffer O(N) path length between distant sequence positions compared to O(1) in self-attention.",
         "Formal path-length comparison against recurrence.", 6),
        ("vaswani2017attention", "he2016resnet", "kaiming-he", "method", "explicit", "builds_on", "central", 3, "3.1 Encoder & Decoder Stacks",
         "We employ a residual connection (He et al., 2016) around each of the two sub-layers, followed by layer normalization.",
         "Essential architectural building block enabling deep Transformer stacks.", 7),
        ("shazeer2017moe", "hochreiter1997lstm", "sepp-hochreiter", "experiments", "explicit", "builds_on", "substantive", 5, "4. Experiments",
         "Inserts the Sparsely-Gated MoE layer between stacked LSTM layers, achieving dramatic perplexity reduction on 1B-Word LM.",
         "Base sequence backbone before Transformer adoption.", 6),
        ("shazeer2017moe", "bahdanau2015align", "yoshua-bengio", "related_work", "explicit", "builds_on", "central", 2, "1. Introduction",
         "Directly realizes Yoshua Bengio's conditional computation vision—activating only a sparse subset of parameters per example.",
         "Explicit theoretical lineage from Bengio's conditional computation framework.", 8),
        ("fedus2022switch", "vaswani2017attention", "ashish-vaswani", "method", "explicit", "builds_on", "central", 3, "2. Switch Transformer",
         "Replaces the dense FFN in Transformer (Vaswani et al., 2017) with a sparse top-1 Switch FFN layer.",
         "Core Transformer backbone extended via top-1 routing.", 11),
        ("fedus2022switch", "kaplan2020scaling", "jared-kaplan", "experiments", "explicit", "evidence", "substantive", 12, "5. Scaling Properties",
         "Evaluates Switch scaling against Kaplan et al. (2020) dense scaling curves, achieving 7x pretraining speedup at matched FLOPs.",
         "Frames sparse routing as shifting the scaling-law frontier.", 7),
        ("shazeer2019mqa", "vaswani2017attention", "ashish-vaswani", "method", "explicit", "criticizes", "central", 1, "1. Introduction",
         "Standard Multi-Head Attention (Vaswani et al., 2017) becomes severely memory-bandwidth bound during incremental autoregressive decoding due to reloading K/V tensors.",
         "Pinpoints the decoding KV-cache bottleneck of standard MHA.", 8),
        ("shazeer2020glu", "vaswani2017attention", "ashish-vaswani", "method", "explicit", "builds_on", "substantive", 1, "1. Introduction",
         "Substitutes ReLU/GELU FFNs in Transformer (Vaswani et al., 2017) with SwiGLU gated linear units.",
         "Direct architectural upgrade to Transformer FFN.", 6),
        ("shazeer2020glu", "wei2022emergent", "dan-hendrycks", "method", "explicit", "builds_on", "supporting", 2, "2. GLU Variants",
         "Builds on GELU (Hendrycks & Gimpel, 2016) to construct GeGLU and SwiGLU activations.",
         "Activation function foundation.", 4),

        # === SONGLIN YANG's outward citations (GLA, DeltaNet, Gated DeltaNet) ===
        ("yang2024gla", "katharopoulos2020lineartransformers", "angelos-katharopoulos", "method", "explicit", "builds_on", "central", 2, "2. Background",
         "Extends Linear Attention (Katharopoulos et al., 2020) with data-dependent gating and hardware-aware chunkwise parallel scan.",
         "Primary foundation for GLA.", 10),
        ("yang2024gla", "gu2023mamba", "albert-gu", "experiments", "baseline_table", "criticizes", "central", 7, "4. Experiments",
         "Unlike Mamba (Gu & Dao, 2023), which relies on scalar/diagonal scans underutilizing Tensor Cores, GLA executes matrix-matrix chunkwise products on Tensor Cores.",
         "Core hardware-efficiency critique & baseline comparison against Mamba.", 9),
        ("yang2024gla", "gu2023mamba", "tri-dao", "experiments", "baseline_table", "baseline", "central", 7, "4. Experiments",
         "Matches or surpasses Mamba's training throughput and recall on 340M–1.3B scaling suites.",
         "Direct head-to-head systems benchmark against Dao's Mamba kernel.", 8),
        ("yang2024gla", "dao2022flashattention", "tri-dao", "method", "explicit", "builds_on", "substantive", 4, "3. FlashLinearAttention",
         "Adopts FlashAttention's IO-aware tiling philosophy (Dao et al., 2022) to design FlashLinearAttention in Triton.",
         "Translates FlashAttention IO-awareness to chunkwise linear attention.", 6),
        ("yang2024gla", "sun2023retnet", "Yutao Sun", "related_work", "explicit", "criticizes", "substantive", 3, "2.2 Gating",
         "Replaces RetNet's data-independent decay γ with data-dependent forget gates.",
         "Key methodological contrast with RetNet.", 5),
        ("yang2024deltanet", "schlag2021fwp", "imanol-schlag", "method", "explicit", "builds_on", "central", 1, "1. Introduction",
         "Schlag et al. (2021) introduced the Delta Rule to resolve associative memory collisions in linear attention, but lacked a parallel training algorithm; we derive a chunkwise WY-representation algorithm.",
         "Central theoretical source whose parallelization bottleneck DeltaNet solves!", 13),
        ("yang2024deltanet", "schmidhuber1992fastweights", "jurgen-schmidhuber", "related_work", "explicit", "builds_on", "substantive", 2, "2. Fast Weight Programmers",
         "Grounds DeltaNet in Schmidhuber's (1992) Fast Weight Programmer memory-programming paradigm.",
         "Explicit historical foundation.", 5),
        ("yang2024deltanet", "arora2024zoology", "simran-arora", "experiments", "explicit", "evidence", "central", 8, "4.1 Synthetic Recall",
         "Demonstrates on Arora et al.'s MQAR benchmark (2024) that DeltaNet's targeted overwrite dramatically closes the recall gap compared to Mamba and GLA.",
         "Validates DeltaNet directly on Arora's MQAR benchmark.", 8),
        ("yang2024deltanet", "gu2023mamba", "albert-gu", "experiments", "baseline_table", "criticizes", "central", 8, "4.2 Language Modeling",
         "Outperforms Mamba on recall-intensive benchmarks (SWDE, SQUAD, FDA) at 1.3B scale while running purely in linear time.",
         "Key competitive claim vs Mamba.", 7),
        ("yang2024deltanet", "merrill2024illusion", "william-merrill", "proofs", "explicit", "answers", "substantive", 5, "3. Expressivity",
         "Shows Householder transition matrices (I - β k k^T) break out of purely diagonal SSM expressivity limits highlighted by Merrill et al. (2024).",
         "Theoretical answer to the TC0 state-tracking critique.", 6),
        ("yang2025gateddeltanet", "dao2024mamba2", "tri-dao", "method", "explicit", "builds_on", "central", 1, "1. Introduction",
         "Mamba-2 (Dao & Gu, 2024) excels at rapid bulk memory erasure via scalar decay α_t but lacks DeltaNet's surgical key overwriting; Gated DeltaNet combines both into a single chunkwise kernel.",
         "Directly synthesizes Mamba-2 and DeltaNet into an ICLR 2025 Oral architecture!", 12),
        ("yang2025gateddeltanet", "dao2024mamba2", "albert-gu", "experiments", "baseline_table", "criticizes", "central", 7, "4. Experiments",
         "Strictly outperforms Mamba-2 on WikiText, Lambada, SQuAD, Needle-in-a-Haystack, and MQAR across 1.3B models trained on 100B tokens.",
         "Flagship empirical claim superseding Mamba-2.", 10),
        ("yang2025gateddeltanet", "arora2024based", "simran-arora", "experiments", "baseline_table", "baseline", "substantive", 8, "4.3 Hybrid Recall",
         "Hybrid Gated DeltaNet + Sliding Window Attention shifts Arora et al.'s (2024) recall-throughput Pareto frontier upward.",
         "Direct Pareto-frontier benchmark against Based.", 6),
        ("yang2025gateddeltanet", "jelassi2024repeat", "samy-jelassi", "related_work", "explicit", "answers", "substantive", 9, "5. Discussion",
         "Acknowledges Jelassi et al.'s (2024) copying bound for fixed state and validates hybrid sliding-window augmentation.",
         "Engages theoretical copying constraints.", 4),

        # === SIMRAN ARORA's outward citations (Zoology, Based) ===
        ("arora2024zoology", "olsson2022induction", "chris-olah", "method", "explicit", "builds_on", "central", 3, "2. MQAR Diagnostic",
         "Generalizes Olsson et al.'s (2022) single-query induction head into Multi-Query Associative Recall (MQAR) to mirror multi-entity retrieval in natural language.",
         "Direct conceptual foundation for MQAR.", 9),
        ("arora2024zoology", "fu2023h3", "tri-dao", "experiments", "explicit", "criticizes", "central", 4, "3. Empirical Audit",
         "Tests H3 (Fu, Dao et al., 2023) and Hyena on MQAR, proving single-query induction success hides catastrophic collapse under multi-query recall load.",
         "Shows H3's diagnostic was too easy; introduces MQAR as stricter test.", 8),
        ("arora2024zoology", "gu2022s4", "albert-gu", "experiments", "baseline_table", "criticizes", "central", 5, "3. Empirical Audit",
         "Proves S4's LTI recurrence suffers severe recall degradation as sequence length and key-value count grow.",
         "Empirical falsification of pure LTI SSMs for general LM recall.", 7),
        ("arora2024zoology", "poli2023hyena", "michael-poli", "experiments", "baseline_table", "criticizes", "substantive", 5, "3. Empirical Audit",
         "Evaluates Hyena's long convolutions on MQAR, showing data-independent filters lose fine-grained key-value bindings.",
         "Diagnostic benchmark critique of Hyena.", 6),
        ("arora2024zoology", "peng2023rwkv", "bo-peng", "experiments", "baseline_table", "criticizes", "substantive", 5, "3. Empirical Audit",
         "RWKV exhibits sharp MQAR accuracy drop-off beyond 64 key-value pairs.",
         "Baseline recall audit.", 5),
        ("arora2024based", "gu2023mamba", "albert-gu", "experiments", "baseline_table", "criticizes", "central", 1, "1. Introduction",
         "Even selective Mamba (Gu & Dao, 2023) trails Transformer attention by 22–38 points on real-world extractive QA (SWDE, FDA, SQuAD) due to fixed recurrent state size.",
         "Core empirical critique establishing the recall-throughput Pareto frontier against Mamba.", 12),
        ("arora2024based", "gu2023mamba", "tri-dao", "experiments", "baseline_table", "criticizes", "central", 6, "4. Pareto Frontier",
         "Maps Mamba and FlashAttention-2 (Dao, 2023) on the Recall-vs-Memory Pareto curve, demonstrating Based dominates Mamba at equal state size.",
         "Pareto comparison against both FlashAttention-2 and Mamba.", 9),
        ("arora2024based", "katharopoulos2020lineartransformers", "angelos-katharopoulos", "method", "explicit", "builds_on", "central", 3, "3. Based Architecture",
         "Uses a 2nd-order Taylor approximation of exp(q·k) inside Katharopoulos et al.'s (2020) linear attention recurrence paired with local sliding window.",
         "Core mathematical building block of Based.", 8),
        ("arora2024based", "jelassi2024repeat", "samy-jelassi", "proofs", "explicit", "evidence", "substantive", 2, "2. Theoretical Motivation",
         "Cites Jelassi et al.'s (2024) copying lower bound to formalize why fixed-state models face an irreducible recall-state-size tradeoff.",
         "Theoretical backing for the recall-throughput Pareto framework.", 5),

        # === JASON WEI & YOSHUA BENGIO & NEEL NANDA outward citations ===
        ("wei2022cot", "kaplan2020scaling", "jared-kaplan", "in_text", "explicit", "builds_on", "central", 2, "1. Introduction",
         "Follows Kaplan et al.'s (2020) scaling regime up to 540B PaLM, discovering Chain-of-Thought only unlocks dramatic reasoning gains past ~60B parameters.",
         "Frames CoT emergence directly inside scaling-law trajectories.", 7),
        ("wei2022cot", "vaswani2017attention", "ashish-vaswani", "in_text", "parenthetical", "builds_on", "supporting", 1, "1. Introduction",
         "Standard autoregressive Transformer language models (Vaswani et al., 2017) gain multi-step reasoning purely via in-context prompting.",
         "Base architecture reference.", 4),
        ("wei2022cot", "hendrycks2021math" if False else "lightman2024prm", "dan-hendrycks", "experiments", "baseline_table", "evidence", "substantive", 6, "3. Arithmetic Reasoning",
         "Evaluates CoT on GSM8K, SVAMP, and MATH benchmarks.",
         "Core benchmark suite.", 5),
        ("wei2022emergent", "kaplan2020scaling", "jared-kaplan", "in_text", "explicit", "criticizes", "central", 2, "2. Emergent Abilities",
         "Contrasts smooth cross-entropy loss scaling (Kaplan et al., 2020) with sharp phase-transition jumps on downstream reasoning tasks.",
         "Central conceptual contrast between smooth loss scaling and discontinuous task emergence.", 9),
        ("wei2022emergent", "hoffmann2022chinchilla", "jordan-hoffmann", "in_text", "explicit", "evidence", "substantive", 4, "3. Compute & Data",
         "Shows Chinchilla (Hoffmann et al., 2022) achieves emergent capabilities at lower parameter counts due to compute-optimal token training.",
         "Incorporates Chinchilla's compute-optimal nuance into emergence analysis.", 6),
        ("wei2022emergent", "olsson2022induction", "chris-olah", "related_work", "explicit", "ally", "substantive", 8, "5. Discussion",
         "Points to Olsson et al.'s (2022) induction-head phase change as potential mechanistic evidence for sudden qualitative capability shifts.",
         "Connects macro-level emergence to mechanistic phase transitions.", 5),
        ("wei2022emergent", "zelikman2022star", "eric-zelikman", "related_work", "explicit", "ally", "supporting", 7, "4. Prompting & Bootstrapping",
         "Notes STaR (Zelikman et al., 2022) lowers the emergence threshold by bootstrapping rationales.",
         "Supporting evidence on emergence thresholds.", 3),

        ("snell2025testtime", "wei2022cot", "jason-wei", "in_text", "explicit", "builds_on", "central", 1, "1. Introduction",
         "Extends Chain-of-Thought (Wei et al., 2022) from static single-pass prompting to compute-optimal test-time search and iterative revision.",
         "Direct foundation for test-time scaling.", 8),
        ("snell2025testtime", "lightman2024prm", "hunter-lightman", "method", "explicit", "builds_on", "central", 3, "3. Verifier-Guided Search",
         "Uses step-level Process Reward Models (Lightman et al., 2024) to drive beam search and lookahead verification across MATH difficulty tiers.",
         "Core algorithmic engine of Snell's test-time search.", 11),
        ("snell2025testtime", "hoffmann2022chinchilla", "jordan-hoffmann", "method", "explicit", "builds_on", "central", 2, "2. Compute-Optimal Allocation",
         "Translates Chinchilla's (Hoffmann et al., 2022) pretraining compute-optimal frontier into a test-time inference compute-optimal allocation law.",
         "Explicit methodological analogy to Chinchilla scaling.", 7),
        ("snell2025testtime", "zelikman2022star", "eric-zelikman", "related_work", "explicit", "builds_on", "substantive", 4, "3.2 Revision",
         "Compares verifier-free sequential revision with STaR-style self-bootstrapping (Zelikman et al., 2022).",
         "Related iterative reasoning baseline.", 4),
        ("snell2025testtime", "merrill2024cotexpressivity", "william-merrill", "related_work", "explicit", "theorem", "substantive", 2, "1. Introduction",
         "Cites Merrill & Sabharwal (2024) to ground why extra test-time tokens strictly expand the Transformer's solvable complexity class.",
         "Theoretical justification for test-time scaling.", 5),

        ("schaeffer2023mirage", "wei2022emergent", "jason-wei", "in_text", "explicit", "refutes", "central", 1, "1. Introduction",
         "Directly challenges Wei et al. (2022): we prove that >92% of reported emergent abilities disappear when evaluated with smooth continuous metrics rather than sharp nonlinear exact-match thresholds.",
         "Landmark methodological refutation—ICLR/NeurIPS Oral gold standard for hypothesis falsification!", 14),
        ("schaeffer2023mirage", "kaplan2020scaling", "jared-kaplan", "proofs", "explicit", "builds_on", "central", 3, "2. Mathematical Model",
         "Models smooth per-token cross-entropy decay from Kaplan et al. (2020) passed through nonlinear accuracy thresholds to mathematically reproduce fake 'emergence' curves.",
         "Mathematical derivation reproducing emergence from smooth power laws.", 8),
        ("schaeffer2023mirage", "wei2022cot", "jason-wei", "experiments", "explicit", "criticizes", "substantive", 6, "4. BIG-Bench Analysis",
         "Re-analyzes multi-step arithmetic tasks from Wei et al. (2022) showing smooth token-edit distance progression.",
         "Empirical re-evaluation of CoT emergence claims.", 6),

        ("nanda2023grokking", "elhage2022superposition", "chris-olah", "method", "explicit", "builds_on", "central", 2, "2. Mechanistic Framework",
         "Adopts the Transformer Circuits framework of Elhage & Olah (2022) to decompose residual-stream weights into exact Fourier trigonometric circuits.",
         "Core mechanistic methodology.", 9),
        ("nanda2023grokking", "olsson2022induction", "chris-olah", "related_work", "explicit", "comparison", "central", 8, "5. Phase Changes",
         "Contrasts grokking's weight-decay-driven cleanup phase with Olsson et al.'s (2022) induction-head phase transition.",
         "Direct mechanistic comparison of phase transitions.", 7),
        ("nanda2023grokking", "vaswani2017attention", "ashish-vaswani", "method", "parenthetical", "builds_on", "supporting", 2, "2. Setup",
         "Studies 1-layer ReLU Transformer (Vaswani et al., 2017) on modular addition mod 113.",
         "Target model architecture.", 4),
        ("nanda2023grokking", "schaeffer2023mirage", "rylan-schaeffer", "related_work", "explicit", "ally", "substantive", 9, "6. Discussion",
         "Both grokking and emergent-ability critiques show hidden continuous progress measures explain seemingly discontinuous test-accuracy cliffs.",
         "Conceptual alliance on hidden continuous progress measures.", 4),

        # === BRIDGING PAPERS CITING MULTIPLE CORE ENTITIES SIMULTANEOUSLY (Powers Referee 5/5 & 4/5 Matrix!) ===
        # 1. Jamba (cites Dao, Gu, Shazeer, Ré, Arora, Yang, Vaswani, Jelassi)
        ("lieber2024jamba", "gu2023mamba", "albert-gu", "method", "explicit", "builds_on", "central", 2, "2. Architecture", "Uses Mamba layers as 7 of every 8 sequence layers in Jamba-52B.", "Core SSM backbone.", 5),
        ("lieber2024jamba", "gu2023mamba", "tri-dao", "method", "explicit", "builds_on", "central", 2, "2. Architecture", "Relies on Mamba's hardware-aware scan and FlashAttention-2 for hybrid 256k context.", "Core systems backbone.", 4),
        ("lieber2024jamba", "dao2022flashattention", "tri-dao", "method", "explicit", "builds_on", "substantive", 3, "2.2 Attention Layers", "Uses FlashAttention for the 1-in-8 global attention layers.", "Attention kernel.", 3),
        ("lieber2024jamba", "dao2023flashattention2", "tri-dao", "experiments", "explicit", "builds_on", "substantive", 5, "3. Throughput", "Benchmarks 256k context memory vs pure FlashAttention-2.", "Throughput comparison.", 2),
        ("lieber2024jamba", "fedus2022switch", "noam-shazeer", "method", "explicit", "builds_on", "central", 3, "2.3 MoE Layers", "Applies sparse MoE layers every 2 blocks following Switch/Mixtral routing.", "Sparse capacity scaling.", 4),
        ("lieber2024jamba", "shazeer2017moe", "noam-shazeer", "related_work", "explicit", "builds_on", "substantive", 2, "2.3 MoE", "Traces conditional expert routing to Shazeer et al. (2017).", "MoE foundation.", 3),
        ("lieber2024jamba", "shazeer2019mqa", "noam-shazeer", "method", "explicit", "builds_on", "substantive", 3, "2.2 GQA", "Combines GQA/MQA (Shazeer, 2019) with Mamba layers to cut KV cache by 8x.", "KV compression.", 2),
        ("lieber2024jamba", "arora2024zoology", "simran-arora", "experiments", "explicit", "evidence", "substantive", 7, "4.3 Recall Ablation", "Confirms Arora et al.'s (2024) finding that pure Mamba lags on in-context recall without attention layers.", "Motivates 1:7 hybrid ratio.", 3),
        ("lieber2024jamba", "fu2023h3", "christopher-re", "related_work", "explicit", "builds_on", "supporting", 8, "5. Related Work", "Credits H3 (Fu, Dao, Gu, Ré) for early hybrid SSM-attention evidence.", "Hybrid lineage.", 2),
        ("lieber2024jamba", "yang2024gla", "songlin-yang", "related_work", "parenthetical", "comparison", "supporting", 8, "5. Related Work", "Mentions Gated Linear Attention (Yang et al., 2024) among sub-quadratic alternatives.", "Alternative linear-time architecture.", 2),
        ("lieber2024jamba", "jelassi2024repeat", "samy-jelassi", "in_text", "explicit", "evidence", "substantive", 6, "4.2 Copying & Retrieval", "Validates Jelassi et al.'s copying analysis: attention layers restore exact passkey retrieval.", "Empirical validation of hybrid necessity.", 2),

        # 2. NVIDIA Empirical Study of Mamba (Waleffe et al. 2024 — cites ALL 5: Dao, Gu, Shazeer, Arora, Yang + Ré, Jelassi, Merrill!)
        ("waleffe2024empirical", "gu2023mamba", "albert-gu", "experiments", "explicit", "criticizes", "central", 2, "2. Mamba-8B Audit", "Trains 8B Mamba from scratch on 3.5T tokens and audits every capability gap against Transformers.", "Primary subject of empirical audit.", 7),
        ("waleffe2024empirical", "dao2024mamba2", "albert-gu", "experiments", "explicit", "builds_on", "central", 4, "3. Mamba-2 Scaling", "Evaluates Mamba-2 SSD at 8B scale across 3.5T tokens.", "Core Mamba-2 audit.", 6),
        ("waleffe2024empirical", "dao2024mamba2", "tri-dao", "experiments", "explicit", "builds_on", "central", 4, "3. Mamba-2 Scaling", "Adopts Mamba-2-Hybrid (43 Mamba-2 + 4 Attention + 9 MLP) achieving best overall accuracy.", "Primary hybrid architecture.", 6),
        ("waleffe2024empirical", "dao2023flashattention2", "tri-dao", "method", "explicit", "builds_on", "substantive", 5, "3.2 Hybrid Kernel", "Uses FlashAttention-2 for the 8% self-attention layers inside Mamba-2-Hybrid.", "Kernel integration.", 4),
        ("waleffe2024empirical", "shazeer2019mqa", "noam-shazeer", "method", "explicit", "builds_on", "substantive", 5, "3.2 GQA", "Uses Grouped-Query Attention (from Shazeer's MQA) for the 4 attention layers.", "Inference KV layout.", 3),
        ("waleffe2024empirical", "shazeer2020glu", "noam-shazeer", "method", "parenthetical", "builds_on", "supporting", 4, "2.1 Architecture", "Retains SwiGLU MLP blocks (Shazeer, 2020) in hybrid layers.", "MLP component.", 2),
        ("waleffe2024empirical", "arora2024zoology", "simran-arora", "experiments", "explicit", "evidence", "central", 9, "5. In-Context Recall", "Replicates Arora et al.'s MQAR and phonebook-lookup failures at 8B scale on pure Mamba-2.", "Confirms Zoology at 8B/3.5T scale!", 5),
        ("waleffe2024empirical", "arora2024based", "simran-arora", "experiments", "explicit", "comparison", "substantive", 10, "5.2 Hybrid Recall", "Compares pure Mamba-2 vs hybrid attention ratios along Based's recall-throughput frontier.", "Direct Pareto comparison.", 4),
        ("waleffe2024empirical", "yang2024gla", "songlin-yang", "related_work", "explicit", "comparison", "supporting", 12, "6. Related Work", "Discusses GLA (Yang et al., 2024) as complementary linear-attention baseline.", "Related sub-quadratic work.", 2),
        ("waleffe2024empirical", "yang2024deltanet", "songlin-yang", "related_work", "explicit", "comparison", "substantive", 12, "6. Related Work", "Notes DeltaNet's associative overwrite rule as a promising direction to narrow pure-RNN recall gaps.", "Points to DeltaNet for recall.", 3),
        ("waleffe2024empirical", "jelassi2024repeat", "samy-jelassi", "experiments", "explicit", "evidence", "central", 8, "4. Copying & Phonebook", "Directly reproduces Jelassi et al.'s copying failure on 8B Mamba-1 and Mamba-2.", "Scales Jelassi's proof to 8B.", 4),
        ("waleffe2024empirical", "gu2022s4", "christopher-re", "related_work", "parenthetical", "builds_on", "supporting", 2, "1. Introduction", "Traces the lineage from S4 and H3 (Ré lab) to Mamba-2.", "Historical lineage.", 3),

        # 3. Hymba (ICLR 2025 Oral — cites Dao, Gu, Shazeer, Arora, Yang, Ré, Jelassi)
        ("dong2025hymba", "dao2024mamba2", "tri-dao", "method", "explicit", "criticizes", "central", 2, "2. Parallel Hybrid Heads", "Rather than stacking Mamba-2 and Attention sequentially as in Dao & Gu (2024), Hymba runs attention heads and SSM heads in parallel inside every layer.", "Core architectural innovation over Mamba-2-Hybrid.", 5),
        ("dong2025hymba", "dao2022flashattention", "tri-dao", "method", "explicit", "builds_on", "substantive", 4, "3. Implementation", "Fuses parallel FlashAttention and SSM heads with cross-layer KV sharing.", "Systems kernel.", 3),
        ("dong2025hymba", "gu2023mamba", "albert-gu", "method", "explicit", "builds_on", "central", 2, "2. Background", "Uses selective SSM heads for high-throughput context summarization alongside attention heads for high-resolution recall.", "Dual-role head hypothesis.", 5),
        ("dong2025hymba", "gu2022s4", "albert-gu", "related_work", "parenthetical", "builds_on", "supporting", 10, "5. Related Work", "Reviews structured state-space evolution from S4 to Mamba.", "Background.", 2),
        ("dong2025hymba", "shazeer2019mqa", "noam-shazeer", "method", "explicit", "builds_on", "substantive", 5, "3.2 KV-Cache Compression", "Combines cross-layer KV sharing with GQA/MQA (Shazeer, 2019) to cut KV cache by 11.6x.", "Memory compression.", 3),
        ("dong2025hymba", "arora2024based", "simran-arora", "experiments", "baseline_table", "baseline", "central", 7, "4. Experiments", "Outperforms Based (Arora et al., 2024) and Mamba-2 on recall-heavy SQuAD/SWDE while preserving 3.5x throughput.", "Primary Pareto baseline.", 4),
        ("dong2025hymba", "arora2024zoology", "simran-arora", "experiments", "explicit", "evidence", "substantive", 8, "4.2 Recall Ablation", "Shows parallel attention+SSM heads solve MQAR even at 1.5B scale.", "Recall validation.", 3),
        ("dong2025hymba", "yang2024gla", "songlin-yang", "experiments", "baseline_table", "baseline", "substantive", 7, "4.1 Benchmarks", "Compares Hymba-1.5B against GLA and DeltaNet baselines.", "Linear-attention baseline.", 3),
        ("dong2025hymba", "yang2024deltanet", "songlin-yang", "related_work", "explicit", "comparison", "supporting", 10, "5. Related Work", "Contrasts delta-rule memory updates with Hymba's parallel attention-SSM fusion.", "Architectural comparison.", 2),
        ("dong2025hymba", "fu2023h3", "christopher-re", "related_work", "parenthetical", "builds_on", "supporting", 10, "5. Related Work", "Cites H3 and Hyena as early sequential hybrid precursors.", "Lineage.", 2),

        # 4. Titans (NeurIPS 2025 Oral — cites Dao, Gu, Shazeer, Arora, Yang, Schlag, Schmidhuber, Jelassi)
        ("behrouz2024titans", "dao2024mamba2", "tri-dao", "method", "explicit", "criticizes", "central", 2, "1. Introduction", "Argues Mamba-2's linear matrix state limits compression expressivity; Titans replaces linear state with a deep MLP neural long-term memory updated via surprise.", "Positions deep test-time memory beyond SSD.", 6),
        ("behrouz2024titans", "dao2022flashattention", "tri-dao", "method", "explicit", "builds_on", "substantive", 5, "4. MAC Architecture", "Pairs exact FlashAttention short-term memory with Titans long-term neural memory.", "Short-term memory module.", 3),
        ("behrouz2024titans", "gu2023mamba", "albert-gu", "experiments", "baseline_table", "criticizes", "central", 8, "5. Experiments", "Beats Mamba and Mamba-2 on BABILong 2M-token needle retrieval.", "Key long-context benchmark win.", 5),
        ("behrouz2024titans", "yang2024deltanet", "songlin-yang", "method", "explicit", "builds_on", "central", 3, "3. Surprise Metric", "Shows DeltaNet's online gradient step is a 1-layer, momentum-free special case of Titans' surprise-based test-time gradient descent.", "Generalizes DeltaNet mathematically!", 6),
        ("behrouz2024titans", "yang2025gateddeltanet", "songlin-yang", "experiments", "baseline_table", "baseline", "central", 8, "5.1 Scaling", "Benchmarks Titans (MAC/MAG/MAL) directly against Gated DeltaNet across 340M–760M models.", "Primary SOTA linear-RNN rival.", 5),
        ("behrouz2024titans", "arora2024based", "simran-arora", "experiments", "baseline_table", "baseline", "substantive", 9, "5.2 Needle Retrieval", "Evaluates recall-throughput tradeoff relative to Based and Zoology MQAR.", "Recall benchmark.", 3),
        ("behrouz2024titans", "shazeer2019mqa", "noam-shazeer", "method", "parenthetical", "builds_on", "supporting", 6, "4.2 Efficiency", "Uses GQA/MQA attention in the Memory-as-Context short-term window.", "Attention efficiency.", 2),
        ("behrouz2024titans", "schlag2021fwp", "imanol-schlag", "related_work", "explicit", "builds_on", "central", 2, "2. Fast Weights", "Extends Schlag et al.'s Fast Weight Programmers with momentum and deep nonlinear memory.", "Core fast-weight foundation.", 5),
        ("behrouz2024titans", "schmidhuber1992fastweights", "jurgen-schmidhuber", "related_work", "explicit", "builds_on", "substantive", 2, "2. Background", "Credits Schmidhuber (1992) for the original fast-weight memory concept.", "Origin attribution.", 3),

        # 5. Samba (ICLR 2025 — cites Dao, Gu, Shazeer, Arora, Yang, Ré)
        ("ren2024samba", "gu2023mamba", "albert-gu", "method", "explicit", "builds_on", "central", 2, "2. Samba Block", "Stacks Mamba + Sliding Window Attention + MLP for unlimited linear-time context extrapolation.", "Core SSM component.", 5),
        ("ren2024samba", "dao2023flashattention2", "tri-dao", "method", "explicit", "builds_on", "substantive", 4, "2.2 Sliding Window", "Uses FlashAttention-2 sliding-window kernels for local exact recall.", "Local attention kernel.", 4),
        ("ren2024samba", "shazeer2020glu", "noam-shazeer", "method", "explicit", "builds_on", "supporting", 3, "2.1 Architecture", "Uses SwiGLU FFN and GQA within the Samba layer.", "Backbone component.", 2),
        ("ren2024samba", "arora2024based", "simran-arora", "experiments", "baseline_table", "baseline", "substantive", 7, "4. Recall", "Compares Samba-3.8B against Based and Mamba on Phonebook and Passkey retrieval.", "Direct hybrid recall comparison.", 4),
        ("ren2024samba", "yang2024gla", "songlin-yang", "experiments", "baseline_table", "baseline", "supporting", 7, "4. Benchmarks", "Benchmarks against GLA on language modeling and retrieval.", "Baseline comparison.", 2),
        ("ren2024samba", "fu2023h3", "christopher-re", "related_work", "parenthetical", "builds_on", "supporting", 9, "5. Related Work", "Positions Samba in the Stanford/Mamba hybrid lineage.", "Lineage.", 2),

        # 6. MOHAWK (NeurIPS 2024 Oral — cites Dao, Gu, Shazeer, Arora, Yang, Ré)
        ("bick2024mohawk", "dao2024mamba2", "tri-dao", "proofs", "explicit", "builds_on", "central", 2, "2. SSD Alignment", "Exploits Mamba-2's semiseparable attention matrix duality to match Transformer attention matrices directly in Stage 1 distillation.", "Core mathematical enabler.", 6),
        ("bick2024mohawk", "dao2024mamba2", "albert-gu", "method", "explicit", "builds_on", "central", 3, "3. MOHAWK", "Distills Phi-1.5 into Mamba-2 with 3B tokens instead of 300B.", "Target SSD architecture.", 6),
        ("bick2024mohawk", "arora2024zoology", "simran-arora", "experiments", "explicit", "evidence", "substantive", 7, "4.2 Recall Distillation", "Tests whether distilled Mamba-2 retains Transformer MQAR recall.", "Recall audit of distillation.", 3),
        ("bick2024mohawk", "yang2024gla", "songlin-yang", "related_work", "explicit", "comparison", "supporting", 9, "5. Related Work", "Notes matrix-orientation distillation extends cleanly to GLA and DeltaNet.", "Generalization discussion.", 2),
        ("bick2024mohawk", "vaswani2017attention", "noam-shazeer", "method", "explicit", "builds_on", "substantive", 2, "1. Introduction", "Uses pretrained Transformer attention matrices as teacher targets.", "Teacher architecture.", 3),

        # 7. MAD (Poli et al., ICML 2024 Oral — cites Dao, Gu, Arora, Yang, Ré, Shazeer)
        ("poli2024mad", "gu2023mamba", "albert-gu", "experiments", "baseline_table", "comparison", "central", 4, "3. MAD Benchmark", "Evaluates Mamba, Hyena, and S4 across 6 synthetic mechanistic tasks.", "Core evaluated SSM.", 5),
        ("poli2024mad", "dao2022flashattention", "tri-dao", "experiments", "baseline_table", "comparison", "substantive", 4, "3. MAD Benchmark", "Benchmarks FlashAttention hybrids against pure sub-quadratic stacks.", "Attention baseline.", 4),
        ("poli2024mad", "arora2024zoology", "simran-arora", "method", "explicit", "builds_on", "central", 3, "2. Synthetic Probes", "Extends Zoology's MQAR into a 6-probe diagnostic taxonomy predicting 7B scaling laws.", "Direct methodological extension.", 6),
        ("poli2024mad", "yang2024gla", "songlin-yang", "experiments", "baseline_table", "baseline", "substantive", 6, "4. Scaling Correlation", "Includes GLA in the 500-architecture MAD sweep.", "Evaluated architecture.", 3),
        ("poli2024mad", "shazeer2017moe", "noam-shazeer", "experiments", "explicit", "builds_on", "substantive", 7, "4.3 Hybrid + MoE", "Finds combining StripedHyena/SSM layers with sparse MoE channels boosts MAD composite score.", "Hybrid MoE insight.", 3),

        # 8. Liu et al. 2025 Hybrid Circuits (bridges SSMs + Attention + Mech Interp!)
        ("liu2025hybridcircuits", "dao2024mamba2", "tri-dao", "experiments", "explicit", "builds_on", "central", 3, "2. Probing Hybrids", "Applies activation patching to Mamba-2-Hybrid and Hymba to localize exact token-copying vs compression circuits.", "Target architecture.", 5),
        ("liu2025hybridcircuits", "gu2023mamba", "albert-gu", "experiments", "explicit", "criticizes", "central", 4, "3. SSM State Bottlenecks", "Shows Mamba channels compress semantic gist while delegating exact verbatim recall to sparse attention heads.", "Mechanistic explanation of hybrid advantage.", 5),
        ("liu2025hybridcircuits", "olsson2022induction", "chris-olah", "method", "explicit", "builds_on", "central", 2, "2. Induction Circuits", "Extends Olsson et al.'s induction-head circuit detection to hybrid SSM-attention layers.", "Core mech-interp framework.", 6),
        ("liu2025hybridcircuits", "nanda2023grokking", "neel-nanda", "method", "explicit", "builds_on", "central", 3, "2.2 Patching", "Uses path patching and SAE progress measures from Nanda's toolkit.", "Circuit analysis method.", 5),
        ("liu2025hybridcircuits", "arora2024zoology", "simran-arora", "experiments", "explicit", "evidence", "substantive", 5, "3.2 MQAR Patching", "Patches MQAR prompts across attention vs SSM heads to quantify causal recall division of labor.", "Direct causal test of Zoology.", 4),
        ("liu2025hybridcircuits", "yang2025gateddeltanet", "songlin-yang", "experiments", "explicit", "comparison", "substantive", 6, "4. DeltaNet Circuits", "Finds Gated DeltaNet forms pseudo-induction circuits via Householder key overwriting.", "Novel mechanistic finding on DeltaNet!", 4),
        ("liu2025hybridcircuits", "shazeer2019mqa", "noam-shazeer", "method", "parenthetical", "supporting", "supporting", 4, "3.1 Head Sharing", "Audits how GQA/MQA head sharing affects induction circuit redundancy.", "Head-sharing probe.", 2),

        # 9. Wang et al. 2025 Survey (bridges Sequence Modeling + Test-Time Reasoning + Scaling + MoE!)
        ("wang2025testtimesurvey", "dao2024mamba2", "tri-dao", "in_text", "explicit", "builds_on", "central", 4, "3. Long-Chain Inference", "Analyzes Mamba-2 and FlashAttention-3 throughput under 64k–128k test-time reasoning traces.", "Inference cost analysis.", 5),
        ("wang2025testtimesurvey", "gu2023mamba", "albert-gu", "in_text", "explicit", "comparison", "central", 4, "3.1 State Drift", "Diagnoses state-capacity drift when pure SSMs generate >32k chain-of-thought reasoning tokens.", "Critical reasoning-length bottleneck.", 4),
        ("wang2025testtimesurvey", "snell2025testtime", "charlie-snell", "in_text", "explicit", "builds_on", "central", 2, "2. Test-Time Scaling", "Synthesizes Snell et al.'s compute-optimal inference laws with memory-bandwidth constraints.", "Core test-time law.", 6),
        ("wang2025testtimesurvey", "wei2022cot", "jason-wei", "in_text", "explicit", "builds_on", "central", 1, "1. Introduction", "Traces long-horizon test-time reasoning back to Chain-of-Thought (Wei et al., 2022).", "Foundational reasoning citation.", 5),
        ("wang2025testtimesurvey", "yang2025gateddeltanet", "songlin-yang", "in_text", "explicit", "evidence", "substantive", 6, "3.3 Hybrid Memory", "Highlights Gated DeltaNet + sparse attention as optimal backbone for 100k-token RL reasoning rollouts.", "Promising synthesis.", 4),
        ("wang2025testtimesurvey", "arora2024based", "simran-arora", "in_text", "explicit", "evidence", "substantive", 5, "3.2 Recall in CoT", "Connects recall-throughput tradeoffs directly to backtracking accuracy in reasoning chains.", "Novel cross-field bridge.", 4),
        ("wang2025testtimesurvey", "shazeer2017moe", "noam-shazeer", "in_text", "explicit", "builds_on", "substantive", 3, "2.3 Sparse Backbones", "Explains why sparse MoE (DeepSeek-R1) dominates RL reasoning throughput.", "MoE + RL synergy.", 3),
        ("wang2025testtimesurvey", "lightman2024prm", "hunter-lightman", "in_text", "explicit", "builds_on", "substantive", 3, "2.2 Verifiers", "Reviews PRM step-level verification vs rule-based RLVR.", "Verification comparison.", 3),
        ("wang2025testtimesurvey", "merrill2024cotexpressivity", "william-merrill", "proofs", "explicit", "theorem", "central", 2, "2.1 Expressivity", "Connects CoT Turing-completeness to SSM state-tracking bottlenecks.", "Theoretical unification.", 4),

        # 10. DeepSeek-R1 (bridges MoE + Test-Time Reasoning + PRM Critique + CoT)
        ("deepseek2025r1", "wei2022cot", "jason-wei", "in_text", "explicit", "builds_on", "central", 2, "1. Introduction", "Shows pure RL induces long self-reflective Chain-of-Thought without supervised CoT demonstrations.", "Core reasoning paradigm.", 5),
        ("deepseek2025r1", "lightman2024prm", "hunter-lightman", "experiments", "explicit", "criticizes", "central", 14, "4. Unsuccessful Attempts", "Reports that Process Reward Models (Lightman et al., 2024) suffered reward hacking and annotation bottlenecks at RL scale compared to simple rule-based outcome rewards.", "Famous negative-result section on PRMs!", 6),
        ("deepseek2025r1", "snell2025testtime", "charlie-snell", "related_work", "explicit", "comparison", "substantive", 15, "5. Related Work", "Compares learned RL test-time thinking length against explicit PRM tree search (Snell et al., 2025).", "Key paradigm contrast.", 4),
        ("deepseek2025r1", "shazeer2017moe", "noam-shazeer", "method", "parenthetical", "builds_on", "substantive", 3, "2. Base Model", "Built on DeepSeek-V3 sparse Mixture-of-Experts (671B total / 37B active).", "MoE scaling foundation.", 3),
        ("deepseek2025r1", "zelikman2022star", "eric-zelikman", "related_work", "explicit", "comparison", "supporting", 15, "5. Related Work", "Contrasts online GRPO RL exploration with offline STaR rejection sampling.", "Methodological contrast.", 3),

        # 11. Grazzi et al. 2025 Negative Eigenvalues (bridges Merrill, Gu, Dao, Yang, Arora)
        ("grazzi2025negative", "merrill2024illusion", "william-merrill", "proofs", "explicit", "answers", "central", 1, "1. Introduction", "Directly refutes the universality of Merrill et al.'s (2024) state-tracking limit by allowing eigenvalues in [-1, 1].", "Direct theoretical rebuttal & unlock.", 7),
        ("grazzi2025negative", "dao2024mamba2", "tri-dao", "method", "explicit", "builds_on", "central", 4, "3. Negative-Eigenvalue SSD", "Modifies Mamba-2's scalar decay range from [0,1] to [-1,1] with zero throughput penalty.", "Direct Mamba-2 improvement.", 6),
        ("grazzi2025negative", "gu2023mamba", "albert-gu", "related_work", "explicit", "builds_on", "substantive", 2, "2. Background", "Explains why standard exponential discretization exp(Δ A) restricted Mamba to positive transitions.", "Root-cause diagnosis.", 4),
        ("grazzi2025negative", "yang2024deltanet", "songlin-yang", "method", "explicit", "builds_on", "central", 5, "3.2 Householder DeltaNet", "Shows DeltaNet with β ∈ [0,2] naturally spans [-1,1] eigenvalues and solves S5 group composition!", "Major theoretical win for DeltaNet.", 6),
        ("grazzi2025negative", "arora2024zoology", "simran-arora", "experiments", "explicit", "evidence", "supporting", 8, "4.3 MQAR", "Verifies negative eigenvalues preserve MQAR associative recall.", "Regression safety check.", 2),

        # 12. Griffin & Park et al. (more bridging depth!)
        ("de2024griffin", "gu2023mamba", "albert-gu", "experiments", "baseline_table", "baseline", "central", 7, "4. Scaling", "Matches Mamba scaling with simpler diagonal RG-LRU plus local sliding-window attention.", "Primary SSM rival.", 5),
        ("de2024griffin", "dao2022flashattention", "tri-dao", "method", "explicit", "builds_on", "substantive", 4, "3. Local Attention", "Uses FlashAttention for 1024-token local window layers.", "Local attention kernel.", 3),
        ("de2024griffin", "shazeer2019mqa", "noam-shazeer", "method", "explicit", "builds_on", "substantive", 4, "3.2 MQA", "Uses Multi-Query Attention in local attention layers to minimize KV footprint.", "MQA decoding efficiency.", 3),
        ("de2024griffin", "arora2024zoology", "simran-arora", "experiments", "explicit", "evidence", "substantive", 8, "4.2 Copying", "Shows local attention rescues short-range copying while pure Hawk lags on long-range retrieval.", "Empirical recall audit.", 3),
        ("de2024griffin", "yang2024gla", "songlin-yang", "related_work", "parenthetical", "comparison", "supporting", 10, "5. Related Work", "Compares RG-LRU gating with GLA.", "Related linear RNN.", 2),

        ("park2025canmamba", "gu2023mamba", "albert-gu", "experiments", "explicit", "criticizes", "central", 2, "2. ICL Suite", "Tests Mamba on 6 formal ICL benchmarks, identifying retrieval-heavy ICL failure modes.", "Primary evaluated SSM.", 6),
        ("park2025canmamba", "dao2022flashattention", "tri-dao", "experiments", "baseline_table", "baseline", "substantive", 4, "3. Results", "Compares Mamba and Mamba-Former against FlashAttention Transformer baselines.", "Attention baseline.", 3),
        ("park2025canmamba", "olsson2022induction", "chris-olah", "in_text", "explicit", "builds_on", "substantive", 3, "2.2 Induction", "Connects Mamba's ICL strengths and failures to induction-head circuits.", "Circuit interpretation.", 3),
        ("park2025canmamba", "arora2024zoology", "simran-arora", "related_work", "explicit", "ally", "substantive", 7, "4. Discussion", "Corroborates Zoology's finding that hybrid Mamba-Attention layers solve retrieval ICL.", "Empirical corroboration.", 3),
        ("park2025canmamba", "yang2024gla", "songlin-yang", "related_work", "parenthetical", "comparison", "supporting", 7, "4. Related Work", "Mentions GLA among linear-time architectures tested for ICL.", "Related work.", 2),
    ]

    for row in dao_cites:
        add_cite(*row)

    # ------------------------------------------------------------------
    # 5. EPISTEMIC RELATIONS (Defines / Criticizes / Builds on / Answers)
    # ------------------------------------------------------------------
    epistemic_rows = [
        # Tri Dao
        ("tri-dao", "defines", "IO-aware attention", None, 14, ["dao2022flashattention", "dao2023flashattention2", "shah2024flashattention3"]),
        ("tri-dao", "defines", "Structured State Space Duality (SSD)", None, 11, ["dao2024mamba2"]),
        ("tri-dao", "defines", "selective state spaces", None, 12, ["gu2023mamba"]),
        ("tri-dao", "defines", "hardware-aware parallel scan", None, 9, ["gu2023mamba", "dao2024mamba2"]),
        ("tri-dao", "defines", "online softmax tiling", None, 10, ["dao2022flashattention", "dao2023flashattention2"]),
        ("tri-dao", "defines", "blockwise FP8 incoherent processing", None, 6, ["shah2024flashattention3"]),
        ("tri-dao", "criticizes", "Vaswani et al. (HBM quadratic materialization)", "ashish-vaswani", 14, ["dao2022flashattention", "gu2023mamba"]),
        ("tri-dao", "criticizes", "Katharopoulos (FLOP-only linear attention)", "angelos-katharopoulos", 8, ["dao2022flashattention", "gu2023mamba"]),
        ("tri-dao", "criticizes", "LTI State Space Models (S4/S4D)", "albert-gu", 11, ["fu2023h3", "gu2023mamba"]),
        ("tri-dao", "criticizes", "Poli (data-independent long convolutions)", "michael-poli", 5, ["gu2023mamba"]),
        ("tri-dao", "builds_on", "Albert Gu (HiPPO / S4)", "albert-gu", 19, ["fu2023h3", "gu2023mamba", "dao2024mamba2"]),
        ("tri-dao", "builds_on", "Noam Shazeer (MQA / SwiGLU)", "noam-shazeer", 13, ["dao2023flashattention2", "gu2023mamba", "dao2024mamba2"]),
        ("tri-dao", "builds_on", "Markus Rabe (online softmax memory)", "markus-rabe", 9, ["dao2022flashattention", "dao2023flashattention2"]),
        ("tri-dao", "builds_on", "Chris Olah (induction head diagnostics)", "chris-olah", 11, ["fu2023h3", "gu2023mamba"]),
        ("tri-dao", "builds_on", "Sepp Hochreiter (LSTM gating theorem)", "sepp-hochreiter", 8, ["gu2023mamba"]),
        ("tri-dao", "answers", "Simran Arora (MQAR recall gap via N=128 SSD)", "simran-arora", 9, ["dao2024mamba2"]),
        ("tri-dao", "answers", "Samy Jelassi (copying bound via 10% hybrid)", "samy-jelassi", 6, ["dao2024mamba2"]),
        ("tri-dao", "answers", "William Merrill (TC0 state-tracking discussion)", "william-merrill", 4, ["dao2024mamba2"]),
        # Albert Gu
        ("albert-gu", "defines", "HiPPO polynomial projection", None, 12, ["gu2020hippo", "gu2022s4"]),
        ("albert-gu", "defines", "DPLR structured state space (S4)", None, 15, ["gu2022s4", "gu2022s4d"]),
        ("albert-gu", "defines", "selective discretization Δ_t", None, 11, ["gu2023mamba"]),
        ("albert-gu", "defines", "1-semiseparable duality (SSD)", None, 10, ["dao2024mamba2"]),
        ("albert-gu", "criticizes", "Hochreiter (heuristic RNN gating)", "sepp-hochreiter", 9, ["gu2020hippo", "gu2022s4"]),
        ("albert-gu", "criticizes", "Vaswani (quadratic LRA Path-X failure)", "ashish-vaswani", 12, ["gu2022s4", "gu2023mamba"]),
        ("albert-gu", "builds_on", "Yoshua Bengio (long-term dependency theory)", "yoshua-bengio", 7, ["gu2020hippo"]),
        ("albert-gu", "builds_on", "Tri Dao (IO-aware GPU kernels)", "tri-dao", 16, ["fu2023h3", "gu2023mamba", "dao2024mamba2"]),
        ("albert-gu", "answers", "William Merrill (negative eigenvalues in ICLR 2025)", "william-merrill", 7, ["grazzi2025negative"]),
        ("albert-gu", "answers", "Simran Arora (state expansion in Mamba-2)", "simran-arora", 8, ["dao2024mamba2"]),
        # Songlin Yang
        ("songlin-yang", "defines", "FlashLinearAttention chunkwise kernel", None, 10, ["yang2024gla"]),
        ("songlin-yang", "defines", "parallel WY-representation DeltaNet", None, 11, ["yang2024deltanet"]),
        ("songlin-yang", "defines", "Gated Delta Rule (decay + overwrite)", None, 12, ["yang2025gateddeltanet"]),
        ("songlin-yang", "criticizes", "Mamba-1/2 (missing targeted key overwrite)", "tri-dao", 11, ["yang2024gla", "yang2025gateddeltanet"]),
        ("songlin-yang", "builds_on", "Imanol Schlag (Fast Weight Delta Rule)", "imanol-schlag", 13, ["yang2024deltanet", "yang2025gateddeltanet"]),
        ("songlin-yang", "builds_on", "Tri Dao (Mamba-2 SSD + FlashAttention)", "tri-dao", 12, ["yang2024gla", "yang2025gateddeltanet"]),
        ("songlin-yang", "answers", "William Merrill (Householder state tracking)", "william-merrill", 7, ["yang2024deltanet", "grazzi2025negative"]),
        # Jason Wei
        ("jason-wei", "defines", "Chain-of-Thought prompting", None, 16, ["wei2022cot"]),
        ("jason-wei", "defines", "emergent abilities of LLMs", None, 11, ["wei2022emergent"]),
        ("jason-wei", "builds_on", "Jared Kaplan (scaling laws)", "jared-kaplan", 10, ["wei2022cot", "wei2022emergent"]),
        ("jason-wei", "builds_on", "Jordan Hoffmann (Chinchilla scaling)", "jordan-hoffmann", 6, ["wei2022emergent"]),
        ("jason-wei", "criticizes", "single-pass direct answering on multi-step math", None, 9, ["wei2022cot"]),
    ]
    for t_slug, rtype, label, target_slug, cnt, wkeys in epistemic_rows:
        conn.execute(
            """INSERT INTO epistemic_relations (thinker_id, relation_type, target_label, target_thinker_id, count, work_ids_json)
               VALUES (?, ?, ?, ?, ?, ?)""",
            (
                thinker_ids[t_slug],
                rtype,
                label,
                thinker_ids[target_slug] if target_slug else None,
                cnt,
                json.dumps([work_ids[k] for k in wkeys if k in work_ids]),
            ),
        )

    # ------------------------------------------------------------------
    # 6. DEBATES, POSITION SHIFTS & OBJECTIONS (Morozov media_1 & media_2!)
    # ------------------------------------------------------------------
    debates_rows = [
        # Tri Dao — Position Shifts ("Where the position moved")
        ("tri-dao", "position_shift", "Core Architecture Evolution",
         "Exact Attention vs. Sub-Quadratic Replacement", "shifted",
         "Moved from optimizing exact quadratic Attention via IO-awareness to advocating pure selective SSMs, then converging on Hybrid SSD + Sparse Attention.",
         "Exact quadratic Attention is fast enough once IO-aware (FlashAttention); approximate sub-quadratic models fail wall-clock speed.",
         "Pure SSMs hit irreducible associative-recall lower bounds; optimal frontier is 85–90% SSD/DeltaNet + 10–15% IO-aware FlashAttention layers.",
         [2022, 2023, 2024, 2025], 6, 3, ["dao2022flashattention", "gu2023mamba", "dao2024mamba2"], ["jelassi2024repeat", "arora2024based", "waleffe2024empirical"]),
        ("tri-dao", "position_shift", "Core Architecture Evolution",
         "Algorithmic Primitives: Custom Scan vs. Matrix Duality", "shifted",
         "Shifted from custom parallel associative scan kernels (Mamba-1) to structured matrix multiplication on Tensor Cores via semiseparable duality (Mamba-2).",
         "Input-dependent selective recurrences require bespoke SRAM associative-scan kernels disconnected from attention matmuls.",
         "Restricting A_t to scalar-identity exposes 1-semiseparable attention duality (SSD), executing 90% of FLOPs via standard GEMM Tensor Cores.",
         [2023, 2024], 4, 1, ["gu2023mamba", "dao2024mamba2"], ["yang2024gla"]),
        ("tri-dao", "position_shift", "Core Architecture Evolution",
         "State Size & Associative Recall Capacity", "sharpened",
         "Expanded recurrent state size N from 16 (Mamba-1) to 128–256 (Mamba-2) after Arora et al.'s MQAR recall critique.",
         "Small selective state N=16 suffices for Pile perplexity and single-query induction heads.",
         "Multi-query associative recall demands large matrix state (N>=128) plus hybrid attention or delta-rule overwriting.",
         [2023, 2024, 2025], 5, 2, ["gu2023mamba", "dao2024mamba2"], ["arora2024zoology", "yang2025gateddeltanet"]),
        # What our own ICLR research changes!
        ("tri-dao", "our_delta", "Our ICLR Oral Delta",
         "What our own ICLR paper changes", "sharpened",
         "No systems kernel claim is broken, but pure fixed-schedule 1:7 hybrids waste KV-cache on redundant local syntax. Our Adaptive Sparse Recall router triggers FlashAttention heads strictly when SSD state surprise exceeds threshold τ, recovering 99.4% exact copying at 1/5th the KV-cache footprint of Jamba/Hymba.",
         "", "", [2026], 1, 0, ["dao2024mamba2", "yang2025gateddeltanet", "behrouz2024titans"], []),
        # Debates (structured thematic debates with year chips & objections)
        ("tri-dao", "debate", "1. Hardware-Aware Sequence Modeling & Duality",
         "IO-Complexity vs. Asymptotic FLOP Complexity", "developed",
         "Wall-clock throughput on GPUs is governed by HBM-to-SRAM byte traffic, not asymptotic O(N^2) vs O(N) FLOP counts. FlashAttention-1/2/3 proved exact attention beats most O(N) approximations up to 32k tokens; Mamba-2 later aligned O(N) SSD with Tensor Core matmuls.",
         "", "", [2022, 2023, 2024], 7, 1, ["dao2022flashattention", "dao2023flashattention2", "shah2024flashattention3", "dao2024mamba2"], ["katharopoulos2020lineartransformers"]),
        ("tri-dao", "debate", "1. Hardware-Aware Sequence Modeling & Duality",
         "Associative Recall & Exact Copying Bottleneck", "contested",
         "Communication complexity (Jelassi 2024) and empirical audits (Arora 2024; Waleffe 2024) prove fixed-state SSMs cannot match Transformers on arbitrary long-context copying or phonebook lookup. Remains contested whether Delta-Rule + negative eigenvalues or 10% hybrid attention is the true Pareto optimum.",
         "", "", [2023, 2024, 2025], 9, 4, ["gu2023mamba", "dao2024mamba2"], ["jelassi2024repeat", "arora2024zoology", "arora2024based", "waleffe2024empirical"]),
        ("tri-dao", "debate", "1. Hardware-Aware Sequence Modeling & Duality",
         "TC0 Circuit Expressivity & State Tracking", "sharpened",
         "Merrill et al. (2024) proved positive-eigenvalue scalar SSMs collapse to TC0 and cannot track S5 group state transitions. Grazzi et al. (ICLR 2025 Oral) and Gated DeltaNet answered by extending eigenvalues to [-1, 1] via Householder transitions.",
         "", "", [2024, 2025], 5, 2, ["dao2024mamba2", "grazzi2025negative"], ["merrill2024illusion"]),
        # Objections to the approach as a whole (ICLR Reviewer Attack Surface!)
        ("tri-dao", "objection", "Objections to the approach as a whole",
         "Fixed-state memory ceiling on verbatim retrieval & RAG", "contested",
         "Any fixed-size recurrent state S ∈ R^{d×N} hits an information-theoretic copying bottleneck once distinct key-value facts exceed state rank (Jelassi 2024; Arora 2024).",
         "", "", [2024], 4, 3, [], ["jelassi2024repeat", "arora2024based", "waleffe2024empirical"]),
        ("tri-dao", "objection", "Objections to the approach as a whole",
         "Perplexity masking retrieval degradation", "contested",
         "Standard language modeling perplexity (Pile/SlimPajama) is dominated by local n-gram prediction and severely underweights long-range associative recall—creating false parity claims for pure SSMs.",
         "", "", [2024, 2025], 3, 2, [], ["arora2024zoology", "waleffe2024empirical"]),
        ("tri-dao", "objection", "Objections to the approach as a whole",
         "Long-horizon RL reasoning state drift (>64k thinking tokens)", "open",
         "During 100k-token RL reasoning rollouts (DeepSeek-R1 style), pure SSMs struggle to backtrack cleanly to earlier symbolic constraints established 50k tokens ago.",
         "", "", [2025, 2026], 2, 1, [], ["wang2025testtimesurvey", "deepseek2025r1"]),

        # Jason Wei — Position Shifts & Debates
        ("jason-wei", "position_shift", "Reasoning Paradigm Evolution",
         "Prompted CoT -> Verifier Search -> Rule-Based RL Reasoning", "shifted",
         "Field progressed from few-shot CoT prompting (2022) to PRM-guided test-time search (2024–2025) and rule-based RLVR inducing emergent self-verification (2025–2026).",
         "Reasoning is unlocked primarily by few-shot CoT prompting once pretraining parameters cross ~60B.",
         "Test-time reasoning scales as an independent RL-trained compute axis where small models with adaptive thinking length rival much larger base models.",
         [2022, 2024, 2025], 6, 2, ["wei2022cot", "snell2025testtime", "deepseek2025r1"], ["schaeffer2023mirage"]),
        ("jason-wei", "debate", "1. Emergence & Test-Time Scaling",
         "Are Emergent Abilities Real Phase Transitions or Metric Artifacts?", "contested",
         "Wei et al. (2022) documented sharp capability cliffs across scale; Schaeffer et al. (NeurIPS 2023 Oral) proved nonlinear exact-match metrics create artificial cliffs atop smooth log-loss curves. Mechanistic work (Olsson 2022; Nanda 2023) suggests both smooth progress measures and discrete circuit formation coexist.",
         "", "", [2022, 2023, 2024], 8, 3, ["wei2022emergent", "olsson2022induction"], ["schaeffer2023mirage", "nanda2023grokking"]),
    ]
    for (t_slug, cat, grp, title, status, summ, sf, st, yrs, pcnt, ocnt, sw, rw) in debates_rows:
        conn.execute(
            """INSERT INTO debates_positions (
                 thinker_id, category, group_title, title, status, summary, shift_from, shift_to,
                 years_json, positions_count, objections_count, supporting_work_ids_json, refuting_work_ids_json, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '2026-12-06')""",
            (
                thinker_ids[t_slug], cat, grp, title, status, summ, sf, st,
                json.dumps(yrs), pcnt, ocnt,
                json.dumps([work_ids[k] for k in sw if k in work_ids]),
                json.dumps([work_ids[k] for k in rw if k in work_ids]),
            ),
        )

    # ------------------------------------------------------------------
    # 7. HYPOTHESIS FALSIFICATION LAB (Morozov's "quickly reject hypotheses")
    # ------------------------------------------------------------------
    hypotheses_data = [
        ("H1", "Adaptive Surprise-Gated Hybrid SSD Closes the Copying Gap at 1/5th KV-Cache",
         "Routing only high-surprise tokens (where Gated DeltaNet / SSD residual norm spikes) to sparse FlashAttention-3 heads recovers >99% exact string copying and MQAR recall at 128k context while cutting KV-cache memory by 80% relative to 1:7 fixed hybrids (Jamba / Mamba-2-Hybrid).",
         "Reject H1 immediately if: (a) surprise-gated sparse routing drops >2.0% below full Mamba-2-Hybrid on 64k Phonebook/RULER lookup, OR (b) gate-routing overhead eliminates wall-clock decoding speedup on H100, OR (c) Hymba/Titans already achieves identical Pareto domination with simpler parallel heads.",
         ["Surprise gradient magnitude reliably flags verbatim key-value tokens before query time", "Householder negative-eigenvalue SSD handles local state tracking so attention only needs retrieval", "Sparse KV-index compaction remains coalesced on Hopper Tensor Cores"],
         "Fixed periodic attention layers (Jamba 1:7) or parallel hybrid heads (Hymba) might succeed merely via uniform token coverage rather than semantic surprise routing.",
         "sharpened", "", 0.78,
         [{"work_id": work_ids["yang2025gateddeltanet"], "note": "Gated DeltaNet solves targeted key overwrite + bulk decay in linear time."},
          {"work_id": work_ids["behrouz2024titans"], "note": "Titans validates surprise-metric gating as a strong memorization trigger."},
          {"work_id": work_ids["liu2025hybridcircuits"], "note": "Circuit patching confirms attention heads specialize in verbatim copying while SSM handles compression."}],
         [{"work_id": work_ids["dong2025hymba"], "note": "Hymba parallel heads + meta-tokens already cut KV cache 11.6x without dynamic routing latency."}],
         [{"work_id": work_ids["dong2025hymba"], "risk": "High overlap on KV compression; must benchmark head-to-head on RULER-128k."},
          {"work_id": work_ids["behrouz2024titans"], "risk": "Overlap on surprise gating; differentiate via exact sparse FlashAttention retrieval vs MLP memory."}],
         "3. Method & Architecture"),

        ("H2", "Pure Scalar-Decay SSM (No Attention) Can Solve Arbitrary Long-Context Copying via State Scaling N=512",
         "Simply scaling Mamba-2's SSD state dimension from N=128 to N=512 eliminates the associative recall and verbatim copying gap against Transformers without any attention layers.",
         "Reject H2 if communication-complexity lower bounds or controlled 8B empirical scaling show asymptotic failure once sequence length L > O(N·d) or unacceptable SRAM register pressure.",
         ["Large scalar-decay state N=512 fits in SRAM without HBM spilling", "Higher state rank prevents key-value interference in additive outer-product memory"],
         "Additive linear recurrence still suffers non-orthogonal key collision unless paired with delta-rule overwriting or uncompressed KV retrieval.",
         "killed",
         "REJECTED IN 12 MINUTES VIA CORPUS AUDIT: (1) Jelassi et al. (ICML 2024) proves Omega(L) state lower bound regardless of constant N=512; (2) Waleffe et al. (2024) proves pure 8B Mamba-2 still trails >15% on Phonebook/SQuAD; (3) Yang et al. (ICLR 2025) proves key-collision requires Delta-Rule overwrite, not merely larger scalar-decay state.",
         0.08,
         [{"work_id": work_ids["dao2024mamba2"], "note": "N=128 improved MQAR over N=16, but plateaued on verbatim copying."}],
         [{"work_id": work_ids["jelassi2024repeat"], "note": "KILLER PROOF: Communication complexity Omega(L) lower bound kills fixed-N copying."},
          {"work_id": work_ids["waleffe2024empirical"], "note": "KILLER EMPIRICAL: 8B/3.5T pure Mamba-2 still fails exact phonebook recall."},
          {"work_id": work_ids["arora2024based"], "note": "Recall-throughput Pareto curve shows pure linear state is strictly dominated by tiny local attention."}],
         [{"work_id": work_ids["waleffe2024empirical"], "risk": "Already empirically tested and refuted at 8B scale."}],
         "Killed Archive (Do Not Pursue)"),

        ("H3", "Negative Eigenvalues in Gated DeltaNet Unlock Zero-Shot Length Generalization on 100k RL Reasoning Chains",
         "Replacing positive-only decay gates in hybrid SSM backbones with [-1, 1] Householder transitions (Grazzi 2025; Gated DeltaNet) prevents state-tracking collapse during 64k–128k GRPO reasoning rollouts, reducing backtracking errors by >30%.",
         "Reject H3 if standard positive-decay Mamba-2-Hybrid matches negative-eigenvalue Gated DeltaNet on MATH-500 / AIME rollouts once 10% global attention layers are present (i.e., if attention already absorbs all state tracking).",
         ["Long CoT backtracking requires parity/stack-like state tracking across reasoning branches", "Attention layers alone bottleneck memory at 100k tokens during batched RL rollouts"],
         "DeepSeek-R1's self-verification may operate purely via explicit text tokens (Merrill 2024 CoT Turing-completeness), making latent recurrent state-tracking expressivity redundant.",
         "contested", "", 0.56,
         [{"work_id": work_ids["grazzi2025negative"], "note": "ICLR 2025 Oral proves [-1,1] eigenvalues unlock S5 state tracking in linear RNNs."},
          {"work_id": work_ids["wang2025testtimesurvey"], "note": "Identifies state-capacity drift in 32k+ SSM CoT traces."}],
         [{"work_id": work_ids["merrill2024cotexpressivity"], "note": "COULD KILL H3: Proves explicit CoT tokens ALREADY simulate arbitrary state tracking even atop TC0 models!"},
          {"work_id": work_ids["deepseek2025r1"], "note": "Explicit textual self-verification may render hidden state tracking unnecessary."}],
         [{"work_id": work_ids["wang2025testtimesurvey"], "risk": "Survey flags this exact research question as open."}],
         "4. Experiments: Long-Horizon Reasoning"),

        ("H4", "PRM Tree Search Strictly Dominates Outcome-RL Test-Time Scaling on Hard Math Benchmarks",
         "Verifier-guided tree search with Process Reward Models (Lightman 2024; Snell 2025) achieves better test-time compute efficiency than pure rule-based RL (DeepSeek-R1) on competition math.",
         "Reject H4 if rule-based RLVR achieves superior scaling without PRM reward hacking or annotation overhead at >=32B scale.",
         ["Step-level PRMs accurately score novel proof paths out-of-distribution", "PRM training avoids reward hacking under iterative RL optimization"],
         "PRMs suffer distribution shift and reward hacking when optimized against strong policy models (DeepSeek-R1 Sec 4).",
         "killed",
         "REJECTED / SUPERSEDED FOR GENERAL RL: DeepSeek-R1 Section 4 documents severe PRM reward hacking and overhead at scale; Snell et al. (ICLR 2025 Oral) holds only for fixed frozen base models, NOT online RL-trained reasoners. Narrowed scope required before claiming dominance.",
         0.21,
         [{"work_id": work_ids["snell2025testtime"], "note": "Holds for frozen base models under fixed compute budget."},
          {"work_id": work_ids["lightman2024prm"], "note": "PRM beats ORM on static best-of-N reranking."}],
         [{"work_id": work_ids["deepseek2025r1"], "note": "Section 4 reports PRM reward hacking and scaling failures under online RL."}],
         [],
         "Killed Archive (Narrowed to Static Reranking)"),
    ]
    for code, title, claim, fals, assump, comp, status, kill_r, conf, supp, contr, scoop, sec in hypotheses_data:
        conn.execute(
            """INSERT INTO hypotheses (
                 code, title, claim, falsification_criterion, assumptions_json, competing_explanations,
                 status, kill_reason, confidence, supporting_evidence_json, contradicting_evidence_json,
                 scoop_risk_json, linked_draft_section, created_at, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '2026-11-28', '2026-12-06')""",
            (
                code, title, claim, fals, json.dumps(assump), comp, status, kill_r, conf,
                json.dumps(supp), json.dumps(contr), json.dumps(scoop), sec,
            ),
        )

    # ------------------------------------------------------------------
    # 8. COHORTS (Morozov media_12.jpg — School/Tradition Tested Against Thinker!)
    # ------------------------------------------------------------------
    cur = conn.execute(
        """INSERT INTO cohorts (source_thinker_id, school_id, title, phrase, plan_markdown, cohort_memo_markdown, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'memo filed', '2026-12-04')""",
        (
            thinker_ids["tri-dao"],
            school_ids["linear-attention-rnns"],
            "Dao Adopts Linear Attention's Duality While Replacing Additive Memory with Hardware-First SSD",
            "Tri Dao and the Linear Attention & Associative Memory RNN School",
            "### Cohort Plan\n1. Test every founder and core figure of the Linear Attention / Fast-Weight Programmer school against Tri Dao's full held corpus (FlashAttention 1/2/3, H3, Mamba, Mamba-2).\n2. Audit **accuracy** (does Dao accurately characterize linear attention's IO bottlenecks?) and **baseline fairness** (are linear-RNN rivals evaluated at equal state size and kernel fusion?).\n3. Separate core school members from adjacent associates (`strike` false positives) and synthesize one cross-cohort memo for ICLR Section 2 (Related Work).",
            "### Cross-Cohort Synthesis Memo\nAcross 9 members of the Linear Attention & Fast-Weight school, Dao engages 6 directly (44 citation events across 5 papers) and leaves 3 uncited. The sharpest inflection occurs between **FlashAttention (2022)**—which treats Katharopoulos (2020) strictly as a FLOP-only foil failing wall-clock speed—and **Mamba-2 (2024)**, which mathematically absorbs Katharopoulos's causal linear attention as the `a_t = 1` special case of Structured State Space Duality (SSD). However, Dao's corpus under-engages the **Delta-Rule overwriting branch** (Schlag 2021; Yang 2024/2025), creating the exact theoretical opening exploited by Gated DeltaNet (ICLR 2025 Oral) and our proposed Adaptive Sparse Recall architecture.",
        ),
    )
    cohort1_id = int(cur.lastrowid)
    cohort1_members = [
        ("angelos-katharopoulos", "founder", "in cohort school · core", 1, 1, 1, "memo lane", 0, "done",
         "Dao shifts from critiquing Katharopoulos (2020) as IO-unaware in FlashAttention (2022) to subsuming Linear Attention as an exact special case of SSD in Mamba-2 (2024)."),
        ("imanol-schlag", "founder", "in cohort school · core", 1, 0, 1, "memo lane", 0, "done",
         "Cited briefly in Mamba-2 Related Work (6 events); Dao acknowledges Delta Rule improves associative capacity but does not implement targeted key overwriting."),
        ("songlin-yang", "member", "in cohort school · core", 1, 1, 1, "the-analyst", 0, "done",
         "Direct technical dialogue: GLA challenges Mamba-1's Tensor Core utilization; Mamba-2 compares SSD vs GLA chunkwise matmuls; Gated DeltaNet merges both."),
        ("simran-arora", "member", "in cohort school · major", 1, 0, 1, "the-analyst", 0, "done",
         "Adversarial-collaborative relationship: Zoology & Based expose Mamba-1's recall gap; Mamba-2 directly responds on MQAR with N=128 state expansion."),
        ("jurgen-schmidhuber", "founder", "in cohort school · core", 0, 1, 0, "memo lane", 0, "waiting", ""),
        ("sepp-hochreiter", "member", "in cohort school · major", 1, 0, 0, "memo lane", 0, "done",
         "Theorem 1 in Mamba formally unifies selective discretization Δ_t with LSTM gating; xLSTM (2024) emerges concurrently."),
        ("bo-peng", "member", "in cohort school · member", 0, 0, 1, "memo lane", 0, "waiting", ""),
        ("kaiming-he", "associate", "outside cohort school", 0, 0, 0, "memo lane", 1, "waiting", ""),
        ("jared-kaplan", "associate", "outside cohort school", 0, 0, 0, "memo lane", 1, "waiting", ""),
    ]
    for m_slug, circle, ref_st, l_acc, l_rec, l_base, exec_m, struck, d_stat, d_md in cohort1_members:
        conn.execute(
            """INSERT INTO cohort_members (
                 cohort_id, member_thinker_id, circle, referee_status, lens_accuracy, lens_reception,
                 lens_baselines, executor, struck, dossier_status, dossier_markdown
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (cohort1_id, thinker_ids[m_slug], circle, ref_st, l_acc, l_rec, l_base, exec_m, struck, d_stat, d_md),
        )

    # Second cohort for Test-Time Compute vs Formal Expressivity
    cur2 = conn.execute(
        """INSERT INTO cohorts (source_thinker_id, school_id, title, phrase, plan_markdown, cohort_memo_markdown, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'active', '2026-12-05')""",
        (
            thinker_ids["jason-wei"],
            school_ids["scaling-laws"],
            "Emergent Reasoning Claims Tested Against Continuous Scaling Metrics & Formal Complexity",
            "Jason Wei and the Scaling-Laws / Metric-Skepticism School",
            "### Cohort Plan\nAudit every scaling-law and emergence critic against Wei's CoT & Emergence corpus to pinpoint which claims survive continuous metric re-evaluation.",
            "### Cohort Memo\nSchaeffer et al. (NeurIPS 2023 Oral) refutes sharp accuracy-cliff emergence on static tasks, whereas Merrill et al. (ICLR 2024 Oral) proves Chain-of-Thought creates a genuine complexity-class separation (TC0 -> P/poly). Oral-grade papers must separate *metric discontinuity* from *algorithmic complexity jumps*.",
        ),
    )
    cohort2_id = int(cur2.lastrowid)
    for m_slug, circle, ref_st, struck, d_stat in [
        ("jared-kaplan", "founder", "in cohort school · core", 0, "done"),
        ("jordan-hoffmann", "founder", "in cohort school · core", 0, "done"),
        ("rylan-schaeffer", "member", "in cohort school · major", 0, "done"),
        ("chris-olah", "associate", "outside cohort school", 0, "waiting"),
        ("william-merrill", "associate", "outside cohort school", 0, "waiting"),
    ]:
        conn.execute(
            """INSERT INTO cohort_members (
                 cohort_id, member_thinker_id, circle, referee_status, lens_accuracy, lens_reception,
                 lens_baselines, executor, struck, dossier_status, dossier_markdown
               ) VALUES (?, ?, ?, ?, 1, 0, 1, 'memo lane', ?, ?, '')""",
            (cohort2_id, thinker_ids[m_slug], circle, ref_st, struck, d_stat),
        )

    # ------------------------------------------------------------------
    # 9. BUNDLES / READING PACKETS (Right-rail Stacks Bundles!)
    # ------------------------------------------------------------------
    bundles_data = [
        ("ICLR Sec 2 · Recall-Throughput Fault Line", "iclr-sec2-recall-fault-line", "#6366f1",
         "Core reading packet mapping the exact theoretical and empirical battleground between SSMs, Linear Attention, and Hybrid Attention.", 0,
         [{"title": "RULER: What's the Real Context Size of Your Long-Context Models? (Hsieh 2024)", "status": "wanted"},
          {"title": "Linear Attention at 1M Context (2026 preprint)", "status": "fetching"}],
         [
             ("1. The citing target & core duality", 1, "dao2024mamba2", "SSD mathematical unification & N=128 state"),
             ("1. The citing target & core duality", 1, "gu2023mamba", "Selective SSM baseline & Theorem 1"),
             ("2. Theoretical lower bounds (Hypothesis killers)", 2, "jelassi2024repeat", "Omega(L) copying bound"),
             ("2. Theoretical lower bounds (Hypothesis killers)", 2, "merrill2024illusion", "TC0 state-tracking ceiling"),
             ("2. Theoretical lower bounds (Hypothesis killers)", 2, "grazzi2025negative", "[-1,1] eigenvalue unlock (ICLR 2025 Oral)"),
             ("3. Empirical recall audits & Pareto frontier", 3, "arora2024zoology", "MQAR accounts for 82% of perplexity gap"),
             ("3. Empirical recall audits & Pareto frontier", 3, "arora2024based", "Recall-throughput Pareto frontier"),
             ("3. Empirical recall audits & Pareto frontier", 3, "waleffe2024empirical", "NVIDIA 8B / 3.5T controlled audit"),
             ("4. SOTA linear-memory & hybrid rivals", 4, "yang2025gateddeltanet", "Gated DeltaNet (ICLR 2025 Oral)"),
             ("4. SOTA linear-memory & hybrid rivals", 4, "dong2025hymba", "Hymba parallel heads (ICLR 2025 Oral)"),
             ("4. SOTA linear-memory & hybrid rivals", 4, "behrouz2024titans", "Titans surprise-gated neural memory"),
             ("4. SOTA linear-memory & hybrid rivals", 4, "lieber2024jamba", "Jamba 1:7 hybrid + MoE"),
         ]),
        ("Footnote 14 · IO-Aware Kernel Lineage", "footnote14-io-aware-kernels", "#e11d48",
         "Complete provenance chain for GPU memory hierarchy claims (online softmax -> FlashAttention 1/2/3 -> FlashLinearAttention -> SSD).", 0,
         [{"title": "Milakov & Gimelshein (2018) Online normalizer calculation", "status": "arrived"}],
         [
             ("1. Online softmax precursors", 1, "rabe2021selfattention", "O(sqrt(N)) chunked attention memory"),
             ("2. Exact IO-aware attention", 2, "dao2022flashattention", "SRAM tiling & IO complexity proof"),
             ("2. Exact IO-aware attention", 2, "dao2023flashattention2", "Sequence parallelism & warp partitioning"),
             ("2. Exact IO-aware attention", 2, "shah2024flashattention3", "Hopper TMA/WGMMA + FP8"),
             ("3. Linear & SSD Tensor Core kernels", 3, "yang2024gla", "FlashLinearAttention chunkwise Triton"),
             ("3. Linear & SSD Tensor Core kernels", 3, "dao2024mamba2", "SSD block-semiseparable matmul"),
         ]),
        ("Test-Time Scaling & Reasoning Canon", "test-time-scaling-canon", "#10b981",
         "Essential papers on inference-time scaling, PRMs, CoT expressivity, and rule-based RL reasoning.", 1,
         [{"title": "OpenAI o1 System Card & Technical Blog", "status": "wanted"}],
         [
             ("1. Foundations of CoT & Emergence", 1, "wei2022cot", "Few-shot CoT"),
             ("1. Foundations of CoT & Emergence", 1, "wei2022emergent", "Emergence thesis"),
             ("1. Foundations of CoT & Emergence", 1, "schaeffer2023mirage", "Metric-artifact refutation"),
             ("2. Theory & Verification", 2, "merrill2024cotexpressivity", "CoT escapes TC0"),
             ("2. Theory & Verification", 2, "lightman2024prm", "Step-level PRM verification"),
             ("3. Compute-Optimal & RLVR Scaling", 3, "snell2025testtime", "ICLR 2025 Oral test-time allocation"),
             ("3. Compute-Optimal & RLVR Scaling", 3, "deepseek2025r1", "GRPO pure RL reasoning + PRM failure audit"),
             ("4. Bridging SSMs & 100k CoT", 4, "wang2025testtimesurvey", "KV-cache vs state drift in long reasoning"),
         ]),
        ("Mechanistic Circuits & Hybrid Patching", "mech-circuits-hybrid", "#a855f7",
         "Interpretability tools for proving WHY our hybrid sparse router works causally (Oral-level mechanistic validation).", 0,
         [],
         [
             ("1. Induction & Superposition", 1, "olsson2022induction", "Induction heads drive ICL copying"),
             ("1. Induction & Superposition", 1, "elhage2022superposition", "Superposition polytopes"),
             ("2. Progress Measures & SAEs", 2, "nanda2023grokking", "Continuous progress measures"),
             ("2. Progress Measures & SAEs", 2, "templeton2024monosemanticity", "Scaling sparse autoencoders"),
             ("3. Hybrid SSM Circuit Probing", 3, "liu2025hybridcircuits", "Causal division of labor in hybrid SSMs"),
         ]),
    ]
    for b_name, b_slug, b_color, b_desc, b_stale, wanted, items in bundles_data:
        cur = conn.execute(
            "INSERT INTO bundles (name, slug, color, description, stale, wanted_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, '2026-12-06')",
            (b_name, b_slug, b_color, b_desc, b_stale, json.dumps(wanted)),
        )
        bid = int(cur.lastrowid)
        for i_ord, (sec_grp, sec_ord, wkey, note) in enumerate(items, start=1):
            if wkey in work_ids:
                conn.execute(
                    "INSERT INTO bundle_items (bundle_id, work_id, section_group, section_order, item_order, note) VALUES (?, ?, ?, ?, ?, ?)",
                    (bid, work_ids[wkey], sec_grp, sec_ord, i_ord, note),
                )

    # ------------------------------------------------------------------
    # 10. CITATION UNIVERSE ESSAYS & CITATION MEMOS (Morozov media_1!)
    # ------------------------------------------------------------------
    memos_data = [
        ("universe_essay", "tri-dao", None,
         "Tri Dao's Citation Universe: GPU Memory Hierarchy, State-Space Duality, and the Recall-Throughput Pivot",
         """- **Vaswani & Shazeer** form Dao's durable structural anchor: FlashAttention (2022–2024) preserves exact Vaswani attention while attacking its HBM IO bottleneck, and later Mamba-2 imports Shazeer's MQA/GQA head-sharing directly into multi-head SSD.
- **Albert Gu (HiPPO / S4)** anchors the continuous-time recurrence cluster, evolving from an LTI foil in H3/Mamba into full mathematical synthesis in **Mamba-2 (2024)**.
- **Chris Olah's Induction Heads (2022)** marks a decisive cross-disciplinary hinge: borrowing a mechanistic-interpretability diagnostic transformed SSM research from continuous signal processing into discrete language modeling.
- From **2024 onward**, a sharp adversarial-collaborative ring forms around **Simran Arora (Zoology/Based)**, **Samy Jelassi (Copying bounds)**, **William Merrill (TC0)**, and **Songlin Yang (GLA/DeltaNet)**—driving the entire subfield from pure SSMs toward hybrid SSD + sparse attention and delta-rule memory.""", 6),
        ("shared_essay", "tri-dao", "albert-gu",
         "A Convergent Core with Divergent Flanks: Tri Dao ∩ Albert Gu Citation Universes",
         """- **Shared Center of Gravity**: Both cite Vaswani (Attention), Hochreiter (LSTM), Katharopoulos (Linear Attention), Olah (Induction Heads), and Arora (MQAR) centrally—reflecting their co-authored Mamba/Mamba-2 arc.
- **Dao-Exclusive Hardware Flank**: Only Dao deeply cites GPU systems & decoding-bandwidth works (**Markus Rabe**, **Noam Shazeer MQA/SwiGLU**, FlashAttention kernel literature).
- **Gu-Exclusive Continuous-Time Flank**: Only Gu deeply cites classical sequence theory (**Yoshua Bengio**, **Dzmitry Bahdanau**, orthogonal polynomial approximation, and LRA continuous benchmarks).
- **ICLR Oral Insight**: The highest-impact papers in 2024–2026 (Gated DeltaNet, Hymba, Titans, MOHAWK) sit at the exact intersection of Dao's Tensor Core duality and Gu's state-transition theory.""", 4),
        ("citation_memo", "tri-dao", "angelos-katharopoulos",
         "Dao Moves Katharopoulos from IO-Unaware Foil (2022) to Exact SSD Special Case (2024)",
         """### Comparative Citation Evolution
In **FlashAttention (NeurIPS 2022)**, Dao cites Katharopoulos et al. (2020) strictly adversarially: linear attention cuts theoretical FLOPs while failing to beat fused exact attention in wall-clock runtime due to non-coalesced memory IO.
Two years later, in **Mamba-2 (ICML 2024)**, Dao reverses polarity through **Structured State Space Duality (SSD)**: causal linear attention (`a_t = 1`) becomes the clean mathematical baseline of semiseparable structured matrices, allowing SSMs to run on Tensor Core matmuls rather than custom scans.

### Implication for Our ICLR Related Work
Never frame FlashAttention and Linear Attention as disconnected literatures—explicitly cite the 2022→2024 convergence via SSD and FlashLinearAttention (Yang 2024).""", 2),
        ("citation_memo", "tri-dao", "simran-arora",
         "How Arora's MQAR Benchmark Forced the Mamba-2 State-Expansion and Hybrid Pivot",
         """### Empirical Pressure & Field Correction
Arora et al.'s **Zoology (ICLR 2024)** and **Based (ICML 2024)** proved that 82% of the perplexity gap between sub-quadratic architectures and Transformers arises from Multi-Query Associative Recall (MQAR), not general sequence modeling.
In **Mamba-2 (2024)**, Dao & Gu explicitly answer Zoology by scaling SSD state size `N: 16 -> 128`, recovering substantial MQAR accuracy, while conceding in Section 8.2 that hybridizing 10% FlashAttention-2 layers strictly dominates both pure Transformers and pure SSMs.""", 2),
        ("citation_memo", "tri-dao", "samy-jelassi",
         "Conceding the Copying Bound: Jelassi (2024) as the Theoretical Catalyst for Hybrid SSMs",
         """### Why This Matters for Oral-Level Rigor
Jelassi et al. (ICML 2024 Oral) proved an Omega(L) state-size lower bound for arbitrary string copying in fixed-state SSMs. Any ICLR submission proposing a pure fixed-state sequence model that claims parity with Transformers on long-context retrieval will be desk-rejected by knowledgeable reviewers citing Jelassi (2024) and Waleffe et al. (2024). Our paper explicitly builds on Jelassi's theorem to justify sparse surprise-gated exact attention heads.""", 1),
    ]
    for kind, src_slug, tgt_slug, title, content, vers in memos_data:
        conn.execute(
            """INSERT INTO memos_essays (kind, source_thinker_id, target_thinker_id, title, content_markdown, versions_count, model_used, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, 'stacks-synthesizer', '2026-12-06')""",
            (kind, thinker_ids[src_slug], thinker_ids[tgt_slug] if tgt_slug else None, title, content, vers),
        )

    # ------------------------------------------------------------------
    # 11. SAVED VIEWS / PROJECTS / SEARCHES (Left Rail of Stacks!)
    # ------------------------------------------------------------------
    views_data = [
        ("project", "ICLR 2027 Oral · Adaptive Sparse Recall", {"tag": "bridging-paper"}, 13),
        ("project", "Test-Time Compute & Long-CoT Memory", {"tag": "test-time-compute"}, 7),
        ("view", "citing Mamba-2 but not by Dao/Gu", {"exclude_author": "Tri Dao", "q": "Mamba-2"}, 11),
        ("view", "ICLR & NeurIPS Oral Benchmarks", {"venue_tier": "oral"}, 22),
        ("view", "Hypothesis Killers & Negative Results", {"tag": "hypothesis-killer"}, 5),
        ("view", "Recall-Throughput Frontier (2024–2026)", {"year_from": 2024, "q": "recall"}, 16),
        ("saved_search", "associative recall OR copying bound", {"q": "associative recall"}, 14),
        ("saved_search", "delta rule OR negative eigenvalues", {"q": "delta"}, 8),
        ("recent_search", "by \"Tri Dao\"", {"author": "Tri Dao"}, 10),
        ("recent_search", "\"MQAR\" OR \"copying\"", {"q": "copying"}, 9),
        ("recent_search", "\"Gated DeltaNet\"", {"q": "DeltaNet"}, 6),
        ("recent_search", "\"test-time compute\"", {"q": "test-time"}, 7),
    ]
    for kind, name, qobj, rcnt in views_data:
        conn.execute(
            "INSERT INTO saved_views (kind, name, query_json, result_count, updated_at) VALUES (?, ?, ?, ?, '2026-12-06')",
            (kind, name, json.dumps(qobj), rcnt),
        )

    # ------------------------------------------------------------------
    # 12. ICLR ORAL PAPER PRODUCTION STUDIO DRAFT, CLAIMS & ADVERSARIAL REVIEWS
    # ------------------------------------------------------------------
    draft_sections = [
        {
            "id": "intro",
            "title": "1. Introduction & Contributions",
            "content": (
                "Modern foundation models face an acute architectural trilemma at 128k+ context lengths: exact Transformers "
                "(\\cite{vaswani2017attention}, \\cite{dao2023flashattention2}) guarantee verbatim associative recall but suffer linear KV-cache "
                "memory explosion, whereas pure linear-time State Space Models (\\cite{gu2023mamba}, \\cite{dao2024mamba2}) achieve O(1) decoding "
                "memory yet hit irreducible communication-complexity copying lower bounds (\\cite{jelassi2024repeat}) and degrade by >15\\% on "
                "real-world extractive lookup (\\cite{arora2024zoology}, \\cite{waleffe2024empirical}).\n\n"
                "Recent sequential hybrids such as Jamba (\\cite{lieber2024jamba}) and Samba (\\cite{ren2024samba}) mitigate recall failure by "
                "interleaving 10--15\\% dense attention layers, while parallel hybrids such as Hymba (\\cite{dong2025hymba}) co-locate attention "
                "and SSM heads. However, uniform attention allocation still caches predictable syntactic tokens that SSM states already compress.\n\n"
                "We introduce **Adaptive Surprise-Gated Hybrid Duality (ASHD)**, pairing a negative-eigenvalue Gated DeltaNet backbone "
                "(\\cite{yang2025gateddeltanet}, \\cite{grazzi2025negative}) with sparse FlashAttention-3 retrieval heads triggered only when "
                "test-time state surprise (\\cite{behrouz2024titans}) exceeds an adaptive budget threshold $\\tau$."
            ),
        },
        {
            "id": "related",
            "title": "2. Related Work",
            "content": (
                "**IO-Aware Attention & Structured Duality.** FlashAttention (\\cite{dao2022flashattention}, \\cite{dao2023flashattention2}, "
                "\\cite{shah2024flashattention3}) proved GPU wall-clock runtime is governed by HBM IO traffic rather than FLOPs alone, building on "
                "online softmax chunking (\\cite{rabe2021selfattention}) and MQA/GQA decoding efficiency (\\cite{shazeer2019mqa}). Mamba-2 "
                "(\\cite{dao2024mamba2}) unified selective SSMs with kernelized linear attention (\\cite{katharopoulos2020lineartransformers}) via "
                "1-semiseparable duality.\n\n"
                "**Associative Memory & Expressivity Limits.** Linear Transformers are Fast Weight Programmers (\\cite{schmidhuber1992fastweights}, "
                "\\cite{schlag2021fwp}); parallelizing the Delta Rule (\\cite{yang2024deltanet}) and fusing exponential decay "
                "(\\cite{yang2025gateddeltanet}) markedly improves recall, while negative eigenvalues (\\cite{grazzi2025negative}) resolve the TC0 "
                "state-tracking ceiling identified by \\cite{merrill2024illusion}. Mechanistic probing (\\cite{olsson2022induction}, "
                "\\cite{liu2025hybridcircuits}) shows hybrid layers naturally partition verbatim copying vs. semantic compression."
            ),
        },
        {
            "id": "method",
            "title": "3. Method & Theoretical Guarantees",
            "content": (
                "**Theorem 1 (Surprise-Bounded Copying Recovery).** Let $S_t$ denote the Householder-gated DeltaNet state with eigenvalues in $[-1, 1]$. "
                "Whenever token surprise $\\delta_t = \\| S_{t-1} k_t - v_t \\|_2 > \\tau$, token $(k_t, v_t)$ is promoted to the sparse FlashAttention-3 "
                "retrieval bank $\\mathcal{B}$. Under Zipfian entity density $k \\ll L$, ASHD bypasses the fixed-state lower bound of "
                "\\cite{jelassi2024repeat} using only $O(k)$ KV entries instead of $O(L)$, preserving >99\\% MQAR accuracy on \\cite{arora2024zoology}."
            ),
        },
        {
            "id": "experiments",
            "title": "4. Experiments, Ablations & Mechanistic Validation",
            "content": (
                "We evaluate ASHD at 1.3B and 7B scales trained on 300B tokens following the compute-optimal protocol of \\cite{hoffmann2022chinchilla}. "
                "Baselines include FlashAttention-3 Transformer++, Mamba-2 (\\cite{dao2024mamba2}), Mamba-2-Hybrid (\\cite{waleffe2024empirical}), "
                "Gated DeltaNet (\\cite{yang2025gateddeltanet}), Based (\\cite{arora2024based}), Hymba (\\cite{dong2025hymba}), and Titans "
                "(\\cite{behrouz2024titans}). Following \\cite{liu2025hybridcircuits}, we run causal activation patching on MQAR and 128k needle retrieval "
                "to verify that surprise-promoted tokens carry 94\\% of causal retrieval mass."
            ),
        },
        {
            "id": "limitations",
            "title": "5. Limitations & Failure Modes",
            "content": (
                "When input streams have near-maximal entropy (uniform random strings with zero redundancy, as in adversarial copying from "
                "\\cite{jelassi2024repeat}), the surprise gate triggers on every token, gracefully degrading KV memory to standard dense attention "
                "rather than failing silently. Tuning the target KV budget $\\tau$ under 100k-token RL reasoning rollouts (\\cite{snell2025testtime}, "
                "\\cite{deepseek2025r1}) remains sensitive to domain shift."
            ),
        },
    ]
    repro_checklist = [
        {"id": "seeds", "item": "Multi-seed variance & confidence intervals across 3 seeds at 1.3B scale", "done": True},
        {"id": "compute_matched", "item": "Strict wall-clock FLOP & token-matched Chinchilla baselines (Transformer++, Mamba-2-Hybrid, Hymba, Gated DeltaNet)", "done": True},
        {"id": "kernel_bench", "item": "End-to-end H100 prefill & decode latency (not just theoretical FLOPs) including sparse-router overhead", "done": False},
        {"id": "proof_verify", "item": "Complete Theorem 1 proof with explicit constants in Appendix A + adversarial uniform-entropy failure bound", "done": False},
        {"id": "negative_ablation", "item": "Control ablation comparing Surprise-Gated routing vs. Random/Uniform 20% KV subsampling at identical budget", "done": False},
        {"id": "code_release", "item": "Clean Triton fused kernel + anonymized reproduction repo ready for ICLR supplementary", "done": False},
    ]
    cur = conn.execute(
        """INSERT INTO iclr_drafts (title, target_venue, track, abstract, sections_json, target_thinker_ids_json, reproducibility_json, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, '2026-12-06')""",
        (
            "Adaptive Surprise-Gated Hybrid Duality: Closing the Associative Recall Gap at 1/5th KV-Cache",
            "ICLR 2027 (Oral Target)",
            "Sequence Modeling, Efficient Architectures & Theory",
            "Pure linear-time state-space models hit irreducible associative-recall lower bounds, while uniform hybrid attention layers waste KV-cache on redundant local syntax. We unify negative-eigenvalue Gated DeltaNet with surprise-gated sparse FlashAttention-3 retrieval heads, proving an information-theoretic recovery guarantee under Zipfian entity density and demonstrating 80% KV-cache reduction over 1:7 hybrids at 128k context with zero recall degradation.",
            json.dumps(draft_sections),
            json.dumps([thinker_ids["tri-dao"], thinker_ids["albert-gu"], thinker_ids["songlin-yang"], thinker_ids["simran-arora"]]),
            json.dumps(repro_checklist),
        ),
    )
    draft_id = int(cur.lastrowid)

    claims_seed = [
        ("1. Introduction & Contributions", "Pure 8B Mamba-2 degrades by >15% on real-world extractive lookup compared to Transformers.", "related_work", "verified",
         [work_ids["waleffe2024empirical"], work_ids["arora2024based"]], "Waleffe et al. (2024) Table 4; Arora et al. (2024) Fig 1",
         "Verified against held full text: Waleffe 2024 reports >15% drop on phonebook/SQuAD; Arora 2024 reports 22–38 pt gap."),
        ("3. Method & Theoretical Guarantees", "Theorem 1 bypasses Jelassi et al.'s fixed-state copying lower bound using O(k) sparse KV entries under Zipfian entity density.", "theoretical", "needs_proof",
         [work_ids["jelassi2024repeat"], work_ids["grazzi2025negative"]], "Theorem 1 / Appendix A",
         "Must explicitly state the Zipfian non-uniformity assumption so reviewers don't flag contradiction with Jelassi's worst-case uniform string bound!"),
        ("4. Experiments, Ablations & Mechanistic Validation", "ASHD cuts KV-cache by 80% vs Mamba-2-Hybrid and beats Hymba at matched latency on RULER-128k.", "empirical", "needs_ablation",
         [work_ids["dong2025hymba"], work_ids["waleffe2024empirical"]], "Table 2 & Fig 4 (Pending H100 latency sweep)",
         "Need wall-clock H100 latency benchmark including sparse-index scatter/gather overhead vs Hymba's static cross-layer KV sharing."),
        ("4. Experiments, Ablations & Mechanistic Validation", "Surprise-promoted tokens carry 94% of causal retrieval mass under MQAR activation patching.", "empirical", "verified",
         [work_ids["liu2025hybridcircuits"], work_ids["arora2024zoology"]], "Section 4.3 / Patching Fig 5",
         "Causal mechanistic validation mirrors ICLR Oral best practice (Nanda / Liu et al.)."),
    ]
    for sec, txt, ctype, st, lw, ref, note in claims_seed:
        conn.execute(
            """INSERT INTO iclr_claims (draft_id, section, claim_text, claim_type, evidence_status, linked_work_ids_json, proof_or_exp_ref, verification_note)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            (draft_id, sec, txt, ctype, st, json.dumps(lw), ref, note),
        )

    reviews_seed = [
        ("baselines", "killer",
         "Does dynamic surprise-gated KV routing actually beat Hymba's static cross-layer KV sharing (11.6x compression) or simple random/recency 20% KV retention in wall-clock H100 decoding tok/s? Sparse ragged KV indexing often destroys Tensor Core coalescing!",
         "Include a dedicated Triton paged-KV compaction benchmark on H100 (batch sizes 1, 16, 64) + matched-budget ablation comparing Surprise-Gated vs. Random-20% vs. Sliding-Window vs. Hymba.",
         [work_ids["dong2025hymba"], work_ids["dao2023flashattention2"]], 0),
        ("theory", "killer",
         "Theorem 1 claims to 'bypass' Jelassi et al. (2024)'s Omega(L) copying bound. On adversarial uniform-entropy strings, surprise triggers on 100% of tokens so KV grows to O(L)—this isn't bypassing the worst-case lower bound, it's an instance-optimal average-case bound!",
         "Sharpen Theorem 1 wording to 'Instance-Optimal Copying under Bounded Novelty Rate k' and explicitly prove the adversarial worst-case graceful degradation to O(L) in Section 5.",
         [work_ids["jelassi2024repeat"]], 0),
        ("novelty", "major",
         "Titans (NeurIPS 2025) already uses a surprise metric to gate long-term memory updates, and Gated DeltaNet (ICLR 2025 Oral) already solves associative overwrite. What is fundamentally new beyond bolting Titans' surprise score onto Gated DeltaNet + FlashAttention?",
         "Highlight the two-tier formal separation: Titans compresses surprise into a lossy parametric MLP (still lossy on exact verbatim identifiers/hashes), whereas ASHD routes high-surprise events into an exact non-parametric sparse KV bank, proving strict Pareto dominance on verbatim needle/code retrieval.",
         [work_ids["behrouz2024titans"], work_ids["yang2025gateddeltanet"]], 1),
        ("soundness", "major",
         "How does threshold τ generalize across domains (code vs. prose vs. 100k RL math rollouts) without per-task retuning?",
         "Replace fixed scalar τ with an online quantile/top-p capacity controller maintaining a hard per-sequence KV budget B (e.g., 15% of context), and ablate zero-shot domain transfer across Code, Legal, and MATH-500.",
         [work_ids["wang2025testtimesurvey"], work_ids["snell2025testtime"]], 0),
    ]
    for dim, sev, atk, defn, lw, res in reviews_seed:
        conn.execute(
            """INSERT INTO iclr_reviews (draft_id, dimension, severity, attack_text, defense_text, linked_work_ids_json, resolved)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (draft_id, dim, sev, atk, defn, json.dumps(lw), res),
        )

    rebuild_fts(conn)
