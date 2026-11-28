import { useState } from 'react';
import { useSession } from '../session';
import { clearAccountCache } from './useAccountQuery';

/**
 * Owner 28-11-2026 ("Logout button not needed over here, do like Amazon"): Log out lives in the
 * "You & Account" menu (a computer, as Amazon's Sign Out) and in Devices (a phone width, where
 * the band has no menu). One log out for both: the server is told, then every held copy goes.
 */
export function useLogOut(): { leaving: boolean; error: string; logOut: () => Promise<void> } {
  const { logout } = useSession();
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState('');
  const logOut = async () => {
    if (leaving) return;
    setLeaving(true);
    setError('');
    const out = await logout();
    if (out) clearAccountCache();
    else {
      setError('You were not logged out. Try again.');
      setLeaving(false);
    }
  };
  return { leaving, error, logOut };
}
