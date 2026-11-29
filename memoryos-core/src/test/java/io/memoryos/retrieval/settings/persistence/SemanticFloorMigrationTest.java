package io.memoryos.retrieval.settings.persistence;

import static org.junit.jupiter.api.Assertions.assertEquals;

import io.memoryos.TestDatabase;
import java.time.Instant;
import java.sql.Timestamp;
import java.util.UUID;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;

/**
 * V204 moves the semantic floor of the PRESENT and FUTURE generations that still hold the old default 0.70 to the
 * new default 0.72; a floor an administrator chose and a PAST generation keep theirs.
 */
@SuppressWarnings({"SqlResolve", "SqlNoDataSourceInspection"})
class SemanticFloorMigrationTest {
    @Test
    void presentAndFutureGenerationsOnTheOldDefaultMove() throws Exception {
        try (var database = TestDatabase.freshPostgres("203")) {
            var jdbc = JdbcClient.create(database);
            UUID tenant = tenant(jdbc);
            UUID present = generation(jdbc, tenant, "PRESENT", 0.70);
            UUID future = generation(jdbc, tenant, "FUTURE", 0.70);
            UUID past = generation(jdbc, tenant, "PAST", 0.70);

            migrate(database);

            assertEquals(0.72, floor(jdbc, present), 1e-12);
            assertEquals(0.72, floor(jdbc, future), 1e-12);
            assertEquals(0.70, floor(jdbc, past), 1e-12, "a PAST generation is read by no search");
        }
    }

    @Test
    void aFloorAnAdministratorChoseIsKept() throws Exception {
        try (var database = TestDatabase.freshPostgres("203")) {
            var jdbc = JdbcClient.create(database);
            UUID tenant = tenant(jdbc);
            UUID present = generation(jdbc, tenant, "PRESENT", 0.65);
            UUID future = generation(jdbc, tenant, "FUTURE", 0.80);

            migrate(database);

            assertEquals(0.65, floor(jdbc, present), 1e-12);
            assertEquals(0.80, floor(jdbc, future), 1e-12);
        }
    }

    private static UUID tenant(JdbcClient jdbc) {
        String slug = "floor";
        UUID tenant = UUID.randomUUID();
        jdbc.sql("INSERT INTO tenants(id,slug,display_name,status,bootstrap_reference) VALUES(:id,:slug,:slug,'ACTIVE','TEST')")
                .param("id", tenant).param("slug", slug).update();
        jdbc.sql("INSERT INTO embedding_provider(id, tenant_id, name, endpoint) VALUES(:id, :tenant, 'OpenAI', 'https://api.openai.com/v1')")
                .param("id", tenant).param("tenant", tenant).update();
        return tenant;
    }

    private static UUID generation(JdbcClient jdbc, UUID tenant, String status, double floor) {
        UUID id = UUID.randomUUID();
        Timestamp now = Timestamp.from(Instant.now());
        jdbc.sql("""
                INSERT INTO search_settings(id, tenant_id, provider_id, model, dimensions, minimum_semantic_score,
                    chunk_convention, index_identity, status, activated_at, retained_until)
                VALUES(:id, :tenant, :tenant, 'text-embedding-3-large', 3072, :floor, 'test', :identity, :status,
                    :activated, :retained)""")
                .param("id", id).param("tenant", tenant).param("floor", floor)
                .param("identity", "memoryos-chunks-" + id).param("status", status)
                .param("activated", "FUTURE".equals(status) ? null : now)
                .param("retained", "PAST".equals(status) ? now : null).update();
        return id;
    }

    private static double floor(JdbcClient jdbc, UUID generation) {
        return jdbc.sql("SELECT minimum_semantic_score FROM search_settings WHERE id = :id")
                .param("id", generation).query(Double.class).single();
    }

    private static void migrate(DataSource database) {
        var flyway = Flyway.configure().dataSource(database).locations("classpath:db/migration").target("204").load();
        assertEquals(1, flyway.migrate().migrationsExecuted);
    }
}
