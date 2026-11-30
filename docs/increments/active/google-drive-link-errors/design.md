# Google Drive link errors name the link

## Problem

A Specific Google Drive selection accepts up to 1,000 links (`maxExplicitRootsPerSource`). Two kinds of failure leave the person searching through all of them:

1. **At admission.** `DefaultGoogleDriveSourceService.rootIds` rejects the first malformed link with "Paste an HTTPS Google Drive file or folder link." and a duplicate (two links to the same file ID) with "Each link must identify a different file or folder." Neither says which link. The browser checks only the count and each link's length before submitting.
2. **During verification.** The worker verifies each root in batches. A root that is unreachable (`SOURCE_GOOGLE_NOT_FOUND`), unsupported (`SOURCE_GOOGLE_ROOT_UNSUPPORTED`, `SOURCE_GOOGLE_UNSUPPORTED`), a whole drive (`SOURCE_GOOGLE_ROOT_LINK_INVALID`) or inside another root (`SOURCE_GOOGLE_ROOTS_OVERLAP`) fails the whole operation. The operation stores only the error code, so the page shows a general message about "this file" a minute after saving.

## Decision

**The browser checks what it can before submitting.** `google-drive-selection.ts` reads each link with the same rules as the server's `fileId`: HTTPS only, no user info, port 443 or none, host `drive.google.com` or `docs.google.com`, the Drive and document path forms anchored at both ends, or `/open` with exactly one `id=` parameter, and an ID of `[A-Za-z0-9_-]{1,256}` other than `root`. A link that does not read is malformed; two links whose IDs are equal are duplicates, even when the URLs differ. `googleDriveSelectionError` reports them, showing at most three links and a count of the rest, so the field error and the submit gate agree on create and on the Source's selection draft. Positions are not reported: links are split on commas as well as line breaks, so a list position is not a textarea line.

**The operation names the item whose verification failed.** V205 adds nullable `source_selection_operations.error_item_id`. `SelectionOperations.finish` writes it, and `continueLater` and the supersession path clear it. `SourceOperationView` and the `SourceOperation` response carry `errorItemId` (required and nullable, as `errorCode` is); every other operation type returns null.

The Google selection adapter remembers the entry it is verifying (the pasted root or the approved linked file, never an ancestor read while proving coverage). It reports that entry for:

- validation failures of the entry: overlap, unsupported root, whole-drive link, unavailable linked document;
- provider failures about that file: `NOT_FOUND`, `UNSUPPORTED`, `MALFORMED`.

It reports nothing for failures that are not about one link: authentication, scope, quota, unavailability, inconsistency, stale or superseded authority, or anything raised by the intent recheck. General scope never reports an item, since its only entry is the account's My Drive root.

The Google create page and selection draft map `errorItemId` back to the pasted link whose file ID matches and add it to the message ("Link: …"). When no pasted link matches, for instance a linked-document approval, the message stays as it is. The shared creation hook stays provider-neutral: the Google page passes a formatter.

## Non-goals

- Activation stays all-or-nothing: a failure still creates no partial Source and replaces no active selection ([connector spec](../../../specs/connector.md#google-selection-and-synchronization)).
- Verification stops at the first failure, so only that link is named. The message says "the link that failed", not "all bad links".
- Admission errors on the server stay unnamed. The browser now prevents them, and the server keeps rejecting them as before.
- SharePoint and Lark selections keep returning a null `errorItemId`.
- The file ID is not added to logs.
