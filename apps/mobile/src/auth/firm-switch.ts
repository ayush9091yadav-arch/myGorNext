import { clearPdfs } from '../account/pdf';
import { switchFirm } from './login-api';

/**
 * Open another of this person's firms (Ruling 136). Once the server has rotated the bearer the
 * phone holds the new firm's session, so the old firm's signed-in tree is dropped at once
 * (`drop`), before `/me` is read again: no screen of the old firm can read the new firm's data
 * under the old firm's name and role, even when `/me` is slow or fails. The PDF folder is
 * emptied too (Ruling 135). False when the firm was not switched (the old session stays).
 */
export async function openFirm(
  firmId: string,
  tree: { drop(): void; reload(): Promise<void> },
): Promise<boolean> {
  if (!(await switchFirm(firmId))) return false;
  clearPdfs();
  tree.drop();
  await tree.reload();
  return true;
}
