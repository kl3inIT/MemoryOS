# Reindex every file of a Source: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Source manager reindexes every current file of a Source with one confirmed action, from stored content.

**Architecture:**
- One transaction queues one `index_attempts` row per eligible current item with a set-based statement, as `JdbcIndexAttemptRepository.requeuePaused` does on resume.
- Eligibility is the per-file Reindex's `canReplay` rule, written for a set.
- The API returns three counts. The web adds a confirmed "Reindex all" action to the Files section.

**Tech Stack:** Java 25, Spring Boot, `JdbcClient`, PostgreSQL, React 19, TanStack Query, shadcn/ui, Vitest, Playwright.

**Spec:** [design.md](design.md).

## Global constraints

- Branch: `feat/source-reindex-all` from `feat/google-drive-picker`. Commit by concern and do not push: the owner reviews locally before merging.
- Authority is exactly the per-file Reindex's:
  - `authorization.lockAndRequire(actor, SOURCES_MANAGE, true)`;
  - `requireMutable(sources.lockAuthorized(...))`;
  - a `PAUSED` Source is refused with `SourceException.conflict("source is paused")`.
- Eligibility mirrors `JdbcIndexAttemptRepository.canReplay`:
  - an uploaded file (`provider_file_id IS NULL`) is always eligible;
  - Google Drive needs `v.scope_revision = s.scope_revision AND m.eligible AND NOT m.excluded`;
  - SharePoint and Lark need `v.scope_revision = s.scope_revision`;
  - provider files also need `authorities.credentialCurrent(type, tenant, source, v.credential_revision)`.
- Never queue for an item whose status is `DELETING`, nor a second live attempt (`NOT_STARTED` or `IN_PROGRESS`) on a current version.
- Backend rules: [backend guide](../../../guidelines/backend.md). Web rules: [web/AGENTS.md](../../../../web/AGENTS.md). Every visible string has a Vietnamese entry in `web/src/i18n/app-translations.vi.ts`.
- Every API change regenerates `openapi.yml` (`MEMORYOS_OPENAPI_WRITE=true` with `OpenApiContractTest`) and runs `pnpm --dir web generate:api`.
- Before any Gradle run, check that about 3 GB of RAM is free.

## Review focus

1. **A Source with hundreds or thousands of files.** One statement queues them all; there is no per-item query loop and the request stays well under the API timeout. Pinned in Task 1, `reindexAllQueuesEveryCurrentFileOnce`, with 30 files.
2. **A file mid-indexing when "Reindex all" is pressed.** It keeps its live attempt and is counted `alreadyQueued`. Pinned in Task 1, `aFileAlreadyQueuedIsNotQueuedTwice`.
3. **A Google file no longer in scope, excluded or read under an older credential.** It is skipped, never reindexed. Pinned in Task 1, `reindexAllSkipsWhatReindexWouldRefuse`, parameterized.
4. **A double click or two managers at once.** The second request queues nothing new. Pinned in Task 1, `reindexAllQueuesEveryCurrentFileOnce` (second call).
5. **A paused Source.** It is refused and nothing is queued. Pinned in Task 1, `reindexAllRefusesAPausedSource`.

---

### Task 1: Core reindex of a whole Source

**Files:**
- Modify:
  - `memoryos-core/src/main/java/io/memoryos/connector/SourceManagementService.java`: `SourceReindexResult reindexSource(ActorId actorId, SourceId sourceId)`.
  - `memoryos-core/src/main/java/io/memoryos/connector/source/DefaultSourceManagementService.java`: implement it, `@Transactional`.
  - `memoryos-core/src/main/java/io/memoryos/ingestion/persistence/JdbcIndexAttemptRepository.java`, or wherever the class lives: `SourceReindexResult reindexAll(TenantId tenantId, JdbcSourceRepository.SourcePair pair)`.
  - `memoryos-core/src/main/java/io/memoryos/audit/AuditAction.java`: `SOURCE_REINDEX("source.reindex", AuditEventClass.API_ACTIVITY, "queued", "already_queued", "skipped")`.
- Create: `memoryos-core/src/main/java/io/memoryos/connector/SourceReindexResult.java`, `record SourceReindexResult(int queued, int alreadyQueued, int skipped)`.
- Test:
  - `memoryos-core/src/test/java/io/memoryos/connector/source/PostgresSourceLifecycleTest.java` (uploaded-file Sources);
  - `memoryos-core/src/test/java/io/memoryos/connector/googledrive/PostgresGoogleDriveSyncTest.java` (eligibility).

**Interfaces:**
- Produces: `SourceManagementService.reindexSource(ActorId, SourceId): SourceReindexResult`.

- [ ] **Step 1: Write the failing tests.**
  - `reindexAllQueuesEveryCurrentFileOnce` (lifecycle):
    - upload 30 files and complete their ingestion;
    - `reindexSource` returns `(30, 0, 0)`;
    - 30 new `NOT_STARTED` attempts exist with consecutive `pair_sequence`;
    - the Source summary status is `INDEXING`;
    - a second call returns `(0, 30, 0)` and adds no attempt.
  - `aFileAlreadyQueuedIsNotQueuedTwice`: of two uploaded files, one has a live attempt from `reindex(...)`; `reindexSource` returns `(1, 1, 0)`.
  - `reindexAllNeverTouchesARemovedFile`: one of two files is removed (`removeItem`); the result is `(1, 0, 0)`.
  - `reindexAllRefusesAPausedSource`: after `pauseSource`, `SOURCE_CONFLICT`, no new attempt.
  - `aScopedActorWhoDoesNotManageTheSourceCannotReindexIt`: `SOURCE_NOT_FOUND` or the code the per-file Reindex gives that actor, asserted equal to it.
  - `reindexAllSkipsWhatReindexWouldRefuse` (Google sync test):
    - parameterized over `credential`, `scope`, `membership`, `excluded`, with the same setup as `selectionEditDoesNotRestoreStaleOrRevokedIndexedAuthority`;
    - after one indexed file is revoked that way, the repository's `reindexAll` returns `(0, 0, 1)`;
    - an unrevoked indexed file returns `(1, 0, 0)`.
