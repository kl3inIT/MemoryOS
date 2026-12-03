# Object storage capability contract

## MEM-81 consumer-specific upload extension (in flight)

`ObjectUploadPurpose.BINARY` preserves the Source FILE 10 MiB limit. `CHAT_FILE` is a separate stored-object/upload kind with a 250 MiB database ceiling; the file library (`library` module) additionally applies its configured 100 MiB default and deployment ceiling. The legacy `verify(tenant, upload)` only accepts BINARY, including when a Chat upload happens to be smaller than 10 MiB. Native snapshot constraints are unchanged.

The file library can reauthorize a still-pending Chat upload. Before returning any new signed authorization, ObjectStorage retains its durable reservation at least until that authorization expires; an expired reservation cannot be revived. `retireAdopted` transitions an adopted upload to discarded/delete-pending for the existing reaper, preserving the upload receipt. Existing Connector `releaseAdopted` semantics are unchanged. Storage admission bounds do not establish large-file extraction support; see the active MEM-81 verification matrix.

## Ownership and provider boundary

`objectstorage` owns tenant-scoped immutable raw-object metadata, generic browser-upload authorization, tracked server-write reservations, verification claims, adoption, discard, and pre-adoption cleanup. Its public `ObjectStorage` port provides provider-neutral presigned uploads, server writes, metadata inspection, whole-object and single byte-range streaming reads, deletion and bounded readiness checks; AWS SDK and MinIO types remain inside `objectstorage.s3`. `ObjectUploadService` owns browser intents, while `ObjectWriteService` owns server-acquired raw bytes. Connector owns accepted source provenance and post-adoption deletion. Extracted-artifact ownership is defined by [document](document.md), not a second raw-upload lifecycle.

`S3ObjectStorage` is the first provider adapter. It is configured with separate service and browser-upload endpoints, static service credentials, region, bucket, path-style behavior, bounded HTTP timeouts, and a bounded authorization lifetime. The browser endpoint requires HTTPS except for explicit loopback development/test addresses. The internal service endpoint may use plain HTTP only inside the private single-host Docker bridge; adding speculative MinIO PKI there would not protect browser traffic. MinIO is the verified S3 implementation, not a type in the capability contract.

## Object and upload lifecycle

Every initiated browser upload creates one `STAGED` `StoredObject` and one generic `ObjectUpload` before returning authorization. Object keys are server-generated and tenant-partitioned. The signed PUT binds the immutable key, media type, SHA-256 checksum, and declared `Content-Length`; the browser cannot choose a bucket or key. Browsers supply `Content-Length` automatically, so it is signed but omitted from the client-managed required-header map. Size is also verified from provider metadata during finalization. FILE browser admission is 1 byte–100 MiB (104,857,600 bytes); native snapshots retain their separate 32 MiB ceiling.

Upload states are `PENDING`, `VERIFYING`, `VERIFIED`, `ADOPTED`, `DISCARDED`, `CLEANING`, and `EXPIRED`. Verification uses a token and lease, performs provider inspection outside a database transaction, and compares the actual key-bound size, media type, and SHA-256 with durable declared metadata. Adoption or discard requires the current verification token and an unexpired adoption deadline. A completed adoption is capability-owned and never selected by generic abandoned-upload cleanup.

The browser-upload lifecycle is only for bytes a browser PUTs. Bytes the server already holds always go through the tracked server-write lifecycle below, including a file library copy, which a consumer of uploads references by its stored object rather than by an upload ([library copies](../increments/completed/library-copy-server-write/design.md)).

Expected missing or mismatched uploaded content returns `OBJECT_UPLOAD_INTEGRITY_MISMATCH`. Provider availability or authorization failures return `OBJECT_UPLOAD_STORAGE_UNAVAILABLE` at the upload application boundary. Wrong-tenant identifiers are indistinguishable from absent uploads. A finalized owning-capability endpoint persists its capability receipt, so replay after a lost response returns the same result without adopting twice.

## Tracked server-write lifecycle

