#!/usr/bin/env python3
"""Receives recipe submissions from Zeev's phone and saves them to a local spool folder.

    python3 receiver.py <spool-folder> <tailscale-dns-name> <owner-login>

Runs on the home Mac as a background service. tools/install_receiver.sh installs it and
passes this Mac's Tailscale name and the account owner's login, which a background
service cannot look up itself on macOS.
It listens on 127.0.0.1 only. Tailscale Serve forwards requests from devices on Zeev's
private Tailscale network and adds the sender's verified login; nothing here is reachable
from the internet. A request is accepted only when all of these hold:

  - the Host header is this Mac's Tailscale name (blocks DNS-rebinding pages),
  - the Tailscale login is the owner of this Mac's Tailscale account,
  - for a submission: it comes from this service's own form (Origin check and a signed
    form token), so another web page open on the phone cannot post on Zeev's behalf.

A submission is saved as recipe_<stamp>.txt (the form fields, as JSON) plus numbered
attachments, the same layout tools/inbox.py reads. File types are decided by the file's
content, never by its name. Nothing received is ever executed, and nothing but the spool
folder is written. Standard library only; runs on Python 3.9.
"""
import hashlib
import hmac
import html
import io
import json
import os
import re
import sys
import time
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PORT = 8787
SITE = "https://cluadezeev-maker.github.io/zeevs-cooking-book"
MAX_BODY_BYTES = 40 * 1024 * 1024
MAX_FILES = 10
FIELD_LIMITS = {"name": 200, "link": 2000, "text": 100000, "requests": 5000}
TOKEN_LIFETIME_SECONDS = 24 * 3600
TOKEN_SECRET = os.urandom(32)

PAGE = """<!doctype html>
<html lang="he" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>הוספת מתכון | ספר הבישול של זאב</title>
<link href="https://fonts.googleapis.com/css2?family=Assistant:wght@400;600;700&family=Karantina:wght@400;700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="{site}/assets/style.css">
</head>
<body>
<main class="page add-page">
  <a class="back" href="{site}/">כל המתכונים</a>
  {body}
</main>
</body>
</html>
"""

FORM = """<h1>הוספת מתכון</h1>
  <p class="lede">ממלאים מה שיש: קישור, טקסט, קבצים, או כמה מהם יחד. המתכון נשמר ישירות במחשב בבית.</p>
  <form class="add-form" method="post" action="/submit" enctype="multipart/form-data">
    <input type="hidden" name="token" value="{token}">
    <label class="field">
      <span class="field-label">שם המתכון</span>
      <input name="name" type="text" autocomplete="off">
    </label>
    <label class="field">
      <span class="field-label">קישור</span>
      <input name="link" type="url" inputmode="url" dir="ltr" placeholder="https://" autocomplete="off">
    </label>
    <label class="field">
      <span class="field-label">טקסט המתכון</span>
      <span class="field-help">מדביקים את המתכון כמו שהוא, בכל שפה ובכל יחידות מידה.</span>
      <textarea name="text" rows="8"></textarea>
    </label>
    <label class="field">
      <span class="field-label">קבצים ותמונות</span>
      <span class="field-help">תמונות, PDF, קובץ Word (docx) או קובץ טקסט. עד 10 קבצים.</span>
      <input name="files" type="file" multiple>
    </label>
    <label class="field">
      <span class="field-label">בקשות</span>
      <span class="field-help">למשל כמות אחרת, פחות חריף, גרסה פרווה.</span>
      <textarea name="requests" rows="3"></textarea>
    </label>
    <button type="submit" class="btn add-submit">שמירה</button>
  </form>"""

SAVED = """<h1>המתכון נשמר</h1>
  <p class="lede">{summary} כדי להכניס אותו לספר, מבקשים מ-Claude לעבד את המתכונים שממתינים.</p>
  <p><a class="btn add-submit" href="/add">מתכון נוסף</a></p>"""

PROBLEM = """<h1>המתכון לא נשמר</h1>
  <p class="lede">{reason}</p>
  <p><a class="btn add-submit" href="/add">חזרה לטופס</a></p>"""


