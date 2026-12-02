import { act } from '@testing-library/react';

/**
 * Let React finish the commit that findBy* just saw. A findBy* resolves as soon as the element is
 * in the DOM, but React runs the page's effects (window listeners for scroll, online/offline,
 * hashchange) a task later; on a loaded runner a test that fires such an event straight away
 * fires it before the listener is attached and the event is lost. Await this before dispatching
 * any window event.
 */
export const settle = () => act(async () => {});
