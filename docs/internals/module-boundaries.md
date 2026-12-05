# Module boundaries and wiring

`memoryos-core` is a Spring Modulith application with 14 capability modules plus `shared` (the shared kernel). Every module is `ApplicationModule.Type.CLOSED`: only its root package and explicit `@NamedInterface` subpackages are public.

## Capability dependencies

Every capability depends on `shared`. Declared `allowedDependencies` in each module's `package-info.java`:

| Module | Allowed dependencies (besides `shared`) | Named interfaces |
| --- | --- | --- |
| `shared` | *(none)* | — |
| `audit` | *(none)* | — |
| `objectstorage` | *(none)* | — |
| `document` | `objectstorage` | — |
| `iam` | `audit` | — |
| `mcp` | `iam`, `audit` | — |
| `usage` | `iam`, `objectstorage`, `audit` | — |
| `ai` | `iam`, `audit`, `usage` | `ai::ocr`, `ai::systemone` |
| `voice` | `ai`, `iam`, `audit`, `usage` | — |
| `connector` | `iam`, `document`, `objectstorage`, `audit` | — |
| `retrieval` | `document`, `connector`, `objectstorage`, `iam`, `usage` | `retrieval::query`, `::reading`, `::shelf`, `::indexing` |
| `library` | `iam`, `objectstorage`, `document`, `connector`, `retrieval` (`::reading`, `::shelf`) | — |
| `ingestion` | `connector`, `document`, `objectstorage`, `retrieval::indexing`, `library` | — |
| `meeting` | `iam`, `ai`, `voice`, `library`, `objectstorage`, `usage`, `audit` | — |
| `chat` | `ai` (`::systemone`), `library`, `iam`, `retrieval` (`::query`, `::reading`), `connector`, `objectstorage`, `document`, `mcp`, `usage`, `audit` | — |

## Non-obvious inversion ports and traps

- **`shared` kernel boundary:** Holds `TenantId`, `ActorId`, technical utilities (`LeasedJob`, `Sha256`, `LikePattern`, `PdfText`, `Tokenizers`, `OutboundHttp`), and the AES-GCM secret envelope. Never put domain rules or single-module aggregate IDs here ([ADR 0015](../decisions/0015-capability-module-map.md)).
- **`audit` below IAM:** `audit` depends only on `shared` so `iam` and all other capabilities can write to it. Read authorization flows back through `AuditReaders`, implemented by `iam`.
- **`ai` without `chat`:** `ai` knows Chat agents only by ID through the `AgentDirectory` port and the `ModelsRemoved` event served by `chat`.
- **`library` without `chat`:** `library` never depends on `chat`. It queries Chat uploads/attachments via `FileAttachments`, mutates Chat-generated artifacts via `LibraryArtifacts` (both implemented by `chat`), and lists shared meetings via `MeetingShelf` (implemented by `meeting`). The unified library listing reads Chat's artifact tables directly in SQL so one query pages across both.
- **No IAM in low-level pipeline modules:** `objectstorage`, `document` and `ingestion` do not depend on `iam`. Authorization is enforced by callers before persistence or work admission.
- **Persistence encapsulation:** Application services own authorization, validation, orchestration and transaction boundaries. Concrete repositories in `persistence` own SQL/JPA, row mapping, locks, claims and bulk writes. Never import another capability's `persistence` package, create cross-capability JPA relationships, or add single-implementation repository interfaces.

## Composition roots and `memoryos-sources`

- **`memoryos-api`:** Scans all of `io.memoryos`, explicitly excluding `FileProviderAutoConfiguration` and `SourceContentExtractorAutoConfiguration` so extraction stays in the worker. Controllers map core records to API `contract/` types and never import `persistence` (`ApiDependencyRulesTest`).
- **`memoryos-worker`:** Scans only `io.memoryos.worker` and `@Import`s one `<Module>WorkerComponents` class per module it runs (`Audit`, `Chat`, `Connector`, `Document`, `Iam`, `Ingestion`, `Library`, `Mcp`, `ObjectStorage`, `Ocr`, `Retrieval`, `Usage`). New worker beans belong in the module's `WorkerComponents`, never directly in `memoryos-worker` (`WorkerDependencyRulesTest`).
- **`memoryos-sources`:** Holds platform adapters (`io.memoryos.connector.adapter.{googledrive,lark,sharepoint}`) and content extraction (`io.memoryos.ingestion.extraction`). It depends only on public `core` APIs (`SourcesDependencyRulesTest`). Extraction names no platform: each provider registers snapshot readers by input format. The build fails (`checkRuntimeClasspathIsolation`) if any platform SDK or parser reaches `memoryos-core`'s runtime classpath ([ADR 0034](../decisions/0034-four-modules-with-memoryos-sources.md)).

## Provider-family adapter registries

Interchangeable external protocols use one adapter per provider behind a registry ([ADR 0019](../decisions/0019-provider-families-use-adapters-behind-a-registry.md)):

- **Closed enum registries** (`WebAdapterRegistry`, `ImageAdapterRegistry`, `VoiceAdapterRegistry`, `SystemOneAdapterRegistry`, `SourceSyncAdapterRegistry`, `SourceSelectionAdapterRegistry`): require exactly one adapter per enum constant and fail startup on a missing or duplicate adapter. Enums carry identity only; capabilities come from the adapter.
- **Open string-keyed registry** (`ai.ProviderAdapterRegistry`): keyed by adapter type string (e.g. OpenAI, Anthropic).
- **Transport & tokenizers:** Each family's client owns transport, bounds and one observation per provider call. `shared.Tokenizers` holds the process's single O200K and CL100K counters.
