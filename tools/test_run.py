#!/usr/bin/env python3
"""Unit tests for run.py's git lookup (find_git). Standard library only.

    python3 tools/test_run.py
"""
import importlib.util
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location("run_app", ROOT / "run.py")
run = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(run)


def make_desktop_git(base, version):
    """Create base/GitHubDesktop/app-<version>/resources/app/git/cmd/git.exe."""
    exe = Path(base) / "GitHubDesktop" / ("app-" + version) / "resources" / "app" / "git" / "cmd" / "git.exe"
    exe.parent.mkdir(parents=True)
    exe.write_text("fake")
    return exe


class FindGitTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = self.tmp.name
        run._GIT_CACHE.clear()
        # No git on PATH unless a test says so.
        self.which = mock.patch.object(run.shutil, "which", return_value=None)
        self.which.start()

    def tearDown(self):
        self.which.stop()
        run._GIT_CACHE.clear()
        self.tmp.cleanup()

    def test_newest_version_wins_numerically(self):
        make_desktop_git(self.base, "3.9.2")
        make_desktop_git(self.base, "3.10.0")
        make_desktop_git(self.base, "2.0.0")
        got = run.find_git(localappdata=self.base)
        self.assertIsNotNone(got)
        self.assertIn(os.path.join("app-3.10.0", "resources"), got)

    def test_ignores_non_version_folders(self):
        make_desktop_git(self.base, "foo")
        self.assertIsNone(run.find_git(localappdata=self.base))
        make_desktop_git(self.base, "1.2.0")
        self.assertIn("app-1.2.0", run.find_git(localappdata=self.base))

    def test_path_git_wins(self):
        make_desktop_git(self.base, "3.10.0")
        with mock.patch.object(run.shutil, "which", return_value="/usr/bin/git"):
            self.assertEqual(run.find_git(localappdata=self.base), "/usr/bin/git")

    def test_none_when_nothing_exists(self):
        self.assertIsNone(run.find_git(localappdata=self.base))
        self.assertIsNone(run.find_git(localappdata=os.path.join(self.base, "missing")))

    def test_missing_exe_is_skipped(self):
        d = Path(self.base) / "GitHubDesktop" / "app-4.0.0"
        d.mkdir(parents=True)  # folder without git.exe
        make_desktop_git(self.base, "3.0.0")
        self.assertIn("app-3.0.0", run.find_git(localappdata=self.base))

    def test_found_path_is_cached(self):
        make_desktop_git(self.base, "3.0.0")
        with mock.patch.dict(os.environ, {"LOCALAPPDATA": self.base}):
            first = run.find_git()
            self.assertIsNotNone(first)
            shutil.rmtree(Path(self.base) / "GitHubDesktop")
            self.assertEqual(run.find_git(), first)


if __name__ == "__main__":
    unittest.main(verbosity=2)
