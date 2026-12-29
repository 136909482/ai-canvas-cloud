"""Isolated on-disk tests for the release worker, without server credentials."""
import os
import shutil
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "infra/deploy/single-host"))
import release_manager as manager


@unittest.skipUnless(os.name == "posix", "Atomic release switching requires a Linux host")
class ReleaseTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.state = self.root / "secrets/update-state"
        self.state.mkdir(parents=True)
        self.sites = self.root / "releases"
        paths = patch.multiple(manager, ROOT=self.root, STATE=self.state, RELEASES=self.sites)
        paths.start()
        self.addCleanup(paths.stop)
        self.old = self.release("a")
        manager.activate(self.old)
        self.new = self.release("b")
        manager.save(self.state / "installed.json", {
            "current": self.old, "previous": None, "backendImage": "backend"
        })

    def release(self, tag):
        for site in manager.SITES:
            source = self.root / (tag + site)
            (source / "assets").mkdir(parents=True)
            files = {}
            for name in ["index.html", "assets/" + tag + ".js"]:
                (source / name).write_bytes(tag.encode())
                files[name] = manager.sha(tag.encode())
            manager.stage_site(site, source, files, tag * 64)
        return {"protocol": 1, "digest": "sha256:" + tag * 64,
                "modules": {"backend": "c" * 64, "database": "d" * 64,
                            "web": tag * 64, "admin-web": tag * 64}}

    def expect_site(self, tag):
        for site in manager.SITES:
            self.assertEqual((self.sites / site / "current/index.html").read_text(), tag)

    def test_static_and_rollback(self):
        with patch.object(manager, "prepare", return_value=self.new), \
                patch.object(manager, "running_backend", return_value=True), \
                patch.object(manager, "verify_live"), patch.object(manager, "warm"), \
                patch.object(manager.subprocess, "run") as full:
            manager.deploy("update", "candidate", self.new["digest"])
            self.expect_site("b")
            self.assertTrue((self.sites / "web/assets/a.js").exists())
            with patch.dict(os.environ, TARGET_DIGEST=self.new["digest"]):
                manager.deploy("rollback", "", "")
            self.expect_site("a")
            full.assert_not_called()

    def test_interruption_and_failed_health(self):
        manager.activate(self.new)
        manager.save(self.root / "secrets/pending-release.json", {"mode": "static"})
        with patch.object(manager, "prepare", return_value=self.new), \
                patch.object(manager, "running_backend", return_value=True), \
                patch.object(manager, "verify_live", side_effect=[None, RuntimeError(), None]):
            with self.assertRaises(RuntimeError):
                manager.deploy("update", "candidate", self.new["digest"])
        self.expect_site("a")

    def test_invalid_assets_and_changed_backend(self):
        with self.assertRaises(ValueError):
            manager.verify_site(self.sites / "web/versions" / ("a" * 64), {})
        self.new["modules"]["backend"] = "e" * 64
        self.assertFalse(manager.compatible(self.old, self.new))
        self.expect_site("a")

    def test_failed_download_or_disk_write_keeps_active_release(self):
        for error in (TimeoutError(), OSError(28, "No space left on device")):
            with patch.object(manager, "prepare", side_effect=error), self.assertRaises(OSError):
                manager.deploy("update", "candidate", self.new["digest"])
            self.expect_site("a")
            self.assertFalse((self.root / "secrets/pending-release.json").exists())

    def test_failed_migration_forces_full_retry(self):
        self.new["modules"]["database"] = "e" * 64
        with patch.object(manager, "prepare", return_value=self.new), \
                patch.object(manager, "verify_live"), patch.object(manager, "warm"), \
                patch.object(manager.subprocess, "run", side_effect=[RuntimeError(), None]) as full:
            with self.assertRaises(RuntimeError):
                manager.deploy("update", "candidate", self.new["digest"])
            self.expect_site("a")
            pending = self.root / "secrets/pending-release.json"
            self.assertEqual(manager.read(pending)["mode"], "full")
            manager.deploy("update", "candidate", self.new["digest"])
            self.assertEqual(full.call_count, 2)
            self.assertFalse(pending.exists())
            self.assertIsNone(manager.read(self.state / "installed.json")["previous"])
            self.expect_site("b")

    def test_duplicate_request_is_idempotent(self):
        with patch.dict(os.environ, REQUEST_ID="same-request"), \
                patch.object(manager, "prepare", return_value=self.new) as prepare, \
                patch.object(manager, "running_backend", return_value=True), \
                patch.object(manager, "verify_live"), patch.object(manager, "warm"):
            manager.deploy("update", "candidate", self.new["digest"])
            manager.deploy("update", "candidate", self.new["digest"])
            prepare.assert_called_once()
            self.expect_site("b")

    def test_seed_legacy_preserves_open_page_assets(self):
        self.assertIsNone(manager.seed_legacy())
        (self.root / "secrets/release-state.env").touch()

        def copy_old_site(*args):
            destination = args[-1]
            original = self.sites / destination.name / "versions" / ("a" * 64)
            shutil.copytree(original, destination)
            (destination / "assets/legacy.js").write_bytes(b"legacy")

        with patch.object(manager, "capture", side_effect=["public-id", "admin-id"]), \
                patch.object(manager, "run", side_effect=copy_old_site):
            imported = manager.seed_legacy()
        manager.activate(imported)
        self.expect_site("a")
        manager.activate(self.new)
        self.expect_site("b")
        for name in manager.SITES:
            self.assertEqual((self.sites / name / "assets/legacy.js").read_bytes(), b"legacy")

    def test_inspect_checks_retained_assets(self):
        self.old.update(commit="abc", migration="0058")
        manager.save(self.state / "installed.json", {"current": self.old, "backendImage": "backend"})
        with patch.object(manager, "running_backend", return_value=True), \
                patch.object(manager, "verify_live"), patch("builtins.print"):
            manager.inspect_installation()
            (self.sites / "web/assets/a.js").unlink()
            with self.assertRaises(FileNotFoundError):
                manager.inspect_installation()

    def test_retention_and_history(self):
        for tag in "cdef":
            self.release(tag)
        manager.cleanup({"current": self.old, "previous": self.new})
        self.expect_site("a")
        self.assertTrue((self.sites / "web/versions" / ("b" * 64)).exists())
        self.assertTrue((self.sites / "web/assets/c.js").exists())
        for index in range(32):
            with patch.dict(os.environ, REQUEST_ID=str(index), TARGET_DIGEST=self.new["digest"]):
                manager.record("update", "failed", "2026-01-01T10:00:00Z", "2026-01-01T10:00:01Z")
        history = manager.read(self.state / "history.json")
        self.assertEqual(len(history), 30)
        self.assertEqual(history[0]["requestId"], "31")


if __name__ == "__main__":
    unittest.main()
