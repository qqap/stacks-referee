import os
import re
import sqlite3
from typing import Dict, Tuple
from urllib.parse import urlparse
import httpx


VALID_MODEL_RE = re.compile(r"^[A-Za-z0-9._-]{2,80}$")


def get_settings(conn: sqlite3.Connection) -> Dict[str, str]:
    rows = conn.execute("SELECT key, value FROM app_settings").fetchall()
    settings = {r["key"]: r["value"] for r in rows}
    defaults = {
        "llm_provider": os.environ.get("STACKS_LLM_PROVIDER", "agy-cli"),
        "llm_model": os.environ.get("STACKS_LLM_MODEL", "gemini-4-neon-high"),
        "llm_api_key": os.environ.get("GEMINI_API_KEY", os.environ.get("OPENAI_API_KEY", "")),
        "ollama_base_url": os.environ.get("OLLAMA_BASE_URL", "http://127.0.0.1:11434"),
        "openalex_email": os.environ.get("OPENALEX_EMAIL", "research@example.com"),
        "semantic_scholar_api_key": os.environ.get("S2_API_KEY", ""),
    }
    for k, v in defaults.items():
        if k not in settings or settings[k] == "":
            settings[k] = v
    return settings


def _safe_model(model: str, default: str) -> str:
    m = (model or default).strip()
    return m if VALID_MODEL_RE.fullmatch(m) else default


def _safe_local_ollama_url(raw: str) -> str:
    parsed = urlparse((raw or "http://127.0.0.1:11434").strip())
    if parsed.scheme != "http" or (parsed.hostname or "").lower() not in {"127.0.0.1", "localhost"}:
        raise ValueError("Ollama endpoint restricted strictly to localhost/127.0.0.1")
    port = parsed.port or 11434
    return f"http://{parsed.hostname}:{port}"


async def synthesize_with_llm(
    conn: sqlite3.Connection,
    system_prompt: str,
    user_prompt: str,
    fallback_text: str,
) -> Tuple[str, str]:
    """
    Calls the configured LLM provider (prioritizing google-antigravity SDK with gemini-4-neon);
    falls back cleanly to deterministic graph synthesis when unconfigured.
    """
    cfg = get_settings(conn)
    provider = (cfg.get("llm_provider") or "agy-cli").lower().strip()
    api_key = (cfg.get("llm_api_key") or os.environ.get("GEMINI_API_KEY", "")).strip()
    model = (cfg.get("llm_model") or "gemini-4-neon-high").strip()

    if provider == "none" or (provider in {"agy-sdk", "gemini", "openai", "anthropic"} and not api_key):
        return fallback_text, "deterministic-engine"

    try:
        if provider == "agy-cli" and os.environ.get("STACKS_DISABLE_AGY_CLI_IN_TESTS", "0") != "1":
            from app.services.research_agent import resolve_agy_cli_model_slug, run_agy_cli_headless

            slug = resolve_agy_cli_model_slug(model, "high")
            full_p = f"{system_prompt}\n\nDo NOT invoke shell or file tools.\n\n{user_prompt}"
            res = await run_agy_cli_headless(full_p, slug, timeout_seconds=120)
            if res and res.get("response"):
                return res["response"], f"agy-credits:{res['model_slug']}"

        if provider == "agy-sdk":
            import google.antigravity as ga

            m = _safe_model(model, "gemini-4-neon")
            target = ga.ModelTarget(
                name=m,
                endpoint=ga.GeminiAPIEndpoint(
                    api_key=api_key,
                    options=ga.GeminiModelOptions(thinking_level=ga.ThinkingLevel.MEDIUM),
                ),
            )
            agent_cfg = ga.LocalAgentConfig(
                model=target,
                system_instructions=system_prompt,
                capabilities=ga.CapabilitiesConfig(enable_subagents=False, enabled_tools=[]),
                workspaces=[],
            )
            async with ga.Agent(agent_cfg) as agent:
                resp = await agent.chat(user_prompt)
                chunks = []
                async for tok in resp:
                    chunks.append(tok)
                text = "".join(chunks).strip()
                if text:
                    return text, f"agy-sdk:{m}"

        async with httpx.AsyncClient(timeout=45.0, follow_redirects=False) as client:
            if provider == "gemini":
                m = _safe_model(model, "gemini-4-neon")
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{m}:generateContent"
                payload = {
                    "systemInstruction": {"parts": [{"text": system_prompt}]},
                    "contents": [{"parts": [{"text": user_prompt}]}],
                    "generationConfig": {"thinkingConfig": {"thinkingLevel": "HIGH"}},
                }
                resp = await client.post(url, headers={"x-goog-api-key": api_key}, json=payload)
                if resp.status_code == 200:
                    data = resp.json()
                    parts = data.get("candidates", [{}])[0].get("content", {}).get("parts", [])
                    text = "\n".join(p.get("text", "") for p in parts if p.get("text") and not p.get("thought"))
                    if text.strip():
                        return text.strip(), f"gemini:{m}"

            elif provider == "openai":
                m = _safe_model(model, "gpt-4.1")
                resp = await client.post(
                    "https://api.openai.com/v1/chat/completions",
                    headers={"Authorization": f"Bearer {api_key}"},
                    json={
                        "model": m,
                        "messages": [
                            {"role": "system", "content": system_prompt},
                            {"role": "user", "content": user_prompt},
                        ],
                        "temperature": 0.25,
                    },
                )
                if resp.status_code == 200:
                    text = resp.json()["choices"][0]["message"]["content"]
                    if text.strip():
                        return text.strip(), f"openai:{m}"

            elif provider == "anthropic":
                m = _safe_model(model, "claude-sonnet-4-20250514")
                resp = await client.post(
                    "https://api.anthropic.com/v1/messages",
                    headers={
                        "x-api-key": api_key,
                        "anthropic-version": "2023-06-01",
                    },
                    json={
                        "model": m,
                        "max_tokens": 2048,
                        "system": system_prompt,
                        "messages": [{"role": "user", "content": user_prompt}],
                    },
                )
                if resp.status_code == 200:
                    blocks = resp.json().get("content", [])
                    text = "\n".join(b.get("text", "") for b in blocks if b.get("type") == "text")
                    if text.strip():
                        return text.strip(), f"anthropic:{m}"

            elif provider == "ollama":
                base = _safe_local_ollama_url(cfg.get("ollama_base_url", "http://127.0.0.1:11434"))
                m = _safe_model(model, "llama3.1")
                resp = await client.post(
                    f"{base}/api/chat",
                    json={
                        "model": m,
                        "stream": False,
                        "messages": [
                            {"role": "system", "content": system_prompt},
                            {"role": "user", "content": user_prompt},
                        ],
                    },
                )
                if resp.status_code == 200:
                    text = resp.json().get("message", {}).get("content", "")
                    if text.strip():
                        return text.strip(), f"ollama:{m}"
    except Exception:
        pass

    return fallback_text, "deterministic-engine (fallback)"
