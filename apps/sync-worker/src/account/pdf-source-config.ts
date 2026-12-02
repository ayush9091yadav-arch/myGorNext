/**
 * The document PDF source the settings name (Ruling 283): Inkwell's S3 bucket, a directory in
 * development/test only, or none. Used by the worker and by `dist/cli/pdf-source.js`.
 */
import type { SyncConfig } from '../config.js';
import { FsPdfSource, type PdfSource } from './pdf-source.js';
import { S3PdfSource } from './s3-pdf-source.js';

export function pdfSourceFor(
  config: Pick<SyncConfig, 'nodeEnv' | 'accountSync'>,
): PdfSource | undefined {
  const { pdfS3, pdfSourceDir } = config.accountSync;
  if (pdfS3 !== undefined) return new S3PdfSource({ ...pdfS3, nodeEnv: config.nodeEnv });
  if (pdfSourceDir !== undefined) return new FsPdfSource(pdfSourceDir, config.nodeEnv);
  return undefined;
}
