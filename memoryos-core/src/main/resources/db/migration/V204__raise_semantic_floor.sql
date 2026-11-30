-- The semantic floor default moves from 0.70 to 0.72 (cosine similarity 0.40 to 0.44): at 0.70 a question
-- brought back passages that only shared its topic. The floor is recorded per search generation, so the new
-- deployment default reaches only generations seeded after it; the PRESENT and FUTURE generations that still
-- hold the old default are moved with it. A floor an administrator chose (any other value) and PAST
-- generations, which no search reads, are left unchanged.
UPDATE search_settings
SET minimum_semantic_score = 0.72
WHERE status IN ('PRESENT', 'FUTURE')
  AND abs(minimum_semantic_score - 0.70) < 1e-9;
