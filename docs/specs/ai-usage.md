# AI usage and costs

The `usage` capability records every AI call MemoryOS makes into a daily ledger and reports it to model managers as "AI costs" (vi: "Chi phí AI"). Delivered by [MEM-98](../increments/completed/mem-98-ai-costs/design.md); usage reports ([MEM-139](../increments/completed/mem-139-usage-report/design.md)) and limits ([MEM-123](../increments/completed/mem-123-ai-usage-limits/design.md)) build on it; per-call external-data records (MEM-134) will.

## Ledger

`ai_usage` (V85) is a daily UTC rollup, as Onyx `user_usage`: one accumulating row per Tenant, actor, day, flow, provider name, model name and data boundary (`UNIQUE NULLS NOT DISTINCT`), upserted by `AiUsageRecorder`. Each row carries calls, input, output and cache-read tokens, image count, audio seconds, known cost in USD and `unknown_cost_calls` (never more than `calls`).

- **Written synchronously, never dropped.** Chat writes in the transaction that finishes the turn; other flows write when their provider call returns. Onyx queues samples and drops them under pressure; MemoryOS does not, because limits (MEM-123) will block on these totals.
- **Unknown cost stays unknown.** A call without a price adds its tokens and one `unknown_cost_calls`; it never adds 0 to the cost. A model priced 0/0 is priced and costs 0.
- **Partly known usage is kept.** A turn or task makes several model calls; when some report no usage, the row adds what the others reported (tokens and their cost) and still counts one `unknown_cost_calls` (`ModelAccounting.complete`, `AiUsage.unknownCostCalls`). The stored answer shows tokens only when they are complete (`ModelAccounting.shown`), so partial totals never read as the whole turn. Before 2026-10-02 one silent call erased the whole turn's usage, and work made only of synchronous calls (the guardrail check, meeting minutes, transcript corrections) was always recorded as unknown because known usage required a streamed call (`ModelGuard.usageKnown`); usage recorded before then is not recovered.
- **Names and boundary at call time.** Provider and model names and the provider's data boundary (MEM-102) are copied into the row; provider and model configuration IDs are kept without foreign keys, so renaming, relabelling or deleting catalog entries leaves history unchanged.
- **Actor is nullable** for system work (document indexing embeddings). The actor reference does not cascade.
- Per-message usage on `chat_message` stays; the ledger is the aggregate.

## Flows

