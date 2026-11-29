# Choose Google Drive files and folders by browsing

## Why

A Specific Google Drive Source is scoped by pasting file and folder links, up to 1,000. To get a link, the person opens Drive in another tab, copies it, comes back and pastes it, once for every item. The product owner asked on 2026-11-29 for a way to browse the connected account's Drive inside MemoryOS and tick the folders and files instead.

The [connector spec](../../../specs/connector.md#browser-product-model) currently says "No account browser … is added". This increment reverses that sentence by the owner's decision. The MEM-106 redesign already took Relevance AI's Google Drive picker (tree on the left, selection on the right) as its reference for this step ([MEM-106 design](../../completed/mem-106-sources-shadcn-redesign/design.md)). That picker was never built.

## Goals

- When creating a Specific Google Drive Source, the person can browse **My Drive** and **Shared drives** of the selected credential and tick folders and files.
- The same picker is available when editing the selection of an existing Specific Source.
- The selected items appear in a list beside the tree, with name and icon, and each can be removed.
- Pasting links keeps working beside the picker. It is the way to add items from "Shared with me", or links already at hand.
- The picker does not offer choices the server would refuse:
  - My Drive itself or a whole Shared drive cannot be ticked. They are only containers to open.
  - Shortcuts and trashed items are not listed.
  - A folder's descendants cannot be ticked while the folder is ticked.

## Non-goals

- "Shared with me" is not browsable. Its items belong to other people and disappear when unshared, and the list is flat and often huge. A pasted link still works.
- No search across the account in this increment (see [Left to the builder](#left-to-the-builder)).
- No change to General scope ("Entire My Drive"), to verification, or to the 1,000-root quota.
- No change to how links are admitted. The picker produces the same links the person could paste.

## Anti-goals

- A Google access token must never reach the browser. Google reads stay on the server, as they do today.
- Browsing must not write anything: no selection, discovery or Source state changes until the person saves.
- The picker must not show another credential's Drive to someone who could not use that credential.

## Approaches considered

| Approach | Trade-off | Decision |
| --- | --- | --- |
| **A. Tree browser inside MemoryOS.** The server lists folders through the stored credential; the web shows a shadcn checkbox tree. | Server-side reads keep the token on the server and work for OAuth and service-account credentials alike. The look matches the rest of the app. Needs a new endpoint and UI. | **Chosen** by the owner. |
| B. Google Picker (Google's hosted file dialog). | Little code, familiar Google UI. But it needs an OAuth access token in the browser, and with `drive.readonly` that token reads the whole Drive. Each deployment must also enable the Picker API and create an API key. It does not work with service-account credentials, and its look differs from the app. | Rejected. |
| C. Keep paste-only, with better paste handling. | Does not remove the trip to Drive, which is the complaint. | Rejected. |

## Design

### Server: browse one level of a credential's Drive

`GET /api/credentials/google-drive/{credentialId}/browse` reads one page of one level. The parameters are `parentId` (optional) and `cursor` (optional). A page is one provider page; there is no `size` parameter, since Drive is read in one call whatever the page size (builder's call during Task 2).

- **Without `parentId` (top level):**
  - The first entry is **My Drive**, which is the account's real root ID, resolved through `metadata("root")`.
  - It is followed by each of the account's **Shared drives** as its own row, through a new gateway method that reads Drive's `drives.list`.
  - There is no "Shared drives" group row, so the contract needs no pseudo-parent (builder's call, 2026-11-29).
  - The list covers only the drives the credential's user belongs to, never `useDomainAdminAccess`. A service account therefore lists its admin's drives, which are the drives synchronization can read.
  - Top-level entries are expandable but never selectable.
  - The shared-drive list is paged by `cursor`.
- **With `parentId`:**
  - Returns the children of that folder or Shared drive, through the existing `GoogleDriveGateway.Session.listFiles`. It already sets `supportsAllDrives` and `includeItemsFromAllDrives`, and it already serves explicit folders inside Shared drives during synchronization.
  - The parent's metadata is read first: a trashed or non-folder parent is `404`.
  - A Shared drive's top level (its metadata has `id == driveId`) is listed by the new gateway method `Session.listDriveRoot` with `corpora=drive` and `driveId`, the form Google documents for a drive's contents. Synchronization has never listed that level, since whole drives are refused as roots. It should still be observed against a real Workspace account with a Shared drive.
  - The order is folders first, then files, each by name, as `listFiles` already orders them.
  - Trashed items and shortcuts are dropped.
- **Each item carries:**
  - `id`, `name`, `mimeType`;
  - `kind` (`MY_DRIVE`, `SHARED_DRIVE`, `FOLDER` or `FILE`);
  - `selectable`: false for `MY_DRIVE` and `SHARED_DRIVE`;
  - `supported`: a file type MemoryOS can index, by the same rule synchronization uses. An unsupported file is listed but not selectable, so the person sees why it is missing.
  - `expandable`: folders and drives.
- **The cursor** wraps the provider's page token with the credential ID, the credential revision and the parent. A cursor from another parent or another credential revision is refused.

**Authority.** The caller needs the same authority as using the credential to create a Source:

- An active Tenant member.
- Global `SOURCES_MANAGE`, or scoped authority as the credential's owner (`requireCredentialOwner`).
- A usable credential.
- An unknown credential, or one the caller may not use, is `404`, as other credential reads are.

There is no Source-level fence, because browsing happens before a Source exists and writes nothing.

**Bounds:**
- One request makes at most two provider calls: the parent's (or My Drive's) metadata and one list.
- No SQL transaction is held across the provider call.
- Provider failures map to the existing `SOURCE_GOOGLE_*` problems: `AUTHENTICATION` marks the credential for reconnection as elsewhere, `NOT_FOUND`, `QUOTA`, `UNAVAILABLE`.
- Nothing is cached. The existing Redis metadata cache stays dedicated to the selection tree.

**Code placement:**
- A browsing class in `io.memoryos.connector.googledrive`.
- Published through the existing Google credential service interface in the `connector` root package.
- A controller method on `GoogleDriveCredentialController`, with request and response records under `api/source/contract/`.
- The gateway gains `sharedDrives(pageToken)`, implemented in `RestGoogleDriveGateway` in `sources`.
- `openapi.yml` and the Hey API client are regenerated.

### Web: picker beside the links

In the Specific scope of the create form (`google-drive-source-form.tsx`) and of the selection draft (`use-google-drive-selection-draft.ts` and its panel):

```
┌ Choose from Drive ──────────┬ Selected (3) ─────────┐
│ ▾ My Drive                  │ 📁 Contracts 2026   ✕ │
│   ☑ 📁 Contracts 2026        │ 📁 HROD/Processes   ✕ │
│   ▸ ☐ 📁 HROD                │ 📄 Payroll.xlsx     ✕ │
│ ▸ 🗄 Company handbook        │                       │
│ ▸ 🗄 Finance                 │ ▸ Paste links instead │
└─────────────────────────────┴───────────────────────┘
```

- **The tree** is lazy: a level loads when opened, with "Load more" for further pages. It uses registry components (`Checkbox`, `Collapsible`, `ScrollArea`) and follows the existing `google-drive-selection-tree.tsx` pattern where it fits. That tree serves saved Sources and keeps its own endpoint.
- **Ticking a folder:**
  - Unticks any already ticked items in its loaded subtree.
  - Shows its loaded descendants as ticked and disabled.
  - Ticking an item whose loaded ancestor is ticked is impossible.
  - Items not yet loaded are not known, so overlap with pasted links stays a server check, as today.
- **The selected list** shows every ticked item with its name and a remove button. Pasted links are listed in the same count.
- **The pasted-links field** moves under a "Paste links instead" disclosure. It is open by default when the draft already has pasted links, so an existing Source's saved links remain visible and editable.
- **Saving** turns each ticked item into its canonical link: `https://drive.google.com/drive/folders/{id}` for a folder, `https://drive.google.com/file/d/{id}/view` for a file. These are joined with the pasted links into the existing `links` array.
  - The request contract does not change.
  - The existing count, size, format and duplicate checks apply to the combined list.
  - A ticked item and a pasted link naming the same file are reported as a duplicate.
- **When verification fails**, the named link is shown by item name when the item was ticked (the picker knows the ID's name), otherwise by the pasted link. This builds on [google-drive-link-errors](../google-drive-link-errors/design.md).
- **One selection for both inputs.** The tree reads the file IDs of every pasted link, including an existing Source's saved links, which load into the pasted-links field as today. A loaded item whose ID matches one of those links shows as ticked, and its loaded descendants as ticked and disabled. So editing a Source does not invite ticking an item that is already saved, or a child of one. Unticking such an item removes its link from the field. Without this, the edit flow would mostly produce duplicate and overlap failures (builder's call, 2026-11-29).
- The picker is disabled while the credential is not connected, as the form already is, and shows the safe error copy for provider failures with a Retry.

### Documents

- [Connector spec](../../../specs/connector.md):
  - Replace "No account browser … is added" with the browse endpoint and the picker behaviour.
  - Describe the endpoint in the Google selection section.
- [Connector test matrix](../../../tests/connector.md): add the rows.
- Roadmap: add a row under Active.

## Tests

- **Core**, with the existing `GoogleDriveSelectionOperationTest` provider fixture or a similar one:
  - The top level lists My Drive, then Shared drives.
  - Children drop trashed items and shortcuts and mark unsupported files.
  - A cursor from another parent or credential revision is refused.
  - A scoped actor cannot browse another owner's credential.
  - A revoked or reconnect-needed credential is refused.
  - No provider call is made inside a transaction.
- **API:** the controller returns `404` for a credential the caller may not use, and the `OpenApiContractTest` contract.
- **Web (vitest):**
  - Ticking a folder disables its loaded descendants and removes ticked ones.
  - Drive roots are not tickable.
  - Saving sends canonical links plus pasted links.
  - A ticked item and a pasted link of the same file are reported as a duplicate.
  - A failure names the ticked item by its name.
- **Gateway:** `sharedDrives` against the recorded-response test style used for `RestGoogleDriveGateway`.

## Left to the builder

- The exact class and method names, following the [backend guide](../../../guidelines/backend.md).
- Whether the create page and the draft share one picker component: they should.
- Search by name across My Drive and Shared drives is a likely follow-up for large Drives. It is out of this increment, because Drive's search covers "Shared with me" as well and needs its own filtering decision.
