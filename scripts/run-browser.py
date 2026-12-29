"""Run a browser script with Playwright, without modifying system Python."""
from importlib.metadata import PackageNotFoundError, version
import os
from pathlib import Path
import subprocess
import sys


def main():
    if sys.version_info < (3, 9):
        sys.exit("Browser checks require Python 3.9 or newer with venv and pip.")
    # Apple's bundled Python can be 3.9. Newer Playwright releases require 3.10.
    required = "1.60.0" if sys.version_info[:2] == (3, 9) else "1.62.0"
    python = sys.executable
    try:
        installed = version("playwright")
    except PackageNotFoundError:
        installed = None

    if installed != required:
        root = Path(__file__).resolve().parents[1]
        cache = root / "node_modules" / ".cache"
        env = cache / f"playwright-{required}-py{sys.version_info.major}.{sys.version_info.minor}"
        python = env / "bin" / "python"
        try:
            if not python.is_file():
                subprocess.run([sys.executable, "-m", "venv", env], check=True)
            probe = subprocess.run(
                [python, "-c", "import playwright.sync_api"], capture_output=True
            )
            if probe.returncode:
                print("Installing Playwright in the project cache…", flush=True)
                subprocess.run(
                    [python, "-m", "pip", "install", "--disable-pip-version-check",
                     f"playwright=={required}"], check=True
                )
        except (OSError, subprocess.CalledProcessError):
            sys.exit("Could not prepare Playwright. Check Python venv/pip and access to PyPI, then retry.")

    os.execv(str(python), [str(python), "-B", *sys.argv[1:]])


if __name__ == "__main__":
    main()
