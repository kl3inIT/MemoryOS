# Identity, data invariants and deployment runtime

Cross-cutting security, persistence and runtime traps. Full contracts live in [Identity](../specs/identity.md), [Connector](../specs/connector.md), [CI/CD runbook](../runbooks/ci-cd.md) and [Development runtime](../runbooks/development-runtime.md).

## Identity and authorization invariants

- **Keycloak authenticates; MemoryOS authorizes.** The API login callback validates the ID token and hands off to IAM's `SignInAdmission`, which decides member, trusted JIT or invitation admission, records profile and `LOGIN` in one transaction, and audits every refusal.
- **Exact identity binding:** Actors bind to exact `(issuer, subject)`. Email, provider roles and indexed metadata never grant access; verified login email is used only for Auto Sync Source permission matching ([ADR 0011](../decisions/0011-verified-email-source-permission-matching.md)).
- **Revocation propagation:** IAM mutations bump the Tenant authorization revision so browsers discard revoked private state.
- **Protected System Groups:** Admin (`SYSTEM_ADMIN`) expands to all enum capabilities; Basic (`SYSTEM_BASIC`) implies `SEARCH_READ`, `CHAT_READ`, `CHAT_WRITE`, `IMAGE_GENERATE` and `LLM_GATEWAY_USE`. Only Users, Groups, Sources and Models management are assignable ordinary grants.
- **Source-Group scoping:** Source associations contain ordinary Groups only (never Admin). Global managers may save `[]`; the recorded Source manager may add/remove only Groups they manage. Scoped mutations check the recorded Source manager rather than every associated Group. Deep Drive discovery/selection, FILE visibility, OAuth client replacement and shared deletion remain global-only (except narrow private groupless-creator cleanup).
- **Provider credential isolation:** Google OAuth callbacks never replace the signed-in Actor or infer identity from email. SharePoint connects as an Entra application (verified before save; change-log refresh with tombstones + prune). Lark connects as a Tenant custom app (verified before save; full Wiki/Drive traversal + prune; optional sharing/directory sync). Provider tokens are encrypted or transient and never become session authority.
- **Keycloak theme:** The `memoryos` realm uses a repository-owned theme extending Keycloak 26.8's `keycloak.v2` via CSS, messages and SVG only — **no copied FreeMarker templates**, so Keycloak keeps ownership of auth flows and accessibility. The `master` realm is never reconciled.

## Schema and Flyway traps

- **Location and execution:** Migrations live in `memoryos-core/src/main/resources/db/migration/` and run via Flyway from `memoryos-api`.
- **Append-only once released:** Never edit an applied migration. Verification uses fresh disposable databases or an explicit data-preserving plan.
- **Divergent local history warning (PR #106):** Historical local feature branches had V37–V42 that were integrated onto `main` as `V43__grant_basic_access.sql` through `V48__ordinary_source_group_associations.sql` (and older local V18–V21 / review DBs also diverged). Never start API or Worker against a divergent database, reset it, or auto-repair Flyway checksums; reconcile data explicitly or use a fresh database.

## Deployment overlay and runtime traps

- **Compose overlay contract** (`infrastructure/deployment/`):
  - `compose.base.yaml`: PostgreSQL, private MinIO (with one-shot bucket/policy/sentinel bootstrap), Keycloak (read-only theme bind mount), TLS Redis, Docling, `memoryos-interpreter`, API, Worker and Web.
  - `compose.search.<environment>.yaml`: OpenSearch.
  - `compose.production.yaml`: production profiles, no inspection exposure, no MinIO OIDC.
  - `compose.serving.yaml`: OCR-only stack (PaddleOCR-VL and Caddy) on a dedicated AWS GPU host, with the API bound to `127.0.0.1` and HTTPS restricted to the production app node's public IP via the AWS security group and Caddy allowlist; updated manually through AWS SSM (not by `deploy.yml`).
  - `compose.inspection.yaml`: opt-in inspection tools (Mailpit, pgweb, Redis Insight, promptfoo, OpenSearch Dashboards), off by default and never loaded by `deploy.sh`.
- **Single production environment:** MemoryOS runs one environment (no staging) with no public inspection surface.
- **MinIO signing vs inspection:** MinIO uses distinct least-privilege API and Worker identities from mounted secret files. The API signs presigned URLs against the browser-reachable endpoint while inspecting objects over the internal service endpoint.
- **Worker startup order:** Worker starts after API and Redis health checks, exposes datasource/Redis/db-scheduler/object-storage readiness internally, and runs with bounded resources and graceful shutdown.
- **Telemetry boundary:** Structured logs, metrics and traces flow via OpenTelemetry to an external LGTM stack. Telemetry carries correlation/origin IDs but must never alter authorization, durable claims or acknowledgement semantics.
- **Independent landing site:** `vadan.app` (`landing/`) is a separate static image and Compose project (`compose.landing.yaml`), released independently ([landing runbook](../runbooks/landing.md)).
