# Verification: A saved Chat citation draws only the text it cited

Issue [#1005](https://github.com/kl3inIT/MemoryOS/issues/1005). Synthetic documents and figures only; staging was
not read, written or restarted.

## Each row of the owner's table

| Case | What opens | Evidence |
|---|---|---|
| Same generation, the passage's text is the cited text | As today: the matched passage marked, its PDF region drawn | `DocumentSearchServiceTest.aCitationWhosePassageStillHoldsItsTextIsCitedEvenUnderAnotherHeader` (`CITED` under another `Title:`/`Section:` header); `chat-citation-reading.test.tsx` "draws the cited passage…", "keeps the expanded dialog's citation…", file "still marks its passage…", excerpt "quotes the cited passage…"; `chat.spec.ts` "grounds prose citations…" (one box, one marked passage) |
| Same generation, another text at the ordinal | The document from its start, nothing marked, drawn or jumped to, no rail | `DocumentSearchServiceTest.aRebuildThatRenumberedTheSameGenerationLeavesTheCitationUnconfirmed`; `chat-citation-reading.test.tsx` "opens the document unmarked from its start…", "marks nothing and shows no citation rail in the expanded dialog…", excerpt "never quotes the passage now at the ordinal"; `chat.spec.ts` "a saved citation opens unmarked…" (PDF original with no box, passages with no mark) |
| Saved before a fingerprint was stored | Same as above | `DocumentSearchServiceTest.aCitationSavedBeforeFingerprintsIsUnconfirmed`; `ChatSourceLegacyJsonTest` (old rows read null); `chat-citation-reading.test.tsx` "opens an answer saved before fingerprints unmarked…" (no `fingerprint` sent); `chat-citation-selection.test.ts` |
| Newer generation, still readable | The current generation with the note, nothing drawn | `DocumentSearchServiceTest.aNewerGenerationOpensTheCurrentDocumentUnderTheSameChecksAndNeverTheOldOne` (old generation never read; served generation checked before and after); `chat-citation-reading.test.tsx` "opens the current version with a note…" (original asked for the current generation); `chat.spec.ts` "a saved citation opens unmarked…" (panel and dialog) |
| No longer readable, or removed | Unavailable, as today | `DocumentSearchServiceTest.aCitationOfADocumentNoLongerReadableOrRemovedIsUnavailable` (also access lost during the read); `chat-citation-reading.test.tsx` "is unavailable, as before…"; `chat.spec.ts` "grounds prose citations…" (denial) |
| Conversation file citation (`fileLocation.generation`/`ordinal`) | The same rules | `DocumentSearchServiceTest.aConversationFileCitationIsComparedAndOpensItsCurrentGeneration`, `privateFileReaderRejectsWrongScopeAndStaleGenerationWithoutSourceAuthorization`; `FileReaderToolTest.aCitedFilePassageKeepsItsBodysFingerprintAndACharacterRangeNone`; `chat-citation-reading.test.tsx` file citation tests |
| Header-only change keeping the body | Still `CITED` | `DocumentChunkTest`; `DocumentSearchServiceTest.aCitationWhosePassageStillHoldsItsTextIsCitedEvenUnderAnotherHeader` |

## Failing first

Commit `test(chat): a saved citation draws only text the server confirms (#1005)` holds the tests alone, on main's
code:

- `./gradlew :memoryos-core:compileTestJava`: BUILD FAILED, 138 compile errors (no `DocumentChunk.fingerprint`,
  `CitedPassage`, `CitationState`, `Provenance.fingerprint`, `FileLocation.fingerprint`, or the cited-passage
  readers).
- `pnpm exec vitest run src/features/chat/sources/chat-citation-reading.test.tsx`: 8 failed, 4 passed. The renumbered,
  legacy, changed-generation, rail, file and two excerpt tests fail by assertion (the passage now at the saved ordinal
  is marked, the old generation is asked for, the moved text is quoted); the first fails because no `ordinal` is
  sent. The four "as today" tests pass.

## Screenshots

Taken by `chat.spec.ts` "a saved citation opens unmarked when its passage moved, and on the current version when the
file changed" (desktop 1440×900, phone 390×844).

| State | Desktop | Phone |
|---|---|---|
| Passage moved, original | ![](citation-moved-original-desktop.png) | ![](citation-moved-original-phone.png) |
| Passage moved, passages | ![](citation-moved-passages-desktop.png) | ![](citation-moved-passages-phone.png) |
| File changed, original | ![](citation-changed-original-desktop.png) | ![](citation-changed-original-phone.png) |
| File changed, passages | ![](citation-changed-passages-desktop.png) | ![](citation-changed-passages-phone.png) |
| File changed, expanded dialog | ![](citation-changed-dialog-desktop.png) | (no dialog on a phone) |
