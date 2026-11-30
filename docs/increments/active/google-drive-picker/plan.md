# Google Drive picker implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person creating or editing a Specific Google Drive Source browses My Drive and Shared drives of the credential and ticks folders and files instead of pasting links.

**Architecture:**
- A read-only, credential-scoped browse read is added in `core` and exposed as `GET /api/credentials/google-drive/{credentialId}/browse`.
- The Drive gateway gains shared-drive listing.
- The web adds a lazy checkbox tree whose ticks become canonical links joined with pasted links, so the selection contract and its verification are unchanged.

**Tech Stack:** Java 25, Spring Boot, Spring Modulith, `JdbcClient`, Google Drive v3 client (`memoryos-sources`), React 19, TanStack Query, shadcn/ui, Vitest.

**Spec:** [design.md](design.md). It builds on [google-drive-link-errors](../google-drive-link-errors/design.md), commits `38748fba7`..`e6a1bdd98` on this branch's base.

## Global constraints

- Branch: `feat/google-drive-picker` from `fix/google-drive-link-errors`. Commit by concern and do not push: the owner reviews locally before merging.
- A Google access token never reaches the browser. Browsing writes no selection, discovery or Source state.
- Authority mirrors Source creation:
  - an active Tenant member with global `SOURCES_MANAGE`, or scoped authority as the credential owner (`DefaultGoogleDriveAuthorizationService.requireCredentialOwner`);
  - the credential must be usable;
  - otherwise `404` (`SourceException.notFound`), or `409` (`SourceException.conflict`) for an unusable credential.
- No provider call inside a SQL transaction. Authority is rechecked after provider I/O, as `DefaultGoogleDriveSourceService.selectionTree` does.
- Shared drives are listed without `useDomainAdminAccess`. "Shared with me" is never listed. Trashed items and shortcuts are dropped.
- `size` defaults to 50, maximum 100. The cursor pins the credential ID, the credential revision and the parent.
- Backend rules: [backend guide](../../../guidelines/backend.md), meaning `@NullMarked`, explicit imports, contract records one per file under `api/source/contract/`, and no payloads or file names in logs.
- Every API change regenerates `openapi.yml` with `MEMORYOS_OPENAPI_WRITE=true` `OpenApiContractTest`, then `pnpm --dir web generate:api`.
- Copy: every visible string goes through `ui()`/`appText` with a Vietnamese entry in `web/src/i18n/app-translations.vi.ts`.
- Tests that need PostgreSQL or the API context need Docker. Before any Gradle run, check that about 3 GB of RAM is free. Do not run `gradlew --stop` while other JDKs run.

## Review focus

1. **An account without Shared drives** (personal Gmail): `drives.list` returns nothing, so the top level shows only My Drive and no empty "load more". Pinned in Task 2, `topLevelListsMyDriveThenSharedDrives`, with an empty drive page.
2. **A credential that needs reconnecting or is revoked while browsing.** The read is refused with the reconnect problem and no stale page is returned. `AUTHENTICATION` marks the credential through `openCredential`, as today. Pinned in Task 2, `aCredentialRevokedDuringTheReadReturnsNoPage`.
3. **A folder with more than one page of children.** "Load more" continues with the provider token and never repeats items. A cursor replayed under another parent is refused. Pinned in Task 2, `aCursorIsBoundToItsParentAndCredentialRevision`, and Task 4, `loads the next page of a folder`.
4. **The same file ticked and pasted, or ticked twice through two folders' listings.** It is reported once as a duplicate before submitting. Pinned in Task 4, `a ticked item and a pasted link of the same file are one duplicate`.
5. **A ticked item that disappears before verification.** The failure names the item by its name, not by an ID. Pinned in Task 5, `names a ticked item that failed by its name`.

---

### Task 1: Gateway lists Shared drives and a Shared drive's top level

**Files:**
- Modify: `memoryos-core/src/main/java/io/memoryos/connector/GoogleDriveGateway.java`
- Modify: `memoryos-sources/src/main/java/io/memoryos/connector/adapter/googledrive/RestGoogleDriveGateway.java` (session, near `listFiles` at line 180)
- Modify: `memoryos-core/src/test/java/io/memoryos/connector/googledrive/GoogleDriveSelectionOperationTest.java` (fixture `Session`: the two new methods read `drives` and `pages` maps)
- Test: `memoryos-sources/src/test/java/io/memoryos/connector/adapter/googledrive/RestGoogleDriveGatewayTest.java`

