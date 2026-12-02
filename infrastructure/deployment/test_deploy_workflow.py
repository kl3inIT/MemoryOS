"""Exercise deployment finalization/recovery without a host, database or business account."""

import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = (ROOT / ".github/workflows/deploy.yml").read_text(encoding="utf-8")
PRODUCTION_CALLER = (ROOT / ".github/workflows/deploy-production.yml").read_text(encoding="utf-8")
CALLERS = (PRODUCTION_CALLER,)
CI_WORKFLOW = (ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8")
PUSH_ACTION = (ROOT / ".github/actions/push-release-images/action.yml").read_text(encoding="utf-8")
SCRIPT = (ROOT / "infrastructure/deployment/deploy.sh").read_text(encoding="utf-8")
PRUNE_SCRIPT = (ROOT / "infrastructure/deployment/prune-release-images.sh").read_text(encoding="utf-8")


class DeploymentPolicyTest(unittest.TestCase):
    def test_pull_requests_always_report_the_gate(self):
        # Main pushes skip what CI ignores; a pull request always runs, so its required check always reports.
        pr_trigger = CI_WORKFLOW.split("  pull_request:", 1)[1].split("\n  workflow_dispatch:", 1)[0]
        self.assertNotIn("paths:", pr_trigger)
        self.assertNotIn("paths-ignore:", pr_trigger)

    def test_delivery_does_not_require_business_test_tooling_or_accounts(self):
        for removed in ("MEMORYOS_SMOKE", "playwright", "setup-node", "corepack", "pnpm"):
            for text in (WORKFLOW, *CALLERS):
                self.assertNotIn(removed, text, removed)

    def test_release_and_health_guards_are_preserved(self):
        for guard in (".event == \"push\"", ".head_branch == \"main\"", "Publish verified release", "sha256sum --check --strict", "git merge-base --is-ancestor", "StrictHostKeyChecking yes"):
            self.assertIn(guard, WORKFLOW)
        self.assertLess(
            WORKFLOW.index("deploy '$RELEASE' '$DEPLOY_ENVIRONMENT' '$GITHUB_ACTOR'"),
            WORKFLOW.index("finish '$RELEASE'"),
        )
        for guard in ("pg_dump", "pg_restore --list", "flock --nonblock", '--no-deps --pull never --force-recreate --wait', '.State.Health.Status == "healthy"', '.Image == $image', 'org.opencontainers.image.revision'):
            self.assertIn(guard, SCRIPT)

    def test_failure_reports_without_automatic_rollback(self):
        report = WORKFLOW.split("- name: Report manual recovery", 1)[1].split("- name: Remove ephemeral", 1)[0]
        self.assertIn("failure() || cancelled()", report)
        self.assertNotIn("ssh ", report)
        self.assertNotIn("rm ", report)
        self.assertNotIn("deploy.sh' rollback", WORKFLOW)
        for caller in CALLERS:
            self.assertIn("cancel-in-progress: false", caller)

    def test_manual_finish_keeps_exact_selection_and_server_ownership_guard(self):
        recovery_start = WORKFLOW.index("- name: Finish only the explicitly selected healthy recovery")
        recovery = WORKFLOW[recovery_start:WORKFLOW.index("- name:", recovery_start + 1)]
        self.assertIn("inputs.recovery_release != ''", recovery)
        self.assertIn('[[ "$RECOVERY_RELEASE" =~ ^[0-9a-f]{40}', recovery)
        self.assertIn("finish '$RECOVERY_RELEASE'", recovery)
        finish = SCRIPT.split('elif [[ "$mode" == finish ]]', 1)[1]
        self.assertLess(finish.index('"$(cat "$state/pending")" == "$release"'), finish.index("verify_runtime"))
        self.assertLess(finish.index("verify_runtime"), finish.index('rm -- "$state/pending"'))

    def test_no_pipe_ends_in_a_grep_that_stops_reading(self):
        # Under pipefail, grep -q exits at its first match and the writer before it dies of SIGPIPE, so the pipeline
        # fails or succeeds by timing; on 2026-10-14 that started no channels and then failed the verification.
        for number, line in enumerate(SCRIPT.splitlines(), 1):
            self.assertNotRegex(line, r"\|\s*grep\s+-[a-zA-Z]*q", f"deploy.sh:{number}")
        self.assertIn('services=$(compose config --services)\n  grep -qx channels <<< "$services"', SCRIPT)

    def test_a_release_without_the_bots_takes_down_the_process_an_earlier_runtime_left(self):
        # ADR 0032: a release carries no chat bots' image; the staging runtime before it ran their process.
        self.assertNotIn("channels", SCRIPT.split("images=(", 1)[1].split(")", 1)[0])
        rollout = SCRIPT.split("rollout() {", 1)[1].split("\n}\n", 1)[0]
        removal = rollout.split("if ! has_channels; then", 1)[1]
        self.assertIn("--filter label=com.docker.compose.service=channels", removal)
        self.assertIn("docker rm $bots", removal)

    def test_a_failure_reports_its_line_and_command(self):
        # The trap is set before the first assertion so no refusal is silent.
        self.assertIn("set -Eeuo pipefail\n"
                      "trap 'echo \"deploy.sh: failed at line $LINENO: $BASH_COMMAND\" >&2' ERR\n", SCRIPT)

    def test_environment_selects_configuration_instead_of_being_hardcoded(self):
        # The environment stays an argument that selects the configuration; production is the only one accepted.
        self.assertIn('environment=${3:?production}', SCRIPT)
        self.assertIn('[[ "$environment" == production ]]', SCRIPT)
        self.assertIn('environment_file=$root/.env.$environment', SCRIPT)
        self.assertIn('compose.base.yaml "compose.$environment.yaml" "compose.search.$environment.yaml"', SCRIPT)
        for hardcoded in (".env.production", "compose.production.yaml", "compose.search.production.yaml"):
            self.assertNotIn(hardcoded, SCRIPT, hardcoded)
        # The registry user moved behind the environment; a stale caller must not be read as one.
        self.assertIn('docker login ghcr.io --username "${4:?registry user}"', SCRIPT)

    def test_every_server_invocation_names_its_environment(self):
        for call in ("deploy '$RELEASE' '$DEPLOY_ENVIRONMENT'", "finish '$RELEASE' '$DEPLOY_ENVIRONMENT'", "finish '$RECOVERY_RELEASE' '$DEPLOY_ENVIRONMENT'"):
            self.assertIn(call, WORKFLOW, call)
        self.assertIn('[[ "$DEPLOY_ENVIRONMENT" == production ]]', WORKFLOW)

    def test_only_production_can_be_deployed(self):
        # Staging was retired (#1028): no workflow deploys it, and the shared job refuses any other
        # environment before it checks out code, reads a host or downloads a release.
        workflows = ROOT / ".github/workflows"
        self.assertFalse((workflows / "deploy-staging.yml").exists())
        callers = [path.name for path in workflows.glob("*.yml")
                   if "uses: ./.github/workflows/deploy.yml" in path.read_text(encoding="utf-8")]
        self.assertEqual(["deploy-production.yml"], callers)
        first = WORKFLOW.split("    steps:\n", 1)[1].split("\n\n", 1)[0]
        self.assertIn("- name: Refuse an environment other than production", first)
        self.assertIn('[[ "$DEPLOY_ENVIRONMENT" == production ]]', first)
        # A release published before deploy.sh existed carried a staging-only script; nothing falls back to it.
        self.assertNotIn("deploy-staging.sh", WORKFLOW)
        self.assertIn("cp \"$RUNNER_TEMP/release-config/infrastructure/deployment/deploy.sh\" release/deploy.sh", WORKFLOW)
        self.assertNotIn("staging", WORKFLOW.lower())

    def test_the_caller_delegates_to_the_delivery_workflow(self):
        # The caller decides when production runs; what a deployment does lives in deploy.yml alone.
        self.assertIn("uses: ./.github/workflows/deploy.yml", PRODUCTION_CALLER)
        self.assertNotIn("sudo -n bash", PRODUCTION_CALLER)
        self.assertNotIn("sha256sum --check", PRODUCTION_CALLER)
        self.assertIn("environment: production", PRODUCTION_CALLER)
        self.assertIn("group: memoryos-production", PRODUCTION_CALLER)
        self.assertIn("environment: ${{ inputs.environment }}", WORKFLOW)

    def test_production_is_never_promoted_automatically(self):
        # Read past the comments: only what the workflow executes decides whether it can self-trigger.
        executable = "\n".join(line for line in PRODUCTION_CALLER.splitlines() if not line.lstrip().startswith("#"))
        self.assertNotIn("workflow_run", executable)
        self.assertNotIn("AUTO_DEPLOY", executable)
        self.assertIn("workflow_dispatch", PRODUCTION_CALLER)
        self.assertIn("github.ref == 'refs/heads/main'", PRODUCTION_CALLER)
        # Nothing resolves a release from a triggering run: the operator always names the CI run.
        self.assertNotIn("workflow_run", WORKFLOW)
        self.assertRegex(WORKFLOW, r"ci_run_id:\n\s+description: [^\n]+\n\s+required: true")

    def test_the_environment_carries_its_own_identity_and_trust(self):
        # Environment-scoped values are read inside the job that enters the environment. A caller
        # cannot read them: `with:` is evaluated before any environment is entered and yields empty
        # strings, which is how the first run of the split failed.
        for name in ("HOST", "USER", "KNOWN_HOSTS"):
            self.assertIn("vars.PRODUCTION_%s" % name, WORKFLOW)
        self.assertIn("secrets.PRODUCTION_SSH_KEY", WORKFLOW)
        self.assertNotIn("STAGING_", WORKFLOW)
        self.assertNotIn("vars.PRODUCTION_HOST", PRODUCTION_CALLER)
        self.assertNotIn("SSH_KEY", PRODUCTION_CALLER)

    def test_manual_rollback_checks_schema_before_restoring_images(self):
        rollback = SCRIPT.split('elif [[ "$mode" == rollback ]]', 1)[1].split('elif [[ "$mode" == finish ]]', 1)[0]
        self.assertLess(rollback.index('cmp --silent "$tx/schema.before"'), rollback.index('target=previous; rollout'))
        self.assertIn("exit 1", rollback)
        self.assertNotIn("pg_restore", rollback)

    def test_the_release_names_its_images_once(self):
        publish = CI_WORKFLOW.split("name: Publish verified release", 1)[1].split("publish-landing:", 1)[0]
        self.assertIn("for component in api worker web interpreter interpreter-executor keycloak; do", publish)
        # Compose rejects a hyphen in an environment key.
        self.assertIn("key=${component//-/_}", publish)
        self.assertIn("key=${component//-/_}", PUSH_ACTION)
        self.assertIn("images=(api worker web interpreter interpreter-executor keycloak)", SCRIPT)
        # images.env holds one line per image plus the release; the count follows the list.
        self.assertIn('[[ $(wc -l < "$tx/images.env") == $(( ${#images[@]} + 1 )) ]]', SCRIPT)
        self.assertNotIn('== 7 ]]', SCRIPT)
        deploy = SCRIPT.split('if [[ "$mode" == deploy ]]', 1)[1].split('elif [[ "$mode" == rollback ]]', 1)[0]
        # The executor is not a Compose service: pull it with the job-scoped credentials before reserving.
        self.assertLess(deploy.index("docker login ghcr.io"), deploy.index("docker pull --quiet"))
        self.assertLess(deploy.index("docker pull --quiet"), deploy.index('> "$state/pending"'))
        # Each captured component is found by its Compose service, so a runtime without one is not read.
        self.assertIn('--filter "label=com.docker.compose.service=$component"', deploy)

    def test_the_sandbox_is_gone_from_a_release_but_not_from_a_rollback(self):
        # ADR 0033: run_python runs in memoryos-interpreter again; the OpenSandbox server is neither built nor run.
        self.assertNotIn("sandbox", CI_WORKFLOW)
        compose = (ROOT / "infrastructure/deployment/compose.base.yaml").read_text(encoding="utf-8")
        self.assertNotIn("sandbox", compose)
        # The runtime a rollback restores may still run it, from that runtime's own Compose files.
        deploy = SCRIPT.split('if [[ "$mode" == deploy ]]', 1)[1].split('elif [[ "$mode" == rollback ]]', 1)[0]
        self.assertIn('has_sandbox "$state/current.env"', deploy)
        rollout = SCRIPT.split("rollout() {", 1)[1].split("\n}\n", 1)[0]
        self.assertIn('if has_sandbox "$tx/$target.env"; then', rollout)
        # A runtime without it removes the server the one before it left, found by its Compose labels.
        removal = rollout.split('if ! has_sandbox "$tx/$target.env"; then', 1)[1]
        self.assertIn("--filter label=com.docker.compose.service=sandbox", removal)
        self.assertIn("docker stop --time 65 $left", removal)
        self.assertLess(rollout.index("interpreter\n"), rollout.index('if ! has_sandbox'))

    def test_only_a_main_build_pushes_and_only_the_gate_makes_a_release(self):
        main_push = "if: ${{ github.event_name == 'push' && github.ref == 'refs/heads/main' }}\n        uses: ./.github/actions/push-release-images"
        for job, end in (("frontend-image", "landing"), ("interpreter", "backend-images"),
                         ("keycloak-image", "secrets")):
            text = CI_WORKFLOW.split(f"  {job}:\n", 1)[1].split(f"\n  {end}:\n", 1)[0]
            self.assertEqual(text.count("uses: ./.github/actions/push-release-images"), 1, job)
            self.assertIn(main_push, text, job)
            self.assertNotIn("docker save", text, job)
        # Bake handles API and worker publication directly, using a tag only on a main push.
        bake_job = CI_WORKFLOW.split("  backend-images:\n", 1)[1].split("\n  keycloak-image:\n", 1)[0]
        self.assertIn("RELEASE_TAG: ${{ github.event_name == 'push' && github.ref == 'refs/heads/main' &&", bake_job)
        for text in (bake_job, PUSH_ACTION):
            self.assertIn('.["org.opencontainers.image.revision"] == $sha', text)
        publish = CI_WORKFLOW.split("name: Publish verified release", 1)[1].split("publish-landing:", 1)[0]
        self.assertIn("needs: [gate, backend-images, keycloak-image, frontend-image, interpreter]", publish)
        self.assertIn("packages: read", publish)
        self.assertNotIn("docker push", publish)
        # A main push whose tree a pull request verified skips the test jobs behind the gate; without a status
        # function that skip would skip the release too, so the gate and the image jobs are checked by name.
        condition = CI_WORKFLOW.split("  publish:\n", 1)[1].split("    needs:", 1)[0]
        self.assertIn("!cancelled()", condition)
        for job in ("gate", "backend-images", "keycloak-image", "frontend-image", "interpreter"):
            self.assertIn(f"needs.{job}.result == 'success'", condition, job)

    def test_interpreter_images_join_the_release_contract(self):
        interpreter = CI_WORKFLOW.split("  interpreter:\n", 1)[1].split("\n  backend-images:\n", 1)[0]
        self.assertIn("components: interpreter interpreter-executor", interpreter)
        self.assertIn("context: memoryos-interpreter/executor", interpreter)
        self.assertIn("context: memoryos-interpreter/service", interpreter)
        publish = CI_WORKFLOW.split("name: Publish verified release", 1)[1].split("publish-landing:", 1)[0]
        self.assertIn("${{ needs.interpreter.outputs.images }}", publish)
        deploy = SCRIPT.split('if [[ "$mode" == deploy ]]', 1)[1].split('elif [[ "$mode" == rollback ]]', 1)[0]
        # The executor image is not a Compose service: pull it with the job-scoped credentials before reserving.
        pull = 'docker pull --quiet "$(image_reference interpreter-executor "$tx/candidate.env")"'
        self.assertLess(deploy.index("docker login ghcr.io"), deploy.index(pull))
        self.assertLess(deploy.index(pull), deploy.index('> "$state/pending"'))
        # A runtime accepted without the interpreter (before MEM-110, or on the sandbox) has no container to capture.
        self.assertIn('has_interpreter "$state/current.env"', deploy)
        rollback = SCRIPT.split('elif [[ "$mode" == rollback ]]', 1)[1].split('elif [[ "$mode" == finish ]]', 1)[0]
        self.assertIn('target=candidate; compose stop --timeout 65 interpreter', rollback)

    def test_interpreter_is_reachable_only_on_the_internal_network(self):
        compose = (ROOT / "infrastructure/deployment/compose.base.yaml").read_text(encoding="utf-8")
        service = compose.split("\n  interpreter:\n", 1)[1].split("\nnetworks:\n", 1)[0]
        self.assertNotIn("ports:", service)
        self.assertIn("memoryos-internal:", service)
        for network in ("shared-infra", "proxy", "memoryos-telemetry"):
            self.assertNotIn(network, service)
        self.assertIn("PYTHON_EXECUTOR_DOCKER_NETWORK: none", service)

    def test_interpreter_and_api_share_one_key_secret(self):
        compose = (ROOT / "infrastructure/deployment/compose.base.yaml").read_text(encoding="utf-8")
        interpreter = compose.split("\n  interpreter:\n", 1)[1].split("\nnetworks:\n", 1)[0]
        api = compose.split("\n  api:\n", 1)[1].split("\n  worker:\n", 1)[0]
        self.assertIn("API_KEY_FILE: /run/secrets/interpreter_api_key", interpreter)
        self.assertIn("- interpreter_api_key", interpreter)
        # A 0600 operator-owned key is unreadable to capability-dropped root without DAC_OVERRIDE; the first
        # staging rollout of the key failed with PermissionError until the file was widened by hand.
        self.assertRegex(interpreter, r"cap_add:\n\s+- DAC_OVERRIDE")
        self.assertIn("MEMORYOS_INTERPRETER_API_KEY_FILE: /run/secrets/interpreter_api_key", api)
        self.assertIn("- interpreter_api_key", api)
        # The launcher reads any MEMORYOS_<NAME>_FILE rather than naming this key; that behaviour is
        # exercised in test_launcher_secret_files.py.
        launcher = (ROOT / "memoryos-api/src/main/docker/application-launcher.sh").read_text(encoding="utf-8")
        self.assertIn('export "${secret_variable%_FILE}=$secret_value"', launcher)

    def test_keycloak_is_rolled_out_by_the_release_on_every_host(self):
        keycloak = CI_WORKFLOW.split("  keycloak-image:\n", 1)[1].split("\n  secrets:\n", 1)[0]
        self.assertIn("context: infrastructure/keycloak", keycloak)
        self.assertIn("infrastructure/keycloak/smoke-test-image.sh", keycloak)
        self.assertIn('"memoryos-keycloak:sha-$GITHUB_SHA"', keycloak)
        deploy = SCRIPT.split('if [[ "$mode" == deploy ]]', 1)[1].split('elif [[ "$mode" == rollback ]]', 1)[0]
        # No environment file names a Keycloak image: images.env is the only source.
        self.assertIn('cp "$tx/images.env" "$tx/candidate.env"', deploy)
        self.assertNotIn('grep -q "^$(image_key keycloak)=" "$environment_file"', deploy)
        example = (ROOT / "infrastructure/deployment/production.env.example").read_text(encoding="utf-8")
        self.assertNotRegex(example, r"(?m)^MEMORYOS_KEYCLOAK_IMAGE=")
        # A Keycloak started by hand carries another revision; it joins the capture only once a release put it there.
        self.assertIn('has_keycloak "$state/current.env"', deploy)
        # Its database is dumped before a Keycloak that may migrate it starts.
        self.assertLess(deploy.index('-d keycloak -Fc'), deploy.index("target=candidate; rollout"))
        rollout = SCRIPT.split("rollout() {", 1)[1].split("\n}\n", 1)[0]
        self.assertLess(rollout.index("keycloak"), rollout.index(" api"))
        rollback = SCRIPT.split('elif [[ "$mode" == rollback ]]', 1)[1].split('elif [[ "$mode" == finish ]]', 1)[0]
        self.assertNotIn("stop --timeout 45 keycloak", rollback)

    def test_the_release_source_is_readable_and_nothing_else_is(self):
        deploy = SCRIPT.split('if [[ "$mode" == deploy ]]', 1)[1].split('elif [[ "$mode" == rollback ]]', 1)[0]
        # Services started from the release's Compose files read its scripts as their own users;
        # a root-only source is how Keycloak lost its theme and the host kept a hand-made copy.
        extract = deploy.index('tar --extract --file "$tx/configuration.tar"')
        self.assertLess(extract, deploy.index('chmod -R u=rwX,go=rX "$tx/source"'))
        self.assertIn('chmod o+x "$state" "$tx"', deploy)
        # Environment copies, dumps and state files are still created under this mask.
        self.assertIn("\numask 077\n", SCRIPT)
        self.assertNotRegex(SCRIPT, r"chmod[^\n]*(\.env|\.dump|pending|current)")

    def test_only_production_rolls_out_the_serving_node(self):
        # The serving node (MEM-192) holds production's GPU services. The release builds nothing for it,
        # and the application host's script never reaches it.
        publish = CI_WORKFLOW.split("name: Publish verified release", 1)[1].split("publish-landing:", 1)[0]
        for text in (WORKFLOW, publish, SCRIPT):
            self.assertNotIn("inference", text)
        for text in (publish, SCRIPT):
            self.assertNotIn("serving", text)
        start = WORKFLOW.index("- name: Roll out the serving node")
        step = WORKFLOW[start:WORKFLOW.index("- name:", start + 1)]
        self.assertLess(WORKFLOW.index("- name: Refuse an environment other than production"), start)
        self.assertIn("ProxyJump deploy-target", step)
        self.assertIn("StrictHostKeyChecking yes", step)
        self.assertLess(start, WORKFLOW.index("id: rollout"), "the worker starts against a serving node already rolled out")
        # The step's own leading comment belongs to it.
        outside = WORKFLOW[:WORKFLOW.rfind("\n\n", 0, start)] + WORKFLOW[WORKFLOW.index("- name:", start + 1):]
        self.assertEqual(["serving-key"], sorted(set(re.findall(r"serving[\w-]*", outside))))
        self.assertIn("sha256sum configuration.tar images.env > SHA256SUMS", publish)
        self.assertIn("{manifest.json,configuration.tar,images.env,SHA256SUMS}", SCRIPT)

    def test_the_serving_firewall_guards_docker_without_being_restarted_by_a_deployment(self):
        deployment = ROOT / "infrastructure/deployment"
        unit = (deployment / "systemd/memoryos-serving-firewall.service").read_text(encoding="utf-8")
        directives = [line.strip() for line in unit.splitlines() if line.strip() and not line.startswith("#")]
        # At boot the rule exists before any container publishes a port, and a failed rule keeps Docker down.
        self.assertIn("Before=docker.service", directives)
        self.assertIn("RequiredBy=docker.service", directives)
        for directive in directives:
            self.assertNotRegex(directive, r"^(After|Requires|PartOf|WantedBy)=.*docker")
        serving = (deployment / "deploy-serving.sh").read_text(encoding="utf-8")
        # Docker requires the unit, so restarting it would restart every container.
        self.assertNotRegex(serving, r"systemctl\s+(re)?start\s+memoryos-serving-firewall")
        applied = serving.index('/usr/local/sbin/memoryos-serving-firewall "$allowed" "${ports[@]}"')
        checked = serving.index("A published port is missing from MEMORYOS_SERVING_PORTS")
        self.assertLess(checked, applied, "a port the firewall would not filter stops the deployment first")
        self.assertLess(checked, serving.index("compose up"))
        self.assertLess(applied, serving.index("compose up"), "the rule is current before containers publish")
        # Images are pinned by digest; one already present is not fetched again from its registry.
        self.assertIn("compose pull --quiet --policy missing", serving)

    def test_the_embedding_service_is_pinned_private_filtered_and_keyed_from_a_file(self):
        # MEM-135: TEI serves Qwen3-Embedding-4B to the api and worker from the serving node.
        deployment = ROOT / "infrastructure/deployment"
        compose = (deployment / "compose.serving.yaml").read_text(encoding="utf-8")
        environment = (deployment / "serving.env.example").read_text(encoding="utf-8")
        serving = (deployment / "deploy-serving.sh").read_text(encoding="utf-8")
        services = compose.split("\nservices:\n", 1)[1].split("\nvolumes:\n", 1)[0]

        def block(name):
            return re.search(r"\n  %s:\n(.*?)(?=\n  [a-z-]+:\n|\Z)" % re.escape(name), "\n" + services, re.S).group(1)

        tei, download = block("tei"), block("tei-model-download")
        # Every image on the node is pinned by digest, the embedding server and its downloader included.
        for image in re.findall(r"image: \$\{[A-Z_]+:-([^}]+)\}", compose):
            self.assertRegex(image, r"@sha256:[0-9a-f]{64}$", image)
        self.assertIn("text-embeddings-inference:89-1.9.4@sha256:"
                      "1a284d9ca1adcc20b78c261d4d052c06057f0a3cb49a15c5d2c00930f710fce2", tei)
        # The model is one pinned revision downloaded once; TEI itself never reaches Hugging Face.
        self.assertIn("MODEL_REVISION: 5cf2132abc99cad020ac570b19d031efec650f2b", download)
        self.assertIn('restart: "no"', download)
        self.assertRegex(tei, r"tei-model-download:\n\s+condition: service_completed_successfully")
        self.assertIn('HF_HUB_OFFLINE: "1"', tei)
        self.assertIn("tei-models:/models:ro", tei)
        # The served name is what /v1/embeddings reports, which the embedding client checks against its generation.
        for flag in ("--max-client-batch-size 32", "--auto-truncate", "--port 8080", "--served-model-name Qwen/Qwen3-Embedding-4B"):
            self.assertIn(flag, tei)
        self.assertIn("memory: ${MEMORYOS_TEI_MEMORY_LIMIT:-6g}", tei)
        # Published on the private address only, on a port the firewall filters.
        published = re.findall(r"- (\$\{[^}]+\}):\$\{MEMORYOS_TEI_PORT:-(\d+)\}:8080", tei)
        self.assertEqual([("${MEMORYOS_SERVING_PRIVATE_ADDRESS:?the serving node private address}", "18090")], published)
        ports = re.search(r"(?m)^MEMORYOS_SERVING_PORTS=(.*)$", environment).group(1).split()
        for port in re.findall(r"_PORT:-(\d+)\}:", compose):
            self.assertIn(port, ports, "every published port is one the firewall filters")
        self.assertIn("MEMORYOS_TEI_PORT=18090", environment)
        # The key is a file on the node that reaches TEI as a variable, never as an argument ps shows.
        self.assertIn("/apps/memoryos-serving/secrets/tei/api-key.txt", compose)
        self.assertIn('API_KEY="$$(cat /run/secrets/tei_api_key)"', tei)
        self.assertNotIn("--api-key", compose)
        # The health check fails when the server stops refusing a request without the key.
        self.assertIn('/v1/embeddings)" = 401', tei)
        # A missing key file stops the rollout before anything starts, and only its path is printed.
        checked = serving.index("Missing Compose secret file: $file")
        self.assertLess(checked, serving.index("compose up"))
        self.assertLess(checked, serving.index('/usr/local/sbin/memoryos-serving-firewall "$allowed"'))
        # The exited one-shot download counts only when it succeeded; every other service must be healthy.
        self.assertIn('.Service == "tei-model-download" and .State == "exited" and .ExitCode == 0', serving)
        self.assertNotRegex(serving, r"cat [^\n]*secret")
        self.assertNotIn("set -x", serving)

    def test_one_release_from_two_transactions_is_not_a_mixed_runtime(self):
        # Staging, 2026-09-23: redeploying the running release recreated only the api; worker, web and
        # interpreter kept the earlier transaction's labels and every later deployment stopped here.
        rollout = SCRIPT.split("rollout() {", 1)[1].split("\n}\n", 1)[0]
        self.assertEqual(rollout.count("compose up -d"), rollout.count("--force-recreate"))
        program = SCRIPT.split("previous=$(docker inspect \"${previous_containers[@]}\" | jq --exit-status '", 1)[1]
        program = program.split("\n    ')", 1)[0]
        jq = shutil.which("jq")
        if jq is None:
            self.skipTest("jq is required to run the runtime check")

        def container(name, transaction, revision="c" * 40, health="healthy"):
            files = ",".join(f"/apps/memoryos/deployments/{transaction}/source/infrastructure/deployment/{file}"
                             for file in ("compose.base.yaml", "compose.production.yaml"))
            return {"Name": "/memoryos-" + name, "Image": "sha256:" + "0" * 64,
                    "State": {"Running": True, "Health": {"Status": health}},
                    "Config": {"Labels": {"org.opencontainers.image.revision": revision,
                                          "com.docker.compose.service": name,
                                          "com.docker.compose.project.config_files": files}}}

        def check(runtime):
            return subprocess.run([jq, "--exit-status", program],
                                  input=json.dumps(runtime), capture_output=True, text=True)

        two_transactions = [container("api", "c-2-1"), container("worker", "c-1-1"), container("web", "c-1-1")]
        self.assertEqual(0, check(two_transactions).returncode)
        # MEM-244: the Worker's replicas are one service, each captured, none a mixed runtime.
        replicas = two_transactions + [container("worker", "c-1-1")]
        self.assertEqual(0, check(replicas).returncode)
        mixed_release = [container("api", "c-2-1"), container("worker", "c-1-1", revision="d" * 40), container("web", "c-1-1")]
        self.assertIn("Unhealthy or mixed runtime", check(mixed_release).stderr)
        unhealthy = [container("api", "c-2-1"), container("worker", "c-2-1", health="starting"), container("web", "c-2-1")]
        self.assertIn("Unhealthy or mixed runtime", check(unhealthy).stderr)
        other_files = two_transactions[:2] + [container("web", "c-1-1")]
        other_files[2]["Config"]["Labels"]["com.docker.compose.project.config_files"] += ",/elsewhere/compose.yaml"
        self.assertIn("Unhealthy or mixed runtime", check(other_files).stderr)

    def test_missing_secret_files_stop_the_deployment_before_reservation(self):
        deploy = SCRIPT.split('if [[ "$mode" == deploy ]]', 1)[1].split('elif [[ "$mode" == rollback ]]', 1)[0]
        # Compose config accepts a missing secret file; rollout would fail after the reservation.
        self.assertIn("'.secrets // {} | .[].file // empty'", deploy)
        self.assertLess(deploy.index("'.secrets // {} | .[].file // empty'"), deploy.index('> "$state/pending"'))


@unittest.skipUnless(os.name == "posix" and all(shutil.which(tool) for tool in ("bash", "flock", "jq")),
                     "Deployment transactions require POSIX Bash, flock and jq")
class DeploymentContractTest(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.release = "a" * 40 + "-11-1"
        self.state = self.root / "deployments"
        self.tx = self.state / self.release
        self.tx.mkdir(parents=True)
        self.pending = self.state / "pending"
        self.pending.write_text(self.release + "\n")
        self.calls = self.root / "calls.jsonl"
        self.runtime = self.root / "runtime.json"
        self.schema = self.root / "schema"
        self.schema.write_text("1|123|t\n")
        (self.tx / "schema.before").write_bytes(self.schema.read_bytes())
        (self.tx / "database.dump").write_bytes(b"operator-owned-backup")
        self.backup = (self.tx / "database.dump").read_bytes()
        (self.tx / "writers-changing").touch()
        for target, sha in (("candidate", "a" * 40), ("previous", "b" * 40)):
            (self.tx / f"{target}.env").write_text("".join(
                f"MEMORYOS_{component.upper()}_IMAGE={target}-{component}\n"
                for component in ("api", "worker", "web")) + f"MEMORYOS_RELEASE={sha}\n")
            (self.tx / f"{target}.base.env").write_text("OPERATOR_CONFIGURATION=retained\n")
            (self.tx / f"{target}.compose").write_text(str(self.root / f"{target}.yaml") + "\n")
        deployment = self.tx / "source" / "infrastructure" / "deployment"
        deployment.mkdir(parents=True)
        (deployment / "prune-release-images.sh").write_text(PRUNE_SCRIPT)
        self.images = self.root / "images.txt"
        self.set_runtime()

        # Redirect only the installation root and privilege precondition in the
        # temporary script. All transaction/health/schema logic executes unchanged;
        # refusing an unfamiliar script prevents ever reaching /apps/memoryos.
        source = SCRIPT
        substitutions = {
            "root=/apps/memoryos": 'root="$MEMORYOS_TEST_ROOT"',
            "[[ $EUID == 0 ]]": '[[ -d "$MEMORYOS_TEST_ROOT" ]]',
        }
        for original, replacement in substitutions.items():
            if source.count(original) != 1:
                raise RuntimeError("Deployment sandbox precondition changed")
            source = source.replace(original, replacement, 1)
        self.script = self.root / "deploy.sh"
        self.script.write_text(source)
        binaries = self.root / "bin"
        binaries.mkdir()
        docker = binaries / "docker"
        docker.write_text(f"#!{sys.executable}\n" + '''import json
import os
from pathlib import Path
import sys

root = Path(os.environ["MEMORYOS_TEST_ROOT"])
args = sys.argv[1:]
with (root / "calls.jsonl").open("a") as output:
    output.write(json.dumps(args) + "\\n")
if args[:2] == ["image", "inspect"]:
    print(args[-1])
elif args[0] == "inspect":
    print(json.dumps([json.loads((root / "runtime.json").read_text())[args[1]]]))
elif args[:2] == ["exec", "memoryos-postgres"] and any("to_regclass" in arg for arg in args):
    # Whether Flyway has run here: a database with no recorded migration has no history table.
    print("t" if (root / "schema").read_text().strip() else "f")
elif args[:2] == ["exec", "memoryos-postgres"]:
    print((root / "schema").read_text(), end="")
elif args[0] == "compose" and "ps" in args:
    # Each service runs as one container named for it here; the Worker's replicas are found the same way.
    print("memoryos-" + args[-1])
elif args[0] == "compose":
    pass
elif args[:3] == ["ps", "--all", "--quiet"]:
    # No sandbox server is left over here (ADR 0033).
    pass
elif args[0] == "images":
    images = root / "images.txt"
    print(images.read_text() if images.exists() else "", end="")
elif args[:2] == ["image", "rm"]:
    pass
else:
    sys.exit("Unexpected Docker operation: " + repr(args))
''')
        docker.chmod(0o755)
        self.environment = {
            **{key: value for key, value in os.environ.items()
               if not key.startswith("MEMORYOS_SMOKE")},
            "PATH": str(binaries) + os.pathsep + os.environ["PATH"],
            "MEMORYOS_TEST_ROOT": str(self.root),
        }

    def set_runtime(self, target="candidate", unhealthy=None, wrong_revision=None):
        sha = ("a" if target == "candidate" else "b") * 40
        self.runtime.write_text(json.dumps({
            f"memoryos-{component}": {
                "Image": f"{target}-{component}",
                "State": {"Running": True, "Restarting": False,
                          "Health": {"Status": "unhealthy" if component == unhealthy else "healthy"}},
                "Config": {"Labels": {"org.opencontainers.image.revision":
                                      "c" * 40 if component == wrong_revision else sha}},
            } for component in ("api", "worker", "web")
        }))

    def operate(self, mode, environment="production"):
        return subprocess.run(["bash", str(self.script), mode, self.release, environment],
                              env=self.environment, capture_output=True, text=True, timeout=10)

    def test_an_unknown_environment_is_refused_before_any_runtime_call(self):
        # The retired staging environment is as unknown as a misspelling.
        for environment in ("prod", "staging"):
            with self.subTest(environment=environment):
                result = self.operate("finish", environment=environment)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("Unknown environment: " + environment, result.stderr)
                self.assertEqual(self.docker_calls(), [])
                self.assertEqual(self.pending.read_text().strip(), self.release)

    def test_an_unexpected_failure_names_its_line_and_command(self):
        # A failing Docker call is not one of the named assertions; the ERR trap still says where it stopped.
        self.set_runtime(unhealthy="web")
        result = self.operate("finish")
        self.assertNotEqual(result.returncode, 0)
        self.assertRegex(result.stderr, r"deploy\.sh: failed at line [0-9]+: ")
        self.assertTrue(self.pending.exists())

    def docker_calls(self):
        return [json.loads(line) for line in self.calls.read_text().splitlines()] if self.calls.exists() else []

    def test_healthy_finish_commits_without_business_accounts(self):
        result = self.operate("finish")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(self.pending.exists())
        self.assertEqual((self.state / "current.env").read_bytes(), (self.tx / "candidate.env").read_bytes())
        self.assertEqual((self.tx / "database.dump").read_bytes(), self.backup)

    def test_finish_removes_superseded_release_images_and_keeps_the_rest(self):
        self.images.write_text(
            "candidate-api ghcr.io/kl3init/memoryos-api\n"
            "older-api ghcr.io/kl3init/memoryos-api\n"
            "postgres-id postgres\n")
        result = self.operate("finish")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(self.pending.exists())
        removed = [call[-1] for call in self.docker_calls() if call[:2] == ["image", "rm"]]
        self.assertEqual(removed, ["older-api"])

    def test_a_failed_prune_leaves_the_release_accepted(self):
        (self.tx / "source" / "infrastructure" / "deployment" / "prune-release-images.sh").write_text("exit 3\n")
        result = self.operate("finish")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(self.pending.exists())
        self.assertEqual((self.state / "current.env").read_bytes(), (self.tx / "candidate.env").read_bytes())
        self.assertIn("superseded release images were not removed", result.stderr)

    def test_failed_application_verification_retains_reservation(self):
        for failure in ("health", "revision"):
            with self.subTest(failure=failure):
                self.set_runtime(unhealthy="worker" if failure == "health" else None,
                                 wrong_revision="web" if failure == "revision" else None)
                result = self.operate("finish")
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(self.pending.read_text().strip(), self.release)
                self.assertFalse((self.state / "current.env").exists())
                self.assertEqual((self.tx / "database.dump").read_bytes(), self.backup)

    def test_finish_cannot_clear_another_release_reservation(self):
        owner = "d" * 40 + "-22-1"
        self.pending.write_text(owner + "\n")
        result = self.operate("finish")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self.pending.read_text().strip(), owner)
        self.assertEqual(self.docker_calls(), [])

    def test_schema_drift_stops_writers_without_restoring_images_or_database(self):
        self.schema.write_text("1|123|t\n2|456|t\n")
        result = self.operate("rollback")
        self.assertNotEqual(result.returncode, 0)
        calls = self.docker_calls()
        # The Worker is stopped with its own longer timeout, so it can finish what it started (MEM-244).
        self.assertTrue(any("stop" in call and "worker" in call for call in calls))
        self.assertTrue(any("stop" in call and "api" in call for call in calls))
        self.assertFalse(any("up" in call or "pg_restore" in call for call in calls))
        self.assertEqual(self.pending.read_text().strip(), self.release)
        self.assertEqual((self.tx / "database.dump").read_bytes(), self.backup)

    def test_unchanged_schema_rollback_retains_reservation_until_healthy_finish(self):
        self.set_runtime(target="previous")
        result = self.operate("rollback")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.pending.read_text().strip(), self.release)
        self.assertFalse((self.state / "current.env").exists())
        self.assertTrue(any("up" in call for call in self.docker_calls()))
        result = self.operate("finish")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(self.pending.exists())
        self.assertEqual((self.state / "current.env").read_bytes(), (self.tx / "previous.env").read_bytes())
        self.assertFalse(any("pg_restore" in call for call in self.docker_calls()))
        self.assertEqual((self.tx / "database.dump").read_bytes(), self.backup)

    def test_a_finished_release_goes_back_after_its_migration_through_its_own_record(self):
        # The runbook's "Going back after a migration": once a migrated release was finished, a new
        # deployment of the older release cannot capture a runtime whose writers are stopped for the
        # restore ("No running api to capture"). The transaction's own record of the runtime it
        # replaced is what puts it back, after the operator reserves that transaction again.
        result = self.operate("finish")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(self.pending.exists())
        self.assertEqual((self.state / "current.env").read_bytes(), (self.tx / "candidate.env").read_bytes())
        migrated = "1|123|t\n2|456|t\n"
        self.schema.write_text(migrated)

        # Without a reservation nothing is touched.
        result = self.operate("rollback")
        self.assertEqual(result.returncode, 2, result.stderr)
        self.assertIn("No runtime mutation was reserved", result.stdout)
        calls = len(self.docker_calls())

        # Step 1: reserve the transaction that is the accepted runtime.
        self.pending.write_text(self.release + "\n")
        # Step 2: the writers stop and the changed history stops the rollback before any image is restored.
        result = self.operate("rollback")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Schema changed: writers stopped", result.stderr)
        step_two = self.docker_calls()[calls:]
        self.assertTrue(any("stop" in call and "worker" in call for call in step_two))
        self.assertTrue(any("stop" in call and "api" in call for call in step_two))
        self.assertFalse(any("up" in call for call in step_two))
        self.assertEqual(self.pending.read_text().strip(), self.release)

        # Steps 3-4 happen in PostgreSQL: the dump puts the history back to what was captured before.
        self.schema.write_bytes((self.tx / "schema.before").read_bytes())
        # Step 5: the previous runtime starts from its own Compose files and is recorded as accepted.
        self.set_runtime(target="previous")
        result = self.operate("rollback")
        self.assertEqual(result.returncode, 0, result.stderr)
        up = [call for call in self.docker_calls() if call[0] == "compose" and "up" in call]
        self.assertTrue(up)
        self.assertIn(str(self.root / "previous.yaml"), up[-1])
        result = self.operate("finish")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(self.pending.exists())
        self.assertEqual((self.state / "current.env").read_bytes(), (self.tx / "previous.env").read_bytes())
        self.assertEqual((self.tx / "result").read_text().split(), [self.release, "previous"])
        self.assertFalse(any("pg_restore" in arg for call in self.docker_calls() for arg in call))


