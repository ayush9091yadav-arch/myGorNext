import { DOC_FAILED, DOC_MISSING, type DocumentRow } from '@mygronext/shared';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { NOT_YET_SYNCED, resolveNoticeDocument } from '../src/account/noticeDocument';
import { setPendingNotice, takePendingNotice } from '../src/push/pending';

const row = { id: 'd1', code: 'IN', number: '105784' } as unknown as DocumentRow;
const src = (f: string) => readFileSync(join(import.meta.dirname, '../src', f), 'utf8');

describe('a document notice opens that exact document', () => {
  it('found: the detail, looked up by its type and number (IN by default)', async () => {
    const lookup = vi.fn().mockResolvedValue({ doc: row });
    expect(await resolveNoticeDocument({ number: '105784' }, true, lookup)).toEqual({
      to: 'detail',
      doc: row,
    });
    expect(lookup).toHaveBeenCalledWith({ code: 'IN', number: '105784' });
    await resolveNoticeDocument({ number: '77', code: 'CN' }, true, lookup);
    expect(lookup).toHaveBeenLastCalledWith({ code: 'CN', number: '77' });
  });

  it('not synced yet: the list with a short note; a read failure or a throw: the list, no crash', async () => {
    const missing = vi.fn().mockResolvedValue({ note: DOC_MISSING });
    expect(await resolveNoticeDocument({ number: '1', code: 'IN' }, true, missing)).toEqual({
      to: 'list',
      number: '1',
      note: NOT_YET_SYNCED,
    });
    const failed = vi.fn().mockResolvedValue({ note: DOC_FAILED });
    expect(await resolveNoticeDocument({ number: '1' }, true, failed)).toMatchObject({
      to: 'list',
      note: '',
    });
    const boom = vi.fn().mockRejectedValue(new Error('x'));
    expect(await resolveNoticeDocument({ number: '1' }, true, boom)).toMatchObject({ to: 'list' });
  });

  it('a role without document details gets the list and no lookup', async () => {
    const lookup = vi.fn();
    expect(await resolveNoticeDocument({ number: '1' }, false, lookup as never)).toMatchObject({
      to: 'list',
    });
    expect(lookup).not.toHaveBeenCalled();
  });

  it('cold start and warm tap share one path: pending notice -> Notifications row -> goNotice -> document', () => {
    // cold start: the tap is parked in memory before sign-in; warm: set while the app runs
    setPendingNotice({
      n: '3f1c0f0e-7d57-4f55-9b43-6a1d2c9d9a11',
      firm: '9a1c0f0e-7d57-4f55-9b43-6a1d2c9d9a22',
    });
    expect(takePendingNotice()?.n).toBeDefined();
    const home = src('Home.tsx');
    expect(home).toMatch(/l\.page === 'documents'\) \{[\s\S]*resolveNoticeDocument\(l,/);
    expect(home).toMatch(/r\.to === 'detail'\) openDocument\(r\.doc\)/);
    expect(home).toMatch(/onGo=\{goNotice\}/);
  });
});
