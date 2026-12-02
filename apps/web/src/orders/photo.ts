import {
  ORDER_ISSUE_PHOTO_MAX_BYTES,
  ORDER_ISSUE_PHOTO_MAX_SIDE,
  type OrderIssuePhotoUpload,
} from '@mygronext/shared';

/** A photo ready to send: the upload body and a preview URL (revoke it when removed). */
export interface ShrunkPhoto {
  upload: OrderIssuePhotoUpload;
  previewUrl: string;
}

function toBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
}

function base64Of(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(r.error ?? new Error('read'));
    r.readAsDataURL(blob);
  });
}

/**
 * Ruling 405: a photo the partner picked, made smaller on the device before it is sent: at most
 * 1,600 px on its long side, re-encoded as JPEG until it is at most 1 MB. Re-drawing it also drops
 * the camera's EXIF data (the place it was taken, the phone). Throws when it cannot be read.
 */
export async function shrinkPhoto(file: Blob): Promise<ShrunkPhoto> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, ORDER_ISSUE_PHOTO_MAX_SIDE / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bmp.width * scale));
  canvas.height = Math.max(1, Math.round(bmp.height * scale));
  const ctx = canvas.getContext('2d');
  if (ctx === null) throw new Error('canvas');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  for (const q of [0.85, 0.7, 0.55, 0.4]) {
    const blob = await toBlob(canvas, q);
    if (blob !== null && blob.size <= ORDER_ISSUE_PHOTO_MAX_BYTES)
      return {
        upload: { contentType: 'image/jpeg', data: await base64Of(blob) },
        previewUrl: URL.createObjectURL(blob),
      };
  }
  throw new Error('too_large');
}
