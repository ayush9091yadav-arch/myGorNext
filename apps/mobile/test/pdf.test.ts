import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** An in-memory stand-in for expo-file-system's cache folder. */
const fsState = {
  dirs: new Set<string>(),
  files: new Map<string, Uint8Array>(),
  log: [] as string[],
  onWrite: null as (() => void) | null,
  previewFails: false,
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
      fsState.onWrite?.();
      return Promise.resolve();
    }
    preview(o: { mimeType: string }) {
      if (fsState.previewFails) return Promise.reject(new Error('no viewer'));
      fsState.log.push(`preview ${this.uri} ${o.mimeType}`);
      return Promise.resolve();
    }
  }
  return { Directory, File, Paths: { cache: { uri: 'file:///cache' } } };
});
const shared = { calls: [] as [string, { mimeType?: string; UTI?: string }][], fails: false };
vi.mock('expo-sharing', () => ({
  shareAsync: (uri: string, o: { mimeType?: string; UTI?: string }) => {
    if (shared.fails) return Promise.reject(new Error('no share'));
    shared.calls.push([uri, o]);
    return Promise.resolve();
  },
}));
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
const firm = await import('../src/auth/firm-switch');

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fsState.dirs.clear();
  fsState.files.clear();
  fsState.log = [];
  fsState.onWrite = null;
  fsState.previewFails = false;
  shared.calls = [];
  shared.fails = false;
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

  it('Share fetches into the same cache folder and hands the file to the share sheet (Ruling 219)', async () => {
    fetchMock.mockResolvedValueOnce(pdfRes('CN-7001.pdf'));
    expect(await pdf.openPdf('/documents/cn/pdf', 'c.pdf', 'share')).toBe('ok');
    expect(shared.calls).toEqual([
      [
        'file:///cache/pdf/CN-7001.pdf',
        expect.objectContaining({ mimeType: 'application/pdf', UTI: 'com.adobe.pdf' }),
      ],
    ]);
    expect(fsState.log.some((l) => l.startsWith('preview'))).toBe(false);
    shared.fails = true;
    fetchMock.mockResolvedValueOnce(pdfRes());
    const r = await pdf.openPdf('/documents/abc/pdf', 'x.pdf', 'share');
    expect(r).toBe('failed');
    expect(pdf.pdfMessage(r, 'share')).toBe('The PDF could not be shared. Try again.');
    expect(fsState.files.size).toBe(0);
  });

  it('Ruling 401: a letter picture goes the same way, with its own type and extension', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), {
        status: 200,
        headers: { 'content-disposition': 'attachment; filename="Poster.png"' },
      }),
    );
    expect(await pdf.openPdf('/letters/l/files/f?as=download', 'x.png', 'share', 'png')).toBe('ok');
    const h = new Headers((fetchMock.mock.calls[0] as [string, RequestInit])[1].headers);
    expect(h.get('accept')).toBe('image/png');
    expect(shared.calls).toEqual([
      [
        'file:///cache/pdf/Poster.png',
        expect.objectContaining({ mimeType: 'image/png', UTI: 'public.png' }),
      ],
    ]);
    expect(pdf.safePdfName('Price list.JPEG', 'jpeg')).toBe('Price-list.jpg');
    expect(pdf.safePdfName('IN 5001.pdf')).toBe('IN-5001.pdf');
  });

  // Ruling 416: the offer explainer's image card goes the same way, through the same folder.
  it('shareImage writes the PNG into the emptied cache folder and hands it to the share sheet', async () => {
    fsState.dirs.add('file:///cache/pdf');
    fsState.files.set('file:///cache/pdf/old.pdf', new Uint8Array([1]));
    expect(await pdf.shareImage(new Uint8Array([137, 80, 78, 71]), 'HP Victus 15 / Laptop')).toBe(
      'ok',
    );
    expect([...fsState.files.keys()]).toEqual(['file:///cache/pdf/HP-Victus-15-Laptop.png']);
    expect(shared.calls).toEqual([
      [
        'file:///cache/pdf/HP-Victus-15-Laptop.png',
        { mimeType: 'image/png', UTI: 'public.png', dialogTitle: 'HP-Victus-15-Laptop.png' },
      ],
    ]);
    shared.fails = true;
    expect(await pdf.shareImage(new Uint8Array([1]), 'x')).toBe('failed');
    expect(fsState.files.size).toBe(0); // nothing left behind
  });

  it('cachePhoto (Ruling 450): the catalogue photo with the bearer, into the emptied folder', async () => {
    fsState.dirs.add('file:///cache/pdf');
    fsState.files.set('file:///cache/pdf/old.pdf', new Uint8Array([1]));
    fetchMock.mockResolvedValueOnce(
      new Response(new Uint8Array([0xff, 0xd8, 0xff]), {
        status: 200,
        headers: { 'content-type': 'image/jpeg' },
      }),
    );
    const uri = await pdf.cachePhoto('/catalogue/photos/ph-1?size=full', 'HP-Laptop-14.jpg');
    expect(uri).toBe('file:///cache/pdf/HP-Laptop-14.jpg');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://my.gronext.in/v1/catalogue/photos/ph-1?size=full');
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer sid-1');
    expect([...fsState.files.keys()]).toEqual(['file:///cache/pdf/HP-Laptop-14.jpg']);
    expect(shared.calls).toEqual([]); // React Native's Share opens the sheet, not expo-sharing
    fetchMock.mockResolvedValueOnce(new Response('', { status: 404 }));
    expect(await pdf.cachePhoto('/catalogue/photos/gone?size=full', 'x.jpg')).toBeNull();
  });

  it('429 says too many downloads; other failures say it could not be opened', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 429 }));
    const r = await pdf.openPdf('/documents/in/pdf', 'in.pdf');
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
    fetchMock.mockResolvedValueOnce(pdfRes('GR-2026-11-19.pdf'));
    await pdf.openPdf('/documents/gr/pdf', 'fallback.pdf');
    expect(fsState.files.has('file:///cache/pdf/GR-2026-11-19.pdf')).toBe(true);
  });

  it('clearPdfs empties the folder and never throws', () => {
    fsState.dirs.add('file:///cache/pdf');
    pdf.clearPdfs();
    expect(fsState.dirs.size).toBe(0);
    expect(() => pdf.clearPdfs()).not.toThrow();
  });

  it('a PDF still on its way at sign-out or a firm switch is never written or opened', async () => {
    let answer!: (r: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise<Response>((res) => (answer = res)));
    const opening = pdf.openPdf('/documents/abc/pdf', 'IN-5001.pdf');
    await Promise.resolve();
    pdf.clearPdfs(); // sign-out, or the firm switch
    answer(pdfRes());
    expect(await opening).toBe('failed');
    expect(fsState.files.size).toBe(0);
    expect(fsState.log.filter((l) => /^(write|preview)/.test(l))).toEqual([]);
  });

  it('cleared while the file is being written: the file is removed and not opened', async () => {
    fetchMock.mockResolvedValueOnce(pdfRes());
    fsState.onWrite = () => pdf.clearPdfs();
    expect(await pdf.openPdf('/documents/abc/pdf', 'IN-5001.pdf')).toBe('failed');
    expect(fsState.files.size).toBe(0);
    expect(fsState.log.some((l) => l.startsWith('preview'))).toBe(false);
  });

  it('a PDF the viewer could not open is not left in the folder', async () => {
    fetchMock.mockResolvedValueOnce(pdfRes());
    fsState.previewFails = true;
    expect(await pdf.openPdf('/documents/abc/pdf', 'IN-5001.pdf')).toBe('failed');
    expect(fsState.files.size).toBe(0);
    expect(fsState.dirs.size).toBe(0);
  });
});

