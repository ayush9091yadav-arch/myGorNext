import { beforeEach, describe, expect, it, vi } from 'vitest';

/** An in-memory stand-in for expo-file-system's cache folder. */
const fsState = {
  dirs: new Set<string>(),
  files: new Map<string, Uint8Array>(),
  log: [] as string[],
};
vi.mock('expo-file-system', () => {
  class Directory {
    uri: string;
    constructor(base: { uri: string } | string, name: string) {
      this.uri = `${typeof base === 'string' ? base : base.uri}/${name}`;
    }
    get exists() {
      return fsState.dirs.has(this.uri);
    }
    create() {
      fsState.dirs.add(this.uri);
      fsState.log.push(`mkdir ${this.uri}`);
    }
    delete() {
      fsState.dirs.delete(this.uri);
      for (const k of [...fsState.files.keys()])
        if (k.startsWith(this.uri)) fsState.files.delete(k);
      fsState.log.push(`rm ${this.uri}`);
    }
  }
  class File {
    uri: string;
    constructor(dir: { uri: string }, name: string) {
      this.uri = `${dir.uri}/${name}`;
    }
    create() {
      fsState.files.set(this.uri, new Uint8Array());
    }
    write(b: Uint8Array) {
      fsState.files.set(this.uri, b);
      fsState.log.push(`write ${this.uri} ${b.length}`);
      return Promise.resolve();
    }
    preview(o: { mimeType: string }) {
      fsState.log.push(`preview ${this.uri} ${o.mimeType}`);
      return Promise.resolve();
    }
  }
  return { Directory, File, Paths: { cache: { uri: 'file:///cache' } } };
});
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { apiBaseUrl: 'https://my.gronext.in' } } },
}));
const secure = new Map<string, string>();
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'W',
  getItemAsync: async (k: string) => secure.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void secure.set(k, v),
  deleteItemAsync: async (k: string) => void secure.delete(k),
}));

const pdf = await import('../src/account/pdf');
const client = await import('../src/api/client');

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fsState.dirs.clear();
  fsState.files.clear();
  fsState.log = [];
  secure.clear();
  secure.set('sid', 'sid-1');
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

const pdfRes = (name = 'IN-5001.pdf') =>
  new Response(new Uint8Array([37, 80, 68, 70]), {
    status: 200,
    headers: {
      'content-type': 'application/pdf',
      'content-disposition': `attachment; filename="${name}"`,
    },
  });

describe('PDFs in the app (Ruling 135)', () => {
  it('GETs with the bearer, empties the folder, writes one file and opens the viewer', async () => {
    fsState.dirs.add('file:///cache/pdf');
    fsState.files.set('file:///cache/pdf/old.pdf', new Uint8Array([1]));
    fetchMock.mockResolvedValueOnce(pdfRes());
    expect(await pdf.openPdf('/documents/abc/pdf', 'IN-5001.pdf')).toBe('ok');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://my.gronext.in/v1/documents/abc/pdf');
    const h = new Headers(init.headers);
    expect(h.get('authorization')).toBe('Bearer sid-1');
    expect(h.get('accept')).toBe('application/pdf');
    expect(init.credentials).toBe('omit');
    expect(fsState.log).toEqual([
      'rm file:///cache/pdf',
      'mkdir file:///cache/pdf',
      'write file:///cache/pdf/IN-5001.pdf 4',
      'preview file:///cache/pdf/IN-5001.pdf application/pdf',
    ]);
    expect([...fsState.files.keys()]).toEqual(['file:///cache/pdf/IN-5001.pdf']);
  });

  it('429 says too many downloads; other failures say it could not be opened', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 429 }));
    const r = await pdf.openPdf('/ledger/pdf?from=2026-04-01&to=2026-11-19', 'ledger.pdf');
    expect(r).toBe('rate_limited');
    expect(pdf.pdfMessage(r)).toBe('Too many downloads. Try again later.');
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 404 }));
    expect(await pdf.openPdf('/documents/x/pdf', 'x.pdf')).toBe('failed');
    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    expect(pdf.pdfMessage(await pdf.openPdf('/documents/x/pdf', 'x.pdf'))).toBe(
      'The PDF could not be opened. Try again.',
    );
    expect(fsState.files.size).toBe(0);
  });

  it('a 401 ends the session on this phone', async () => {
    const hook = vi.fn();
    client.setOnUnauthenticated(hook);
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 401 }));
    expect(await pdf.openPdf('/documents/x/pdf', 'x.pdf')).toBe('failed');
    expect(secure.has('sid')).toBe(false);
    expect(hook).toHaveBeenCalledTimes(1);
    client.setOnUnauthenticated(null);
  });

  it('file names are plain; the server name wins when it is plain', async () => {
    expect(pdf.safePdfName('IN-5001.pdf')).toBe('IN-5001.pdf');
    expect(pdf.safePdfName('../../etc/passwd')).toBe('etc-passwd.pdf');
    expect(pdf.safePdfName('')).toBe('document.pdf');
    expect(client.dispositionName('attachment; filename="a/b.pdf"')).toBeNull();
    fetchMock.mockResolvedValueOnce(pdfRes('ledger-2026-04-01-2026-11-19.pdf'));
    await pdf.openPdf('/ledger/pdf?from=2026-04-01&to=2026-11-19', 'fallback.pdf');
    expect(fsState.files.has('file:///cache/pdf/ledger-2026-04-01-2026-11-19.pdf')).toBe(true);
  });

  it('clearPdfs empties the folder and never throws', () => {
    fsState.dirs.add('file:///cache/pdf');
    pdf.clearPdfs();
    expect(fsState.dirs.size).toBe(0);
    expect(() => pdf.clearPdfs()).not.toThrow();
  });
});
