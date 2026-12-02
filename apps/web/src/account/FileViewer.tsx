import { useEffect, useRef, useState } from 'react';
import { API_BASE } from '../api/client';
import { Icon } from './icons';
import {
  DOWNLOAD_FAILED,
  TOO_MANY_DOWNLOADS,
  canShareFiles,
  downloadPdf,
  shareFile,
  type DownloadResult,
} from './download';

export type ViewerFileType = 'pdf' | 'jpeg' | 'png';

const MIME: Record<ViewerFileType, string> = {
  pdf: 'application/pdf',
  jpeg: 'image/jpeg',
  png: 'image/png',
};

/**
 * Ruling 401: the ONE file viewer of the web, for a letter's files and for an invoice, credit
 * note or goods return PDF. The file opens ON the page: a PDF in a frame (the browser's own PDF
 * view, the API answer marked inline and framable by the portal only), a picture as an image.
 * Download keeps the saved copy (and its usage event); Share appears where the browser can hand
 * a file to the system share sheet. `viewPath` and `downloadPath` are API paths (`/letters/...`).
 * Nothing is kept: no browser storage; the frame loads straight from the API with `no-store`.
 */
export function FileViewer({
  title,
  type,
  viewPath,
  downloadPath,
  fileName,
  onDownloaded,
}: {
  title: string;
  type: ViewerFileType;
  viewPath: string;
  downloadPath: string;
  fileName: string;
  onDownloaded?: () => void;
}) {
  const [busy, setBusy] = useState<'' | 'download' | 'share'>('');
  const [error, setError] = useState('');
  const [share] = useState(canShareFiles);
  const [failed, setFailed] = useState(false);
  const live = useRef(true);
  useEffect(
    () => () => {
      live.current = false;
    },
    [],
  );

  const run = async (what: 'download' | 'share') => {
    if (busy !== '') return;
    setBusy(what);
    setError('');
    let r: DownloadResult;
    try {
      r =
        what === 'download'
          ? await downloadPdf(downloadPath, fileName, MIME[type])
          : await shareFile(downloadPath, fileName, MIME[type], title);
    } catch {
      r = 'failed';
    }
    if (!live.current) return;
    setBusy('');
    if (r === 'rate_limited') setError(TOO_MANY_DOWNLOADS);
    else if (r === 'failed')
      setError(type === 'pdf' ? DOWNLOAD_FAILED : 'The file could not be downloaded. Try again.');
    else onDownloaded?.();
  };

  const src = `${API_BASE}${viewPath}`;
  return (
    <figure className="fv" aria-label={title}>
      <div className="fv-bar">
        <span className="fv-name" title={fileName}>
          <Icon name={type === 'pdf' ? 'documents' : 'box'} size={18} />
          {fileName}
        </span>
        <span className="fv-acts">
          <button
            type="button"
            className="dd-btn primary fv-btn"
            aria-busy={busy === 'download' ? 'true' : undefined}
            disabled={busy !== ''}
            onClick={() => void run('download')}
          >
            <Icon name="download" size={18} />
            Download
          </button>
          {share && (
            <button
              type="button"
              className="dd-btn fv-btn"
              aria-busy={busy === 'share' ? 'true' : undefined}
              disabled={busy !== ''}
              onClick={() => void run('share')}
            >
              <Icon name="share" size={18} />
              Share
            </button>
          )}
        </span>
      </div>
      {error && (
        <p className="msg bad fv-err" role="alert">
          {error}
        </p>
      )}
      <div className={type === 'pdf' ? 'fv-page fv-pdf' : 'fv-page fv-img'}>
        {failed ? (
          <p className="empty">This file could not be shown here. Use Download.</p>
        ) : type === 'pdf' ? (
          <iframe className="fv-frame" src={src} title={title} />
        ) : (
          <img className="fv-pic" src={src} alt={title} onError={() => setFailed(true)} />
        )}
      </div>
    </figure>
  );
}