**Interfaces:**
- Produces, in `GoogleDriveGateway`:
  - `record SharedDrive(String id, String name)`
  - `record SharedDrivePage(List<SharedDrive> drives, @Nullable String nextPageToken)`
  - `Session.sharedDrives(@Nullable String pageToken): SharedDrivePage`, which is Drive `drives.list` with `pageSize` = `properties.pageSize()` capped at 100, `fields=nextPageToken,drives(id,name)` and no `useDomainAdminAccess`.
  - `Session.listDriveRoot(String driveId, @Nullable String pageToken): FilePage`, which is `files.list` with `corpora=drive`, `driveId`, `q="trashed = false and ('<driveId>' in parents)"`, `supportsAllDrives`, `includeItemsFromAllDrives`, `orderBy=folder,name` and the `listFiles` fields and checks.

- [ ] **Step 1: Write the failing tests** in `RestGoogleDriveGatewayTest`:
  - `sharedDrivesPageWithoutDomainAdminAccess`: the path is `/drives`, the query has no `useDomainAdminAccess`, the first page returns two drives and `nextPageToken`, and the second returns none. An ID that fails `fileId` validation, or a repeated token, throws `Failure.MALFORMED`.
  - `aSharedDriveTopLevelListsWithTheDriveCorpus`: the query contains `corpora=drive`, `driveId=drive-1` and `'drive-1' in parents`, and returns the parsed files. `incompleteSearch=true` throws `INCONSISTENT`.
- [ ] **Step 2: Run them to see them fail:** `./gradlew.bat :memoryos-sources:test --tests '*RestGoogleDriveGatewayTest*'`. The expected failure is a compilation error on the missing methods.
- [ ] **Step 3: Implement** the records and methods. Reuse the `listFiles` parsing, the `fileId` validation and the `Budget`. Make the fixture session in `GoogleDriveSelectionOperationTest` return `drives.get(token)` and `pages.get("drive:" + driveId + "|" + token)`, throwing `AssertionError` when absent.
- [ ] **Step 4: Run** the gateway test and `:memoryos-core:compileTestJava`. Both should pass.
- [ ] **Step 5: Commit** `feat(sources): Drive gateway lists Shared drives and a drive's top level`.

### Task 2: Core browse read

**Files:**
- Modify: `memoryos-core/src/main/java/io/memoryos/connector/GoogleDriveSourceService.java` (records and method)
- Create: `memoryos-core/src/main/java/io/memoryos/connector/googledrive/GoogleDriveBrowser.java` (one bounded read and the cursor)
- Modify: `memoryos-core/src/main/java/io/memoryos/connector/googledrive/DefaultGoogleDriveSourceService.java` (authority before and after the read, as in `selectionTree` at line 448)
- Test: `memoryos-core/src/test/java/io/memoryos/connector/googledrive/GoogleDriveBrowseTest.java` (uses `GoogleDriveSelectionOperationTest.Fixture`, Testcontainers)

**Interfaces:**
- Consumes: Task 1's `sharedDrives` and `listDriveRoot`. Also `GoogleDriveConnectionService.openCredential(TenantId, CredentialId)`, `GoogleDriveLinkedDiscovery.supported(FileMetadata)` and `GoogleDriveRootValidation.requireMyDriveRoot`.
- Produces, in `GoogleDriveSourceService`:
  - `enum BrowseKind { MY_DRIVE, SHARED_DRIVE, FOLDER, FILE }`
  - `record BrowseItem(String id, String name, @Nullable String mimeType, BrowseKind kind, boolean selectable, boolean supported, boolean expandable)`
  - `record BrowsePage(long credentialRevision, List<BrowseItem> items, @Nullable String nextCursor)`
  - `BrowsePage browse(ActorId actor, CredentialId credentialId, @Nullable String parentId, @Nullable String cursor, int size)`
