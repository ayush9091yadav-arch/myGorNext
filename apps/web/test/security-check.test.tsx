// @vitest-environment jsdom
import { createRef } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SecurityCheck } from '../src/login/SecurityCheck';

afterEach(cleanup);

const slot = createRef<HTMLDivElement>();
const show = (p: Partial<Parameters<typeof SecurityCheck>[0]> = {}) =>
  render(
    <SecurityCheck slot={slot} state="idle" challenge={false} onRetry={() => undefined} {...p} />,
  );

describe('SecurityCheck (the human check under Get code)', () => {
  it('idle: nothing to read, the widget slot is there, the line keeps its place', () => {
    const { container } = show();
    expect(container.querySelector('.ts-slot')).not.toBeNull();
    expect(container.querySelector('.ts')?.textContent).toBe('');
    expect(screen.queryByText('Please confirm you are human to continue.')).toBeNull();
  });

  it('running says so; Retry only after the wait (slow), and not while a challenge shows', async () => {
    const onRetry = vi.fn();
    const { rerender } = show({ state: 'run', onRetry });
    expect(screen.getByText('Checking security…')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    rerender(<SecurityCheck slot={slot} state="run" challenge={false} slow onRetry={onRetry} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    rerender(<SecurityCheck slot={slot} state="run" challenge slow onRetry={onRetry} />);
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('a challenge shows a plain sentence above the widget', () => {
    const { container } = show({ state: 'run', challenge: true });
    expect(screen.getByText('Please confirm you are human to continue.')).toBeInTheDocument();
    expect(container.querySelector('.ts-area')).toHaveClass('asking');
    expect(screen.getByText('Waiting for the check…')).toBeInTheDocument();
  });

  it('a check that did not finish says so, with Try again', async () => {
    const onRetry = vi.fn();
    show({ state: 'error', onRetry });
    expect(screen.getByText('The security check did not finish.')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('passed says so', () => {
    show({ state: 'done' });
    expect(screen.getByText('Security check passed')).toBeInTheDocument();
  });
});
