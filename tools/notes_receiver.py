#!/usr/bin/env python3
"""Receives short cooking notes that visitors leave on recipe pages.

    python3 notes_receiver.py <spool-folder> <tailscale-dns-name>

This is the only part of the cooking book meant to accept input from people other than
Zeev, so it is deliberately tiny and separate from the recipe receiver (receiver.py):

  - it accepts one thing: a short plain-text note about one recipe. No files, no links,
    no HTML, at most a few kilobytes;
  - it only ever writes small note files into its spool folder, and executes nothing;
  - it limits how many notes one sender, and everyone together, can leave;
  - tools/install_receiver.sh runs it inside a macOS sandbox that denies reading the
    user's files, writing outside the spool, starting programs and connecting out.

Notes are not published and change nothing by themselves. tools/inbox.py lists them and
Zeev decides, in conversation, what happens to each one (CLAUDE.md, "Process the inbox").
Every note is untrusted text from an unknown person. Standard library only; Python 3.9.
"""
import hashlib
import json
import os
import re
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PORT = 8788
SITE_ORIGIN = "https://cluadezeev-maker.github.io"
MAX_BODY_BYTES = 4096
MAX_TEXT_CHARS = 1000
MAX_NAME_CHARS = 40
PER_SENDER_PER_HOUR = 5
TOTAL_PER_DAY = 100
MAX_WAITING_NOTES = 300
SLUG = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")
LINK = re.compile(r"https?://|www\.", re.IGNORECASE)
CONTROL = re.compile(r"[\x00-\x09\x0b-\x1f\x7f]")
# Senders are told apart by a salted hash that changes on every restart; addresses are never stored.
SENDER_SALT = os.urandom(16)


class Refused(Exception):
    """A note that is not accepted. `reason` is a short code the recipe page turns into a message."""

    def __init__(self, status, reason):
        super().__init__(reason)
        self.status = status
        self.reason = reason


class Limits:
    """In-memory counters: notes per sender in the last hour, and notes from everyone today."""

    def __init__(self):
        self.lock = threading.Lock()
        self.by_sender = {}
        self.day = ""
        self.today = 0

    def admit(self, sender, now):
        with self.lock:
            day = time.strftime("%Y%m%d", time.localtime(now))
            if day != self.day:
                self.day, self.today = day, 0
            recent = [moment for moment in self.by_sender.get(sender, []) if now - moment < 3600]
            allowed = len(recent) < PER_SENDER_PER_HOUR and self.today < TOTAL_PER_DAY
            if allowed:
                recent.append(now)
                self.today += 1
            self.by_sender[sender] = recent
            # Forget senders with nothing in the last hour so the table cannot grow without bound.
            stale = [key for key, moments in self.by_sender.items() if not moments or now - moments[-1] >= 3600]
            for key in stale:
                del self.by_sender[key]
            return allowed


def clean_note(raw):
    """Validate the posted JSON and return the note to store. Raises Refused."""
    try:
        note = json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        raise Refused(400, "invalid")
    if not isinstance(note, dict) or note.get("website"):
        # "website" is a hidden field no person fills in; automated form-fillers do.
        raise Refused(400, "invalid")
    slug, version, amount = note.get("slug"), note.get("version"), note.get("amount")
    name, text = note.get("name", ""), note.get("text")
    if not (isinstance(slug, str) and len(slug) <= 80 and SLUG.match(slug)):
        raise Refused(400, "invalid")
    if not (isinstance(version, int) and not isinstance(version, bool) and 1 <= version <= 9999):
        raise Refused(400, "invalid")
    if amount is not None and not (
        isinstance(amount, (int, float)) and not isinstance(amount, bool) and 0 < amount <= 100000
    ):
        raise Refused(400, "invalid")
    if not isinstance(name, str) or not isinstance(text, str):
        raise Refused(400, "invalid")
    name, text = CONTROL.sub(" ", name).strip(), CONTROL.sub(" ", text).strip()
    if not text:
        raise Refused(400, "empty")
    if len(text) > MAX_TEXT_CHARS or len(name) > MAX_NAME_CHARS:
        raise Refused(400, "too_long")
    if LINK.search(text) or LINK.search(name):
        raise Refused(400, "links")
    return {"kind": "note", "slug": slug, "version": version, "amount": amount, "name": name, "text": text}


def save_note(spool, note, sender, now):
    waiting = sum(1 for entry in os.listdir(str(spool)) if entry.startswith("note_"))
    if waiting >= MAX_WAITING_NOTES:
        raise Refused(429, "full")
    note.update(submitted_at=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(now)), sender=sender)
    name = "note_%s_%s.txt" % (time.strftime("%Y%m%d-%H%M%S", time.localtime(now)), os.urandom(3).hex())
    partial = spool / ("." + name + ".partial")
    with open(os.open(str(partial), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as handle:
        handle.write(json.dumps(note, ensure_ascii=False, indent=2).encode("utf-8"))
    partial.rename(spool / name)


class Handler(BaseHTTPRequestHandler):
    server_version = "CookbookNotes"
    sys_version = ""
    timeout = 15

    def respond(self, status, payload=None):
        body = json.dumps(payload).encode() if payload is not None else b""
        self.send_response(status)
        self.send_header("Access-Control-Allow-Origin", SITE_ORIGIN)
        self.send_header("Vary", "Origin")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        if payload is not None:
            self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def host_is_ours(self):
        return (self.headers.get("Host") or "").split(":")[0].lower() == self.server.dns_name

    def do_OPTIONS(self):
        # Browsers ask first when a public page talks to a private-network address.
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", SITE_ORIGIN)
        self.send_header("Access-Control-Allow-Methods", "GET, POST")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Access-Control-Max-Age", "600")
        self.send_header("Vary", "Origin")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        # /ping lets a recipe page find out whether notes can be sent from where the visitor is.
        if self.host_is_ours() and self.path == "/ping":
            self.respond(204)
        else:
            self.respond(404, {"ok": False, "reason": "not_found"})

    def do_POST(self):
        self.close_connection = True
        try:
            if not self.host_is_ours() or self.path != "/note":
                raise Refused(404, "not_found")
            if self.headers.get("Origin") != SITE_ORIGIN:
                raise Refused(403, "origin")
            length = self.headers.get("Content-Length", "")
            if not length.isdigit() or int(length) > MAX_BODY_BYTES:
                raise Refused(413, "too_long")
            note = clean_note(self.rfile.read(int(length)))
            # Only the local Tailscale proxy can connect, so its forwarded address is the visitor's.
            address = (self.headers.get("X-Forwarded-For") or "unknown").split(",")[0].strip()
            sender = hashlib.sha256(SENDER_SALT + address.encode()).hexdigest()[:8]
            now = time.time()
            if not self.server.limits.admit(sender, now):
                raise Refused(429, "rate")
            save_note(self.server.spool, note, sender, now)
            self.respond(200, {"ok": True})
        except Refused as refusal:
            self.respond(refusal.status, {"ok": False, "reason": refusal.reason})


def main():
    if len(sys.argv) != 3 or not sys.argv[2]:
        print("usage: notes_receiver.py <spool-folder> <tailscale-dns-name>", file=sys.stderr)
        return 2
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    server.daemon_threads = True
    server.spool = Path(sys.argv[1])
    server.dns_name = sys.argv[2].rstrip(".").lower()
    server.limits = Limits()
    print("Notes receiver listening on 127.0.0.1:%d for %s" % (PORT, server.dns_name), file=sys.stderr, flush=True)
    server.serve_forever()
    return 0


if __name__ == "__main__":
    sys.exit(main())
