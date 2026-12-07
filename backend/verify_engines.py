import asyncio
from app.db import db_session, init_db
from app.seed_ml_corpus import seed_if_empty
from app.services.citation_engine import get_citation_ledger, get_citation_universe, get_shared_universe
from app.services.hypothesis_engine import list_cohorts_for_thinker, stress_test_hypothesis, verify_claim_passage
from app.services.iclr_studio import export_iclr_latex_and_bibtex, get_iclr_draft_workspace
from app.services.referee_engine import get_referee_entity_hub, run_cross_entity_analysis, run_verification_audit


async def main():
    init_db()
    with db_session() as conn:
        seeded = seed_if_empty(conn)
        print("Seeded:", seeded)

        def tid(slug: str) -> int:
            return int(conn.execute("SELECT id FROM thinkers WHERE slug = ?", (slug,)).fetchone()["id"])

        dao, gu, shazeer, arora, yang = tid("tri-dao"), tid("albert-gu"), tid("noam-shazeer"), tid("simran-arora"), tid("songlin-yang")

        u = get_citation_universe(conn, dao)
        print(f"Dao Universe: {u['summary']['total_events']} events, {u['summary']['total_persons']} persons, {len(u['works'])} works")
        assert u["summary"]["total_events"] > 100
        assert len(u["nodes"]) >= 12

        sh = get_shared_universe(conn, dao, gu)
        print(f"Dao n Gu: jaccard={sh['jaccard']}, onlyA={len(sh['only_a'])}, onlyB={len(sh['only_b'])}, shared_works={len(sh['shared_works'])}")
        assert len(sh["shared_persons"]) >= 5

        led = get_citation_ledger(conn, dao, arora)
        print(f"Ledger Dao->Arora: {led['total_events']} events, works={len(led['works_by_importance'])}, cited_back={led['cited_back']['events']}")
        assert led["total_events"] > 0

        coh = list_cohorts_for_thinker(conn, dao)
        print(f"Cohorts for Dao: {len(coh)}, active={coh[0]['active_total']}, engaged={coh[0]['engaged_count']}")
        assert len(coh) >= 1

        hub = get_referee_entity_hub(conn, dao)
        print(f"Referee hub: works={hub['thinker']['works_pct']}%, co-cited={len(hub['shared_thinkers'])}, schools={len(hub['shared_schools'])}")

        ca = run_cross_entity_analysis(conn, [dao, gu, shazeer, arora, yang], min_entities=2)
        print(f"Cross-analysis 5 entities: {ca['total_bridging']} bridging papers, breadth={ca['breadth_distribution']}")
        for p in ca["papers"][:5]:
            print(f"  -> {p['entities_hit']}/{p['entities_total']} {p['title'][:52]} | dist={p['distribution']} | bal={p['balance_pct']}% | rel={p['relevance']}")
        assert ca["total_bridging"] >= 8

        ver = run_verification_audit(conn)
        print(f"Verification: {ver['overall_status']} ({ver['avg_reference_extraction_pct']}%)")

        claim_res = await verify_claim_passage(
            conn,
            "Pure Mamba-2 completely eliminates the associative recall gap against Transformers at 8B scale (\\cite{dao2024mamba2}).",
            thinker_id=dao,
        )
        print(f"Claim Re-Reader verdict: {claim_res['verdict']} | flags={len(claim_res['flags'])} | matched_works={len(claim_res['matched_works'])}")

        st = await stress_test_hypothesis(conn, 1)
        print(f"Hypothesis H1 stress-test: support={len(st['supporting_evidence'])}, contra={len(st['contradicting_evidence'])}, scoop={len(st['scoop_risk'])}")

        ws = get_iclr_draft_workspace(conn, 1)
        print(f"ICLR Studio readiness: {ws['oral_readiness']} | cited={ws['citations']['total_cited']} | blind_spots={len(ws['blind_spots'])}")
        assert ws["citations"]["total_cited"] >= 10
        assert len(ws["citations"]["missing_keys"]) == 0

        exp = export_iclr_latex_and_bibtex(conn, 1)
        print(f"Export: {exp['verified_bib_count']} verified bib entries, latex={len(exp['latex'])} chars")
        assert exp["verified_bib_count"] == ws["citations"]["total_cited"]

    print("ALL BACKEND ENGINES VERIFIED SUCCESSFULLY!")


if __name__ == "__main__":
    asyncio.run(main())