describe('opening another firm (Rulings 135, 136)', () => {
  const OTHER = { id: '1c9f3b0e-4d2e-4f60-9b8c-2d3e4f5a6b7c', name: 'Shree Traders II' };
  const switched = () =>
    new Response(JSON.stringify({ firm: OTHER, role: 'viewer', token: 'sid-2' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });

  it('drops the old firm tree and its PDFs before /me is read with the new bearer', async () => {
    fsState.dirs.add('file:///cache/pdf');
    fsState.files.set('file:///cache/pdf/IN-5001.pdf', new Uint8Array([1]));
    fetchMock.mockResolvedValueOnce(switched());
    const steps: string[] = [];
    const ok = await firm.openFirm(OTHER.id, {
      drop: () => {
        steps.push(`drop sid=${secure.get('sid')} files=${fsState.files.size}`);
      },
      // `/me` fails (offline): the old tree is already gone, so nothing of the new firm can
      // show under the old firm's name and role.
      reload: async () => {
        steps.push('reload');
      },
    });
    expect(ok).toBe(true);
    expect(steps).toEqual(['drop sid=sid-2 files=0', 'reload']);
  });

  it('a refused switch keeps the tree, the session and the folder as they were', async () => {
    fsState.dirs.add('file:///cache/pdf');
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 403 }));
    const drop = vi.fn();
    const reload = vi.fn(async () => undefined);
    expect(await firm.openFirm(OTHER.id, { drop, reload })).toBe(false);
    expect(drop).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    expect(secure.get('sid')).toBe('sid-1');
    expect(fsState.dirs.size).toBe(1);
  });

  it('the screens switch through the session, never straight through the login calls', () => {
    const read = (f: string) => readFileSync(join(import.meta.dirname, '../src', f), 'utf8');
    expect(read('Home.tsx')).not.toMatch(/login-api|clearPdfs/);
    expect(read('Home.tsx')).toMatch(/switchFirm(, clearCache)? \} = useSession\(\)/);
    expect(read('session.tsx')).toMatch(/openFirm\(firmId/);
    expect(read('session.tsx')).toMatch(/setState\(\{ status: 'loading' \}\)/);
  });
});
