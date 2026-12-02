"""Shared Search files name no environment; the environment's overlay names its cluster.

The Search configuration, the security bootstrap and the provisioning script are mounted by the
environment's Compose overlay. A name that belongs to an environment lives in that overlay, never in
the files it mounts: production once would have run a cluster called after another environment, and
`securityadmin.sh` refuses a name the node does not carry, so the two wrong values only worked
because they were wrong together.
"""

import importlib.util
from pathlib import Path
import unittest


HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
DEPLOYMENT = ROOT / "infrastructure/deployment"

# Mounted by the environment's overlay, so no environment's name may appear in them.
SHARED = (
    HERE / "opensearch.yml",
    HERE / "bootstrap-security.sh",
    HERE / "provision-search.py",
    HERE / "security/config.yml",
    HERE / "security/roles.yml",
    HERE / "security/roles_mapping.yml",
)


def load(name):
    specification = importlib.util.spec_from_file_location(name, HERE / (name + ".py"))
    module = importlib.util.module_from_spec(specification)
    specification.loader.exec_module(module)
    return module


provision = load("provision-search")


class SharedFilesNameNoEnvironmentTest(unittest.TestCase):
    def test_no_shared_file_hard_codes_an_environment(self):
        for path in SHARED:
            text = path.read_text(encoding="utf-8")
            executable = "\n".join(line for line in text.splitlines()
                                   if not line.lstrip().startswith(("#", "//")))
            for environment in ("staging", "production"):
                self.assertNotIn(environment, executable,
                                 "%s names %s" % (path.name, environment))

    def test_the_environment_names_its_own_cluster_and_tells_the_bootstrap_the_same(self):
        self.assertEqual(["compose.search.local.yaml", "compose.search.production.yaml"],
                         sorted(path.name for path in DEPLOYMENT.glob("compose.search.*.yaml")))
        overlay = (DEPLOYMENT / "compose.search.production.yaml").read_text(encoding="utf-8")
        self.assertIn("cluster.name: memoryos-search-production", overlay)
        self.assertIn("MEMORYOS_SEARCH_CLUSTER_NAME: memoryos-search-production", overlay)

    def test_the_bootstrap_refuses_to_run_without_being_told_the_cluster(self):
        script = (HERE / "bootstrap-security.sh").read_text(encoding="utf-8")
        self.assertIn('${MEMORYOS_SEARCH_CLUSTER_NAME:?', script)
        self.assertIn('-cn "$MEMORYOS_SEARCH_CLUSTER_NAME"', script)


class NoDashboardsTest(unittest.TestCase):
    def test_the_security_configuration_lets_the_service_in_and_no_browser(self):
        configuration = (HERE / "security/config.yml").read_text(encoding="utf-8")
        # What the api and worker use to reach the cluster.
        self.assertIn("basic_internal_auth_domain", configuration)
        self.assertIn("anonymous_auth_enabled: false", configuration)
        # Nothing only a browser reaching Dashboards through the identity provider needs.
        for absent in ("openid_auth_domain", "__OIDC_ISSUER__", "memoryos-dashboards", "kibana:"):
            self.assertNotIn(absent, configuration, absent)
        mapping = (HERE / "security/roles_mapping.yml").read_text(encoding="utf-8")
        self.assertIn("memoryos-service", mapping)
        self.assertNotIn("kibana_server", mapping)
        self.assertNotIn("memoryos-dashboards", mapping)

    def test_the_certificate_set_is_the_node_and_the_administrator(self):
        self.assertEqual(sorted(provision.LEAF_CERTIFICATES), ["admin", "node"])
        script = (HERE / "provision-search.py").read_text(encoding="utf-8")
        self.assertNotIn("DASHBOARDS", script)

    def test_a_leaf_outlives_the_renewal_window_by_a_wide_margin(self):
        # Renewal replaces a leaf inside its last thirty days, but a deployment that never had
        # the renewal installed still has to keep answering. The authority outlives the leaf so
        # a renewed certificate is never signed by an expired signer.
        self.assertGreaterEqual(provision.LEAF_VALIDITY_DAYS, 365 * 5)
        self.assertGreater(provision.AUTHORITY_VALIDITY_DAYS, provision.LEAF_VALIDITY_DAYS)
        script = (HERE / "provision-search.py").read_text(encoding="utf-8")
        self.assertNotIn('"-days", "365"', script, "a hard-coded year is back")


if __name__ == "__main__":
    unittest.main()