- Behaviour:
  - **Without a parent:**
    - On the first page, the first item is My Drive: `metadata("root")`, validated by `requireMyDriveRoot`, kind `MY_DRIVE`, not selectable, expandable.
    - Then `sharedDrives(token)`, each item `SHARED_DRIVE`, not selectable, expandable.
    - The cursor carries the drives page token.
  - **With a parent:** `metadata(parentId)` comes first.
    - A trashed item or a non-folder is `SourceException.notFound`.
    - `id == driveId` means `listDriveRoot`; otherwise `listFiles`.
    - Items drop trashed items and shortcuts. Folders are `FOLDER` (selectable, expandable). Files are `FILE`, with `selectable == supported == GoogleDriveLinkedDiscovery.supported(file)`, not expandable.
  - **Cursor:** base64url of `browse|<tenant>|<credential>|<credentialRevision>|<parent or "">|<provider token>`. Any other prefix is `SourceException.invalid("Invalid browse page.", "browse cursor mismatch")`.
  - **`size`:** 1..100, otherwise `SourceException.invalid`. `parentId` must match `[A-Za-z0-9_-]{1,256}` and must not be `root`. A provider page larger than `size` is truncated only by the provider's `pageSize`; the browser passes no `size` to Google and returns the provider page. That page is bounded by `properties.pageSize()`, at most 1,000, as `GoogleDriveSelectionTree.folderPage` already accepts.

- [ ] **Step 1: Write the failing tests** in `GoogleDriveBrowseTest`:
  - `topLevelListsMyDriveThenSharedDrives`: My Drive is first and not selectable. Two drives follow, and the second page continues from the cursor. With an empty drive page, only My Drive is listed and `nextCursor` is null.
  - `aFolderListsChildrenWithoutTrashOrShortcutsAndMarksUnsupportedFiles`: a folder, a supported file, an unsupported file (`application/zip`), a trashed file and a shortcut give three items, and the zip has `selectable=false, supported=false`.
  - `aSharedDriveListsItsTopLevelThroughTheDriveCorpus`: the parent's metadata has `driveId == id`, so the fixture's `drive:` page is used.
  - `aCursorIsBoundToItsParentAndCredentialRevision`: a cursor from parent A sent with parent B, or after the credential revision changes, is refused.
  - `aScopedManagerCannotBrowseAnotherOwnersCredential` gives `SourceException` with `NOT_FOUND`.
  - `aCredentialRevokedDuringTheReadReturnsNoPage`: `afterProviderRead` deletes the credential, so a `SourceException` is thrown.
  - `browsingWritesNothing`: the row counts of `source_selection_operations`, `connector_credential_pairs` and `google_drive_selection_entries` are unchanged.
  - The fixture's provider already asserts that no transaction is open during provider calls.
- [ ] **Step 2: Run them to see them fail:** `./gradlew.bat :memoryos-core:test --tests '*GoogleDriveBrowseTest*'`. This needs Docker. The expected failure is compilation.
- [ ] **Step 3: Implement** `GoogleDriveBrowser` (package-private, constructed per call like `GoogleDriveSelectionTree`) and `DefaultGoogleDriveSourceService.browse`:
  1. A transaction locks `authorization.lockAndRequireScopedMutation(actor, SOURCES_MANAGE)` and `credentials.lock`, then calls `requireCredentialOwner` and checks `usable`.
  2. `connections.openCredential`.
  3. The bounded read.
  4. The same authority check again, plus an unchanged credential revision.
- [ ] **Step 4: Run** `GoogleDriveBrowseTest` and `GoogleDriveSelectionOperationTest`. Both should pass.
- [ ] **Step 5: Commit** `feat(sources): browse a Google credential's My Drive and Shared drives`.

### Task 3: API endpoint and contract

**Files:**
- Modify: `memoryos-api/src/main/java/io/memoryos/api/source/GoogleDriveCredentialController.java`
- Create: `memoryos-api/src/main/java/io/memoryos/api/source/contract/GoogleDriveBrowseResponse.java` and `GoogleDriveBrowseItemResponse.java`
- Modify: `openapi.yml`, `web/src/lib/hey-api/**` (generated)
- Test: the existing Google credential API test class (find it with `grep -rl GoogleDriveCredentialController memoryos-api/src/test`), or a new `GoogleDriveBrowseApiTest` in the `LarkSourceApiTest` MockMvc style.

