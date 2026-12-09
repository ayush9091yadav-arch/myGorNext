#!/usr/bin/env python3
"""Host-side watch of the myGroNext sync worker (push review 09-12-2026, finding 6).

The worker sends every alert e-mail itself, so a dead worker cannot tell anyone. This script runs
on the host every 5 minutes (systemd timer, infra/monitor/systemd/) and asks Docker about the
worker container. It e-mails ALERT_EMAILS when the container is missing, not running, restarting
or `unhealthy` (the worker's /health answers 503 when a job loop has stalled) on two checks in a
row, repeats every WATCH_REPEAT_HOURS while that lasts, and sends one "recovered" e-mail after.

Python standard library only. Settings come from the environment (the systemd unit reads the
server's settings file): SMTP_URL, MAIL_FROM, ALERT_EMAILS, and optionally WATCH_CONTAINER
(default mygronext-sync-worker-1), WATCH_STATE_FILE, WATCH_REPEAT_HOURS (default 6) and
WATCH_DOCKER (default docker). The mail names the container and the state only; never a
password, token or address is printed. `--dry-run` prints the mail instead of sending it.
"""
import json
import os
import smtplib
import ssl
import subprocess
import sys
import time
from email.message import EmailMessage
from urllib.parse import unquote, urlsplit

BAD_IN_A_ROW = 2


def inspect(docker: str, container: str) -> str:
    """'ok', or a short fixed description of what is wrong."""
    try:
        out = subprocess.run(
            [docker, "inspect", "--format", "{{json .State}}", container],
            capture_output=True, text=True, timeout=30, check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return "docker did not answer"
    if out.returncode != 0:
        return "container not found"
    try:
        st = json.loads(out.stdout)
    except ValueError:
        return "docker answered something unreadable"
    if st.get("Restarting"):
        return "restarting (crash loop)"
    if not st.get("Running"):
        return "not running (exit code %s)" % int(st.get("ExitCode") or 0)
    health = (st.get("Health") or {}).get("Status")
    if health == "unhealthy":
        return "unhealthy (a job loop has stalled, or /health does not answer)"
    return "ok"


def load(path: str) -> dict:
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def save(path: str, state: dict) -> None:
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(state, f)
    os.replace(tmp, path)


def send(subject: str, body: str, dry: bool) -> None:
    to = [a.strip() for a in os.environ.get("ALERT_EMAILS", "").split(",") if a.strip()]
    sender = os.environ.get("MAIL_FROM", "")
    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = sender
    msg["To"] = ", ".join(to)
    msg.set_content(body)
    if dry:
        print("DRY-RUN mail to %d recipient(s)\nSubject: %s\n\n%s" % (len(to), subject, body))
        return
    if not to or not sender:
        raise SystemExit("ALERT_EMAILS and MAIL_FROM must be set")
    u = urlsplit(os.environ.get("SMTP_URL", ""))
    if u.scheme not in ("smtp", "smtps") or not u.hostname:
        raise SystemExit("SMTP_URL must be smtp:// or smtps://")
    ctx = ssl.create_default_context()
    if u.scheme == "smtps":
        s = smtplib.SMTP_SSL(u.hostname, u.port or 465, timeout=30, context=ctx)
    else:
        s = smtplib.SMTP(u.hostname, u.port or 587, timeout=30)
        s.ehlo()
        if s.has_extn("starttls"):
            s.starttls(context=ctx)
            s.ehlo()
    try:
        if u.username:
            s.login(unquote(u.username), unquote(u.password or ""))
        s.send_message(msg)
    finally:
        s.quit()


def main() -> int:
    dry = "--dry-run" in sys.argv[1:]
    container = os.environ.get("WATCH_CONTAINER", "mygronext-sync-worker-1")
    docker = os.environ.get("WATCH_DOCKER", "docker")
    path = os.environ.get(
        "WATCH_STATE_FILE",
        os.path.join(os.environ.get("STATE_DIRECTORY", "/tmp"), "mygronext-worker-watch.json"),
    )
    repeat = float(os.environ.get("WATCH_REPEAT_HOURS", "6")) * 3600
    now = time.time()
    state = load(path)
    what = inspect(docker, container)
    when = time.strftime("%d-%m-%Y %H:%M", time.localtime(now))
    if what == "ok":
        if state.get("alerted_at"):
            send(
                "[myGroNext] sync worker recovered",
                "The sync worker container %s is running and healthy again (%s).\n" % (container, when),
                dry,
            )
        save(path, {})
        print("worker ok")
        return 0
    bad = int(state.get("bad", 0)) + 1
    state["bad"] = bad
    last = float(state.get("alerted_at") or 0)
    if bad >= BAD_IN_A_ROW and now - last >= repeat:
        send(
            "[myGroNext] sync worker down: %s" % what,
            "The sync worker container %s is %s (checked %s, %d checks in a row).\n\n"
            "While it is down: no push, no notification e-mail, no login code, no alert e-mail,\n"
            "no SAP or Sales Connect sync.\n\n"
            "Look: ./dc.sh ps; ./dc.sh logs --since 30m sync-worker;\n"
            "journalctl -t mygronext-sync-worker --since -2h -o cat | tail -50\n"
            "(docs/operations/monitoring-and-alerts.md, 'The worker is down').\n" % (container, what, when, bad),
            dry,
        )
        state["alerted_at"] = now
    save(path, state)
    print("worker %s (%d in a row)" % (what, bad))
    return 1


if __name__ == "__main__":
    sys.exit(main())
