# Ingestion, synchronization and Search projection

Durable background work spans PostgreSQL, Object Storage, Redis Streams, `memoryos-worker`, external parsers and OpenSearch. Full capability contracts live in [Connector](../specs/connector.md), [Document](../specs/document.md), [Ingestion](../specs/ingestion.md) and [Search](../specs/search.md).

## Work delivery and recovery invariants

- **PostgreSQL is authoritative; Redis Streams is not.** PostgreSQL records eligible work before dispatch. The worker's `db-scheduler` relay (`RedisOperationRelay`) publishes stable operation IDs to Redis Streams; consumers reload and token-claim the authoritative row in PostgreSQL.
- **At-least-once delivery:** Workers must tolerate redelivery and acknowledge Redis messages only after durable PostgreSQL commit. Lost or duplicated messages recover through durable rediscovery, leases and idempotent completion.
- **Separate acceptance states:** Admission, extraction completion and Search readiness are distinct states. Current Documents replace prior representations while run/attempt rows retain processing history.

## Source synchronization and provider authority

- **Immutable snapshot before ingestion:** Browser FILE uploads use checksum-bound presigned PUT directly to Object Storage. Provider sync (Google Drive, SharePoint, Lark) acquires raw content into tracked immutable snapshots before ingestion; ingestion never reads back from a provider.
- **One sync engine:** `connector.sync.SourceSyncEngine` owns attempts, write fences, acquisition, removal, item errors and run outcomes. Providers plug in through `SourceSyncAdapterRegistry`. Shared state lives in `source_sync_state`, `credentials` and `source_selection_operations`; provider tables hold only provider-specific state.
- **Failure semantics (Onyx model):** Single-item failures record a run error and end the run `COMPLETED_WITH_ERRORS`; subsequent runs retry and resolve errors. Too many item failures abort the attempt.
- **Fail-closed provider authority:** Indexing dispatches the persisted `SourceType` through `SourceSyncAdapterRegistry` to verify the captured credential revision; types without a provider (`FILE`) have no provider authority and fail closed. Indexing also checks `source_sync_state` scope revision (and selection membership for Google Drive).
- **Lock order:** Always lock `Tenant -> attached credential -> Source`.
- **Google Drive ACL observations:** `SOURCE_SYNC` captures bounded, fully paginated permission snapshots before the unchanged-content shortcut (`JdbcGoogleDriveAclRepository` owns atomic snapshot replacement). A failed capture retains the prior complete snapshot with a distinct attempt status. ACL rows can precede a Document and are evidence only, never an effective-read grant; they are consumed server-side only via `GoogleDriveAclReader.readByDocument` and `SourceAclChanged` (no HTTP endpoint or UI).
- **Unchanged bytes shortcut:** Binary metadata-version changes with identical verified bytes keep the immutable content version, refresh provider version in place, and skip re-extraction.

## Extraction and OCR routing

- **Route by content, not filename:** PDFs with a too-thin text layer (scans) and images route to the Tenant's configured OCR reader (PaddleOCR-VL on the serving node's GPU, a catalog vision model, or AI Hay OCR API). Other PDFs, DOCX and PPTX go to Docling (text layers only when an OCR reader is configured; otherwise Docling uses its own OCR).
- **No silent OCR fallback:** A PaddleOCR-VL failure fails the attempt rather than silently falling back to a weaker reader.
- **Canonical Document:** Every adapter writes the typed `memoryos-extraction-v2` Document (stored v1 artifacts upgrade on read). The standalone OCR image keeps a byte-only API boundary; Worker preserves raw document JSON and source-frame metadata rather than lossy SDK models.
- **Optional parts never cost the document:** A part an extractor can publish a document without (Docling native chart tables, a figure model's text) is kept only when `DocumentAssembly.publish` and Search's chunker (`DocumentChunkPort.chunkRefusal`) both accept the document with it. Otherwise the blocks without it go through publish alone, as they would have before the part existed, so a document that indexed still indexes, and one past a bound fails as it did.
- **Admission bounds:** 100 MiB for FILE and Drive binaries; 32 MiB for native snapshots.

## Search generations and authorization

- **Generations and zero-downtime rebuilds:** Embedding configuration is a Search generation in PostgreSQL (one `PRESENT` per deployment, seeded on first start). Each generation owns its own OpenSearch index with per-index readiness.
  - Selecting a new embedding model (or shipping a new chunk convention) creates a `FUTURE` generation that the Worker rebuilds in the background from stored PostgreSQL chunks while live Search keeps reading `PRESENT`.
  - Cutover promotes `FUTURE` to `PRESENT` in one transaction and keeps the old index restorable for 7 days before hourly cleanup removes it.
  - API and Worker refresh active generations at most every 5 seconds, so switches require no restart.
- **OpenSearch never grants access:** Direct Search and passage reads require current global `SEARCH_READ` and active Source eligibility by access mode: `Public`, `Private` (via associated Group), or `Auto Sync` (retained provider permissions matched against verified login email and, for service-account credentials, synced Workspace Directory groups).
- **Post-IO rechecks:** Membership, origin, grant and generation are rechecked after OpenSearch IO and during passage expansion. Query filters and Chat-owned Document Sets narrow an already authorized scope and never create authority. Private Chat attachments are excluded from general Search.
