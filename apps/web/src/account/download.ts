import { API_BASE, assertApiPath, notifyUnauthenticated } from '../api/client';

export type DownloadResult = 'ok' | 'rate_limited' | 'failed';

/** Shown for a 429 from either PDF route. */
export const TOO_MANY_DOWNLOADS = 'Too many downloads. Try again later.';
export const DOWNLOAD_FAILED = 'The PDF could not be downloaded. Try again.';

/** The file name from `content-disposition: attachment; filename="x.pdf"`, if safe. */
function fileName(header: string | null, fallback: string): string {
  const m = header ? /filename="([^"/\\]+)"/i.exec(header) : null;
  return m?.[1] ?? fallback;
}

/**
 * GET a PDF from the API (session cookie sent, like `api/client`; a GET needs no CSRF header)
 * and hand it to the browser as a file: blob, object URL, a temporary `a[download]`, revoke.
 * Nothing is kept: no browser storage, the object URL is revoked once the save has started.
 */
export async function downloadPdf(
  path: string,
  fallbackName: string,
  accept = 'application/pdf',
): Promise<DownloadResult> {
  const got = await fetchFile(path, fallbackName, accept);
  if (typeof got === 'string') return got;
  const { blob, name } = got;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  a.hidden = true;
  document.body.append(a);
  a.click();
  a.remove();
  // Some browsers read the URL after click() returns; give them a moment before revoking.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'ok';
}

/** GET one file of the API as a blob with its safe file name (the session cookie sent). */
export async function fetchFile(
  path: string,
  fallbackName: string,
  accept: string,
): Promise<{ blob: Blob; name: string } | Exclude<DownloadResult, 'ok'>> {
  assertApiPath(path);
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method: 'GET',
      credentials: 'include',
      headers: { accept },
    });
  } catch {
    return 'failed';
  }
  if (res.status === 429) return 'rate_limited';
  if (res.status === 401) {
    notifyUnauthenticated();
    return 'failed';
  }
  if (!res.ok) return 'failed';
  try {
    const blob = await res.blob();
    return { blob, name: fileName(res.headers.get('content-disposition'), fallbackName) };
  } catch {
    return 'failed';
  }
}

/** Whether this browser can hand a file to the system share sheet (a phone browser, mostly). */
export function canShareFiles(): boolean {
  try {
    const probe = new File([''], 'x.pdf', { type: 'application/pdf' });
    return (
      typeof navigator.share === 'function' && navigator.canShare?.({ files: [probe] }) === true
    );
  } catch {
    return false;
  }
}

/** Share one file of the API through the system share sheet ('ok' also when the person cancels). */
export async function shareFile(
  path: string,
  fallbackName: string,
  accept: string,
  title: string,
): Promise<DownloadResult> {
  const got = await fetchFile(path, fallbackName, accept);
  if (typeof got === 'string') return got;
  try {
    await navigator.share({ title, files: [new File([got.blob], got.name, { type: accept })] });
  } catch (err) {
    if (!(err instanceof DOMException && err.name === 'AbortError')) return 'failed';
  }
  return 'ok';
}
