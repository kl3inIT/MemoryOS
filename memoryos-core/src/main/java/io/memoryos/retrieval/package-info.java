/**
 * Search. The root publishes the search facade and what a search returns; the named interfaces {@code query},
 * {@code reading}, {@code shelf} and {@code indexing} publish the request values, the reads of one document, the
 * Source document shelf and the index write port. Every other subpackage is internal (ADR 0035).
 */
@ApplicationModule(
        displayName = "Retrieval",
        type = ApplicationModule.Type.CLOSED,
        // objectstorage: DocumentOriginalService streams the stored original behind a readable Document.
        allowedDependencies = {"shared", "document", "connector", "objectstorage", "iam", "usage"}
)
@NullMarked
package io.memoryos.retrieval;

import org.jspecify.annotations.NullMarked;
import org.springframework.modulith.ApplicationModule;
