/**
 * Deep review 09-12-2026 (F6): while the order review screen is open (typed remarks, pickup
 * details, a send in flight), an update never restarts the app. A count, so two holders are safe.
 */
let holders = 0;

/** Hold while mounted; returns the release (call once). */
export function holdOrdering(): () => void {
  holders += 1;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    holders -= 1;
  };
}

export function orderingBusy(): boolean {
  return holders > 0;
}
