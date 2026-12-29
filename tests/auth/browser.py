"""Share browser discovery between headed trials and headless checks."""
from pathlib import Path
from shutil import which
import subprocess
import sys


def system_chromium():
    for name in ("chromium", "chromium-browser", "google-chrome"):
        executable = which(name)
        if executable:
            return executable

    if sys.platform == "darwin":
        for directory in (Path("/Applications"), Path.home() / "Applications"):
            chrome = directory / "Google Chrome.app/Contents/MacOS/Google Chrome"
            if chrome.is_file():
                return str(chrome)
    return None


def launch(playwright, *, headless=True):
    chrome = playwright.chromium
    system = system_chromium()
    if system:
        return chrome.launch(executable_path=system, headless=headless)

    # Use the full browser for both the setup and participant windows.
    if not Path(chrome.executable_path).is_file():
        print("Downloading Chromium for Playwright…", flush=True)
        result = subprocess.run(
            [sys.executable, "-m", "playwright", "install", "--no-shell", "chromium"]
        )
        if result.returncode:
            raise RuntimeError(
                "Chromium download failed. Check your connection or install Google Chrome and retry."
            )
    return chrome.launch(channel="chromium", headless=headless)
