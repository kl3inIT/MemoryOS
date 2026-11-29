# Plan

- [x] Read the current marks in `citation-highlight.ts`, `citation-region.tsx`, `pdf-view.tsx`, `image-view.tsx`,
      `styles/base.css` and the Search card.
- [x] Owner decision: three marks (2026-11-29).
- [x] Three marks: `base.css` keeps `memoryos-citation` (light), `-term` and `-word`; `paintCitations` draws the
      citation being read only; `CitationRegion` drops tone opacities and the dashed outline, a scan's lone word
      is an underline; the PDF focus takes the region fill's strength and a match by meaning is filled.
- [x] Legend in the viewers' toolbars and on the Search page, Vietnamese source keys with English.
- [x] Unit tests: `highlight-legend.test.tsx`, `search-mark-legend.test.tsx`, updated `citation-region.test.tsx`
      and `file-preview.test.tsx`; e2e `search.spec.ts` assertions moved to the three marks (run on CI).
- [x] Specs: `docs/specs/document.md`, `docs/specs/search.md`; matrices `docs/tests/document.md`,
      `docs/tests/search.md`.
- [x] Owner-approved sketch (option A) and copy: the button reads *Chú thích* with a tooltip, the viewer's
      popover *Màu tô nghĩa là gì* adds *Đoạn đang xem*, the Search popover is *Cách đọc kết quả*.
- [x] Local gate: `pnpm --dir web check` (lint, format, typecheck, i18n, knip, routes and the production build
      within budget) green; five unit tests that timed out under full-suite load pass when rerun with two workers.
      The changed `search.spec.ts` cases pass locally; the full browser suite is left to CI.
- [x] Screenshots light and dark, desktop and phone, for the owner (kept outside the repository).
- [ ] Merged with the sidebar work in one pull request (owner decision); move this increment to `completed/`
      after it merges.
