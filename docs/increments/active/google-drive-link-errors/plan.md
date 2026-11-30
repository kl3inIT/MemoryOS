# Google Drive link errors: plan

Scope agreed with the product owner on 2026-11-29: the browser checks link format and duplicates as they are pasted, and the server returns the link whose verification failed. See [design](design.md).

## Steps

- [x] V205 (V204 on main is the semantic floor): nullable `source_selection_operations.error_item_id`.
- [x] `SelectionOperations`: `finish` writes the item, `continueLater` and `end` clear it, the row mapper reads it.
- [x] `SourceOperationView.errorItemId`; the other operation mappers and the operation query return null for it.
- [x] `BatchedSelectionAdapter`: a finish overload carrying the item; `GoogleDriveSelectionAdapter` tracks the entry under verification and reports it for item-specific failures only, never in General scope.
- [ ] `SourceOperationResponse.errorItemId` (required, nullable); Hey API client regenerated from a hand-edited `openapi.yml`, which `OpenApiContractTest` must still rewrite.
- [x] Web: `googleDriveFileId` mirrors `fileId`; `googleDriveSelectionError` reports malformed and duplicate links; the create page and the selection draft name the failed link.
- [ ] Tests (written; the Docker-backed ones have not run): `GoogleDriveSelectionOperationTest` (not-found root, overlap, quota and stale report no item), vitest for the parser and the selection error, panel test for the named link, `OpenApiContractTest`.
- [x] Documents: connector spec and test matrix, roadmap row.

## Verification

- `:memoryos-core:test --tests '*GoogleDriveSelectionOperationTest*' --tests '*GoogleDriveLinkTest*'`
- `:memoryos-api:test --tests '*OpenApiContractTest*' --tests '*SourceApiTest*'`
- `pnpm --dir web exec vitest run src/features/sources/google-drive`, then `pnpm --dir web check`.

## Status

- 2026-11-29: increment opened.
- 2026-11-29: implemented. `pnpm --dir web check` passed except one `library-page.test.tsx` case that failed under load and passed alone (25/25); the Google Drive and Source vitest files passed (56). `:memoryos-core:compileTestJava` and `:memoryos-api` compilation passed. Docker was not running, so `GoogleDriveSelectionOperationTest` and `OpenApiContractTest` have not run yet; `openapi.yml` was edited by hand for `errorItemId` and must be confirmed by `OpenApiContractTest` with `MEMORYOS_OPENAPI_WRITE=true`.
