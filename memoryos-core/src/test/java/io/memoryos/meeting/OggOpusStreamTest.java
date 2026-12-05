package io.memoryos.meeting;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.github.jaredmdobson.concentus.OpusApplication;
import io.github.jaredmdobson.concentus.OpusEncoder;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * A live socket's audio is kept as Ogg Opus that a browser can seek: the pages must be well formed, the pieces handed
 * out one after another must make one file, and time 0 of that file must be the first sample received, or every line
 * would play from the wrong moment.
 */
class OggOpusStreamTest {
    private static final int RATE = OggOpusStream.SAMPLE_RATE;

    @Test void thePiecesMakeOneWellFormedFileThatEndsAtTheLastSample() throws Exception {
        // 2.5 s, sent in pieces of odd length, so a sample is split across two calls.
        byte[] pcm = pcm(toneBurst(2_500, 1_000, 1_500));
        var stream = new OggOpusStream(0x5EED);
        var file = new ByteArrayOutputStream();
        for (int at = 0; at < pcm.length; at += 4_801) {
            stream.write(Arrays.copyOfRange(pcm, at, Math.min(pcm.length, at + 4_801)));
            file.writeBytes(stream.drain());
        }
        // Two whole pages are out; the encoder still holds its lookahead of the second.
        assertTrue(stream.pagedMillis() > 1_950 && stream.pagedMillis() < 2_000, "paged " + stream.pagedMillis());
        stream.finish();
        file.writeBytes(stream.drain());
        assertEquals(2_500, stream.pagedMillis());

        var pages = pages(file.toByteArray());
        assertEquals(0x02, pages.getFirst().flags(), "the first page begins the stream");
        assertEquals(0x04, pages.getLast().flags(), "the last page ends it");
        var head = pages.getFirst().packets().getFirst();
        assertEquals("OpusHead", new String(head, 0, 8, StandardCharsets.US_ASCII));
        assertEquals(1, head[9], "mono");
        int preSkip = (head[10] & 0xFF) | (head[11] & 0xFF) << 8;
        assertTrue(preSkip > 0, "the encoder's lookahead is skipped");
        assertEquals("OpusTags", new String(pages.get(1).packets().getFirst(), 0, 8, StandardCharsets.US_ASCII));
        long granule = 0;
        for (int i = 0; i < pages.size(); i++) {
            assertEquals(i, pages.get(i).sequence());
            assertTrue(pages.get(i).granule() >= granule, "granule positions never go back");
            granule = pages.get(i).granule();
        }
        assertEquals(preSkip + 2_500L * 48, pages.getLast().granule(), "the file ends exactly at the last sample");
    }

    @Test void timeZeroOfTheFileIsTheFirstSampleReceived() throws Exception {
        var stream = new OggOpusStream(7);
        stream.write(pcm(toneBurst(2_000, 1_000, 1_400)));
        stream.finish();
        var head = pages(stream.drain()).getFirst().packets().getFirst();
        int preSkip = (head[10] & 0xFF) | (head[11] & 0xFF) << 8;
        // RFC 7845: a player drops pre-skip samples (counted at 48 kHz) before time 0. Set to the encoder's lookahead,
        // time 0 is the first sample sent; anything else moves every line. FFmpeg's decoder, the one Chrome plays Ogg
        // Opus with, put this tone's onset at 1000.08 ms (design, verification).
        var encoder = new OpusEncoder(RATE, 1, OpusApplication.OPUS_APPLICATION_VOIP);
        assertEquals(encoder.getLookahead() * (48_000 / RATE), preSkip);
        assertEquals(24_000, (head[12] & 0xFF) | (head[13] & 0xFF) << 8 | (head[14] & 0xFF) << 16,
                "the input rate is recorded");
    }

    @Test void aStreamThatHeardNothingIsNotKept() {
        var silent = new OggOpusStream(1);
        silent.finish();
        assertFalse(silent.heard());
    }

    @Test void thePageChecksumIsOggsCrc() {
        // The table-driven CRC against the bit-by-bit definition: polynomial 0x04C11DB7, no reflection, zero start.
        byte[] page = new byte[27];
        page[0] = 'O';
        page[1] = 'g';
        page[2] = 'g';
        page[3] = 'S';
        assertEquals(crcBitwise(page), OggOpusStream.crc(page));
    }

    private static short[] toneBurst(int totalMs, int fromMs, int toMs) {
        short[] samples = new short[totalMs * RATE / 1000];
        for (int i = fromMs * RATE / 1000; i < toMs * RATE / 1000; i++)
            samples[i] = (short) (Math.sin(2 * Math.PI * 440 * i / RATE) * 12_000);
        return samples;
    }

    private static byte[] pcm(short[] samples) {
        byte[] bytes = new byte[samples.length * 2];
        for (int i = 0; i < samples.length; i++) {
            bytes[2 * i] = (byte) samples[i];
            bytes[2 * i + 1] = (byte) (samples[i] >> 8);
        }
        return bytes;
    }

    private record Page(int flags, long granule, int sequence, List<byte[]> packets) {}

    /** Reads every page, checking its capture pattern and CRC, and joins its lacing values into packets. */
    private static List<Page> pages(byte[] file) {
        var pages = new ArrayList<Page>();
        int at = 0;
        while (at < file.length) {
            assertEquals("OggS", new String(file, at, 4, StandardCharsets.US_ASCII));
            int segments = file[at + 26] & 0xFF;
            int body = 0;
            for (int i = 0; i < segments; i++) body += file[at + 27 + i] & 0xFF;
            byte[] page = Arrays.copyOfRange(file, at, at + 27 + segments + body);
            int stored = readInt(page, 22);
            Arrays.fill(page, 22, 26, (byte) 0);
            assertEquals(stored, OggOpusStream.crc(page), "page " + pages.size() + " carries its CRC");
            var packets = new ArrayList<byte[]>();
            var packet = new ByteArrayOutputStream();
            int data = 27 + segments;
            for (int i = 0; i < segments; i++) {
                int lace = page[27 + i] & 0xFF;
                packet.write(page, data, lace);
                data += lace;
                if (lace < 255) {
                    packets.add(packet.toByteArray());
                    packet.reset();
                }
            }
            long granule = 0;
            for (int i = 7; i >= 0; i--) granule = granule << 8 | (page[6 + i] & 0xFF);
            pages.add(new Page(page[5], granule, readInt(page, 18), packets));
            at += page.length;
        }
        assertArrayEquals(new byte[0], Arrays.copyOfRange(file, at, file.length));
        return pages;
    }

    private static int readInt(byte[] bytes, int at) {
        return (bytes[at] & 0xFF) | (bytes[at + 1] & 0xFF) << 8 | (bytes[at + 2] & 0xFF) << 16 | (bytes[at + 3] & 0xFF) << 24;
    }

    private static int crcBitwise(byte[] bytes) {
        int crc = 0;
        for (byte b : bytes) {
            crc ^= (b & 0xFF) << 24;
            for (int bit = 0; bit < 8; bit++) crc = (crc & 0x80000000) != 0 ? (crc << 1) ^ 0x04C11DB7 : crc << 1;
        }
        return crc;
    }
}