Google acquisition stages raw binary bytes or native snapshots through `ObjectWriteService`, without a browser `ObjectUpload` or forged finalization receipt. Before any network PUT, a transaction persists a unique `raw/{tenantId}/{storedObjectId}` key, immutable metadata and an `object_writes` reservation with a write token/deadline. Writes and provider inspection occur outside database transactions. The service computes SHA-256 over the bounded bytes, writes them, and checks exact size, media type and checksum before making the reservation `READY` with an adoption deadline.

Raw write states are `WRITING`, `READY`, `ADOPTED`, `DISCARDED`, and `CLEANING`. Adoption requires an existing caller transaction, the matching tenant/token/full stored reference, positive write completion, and an unexpired adoption deadline. Source-item acceptance adopts the object and records its version atomically, so rollback cannot leave an accepted raw object detached from that transaction. An obsolete or failed acceptance discards its unadopted stage; it cannot revive an expired or cleaning claim.

BINARY object admission is 1 byte–100 MiB (104,857,600 bytes), shared by FILE upload and Google binary acquisition; native snapshots remain capped at 32 MiB. Durable input-kind constraints enforce the separate bounds, and native snapshots cannot be authorized as browser uploads. Provider request, cell/tab/time bounds and extraction routing remain in [ingestion](ingestion.md).

## Cleanup and readiness

The generic browser-upload reaper claims only expired pre-adoption uploads and discarded duplicate objects. `CLEANING` plus a token and lease fences cleanup from verification/adoption. Provider deletion precedes token-guarded metadata removal and is idempotent; a row failure remains recoverable after its lease without aborting later claimed rows.

Tracked server writes have a separate worker control-plane sweep: `ObjectWriteService.cleanup(16)` runs on a one-minute fixed delay. It claims expired writing/ready reservations, discarded stages and expired cleanup leases, excluding every object still referenced by a ConnectorItem version, including an unexpected pre-adoption reference. A failed deletion leaves a retryable leased claim and does not abort other rows.

A timed-out PUT is not proof that the remote write stopped. Cleanup retains the key and reservation as a durable tombstone when positive completion was unknown at claim time, deletes again after the one-day retry delay, and does not age out that uncertainty. A writer completing during deletion cannot revive the claim or make that sweep forget a possibly later write; a subsequent sweep observes completion before deleting and releasing metadata. Thus even an arbitrarily delayed PUT remains tracked.

After adoption, the owning capability controls deletion; generic reapers never select adopted objects. Connector invalidates provenance, marks the `StoredObject` `DELETE_PENDING`, deletes provider bytes, and then removes source-upload associations and versions/items before releasing tracked-write ownership and object metadata in a claim-fenced transaction. `releaseAdopted` requires the caller transaction and rejects release while any item version still references the object; release is idempotent once ownership is absent. Retried provider deletion and `DELETE_PENDING` marking are idempotent. These rules apply to FILE uploads and Google-acquired objects; [connector](connector.md) defines their source lifecycle. The `library` module releases a deleted library copy, and a library thumbnail, the same way inside its file-work transaction: delete-pending, delete the key, `releaseAdopted`, remove the metadata; a storage failure rolls the release back for the work to retry.

Deployment bootstrap owns bucket creation, private access, the readiness sentinel, CORS, service users, and least-privilege policies. API credentials may sign PUT and inspect `raw/*`; worker credentials may write, inspect, stream and delete `raw/*` for provider acquisition/indexing/cleanup and `extracted/*` for document artifacts. Both identities may read only the configured sentinel outside those data prefixes, and neither can list the bucket. API and worker readiness open a one-byte range from the sentinel and never mutate or list at startup.

## Inspection

No deployed environment publishes MinIO's Console: production has no Console route, OIDC client-secret mount or MinIO OIDC configuration. Deployment bootstrap still reconciles a read-only `memoryos-inspector` MinIO policy, which grants no upload, delete, bucket mutation, IAM, policy, service-account or server-administration action; no identity is mapped to it.