`CHAT`, `CHAT_NAMING`, `CHAT_GUARDRAIL`, `CHAT_COMPACTION` (the summary of a long conversation's earlier turns, MEM-268), `CHAT_FOLLOW_UPS` (the questions offered under an answer, MEM-266), `CHAT_CITATION_CHECK` (the check of which passages support each citation after an answer, #1006; V206 adds it to the check, `NOT VALID`), `AGENT_BUILDER` (an Agent Builder turn, MEM-280), `DEEP_RESEARCH`, `EMBEDDING_QUERY`, `EMBEDDING_INDEXING`, `IMAGE_GENERATION`, `IMAGE_EDIT`, `SPEECH_TO_TEXT`, `TEXT_TO_SPEECH`, `MEETING_MINUTES`, `MEETING_CORRECTION`, `OCR` (a page read by a model chosen as the OCR reader, MEM-243). A new AI task adds a value to `AiUsageFlow` and the table's check constraint (V138 added `CHAT_GUARDRAIL`, V139 validates it).

| Flow | Captured by | Usage |
| --- | --- | --- |
| Chat, Deep research | `ChatTurnService` when the turn settles (completed, stopped or failed), summed over every `ChatModelGuard` of the turn | Provider-reported input, output and cache-read tokens; cost from the model price |
| Conversation naming | `ChatTurnService.recordNaming` after the title call | Same, on the naming model |
| Question check (guardrail) | `ChatTurnService.recordCheck` after the check's call, on the model that ran it | Same; recorded apart from `CHAT` since 2026-10-02, so Chat counts each turn once |
| Long conversation summary | `ChatCompactions` after the summary call, on the `CHAT_COMPACTION` model, failed calls included | Same; apart from `CHAT`, as Onyx records `CHAT_HISTORY_SUMMARIZATION` (V172 adds the flow, V173 validates it) |
| Citation evidence check | `ChatCitationChecks` after its one call, on the `CHAT_CITATION_CHECK` model, failed calls included | Same; apart from `CHAT`, so Chat counts each turn once (V206) |
| Follow-up suggestions | `ChatTurnService.recordFollowUps` after the suggestion call, on the `CHAT_NAMING` model, failed calls included | Same; apart from `CHAT` (V199 adds the flow with `NOT VALID`; every new row is checked) |
| Agent Builder | `ChatTurnService` when a builder turn settles, as a Chat turn is, on the `AGENT_BUILDER` model | Same; apart from `CHAT`, so Chat counts answers only (V190 adds the flow, V191 validates it) |
| Search and indexing embeddings | `ValidatedEmbeddingService` per batch with a known caller | Reported tokens; priced by `memoryos.search.embedding-input-price-per-million`, unknown when unset |
| Image generation and editing | `ImageProviderClient` after a delivered image | One image; cost unknown |
| Speech-to-text | `VoiceTranscriptionService` once when a dictation session closes, and `BatchTranscriptionService` once per uploaded recording | Seconds from the audio received (16-bit mono 24 kHz), or the length the provider reported for a recording; cost unknown |
| Text-to-speech | `VoiceSynthesisService` per synthesis | One call; cost unknown |
| Meeting minutes | `TranscriptSummarizer` after the call that writes one meeting's minutes | Reported tokens on the minutes model; cost from the model price |

## Pricing

Model prices are USD per million tokens on the catalog model (`ModelSettings.Pricing`): input, output and an optional cache-read rate. Prompt tokens include cached ones, as in Onyx, LiteLLM and 9router, so a call costs `(input − cached) × input rate + cached × cache-read rate + output × output rate`; without a cache-read rate cached input costs the input rate. Embabel prices every input token at the input rate; `ModelPricing.cacheDiscount` subtracts the difference once the turn's cached tokens are known. Anthropic bills a five-minute cache write at 1.25 times the input rate, so its adapter's `ModelPricing.cacheWritePremium` adds `0.25 × written × input rate`; other providers bill writes as input. Written tokens count as input in the totals and are not stored apart. The installed catalog (`known-models.json`) carries LiteLLM's `cache_read_input_token_cost` as `cachedInputPerMillion`. Local models (vLLM, Ollama) have no price until a manager sets one; 0/0 declares them free.

All costs are estimates from provider-reported usage and catalog prices, not provider invoices.

## HTTP

Every endpoint except `/mine` requires `MODELS_MANAGE` (implied by `SYSTEM_ADMIN`). `from` and `to` are inclusive UTC dates, at most 366 days apart. Summary, daily and breakdown accept optional `model` and `flow` filters.

| Method and path | Contract |
| --- | --- |
| `GET /api/ai-costs/summary?from&to` | `AiCostSummary`: cost, External cost, calls, unknown-cost calls, input/output/cache-read tokens, images, audio seconds, active people |
| `GET /api/ai-costs/daily?from&to&split=BOUNDARY\|MODEL\|NONE` | `AiCostDay[]`: one entry per day and series |
| `GET /api/ai-costs/breakdown?from&to&by=ACTOR\|GROUP\|MODEL\|FLOW\|PROVIDER&limit` | `AiCostRow[]` ranked by cost, at most `limit` (1–200, default 50); system work is one `SYSTEM` row; a person counts in every Group they belong to at query time |
| `GET /api/ai-costs/mine?from&to` | `AiCostDetail` of the caller only (`CHAT_READ`), shown in Settings → Usage with the prices of the models the caller may use |
| `GET /api/ai-costs/detail?from&to&actorId` or `&system=true` | `AiCostDetail`: one person's (or system work's) summary, daily cost by model, and rows by model, flow and provider |
| `POST /api/ai-costs/reports` `{from, to}` | 202 `UsageReport` in `PENDING`; the Worker builds it |
| `GET /api/ai-costs/reports` | The Tenant's 50 newest `UsageReport`s, whoever requested them |
| `GET /api/ai-costs/reports/{reportId}/content` | The ZIP of a `READY` report (`application/zip`, attachment); 404 for any other state, id or Tenant |