- [ ] **Step 2: Run them to see them fail:** `gradlew :memoryos-core:test --tests '*PostgresSourceLifecycleTest' --tests '*PostgresGoogleDriveSyncTest'`. They should fail to compile on `reindexSource` and `reindexAll`.
- [ ] **Step 3: Implement.**
  - `reindexAll`:
    - reads the distinct `credential_revision` values of the Source's current provider versions;
    - keeps those `authorities.credentialCurrent` accepts;
    - runs one statement in the shape of `requeuePaused`: candidates, then eligible items with no live attempt, then advance `pair_sequence` and set the pair to `INDEXING` when the count is positive, then items to `PENDING`, then insert the attempts;
    - returns the counts.
  - The service locks and authorizes as `reindex` does, calls `reindexAll`, calls `sources.recomputeStatus` when something was queued, and records `SOURCE_REINDEX` with the three counts.
- [ ] **Step 4: Run the same command.** It should pass. Also run `*AuditTrailTest` and `*ModulithArchitectureTest`.
- [ ] **Step 5: Commit** `feat(sources): reindex every current file of a Source`.

### Task 2: API endpoint and contract

**Files:**
- Modify:
  - `memoryos-api/src/main/java/io/memoryos/api/source/SourceController.java`: `@Operation(operationId = "reindexSource", summary = "Reindex every current file of one source")`, `@PostMapping("/{sourceId}/index-attempts")`, `@ResponseStatus(HttpStatus.ACCEPTED)`, returning `SourceReindexResponse`.
  - `openapi.yml` and `web/src/lib/hey-api` (regenerated).
- Create: `memoryos-api/src/main/java/io/memoryos/api/source/contract/SourceReindexResponse.java`, `record SourceReindexResponse(int queued, int alreadyQueued, int skipped)` with `from(SourceReindexResult)`.
- Test: `memoryos-api/src/test/java/io/memoryos/api/source/SourceApiIntegrationTest.java`. Owner: `202` with the counts. Member without manage: `403` or `404`, as the per-file endpoint answers. CSRF is required.

- [ ] **Step 1: Write the failing API test.**
- [ ] **Step 2: Run** `gradlew :memoryos-api:test --tests '*SourceApiIntegrationTest'`. It should fail with `405` or `404` on POST.
- [ ] **Step 3: Implement.** Then run `MEMORYOS_OPENAPI_WRITE=true gradlew :memoryos-api:test --tests '*OpenApiContractTest*'` and `pnpm --dir web generate:api`.
- [ ] **Step 4: Run** the API tests and `pnpm --dir web check:api`. Both should pass.
- [ ] **Step 5: Commit** `feat(api): reindex every file of a source`.

### Task 3: "Reindex all" in the Files section

**Files:**
- Modify:
  - `web/src/features/sources/source-files-panel.tsx`: `onReindexAll?: () => Promise<void>`. When it is set and the Source has files, a "Reindex all" button sits in `CardAction` beside "Refresh files" and opens a `ConfirmDialog`.
  - `web/src/features/sources/use-source-item-actions.ts`: `reindexAll()` posts `reindexSourceMutation`, reports through the existing action notifications, then invalidates the Source summary and files.
  - `web/src/features/sources/source-detail-sections.tsx`: `onReindexAll={permissions.reindex ? itemActions.reindexAll : undefined}`.
  - `web/src/features/audit/audit-actions.ts`: `"source.reindex": "Reindexed every file of a source"`.
  - `web/src/i18n/app-translations.vi.ts`.
- Test: a Vitest test beside the Files panel (`source-files-panel.test.tsx`, MSW).

**Copy:**
- Button: "Reindex all".
- Dialog title: "Reindex all files?".
- Dialog body: "Every file in {{source}} is indexed again from its stored content. Search keeps using the current index until each file is ready."
- Confirm: "Reindex all".
- Notification: "{{queued}} files queued for reindexing.", followed by " {{skipped}} skipped." when `skipped > 0` and " {{alreadyQueued}} already in progress." when `alreadyQueued > 0`.
- Errors: `sourceMutationError(cause, "reindex")`.

- [ ] **Step 1: Write the failing tests:**
  - the button is absent without `onReindexAll`;
  - Cancel posts nothing;
  - Confirm posts once and shows "3 files queued for reindexing. 1 skipped.".
- [ ] **Step 2: Run** `pnpm --dir web exec vitest run src/features/sources/source-files-panel`. It should fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm --dir web check`. It should pass.
- [ ] **Step 5: Commit** `feat(web): reindex every file of a Source`.

### Task 4: Documents

- [x] **Step 1:** `docs/specs/connector.md`: beside the per-file Reindex, add the endpoint, its authority, eligibility, counts and idempotence. `docs/tests/connector.md`: the rows. `docs/roadmap.md`: an Active row.
- [ ] **Step 2: Commit** `docs(sources): reindex every file of a Source`.

## Status

- 2026-11-30: plan written; branch `feat/source-reindex-all` created from `feat/google-drive-picker`.
- 2026-11-30: Tasks 1–4 implemented and verified locally; awaiting the whole-branch review and the owner’s local review.
