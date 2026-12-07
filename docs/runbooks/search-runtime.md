# Search runtime and recovery

Alias inspection uses `GET /<read-alias>/_alias/<read-alias>` so OpenSearch Security resolves only that alias's actual targets. The unscoped `GET /_alias/<alias>` can return 403 because it checks unrelated indexes; adding a cluster alias permission does not fix that target scope. The service role grants `indices:data/write/bulk` for bulk coordination while target-index permissions remain restricted to `memoryos-chunks*`. Human inspector permissions are unchanged. The local security-disabled integration fixture does not establish this production permission boundary.

## Development

Start the normal local OpenSearch service from the repository root:

```powershell
docker compose -f infrastructure/deployment/compose.search.local.yaml up -d
```

The pinned OpenSearch 3.8.0 service persists its data in a dedicated volume and publishes only `127.0.0.1:9200`. Authentication is disabled for this loopback development service. API and worker use their existing development launch paths. A new development database seeds its first search generation from `MEMORYOS_EMBEDDING_ENDPOINT`, model and dimensions (for OpenAI: `https://api.openai.com/v1`, `text-embedding-3-large`, `3072`); enter the key on the Search settings page once, as no embedding key comes from the environment. Set `MEMORYOS_SEARCH_REPLICAS=0` for this single-node environment; server deployments default to one replica and require enough data nodes to allocate it. Never use `down -v` as an ordinary restart.

Start API first for the complete current Flyway chain (through V29 in the isolated integration; Search itself is introduced by main V17), then worker. Never point an unverified integration binary at the preserved Google review database. Upload/reindex a FILE through the existing Source UI. Extraction produces canonical JSON; the SEARCH workload then produces chunks/vectors. Wait for the item's separate Search status to become Ready, then search from the application home and open its passages. No ChatModel or Chat configuration is needed.

## Production

