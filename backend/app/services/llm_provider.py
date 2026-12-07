import asyncio
import json
import os
import re
import sqlite3
import time
from typing import Any, AsyncIterator, Dict, List, Optional, Tuple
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
    thinking_level: str = "medium",
) -> Tuple[str, str]:
    """
    Calls the configured LLM provider (prioritizing agy-cli / google-antigravity SDK);
    falls back cleanly to deterministic graph synthesis when unconfigured.
    """
    cfg = get_settings(conn)
    return await _synthesize_with_cfg(cfg, system_prompt, user_prompt, fallback_text, thinking_level=thinking_level)


async def _synthesize_with_cfg(
    cfg: Dict[str, str],
    system_prompt: str,
    user_prompt: str,
    fallback_text: str,
    thinking_level: str = "medium",
) -> Tuple[str, str]:
    provider = (cfg.get("llm_provider") or "agy-cli").lower().strip()
    api_key = (cfg.get("llm_api_key") or os.environ.get("GEMINI_API_KEY", "")).strip()
    model = (cfg.get("llm_model") or "gemini-4-neon-high").strip()

    if provider == "none" or (provider in {"agy-sdk", "gemini", "openai", "anthropic"} and not api_key):
        return fallback_text, "deterministic-engine"

    try:
        if provider == "agy-cli" and os.environ.get("STACKS_DISABLE_AGY_CLI_IN_TESTS", "0") != "1":
            from app.services.research_agent import resolve_agy_cli_model_slug, run_agy_cli_headless

            base_model = re.sub(r"-(?:low|medium|high|xhigh)$", "", model.strip().lower())
            slug = resolve_agy_cli_model_slug(base_model, thinking_level)
            full_p = f"{system_prompt}\n\nDo NOT invoke shell or file tools.\n\n{user_prompt}"
            res = await run_agy_cli_headless(full_p, slug, timeout_seconds=90)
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
                    "generationConfig": {"thinkingConfig": {"thinkingLevel": thinking_level.upper() if thinking_level in {"low", "medium", "high"} else "MEDIUM"}},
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


