import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// Owner 03-12-2026: partners read "store", never "firm" (Gujarati and Hindi forms too). Code
// identifiers, API fields, URLs, class names, SQL and internal docs keep the word; this test
// reads the TEXT a partner can see (string literals and JSX text in the shared package, the web
// app, the phone app, the API's error messages and the worker's message texts).
const root = join(import.meta.dirname, '../../..');
const DIRS = [
  'packages/shared/src',
  'apps/web/src',
  'apps/mobile/src',
  'apps/api/src',
  'apps/sync-worker/src/notify/message-dispatcher.ts',
  'apps/sync-worker/src/notify/messages.ts',
];
// Public legal texts are owned by the legal change (privacy policy, terms, the full notice).
const SKIP = [
  /^apps\/web\/src\/privacy\//,
  /^apps\/web\/src\/terms\//,
  /^packages\/shared\/src\/privacy-notice\.ts$/,
];
// The word as a word: not inside an identifier, a path, a class name or a dotted key.
const FIRM = /(?<![\w./:-])firms?(?![\w./-])|firm['’’]s|ફર્મ|फर्म/i;
const SQL = /\b(SELECT|INSERT INTO|UPDATE|DELETE FROM|WITH)\b|redis\.call/;
// Object keys and discriminators spelled as the bare lowercase word are not text.
const BARE = new Set(['firm', 'firms']);

function problems(file: string, src: string): string[] {
  const sf = ts.createSourceFile(
    file,
    src,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const out: string[] = [];
  const visit = (n: ts.Node) => {
    let text: string | null = null;
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) text = n.text;
    else if (ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) text = n.text;
    else if (ts.isJsxText(n)) text = n.text;
    if (text !== null) {
      const t = text.trim();
      if (FIRM.test(t) && !BARE.has(t) && !SQL.test(t)) {
        const { line } = sf.getLineAndCharacterOfPosition(n.getStart());
        out.push(`${file}:${line + 1}  ${t.replace(/\s+/g, ' ').slice(0, 100)}`);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

describe('partner-visible texts say "store", never "firm" (owner 03-12-2026)', () => {
  const files = execSync(`git ls-files ${DIRS.join(' ')}`, { cwd: root })
    .toString()
    .split('\n')
    .filter((f) => /\.tsx?$/.test(f) && !SKIP.some((s) => s.test(f)));

  it('scans real files', () => {
    expect(files.length).toBeGreaterThan(200);
  });

  it('no string or JSX text in shared, web, phone, API or worker messages says firm', () => {
    const found = files.flatMap((f) => problems(f, readFileSync(join(root, f), 'utf8')));
    expect(found).toEqual([]);
  });

  it('the static delete-account page says store too', () => {
    const html = readFileSync(join(root, 'apps/web/delete-account.html'), 'utf8');
    expect(FIRM.test(html)).toBe(false);
  });

  it('the checker itself sees the word in text and ignores identifiers', () => {
    const src = [
      "const a = 'Choose a firm';",
      "const b = 'firm-line is-one';",
      "const c = '/me/firm';",
      "const d = 'firm.switch';",
      "const e = 'your firm’s orders';",
      "const f = 'SELECT 1 FROM core.firm f';",
      "const g = 'firm';",
      'const h = `Firm: ${x}`;',
    ].join('\n');
    const lines = problems('x.ts', src).map((p) => p.split('  ')[0]);
    expect(lines).toEqual(['x.ts:1', 'x.ts:5', 'x.ts:8']);
  });
});
