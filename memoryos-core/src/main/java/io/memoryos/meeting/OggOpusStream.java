package io.memoryos.meeting;

import io.github.jaredmdobson.concentus.OpusApplication;
import io.github.jaredmdobson.concentus.OpusEncoder;
import io.github.jaredmdobson.concentus.OpusException;
import io.github.jaredmdobson.concentus.OpusSignal;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;

/**
 * Encodes the PCM a meeting socket receives (16-bit little-endian, 24 kHz, mono) as one Ogg Opus stream (RFC 7845):
 * 20 ms packets, one second to a page, pre-skip set to the encoder's lookahead so that time 0 of the file is the first
 * sample received. Pages are handed out as they complete, so the stream can be stored a piece at a time and the
 * concatenation of the pieces is one valid file. Not thread-safe; its owner serializes the calls.
 */
final class OggOpusStream {
    static final int SAMPLE_RATE = 24_000;
    /** Opus packets are 20 ms: 480 samples at 24 kHz, 960 at the 48 kHz a granule position counts in. */
    static final int FRAME = 480;
    static final int PACKETS_PER_PAGE = 50;
    /** Speech at 24 kbps VBR; measured at about 20 kbps, nine megabytes an hour. */
    private static final int BITRATE = 24_000;
    /** Measured at 66 times real time per core in pure Java; the higher settings cost more for speech than they give. */
    private static final int COMPLEXITY = 5;
    private static final int GRANULE_PER_PACKET = FRAME * 2;
    private static final int MAX_PACKET = 1275;
    private static final int MAX_LACING = 255;
    private static final byte[] VENDOR = "MemoryOS".getBytes(StandardCharsets.US_ASCII);

    private final OpusEncoder encoder;
    private final int serial;
    private final int preSkip;
    private final short[] frame = new short[FRAME];
    private final byte[] packet = new byte[MAX_PACKET];
    private final ByteArrayOutputStream ready = new ByteArrayOutputStream();
    private final ByteArrayOutputStream pageBody = new ByteArrayOutputStream();
    private final ByteArrayOutputStream lacing = new ByteArrayOutputStream();
    private int framed;
    /** A byte of a sample split across two calls. */
    private int pendingByte = -1;
    private int pagePackets;
    private int sequence;
    private long samples;
    private long packets;
    private long pagedPackets;
    private boolean finished;

    OggOpusStream(int serial) {
        try {
            encoder = new OpusEncoder(SAMPLE_RATE, 1, OpusApplication.OPUS_APPLICATION_VOIP);
        } catch (OpusException impossible) {
            throw new IllegalStateException("Opus rejected a supported configuration", impossible);
        }
        encoder.setBitrate(BITRATE);
        encoder.setComplexity(COMPLEXITY);
        encoder.setSignalType(OpusSignal.OPUS_SIGNAL_VOICE);
        this.serial = serial;
        // The lookahead is in input samples; pre-skip counts at 48 kHz.
        this.preSkip = encoder.getLookahead() * (48_000 / SAMPLE_RATE);
        page(head(), 0, 0x02);
        page(tags(), 0, 0);
    }

    /** Encodes little-endian PCM16 samples; a sample split across two calls is joined. */
    void write(byte[] pcm) {
        if (finished) throw new IllegalStateException("The stream is finished");
        int at = 0;
        if (pendingByte >= 0 && pcm.length > 0) {
            sample((short) ((pcm[0] << 8) | pendingByte));
            pendingByte = -1;
            at = 1;
        }
        for (; at + 1 < pcm.length; at += 2) sample((short) ((pcm[at + 1] << 8) | (pcm[at] & 0xFF)));
        if (at < pcm.length) pendingByte = pcm[at] & 0xFF;
    }

    /**
     * Ends the stream: the last frame is padded with silence, and silence is encoded until the encoder's lookahead has
     * come out, so the final page's granule position ends the file exactly at the last sample received.
     */
    void finish() {
        if (finished) return;
        finished = true;
        if (samples == 0) return;
        long needed = samples + preSkip / 2;
        // At least one packet is encoded here, since a partial frame or the lookahead is always left, and the
        // last page is never closed early: it is the one that carries the end of the stream.
        while (packets * FRAME < needed) {
            while (framed < FRAME) frame[framed++] = 0;
            encode();
        }
        closePage(preSkip + samples * 2, packets, 0x04);
    }

    /** The bytes of every page completed since the last call: whole pages, ready to be stored after the ones before. */
    byte[] drain() {
        byte[] bytes = ready.toByteArray();
        ready.reset();
        return bytes;
    }

    /** Samples received so far. */
    long samples() {
        return samples;
    }

    /** Whether any audio was received; a stream without any is never stored. */
    boolean heard() {
        return samples > 0;
    }

