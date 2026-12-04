import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAKE_CERTS = fileURLToPath(new URL('../../../../infra/tls/make-certs.sh', import.meta.url));

export interface TestCa {
  dir: string;
  ca: string;
  cert: string;
  key: string;
  cleanup: () => void;
}

/**
 * TEST ONLY: a throw-away private CA and a server certificate (SAN IP 127.0.0.1, DNS localhost),
 * made with the repo's own infra/tls/make-certs.sh (needs openssl) in a fresh temp directory.
 * Nothing is committed; cleanup() deletes the keys.
 */
export function makeTestCa(prefix = 'mg-prov-tls-'): TestCa {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  execFileSync('bash', [MAKE_CERTS, dir, '127.0.0.1', 'localhost'], { stdio: 'ignore' });
  return {
    dir,
    ca: join(dir, 'ca.crt'),
    cert: join(dir, 'server.crt'),
    key: join(dir, 'server.key'),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}
