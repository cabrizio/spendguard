"""Exercise trial setup without a real desktop or any downloads."""
from importlib.metadata import PackageNotFoundError
from pathlib import Path
import runpy
import sys
import unittest
from unittest.mock import Mock, patch

from browser import launch


class RunnerTest(unittest.TestCase):
    @patch("importlib.metadata.version", side_effect=PackageNotFoundError)
    @patch("os.execv")
    @patch("subprocess.run")
    def test_missing_playwright_installs_locally_and_forwards_check(self, run, execute, _version):
        root = Path(__file__).resolve().parents[2]
        args = ["tests/auth/usability.py", "--check"]
        run.return_value.returncode = 1  # The import probe fails in a new venv.
        with patch.object(sys, "argv", ["runner", *args]), patch.object(Path, "is_file", return_value=False):
            with patch("builtins.print"):
                runpy.run_path(str(root / "scripts/run-browser.py"), run_name="__main__")

        create, probe, install = [call.args[0] for call in run.call_args_list]
        self.assertEqual(create[:3], [sys.executable, "-m", "venv"])
        self.assertEqual(create[3].parent, root / "node_modules" / ".cache")
        python = create[3] / "bin" / "python"
        self.assertEqual(probe[0], python)
        self.assertEqual(install[:4], [python, "-m", "pip", "install"])
        self.assertTrue(install[-1].startswith("playwright=="))
        execute.assert_called_once_with(str(python), [str(python), "-B", *args])


class BrowserTest(unittest.TestCase):
    def setUp(self):
        self.playwright = Mock()
        self.chrome = self.playwright.chromium
        self.chrome.executable_path = "/cache/chromium"

    @patch("browser.subprocess.run", side_effect=AssertionError("Unexpected download"))
    @patch("browser.which", return_value=None)
    @patch("browser.sys.platform", "darwin")
    def test_mac_chrome_can_open_a_participant_window(self, _which, _run):
        for folder in (Path("/Applications"), Path.home() / "Applications"):
            path = folder / "Google Chrome.app/Contents/MacOS/Google Chrome"
            with self.subTest(path=path), patch.object(Path, "is_file", lambda p: p == path):
                launch(self.playwright, headless=False)
                self.chrome.launch.assert_called_once_with(executable_path=str(path), headless=False)
                self.chrome.launch.reset_mock()

    @patch("builtins.print")
    @patch("browser.system_chromium", return_value=None)
    @patch("browser.subprocess.run")
    def test_managed_browser_downloaded_once_for_both_modes(self, run, _system, _print):
        run.return_value.returncode = 0
        with patch.object(Path, "is_file", side_effect=[False, True]):
            launch(self.playwright)
            self.chrome.launch.assert_called_once_with(channel="chromium", headless=True)
            launch(self.playwright, headless=False)
            self.chrome.launch.assert_called_with(channel="chromium", headless=False)
        run.assert_called_once_with(
            [sys.executable, "-m", "playwright", "install", "--no-shell", "chromium"]
        )