async def stream_with_llm(
    cfg: Dict[str, str],
    system_prompt: str,
    user_prompt: str,
    fallback_text: str,
    *,
    thinking_level: str = "low",
    timeout_seconds: int = 90,
    task_label: str = "Synthesize scholarly analysis",
) -> AsyncIterator[Dict[str, Any]]:
    """
    Unified real-time streaming synthesis helper for inline citation forensics,
    memos, cohort dossiers, claim re-reading, and hypothesis stress-tests.
    Never holds a SQLite connection open; emits live steps, 1s heartbeats,
    thought_delta, text_delta, and a terminal `llm_done` payload.
    """
    t0 = time.monotonic()

    def elapsed_ms() -> int:
        return int((time.monotonic() - t0) * 1000)

    provider = (cfg.get("llm_provider") or "agy-cli").lower().strip()
    api_key = (cfg.get("llm_api_key") or os.environ.get("GEMINI_API_KEY", "")).strip()
    model = (cfg.get("llm_model") or "gemini-4-neon-high").strip()

    # Deterministic offline / test-mode fast path
    if (
        provider == "none"
        or (provider == "agy-cli" and os.environ.get("STACKS_DISABLE_AGY_CLI_IN_TESTS", "0") == "1")
        or (provider in {"agy-sdk", "gemini", "openai", "anthropic"} and not api_key)
    ):
        yield {
            "type": "step",
            "id": "llm",
            "title": f"{task_label} (Deterministic Graph Engine)",
            "status": "done",
            "detail": "Compiled directly from held citation-graph & FTS5 evidence",
            "elapsed_ms": elapsed_ms(),
        }
        yield {"type": "text_delta", "delta": fallback_text}
        yield {
            "type": "llm_done",
            "text": fallback_text,
            "thoughts": "",
            "model_used": "deterministic-engine",
            "duration_seconds": round(elapsed_ms() / 1000.0, 2),
            "usage": {},
        }
        return

    # Real-time streaming path via official sandboxed `agy -p --output-format stream-json`
    if provider == "agy-cli":
        from app.services.research_agent import (
            AGY_SANDBOX_DIR,
            resolve_agy_cli_binary,
            resolve_agy_cli_model_slug,
        )

        agy_bin = resolve_agy_cli_binary()
        if agy_bin:
            base_model = re.sub(r"-(?:low|medium|high|xhigh)$", "", model.strip().lower())
            cli_slug = resolve_agy_cli_model_slug(base_model, thinking_level)
            step_title = f"{task_label} · {cli_slug}"
            yield {
                "type": "step",
                "id": "llm",
                "title": step_title,
                "status": "running",
                "detail": "Connecting & reasoning over passage…",
                "elapsed_ms": elapsed_ms(),
            }
            full_prompt = f"{system_prompt}\n\nDo NOT invoke any shell, file, or web tools.\n\n{user_prompt}"
            AGY_SANDBOX_DIR.mkdir(parents=True, exist_ok=True)
            proc = await asyncio.create_subprocess_exec(
                agy_bin,
                "-p",
                full_prompt,
                "--model",
                cli_slug,
                "--output-format",
                "stream-json",
                "--disable-slash-commands",
                "--print-timeout",
                f"{timeout_seconds}s",
                cwd=str(AGY_SANDBOX_DIR),
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )

            chunks: List[str] = []
            thoughts: List[str] = []
            final_result: Optional[Dict[str, Any]] = None
            first_thought = False
            first_token = False
            deadline = time.monotonic() + float(timeout_seconds + 12)

            try:
                assert proc.stdout is not None
                while True:
                    if time.monotonic() > deadline:
                        yield {
                            "type": "step",
                            "id": "llm",
                            "title": step_title,
                            "status": "error",
                            "detail": f"Timed out after {timeout_seconds}s — using graph fallback",
                            "elapsed_ms": elapsed_ms(),
                        }
                        break
                    try:
                        line_b = await asyncio.wait_for(proc.stdout.readline(), timeout=1.0)
                    except asyncio.TimeoutError:
                        yield {
                            "type": "heartbeat",
                            "elapsed_ms": elapsed_ms(),
                            "phase": "streaming" if first_token else ("thinking" if first_thought else "connecting"),
                        }
                        if proc.returncode is not None:
                            break
                        continue

                    if not line_b:
                        break
                    line = line_b.decode("utf-8", errors="replace").strip()
                    if not line.startswith("{"):
                        continue
                    try:
                        evt = json.loads(line)
                    except Exception:
                        continue

                    ev_name = evt.get("event")
                    if ev_name == "step_update":
                        su = evt.get("step_update") or {}
                        th = su.get("thinking_delta") or su.get("thought_delta")
                        td = su.get("text_delta")
                        if th:
                            if not first_thought:
                                first_thought = True
                                yield {
                                    "type": "step",
                                    "id": "llm",
                                    "title": step_title,
                                    "status": "running",
                                    "detail": "Reasoning over passage & cited context…",
                                    "elapsed_ms": elapsed_ms(),
                                }
                            thoughts.append(str(th))
                            yield {"type": "thought_delta", "delta": str(th)}
                        if td:
                            if not first_token:
                                first_token = True
                                yield {
                                    "type": "step",
                                    "id": "llm",
                                    "title": step_title,
                                    "status": "running",
                                    "detail": "Streaming grounded analysis…",
                                    "elapsed_ms": elapsed_ms(),
                                }
                            chunks.append(str(td))
                            yield {"type": "text_delta", "delta": str(td)}
                    elif ev_name == "result":
                        final_result = evt.get("result") or {}

                await proc.wait()
            finally:
                if proc.returncode is None:
                    try:
                        proc.kill()
                    except Exception:
                        pass

            streamed = "".join(chunks).strip()
            final_text = str((final_result or {}).get("response") or "").strip() or streamed
            thoughts_txt = "".join(thoughts).strip()[:3000]
            if final_text:
                usage = (final_result or {}).get("usage") or {}
                out_t = int(usage.get("output_tokens") or 0)
                th_t = int(usage.get("thinking_tokens") or 0)
                dur = round(float((final_result or {}).get("duration_seconds") or (elapsed_ms() / 1000.0)), 2)
                detail = f"{dur}s · {out_t} out / {th_t} think tok" if out_t else f"{dur}s"
                yield {
                    "type": "step",
                    "id": "llm",
                    "title": step_title,
                    "status": "done",
                    "detail": detail,
                    "elapsed_ms": elapsed_ms(),
                }
                if not streamed:
                    yield {"type": "text_delta", "delta": final_text}
                yield {
                    "type": "llm_done",
                    "text": final_text,
                    "thoughts": thoughts_txt,
                    "model_used": f"agy-credits:{cli_slug} ({dur}s)",
                    "duration_seconds": dur,
                    "usage": usage,
                }
                return

            yield {
                "type": "step",
                "id": "llm",
                "title": step_title,
                "status": "error",
                "detail": "Fell back to deterministic citation analysis",
                "elapsed_ms": elapsed_ms(),
            }
            yield {"type": "text_delta", "delta": fallback_text}
            yield {
                "type": "llm_done",
                "text": fallback_text,
                "thoughts": "",
                "model_used": "deterministic-engine (fallback)",
                "duration_seconds": round(elapsed_ms() / 1000.0, 2),
                "usage": {},
            }
            return

    # Non-CLI providers (Gemini, OpenAI, Anthropic, Ollama, agy-sdk): run async with 1s heartbeats
    step_title = f"{task_label} · {provider}:{model}"
    yield {
        "type": "step",
        "id": "llm",
        "title": step_title,
        "status": "running",
        "detail": f"Requesting {provider}…",
        "elapsed_ms": elapsed_ms(),
    }
    task = asyncio.create_task(_synthesize_with_cfg(cfg, system_prompt, user_prompt, fallback_text, thinking_level=thinking_level))
    try:
        while not task.done():
            try:
                await asyncio.wait_for(asyncio.shield(task), timeout=1.0)
            except asyncio.TimeoutError:
                yield {"type": "heartbeat", "elapsed_ms": elapsed_ms(), "phase": "thinking"}
        text, model_used = await task
    finally:
        if not task.done():
            task.cancel()

    dur = round(elapsed_ms() / 1000.0, 2)
    yield {
        "type": "step",
        "id": "llm",
        "title": step_title,
        "status": "done",
        "detail": f"{dur}s · {model_used}",
        "elapsed_ms": elapsed_ms(),
    }
    yield {"type": "text_delta", "delta": text}
    yield {
        "type": "llm_done",
        "text": text,
        "thoughts": "",
        "model_used": model_used,
        "duration_seconds": dur,
        "usage": {},
    }
