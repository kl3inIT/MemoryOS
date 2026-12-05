# Chat, AI catalog, code execution and Voice

Interactive inference, model management, code execution and voice run in `memoryos-api` (not `memoryos-worker`). Detailed contracts live in [Chat](../specs/chat.md), [Model catalog](../specs/chat-models.md) and [Meetings](../specs/meeting.md).

## Chat execution and replay

- **In-API execution with bounded concurrency:** Turns run in `memoryos-api` without using the ingestion worker or its Redis work streams. Concurrency is bounded at 80 active turns globally and 3 per person (staying under provider limits); excess turns wait.
- **PostgreSQL authority + Redis Stream SSE replay:** PostgreSQL owns sessions, message branches, command identity, outcomes, run leases and model metadata. A TTL-bound per-reply Redis Stream (`memoryos:chat:stream:*`) supports live SSE and resume across API replicas; if replay expires or is lost, the browser resets to committed PostgreSQL history.
- **Local Stop:** Stop cancels the active turn in the process running it and persists partial or terminal outcome semantics.
- **Private Chat files:** Reuse `objectstorage`, `document` extraction and `retrieval::reading` while staying Chat-owned and owner-authorized. Excluded from general Search; sharing a transcript never grants access to private file bytes or passages.

## Personas, tools and execution modes

- **Single SQL predicate for Persona access:** Listing, session selection, turn admission and the model catalog all enforce `AgentAccessSql`. Revoking access fails the next turn admission while an already admitted turn keeps its captured context. Persona mutations lock the persona row and check its revision.
- **Tool gating:** `ChatTurnService` evaluates the session Persona's tool policy (`search`, `web_search`, `image_generation`, `code_interpreter`, attached MCP servers) under current authority before registering tools. External Web search/reading runs inside the same turn loop using encrypted Tenant connections and shares the answer-source store.
- **Deep research:** `ResearchExecutor` is the one Chat mode where MemoryOS drives the multi-step loop (clarification, plan, orchestrator cycles, up to 3 parallel research agents, final report) via single guarded `streamInference` calls inside the same turn lease, Stop scope and budget.
- **Code interpreter (`run_python`):** Calls the vendored `memoryos-interpreter` service (from Onyx `python-sandbox`) over the internal network with a shared API key ([ADR 0033](../decisions/0033-code-execution-through-memoryos-interpreter-again.md)). Each run starts a disposable, network-less executor container (also used for presentation preview conversion). Generated files are copied to Object Storage as owner-authorized Chat artifacts.

## AI model catalog and client leases

- **Ownership split:** `ai` owns Tenant providers, models, flow defaults, encrypted BYOK credentials (deployment AES key), request policies, client leases and System One connections (`ai.systemone`). `chat` owns Persona model selection (`ChatModelAccess`, `ChatModelSelector`) and bounded Persona projections.
- **Provider isolation:** `ai.openai` and `ai.anthropic` stay internal to `ai`, each with its own streaming client and cancellation transport. Hosted web search and reasoning surface to `chat` through the provider-neutral `ModelTurns.Listener`.
- **Lease and cancellation invariants:**
  - Resolve the native Embabel/Spring AI binding once per turn and acquire the bounded client lease from `ai` **outside** any database transaction.
  - Pre-reservation policy measures mandatory framing, bounded history and converted native requests before dispatch.
  - Raw HTTP cancellation must precede closing a blocked stream reader.
  - No vendored tokenizer assets or native tokenizer libraries ship in either deployable.
- **No self-hosted LLM serving:** Self-hosted vLLM serving (MEM-77) was removed on 2026-09-19; all Chat inference uses catalog providers.

## Voice and live transcription

- **Capability split:** `voice` owns Tenant voice connections, batch/live transcription and speech synthesis; `chat` owns per-member preferences (auto-send, auto-playback, speed).
- **WebSocket tickets:** The browser requests a one-use, purpose-bound **in-memory** ticket before opening a same-origin transcription/synthesis WebSocket; the handshake rechecks current membership and capability. Because tickets are process-local, multi-replica API deployments require sticky routing or a shared ticket store.
- **Audio & provider behavior:**
  - Browser captures PCM16 mono at 24 kHz.
  - Public OpenAI streams via Realtime (`gpt-live-transcribe`, turn detection disabled so no synthetic VAD boundaries) and falls back to batch transcription using the bounded in-memory connection recording if Realtime fails.
  - OpenAI-compatible and ElevenLabs use chunked/REST paths. Azure uses the Speech SDK (native library ships in the API image only) with REST fallback. Soniox (STT-only) streams over its realtime WebSocket with async file fallback.
  - Transcript frames carry a monotonic connection revision plus separate committed-final and utterance-boundary signals.
- **Retention rule:** `voice` never persists or logs audio or provider transcript text. By contrast, `meeting` retains owner-private meeting audio in Object Storage (live Ogg Opus chunks or uploaded file) until the meeting is deleted, serves it by byte range, and audits each listen.