## Spending limits

`ai_usage_limit` (V103) caps what may be spent, as Onyx's `token_rate_limit` does. One row per Tenant and scope:
`TENANT`, `GROUP` (one row per Group) or `PERSON`, where `PERSON` is one budget applied to each person separately,
not a budget for one named person. A service account ([identity](identity.md#account-classification-and-group-authority))
is not a person: `PERSON` never binds it and it is not the "busiest person", while its spend counts in `TENANT`
and in its Groups' budgets, is its own line in costs by actor, and it is left out of the people of the AI costs
totals and of the seats and active people of a usage report. A row sets a token budget, an estimated cost budget, or
both, over a period of `period_days` whole UTC days, and can be kept but switched off.

- **When the count starts.** A limit counts only the spend settled from the moment it was set, its anchor
  (`anchored_at`, V208), and never what was spent before ([design](../increments/active/ai-limit-from-now/design.md)).
  Its periods are runs of `period_days` whole UTC days from the anchor's day, that day being the first: the first
  period starts at the anchor itself, every later one at UTC midnight, where the daily ledger splits. When a period
  ends, what was used goes back to 0 and the next period starts at that boundary. Because the ledger is a daily
  rollup, anchoring a limit copies what each actor has already spent that UTC day into `ai_usage_limit_baseline`,
  which is subtracted while the first period runs.
- **What starts the count again.** Changing a token or cost budget, or switching a limit off, keeps the anchor, the
  period and what was used, so raising a budget lifts a refusal at once. Creating a limit, changing `period_days`,
  switching a disabled limit back on and *Recalculate from now* anchor it at now with 0 used. V208 re-anchored every
  limit that existed at deployment.
- **What counts.** Input and output tokens, and known cost, from rows that carry an actor. System work has no actor,
  so indexing a Source never fills anyone's budget. Cache reads are excluded from the token budget, as in Onyx.
- **What an unpriced model does.** It adds tokens and one `unknown_cost_calls`, never a cost, so a cost budget does
  not bind a local provider, an image or a voice call. Only a token budget binds every flow.
- **Where it is enforced.** A chat turn, and a session name, before the model is resolved and before anything is
  persisted. Onyx checks the same family and leaves images, voice, embeddings and indexing alone. Naming swallows the
  refusal and keeps its fallback name. A reply already streaming is never cut off.
- **What the check reads.** Spend that has settled. Turns still running are invisible, so turns starting together can
  overshoot a cap; the next turn is refused. Onyx overshoots further, writing usage from a queue seconds later.
- **Groups.** A Group limit binds every member of that Group, and a person in two capped Groups is bound by the
  tighter one. Onyx instead lets any Group under budget unblock the person.
- **A refused turn.** `429` with `Retry-After`, and a body naming the scope, the Group where there is one, and
  `resetsAt`: the end of the current period, when the count starts again at 0. Refusals are not written to the audit
  stream; at chat volume they would drown it.
- **Changes are evidence.** Creating, changing, recalculating and removing a limit is recorded through
  [audit](audit.md) as `ai_limit.create`, `ai_limit.update`, `ai_limit.recalculate` and `ai_limit.delete`. Create and
  update carry the anchor beside the budgets; recalculate carries the period set aside (its start and what had been
  used in it, for `PERSON` the busiest person's) and the new period's start.

| Method and path | Contract |
| --- | --- |
| `GET /api/ai-costs/limits` | The Tenant's limits with what has been spent against each in its current period, `periodStart` and `resetsAt` (the period's end); a per-person limit reports the busiest person. Requires `MODELS_MANAGE` |
| `POST /api/ai-costs/limits` | Sets one limit, counting from now; at least one budget, 1–366 days. Requires `MODELS_MANAGE` |
| `PUT /api/ai-costs/limits/{limitId}` | Changes the budgets, the period or the switch, by the rules above; who a limit applies to is fixed |
| `POST /api/ai-costs/limits/{limitId}/recalculate` | Anchors the limit at now with 0 used and answers it; `404` when it is not in the caller's Tenant. Requires `MODELS_MANAGE` |
| `DELETE /api/ai-costs/limits/{limitId}` | Removes it |
| `GET /api/ai-costs/limits/mine` | `MyAiUsageStanding`: `standing`, the budget that binds the caller, what they have spent against it in its current period, `periodStart` and `resetsAt`, absent when none binds; always a JSON body (an empty 200 reads as an empty object in the browser client, which the usage page took for a budget); any member |

## Usage reports

A usage report is Onyx's usage report export for one period, bounded like the page (at most 366 UTC days, no "All time"). A model manager requests it; the Worker task `memoryos-ai-usage-report-v1` claims the oldest `PENDING` report every 5 s with a 10-minute lease, builds it and stores the ZIP through `ObjectWriteService`. A failed attempt returns the report to the queue; the third failure, or a lease that lapses on the third attempt, marks it `FAILED`. A Worker whose lease lapsed cannot mark the report ready.

The ZIP holds:

- `usage_by_user.csv`: one row per `ai_usage` rollup row (person or system work, UTC day, flow, provider, model, data boundary) with the person's current Groups, calls, unpriced calls, tokens, images, audio seconds and cost in USD. Cells from user-controlled text that begin with `=`, `+`, `-`, `@`, tab or carriage return are prefixed with `'`, as in Onyx. The file starts with a UTF-8 byte-order mark so spreadsheets read Vietnamese names.
- `users.csv`: every Tenant member with their Groups, whether the membership is active and whether they used AI in the period.
- `usage_report.pdf`: a Vietnamese review pack built from the same rows as the CSV, so the totals reconcile. The cover has three headline figures, the share of active members who used AI, a summary, how costs are counted, and the top three models. Later pages show daily active people, daily cost, cost by model, the heaviest users, cost by task, by Group and by data boundary, and the active members who did not use AI (25 listed, the rest counted). Top lists fold everything after the tenth person, or the eighth model, task or Group, into "Khác (n)", but never fold a single row. It embeds Hanken Grotesk (SIL OFL, `memoryos-core/src/main/resources/fonts`); a character the typeface cannot draw prints as `?`. If rendering fails, the ZIP ships without the PDF and the report says so.

Chat message metadata (Onyx `chat_messages.csv`) is not exported; message-level history belongs to MEM-125. Money stays in USD.

## Administration

"Monitoring › AI costs" (`/admin/ai-costs`, vi "Theo dõi › Chi phí AI"): period (last 7 days, last 30 days, this month, last month), one summary strip, daily spend stacked by Internal/External or by model, breakdown tabs by user, Group, model, flow and provider with proportion bars, a per-user modal as Onyx `UserUsageDetailModal`, and "Usage reports" at the foot of the page as in Onyx: a Generate report menu over the page's periods, a pending row polled every 3 s with a hint after 20 s, and a row per report with its requester, time and a download link. A "Spending limits" section sits under the figures, so a manager sets a cap while reading what is being spent: each
row carries the budget beside the usage counted against it, a bar that turns amber near the cap and red once it is
spent, the period, a switch and a way to remove it. Settings › Usage shows a member the budget that binds them and
when it frees. Unpriced calls link to the Models page, where the model editor has an optional cache-read price. Copy follows Onyx, Orca and the OpenAI and LangChain usage screens.
