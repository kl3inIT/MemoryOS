# Plan: A Chat document citation draws nothing

Design: [design.md](design.md). Issue [#1011](https://github.com/kl3inIT/MemoryOS/issues/1011). One pull request,
independent of #1005 and #1006.

## Steps

1. **Failing tests first.** `chat-document-citation.test.tsx`: side panel (Markdown passages and original, PDF
   original), expanded dialog, source list and hover card, each with and without `matchingOrdinal`; Web and
   conversation-file citations keep their excerpt and passage. Committed before the fix and red on `main`.
2. **Fix.** `citationSelection` gives a document citation no match; `SourceExcerpt` renders none for a document;
   details drop page and sheet; the Chat dialog keeps its passages/original toggle without the rail; a Chat
   document citation's PDF reader (only) offers no "Về đoạn trích dẫn".
3. **Older tests.** `chat-citation-selection.test.ts` asserts the saved match is kept and not drawn;
   `citation-locating.test.tsx` drops its Chat shape (Search shapes unchanged); `chat.spec.ts` citation cases
   assert no mark, no jump and no excerpt.
4. **Browser.** `chat-document-citation.spec.ts` with a seeded answer citing a text PDF, a scanned PDF with
   regions, Word with a table, Excel, Markdown and text (`tests/fixtures/document-citations.ts`), desktop and
   phone: both tabs, hover card and list, quick switching, tabs, reopening, reload, a shared and a branched
   conversation (the fixture backend gains the branch endpoint), and the expanded dialog. Screenshots.
5. **Docs.** `docs/specs/chat.md`, `docs/tests/chat.md`, roadmap, this increment.
6. **Gates.** `pnpm --dir web check`; the changed and citation browser specs locally; CI.

## Acceptance

CI green; the independent review passes on the latest head; the owner (through the MemoryOS Bot) gives the
go-ahead to merge. Then move this increment to `completed/`.
