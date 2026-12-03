# Development runtime runbook

## Prerequisites

- JDK 25 and the checked-in Gradle wrapper.
- Node.js 26 and pnpm 11.22.0, installed with `npm install --global pnpm@11.22.0`, for the `web/` application. Corepack is not used.
- Docker with the Compose plugin. Direct development uses one named, persistent PostgreSQL and Redis pair from `infrastructure/deployment/compose.development.yaml`.
- Access to the developer-scoped Infisical `dev` environment, its configured development Keycloak realm and clients, and its explicitly provisioned S3/MinIO bucket and readiness sentinel. Production access is not required for a local direct run.
- A reachable Docling Serve endpoint is required only when the worker processes PDF, DOCX, or PPTX; an idle worker and TXT/Markdown extraction do not require it.
- Secrets loaded from managed storage into process environment only; never copy values into Git, docs, Linear, logs, or command history.
- A deployment-managed username for the initial owner. The reconciliation script creates that local Keycloak user with a one-time temporary password when absent and reports its stable Keycloak user ID as the OIDC subject. The user receives no Keycloak administrative role; MemoryOS grants Tenant authority from the reported subject.

## Environment boundaries

Infisical `dev` is the developer-local environment. Its shared keys are the runnable baseline; each engineer uses Infisical personal-secret overrides for credentials or endpoints that differ on their machine. Gradle `bootRun` and the checked-in direct IntelliJ configurations activate only the `development` profile. The persistent local Compose runtime owns PostgreSQL on fixed loopback port `55432` and Redis on fixed loopback port `56379`; API and worker connect to both. Object storage is not synthesized: both processes use the same explicitly configured development S3/MinIO service, bucket, and sentinel, with a browser-reachable upload endpoint. The profile selects application-focused DEBUG logging while keeping Spring Security at INFO so authorization headers, tokens, claims, and presigned query strings are not expanded into logs.

`bootRun` sets the `development` profile itself; `infisical --env=dev` selects the secret environment, not the Spring profile. A launch without that profile falls back to Spring's `default` profile and fails datasource initialization with `'url' must start with "jdbc"`. Correct the launch rather than inventing a JDBC URL or pointing the local application at production.

