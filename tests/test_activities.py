import functools
import http.server
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import threading
import unittest


ROOT = Path(__file__).resolve().parent.parent
CHROME = os.environ.get("CHROME_BIN") or shutil.which("google-chrome") or shutil.which("chromium")
if not CHROME and Path("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome").exists():
    CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, "": "text/javascript"}

    def do_GET(self):
        if self.path in ("/api/me", "/api/events"):
            content = json.dumps(
                {"username": "Test", "copilot": True, "email": "", "mail_error": ""}
                if self.path == "/api/me" else []
            ).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(content)
        elif self.path == "/activities-test.html":
            content = (ROOT / "tests" / "activities.html").read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write(content)
        else:
            super().do_GET()

    def log_message(self, format, *args):
        pass


@unittest.skipUnless(CHROME, "Chrome is needed for browser activity tests")
class ActivitiesTest(unittest.TestCase):
    def test_activity_interactions(self):
        handler = functools.partial(Handler, directory=str(ROOT / "static"))
        with http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler) as httpd:
            thread = threading.Thread(target=httpd.serve_forever, daemon=True)
            thread.start()
            try:
                with tempfile.TemporaryDirectory() as profile:
                    result = subprocess.run(
                        [CHROME, "--headless", "--disable-gpu", f"--user-data-dir={profile}",
                         "--virtual-time-budget=10000", "--dump-dom",
                         f"http://127.0.0.1:{httpd.server_port}/activities-test.html"],
                        capture_output=True, text=True, timeout=30,
                    )
                self.assertEqual(0, result.returncode, result.stderr)
                marker = result.stdout.split('<pre id="result">', 1)[-1].split("</pre>", 1)[0]
                self.assertEqual("PASS", marker, marker)
            finally:
                httpd.shutdown()
                thread.join()
