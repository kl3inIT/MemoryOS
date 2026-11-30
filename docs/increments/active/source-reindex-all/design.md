# Reindex every file of a Source

## Why

A Source's files can only be reindexed one at a time, from each row's actions menu. Synchronization does not help: it skips a file whose provider version is unchanged (`JdbcSourceItemRepository.unchanged`), and a new provider version with the same checksum keeps its index. So when indexing itself changes (a new chunking convention, an extraction parser upgrade, a fix to a failed pipeline stage), the existing Documents keep their old index until someone reindexes them file by file. Nothing records which pipeline version produced an index, so the system cannot detect this on its own.

The product owner asked on 2026-11-30 for one action that reindexes every file of a Source, and agreed that it reuses the stored content, as the per-file Reindex does, rather than downloading again from the provider.

An embedding model change is already handled by Search generations ([search spec](../../../specs/search.md)), which rebuild the whole index. This increment does not change that.

## Goals

- A Source manager reindexes every current file of a Source with one action, from the Files section of Source detail.
- It works for every Source type: Google Drive, SharePoint, Lark and uploaded files.
- The person confirms first, then learns how many files were queued and how many were skipped.
- Documents stay searchable on their previous index until the replacement is ready, as with the per-file Reindex.

## Non-goals

- No download from the provider. "Synchronize now" remains the way to fetch the latest provider content.
- No pipeline-version tracking or automatic stale-index detection.
- No change to the per-file Reindex, to synchronization or to Search generations.
- No reindex across several Sources at once.

## Anti-goals

- A file the per-file Reindex would refuse must not be reindexed here: a file outside the current scope, excluded, ineligible, or read under an older credential revision.
- A file that already has a queued or running index attempt must not get a second one.
- A paused or deleting Source must not get new work.

## Approaches considered

| Approach | Trade-off | Decision |
| --- | --- | --- |
| **A. One set-based request.** One endpoint inserts one `index_attempts` row per eligible current item in a single SQL statement, as `requeuePaused` does on resume. | One transaction, no per-item round trips, the same fences as the per-file Reindex expressed in SQL. Thousands of files queue in one statement. | **Chosen.** |
| B. The web calls the per-file endpoint for every item. | No backend change, but thousands of requests, partial failure halfway, and the web would have to page through all items first. | Rejected. |
| C. A new durable operation type processed by the worker. | Progress as one operation, but a new operation type, a worker workload and more states for a request that finishes in one statement. | Rejected; the Source status (`INDEXING`) and Files table already show progress. |

## Design

### Server

`POST /api/sources/{sourceId}/index-attempts` (`reindexSource`), no body, `202` with `SourceReindexResponse { queued: int, alreadyQueued: int, skipped: int }`.

- **Authority** is the per-file Reindex's: `SOURCES_MANAGE` with the Source locked through `lockAuthorized` (global, or scoped manager), a mutable pair (`requireMutable`), not `PAUSED` (`409`, `SOURCE_CONFLICT`).
- **Candidates** are the Source's items whose status is not `DELETING`, each at its current version.
- **Eligibility** mirrors `JdbcIndexAttemptRepository.canReplay`:
  - uploaded files (no provider file ID) are always eligible;
  - Google Drive: the version's `scope_revision` equals the Source's, and its membership is `eligible AND NOT excluded`;
  - SharePoint and Lark: the version's `scope_revision` equals the Source's;
  - provider files also need the version's `credential_revision` to be current, checked once for the Source through `SourceSyncAdapterRegistry.credentialCurrent` with the Source's current credential revision. A version read under another revision is skipped.
- Items with a `NOT_STARTED` or `IN_PROGRESS` attempt on their current version are counted as `alreadyQueued` and get no new attempt.
- The rest are queued exactly like `create`: `pair_sequence` advances by the count, each item becomes `PENDING`, each attempt is `NOT_STARTED` with consecutive `pair_sequence` and the next `item_sequence`, and the pair becomes `INDEXING` when at least one attempt is queued.
- `skipped` counts the ineligible candidates.
- The action is recorded in the audit log as `SOURCE_REINDEX` with the three counts.
- Repeating the request while the attempts are still queued queues nothing new (all `alreadyQueued`).

**Code placement:**
- `SourceManagementService.reindexSource(ActorId, SourceId): SourceReindexResult` in the `connector` root package; `DefaultSourceManagementService` implements it in one transaction.
- The set-based insert is `JdbcIndexAttemptRepository.reindexAll(TenantId, SourcePair, boolean credentialCurrent)`.
- `SourceController` gains the endpoint; `api/source/contract/SourceReindexResponse.java`.
- `openapi.yml` and the Hey API client are regenerated.

### Web

- The Files section of Source detail (`SourceFilesPanel`) gains a "Reindex all" button in its header when `permissions.reindex` holds and the Source has files.
- It opens a `ConfirmDialog`: "Reindex all files in {{source}}? Each file is indexed again from its stored content. Searches keep using the current index until each file is ready." Confirm: "Reindex all".
- On success a notification says "{{queued}} files queued for reindexing", adding "{{skipped}} skipped" when files were skipped and "{{alreadyQueued}} already in progress" when some were already queued. The Source summary and Files queries are invalidated, so the existing polling follows the run.
- Errors use the existing safe Source copy (`sourceMutationError`).

### Documents

- [Connector spec](../../../specs/connector.md): the endpoint, its eligibility and counts, beside the per-file Reindex.
- [Connector test matrix](../../../tests/connector.md): the rows.
- Roadmap: a row under Active.

## Tests

- **Core (PostgreSQL):**
  - queues one attempt per eligible current item and sets the Source to `INDEXING`;
  - skips an item with a live attempt (counted `alreadyQueued`), a Google file excluded or ineligible, a version from an older scope revision, and a version from an older credential revision;
  - never touches a `DELETING` item;
  - refuses a paused Source and a scoped actor who does not manage it;
  - a second call queues nothing;
  - uploaded-file Sources queue every file.
- **API:** the endpoint maps the counts; `OpenApiContractTest`.
- **Web (Vitest):** the button shows only with `permissions.reindex`; confirming posts once and reports the counts; cancelling posts nothing.

## Left to the builder

- Exact names, following the [backend guide](../../../guidelines/backend.md).
- Whether the button also appears when the Files list is filtered: it always reindexes the whole Source, so its label says "all".
