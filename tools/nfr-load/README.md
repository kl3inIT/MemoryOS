# NFR load test (Report 5.4: TC-PERF-003, TC-PERF-006, TC-PERF-007)

A k6 mix of search, chat, list pages and one repeatable form save, run by up to 200 virtual users against a deployed
MemoryOS, plus the tooling to create the test accounts and read CPU, memory, restarts and OOM kills afterwards.

| Target | Measured by |
| --- | --- |
| P-03 search p95 ≤ 2 s | `http_req_duration{kind:search}` threshold |
| P-02 list p95 ≤ 1 s and form-save p95 ≤ 1 s | `{kind:list}` and `{kind:save}` thresholds |
| P-06 error rate < 1 % | `errors` rate: every API call answering 4xx/5xx or not at all, and every chat stream that did not end `COMPLETED` (sign-in excluded) |
| P-07 average CPU < 80 %, no service out of memory | `scripts/host_sample.py`, `scripts/prom_report.py` |

CI does not run anything here, not even the offline tests; run them by hand (last section). Every URL and credential is an argument or a file; none is committed. All commands below run from the repository root.

## What the load does

Stages: 20 → 50 → 100 → 200 VUs, 1 minute ramp to each step, `STEP_HOLD` (default 2m) at 20, 50 and 100, then
`HOLD_MINUTES` (default 6, at least 5) at 200, then ramp down. Each iteration picks one action (default shares
search 35 %, list 35 %, chat 20 %, save 10 %) and then thinks 1–4 s.

| `kind` tag | Calls (as the web client makes them) |
| --- | --- |
| `search` | `POST /api/search` with a query from `SEARCH_QUERIES` |
| `list` | one of `GET /api/chat/sessions`, `/api/chat/library`, `/api/chat/assistants`, `/api/chat/projects`, `/api/ai-costs/limits/mine`, `/api/chat/library/sources`, `/api/chat/models` (each checked against the code as readable by a MEMBER in the Basic Group: `CHAT_READ`, `SEARCH_READ` or membership only; Sources, Groups, Users and Invitations management pages are not used) |
| `save` | `PUT /api/chat/preferences` with the values just read by `GET /api/chat/preferences` (tag `save_read`): it rewrites the caller's own preferences unchanged |
| `chat` | create a conversation, send one short question, read `GET …/messages/{id}/events` to its end and take the `status` of the `outcome` event (only `COMPLETED` is a success), delete the conversation |

Authentication follows the browser: `GET /oauth2/authorization/memoryos` → Keycloak login form → callback → a
`SESSION` cookie (the `memoryos-web` client is server-side; no token reaches k6). `setup()` signs each account in once;
VUs share the 20 sessions round-robin and sign in again on a `401` (counter `reauth`). Every unsafe call carries
`X-MemoryOS-CSRF: 1`.

One account instead of 20: an accounts file with a single line works. All VUs then share that one session (each VU signs in again on its own `401`), so the run measures the system under one user's session, and per-user limits (the AI cost limit, rate limits) apply to every VU together; expect throttling errors there that 20 accounts would spread out.

`SMOKE=1` runs 2 VUs for 1 minute with the same mix and thresholds, for a dry check of the accounts file and URLs before the full run.

Chat counts one error per sample: a message send that answers anything but `202` (a dropped connection included) is exactly one error, and a `202` is followed by the stream, which is one more sample that is an error unless it ends `COMPLETED`.

Stop rules: the run aborts as soon as the `errors` rate is above 10 % (an exact 10 % passes) or when one VU sees 5 requests in a
row time out or fail to connect (30 s timeout; chat stream 180 s). The target thresholds above only mark the run failed (a p95 exactly at its limit passes).

## Steps

1. Create the accounts (needs the credentials below; not part of the load run):

   ```bash
   python3 tools/nfr-load/scripts/accounts.py create \
     --app-url https://APP_HOST --keycloak-url https://KEYCLOAK_HOST \
     --admin-file ~/secrets/nfr-admin.txt --provisioner-secret-file ~/secrets/provisioner-secret.txt \
     --count 20 --out ~/secrets/nfr-accounts.txt
   ```

   `--out` must be new, outside the repository, and is written with mode 0600.
2. Start the host sampler on the stack's host, in its own terminal: `python3 tools/nfr-load/scripts/host_sample.py --out ~/nfr/host.csv`; it may start before the run, because step 4 keeps only samples inside the window.
3. Run the load, noting the start and end instants (UTC):

   ```bash
   tools/nfr-load/run-k6.sh https://APP_HOST ~/secrets/nfr-accounts.txt ~/nfr/run1
   ```

   The image is `grafana/k6:2.4.0` pinned by digest in `run-k6.sh`. Tuning variables: `STEP_HOLD`, `HOLD_MINUTES`,
   `SMOKE`, `SHARE_SEARCH|LIST|CHAT|SAVE`, `THINK_MIN_S`, `THINK_MAX_S`, `SEARCH_QUERIES` (comma separated), `CHAT_QUESTION`.
