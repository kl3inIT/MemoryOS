# MemoryOS architecture

This document describes the architecture implemented by the current repository. Detailed behavior belongs in [specs](docs/specs), verification evidence in [test matrices](docs/tests), operating procedures in [runbooks](docs/runbooks), accepted rationale in [ADRs](docs/decisions), and future direction in [vision](docs/vision.md#target-architecture). Cross-cutting implementation invariants live in `docs/internals/`.

## Runtime overview

```mermaid
flowchart LR
    U[User browser] --> RP[Reverse proxy and TLS]
    RP --> WEB[React web application]
    RP --> API[Spring Boot API]

    API --> KC[Keycloak]
    API --> PG[(PostgreSQL)]
    API --> S3[(Object storage)]
    API --> OS[(OpenSearch)]
    API --> LLM[Model and embedding providers]
    API --> RS[(Redis Streams)]
    API --> INTERP[Code interpreter]

    PG --> RELAY[Worker db-scheduler relay]
    RELAY --> RS
    RS --> WORKER[Worker]
    WORKER --> PG
    WORKER --> S3
    WORKER --> DOC[Docling Serve]
    WORKER --> PVL[PaddleOCR-VL]
    WORKER --> OS
    WORKER --> LLM
```

MemoryOS ships as four application deployables plus supporting infrastructure:

- **`memoryos-api`** (Spring Boot): HTTP, browser sessions, authorization, business commands, interactive Chat/Voice/Meeting inference, and Flyway migration execution.
- **`memoryos-worker`** (Spring Boot): durable background execution via `db-scheduler` relay and Redis Streams for source sync, ingestion, extraction, Search projection, cleanup and report export.
- **`web/`** (Vite/React served by Nginx): browser UI; MemoryOS has no chat bots ([ADR 0032](docs/decisions/0032-no-chat-bots-in-the-capstone-scope.md)).
- **`memoryos-interpreter`** (vendored from Onyx `python-sandbox`): internal-only service that runs `run_python` and presentation previews in disposable, network-less executor containers ([ADR 0033](docs/decisions/0033-code-execution-through-memoryos-interpreter-again.md)).

### Architectural choices

| Choice | Reason | Operational consequence |
| --- | --- | --- |
| Controlled modular monolith | Shared transactions and explicit in-process contracts beat service splits today | Spring Modulith and ArchUnit enforce boundaries |
| PostgreSQL as business authority | Auth, ownership, commands, claims, retries and outcomes need ACID consistency | Redis and OpenSearch are rebuildable projections |
| Redis Streams for work delivery | Consumer groups, acks and pending recovery fit separate API/Worker processes | At-least-once delivery; ack only after durable PG commit |
| Object storage for bytes/artifacts | Large immutable inputs and extraction outputs stay out of DB rows | PostgreSQL holds metadata, ownership, checksums and fences |
| OpenSearch as Search projection | Hybrid BM25/vector ranking without becoming an authority store | Index never grants access; reads recheck Tenant/Source scope |
| Out-of-process parsers and OCR | Isolation of Python/GPU/OCR dependencies and failure profiles | Bounded calls; parser failures fail the attempt, not the JVM |
| Canonical Document (`v2`) | Readers do not couple to provider output formats | Every adapter writes `memoryos-extraction-v2` (v1 upgrades on read) |
| Keycloak identity, local authz | External IdP and local Tenant/Group/capability policy evolve independently | Every protected call resolves current MemoryOS authority |

## Code and capability boundaries

### Gradle modules

| Gradle module | Responsibility |
| --- | --- |
| `memoryos-core` | 14 closed Spring Modulith capabilities + `shared` kernel, persistence and Flyway migrations; zero dependency on `memoryos-sources`, `api` or `worker` |
| `memoryos-sources` | Platform adapters (`googledrive`, `lark`, `sharepoint`) and content extraction (Tika, Docling, OCR, spreadsheets); depends only on public `core` APIs ([ADR 0034](docs/decisions/0034-four-modules-with-memoryos-sources.md)) |
| `memoryos-api` | Controllers, security, HTTP `contract/` types, OpenAPI and interactive inference composition |
| `memoryos-worker` | Redis Streams, `db-scheduler` relay and background work composition via `<Module>WorkerComponents` |

### Capabilities in `memoryos-core`

Every module is `CLOSED`, depends on `shared`, and exposes only its root package and declared `@NamedInterface` subpackages. Full dependency matrix, inversion ports and provider-registry rules live in [docs/internals/module-boundaries.md](docs/internals/module-boundaries.md).

| Capability | Owns | Contract |
| --- | --- | --- |
| `shared` | `TenantId`, `ActorId`, technical utilities (`OutboundHttp`, `Tokenizers`, `LeasedJob`, AES-GCM envelope); no domain rules | [ADR 0015](docs/decisions/0015-capability-module-map.md#shared-kernel) |
| `iam` | Actor `(issuer, subject)` binding, Tenant membership, invitations, Users, Groups, authorization | [Identity](docs/specs/identity.md), [Tenant](docs/specs/tenant.md), [Invitation](docs/specs/invitation.md) |
| `audit` | Tenant append-only audit stream, reader, export and retention sweep | [Audit](docs/specs/audit.md) |
| `objectstorage` | Upload reservations, stored objects, adoption, discard and cleanup | [Object storage](docs/specs/object-storage.md) |
| `connector` | Sources, credentials, provider selection, items, sync engine and Source–Group associations | [Connector](docs/specs/connector.md) |
| `document` | Current Document metadata, canonical extraction artifact and chunk identity | [Document](docs/specs/document.md) |
| `ingestion` | Durable selection, sync, extraction, indexing and cleanup orchestration | [Ingestion](docs/specs/ingestion.md) |
| `retrieval` | Embedding/OpenSearch adapters, Search generations, authorized Search, passages, Document shelf (`::query`, `::reading`, `::shelf`, `::indexing`) | [Search](docs/specs/search.md), [ADR 0035](docs/decisions/0035-retrieval-publishes-its-api-by-sub-domain.md) |
| `chat` | Personas, Document Sets, projects, sessions, message trees, turns, generated artifacts, sharing, feedback, voice prefs | [Chat](docs/specs/chat.md) |
| `library` | Personal uploads, unified file library listing, trash, quota, thumbnails, copies, archives, read-only shelves, stars/recents | [Chat](docs/specs/chat.md), [ADR 0015](docs/decisions/0015-capability-module-map.md#step-3-what-library-holds) |
| `ai` | Tenant provider/model catalog, flow models, provider adapters (OpenAI, Anthropic), OCR (`::ocr`) and System One (`::systemone`) | [Model catalog](docs/specs/chat-models.md) |
| `voice` | Tenant voice connections, batch/live transcription and speech synthesis; audio never stored | [MEM-91 design](docs/increments/completed/mem-91-chat-voice/design.md) |
| `mcp` | Remote MCP servers, OAuth clients, tool snapshots, Streamable HTTP client, read-only MemoryOS MCP endpoint | [MCP endpoint](docs/specs/mcp-endpoint.md) |
| `meeting` | Owner-private meeting recordings (audio retained until delete), utterances, notes, leased AI minutes, library publishing | [Meetings](docs/specs/meeting.md) |
| `usage` | Daily AI usage ledger, AI costs report and Worker-built CSV/PDF usage exports | [AI usage](docs/specs/ai-usage.md) |

## Subsystem invariants

Cross-cutting runtime flows and non-obvious invariants are split into focused internal guides:

- [Module boundaries & wiring](docs/internals/module-boundaries.md) — `allowedDependencies`, inversion ports (`AuditReaders`, `AgentDirectory`, `FileAttachments`, `LibraryArtifacts`, `MeetingShelf`), `WorkerComponents`, `memoryos-sources` isolation and adapter registries.
- [Ingestion, sync & Search projection](docs/internals/ingestion-and-search.md) — `db-scheduler` relay -> Redis Streams -> token-claim loop, `SourceSyncEngine`, Drive ACL observations, content-based OCR routing and zero-downtime Search generations.
- [Chat, AI catalog, interpreter & Voice](docs/internals/chat-ai-voice.md) — in-API turn concurrency, Redis SSE replay, `AgentAccessSql`, Deep research, `memoryos-interpreter`, model client leases and process-local Voice WebSocket tickets.
- [Identity, data & deployment runtime](docs/internals/identity-and-data.md) — `SignInAdmission`, System Groups, Source-Group scoping, Flyway history traps, Compose overlays, MinIO identities and OTel telemetry boundaries.

## Data ownership and consistency

| Store | Authoritative for | Rebuildable / derived |
| --- | --- | --- |
| PostgreSQL | Identity bindings, authorization, Sources, operations, current Documents, Chat state, audit and lifecycle evidence | No |
| Object storage | Immutable raw inputs, canonical extraction artifacts, meeting audio and private file bytes | Bytes are authoritative; metadata and lifecycle live in PostgreSQL |
| Redis Streams | Background work delivery and pending consumer-group state | Yes, from eligible PostgreSQL operations |
| Redis Chat replay | Live and recently finished reply events (`memoryos:chat:stream:*`, TTL-bound) | No; expired replay resets the browser to committed PG history |
| OpenSearch | Searchable BM25/vector projection per Search generation | Yes, from current authorized Document generations in PostgreSQL |
| Keycloak | External authentication and broker configuration | MemoryOS authorization is separate |

Flyway migrations live in `memoryos-core/src/main/resources/db/migration/` and execute from `memoryos-api`. Released migrations are append-only; see [docs/internals/identity-and-data.md](docs/internals/identity-and-data.md#schema-and-flyway-traps) for divergent local history cautions (including PR #106 V37–V42 -> V43–V48).

## Deployment and operations

Deployment uses explicit Docker Compose overlays under `infrastructure/deployment/` (`compose.base.yaml`, `compose.search.<env>.yaml`, `compose.production.yaml`, GPU `compose.serving.yaml` for OCR on a dedicated AWS host behind Caddy and an IP allowlist, and opt-in `compose.inspection.yaml`). MemoryOS runs a single production environment with no staging and no public inspection surface. Telemetry flows via OpenTelemetry to an external LGTM stack. The public `vadan.app` landing site (`landing/`) deploys independently.

Exact procedures and verification gates live in [docs/internals/identity-and-data.md](docs/internals/identity-and-data.md#deployment-overlay-and-runtime-traps), the [CI/CD runbook](docs/runbooks/ci-cd.md) and the [delivery matrix](docs/tests/delivery.md).

## Current boundary and future direction

The implemented system has no multi-Tenant switcher, SCIM, reader identity linking, GraphRAG engine or durable memory-management surface; it serves MCP only through the read-only [MemoryOS MCP endpoint](docs/specs/mcp-endpoint.md).
