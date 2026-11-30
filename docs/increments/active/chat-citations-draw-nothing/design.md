# A Chat document citation draws nothing

Issue [#1011](https://github.com/kl3inIT/MemoryOS/issues/1011). Browser only: no API, server, database or Search
change.

## Problem

A Chat citation of an indexed document opens the passage search matched (`matchingOrdinal`, or for an answer
saved before #954 the whole cited range) and draws it: the passage is selected in *Đoạn trích*, the original paints
its text, PDF regions or workbook row, the expanded dialog lists it in a rail with a match status, the reader opens
at it, the details show its page, and the hover card and source list quote it. That passage is what search matched,
not the evidence for the cited statement. In the browser baseline on #1006 (78 marks, not a general accuracy rate),
57 marks drew something: 24 the whole support, 7 part of it and 26 text that does not support the statement.

## Decision (owner, 2026-11-30)

Wherever the evidence cannot be established, draw nothing, and stop the current drawing now, without waiting for
#1006, accepting that the correct highlights go too. This is #1006's result for an occurrence with no verified
evidence, delivered earlier; not a setting or a temporary mode, so there is no flag. #1006 adds verified highlights
on top of it; #1005 (generation fingerprints) must not bring the highlight, the jump or the excerpt back.

## Design

The reader already opens a document with no citation, as the Library does: `DocumentSelection.matches` empty means
no active match, the first window (`from=0`), no selected passage, no cited text for the original to locate, no
regions, rows or pages, and no rail. A Chat document citation is opened that way.

- `citationSelection` (`web/src/features/chat/sources/chat-citation-selection.ts`) returns `matches: []` for a
  source with a `documentId`, whether or not it saved `matchingOrdinal`. A conversation file's indexed citation
  (`fileLocation.ordinal`) keeps its one matched passage: conversation-file citations do not change.
- The panel's `ChatDocumentEvidence` and the expanded `DocumentPreviewDialog` read that selection, so both tabs
  open at the start with nothing marked; the PDF opens on page 1 with no region.
- The PDF reader treats page 1 as the cited page when it is given none, so after scrolling it offers "Về đoạn trích
  dẫn". A Chat document citation's reader (the panel's original tab and the Chat dialog) passes `uncited`, which
  hides that button; nothing else passes it, so Search, a `/search?doc=` link and the Library keep main's behaviour,
  button included (`pdf-view.test.tsx`).
- The dialog's toggle between the original and *Toàn bộ đoạn trích* lived in the citation rail. With no rail, a
  Chat dialog shows the same toggle on its own bar, so it keeps both views. A Chat dialog with no match no longer
  says a match is highlighted when it lacks type and provider details; Search and Library keep that line as before.
- `SourceExcerpt` renders nothing for a document source, so the hover card and source list show title and details
  only and no passage is requested for them (the 30-second excerpt cache goes with it). Web and file excerpts stay.
- The details (`sourceMeta`, hover card and header `DocumentMeta`) drop the page and sheet read from the cited
  window's provenance; type and provider stay.
- Removed as unused: `sourceLocationLabels`, `matchingProvenance`, the passage-list hint "Các đoạn được trích dẫn
  được tô sáng" (only reachable for document citations, which always have the original tabs) and the excerpt's
  loading and error strings.

Saved citations and the API keep `matchingOrdinal` and provenance; #1005 and #1006 need them. Search is untouched:
its reader receives its own matches and terms.

## Reference

Onyx `40eb240df` (`web/src/lib/search/utils.ts`) opens a citation's document by its link without using the saved
chunk index. Hiding the excerpt is our own choice, for the same reason: an excerpt from the wrong passage looks
like evidence.

## Out of scope

A document whose generation has changed still cannot be opened (#1005). Wrong source numbers are #1006.