The user-authorized remote OCR cutover stores its endpoint, optional API key and observed engine revision in **shared dev**, rather than developer-personal overrides. Developers using this baseline need the trusted VPN for PDF/DOCX/PPTX extraction. See the [Docling runtime runbook](docling-extraction.md#local-or-authenticated-remote-runtime); this does not change production or the local database/queue isolation policy.

Start the persistent dependencies, then a local API without exporting secret values:

```powershell
docker compose -f infrastructure/deployment/compose.development.yaml up -d --wait

$env:SERVER_PORT = "18080"
infisical run --env=dev --projectId=<memoryos-project-id> -- .\gradlew.bat :memoryos-api:bootRun --no-daemon
```

The production servers do not use Infisical. Their non-secret application keys, including `MEMORYOS_SESSION_COOKIE_SECURE=true`, are in the server's mode-`0600` `/apps/memoryos/.env.<environment>` file, and every secret is a file under `/apps/memoryos/secrets` that Compose mounts into the service that consumes it ([CI/CD runbook](ci-cd.md#provisioning-a-server)). Keep `SPRING_PROFILES_ACTIVE` out of that file: Compose selects `production` for both deployables.

The image entrypoint fetches nothing over the network: its launcher turns every readable `MEMORYOS_<NAME>_FILE` into `MEMORYOS_<NAME>` and starts Java as UID/GID 1654.

### Runtime application key audit

| Key | Secret | Runtime effect and environment rule |
| --- | --- | --- |
| `MEMORYOS_DATABASE_URL` | No | JDBC target shared by API and worker. API owns Flyway; worker starts only after API health proves the schema current. |
| `MEMORYOS_DATABASE_USERNAME` | No | Login role shared by API and worker for the MemoryOS database. It must remain `memoryos_app`, never the PostgreSQL platform administrator. |
| `MEMORYOS_DATABASE_PASSWORD` | Yes | Password for `memoryos_app`, consumed by API and worker. A server rotation updates the mounted `database/app-password.txt` file and the target role together. |
| `MEMORYOS_IDENTITY_ISSUER` | No | Required JWT/OIDC issuer and exact `(issuer, subject)` identity-binding namespace. Changing it breaks existing bindings. |
| `MEMORYOS_IDENTITY_JWK_SET_URI` | No | Explicit signing-key endpoint for resource-server JWT verification; issuer validation still uses `MEMORYOS_IDENTITY_ISSUER`. |
| `MEMORYOS_IDENTITY_AUDIENCE` | No | Required API audience claim; rejects a valid Keycloak token minted for another client/resource. |
| `MEMORYOS_BROWSER_CLIENT_ID` | No | Confidential OAuth2 browser client registration name, currently `memoryos-web`. |
| `MEMORYOS_BROWSER_CLIENT_SECRET` | Yes | OAuth2 authorization-code/token-exchange credential for `memoryos-web`; never a browser/Vite variable. |
| `MEMORYOS_JIT_ALLOWED_PROVIDER_ALIASES` | No | Startup seed for the durable `jit_allowed_provider` allowlist; empty by default. Seeded rows are idempotent and never removed by the seed. Runtime administration through `/api/identity-providers` owns the table afterwards. Explicit opt-in of an alias (for example `corporate`) trusts only that String provider alias in the configured Keycloak issuer's validated ID token. Does not enable bearer provisioning or provider configuration. |
| `MEMORYOS_KEYCLOAK_ADMIN_SERVER_URL` | No | Internal Keycloak base URL used only by the Identity-owned invitation provisioner. Compose uses the Keycloak container alias; browser issuer URLs remain public and exact. |
| `MEMORYOS_KEYCLOAK_ADMIN_CLIENT_SECRET` | Yes | Client-credentials secret for realm-local `memoryos-user-provisioner`; never a browser variable or operator administrator credential. The service account holds realm-management `manage-users` and `manage-identity-providers`; the latter backs `/api/identity-providers` administration. |
| `MEMORYOS_INVITATION_ACTIVATION_REDIRECT_URI` | No | Exact public `https://<memoryos-origin>/invite/activate` return target registered on `memoryos-web`; wildcards are forbidden. |
| `MEMORYOS_TENANT_ID` | No | Required stable UUID for the one deployment Tenant. It must match `tenants.id` and `tenant_bootstrap_state.tenant_id`; never rotate it during an ordinary deployment. |
| `MEMORYOS_INITIAL_OWNER_SUBJECT` | Sensitive identifier | Stable Keycloak user UUID used to bind or verify the first Tenant owner. It is not a username and must not change when names/email change. |
| `MEMORYOS_TENANT_SLUG` | No | DNS-style slug for the one deployment Tenant; startup rejects drift after bootstrap. |
| `MEMORYOS_TENANT_DISPLAY_NAME` | No | Display name for that Tenant; startup rejects drift after bootstrap. |
| `MEMORYOS_INITIAL_TENANT_CHANGE_REFERENCE` | No | Stable operator provenance persisted on the initial Tenant and compared on every bootstrap. It is not a per-deploy release label and must not be changed casually. |
| `MEMORYOS_SESSION_COOKIE_SECURE` | No | `true` on HTTPS production; `false` only for localhost HTTP development. |
| `MEMORYOS_OBJECT_STORAGE_SERVICE_ENDPOINT` | No | Internal API/worker S3 endpoint. Compose fixes it to the unambiguous `http://memoryos-minio:9000` service alias; local development uses its explicitly started MinIO endpoint. |
| `MEMORYOS_OBJECT_STORAGE_UPLOAD_ENDPOINT` | No | Browser-reachable endpoint used only when signing PUT URLs. Its origin must match MinIO CORS and web `connect-src`. |
| `MEMORYOS_OBJECT_STORAGE_BUCKET` | No | Private deployment bucket; default `memoryos`. Bootstrap, API, and worker must agree exactly. |
| `MEMORYOS_OBJECT_STORAGE_ACCESS_KEY` | Sensitive identifier | Service identity. Compose assigns distinct `memoryos-api` and `memoryos-worker` values. |
| `MEMORYOS_OBJECT_STORAGE_SECRET_KEY` | Yes | S3 service secret. Compose overrides any managed environment value from the service-specific mounted secret file before Java starts. |
| `MEMORYOS_OBJECT_STORAGE_READINESS_KEY` | No | Private sentinel key; default `system/readiness`. Bootstrap provisions it and both deployables inspect it without listing. |
| `MEMORYOS_OBJECT_UPLOAD_AUTHORIZATION_LIFETIME` | No | Presigned PUT lifetime; default `10m`, maximum one hour. |
| `MEMORYOS_OBJECT_UPLOAD_LIFETIME` | No | Maximum unadopted upload lifetime before generic cleanup; default `15m`. |
| `MEMORYOS_WORKER_PORT` | No | Internal worker actuator port; default `8081`. It is not published publicly. |
| `MEMORYOS_WORKER_INGESTION_BATCH_SIZE` | No | Ingestion deliveries one Worker runs at once; default `8`, validated as `1..32`. The relay publishes ahead by `memoryos.redis.<workload>.publish-ahead` ([dispatch and throughput](../specs/ingestion.md#dispatch-and-throughput)). |
| `MEMORYOS_WORKER_CLEANUP_BATCH_SIZE` | No | Cleanup deliveries one Worker runs at once, bounded apart from ingestion; default `8`, validated as `1..32`. |
| `MEMORYOS_EXTRACTION_DOCLING_ENDPOINT` | No | Worker runtime endpoint for PDF/DOCX/PPTX; direct default `http://localhost:5001`, configurable Compose default `http://docling:5001`. An authorized remote VPN endpoint needs no local Docling startup; keep private addresses out of Git. Restart Worker after changes. |
| `MEMORYOS_EXTRACTION_DOCLING_API_KEY` | Yes | Optional Worker secret; current remote cutover authorizes Infisical **dev**, not production. Empty/unset means unauthenticated local access. SDK sends `X-Api-Key`; property rendering redacts it, parser metadata omits it and request/response logs stay disabled. No Compose interpolation/blank override. Refresh managed configuration and restart Worker after rotation. |
| `MEMORYOS_REDIS_HOST` | No | Production uses Compose alias `redis`; development uses the loopback Redis service from `compose.development.yaml`. |
| `MEMORYOS_REDIS_PORT` | No | Production Redis TLS port `6379`; development host port `56379`. |
| `MEMORYOS_REDIS_USERNAME` | No | Production worker ACL username `memoryos-worker`. |
| `MEMORYOS_REDIS_PASSWORD` | Yes | Worker ACL password. Servers supply it from the mode-`0600` file `MEMORYOS_REDIS_WORKER_PASSWORD_FILE` names, mounted into the worker. |
| `MEMORYOS_REDIS_SSL_ENABLED` | No | `true` in production. `application-production.yaml` trusts only the mounted Redis CA through the `memoryos-redis` SSL bundle. |
| `MEMORYOS_REDIS_CONNECT_TIMEOUT` | No | Bounded Redis connection timeout; default `2s`. |
| `MEMORYOS_REDIS_COMMAND_TIMEOUT` | No | Bounded Redis command timeout for the api; default `2s`. |
| `MEMORYOS_WORKER_REDIS_COMMAND_TIMEOUT` | No | The worker's command timeout; default `5s`, and it must exceed the worker's `consumer-block` (2s). |
| `MEMORYOS_REDIS_POOL_MAX_ACTIVE` | No | Maximum worker Redis connections; default `8`. |
| `MEMORYOS_REDIS_POOL_MAX_IDLE` | No | Maximum idle worker Redis connections; default `8`. |
| `MEMORYOS_REDIS_POOL_MIN_IDLE` | No | Minimum idle worker Redis connections; default `0`. |
| `MEMORYOS_REDIS_POOL_MAX_WAIT` | No | Bounded wait for a pooled Redis connection; default `2s`. |
| `MEMORYOS_SCHEDULER_NAME` | No | db-scheduler instance identity; unset, each replica takes its container hostname, unique across replicas (MEM-244). |
| `MEMORYOS_WORKER_REPLICAS` | No | Worker containers Compose runs, default `1`. Each holds `MEMORYOS_WORKER_DATABASE_POOL_SIZE` connections; `deploy.sh` refuses a count the application role's connection limit cannot hold. |
| `MEMORYOS_WORKER_SHUTDOWN_GRACE` | No | How long a stopping Worker lets started work finish, default `100s`, below the container's 180 s stop grace period. Work still running is left to its lease and read again by another Worker. |
| `MEMORYOS_WORKER_MEMORY_LIMIT` | No | Memory limit of each Worker container, default `4g`. The Worker's heap is half of it; the rest holds the Tika child JVMs and the tmpfs. |
| `MEMORYOS_WORKER_AOT_VOLUME` | No | Docker volume holding the Worker's two newest JDK AOT caches (about 200 MB each), default `memoryos-worker-aot`. `deploy.sh` has each release's image make its cache before it stops the running Worker; the volume holds no data and may be deleted. |
| `MEMORYOS_EXTRACTION_TIKA_MAX_PROCESSES` | No | Tika child JVMs one Worker runs at once, default `2`; each may use 512 MB of heap inside the Worker's memory limit. Reads beyond it wait. |
| `SPRING_PROFILES_ACTIVE` | No | Gradle `bootRun` and the IntelliJ configurations activate `development`. Production Compose forces `production`. |

`MEMORYOS_INVITATION_TTL`, `MEMORYOS_SESSION_TIMEOUT` (8 hours unused; a session also ends 7 days after the password, with Keycloak's SSO session), object-upload lifetime/lease/batch tuning, the two worker workload batch keys, and Redis timeout/pool tuning keys are optional. Keep them out of managed secret storage until an environment has an approved reason to override checked-in defaults; production object-storage endpoints/identity, Redis identity/authentication/TLS, and scheduler-name values are required.

### Provider credential keys

Each provider seals its stored credentials with its own AES key. A missing key disables that provider alone; the others
keep working. Keep every key with the database backups: changing one without re-sealing makes the stored credentials
unreadable.

| Variable | Consumed by | Purpose |
| --- | --- | --- |
| `MEMORYOS_GOOGLE_DRIVE_CREDENTIAL_ENCRYPTION_KEY` | API and worker | Base64 32-byte AES key sealing Google OAuth client credentials; pair it with `MEMORYOS_GOOGLE_DRIVE_CREDENTIAL_KEY_VERSION`. |
| `MEMORYOS_GOOGLE_DRIVE_REDIRECT_URI` | API | Exactly `<browser origin>/login/oauth2/code/google-drive`, registered in the uploaded Google app. It does not replace Keycloak login. |
| `MEMORYOS_SHAREPOINT_CREDENTIAL_ENCRYPTION_KEY` | API and worker | Base64 32-byte AES key sealing the Entra client secret or certificate private key; pair it with `MEMORYOS_SHAREPOINT_CREDENTIAL_KEY_VERSION`. |
| `MEMORYOS_LARK_CREDENTIAL_ENCRYPTION_KEY` | API and worker | Base64 32-byte AES key sealing the App Secret of a Lark custom app; pair it with `MEMORYOS_LARK_CREDENTIAL_KEY_VERSION`. On a server it is the mounted file `/apps/memoryos/secrets/encryption/lark-credential-key.txt` (root, `0600`), created before the first deployment that mounts it: `(umask 077; openssl rand -base64 32 > /apps/memoryos/secrets/encryption/lark-credential-key.txt)`, with `MEMORYOS_LARK_CREDENTIAL_KEY_VERSION` set in `.env.<environment>`; a deployment without either stops before changing a container. Setting up a tenant: [Lark connector setup](lark-connector.md). |
| `MEMORYOS_MCP_CREDENTIAL_ENCRYPTION_KEY` | API | Base64 32-byte AES key sealing MCP OAuth client secrets, header templates and User credentials. Missing configuration disables MCP secret writes and reads. |
| `MEMORYOS_MCP_REDIRECT_URI` | API | HTTPS (or loopback HTTP locally) ending in `/login/oauth2/code/mcp`, registered on each MCP OAuth client. |
| `MEMORYOS_MCP_ENDPOINT_URL` | API | Optional (MEM-114). The browser origin followed by `/mcp`; it is the token audience and the protected resource Claude and ChatGPT are given. Unset, there is no MCP endpoint and the Tenant switch stays locked. Its Keycloak side is in the [MCP endpoint runbook](mcp-endpoint.md). |
| `MEMORYOS_MCP_ADMIN_CLIENT_SECRET` | API | MEM-207. The `memoryos-mcp-admin` secret the realm script gave Keycloak; with it the API keeps Keycloak's trusted MCP app hosts, without it the list is read-only. On a server it is the `mcp_admin_client_secret` secret file. |

There is no server-wide default Google client: a manager uploads a Google **Web application OAuth client JSON** of at
most 16 KiB and enables the Drive, Sheets and Docs APIs in that project. SharePoint takes an **Entra application** with
the Microsoft Graph application permission `Sites.Read.All` and admin consent, then either its client secret Value or a
PKCS#12 certificate of at most 16 KiB; MemoryOS verifies every draft against Microsoft before storing it and never
stores the uploaded PKCS#12 or its password. Keep all of this outside the repository. See the
[Connector contract](../specs/connector.md) and the [MCP server runbook](mcp-servers.md).

### Infisical MinIO layout

Development stores its six `MEMORYOS_OBJECT_STORAGE_*` endpoint, bucket, readiness-key, access-key, and secret-key values at the environment root. They belong to the isolated development MinIO identity, not the production bucket or either production service identity.

Servers keep no MinIO values in Infisical. Each service's secret key is its own file under `/apps/memoryos/secrets/minio/` (`api-secret-key.txt`, `worker-secret-key.txt`, beside `root-password.txt`), and Compose selects each service's access key. A rotation must update the MinIO identity and the mounted file together without crossing service boundaries.

## OMP code intelligence and debugging

Start OMP from the repository root so it loads `.omp/lsp.json`, `.omp/dap.json`, the project skills, and the JetBrains MCP endpoint.

Java code intelligence uses JDTLS. TypeScript and TSX use the repository-pinned TypeScript 7 native server through `node web/node_modules/typescript/bin/tsc --lsp --stdio`. Do not install `typescript-language-server` for this repository: it requires the legacy `tsserver.js`, which TypeScript 7 no longer ships. The checked-in native configuration keeps LSP diagnostics, symbols, hover, references, and refactors on the same TypeScript version as `pnpm check`.

OMP JavaScript debugging requires Microsoft `vscode-js-debug`; install the pinned DAP release under `~/.local/opt/js-debug` so `src/dapDebugServer.js` is auto-discovered. JVM debugging requires `fwcd/kotlin-debug-adapter` on `PATH`; `.omp/dap.json` supplies the MemoryOS Gradle root, API main class, and loopback attach defaults. Never place runtime credentials in either config.

For Spring Boot attach debugging, load the normal managed runtime environment first, then start the checked-in wrapper in suspended JDWP mode:

```powershell
.\gradlew.bat :memoryos-api:bootRun --debug-jvm --no-daemon
```

The JVM listens on loopback port `5005` and waits for the debugger. OMP `17.3.5` currently deadlocks with `kotlin-debug-adapter 0.4.4` during the DAP `initialized`/`configurationDone` handshake even though a direct DAP client attaches successfully. Until OMP fixes that protocol ordering, use the IntelliJ debugger for JVM breakpoints and do not claim OMP Java DAP verification. JavaScript DAP is verified against `web/scripts/assert-playwright-image.ts`.

## Reconcile Keycloak owner and clients

`infrastructure/keycloak/configure-memoryos-realm.sh` creates or reuses the named local initial owner, disables public self-registration, requires verified email, configures realm SMTP, selects the repository-owned `memoryos` login theme, offers Vietnamese (the default) and English with the language following the browser, retains public client `memoryos-integration`, reconciles confidential `memoryos-web`, and creates confidential service-account client `memoryos-user-provisioner`. The application client requires S256 PKCE. Verified email and realm SMTP are configured only when `MEMORYOS_KEYCLOAK_SMTP_HOST` and `MEMORYOS_KEYCLOAK_SMTP_FROM` are both set; production sets neither. The script creates realm role `memoryos-inspector` and assigns it only to the realm-local initial owner; Grafana's single sign-on admits that role alone ([observability](../../infrastructure/observability/README.md)). Only when their public URL and client secret are both supplied does it also reconcile the confidential, S256-PKCE clients of the [opt-in inspection tools](#opt-in-inspection-tools) (`memoryos-mailpit`, `memoryos-pgweb`, `memoryos-redisinsight`, `memoryos-promptfoo`) and expose `memoryos-inspector` to the last three; half a pair is refused. The master bootstrap administrator is never an inspection identity or client audience. The provisioner receives only realm-local `manage-users`; reconciliation fails closed if broader direct `realm-management` roles are present.

### Deploy or update the MemoryOS login theme

The theme ships inside the `memoryos-keycloak` image each release builds ([Keycloak runtime](ci-cd.md#keycloak-runtime)); it is not mounted. The theme extends `keycloak.v2` and deliberately contains no `.ftl` files; Keycloak's pinned templates continue to own every authentication and required-action form. All CSS, messages, and SVG resources are versioned locally and the browser loads no external font or asset origin.

After changing the theme, deploy the release that carries it, which rolls Keycloak out, then run the standard realm reconciliation with the required operator environment already loaded:

```sh
./infrastructure/keycloak/configure-memoryos-realm.sh
```

Reconciliation first reads Keycloak `serverinfo` and requires exactly one login theme named `memoryos`; it then updates only the `memoryos` realm and reads the realm back to require `loginTheme=memoryos`. Do not disable theme or template caching in production. For local theme development only, Keycloak's documented `--spi-theme--static-max-age=-1 --spi-theme--cache-themes=false --spi-theme--cache-templates=false` flags may be supplied to a disposable local server and must not enter Compose.

Verify sign-in, forgot-password, invitation `VERIFY_EMAIL` and `UPDATE_PASSWORD`, success, invalid/expired action-token, and mobile layouts. Roll back by deploying the prior release and rerunning its reconciliation script; do not change the public issuer. A missing theme falls back to the Keycloak default rather than breaking sign-in.

Required operator environment:

```text
KEYCLOAK_URL
KEYCLOAK_ADMIN_USERNAME
KEYCLOAK_ADMIN_REALM # defaults to master for the bootstrap administrator
KC_CLI_PASSWORD
MEMORYOS_INITIAL_OWNER_USERNAME
MEMORYOS_INITIAL_OWNER_EMAIL
MEMORYOS_INITIAL_OWNER_SUBJECT # optional exact existing subject; prevents username-only rediscovery
MEMORYOS_INITIAL_OWNER_TEMPORARY_PASSWORD # required only when the user does not exist
MEMORYOS_BROWSER_CLIENT_SECRET
MEMORYOS_BROWSER_REDIRECT_URI # one exact HTTPS callback, or one loopback callback for local verification
MEMORYOS_KEYCLOAK_PROVISIONER_CLIENT_SECRET
MEMORYOS_MAILPIT_PUBLIC_URL, MEMORYOS_MAILPIT_OAUTH2_CLIENT_SECRET             # optional pair, opt-in inspection overlay
MEMORYOS_PGWEB_PUBLIC_URL, MEMORYOS_PGWEB_OAUTH2_CLIENT_SECRET                 # optional pair, exact HTTPS origin
MEMORYOS_REDISINSIGHT_PUBLIC_URL, MEMORYOS_REDISINSIGHT_OAUTH2_CLIENT_SECRET   # optional pair, exact HTTPS origin
MEMORYOS_PROMPTFOO_PUBLIC_URL, MEMORYOS_PROMPTFOO_OAUTH2_CLIENT_SECRET         # optional pair, exact HTTPS origin
MEMORYOS_KEYCLOAK_SMTP_HOST # optional, with MEMORYOS_KEYCLOAK_SMTP_FROM; unset, the realm sends no mail
MEMORYOS_KEYCLOAK_SMTP_PORT # defaults to 587
MEMORYOS_KEYCLOAK_SMTP_FROM
MEMORYOS_KEYCLOAK_SMTP_FROM_DISPLAY_NAME # defaults to MemoryOS
MEMORYOS_KEYCLOAK_SMTP_AUTH # defaults to true
MEMORYOS_KEYCLOAK_SMTP_USERNAME # required when auth is true
MEMORYOS_KEYCLOAK_SMTP_PASSWORD # required when auth is true
MEMORYOS_KEYCLOAK_SMTP_STARTTLS # defaults to true
MEMORYOS_KEYCLOAK_SMTP_SSL # defaults to false; exactly one transport flag is true
MEMORYOS_MCP_ENDPOINT_URL # optional; exactly the browser origin followed by /mcp (MEM-114)
MEMORYOS_MCP_ADMIN_CLIENT_SECRET   # required with MEMORYOS_MCP_ENDPOINT_URL and only with it
```

With `MEMORYOS_MCP_ENDPOINT_URL` the script also configures the MCP endpoint's scope, audience, Claude client policy
and the ChatGPT client; the [MCP endpoint runbook](mcp-endpoint.md) owns that part.

Run the script from a controlled operator shell with `jq` available. The bootstrap administrator authenticates in `master` while every read and write remains explicitly scoped to the `memoryos` target realm; it is never exposed to an inspection client. The script assigns `memoryos-inspector` only to the already reconciled initial owner, revokes stale grants of that dedicated role from every other realm user, and preserves the owner's credential. This is compatible with realms that enforce email-as-username and avoids a second privileged local account. Store every client secret outside Git.

If a future invitee email is already owned by an unrelated unverified Keycloak user, invitation issue fails closed. An operator must inspect that exact user in the `memoryos` realm, confirm ownership out of band, and delete or repair it through the Keycloak admin console before retrying. MemoryOS never takes over or deletes the account automatically.

Record the script's `subject=<uuid>` result in managed deployment configuration as `MEMORYOS_INITIAL_OWNER_SUBJECT`. Do not use username or email in its place.

### Opt in to enterprise browser JIT

The same reconciliation upserts `memoryos-identity-provider` only on `memoryos-web`, mapping Keycloak User Session Note `identity_provider` to String ID-token claim `memoryos_identity_provider`. Access-token, UserInfo, introspection, and token-response emission are disabled. It uses the existing mapper create/update/unchanged contract and does not add or edit an upstream provider, linking flow, other client, or user attribute for JIT. The existing realm-level verified-email policy is unchanged; MemoryOS JIT itself does not require `email_verified`.

Keep `MEMORYOS_JIT_ALLOWED_PROVIDER_ALIASES` absent or empty unless the environment has approved the trust relationship. To enable an enterprise provider, supply `MEMORYOS_JIT_ALLOWED_PROVIDER_ALIASES=<alias>` through the API's managed deployment configuration and restart/redeploy the API; the startup seed inserts it into `jit_allowed_provider` idempotently. Afterwards a `SYSTEM_ADMIN` actor manages aliases through `/api/identity-providers` (`jitAllowed` on create/update); removing the env value does not revoke runtime-managed rows. Retain the exact configured Keycloak issuer and `MEMORYOS_TENANT_ID`; do not substitute the enterprise provider's upstream issuer or derive Tenant ownership from token claims.

Before enabling production admission:

1. Reconcile against an isolated Keycloak environment and replay it: the mapper must retain one UUID on `memoryos-web` and report `action=unchanged`; correct a deliberately drifted copy and confirm convergence. Verify the new mapper is absent from other clients.
2. Exercise a real brokered Authorization Code + PKCE browser login. Inspect only safe claim metadata: the ID token must carry a String alias from the broker session note, while access token and UserInfo must not expose the claim. Never copy raw tokens, cookies, or client credentials into evidence.
3. Verify first/repeat/concurrent admission, exact binding reuse, Basic-only non-manager authority, inactive-member/Tenant denial, ActorId-only session persistence, no invitation changes, and bearer non-provisioning against the [MEM-59 gates](../increments/completed/mem-59-tasco-jit/plan.md).
4. Record simulator evidence separately from acceptance with the actual approved enterprise provider and accounts. A simulator login does not establish actual enterprise-provider acceptance; both remain pending until evidence is recorded.

Removing the opt-in and restarting the API stops future JIT admission only when the alias is also absent from `jit_allowed_provider`; delete the row through `DELETE /api/identity-providers/{alias}` or an update with `jitAllowed=false`. Already admitted members still use the existing active-member path, and existing sessions continue to resolve current application authority. Use authorized membership deactivation for application revocation; never delete identity/invitation rows as rollback. Upstream/Keycloak revocation propagation and absolute session lifetime remain outside this increment.

## Run the API and worker through managed Infisical `dev`

Infisical `dev` is an isolated development baseline, not a mirror of production. It must contain development identity and object-storage values and must not point `MEMORYOS_DATABASE_*` or `MEMORYOS_REDIS_*` at production. Do not open a production database tunnel or run a local worker against production PostgreSQL or Redis. The named local Compose PostgreSQL and Redis services are the development state and queue runtime.

Give each developer project role `No Access` plus permanent `Describe Secret` and `Read Value` privileges conditioned on environment slug `dev`. Never grant developers the `prod` role or reuse a production machine identity.

Before launch, start the persistent local dependencies and await their health:

```powershell
docker compose -f infrastructure/deployment/compose.development.yaml up -d --wait
```

Then ensure the development Keycloak issuer/JWK endpoint and browser/provisioner clients represented by `MEMORYOS_IDENTITY_*`, `MEMORYOS_BROWSER_*`, and `MEMORYOS_KEYCLOAK_ADMIN_*` are reachable, and the development S3/MinIO bucket and readiness sentinel represented by `MEMORYOS_OBJECT_STORAGE_*` are provisioned. The API needs Keycloak configuration; the worker does not. API health and worker readiness both inspect the object-storage sentinel. For PDF, DOCX, or PPTX processing, explicitly start and await local Docling readiness or establish the authorized remote VPN service's readiness at `MEMORYOS_EXTRACTION_DOCLING_ENDPOINT`; see [the extraction runbook](docling-extraction.md#local-or-authenticated-remote-runtime). The direct default is `http://localhost:5001`. Docling is contacted only during extraction, not idle Worker startup. Full Compose startup still includes local Docling, but selective remote Worker startup does not require it.

Authenticate the local Infisical CLI once:

```powershell
$env:INFISICAL_DOMAIN = "https://secret.nhuxuanviet.com"
infisical login
```

The checked-in Windows configuration uses the stable built-in interpreter `C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe`; it does not depend on IntelliJ resolving the Microsoft Store `pwsh.exe` alias.

IntelliJ imports the shared `MemoryOS API Dev`, `MemoryOS Worker Dev`, and `Sync Infisical Dev Env` configurations from `.run/`. Both application configurations run the sync task before compilation, require `file:$PROJECT_DIR$/.memoryos-dev.yaml` through Spring Config Data, and set `SPRING_PROFILES_ACTIVE=development`. The sync task atomically refreshes the ignored root cache from project `90ae5a61-2159-47c2-a463-5a71beee234d`, environment `dev`. A failed or empty export leaves the last valid cache intact and prevents application launch. Concurrent refreshes use collision-safe same-directory exports and atomically promote only a complete cache, but that does not relax the requirement to start the named local dependencies first. Never commit or share the cache; delete it when access is removed and run `infisical login` again when the CLI session expires.

Launch the direct configurations in this order:

1. Start the named PostgreSQL and Redis services with `docker compose -f infrastructure/deployment/compose.development.yaml up -d --wait`.
2. Run or debug `MemoryOS API Dev`. It uses module `memoryos.api.main`, starts `io.memoryos.api.MemoryOsApiApplication` on `18080`, connects to PostgreSQL on `55432` and Redis on `56379`, and owns Flyway. Wait for `GET http://127.0.0.1:18080/actuator/health` to report `UP`.
3. Run or debug `MemoryOS Worker Dev`. It uses module `memoryos.worker.main`, starts `io.memoryos.worker.MemoryOsWorkerApplication`, connects to the same database and Redis, and keeps the db-scheduler tasks plus ingestion and cleanup consumer loops running. Its Java `@argFiles` launch preserves the concrete runtime classpath inherited by the bounded Tika child JVM; the worker module's runtime-scoped `:sources` dependency supplies the real extraction provider.
4. Stop `MemoryOS Worker Dev` first, then `MemoryOS API Dev`. The named dependencies remain available for the next run; use `docker compose -f infrastructure/deployment/compose.development.yaml stop` only when no direct process needs them.

For full runtime verification, launch both direct IntelliJ configurations, observe the single `development` profile, and confirm API health plus worker readiness. XML parsing and Gradle checks do not prove this end-to-end launch; record explicitly when missing development prerequisites or host resource limits prevent it.

For a terminal-only managed API launch, do not open a production tunnel. Set `SERVER_PORT=18080`, then let Infisical inject the same `dev` values:

```powershell
$env:SERVER_PORT = "18080"
infisical run --env=dev --projectId=90ae5a61-2159-47c2-a463-5a71beee234d -- .\gradlew.bat :memoryos-api:bootRun --no-daemon
```

Do not pipe that launch into another process, such as `| Out-File` or `| tee`. The `development` profile logs every JDBC statement at DEBUG, so a consumer that stops reading fills the console pipe, blocks the appender thread that holds the Logback output lock, and stalls every request thread behind it: the log stops mid-line, database connections stay `idle in transaction`, and authenticated endpoints hang while unauthenticated ones still answer. Redirect the process output straight to a file instead (`Start-Process -RedirectStandardOutput`), and lower `logging.level.org.springframework.jdbc.core.JdbcTemplate` to `INFO` for long browser sessions.

Verify the active `development` profile, the named Compose PostgreSQL and Redis services, and aggregate `/actuator/health`. A successful process start or an `UP` readiness group alone does not certify all external dependencies. If aggregate health remains `DOWN`, diagnose the configured dependency; do not disable its health indicator or replace the development datasource to hide a separate object-storage credential failure.

Run the Vite web application on `127.0.0.1:8080` only after the API is healthy, as documented below. When a developer leaves, remove their Infisical project access and delete `.memoryos-dev.yaml`; rotate a server machine identity only when its bootstrap credential or server boundary is affected.

## Run the API with manually supplied development values

The managed Infisical path above is preferred. For an isolated environment whose launcher injects values through another approved secret mechanism, use the equivalent development configuration shape:

```powershell
$env:MEMORYOS_IDENTITY_ISSUER = "https://<development-keycloak>/realms/<development-realm>"
$env:MEMORYOS_IDENTITY_JWK_SET_URI = "https://<development-keycloak>/realms/<development-realm>/protocol/openid-connect/certs"
$env:MEMORYOS_IDENTITY_AUDIENCE = "memoryos-api"

$env:MEMORYOS_BROWSER_CLIENT_ID = "memoryos-web"
$env:MEMORYOS_BROWSER_CLIENT_SECRET = "<load from managed runtime secret>"
$env:MEMORYOS_KEYCLOAK_ADMIN_SERVER_URL = "https://<development-keycloak>"
$env:MEMORYOS_KEYCLOAK_ADMIN_CLIENT_SECRET = "<load from managed runtime secret>"
$env:MEMORYOS_INVITATION_ACTIVATION_REDIRECT_URI = "http://127.0.0.1:8080/invite/activate"

# PostgreSQL and Redis are supplied by the persistent local Compose runtime at
# jdbc:postgresql://localhost:55432/arconia and localhost:56379.

$env:MEMORYOS_OBJECT_STORAGE_SERVICE_ENDPOINT = "http://127.0.0.1:19000"
$env:MEMORYOS_OBJECT_STORAGE_UPLOAD_ENDPOINT = "http://127.0.0.1:19000"
$env:MEMORYOS_OBJECT_STORAGE_BUCKET = "memoryos"
$env:MEMORYOS_OBJECT_STORAGE_ACCESS_KEY = "<local MinIO access key>"
$env:MEMORYOS_OBJECT_STORAGE_SECRET_KEY = "<load from managed runtime secret>"
$env:MEMORYOS_OBJECT_STORAGE_READINESS_KEY = "system/readiness"

$env:MEMORYOS_TENANT_ID = "<stable development Tenant UUID>"
$env:MEMORYOS_INITIAL_OWNER_SUBJECT = "<stable development Keycloak user ID>"
$env:MEMORYOS_TENANT_SLUG = "<development-tenant-slug>"
$env:MEMORYOS_TENANT_DISPLAY_NAME = "<development Tenant name>"
$env:MEMORYOS_INITIAL_TENANT_CHANGE_REFERENCE = "<approved development/change reference>"

$env:MEMORYOS_SESSION_COOKIE_SECURE = "false" # localhost HTTP verification only

.\gradlew.bat :memoryos-api:bootRun --no-daemon
```

Start the persistent Compose dependencies before the API, then start the worker after the API is healthy. Both direct processes connect to `jdbc:postgresql://localhost:55432/arconia` and Redis on `localhost:56379`; neither creates or tears down those services. The Compose file binds ports only to loopback. Preserve local state across ordinary restarts; reset it only with the explicit destructive `docker compose -f infrastructure/deployment/compose.development.yaml down -v`.

Production HTTPS keeps `MEMORYOS_SESSION_COOKIE_SECURE` unset so it defaults to `true`.

## Run the web application

With the API on loopback port `18080`:

```powershell
cd web
pnpm install --frozen-lockfile
pnpm dev
```

The `dev` script generates the API client before starting Vite. Keep pnpm's `--package=...` options **before** `dlx` in `generate:api`; pnpm 11 can otherwise interpret `--package` as the package name and fail with `ERR_PNPM_FETCH_404`. Preserve the pinned generator and its TypeScript 6 package; the application uses its separately pinned TypeScript version.

Node 26 is the CI and image baseline; `package.json` accepts Node 24 and later.

Vite listens on `127.0.0.1:8080` and proxies `/api`, `/oauth2`, `/login/oauth2`, `/logout`, and `/actuator` to `MEMORYOS_API_URL`, which defaults to `http://127.0.0.1:18080`. Open the exact loopback origin registered in Keycloak so the generated callback uses the same host. The loopback-only development proxy removes the production `Secure` attribute from response cookies because local verification uses HTTP; it preserves every other cookie attribute. Production Nginx never performs this rewrite.

Optional read-only local viewers connect to the fixed persistent development ports and bind only to loopback:

```powershell
$env:MEMORYOS_REDISINSIGHT_ENCRYPTION_KEY = "<local persistent random value>"
docker compose -f infrastructure/deployment/compose.local-tools.yaml up -d --wait
```

Open pgweb at `http://127.0.0.1:18026` and Redis Insight at `http://127.0.0.1:18027`. The local pgweb uses the development credentials and read-only mode. Local Redis has no credential; Redis Insight database management remains disabled.

## Opt-in inspection tools

Mailpit, pgweb, Redis Insight, promptfoo and OpenSearch Dashboards ran on the retired staging environment ([#1028](https://github.com/kl3inIT/MemoryOS/issues/1028)). They are kept as [`compose.inspection.yaml`](../../infrastructure/deployment/compose.inspection.yaml), an overlay that is **off by default**: `deploy.sh` composes only `compose.base.yaml`, `compose.production.yaml` and `compose.search.production.yaml`, so a deployment never loads, starts or provisions any of them. Nothing here is needed to run MemoryOS.

**What the overlay holds.** Each tool sits behind its own OAuth2 Proxy or, for Dashboards, native OpenID Connect against the deployment's realm `memoryos`:

- pgweb, Redis Insight and promptfoo admit only the realm role `memoryos-inspector`, which the realm script assigns to the initial owner alone. Mailpit admits only the e-mail addresses in its allowlist file.
- pgweb reads through the role `memoryos_pgweb`. `postgres-inspector-bootstrap` makes that role read-only and grants it `SELECT`; pgweb runs `--readonly` with a locked session.
- Redis Insight connects over TLS as the read-only `memoryos-inspector` ACL user, with database management off.
- Mailpit requires authenticated STARTTLS on SMTP.
- Every tool and proxy runs with all capabilities dropped and `no-new-privileges`. Only loopback ports are published (`18025`-`18028`); the proxies reach the reverse proxy on `proxy-network`.
- The overlay adds networks to the operator-run `postgres` and `redis` services, and the inspector password to `redis`. It never overrides a service a release rolls out (api, worker, web, interpreter, keycloak), so the next deployment's capture of the running release is unchanged.
- The MinIO Console was not kept.

**Configuration.** Copy [`inspection.env.example`](../../infrastructure/deployment/inspection.env.example) to a mode-`0600` file outside Git and replace every value: its origins are synthetic `example.test` names and its paths are placeholders. Every origin, the OAuth2 Proxy trusted range (`MEMORYOS_PROXY_TRUSTED_CIDR`), the Dashboards issuer, the promptfoo judge endpoint and workspace, the Mailpit data directory and every secret file are required. Compose refuses to render the overlay while one is missing, and none defaults to a host or path of a retired environment. The OAuth2 Proxies take their issuer from the environment's own `MEMORYOS_KEYCLOAK_HOSTNAME`.

**Provisioning, by hand and only when wanted.**

1. `MEMORYOS_INSPECTION_SECRET_DIRECTORY=<dir> MEMORYOS_REDIS_SECRET_DIRECTORY=<dir> infrastructure/inspection/provision-secrets.sh` creates the pgweb, Redis Insight and promptfoo secrets and the Redis inspector password. It keeps complete sets and refuses partial ones. Write the promptfoo judge key file yourself.
2. `MEMORYOS_MAILPIT_ALLOWED_EMAIL=<owner e-mail> MEMORYOS_MAILPIT_DATA_DIRECTORY=<dir> infrastructure/mailpit/provision-secrets.sh <dir>` creates Mailpit's SMTP and OAuth2 material and prints only the certificate fingerprint.
3. Run the [realm reconciliation](#reconcile-keycloak-owner-and-clients) with the pairs `MEMORYOS_MAILPIT_*`, `MEMORYOS_PGWEB_*`, `MEMORYOS_REDISINSIGHT_*` and `MEMORYOS_PROMPTFOO_*` (public URL and client secret) to create their clients. Without those variables the realm gets none of them.
4. For Dashboards, follow [Opt-in OpenSearch Dashboards](search-runtime.md#opt-in-opensearch-dashboards).

**Starting the tools.** Use the accepted record's Compose files, as in the [operator Compose commands](ci-cd.md#deploy-and-accept), plus `compose.inspection.yaml` from the same release's `source/infrastructure/deployment/`, and add `--env-file <inspection env file>` after the record's two environment files.

- Run it only when `deployments/pending` does not exist, and under the deployment lock (`flock --nonblock /apps/memoryos/deployments/lock docker compose ...`), so it never overlaps a deployment.
- `config --quiet` first; then recreate `postgres` and `redis` once so they join their inspection networks (a short interruption); then `up -d --wait` the tool services.
- Configure one Nginx Proxy Manager host per origin, forwarding to the tool's OAuth2 Proxy (`memoryos-<tool>-oauth2-proxy:4180`) or to Dashboards.

**Verifying the boundaries.**

- The initial owner enters each tool and an ordinary member is refused.
- pgweb rejects a write transaction.
- `infrastructure/redis/verify-inspector.sh`, run inside the Redis container, checks that the inspector may read and may not `XADD`, `FLUSHALL` or `CONFIG SET`.

**Known limit.** Keycloak is release-owned and the overlay does not change it. Keycloak therefore does not trust Mailpit's private SMTP CA, and routing the realm's mail to Mailpit is not part of the overlay; Mailpit still accepts authenticated STARTTLS mail from any client given its CA.

**Turning it off.** `rm --stop` the tool services, then recreate `postgres` and `redis` from the accepted record without the overlay. The volumes `memoryos-promptfoo-data`, `memoryos-redisinsight-data` and `memoryos-pgweb-credentials` are kept until you remove them.

## MEM-28 Organization-only schema cutover

> Historical procedure, kept as written: it describes the cutover as carried out on the staging environment retired in [#1028](https://github.com/kl3inIT/MemoryOS/issues/1028).

V4 drops the historical Workspace tables and columns. The SQL is intentionally a direct clean cutover, but the deployment remains destructive and is not backward compatible with the prior API image.

Before the first V4 staging deployment:

1. Stop API writers.
2. Use the existing PostgreSQL backup profile/runbook to capture the `memoryos` database dump, dump list, checksum manifest, Flyway history, and Organization/membership/invitation counts.
3. Verify the checksum and copy the archive off-host.
4. Restore the dump into an isolated rehearsal database.
5. Start the exact cutover API image against the restored copy and confirm V4 is the latest successful Flyway migration.
6. Confirm Organization, Organization-membership, Actor, binding, and invitation counts match the pre-cutover values; confirm `workspaces`, `workspace_memberships`, `default_workspace_id`, and `workspace_id` are absent.
7. Complete owner login, verify the Organization-only `/api/identity/me` response, accept one temporary member invitation, verify exactly one Organization `MEMBER` row, then clean up the temporary evidence.

Only after the restored-copy rehearsal passes may the same image migrate staging. Keep the verified archive and prior image until post-cutover approval. Rollback after V4 means stopping writers, restoring the pre-cutover dump, and restarting the prior image; do not run the prior binary against the V4 schema.

## MEM-24 Tenant schema cutover

> Historical procedure, kept as written: it describes the cutover as carried out on the staging environment retired in [#1028](https://github.com/kl3inIT/MemoryOS/issues/1028).

V6 renames the active Organization schema to Tenant, preserves all business UUIDs, and adds the checked unique `tenants.deployment_slot = 1` invariant. This is a maintenance-window clean cutover; no compatibility views or dual runtime exist.

Before the first V6 deployment:

1. Stop API and worker writers.
2. Capture the `memoryos` custom-format dump, restore list, SHA-256 manifest, Flyway history, and Organization-era row counts; copy verified evidence off-host.
3. Restore into an isolated rehearsal database and run the exact cutover API image.
4. Confirm V7 is the latest successful migration; V6 preserves Tenant terminology, UUIDs, and row counts, while V7 adds only the scheduler control-plane table and indexes.
5. Confirm exactly one `deployment_slot = 1` Tenant exists and its UUID equals `MEMORYOS_TENANT_ID`.
6. Start the worker, complete owner login, call `/api/identity/me` with no `X-TenantId`, and repeat with a conflicting `X-TenantId`; both successful responses must project the configured Tenant and retain membership authorization.

Only after rehearsal passes may the same image migrate staging. Rollback after V6 means stopping writers, restoring the pre-cutover archive, and restarting the prior image. Never run an Organization-era binary against V6.

## Startup contract

Flyway creates identity and historical capability state, then V6 exposes Tenant tables, columns, constraints, and indexes. API startup transactionally creates or verifies:

- the configured `MEMORYOS_TENANT_ID`;
- the exact `(MEMORYOS_IDENTITY_ISSUER, MEMORYOS_INITIAL_OWNER_SUBJECT)` actor binding;
- one Tenant and one Tenant `OWNER` membership; and
- the deployment change reference.

The singleton bootstrap row serializes concurrent replicas, while `tenants.deployment_slot` prevents a second Tenant. Restart with identical configuration reuses the aggregate. Changed Tenant UUID, subject, names, slug, reference, statuses, cardinality, or memberships fails startup rather than mutating authority. Repair requires explicitly reviewed persistence recovery; never bypass drift with a temporary profile or convenience endpoint.

## Runtime checks

| Endpoint | Access | Expected result |
| --- | --- | --- |
| `GET /actuator/health` | Public | API health through the web gateway |
| `GET /api/identity/me` | Bound bearer JWT or authenticated browser session | Stable Actor plus nullable Tenant projection and capabilities |
| `GET http://127.0.0.1:8081/actuator/health/readiness` | Worker container/internal diagnostics | Worker datasource, Redis, and db-scheduler readiness |
| `GET /` | No browser session | Sign-in state with `/oauth2/authorization/memoryos` action |
| `GET /` | Initial owner after Keycloak login | Authenticated `New Session` application shell |
| `GET /access-not-provisioned` | Public browser route | Accessible `ACCESS_NOT_PROVISIONED` explanation |

Open `/oauth2/authorization/memoryos` to start browser login. Confirm the Keycloak request contains `code_challenge_method=S256`. After callback, confirm the session cookie changes, `/api/identity/me` returns the bootstrapped actor ID, refresh retains the authenticated shell, and an unprovisioned Keycloak account without trusted JIT or an eligible invitation receives `ACCESS_NOT_PROVISIONED`. The browser shell does not display the raw actor UUID. Explicit enterprise-provider opt-in requires the separate JIT checks above.

## Run the worker

Start the API first and wait for its health endpoint so Flyway completes. Then run `MemoryOS Worker Dev` as described above or, in a second terminal, launch the persistent worker with the same managed development values:

```powershell
infisical run --env=dev --projectId=90ae5a61-2159-47c2-a463-5a71beee234d -- .\gradlew.bat :memoryos-worker:bootRun --no-daemon
```

Do not supply a production database or Redis endpoint to this command. In development, the worker connects to the named persistent PostgreSQL service on `55432` and Redis service on `56379`; it never creates a container of its own. The worker serves readiness on port `8081` by default and remains resident: db-scheduler persistently owns topology, bounded inactive-Tenant index cancellation, and separate ingestion and cleanup relay tasks, while fixed consumer-group loops process both workloads. Relays publish identifier-only deliveries from PostgreSQL authority into workload-specific Redis Streams; consumers claim the authoritative operation by identifier, renew long indexing leases, finalize durably, then acknowledge and delete the transport record. Redis pending reclaim also requires an expired or absent PostgreSQL processing lease, and bounded rediscovery repairs nonterminal work after stream loss.

The same development object-storage service, bucket, credentials, and sentinel used by the API must be reachable for worker readiness and FILE processing. PDF, DOCX, and PPTX processing additionally requires the configured Docling Serve endpoint; TXT and Markdown use the bounded Tika child JVM on the worker runtime classpath. The direct IntelliJ configuration uses Java `@argFiles` so `java.class.path` contains the actual `:memoryos-worker` and runtime `:sources` entries inherited by that child; packaged images instead set `MEMORYOS_EXTRACTION_CLASSPATH` explicitly. Production requires explicit Redis endpoint, ACL, TLS, timeout/pool, and scheduler-name values.

Stop the worker before the API so its consumers and db-scheduler can shut down while the shared database remains available. API and worker enable Spring Boot virtual threads and JVM keep-alive by default. The db-scheduler execution executor creates one named virtual thread per control task; the scheduler's two execution slots, datasource pool, and Redis pool remain the resource bounds. Do not add a virtual-thread pool, duplicate semaphore around the datasource pool, or global carrier-pool tuning. Netty event loops and scheduler/datasource housekeeping remain platform threads by design. Diagnose production contention with JFR `jdk.VirtualThreadPinned` and `jdk.VirtualThreadSubmitFailed` events or a `jcmd <pid> Thread.dump_to_file -format=json <file>` dump before changing concurrency.

## Repository verification

```powershell
.\gradlew.bat clean check --no-daemon
cd web
pnpm check
pnpm test:e2e
```

The Gradle gate compiles all server modules, runs capability and integration tests, verifies Spring Modulith and ArchUnit boundaries, and starts both composition roots in tests. The frontend gate verifies generated-client and route-tree freshness, lint, formatting, TypeScript, unit behavior, and the production bundle; Playwright exercises signed-out, authenticated, and unprovisioned browser states against its own loopback Vite and backend processes, so a separately running development server is not reused.