**Interfaces:**
- Consumes: `GoogleDriveSourceService.browse` (Task 2).
- Produces: `GET /api/credentials/google-drive/{credentialId}/browse?parentId&cursor&size`, with `operationId = "browseGoogleDriveCredential"` and a no-store `200` body `GoogleDriveBrowseResponse { credentialRevision, items: GoogleDriveBrowseItemResponse[], nextCursor }`. Item fields match `BrowseItem`, with `kind` an enum, `mimeType` nullable, and every field required. The generated web names are `browseGoogleDriveCredentialOptions` and `browseGoogleDriveCredentialInfiniteOptions`.

- [ ] **Step 1: Write the failing test:** the authorized actor gets `200` with items mapped, and `SourceException.notFound` from the service maps to `404`. `size=101` is `400`.
- [ ] **Step 2: Run it to see it fail:** `./gradlew.bat :memoryos-api:test --tests '*GoogleDriveBrowseApiTest*'`.
- [ ] **Step 3: Implement** the controller method and the records (`@Schema(additionalProperties = FALSE)`).
- [ ] **Step 4: Regenerate:** run `MEMORYOS_OPENAPI_WRITE=true ./gradlew.bat :memoryos-api:test --tests '*OpenApiContractTest*'`, then `pnpm --dir web generate:api`. Also confirm that the hand-edited `errorItemId` description from the base branch is rewritten into springdoc's form.
- [ ] **Step 5: Run** the API test and `OpenApiContractTest` without the write flag. Both should pass.
- [ ] **Step 6: Commit** in two parts:
  - `feat(api): browse endpoint for Google credentials`;
  - `chore(api): regenerate the client for Google Drive browsing`.

### Task 4: Picker selection model and tree

**Files:**
- Create: `web/src/features/sources/google-drive/google-drive-picker-selection.ts` (pure logic)
- Create: `web/src/features/sources/google-drive/google-drive-picker.tsx` (tree and selected list)
- Test: `web/src/features/sources/google-drive/google-drive-picker-selection.test.ts`, `google-drive-picker.test.tsx` (MSW, as `google-drive-panel.test.tsx` does)
- Modify: `web/src/i18n/app-translations.vi.ts`

**Interfaces:**
- Consumes:
  - Task 3's generated `browseGoogleDriveCredentialInfiniteOptions`, `GoogleDriveBrowseItemResponse`.
  - `googleDriveFileId` from `google-drive-selection.ts`. Export it there if it is not exported yet; it is already exported.
- Produces in `google-drive-picker-selection.ts`:
  - `type PickedItem = { id: string; name: string; kind: "FOLDER" | "FILE"; mimeType: string | null }`
  - `pickedLink(item: PickedItem): string`, which returns `https://drive.google.com/drive/folders/{id}` for a folder and `https://drive.google.com/file/d/{id}/view` for a file.
  - `selectedIds(picked: PickedItem[], pastedLinks: string[]): Set<string>`, the IDs of the picked items and the pasted links.
  - `tick(picked: PickedItem[], item: PickedItem, loadedDescendantIds: string[]): PickedItem[]`, which adds the item and drops picked items among its loaded descendants.
  - `untick(picked: PickedItem[], pastedText: string, id: string): { picked: PickedItem[]; pastedText: string }`, which removes the item, or the pasted line whose file ID is `id`.
  - `combinedLinks(picked: PickedItem[], pastedLinks: string[]): string[]`, the picked links first, then the pasted links.
- Produces in `google-drive-picker.tsx`: `GoogleDrivePicker({ credentialId, picked, pastedText, disabled, onChange })`, where `onChange: (next: { picked: PickedItem[]; pastedText: string }) => void`.
  - The tree is on the left and the "Selected (n)" list on the right; stacked under 48rem.
  - Each level loads when opened, with "Load more".
  - A loaded item whose ID or any loaded ancestor's ID is in `selectedIds` shows as ticked, disabled when the ticked one is an ancestor.
  - `MY_DRIVE`, `SHARED_DRIVE` and unsupported files have no enabled checkbox; unsupported files show an "Unsupported" badge.
  - The "Paste links instead" `Collapsible` holds the existing `GoogleDriveLinks` field, open when `pastedText` is not empty.
  - Provider errors show `sourceMutationError(cause, "google-drive")` copy with Retry.
  - Components: `Checkbox`, `Collapsible`, `ScrollArea`, `Button`, `StatusBadge`, `FileTypeIcon`.

