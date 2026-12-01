package io.memoryos.api.meeting;

import io.memoryos.meeting.MeetingAudioService.Audio;
import io.memoryos.meeting.MeetingAudioService.ByteRange;
import io.memoryos.meeting.MeetingAudioService.RangeNotSatisfiableException;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.function.Function;
import java.util.regex.Pattern;
import org.jspecify.annotations.Nullable;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;

/**
 * A meeting recording's bytes under the media type it was kept as, played in place by the browser's audio element. A
 * single {@code Range} lets the player seek to the line being played and read only that part of an hour-long file;
 * every range is a new authorized read. Caching and sniffing are left to the security headers every response carries.
 */
final class RecordingResponses {
    private static final Pattern SINGLE_RANGE = Pattern.compile("bytes=(\\d{1,18})-(\\d{0,18})", Pattern.CASE_INSENSITIVE);

    private RecordingResponses() {}

    static void write(@Nullable String rangeHeader, HttpServletResponse response,
            Function<@Nullable ByteRange, Audio> open) throws IOException {
        Audio opened;
        try {
            opened = open.apply(parseRange(rangeHeader));
        } catch (RangeNotSatisfiableException unsatisfiable) {
            response.setHeader(HttpHeaders.ACCEPT_RANGES, "bytes");
            response.setStatus(HttpStatus.REQUESTED_RANGE_NOT_SATISFIABLE.value());
            response.setHeader(HttpHeaders.CONTENT_RANGE, "bytes */" + unsatisfiable.sizeBytes());
            return;
        }
        try (var audio = opened) {
            response.setHeader(HttpHeaders.ACCEPT_RANGES, "bytes");
            response.setContentType(audio.mediaType());
            response.setHeader(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.inline().build().toString());
            // Stream through the proxy instead of spooling an hour of audio to its temporary files.
            response.setHeader("X-Accel-Buffering", "no");
            var range = audio.range();
            if (range == null) {
                response.setContentLengthLong(audio.sizeBytes());
            } else {
                response.setStatus(HttpStatus.PARTIAL_CONTENT.value());
                response.setHeader(HttpHeaders.CONTENT_RANGE,
                        "bytes " + range.first() + "-" + range.last() + "/" + audio.sizeBytes());
                response.setContentLengthLong(range.length());
            }
            audio.inputStream().transferTo(response.getOutputStream());
        }
    }

    /**
     * Accepts one {@code bytes=first-} or {@code bytes=first-last} range, the forms a media element sends. Suffix,
     * multiple and malformed ranges are ignored and the whole recording is served, which RFC 9110 permits.
     */
    static @Nullable ByteRange parseRange(@Nullable String header) {
        if (header == null) return null;
        var matcher = SINGLE_RANGE.matcher(header.strip());
        if (!matcher.matches()) return null;
        long first = Long.parseLong(matcher.group(1));
        long last = matcher.group(2).isEmpty() ? Long.MAX_VALUE : Long.parseLong(matcher.group(2));
        return last < first ? null : new ByteRange(first, last);
    }
}
