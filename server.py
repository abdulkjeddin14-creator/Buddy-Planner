#!/usr/bin/env python3
"""Buddy Planner: local web server. Uses only the Python standard library."""
import base64
import fcntl
import hashlib
import hmac
import json
import os
import re
import secrets
import smtplib
import sqlite3
import ssl
import threading
import time
from contextlib import contextmanager
from datetime import datetime, timedelta
from email.message import EmailMessage
from http import cookies
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from urllib.parse import urlsplit

import copilot

ROOT = Path(__file__).resolve().parent
STATIC = ROOT / "static"
DATA = Path(os.environ.get("PLANNER_DATA", ROOT / "data"))
CONFIG = Path(os.environ.get("PLANNER_CONFIG", ROOT / "config.env"))
PORT = int(os.environ.get("PLANNER_PORT", "8765"))
PUBLIC_MODE = os.environ.get("PLANNER_PUBLIC_MODE") == "1"
SESSION_DAYS = 30
PBKDF2_ROUNDS = 600_000
MAIL_RETRY_SECONDS = 600
# Pictures are sent as base64, so this request may be much bigger than the rest.
MEDIA_LIMIT = 15_000_000
IMAGE_TYPES = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif"}

mail_backoff = {}
login_failures = {}


class ApiError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def public_settings():
    origin = os.environ.get("PLANNER_PUBLIC_ORIGIN", "")
    invitation = os.environ.get("PLANNER_INVITATION_CODE", "")
    parsed = urlsplit(origin)
    if (parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password
            or parsed.path or parsed.query or parsed.fragment or parsed.port not in (None, 443)
            or origin != f"https://{parsed.hostname}" or len(invitation) < 32):
        raise RuntimeError("Hosted mode requires an HTTPS origin and an invitation code of at least 32 characters.")
    return origin, invitation


def rate_limit(key, maximum, seconds):
    now = time.time()
    bucket = hashlib.sha256(json.dumps(key, separators=(",", ":")).encode()).hexdigest()
    with db() as c:
        c.execute("BEGIN IMMEDIATE")
        c.execute("DELETE FROM request_limits WHERE occurred <= ?", (now - 600,))
        count = c.execute("SELECT COUNT(*) FROM request_limits WHERE bucket = ? AND occurred > ?",
                          (bucket, now - seconds)).fetchone()[0]
        if count >= maximum:
            raise ApiError("Too many requests. Try again later.", 429)
        c.execute("INSERT INTO request_limits (bucket, occurred) VALUES (?, ?)", (bucket, now))


def planner_now():
    name = os.environ.get("PLANNER_TIMEZONE")
    if not name:
        return datetime.now()
    try:
        return datetime.now(ZoneInfo(name)).replace(tzinfo=None)
    except (ZoneInfoNotFoundError, ValueError):
        raise RuntimeError("PLANNER_TIMEZONE must be a valid IANA timezone.")


def validate_hosted_storage():
    root_value = os.environ.get("PLANNER_DISK_ROOT", "")
    data_value = os.environ.get("PLANNER_DATA", "")
    if not root_value or not data_value:
        raise RuntimeError("Hosted mode requires PLANNER_DISK_ROOT and PLANNER_DATA.")
    root, data = Path(root_value), Path(data_value)
    if not root.is_absolute() or not data.is_absolute() or not root.is_dir():
        raise RuntimeError("The hosted disk root and data directory must be absolute paths.")
    root, data = root.resolve(), data.resolve()
    local_data = (ROOT / "data").resolve()
    if (not os.path.ismount(root) or not data.is_relative_to(root)
            or data.is_relative_to(local_data) or local_data.is_relative_to(data)):
        raise RuntimeError("Hosted data must be on the configured persistent disk, separate from local data.")
    return data


