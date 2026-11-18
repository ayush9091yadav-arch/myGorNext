#!/bin/sh
# nginx entrypoint step 15 (before 20-envsubst-on-templates.sh): SLIDES_CDN_ORIGIN goes into the
# CSP header unquoted, so it must be one exact https origin (lowercase host, optional port, no
# path, quotes, ";" or spaces) or empty. Anything else stops nginx before the template is rendered
# (12c review M3). The API and the admin CLI check the same value in their config.
set -eu
origin="${SLIDES_CDN_ORIGIN:-}"
[ -z "$origin" ] && exit 0
# grep -x matches line by line, so a second line must be refused first (final review M5).
nl='
'
case "$origin" in
*"$nl"*)
  echo "$0: SLIDES_CDN_ORIGIN must be one line; refusing to start" >&2
  exit 1
  ;;
esac
if printf '%s' "$origin" |
  grep -Eqx 'https://[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(:[0-9]{1,5})?'; then
  exit 0
fi
echo "$0: SLIDES_CDN_ORIGIN must be one https origin like https://cdn.example.com (no path, quotes, ';' or spaces); refusing to start" >&2
exit 1
