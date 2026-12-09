#!/usr/bin/env bash
# Tests infra/monitor/worker-watch.py with a fake `docker` and --dry-run (no mail is sent).
# Usage: infra/test/worker-watch.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
fail() { echo "FAIL: $*" >&2; exit 1; }
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cat > "$tmp/docker" <<'SH'
#!/bin/sh
case "$(cat "$FAKE_STATE")" in
  ok) echo '{"Running":true,"Restarting":false,"ExitCode":0,"Health":{"Status":"healthy"}}' ;;
  unhealthy) echo '{"Running":true,"Restarting":false,"ExitCode":0,"Health":{"Status":"unhealthy"}}' ;;
  exited) echo '{"Running":false,"Restarting":false,"ExitCode":137}' ;;
  restarting) echo '{"Running":true,"Restarting":true,"ExitCode":1}' ;;
  *) echo "Error: No such object" >&2; exit 1 ;;
esac
SH
chmod +x "$tmp/docker"
export FAKE_STATE="$tmp/state" WATCH_DOCKER="$tmp/docker" WATCH_STATE_FILE="$tmp/watch.json"
export ALERT_EMAILS=ops@example.test MAIL_FROM=noreply@example.test SMTP_URL='smtp://user:s3cret@mail.invalid:587'
run() { echo "$1" > "$tmp/state"; python3 -I infra/monitor/worker-watch.py --dry-run || true; }

out=$(run ok); grep -q 'worker ok' <<<"$out" || fail "ok: $out"
grep -q DRY-RUN <<<"$out" && fail "ok sends nothing"
out=$(run unhealthy); grep -q DRY-RUN <<<"$out" && fail "one bad check sends nothing"
out=$(run unhealthy); grep -q 'Subject: \[myGroNext\] sync worker down: unhealthy' <<<"$out" || fail "second bad check mails: $out"
out=$(run exited); grep -q DRY-RUN <<<"$out" && fail "no repeat within 6 hours"
out=$(run ok); grep -q 'sync worker recovered' <<<"$out" || fail "recovered mail: $out"
out=$(run ok); grep -q DRY-RUN <<<"$out" && fail "recovered mail once"
run missing >/dev/null; out=$(run restarting); grep -q 'sync worker down: restarting' <<<"$out" || fail "restarting: $out"
run ok >/dev/null; run exited >/dev/null; out=$(run exited); grep -q 'not running (exit code 137)' <<<"$out" || fail "exited: $out"
grep -q s3cret <<<"$out" && fail "a password was printed"
echo "worker-watch: all checks passed"