Production uses `compose.base.yaml`, `compose.production.yaml` and `compose.search.production.yaml`. A deployment runs no Dashboards and publishes no inspection surface, so it needs no public origin, no OIDC client and no certificate for one; Dashboards is [opt-in](#opt-in-opensearch-dashboards). Reach the cluster through an SSH tunnel when something has to be inspected.

Its single data node cannot allocate a replica, and the health check waits for a green cluster, so `MEMORYOS_SEARCH_REPLICAS` must be `0` in the production environment file, as `production.env.example` sets it. The default is `1`, which leaves every replica shard unassigned and the cluster yellow for good.

## Server configuration

Both deployables read `classpath:memoryos-search.yaml`. Supply a managed OpenSearch cluster with HTTPS, its service username/password and a trusted CA (system trust or `MEMORYOS_OPENSEARCH_CA_CERTIFICATE`). The Java client rejects HTTP credentials and non-loopback HTTP endpoints. Credential values come from Infisical `dev` on a developer machine or from deployment-mounted secret files on a server, never this repository.

| Setting | Default / effect |
| --- | --- |
| `MEMORYOS_OPENSEARCH_ENDPOINT` | `http://127.0.0.1:9200` for development; set HTTPS on a server |
| `MEMORYOS_OPENSEARCH_USERNAME`, `MEMORYOS_OPENSEARCH_PASSWORD` | Service credentials; both or neither |
| `MEMORYOS_OPENSEARCH_CA_CERTIFICATE` | Optional mounted PEM CA bundle |
| `MEMORYOS_EMBEDDING_ENDPOINT` | No default. Optional endpoint that seeds only the first PRESENT search generation, whose key is entered on the Search settings page ([MEM-216](../increments/completed/mem-216-no-deployment-embedding/design.md)). There is no self-hosted embedding service: production uses OpenAI embeddings configured on the Search settings page and leaves this empty. Unset while no generation exists, search is unavailable and `search.generation.unconfigured` is logged; a seeded deployment ignores it |
| `MEMORYOS_EMBEDDING_MODEL`, `MEMORYOS_EMBEDDING_DIMENSIONS` | `Qwen/Qwen3-Embedding-4B`, `2560`; they only seed the first PRESENT search generation. Change the model on the Search settings page, which rebuilds a new index in the background. No embedding key is deployment configuration: every key is entered on that page |
| `MEMORYOS_EMBEDDING_BATCH_SIZE`, `MEMORYOS_EMBEDDING_CONCURRENCY` | `32`, `2` per deployable |
| `MEMORYOS_EMBEDDING_TIMEOUT`, `MEMORYOS_EMBEDDING_RETRIES` | `10s`, `2`; each embedding attempt's timeout (at most `MEMORYOS_SEARCH_TIMEOUT`) and how often the provider SDK retries an I/O failure, 408, 429 or 5xx. A stalled connection then costs one attempt instead of the whole search deadline |
| `MEMORYOS_SEARCH_CANDIDATE_LIMIT`, `MEMORYOS_SEARCH_KEYWORD_WEIGHT` | `500`, `0.5`; exploration/response budget and native min-max/arithmetic-mean fusion weight |
| `MEMORYOS_SEARCH_MINIMUM_SEMANTIC_SCORE` | `0.72`; raw Faiss cosine-space score floor before fusion (`0.44` cosine similarity), the default a newly seeded generation records; an existing generation keeps its own (V204 moved those on the previous default `0.70`). Re-evaluate with representative judgments when changing model/corpus |
| `MEMORYOS_SEARCH_TIMEOUT` | `30s` provider/response timeout; OpenSearch connect timeout is 3 seconds |
| `MEMORYOS_SEARCH_INDEX_PREFIX` | `memoryos-chunks`; changing it forces a distinct projection |
| `MEMORYOS_SEARCH_REPLICAS` | `1`; use `0` explicitly for single-node development |
| `MEMORYOS_WORKER_SEARCH_BATCH_SIZE` | `2` SEARCH deliveries in a worker batch |

The worker needs index/mapping/alias creation, native bulk/search/count/delete and search-pipeline administration scoped to MemoryOS resources. The API needs read/metadata access; use separate cluster roles where available. No cluster-admin credential belongs in the browser. Snapshot administration is an operator responsibility.

Readiness probes retain the existing database/Redis/object-store contracts. Search availability is established by a query and worker indexing outcomes; an API liveness/readiness response alone does not prove the embedding provider or search backend works.

## Bringing up Search on a host

Use `compose.base.yaml`, `compose.production.yaml` and `compose.search.production.yaml` together. The Search overlay provides pinned OpenSearch 3.8.0, a persistent index volume and native Security TLS. The node publishes no host port.

1. As deployment UID 1000, set the Search values from `production.env.example`, then run `python3 infrastructure/opensearch/provision-search.py`. Without `MEMORYOS_OPENSEARCH_DASHBOARDS_PUBLIC_URL` (the normal case) it creates the node and admin certificates, the `memoryos-service` account and `health.curl` in an outside-Git secret directory on first use, and strips the Security blocks marked as Dashboards'; an issuer set where no Dashboards is published is refused; later runs preserve passwords/certificates and reconcile managed Security YAML. It refuses a partial secret set. Back up this directory securely. Leaf certificates are valid for five years and the authority for ten (`LEAF_VALIDITY_DAYS`, `AUTHORITY_VALIDITY_DAYS`).
2. Compose fixes `MEMORYOS_OPENSEARCH_ENDPOINT=https://opensearch:9200` and defaults `MEMORYOS_OPENSEARCH_USERNAME=memoryos-service`; set `MEMORYOS_SEARCH_REPLICAS=0` in the environment file and keep the generated service password in the `opensearch_password` secret file (`/apps/memoryos/secrets/opensearch/service-password.txt` by default). The overlay mounts the public CA at the plain filesystem path consumed by the Java client. On a new deployment, configure the embedding provider and key on the Search settings page (there is no self-hosted embedding service; production uses OpenAI embeddings with `MEMORYOS_EMBEDDING_ENDPOINT` empty), and verify that a search answers.
3. Start only `opensearch` with `up -d --no-deps opensearch`, then explicitly run `--profile ops run --rm search-security-bootstrap`. This uploads the managed configuration using the admin client certificate; that certificate/key is mounted only in the short-lived bootstrap container. Repeating bootstrap reconciles those managed files, so preserve changes there rather than making unrecorded Security API edits.

Preserve the Search volume and secret directory; normal rollback never runs `down -v`.

### Credential, role and certificate boundaries

Embedding credentials require an HTTPS base URL. Search API response DTOs declare every guaranteed response field required; regenerate the OpenAPI snapshot and Hey API client from the live Spring schema after contract changes.

`memoryos_search_inspector` (`infrastructure/opensearch/security/roles.yml`) is a read-only role: `read`/`indices_monitor` and index metadata reads on all indices, cluster monitoring and plugin read APIs, and `kibana_all_read` for the global tenant. It grants no write, delete or security-configuration action and is not mapped to `kibana_read_only`. Without the opt-in Dashboards no identity provider reaches the cluster, so only the internal `memoryos-service` account authenticates; reach the cluster through an SSH tunnel with the admin certificate when something has to be inspected.

The cluster is named by the environment that starts it: `compose.search.production.yaml` sets `cluster.name` on
the node and the same value as `MEMORYOS_SEARCH_CLUSTER_NAME` on the security bootstrap. `opensearch.yml` names
neither, because it is shared. `securityadmin.sh` refuses a name the running node does not carry, so the two values
must agree; `infrastructure/opensearch/test_environment_neutral_search.py` holds that and the rest of this rule.

Renewal is `/apps/memoryos/renew-internal-search-certificates.py --renew-certificates`, the checked-in `provision-search.py` copied to a stable path, run by an operator cron that nothing installs for you: production has none yet, and a five-year leaf keeps it answering until one is added (for example daily at 03:41 in root's crontab). Renewal checks the node and admin leaf certificates, replaces those expiring within 30 days, retains the CA/DNs and service credentials, and backs up the old leaf pairs under the protected secret directory. It restarts OpenSearch when the node certificate changed, waits for health and restores the old pairs on reload failure. A renewed admin certificate uses the unchanged trusted CA and admin DN; `search-security-bootstrap` reads the current leaf on its next invocation, so renewal does not rewrite Security configuration. Run the same command manually for overdue renewal; `--within-days 366` forces a controlled rotation drill. The CA has a separate 10-year validity and must be replaced through a coordinated trust-distribution change. Keep renewal logs under `/apps/memoryos` and verify cron health during operational checks.

### Opt-in OpenSearch Dashboards

Dashboards is one of the [opt-in inspection tools](development-runtime.md#opt-in-inspection-tools): its service is `opensearch-dashboards` in `compose.inspection.yaml`, which no deployment loads. It is off by default. To run it:

1. Set `MEMORYOS_OPENSEARCH_DASHBOARDS_PUBLIC_URL` (exact HTTPS origin) and `MEMORYOS_OPENSEARCH_OIDC_ISSUER` (`<MEMORYOS_KEYCLOAK_HOSTNAME>/realms/memoryos`); neither has a default.
2. Rerun `provision-search.py` with those values. On a deployment provisioned without Dashboards it adds only the Dashboards certificate, its service-account password, its OIDC client secret and cookie key, leaving every existing certificate and password byte-identical, and keeps the marked Security blocks. A Dashboards set that is only partly present is refused. Then rerun `--profile ops run --rm search-security-bootstrap`.
3. Run `configure-keycloak-client.py` with `KEYCLOAK_URL`, `KEYCLOAK_ADMIN_USERNAME`, `KC_CLI_PASSWORD`, `MEMORYOS_KEYCLOAK_HOSTNAME` and the Search values. The script trusts only the HTTPS origin `MEMORYOS_KEYCLOAK_HOSTNAME` names (optional port 443). It refuses userinfo, paths, query, fragment, any other host and redirects before sending a credential, and has no default host. It reconciles only client `memoryos-opensearch-dashboards`, the exact callback `<origin>/auth/openid/login`, the audience, the role claim and its `memoryos-inspector` scope. It grants or removes no user role.
4. Start `opensearch-dashboards` from the inspection overlay.
5. Run `python3 infrastructure/opensearch/install-dashboards-proxy.py` as the Docker operator. It adds the exact-origin host through Nginx Proxy Manager's custom include, verifies TLS to Dashboards against the Search CA, obtains the certificate through the existing Certbot account, and installs the twice-daily certificate renewal and the daily internal certificate renewal cron entries. The internal renewal entry carries `MEMORYOS_OPENSEARCH_DASHBOARDS_PUBLIC_URL`, `MEMORYOS_OPENSEARCH_OIDC_ISSUER` and `MEMORYOS_OPENSEARCH_SECRET_DIRECTORY`, so it renews the Dashboards certificate with the node and admin ones; an earlier entry without them is replaced.
6. Run `python3 infrastructure/opensearch/provision-dashboards.py`, which reconciles the global-tenant `memoryos-chunks` index pattern and the `memoryos-chunks-inspection` saved search.
7. Verify that owner SSO opens `/app/discover#/view/memoryos-chunks-inspection`, an ordinary user is denied, and the inspector can neither save objects nor write documents.

Only the realm role `memoryos-inspector` maps to `memoryos_search_inspector`; Dashboards read-only mode stays disabled so Discover works, and the backend role is the boundary. To withdraw it, stop the service and remove its proxy host; the Search volume and secret directory stay.

### V17 deployment window

PostgreSQL rewrites `documents` for the volatile `gen_random_uuid()` default and takes an exclusive table lock. V17 is a coordinated maintenance migration, not an online large-table backfill. Before first application, take a verified backup, inspect table/index size, stop writers and measure the migration on a representative copy within the maintenance window; an unvalidated large-corpus production rollout was outside the acceptance of this migration. Splitting statements or looping batches inside the same Flyway transaction does not release its DDL lock. V17 has already been applied; preserve its checksum. A future large installation needs an accepted expand/backfill/contract release sequence before rollout, rather than editing an applied migration. See [PostgreSQL 18 ALTER TABLE](https://www.postgresql.org/docs/18/sql-altertable.html).

## Recovering the projection

1. Preserve PostgreSQL and canonical artifacts. Determine the physical index identity from the PRESENT row in `search_settings` and check it against the index `_meta`.
2. If the index remains readable, restart normal workers. Matching input hashes reuse surviving vectors; only missing inputs are embedded. The reconciliation cursor revisits current Documents and verifies indexed chunk counts before readiness.
3. If a compatible OpenSearch repository snapshot exists, restore it using the cluster's native snapshot API, including the intended mapping/alias. Keep the model/input space unchanged. Let the normal worker reconcile current PostgreSQL generations, replace missing data and sweep deleted/obsolete records. A successful snapshot restore is not current-state completeness.
4. If both index and snapshot are lost, the normal worker recreates the physical index, reads current PostgreSQL chunks (or checksum-verified canonical JSON), and regenerates embeddings. This requires a functioning provider and incurs embedding cost. Missing canonical artifacts require the existing Source reindex flow.
5. Verify a representative exact-code query, Vietnamese paraphrase, table value and recently deleted document. Record index bytes/replica allocation, corpus token count, embedding cost, elapsed rebuild time and missing/failed document counts in Linear before claiming deployment recovery.

For a MinIO-backed snapshot repository, install/configure the OpenSearch `repository-s3` plugin and its server-side keystore credentials, give it a dedicated snapshot bucket/prefix, configure the S3-compatible endpoint and region, then register and verify the native repository. These credentials are separate from MemoryOS's ordinary file access identity. Run a create/restore/catch-up drill in an isolated target before setting an RPO/RTO. This change does not provision or claim a tested server snapshot repository. Follow the [native OpenSearch snapshot documentation](https://docs.opensearch.org/latest/tuning-your-cluster/availability-and-recovery/snapshots/snapshot-restore/).

A model change on the Search settings page builds a FUTURE index while search keeps reading PRESENT, switches when it is complete, and keeps the replaced index restorable for seven days; the worker then deletes it with a recount. A generation logged as `search.generation.cleanup_blocked` still has its index: check OpenSearch permissions and health, then let the hourly cleanup retry. Never delete a physical index that `search_settings` still names ([Rebuild, switch and retention](../specs/search.md#rebuild-switch-and-retention)).
