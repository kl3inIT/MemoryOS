"""The realm script serves production without inspection tooling or mail, and the opt-in overlay with them."""

from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[2]
SCRIPT = (ROOT / "infrastructure/keycloak/configure-memoryos-realm.sh").read_text(encoding="utf-8")

OPTIONAL = (
    ("MAILPIT", "MEMORYOS_MAILPIT_PUBLIC_URL", "MEMORYOS_MAILPIT_OAUTH2_CLIENT_SECRET"),
    ("PGWEB", "MEMORYOS_PGWEB_PUBLIC_URL", "MEMORYOS_PGWEB_OAUTH2_CLIENT_SECRET"),
    ("REDISINSIGHT", "MEMORYOS_REDISINSIGHT_PUBLIC_URL", "MEMORYOS_REDISINSIGHT_OAUTH2_CLIENT_SECRET"),
    ("PROMPTFOO", "MEMORYOS_PROMPTFOO_PUBLIC_URL", "MEMORYOS_PROMPTFOO_OAUTH2_CLIENT_SECRET"),
)


class RealmOptionalSurfacesTest(unittest.TestCase):
    def test_inspection_surfaces_are_not_required(self):
        # A normal production deployment runs no inspection tooling, so demanding their URLs would force
        # either a second script or ownerless OAuth clients in its realm.
        for _, url, secret in OPTIONAL:
            for name in (url, secret):
                self.assertNotIn('%s:?' % name, SCRIPT, name)
        for name in ("MEMORYOS_KEYCLOAK_SMTP_HOST", "MEMORYOS_KEYCLOAK_SMTP_FROM"):
            self.assertNotIn('%s:?' % name, SCRIPT, name)

    def test_half_a_configuration_is_refused(self):
        # A URL without its secret is a mistake; silently skipping it would hide a broken deployment.
        self.assertIn("needs both its public URL and its client secret, or neither", SCRIPT)
        for _, url, secret in OPTIONAL:
            self.assertRegex(SCRIPT, re.compile(r'check_pair [^\n]*"\$\{%s:-\}" "\$\{%s:-\}"' % (url, secret)))

    def test_every_optional_client_is_built_and_upserted_behind_its_own_switch(self):
        for label, _, _ in OPTIONAL:
            switch = 'if [ "$%s_ENABLED" = true ]; then' % label
            self.assertGreaterEqual(SCRIPT.count(switch), 2, label)

    def test_a_realm_without_mail_says_so_instead_of_pretending(self):
        # Keycloak owns invitation and verification mail. With no server, asking for verified e-mail
        # would block every new sign-in behind a message nobody can deliver.
        disabled = SCRIPT.split('if [ "$SMTP_ENABLED" != true ]; then', 1)[1].split("else", 1)[0]
        self.assertIn("verifyEmail: false", disabled)
        self.assertIn("smtpServer: {}", disabled)
        enabled = SCRIPT.split("else", 1)[1]
        self.assertIn("verifyEmail: true", enabled)

    def test_inspection_values_are_validated_when_supplied(self):
        # Every inspection origin, Mailpit's included, is an exact HTTPS origin; none is tied to one host's
        # wildcard DNS name, as Mailpit's once was to the retired staging host's.
        self.assertIn('if [ "$MAILPIT_ENABLED" = true ]; then inspector_urls="$inspector_urls $MEMORYOS_MAILPIT_PUBLIC_URL"; fi', SCRIPT)
        self.assertIn("inspection public URLs must be exact HTTPS origins", SCRIPT)
        self.assertNotIn("nip.io", SCRIPT)
        self.assertIn("MEMORYOS_KEYCLOAK_SMTP_PORT must be numeric", SCRIPT)
        self.assertIn("MEMORYOS_KEYCLOAK_SMTP_USERNAME is required when SMTP auth is enabled", SCRIPT)


    def test_every_restored_client_has_its_definition_and_the_minio_console_stays_retired(self):
        # The opt-in overlay (compose.inspection.yaml) runs Mailpit, pgweb, Redis Insight and promptfoo behind
        # OAuth2 Proxy; the MinIO Console was not restored with them, so the realm builds no client for it.
        keycloak = ROOT / "infrastructure/keycloak"
        for client in ("mailpit", "pgweb", "redisinsight", "promptfoo"):
            self.assertTrue((keycloak / ("memoryos-%s-client.json" % client)).is_file(), client)
            self.assertIn('"$SCRIPT_DIR/memoryos-%s-client.json"' % client, SCRIPT)
        self.assertFalse((keycloak / ("memoryos-%s-client.json" % "minio-console")).exists())
        self.assertNotIn("MINIO_CONSOLE", SCRIPT)
        self.assertNotIn("staging", SCRIPT)

class RealmSessionLifetimeTest(unittest.TestCase):
    def test_a_sign_in_stays_silent_for_seven_days_in_every_environment(self):
        # The browser keeps no provider token, so the SSO session lives exactly as long as the password; the API's
        # browser session ends at the same age.
        update = "jq -cn '{ssoSessionIdleTimeout: 604800, ssoSessionMaxLifespan: 604800}'"
        self.assertEqual(1, SCRIPT.count(update))
        self.assertLess(SCRIPT.index(update), SCRIPT.index('configured_theme=$("$KCADM" get "realms/$TARGET_REALM"'))
        application = (ROOT / "memoryos-api/src/main/resources/application.yaml").read_text(encoding="utf-8")
        self.assertIn("session-max-lifetime: 7d", application)


class RealmBootstrapTest(unittest.TestCase):
    def test_the_script_builds_a_realm_that_is_not_there_yet(self):
        # It used to assert the realm existed, so the first environment could only be built by
        # hand and nothing recorded how. A new node now gets its realm from the same run that
        # reconciles an old one.
        self.assertIn('"$KCADM" create realms', SCRIPT)
        self.assertIn('action=created', SCRIPT)
        self.assertIn('action=reused', SCRIPT)

    def test_the_summary_reports_the_realm_that_was_built(self):
        # Reporting required verification on a realm that can send no mail sends the next reader
        # looking for a mail server that was deliberately left out.
        self.assertIn('email-verification=disabled smtp=none', SCRIPT)
        self.assertIn('email-verification=required smtp=configured', SCRIPT)


if __name__ == "__main__":
    unittest.main()