class Rejected(Exception):
    """A request that is refused; the message is shown to the user in Hebrew."""

    def __init__(self, status, reason):
        super().__init__(reason)
        self.status = status
        self.reason = reason


def make_token(now=None):
    stamp = str(int(now if now is not None else time.time()))
    signature = hmac.new(TOKEN_SECRET, stamp.encode(), hashlib.sha256).hexdigest()
    return stamp + "." + signature


def token_is_valid(token):
    stamp, _, signature = token.partition(".")
    if not stamp.isdigit():
        return False
    expected = hmac.new(TOKEN_SECRET, stamp.encode(), hashlib.sha256).hexdigest()
    return hmac.compare_digest(signature, expected) and 0 <= time.time() - int(stamp) <= TOKEN_LIFETIME_SECONDS


def parse_multipart(body, boundary):
    """Return (fields, files) from a multipart/form-data body. Uploaded file names are discarded."""
    fields, files = {}, []
    for chunk in (b"\r\n" + body).split(b"\r\n--" + boundary)[1:]:
        if chunk.startswith(b"--"):
            break
        head, separator, data = chunk.lstrip(b"\r\n").partition(b"\r\n\r\n")
        if not separator:
            raise Rejected(400, "הטופס הגיע פגום. טוענים את הדף מחדש ומנסים שוב.")
        disposition = next(
            (line for line in head.split(b"\r\n") if line.lower().startswith(b"content-disposition:")), b""
        ).decode("utf-8", "replace")
        name = re.search(r'\bname="([^"]*)"', disposition)
        if not name:
            continue
        if re.search(r"\bfilename=", disposition):
            if data:
                files.append(data)
        else:
            fields[name.group(1)] = data.decode("utf-8", "replace")
    return fields, files


def sniff(data):
    """Return the extension for an accepted file type, judged by content, or None."""
    if data[:3] == b"\xff\xd8\xff":
        return "jpg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    if data[:5] == b"%PDF-":
        return "pdf"
    if data[:4] == b"PK\x03\x04":
        # A Word document is a zip archive. Only its list of members is read here.
        try:
            members = zipfile.ZipFile(io.BytesIO(data)).namelist()
        except zipfile.BadZipFile:
            return None
        has_macros = any(member.lower().endswith("vbaproject.bin") for member in members)
        return "docx" if "word/document.xml" in members and not has_macros else None
    if b"\x00" not in data:
        try:
            data.decode("utf-8")
            return "txt"
        except UnicodeDecodeError:
            return None
    return None


