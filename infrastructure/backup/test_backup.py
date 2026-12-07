"""Off-host backup: what goes into an archive, and what a target keeps.

Until this existed, production had no backup at all: a dump script nobody scheduled, an empty
backups directory, and the pre-migration dumps the deployment writes onto the same disk.
"""

import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest


HERE = Path(__file__).resolve().parent
BACKUP = (HERE / "backup.sh").read_text(encoding="utf-8")
# What the script runs, without the comments that explain it.
COMMANDS = "\n".join(line for line in BACKUP.splitlines() if not line.lstrip().startswith("#"))
LINUX = sys.platform != "win32" and shutil.which("bash") is not None
LINUX_BACKUP_TOOLS = LINUX and shutil.which("flock") is not None


class ArchiveContentsTest(unittest.TestCase):
    def test_the_database_dump_is_the_one_that_proves_itself(self):
        # backup-databases.sh runs pg_restore --list on every dump and checks a manifest; a second
        # dump routine here would be one that does not.
        self.assertIn("backup-databases.sh", BACKUP)
        self.assertNotIn("pg_dump ", COMMANDS)

    def test_the_encryption_keys_travel_with_the_database(self):
        # A database restored without the credential encryption keys holds rows nobody can decrypt.
        self.assertIn('"${root#/}/secrets"', BACKUP)
        self.assertIn('"${environment_file#/}"', BACKUP)

    def test_what_can_be_rebuilt_is_left_out(self):
        self.assertNotIn("opensearch-data", COMMANDS)
        self.assertNotIn("redis-data", COMMANDS)

    def test_nothing_leaves_the_host_unencrypted(self):
        seal = BACKUP.index("age --encrypt")
        send = BACKUP.index("rsync ")
        self.assertLess(seal, send)
        self.assertIn('"$archive" "$archive.sha256" "$remote:"', BACKUP)

    def test_the_host_verifies_the_target_it_sends_to(self):
        self.assertIn("StrictHostKeyChecking=yes", BACKUP)
        self.assertIn("BatchMode=yes", BACKUP)

    def test_success_is_recorded_only_at_the_end(self):
        self.assertGreater(BACKUP.index("last-success"), BACKUP.index("sent to $remote"))

    def test_example_names_no_retired_remote_and_script_allows_local_only(self):
        example = (HERE / "backup.conf.example").read_text(encoding="utf-8")
        self.assertNotIn("172.24.244.79", example)
        self.assertIn('BACKUP_REMOTES=""', example)
        self.assertIn(': "${BACKUP_REMOTES:=}"', BACKUP)


@unittest.skipUnless(LINUX, "executes the retention script")
class RetentionTest(unittest.TestCase):
    def setUp(self):
        self.directory = Path(tempfile.mkdtemp())

    def tearDown(self):
        shutil.rmtree(self.directory, ignore_errors=True)

    def archives(self, stamps):
        for stamp in stamps:
            (self.directory / ("memoryos-production-%s.tar.zst.age" % stamp)).write_text("x")
            (self.directory / ("memoryos-production-%s.tar.zst.age.sha256" % stamp)).write_text("x")

    def prune(self, *arguments):
        return subprocess.run(["bash", str(HERE / "prune-backups.sh"), str(self.directory), *arguments],
                              capture_output=True, text=True, check=True).stdout

    def left(self):
        return sorted(path.name.split("-", 2)[2][:16] for path in self.directory.glob("*.age"))

    def test_keeps_the_newest_fourteen_and_one_per_month_for_six_months(self):
        # One archive a night for about nine months.
        stamps = []
        for month in range(1, 10):
            for day in range(1, 29):
                stamps.append("2026%02d%02dT021000Z" % (month, day))
        self.archives(stamps)
        self.prune()
        left = self.left()
        newest = sorted(stamps)[-14:]
        for stamp in newest:
            self.assertIn(stamp, left)
        # The first archive of the six most recent months survives; older months are gone.
        for month in range(4, 10):
            self.assertIn("2026%02d01T021000Z" % month, left)
        for month in range(1, 4):
            self.assertNotIn("2026%02d01T021000Z" % month, left)
        self.assertEqual(len(left), len(set(newest) | {"2026%02d01T021000Z" % m for m in range(4, 10)}))

    def test_a_checksum_goes_with_its_archive(self):
        self.archives(["202601%02dT021000Z" % day for day in range(1, 29)])
        self.prune()
        self.assertEqual(len(list(self.directory.glob("*.age"))),
                         len(list(self.directory.glob("*.sha256"))))

    def test_a_dry_run_removes_nothing(self):
        self.archives(["202601%02dT021000Z" % day for day in range(1, 29)])
        output = self.prune("--dry-run")
        self.assertIn("would remove", output)
        self.assertEqual(len(list(self.directory.glob("*.age"))), 28)

    def test_an_empty_target_is_not_an_error(self):
        self.assertIn("No archives", self.prune())


