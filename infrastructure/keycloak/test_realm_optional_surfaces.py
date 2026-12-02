"""The realm script builds a realm with optional mail and no client for an inspection tool."""

from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[2]
KEYCLOAK = ROOT / "infrastructure/keycloak"
SCRIPT = (KEYCLOAK / "configure-memoryos-realm.sh").read_text(encoding="utf-8")

# The inspection tools the retired staging environment ran behind OAuth2 Proxy (#1028). Production
# runs none of them, so the realm builds no client for them.
RETIRED_CLIENTS = ("mailpit", "pgweb", "redisinsight", "promptfoo", "minio-console")


class RealmOptionalSurfacesTest(unittest.TestCase):
    def test_mail_is_optional(self):
        for name in ("MEMORYOS_KEYCLOAK_SMTP_HOST", "MEMORYOS_KEYCLOAK_SMTP_FROM"):
            self.assertNotIn('%s:?' % name, SCRIPT, name)

    def test_half_a_mail_configuration_is_refused(self):
        # A host without its sender is a mistake; silently skipping it would hide a broken deployment.
        self.assertRegex(SCRIPT, re.compile(r'check_pair smtp "\$\{MEMORYOS_KEYCLOAK_SMTP_HOST:-\}" "\$\{MEMORYOS_KEYCLOAK_SMTP_FROM:-\}"'))

    def test_no_client_is_built_for_a_retired_inspection_tool(self):
        for client in RETIRED_CLIENTS:
            self.assertNotIn("memoryos-%s" % client, SCRIPT, client)
            self.assertFalse((KEYCLOAK / ("memoryos-%s-client.json" % client)).exists(), client)
        self.assertFalse((KEYCLOAK / "memoryos-minio-policy-mapper.json").exists())
        # Grafana's single sign-on still admits only the inspector role, so the realm keeps it for the owner.
        self.assertIn("ensure_inspector_role_for_initial_owner\n", SCRIPT)

    def test_a_realm_without_mail_says_so_instead_of_pretending(self):
        # Keycloak owns invitation and verification mail. With no server, asking for verified e-mail
        # would block every new sign-in behind a message nobody can deliver.
        disabled = SCRIPT.split('if [ "$SMTP_ENABLED" != true ]; then', 1)[1].split("else", 1)[0]
        self.assertIn("verifyEmail: false", disabled)
        self.assertIn("smtpServer: {}", disabled)
        enabled = SCRIPT.split("else", 1)[1]
        self.assertIn("verifyEmail: true", enabled)

    def test_mail_values_are_validated_when_supplied(self):
        self.assertIn("MEMORYOS_KEYCLOAK_SMTP_PORT must be numeric", SCRIPT)
        self.assertIn("MEMORYOS_KEYCLOAK_SMTP_USERNAME is required when SMTP auth is enabled", SCRIPT)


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