- [ ] **Step 1: Write the failing tests.**
  - Selection model:
    - `pickedLink` gives the exact URLs above.
    - Ticking a folder drops a picked child.
    - `untick` of a pasted ID removes exactly that line and keeps the others.
    - `combinedLinks` order.
    - `a ticked item and a pasted link of the same file are one duplicate`: `googleDriveSelectionError({scopeMode:"SPECIFIC", links: combinedLinks(...)}, policy)` reports the duplicate.
  - Tree:
    - The top level shows My Drive and two drives, none tickable.
    - Opening a folder lists children.
    - Ticking a folder after opening it disables its children.
    - `loads the next page of a folder`: the second page is appended once.
    - An unsupported file shows the badge and no enabled checkbox.
    - A pasted link of a loaded file shows that file ticked.
- [ ] **Step 2: Run them to see them fail:** `pnpm --dir web exec vitest run src/features/sources/google-drive/google-drive-picker`.
- [ ] **Step 3: Implement** both files and the translations.
- [ ] **Step 4: Run** the same command. It should pass.
- [ ] **Step 5: Commit** `feat(web): Google Drive picker tree and selection`.

### Task 5: Use the picker on create and on selection editing

**Files:**
- Modify:
  - `web/src/features/sources/google-drive/google-drive-source-draft.ts`: the form gains `picked: PickedItem[]`, with default `[]`.
  - `google-drive-source-form.tsx`: Specific scope renders `GoogleDrivePicker` in place of the bare `GoogleDriveLinks`.
  - `create-google-drive-source-page.tsx`: `links = combinedLinks(picked, parseGoogleDriveLinks(linksText))`. The failure message names a picked item by name.
  - `use-google-drive-selection-draft.ts` and `google-drive-selection-panel.tsx`: the draft holds `picked` beside `links`, and the panel renders the picker with the Source's `configuration.credentialId`.
  - `google-drive-selection.ts`: `withFailedGoogleDriveLink(message, itemId, links, picked?: PickedItem[])` prefers the picked item's name.
- Test: `google-drive-panel.test.tsx`, `google-drive-selection.test.ts`, and a create-page test where one exists (`grep -l CreateGoogleDriveSourcePage web/src`).

**Interfaces:**
- Consumes: Task 4's `GoogleDrivePicker`, `PickedItem`, `combinedLinks`.

- [ ] **Step 1: Write the failing tests:**
  - Panel: a Source with a saved link opens the editor with "Paste links instead" open and the saved link's file ticked when its folder is loaded. Ticking another folder and saving sends `links` = [picked folder link, saved link].
  - `names a ticked item that failed by its name`: `server.finish("FAILED", "SOURCE_GOOGLE_NOT_FOUND", "<picked id>")`, so the alert contains "Link that failed: <item name>".
  - `withFailedGoogleDriveLink` with `picked` returns the name.
- [ ] **Step 2: Run them to see them fail:** `pnpm --dir web exec vitest run src/features/sources/google-drive`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm --dir web check`. It should pass. A `library-page.test.tsx` failure under load is known; rerun it alone.
- [ ] **Step 5: Commit** `feat(web): choose Drive files and folders when creating or editing a Source`.

### Task 6: Documents and runtime check

**Files:**
- Modify: `docs/specs/connector.md`:
  - line 43: replace "No account browser … is added" with the picker;
  - Google selection section: the browse endpoint, its authority, bounds, kinds and cursor.
- Modify: `docs/tests/connector.md` (rows for Tasks 1–5), `docs/roadmap.md` (Active row), `docs/increments/active/google-drive-picker/design.md` (Shared drive top level through `listDriveRoot`).

- [ ] **Step 1: Write the document changes.**
- [ ] **Step 2: Exercise the runtime.**
  - Start the local API (port 18080) and Vite (port 8080) as in the README.
  - Sign in, then on `/admin/sources/new` → Google Drive → a connected credential → Specific, browse My Drive, tick a small folder (the YOUNGXV AUTO fixture) and create the Source. It should activate.
  - If a Workspace account with a Shared drive is available, open one and confirm its top level lists. Otherwise, record that as not yet observed in the plan's Status.
- [ ] **Step 3: Stop** everything started (API, Vite, Edge/Playwright).
- [ ] **Step 4: Commit** `docs(sources): Google Drive picker in the connector spec and test matrix`.

## Status

- 2026-11-30: plan written; branch `feat/google-drive-picker` created from `fix/google-drive-link-errors`.
