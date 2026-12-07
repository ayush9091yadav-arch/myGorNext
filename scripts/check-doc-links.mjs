#!/usr/bin/env node
// Docs check: every relative link in every tracked Markdown file points at a file or folder that
// exists, and a #anchor on a Markdown target matches one of its headings.
// Run: node scripts/check-doc-links.mjs   (from the repo root; no dependencies)
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const files = execFileSync('git', ['ls-files', '*.md'], { cwd: root, encoding: 'utf8' })
  .split('\n')
  .filter(Boolean);

/** GitHub's heading slug: lower case, drop punctuation, spaces to hyphens. */
const slug = (h) =>
  h
    .trim()
    .toLowerCase()
    .replace(/[`*_~]/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s/g, '-');

const anchorsOf = (path) => {
  const out = new Set();
  let fence = false;
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (/^\s*```/.test(line)) fence = !fence;
    if (fence) continue;
    const m = /^#{1,6}\s+(.*)$/.exec(line);
    if (m) out.add(slug(m[1]));
  }
  return out;
};

let bad = 0;
let checked = 0;
for (const file of files) {
  const abs = resolve(root, file);
  let text = readFileSync(abs, 'utf8');
  text = text.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
  for (const m of text.matchAll(/\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    const target = m[1];
    if (/^([a-z][a-z0-9+.-]*:|\/\/|mailto:)/i.test(target)) continue; // external
    const [pathPart, anchor] = target.split('#');
    const dest = pathPart === '' ? abs : resolve(dirname(abs), decodeURIComponent(pathPart));
    checked += 1;
    if (!existsSync(dest)) {
      bad += 1;
      console.error(`${file}: broken link ${target}`);
      continue;
    }
    if (anchor && statSync(dest).isFile() && dest.endsWith('.md')) {
      if (!anchorsOf(dest).has(anchor.toLowerCase())) {
        bad += 1;
        console.error(`${file}: no heading for anchor ${target}`);
      }
    }
  }
}
if (bad > 0) {
  console.error(`\n${bad} broken link(s).`);
  process.exit(1);
}
console.log(`check-doc-links: ${checked} relative links in ${files.length} files are fine.`);
