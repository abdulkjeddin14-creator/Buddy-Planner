import http.client
import json
import sys
import tempfile
import threading
import unittest
from datetime import datetime
from pathlib import Path
from unittest import mock
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import server  # noqa: E402

EVENT = {"title": "Doctor", "date": "2030-01-10", "time": "15:00", "remind_minutes": 2880}


class ServerTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        server.DATA = Path(folder.name)
        server.CONFIG = server.DATA / "config.env"
        server.mail_backoff.clear()
        server.login_failures.clear()
        server.init_db()
        self.httpd = server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.addCleanup(self.httpd.server_close)
        self.addCleanup(self.httpd.shutdown)

    def call(self, method, path, body=None, cookie="", headers=None):
        port = self.httpd.server_address[1]
        connection = http.client.HTTPConnection("127.0.0.1", port)
        sent = {"Cookie": cookie, "Content-Type": "application/json", **(headers or {})}
        connection.request(method, path, None if body is None else json.dumps(body), sent)
        response = connection.getresponse()
        raw = response.read()
        data = json.loads(raw) if response.getheader("Content-Type") == "application/json" else raw
        connection.close()
        return response.status, data, (response.getheader("Set-Cookie") or "").split(";")[0]

    def register(self, name):
        return self.call("POST", "/api/register", {"username": name, "password": "password123"})[2]

    def test_accounts_cannot_see_or_change_each_others_events(self):
        amina, omar = self.register("amina"), self.register("omar")
        status, created, _ = self.call("POST", "/api/events", EVENT, amina)
        self.assertEqual(201, status)
        path = f"/api/events/{created['id']}"
        self.assertEqual([], self.call("GET", "/api/events", cookie=omar)[1])
        self.assertEqual(404, self.call("DELETE", path, {}, omar)[0])
        self.assertEqual(404, self.call("PUT", path, EVENT, omar)[0])
        self.assertEqual(1, len(self.call("GET", "/api/events", cookie=amina)[1]))

    def test_sign_in_and_request_protections(self):
        cookie = self.register("amina")
        login = {"username": "amina", "password": "wrong-password"}
        self.assertEqual(401, self.call("POST", "/api/login", login)[0])
        self.assertEqual(401, self.call("GET", "/api/events")[0])
        self.assertEqual(403, self.call("GET", "/api/events", cookie=cookie, headers={"Host": "evil.test"})[0])
        form = {"Content-Type": "text/plain"}
        self.assertEqual(415, self.call("POST", "/api/events", EVENT, cookie, form)[0])
        self.assertEqual(400, self.call("POST", "/api/events", {**EVENT, "date": "2030-02-30"}, cookie)[0])
        self.assertEqual(404, self.call("GET", "/../server.py")[0])
        self.call("POST", "/api/logout", {}, cookie)
        self.assertEqual(401, self.call("GET", "/api/events", cookie=cookie)[0])

    def test_hosted_guards_remain_opt_in_and_fail_closed(self):
        invitation = "x" * 32
        environment = {"PLANNER_PUBLIC_ORIGIN": "https://planner.example", "PLANNER_INVITATION_CODE": invitation}
        headers = {"Host": "planner.example", "Origin": "https://planner.example"}
        account = {"username": "amina", "password": "password123", "invitation": invitation}
        with mock.patch.object(server, "PUBLIC_MODE", True), mock.patch.dict(server.os.environ, environment):
            with self.assertRaisesRegex(RuntimeError, "not enabled for deployment"):
                server.main()
            self.assertEqual(403, self.call("POST", "/api/register", account, headers={"Host": "planner.example"})[0])
            self.assertEqual(403, self.call("POST", "/api/register", account, headers={**headers, "Origin": "https://evil.example"})[0])
            self.assertEqual(403, self.call("POST", "/api/register", {**account, "invitation": "wrong"}, headers=headers)[0])
            port = self.httpd.server_address[1]
            connection = http.client.HTTPConnection("127.0.0.1", port)
            connection.request("POST", "/api/register", json.dumps(account),
                               {**headers, "Content-Type": "application/json"})
            response = connection.getresponse()
            self.assertEqual(200, response.status)
            self.assertIn("Secure", response.getheader("Set-Cookie"))
            self.assertIn("HttpOnly", response.getheader("Set-Cookie"))
            cookie = response.getheader("Set-Cookie").split(";")[0]
            response.read()
            connection.close()
            self.assertEqual(200, self.call("GET", "/api/me", cookie=cookie, headers=headers)[0])
            self.assertEqual(403, self.call("GET", "/api/me", cookie=cookie, headers={"Host": "evil.example"})[0])
            for _ in range(5):
                self.assertEqual(401, self.call("POST", "/api/login",
                    {"username": "amina", "password": "incorrect"}, headers=headers)[0])
            self.assertEqual(429, self.call("POST", "/api/login",
                {"username": "amina", "password": "incorrect"}, headers=headers)[0])
        with mock.patch.object(server, "PUBLIC_MODE", True), mock.patch.dict(server.os.environ, {
                "PLANNER_PUBLIC_ORIGIN": "http://planner.example", "PLANNER_INVITATION_CODE": invitation}):
            with self.assertRaises(RuntimeError):
                server.public_settings()

    def test_hosted_rate_limit_is_atomic_and_persistent(self):
        successes = []
        failures = []
        def attempt():
            try:
                server.rate_limit(("login", "sample"), 5, 60)
                successes.append(True)
            except server.ApiError as error:
                failures.append(error.status)
        threads = [threading.Thread(target=attempt) for _ in range(12)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertEqual(5, len(successes))
        self.assertEqual([429] * 7, sorted(failures))
        server.init_db()
        with self.assertRaises(server.ApiError):
            server.rate_limit(("login", "sample"), 5, 60)
        with mock.patch.object(server.time, "time", return_value=server.time.time() + 61):
            server.rate_limit(("login", "sample"), 5, 60)

    def test_hosted_storage_requires_explicit_mount_and_one_writer(self):
        root = str(server.DATA)
        hosted = str(server.DATA / "hosted")
        with mock.patch.dict(server.os.environ, {"PLANNER_DISK_ROOT": root, "PLANNER_DATA": hosted}):
            with mock.patch.object(server.os.path, "ismount", return_value=False):
                with self.assertRaises(RuntimeError):
                    server.validate_hosted_storage()
            with mock.patch.object(server.os.path, "ismount", return_value=True):
                self.assertEqual(Path(hosted).resolve(), server.validate_hosted_storage())
                with server.hosted_writer_lock(Path(hosted)):
                    with self.assertRaisesRegex(RuntimeError, "already owns"):
                        with server.hosted_writer_lock(Path(hosted)):
                            pass
                with server.hosted_writer_lock(Path(hosted)):
                    pass
        with mock.patch.dict(server.os.environ, {
                "PLANNER_DISK_ROOT": root, "PLANNER_DATA": str(server.ROOT / "data")}):
            with mock.patch.object(server.os.path, "ismount", return_value=True):
                with self.assertRaises(RuntimeError):
                    server.validate_hosted_storage()

    def test_quran_services_are_allowed_by_content_security_policy(self):
        connection = http.client.HTTPConnection("127.0.0.1", self.httpd.server_address[1])
        connection.request("GET", "/")
        response = connection.getresponse()
        policy = response.getheader("Content-Security-Policy")
        response.read()
        connection.close()
        directives = {part.strip().split()[0]: part.strip().split()[1:] for part in policy.split(";") if part.strip()}
        self.assertIn("https://api.alquran.cloud", directives["connect-src"])
        self.assertIn("https://cdn.islamic.network", directives["media-src"])

    def test_reminder_sends_once_when_due_and_retries_after_failure(self):
        cookie = self.register("amina")
        self.call("PUT", "/api/settings", {"email": "amina@gmail.com"}, cookie)
        self.call("POST", "/api/events", EVENT, cookie)
        with mock.patch.object(server, "send_email") as send:
            server.send_due_reminders(datetime(2030, 1, 8, 14, 59))
            send.assert_not_called()
            send.side_effect = OSError("offline")
            server.send_due_reminders(datetime(2030, 1, 8, 15, 0))
            self.assertEqual("offline", self.call("GET", "/api/me", cookie=cookie)[1]["mail_error"])
            send.side_effect = None
            server.mail_backoff.clear()
            server.send_due_reminders(datetime(2030, 1, 9, 8, 0))
            server.send_due_reminders(datetime(2030, 1, 9, 8, 1))
            self.assertEqual(2, send.call_count)
            server.send_due_reminders(datetime(2030, 1, 11))
            self.assertEqual(2, send.call_count)

    def test_copilot_runs_without_tools_and_only_valid_events_come_back(self):
        cookie = self.register("amina")
        reply = '```json\n{"events": [{"title": "Gym", "date": "2030-01-12", "time": null}, {"title": "Bad", "date": "soon"}]}\n```'
        done = mock.Mock(returncode=0, stdout=reply)
        with mock.patch.object(server.copilot, "find", return_value="copilot"), \
                mock.patch.object(server.copilot, "forget"), \
                mock.patch.dict(server.copilot.os.environ, {"GH_TOKEN": "not-yours"}), \
                mock.patch.object(server.copilot.subprocess, "run", return_value=done) as run:
            status, data, _ = self.call("POST", "/api/understand", {"text": "gym @/etc/passwd"}, cookie)
            self.assertEqual(401, self.call("POST", "/api/understand", {"text": "gym"})[0])
        self.assertEqual(200, status)
        self.assertEqual(["Gym"], [event["title"] for event in data["events"]])
        command = run.call_args.args[0]
        self.assertIn("--available-tools=none", command)
        self.assertNotIn("@", command[2])
        self.assertNotIn("GH_TOKEN", run.call_args.kwargs["env"])
        self.assertEqual(1, run.call_count)

    def test_explicit_copilot_token_is_passed_without_leaking_on_error(self):
        done = mock.Mock(returncode=1, stdout="", stderr="error: example-test-token")
        with mock.patch.object(server.copilot, "find", return_value="copilot"), \
                mock.patch.object(server.copilot, "forget"), \
                mock.patch.dict(server.copilot.os.environ, {
                    "PLANNER_COPILOT_GITHUB_TOKEN": "example-test-token",
                    "GH_TOKEN": "unrelated-token",
                }), \
                mock.patch.object(server.copilot.subprocess, "run", return_value=done) as run:
            with self.assertRaises(server.copilot.CopilotError) as error:
                server.copilot.study("Explain fractions", [])
            environment = run.call_args.kwargs["env"]
            self.assertEqual("example-test-token", environment["COPILOT_GITHUB_TOKEN"])
            self.assertNotIn("GH_TOKEN", environment)
            self.assertNotIn("example-test-token", str(error.exception))

    def test_reminder_environment_configuration_and_timezone(self):
        with mock.patch.dict(server.os.environ, {
            "PLANNER_GMAIL_ADDRESS": "sender@example.test",
            "PLANNER_GMAIL_APP_PASSWORD": "test-password",
            "PLANNER_TIMEZONE": "America/New_York",
        }):
            with mock.patch.object(server, "datetime", wraps=datetime) as clock:
                clock.now.return_value = datetime(2030, 1, 10, 15, 0, tzinfo=ZoneInfo("America/New_York"))
                self.assertEqual(datetime(2030, 1, 10, 15, 0), server.planner_now())
                clock.now.assert_called_once_with(ZoneInfo("America/New_York"))
            with mock.patch.object(server.smtplib, "SMTP_SSL") as smtp:
                server.send_email("recipient@example.test", "Test", "Hello")
                smtp.return_value.__enter__.return_value.login.assert_called_once_with(
                    "sender@example.test", "test-password")
        with mock.patch.dict(server.os.environ, {"PLANNER_TIMEZONE": "Invalid/Zone"}):
            with self.assertRaisesRegex(RuntimeError, "PLANNER_TIMEZONE"):
                server.planner_now()

    def test_learning_helper_auth_validation_context_and_copilot_errors(self):
        cookie = self.register("amina")
        body = {"question": "Explain fractions @/etc/passwd",
                "history": [{"question": "What is a half?", "answer": "One of two equal parts."}]}
        self.assertEqual(401, self.call("POST", "/api/study", body)[0])
        done = mock.Mock(returncode=0, stdout="Try dividing a pizza into equal parts.", stderr="")
        with mock.patch.object(server.copilot, "find", return_value="copilot"), \
                mock.patch.object(server.copilot, "forget"), \
                mock.patch.object(server.copilot.subprocess, "run", return_value=done) as run:
            status, data, _ = self.call("POST", "/api/study", body, cookie)
            self.assertEqual(200, status)
            self.assertIn("equal parts", data["answer"])
            command = run.call_args.args[0]
            self.assertIn("--available-tools=none", command)
            self.assertIn("--disable-builtin-mcps", command)
            self.assertNotIn("@", command[2])
            self.assertIn("What is a half?", command[2])
            self.assertIn("using Markdown", command[2])
            for invalid in ({"question": "  "}, {"question": "x" * 2001},
                            {"question": "hello", "history": body["history"] * 5},
                            {"question": "hello", "history": [{"question": "hi", "answer": 42}]}):
                self.assertEqual(400, self.call("POST", "/api/study", invalid, cookie)[0])
            self.assertEqual(1, run.call_count)
            done.stdout = ""
            self.assertEqual(502, self.call("POST", "/api/study", body, cookie)[0])
            done.stdout = "x" * 6001
            self.assertEqual(502, self.call("POST", "/api/study", body, cookie)[0])
            done.returncode, done.stderr = 1, "Authentication required"
            status, data, _ = self.call("POST", "/api/study", body, cookie)
            self.assertEqual(502, status)
            self.assertIn("isn't signed in", data["error"])
        with mock.patch.object(server.copilot, "find", return_value=None):
            status, data, _ = self.call("POST", "/api/study", body, cookie)
            self.assertEqual(502, status)
            self.assertIn("isn't installed", data["error"])

    def test_weekly_reminder_repeats_each_week(self):
        cookie = self.register("amina")
        self.call("PUT", "/api/settings", {"email": "amina@gmail.com"}, cookie)
        self.call("POST", "/api/events", {**EVENT, "repeat": "weekly", "remind_minutes": 60}, cookie)
        with mock.patch.object(server, "send_email") as send:
            for day in (10, 17):
                server.send_due_reminders(datetime(2030, 1, day, 14, 30))
                server.send_due_reminders(datetime(2030, 1, day, 14, 45))
            self.assertEqual(2, send.call_count)


if __name__ == "__main__":
    unittest.main()
