import { clearPdfs } from '../account/pdf';
import { recoverSwitch, switchFirm } from './login-api';

/**
 * Open another of this person's firms (Ruling 136). Once the server has rotated the bearer the
 * phone holds the new firm's session, so the old firm's signed-in tree is dropped at once
 * (`drop`), before `/me` is read again: no screen of the old firm can read the new firm's data
 * under the old firm's name and role, even when `/me` is slow or fails. The PDF folder is
 * emptied too (Ruling 135). False when the firm was not switched (the old session stays).
 *
 * Ruling 543: the drop runs while the app's other calls are still held back by the switch
 * (login-api `switchFirm`), so the first call to go out with the new bearer is made by the new
 * firm's screens (or by `/me`), never by a screen of the old firm.
 */
export async function openFirm(
  firmId: string,
  tree: { drop(): void; reload(): Promise<void> },
): Promise<boolean> {
  const switched = await switchFirm(firmId, () => {
    clearPdfs();
    tree.drop();
  });
  if (!switched) return false;
  await tree.reload();
  return true;
}

/**
 * Ruling 543: the bearer this phone holds was replaced by a firm switch whose answer it never
 * got. Ask that switch again (`recoverSwitch`); when it answers, the phone is on the new firm:
 * drop the old tree and read `/me`, exactly as a switch does. 'ended': the session is over.
 */
export async function reopenSwitchedFirm(
  firmIds: readonly string[],
  tree: { drop(): void; reload(): Promise<void> },
): Promise<'recovered' | 'ended' | 'unsure'> {
  const out = await recoverSwitch(firmIds, () => {
    clearPdfs();
    tree.drop();
  });
  if (out === 'recovered') await tree.reload();
  return out;
}
