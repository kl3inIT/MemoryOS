package io.memoryos.document;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import org.junit.jupiter.api.Test;

class DocumentChunkTest {
    @Test
    void aFingerprintIsTheBodysSha256SoAHeaderChangeKeepsIt() throws Exception {
        String body = "Doanh thu thuần quý 3 đạt 120 tỷ đồng.";
        String expected = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                .digest(body.getBytes(StandardCharsets.UTF_8)));

        assertEquals(expected, DocumentChunk.fingerprint("Title: Báo cáo quý 3\nSection: Kết quả\n" + body));
        assertEquals(expected, DocumentChunk.fingerprint("Title: Báo cáo quý 3 (bản sửa)\n" + body),
                "a renamed document or another heading trail keeps the cited text's fingerprint");
        assertEquals(expected, DocumentChunk.fingerprint(body));
        assertNotEquals(expected, DocumentChunk.fingerprint("Title: Báo cáo quý 3\nSection: Kết quả\n"
                + "Thu nhập tài chính quý 3 đạt 7 tỷ đồng."), "another passage at the same place differs");
    }
}
