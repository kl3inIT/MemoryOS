package io.memoryos.usage;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;

/**
 * The period a limit counts in at one moment (owner decision 2026-12-01): runs of {@code period_days} whole UTC days
 * from the day of the limit's anchor, that day being the first. The first period starts at the anchor itself; every
 * later one starts at UTC midnight, where the daily ledger splits.
 *
 * @param start          when the count of this period started
 * @param end            when it ends and the count goes back to 0
 * @param fromDay        the first UTC day of the period, from which the ledger is read
 * @param startsAtAnchor whether this is the anchor's own period, whose first day is counted only from the anchor on
 */
record AiUsagePeriod(Instant start, Instant end, LocalDate fromDay, boolean startsAtAnchor) {

    static AiUsagePeriod of(Instant anchoredAt, int periodDays, Instant now) {
        LocalDate anchorDay = anchoredAt.atOffset(ZoneOffset.UTC).toLocalDate();
        LocalDate today = now.atOffset(ZoneOffset.UTC).toLocalDate();
        // A clock behind the anchor still reads the first period rather than one before it.
        long periods = Math.max(0, ChronoUnit.DAYS.between(anchorDay, today)) / periodDays;
        LocalDate fromDay = anchorDay.plusDays(periods * periodDays);
        Instant end = fromDay.plusDays(periodDays).atStartOfDay(ZoneOffset.UTC).toInstant();
        return periods == 0
                ? new AiUsagePeriod(anchoredAt, end, fromDay, true)
                : new AiUsagePeriod(fromDay.atStartOfDay(ZoneOffset.UTC).toInstant(), end, fromDay, false);
    }
}
