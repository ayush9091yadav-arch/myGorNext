import { useState } from 'react';
import { BRAND } from '@mygronext/shared';
import { LoginPage, type LoginDone } from './login/LoginPage';

/**
 * Sign-in first; the signed-in shell is a placeholder until the home screen task.
 * The client's 401 hook is not wired to this page: a wrong code is a 401 too, and the login
 * page must not be remounted by it.
 */
export function App() {
  const [done, setDone] = useState<LoginDone | null>(null);
  if (!done) return <LoginPage onDone={setDone} />;
  return (
    <main className="shell">
      <h1 className="shell__title">{BRAND.name}</h1>
      <p>Signed in for {done.firm.name}.</p>
    </main>
  );
}
