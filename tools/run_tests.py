#!/usr/bin/env python3
"""Developer test runner: starts the app server, runs the unit tests and the e2e checks, then stops the server.

Needs: pip install playwright (and Chrome or Chromium).
    python tools/run_tests.py [unit|e2e|all] [--port N]
Unit tests run headless in tests.html. The e2e checks run tools/e2e_check.py.
"all" first runs the Python unit tests in tools/test_run.py (no browser needed).
Set CHROME=/path/to/chrome to use a given browser. The default port is 8765.
Exit code 0 means every test passed.
"""
import argparse
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_PORT = 8765
SERVER_WAIT_S = 15
PW_CHROMIUM = "/opt/pw-browsers/chromium"


def find_browser():
    """Return the browser path to use, or None for Playwright's default."""
    chrome = os.environ.get("CHROME")
    if chrome:
        return chrome
    if os.path.exists(PW_CHROMIUM):
        return PW_CHROMIUM
    return None


def start_server(port):
    """Start run.py without a window or heartbeat timeout."""
    cmd = [sys.executable, os.path.join(ROOT, "run.py"), "--no-browser", "--no-timeout", "--port", str(port)]
    return subprocess.Popen(cmd, cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def wait_for_server(proc, port):
    """Poll the app URL until it answers. Return False if it does not answer in time."""
    url = "http://127.0.0.1:%d/index.html" % port
    deadline = time.monotonic() + SERVER_WAIT_S
    while time.monotonic() < deadline:
        if proc.poll() is not None:
            return False
        try:
            with urllib.request.urlopen(url, timeout=2) as r:
                if r.status == 200:
                    return True
        except (urllib.error.URLError, OSError):
            pass
        time.sleep(0.2)
    return False


def stop_server(proc):
    """Stop the server process. Kill it if it does not stop in time."""
    if proc is None or proc.poll() is not None:
        return
    proc.terminate()
    try:
        proc.wait(timeout=5)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait()


def run_py_tests():
    """Run tools/test_run.py (Python unit tests for run.py). Return True if all passed."""
    cmd = [sys.executable, os.path.join(ROOT, "tools", "test_run.py")]
    r = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True)
    print("PY: test_run.py " + ("passed" if r.returncode == 0 else "FAILED"))
    if r.returncode != 0:
        print(r.stdout + r.stderr)
    return r.returncode == 0


def run_unit(port, browser):
    """Run the unit tests in tests.html. Return True if all passed."""
    from playwright.sync_api import sync_playwright

    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=browser)
        try:
            pg = b.new_page()
            errs = []
            pg.on("pageerror", lambda e: errs.append(str(e)))
            pg.goto("http://127.0.0.1:%d/tests.html" % port)
            try:
                pg.wait_for_function("window.testResults", timeout=60000)
            except Exception:
                print("UNIT: no results", errs)
                return False
            r = pg.evaluate("window.testResults")
            for x in r["results"]:
                if not x["ok"]:
                    print("FAIL", x["name"], x.get("msg", ""))
            passed = r["total"] - r["failed"]
            print("UNIT: %d/%d passed" % (passed, r["total"]))
            return r["failed"] == 0
        finally:
            b.close()


def run_e2e(port, browser):
    """Run tools/e2e_check.py and stream its output. Return True if it passed."""
    env = dict(os.environ)
    if browser:
        env["CHROME"] = browser
    cmd = [sys.executable, os.path.join(ROOT, "tools", "e2e_check.py"), "http://127.0.0.1:%d/" % port]
    proc = subprocess.Popen(cmd, cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    try:
        for line in proc.stdout:
            print(line, end="", flush=True)
    finally:
        proc.wait()
    return proc.returncode == 0


def main():
    ap = argparse.ArgumentParser(description="Run the unit tests and e2e checks.")
    ap.add_argument("which", nargs="?", choices=("unit", "e2e", "all"), default="all")
    ap.add_argument("--port", type=int, default=DEFAULT_PORT, help="server port (default %d)" % DEFAULT_PORT)
    args = ap.parse_args()

    try:
        import playwright  # noqa: F401
    except ImportError:
        print("playwright is missing. Run: pip install playwright")
        return 1

    browser = find_browser()
    ok = True
    server = None
    try:
        server = start_server(args.port)
        if not wait_for_server(server, args.port):
            print("server did not answer on port %d" % args.port)
            return 1
        if args.which == "all":
            ok = run_py_tests() and ok
        if args.which in ("unit", "all"):
            ok = run_unit(args.port, browser) and ok
        if args.which in ("e2e", "all"):
            ok = run_e2e(args.port, browser) and ok
    except KeyboardInterrupt:
        print("interrupted")
        return 130
    finally:
        stop_server(server)
    print("ALL PASSED" if ok else "SOME TESTS FAILED")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
