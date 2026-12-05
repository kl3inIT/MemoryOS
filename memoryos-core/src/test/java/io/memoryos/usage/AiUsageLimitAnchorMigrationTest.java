package io.memoryos.usage;

import static org.junit.jupiter.api.Assertions.*;

import com.zaxxer.hikari.HikariDataSource;
import io.memoryos.TestDatabase;
import java.sql.SQLException;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.UUID;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * V208 added {@code anchored_at} to {@code ai_usage_limit} and backfills each existing limit's anchor
 * to migration time, so today's spend is captured as a baseline (owner decision 2026-12-01).
 */
@Testcontainers
@SuppressWarnings({"SqlResolve", "SqlNoDataSourceInspection"})
class AiUsageLimitAnchorMigrationTest {
    private HikariDataSource dataSource;

    @AfterEach void close() { if (dataSource != null) dataSource.close(); }

    @Test void v208AddsAnchoredAtAndBackfillsTodaysSpendAsBaseline() throws SQLException {
        dataSource = TestDatabase.freshPostgres("207");
        var jdbc = JdbcClient.create(dataSource);

        UUID tenantId = UUID.randomUUID();
        UUID actorId = UUID.randomUUID();
        UUID limitId = UUID.randomUUID();

        jdbc.sql("INSERT INTO tenants(id, slug, display_name, status, bootstrap_reference) VALUES (:id, :slug, 'Test', 'ACTIVE', 'test')")
                .param("id", tenantId).param("slug", tenantId.toString()).update();
        jdbc.sql("INSERT INTO actors(id) VALUES (:id)").param("id", actorId).update();
        jdbc.sql("INSERT INTO tenant_memberships(tenant_id, actor_id, role, status) VALUES (:t, :a, 'MEMBER', 'ACTIVE')")
                .param("t", tenantId).param("a", actorId).update();

        jdbc.sql("""
                        INSERT INTO ai_usage_limit(id, tenant_id, scope, token_budget, period_days, enabled)
                        VALUES (:id, :tenant, 'TENANT', 1000, 7, true)
                        """)
                .param("id", limitId).param("tenant", tenantId).update();

        // Record spend for today and yesterday to confirm that only today's is captured.
        LocalDate today = LocalDate.now(ZoneOffset.UTC);
        LocalDate yesterday = today.minusDays(1);
        jdbc.sql("""
                        INSERT INTO ai_usage(tenant_id, actor_id, day, flow, provider_name, model_name, data_boundary,
                                            calls, input_tokens, output_tokens, cache_read_tokens, cost_usd)
                        VALUES (:t, :a, :today, 'CHAT', 'OpenAI', 'gpt-5', 'EXTERNAL', 1, 300, 100, 0, 0.1),
                               (:t, :a, :yesterday, 'CHAT', 'OpenAI', 'gpt-5', 'EXTERNAL', 1, 200, 50, 0, 0.05)
                        """)
                .param("t", tenantId).param("a", actorId)
                .param("today", today).param("yesterday", yesterday).update();

        applyV208(dataSource);

        // anchored_at must exist on the row.
        long anchoredCount = jdbc.sql("SELECT COUNT(*) FROM ai_usage_limit WHERE id = :id AND anchored_at IS NOT NULL")
                .param("id", limitId).query(Long.class).single();
        assertEquals(1L, anchoredCount, "V208 must set anchored_at on every existing limit");

        // ai_usage_limit_baseline table must have been created.
        long hasTable = jdbc.sql("""
                        SELECT COUNT(*) FROM information_schema.tables
                        WHERE table_name = 'ai_usage_limit_baseline'
                        """).query(Long.class).single();
        assertEquals(1L, hasTable, "V208 must create ai_usage_limit_baseline");

        // Backfill must have captured today's spend (anchor's day) as baseline, not yesterday's.
        long baselineTokens = jdbc.sql("""
                        SELECT COALESCE(SUM(tokens), 0) FROM ai_usage_limit_baseline
                        WHERE limit_id = :id AND actor_id = :actor
                        """).param("id", limitId).param("actor", actorId).query(Long.class).single();
        assertEquals(400L, baselineTokens, "V208 backfill must capture today's 400 tokens as baseline");
    }

    private static void applyV208(DataSource dataSource) {
        Flyway.configure().dataSource(dataSource).locations("classpath:db/migration")
                .target("208").load().migrate();
    }
}