@contextmanager
def hosted_writer_lock(data):
    data.mkdir(parents=True, exist_ok=True, mode=0o700)
    fd = os.open(data / ".planner-writer.lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise RuntimeError("Another planner instance already owns this data directory.")
        yield
    finally:
        os.close(fd)


@contextmanager
def db():
    connection = sqlite3.connect(DATA / "planner.db", timeout=10)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    try:
        with connection:
            yield connection
    finally:
        connection.close()


def init_db():
    DATA.mkdir(parents=True, exist_ok=True)
    os.chmod(DATA, 0o700)
    with db() as c:
        c.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY,
                username TEXT NOT NULL UNIQUE COLLATE NOCASE,
                salt BLOB NOT NULL,
                password_hash BLOB NOT NULL,
                email TEXT NOT NULL DEFAULT '',
                mail_error TEXT NOT NULL DEFAULT ''
            );
            CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                expires REAL NOT NULL
            );
            CREATE TABLE IF NOT EXISTS request_limits (
                bucket TEXT NOT NULL,
                occurred REAL NOT NULL
            );
            CREATE INDEX IF NOT EXISTS request_limits_lookup ON request_limits(bucket, occurred);
            CREATE INDEX IF NOT EXISTS request_limits_expiry ON request_limits(occurred);
            CREATE TABLE IF NOT EXISTS events (
                id INTEGER PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                title TEXT NOT NULL,
                date TEXT NOT NULL,
                time TEXT,
                duration INTEGER NOT NULL DEFAULT 60,
                repeat TEXT NOT NULL DEFAULT 'none',
                remind_minutes INTEGER,
                reminded_for TEXT NOT NULL DEFAULT ''
            );
            """
        )


def understand(user, body):
    request = {"context": str(body.get("context", ""))[:2000], "model": read_config().get("COPILOT_MODEL"),
               "now": planner_now()}
    if body.get("image"):
        mime = str(body.get("mime", ""))
        if mime not in IMAGE_TYPES:
            raise ApiError("That picture format isn't supported.")
        request.update(image=base64.b64decode(str(body["image"])), extension=IMAGE_TYPES[mime])
    else:
        request["text"] = str(body.get("text", "")).strip()[:2000]
        if not request["text"]:
            raise ApiError("Say or type something first.")
    try:
        result = copilot.understand(**request)
    except copilot.CopilotError as exc:
        raise ApiError(str(exc), 502)
    events = []
    for event in result["events"]:
        try:
            title, date, clock, duration, repeat, remind = clean_event(event)
        except ApiError:
            continue
        events.append({"title": title, "date": date, "time": clock, "duration": duration,
                       "repeat": repeat, "remind_minutes": remind})
    return {**result, "events": events}


def study(body):
    question = body.get("question")
    history = body.get("history", [])
    if not isinstance(question, str) or not question.strip() or len(question) > 2000:
        raise ApiError("Enter a question of up to 2,000 characters.")
    if not isinstance(history, list) or len(history) > 4:
        raise ApiError("The learning conversation is too long.")
    for exchange in history:
        if not isinstance(exchange, dict) or set(exchange) != {"question", "answer"}:
            raise ApiError("The learning conversation isn't valid.")
        if (not isinstance(exchange["question"], str) or not exchange["question"].strip()
                or len(exchange["question"]) > 2000 or not isinstance(exchange["answer"], str)
                or not exchange["answer"].strip() or len(exchange["answer"]) > 6000):
            raise ApiError("The learning conversation isn't valid.")
    try:
        answer = copilot.study(question.strip(), history, read_config().get("COPILOT_MODEL"))
    except copilot.CopilotError as exc:
        raise ApiError(str(exc), 502)
    return {"answer": answer}


def hash_password(password, salt):
    return hashlib.pbkdf2_hmac("sha256", password.encode(), salt, PBKDF2_ROUNDS)


def token_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


def clean_event(body):
    title = str(body.get("title", "")).strip()
    if not title or len(title) > 200:
        raise ApiError("Give the event a title (up to 200 characters).")
    date = str(body.get("date", ""))
    clock = body.get("time") or None
    try:
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date):
            raise ValueError
        datetime.strptime(date, "%Y-%m-%d")
        if clock is not None:
            if not re.fullmatch(r"\d{2}:\d{2}", str(clock)):
                raise ValueError
            datetime.strptime(clock, "%H:%M")
        duration = int(body.get("duration", 60))
        remind = body.get("remind_minutes")
        remind = None if remind is None else int(remind)
    except (ValueError, TypeError):
        raise ApiError("That date, time or number isn't valid.")
    repeat = body.get("repeat", "none")
    if repeat not in ("none", "daily", "weekly"):
        raise ApiError("Repeat must be none, daily or weekly.")
    if not 1 <= duration <= 24 * 60 or (remind is not None and not 0 <= remind <= 60 * 24 * 60):
        raise ApiError("Duration or reminder is out of range.")
    return (title, date, clock, duration, repeat, remind)


def next_occurrence(event, now):
    """Start of the next occurrence after `now`; all-day events count as 9:00."""
    start = datetime.strptime(f"{event['date']} {event['time'] or '09:00'}", "%Y-%m-%d %H:%M")
    if event["repeat"] == "none":
        return start if start > now else None
    step = timedelta(days=1 if event["repeat"] == "daily" else 7)
    if start <= now:
        start += step * ((now - start) // step + 1)
    return start


def read_config():
    values = {}
    if CONFIG.exists():
        for line in CONFIG.read_text().splitlines():
            key, separator, value = line.partition("=")
            if separator and not key.strip().startswith("#"):
                values[key.strip()] = value.strip().strip("\"'")
    for key in ("GMAIL_ADDRESS", "GMAIL_APP_PASSWORD", "COPILOT_MODEL"):
        env_key = f"PLANNER_{key}"
        if env_key in os.environ:
            values[key] = os.environ[env_key]
    return values


def send_email(to, subject, text):
    config = read_config()
    address = config.get("GMAIL_ADDRESS", "")
    password = config.get("GMAIL_APP_PASSWORD", "").replace(" ", "")
    if not address or not password:
        raise ApiError("Email isn't set up yet. Fill in config.env (see README).")
    message = EmailMessage()
    message["From"] = address
    message["To"] = to
    message["Subject"] = subject
    message.set_content(text)
    with smtplib.SMTP_SSL("smtp.gmail.com", 465, context=ssl.create_default_context(), timeout=20) as smtp:
        smtp.login(address, password)
        smtp.send_message(message)


def send_due_reminders(now=None):
    now = now or planner_now()
    with db() as c:
        rows = c.execute(
            "SELECT events.*, users.email FROM events JOIN users ON users.id = events.user_id "
            "WHERE remind_minutes IS NOT NULL AND users.email != ''"
        ).fetchall()
    for event in rows:
        occurrence = next_occurrence(event, now)
        if occurrence is None or now < occurrence - timedelta(minutes=event["remind_minutes"]):
            continue
        stamp = occurrence.isoformat()
        user_id = event["user_id"]
        if event["reminded_for"] == stamp or time.time() < mail_backoff.get(user_id, 0):
            continue
        when = occurrence.strftime("%A, %B %d %Y")
        if event["time"]:
            when += occurrence.strftime(" at %I:%M %p")
        error = ""
        try:
            send_email(event["email"], f"Reminder: {event['title']}", f"{event['title']}\n{when}\n\nSent by your Buddy Planner.")
        except Exception as exc:
            error = str(exc)[:300]
            mail_backoff[user_id] = time.time() + MAIL_RETRY_SECONDS
            print(f"Reminder email failed: {error}")
        with db() as c:
            if not error:
                c.execute("UPDATE events SET reminded_for = ? WHERE id = ?", (stamp, event["id"]))
            c.execute("UPDATE users SET mail_error = ? WHERE id = ?", (error, user_id))


def reminder_loop():
    while True:
        try:
            send_due_reminders()
        except Exception as exc:
            print(f"Reminder check failed: {exc}")
        time.sleep(60)


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript", "": "text/javascript"}

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(STATIC), **kwargs)

    def log_message(self, *args):
        pass

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Cache-Control", "no-cache")
        if PUBLIC_MODE:
            self.send_header("Strict-Transport-Security", "max-age=31536000")
            self.send_header("Referrer-Policy", "no-referrer")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; "
            "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; "
            "connect-src 'self' data: blob: https://api.alquran.cloud; "
            "media-src 'self' https://cdn.islamic.network;",
        )
        super().end_headers()

    def list_directory(self, path):
        self.send_error(404)

    def host_allowed(self):
        # Rejecting unknown Host names blocks DNS-rebinding attacks from other websites.
        if PUBLIC_MODE:
            origin, _ = public_settings()
            return self.headers.get("Host", "").lower() == urlsplit(origin).netloc
        port = self.server.server_address[1]
        return self.headers.get("Host") in (f"localhost:{port}", f"127.0.0.1:{port}")

    def do_HEAD(self):
        if not self.host_allowed():
            return self.send_error(403)
        super().do_HEAD()

    def do_GET(self):
        if not self.host_allowed():
            return self.send_error(403)
        if self.path.startswith("/api/"):
            return self.handle_api("GET")
        super().do_GET()

    def do_POST(self):
        self.handle_api("POST")

    def do_PUT(self):
        self.handle_api("PUT")

    def do_DELETE(self):
        self.handle_api("DELETE")

    def reply(self, data, status=200, cookie=None):
        payload = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.end_headers()
        self.wfile.write(payload)

    def handle_api(self, method):
        try:
            if not self.host_allowed():
                raise ApiError("Forbidden", 403)
            if PUBLIC_MODE:
                rate_limit(("api",), 300, 60)
                if method != "GET" and self.headers.get("Origin") != public_settings()[0]:
                    raise ApiError("Invalid request origin.", 403)
                if method == "POST" and self.path in ("/api/login", "/api/register"):
                    rate_limit(("auth",), 30, 60)
            body = {}
            if method != "GET":
                # Other sites can't send JSON cross-origin without a preflight, which we never approve.
                if self.headers.get("Content-Type", "").split(";")[0] != "application/json":
                    raise ApiError("Expected JSON.", 415)
                length = int(self.headers.get("Content-Length") or 0)
                limit = 100_000
                if self.path == "/api/understand":
                    self.current_user()  # only signed-in users may send big uploads
                    limit = MEDIA_LIMIT
                if not 0 <= length <= limit:
                    raise ApiError("Request too large.", 413)
                body = json.loads(self.rfile.read(length) or b"{}")
                if not isinstance(body, dict):
                    raise ApiError("Expected a JSON object.")
            self.route(method, self.path.split("?")[0], body)
        except ApiError as exc:
            self.reply({"error": str(exc)}, exc.status)
        except (ValueError, UnicodeError):
            self.reply({"error": "Bad request."}, 400)

    def token(self):
        jar = cookies.SimpleCookie(self.headers.get("Cookie", ""))
        return jar["planner"].value if "planner" in jar else ""

    def current_user(self):
        with db() as c:
            user = c.execute(
                "SELECT users.* FROM sessions JOIN users ON users.id = sessions.user_id "
                "WHERE token_hash = ? AND expires > ?",
                (token_hash(self.token()), time.time()),
            ).fetchone()
        if not user:
            raise ApiError("Please sign in.", 401)
        return user

    def start_session(self, user_id, username):
        token = secrets.token_urlsafe(32)
        with db() as c:
            c.execute("DELETE FROM sessions WHERE expires <= ?", (time.time(),))
            c.execute(
                "INSERT INTO sessions VALUES (?, ?, ?)",
                (token_hash(token), user_id, time.time() + SESSION_DAYS * 86400),
            )
        cookie = f"planner={token}; HttpOnly; SameSite=Strict; Path=/; Max-Age={SESSION_DAYS * 86400}"
        if PUBLIC_MODE:
            cookie += "; Secure"
        self.reply({"username": username}, cookie=cookie)

    def route(self, method, path, body):
        if method == "POST" and path == "/api/register":
            return self.register(body)
        if method == "POST" and path == "/api/login":
            return self.login(body)
        if method == "POST" and path == "/api/logout":
            with db() as c:
                c.execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash(self.token()),))
            cookie = "planner=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0"
            return self.reply({}, cookie=cookie + ("; Secure" if PUBLIC_MODE else ""))

        user = self.current_user()
        if method == "GET" and path == "/api/me":
            return self.reply({"username": user["username"], "email": user["email"], "mail_error": user["mail_error"],
                               "copilot": bool(copilot.find())})
        if method == "POST" and path == "/api/understand":
            if PUBLIC_MODE:
                rate_limit(("ai", user["id"]), 12, 60)
            return self.reply(understand(user, body))
        if method == "POST" and path == "/api/study":
            if PUBLIC_MODE:
                rate_limit(("ai", user["id"]), 12, 60)
            return self.reply(study(body))
        if method == "PUT" and path == "/api/settings":
            email = str(body.get("email", "")).strip()
            if email and not re.fullmatch(r"[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+", email):
                raise ApiError("That email address isn't valid.")
            with db() as c:
                c.execute("UPDATE users SET email = ?, mail_error = '' WHERE id = ?", (email, user["id"]))
            mail_backoff.pop(user["id"], None)
            return self.reply({})
        if method == "POST" and path == "/api/test-email":
            if PUBLIC_MODE:
                rate_limit(("email", user["id"]), 3, 300)
            if not user["email"]:
                raise ApiError("Save your email address first.")
            try:
                send_email(user["email"], "Buddy Planner test", "Email reminders are working.")
            except ApiError:
                raise
            except Exception as exc:
                raise ApiError(f"Sending failed: {exc}", 502)
            mail_backoff.pop(user["id"], None)
            with db() as c:
                c.execute("UPDATE users SET mail_error = '' WHERE id = ?", (user["id"],))
            return self.reply({})
        if path == "/api/events" and method == "GET":
            with db() as c:
                rows = c.execute(
                    "SELECT id, title, date, time, duration, repeat, remind_minutes FROM events WHERE user_id = ?",
                    (user["id"],),
                ).fetchall()
            return self.reply([dict(row) for row in rows])
        if path == "/api/events" and method == "POST":
            values = clean_event(body)
            with db() as c:
                cursor = c.execute(
                    "INSERT INTO events (title, date, time, duration, repeat, remind_minutes, user_id) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?)",
                    values + (user["id"],),
                )
            return self.reply({"id": cursor.lastrowid}, 201)
        match = re.fullmatch(r"/api/events/(\d{1,15})", path)
        if match and method in ("PUT", "DELETE"):
            owner = (int(match.group(1)), user["id"])
            with db() as c:
                if method == "DELETE":
                    cursor = c.execute("DELETE FROM events WHERE id = ? AND user_id = ?", owner)
                else:
                    cursor = c.execute(
                        "UPDATE events SET title = ?, date = ?, time = ?, duration = ?, repeat = ?, "
                        "remind_minutes = ? WHERE id = ? AND user_id = ?",
                        clean_event(body) + owner,
                    )
            if not cursor.rowcount:
                raise ApiError("Event not found.", 404)
            return self.reply({})
        raise ApiError("Not found.", 404)

    def register(self, body):
        if PUBLIC_MODE:
            supplied = body.get("invitation", "")
            expected = public_settings()[1]
            if not isinstance(supplied, str) or not hmac.compare_digest(supplied.encode(), expected.encode()):
                raise ApiError("A valid invitation code is required.", 403)
        username = str(body.get("username", "")).strip()
        password = str(body.get("password", ""))
        if not re.fullmatch(r"[\w.-]{3,32}", username):
            raise ApiError("Username: 3-32 letters, numbers, dots, dashes or underscores.")
        if not 8 <= len(password) <= 200:
            raise ApiError("Password must be at least 8 characters.")
        salt = secrets.token_bytes(16)
        try:
            with db() as c:
                user_id = c.execute(
                    "INSERT INTO users (username, salt, password_hash) VALUES (?, ?, ?)",
                    (username, salt, hash_password(password, salt)),
                ).lastrowid
        except sqlite3.IntegrityError:
            raise ApiError("That username is taken.", 409)
        self.start_session(user_id, username)

    def login(self, body):
        username = str(body.get("username", "")).strip()
        password = str(body.get("password", ""))[:200]
        key = username.lower()
        if PUBLIC_MODE:
            rate_limit(("login", hashlib.sha256(key.encode()).hexdigest()), 5, 60)
        count, last = login_failures.get(key, (0, 0))
        if count >= 5 and time.time() - last < 60:
            raise ApiError("Too many attempts. Wait a minute and try again.", 429)
        with db() as c:
            user = c.execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()
        salt = user["salt"] if user else bytes(16)
        digest = hash_password(password, salt)
        if not user or not hmac.compare_digest(digest, user["password_hash"]):
            login_failures[key] = (count + 1, time.time())
            raise ApiError("Wrong username or password.", 401)
        login_failures.pop(key, None)
        self.start_session(user["id"], user["username"])


def main():
    planner_now()
    if PUBLIC_MODE:
        public_settings()
        raise RuntimeError("Public mode is not enabled for deployment: production server and security review are required.")
    init_db()
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    # Started only after the port is bound, so a second copy can't send duplicate emails.
    threading.Thread(target=reminder_loop, daemon=True).start()
    print(f"Buddy Planner is running at http://localhost:{PORT}  (press Ctrl+C to stop)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