def save_submission(spool, fields, files):
    """Write one submission to the spool and return its id."""
    note = {}
    for name, limit in FIELD_LIMITS.items():
        value = fields.get(name, "").strip()
        if len(value) > limit:
            raise Rejected(400, "אחד השדות ארוך מדי. מקצרים או מצרפים אותו כקובץ.")
        note[name] = value
    if len(files) > MAX_FILES:
        raise Rejected(400, "אפשר לצרף עד %d קבצים במתכון אחד." % MAX_FILES)
    if not (note["link"] or note["text"] or files):
        raise Rejected(400, "צריך לפחות קישור, טקסט או קובץ אחד.")
    extensions = [sniff(data) for data in files]
    if None in extensions:
        raise Rejected(
            400,
            "קובץ מספר %d הוא מסוג שלא נתמך. אפשר לצרף תמונות (JPG, PNG, WebP), PDF, Word (docx) או טקסט."
            % (extensions.index(None) + 1),
        )

    spool.mkdir(parents=True, exist_ok=True)
    moment = time.time()
    while True:
        submission_id = "recipe_" + time.strftime("%Y%m%d-%H%M%S", time.localtime(moment))
        if not (spool / (submission_id + ".txt")).exists():
            break
        moment += 1
    names = ["%s_%d.%s" % (submission_id, index + 1, ext) for index, ext in enumerate(extensions)]
    note.update(submitted_at=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), files=names, via="home receiver")

    # Attachments first and the note last, each under a hidden name until complete,
    # so a reader never sees a half-written submission.
    payloads = list(zip(names, files)) + [(submission_id + ".txt", json.dumps(note, ensure_ascii=False, indent=2).encode())]
    for filename, data in payloads:
        partial = spool / ("." + filename + ".partial")
        with open(os.open(str(partial), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as handle:
            handle.write(data)
        partial.rename(spool / filename)
    return submission_id, len(files)


class Handler(BaseHTTPRequestHandler):
    server_version = "CookbookReceiver"
    sys_version = ""
    timeout = 60

    def authorize(self):
        host = (self.headers.get("Host") or "").split(":")[0].lower()
        if host != self.server.dns_name:
            raise Rejected(403, "כתובת לא מוכרת.")
        login = (self.headers.get("Tailscale-User-Login") or "").lower()
        if login != self.server.owner:
            raise Rejected(403, "הגישה מותרת רק מהמכשירים של בעל הספר ברשת Tailscale.")

    def reply(self, status, body):
        payload = PAGE.format(site=SITE, body=body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        # "same-origin" keeps the Origin header on this form's own POST, which do_POST checks.
        self.send_header("Referrer-Policy", "same-origin")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'none'; style-src %s https://fonts.googleapis.com; "
            "font-src https://fonts.gstatic.com; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" % SITE.rsplit("/", 1)[0],
        )
        self.end_headers()
        self.wfile.write(payload)

    def refuse(self, error):
        self.close_connection = True
        self.reply(error.status, PROBLEM.format(reason=html.escape(error.reason)))

    def do_GET(self):
        try:
            self.authorize()
            if self.path == "/":
                self.send_response(303)
                self.send_header("Location", "/add")
                self.send_header("Content-Length", "0")
                self.end_headers()
            elif self.path == "/add":
                self.reply(200, FORM.format(token=make_token()))
            else:
                raise Rejected(404, "הדף לא נמצא.")
        except Rejected as error:
            self.refuse(error)

    def do_POST(self):
        try:
            self.authorize()
            if self.path != "/submit":
                raise Rejected(404, "הדף לא נמצא.")
            origin = self.headers.get("Origin")
            own_origins = ("http://" + self.server.dns_name, "https://" + self.server.dns_name)
            if origin not in own_origins or self.headers.get("Sec-Fetch-Site", "same-origin") != "same-origin":
                raise Rejected(403, "אפשר לשלוח מתכון רק מהטופס הזה.")
            length = self.headers.get("Content-Length", "")
            if not length.isdigit() or int(length) > MAX_BODY_BYTES:
                raise Rejected(413, "המשלוח גדול מדי (עד 40MB בסך הכול). מצרפים פחות קבצים או קבצים קטנים יותר.")
            boundary = re.search(r'boundary="?([^";]+)"?', self.headers.get("Content-Type", ""))
            if not self.headers.get("Content-Type", "").startswith("multipart/form-data") or not boundary:
                raise Rejected(400, "הטופס הגיע פגום. טוענים את הדף מחדש ומנסים שוב.")
            fields, files = parse_multipart(self.rfile.read(int(length)), boundary.group(1).encode())
            if not token_is_valid(fields.get("token", "")):
                raise Rejected(403, "הטופס פג תוקף. טוענים את הדף מחדש ושולחים שוב.")
            _, file_count = save_submission(self.server.spool, fields, files)
            summary = "נשמר." if not file_count else "נשמר עם קובץ אחד." if file_count == 1 else "נשמר עם %d קבצים." % file_count
            self.reply(200, SAVED.format(summary=summary))
        except Rejected as error:
            self.refuse(error)


def main():
    if len(sys.argv) != 4 or not sys.argv[2] or not sys.argv[3]:
        print("usage: receiver.py <spool-folder> <tailscale-dns-name> <owner-login>", file=sys.stderr)
        return 2
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    server.daemon_threads = True
    server.spool = Path(sys.argv[1])
    server.dns_name, server.owner = sys.argv[2].rstrip(".").lower(), sys.argv[3].lower()
    print("Listening on 127.0.0.1:%d for %s" % (PORT, server.dns_name), file=sys.stderr, flush=True)
    server.serve_forever()
    return 0


if __name__ == "__main__":
    sys.exit(main())