class VerifiedTreeReuseTest(unittest.TestCase):
    TEST_JOBS = {"infrastructure", "frontend-check", "frontend"}
    MAIN_JOBS = {"backend-images", "keycloak-image", "frontend-image", "frontend-preview", "interpreter", "landing"}
    ALWAYS = {"changes", "secrets", "migrations"}
    AREAS = ("infrastructure", "backend", "backend_images", "keycloak_image",
             "web", "frontend_image", "interpreter", "landing")

    def gate(self, event, outputs, successful, **overrides):
        if shutil.which("jq") is None:
            self.skipTest("jq is required to run the gate")
        job = CI_WORKFLOW.split("  gate:\n", 1)[1].split("\n  publish:\n", 1)[0]
        step = job.split("        run: |\n", 1)[1].split("\n\n", 1)[0]
        results = {
            name: {"result": overrides.get(name, "success" if name in successful or name in self.ALWAYS else "skipped")}
            for name in self.TEST_JOBS | self.MAIN_JOBS | self.ALWAYS | {"backend"}
        }
        results["changes"]["outputs"] = outputs
        run = subprocess.run(
            ["bash", "-e", "-o", "pipefail", "-c", step],
            env={**os.environ, "EVENT_NAME": event, "RESULTS": json.dumps(results)},
            capture_output=True, text=True,
        )
        self.assertIn(run.returncode, (0, 1), run.stderr)
        return run.returncode

    def test_a_verified_main_tree_skips_reused_tests_but_requires_images_and_production_browser(self):
        every = dict.fromkeys(self.AREAS, "true")
        self.assertEqual(0, self.gate("push", every, self.MAIN_JOBS | self.TEST_JOBS | {"backend"}))
        verified = {**every, "backend_verified": "true", "web_verified": "true", "interpreter_verified": "true"}
        required = self.MAIN_JOBS | {"backend"}
        self.assertEqual(0, self.gate("push", verified, required))
        for job, result in (("backend", "skipped"), ("backend", "failure"),
                            ("backend-images", "skipped"), ("keycloak-image", "failure"),
                            ("frontend-preview", "skipped"), ("interpreter", "skipped"),
                            ("migrations", "failure")):
            with self.subTest(job=job, result=result):
                self.assertEqual(1, self.gate("push", verified, required, **{job: result}))

    def test_a_filtered_pr_requires_success_for_selected_jobs_and_skips_for_the_rest(self):
        docs_only = dict.fromkeys(self.AREAS, "false")
        self.assertEqual(0, self.gate("pull_request", docs_only, set()))
        outputs = {**docs_only, "infrastructure": "true", "backend": "true"}
        selected = {"infrastructure", "backend"}
        self.assertEqual(0, self.gate("pull_request", outputs, selected))
        for job, result in (("backend", "failure"), ("backend", "skipped"),
                            ("backend-images", "success"), ("backend-images", "failure"),
                            ("keycloak-image", "cancelled"), ("changes", "failure")):
            with self.subTest(job=job, result=result):
                self.assertEqual(1, self.gate("pull_request", outputs, selected, **{job: result}))

    def test_backend_shards_extend_pr_coverage_even_when_main_reuses_it(self):
        if shutil.which("jq") is None:
            self.skipTest("jq is required to select backend shards")
        selector = CI_WORKFLOW.split("      - name: Select backend test shards\n", 1)[1]
        step = selector.split("        run: |\n", 1)[1].split("\n\n", 1)[0]

        def legs(event, verified):
            with tempfile.TemporaryDirectory() as directory:
                output = Path(directory) / "outputs"
                subprocess.run(
                    ["bash", "-e", "-o", "pipefail", "-c", step],
                    env={**os.environ, "EVENT_NAME": event, "BACKEND_VERIFIED": verified, "GITHUB_OUTPUT": str(output)},
                    check=True,
                )
                names = json.loads(output.read_text().removeprefix("legs="))
                self.assertEqual(len(names), len(set(names)))
                return set(names)

        pr = legs("pull_request", "")
        self.assertIn("core-architecture", pr)
        self.assertIn("api-contracts", pr)
        extra = {"core-main", "api-main"}
        self.assertTrue(pr.isdisjoint(extra))
        self.assertEqual(extra, legs("push", "true"))
        self.assertEqual(pr | extra, legs("push", "false"))
        self.assertEqual(pr | extra, legs("workflow_dispatch", ""))

    def test_only_a_successful_same_repository_pull_request_run_of_this_commit_is_trusted(self):
        changes = CI_WORKFLOW.split("  changes:\n", 1)[1].split("\n  infrastructure:\n", 1)[0]
        lookup = changes.split("- name: Reuse the verification of an identical pull request tree", 1)[1]
        self.assertIn("if: ${{ github.event_name == 'push' && github.ref == 'refs/heads/main' }}", lookup)
        for guard in ('.path == ".github/workflows/ci.yml"', '.event == "pull_request"', '.conclusion == "success"',
                      ".head_repository.full_name == $repo", "select(.head.repo.full_name == $repo)",
                      "$heads | index($sha) != null", "select(.expired | not)"):
            self.assertIn(guard, lookup)
        # A failed lookup must fall back to every test rather than fail the main push.
        self.assertIn("set -uo pipefail", lookup)
        self.assertNotIn("set -euo pipefail", lookup)
        gate = CI_WORKFLOW.split("  gate:\n", 1)[1].split("\n  publish:\n", 1)[0]
        upload = gate.split("- name: Record the areas this pull request verified", 1)[1]
        self.assertIn("github.event.pull_request.head.repo.full_name == github.repository", upload)
        self.assertIn("name: ci-verified-${{ needs.changes.outputs.tree }}", upload)


if __name__ == "__main__":
    unittest.main()
