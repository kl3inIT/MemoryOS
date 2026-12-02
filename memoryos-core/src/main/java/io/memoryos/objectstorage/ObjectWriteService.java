package io.memoryos.objectstorage;

import io.memoryos.shared.TenantId;
import java.util.UUID;

public interface ObjectWriteService {
    StagedObject stage(TenantId tenantId, Specification specification, byte[] bytes);
    void adopt(TenantId tenantId, StagedObject staged);
    void discard(TenantId tenantId, StagedObject staged);
    void releaseAdopted(TenantId tenantId, StoredObjectId objectId);
    /**
     * Hands an adopted object to the write cleanup, in the owner's transaction: the Worker deletes its bytes and its
     * rows, so a process whose storage account may not delete objects can still let one go.
     */
    void retireAdopted(TenantId tenantId, StoredObjectId objectId);
    int cleanup(int limit);

    record Specification(String filename, String mediaType, boolean nativeSnapshot) {}
    record StagedObject(StoredObjectReference object, UUID token) {}
}