4. Stop the sampler (Ctrl-C), then read the host and the services:

   ```bash
   python3 tools/nfr-load/scripts/host_sample.py --summarize ~/nfr/host.csv \
     --start 2026-01-01T10:00:00Z --end 2026-01-01T10:20:00Z > ~/nfr/host-summary.json
   python3 tools/nfr-load/scripts/prom_report.py --prometheus-url http://PROMETHEUS_HOST:9090 \
     --start 2026-01-01T10:00:00Z --end 2026-01-01T10:20:00Z > ~/nfr/prometheus-report.json
   ```

5. Delete the accounts (same flags, `--out` not needed): `python3 tools/nfr-load/scripts/accounts.py delete … --count 20`. The deactivated members' `INACTIVE` rows in `tenant_memberships` stay (see Credentials).

6. Print the k6 results per kind (requests, req/s, p50/p95/p99 ms, error rate): `python3 tools/nfr-load/scripts/k6_report.py ~/nfr/run1/summary.json`. Take the Prometheus report (step 4) right after the run.

## Outputs

- `summary.json` (k6 `--summary-export`): per metric avg/min/med/max/p90/p95 and threshold pass/fail. Read
  `http_req_duration{kind:…}` for the latencies, `errors` for the error rate, `chat_stream_ms` for
  the time to the end of a chat stream, `reauth` for session renewals.
- `raw.csv` (k6 `--out csv`): one row per metric sample; filter `metric_name=http_req_duration`; `kind` and `name` are inside the `extra_tags` column for per-endpoint analysis. The `::setup` rows are the sign-ins. It holds URLs and status codes, no cookie or password.
- `host.csv`: per sample and container `host_cpu_busy` (0–1, whole host from `/proc/stat`), `mem_bytes`, container CPU %.
  `host-summary.json` gives average/max host CPU over the start–end window only, `host_cpu_under_80_percent`, and min/avg/max memory per container.
- `prometheus-report.json`: for each service reporting over OTLP, average/max `system_cpu_usage` and `process_cpu_usage`,
  heap and resident memory, and `restarts_seen_by_uptime` (a drop of `process_uptime_milliseconds`); `containers` lists
  every Docker container with `restart_count`, `oom_killed` and whether it `started_in_window`. `container_events` counts, per container inside the window, `oom_kills`, `deaths` and `starts` from `docker events`, and `oom_kills_in_window` totals them: Docker clears the `oom_killed` flag when a restart policy starts the container again, so that flag alone can miss an OOM kill. Docker keeps its event history only for a limited time (the daemon holds the most recent events), so take the report right after the run; late, an OOM kill that a restart policy hid may be gone, and then `oom_killed` and `restart_count` from `docker inspect` are all that is left. A service with fewer samples
  than `samples_expected` stopped reporting for part of the run.

## What exists to measure with

The observability stack (`infrastructure/observability`) scrapes only Prometheus itself: services push OTLP metrics to Prometheus, so
there is no node-exporter or cAdvisor series. Host CPU, memory per container and OOM kills therefore come from
`host_sample.py` and `docker inspect` (the JVM services also appear in Prometheus). Databases, Keycloak, Redis and
OpenSearch have no Prometheus series. Grafana's service dashboard shows the same JVM series.

## Credentials the account script needs

- A Tenant administrator who may manage Users (`--admin-file`, a `username:password` line): to invite and deactivate.
- The secret of the realm `memoryos` client `memoryos-user-provisioner` (`--provisioner-secret-file`): its service account
  holds `manage-users`; used to mark each address verified, set its random password and delete the Keycloak user.

MemoryOS has no provisioning CLI or member-delete endpoint, so the supported path is the invitation flow: the API creates the
Keycloak user, the new user follows the invitation link and signs in, and the sign-in admits them as a Basic member.
`delete` deactivates the member (or revokes a pending invitation), reads the Users list again, and deletes the Keycloak user only if no ACTIVE membership is left for that address; a refused deactivation stops the run with the Keycloak user kept. MemoryOS has no member-removal API, so the `INACTIVE` row in `tenant_memberships` and the Actor row stay after `delete`; the owner accepts that, and this tooling adds no endpoint and runs no SQL. If `create` stops half-way, run `delete` with the same `--count`.

## Offline tests

```bash
node --test tools/nfr-load/tests/*.test.mjs
python3 -I -m unittest discover -s tools/nfr-load/tests -p 'test_*.py'
```

They cover the accounts-file reader (k6 and Python), the Keycloak form parser, the window maths (instants, restarts, host CPU), the order and guard of `delete` (membership first, Keycloak user only if none is ACTIVE) and the `k6_report.py` table.
