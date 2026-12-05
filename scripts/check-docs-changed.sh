#!/usr/bin/env bash
# Docs check: a change under apps/, packages/ or infra/ must come with a change under docs/,
# README.md, AGENTS.md or CLAUDE.md. Waived by the PR label `no-docs-needed`, or by a line in the
# PR body that starts with "Docs: not needed —" followed by the reason.
#
# Inputs (environment): BASE_SHA and HEAD_SHA (the PR's base and head), PR_LABELS (labels, one
# per line or JSON), PR_BODY (the PR description). Passed through env, never into the shell text.
set -euo pipefail

base="${BASE_SHA:?BASE_SHA is required}"
head="${HEAD_SHA:-HEAD}"

changed="$(git diff --name-only "$base"..."$head")"
code="$(printf '%s\n' "$changed" | grep -E '^(apps|packages|infra)/' || true)"
docs="$(printf '%s\n' "$changed" | grep -E '^(docs/|README\.md$|AGENTS\.md$|CLAUDE\.md$|infra/README\.md$)' || true)"

if [ -z "$code" ]; then
  echo "docs check: no change under apps/, packages/ or infra/. Nothing to do."
  exit 0
fi
if [ -n "$docs" ]; then
  echo "docs check: code changed and docs changed too:"
  printf '%s\n' "$docs" | sed 's/^/  /'
  exit 0
fi
if printf '%s' "${PR_LABELS:-}" | grep -q 'no-docs-needed'; then
  echo "docs check: waived by the no-docs-needed label."
  exit 0
fi
if printf '%s\n' "${PR_BODY:-}" | grep -Eq '^[[:space:]]*(- \[[xX]\] )?Docs: not needed — ?[^[:space:]]+'; then
  echo "docs check: waived by the 'Docs: not needed —' line in the PR description."
  exit 0
fi
cat >&2 <<MSG
docs check FAILED.
Files changed under apps/, packages/ or infra/ but nothing under docs/ (or README.md, AGENTS.md):
$(printf '%s\n' "$code" | sed 's/^/  /')

Update the matching docs page (see the table in AGENTS.md), or, if no page is affected, add the
label "no-docs-needed" or a line "Docs: not needed — <reason>" to the PR description.
MSG
exit 1
