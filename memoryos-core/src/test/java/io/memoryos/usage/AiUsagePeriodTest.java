package io.memoryos.usage;

import static org.junit.jupiter.api.Assertions.*;

import java.time.Instant;
import java.time.LocalDate;
import org.junit.jupiter.api.Test;

/** Period arithmetic: anchor day, period boundaries, and roll-over (owner decision 2026-12-01). */
class AiUsagePeriodTest {

    @Test void firstPeriodStartsAtTheAnchorAndEndsAfterPeriodDays() {
        Instant anchor = Instant.parse("2026-09-21T12:00:00Z");
        AiUsagePeriod p = AiUsagePeriod.of(anchor, 7, anchor);
        assertEquals(anchor, p.start(), "first period starts at the anchor");
        assertEquals(Instant.parse("2026-09-28T00:00:00Z"), p.end(), "first period ends 7 days after anchor day");
        assertEquals(LocalDate.parse("2026-09-21"), p.fromDay());
        assertTrue(p.startsAtAnchor());
    }

    @Test void laterPeriodStartsAtUTCMidnightOnThePeriodBoundary() {
        Instant anchor = Instant.parse("2026-09-21T12:00:00Z");
        // 10 days later: anchor day = 2026-09-21, period 7, periods = 10/7 = 1.
        // fromDay = 2026-09-21 + 7 = 2026-09-28
        Instant now = Instant.parse("2026-10-01T06:00:00Z");
        AiUsagePeriod p = AiUsagePeriod.of(anchor, 7, now);
        assertEquals(Instant.parse("2026-09-28T00:00:00Z"), p.start(), "second period starts at UTC midnight boundary");
        assertEquals(Instant.parse("2026-10-05T00:00:00Z"), p.end());
        assertEquals(LocalDate.parse("2026-09-28"), p.fromDay());
        assertFalse(p.startsAtAnchor());
    }

    @Test void nowBeforeAnchorStillReadsFirstPeriod() {
        Instant anchor = Instant.parse("2026-09-21T12:00:00Z");
        // A clock slightly before the anchor (clock skew): must read the first period, not a negative one.
        Instant nowBefore = Instant.parse("2026-09-21T11:00:00Z");
        AiUsagePeriod p = AiUsagePeriod.of(anchor, 7, nowBefore);
        assertEquals(anchor, p.start(), "clock before anchor still reads the anchor's first period");
        assertTrue(p.startsAtAnchor());
    }

    @Test void periodOf1DayRollsOverOnUTCMidnight() {
        Instant anchor = Instant.parse("2026-09-21T18:00:00Z");
        // Next day: should be in period 1 (days between 2026-09-21 and 2026-09-22 = 1; 1/1 = 1 period).
        Instant tomorrow = Instant.parse("2026-09-22T06:00:00Z");
        AiUsagePeriod p = AiUsagePeriod.of(anchor, 1, tomorrow);
        assertEquals(Instant.parse("2026-09-22T00:00:00Z"), p.start());
        assertEquals(Instant.parse("2026-09-23T00:00:00Z"), p.end());
        assertFalse(p.startsAtAnchor());
    }

    @Test void periodOf30DaysRollsOverEvery30Days() {
        Instant anchor = Instant.parse("2026-01-01T00:00:00Z");
        // 60 days later: periods = 60/30 = 2; fromDay = 2026-01-01 + 60 = 2026-03-02.
        Instant now = Instant.parse("2026-03-10T00:00:00Z");
        AiUsagePeriod p = AiUsagePeriod.of(anchor, 30, now);
        assertEquals(Instant.parse("2026-03-02T00:00:00Z"), p.start());
        assertEquals(Instant.parse("2026-04-01T00:00:00Z"), p.end());
        assertFalse(p.startsAtAnchor());
    }
}