@unittest.skipUnless(LINUX_BACKUP_TOOLS, "executes backup.sh with GNU tools")
class MinioVolumeTest(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp())
        (self.root / "secrets").mkdir()
        (self.root / "tools").mkdir()
        self.minio_dir = self.root / "minio-data"
        self.minio_dir.mkdir()

        self.config = self.root / "backup.conf"
        self.config.write_text(
            'BACKUP_RECIPIENT="age1testrecipient"\n'
            'BACKUP_REMOTES=""\n'
            f'PROXY_ROOT="{self.root / "proxy"}"\n',
            encoding="utf-8",
        )

        # Relax only the root-user precondition in the temporary copy so backup.sh runs unprivileged.
        source = (HERE / "backup.sh").read_text(encoding="utf-8")
        precondition = "[[ $EUID == 0 ]]"
        if source.count(precondition) != 1:
            raise RuntimeError("Backup root precondition changed")
        self.script = self.root / "backup.sh"
        self.script.write_text(
            source.replace(precondition, '[[ -d "$MEMORYOS_ROOT" ]]', 1),
            encoding="utf-8",
        )

        binaries = self.root / "bin"
        binaries.mkdir()
        docker = binaries / "docker"
        docker.write_text(
            f"#!{sys.executable}\n"
            + """import json, os, sys
from pathlib import Path
root = Path(os.environ["BACKUP_TEST_ROOT"])
args = sys.argv[1:]
with (root / "docker-calls.jsonl").open("a", encoding="utf-8") as calls:
    calls.write(json.dumps(args) + "\\n")
if args[:2] == ["volume", "inspect"]:
    print(root / "minio-data")
elif args[:1] == ["inspect"]:
    print("postgres:18")
elif args[:1] == ["run"]:
    pass
else:
    sys.exit("unexpected docker call " + repr(args))
""",
            encoding="utf-8",
        )
        docker.chmod(0o755)

        zstd = binaries / "zstd"
        zstd.write_text("#!/bin/sh\ncat\n", encoding="utf-8")
        zstd.chmod(0o755)

        age = binaries / "age"
        age.write_text(
            f"#!{sys.executable}\n"
            + """import sys
out = sys.argv[sys.argv.index("--output") + 1]
with open(out, "wb") as handle:
    handle.write(sys.stdin.buffer.read())
""",
            encoding="utf-8",
        )
        age.chmod(0o755)

        self.base_env = {
            k: v for k, v in os.environ.items() if k != "MEMORYOS_MINIO_VOLUME"
        }
        self.base_env.update({
            "PATH": str(binaries) + os.pathsep + os.environ["PATH"],
            "BACKUP_TEST_ROOT": str(self.root),
            "MEMORYOS_ROOT": str(self.root),
            "MEMORYOS_BACKUP_CONFIG": str(self.config),
            "MEMORYOS_BACKUP_TOOLS": str(self.root / "tools"),
        })

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def run_backup(self, env_file_text, extra_env=None):
        (self.root / ".env.production").write_text(env_file_text, encoding="utf-8")
        calls_file = self.root / "docker-calls.jsonl"
        if calls_file.exists():
            calls_file.unlink()
        env = dict(self.base_env)
        if extra_env:
            env.update(extra_env)
        result = subprocess.run(
            ["bash", str(self.script), "production"],
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(result.returncode, 0, msg=result.stderr)
        calls = [
            json.loads(line)
            for line in calls_file.read_text(encoding="utf-8").splitlines()
        ]
        return [args[-1] for args in calls if args[:2] == ["volume", "inspect"]]

    def test_reads_minio_volume_from_environment_file(self):
        volumes = self.run_backup(
            "MEMORYOS_POSTGRES_ADMIN_PASSWORD=test-pw\n"
            "MEMORYOS_MINIO_VOLUME=memoryos-minio-data-custom\n"
        )
        self.assertEqual(volumes, ["memoryos-minio-data-custom"])

    def test_process_environment_overrides_environment_file_minio_volume(self):
        volumes = self.run_backup(
            "MEMORYOS_POSTGRES_ADMIN_PASSWORD=test-pw\n"
            "MEMORYOS_MINIO_VOLUME=memoryos-minio-data-from-file\n",
            extra_env={"MEMORYOS_MINIO_VOLUME": "memoryos-minio-data-from-env"},
        )
        self.assertEqual(volumes, ["memoryos-minio-data-from-env"])

    def test_defaults_minio_volume_when_unset_everywhere(self):
        volumes = self.run_backup("MEMORYOS_POSTGRES_ADMIN_PASSWORD=test-pw\n")
        self.assertEqual(volumes, ["memoryos-minio-data"])


if __name__ == "__main__":
    unittest.main()