    /** Packets whose pages are complete, so a caller can cut a piece at a whole number of them. */
    long pagedPackets() {
        return pagedPackets;
    }

    /** How far into the stream the completed pages play, in milliseconds: the end of what {@link #drain} handed out. */
    long pagedMillis() {
        if (finished) return samples * 1000 / SAMPLE_RATE;
        long decodable = pagedPackets * FRAME - preSkip / 2;
        return Math.max(0, decodable) * 1000 / SAMPLE_RATE;
    }

    private void sample(short value) {
        frame[framed++] = value;
        samples++;
        if (framed == FRAME) encode();
    }

    private void encode() {
        int length;
        try {
            length = encoder.encode(frame, 0, FRAME, packet, 0, packet.length);
        } catch (OpusException failed) {
            throw new IllegalStateException("Opus could not encode a frame", failed);
        }
        framed = 0;
        int laces = length / MAX_LACING + 1;
        // A page holds at most 255 lacing values; one that would overflow is closed first.
        if (lacing.size() + laces > MAX_LACING) closePage(packets * GRANULE_PER_PACKET, packets, 0);
        packets++;
        for (int i = 0; i < length / MAX_LACING; i++) lacing.write(MAX_LACING);
        lacing.write(length % MAX_LACING);
        pageBody.write(packet, 0, length);
        if (++pagePackets == PACKETS_PER_PAGE && !finished) closePage(packets * GRANULE_PER_PACKET, packets, 0);
    }

    /**
     * Closes the page being filled. {@code granule} counts 48 kHz samples, pre-skip included, at the end of the last
     * packet the page completes; {@code completed} is how many packets the stream has once it is out.
     */
    private void closePage(long granule, long completed, int flags) {
        if (pagePackets == 0) return;
        page(pageBody.toByteArray(), granule, flags, lacing.toByteArray());
        pagedPackets = completed;
        pagePackets = 0;
        pageBody.reset();
        lacing.reset();
    }

    private void page(byte[] body, long granule, int flags) {
        var laces = new ByteArrayOutputStream();
        for (int i = 0; i < body.length / MAX_LACING; i++) laces.write(MAX_LACING);
        laces.write(body.length % MAX_LACING);
        page(body, granule, flags, laces.toByteArray());
    }

    private void page(byte[] body, long granule, int flags, byte[] laces) {
        byte[] page = new byte[27 + laces.length + body.length];
        page[0] = 'O';
        page[1] = 'g';
        page[2] = 'g';
        page[3] = 'S';
        page[5] = (byte) flags;
        for (int i = 0; i < 8; i++) page[6 + i] = (byte) (granule >>> (8 * i));
        putInt(page, 14, serial);
        putInt(page, 18, sequence++);
        page[26] = (byte) laces.length;
        System.arraycopy(laces, 0, page, 27, laces.length);
        System.arraycopy(body, 0, page, 27 + laces.length, body.length);
        putInt(page, 22, crc(page));
        ready.writeBytes(page);
    }

    private byte[] head() {
        byte[] head = new byte[19];
        System.arraycopy("OpusHead".getBytes(StandardCharsets.US_ASCII), 0, head, 0, 8);
        head[8] = 1;
        head[9] = 1;
        head[10] = (byte) preSkip;
        head[11] = (byte) (preSkip >>> 8);
        putInt(head, 12, SAMPLE_RATE);
        return head;
    }

    private static byte[] tags() {
        byte[] tags = new byte[8 + 4 + VENDOR.length + 4];
        System.arraycopy("OpusTags".getBytes(StandardCharsets.US_ASCII), 0, tags, 0, 8);
        putInt(tags, 8, VENDOR.length);
        System.arraycopy(VENDOR, 0, tags, 12, VENDOR.length);
        return tags;
    }

    private static void putInt(byte[] target, int at, int value) {
        for (int i = 0; i < 4; i++) target[at + i] = (byte) (value >>> (8 * i));
    }

    private static final int[] CRC = crcTable();

    /** Ogg's CRC-32: polynomial 0x04C11DB7, no reflection, initial and final value zero. */
    static int crc(byte[] page) {
        int crc = 0;
        for (byte b : page) crc = (crc << 8) ^ CRC[((crc >>> 24) ^ (b & 0xFF)) & 0xFF];
        return crc;
    }

    private static int[] crcTable() {
        int[] table = new int[256];
        for (int i = 0; i < 256; i++) {
            int r = i << 24;
            for (int bit = 0; bit < 8; bit++) r = (r & 0x80000000) != 0 ? (r << 1) ^ 0x04C11DB7 : r << 1;
            table[i] = r;
        }
        return table;
    }
}
